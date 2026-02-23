"""Memproof + mem0 Integration Example.

This example shows how to use mem0 as the memory backend
while Memproof provides the policy/risk/audit control layer.

Requires: pip install mem0ai

Run: MEMPROOF_MEM0_API_KEY=your-key python mem0_example.py
"""
import asyncio
from memproof import Memproof

async def main():
    # Configure with mem0 backend
    mp = Memproof(
        policy="memproof.yaml",
        adapter="mem0",
        # These would normally come from env vars:
        # MEMPROOF_MEM0_API_KEY, MEMPROOF_MEM0_ORG_ID, etc.
    )

    # All operations go through Memproof's control path
    # before reaching the mem0 backend:
    # 1. Risk assessment (PII detection, content analysis)
    # 2. Policy evaluation (YAML rules)
    # 3. Approval (if required)
    # 4. mem0 API call
    # 5. Event logging (audit trail)

    result = await mp.remember(
        content="Customer prefers monthly billing cycle",
        scope={"tenant_id": "acme", "project_id": "billing", "agent_id": "billing-agent"},
        context={"actor_type": "agent", "actor_id": "billing-agent", "source": "mem0", "timestamp": "2025-01-01T00:00:00Z"},
        tags=["billing", "preference"],
    )
    print(f"Stored in mem0 via Memproof: {result.status}")
    print(f"  Risk score: {result.risk_score}")
    print(f"  Memory ID: {result.memory_id}")

if __name__ == "__main__":
    asyncio.run(main())
