"""Integration tests for Trailproof audit trail in Memproof."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from memproof import Memproof
from memproof.models.core import EventType


EXAMPLES_DIR = Path(__file__).parent.parent.parent / "examples"
SCHEMAS_DIR = Path(__file__).parent.parent.parent / "schemas"


def _scope(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "tenant_id": "tenant-1",
        "project_id": "project-1",
        "agent_id": "agent-1",
    }
    base.update(overrides)
    return base


def _context(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "actor_type": "agent",
        "actor_id": "agent-1",
        "source": "langgraph",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    base.update(overrides)
    return base


def _make_mp(
    signing_key: str | None = None,
) -> Memproof:
    """Create a Memproof instance with optional HMAC signing."""
    return Memproof(
        policy=str(EXAMPLES_DIR / "memproof.yaml"),
        adapter="in_memory",
        policy_schema_path=str(SCHEMAS_DIR / "memproof-policy.schema.json"),
        trail_signing_key=signing_key,
    )


class TestHashChainIntegrity:
    """Hash chain is intact after a full pipeline run."""

    async def test_hash_chain_intact_after_create(self):
        mp = _make_mp()
        await mp.remember(content="chain test", scope=_scope(), context=_context())
        result = mp.verify_audit_trail()
        assert result.intact is True
        assert result.total > 0

    async def test_hash_chain_intact_after_multiple_operations(self):
        mp = _make_mp()
        created = await mp.remember(content="first", scope=_scope(), context=_context())
        await mp.update(
            created.memory.memory_id,
            content="second",
            context=_context(),
        )
        await mp.forget(created.memory.memory_id, context=_context())

        result = mp.verify_audit_trail()
        assert result.intact is True
        # Each operation emits multiple events (received, risk_assessed, etc.)
        assert result.total >= 15  # ~6 per create + ~6 per update + ~6 per delete


class TestVerifyAuditTrail:
    """verify_audit_trail() returns intact=True on a clean trail."""

    async def test_verify_returns_intact_true(self):
        mp = _make_mp()
        await mp.remember(content="verify test", scope=_scope(), context=_context())
        result = mp.verify_audit_trail()
        assert result.intact is True
        assert result.total >= 1
        assert result.broken == []


class TestQueryAuditTrail:
    """query_audit_trail() with various filters."""

    async def test_query_by_trace_id(self):
        mp = _make_mp()
        r = await mp.remember(content="query test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(trace_id=r.operation_id)
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.trace_id == r.operation_id

    async def test_query_by_event_type(self):
        mp = _make_mp()
        await mp.remember(content="filter test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(event_type=EventType.committed.value)
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.event_type == EventType.committed.value

    async def test_query_by_tenant_id(self):
        mp = _make_mp()
        await mp.remember(content="tenant test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(tenant_id="tenant-1")
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.tenant_id == "tenant-1"

    async def test_query_by_actor_id(self):
        mp = _make_mp()
        await mp.remember(content="actor test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(actor_id="agent-1")
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.actor_id == "agent-1"


class TestActorIdPresence:
    """actor_id is present on all emitted events."""

    async def test_actor_id_on_all_events(self):
        mp = _make_mp()
        r = await mp.remember(content="actor test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(trace_id=r.operation_id)
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.actor_id is not None
            assert len(e.actor_id) > 0


class TestTraceIdEqualsOperationId:
    """trace_id == operation_id on all pipeline events."""

    async def test_trace_id_matches_operation_id(self):
        mp = _make_mp()
        r = await mp.remember(content="trace test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail(trace_id=r.operation_id)
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.trace_id == r.operation_id


class TestHMACSigning:
    """HMAC signing works when a key is configured."""

    async def test_events_signed_when_key_configured(self):
        mp = _make_mp(signing_key="test-secret-key-123")
        await mp.remember(content="signed test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail()
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.signature is not None
            assert e.signature.startswith("hmac-sha256:")

    async def test_verify_intact_with_signing(self):
        mp = _make_mp(signing_key="test-secret-key-456")
        await mp.remember(content="signed verify test", scope=_scope(), context=_context())
        result = mp.verify_audit_trail()
        assert result.intact is True
        assert result.total >= 1

    async def test_events_unsigned_when_no_key(self):
        mp = _make_mp()
        await mp.remember(content="unsigned test", scope=_scope(), context=_context())
        qr = mp.query_audit_trail()
        assert len(qr.events) >= 1
        for e in qr.events:
            assert e.signature is None
