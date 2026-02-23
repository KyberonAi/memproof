/**
 * @kyberon/memproof
 *
 * Framework-agnostic memory control layer for AI agents.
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

// -- Types & enums ----------------------------------------------------------

export {
  // Enums (const objects + types)
  DecisionAction,
  RiskLevel,
  EventType,
  OperationStatus,
  OperationType,
  ActorType,
} from "./types.js";

export type {
  // Data interfaces
  MemoryScope,
  OperationContext,
  MemoryRecord,
  RiskFactor,
  RiskAssessment,
  PolicyDecision,
  ContentFlags,
  RiskThresholds,
  // Request interfaces
  MemoryCreateRequest,
  MemoryUpdateRequest,
  MemorySearchRequest,
  // Response interfaces
  MemorySearchHit,
  MemorySearchResponse,
  MemoryOperationResponse,
  OperationStatusResponse,
  OperationEvent,
} from "./types.js";

// -- Errors -----------------------------------------------------------------

export {
  MemproofError,
  ValidationError,
  NotFoundError,
  ConflictError,
  PolicyDeniedError,
  QuarantinedError,
  ApprovalDeniedError,
  ProviderUnavailableError,
  InternalError,
} from "./errors.js";

// -- Config -----------------------------------------------------------------

export { loadConfig } from "./config.js";
export type { MemproofConfig } from "./config.js";

// -- Memproof class ---------------------------------------------------------

export { Memproof } from "./memproof.js";
export type { MemproofOptions } from "./memproof.js";

// -- Risk -------------------------------------------------------------------

export { RiskEngine } from "./risk/engine.js";

// -- Policy -----------------------------------------------------------------

export { PolicyEngine, PolicyConfig, PolicyRule, loadPolicy } from "./policy/engine.js";

// -- Policy hot-reload (Phase 2) -------------------------------------------

export { PolicyWatcher } from "./policy/hot-reload.js";
export type { PolicyWatcherOptions } from "./policy/hot-reload.js";

// -- Orchestrator -----------------------------------------------------------

export { Orchestrator } from "./orchestrator/pipeline.js";

// -- Adapters ---------------------------------------------------------------

export { AdapterError } from "./adapters/base.js";
export type { MemoryAdapter } from "./adapters/base.js";
export { InMemoryAdapter } from "./adapters/in-memory.js";
export { Mem0Adapter } from "./adapters/mem0.js";
export type { Mem0AdapterOptions, Mem0Client } from "./adapters/mem0.js";
export { LangGraphAdapter } from "./adapters/langgraph.js";
export type { LangGraphBackend } from "./adapters/langgraph.js";
export { OpenAISessionsAdapter } from "./adapters/openai-sessions.js";
export type { OpenAISessionsBackend } from "./adapters/openai-sessions.js";
export { MCPMemoryAdapter } from "./adapters/mcp-memory.js";
export type { MCPMemoryBackend } from "./adapters/mcp-memory.js";

// -- Events -----------------------------------------------------------------

export { EventLedger } from "./events/ledger.js";
export { EventSigner } from "./events/signer.js";
export { AsyncEventPipeline } from "./events/async-pipeline.js";

// -- Approval ---------------------------------------------------------------

export { ApprovalBroker } from "./approval/broker.js";
export type { ApprovalResult } from "./approval/broker.js";

// -- Quarantine -------------------------------------------------------------

export { QuarantineStore } from "./quarantine/store.js";
export type { QuarantineEntry } from "./quarantine/store.js";

// -- Idempotency ------------------------------------------------------------

export { IdempotencyStore } from "./idempotency.js";

// -- Auth (Phase 2) --------------------------------------------------------

export { BearerTokenAuth, ScopeAuth, CompositeAuth } from "./auth.js";
export type { AuthContext, AuthHook } from "./auth.js";

// -- Redaction (Phase 2) ---------------------------------------------------

export { ContentRedactor, DEFAULT_PATTERNS } from "./redaction.js";
export type { RedactionPattern, RedactionResult, RedactionInfo } from "./redaction.js";
