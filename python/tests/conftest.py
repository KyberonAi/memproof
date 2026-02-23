"""Shared test fixtures for Memproof library tests."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest
from trailproof import Trailproof

from memproof import Memproof, MemoryScope, OperationContext, ActorType
from memproof.adapters.in_memory import InMemoryAdapter
from memproof.approval.broker import ApprovalBroker
from memproof.idempotency import IdempotencyStore
from memproof.orchestrator.pipeline import Orchestrator
from memproof.policy.engine import PolicyEngine, load_policy
from memproof.quarantine.store import QuarantineStore
from memproof.risk.engine import RiskEngine


EXAMPLES_DIR = Path(__file__).parent.parent.parent / "examples"
SCHEMAS_DIR = Path(__file__).parent.parent.parent / "schemas"


@pytest.fixture
def policy_path():
    return str(EXAMPLES_DIR / "memproof.yaml")


@pytest.fixture
def policy_schema_path():
    return str(SCHEMAS_DIR / "memproof-policy.schema.json")


@pytest.fixture
def policy_config(policy_path, policy_schema_path):
    return load_policy(policy_path, policy_schema_path)


@pytest.fixture
def risk_engine(policy_config):
    return RiskEngine(policy_config.risk_thresholds)


@pytest.fixture
def policy_engine(policy_config):
    return PolicyEngine(policy_config)


@pytest.fixture
def trailproof_instance():
    return Trailproof(store="memory")


@pytest.fixture
def quarantine_store():
    return QuarantineStore()


@pytest.fixture
def idempotency_store():
    return IdempotencyStore()


@pytest.fixture
def adapter():
    return InMemoryAdapter()


@pytest.fixture
def approval_broker():
    return ApprovalBroker(enabled=False)


@pytest.fixture
def orchestrator(
    adapter, risk_engine, policy_engine, trailproof_instance,
    quarantine_store, approval_broker, idempotency_store,
):
    return Orchestrator(
        adapter=adapter,
        risk_engine=risk_engine,
        policy_engine=policy_engine,
        trailproof=trailproof_instance,
        quarantine_store=quarantine_store,
        approval_broker=approval_broker,
        idempotency_store=idempotency_store,
    )


@pytest.fixture
def sample_scope():
    return MemoryScope(
        tenant_id="tenant-1",
        project_id="project-1",
        agent_id="agent-1",
        session_id="session-1",
    )


@pytest.fixture
def sample_context():
    return OperationContext(
        actor_type=ActorType.agent,
        actor_id="agent-1",
        source="langgraph",
        timestamp=datetime.now(timezone.utc),
    )


@pytest.fixture
def mp(policy_path, policy_schema_path):
    """A Memproof instance configured for testing."""
    return Memproof(
        policy=policy_path,
        adapter="in_memory",
        policy_schema_path=policy_schema_path,
    )
