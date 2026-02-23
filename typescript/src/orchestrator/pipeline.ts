/**
 * Operation orchestrator: the central control-path workflow for Memproof.
 *
 * Implements the 6-stage pipeline: received → risk_assessed → policy_decided
 * → (approval_requested) → provider_attempted → committed/blocked
 */

import { randomUUID } from "node:crypto";
import type { MemoryAdapter } from "../adapters/base.js";
import { AdapterError } from "../adapters/base.js";
import type { ApprovalBroker } from "../approval/broker.js";
import {
  ApprovalDeniedError,
  ConflictError,
  NotFoundError,
  PolicyDeniedError,
  ProviderUnavailableError,
  QuarantinedError,
} from "../errors.js";
import type { IdempotencyStore } from "../idempotency.js";
import type { PolicyEngine } from "../policy/engine.js";
import type { QuarantineStore } from "../quarantine/store.js";
import { ContentRedactor } from "../redaction.js";
import type { RiskEngine } from "../risk/engine.js";
import type {
  MemoryCreateRequest,
  MemoryOperationResponse,
  MemoryRecord,
  MemoryScope,
  MemorySearchRequest,
  MemorySearchResponse,
  MemoryUpdateRequest,
  OperationContext,
  OperationStatusResponse,
  PolicyDecision,
  RiskAssessment,
} from "../types.js";
import {
  DecisionAction,
  EventType,
  OperationStatus,
  OperationType,
} from "../types.js";

// ---------------------------------------------------------------------------
// Internal operation record
// ---------------------------------------------------------------------------

interface OperationRecord {
  operationId: string;
  operationType: OperationType;
  status: OperationStatus;
  decision: PolicyDecision;
  riskAssessment?: RiskAssessment;
  memoryId?: string;
  scope?: MemoryScope;
  requestPayload?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

// ---------------------------------------------------------------------------
// Helper to serialize request data (matching Python model_dump(mode="json"))
// ---------------------------------------------------------------------------

function serializeRequest(req: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(req));
}

function scopeToSnake(scope: MemoryScope): Record<string, unknown> {
  return {
    tenant_id: scope.tenantId,
    project_id: scope.projectId,
    agent_id: scope.agentId,
    session_id: scope.sessionId,
    subject_id: scope.subjectId,
  };
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export class Orchestrator {
  private readonly adapter: MemoryAdapter;
  private readonly riskEngine: RiskEngine;
  private readonly policyEngine: PolicyEngine;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly trailproof: any;
  private readonly quarantineStore: QuarantineStore;
  private readonly approvalBroker: ApprovalBroker;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly redactor = new ContentRedactor();
  private readonly operations = new Map<string, OperationRecord>();

  constructor(deps: {
    adapter: MemoryAdapter;
    riskEngine: RiskEngine;
    policyEngine: PolicyEngine;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    trailproof: any;
    quarantineStore: QuarantineStore;
    approvalBroker: ApprovalBroker;
    idempotencyStore: IdempotencyStore;
  }) {
    this.adapter = deps.adapter;
    this.riskEngine = deps.riskEngine;
    this.policyEngine = deps.policyEngine;
    this.trailproof = deps.trailproof;
    this.quarantineStore = deps.quarantineStore;
    this.approvalBroker = deps.approvalBroker;
    this.idempotencyStore = deps.idempotencyStore;
  }

  // -----------------------------------------------------------------------
  // Trailproof event emission
  // -----------------------------------------------------------------------

  private _emit(
    eventType: EventType,
    scope: MemoryScope | undefined,
    context: OperationContext | undefined,
    operationId: string,
    operationType?: string,
    extraPayload?: Record<string, unknown>,
  ): void {
    const payload: Record<string, unknown> = {
      operation_id: operationId,
      schema_version: "1.0.0",
    };
    if (scope) {
      payload.project_id = scope.projectId;
    }
    if (operationType) {
      payload.operation_type = operationType;
    }
    if (extraPayload) {
      Object.assign(payload, extraPayload);
    }

    const actorId = context?.actorId ?? "system";
    const tenantId = scope?.tenantId || "default";

    this.trailproof.emit({
      eventType: eventType,
      actorId,
      tenantId,
      payload,
      traceId: operationId,
    });
  }

  // -----------------------------------------------------------------------
  // Create memory
  // -----------------------------------------------------------------------

  async createMemory(
    request: MemoryCreateRequest,
    idempotencyKey: string,
  ): Promise<MemoryOperationResponse> {
    const requestBody = serializeRequest(
      request as unknown as Record<string, unknown>,
    );
    const [redactedContent] = this.redactor.redact(request.content);
    const storageBody: Record<string, unknown> = {
      ...requestBody,
      content: redactedContent,
    };

    // Idempotency check
    const [isDup, cached] = this.idempotencyStore.check(
      idempotencyKey,
      requestBody,
    );
    if (isDup && cached) return cached as MemoryOperationResponse;
    if (isDup && !cached) {
      throw new ConflictError(
        "Idempotency key conflict: same key, different payload",
      );
    }

    const operationId = `op-${randomUUID().replace(/-/g, "").slice(0, 16)}`;

    // Stage 1: Received
    this._emit(EventType.RECEIVED, request.scope, request.context, operationId, "remember");

    // Stage 2: Risk assessment
    const risk = this.riskEngine.assess(
      OperationType.REMEMBER,
      request.content,
      request.scope,
      request.context,
    );
    const contentFlags = this.riskEngine.assessContentFlags(request.content);
    this._emit(EventType.RISK_ASSESSED, request.scope, request.context, operationId, "remember", {
      score: risk.score,
      level: risk.level,
    });

    // Stage 3: Policy evaluation
    const decision = this.policyEngine.evaluate(
      OperationType.REMEMBER,
      risk,
      request.scope,
      request.context,
      contentFlags,
      request.content.length,
    );
    this._emit(
      EventType.POLICY_DECIDED,
      request.scope,
      request.context,
      operationId,
      "remember",
      { action: decision.action, reason_codes: decision.reasonCodes },
    );

    // Stage 4: Execute based on decision
    if (decision.action === DecisionAction.DENY) {
      this.storeOperation(
        operationId,
        OperationType.REMEMBER,
        OperationStatus.BLOCKED,
        decision,
        risk,
        undefined,
        storageBody,
        request.scope,
      );
      this._emit(EventType.BLOCKED, request.scope, request.context, operationId, "remember");
      throw new PolicyDeniedError(undefined, {
        rule_id: decision.matchedRuleIds?.[0] ?? "",
        operation_id: operationId,
      });
    }

    if (decision.action === DecisionAction.QUARANTINE) {
      this.quarantineStore.store(operationId, storageBody, decision.reasonCodes);
      this.storeOperation(
        operationId,
        OperationType.REMEMBER,
        OperationStatus.QUARANTINED,
        decision,
        risk,
        undefined,
        storageBody,
        request.scope,
      );
      this._emit(EventType.BLOCKED, request.scope, request.context, operationId, "remember");
      throw new QuarantinedError(undefined, {
        operation_id: operationId,
        reason_codes: decision.reasonCodes,
      });
    }

    if (decision.action === DecisionAction.REQUIRE_APPROVAL) {
      const result = await this.approvalBroker.requestApproval(
        operationId,
        OperationType.REMEMBER,
        request.scope,
        request.context,
        risk,
        redactedContent,
      );
      this._emit(
        EventType.APPROVAL_REQUESTED,
        request.scope,
        request.context,
        operationId,
        "remember",
      );

      if (result === undefined) {
        // Async approval — store as pending
        this.storeOperation(
          operationId,
          OperationType.REMEMBER,
          OperationStatus.PENDING_APPROVAL,
          decision,
          risk,
          undefined,
          storageBody,
          request.scope,
        );
        const response: MemoryOperationResponse = {
          operationId,
          status: OperationStatus.PENDING_APPROVAL,
          decision,
          riskAssessment: risk,
        };
        this.idempotencyStore.store(idempotencyKey, requestBody, response);
        return response;
      }

      if (!result.approved) {
        this.storeOperation(
          operationId,
          OperationType.REMEMBER,
          OperationStatus.BLOCKED,
          decision,
          risk,
          undefined,
          undefined,
          request.scope,
        );
        this._emit(EventType.BLOCKED, request.scope, request.context, operationId, "remember");
        throw new ApprovalDeniedError(undefined, {
          operation_id: operationId,
        });
      }
    }

    // Stage 5: Provider execution
    const now = new Date();
    const memoryId = `mem-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const memory: MemoryRecord = {
      memoryId,
      content: redactedContent,
      tags: request.tags ?? [],
      scope: request.scope,
      metadata: request.metadata,
      ttlSeconds: request.ttlSeconds,
      createdAt: now,
      updatedAt: now,
    };

    this._emit(
      EventType.PROVIDER_ATTEMPTED,
      request.scope,
      request.context,
      operationId,
      "remember",
    );

    let stored: MemoryRecord;
    try {
      stored = await this.adapter.createMemory(memory);
    } catch (err) {
      if (err instanceof AdapterError) {
        this.storeOperation(
          operationId,
          OperationType.REMEMBER,
          OperationStatus.FAILED,
          decision,
          risk,
          memoryId,
        );
        throw new ProviderUnavailableError(`Adapter error: ${err.message}`);
      }
      throw err;
    }

    // Stage 6: Committed
    this._emit(EventType.COMMITTED, request.scope, request.context, operationId, "remember");
    this.storeOperation(
      operationId,
      OperationType.REMEMBER,
      OperationStatus.COMMITTED,
      decision,
      risk,
      memoryId,
      undefined,
      request.scope,
    );

    const response: MemoryOperationResponse = {
      operationId,
      status: OperationStatus.COMMITTED,
      memory: stored,
      riskAssessment: risk,
      decision,
    };
    this.idempotencyStore.store(idempotencyKey, requestBody, response);
    return response;
  }

  // -----------------------------------------------------------------------
  // Update memory
  // -----------------------------------------------------------------------

  async updateMemory(
    memoryId: string,
    request: MemoryUpdateRequest,
    idempotencyKey: string,
    scope?: MemoryScope,
  ): Promise<MemoryOperationResponse> {
    const body = {
      ...serializeRequest(request as unknown as Record<string, unknown>),
      memory_id: memoryId,
    };

    const [isDup, cached] = this.idempotencyStore.check(idempotencyKey, body);
    if (isDup && cached) return cached as MemoryOperationResponse;
    if (isDup && !cached) throw new ConflictError("Idempotency key conflict");

    const existing = await this.adapter.getMemory(memoryId);
    if (!existing) throw new NotFoundError(`Memory ${memoryId} not found`);

    const operationId = `op-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const useScope = scope ?? existing.scope;
    const content = request.content ?? existing.content;
    const [redactedContent] = this.redactor.redact(content);
    const redactedBody: Record<string, unknown> =
      request.content != null ? { ...body, content: redactedContent } : body;

    this._emit(EventType.RECEIVED, useScope, request.context, operationId, "update");

    const risk = this.riskEngine.assess(
      OperationType.UPDATE,
      content,
      useScope,
      request.context,
    );
    const contentFlags = this.riskEngine.assessContentFlags(content);
    this._emit(EventType.RISK_ASSESSED, useScope, request.context, operationId, "update", {
      score: risk.score,
      level: risk.level,
    });

    const decision = this.policyEngine.evaluate(
      OperationType.UPDATE,
      risk,
      useScope,
      request.context,
      contentFlags,
      content.length,
    );
    this._emit(EventType.POLICY_DECIDED, useScope, request.context, operationId, "update", {
      action: decision.action,
      reason_codes: decision.reasonCodes,
    });

    if (decision.action === DecisionAction.DENY) {
      this.storeOperation(
        operationId,
        OperationType.UPDATE,
        OperationStatus.BLOCKED,
        decision,
        risk,
        memoryId,
        undefined,
        useScope,
      );
      this._emit(EventType.BLOCKED, useScope, request.context, operationId, "update");
      throw new PolicyDeniedError(undefined, { operation_id: operationId });
    }

    if (decision.action === DecisionAction.QUARANTINE) {
      this.quarantineStore.store(operationId, redactedBody, decision.reasonCodes);
      this.storeOperation(
        operationId,
        OperationType.UPDATE,
        OperationStatus.QUARANTINED,
        decision,
        risk,
        memoryId,
        undefined,
        useScope,
      );
      this._emit(EventType.BLOCKED, useScope, request.context, operationId, "update");
      throw new QuarantinedError(undefined, { operation_id: operationId });
    }

    if (decision.action === DecisionAction.REQUIRE_APPROVAL) {
      const result = await this.approvalBroker.requestApproval(
        operationId, OperationType.UPDATE, useScope, request.context, risk, redactedContent,
      );
      this._emit(EventType.APPROVAL_REQUESTED, useScope, request.context, operationId, "update");
      if (result === undefined) {
        this.storeOperation(
          operationId,
          OperationType.UPDATE,
          OperationStatus.PENDING_APPROVAL,
          decision,
          risk,
          memoryId,
          redactedBody,
          useScope,
        );
        const resp: MemoryOperationResponse = {
          operationId, status: OperationStatus.PENDING_APPROVAL, decision, riskAssessment: risk,
        };
        this.idempotencyStore.store(idempotencyKey, body, resp);
        return resp;
      }
      if (!result.approved) {
        this.storeOperation(
          operationId,
          OperationType.UPDATE,
          OperationStatus.BLOCKED,
          decision,
          risk,
          memoryId,
          undefined,
          useScope,
        );
        this._emit(EventType.BLOCKED, useScope, request.context, operationId, "update");
        throw new ApprovalDeniedError(undefined, { operation_id: operationId });
      }
    }

    this._emit(EventType.PROVIDER_ATTEMPTED, useScope, request.context, operationId, "update");
    let updated: MemoryRecord;
    try {
      const patch: Record<string, unknown> = {};
      if (request.content != null) patch.content = redactedContent;
      if (request.tags != null) patch.tags = request.tags;
      if (request.metadataPatch != null) patch.metadata_patch = request.metadataPatch;
      if (request.ttlSeconds != null) patch.ttl_seconds = request.ttlSeconds;
      updated = await this.adapter.updateMemory(memoryId, patch);
    } catch (err) {
      if (err instanceof AdapterError) {
        if (err.code === "NOT_FOUND") throw new NotFoundError(`Memory ${memoryId} not found`);
        throw new ProviderUnavailableError(`Adapter error: ${err.message}`);
      }
      throw err;
    }

    this._emit(EventType.COMMITTED, useScope, request.context, operationId, "update");
    this.storeOperation(
      operationId,
      OperationType.UPDATE,
      OperationStatus.COMMITTED,
      decision,
      risk,
      memoryId,
      undefined,
      useScope,
    );

    const response: MemoryOperationResponse = {
      operationId, status: OperationStatus.COMMITTED,
      memory: updated, riskAssessment: risk, decision,
    };
    this.idempotencyStore.store(idempotencyKey, body, response);
    return response;
  }

  // -----------------------------------------------------------------------
  // Delete memory
  // -----------------------------------------------------------------------

  async deleteMemory(
    memoryId: string,
    context: OperationContext,
    idempotencyKey: string,
    scope?: MemoryScope,
  ): Promise<OperationStatusResponse> {
    const body = { memory_id: memoryId, context: serializeRequest(context as unknown as Record<string, unknown>) };

    const [isDup, cached] = this.idempotencyStore.check(idempotencyKey, body);
    if (isDup && cached) return cached as OperationStatusResponse;
    if (isDup && !cached) throw new ConflictError("Idempotency key conflict");

    const existing = await this.adapter.getMemory(memoryId);
    if (!existing) throw new NotFoundError(`Memory ${memoryId} not found`);

    const operationId = `op-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const useScope = scope ?? existing.scope;
    const [redactedExistingContent] = this.redactor.redact(existing.content);

    this._emit(EventType.RECEIVED, useScope, context, operationId, "forget");

    const risk = this.riskEngine.assess(OperationType.FORGET, existing.content, useScope, context);
    const contentFlags = this.riskEngine.assessContentFlags(existing.content);
    this._emit(EventType.RISK_ASSESSED, useScope, context, operationId, "forget", { score: risk.score, level: risk.level });

    const decision = this.policyEngine.evaluate(
      OperationType.FORGET, risk, useScope, context, contentFlags, existing.content.length,
    );
    this._emit(EventType.POLICY_DECIDED, useScope, context, operationId, "forget", {
      action: decision.action,
      reason_codes: decision.reasonCodes,
    });

    if (decision.action === DecisionAction.DENY) {
      this.storeOperation(
        operationId,
        OperationType.FORGET,
        OperationStatus.BLOCKED,
        decision,
        risk,
        memoryId,
        undefined,
        useScope,
      );
      this._emit(EventType.BLOCKED, useScope, context, operationId, "forget");
      throw new PolicyDeniedError(undefined, { operation_id: operationId });
    }

    if (decision.action === DecisionAction.QUARANTINE) {
      this.quarantineStore.store(operationId, body, decision.reasonCodes);
      this.storeOperation(
        operationId,
        OperationType.FORGET,
        OperationStatus.QUARANTINED,
        decision,
        risk,
        memoryId,
        undefined,
        useScope,
      );
      this._emit(EventType.BLOCKED, useScope, context, operationId, "forget");
      throw new QuarantinedError(undefined, { operation_id: operationId });
    }

    if (decision.action === DecisionAction.REQUIRE_APPROVAL) {
      const result = await this.approvalBroker.requestApproval(
        operationId,
        OperationType.FORGET,
        useScope,
        context,
        risk,
        redactedExistingContent,
      );
      this._emit(EventType.APPROVAL_REQUESTED, useScope, context, operationId, "forget");
      if (result === undefined) {
        this.storeOperation(
          operationId,
          OperationType.FORGET,
          OperationStatus.PENDING_APPROVAL,
          decision,
          risk,
          memoryId,
          body,
          useScope,
        );
        const resp: OperationStatusResponse = {
          operationId, operationType: OperationType.FORGET,
          status: OperationStatus.PENDING_APPROVAL, memoryId, decision, riskAssessment: risk,
          createdAt: new Date(), updatedAt: new Date(),
        };
        this.idempotencyStore.store(idempotencyKey, body, resp);
        return resp;
      }
      if (!result.approved) {
        this.storeOperation(
          operationId,
          OperationType.FORGET,
          OperationStatus.BLOCKED,
          decision,
          risk,
          memoryId,
          undefined,
          useScope,
        );
        this._emit(EventType.BLOCKED, useScope, context, operationId, "forget");
        throw new ApprovalDeniedError(undefined, { operation_id: operationId });
      }
    }

    this._emit(EventType.PROVIDER_ATTEMPTED, useScope, context, operationId, "forget");
    try {
      await this.adapter.deleteMemory(memoryId);
    } catch (err) {
      if (err instanceof AdapterError) {
        if (err.code === "NOT_FOUND") throw new NotFoundError(`Memory ${memoryId} not found`);
        throw new ProviderUnavailableError(`Adapter error: ${err.message}`);
      }
      throw err;
    }

    this._emit(EventType.COMMITTED, useScope, context, operationId, "forget");
    this.storeOperation(
      operationId,
      OperationType.FORGET,
      OperationStatus.COMMITTED,
      decision,
      risk,
      memoryId,
      undefined,
      useScope,
    );

    const response: OperationStatusResponse = {
      operationId, operationType: OperationType.FORGET,
      status: OperationStatus.COMMITTED, memoryId, decision, riskAssessment: risk,
      createdAt: new Date(), updatedAt: new Date(),
    };
    this.idempotencyStore.store(idempotencyKey, body, response);
    return response;
  }

  // -----------------------------------------------------------------------
  // Get & search
  // -----------------------------------------------------------------------

  async getMemory(memoryId: string): Promise<MemoryRecord> {
    const result = await this.adapter.getMemory(memoryId);
    if (!result) throw new NotFoundError(`Memory ${memoryId} not found`);
    return result;
  }

  async searchMemories(
    request: MemorySearchRequest,
  ): Promise<MemorySearchResponse> {
    const operationId = `op-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    this._emit(EventType.RECEIVED, request.scope, request.context, operationId, "search");

    const risk = this.riskEngine.assess(
      OperationType.SEARCH,
      request.query,
      request.scope,
      request.context,
    );
    this._emit(EventType.RISK_ASSESSED, request.scope, request.context, operationId, "search", {
      score: risk.score,
      level: risk.level,
    });

    const contentFlags = this.riskEngine.assessContentFlags(request.query);
    const decision = this.policyEngine.evaluate(
      OperationType.SEARCH,
      risk,
      request.scope,
      request.context,
      contentFlags,
      request.query.length,
    );
    this._emit(EventType.POLICY_DECIDED, request.scope, request.context, operationId, "search", {
      action: decision.action,
      reason_codes: decision.reasonCodes,
    });

    if (decision.action === DecisionAction.DENY) {
      this._emit(EventType.BLOCKED, request.scope, request.context, operationId, "search");
      throw new PolicyDeniedError(undefined, { operation_id: operationId });
    }

    this._emit(
      EventType.PROVIDER_ATTEMPTED,
      request.scope,
      request.context,
      operationId,
      "search",
    );
    let hits;
    try {
      hits = await this.adapter.searchMemories(
        request.query,
        scopeToSnake(request.scope),
        request.limit ?? 20,
        request.filters,
      );
    } catch (err) {
      if (err instanceof AdapterError) {
        throw new ProviderUnavailableError(`Adapter error: ${err.message}`);
      }
      throw err;
    }

    this._emit(EventType.COMMITTED, request.scope, request.context, operationId, "search");
    return { hits };
  }

  // -----------------------------------------------------------------------
  // Operation status & approval
  // -----------------------------------------------------------------------

  getOperationStatus(operationId: string): OperationStatusResponse {
    const op = this.operations.get(operationId);
    if (!op) throw new NotFoundError(`Operation ${operationId} not found`);
    return {
      operationId: op.operationId,
      operationType: op.operationType,
      status: op.status,
      memoryId: op.memoryId,
      decision: op.decision,
      riskAssessment: op.riskAssessment,
      createdAt: op.createdAt,
      updatedAt: op.updatedAt,
    };
  }

  async approveOperation(
    operationId: string,
    actorId: string,
    notes?: string,
  ): Promise<OperationStatusResponse> {
    const op = this.operations.get(operationId);
    if (!op) throw new NotFoundError(`Operation ${operationId} not found`);
    if (op.status !== OperationStatus.PENDING_APPROVAL) {
      throw new ConflictError(
        `Operation ${operationId} is not pending approval`,
      );
    }

    this.approvalBroker.resolveManual(operationId, true, actorId, notes);

    // Execute the deferred operation
    if (op.requestPayload) {
      if (op.operationType === OperationType.REMEMBER) {
        const now = new Date();
        const memoryId = `mem-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        const req = op.requestPayload;
        const memory: MemoryRecord = {
          memoryId,
          content: req.content as string,
          tags: (req.tags as string[]) ?? [],
          scope: req.scope as MemoryScope,
          metadata: req.metadata as Record<string, unknown>,
          ttlSeconds: req.ttlSeconds as number | undefined,
          createdAt: now,
          updatedAt: now,
        };
        await this.adapter.createMemory(memory);
        op.memoryId = memoryId;
      } else if (op.operationType === OperationType.UPDATE) {
        const mid = (op.requestPayload.memory_id as string) ?? op.memoryId;
        const patch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(op.requestPayload)) {
          if (k !== "memory_id" && k !== "context") patch[k] = v;
        }
        if (mid) await this.adapter.updateMemory(mid, patch);
      } else if (op.operationType === OperationType.FORGET) {
        const mid = (op.requestPayload.memory_id as string) ?? op.memoryId;
        if (mid) await this.adapter.deleteMemory(mid);
      }
    }

    op.status = OperationStatus.COMMITTED;
    op.updatedAt = new Date();
    this._emit(EventType.COMMITTED, op.scope, undefined, operationId, undefined, {
      approval: {
        actor_id: actorId,
        notes: notes ?? null,
        decision: "approved",
      },
    });

    return {
      operationId: op.operationId,
      operationType: op.operationType,
      status: op.status,
      memoryId: op.memoryId,
      decision: op.decision,
      riskAssessment: op.riskAssessment,
      createdAt: op.createdAt,
      updatedAt: op.updatedAt,
    };
  }

  async denyOperation(
    operationId: string,
    actorId: string,
    notes?: string,
  ): Promise<OperationStatusResponse> {
    const op = this.operations.get(operationId);
    if (!op) throw new NotFoundError(`Operation ${operationId} not found`);
    if (op.status !== OperationStatus.PENDING_APPROVAL) {
      throw new ConflictError(
        `Operation ${operationId} is not pending approval`,
      );
    }

    this.approvalBroker.resolveManual(operationId, false, actorId, notes);
    op.status = OperationStatus.BLOCKED;
    op.updatedAt = new Date();
    this._emit(EventType.BLOCKED, op.scope, undefined, operationId, undefined, {
      approval: {
        actor_id: actorId,
        notes: notes ?? null,
        decision: "denied",
      },
    });

    return {
      operationId: op.operationId,
      operationType: op.operationType,
      status: op.status,
      memoryId: op.memoryId,
      decision: op.decision,
      riskAssessment: op.riskAssessment,
      createdAt: op.createdAt,
      updatedAt: op.updatedAt,
    };
  }

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  private storeOperation(
    operationId: string,
    operationType: OperationType,
    status: OperationStatus,
    decision: PolicyDecision,
    risk?: RiskAssessment,
    memoryId?: string,
    requestPayload?: Record<string, unknown>,
    scope?: MemoryScope,
  ): OperationRecord {
    const now = new Date();
    const record: OperationRecord = {
      operationId,
      operationType,
      status,
      decision,
      riskAssessment: risk,
      memoryId,
      scope,
      requestPayload,
      createdAt: now,
      updatedAt: now,
    };
    this.operations.set(operationId, record);
    return record;
  }
}
