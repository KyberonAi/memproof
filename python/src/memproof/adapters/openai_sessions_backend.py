"""Real OpenAI Sessions backend integration for the OpenAI Sessions adapter.

Connects to OpenAI's Responses API session state endpoints for
production use. Pass an instance of OpenAISessionsBackend to the
OpenAISessionsAdapter to enable real provider communication.

Requires:
    pip install openai  (or httpx for direct API calls)

Usage:
    from src.adapters.openai_sessions_backend import OpenAISessionsBackend
    from src.adapters.openai_sessions import OpenAISessionsAdapter

    backend = OpenAISessionsBackend(
        api_key="sk-xxx",
        organization="org-xxx",
    )
    adapter = OpenAISessionsAdapter(backend=backend)
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from ..models.core import MemoryRecord, MemoryScope, MemorySearchHit


class OpenAISessionsBackend:
    """HTTP client for OpenAI Responses API session state."""

    BASE_URL = "https://api.openai.com/v1"

    def __init__(
        self,
        api_key: str = "",
        organization: str = "",
        timeout: float = 30.0,
    ) -> None:
        self._api_key = api_key
        self._organization = organization
        self._timeout = timeout

    def _headers(self) -> dict[str, str]:
        h: dict[str, str] = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._api_key}",
        }
        if self._organization:
            h["OpenAI-Organization"] = self._organization
        return h

    async def create(self, memory: MemoryRecord) -> MemoryRecord:
        """Store a memory as session metadata via the Responses API."""
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self.BASE_URL}/responses",
                json={
                    "model": "gpt-4o",
                    "input": f"[memproof:store] {memory.memory_id}",
                    "metadata": {
                        "memproof_memory_id": memory.memory_id,
                        "memproof_content": memory.content,
                        "memproof_tags": ",".join(memory.tags),
                        "memproof_scope": memory.scope.model_dump(),
                    },
                    "store": True,
                },
                headers=self._headers(),
            )
            if resp.status_code == 409 or "already exists" in resp.text.lower():
                raise Exception(f"conflict: {memory.memory_id} already exists")
            resp.raise_for_status()
        return memory

    async def update(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        existing = await self.get(memory_id)
        if existing is None:
            raise Exception(f"not found: {memory_id}")

        data = existing.model_dump()
        for k, v in patch.items():
            if v is not None and k in data:
                data[k] = v
        data["updated_at"] = datetime.now(timezone.utc)
        updated = MemoryRecord(**data)
        await self.create(updated)
        return updated

    async def delete(self, memory_id: str) -> bool:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            # Search for the response with this memory_id, then delete
            resp = await client.get(
                f"{self.BASE_URL}/responses",
                params={"metadata": f"memproof_memory_id={memory_id}"},
                headers=self._headers(),
            )
            if resp.status_code == 404:
                raise Exception(f"not found: {memory_id}")
            resp.raise_for_status()
            items = resp.json().get("data", [])
            if not items:
                raise Exception(f"not found: {memory_id}")
            for item in items:
                rid = item.get("id")
                if rid:
                    await client.delete(
                        f"{self.BASE_URL}/responses/{rid}",
                        headers=self._headers(),
                    )
        return True

    async def get(self, memory_id: str) -> MemoryRecord | None:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.get(
                f"{self.BASE_URL}/responses",
                params={"metadata": f"memproof_memory_id={memory_id}"},
                headers=self._headers(),
            )
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            items = resp.json().get("data", [])
            if not items:
                return None
            item = items[0]
            meta = item.get("metadata", {})
            scope_data = meta.get("memproof_scope", {})
            if isinstance(scope_data, str):
                import json
                scope_data = json.loads(scope_data)
            return MemoryRecord(
                memory_id=memory_id,
                content=meta.get("memproof_content", ""),
                tags=meta.get("memproof_tags", "").split(",") if meta.get("memproof_tags") else [],
                scope=MemoryScope(**scope_data) if scope_data else MemoryScope(tenant_id="", project_id="", agent_id=""),
                created_at=item.get("created_at", datetime.now(timezone.utc)),
                updated_at=item.get("created_at", datetime.now(timezone.utc)),
            )

    async def search(
        self,
        query: str,
        scope: dict[str, Any],
        limit: int = 20,
        filters: dict[str, Any] | None = None,
    ) -> list[MemorySearchHit]:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.get(
                f"{self.BASE_URL}/responses",
                params={"limit": limit, "order": "desc"},
                headers=self._headers(),
            )
            resp.raise_for_status()
            items = resp.json().get("data", [])
            hits = []
            query_lower = query.lower()
            for item in items:
                meta = item.get("metadata", {})
                content = meta.get("memproof_content", "")
                if query_lower in content.lower():
                    scope_data = meta.get("memproof_scope", {})
                    if isinstance(scope_data, str):
                        import json
                        scope_data = json.loads(scope_data)
                    mem = MemoryRecord(
                        memory_id=meta.get("memproof_memory_id", item.get("id", "")),
                        content=content,
                        tags=meta.get("memproof_tags", "").split(",") if meta.get("memproof_tags") else [],
                        scope=MemoryScope(**scope_data) if scope_data else MemoryScope(tenant_id="", project_id="", agent_id=""),
                        created_at=item.get("created_at", datetime.now(timezone.utc)),
                        updated_at=item.get("created_at", datetime.now(timezone.utc)),
                    )
                    hits.append(MemorySearchHit(memory=mem, score=0.7))
            return hits[:limit]
