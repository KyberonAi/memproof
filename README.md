# Memproof

A framework-agnostic memory control layer for AI agents.

Memproof does not replace memory backends. It sits in front of them to enforce policy, approval, and provenance for memory operations.

## Installation

**Python:**

```bash
pip install memproof
```

**TypeScript:**

```bash
npm install @kyberon/memproof
```

## Purpose

- Control risky memory operations (`remember`, `update`, `forget`, `search`)
- Apply risk scoring and policy decisions before writes/deletes
- Route high-risk operations through approval flows
- Produce tamper-evident audit trails with SHA-256 hash chains (via [Trailproof](https://trailproof.kyberon.dev/docs/introduction))

## Quick Start

### Python

```python
from memproof import Memproof

mp = Memproof(policy="memproof.yaml", adapter="in_memory")

result = await mp.remember(
    content="User prefers dark mode",
    scope={"tenant_id": "acme", "project_id": "chatbot", "agent_id": "a1"},
    context={
        "actor_type": "agent", "actor_id": "a1",
        "source": "langgraph", "timestamp": "2026-01-15T10:00:00Z",
    },
)
```

### TypeScript

```typescript
import { Memproof } from "@kyberon/memproof";

const mp = new Memproof({ policy: "./memproof.yaml" });

const result = await mp.remember(
  "User prefers dark mode",
  { tenantId: "acme", projectId: "chatbot", agentId: "a1" },
  { actorType: "agent", actorId: "a1", source: "langgraph", timestamp: new Date() },
);
```

## Documentation

Full documentation is available at the [docs site](https://docs.memproof.dev) or locally via `mintlify dev` in the `docs/` directory.

## Development

### TypeScript SDK

```bash
cd typescript
npm install
npm run typecheck               # type check
npm test -- --runInBand         # run tests
npm run build                   # build ESM + CJS
```

### Python SDK

```bash
cd python
source .venv/bin/activate
pip install -e '.[dev]'
PYTHONPATH=src pytest -q                  # run tests
PYTHONPATH=src ruff check src tests       # lint
PYTHONPATH=src mypy src                   # type check
```

### Benchmarks

```bash
cd typescript && npm run benchmark -- --iterations 250 --warmup 25
cd python && PYTHONPATH=src python benchmarks/run.py --iterations 250 --warmup 25
```

## Project Structure

```
memproof/
├── python/          Python SDK
├── typescript/      TypeScript SDK
├── docs/            Mintlify documentation site
├── examples/        Example policies and quickstart scripts
├── schemas/         JSON schemas for policy and events
└── .github/         CI workflows
```

## Contributing and Security

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [SECURITY.md](SECURITY.md)

## License

See [LICENSE](LICENSE) for details.
