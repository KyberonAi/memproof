"""Real LangGraph backend integration for the LangGraph adapter.

Connects to LangGraph's checkpointer and memory store APIs for
production use. Pass an instance of LangGraphBackend to the
LangGraphAdapter to enable real provider communication.

Requires:
    pip install langgraph  (or the langgraph-checkpoint package)

Usage:
    from src.adapters.langgraph_backend import LangGraphBackend
    from src.adapters.langgraph import LangGraphAdapter

    backend = LangGraphBackend(
        checkpoint_url="http://localhost:8123",
        api_key="lg-xxx",
    )
    adapter = LangGraphAdapter(backend=backend)
"""

from __future__ import annotations

from typing import Any

import httpx

from ..models.core import MemoryRecord, MemoryScope, MemorySearchHit


class LangGraphBackend:
    """HTTP client for LangGraph memory/checkpointer APIs."""

    def __init__(
        self,
        checkpoint_url: str = "http://localhost:8123",
        api_key: str = "",
        timeout: float = 30.0,
    ) -> None:
        self._base_url = checkpoint_url.rstrip("/")
        self._api_key = api_key
        self._timeout = timeout

    def _headers(self) -> dict[str, str]:
        h: dict[str, str] = {"Content-Type": "application/json"}
        if self._api_key:
            h["x-api-key"] = self._api_key
        return h

    async def create(self, memory: MemoryRecord) -> MemoryRecord:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/store/items",
                json={
                    "namespace": [memory.scope.tenant_id, memory.scope.project_id],
                    "key": memory.memory_id,
                    "value": {
                        "content": memory.content,
                        "tags": memory.tags,
                        "metadata": memory.metadata or {},
                        "scope": memory.scope.model_dump(),
                        "ttl_seconds": memory.ttl_seconds,
                    },
                },
                headers=self._headers(),
            )
            resp.raise_for_status()
        return memory

    async def update(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        # LangGraph store uses put semantics; fetch-then-put
        existing = await self.get(memory_id)
        if existing is None:
            raise Exception(f"not found: {memory_id}")

        data = existing.model_dump()
        for k, v in patch.items():
            if v is not None and k in data:
                data[k] = v
        from datetime import datetime, timezone
        data["updated_at"] = datetime.now(timezone.utc)
        updated = MemoryRecord(**data)
        await self.create(updated)  # put overwrites
        return updated

    async def delete(self, memory_id: str) -> bool:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.delete(
                f"{self._base_url}/store/items/{memory_id}",
                headers=self._headers(),
            )
            if resp.status_code == 404:
                raise Exception(f"not found: {memory_id}")
            resp.raise_for_status()
        return True

    async def get(self, memory_id: str) -> MemoryRecord | None:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.get(
                f"{self._base_url}/store/items/{memory_id}",
                headers=self._headers(),
            )
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            data = resp.json()
            value = data.get("value", data)
            from datetime import datetime, timezone
            return MemoryRecord(
                memory_id=memory_id,
                content=value.get("content", ""),
                tags=value.get("tags", []),
                scope=MemoryScope(**value.get("scope", {})),
                metadata=value.get("metadata"),
                ttl_seconds=value.get("ttl_seconds"),
                created_at=data.get("created_at", datetime.now(timezone.utc)),
                updated_at=data.get("updated_at", datetime.now(timezone.utc)),
            )

    async def search(
        self,
        query: str,
        scope: dict[str, Any],
        limit: int = 20,
        filters: dict[str, Any] | None = None,
    ) -> list[MemorySearchHit]:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/store/search",
                json={
                    "query": query,
                    "namespace": [scope.get("tenant_id", ""), scope.get("project_id", "")],
                    "limit": limit,
                    "filter": filters,
                },
                headers=self._headers(),
            )
            resp.raise_for_status()
            results = resp.json().get("results", [])
            hits = []
            from datetime import datetime, timezone
            for item in results:
                value = item.get("value", item)
                mem = MemoryRecord(
                    memory_id=item.get("key", ""),
                    content=value.get("content", ""),
                    tags=value.get("tags", []),
                    scope=MemoryScope(**value.get("scope", scope)),
                    metadata=value.get("metadata"),
                    created_at=value.get("created_at", datetime.now(timezone.utc)),
                    updated_at=value.get("updated_at", datetime.now(timezone.utc)),
                )
                hits.append(MemorySearchHit(memory=mem, score=item.get("score", 0.5)))
            return hits[:limit]
