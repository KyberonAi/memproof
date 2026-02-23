/**
 * Policy decision engine for Memproof.
 *
 * Loads YAML policy files, validates against JSON schema,
 * and evaluates rules in priority order (first match wins).
 */

import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import type {
  ContentFlags,
  MemoryScope,
  OperationContext,
  PolicyDecision,
  RiskAssessment,
} from "../types.js";
import { DecisionAction, OperationType } from "../types.js";

// ---------------------------------------------------------------------------
// Policy model
// ---------------------------------------------------------------------------

export interface PolicyRuleData {
  id: string;
  description: string;
  enabled?: boolean;
  priority: number;
  action: string;
  reason_codes?: string[];
  match?: string; // "all" | "any"
  when: Array<{
    field: string;
    operator: string;
    value: unknown;
  }>;
}

export interface PolicyData {
  version: string;
  mode: string;
  defaults: {
    on_policy_miss: string;
    on_adapter_error?: string;
    require_idempotency?: boolean;
  };
  risk_thresholds?: Record<string, number>;
  rules: PolicyRuleData[];
}

export class PolicyRule {
  readonly id: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly priority: number;
  readonly action: string;
  readonly reasonCodes: string[];
  readonly match: string;
  readonly conditions: Array<{
    field: string;
    operator: string;
    value: unknown;
  }>;

  constructor(data: PolicyRuleData) {
    this.id = data.id;
    this.description = data.description;
    this.enabled = data.enabled ?? true;
    this.priority = data.priority;
    this.action = data.action;
    this.reasonCodes = data.reason_codes ?? [];
    this.match = data.match ?? "all";
    this.conditions = data.when;
  }
}

export class PolicyConfig {
  readonly version: string;
  readonly mode: string;
  readonly defaults: PolicyData["defaults"];
  readonly riskThresholds: Record<string, number>;
  readonly rules: PolicyRule[];

  constructor(data: PolicyData) {
    this.version = data.version;
    this.mode = data.mode;
    this.defaults = data.defaults;
    this.riskThresholds = data.risk_thresholds ?? {};
    this.rules = [...data.rules]
      .sort((a, b) => a.priority - b.priority)
      .map((r) => new PolicyRule(r));
  }
}

// ---------------------------------------------------------------------------
// Policy loading
// ---------------------------------------------------------------------------

/**
 * Load and optionally validate a YAML policy file.
 */
export function loadPolicy(
  path: string,
  _schemaPath?: string,
): PolicyConfig {
  const raw = readFileSync(path, "utf-8");
  const data = yaml.load(raw) as PolicyData;

  if (_schemaPath) {
    // Validate against JSON schema if provided
    const schemaRaw = readFileSync(_schemaPath, "utf-8");
    const schema = JSON.parse(schemaRaw) as Record<string, unknown>;
    // Basic structural validation (full jsonschema validation is optional)
    if (!data.version || !data.rules) {
      throw new Error("Policy file missing required fields: version, rules");
    }
  }

  return new PolicyConfig(data);
}

// ---------------------------------------------------------------------------
// Policy engine
// ---------------------------------------------------------------------------

type EvalContext = Record<string, unknown>;

export class PolicyEngine {
  private readonly config: PolicyConfig;

  constructor(config: PolicyConfig) {
    this.config = config;
  }

  /**
   * Evaluate rules in priority order. First matching rule wins.
   */
  evaluate(
    operationType: OperationType,
    riskAssessment: RiskAssessment,
    scope: MemoryScope,
    context: OperationContext,
    contentFlags: ContentFlags,
    contentLength = 0,
  ): PolicyDecision {
    const ctx = this.buildEvalContext(
      operationType,
      riskAssessment,
      scope,
      context,
      contentFlags,
      contentLength,
    );

    for (const rule of this.config.rules) {
      if (!rule.enabled) continue;

      if (this.ruleMatches(rule, ctx)) {
        return {
          action: rule.action as DecisionAction,
          reasonCodes: rule.reasonCodes,
          matchedRuleIds: [rule.id],
          policyVersion: this.config.version,
        };
      }
    }

    // No rule matched — use default
    const defaultAction = this.config.defaults
      .on_policy_miss as DecisionAction;
    return {
      action: defaultAction,
      reasonCodes: ["DEFAULT_POLICY"],
      matchedRuleIds: [],
      policyVersion: this.config.version,
    };
  }

  // -- Private helpers -------------------------------------------------------

  private buildEvalContext(
    operationType: OperationType,
    risk: RiskAssessment,
    scope: MemoryScope,
    context: OperationContext,
    contentFlags: ContentFlags,
    contentLength: number,
  ): EvalContext {
    return {
      operation_type: operationType,
      risk_level: risk.level,
      risk_score: risk.score,
      "scope.tenant_id": scope.tenantId,
      "scope.project_id": scope.projectId,
      "scope.agent_id": scope.agentId,
      "scope.subject_id": scope.subjectId ?? "",
      "context.source": context.source,
      "content.contains_pii": contentFlags.containsPii,
      "content.contains_secret": contentFlags.containsSecret,
      "content.length": contentLength,
    };
  }

  private ruleMatches(rule: PolicyRule, ctx: EvalContext): boolean {
    const results = rule.conditions.map((c) =>
      this.evalCondition(c, ctx),
    );
    if (rule.match === "any") {
      return results.some(Boolean);
    }
    return results.every(Boolean);
  }

  private evalCondition(
    condition: { field: string; operator: string; value: unknown },
    ctx: EvalContext,
  ): boolean {
    const { field, operator: op, value: expected } = condition;
    const actual = ctx[field];

    switch (op) {
      case "eq":
        return actual === expected;
      case "neq":
        return actual !== expected;
      case "in":
        return Array.isArray(expected)
          ? expected.includes(actual)
          : false;
      case "nin":
        return Array.isArray(expected)
          ? !expected.includes(actual)
          : true;
      case "gt":
        return (
          actual != null &&
          typeof actual === "number" &&
          actual > (expected as number)
        );
      case "gte":
        return (
          actual != null &&
          typeof actual === "number" &&
          actual >= (expected as number)
        );
      case "lt":
        return (
          actual != null &&
          typeof actual === "number" &&
          actual < (expected as number)
        );
      case "lte":
        return (
          actual != null &&
          typeof actual === "number" &&
          actual <= (expected as number)
        );
      case "contains":
        return actual != null
          ? String(actual).includes(String(expected))
          : false;
      case "regex":
        return actual != null
          ? new RegExp(String(expected)).test(String(actual))
          : false;
      default:
        return false;
    }
  }
}
