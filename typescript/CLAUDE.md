# Memproof — TypeScript SDK

The TypeScript SDK mirrors the Python SDK. Same API surface, same behavior, camelCase naming.

## Stack

- TypeScript 5 (strict mode)
- Build: tsc (ESM + CJS dual output)
- Test: Jest with ts-jest ESM preset + `--experimental-vm-modules`
- Runtime deps: js-yaml, @kyberonai/trailproof
- Target: Node.js 18+
- Package: @kyberon/memproof

## Module Structure

```
typescript/src/
├── index.ts             Public API: main class, re-exports
├── memproof.ts          Main entry point, factory wiring
├── types.ts             All types, interfaces, const enums
├── config.ts            MemproofConfig interface + env var loading
├── orchestrator/        6-stage pipeline
├── risk/                Risk engine (5-factor scoring)
├── policy/              Policy engine + hot-reload
├── adapters/            Memory backend adapters (in_memory, langgraph, openai, mcp, mem0)
├── approval/            Approval broker (Attesta)
├── quarantine/          Quarantine store
├── auth.ts              Auth middleware hooks
├── redaction.ts         PII/secret redaction
├── idempotency.ts       SHA-256 body hashing for dedup
└── errors.ts            Error hierarchy
```

## Commands

```
npm test -- --runInBand    jest (all tests, serial)
npm run typecheck          tsc --noEmit
npm run build              tsc ESM + CJS to dist/
npm run clean              rm -rf dist/
```

## Conventions

- No `any` — use `unknown` or proper types
- JSDoc on all public classes and methods
- Interfaces for data types, `as const` for union enums
- Export types and classes from index.ts
- snake_case field names on wire types (matching the wire format), camelCase for method names
- Use Node.js crypto for cryptographic operations
- Timing-safe comparison for sensitive verification
- Dual build: ESM (dist/esm/) + CJS (dist/cjs/)
- Map provider errors to canonical codes (NOT_FOUND, CONFLICT, etc.)

## Workflow Rules

- TypeScript mirrors Python — do not build TypeScript first
- Run `npm test -- --runInBand` before committing
- Verify parity with `fixtures/` test vectors after any change

## What NOT To Do

- Do not add runtime dependencies without asking
- Do not use `any`
- Do not modify package.json without asking
- Do not diverge from Python SDK behavior
