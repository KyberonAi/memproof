"""Quarantine store for blocked mutation payloads."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


class QuarantineEntry:
    def __init__(
        self,
        operation_id: str,
        payload: dict[str, Any],
        reason_codes: list[str],
        created_at: datetime | None = None,
    ) -> None:
        self.operation_id = operation_id
        self.payload = payload
        self.reason_codes = reason_codes
        self.created_at = created_at or datetime.now(timezone.utc)
        self.reviewed = False
        self.review_notes: str | None = None


class QuarantineStore:
    """In-memory quarantine store for OSS."""

    def __init__(self) -> None:
        self._entries: dict[str, QuarantineEntry] = {}

    def store(
        self,
        operation_id: str,
        payload: dict[str, Any],
        reason_codes: list[str],
    ) -> QuarantineEntry:
        entry = QuarantineEntry(
            operation_id=operation_id,
            payload=payload,
            reason_codes=reason_codes,
        )
        self._entries[operation_id] = entry
        return entry

    def get(self, operation_id: str) -> QuarantineEntry | None:
        return self._entries.get(operation_id)

    def list_pending(self) -> list[QuarantineEntry]:
        return [e for e in self._entries.values() if not e.reviewed]

    def mark_reviewed(self, operation_id: str, notes: str | None = None) -> bool:
        entry = self._entries.get(operation_id)
        if not entry:
            return False
        entry.reviewed = True
        entry.review_notes = notes
        return True

    def clear(self) -> None:
        self._entries.clear()
