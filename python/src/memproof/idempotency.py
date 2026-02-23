"""Idempotency key store for mutation operations."""

from __future__ import annotations

import hashlib
import json
from typing import Any


class IdempotencyStore:
    """In-memory idempotency store. Production would use Redis/DB."""

    def __init__(self) -> None:
        self._store: dict[str, tuple[str, Any]] = {}  # key -> (body_hash, response)

    def _hash_body(self, body: dict[str, Any]) -> str:
        canonical = json.dumps(body, sort_keys=True, default=str)
        return hashlib.sha256(canonical.encode()).hexdigest()

    def check(self, key: str, body: dict[str, Any]) -> tuple[bool, Any]:
        """Check idempotency. Returns (is_duplicate, cached_response).

        Raises ConflictError semantics if key exists with different body.
        """
        if key not in self._store:
            return False, None

        stored_hash, stored_response = self._store[key]
        current_hash = self._hash_body(body)

        if stored_hash != current_hash:
            return True, None  # conflict: different body

        return True, stored_response  # duplicate: same body

    def store(self, key: str, body: dict[str, Any], response: Any) -> None:
        self._store[key] = (self._hash_body(body), response)

    def clear(self) -> None:
        self._store.clear()
