"""Policy decision engine for Memproof."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml
from jsonschema import validate as json_validate

from ..models.core import (
    DecisionAction,
    MemoryScope,
    OperationContext,
    OperationType,
    PolicyDecision,
    RiskAssessment,
)


class PolicyRule:
    """Parsed policy rule."""

    def __init__(self, data: dict[str, Any]) -> None:
        self.id: str = data["id"]
        self.description: str = data["description"]
        self.enabled: bool = data.get("enabled", True)
        self.priority: int = data["priority"]
        self.action: str = data["action"]
        self.reason_codes: list[str] = data.get("reason_codes", [])
        self.match: str = data.get("match", "all")
        self.conditions: list[dict[str, Any]] = data["when"]


class PolicyConfig:
    """Loaded and validated policy configuration."""

    def __init__(self, data: dict[str, Any]) -> None:
        self.version: str = data["version"]
        self.mode: str = data["mode"]
        self.defaults = data["defaults"]
        self.risk_thresholds: dict[str, float] = data.get("risk_thresholds", {})
        self.rules: list[PolicyRule] = [
            PolicyRule(r) for r in sorted(data["rules"], key=lambda x: x["priority"])
        ]


def load_policy(path: str, schema_path: str | None = None) -> PolicyConfig:
    """Load and validate policy YAML against schema."""
    policy_data = yaml.safe_load(Path(path).read_text())

    if schema_path:
        import json
        schema = json.loads(Path(schema_path).read_text())
        json_validate(instance=policy_data, schema=schema)

    return PolicyConfig(policy_data)


def validate_policy(policy_data: dict[str, Any], schema_path: str) -> bool:
    """Validate policy dict against JSON schema. Returns True if valid."""
    import json
    schema = json.loads(Path(schema_path).read_text())
    json_validate(instance=policy_data, schema=schema)
    return True


class PolicyEngine:
    """Deterministic policy rule evaluator."""

    def __init__(self, config: PolicyConfig) -> None:
        self.config = config

    def evaluate(
        self,
        operation_type: OperationType,
        risk_assessment: RiskAssessment,
        scope: MemoryScope,
        context: OperationContext,
        content_flags: dict[str, Any],
        content_length: int = 0,
    ) -> PolicyDecision:
        """Evaluate rules in priority order. First matching rule wins."""
        eval_context = self._build_eval_context(
            operation_type, risk_assessment, scope, context, content_flags, content_length
        )

        for rule in self.config.rules:
            if not rule.enabled:
                continue

            if self._rule_matches(rule, eval_context):
                return PolicyDecision(
                    action=DecisionAction(rule.action),
                    reason_codes=rule.reason_codes,
                    matched_rule_ids=[rule.id],
                    policy_version=self.config.version,
                )

        # No rule matched - use default
        default_action = DecisionAction(self.config.defaults["on_policy_miss"])
        return PolicyDecision(
            action=default_action,
            reason_codes=["DEFAULT_POLICY"],
            matched_rule_ids=[],
            policy_version=self.config.version,
        )

    def _build_eval_context(
        self,
        operation_type: OperationType,
        risk: RiskAssessment,
        scope: MemoryScope,
        context: OperationContext,
        content_flags: dict[str, Any],
        content_length: int,
    ) -> dict[str, Any]:
        return {
            "operation_type": operation_type.value,
            "risk_level": risk.level.value,
            "risk_score": risk.score,
            "scope.tenant_id": scope.tenant_id,
            "scope.project_id": scope.project_id,
            "scope.agent_id": scope.agent_id,
            "scope.subject_id": scope.subject_id or "",
            "context.source": context.source,
            "content.contains_pii": content_flags.get("contains_pii", False),
            "content.contains_secret": content_flags.get("contains_secret", False),
            "content.length": content_length,
        }

    def _rule_matches(self, rule: PolicyRule, ctx: dict[str, Any]) -> bool:
        results = [self._eval_condition(c, ctx) for c in rule.conditions]
        if rule.match == "any":
            return any(results)
        return all(results)

    def _eval_condition(self, condition: dict[str, Any], ctx: dict[str, Any]) -> bool:
        field = condition["field"]
        op = condition["operator"]
        expected = condition["value"]
        actual = ctx.get(field)

        if op == "eq":
            return bool(actual == expected)
        if op == "neq":
            return bool(actual != expected)
        if op == "in":
            if isinstance(expected, (list, tuple, set, str, dict)):
                return bool(actual in expected)
            return False
        if op == "nin":
            if isinstance(expected, (list, tuple, set, str, dict)):
                return bool(actual not in expected)
            return False
        if op == "gt":
            return bool(actual is not None and actual > expected)
        if op == "gte":
            return bool(actual is not None and actual >= expected)
        if op == "lt":
            return bool(actual is not None and actual < expected)
        if op == "lte":
            return bool(actual is not None and actual <= expected)
        if op == "contains":
            return bool(expected in str(actual)) if actual is not None else False
        if op == "regex":
            return bool(re.search(str(expected), str(actual))) if actual is not None else False
        return False
