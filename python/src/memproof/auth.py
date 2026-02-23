"""Auth middleware hooks for Memproof.

Provides a pluggable authentication/authorization layer that validates
callers before the control-path pipeline runs. Supports bearer token
validation and custom hook functions.

Usage:
    from memproof.auth import AuthHook, BearerTokenAuth

    # Simple bearer token validator
    auth = BearerTokenAuth(valid_tokens={"tok-abc123", "tok-xyz789"})

    mp = Memproof(policy="./memproof.yaml", auth_hook=auth)

    # Or use a custom function:
    async def my_auth(context):
        return context["actor_id"] in allowed_actors

    mp = Memproof(policy="./memproof.yaml", auth_hook=my_auth)
"""

from __future__ import annotations

from typing import Any, Callable, Protocol, runtime_checkable


@runtime_checkable
class AuthHook(Protocol):
    """Pluggable auth hook protocol.

    Implementations receive the operation context and scope, returning
    True to allow or False to deny. May also raise an exception with
    a specific denial message.
    """

    def __call__(self, context: dict[str, Any]) -> bool:
        ...


class BearerTokenAuth:
    """Simple bearer token validation.

    Validates that the actor_id (or a token in metadata) is in a set
    of valid tokens.
    """

    def __init__(
        self,
        valid_tokens: set[str] | None = None,
        token_field: str = "token",
    ) -> None:
        self._valid_tokens = valid_tokens or set()
        self._token_field = token_field

    def __call__(self, context: dict[str, Any]) -> bool:
        # Check metadata for token
        metadata = context.get("metadata") or {}
        token = metadata.get(self._token_field)
        if token and token in self._valid_tokens:
            return True

        # Fall back to checking actor_id as token
        actor_id = context.get("actor_id", "")
        return actor_id in self._valid_tokens

    def add_token(self, token: str) -> None:
        """Add a valid token."""
        self._valid_tokens.add(token)

    def revoke_token(self, token: str) -> None:
        """Revoke a token."""
        self._valid_tokens.discard(token)


class ScopeAuth:
    """Scope-based authorization.

    Validates that the caller has access to the requested tenant/project
    scope. Uses a mapping of actor_id → allowed scopes.
    """

    def __init__(
        self,
        allowed_scopes: dict[str, list[dict[str, str]]] | None = None,
    ) -> None:
        # actor_id → list of {"tenant_id": ..., "project_id": ...}
        self._allowed = allowed_scopes or {}

    def __call__(self, context: dict[str, Any]) -> bool:
        actor_id = context.get("actor_id", "")
        scope = context.get("scope", {})
        tenant_id = scope.get("tenant_id", "")
        project_id = scope.get("project_id", "")

        allowed = self._allowed.get(actor_id, [])
        for s in allowed:
            if s.get("tenant_id") == tenant_id:
                if not s.get("project_id") or s["project_id"] == project_id:
                    return True
        return False

    def grant(self, actor_id: str, tenant_id: str, project_id: str = "") -> None:
        """Grant an actor access to a scope."""
        if actor_id not in self._allowed:
            self._allowed[actor_id] = []
        self._allowed[actor_id].append({
            "tenant_id": tenant_id,
            "project_id": project_id,
        })

    def revoke(self, actor_id: str) -> None:
        """Revoke all access for an actor."""
        self._allowed.pop(actor_id, None)


class CompositeAuth:
    """Chain multiple auth hooks. All must pass (AND logic)."""

    def __init__(self, *hooks: AuthHook | Callable[..., bool]) -> None:
        self._hooks = list(hooks)

    def __call__(self, context: dict[str, Any]) -> bool:
        return all(hook(context) for hook in self._hooks)

    def add(self, hook: AuthHook | Callable[..., bool]) -> None:
        self._hooks.append(hook)
