"""Tests for Memproof auth middleware hooks."""


from memproof.auth import AuthHook, BearerTokenAuth, ScopeAuth, CompositeAuth


# ---- Helpers ---------------------------------------------------------------

def _ctx(actor_id: str = "agent-1", tenant_id: str = "t1", project_id: str = "p1",
         token: str | None = None):
    """Build a minimal auth context dict."""
    ctx = {
        "actor_type": "agent",
        "actor_id": actor_id,
        "source": "test",
        "scope": {"tenant_id": tenant_id, "project_id": project_id},
        "operation_type": "create",
    }
    if token:
        ctx["metadata"] = {"token": token}
    return ctx


# ---- BearerTokenAuth -------------------------------------------------------

class TestBearerTokenAuth:
    def test_valid_token_by_actor_id(self):
        auth = BearerTokenAuth(valid_tokens={"tok-abc"})
        assert auth(_ctx(actor_id="tok-abc")) is True

    def test_invalid_token_by_actor_id(self):
        auth = BearerTokenAuth(valid_tokens={"tok-abc"})
        assert auth(_ctx(actor_id="tok-wrong")) is False

    def test_valid_token_by_metadata(self):
        auth = BearerTokenAuth(valid_tokens={"tok-meta"})
        assert auth(_ctx(actor_id="unknown", token="tok-meta")) is True

    def test_empty_tokens_deny_all(self):
        auth = BearerTokenAuth()
        assert auth(_ctx()) is False

    def test_add_token(self):
        auth = BearerTokenAuth()
        assert auth(_ctx(actor_id="new-tok")) is False
        auth.add_token("new-tok")
        assert auth(_ctx(actor_id="new-tok")) is True

    def test_revoke_token(self):
        auth = BearerTokenAuth(valid_tokens={"tok-abc"})
        assert auth(_ctx(actor_id="tok-abc")) is True
        auth.revoke_token("tok-abc")
        assert auth(_ctx(actor_id="tok-abc")) is False

    def test_revoke_missing_token_no_error(self):
        auth = BearerTokenAuth()
        auth.revoke_token("nonexistent")  # Should not raise


# ---- ScopeAuth -------------------------------------------------------------

class TestScopeAuth:
    def test_granted_scope_allows(self):
        auth = ScopeAuth()
        auth.grant("agent-1", "t1", "p1")
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1", project_id="p1")) is True

    def test_ungranted_actor_denied(self):
        auth = ScopeAuth()
        assert auth(_ctx(actor_id="agent-1")) is False

    def test_wrong_tenant_denied(self):
        auth = ScopeAuth()
        auth.grant("agent-1", "t1", "p1")
        assert auth(_ctx(actor_id="agent-1", tenant_id="t2", project_id="p1")) is False

    def test_tenant_only_grant_allows_any_project(self):
        auth = ScopeAuth()
        auth.grant("agent-1", "t1")  # No project restriction
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1", project_id="p1")) is True
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1", project_id="p99")) is True

    def test_revoke_removes_all_scopes(self):
        auth = ScopeAuth()
        auth.grant("agent-1", "t1", "p1")
        auth.grant("agent-1", "t2", "p2")
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1", project_id="p1")) is True
        auth.revoke("agent-1")
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1", project_id="p1")) is False

    def test_multiple_actors(self):
        auth = ScopeAuth()
        auth.grant("agent-1", "t1")
        auth.grant("agent-2", "t2")
        assert auth(_ctx(actor_id="agent-1", tenant_id="t1")) is True
        assert auth(_ctx(actor_id="agent-1", tenant_id="t2")) is False
        assert auth(_ctx(actor_id="agent-2", tenant_id="t2")) is True


# ---- CompositeAuth ---------------------------------------------------------

class TestCompositeAuth:
    def test_all_pass(self):
        auth = CompositeAuth(lambda ctx: True, lambda ctx: True)
        assert auth(_ctx()) is True

    def test_one_fails(self):
        auth = CompositeAuth(lambda ctx: True, lambda ctx: False)
        assert auth(_ctx()) is False

    def test_empty_hooks_pass(self):
        auth = CompositeAuth()
        assert auth(_ctx()) is True

    def test_add_hook(self):
        auth = CompositeAuth(lambda ctx: True)
        assert auth(_ctx()) is True
        auth.add(lambda ctx: False)
        assert auth(_ctx()) is False

    def test_bearer_plus_scope(self):
        """Integration: BearerTokenAuth + ScopeAuth as composite."""
        bearer = BearerTokenAuth(valid_tokens={"tok-abc"})
        scope = ScopeAuth()
        scope.grant("tok-abc", "t1", "p1")
        auth = CompositeAuth(bearer, scope)

        # Both pass
        assert auth(_ctx(actor_id="tok-abc", tenant_id="t1", project_id="p1")) is True
        # Token valid but wrong scope
        assert auth(_ctx(actor_id="tok-abc", tenant_id="t2", project_id="p1")) is False
        # Right scope but invalid token
        assert auth(_ctx(actor_id="unknown", tenant_id="t1", project_id="p1")) is False


# ---- Protocol conformance --------------------------------------------------

class TestAuthHookProtocol:
    def test_bearer_is_auth_hook(self):
        auth = BearerTokenAuth()
        assert isinstance(auth, AuthHook)

    def test_scope_is_auth_hook(self):
        auth = ScopeAuth()
        assert isinstance(auth, AuthHook)

    def test_composite_is_auth_hook(self):
        auth = CompositeAuth()
        assert isinstance(auth, AuthHook)

    def test_lambda_is_auth_hook(self):
        hook = lambda ctx: True  # noqa: E731
        assert isinstance(hook, AuthHook)
