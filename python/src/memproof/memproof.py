"""Memproof — the user-facing entry point for the memory control library."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from inspect import isawaitable
from pathlib import Path
from typing import Any

from trailproof import Trailproof, VerifyResult, QueryResult

from .adapters.base import MemoryAdapter
from .adapters.in_memory import InMemoryAdapter
from .adapters.langgraph import LangGraphAdapter
from .adapters.mcp_memory import MCPMemoryAdapter
from .adapters.openai_sessions import OpenAISessionsAdapter
from .approval.broker import ApprovalBroker
from .config import MemproofConfig
from .errors import MemproofError
from .idempotency import IdempotencyStore
from .models.core import (
    MemoryCreateRequest,
    MemoryOperationResponse,
    MemoryRecord,
    MemoryScope,
    MemorySearchRequest,
    MemorySearchResponse,
    MemoryUpdateRequest,
    OperationContext,
    OperationStatusResponse,
)
from .orchestrator.pipeline import Orchestrator
from .policy.engine import PolicyEngine, load_policy
from .quarantine.store import QuarantineStore
from .risk.engine import RiskEngine

AuthHook = Callable[[dict[str, Any]], bool | Awaitable[bool]]


def _create_adapter(config: MemproofConfig) -> MemoryAdapter:
    """Create the memory adapter, with real backends when configured."""
    if config.adapter == "langgraph":
        backend_lg: Any | None = None
        if config.langgraph_url:
            from .adapters.langgraph_backend import LangGraphBackend
            backend_lg = LangGraphBackend(
                checkpoint_url=config.langgraph_url,
                api_key=config.langgraph_api_key,
            )
        return LangGraphAdapter(backend=backend_lg)

    if config.adapter == "openai_sessions":
        backend_oa: Any | None = None
        if config.openai_api_key:
            from .adapters.openai_sessions_backend import OpenAISessionsBackend
            backend_oa = OpenAISessionsBackend(
                api_key=config.openai_api_key,
                organization=config.openai_organization,
            )
        return OpenAISessionsAdapter(backend=backend_oa)

    if config.adapter == "mcp":
        backend_mcp: Any | None = None
        if config.mcp_server_url:
            from .adapters.mcp_memory_backend import MCPMemoryBackend
            backend_mcp = MCPMemoryBackend(server_url=config.mcp_server_url)
        return MCPMemoryAdapter(backend=backend_mcp)

    if config.adapter == "mem0":
        from .adapters.mem0_adapter import Mem0Adapter
        return Mem0Adapter(
            api_key=config.mem0_api_key,
            org_id=config.mem0_org_id,
            project_id=config.mem0_project_id,
            base_url=config.mem0_base_url,
        )

    return InMemoryAdapter()


def _create_trailproof(config: MemproofConfig) -> Trailproof:
    """Create a Trailproof instance for audit trail tracking."""
    kwargs: dict[str, Any] = {"store": config.trail_store}
    if config.trail_store_path:
        kwargs["path"] = config.trail_store_path
    if config.trail_signing_key:
        kwargs["signing_key"] = config.trail_signing_key
    return Trailproof(**kwargs)


class Memproof:
    """Framework-agnostic memory control layer for AI agents.

    Usage::

        mp = Memproof(policy="./memproof.yaml")

        result = await mp.remember(
            content="user prefers dark mode",
            scope={"tenant_id": "t1", "project_id": "p1", "agent_id": "a1"},
            context={"actor_type": "agent", "actor_id": "a1", "source": "langgraph",
                      "timestamp": "2026-01-01T00:00:00Z"},
        )
    """

    def __init__(
        self,
        policy: str | None = None,
        adapter: str = "in_memory",
        config: MemproofConfig | None = None,
        *,
        # Convenience kwargs forwarded to config if config not provided
        policy_schema_path: str | None = None,
        langgraph_url: str = "",
        langgraph_api_key: str = "",
        openai_api_key: str = "",
        openai_organization: str = "",
        mcp_server_url: str = "",
        trail_store: str = "memory",
        trail_store_path: str | None = None,
        trail_signing_key: str | None = None,
        attesta_enabled: bool = False,
        attesta_url: str = "",
        attesta_token: str = "",
        auth_hook: AuthHook | None = None,
    ) -> None:
        if config is None:
            config = MemproofConfig(
                policy_path=policy or "memproof.yaml",
                adapter=adapter,
                langgraph_url=langgraph_url,
                langgraph_api_key=langgraph_api_key,
                openai_api_key=openai_api_key,
                openai_organization=openai_organization,
                mcp_server_url=mcp_server_url,
                trail_store=trail_store,
                trail_store_path=trail_store_path,
                trail_signing_key=trail_signing_key,
                attesta_enabled=attesta_enabled,
                attesta_url=attesta_url,
                attesta_token=attesta_token,
            )

        self._config = config
        self._auth_hook = auth_hook

        # Resolve schema path
        if policy_schema_path is None:
            package_schema = (
                Path(__file__).resolve().parent
                / "schemas"
                / "memproof-policy.schema.json"
            )
            repo_schema = (
                Path(__file__).resolve().parents[3]
                / "schemas"
                / "memproof-policy.schema.json"
            )
            if package_schema.exists():
                policy_schema_path = str(package_schema)
            elif repo_schema.exists():
                policy_schema_path = str(repo_schema)

        # Build components
        policy_config = load_policy(config.policy_path, policy_schema_path)
        risk_engine = RiskEngine(policy_config.risk_thresholds)
        policy_engine = PolicyEngine(policy_config)
        trailproof = _create_trailproof(config)
        quarantine_store = QuarantineStore()
        approval_broker = ApprovalBroker(
            attesta_url=config.attesta_url,
            attesta_token=config.attesta_token,
            enabled=config.attesta_enabled,
        )
        idempotency_store = IdempotencyStore()
        adapter_instance = _create_adapter(config)

        self._orchestrator = Orchestrator(
            adapter=adapter_instance,
            risk_engine=risk_engine,
            policy_engine=policy_engine,
            trailproof=trailproof,
            quarantine_store=quarantine_store,
            approval_broker=approval_broker,
            idempotency_store=idempotency_store,
        )

        self._trailproof = trailproof
        self._quarantine_store = quarantine_store
        self._adapter = adapter_instance

    # -- Public API --

    async def remember(
        self,
        content: str,
        scope: dict[str, Any] | Any,
        context: dict[str, Any] | Any,
        *,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        ttl_seconds: int | None = None,
        idempotency_key: str | None = None,
    ) -> MemoryOperationResponse:
        """Create a new memory through the control path."""
        import uuid

        scope_obj = scope if isinstance(scope, MemoryScope) else MemoryScope(**scope)
        ctx_obj = context if isinstance(context, OperationContext) else OperationContext(**context)
        await self._check_auth(ctx_obj, scope_obj, "remember")

        request = MemoryCreateRequest(
            content=content,
            tags=tags,
            scope=scope_obj,
            context=ctx_obj,
            metadata=metadata,
            ttl_seconds=ttl_seconds,
        )
        idem_key = idempotency_key or f"mp-{uuid.uuid4().hex}"
        return await self._orchestrator.create_memory(request, idem_key)

    async def get(self, memory_id: str) -> MemoryRecord:
        """Retrieve a memory by ID."""
        return await self._orchestrator.get_memory(memory_id)

    async def update(
        self,
        memory_id: str,
        context: dict[str, Any] | Any,
        *,
        content: str | None = None,
        tags: list[str] | None = None,
        metadata_patch: dict[str, Any] | None = None,
        ttl_seconds: int | None = None,
        idempotency_key: str | None = None,
    ) -> MemoryOperationResponse:
        """Update a memory through the control path."""
        import uuid

        ctx_obj = context if isinstance(context, OperationContext) else OperationContext(**context)
        existing = await self._orchestrator.get_memory(memory_id)
        await self._check_auth(ctx_obj, existing.scope, "update")

        request = MemoryUpdateRequest(
            content=content,
            tags=tags,
            metadata_patch=metadata_patch,
            ttl_seconds=ttl_seconds,
            context=ctx_obj,
        )
        idem_key = idempotency_key or f"mp-{uuid.uuid4().hex}"
        return await self._orchestrator.update_memory(
            memory_id,
            request,
            idem_key,
            existing.scope,
        )

    async def forget(
        self,
        memory_id: str,
        context: dict[str, Any] | Any,
        *,
        idempotency_key: str | None = None,
    ) -> OperationStatusResponse:
        """Delete a memory through the control path."""
        import uuid

        ctx_obj = context if isinstance(context, OperationContext) else OperationContext(**context)
        existing = await self._orchestrator.get_memory(memory_id)
        await self._check_auth(ctx_obj, existing.scope, "forget")
        idem_key = idempotency_key or f"mp-{uuid.uuid4().hex}"
        return await self._orchestrator.delete_memory(
            memory_id,
            ctx_obj,
            idem_key,
            existing.scope,
        )

    async def search(
        self,
        query: str,
        scope: dict[str, Any] | Any,
        context: dict[str, Any] | Any,
        *,
        limit: int = 20,
        filters: dict[str, Any] | None = None,
    ) -> MemorySearchResponse:
        """Search memories through the control path."""
        scope_obj = scope if isinstance(scope, MemoryScope) else MemoryScope(**scope)
        ctx_obj = context if isinstance(context, OperationContext) else OperationContext(**context)
        await self._check_auth(ctx_obj, scope_obj, "search")

        request = MemorySearchRequest(
            query=query,
            scope=scope_obj,
            context=ctx_obj,
            limit=limit,
            filters=filters,
        )
        return await self._orchestrator.search_memories(request)

    def get_operation_status(self, operation_id: str) -> OperationStatusResponse:
        """Get the status of a tracked operation."""
        return self._orchestrator.get_operation_status(operation_id)

    async def approve(self, operation_id: str, actor_id: str, notes: str | None = None) -> OperationStatusResponse:
        """Approve a pending operation."""
        return await self._orchestrator.approve_operation(operation_id, actor_id, notes)

    async def deny(self, operation_id: str, actor_id: str, notes: str | None = None) -> OperationStatusResponse:
        """Deny a pending operation."""
        return await self._orchestrator.deny_operation(operation_id, actor_id, notes)

    def verify_audit_trail(self) -> VerifyResult:
        """Verify the integrity of the Trailproof audit trail hash chain."""
        return self._trailproof.verify()

    def query_audit_trail(self, **kwargs: Any) -> QueryResult:
        """Query the Trailproof audit trail with optional filters."""
        return self._trailproof.query(**kwargs)

    async def _check_auth(
        self,
        context: OperationContext,
        scope: MemoryScope,
        operation_type: str,
    ) -> None:
        if self._auth_hook is None:
            return

        auth_context: dict[str, Any] = {
            "actor_type": context.actor_type.value,
            "actor_id": context.actor_id,
            "source": context.source,
            "scope": scope.model_dump(mode="json"),
            "operation_type": operation_type,
            "metadata": context.metadata or {},
        }
        verdict = self._auth_hook(auth_context)
        allowed = await verdict if isawaitable(verdict) else verdict
        if not allowed:
            raise MemproofError("AUTH_DENIED", "Operation denied by auth hook")
