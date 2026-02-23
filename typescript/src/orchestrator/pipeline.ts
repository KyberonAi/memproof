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
import type { EventLedger } from "../events/ledger.js";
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
  private readonly eventLedger: EventLedger;
  private readonly quarantineStore: QuarantineStore;
  private readonly approvalBroker: ApprovalBroker;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly redactor = new ContentRedactor();
  private readonly operations = new Map<string, OperationRecord>();

  constructor(deps: {
    adapter: MemoryAdapter;
    riskEngine: RiskEngine;
    policyEngine: PolicyEngine;
    eventLedger: EventLedger;
    quarantineStore: QuarantineStore;
    approvalBroker: ApprovalBroker;
    idempotencyStore: IdempotencyStore;
  }) {
    this.adapter = deps.adapter;
    this.riskEngine = deps.riskEngine;
    this.policyEngine = deps.policyEngine;
    this.eventLedger = deps.eventLedger;
    this.quarantineStore = deps.quarantineStore;
    this.approvalBroker = deps.approvalBroker;
    this.idempotencyStore = deps.idempotencyStore;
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
    this.eventLedger.emit(operationId, EventType.RECEIVED, request.scope);

    // Stage 2: Risk assessment
    const risk = this.riskEngine.assess(
      OperationType.REMEMBER,
      request.content,
      request.scope,
      request.context,
    );
    const contentFlags = this.riskEngine.assessContentFlags(request.content);
    this.eventLedger.emit(operationId, EventType.RISK_ASSESSED, request.scope, {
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
    this.eventLedger.emit(
      operationId,
      EventType.POLICY_DECIDED,
      request.scope,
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
      this.eventLedger.emit(operationId, EventType.BLOCKED, request.scope);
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
      this.eventLedger.emit(operationId, EventType.BLOCKED, request.scope);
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
      this.eventLedger.emit(
        operationId,
        EventType.APPROVAL_REQUESTED,
        request.scope,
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
        this.eventLedger.emit(operationId, EventType.BLOCKED, request.scope);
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

    this.eventLedger.emit(
      operationId,
      EventType.PROVIDER_ATTEMPTED,
      request.scope,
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
    this.eventLedger.emit(operationId, EventType.COMMITTED, request.scope);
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

    this.eventLedger.emit(operationId, EventType.RECEIVED, useScope);

    const risk = this.riskEngine.assess(
      OperationType.UPDATE,
      content,
      useScope,
      request.context,
    );
    const contentFlags = this.riskEngine.assessContentFlags(content);
    this.eventLedger.emit(operationId, EventType.RISK_ASSESSED, useScope, {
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
    this.eventLedger.emit(operationId, EventType.POLICY_DECIDED, useScope, {
      action: decision.action,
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
      this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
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
      this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
      throw new QuarantinedError(undefined, { operation_id: operationId });
    }

    if (decision.action === DecisionAction.REQUIRE_APPROVAL) {
      const result = await this.approvalBroker.requestApproval(
        operationId, OperationType.UPDATE, useScope, request.context, risk, redactedContent,
      );
      this.eventLedger.emit(operationId, EventType.APPROVAL_REQUESTED, useScope);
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
        this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
        throw new ApprovalDeniedError(undefined, { operation_id: operationId });
      }
    }

    this.eventLedger.emit(operationId, EventType.PROVIDER_ATTEMPTED, useScope);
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

    this.eventLedger.emit(operationId, EventType.COMMITTED, useScope);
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

    this.eventLedger.emit(operationId, EventType.RECEIVED, useScope);

    const risk = this.riskEngine.assess(OperationType.FORGET, existing.content, useScope, context);
    const contentFlags = this.riskEngine.assessContentFlags(existing.content);
    this.eventLedger.emit(operationId, EventType.RISK_ASSESSED, useScope, { score: risk.score, level: risk.level });

    const decision = this.policyEngine.evaluate(
      OperationType.FORGET, risk, useScope, context, contentFlags, existing.content.length,
    );
    this.eventLedger.emit(operationId, EventType.POLICY_DECIDED, useScope, { action: decision.action });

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
      this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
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
      this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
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
      this.eventLedger.emit(operationId, EventType.APPROVAL_REQUESTED, useScope);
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
        this.eventLedger.emit(operationId, EventType.BLOCKED, useScope);
        throw new ApprovalDeniedError(undefined, { operation_id: operationId });
      }
    }

    this.eventLedger.emit(operationId, EventType.PROVIDER_ATTEMPTED, useScope);
    try {
      await this.adapter.deleteMemory(memoryId);
    } catch (err) {
      if (err instanceof AdapterError) {
        if (err.code === "NOT_FOUND") throw new NotFoundError(`Memory ${memoryId} not found`);
        throw new ProviderUnavailableError(`Adapter error: ${err.message}`);
      }
      throw err;
    }

    this.eventLedger.emit(operationId, EventType.COMMITTED, useScope);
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
    this.eventLedger.emit(operationId, EventType.RECEIVED, request.scope);

    const risk = this.riskEngine.assess(
      OperationType.SEARCH,
      request.query,
      request.scope,
      request.context,
    );
    this.eventLedger.emit(operationId, EventType.RISK_ASSESSED, request.scope, {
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
    this.eventLedger.emit(operationId, EventType.POLICY_DECIDED, request.scope, {
      action: decision.action,
    });

    if (decision.action === DecisionAction.DENY) {
      this.eventLedger.emit(operationId, EventType.BLOCKED, request.scope);
      throw new PolicyDeniedError(undefined, { operation_id: operationId });
    }

    this.eventLedger.emit(
      operationId,
      EventType.PROVIDER_ATTEMPTED,
      request.scope,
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

    this.eventLedger.emit(operationId, EventType.COMMITTED, request.scope);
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
    this.eventLedger.emit(operationId, EventType.COMMITTED, op.scope, {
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
    this.eventLedger.emit(operationId, EventType.BLOCKED, op.scope, {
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
