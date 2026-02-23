"""Event ledger for operation lifecycle events."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from ..models.core import (
    EventType,
    MemoryScope,
    OperationEvent,
)


class EventLedger:
    """Append-only event ledger. In-memory for OSS; production would use durable store."""

    def __init__(self, schema_version: str = "1.0.0") -> None:
        self._events: list[OperationEvent] = []
        self._schema_version = schema_version

    def emit(
        self,
        operation_id: str,
        event_type: EventType,
        scope: MemoryScope | None = None,
        payload: dict[str, Any] | None = None,
    ) -> OperationEvent:
        event = OperationEvent(
            event_id=f"evt-{uuid.uuid4().hex[:16]}",
            schema_version=self._schema_version,
            operation_id=operation_id,
            event_type=event_type,
            timestamp=datetime.now(timezone.utc),
            tenant_id=scope.tenant_id if scope else None,
            project_id=scope.project_id if scope else None,
            payload=payload,
        )
        self._events.append(event)
        return event

    def query(
        self,
        operation_id: str | None = None,
        tenant_id: str | None = None,
        project_id: str | None = None,
        event_type: EventType | None = None,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        limit: int = 100,
        cursor: str | None = None,
    ) -> tuple[list[OperationEvent], str | None]:
        """Query events with filtering and cursor-based pagination."""
        filtered = self._events

        if operation_id:
            filtered = [e for e in filtered if e.operation_id == operation_id]
        if tenant_id:
            filtered = [e for e in filtered if e.tenant_id == tenant_id]
        if project_id:
            filtered = [e for e in filtered if e.project_id == project_id]
        if event_type:
            filtered = [e for e in filtered if e.event_type == event_type]
        if from_time:
            filtered = [e for e in filtered if e.timestamp >= from_time]
        if to_time:
            filtered = [e for e in filtered if e.timestamp <= to_time]

        # Cursor-based pagination (cursor = event_id to start after)
        if cursor:
            idx = next(
                (i for i, e in enumerate(filtered) if e.event_id == cursor),
                -1,
            )
            if idx >= 0:
                filtered = filtered[idx + 1 :]

        has_more = len(filtered) > limit
        page = filtered[:limit]
        next_cursor = page[-1].event_id if has_more and page else None

        return page, next_cursor

    def get_events_for_operation(self, operation_id: str) -> list[OperationEvent]:
        return [e for e in self._events if e.operation_id == operation_id]

    def clear(self) -> None:
        self._events.clear()
