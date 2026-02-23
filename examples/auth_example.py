"""Auth Middleware Example for Memproof.

Shows BearerTokenAuth, ScopeAuth, and CompositeAuth usage.

Run: python auth_example.py
"""
from memproof.auth import BearerTokenAuth, ScopeAuth, CompositeAuth

def main():
    # --- Bearer Token Auth ---
    print("=== Bearer Token Auth ===")
    bearer = BearerTokenAuth(valid_tokens={"tok-agent-1", "tok-agent-2"})

    ctx_valid = {
        "actor_type": "agent",
        "actor_id": "tok-agent-1",
        "source": "example",
        "scope": {"tenant_id": "acme", "project_id": "chatbot"},
        "operation_type": "create",
    }
    ctx_invalid = {**ctx_valid, "actor_id": "tok-unknown"}

    print(f"  Valid token: {bearer(ctx_valid)}")    # True
    print(f"  Invalid token: {bearer(ctx_invalid)}")  # False

    # Dynamic token management
    bearer.add_token("tok-agent-3")
    print(f"  After adding tok-agent-3: {bearer({**ctx_valid, 'actor_id': 'tok-agent-3'})}")
    bearer.revoke_token("tok-agent-1")
    print(f"  After revoking tok-agent-1: {bearer(ctx_valid)}")

    # --- Scope Auth ---
    print("\n=== Scope Auth ===")
    scope_auth = ScopeAuth()
    scope_auth.grant("agent-1", "acme", "chatbot")
    scope_auth.grant("agent-1", "acme", "billing")
    scope_auth.grant("agent-2", "other-co")  # Tenant-wide access

    ctx_scope = {
        "actor_type": "agent",
        "actor_id": "agent-1",
        "source": "example",
        "scope": {"tenant_id": "acme", "project_id": "chatbot"},
        "operation_type": "create",
    }
    print(f"  agent-1 → acme/chatbot: {scope_auth(ctx_scope)}")     # True
    print(f"  agent-1 → acme/billing: {scope_auth({**ctx_scope, 'scope': {'tenant_id': 'acme', 'project_id': 'billing'}})}")  # True
    print(f"  agent-1 → other-co: {scope_auth({**ctx_scope, 'scope': {'tenant_id': 'other-co', 'project_id': 'x'}})}")  # False
    print(f"  agent-2 → other-co/any: {scope_auth({**ctx_scope, 'actor_id': 'agent-2', 'scope': {'tenant_id': 'other-co', 'project_id': 'anything'}})}")  # True

    # --- Composite Auth ---
    print("\n=== Composite Auth (Bearer + Scope) ===")
    bearer2 = BearerTokenAuth(valid_tokens={"tok-agent-1"})
    scope2 = ScopeAuth()
    scope2.grant("tok-agent-1", "acme", "chatbot")

    composite = CompositeAuth(bearer2, scope2)

    ctx_both = {
        "actor_type": "agent",
        "actor_id": "tok-agent-1",
        "source": "example",
        "scope": {"tenant_id": "acme", "project_id": "chatbot"},
        "operation_type": "create",
    }
    print(f"  Valid token + valid scope: {composite(ctx_both)}")  # True
    print(f"  Valid token + wrong scope: {composite({**ctx_both, 'scope': {'tenant_id': 'other', 'project_id': 'x'}})}")  # False
    print(f"  Invalid token + valid scope: {composite({**ctx_both, 'actor_id': 'wrong'})}")  # False

if __name__ == "__main__":
    main()
