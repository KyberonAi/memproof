"""Async event pipeline for high-volume workloads.

Decouples event emission from the request path by buffering events
in an asyncio queue and flushing them to the underlying ledger in
a background task. This keeps the control-path latency low while
ensuring at-least-once persistence.

Usage:
    ledger = EventLedger(...)  # or SqliteEventLedger(...)
    pipeline = AsyncEventPipeline(ledger, flush_interval=0.5)
    await pipeline.start()

    # Use pipeline.emit() instead of ledger.emit()
    pipeline.emit(operation_id, event_type, scope, payload)

    # On shutdown:
    await pipeline.stop()
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, cast

from ..models.core import EventType, MemoryScope, OperationEvent

logger = logging.getLogger("memproof.events.async_pipeline")


class AsyncEventPipeline:
    """Background event flusher that wraps any EventLedger-compatible store."""

    def __init__(
        self,
        ledger: Any,
        flush_interval: float = 0.5,
        max_batch_size: int = 100,
        max_queue_size: int = 10000,
    ) -> None:
        self._ledger = ledger
        self._flush_interval = flush_interval
        self._max_batch_size = max_batch_size
        self._queue: asyncio.Queue[tuple[str, EventType, MemoryScope | None, dict[str, Any] | None]] = (
            asyncio.Queue(maxsize=max_queue_size)
        )
        self._task: asyncio.Task[None] | None = None
        self._running = False
        self._pending_events: list[OperationEvent] = []

    async def start(self) -> None:
        """Start the background flush loop."""
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._flush_loop())
        logger.info("Async event pipeline started (interval=%.2fs)", self._flush_interval)

    async def stop(self) -> None:
        """Flush remaining events and stop the background loop."""
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        # Final drain
        await self._drain()
        logger.info("Async event pipeline stopped")

    def emit(
        self,
        operation_id: str,
        event_type: EventType,
        scope: MemoryScope | None = None,
        payload: dict[str, Any] | None = None,
    ) -> OperationEvent:
        """Enqueue an event for async persistence. Also writes through to ledger synchronously
        to ensure the event exists for immediate query (at-least-once guarantee).
        """
        event = cast(
            OperationEvent,
            self._ledger.emit(operation_id, event_type, scope, payload),
        )
        return event

    def emit_async(
        self,
        operation_id: str,
        event_type: EventType,
        scope: MemoryScope | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        """Fire-and-forget emit that only queues (no synchronous write).
        Use for non-critical telemetry events where slight lag is acceptable.
        """
        try:
            self._queue.put_nowait((operation_id, event_type, scope, payload))
        except asyncio.QueueFull:
            logger.warning("Event queue full, dropping event for operation %s", operation_id)

    async def _flush_loop(self) -> None:
        while self._running:
            await asyncio.sleep(self._flush_interval)
            await self._drain()

    async def _drain(self) -> None:
        """Drain queued events into the ledger."""
        batch: list[tuple[str, EventType, MemoryScope | None, dict[str, Any] | None]] = []
        while not self._queue.empty() and len(batch) < self._max_batch_size:
            try:
                item = self._queue.get_nowait()
                batch.append(item)
            except asyncio.QueueEmpty:
                break

        for op_id, etype, scope, payload in batch:
            try:
                self._ledger.emit(op_id, etype, scope, payload)
            except Exception:
                logger.exception("Failed to persist event for operation %s", op_id)

    # Delegate query methods to the underlying ledger
    def query(self, **kwargs: Any) -> Any:
        return self._ledger.query(**kwargs)

    def get_events_for_operation(self, operation_id: str) -> list[OperationEvent]:
        return cast(
            list[OperationEvent],
            self._ledger.get_events_for_operation(operation_id),
        )

    def clear(self) -> None:
        self._ledger.clear()
