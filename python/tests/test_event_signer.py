"""Tests for event signer module."""

from __future__ import annotations

import pytest

from memproof.events.signer import EventSigner


@pytest.fixture
def signer():
    return EventSigner("my-secret-key-for-testing")


class TestEventSigner:
    def test_empty_key_raises(self):
        with pytest.raises(ValueError):
            EventSigner("")

    def test_sign_returns_prefixed_hex(self, signer):
        sig = signer.sign({"event_id": "evt-1"})
        assert sig.startswith("hmac-sha256:")
        assert len(sig.split(":", 1)[1]) == 64

    def test_same_data_same_signature(self, signer):
        data = {"event_id": "evt-1"}
        assert signer.sign(data) == signer.sign(data)

    def test_different_data_different_signature(self, signer):
        assert signer.sign({"event_id": "evt-1"}) != signer.sign({"event_id": "evt-2"})

    def test_verify_valid(self, signer):
        data = {"event_id": "evt-1"}
        sig = signer.sign(data)
        assert signer.verify(data, sig) is True

    def test_verify_tampered_data(self, signer):
        sig = signer.sign({"event_id": "evt-1"})
        assert signer.verify({"event_id": "evt-2"}, sig) is False

    def test_verify_wrong_algorithm(self, signer):
        assert signer.verify({"event_id": "evt-1"}, "sha256:abc") is False

    def test_verify_no_colon(self, signer):
        assert signer.verify({"event_id": "evt-1"}, "invalid") is False

    def test_different_key_fails(self):
        data = {"event_id": "evt-1"}
        s1 = EventSigner("key-a")
        s2 = EventSigner("key-b")
        sig = s1.sign(data)
        assert s2.verify(data, sig) is False
