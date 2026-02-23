"""Canonical error codes and exception classes for Memproof."""

from __future__ import annotations

from typing import Any


class MemproofError(Exception):
    """Base exception for Memproof errors."""

    def __init__(
        self,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ):
        self.code = code
        self.message = message
        self.details = details
        super().__init__(message)


class ValidationError(MemproofError):
    def __init__(self, message: str, details: dict[str, Any] | None = None):
        super().__init__("VALIDATION_ERROR", message, details)


class NotFoundError(MemproofError):
    def __init__(self, message: str = "Not found"):
        super().__init__("NOT_FOUND", message)


class ConflictError(MemproofError):
    def __init__(self, message: str = "Conflict", details: dict[str, Any] | None = None):
        super().__init__("CONFLICT", message, details)


class PolicyDeniedError(MemproofError):
    def __init__(
        self,
        message: str = "Operation denied by policy rule.",
        details: dict[str, Any] | None = None,
    ):
        super().__init__("POLICY_DENIED", message, details)


class QuarantinedError(MemproofError):
    def __init__(
        self,
        message: str = "Operation quarantined.",
        details: dict[str, Any] | None = None,
    ):
        super().__init__("QUARANTINED", message, details)


class ApprovalDeniedError(MemproofError):
    def __init__(
        self,
        message: str = "Approval denied.",
        details: dict[str, Any] | None = None,
    ):
        super().__init__("APPROVAL_DENIED", message, details)


class ProviderUnavailableError(MemproofError):
    def __init__(self, message: str = "Provider unavailable"):
        super().__init__("PROVIDER_UNAVAILABLE", message)


class InternalError(MemproofError):
    def __init__(self, message: str = "Internal error"):
        super().__init__("INTERNAL_ERROR", message)
