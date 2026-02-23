# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Memproof is a framework-agnostic memory control layer for AI agents. It does not replace memory backends — it sits in front of them to enforce policy, approval, and provenance for memory operations (`remember`, `update`, `forget`, `search`). Ships dual SDKs in Python and TypeScript with full feature parity.

**Version:** 0.2.0

## Build & Development Commands

### TypeScript SDK (`typescript/`)

```bash
npm install                                    # install deps
npm run build                                  # build ESM + CJS to dist/
npm run typecheck                              # tsc --noEmit
npm test -- --runInBand                        # run all tests (Jest, ESM)
npm test -- --runInBand -t "test name"         # run single test by name
npm run benchmark -- --iterations 250 --warmup 25  # perf benchmarks
npm run clean                                  # rm -rf dist/
```

- Tests use Jest with `ts-jest` ESM preset and `--experimental-vm-modules` (configured in npm `test` script)
- Test files: `typescript/tests/*.test.ts`
- Dual build: ESM (`dist/esm/`) + CJS (`dist/cjs/`)

### Python SDK (`python/`)

**Important:** System Python is 3.9 but this project requires 3.11+. Always use the venv.

```bash
source .venv/bin/activate                      # use existing venv (Python 3.11)
pip install -e '.[dev]'                        # install with dev deps
PYTHONPATH=src pytest -q                       # run all tests
PYTHONPATH=src pytest -q tests/test_auth.py    # run single test file
PYTHONPATH=src pytest -q -k "test_name"        # run single test by name
PYTHONPATH=src ruff check src tests            # lint
PYTHONPATH=src mypy src                        # type check (strict)
PYTHONPATH=src python benchmarks/run.py --iterations 250 --warmup 25  # benchmarks
python -m memproof policy validate --file ../examples/memproof.yaml   # CLI
```

- **PYTHONPATH=src is required** for all Python commands
- If venv is not activated, prefix commands with `.venv/bin/python` instead of `python`
- Tests use `pytest-asyncio` with `asyncio_mode = "auto"`
- Test files: `python/tests/test_*.py`
- Linting: Ruff (line-length 100, py311 target). Type checking: mypy strict mode.

### CI Gates (`.github/workflows/ci.yml`)

TypeScript: `npm ci → typecheck → test --runInBand → build → audit`
Python: `pip install -e '.[dev]' → ruff check → pytest → mypy → pip-audit`

## Architecture

Both SDKs mirror the same 6-stage pipeline. Entry point is the `Memproof` class which wires all components:

```
Client → Memproof → Orchestrator → Risk Engine → Policy Engine → (Approval) → Adapter → Backend
                                                                                    ↓
                                                                            Event Ledger (every stage)
```

### Pipeline Stages

`received → risk_assessed → policy_decided → (approval_requested) → provider_attempted → committed/blocked`

The Orchestrator (`orchestrator/pipeline`) drives this sequence. Every stage emits an event to the Event Ledger for full audit trail.

### Core Components

| Component | Location (TS / Py) | Purpose |
|---|---|---|
| **Memproof** | `memproof.ts` / `memproof.py` | User-facing API, factory wiring for adapters/ledgers/signer |
| **Orchestrator** | `orchestrator/pipeline` | Drives the 6-stage control path |
| **Risk Engine** | `risk/engine` | 5-factor weighted scoring (PII, secrets, source trust, scope, operation type) |
| **Policy Engine** | `policy/engine` | YAML rule evaluation; operators: eq/neq/in/nin/gt/gte/lt/lte/contains/regex |
| **Approval Broker** | `approval/broker` | Routes `require_approval` decisions to Attesta |
| **Adapters** | `adapters/` | `in_memory`, `langgraph`, `openai_sessions`, `mcp_memory`, `mem0` |
| **Event Ledger** | `events/ledger` + `events/sqlite-ledger` | Append-only audit log, optional SQLite persistence |
| **Event Signer** | `events/signer` | HMAC-SHA256 tamper-evidence on events |
| **Async Pipeline** | `events/async-pipeline` | Batched non-blocking event emission |
| **Auth** | `auth` | `BearerTokenAuth`, `ScopeAuth`, `CompositeAuth` + pluggable `AuthHook` |
| **Redaction** | `redaction` | Regex PII/secret redaction (7 default patterns) |
| **Policy Hot-Reload** | `policy/hot-reload` | SHA-256 file-change detection for live policy updates |
| **Quarantine Store** | `quarantine/store` | Holds payloads for quarantined operations |
| **Idempotency Store** | `idempotency` | SHA-256 body hashing for dedup |

### Policy Configuration

Policies are YAML files validated against `schemas/memproof-policy.schema.json`. See `examples/memproof.yaml` for a production-ready example. Key settings:

- `defaults.on_policy_miss: deny` — deny-by-default (recommended for production)
- `rules[].when` — conditions with `field`, `operator`, `value`
- `rules[].action` — `allow`, `deny`, `require_approval`, `quarantine`
- Rules evaluate in priority order (lowest number first), first match wins

### CLI (Python only)

```bash
memproof policy validate --file memproof.yaml
memproof policy test --file memproof.yaml --content "text" --tenant t1 --operation remember --json
```

## Project Structure

```
memproof/
├── python/
│   ├── src/memproof/          # Source (package root)
│   │   ├── adapters/          # Memory backend adapters (in_memory, langgraph, openai, mcp, mem0)
│   │   ├── approval/          # Approval broker (Attesta)
│   │   ├── events/            # Event ledger, signer, async pipeline, sqlite ledger
│   │   ├── models/core.py     # Pydantic v2 domain models
│   │   ├── orchestrator/      # 6-stage pipeline
│   │   ├── policy/            # Policy engine + hot-reload
│   │   ├── quarantine/        # Quarantine store
│   │   ├── risk/              # Risk engine
│   │   ├── auth.py            # Auth middleware hooks
│   │   ├── redaction.py       # PII/secret redaction
│   │   ├── cli.py             # Policy testing CLI
│   │   └── memproof.py        # Main entry point
│   ├── tests/                 # pytest tests
│   ├── benchmarks/            # Performance benchmarks
│   └── pyproject.toml         # Build config (Hatchling), ruff, mypy settings
├── typescript/
│   ├── src/                   # Source (mirrors python/ layout exactly)
│   ├── tests/                 # Jest tests
│   ├── benchmarks/            # Performance benchmarks
│   ├── package.json           # npm config
│   ├── tsconfig.json          # ESM build config
│   └── tsconfig.cjs.json      # CJS build config
├── docs/                      # Mintlify documentation site (docs.json config)
├── examples/                  # Example policies and quickstart scripts
├── schemas/                   # JSON schemas (policy, events, records)
└── .github/workflows/         # CI, perf-baseline, release
```

## Workflow (Claude Code Commands)

This project uses the kyberon-workflow pattern:

- `/spec <feature>` — Create feature specification
- `/plan <feature>` — Generate implementation plan from approved spec
- `/build <feature>` — Implement ONE task from plan
- `/review <feature>` — Check implementation vs acceptance criteria
- `/commit` — Stage and commit with conventional message
- `/decision <topic>` — Create Architecture Decision Record
- `/release <version>` — Prepare and tag a release

**Rules:**
- No code without an approved spec
- Python first, then TypeScript mirrors
- One task per `/build` invocation
- Run tests before every commit

## Cross-SDK Parity

- Both SDKs produce identical output for same input
- Same algorithms, same error types, same public API (snake_case <-> camelCase)
- Shared test vectors in `fixtures/` (when present)
- Build order: Python first -> TypeScript mirrors -> shared test vectors last

## Key Conventions

- **Feature parity**: Both SDKs must mirror core logic. Changes to pipeline, risk, or policy should be implemented in both.
- **Naming**: Python uses `snake_case`, TypeScript uses `camelCase`. Enum values are identical across SDKs.
- **Models**: Python uses Pydantic v2 (`models/core.py`), TypeScript uses interfaces + `as const` union types (`types.ts`).
- **Error classes**: Both SDKs share canonical error types: `MemproofError`, `ValidationError`, `NotFoundError`, `ConflictError`, `PolicyDeniedError`, `QuarantinedError`, `ApprovalDeniedError`, `ProviderUnavailableError`.
- **Adapter errors**: Map provider errors to canonical codes: `NOT_FOUND`, `CONFLICT`, `VALIDATION_ERROR`, `PROVIDER_UNAVAILABLE`, `PERMISSION_DENIED`.
- **Config**: Environment variables use `MEMPROOF_` prefix (e.g., `MEMPROOF_POLICY_PATH`). Config loaded via `loadConfig()` (TS) / `MemproofConfig` Pydantic model (Py).
- **Exports**: All public API is re-exported from `index.ts` / `__init__.py`. Keep these in sync.
- **Tests**: Acceptance tests mirror between SDKs. New features need tests in both.
- **Build**: Python packages with Hatchling. TypeScript dual-builds ESM + CJS.
- **Env var prefix**: `MEMPROOF_` — always uppercase, never rename this prefix.
