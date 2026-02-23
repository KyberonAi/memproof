/**
 * Tests for Memproof auth middleware hooks (TypeScript).
 */

import { BearerTokenAuth, ScopeAuth, CompositeAuth } from "../src/auth.js";
import type { AuthContext } from "../src/auth.js";
import type { MemoryScope } from "../src/types.js";

// ---- Helpers --------------------------------------------------------------

function ctx(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    actorType: "agent",
    actorId: "agent-1",
    source: "test",
    scope: {
      tenantId: "t1",
      projectId: "p1",
      agentId: "a1",
    } as MemoryScope,
    operationType: "create",
    ...overrides,
  };
}

// ---- BearerTokenAuth ------------------------------------------------------

describe("BearerTokenAuth", () => {
  test("valid token allows", () => {
    const auth = new BearerTokenAuth(["tok-abc"]);
    expect(auth.check(ctx({ actorId: "tok-abc" }))).toBe(true);
  });

  test("invalid token denies", () => {
    const auth = new BearerTokenAuth(["tok-abc"]);
    expect(auth.check(ctx({ actorId: "tok-wrong" }))).toBe(false);
  });

  test("empty tokens deny all", () => {
    const auth = new BearerTokenAuth();
    expect(auth.check(ctx())).toBe(false);
  });

  test("addToken then check", () => {
    const auth = new BearerTokenAuth();
    expect(auth.check(ctx({ actorId: "new-tok" }))).toBe(false);
    auth.addToken("new-tok");
    expect(auth.check(ctx({ actorId: "new-tok" }))).toBe(true);
  });

  test("revokeToken then check", () => {
    const auth = new BearerTokenAuth(["tok-abc"]);
    expect(auth.check(ctx({ actorId: "tok-abc" }))).toBe(true);
    auth.revokeToken("tok-abc");
    expect(auth.check(ctx({ actorId: "tok-abc" }))).toBe(false);
  });

  test("revoke nonexistent token no error", () => {
    const auth = new BearerTokenAuth();
    expect(() => auth.revokeToken("nonexistent")).not.toThrow();
  });
});

// ---- ScopeAuth ------------------------------------------------------------

describe("ScopeAuth", () => {
  test("granted scope allows", () => {
    const auth = new ScopeAuth();
    auth.grant("agent-1", "t1", "p1");
    expect(auth.check(ctx({ actorId: "agent-1" }))).toBe(true);
  });

  test("ungranted actor denied", () => {
    const auth = new ScopeAuth();
    expect(auth.check(ctx({ actorId: "agent-1" }))).toBe(false);
  });

  test("wrong tenant denied", () => {
    const auth = new ScopeAuth();
    auth.grant("agent-1", "t1", "p1");
    const c = ctx({
      actorId: "agent-1",
      scope: { tenantId: "t2", projectId: "p1", agentId: "a1" } as MemoryScope,
    });
    expect(auth.check(c)).toBe(false);
  });

  test("tenant-only grant allows any project", () => {
    const auth = new ScopeAuth();
    auth.grant("agent-1", "t1"); // No project restriction
    expect(
      auth.check(
        ctx({
          actorId: "agent-1",
          scope: { tenantId: "t1", projectId: "p99", agentId: "a1" } as MemoryScope,
        }),
      ),
    ).toBe(true);
  });

  test("revoke removes all scopes", () => {
    const auth = new ScopeAuth();
    auth.grant("agent-1", "t1", "p1");
    auth.grant("agent-1", "t2", "p2");
    expect(auth.check(ctx({ actorId: "agent-1" }))).toBe(true);
    auth.revoke("agent-1");
    expect(auth.check(ctx({ actorId: "agent-1" }))).toBe(false);
  });

  test("multiple actors", () => {
    const auth = new ScopeAuth();
    auth.grant("agent-1", "t1");
    auth.grant("agent-2", "t2");
    expect(auth.check(ctx({ actorId: "agent-1" }))).toBe(true);
    expect(
      auth.check(
        ctx({
          actorId: "agent-1",
          scope: { tenantId: "t2", projectId: "p1", agentId: "a1" } as MemoryScope,
        }),
      ),
    ).toBe(false);
    expect(
      auth.check(
        ctx({
          actorId: "agent-2",
          scope: { tenantId: "t2", projectId: "p1", agentId: "a1" } as MemoryScope,
        }),
      ),
    ).toBe(true);
  });
});

// ---- CompositeAuth --------------------------------------------------------

describe("CompositeAuth", () => {
  test("all hooks pass", async () => {
    const auth = new CompositeAuth(() => true, () => true);
    expect(await auth.check(ctx())).toBe(true);
  });

  test("one hook fails", async () => {
    const auth = new CompositeAuth(() => true, () => false);
    expect(await auth.check(ctx())).toBe(false);
  });

  test("empty hooks pass", async () => {
    const auth = new CompositeAuth();
    expect(await auth.check(ctx())).toBe(true);
  });

  test("add hook dynamically", async () => {
    const auth = new CompositeAuth(() => true);
    expect(await auth.check(ctx())).toBe(true);
    auth.add(() => false);
    expect(await auth.check(ctx())).toBe(false);
  });

  test("bearer + scope integration", async () => {
    const bearer = new BearerTokenAuth(["tok-abc"]);
    const scope = new ScopeAuth();
    scope.grant("tok-abc", "t1", "p1");
    const auth = new CompositeAuth(bearer.check, scope.check);

    // Both pass
    expect(await auth.check(ctx({ actorId: "tok-abc" }))).toBe(true);
    // Token valid but wrong scope
    expect(
      await auth.check(
        ctx({
          actorId: "tok-abc",
          scope: { tenantId: "t2", projectId: "p1", agentId: "a1" } as MemoryScope,
        }),
      ),
    ).toBe(false);
    // Right scope but invalid token
    expect(await auth.check(ctx({ actorId: "unknown" }))).toBe(false);
  });

  test("async hooks supported", async () => {
    const auth = new CompositeAuth(
      async () => true,
      async () => true,
    );
    expect(await auth.check(ctx())).toBe(true);
  });
});
