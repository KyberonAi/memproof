"""mem0 memory adapter for Memproof.

Integrates with mem0 (https://github.com/mem0ai/mem0) as a memory backend.
mem0 provides an intelligent memory layer with automatic extraction,
consolidation, and retrieval. This adapter wraps mem0's API behind the
Memproof MemoryAdapter interface, applying governance controls.

Requires:
    pip install mem0ai

Usage:
    from memproof import Memproof

    mp = Memproof(adapter="mem0")

    # Or with explicit backend configuration:
    from memproof.adapters.mem0_adapter import Mem0Adapter
    adapter = Mem0Adapter(api_key="m0-xxx")
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, cast

from ..models.core import MemoryRecord, MemoryScope, MemorySearchHit
from .base import AdapterError, MemoryAdapter


class Mem0Adapter(MemoryAdapter):
    """Adapter for mem0 memory backend.

    Supports both mem0 Cloud (via API key) and self-hosted mem0
    (via local client). Falls back to in-memory if no configuration
    is provided.
    """

    def __init__(
        self,
        api_key: str = "",
        org_id: str = "",
        project_id: str = "",
        base_url: str = "",
        backend: Any = None,
    ) -> None:
        self._backend = backend
        self._api_key = api_key
        self._org_id = org_id
        self._project_id = project_id
        self._base_url = base_url
        self._client: Any = None
        self._store: dict[str, MemoryRecord] = {}

        if backend is None and api_key:
            self._client = self._create_client()

    def _create_client(self) -> Any:
        """Create a mem0 client. Lazily imported to avoid hard dependency."""
        try:
            from mem0 import MemoryClient  # type: ignore[import-not-found]

            kwargs: dict[str, Any] = {"api_key": self._api_key}
            if self._org_id:
                kwargs["org_id"] = self._org_id
            if self._project_id:
                kwargs["project_id"] = self._project_id
            if self._base_url:
                kwargs["api_url"] = self._base_url

            return MemoryClient(**kwargs)
        except ImportError:
            # Fall back to in-memory if mem0 is not installed
            return None

    @property
    def provider_name(self) -> str:
        return "mem0"

    async def create_memory(self, memory: MemoryRecord) -> MemoryRecord:
        if self._client:
            try:
                result = self._client.add(
                    memory.content,
                    user_id=memory.scope.tenant_id,
                    agent_id=memory.scope.agent_id,
                    metadata={
                        "memproof_id": memory.memory_id,
                        "tags": memory.tags,
                        "scope": {
                            "tenant_id": memory.scope.tenant_id,
                            "project_id": memory.scope.project_id,
                            "agent_id": memory.scope.agent_id,
                            "session_id": memory.scope.session_id,
                            "subject_id": memory.scope.subject_id,
                        },
                        **(memory.metadata or {}),
                    },
                )
                # mem0 returns results with IDs; map back to our record
                if isinstance(result, dict) and "results" in result:
                    results = result["results"]
                    if results and len(results) > 0:
                        mem0_id = results[0].get("id", memory.memory_id)
                        memory = MemoryRecord(
                            memory_id=mem0_id,
                            content=memory.content,
                            tags=memory.tags,
                            scope=memory.scope,
                            metadata={
                                **(memory.metadata or {}),
                                "mem0_id": mem0_id,
                                "memproof_original_id": memory.memory_id,
                            },
                            ttl_seconds=memory.ttl_seconds,
                            created_at=memory.created_at,
                            updated_at=memory.updated_at,
                        )
                return memory
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if self._backend:
            try:
                result = await self._backend.create(memory)
                return cast(MemoryRecord, result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        # In-memory fallback
        if memory.memory_id in self._store:
            raise AdapterError(
                "CONFLICT", f"Memory {memory.memory_id} exists", self.provider_name
            )
        self._store[memory.memory_id] = memory
        return memory

    async def update_memory(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        if self._client:
            try:
                update_content = patch.get("content")
                if update_content:
                    self._client.update(memory_id, data=update_content)

                # Reconstruct record from mem0
                mem0_mem = self._client.get(memory_id)
                if not mem0_mem:
                    raise AdapterError(
                        "NOT_FOUND", f"Memory {memory_id} not found", self.provider_name
                    )

                now = datetime.now(timezone.utc)
                metadata = mem0_mem.get("metadata", {})
                scope_data = metadata.pop("scope", {})

                return MemoryRecord(
                    memory_id=memory_id,
                    content=mem0_mem.get("memory", update_content or ""),
                    tags=metadata.pop("tags", []),
                    scope=MemoryScope(**scope_data) if scope_data else MemoryScope(
                        tenant_id="", project_id="", agent_id=""
                    ),
                    metadata=metadata,
                    created_at=now,
                    updated_at=now,
                )
            except AdapterError:
                raise
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if self._backend:
            try:
                result = await self._backend.update(memory_id, patch)
                return cast(MemoryRecord, result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        # In-memory fallback
        existing = self._store.get(memory_id)
        if not existing:
            raise AdapterError(
                "NOT_FOUND", f"Memory {memory_id} not found", self.provider_name
            )
        data = existing.model_dump()
        for k, v in patch.items():
            if v is not None and k in data:
                data[k] = v
        data["updated_at"] = datetime.now(timezone.utc)
        updated = MemoryRecord(**data)
        self._store[memory_id] = updated
        return updated

    async def delete_memory(self, memory_id: str) -> bool:
        if self._client:
            try:
                self._client.delete(memory_id)
                return True
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if self._backend:
            try:
                result = await self._backend.delete(memory_id)
                return cast(bool, result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if memory_id not in self._store:
            raise AdapterError(
                "NOT_FOUND", f"Memory {memory_id} not found", self.provider_name
            )
        del self._store[memory_id]
        return True

    async def get_memory(self, memory_id: str) -> MemoryRecord | None:
        if self._client:
            try:
                mem0_mem = self._client.get(memory_id)
                if not mem0_mem:
                    return None

                metadata = mem0_mem.get("metadata", {})
                scope_data = metadata.pop("scope", {})
                now = datetime.now(timezone.utc)

                return MemoryRecord(
                    memory_id=memory_id,
                    content=mem0_mem.get("memory", ""),
                    tags=metadata.pop("tags", []),
                    scope=MemoryScope(**scope_data) if scope_data else MemoryScope(
                        tenant_id="", project_id="", agent_id=""
                    ),
                    metadata=metadata,
                    created_at=now,
                    updated_at=now,
                )
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if self._backend:
            try:
                result = await self._backend.get(memory_id)
                return cast(MemoryRecord | None, result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        return self._store.get(memory_id)

    async def search_memories(
        self,
        query: str,
        scope: dict[str, Any],
        limit: int = 20,
        filters: dict[str, Any] | None = None,
    ) -> list[MemorySearchHit]:
        if self._client:
            try:
                results = self._client.search(
                    query,
                    user_id=scope.get("tenant_id", ""),
                    agent_id=scope.get("agent_id", ""),
                    limit=limit,
                )

                hits: list[MemorySearchHit] = []
                now = datetime.now(timezone.utc)
                result_list = results.get("results", results) if isinstance(results, dict) else results

                for item in result_list:
                    metadata = item.get("metadata", {})
                    scope_data = metadata.pop("scope", {})

                    mem = MemoryRecord(
                        memory_id=item.get("id", ""),
                        content=item.get("memory", ""),
                        tags=metadata.pop("tags", []),
                        scope=MemoryScope(**scope_data) if scope_data else MemoryScope(
                            tenant_id=scope.get("tenant_id", ""),
                            project_id=scope.get("project_id", ""),
                            agent_id=scope.get("agent_id", ""),
                        ),
                        metadata=metadata,
                        created_at=now,
                        updated_at=now,
                    )
                    hits.append(MemorySearchHit(
                        memory=mem,
                        score=item.get("score", 0.5),
                    ))
                return hits[:limit]
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        if self._backend:
            try:
                result = await self._backend.search(query, scope, limit, filters)
                return cast(list[MemorySearchHit], result)
            except Exception as e:
                raise AdapterError(
                    self._map_error(e), str(e), self.provider_name
                ) from e

        # In-memory fallback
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
        if "not found" in err_str or "404" in err_str:
            return "NOT_FOUND"
        if "conflict" in err_str or "already exists" in err_str:
            return "CONFLICT"
        if "validation" in err_str or "invalid" in err_str:
            return "VALIDATION_ERROR"
        if "permission" in err_str or "forbidden" in err_str or "403" in err_str:
            return "PERMISSION_DENIED"
        if "unauthorized" in err_str or "401" in err_str:
            return "PERMISSION_DENIED"
        if "unavailable" in err_str or "timeout" in err_str or "connection" in err_str:
            return "PROVIDER_UNAVAILABLE"
        return "PROVIDER_UNAVAILABLE"
