/**
 * Core type definitions for Memproof.
 *
 * This module defines the foundational data structures, enums, and interfaces
 * that all other modules depend on. It is intentionally dependency-free
 * (no imports from other memproof modules) so it can be imported anywhere
 * without circular-import issues.
 */

// ---------------------------------------------------------------------------
// Enums (const objects + union types, following Attesta pattern)
// ---------------------------------------------------------------------------

/**
 * Policy decision actions.
 */
export const DecisionAction = {
  ALLOW: "allow",
  DENY: "deny",
  REQUIRE_APPROVAL: "require_approval",
  QUARANTINE: "quarantine",
} as const;

export type DecisionAction =
  (typeof DecisionAction)[keyof typeof DecisionAction];

/**
 * Discrete risk classification derived from a continuous 0-1 score.
 */
export const RiskLevel = {
  LOW: "low",
  MEDIUM: "medium",
  HIGH: "high",
  CRITICAL: "critical",
} as const;

export type RiskLevel = (typeof RiskLevel)[keyof typeof RiskLevel];

/**
 * Event types in the operation lifecycle.
 */
export const EventType = {
  RECEIVED: "received",
  RISK_ASSESSED: "risk_assessed",
  POLICY_DECIDED: "policy_decided",
  APPROVAL_REQUESTED: "approval_requested",
  PROVIDER_ATTEMPTED: "provider_attempted",
  COMMITTED: "committed",
  BLOCKED: "blocked",
} as const;

export type EventType = (typeof EventType)[keyof typeof EventType];

/**
 * Operation lifecycle status.
 */
export const OperationStatus = {
  RECEIVED: "received",
  PENDING_APPROVAL: "pending_approval",
  COMMITTED: "committed",
  BLOCKED: "blocked",
  QUARANTINED: "quarantined",
  FAILED: "failed",
} as const;

export type OperationStatus =
  (typeof OperationStatus)[keyof typeof OperationStatus];

/**
 * Memory operation types.
 */
export const OperationType = {
  REMEMBER: "remember",
  UPDATE: "update",
  FORGET: "forget",
  SEARCH: "search",
  GET: "get",
} as const;

export type OperationType =
  (typeof OperationType)[keyof typeof OperationType];

/**
 * Actor types for operation context.
 */
export const ActorType = {
  AGENT: "agent",
  USER: "user",
  SYSTEM: "system",
} as const;

export type ActorType = (typeof ActorType)[keyof typeof ActorType];

// ---------------------------------------------------------------------------
// Data interfaces
// ---------------------------------------------------------------------------

/**
 * Scope context for memory operations.
 */
export interface MemoryScope {
  tenantId: string;
  projectId: string;
  agentId: string;
  sessionId?: string;
  subjectId?: string;
}

/**
 * Actor and source context for an operation.
 */
export interface OperationContext {
  actorType: ActorType;
  actorId: string;
  source: string;
  requestId?: string;
  correlationId?: string;
  timestamp: Date;
  metadata?: Record<string, unknown>;
}

/**
 * Canonical memory record.
 */
export interface MemoryRecord {
  memoryId: string;
  content: string;
  tags: string[];
  scope: MemoryScope;
  metadata?: Record<string, unknown>;
  ttlSeconds?: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A single contributing factor to an overall risk score.
 */
export interface RiskFactor {
  /** Name of the risk factor. */
  name: string;
  /** Weighted contribution of this factor (0-1). */
  contribution: number;
  /** Human-readable description. */
  description: string;
  /** Evidence string, if any. */
  evidence?: string;
}

/**
 * Risk assessment result.
 */
export interface RiskAssessment {
  score: number;
  level: RiskLevel;
  factors: RiskFactor[];
  scorer: string;
}

/**
 * Policy decision result.
 */
export interface PolicyDecision {
  action: DecisionAction;
  reasonCodes: string[];
  matchedRuleIds?: string[];
  policyVersion: string;
}

// ---------------------------------------------------------------------------
// Request interfaces
// ---------------------------------------------------------------------------

/**
 * Request to create a new memory.
 */
export interface MemoryCreateRequest {
  content: string;
  tags?: string[];
  scope: MemoryScope;
  context: OperationContext;
  metadata?: Record<string, unknown>;
  ttlSeconds?: number;
}

/**
 * Request to update an existing memory.
 */
export interface MemoryUpdateRequest {
  content?: string;
  tags?: string[];
  metadataPatch?: Record<string, unknown>;
  ttlSeconds?: number;
  context: OperationContext;
}

/**
 * Request to search memories.
 */
export interface MemorySearchRequest {
  query: string;
  scope: MemoryScope;
  context: OperationContext;
  limit?: number;
  filters?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Response interfaces
// ---------------------------------------------------------------------------

/**
 * A single search hit with relevance score.
 */
export interface MemorySearchHit {
  memory: MemoryRecord;
  score: number;
}

/**
 * Response from a search operation.
 */
export interface MemorySearchResponse {
  hits: MemorySearchHit[];
}

/**
 * Response from a memory mutation operation.
 */
export interface MemoryOperationResponse {
  operationId: string;
  status: OperationStatus;
  memory?: MemoryRecord;
  riskAssessment?: RiskAssessment;
  decision: PolicyDecision;
}

/**
 * Response with operation lifecycle status.
 */
export interface OperationStatusResponse {
  operationId: string;
  operationType: OperationType;
  status: OperationStatus;
  memoryId?: string;
  decision: PolicyDecision;
  riskAssessment?: RiskAssessment;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * An immutable lifecycle event.
 */
export interface OperationEvent {
  eventId: string;
  schemaVersion: string;
  operationId: string;
  eventType: EventType;
  timestamp: Date;
  tenantId?: string;
  projectId?: string;
  payload?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Risk threshold configuration
// ---------------------------------------------------------------------------

/**
 * Risk threshold configuration.
 */
export interface RiskThresholds {
  lowMax: number;
  mediumMax: number;
  highMax: number;
  criticalMax: number;
}

/**
 * Content flags for policy evaluation.
 */
export interface ContentFlags {
  containsPii: boolean;
  containsSecret: boolean;
}
