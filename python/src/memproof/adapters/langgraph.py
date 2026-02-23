"""LangGraph memory adapter for Memproof."""

from __future__ import annotations

from typing import Any, cast

from ..models.core import MemoryRecord, MemorySearchHit
from .base import AdapterError, MemoryAdapter


class LangGraphAdapter(MemoryAdapter):
    """Adapter for LangGraph memory backend.

    In production, this would integrate with LangGraph's state checkpointer
    and memory store. For OSS v0.1, it implements the full adapter contract
    with pluggable backend hooks.
    """

    def __init__(self, backend: Any = None) -> None:
        self._backend = backend
        # Fall back to in-memory if no backend provided
        self._store: dict[str, MemoryRecord] = {}

    @property
    def provider_name(self) -> str:
        return "langgraph"

    async def create_memory(self, memory: MemoryRecord) -> MemoryRecord:
        if self._backend:
            try:
                result = await self._backend.create(memory)
                return cast(MemoryRecord, result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e
        if memory.memory_id in self._store:
            raise AdapterError("CONFLICT", f"Memory {memory.memory_id} exists", self.provider_name)
        self._store[memory.memory_id] = memory
        return memory

    async def update_memory(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        if self._backend:
            try:
                result = await self._backend.update(memory_id, patch)
                return cast(MemoryRecord, result)
            except Exception as e:
                raise AdapterError(self._map_error(e), str(e), self.provider_name) from e

        existing = self._store.get(memory_id)
        if not existing:
            raise AdapterError("NOT_FOUND", f"Memory {memory_id} not found", self.provider_name)
        data = existing.model_dump()
        for k, v in patch.items():
            if v is not None and k in data:
                data[k] = v
        from datetime import datetime, timezone
        data["updated_at"] = datetime.now(timezone.utc)
        updated = MemoryRecord(**data)
        self._store[memory_id] = updated
        return updated

    async def delete_memory(self, memory_id: str) -> bool:
        if self._backend:
            try:
                result = await self._backend.delete(memory_id)
                return cast(bool, result)
            except Exception as e:
                raise AdapterError(self._map_error(e), str(e), self.provider_name) from e

        if memory_id not in self._store:
            raise AdapterError("NOT_FOUND", f"Memory {memory_id} not found", self.provider_name)
        del self._store[memory_id]
        return True

    async def get_memory(self, memory_id: str) -> MemoryRecord | None:
        if self._backend:
            try:
                result = await self._backend.get(memory_id)
                return cast(MemoryRecord | None, result)
            except Exception as e:
                raise AdapterError(self._map_error(e), str(e), self.provider_name) from e
        return self._store.get(memory_id)

    async def search_memories(
        self, query: str, scope: dict[str, Any], limit: int = 20, filters: dict[str, Any] | None = None
    ) -> list[MemorySearchHit]:
        if self._backend:
            try:
                result = await self._backend.search(query, scope, limit, filters)
                return cast(list[MemorySearchHit], result)
            except Exception as e:
                raise AdapterError(self._map_error(e), str(e), self.provider_name) from e

        results = []
        for mem in self._store.values():
            if scope.get("tenant_id") and mem.scope.tenant_id != scope["tenant_id"]:
                continue
            if query.lower() in mem.content.lower():
                results.append(MemorySearchHit(memory=mem, score=0.8))
        return results[:limit]

    def _map_error(self, e: Exception) -> str:
        """Map provider errors to canonical error codes."""
        err_str = str(e).lower()
        if "not found" in err_str:
            return "NOT_FOUND"
        if "conflict" in err_str or "already exists" in err_str:
            return "CONFLICT"
        if "validation" in err_str:
            return "VALIDATION_ERROR"
        if "permission" in err_str or "forbidden" in err_str:
            return "PERMISSION_DENIED"
        if "unavailable" in err_str or "timeout" in err_str or "connection" in err_str:
            return "PROVIDER_UNAVAILABLE"
        return "PROVIDER_UNAVAILABLE"
