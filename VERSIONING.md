# Versioning and Deprecation Policy

Memproof follows Semantic Versioning (`MAJOR.MINOR.PATCH`).

## Compatibility

- `PATCH`: bug fixes and non-breaking internal changes
- `MINOR`: backward-compatible features
- `MAJOR`: breaking API or behavior changes

## SDK Guarantees

- Public APIs in `memproof` (Python) and `@kyberon/memproof` (TypeScript) are covered by semver.
- Experimental interfaces are documented as unstable and may change in minor versions.

## Deprecation Window

- APIs are deprecated in at least one minor release before removal.
- Deprecations are documented in `CHANGELOG.md` with migration guidance.

## Policy and Schema Evolution

- Policy/schema changes should preserve backward compatibility within a major version when possible.
- Breaking policy/schema semantics require a major version bump.
