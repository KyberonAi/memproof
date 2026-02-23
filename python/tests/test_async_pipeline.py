"""Tests for async event pipeline."""

from __future__ import annotations

import pytest

from memproof.events.async_pipeline import AsyncEventPipeline
from memproof.events.ledger import EventLedger
from memproof.models.core import EventType, MemoryScope


@pytest.fixture
def ledger():
    return EventLedger("1.0.0")


@pytest.fixture
def scope():
    return MemoryScope(tenant_id="t1", project_id="p1", agent_id="a1")


class TestAsyncPipeline:
    async def test_emit_writes_through(self, ledger, scope):
        pipeline = AsyncEventPipeline(ledger, flush_interval=10.0)
        event = pipeline.emit("op-1", EventType.received, scope)
        assert event.event_id.startswith("evt-")
        events = pipeline.get_events_for_operation("op-1")
        assert len(events) == 1

    async def test_start_and_stop(self, ledger):
        pipeline = AsyncEventPipeline(ledger, flush_interval=0.05)
        await pipeline.start()
        assert pipeline._running is True
        await pipeline.stop()
        assert pipeline._running is False

    async def test_stop_drains_queue(self, ledger, scope):
        pipeline = AsyncEventPipeline(ledger, flush_interval=10.0)
        await pipeline.start()
        pipeline.emit_async("op-1", EventType.received, scope)
        pipeline.emit_async("op-2", EventType.received, scope)
        await pipeline.stop()
        events, _ = ledger.query()
        op_ids = {e.operation_id for e in events}
        assert "op-1" in op_ids
        assert "op-2" in op_ids

    async def test_emit_async_drops_when_full(self, ledger, scope):
        pipeline = AsyncEventPipeline(ledger, flush_interval=10.0, max_queue_size=2)
        pipeline.emit_async("op-1", EventType.received, scope)
        pipeline.emit_async("op-2", EventType.received, scope)
        pipeline.emit_async("op-3", EventType.received, scope)  # dropped
        assert pipeline._queue.qsize() == 2
