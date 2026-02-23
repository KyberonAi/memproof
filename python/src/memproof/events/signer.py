"""Event signature module for tamper-evident event payload integrity.

Uses HMAC-SHA256 to sign event payloads, providing tamper evidence
beyond the append-only ledger. Each event's full JSON representation
is signed with a configurable secret key.

For production use, the signing_key should be sourced from a secrets
manager (e.g., AWS Secrets Manager, Vault). The verify method allows
auditing tools to validate event integrity at any time.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from typing import Any


class EventSigner:
    """HMAC-SHA256 event signer for tamper evidence."""

    ALGORITHM = "hmac-sha256"

    def __init__(self, signing_key: str) -> None:
        if not signing_key:
            raise ValueError("signing_key must not be empty")
        self._key = signing_key.encode("utf-8")

    def sign(self, event_data: dict[str, Any]) -> str:
        """Produce an HMAC-SHA256 signature of the canonical JSON payload."""
        canonical = json.dumps(event_data, sort_keys=True, default=str)
        sig = hmac.new(self._key, canonical.encode("utf-8"), hashlib.sha256).hexdigest()
        return f"{self.ALGORITHM}:{sig}"

    def verify(self, event_data: dict[str, Any], signature: str) -> bool:
        """Verify a previously-produced signature against event data."""
        if ":" not in signature:
            return False
        algo, sig_hex = signature.split(":", 1)
        if algo != self.ALGORITHM:
            return False
        expected = self.sign(event_data)
        return hmac.compare_digest(expected, signature)
