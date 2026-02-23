# Memproof Architecture (v0.1)

Date: 2026-02-16

## 1. Architecture Principles

1. Adapter-first: storage/retrieval stays in existing memory providers.
2. Control-plane-first: every mutation passes through policy and risk checks.
3. Deterministic decisions: same input + policy version => same decision.
4. Forensic-grade lineage: each stage emits immutable events.
5. Progressive enforcement: monitor -> enforce -> strict modes.

## 2. High-Level Components

1. API Gateway
   - REST endpoints for memory operations and approvals.
2. Operation Orchestrator
   - canonical request normalization and pipeline execution.
3. Risk Engine
   - memory-specific risk scoring and risk factors.
4. Policy Engine
   - rule evaluation and decision generation.
5. Approval Broker
   - Attesta bridge for `require_approval` decisions.
6. Adapter Runtime
   - provider connectors (LangGraph/OpenAI/MCP and additional providers).
7. Trailproof Audit Trail
   - tamper-evident event log with SHA-256 hash chains (via Trailproof).
8. Quarantine Store
   - payload retention for quarantined mutations.
9. Metadata Store
   - operation status, decision metadata, indices.

## 3. Request Flow

```mermaid
flowchart TD
  A[Client SDK / Framework Adapter] --> B[Memproof API Gateway]
  B --> C[Operation Orchestrator]
  C --> D[Risk Engine]
  D --> E[Policy Engine]
  E -->|allow| F[Adapter Runtime]
  E -->|deny| G[Return blocked response]
  E -->|quarantine| H[Quarantine Store]
  E -->|require_approval| I[Approval Broker -> Attesta]
  I -->|approved| F
  I -->|denied| G
  F --> J[Provider Backend]
  C --> K[Trailproof Audit Trail]
  F --> K
  G --> K
  H --> K
```

## 4. Data Flow Stages

1. `received`: request accepted and normalized.
2. `risk_assessed`: score + factors produced.
3. `policy_decided`: decision/action selected.
4. `approval_requested`: optional, when needed.
5. `provider_attempted`: adapter invoked.
6. `committed` or `blocked`: final state.

## 5. Core Domain Model

1. `MemoryRecord`
   - canonical memory unit with content, tags, scope, TTL, metadata.
2. `MemoryOperation`
   - canonical operation request with actor and context envelope.
3. `RiskAssessment`
   - score, level, factors, scorer metadata.
4. `PolicyDecision`
   - action, reason codes, matched rules.
5. `TrailEvent` (via Trailproof)
   - immutable lifecycle event with hash chain, actor_id, and trace_id.

## 6. Adapter Interface

Each adapter must support:

1. `create_memory(request)`
2. `update_memory(memory_id, patch)`
3. `delete_memory(memory_id)`
4. `search_memories(query)`
5. `get_memory(memory_id)`

And must map provider errors to canonical errors:

1. `NOT_FOUND`
2. `CONFLICT`
3. `VALIDATION_ERROR`
4. `PROVIDER_UNAVAILABLE`
5. `PERMISSION_DENIED`

## 7. Approval Integration Boundary

Approval Broker must convert a memory mutation request to Attesta action context fields:

1. `function_name`: e.g., `memory.remember`, `memory.forget`
2. `kwargs`: normalized payload and scope
3. `agent_id` and `session_id`
4. `metadata.source`: framework/provider details
5. `hints`: policy/risk hints

## 8. Security Model

1. AuthN: bearer token or mTLS in self-hosted mode.
2. AuthZ: scope-based permissions per tenant/project.
3. Redaction hook before persistence/events for sensitive content.
4. Trailproof hash chain + optional HMAC signing for tamper evidence.
5. Configurable deny-by-default mode for production.

## 9. Deployment Modes

1. Embedded library mode
   - Memproof runs in-process with agent service.

## 10. Scalability Notes

1. Stateless orchestrator instances behind load balancer.
2. Shared metadata/event stores for horizontal scale.
3. Trailproof JSONL store for durable audit persistence.
4. Quarantine and audit stores partitioned by tenant/project.

## 11. Reliability Strategy

1. Idempotency keys required for mutation endpoints.
2. Retry-safe provider adapter contract.
3. Event write should occur before final response emission.
4. Operation status endpoint for recovery and replay logic.

## 12. Versioning

1. API path versioning: `/v1`.
2. Event schema version field required on each event.
3. Policy schema semver with strict major compatibility rules.

