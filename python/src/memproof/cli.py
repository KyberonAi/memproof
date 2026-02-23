"""Memproof Policy Testing CLI.

Dry-run operations against a policy file to see what decisions would be made.

Usage:
    python -m memproof policy validate --file memproof.yaml
    python -m memproof policy test --file memproof.yaml --content "some text" \\
        --tenant acme --project chatbot --agent a1 \\
        --actor-type agent --actor-id a1 --source test --operation remember
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from typing import Any

from .models.core import (
    ActorType,
    MemoryScope,
    OperationContext,
    OperationType,
)
from .policy.engine import PolicyEngine, load_policy
from .risk.engine import RiskEngine


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="memproof",
        description="Memproof — policy testing CLI",
    )
    sub = parser.add_subparsers(dest="command")

    # policy subcommand
    policy_cmd = sub.add_parser("policy", help="Policy operations")
    policy_sub = policy_cmd.add_subparsers(dest="action")

    # policy validate
    validate_cmd = policy_sub.add_parser("validate", help="Validate a policy YAML file")
    validate_cmd.add_argument("--file", "-f", required=True, help="Path to policy YAML file")

    # policy test
    test_cmd = policy_sub.add_parser("test", help="Dry-run an operation against a policy")
    test_cmd.add_argument("--file", "-f", required=True, help="Path to policy YAML file")
    test_cmd.add_argument("--content", "-c", required=True, help="Memory content to test")
    test_cmd.add_argument("--tenant", required=True, help="Tenant ID")
    test_cmd.add_argument("--project", default="", help="Project ID")
    test_cmd.add_argument("--agent", default="", help="Agent ID")
    test_cmd.add_argument(
        "--actor-type",
        default="agent",
        choices=[e.value for e in ActorType],
        help="Actor type (default: agent)",
    )
    test_cmd.add_argument("--actor-id", default="test-actor", help="Actor ID")
    test_cmd.add_argument("--source", default="cli", help="Source (default: cli)")
    test_cmd.add_argument(
        "--operation",
        default="remember",
        choices=[e.value for e in OperationType],
        help="Operation type (default: remember)",
    )
    test_cmd.add_argument("--tags", nargs="*", default=[], help="Tags (space-separated)")
    test_cmd.add_argument(
        "--json", dest="json_output", action="store_true", help="Output as JSON"
    )

    return parser


def _validate(args: argparse.Namespace) -> int:
    """Validate a policy file."""
    try:
        config = load_policy(args.file)
        print(f"Policy file is valid: {args.file}")
        print(f"  Rules: {len(config.rules)}")
        default_action = config.defaults.get("on_policy_miss", "N/A")
        print(f"  Default action: {default_action}")
        if config.risk_thresholds:
            print(
                f"  Risk thresholds: "
                f"low_max={config.risk_thresholds.get('low_max', 'N/A')}, "
                f"medium_max={config.risk_thresholds.get('medium_max', 'N/A')}, "
                f"high_max={config.risk_thresholds.get('high_max', 'N/A')}"
            )
        return 0
    except Exception as e:
        print(f"Policy validation failed: {e}", file=sys.stderr)
        return 1


def _test(args: argparse.Namespace) -> int:
    """Dry-run an operation against a policy."""
    try:
        config = load_policy(args.file)
    except Exception as e:
        print(f"Failed to load policy: {e}", file=sys.stderr)
        return 1

    risk_engine = RiskEngine(config.risk_thresholds or None)
    policy_engine = PolicyEngine(config)

    scope = MemoryScope(
        tenant_id=args.tenant,
        project_id=args.project,
        agent_id=args.agent,
    )
    context = OperationContext(
        actor_type=ActorType(args.actor_type),
        actor_id=args.actor_id,
        source=args.source,
        timestamp=datetime.now(timezone.utc),
    )
    operation_type = OperationType(args.operation)

    # Risk assessment
    risk = risk_engine.assess(
        operation_type=operation_type,
        content=args.content,
        scope=scope,
        context=context,
    )

    # Content flags for policy evaluation
    content_flags = risk_engine.assess_content_flags(args.content)

    # Policy decision
    decision = policy_engine.evaluate(
        operation_type=operation_type,
        risk_assessment=risk,
        scope=scope,
        context=context,
        content_flags=content_flags,
        content_length=len(args.content),
    )

    if args.json_output:
        output: dict[str, Any] = {
            "risk": {
                "score": risk.score,
                "level": risk.level.value,
                "factors": [
                    {
                        "name": f.name,
                        "contribution": f.contribution,
                        "description": f.description,
                        "evidence": f.evidence,
                    }
                    for f in risk.factors
                ],
            },
            "decision": {
                "action": decision.action.value,
                "matched_rule_ids": decision.matched_rule_ids,
                "reason_codes": decision.reason_codes,
                "policy_version": decision.policy_version,
            },
        }
        print(json.dumps(output, indent=2))
    else:
        separator = "-" * 60
        print(separator)
        print("Memproof Policy Test — Dry Run")
        print(separator)
        print(f"Policy:    {args.file}")
        print(f"Operation: {args.operation}")
        content_preview = args.content[:80] + ("..." if len(args.content) > 80 else "")
        print(f"Content:   {content_preview}")
        print(f"Scope:     {args.tenant}/{args.project}/{args.agent}")
        print(f"Actor:     {args.actor_type}:{args.actor_id} via {args.source}")
        if args.tags:
            print(f"Tags:      {', '.join(args.tags)}")
        print()
        print("Risk Assessment:")
        print(f"  Score: {risk.score:.4f}")
        print(f"  Level: {risk.level.value}")
        if risk.factors:
            for f in risk.factors:
                evidence_str = f" [{f.evidence}]" if f.evidence else ""
                print(f"  - {f.name}: {f.contribution:.4f} -- {f.description}{evidence_str}")
        else:
            print("  - No risk factors triggered")
        print()
        print("Policy Decision:")
        print(f"  Action: {decision.action.value}")
        if decision.matched_rule_ids:
            print(f"  Rules:  {', '.join(decision.matched_rule_ids)}")
        print(f"  Reason: {', '.join(decision.reason_codes)}")
        print(separator)

    return 0


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    if args.command == "policy":
        if args.action == "validate":
            return _validate(args)
        elif args.action == "test":
            return _test(args)
        else:
            parser.parse_args(["policy", "--help"])
            return 1
    else:
        parser.print_help()
        return 1


if __name__ == "__main__":
    sys.exit(main())
