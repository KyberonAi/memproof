"""SQLite-backed durable event ledger for Memproof.

Provides at-least-once persistence for operation lifecycle events
using an append-only SQLite database. Suitable for single-node
deployments and local development. Production multi-node setups
should use a shared durable store (Postgres, DynamoDB, etc.)
via a custom EventLedger subclass.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any

from ..models.core import EventType, MemoryScope, OperationEvent


_CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS events (
    event_id       TEXT PRIMARY KEY,
    schema_version TEXT NOT NULL,
    operation_id   TEXT NOT NULL,
    event_type     TEXT NOT NULL,
    timestamp      TEXT NOT NULL,
    tenant_id      TEXT,
    project_id     TEXT,
    payload        TEXT,
    signature      TEXT
);
"""

_CREATE_INDEXES = """
CREATE INDEX IF NOT EXISTS idx_events_operation ON events(operation_id);
CREATE INDEX IF NOT EXISTS idx_events_tenant    ON events(tenant_id);
CREATE INDEX IF NOT EXISTS idx_events_type      ON events(event_type);
CREATE INDEX IF NOT EXISTS idx_events_ts        ON events(timestamp);
"""


class SqliteEventLedger:
    """Append-only SQLite-backed event ledger with durable persistence."""

    def __init__(
        self,
        schema_version: str = "1.0.0",
        db_path: str = "memproof_events.db",
        signer: Any | None = None,
    ) -> None:
        self._schema_version = schema_version
        self._db_path = db_path
        self._signer = signer  # optional EventSigner for tamper evidence
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.executescript(_CREATE_TABLE + _CREATE_INDEXES)
        self._conn.commit()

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

        sig = None
        if self._signer:
            sig = self._signer.sign(event.model_dump(mode="json"))

        self._conn.execute(
            """INSERT INTO events
               (event_id, schema_version, operation_id, event_type,
                timestamp, tenant_id, project_id, payload, signature)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                event.event_id,
                event.schema_version,
                event.operation_id,
                event.event_type.value,
                event.timestamp.isoformat(),
                event.tenant_id,
                event.project_id,
                json.dumps(payload) if payload else None,
                sig,
            ),
        )
        self._conn.commit()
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
        clauses: list[str] = []
        params: list[Any] = []

        if operation_id:
            clauses.append("operation_id = ?")
            params.append(operation_id)
        if tenant_id:
            clauses.append("tenant_id = ?")
            params.append(tenant_id)
        if project_id:
            clauses.append("project_id = ?")
            params.append(project_id)
        if event_type:
            clauses.append("event_type = ?")
            params.append(event_type.value)
        if from_time:
            clauses.append("timestamp >= ?")
            params.append(from_time.isoformat())
        if to_time:
            clauses.append("timestamp <= ?")
            params.append(to_time.isoformat())
        if cursor:
            # Use rowid of the cursor event for stable pagination
            clauses.append("rowid > (SELECT rowid FROM events WHERE event_id = ?)")
            params.append(cursor)

        where = " AND ".join(clauses) if clauses else "1=1"
        # Fetch one extra to detect if there's a next page
        sql = f"SELECT * FROM events WHERE {where} ORDER BY rowid ASC LIMIT ?"
        params.append(limit + 1)

        rows = self._conn.execute(sql, params).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]

        events = [self._row_to_event(r) for r in rows]
        next_cursor = events[-1].event_id if has_more and events else None
        return events, next_cursor

    def get_events_for_operation(self, operation_id: str) -> list[OperationEvent]:
        rows = self._conn.execute(
            "SELECT * FROM events WHERE operation_id = ? ORDER BY timestamp ASC",
            (operation_id,),
        ).fetchall()
        return [self._row_to_event(r) for r in rows]

    def get_signature(self, event_id: str) -> str | None:
        row = self._conn.execute(
            "SELECT signature FROM events WHERE event_id = ?", (event_id,)
        ).fetchone()
        return row[0] if row else None

    def clear(self) -> None:
        self._conn.execute("DELETE FROM events")
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()

    def _row_to_event(self, row: tuple[Any, ...]) -> OperationEvent:
        return OperationEvent(
            event_id=row[0],
            schema_version=row[1],
            operation_id=row[2],
            event_type=EventType(row[3]),
            timestamp=datetime.fromisoformat(row[4]),
            tenant_id=row[5],
            project_id=row[6],
            payload=json.loads(row[7]) if row[7] else None,
        )
