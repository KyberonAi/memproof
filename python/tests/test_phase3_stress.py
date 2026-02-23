"""Phase 3 stress tests for event pipeline and in-memory adapters."""

from __future__ import annotations

import time
from datetime import datetime, timezone

import pytest

from memproof.adapters.in_memory import InMemoryAdapter
from memproof.events.async_pipeline import AsyncEventPipeline
from memproof.events.ledger import EventLedger
from memproof.models.core import EventType, MemoryRecord, MemoryScope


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


@pytest.mark.asyncio
async def test_async_event_pipeline_high_volume_flush() -> None:
    total = 2000
    ledger = EventLedger("1.0.0")
    pipeline = AsyncEventPipeline(
        ledger=ledger,
        flush_interval=0.01,
        max_batch_size=total,
        max_queue_size=total,
    )

    await pipeline.start()
    for i in range(total):
        pipeline.emit_async(
            operation_id=f"op-stress-{i}",
            event_type=EventType.received,
            scope=_scope(),
        )
    await pipeline.stop()

    events, _ = ledger.query(limit=total + 10)
    assert len(events) == total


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
