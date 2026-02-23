"""Security regression tests for Memproof public API behavior."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from memproof import Memproof, MemproofError


def _scope() -> dict[str, str]:
    return {
        "tenant_id": "tenant-1",
        "project_id": "project-1",
        "agent_id": "agent-1",
    }


def _ctx() -> dict[str, object]:
    return {
        "actor_type": "agent",
        "actor_id": "agent-1",
        "source": "langgraph",
        "timestamp": datetime.now(timezone.utc),
    }


@pytest.mark.asyncio
async def test_auth_hook_blocks_update_and_forget(
    policy_path: str,
    policy_schema_path: str,
) -> None:
    async def auth_hook(context: dict[str, object]) -> bool:
        return context["operation_type"] not in {"update", "forget"}

    mp = Memproof(
        policy=policy_path,
        adapter="in_memory",
        policy_schema_path=policy_schema_path,
        auth_hook=auth_hook,
    )
    created = await mp.remember("seed content", _scope(), _ctx())
    memory_id = created.memory.memory_id if created.memory else ""

    with pytest.raises(MemproofError) as update_error:
        await mp.update(memory_id, _ctx(), content="blocked update")
    assert update_error.value.code == "AUTH_DENIED"

    with pytest.raises(MemproofError) as forget_error:
        await mp.forget(memory_id, _ctx())
    assert forget_error.value.code == "AUTH_DENIED"


@pytest.mark.asyncio
async def test_content_is_redacted_before_storage(
    policy_path: str,
    policy_schema_path: str,
) -> None:
    mp = Memproof(
        policy=policy_path,
        adapter="in_memory",
        policy_schema_path=policy_schema_path,
    )

    created = await mp.remember(
        "Contact jane@example.com for updates",
        _scope(),
        _ctx(),
    )
    assert created.memory is not None
    assert "[EMAIL_REDACTED]" in created.memory.content
    assert "jane@example.com" not in created.memory.content

    fetched = await mp.get(created.memory.memory_id)
    assert "[EMAIL_REDACTED]" in fetched.content
    assert "jane@example.com" not in fetched.content

    updated = await mp.update(
        created.memory.memory_id,
        _ctx(),
        content="User SSN 123-45-6789",
    )
    assert updated.memory is not None
    assert "[SSN_REDACTED]" in updated.memory.content
    assert "123-45-6789" not in updated.memory.content
