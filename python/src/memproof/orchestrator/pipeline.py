"""Operation orchestrator: the central control-path workflow for Memproof."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, cast

from ..adapters.base import AdapterError, MemoryAdapter
from ..approval.broker import ApprovalBroker
from ..errors import (
    ApprovalDeniedError,
    ConflictError,
    NotFoundError,
    PolicyDeniedError,
    ProviderUnavailableError,
    QuarantinedError,
)
from ..idempotency import IdempotencyStore
from ..models.core import (
    DecisionAction,
    EventType,
    MemoryCreateRequest,
    MemoryOperationResponse,
    MemoryRecord,
    MemoryScope,
    MemorySearchRequest,
    MemorySearchResponse,
    MemoryUpdateRequest,
    OperationContext,
    OperationStatus,
    OperationStatusResponse,
    OperationType,
    PolicyDecision,
    RiskAssessment,
)
from ..policy.engine import PolicyEngine
from ..quarantine.store import QuarantineStore
from ..redaction import ContentRedactor
from ..risk.engine import RiskEngine


class OperationRecord:
    """Internal record tracking operation lifecycle."""

    def __init__(
        self,
        operation_id: str,
        operation_type: OperationType,
        status: OperationStatus,
        decision: PolicyDecision,
        risk_assessment: RiskAssessment | None = None,
        memory_id: str | None = None,
        request_payload: dict[str, Any] | None = None,
        scope: MemoryScope | None = None,
    ) -> None:
        self.operation_id = operation_id
        self.operation_type = operation_type
        self.status = status
        self.decision = decision
        self.risk_assessment = risk_assessment
        self.memory_id = memory_id
        self.request_payload = request_payload
        self.scope = scope
        self.created_at = datetime.now(timezone.utc)
        self.updated_at = datetime.now(timezone.utc)


class Orchestrator:
    """Central operation pipeline implementing the Memproof control path."""

    def __init__(
        self,
        adapter: MemoryAdapter,
        risk_engine: RiskEngine,
        policy_engine: PolicyEngine,
        event_ledger: Any,
        quarantine_store: QuarantineStore,
        approval_broker: ApprovalBroker,
        idempotency_store: IdempotencyStore,
    ) -> None:
        self.adapter = adapter
        self.risk_engine = risk_engine
        self.policy_engine = policy_engine
        self.event_ledger = event_ledger
        self.quarantine_store = quarantine_store
        self.approval_broker = approval_broker
        self.idempotency_store = idempotency_store
        self.redactor = ContentRedactor()
        self._operations: dict[str, OperationRecord] = {}

    async def create_memory(
        self,
        request: MemoryCreateRequest,
        idempotency_key: str,
    ) -> MemoryOperationResponse:
        """Full control path for memory creation."""
        request_body = request.model_dump(mode="json")
        redacted_content, _ = self.redactor.redact(request.content)
        storage_body = {**request_body, "content": redacted_content}

        # Idempotency check
        is_dup, cached = self.idempotency_store.check(idempotency_key, request_body)
        if is_dup and cached:
            return cast(MemoryOperationResponse, cached)
        if is_dup and not cached:
            raise ConflictError("Idempotency key conflict: same key, different payload")

        operation_id = f"op-{uuid.uuid4().hex[:16]}"

        # Stage 1: Received
        self.event_ledger.emit(operation_id, EventType.received, request.scope)

        # Stage 2: Risk assessment
        risk = self.risk_engine.assess(
            OperationType.remember, request.content, request.scope, request.context
        )
        content_flags = self.risk_engine.assess_content_flags(request.content)
        self.event_ledger.emit(
            operation_id, EventType.risk_assessed, request.scope,
            {"score": risk.score, "level": risk.level.value},
        )

        # Stage 3: Policy evaluation
        decision = self.policy_engine.evaluate(
            OperationType.remember, risk, request.scope, request.context,
            content_flags, len(request.content),
        )
        self.event_ledger.emit(
            operation_id, EventType.policy_decided, request.scope,
            {"action": decision.action.value, "reason_codes": decision.reason_codes},
        )

        # Stage 4: Execute based on decision
        if decision.action == DecisionAction.deny:
            self._store_operation(
                operation_id, OperationType.remember, OperationStatus.blocked,
                decision, risk, request_payload=storage_body, scope=request.scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, request.scope)
            raise PolicyDeniedError(
                details={"rule_id": (decision.matched_rule_ids or [""])[0], "operation_id": operation_id}
            )

        if decision.action == DecisionAction.quarantine:
            self.quarantine_store.store(operation_id, storage_body, decision.reason_codes)
            self._store_operation(
                operation_id, OperationType.remember, OperationStatus.quarantined,
                decision, risk, request_payload=storage_body, scope=request.scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, request.scope)
            raise QuarantinedError(
                details={"operation_id": operation_id, "reason_codes": decision.reason_codes}
            )

        if decision.action == DecisionAction.require_approval:
            result = await self.approval_broker.request_approval(
                operation_id, OperationType.remember, request.scope,
                request.context, risk, redacted_content,
            )
            self.event_ledger.emit(operation_id, EventType.approval_requested, request.scope)

            if result is None:
                # Async approval - store as pending
                self._store_operation(
                    operation_id, OperationType.remember, OperationStatus.pending_approval,
                    decision, risk, request_payload=storage_body, scope=request.scope,
                )
                response = MemoryOperationResponse(
                    operation_id=operation_id,
                    status=OperationStatus.pending_approval,
                    decision=decision,
                    risk_assessment=risk,
                )
                self.idempotency_store.store(idempotency_key, request_body, response)
                return response

            if not result.approved:
                self._store_operation(
                    operation_id, OperationType.remember, OperationStatus.blocked,
                    decision, risk, scope=request.scope,
                )
                self.event_ledger.emit(operation_id, EventType.blocked, request.scope)
                raise ApprovalDeniedError(details={"operation_id": operation_id})

        # Stage 5: Provider execution
        now = datetime.now(timezone.utc)
        memory_id = f"mem-{uuid.uuid4().hex[:16]}"
        memory = MemoryRecord(
            memory_id=memory_id,
            content=redacted_content,
            tags=request.tags or [],
            scope=request.scope,
            metadata=request.metadata,
            ttl_seconds=request.ttl_seconds,
            created_at=now,
            updated_at=now,
        )

        self.event_ledger.emit(operation_id, EventType.provider_attempted, request.scope)

        try:
            stored = await self.adapter.create_memory(memory)
        except AdapterError as e:
            self._store_operation(
                operation_id, OperationType.remember, OperationStatus.failed,
                decision, risk, memory_id=memory_id, scope=request.scope,
            )
            raise ProviderUnavailableError(f"Adapter error: {e.message}")

        # Stage 6: Committed
        self.event_ledger.emit(operation_id, EventType.committed, request.scope)
        self._store_operation(
            operation_id, OperationType.remember, OperationStatus.committed,
            decision, risk, memory_id=memory_id, scope=request.scope,
        )

        response = MemoryOperationResponse(
            operation_id=operation_id,
            status=OperationStatus.committed,
            memory=stored,
            risk_assessment=risk,
            decision=decision,
        )
        self.idempotency_store.store(idempotency_key, request_body, response)
        return response

    async def update_memory(
        self,
        memory_id: str,
        request: MemoryUpdateRequest,
        idempotency_key: str,
        scope: MemoryScope | None = None,
    ) -> MemoryOperationResponse:
        """Full control path for memory update."""
        body = {**request.model_dump(mode="json"), "memory_id": memory_id}
        is_dup, cached = self.idempotency_store.check(idempotency_key, body)
        if is_dup and cached:
            return cast(MemoryOperationResponse, cached)
        if is_dup and not cached:
            raise ConflictError("Idempotency key conflict")

        # Verify memory exists
        existing = await self.adapter.get_memory(memory_id)
        if not existing:
            raise NotFoundError(f"Memory {memory_id} not found")

        operation_id = f"op-{uuid.uuid4().hex[:16]}"
        use_scope = scope or existing.scope
        content = request.content or existing.content
        redacted_content, _ = self.redactor.redact(content)
        redacted_body = (
            {**body, "content": redacted_content}
            if request.content is not None
            else body
        )

        self.event_ledger.emit(operation_id, EventType.received, use_scope)

        risk = self.risk_engine.assess(
            OperationType.update, content, use_scope, request.context
        )
        content_flags = self.risk_engine.assess_content_flags(content)
        self.event_ledger.emit(operation_id, EventType.risk_assessed, use_scope,
            {"score": risk.score, "level": risk.level.value})

        decision = self.policy_engine.evaluate(
            OperationType.update, risk, use_scope, request.context,
            content_flags, len(content),
        )
        self.event_ledger.emit(operation_id, EventType.policy_decided, use_scope,
            {"action": decision.action.value})

        if decision.action == DecisionAction.deny:
            self._store_operation(
                operation_id,
                OperationType.update,
                OperationStatus.blocked,
                decision,
                risk,
                memory_id=memory_id,
                scope=use_scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
            raise PolicyDeniedError(details={"operation_id": operation_id})

        if decision.action == DecisionAction.quarantine:
            self.quarantine_store.store(operation_id, redacted_body, decision.reason_codes)
            self._store_operation(
                operation_id,
                OperationType.update,
                OperationStatus.quarantined,
                decision,
                risk,
                memory_id=memory_id,
                scope=use_scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
            raise QuarantinedError(details={"operation_id": operation_id})

        if decision.action == DecisionAction.require_approval:
            result = await self.approval_broker.request_approval(
                operation_id, OperationType.update, use_scope, request.context, risk, redacted_content
            )
            self.event_ledger.emit(operation_id, EventType.approval_requested, use_scope)
            if result is None:
                self._store_operation(
                    operation_id,
                    OperationType.update,
                    OperationStatus.pending_approval,
                    decision,
                    risk,
                    memory_id=memory_id,
                    request_payload=redacted_body,
                    scope=use_scope,
                )
                response = MemoryOperationResponse(
                    operation_id=operation_id,
                    status=OperationStatus.pending_approval,
                    decision=decision,
                    risk_assessment=risk,
                )
                self.idempotency_store.store(idempotency_key, body, response)
                return response
            if not result.approved:
                self._store_operation(
                    operation_id,
                    OperationType.update,
                    OperationStatus.blocked,
                    decision,
                    risk,
                    memory_id=memory_id,
                    scope=use_scope,
                )
                self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
                raise ApprovalDeniedError(details={"operation_id": operation_id})

        self.event_ledger.emit(operation_id, EventType.provider_attempted, use_scope)
        try:
            patch = request.model_dump(mode="json", exclude={"context"}, exclude_none=True)
            if "content" in patch:
                patch["content"] = redacted_content
            updated = await self.adapter.update_memory(memory_id, patch)
        except AdapterError as e:
            if e.code == "NOT_FOUND":
                raise NotFoundError(f"Memory {memory_id} not found")
            raise ProviderUnavailableError(f"Adapter error: {e.message}")

        self.event_ledger.emit(operation_id, EventType.committed, use_scope)
        self._store_operation(
            operation_id,
            OperationType.update,
            OperationStatus.committed,
            decision,
            risk,
            memory_id=memory_id,
            scope=use_scope,
        )

        response = MemoryOperationResponse(
            operation_id=operation_id, status=OperationStatus.committed,
            memory=updated, risk_assessment=risk, decision=decision,
        )
        self.idempotency_store.store(idempotency_key, body, response)
        return response

    async def delete_memory(
        self,
        memory_id: str,
        context: OperationContext,
        idempotency_key: str,
        scope: MemoryScope | None = None,
    ) -> OperationStatusResponse:
        """Full control path for memory deletion."""
        body = {"memory_id": memory_id, "context": context.model_dump(mode="json")}
        is_dup, cached = self.idempotency_store.check(idempotency_key, body)
        if is_dup and cached:
            return cast(OperationStatusResponse, cached)
        if is_dup and not cached:
            raise ConflictError("Idempotency key conflict")

        existing = await self.adapter.get_memory(memory_id)
        if not existing:
            raise NotFoundError(f"Memory {memory_id} not found")

        operation_id = f"op-{uuid.uuid4().hex[:16]}"
        use_scope = scope or existing.scope
        redacted_existing_content, _ = self.redactor.redact(existing.content)

        self.event_ledger.emit(operation_id, EventType.received, use_scope)

        risk = self.risk_engine.assess(OperationType.forget, existing.content, use_scope, context)
        content_flags = self.risk_engine.assess_content_flags(existing.content)
        self.event_ledger.emit(operation_id, EventType.risk_assessed, use_scope,
            {"score": risk.score, "level": risk.level.value})

        decision = self.policy_engine.evaluate(
            OperationType.forget, risk, use_scope, context, content_flags, len(existing.content)
        )
        self.event_ledger.emit(operation_id, EventType.policy_decided, use_scope,
            {"action": decision.action.value})

        if decision.action == DecisionAction.deny:
            self._store_operation(
                operation_id,
                OperationType.forget,
                OperationStatus.blocked,
                decision,
                risk,
                memory_id=memory_id,
                scope=use_scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
            raise PolicyDeniedError(details={"operation_id": operation_id})

        if decision.action == DecisionAction.quarantine:
            self.quarantine_store.store(operation_id, body, decision.reason_codes)
            self._store_operation(
                operation_id,
                OperationType.forget,
                OperationStatus.quarantined,
                decision,
                risk,
                memory_id=memory_id,
                scope=use_scope,
            )
            self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
            raise QuarantinedError(details={"operation_id": operation_id})

        if decision.action == DecisionAction.require_approval:
            result = await self.approval_broker.request_approval(
                operation_id, OperationType.forget, use_scope, context, risk, redacted_existing_content
            )
            self.event_ledger.emit(operation_id, EventType.approval_requested, use_scope)
            if result is None:
                self._store_operation(
                    operation_id,
                    OperationType.forget,
                    OperationStatus.pending_approval,
                    decision,
                    risk,
                    memory_id=memory_id,
                    request_payload=body,
                    scope=use_scope,
                )
                response = OperationStatusResponse(
                    operation_id=operation_id, operation_type=OperationType.forget,
                    status=OperationStatus.pending_approval, memory_id=memory_id,
                    decision=decision, risk_assessment=risk,
                    created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
                )
                self.idempotency_store.store(idempotency_key, body, response)
                return response
            if not result.approved:
                self._store_operation(
                    operation_id,
                    OperationType.forget,
                    OperationStatus.blocked,
                    decision,
                    risk,
                    memory_id=memory_id,
                    scope=use_scope,
                )
                self.event_ledger.emit(operation_id, EventType.blocked, use_scope)
                raise ApprovalDeniedError(details={"operation_id": operation_id})

        self.event_ledger.emit(operation_id, EventType.provider_attempted, use_scope)
        try:
            await self.adapter.delete_memory(memory_id)
        except AdapterError as e:
            if e.code == "NOT_FOUND":
                raise NotFoundError(f"Memory {memory_id} not found")
            raise ProviderUnavailableError(f"Adapter error: {e.message}")

        self.event_ledger.emit(operation_id, EventType.committed, use_scope)
        self._store_operation(
            operation_id,
            OperationType.forget,
            OperationStatus.committed,
            decision,
            risk,
            memory_id=memory_id,
            scope=use_scope,
        )

        response = OperationStatusResponse(
            operation_id=operation_id, operation_type=OperationType.forget,
            status=OperationStatus.committed, memory_id=memory_id,
            decision=decision, risk_assessment=risk,
            created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
        )
        self.idempotency_store.store(idempotency_key, body, response)
        return response

    async def get_memory(self, memory_id: str) -> MemoryRecord:
        result = await self.adapter.get_memory(memory_id)
        if not result:
            raise NotFoundError(f"Memory {memory_id} not found")
        return result

    async def search_memories(self, request: MemorySearchRequest) -> MemorySearchResponse:
        operation_id = f"op-{uuid.uuid4().hex[:16]}"
        self.event_ledger.emit(operation_id, EventType.received, request.scope)

        risk = self.risk_engine.assess(
            OperationType.search, request.query, request.scope, request.context
        )
        self.event_ledger.emit(operation_id, EventType.risk_assessed, request.scope,
            {"score": risk.score, "level": risk.level.value})

        content_flags = self.risk_engine.assess_content_flags(request.query)
        decision = self.policy_engine.evaluate(
            OperationType.search, risk, request.scope, request.context, content_flags, len(request.query)
        )
        self.event_ledger.emit(operation_id, EventType.policy_decided, request.scope,
            {"action": decision.action.value})

        if decision.action == DecisionAction.deny:
            self.event_ledger.emit(operation_id, EventType.blocked, request.scope)
            raise PolicyDeniedError(details={"operation_id": operation_id})

        self.event_ledger.emit(operation_id, EventType.provider_attempted, request.scope)
        try:
            hits = await self.adapter.search_memories(
                request.query, request.scope.model_dump(), request.limit, request.filters
            )
        except AdapterError as e:
            raise ProviderUnavailableError(f"Adapter error: {e.message}")

        self.event_ledger.emit(operation_id, EventType.committed, request.scope)
        return MemorySearchResponse(hits=hits)

    def get_operation_status(self, operation_id: str) -> OperationStatusResponse:
        op = self._operations.get(operation_id)
        if not op:
            raise NotFoundError(f"Operation {operation_id} not found")
        return OperationStatusResponse(
            operation_id=op.operation_id,
            operation_type=op.operation_type,
            status=op.status,
            memory_id=op.memory_id,
            decision=op.decision,
            risk_assessment=op.risk_assessment,
            created_at=op.created_at,
            updated_at=op.updated_at,
        )

    async def approve_operation(self, operation_id: str, actor_id: str, notes: str | None = None) -> OperationStatusResponse:
        op = self._operations.get(operation_id)
        if not op:
            raise NotFoundError(f"Operation {operation_id} not found")
        if op.status != OperationStatus.pending_approval:
            raise ConflictError(f"Operation {operation_id} is not pending approval")

        self.approval_broker.resolve_manual(operation_id, True, actor_id, notes)

        # Execute the deferred operation
        if op.request_payload:
            if op.operation_type == OperationType.remember:
                req = MemoryCreateRequest(**op.request_payload)
                now = datetime.now(timezone.utc)
                memory_id = f"mem-{uuid.uuid4().hex[:16]}"
                memory = MemoryRecord(
                    memory_id=memory_id, content=req.content,
                    tags=req.tags or [], scope=req.scope,
                    metadata=req.metadata, ttl_seconds=req.ttl_seconds,
                    created_at=now, updated_at=now,
                )
                await self.adapter.create_memory(memory)
                op.memory_id = memory_id
            elif op.operation_type == OperationType.update:
                target_id = cast(str | None, op.request_payload.get("memory_id", op.memory_id))
                patch = {k: v for k, v in op.request_payload.items() if k not in ("memory_id", "context")}
                if target_id:
                    await self.adapter.update_memory(target_id, patch)
            elif op.operation_type == OperationType.forget:
                target_id = cast(str | None, op.request_payload.get("memory_id", op.memory_id))
                if target_id:
                    await self.adapter.delete_memory(target_id)

        op.status = OperationStatus.committed
        op.updated_at = datetime.now(timezone.utc)
        self.event_ledger.emit(operation_id, EventType.committed, op.scope, {
            "approval": {
                "actor_id": actor_id,
                "notes": notes,
                "decision": "approved",
            }
        })

        return OperationStatusResponse(
            operation_id=op.operation_id, operation_type=op.operation_type,
            status=op.status, memory_id=op.memory_id, decision=op.decision,
            risk_assessment=op.risk_assessment,
            created_at=op.created_at, updated_at=op.updated_at,
        )

    async def deny_operation(self, operation_id: str, actor_id: str, notes: str | None = None) -> OperationStatusResponse:
        op = self._operations.get(operation_id)
        if not op:
            raise NotFoundError(f"Operation {operation_id} not found")
        if op.status != OperationStatus.pending_approval:
            raise ConflictError(f"Operation {operation_id} is not pending approval")

        self.approval_broker.resolve_manual(operation_id, False, actor_id, notes)
        op.status = OperationStatus.blocked
        op.updated_at = datetime.now(timezone.utc)
        self.event_ledger.emit(operation_id, EventType.blocked, op.scope, {
            "approval": {
                "actor_id": actor_id,
                "notes": notes,
                "decision": "denied",
            }
        })

        return OperationStatusResponse(
            operation_id=op.operation_id, operation_type=op.operation_type,
            status=op.status, memory_id=op.memory_id, decision=op.decision,
            risk_assessment=op.risk_assessment,
            created_at=op.created_at, updated_at=op.updated_at,
        )

    def _store_operation(
        self,
        operation_id: str,
        operation_type: OperationType,
        status: OperationStatus,
        decision: PolicyDecision,
        risk: RiskAssessment | None = None,
        memory_id: str | None = None,
        request_payload: dict[str, Any] | None = None,
        scope: MemoryScope | None = None,
    ) -> OperationRecord:
        op = OperationRecord(
            operation_id=operation_id,
            operation_type=operation_type,
            status=status,
            decision=decision,
            risk_assessment=risk,
            memory_id=memory_id,
            request_payload=request_payload,
            scope=scope,
        )
        self._operations[operation_id] = op
        return op
