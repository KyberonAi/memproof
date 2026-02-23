"""Memproof Python Quickstart Example.

Run: python quickstart_python.py
"""
import asyncio
from memproof import Memproof

async def main():
    mp = Memproof(policy="memproof.yaml")  # Uses example policy in this directory

    # Create a memory
    result = await mp.remember(
        content="User prefers dark mode",
        scope={"tenant_id": "acme", "project_id": "chatbot", "agent_id": "a1"},
        context={"actor_type": "agent", "actor_id": "a1", "source": "example", "timestamp": "2025-01-01T00:00:00Z"},
        tags=["preference", "ui"],
    )
    print(f"Created: {result.operation_id} — status: {result.status}")
    print(f"  Memory ID: {result.memory_id}")
    print(f"  Risk score: {result.risk_score}")

    # Search
    search = await mp.search(
        query="dark mode",
        scope={"tenant_id": "acme", "project_id": "chatbot", "agent_id": "a1"},
        context={"actor_type": "agent", "actor_id": "a1", "source": "example", "timestamp": "2025-01-01T00:00:00Z"},
    )
    print(f"\nSearch: {search.total_count} result(s)")
    for hit in search.hits:
        print(f"  [{hit.score:.2f}] {hit.memory.content}")

    # Update
    update = await mp.update(
        memory_id=result.memory_id,
        context={"actor_type": "agent", "actor_id": "a1", "source": "example", "timestamp": "2025-01-01T00:00:00Z"},
        content="User prefers dark mode with purple accents",
    )
    print(f"\nUpdated: {update.operation_id} — status: {update.status}")

    # Delete
    delete = await mp.forget(
        memory_id=result.memory_id,
        context={"actor_type": "agent", "actor_id": "a1", "source": "example", "timestamp": "2025-01-01T00:00:00Z"},
    )
    print(f"\nDeleted: {delete.operation_id} — status: {delete.status}")

if __name__ == "__main__":
    asyncio.run(main())
