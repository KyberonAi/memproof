"""Real MCP (Model Context Protocol) backend integration for the MCP adapter.

Connects to an MCP memory server via JSON-RPC over HTTP, implementing
the MCP resources and tools protocol for memory operations.

Requires:
    An MCP-compliant memory server running (e.g., @anthropic/memory-server)

Usage:
    from src.adapters.mcp_memory_backend import MCPMemoryBackend
    from src.adapters.mcp_memory import MCPMemoryAdapter

    backend = MCPMemoryBackend(
        server_url="http://localhost:3333",
    )
    adapter = MCPMemoryAdapter(backend=backend)
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx

from ..models.core import MemoryRecord, MemoryScope, MemorySearchHit


class MCPMemoryBackend:
    """JSON-RPC client for MCP memory servers."""

    def __init__(
        self,
        server_url: str = "http://localhost:3333",
        timeout: float = 30.0,
    ) -> None:
        self._base_url = server_url.rstrip("/")
        self._timeout = timeout

    async def _rpc(self, method: str, params: dict[str, Any]) -> Any:
        """Send a JSON-RPC request to the MCP server."""
        payload = {
            "jsonrpc": "2.0",
            "id": str(uuid.uuid4()),
            "method": method,
            "params": params,
        }
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                self._base_url,
                json=payload,
                headers={"Content-Type": "application/json"},
            )
            resp.raise_for_status()
            data = resp.json()
            if "error" in data:
                error = data["error"]
                code = error.get("code", -1)
                msg = error.get("message", "MCP error")
                if code == -32001 or "not found" in msg.lower():
                    raise Exception(f"not found: {msg}")
                if code == -32002 or "conflict" in msg.lower():
                    raise Exception(f"conflict: {msg}")
                raise Exception(msg)
            return data.get("result")

    async def create(self, memory: MemoryRecord) -> MemoryRecord:
        await self._rpc("tools/call", {
            "name": "create_memory",
            "arguments": {
                "id": memory.memory_id,
                "content": memory.content,
                "tags": memory.tags,
                "metadata": {
                    **(memory.metadata or {}),
                    "_scope": memory.scope.model_dump(),
                    "_ttl_seconds": memory.ttl_seconds,
                },
            },
        })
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

        await self._rpc("tools/call", {
            "name": "update_memory",
            "arguments": {
                "id": memory_id,
                "content": updated.content,
                "tags": updated.tags,
                "metadata": updated.metadata or {},
            },
        })
        return updated

    async def delete(self, memory_id: str) -> bool:
        await self._rpc("tools/call", {
            "name": "delete_memory",
            "arguments": {"id": memory_id},
        })
        return True

    async def get(self, memory_id: str) -> MemoryRecord | None:
        try:
            result = await self._rpc("tools/call", {
                "name": "get_memory",
                "arguments": {"id": memory_id},
            })
        except Exception as e:
            if "not found" in str(e).lower():
                return None
            raise

        if not result:
            return None

        content_items = result if isinstance(result, list) else [result]
        # MCP tools return content array
        text = ""
        for item in content_items:
            if isinstance(item, dict) and item.get("type") == "text":
                text = item.get("text", "")
                break
            elif isinstance(item, str):
                text = item
                break

        if not text:
            return None

        # Try to parse as JSON (structured memory)
        try:
            parsed = json.loads(text)
            scope_data = parsed.get("_scope", parsed.get("scope", {}))
            return MemoryRecord(
                memory_id=memory_id,
                content=parsed.get("content", text),
                tags=parsed.get("tags", []),
                scope=MemoryScope(**scope_data) if scope_data else MemoryScope(tenant_id="", project_id="", agent_id=""),
                metadata=parsed.get("metadata"),
                ttl_seconds=parsed.get("_ttl_seconds"),
                created_at=parsed.get("created_at", datetime.now(timezone.utc)),
                updated_at=parsed.get("updated_at", datetime.now(timezone.utc)),
            )
        except (json.JSONDecodeError, TypeError):
            return MemoryRecord(
                memory_id=memory_id,
                content=text,
                scope=MemoryScope(tenant_id="", project_id="", agent_id=""),
                created_at=datetime.now(timezone.utc),
                updated_at=datetime.now(timezone.utc),
            )

    async def search(
        self,
        query: str,
        scope: dict[str, Any],
        limit: int = 20,
        filters: dict[str, Any] | None = None,
    ) -> list[MemorySearchHit]:
        result = await self._rpc("tools/call", {
            "name": "search_memories",
            "arguments": {
                "query": query,
                "limit": limit,
            },
        })

        hits = []
        items = result if isinstance(result, list) else [result] if result else []
        for item in items:
            if isinstance(item, dict) and item.get("type") == "text":
                try:
                    parsed = json.loads(item["text"])
                    entries = parsed if isinstance(parsed, list) else [parsed]
                    for entry in entries:
                        scope_data = entry.get("_scope", entry.get("scope", scope))
                        mem = MemoryRecord(
                            memory_id=entry.get("id", entry.get("memory_id", "")),
                            content=entry.get("content", ""),
                            tags=entry.get("tags", []),
                            scope=MemoryScope(**scope_data) if isinstance(scope_data, dict) else MemoryScope(tenant_id="", project_id="", agent_id=""),
                            created_at=entry.get("created_at", datetime.now(timezone.utc)),
                            updated_at=entry.get("updated_at", datetime.now(timezone.utc)),
                        )
                        hits.append(MemorySearchHit(memory=mem, score=entry.get("score", 0.5)))
                except (json.JSONDecodeError, TypeError):
                    pass
        return hits[:limit]
