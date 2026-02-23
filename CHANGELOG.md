# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-02-23

### Added

- **Trailproof Audit Trail** — Replaced custom event system with [Trailproof](https://trailproof.kyberon.dev/docs/introduction) for tamper-evident audit trails with SHA-256 hash chains and HMAC signing (Python + TypeScript)
- `verify_audit_trail()` / `verifyAuditTrail()` — Verify hash chain integrity across the entire event trail
- `query_audit_trail()` / `queryAuditTrail()` — Query audit events with filters (event_type, actor_id, tenant_id, trace_id) and cursor pagination
- `actor_id` tracked on every audit event (previously missing)
- `trace_id` correlates all events for a single operation (cross-system with Attesta)
- Namespaced event types: `memproof.pipeline.received`, `memproof.pipeline.committed`, etc.
- Shared test vectors in `fixtures/` for cross-SDK parity validation

### Removed

- **EventLedger** — Replaced by Trailproof memory/JSONL stores
- **SqliteEventLedger** — Temporarily removed; Trailproof SQLite store is on the roadmap
- **EventSigner** — Replaced by Trailproof HMAC-SHA256 signing
- **AsyncEventPipeline** — Removed; Trailproof emit is fast enough (<100μs)
- `OperationEvent` model — Replaced by Trailproof's `TrailEvent`
- `start()` / `stop()` lifecycle methods on Memproof class
- Config fields: `event_store`, `event_db_path`, `event_signing_enabled`, `event_signing_key`, `async_events`, `async_events_flush_interval`, `event_schema_version`

### Changed

- Config: `trail_store` / `trail_store_path` / `trail_signing_key` replace all `event_*` fields
- Event type values namespaced as `memproof.pipeline.{stage}` (was plain `received`, `committed`, etc.)
- License changed to Apache-2.0 (both SDKs)
- Updated event schema (`schemas/memory-operation-event.schema.json`) to align with TrailEvent model

## [0.2.0] - 2025-02-17

### Added

- **mem0 Adapter** — Native mem0 Cloud integration as a memory backend adapter (Python + TypeScript)
- **Content Redaction** — Pluggable `ContentRedactor` with 7 default PII/secret patterns: SSN, email, credit card, phone, secrets, bearer tokens, API keys (Python + TypeScript)
- **Policy Hot-Reload** — `PolicyWatcher` with SHA-256 file change detection and configurable polling interval (Python + TypeScript)
- **Auth Middleware** — Pluggable authentication hooks: `BearerTokenAuth`, `ScopeAuth`, `CompositeAuth` (Python + TypeScript)
- **Event Signing** — HMAC-SHA256 event signing with timing-safe verification for tamper evidence (TypeScript, already existed in Python)
- **SQLite Event Ledger** — Persistent event storage with WAL mode and cursor-based pagination (TypeScript, already existed in Python)
- **Async Event Pipeline** — Fire-and-forget event emission with configurable flush intervals (TypeScript, already existed in Python)
- **LangGraph Adapter** — Memory backend adapter for LangGraph checkpoints (TypeScript, already existed in Python)
- **OpenAI Sessions Adapter** — Memory backend adapter for OpenAI Sessions API (TypeScript, already existed in Python)
- **MCP Memory Adapter** — Memory backend adapter for MCP memory servers (TypeScript, already existed in Python)
- **Full TypeScript Config Parity** — All config fields from Python now available in TypeScript: event signing, async events, mem0 settings
- **TypeScript Constructor Wiring** — Adapter factory, SQLite ledger factory, event signer, and async pipeline all wired in TS Memproof constructor

### Changed

- Renamed `MemProof` → `Memproof` and `MemProofError` → `MemproofError` across entire codebase
- TypeScript `Memproof` class now supports all 5 adapter backends (in_memory, langgraph, openai_sessions, mcp, mem0)
- Updated all public exports to include Phase 2 modules

## [0.1.0] - 2025-01-15

### Added

- Initial release
- 6-stage control-path pipeline: risk assessment → policy evaluation → approval → adapter → events
- YAML-driven policy engine with 10 condition operators
- 5-factor weighted risk scoring with PII/secret detection
- In-memory, LangGraph, OpenAI Sessions, and MCP memory adapters (Python)
- In-memory event ledger and SQLite-backed persistence (Python)
- HMAC-SHA256 event signing for tamper evidence (Python)
- Async event pipeline for non-blocking event emission (Python)
- Approval workflow with Attesta integration
- Quarantine store for flagged memories
- Idempotency support with SHA-256 body hashing
- Full TypeScript SDK with feature parity (core pipeline, risk, policy, events)
- Mintlify documentation site
- JSON Schema for policy validation
- 123 tests across Python (72) and TypeScript (51)
