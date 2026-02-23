/**
 * Auth middleware hooks for Memproof (TypeScript).
 *
 * Provides a pluggable authentication/authorization layer that validates
 * callers before the control-path pipeline runs. Ports the Python auth
 * module with identical hook types.
 */

import type { MemoryScope } from "./types.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuthContext {
  actorType: string;
  actorId: string;
  source: string;
  scope: MemoryScope;
  operationType: string;
}

/**
 * Pluggable auth hook. Return true to allow, false to deny.
 * May also throw an error with a specific denial message.
 */
export type AuthHook = (context: AuthContext) => boolean | Promise<boolean>;

// ---------------------------------------------------------------------------
// BearerTokenAuth
// ---------------------------------------------------------------------------

/**
 * Simple bearer token validation.
 * Validates that the actor_id is in a set of valid tokens.
 */
export class BearerTokenAuth {
  private readonly validTokens: Set<string>;

  constructor(validTokens?: Iterable<string>) {
    this.validTokens = new Set(validTokens ?? []);
  }

  check: AuthHook = (context: AuthContext): boolean => {
    return this.validTokens.has(context.actorId);
  };

  addToken(token: string): void {
    this.validTokens.add(token);
  }

  revokeToken(token: string): void {
    this.validTokens.delete(token);
  }
}

// ---------------------------------------------------------------------------
// ScopeAuth
// ---------------------------------------------------------------------------

interface AllowedScope {
  tenantId: string;
  projectId?: string;
}

/**
 * Scope-based authorization.
 * Validates that the caller has access to the requested tenant/project scope.
 */
export class ScopeAuth {
  private readonly allowed = new Map<string, AllowedScope[]>();

  check: AuthHook = (context: AuthContext): boolean => {
    const scopes = this.allowed.get(context.actorId);
    if (!scopes) return false;
    return scopes.some(
      (s) =>
        s.tenantId === context.scope.tenantId &&
        (!s.projectId || s.projectId === context.scope.projectId),
    );
  };

  grant(actorId: string, tenantId: string, projectId?: string): void {
    if (!this.allowed.has(actorId)) {
      this.allowed.set(actorId, []);
    }
    this.allowed.get(actorId)!.push({ tenantId, projectId });
  }

  revoke(actorId: string): void {
    this.allowed.delete(actorId);
  }
}

// ---------------------------------------------------------------------------
// CompositeAuth
// ---------------------------------------------------------------------------

/**
 * Chain multiple auth hooks. All must pass (AND logic).
 */
export class CompositeAuth {
  private readonly hooks: AuthHook[];

  constructor(...hooks: AuthHook[]) {
    this.hooks = hooks;
  }

  check: AuthHook = async (context: AuthContext): Promise<boolean> => {
    for (const hook of this.hooks) {
      const result = await hook(context);
      if (!result) return false;
    }
    return true;
  };

  add(hook: AuthHook): void {
    this.hooks.push(hook);
  }
}
