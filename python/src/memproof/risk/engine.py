"""Risk assessment engine for memory operations."""

from __future__ import annotations

import re

from ..models.core import (
    MemoryScope,
    OperationContext,
    OperationType,
    RiskAssessment,
    RiskFactor,
    RiskLevel,
)


# PII patterns for basic detection
PII_PATTERNS = [
    (r"\b\d{3}-\d{2}-\d{4}\b", "SSN pattern"),
    (r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b", "Email address"),
    (r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b", "Credit card pattern"),
    (r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b", "Phone number"),
]

SECRET_PATTERNS = [
    (r"(?i)(api[_-]?key|secret|token|password|credential)\s*[:=]\s*\S+", "Secret/key pattern"),
    (r"(?i)bearer\s+[a-zA-Z0-9._\-]+", "Bearer token"),
    (r"sk-[a-zA-Z0-9]{20,}", "API key pattern"),
]

TRUSTED_SOURCES = {"langgraph", "openai_sessions", "mcp"}


class RiskEngine:
    """Baseline memory-specific risk scorer."""

    SCORER_NAME = "memproof-baseline-v1"

    def __init__(self, thresholds: dict[str, float] | None = None) -> None:
        self.thresholds = thresholds or {
            "low_max": 0.30,
            "medium_max": 0.60,
            "high_max": 0.80,
            "critical_max": 1.00,
        }

    def assess(
        self,
        operation_type: OperationType,
        content: str | None,
        scope: MemoryScope,
        context: OperationContext,
    ) -> RiskAssessment:
        factors: list[RiskFactor] = []

        # Factor 1: Operation type risk
        op_risk = self._operation_type_risk(operation_type)
        factors.append(op_risk)

        # Factor 2: Content sensitivity (PII)
        if content:
            pii_factor = self._pii_risk(content)
            if pii_factor:
                factors.append(pii_factor)

            secret_factor = self._secret_risk(content)
            if secret_factor:
                factors.append(secret_factor)

        # Factor 3: Source trust
        source_factor = self._source_trust_risk(context.source)
        factors.append(source_factor)

        # Factor 4: Scope anomalies
        scope_factor = self._scope_risk(scope)
        if scope_factor:
            factors.append(scope_factor)

        # Compute aggregate score (weighted average of contributions)
        total = sum(f.contribution for f in factors)
        score = min(total / max(len(factors), 1), 1.0) if factors else 0.0
        # Adjust: if any single factor is very high, boost score
        max_contribution = max((f.contribution for f in factors), default=0.0)
        score = max(score, max_contribution * 0.8)
        score = min(score, 1.0)

        level = self._score_to_level(score)

        return RiskAssessment(
            score=round(score, 4),
            level=level,
            factors=factors,
            scorer=self.SCORER_NAME,
        )

    def assess_content_flags(self, content: str | None) -> dict[str, bool]:
        """Return content flags for policy conditions."""
        if not content:
            return {"contains_pii": False, "contains_secret": False}
        return {
            "contains_pii": self._has_pii(content),
            "contains_secret": self._has_secret(content),
        }

    def _operation_type_risk(self, op_type: OperationType) -> RiskFactor:
        risk_map = {
            OperationType.get: 0.05,
            OperationType.search: 0.05,
            OperationType.remember: 0.3,
            OperationType.update: 0.4,
            OperationType.forget: 0.5,
        }
        contribution = risk_map.get(op_type, 0.3)
        return RiskFactor(
            name="operation_type",
            contribution=contribution,
            description=f"Risk from {op_type.value} operation",
        )

    def _has_pii(self, content: str) -> bool:
        return any(re.search(pat, content) for pat, _ in PII_PATTERNS)

    def _has_secret(self, content: str) -> bool:
        return any(re.search(pat, content) for pat, _ in SECRET_PATTERNS)

    def _pii_risk(self, content: str) -> RiskFactor | None:
        for pattern, desc in PII_PATTERNS:
            if re.search(pattern, content):
                return RiskFactor(
                    name="content_pii",
                    contribution=0.6,
                    description=f"Content contains PII: {desc}",
                    evidence=desc,
                )
        return None

    def _secret_risk(self, content: str) -> RiskFactor | None:
        for pattern, desc in SECRET_PATTERNS:
            if re.search(pattern, content):
                return RiskFactor(
                    name="content_secret",
                    contribution=0.7,
                    description=f"Content contains secret: {desc}",
                    evidence=desc,
                )
        return None

    def _source_trust_risk(self, source: str) -> RiskFactor:
        if source in TRUSTED_SOURCES:
            return RiskFactor(
                name="source_trust",
                contribution=0.05,
                description=f"Trusted source: {source}",
            )
        return RiskFactor(
            name="source_trust",
            contribution=0.4,
            description=f"Untrusted source: {source}",
        )

    def _scope_risk(self, scope: MemoryScope) -> RiskFactor | None:
        if not scope.tenant_id or not scope.project_id:
            return RiskFactor(
                name="scope_anomaly",
                contribution=0.7,
                description="Missing tenant or project scope",
            )
        return None

    def _score_to_level(self, score: float) -> RiskLevel:
        if score <= self.thresholds.get("low_max", 0.3):
            return RiskLevel.low
        if score <= self.thresholds.get("medium_max", 0.6):
            return RiskLevel.medium
        if score <= self.thresholds.get("high_max", 0.8):
            return RiskLevel.high
        return RiskLevel.critical
