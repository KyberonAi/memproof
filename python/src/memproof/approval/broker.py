"""Attesta approval broker for Memproof."""

from __future__ import annotations

from typing import Any

import httpx

from ..models.core import (
    MemoryScope,
    OperationContext,
    OperationType,
    RiskAssessment,
)


class ApprovalResult:
    def __init__(self, approved: bool, modified: bool = False, notes: str | None = None):
        self.approved = approved
        self.modified = modified
        self.notes = notes


class ApprovalBroker:
    """Bridge to Attesta approval pipeline.

    Converts memory mutation requests to Attesta action context
    and processes approval verdicts.
    """

    def __init__(self, attesta_url: str = "", attesta_token: str = "", enabled: bool = False) -> None:
        self.attesta_url = attesta_url
        self.attesta_token = attesta_token
        self.enabled = enabled
        # In-memory pending approvals for manual flow
        self._pending: dict[str, dict[str, Any]] = {}

    def build_action_context(
        self,
        operation_id: str,
        operation_type: OperationType,
        scope: MemoryScope,
        context: OperationContext,
        risk: RiskAssessment,
        content: str | None = None,
    ) -> dict[str, Any]:
        """Build Attesta-compatible action context per ARCHITECTURE.md section 7."""
        return {
            "function_name": f"memory.{operation_type.value}",
            "kwargs": {
                "operation_id": operation_id,
                "content_preview": (content[:200] + "...") if content and len(content) > 200 else content,
                "scope": scope.model_dump(),
            },
            "agent_id": scope.agent_id,
            "session_id": scope.session_id,
            "metadata": {
                "source": context.source,
                "actor_type": context.actor_type.value,
                "actor_id": context.actor_id,
            },
            "hints": {
                "risk_score": risk.score,
                "risk_level": risk.level.value,
                "risk_factors": [f.name for f in risk.factors],
            },
        }

    async def request_approval(
        self,
        operation_id: str,
        operation_type: OperationType,
        scope: MemoryScope,
        context: OperationContext,
        risk: RiskAssessment,
        content: str | None = None,
    ) -> ApprovalResult | None:
        """Request approval from Attesta or queue for manual approval.

        Returns ApprovalResult if synchronous, None if async (pending).
        """
        action_context = self.build_action_context(
            operation_id, operation_type, scope, context, risk, content
        )

        if self.enabled and self.attesta_url:
            return await self._request_attesta(action_context)

        # Queue for manual approval
        self._pending[operation_id] = action_context
        return None  # Async - will be resolved via approve/deny endpoints

    async def _request_attesta(self, action_context: dict[str, Any]) -> ApprovalResult:
        """Call Attesta API for approval verdict."""
        try:
            async with httpx.AsyncClient() as client:
                resp = await client.post(
                    f"{self.attesta_url}/v1/actions/evaluate",
                    json=action_context,
                    headers={"Authorization": f"Bearer {self.attesta_token}"},
                    timeout=30.0,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    verdict = data.get("verdict", "denied")
                    return ApprovalResult(
                        approved=verdict in ("approved", "modified"),
                        modified=verdict == "modified",
                        notes=data.get("notes"),
                    )
                return ApprovalResult(approved=False, notes=f"Attesta returned {resp.status_code}")
        except Exception as e:
            return ApprovalResult(approved=False, notes=f"Attesta unavailable: {e}")

    def resolve_manual(self, operation_id: str, approved: bool, actor_id: str, notes: str | None = None) -> bool:
        """Resolve a manually pending approval."""
        if operation_id not in self._pending:
            return False
        del self._pending[operation_id]
        return True

    def is_pending(self, operation_id: str) -> bool:
        return operation_id in self._pending

    def get_pending(self, operation_id: str) -> dict[str, Any] | None:
        return self._pending.get(operation_id)
