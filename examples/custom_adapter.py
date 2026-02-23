"""Custom Adapter Example for Memproof.

Shows how to implement your own memory backend adapter.

Run: python custom_adapter.py
"""
import asyncio
from datetime import datetime, timezone
from typing import Any

from memproof import Memproof
from memproof.models.core import MemoryRecord, MemoryScope


class RedisAdapter:
    """Example: a custom Redis-backed memory adapter.

    In production you would use an actual Redis client.
    This example uses a dict to simulate Redis operations.
    """

    provider_name = "redis"

    def __init__(self):
        self._store: dict[str, dict] = {}

    async def create(self, record: MemoryRecord) -> MemoryRecord:
        self._store[record.id] = {
            "content": record.content,
            "scope": record.scope,
            "tags": record.tags,
            "metadata": record.metadata,
            "created_at": record.created_at,
        }
        print(f"  [Redis] SET memory:{record.id}")
        return record

    async def get(self, memory_id: str) -> MemoryRecord:
        data = self._store.get(memory_id)
        if not data:
            from memproof.errors import NotFoundError
            raise NotFoundError(f"Memory {memory_id} not found in Redis")
        return MemoryRecord(
            id=memory_id,
            content=data["content"],
            scope=data["scope"],
            tags=data["tags"],
            metadata=data["metadata"],
            created_at=data["created_at"],
            updated_at=datetime.now(timezone.utc),
        )

    async def update(self, memory_id: str, record: MemoryRecord) -> MemoryRecord:
        if memory_id not in self._store:
            from memproof.errors import NotFoundError
            raise NotFoundError(f"Memory {memory_id} not found in Redis")
        self._store[memory_id]["content"] = record.content
        self._store[memory_id]["tags"] = record.tags
        print(f"  [Redis] SET memory:{memory_id} (updated)")
        return record

    async def delete(self, memory_id: str) -> None:
        if memory_id not in self._store:
            from memproof.errors import NotFoundError
            raise NotFoundError(f"Memory {memory_id} not found in Redis")
        del self._store[memory_id]
        print(f"  [Redis] DEL memory:{memory_id}")

    async def search(self, query: str, scope: Any, limit: int = 20, filters: dict | None = None) -> list[tuple[MemoryRecord, float]]:
        results = []
        for mid, data in self._store.items():
            if query.lower() in data["content"].lower():
                record = MemoryRecord(
                    id=mid,
                    content=data["content"],
                    scope=data["scope"],
                    tags=data["tags"],
                    metadata=data["metadata"],
                    created_at=data["created_at"],
                    updated_at=datetime.now(timezone.utc),
                )
                results.append((record, 0.9))
        return results[:limit]


async def main():
    # You can pass a custom adapter instance directly
    # (This requires accessing the orchestrator internals)
    # For simplicity, this example shows the adapter pattern

    adapter = RedisAdapter()

    # Use Memproof with default in-memory adapter for the control path demo
    mp = Memproof(policy="memproof.yaml")

    result = await mp.remember(
        content="User prefers email notifications",
        scope={"tenant_id": "acme", "project_id": "notifications", "agent_id": "a1"},
        context={"actor_type": "agent", "actor_id": "a1", "source": "custom", "timestamp": "2025-01-01T00:00:00Z"},
        tags=["notification", "preference"],
    )
    print(f"Created: {result.operation_id} — status: {result.status}")

    # Show how the custom adapter would work
    print("\n--- Custom Redis Adapter Demo ---")
    from memproof.models.core import MemoryRecord, MemoryScope
    record = MemoryRecord(
        id="demo-1",
        content="User prefers SMS",
        scope=MemoryScope(tenant_id="acme", project_id="notifications", agent_id="a1"),
        tags=["sms"],
        metadata={},
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    created = await adapter.create(record)
    print(f"  Created: {created.id}")

    fetched = await adapter.get("demo-1")
    print(f"  Fetched: {fetched.content}")

    results = await adapter.search("SMS", None)
    print(f"  Search: {len(results)} hit(s)")

    await adapter.delete("demo-1")
    print(f"  Deleted: demo-1")

if __name__ == "__main__":
    asyncio.run(main())
