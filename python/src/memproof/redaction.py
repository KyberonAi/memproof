"""Content redaction hook for Memproof.

Applies configurable redaction patterns to content before persistence
and event emission, preventing sensitive data leakage into memory
stores and audit logs.

Usage:
    from memproof.redaction import ContentRedactor, RedactionPattern

    redactor = ContentRedactor([
        RedactionPattern(r"\\b\\d{3}-\\d{2}-\\d{4}\\b", "[SSN_REDACTED]", "SSN"),
        RedactionPattern(r"\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b", "[EMAIL_REDACTED]", "Email"),
    ])

    safe_content, redactions = redactor.redact("My SSN is 123-45-6789 and email john@test.com")
    # safe_content = "My SSN is [SSN_REDACTED] and email [EMAIL_REDACTED]"
    # redactions = [{"pattern": "SSN", "count": 1}, {"pattern": "Email", "count": 1}]
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any


@dataclass
class RedactionPattern:
    """A named redaction pattern with replacement text."""
    regex: str
    replacement: str
    name: str
    _compiled: re.Pattern[str] = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self._compiled = re.compile(self.regex, re.IGNORECASE)


@dataclass
class RedactionResult:
    """Result of a redaction operation."""
    original_length: int
    redacted_length: int
    redactions: list[dict[str, Any]]
    was_redacted: bool


# Default patterns matching the risk engine's PII/secret detection
DEFAULT_PATTERNS: list[RedactionPattern] = [
    RedactionPattern(r"\b\d{3}-\d{2}-\d{4}\b", "[SSN_REDACTED]", "SSN"),
    RedactionPattern(
        r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
        "[EMAIL_REDACTED]",
        "Email",
    ),
    RedactionPattern(
        r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b",
        "[CARD_REDACTED]",
        "CreditCard",
    ),
    RedactionPattern(
        r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b",
        "[PHONE_REDACTED]",
        "Phone",
    ),
    RedactionPattern(
        r"(api[_-]?key|secret|token|password|credential)\s*[:=]\s*\S+",
        r"\1: [SECRET_REDACTED]",
        "Secret",
    ),
    RedactionPattern(r"bearer\s+[a-zA-Z0-9._\-]+", "Bearer [TOKEN_REDACTED]", "BearerToken"),
    RedactionPattern(r"sk-[a-zA-Z0-9]{20,}", "[APIKEY_REDACTED]", "APIKey"),
]


class ContentRedactor:
    """Applies redaction patterns to content before persistence."""

    def __init__(
        self,
        patterns: list[RedactionPattern] | None = None,
        *,
        use_defaults: bool = True,
    ) -> None:
        self._patterns: list[RedactionPattern] = []
        if use_defaults:
            self._patterns.extend(DEFAULT_PATTERNS)
        if patterns:
            self._patterns.extend(patterns)

    def redact(self, content: str) -> tuple[str, RedactionResult]:
        """Apply all patterns to content. Returns (redacted_content, result)."""
        original_length = len(content)
        redacted = content
        redaction_info: list[dict[str, Any]] = []

        for pattern in self._patterns:
            matches = pattern._compiled.findall(redacted)
            if matches:
                redacted = pattern._compiled.sub(pattern.replacement, redacted)
                redaction_info.append({
                    "pattern": pattern.name,
                    "count": len(matches),
                })

        result = RedactionResult(
            original_length=original_length,
            redacted_length=len(redacted),
            redactions=redaction_info,
            was_redacted=len(redaction_info) > 0,
        )
        return redacted, result

    def add_pattern(self, pattern: RedactionPattern) -> None:
        """Add a custom redaction pattern."""
        self._patterns.append(pattern)

    @property
    def pattern_count(self) -> int:
        return len(self._patterns)
