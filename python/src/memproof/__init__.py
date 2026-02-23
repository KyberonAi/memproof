"""Memproof — framework-agnostic memory control layer for AI agents."""

from trailproof import TrailEvent, VerifyResult, QueryResult

from .memproof import Memproof
from .config import MemproofConfig, load_config
from .errors import (
    MemproofError,
    ValidationError,
    NotFoundError,
    ConflictError,
    PolicyDeniedError,
    QuarantinedError,
    ApprovalDeniedError,
    ProviderUnavailableError,
)
from .auth import AuthHook, BearerTokenAuth, ScopeAuth, CompositeAuth
from .redaction import ContentRedactor, RedactionPattern, RedactionResult
from .models.core import (
    DecisionAction,
    RiskLevel,
    EventType,
    OperationStatus,
    OperationType,
    ActorType,
    MemoryScope,
    OperationContext,
    MemoryRecord,
    RiskAssessment,
    PolicyDecision,
    MemoryCreateRequest,
    MemoryUpdateRequest,
    MemorySearchRequest,
    MemoryOperationResponse,
    MemorySearchResponse,
    OperationStatusResponse,
)

__version__ = "0.2.0"

__all__ = [
    "Memproof",
    "MemproofConfig",
    "load_config",
    # Auth
    "AuthHook",
    "BearerTokenAuth",
    "ScopeAuth",
    "CompositeAuth",
    # Redaction
    "ContentRedactor",
    "RedactionPattern",
    "RedactionResult",
    # Errors
    "MemproofError",
    "ValidationError",
    "NotFoundError",
    "ConflictError",
    "PolicyDeniedError",
    "QuarantinedError",
    "ApprovalDeniedError",
    "ProviderUnavailableError",
    # Models
    "DecisionAction",
    "RiskLevel",
    "EventType",
    "OperationStatus",
    "OperationType",
    "ActorType",
    "MemoryScope",
    "OperationContext",
    "MemoryRecord",
    "RiskAssessment",
    "PolicyDecision",
    "MemoryCreateRequest",
    "MemoryUpdateRequest",
    "MemorySearchRequest",
    "MemoryOperationResponse",
    "MemorySearchResponse",
    "OperationStatusResponse",
    # Trailproof re-exports
    "TrailEvent",
    "VerifyResult",
    "QueryResult",
]
