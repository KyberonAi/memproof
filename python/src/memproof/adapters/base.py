"""Base adapter interface for memory providers."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from ..models.core import MemoryRecord, MemorySearchHit


class AdapterError(Exception):
    """Base adapter error with canonical error code."""

    def __init__(self, code: str, message: str, provider: str = "") -> None:
        self.code = code
        self.message = message
        self.provider = provider
        super().__init__(message)


class MemoryAdapter(ABC):
    """Adapter contract per ARCHITECTURE.md section 6."""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        ...

    @abstractmethod
    async def create_memory(self, memory: MemoryRecord) -> MemoryRecord:
        """Persist a new memory record. Return the stored record."""
        ...

    @abstractmethod
    async def update_memory(self, memory_id: str, patch: dict[str, Any]) -> MemoryRecord:
        """Apply partial update to a memory record."""
        ...

    @abstractmethod
    async def delete_memory(self, memory_id: str) -> bool:
        """Delete a memory record. Return True if deleted."""
        ...

    @abstractmethod
    async def get_memory(self, memory_id: str) -> MemoryRecord | None:
        """Retrieve a memory record by ID."""
        ...

    @abstractmethod
    async def search_memories(
        self, query: str, scope: dict[str, Any], limit: int = 20, filters: dict[str, Any] | None = None
    ) -> list[MemorySearchHit]:
        """Search memories. Return ranked hits."""
        ...
