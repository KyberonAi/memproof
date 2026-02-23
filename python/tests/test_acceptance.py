"""Acceptance tests for Memproof library, mapped to ACCEPTANCE_TEST_PLAN.md.

These tests call the Memproof class directly — no HTTP, no FastAPI.
"""

from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest
import yaml
from jsonschema import validate as json_validate

from memproof import (
    DecisionAction,
    OperationStatus,
    PolicyDeniedError,
    QuarantinedError,
    ConflictError,
    NotFoundError,
)
from memproof.models.core import EventType


EXAMPLES_DIR = Path(__file__).parent.parent.parent / "examples"
SCHEMAS_DIR = Path(__file__).parent.parent.parent / "schemas"


def _scope(**overrides) -> dict:
    base = {"tenant_id": "tenant-1", "project_id": "project-1", "agent_id": "agent-1"}
    base.update(overrides)
    return base


def _context(**overrides) -> dict:
    base = {
        "actor_type": "agent",
        "actor_id": "agent-1",
        "source": "langgraph",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    base.update(overrides)
    return base


# -- AT-001: Create memory - allow path --

class TestAT001CreateAllow:
    async def test_create_memory_allow_path(self, mp):
        result = await mp.remember(
            content="user prefers dark mode",
            scope=_scope(),
            context=_context(),
            tags=["preference"],
        )
        assert result.status == OperationStatus.committed
        assert result.memory is not None
        assert result.memory.content == "user prefers dark mode"
        assert result.decision.action == DecisionAction.allow
        assert result.risk_assessment is not None


# -- AT-002: Create memory - deny path --

class TestAT002CreateDeny:
    async def test_create_memory_deny_path(self, mp):
        with pytest.raises(PolicyDeniedError):
            await mp.remember(
                content="cross-tenant data",
                scope=_scope(tenant_id=""),  # empty tenant triggers deny
                context=_context(),
            )


# -- AT-003: Require approval - approved --

class TestAT003RequireApprovalApproved:
    async def test_require_approval_approved(self, mp):
        # High-risk content triggers require_approval
        result = await mp.remember(
            content="API secret: sk-1234567890abcdef12345 for production",
            scope=_scope(),
            context=_context(source="untrusted-tool"),
        )
        # With no Attesta, goes to manual queue -> pending_approval
        assert result.status == OperationStatus.pending_approval

        # Now approve it
        approved = await mp.approve(result.operation_id, actor_id="admin-1", notes="Reviewed and safe")
        assert approved.status == OperationStatus.committed


# -- AT-004: Require approval - denied --

class TestAT004RequireApprovalDenied:
    async def test_require_approval_denied(self, mp):
        result = await mp.remember(
            content="API secret: sk-1234567890abcdef12345 for production",
            scope=_scope(),
            context=_context(source="untrusted-tool"),
        )
        assert result.status == OperationStatus.pending_approval

        denied = await mp.deny(result.operation_id, actor_id="admin-1", notes="Rejected")
        assert denied.status == OperationStatus.blocked


# -- AT-005: Quarantine path --

class TestAT005Quarantine:
    async def test_quarantine_path(self, mp):
        with pytest.raises(QuarantinedError) as exc_info:
            # High PII content from untrusted source with medium risk
            await mp.remember(
                content="SSN: 123-45-6789 credit card: 4111 1111 1111 1111",
                scope=_scope(),
                context=_context(source="untrusted-tool"),
            )
        assert "QUARANTINED" in exc_info.value.code


# -- AT-006: Idempotency --

class TestAT006Idempotency:
    async def test_same_key_same_payload_returns_same(self, mp):
        idem_key = f"test-{uuid.uuid4().hex}"
        kwargs = dict(
            content="idempotent content",
            scope=_scope(),
            context=_context(),
            idempotency_key=idem_key,
        )
        r1 = await mp.remember(**kwargs)
        r2 = await mp.remember(**kwargs)
        assert r1.operation_id == r2.operation_id

    async def test_same_key_different_payload_returns_409(self, mp):
        idem_key = f"test-{uuid.uuid4().hex}"
        await mp.remember(
            content="content A",
            scope=_scope(),
            context=_context(),
            idempotency_key=idem_key,
        )
        with pytest.raises(ConflictError):
            await mp.remember(
                content="content B",
                scope=_scope(),
                context=_context(),
                idempotency_key=idem_key,
            )


# -- AT-007: Update and Delete follow control path --

class TestAT007UpdateDelete:
    async def test_update_follows_control_path(self, mp):
        created = await mp.remember(
            content="original",
            scope=_scope(),
            context=_context(),
        )
        updated = await mp.update(
            created.memory.memory_id,
            content="updated content",
            context=_context(),
        )
        assert updated.status == OperationStatus.committed
        assert updated.decision.action == DecisionAction.allow

    async def test_delete_follows_control_path(self, mp):
        created = await mp.remember(
            content="to be deleted",
            scope=_scope(),
            context=_context(),
        )
        deleted = await mp.forget(created.memory.memory_id, context=_context())
        assert deleted.status == OperationStatus.committed


# -- AT-008: Search --

class TestAT008Search:
    async def test_search_returns_hits(self, mp):
        await mp.remember(content="dark mode preference", scope=_scope(), context=_context())
        results = await mp.search(query="dark mode", scope=_scope(), context=_context())
        assert len(results.hits) >= 1


# -- AT-009: OpenAPI Conformance (API shape) --

class TestAT009ResponseShape:
    async def test_create_response_has_required_fields(self, mp):
        result = await mp.remember(
            content="shape test",
            scope=_scope(),
            context=_context(),
        )
        assert result.operation_id
        assert result.status
        assert result.decision
        assert result.risk_assessment

    async def test_not_found_raises(self, mp):
        with pytest.raises(NotFoundError):
            await mp.get("nonexistent-id")


# -- AT-010: Policy Schema Validation --

class TestAT010PolicySchema:
    def test_example_policy_validates(self):
        import json
        schema = json.loads((SCHEMAS_DIR / "memproof-policy.schema.json").read_text())
        policy = yaml.safe_load((EXAMPLES_DIR / "memproof.yaml").read_text())
        json_validate(instance=policy, schema=schema)

    def test_invalid_policy_fails(self):
        import json
        from jsonschema import ValidationError as JsonSchemaValidationError
        schema = json.loads((SCHEMAS_DIR / "memproof-policy.schema.json").read_text())
        with pytest.raises(JsonSchemaValidationError):
            json_validate(instance={"bad": "data"}, schema=schema)


# -- AT-011: Event Schema --

class TestAT011EventSchema:
    async def test_events_have_schema_version(self, mp):
        result = await mp.remember(content="event test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(trace_id=result.operation_id)
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.payload is not None
            assert e.payload["schema_version"] == "1.0.0"


# -- AT-012: LangGraph Adapter --

class TestAT012LangGraphAdapter:
    async def test_langgraph_crud(self):
        from memproof.adapters.langgraph import LangGraphAdapter
        from memproof.models.core import MemoryRecord, MemoryScope
        adapter = LangGraphAdapter()
        now = datetime.now(timezone.utc)
        mem = MemoryRecord(memory_id="lg-1", content="test", scope=MemoryScope(tenant_id="t", project_id="p", agent_id="a"), created_at=now, updated_at=now)
        stored = await adapter.create_memory(mem)
        assert stored.memory_id == "lg-1"
        fetched = await adapter.get_memory("lg-1")
        assert fetched is not None
        await adapter.delete_memory("lg-1")
        assert await adapter.get_memory("lg-1") is None

    async def test_langgraph_error_mapping(self):
        from memproof.adapters.langgraph import LangGraphAdapter
        from memproof.adapters.base import AdapterError
        adapter = LangGraphAdapter()
        with pytest.raises(AdapterError) as exc_info:
            await adapter.delete_memory("nonexistent")
        assert exc_info.value.code == "NOT_FOUND"


# -- AT-013: OpenAI Sessions Adapter --

class TestAT013OpenAISessionsAdapter:
    async def test_openai_sessions_crud(self):
        from memproof.adapters.openai_sessions import OpenAISessionsAdapter
        from memproof.models.core import MemoryRecord, MemoryScope
        adapter = OpenAISessionsAdapter()
        now = datetime.now(timezone.utc)
        mem = MemoryRecord(memory_id="oai-1", content="test", scope=MemoryScope(tenant_id="t", project_id="p", agent_id="a"), created_at=now, updated_at=now)
        stored = await adapter.create_memory(mem)
        assert stored.memory_id == "oai-1"
        await adapter.delete_memory("oai-1")

    async def test_openai_sessions_error_mapping(self):
        from memproof.adapters.openai_sessions import OpenAISessionsAdapter
        from memproof.adapters.base import AdapterError
        adapter = OpenAISessionsAdapter()
        with pytest.raises(AdapterError) as exc_info:
            await adapter.delete_memory("nonexistent")
        assert exc_info.value.code == "NOT_FOUND"


# -- AT-014: MCP Adapter --

class TestAT014MCPAdapter:
    async def test_mcp_crud(self):
        from memproof.adapters.mcp_memory import MCPMemoryAdapter
        from memproof.models.core import MemoryRecord, MemoryScope
        adapter = MCPMemoryAdapter()
        now = datetime.now(timezone.utc)
        mem = MemoryRecord(memory_id="mcp-1", content="test", scope=MemoryScope(tenant_id="t", project_id="p", agent_id="a"), created_at=now, updated_at=now)
        stored = await adapter.create_memory(mem)
        assert stored.memory_id == "mcp-1"
        await adapter.delete_memory("mcp-1")

    async def test_mcp_error_mapping(self):
        from memproof.adapters.mcp_memory import MCPMemoryAdapter
        from memproof.adapters.base import AdapterError
        adapter = MCPMemoryAdapter()
        with pytest.raises(AdapterError) as exc_info:
            await adapter.delete_memory("nonexistent")
        assert exc_info.value.code == "NOT_FOUND"


# -- AT-015: Performance --

class TestAT015Performance:
    async def test_decision_latency(self, mp):
        start = time.perf_counter()
        for _ in range(10):
            try:
                await mp.remember(content="perf test", scope=_scope(), context=_context())
            except Exception:
                pass
        elapsed = time.perf_counter() - start
        avg_ms = (elapsed / 10) * 1000
        assert avg_ms < 50, f"Average decision latency {avg_ms:.1f}ms exceeds 50ms"


# -- AT-016: Reliability --

class TestAT016Reliability:
    async def test_events_always_emitted(self, mp):
        result = await mp.remember(content="reliability test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(trace_id=result.operation_id)
        event_types = {e.event_type for e in qr.events}
        assert EventType.received.value in event_types
        assert EventType.risk_assessed.value in event_types
        assert EventType.policy_decided.value in event_types
        assert EventType.committed.value in event_types


# -- AT-017: Security (library-level) --

class TestAT017Security:
    async def test_redaction_hook_content_flags(self, mp):
        from memproof.risk.engine import RiskEngine
        engine = RiskEngine()
        flags = engine.assess_content_flags("SSN: 123-45-6789")
        assert flags["contains_pii"] is True


# -- AT-018: Proprietary Exclusion --

class TestAT018ProprietaryExclusion:
    def test_no_dashboard_code(self):
        """No dashboard UI code should exist."""
        src_dir = Path(__file__).parent.parent / "src" / "memproof"
        all_py = list(src_dir.rglob("*.py"))
        for f in all_py:
            content = f.read_text()
            assert "DashboardComponent" not in content
            assert "react" not in content.lower() or "react" in str(f).lower()

    def test_no_anomaly_detection_models(self):
        src_dir = Path(__file__).parent.parent / "src" / "memproof"
        all_py = list(src_dir.rglob("*.py"))
        for f in all_py:
            content = f.read_text()
            assert "AnomalyDetectionModel" not in content
            assert "PoisoningDetector" not in content

    def test_no_enterprise_connectors(self):
        src_dir = Path(__file__).parent.parent / "src" / "memproof"
        all_py = list(src_dir.rglob("*.py"))
        for f in all_py:
            content = f.read_text()
            assert "SplunkConnector" not in content
            assert "DatadogConnector" not in content
