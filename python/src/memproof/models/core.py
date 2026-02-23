"""Core domain models for Memproof, aligned with OpenAPI spec and JSON schemas."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class DecisionAction(str, Enum):
    allow = "allow"
    deny = "deny"
    require_approval = "require_approval"
    quarantine = "quarantine"


class RiskLevel(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class EventType(str, Enum):
    received = "received"
    risk_assessed = "risk_assessed"
    policy_decided = "policy_decided"
    approval_requested = "approval_requested"
    provider_attempted = "provider_attempted"
    committed = "committed"
    blocked = "blocked"


class OperationStatus(str, Enum):
    received = "received"
    pending_approval = "pending_approval"
    committed = "committed"
    blocked = "blocked"
    quarantined = "quarantined"
    failed = "failed"


class OperationType(str, Enum):
    remember = "remember"
    update = "update"
    forget = "forget"
    search = "search"
    get = "get"


class ActorType(str, Enum):
    agent = "agent"
    user = "user"
    system = "system"


# --- Value Objects ---


class MemoryScope(BaseModel):
    tenant_id: str
    project_id: str
    agent_id: str
    session_id: str | None = None
    subject_id: str | None = None


class OperationContext(BaseModel):
    actor_type: ActorType
    actor_id: str
    source: str
    request_id: str | None = None
    correlation_id: str | None = None
    timestamp: datetime
    metadata: dict[str, Any] | None = None


class MemoryRecord(BaseModel):
    memory_id: str
    content: str
    tags: list[str] = Field(default_factory=list)
    scope: MemoryScope
    metadata: dict[str, Any] | None = None
    ttl_seconds: int | None = None
    created_at: datetime
    updated_at: datetime


class RiskFactor(BaseModel):
    name: str
    contribution: float = Field(ge=0, le=1)
    description: str
    evidence: str | None = None


class RiskAssessment(BaseModel):
    score: float = Field(ge=0, le=1)
    level: RiskLevel
    factors: list[RiskFactor]
    scorer: str


class PolicyDecision(BaseModel):
    action: DecisionAction
    reason_codes: list[str]
    matched_rule_ids: list[str] | None = None
    policy_version: str


# --- Request Models ---


class MemoryCreateRequest(BaseModel):
    content: str = Field(min_length=1)
    tags: list[str] | None = None
    scope: MemoryScope
    context: OperationContext
    metadata: dict[str, Any] | None = None
    ttl_seconds: int | None = Field(default=None, gt=0)


class MemoryUpdateRequest(BaseModel):
    content: str | None = None
    tags: list[str] | None = None
    metadata_patch: dict[str, Any] | None = None
    ttl_seconds: int | None = Field(default=None, gt=0)
    context: OperationContext


class MemorySearchRequest(BaseModel):
    query: str = Field(min_length=1)
    scope: MemoryScope
    context: OperationContext
    limit: int = Field(default=20, ge=1, le=100)
    filters: dict[str, Any] | None = None


class ApprovalDecisionRequest(BaseModel):
    actor_id: str
    notes: str | None = None
    metadata: dict[str, Any] | None = None


# --- Response Models ---


class MemorySearchHit(BaseModel):
    memory: MemoryRecord
    score: float = Field(ge=0, le=1)


class MemorySearchResponse(BaseModel):
    hits: list[MemorySearchHit]


class MemoryOperationResponse(BaseModel):
    operation_id: str
    status: OperationStatus
    memory: MemoryRecord | None = None
    risk_assessment: RiskAssessment | None = None
    decision: PolicyDecision


class OperationStatusResponse(BaseModel):
    operation_id: str
    operation_type: OperationType
    status: OperationStatus
    memory_id: str | None = None
    decision: PolicyDecision
    risk_assessment: RiskAssessment | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class OperationEvent(BaseModel):
    event_id: str
    schema_version: str
    operation_id: str
    event_type: EventType
    timestamp: datetime
    tenant_id: str | None = None
    project_id: str | None = None
    payload: dict[str, Any] | None = None


class AuditEventQueryResponse(BaseModel):
    events: list[OperationEvent]
    next_cursor: str | None = None


# --- Error Models ---


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: dict[str, Any] | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail
