# Python SDK — Memproof

## Stack
- Python 3.11+ (system is 3.9 — always use .venv)
- Build: Hatchling
- Lint: Ruff (line-length 100, py311 target)
- Types: mypy strict
- Test: pytest + pytest-asyncio (asyncio_mode = "auto")
- Deps: pydantic>=2.10, pyyaml, jsonschema, httpx

## Commands

```bash
source .venv/bin/activate
PYTHONPATH=src pytest -q                    # all tests
PYTHONPATH=src pytest -q -k "test_name"     # single test
PYTHONPATH=src ruff check src tests         # lint
PYTHONPATH=src mypy src                     # typecheck
```

**PYTHONPATH=src is required** for all commands.

## Conventions
- Type hints on all public functions (mypy strict)
- Pydantic v2 BaseModel for domain models (models/core.py)
- ABC for adapter interfaces (adapters/base.py)
- Public API only through __init__.py
- No `Any` in public signatures — use specific types or `object`
- Google-style docstrings on public API only
- snake_case for functions/variables, PascalCase for classes
- Enum values as `str` enums for JSON serialization
