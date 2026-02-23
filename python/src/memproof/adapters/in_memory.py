"""In-memory adapter for testing and development."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..models.core import MemoryRecord, MemorySearchHit
from .base import AdapterError, MemoryAdapter


class InMemoryAdapter(MemoryAdapter):
    """Simple in-memory store for local dev and testing."""

    def __init__(self) -> None:
        self._store: dict[str, MemoryRecord] = {}

    @property
    def provider_name(self) -> str:
        return "in_memory"

    async def create_memory(self, memory: MemoryRecord) -> MemoryRecord:
        if memory.memory_id in self._store:
            raise AdapterError("CONFLICT", f"Memory {memory.memory_id} already exists", self.provider_name)
        self._store[memory.memory_id] = memory
        return memory

    async def update_memory(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        existing = self._store.get(memory_id)
        if not existing:
            raise AdapterError("NOT_FOUND", f"Memory {memory_id} not found", self.provider_name)

        data = existing.model_dump()
        if "content" in patch and patch["content"] is not None:
            data["content"] = patch["content"]
        if "tags" in patch and patch["tags"] is not None:
            data["tags"] = patch["tags"]
        if "metadata_patch" in patch and patch["metadata_patch"]:
            data["metadata"] = {**(data.get("metadata") or {}), **patch["metadata_patch"]}
        if "ttl_seconds" in patch and patch["ttl_seconds"] is not None:
            data["ttl_seconds"] = patch["ttl_seconds"]
        data["updated_at"] = datetime.now(timezone.utc)

        updated = MemoryRecord(**data)
        self._store[memory_id] = updated
        return updated

    async def delete_memory(self, memory_id: str) -> bool:
        if memory_id not in self._store:
            raise AdapterError("NOT_FOUND", f"Memory {memory_id} not found", self.provider_name)
        del self._store[memory_id]
        return True

    async def get_memory(self, memory_id: str) -> MemoryRecord | None:
        return self._store.get(memory_id)

    async def search_memories(
        self, query: str, scope: dict[str, Any], limit: int = 20, filters: dict[str, Any] | None = None
    ) -> list[MemorySearchHit]:
        """Simple substring search for in-memory adapter."""
        results: list[MemorySearchHit] = []
        query_lower = query.lower()

        for mem in self._store.values():
            # Scope filter
            if scope.get("tenant_id") and mem.scope.tenant_id != scope["tenant_id"]:
                continue
            if scope.get("project_id") and mem.scope.project_id != scope["project_id"]:
                continue
            if scope.get("agent_id") and mem.scope.agent_id != scope["agent_id"]:
                continue

            # Simple text matching
            if query_lower in mem.content.lower():
                score = 0.9
            elif any(query_lower in tag.lower() for tag in mem.tags):
                score = 0.7
            else:
                continue

            results.append(MemorySearchHit(memory=mem, score=score))

        results.sort(key=lambda h: h.score, reverse=True)
        return results[:limit]

    def clear(self) -> None:
        self._store.clear()
