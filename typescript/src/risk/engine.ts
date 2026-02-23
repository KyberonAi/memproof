/**
 * Risk assessment engine for memory operations.
 *
 * Ports the Python risk engine with identical factors, weights, and scoring.
 */

import type {
  ContentFlags,
  MemoryScope,
  OperationContext,
  RiskAssessment,
  RiskFactor,
  RiskThresholds,
} from "../types.js";
import { OperationType, RiskLevel } from "../types.js";

// ---------------------------------------------------------------------------
// PII & secret detection patterns
// ---------------------------------------------------------------------------

const PII_PATTERNS: Array<[RegExp, string]> = [
  [/\b\d{3}-\d{2}-\d{4}\b/, "SSN pattern"],
  [
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
    "Email address",
  ],
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, "Credit card pattern"],
  [
    /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/,
    "Phone number",
  ],
];

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [
    /(api[_-]?key|secret|token|password|credential)\s*[:=]\s*\S+/i,
    "Secret/key pattern",
  ],
  [/bearer\s+[a-zA-Z0-9._\-]+/i, "Bearer token"],
  [/sk-[a-zA-Z0-9]{20,}/, "API key pattern"],
];

const TRUSTED_SOURCES = new Set(["langgraph", "openai_sessions", "mcp"]);

// ---------------------------------------------------------------------------
// Risk engine
// ---------------------------------------------------------------------------

const DEFAULT_THRESHOLDS: RiskThresholds = {
  lowMax: 0.3,
  mediumMax: 0.6,
  highMax: 0.8,
  criticalMax: 1.0,
};

export class RiskEngine {
  static readonly SCORER_NAME = "memproof-baseline-v1";

  private readonly thresholds: RiskThresholds;

  constructor(thresholds?: Partial<RiskThresholds>) {
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  }

  /**
   * Assess risk for a memory operation.
   */
  assess(
    operationType: OperationType,
    content: string | undefined,
    scope: MemoryScope,
    context: OperationContext,
  ): RiskAssessment {
    const factors: RiskFactor[] = [];

    // Factor 1: Operation type risk
    factors.push(this.operationTypeRisk(operationType));

    // Factor 2: Content sensitivity (PII)
    if (content) {
      const piiFactor = this.piiRisk(content);
      if (piiFactor) factors.push(piiFactor);

      const secretFactor = this.secretRisk(content);
      if (secretFactor) factors.push(secretFactor);
    }

    // Factor 3: Source trust
    factors.push(this.sourceTrustRisk(context.source));

    // Factor 4: Scope anomalies
    const scopeFactor = this.scopeRisk(scope);
    if (scopeFactor) factors.push(scopeFactor);

    // Compute aggregate score (weighted average of contributions)
    const total = factors.reduce((sum, f) => sum + f.contribution, 0);
    let score =
      factors.length > 0 ? Math.min(total / factors.length, 1.0) : 0.0;

    // Adjust: if any single factor is very high, boost score
    const maxContribution = Math.max(
      ...factors.map((f) => f.contribution),
      0.0,
    );
    score = Math.max(score, maxContribution * 0.8);
    score = Math.min(score, 1.0);

    const level = this.scoreToLevel(score);

    return {
      score: Math.round(score * 10000) / 10000,
      level,
      factors,
      scorer: RiskEngine.SCORER_NAME,
    };
  }

  /**
   * Return content flags for policy conditions.
   */
  assessContentFlags(content: string | undefined): ContentFlags {
    if (!content) {
      return { containsPii: false, containsSecret: false };
    }
    return {
      containsPii: this.hasPii(content),
      containsSecret: this.hasSecret(content),
    };
  }

  // -- Private helpers -------------------------------------------------------

  private operationTypeRisk(opType: OperationType): RiskFactor {
    const riskMap: Record<string, number> = {
      [OperationType.GET]: 0.05,
      [OperationType.SEARCH]: 0.05,
      [OperationType.REMEMBER]: 0.3,
      [OperationType.UPDATE]: 0.4,
      [OperationType.FORGET]: 0.5,
    };
    const contribution = riskMap[opType] ?? 0.3;
    return {
      name: "operation_type",
      contribution,
      description: `Risk from ${opType} operation`,
    };
  }

  private hasPii(content: string): boolean {
    return PII_PATTERNS.some(([re]) => re.test(content));
  }

  private hasSecret(content: string): boolean {
    return SECRET_PATTERNS.some(([re]) => re.test(content));
  }

  private piiRisk(content: string): RiskFactor | undefined {
    for (const [re, desc] of PII_PATTERNS) {
      if (re.test(content)) {
        return {
          name: "content_pii",
          contribution: 0.6,
          description: `Content contains PII: ${desc}`,
          evidence: desc,
        };
      }
    }
    return undefined;
  }

  private secretRisk(content: string): RiskFactor | undefined {
    for (const [re, desc] of SECRET_PATTERNS) {
      if (re.test(content)) {
        return {
          name: "content_secret",
          contribution: 0.7,
          description: `Content contains secret: ${desc}`,
          evidence: desc,
        };
      }
    }
    return undefined;
  }

  private sourceTrustRisk(source: string): RiskFactor {
    if (TRUSTED_SOURCES.has(source)) {
      return {
        name: "source_trust",
        contribution: 0.05,
        description: `Trusted source: ${source}`,
      };
    }
    return {
      name: "source_trust",
      contribution: 0.4,
      description: `Untrusted source: ${source}`,
    };
  }

  private scopeRisk(scope: MemoryScope): RiskFactor | undefined {
    if (!scope.tenantId || !scope.projectId) {
      return {
        name: "scope_anomaly",
        contribution: 0.7,
        description: "Missing tenant or project scope",
      };
    }
    return undefined;
  }

  private scoreToLevel(score: number): RiskLevel {
    if (score <= this.thresholds.lowMax) return RiskLevel.LOW;
    if (score <= this.thresholds.mediumMax) return RiskLevel.MEDIUM;
    if (score <= this.thresholds.highMax) return RiskLevel.HIGH;
    return RiskLevel.CRITICAL;
  }
}
