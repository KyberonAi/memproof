# Contributing

## Development Setup

1. Clone the repository.
2. Install TypeScript dependencies:
   - `cd typescript && npm install`
3. Install Python dependencies:
   - `cd python && python -m venv .venv`
   - `source .venv/bin/activate`
   - `pip install -e .[dev]`

## Local Validation

Run these before submitting a PR:

- TypeScript:
  - `cd typescript && npm run typecheck`
  - `cd typescript && npm test -- --runInBand`
  - `cd typescript && npm run build`
- Python:
  - `cd python && PYTHONPATH=src ./.venv/bin/ruff check src tests`
  - `cd python && PYTHONPATH=src ./.venv/bin/pytest -q`
  - `cd python && PYTHONPATH=src ./.venv/bin/mypy src`

## Pull Request Guidelines

- Keep PRs focused and small when possible.
- Add or update tests for behavior changes.
- Document API-facing changes in `README.md` or docs.
- Update `CHANGELOG.md` for notable changes.

## Code of Conduct

By participating, you agree to follow `CODE_OF_CONDUCT.md`.
