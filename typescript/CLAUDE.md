# TypeScript SDK — Memproof

## Stack
- TypeScript 5 strict mode
- Build: tsc (ESM + CJS dual build)
- Test: Jest with ts-jest ESM preset
- Node.js 18+
- Deps: js-yaml

## Commands

```bash
npm run build                      # ESM + CJS to dist/
npm run typecheck                  # tsc --noEmit
npm test -- --runInBand            # Jest tests (serial)
npm run benchmark                  # perf tests
```

## Conventions
- No `any` — use `unknown` or proper types
- JSDoc on all public classes/methods
- Interfaces for data types, `as const` union types for enums
- snake_case field names (wire format), camelCase method names
- Use Node.js `crypto` for cryptographic ops
- Dual build: ESM (dist/esm/) + CJS (dist/cjs/)
- Tests use --experimental-vm-modules (configured in package.json)
- Map provider errors to canonical codes (NOT_FOUND, CONFLICT, etc.)
