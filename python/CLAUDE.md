# Memproof — Python SDK

The Python SDK is the primary implementation. TypeScript mirrors it. Build Python first.

## Stack

- Python 3.11+ (system is 3.9 — always use `.venv`)
- Package manager: pip + venv
- Build: hatchling (pyproject.toml)
- Lint: ruff (line-length 100, py311 target)
- Types: mypy (strict)
- Test: pytest + pytest-asyncio (asyncio_mode = "auto")
- Runtime deps: pydantic, pyyaml, jsonschema, httpx, trailproof

## Module Structure

```
python/src/memproof/
├── __init__.py          Public API: Memproof class, re-exports
├── memproof.py          Main entry point, factory wiring
├── models/core.py       Pydantic v2 domain models
├── orchestrator/        6-stage pipeline
├── risk/                Risk engine (5-factor scoring)
├── policy/              Policy engine + hot-reload
├── adapters/            Memory backend adapters (in_memory, langgraph, openai, mcp, mem0)
├── approval/            Approval broker (Attesta)
├── quarantine/          Quarantine store
├── auth.py              Auth middleware hooks
├── redaction.py         PII/secret redaction
├── cli.py               Policy testing CLI
├── config.py            MemproofConfig Pydantic model
├── idempotency.py       SHA-256 body hashing for dedup
└── events/              Stub — audit trail powered by Trailproof
```

## Commands

```
make test        pytest
make lint        ruff check
make typecheck   mypy (strict)
make all         lint + typecheck + test
```

**Note:** `PYTHONPATH=src` is baked into the Makefile targets. If running commands manually, prefix with `PYTHONPATH=src`.

## Conventions

- Type hints on all public functions and methods
- Google-style docstrings on all public classes and methods
- Public API only through `__init__.py` — do not import from internal modules directly
- Pydantic v2 BaseModel for domain models (models/core.py)
- ABC for adapter interfaces (adapters/base.py)
- `__init__.py` re-exports the public API
- snake_case for functions/variables, PascalCase for classes
- Enum values as `str` enums for JSON serialization
- Env vars use `MEMPROOF_` prefix

## Workflow Rules

- Python SDK is built first for every feature
- Run `make all` before committing
- One task = one commit

## What NOT To Do

- Do not use `Any` in public API signatures — use specific types or `object`
- Do not use `from __future__ import annotations` — we target Python 3.11+, native syntax is fine
- Do not modify pyproject.toml without asking
