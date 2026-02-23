"""Tests for SQLite-backed durable event ledger."""

from __future__ import annotations

import os
import tempfile

import pytest

from memproof.events.sqlite_ledger import SqliteEventLedger
from memproof.events.signer import EventSigner
from memproof.models.core import EventType, MemoryScope


@pytest.fixture
def tmp_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    yield path
    try:
        os.unlink(path)
    except OSError:
        pass


@pytest.fixture
def ledger(tmp_db):
    led = SqliteEventLedger(schema_version="1.0.0", db_path=tmp_db)
    yield led
    led.close()


@pytest.fixture
def scope():
    return MemoryScope(tenant_id="t1", project_id="p1", agent_id="a1")


class TestSqliteEventLedgerEmit:
    def test_emit_creates_event(self, ledger, scope):
        event = ledger.emit("op-1", EventType.received, scope)
        assert event.event_id.startswith("evt-")
        assert event.operation_id == "op-1"

    def test_emit_persists_to_db(self, ledger, scope):
        ledger.emit("op-1", EventType.received, scope)
        events = ledger.get_events_for_operation("op-1")
        assert len(events) == 1

    def test_emit_with_payload(self, ledger, scope):
        ledger.emit("op-2", EventType.risk_assessed, scope, payload={"risk_score": 0.35})
        events = ledger.get_events_for_operation("op-2")
        assert events[0].payload == {"risk_score": 0.35}


class TestSqliteEventLedgerQuery:
    def test_query_by_operation_id(self, ledger, scope):
        ledger.emit("op-1", EventType.received, scope)
        ledger.emit("op-2", EventType.received, scope)
        events, cursor = ledger.query(operation_id="op-1")
        assert len(events) == 1

    def test_query_pagination(self, ledger, scope):
        for i in range(5):
            ledger.emit(f"op-{i}", EventType.received, scope)
        events, cursor = ledger.query(limit=3)
        assert len(events) == 3
        assert cursor is not None
        events2, cursor2 = ledger.query(limit=3, cursor=cursor)
        assert len(events2) == 2
        assert cursor2 is None


class TestSqliteEventLedgerPersistence:
    def test_data_survives_close_and_reopen(self, tmp_db, scope):
        led1 = SqliteEventLedger(db_path=tmp_db)
        led1.emit("op-1", EventType.received, scope)
        led1.close()
        led2 = SqliteEventLedger(db_path=tmp_db)
        events = led2.get_events_for_operation("op-1")
        led2.close()
        assert len(events) == 1


class TestSqliteEventLedgerWithSigner:
    def test_emit_stores_signature(self, tmp_db, scope):
        signer = EventSigner("test-secret-key")
        ledger = SqliteEventLedger(db_path=tmp_db, signer=signer)
        event = ledger.emit("op-1", EventType.received, scope)
        sig = ledger.get_signature(event.event_id)
        assert sig is not None
        assert sig.startswith("hmac-sha256:")
        ledger.close()
