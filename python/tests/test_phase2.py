"""Phase 2 tests for Memproof Python SDK.

Tests: mem0 adapter, policy hot-reload, content redaction.
"""

from pathlib import Path

import pytest

from memproof.adapters.mem0_adapter import Mem0Adapter
from memproof.policy.engine import PolicyEngine, load_policy
from memproof.policy.hot_reload import PolicyWatcher
from memproof.redaction import ContentRedactor, RedactionPattern


# ---- Test helpers ----------------------------------------------------------

EXAMPLES_DIR = Path(__file__).parent.parent.parent / "examples"
POLICY_PATH = str(EXAMPLES_DIR / "memproof.yaml")


def _make_memory():
    from memproof.models.core import MemoryRecord, MemoryScope
    from datetime import datetime, timezone

    return MemoryRecord(
        memory_id="mem-test-1",
        content="hello from mem0 adapter",
        tags=["test"],
        scope=MemoryScope(tenant_id="t1", project_id="p1", agent_id="a1"),
        metadata={},
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )


# ===========================================================================
# Mem0Adapter (in-memory fallback)
# ===========================================================================


class TestMem0AdapterInMemory:
    """Test Mem0Adapter using its in-memory fallback (no real mem0 client)."""

    @pytest.fixture
    def adapter(self):
        return Mem0Adapter()

    @pytest.mark.asyncio
    async def test_provider_name(self, adapter):
        assert adapter.provider_name == "mem0"

    @pytest.mark.asyncio
    async def test_create_and_get(self, adapter):
        mem = _make_memory()
        created = await adapter.create_memory(mem)
        assert created.memory_id == "mem-test-1"

        fetched = await adapter.get_memory("mem-test-1")
        assert fetched is not None
        assert fetched.content == "hello from mem0 adapter"

    @pytest.mark.asyncio
    async def test_update(self, adapter):
        mem = _make_memory()
        await adapter.create_memory(mem)
        updated = await adapter.update_memory("mem-test-1", {"content": "updated"})
        assert updated.content == "updated"

    @pytest.mark.asyncio
    async def test_delete(self, adapter):
        mem = _make_memory()
        await adapter.create_memory(mem)
        result = await adapter.delete_memory("mem-test-1")
        assert result is True

        gone = await adapter.get_memory("mem-test-1")
        assert gone is None

    @pytest.mark.asyncio
    async def test_search(self, adapter):
        mem = _make_memory()
        await adapter.create_memory(mem)
        hits = await adapter.search_memories("hello", {"tenant_id": "t1"})
        assert len(hits) >= 1
        assert hits[0].memory.content == "hello from mem0 adapter"

    @pytest.mark.asyncio
    async def test_conflict_on_duplicate(self, adapter):
        mem = _make_memory()
        await adapter.create_memory(mem)
        with pytest.raises(Exception):
            await adapter.create_memory(mem)

    @pytest.mark.asyncio
    async def test_not_found_on_delete(self, adapter):
        with pytest.raises(Exception):
            await adapter.delete_memory("nonexistent")


# ===========================================================================
# ContentRedactor
# ===========================================================================


class TestContentRedactor:
    def test_redact_ssn(self):
        redactor = ContentRedactor()
        text, result = redactor.redact("My SSN is 123-45-6789")
        assert "[SSN_REDACTED]" in text
        assert "123-45-6789" not in text
        assert result.was_redacted
        assert any(r["pattern"] == "SSN" for r in result.redactions)

    def test_redact_email(self):
        redactor = ContentRedactor()
        text, result = redactor.redact("Contact john@example.com")
        assert "[EMAIL_REDACTED]" in text
        assert "john@example.com" not in text

    def test_redact_credit_card(self):
        redactor = ContentRedactor()
        text, _ = redactor.redact("Card: 4111-1111-1111-1111")
        assert "[CARD_REDACTED]" in text

    def test_redact_api_key(self):
        redactor = ContentRedactor()
        text, _ = redactor.redact("key: sk-abcdefghijklmnopqrstuvwxyz")
        assert "[APIKEY_REDACTED]" in text

    def test_redact_bearer_token(self):
        redactor = ContentRedactor()
        text, _ = redactor.redact("Bearer eyJhbGciOiJIUzI1NiJ9.test")
        assert "[TOKEN_REDACTED]" in text

    def test_clean_content_unchanged(self):
        redactor = ContentRedactor()
        text, result = redactor.redact("User prefers dark mode")
        assert text == "User prefers dark mode"
        assert not result.was_redacted
        assert len(result.redactions) == 0

    def test_custom_patterns(self):
        redactor = ContentRedactor(
            [RedactionPattern(regex=r"\bfoo\b", replacement="[CUSTOM]", name="CustomFoo")],
            use_defaults=False,
        )
        text, result = redactor.redact("This is foo bar")
        assert text == "This is [CUSTOM] bar"
        assert result.redactions[0]["pattern"] == "CustomFoo"

    def test_multiple_patterns(self):
        redactor = ContentRedactor()
        text, result = redactor.redact(
            "SSN: 123-45-6789, email: alice@corp.io, key: sk-xyzxyzxyzxyzxyzxyzxyz123"
        )
        assert "[SSN_REDACTED]" in text
        assert "[EMAIL_REDACTED]" in text
        assert "[APIKEY_REDACTED]" in text
        assert len(result.redactions) >= 3

    def test_add_pattern(self):
        redactor = ContentRedactor(use_defaults=False)
        assert redactor.pattern_count == 0
        redactor.add_pattern(RedactionPattern(regex="test", replacement="[X]", name="T"))
        assert redactor.pattern_count == 1

    def test_default_patterns_loaded(self):
        redactor = ContentRedactor()
        assert redactor.pattern_count >= 7


# ===========================================================================
# PolicyWatcher
# ===========================================================================


class TestPolicyWatcher:
    def _write_policy(self, path, version="1.0", num_rules=1):
        content = f"""
version: "{version}"
mode: enforce
defaults:
  on_policy_miss: allow
risk_thresholds:
  low_max: 0.3
  medium_max: 0.6
  high_max: 0.8
  critical_max: 1.0
rules:
  - id: deny-empty-tenant
    description: Deny if tenant is empty
    priority: 1
    action: deny
    reason_codes: [EMPTY_TENANT]
    when:
      - field: scope.tenant_id
        operator: eq
        value: ""
"""
        if num_rules > 1:
            content += """
  - id: allow-search
    description: Allow search
    priority: 10
    action: allow
    reason_codes: [SAFE_SEARCH]
    when:
      - field: operation_type
        operator: eq
        value: search
"""
        Path(path).write_text(content)

    def test_detect_and_reload(self, tmp_path):
        policy_file = str(tmp_path / "test.yaml")
        self._write_policy(policy_file, "1.0")

        config = load_policy(policy_file)
        engine = PolicyEngine(config)
        assert engine.config.version == "1.0"

        reloaded_versions = []
        watcher = PolicyWatcher(
            engine,
            policy_file,
            on_reload=lambda cfg: reloaded_versions.append(cfg.version),
        )

        # No change yet
        assert watcher.check_and_reload() is False

        # Write new version
        self._write_policy(policy_file, "2.0", num_rules=2)

        # Should detect change
        assert watcher.check_and_reload() is True
        assert reloaded_versions == ["2.0"]
        assert engine.config.version == "2.0"
        assert len(engine.config.rules) == 2

    def test_start_stop(self, tmp_path):
        policy_file = str(tmp_path / "test.yaml")
        self._write_policy(policy_file)

        config = load_policy(policy_file)
        engine = PolicyEngine(config)
        watcher = PolicyWatcher(engine, policy_file, poll_interval=0.05)

        watcher.start()
        assert watcher.is_running

        watcher.stop()
        assert not watcher.is_running

    def test_error_callback_on_invalid(self, tmp_path):
        policy_file = str(tmp_path / "test.yaml")
        self._write_policy(policy_file)

        config = load_policy(policy_file)
        engine = PolicyEngine(config)

        errors = []
        watcher = PolicyWatcher(
            engine,
            policy_file,
            on_error=lambda e: errors.append(str(e)),
        )

        # Write invalid YAML
        Path(policy_file).write_text("this: is: [invalid")
        watcher.check_and_reload()
        assert len(errors) >= 1

    def test_no_reload_on_same_content(self, tmp_path):
        policy_file = str(tmp_path / "test.yaml")
        self._write_policy(policy_file)

        config = load_policy(policy_file)
        engine = PolicyEngine(config)
        watcher = PolicyWatcher(engine, policy_file)

        assert watcher.check_and_reload() is False
        assert watcher.check_and_reload() is False
