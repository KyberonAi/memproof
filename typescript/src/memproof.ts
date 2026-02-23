/**
 * Memproof — the user-facing entry point for the memory control library.
 *
 * Full parity with the Python Memproof class: adapter factory, Trailproof
 * audit trail, all adapter backends.
 *
 * @example
 * ```ts
 * import { Memproof } from "@kyberon/memproof";
 *
 * const mp = new Memproof({ policy: "./memproof.yaml" });
 *
 * const result = await mp.remember(
 *   "User prefers dark mode",
 *   { tenantId: "acme", projectId: "chatbot", agentId: "a1" },
 *   { actorType: "agent", actorId: "a1", source: "langgraph", timestamp: new Date() },
 * );
 * ```
 */

import { randomUUID } from "node:crypto";
import { InMemoryAdapter } from "./adapters/in-memory.js";
import { LangGraphAdapter } from "./adapters/langgraph.js";
import { MCPMemoryAdapter } from "./adapters/mcp-memory.js";
import { Mem0Adapter } from "./adapters/mem0.js";
import { OpenAISessionsAdapter } from "./adapters/openai-sessions.js";
import type { MemoryAdapter } from "./adapters/base.js";
import { ApprovalBroker } from "./approval/broker.js";
import type { MemproofConfig } from "./config.js";
import { loadConfig } from "./config.js";
import { Trailproof } from "@kyberonai/trailproof";
import type { VerifyResult, QueryResult } from "@kyberonai/trailproof";
import { IdempotencyStore } from "./idempotency.js";
import { Orchestrator } from "./orchestrator/pipeline.js";
import { PolicyEngine, loadPolicy } from "./policy/engine.js";
import { QuarantineStore } from "./quarantine/store.js";
import { RiskEngine } from "./risk/engine.js";
import type {
  MemoryOperationResponse,
  MemoryRecord,
  MemoryScope,
  MemorySearchResponse,
  OperationContext,
  OperationStatusResponse,
} from "./types.js";
import { ActorType } from "./types.js";

// ---------------------------------------------------------------------------
// Auth hook types
// ---------------------------------------------------------------------------

/**
 * Pluggable auth hook. Return true to allow, false to deny.
 * Throw an error to reject with a specific message.
 */
export type AuthHook = (context: {
  actorType: string;
  actorId: string;
  source: string;
  scope: MemoryScope;
  operationType: string;
}) => boolean | Promise<boolean>;

// ---------------------------------------------------------------------------
// Adapter factory (mirrors Python _create_adapter)
// ---------------------------------------------------------------------------

function createAdapter(config: MemproofConfig): MemoryAdapter {
  switch (config.adapter) {
    case "langgraph":
      return new LangGraphAdapter();
    case "openai_sessions":
      return new OpenAISessionsAdapter();
    case "mcp":
      return new MCPMemoryAdapter();
    case "mem0":
      return new Mem0Adapter({
        apiKey: config.mem0ApiKey || undefined,
        orgId: config.mem0OrgId || undefined,
        projectId: config.mem0ProjectId || undefined,
        baseUrl: config.mem0BaseUrl || undefined,
      });
    default:
      return new InMemoryAdapter();
  }
}

// ---------------------------------------------------------------------------
// Trailproof factory
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createTrailproof(config: MemproofConfig): any {
  const opts: Record<string, unknown> = { store: config.trailStore };
  if (config.trailStorePath) opts.path = config.trailStorePath;
  if (config.trailSigningKey) opts.signingKey = config.trailSigningKey;
  return new Trailproof(opts);
}

// ---------------------------------------------------------------------------
// Memproof class
// ---------------------------------------------------------------------------

export interface MemproofOptions {
  /** Path to YAML policy file. */
  policy?: string;
  /** Adapter name: "in_memory" | "langgraph" | "openai_sessions" | "mcp" | "mem0". */
  adapter?: string;
  /** Full config object (overrides individual options). */
  config?: Partial<MemproofConfig>;
  /** Path to JSON schema for policy validation. */
  policySchemaPath?: string;
  /** Enable Attesta approval integration. */
  attestaEnabled?: boolean;
  /** Attesta API URL. */
  attestaUrl?: string;
  /** Attesta API token. */
  attestaToken?: string;
  /** Trailproof store type: "memory" or "jsonl". */
  trailStore?: string;
  /** Path for JSONL trail store. */
  trailStorePath?: string;
  /** HMAC signing key for Trailproof events. */
  trailSigningKey?: string;
  /** Pluggable auth hook for caller validation. */
  authHook?: AuthHook;
}

export class Memproof {
  private readonly orchestrator: Orchestrator;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly _trailproof: any;
  private readonly _config: MemproofConfig;
  private readonly _authHook?: AuthHook;

  constructor(options: MemproofOptions = {}) {
    this._config = loadConfig({
      policyPath: options.policy,
      adapter: options.adapter,
      attestaEnabled: options.attestaEnabled,
      attestaUrl: options.attestaUrl,
      attestaToken: options.attestaToken,
      trailStore: options.trailStore,
      trailStorePath: options.trailStorePath,
      trailSigningKey: options.trailSigningKey,
      ...options.config,
    });

    this._authHook = options.authHook;

    // Build components
    const policyConfig = loadPolicy(
      this._config.policyPath,
      options.policySchemaPath,
    );
    const riskEngine = new RiskEngine(policyConfig.riskThresholds);
    const policyEngine = new PolicyEngine(policyConfig);
    const trailproof = createTrailproof(this._config);
    const quarantineStore = new QuarantineStore();
    const approvalBroker = new ApprovalBroker({
      attestaUrl: this._config.attestaUrl,
      attestaToken: this._config.attestaToken,
      enabled: this._config.attestaEnabled,
    });
    const idempotencyStore = new IdempotencyStore();
    const adapter = createAdapter(this._config);

    this.orchestrator = new Orchestrator({
      adapter,
      riskEngine,
      policyEngine,
      trailproof,
      quarantineStore,
      approvalBroker,
      idempotencyStore,
    });

    this._trailproof = trailproof;
  }

  // -- Audit trail -----------------------------------------------------------

  /**
   * Verify the integrity of the audit trail hash chain.
   */
  verifyAuditTrail(): VerifyResult {
    return this._trailproof.verify();
  }

  /**
   * Query the audit trail for events matching the given criteria.
   */
  queryAuditTrail(options?: Record<string, unknown>): QueryResult {
    return this._trailproof.query(options ?? {});
  }

  // -- Public API -----------------------------------------------------------

  /**
   * Create a new memory through the control path.
   */
  async remember(
    content: string,
    scope: MemoryScope | Record<string, unknown>,
    context: OperationContext | Record<string, unknown>,
    options: {
      tags?: string[];
      metadata?: Record<string, unknown>;
      ttlSeconds?: number;
      idempotencyKey?: string;
    } = {},
  ): Promise<MemoryOperationResponse> {
    const scopeObj = normalizeScope(scope);
    const ctxObj = normalizeContext(context);
    await this._checkAuth(ctxObj, scopeObj, "remember");

    const idemKey = options.idempotencyKey ?? `mp-${randomUUID().replace(/-/g, "")}`;

    return this.orchestrator.createMemory(
      {
        content,
        tags: options.tags,
        scope: scopeObj,
        context: ctxObj,
        metadata: options.metadata,
        ttlSeconds: options.ttlSeconds,
      },
      idemKey,
    );
  }

  /**
   * Retrieve a memory by ID.
   */
  async get(memoryId: string): Promise<MemoryRecord> {
    return this.orchestrator.getMemory(memoryId);
  }

  /**
   * Update a memory through the control path.
   */
  async update(
    memoryId: string,
    context: OperationContext | Record<string, unknown>,
    options: {
      content?: string;
      tags?: string[];
      metadataPatch?: Record<string, unknown>;
      ttlSeconds?: number;
      idempotencyKey?: string;
    } = {},
  ): Promise<MemoryOperationResponse> {
    const ctxObj = normalizeContext(context);
    const existing = await this.orchestrator.getMemory(memoryId);
    await this._checkAuth(ctxObj, existing.scope, "update");
    const idemKey = options.idempotencyKey ?? `mp-${randomUUID().replace(/-/g, "")}`;

    return this.orchestrator.updateMemory(
      memoryId,
      {
        content: options.content,
        tags: options.tags,
        metadataPatch: options.metadataPatch,
        ttlSeconds: options.ttlSeconds,
        context: ctxObj,
      },
      idemKey,
    );
  }

  /**
   * Delete a memory through the control path.
   */
  async forget(
    memoryId: string,
    context: OperationContext | Record<string, unknown>,
    options: { idempotencyKey?: string } = {},
  ): Promise<OperationStatusResponse> {
    const ctxObj = normalizeContext(context);
    const existing = await this.orchestrator.getMemory(memoryId);
    await this._checkAuth(ctxObj, existing.scope, "forget");
    const idemKey = options.idempotencyKey ?? `mp-${randomUUID().replace(/-/g, "")}`;
    return this.orchestrator.deleteMemory(memoryId, ctxObj, idemKey);
  }

  /**
   * Search memories through the control path.
   */
  async search(
    query: string,
    scope: MemoryScope | Record<string, unknown>,
    context: OperationContext | Record<string, unknown>,
    options: {
      limit?: number;
      filters?: Record<string, unknown>;
    } = {},
  ): Promise<MemorySearchResponse> {
    const scopeObj = normalizeScope(scope);
    const ctxObj = normalizeContext(context);
    await this._checkAuth(ctxObj, scopeObj, "search");

    return this.orchestrator.searchMemories({
      query,
      scope: scopeObj,
      context: ctxObj,
      limit: options.limit ?? 20,
      filters: options.filters,
    });
  }

  /**
   * Get the status of a tracked operation.
   */
  getOperationStatus(operationId: string): OperationStatusResponse {
    return this.orchestrator.getOperationStatus(operationId);
  }

  /**
   * Approve a pending operation.
   */
  async approve(
    operationId: string,
    actorId: string,
    notes?: string,
  ): Promise<OperationStatusResponse> {
    return this.orchestrator.approveOperation(operationId, actorId, notes);
  }

  /**
   * Deny a pending operation.
   */
  async deny(
    operationId: string,
    actorId: string,
    notes?: string,
  ): Promise<OperationStatusResponse> {
    return this.orchestrator.denyOperation(operationId, actorId, notes);
  }

  // -- Private helpers -------------------------------------------------------

  private async _checkAuth(
    context: OperationContext,
    scope: MemoryScope,
    operationType: string,
  ): Promise<void> {
    if (!this._authHook) return;
    const allowed = await this._authHook({
      actorType: context.actorType,
      actorId: context.actorId,
      source: context.source,
      scope,
      operationType,
    });
    if (!allowed) {
      const { MemproofError } = await import("./errors.js");
      throw new MemproofError("AUTH_DENIED", "Operation denied by auth hook");
    }
  }
}

// ---------------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------------

function normalizeScope(
  raw: MemoryScope | Record<string, unknown>,
): MemoryScope {
  if ("tenantId" in raw && typeof raw.tenantId === "string") {
    return raw as MemoryScope;
  }
  const r = raw as Record<string, unknown>;
  return {
    tenantId: (r.tenant_id ?? r.tenantId) as string,
    projectId: (r.project_id ?? r.projectId) as string,
    agentId: (r.agent_id ?? r.agentId) as string,
    sessionId: (r.session_id ?? r.sessionId) as string | undefined,
    subjectId: (r.subject_id ?? r.subjectId) as string | undefined,
  };
}

function normalizeContext(
  raw: OperationContext | Record<string, unknown>,
): OperationContext {
  if ("actorType" in raw && "actorId" in raw && "timestamp" in raw) {
    const ctx = raw as OperationContext;
    return {
      ...ctx,
      timestamp: ctx.timestamp instanceof Date ? ctx.timestamp : new Date(ctx.timestamp as string),
    };
  }
  const r = raw as Record<string, unknown>;
  return {
    actorType: (r.actor_type ?? r.actorType) as ActorType,
    actorId: (r.actor_id ?? r.actorId) as string,
    source: r.source as string,
    requestId: (r.request_id ?? r.requestId) as string | undefined,
    correlationId: (r.correlation_id ?? r.correlationId) as string | undefined,
    timestamp: r.timestamp instanceof Date
      ? r.timestamp
      : new Date(r.timestamp as string),
    metadata: r.metadata as Record<string, unknown> | undefined,
  };
}
