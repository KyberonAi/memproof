# ADR-1: Replace Event System with Trailproof

## Status
Accepted

## Context

Memproof v0.2.0 has 4 custom event components (EventLedger, SqliteEventLedger,
EventSigner, AsyncEventPipeline) totaling ~1,000 lines across both SDKs. These
provide append-only audit logging with optional HMAC signing and SQLite persistence, but:

1. No hash chain -- events can be modified without detection
2. No tamper verification -- no way to prove log integrity to auditors
3. No cross-system correlation -- no trace_id to link Memproof events to Attesta
4. Duplicates functionality that Trailproof already provides
5. actor_id is not recorded on events (available in context but not persisted)

Trailproof is a Kyberon library purpose-built for tamper-evident audit trails
with SHA-256 hash chains, HMAC signing, and pluggable stores (memory, JSONL,
with SQLite planned).

## Options Considered

### Option A: Keep custom event system, add hash chain
- Pros: No new dependency, full control, keep SQLite
- Cons: Duplicates Trailproof, maintains two signing implementations,
  no cross-system correlation, ~1,000 lines to maintain

### Option B: Hybrid -- keep SQLite for ops, add Trailproof for compliance
- Pros: Best of both worlds, no regression
- Cons: Two event systems, dual-emit complexity, more config surface,
  temporary bridge (Trailproof getting SQLite support anyway)

### Option C: Full replacement -- delegate to Trailproof entirely
- Pros: Zero event code to maintain, hash chain + verification out of box,
  cross-system trace_id, actor_id on every event, Kyberon ecosystem alignment,
  future SQLite support comes free
- Cons: Loses SQLite indexed queries (temporarily until Trailproof adds SQLite
  store), JSONL less performant at scale, breaking change for event consumers

## Decision

Option C -- Full replacement.

Trailproof is planning SQLite store support. When it ships, Memproof gets
indexed queries for free with a config change. The temporary JSONL limitation
is acceptable for current usage patterns (<100K events/day).

## Consequences

### Good
- Delete ~1,000 lines of custom event code (8 files across both SDKs)
- Hash chain integrity verification (new capability)
- actor_id tracked on every event (was missing)
- trace_id correlates Memproof <-> Attesta events
- Single event system across Kyberon ecosystem
- Future Trailproof stores (SQLite, S3, etc.) available without Memproof changes

### Bad
- Temporary loss of SQLite indexed queries (until Trailproof adds SQLite store)
- JSONL loads all events into memory on startup
- Breaking change: OperationEvent model replaced by TrailEvent
- New dependency: trailproof (Python) / @kyberonai/trailproof (TypeScript)
