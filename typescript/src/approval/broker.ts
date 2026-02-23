/**
 * Approval broker for Memproof.
 *
 * Bridge to Attesta approval pipeline. Converts memory mutation requests
 * to Attesta action context and processes approval verdicts.
 */

import type {
  MemoryScope,
  OperationContext,
  OperationType,
  RiskAssessment,
} from "../types.js";

/**
 * Result of an approval request.
 */
export interface ApprovalResult {
  approved: boolean;
  modified: boolean;
  notes?: string;
}

export class ApprovalBroker {
  private readonly attestaUrl: string;
  private readonly attestaToken: string;
  private readonly enabled: boolean;
  /** In-memory pending approvals for manual flow. */
  private readonly pending = new Map<
    string,
    Record<string, unknown>
  >();

  constructor(options: {
    attestaUrl?: string;
    attestaToken?: string;
    enabled?: boolean;
  } = {}) {
    this.attestaUrl = options.attestaUrl ?? "";
    this.attestaToken = options.attestaToken ?? "";
    this.enabled = options.enabled ?? false;
  }

  /**
   * Build Attesta-compatible action context per ARCHITECTURE.md section 7.
   */
  buildActionContext(
    operationId: string,
    operationType: OperationType,
    scope: MemoryScope,
    context: OperationContext,
    risk: RiskAssessment,
    content?: string,
  ): Record<string, unknown> {
    return {
      function_name: `memory.${operationType}`,
      kwargs: {
        operation_id: operationId,
        content_preview:
          content && content.length > 200
            ? content.slice(0, 200) + "..."
            : content,
        scope: {
          tenant_id: scope.tenantId,
          project_id: scope.projectId,
          agent_id: scope.agentId,
          session_id: scope.sessionId,
          subject_id: scope.subjectId,
        },
      },
      agent_id: scope.agentId,
      session_id: scope.sessionId,
      metadata: {
        source: context.source,
        actor_type: context.actorType,
        actor_id: context.actorId,
      },
      hints: {
        risk_score: risk.score,
        risk_level: risk.level,
        risk_factors: risk.factors.map((f) => f.name),
      },
    };
  }

  /**
   * Request approval from Attesta or queue for manual approval.
   *
   * Returns ApprovalResult if synchronous, undefined if async (pending).
   */
  async requestApproval(
    operationId: string,
    operationType: OperationType,
    scope: MemoryScope,
    context: OperationContext,
    risk: RiskAssessment,
    content?: string,
  ): Promise<ApprovalResult | undefined> {
    const actionContext = this.buildActionContext(
      operationId,
      operationType,
      scope,
      context,
      risk,
      content,
    );

    if (this.enabled && this.attestaUrl) {
      return this.requestAttesta(actionContext);
    }

    // Queue for manual approval
    this.pending.set(operationId, actionContext);
    return undefined; // Async - will be resolved via approve/deny
  }

  private async requestAttesta(
    actionContext: Record<string, unknown>,
  ): Promise<ApprovalResult> {
    try {
      const resp = await fetch(
        `${this.attestaUrl}/v1/actions/evaluate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.attestaToken}`,
          },
          body: JSON.stringify(actionContext),
        },
      );

      if (resp.ok) {
        const data = (await resp.json()) as Record<string, unknown>;
        const verdict = (data.verdict as string) ?? "denied";
        return {
          approved: verdict === "approved" || verdict === "modified",
          modified: verdict === "modified",
          notes: data.notes as string | undefined,
        };
      }

      return {
        approved: false,
        modified: false,
        notes: `Attesta returned ${resp.status}`,
      };
    } catch (err) {
      return {
        approved: false,
        modified: false,
        notes: `Attesta unavailable: ${err}`,
      };
    }
  }

  /**
   * Resolve a manually pending approval.
   */
  resolveManual(
    operationId: string,
    approved: boolean,
    _actorId: string,
    _notes?: string,
  ): boolean {
    if (!this.pending.has(operationId)) return false;
    this.pending.delete(operationId);
    return true;
  }

  isPending(operationId: string): boolean {
    return this.pending.has(operationId);
  }

  getPending(operationId: string): Record<string, unknown> | undefined {
    return this.pending.get(operationId);
  }
}
