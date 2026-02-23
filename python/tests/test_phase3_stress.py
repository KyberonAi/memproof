"""Phase 3 stress tests for Trailproof event pipeline and in-memory adapters."""

from __future__ import annotations

import time
from datetime import datetime, timezone

import pytest
from trailproof import Trailproof

from memproof.adapters.in_memory import InMemoryAdapter
from memproof.models.core import MemoryRecord, MemoryScope


def _scope() -> MemoryScope:
    return MemoryScope(
        tenant_id="tenant-stress",
        project_id="project-stress",
        agent_id="agent-stress",
    )


def _memory(memory_id: str, content: str) -> MemoryRecord:
    now = datetime.now(timezone.utc)
    return MemoryRecord(
        memory_id=memory_id,
        content=content,
        tags=["bench"],
        scope=_scope(),
        metadata={},
        created_at=now,
        updated_at=now,
    )


def test_trailproof_high_volume_emit_and_verify() -> None:
    """Emit 2000 events into Trailproof and verify the hash chain is intact."""
    total = 2000
    tp = Trailproof(store="memory")

    for i in range(total):
        tp.emit(
            event_type="memproof.pipeline.received",
            actor_id="stress-agent",
            tenant_id="tenant-stress",
            payload={"index": i},
            trace_id=f"op-stress-{i}",
        )

    result = tp.verify()
    assert result.intact is True
    assert result.total == total

    qr = tp.query(event_type="memproof.pipeline.received", limit=total + 10)
    assert len(qr.events) == total


@pytest.mark.asyncio
async def test_in_memory_adapter_bulk_crud_load() -> None:
    total = 750
    adapter = InMemoryAdapter()
    scope = _scope().model_dump(mode="json")
    start = time.perf_counter()

    for i in range(total):
        await adapter.create_memory(_memory(f"stress-{i}", f"stress content {i}"))

    for i in range(total):
        await adapter.update_memory(
            f"stress-{i}",
            {"content": f"updated stress content {i}"},
        )

    hits = await adapter.search_memories(
        query="updated stress content",
        scope=scope,
        limit=total,
    )
    assert len(hits) == total

    for i in range(total):
        await adapter.delete_memory(f"stress-{i}")

    elapsed_ms = (time.perf_counter() - start) * 1000
    assert elapsed_ms < 20000
