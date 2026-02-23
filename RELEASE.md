# Release Process

## Prerequisites

- CI passing on target commit
- Version updated consistently:
  - `typescript/package.json`
  - `python/pyproject.toml`
- `CHANGELOG.md` updated
- Required repo configuration:
  - `NPM_TOKEN` secret for npm publishing
  - PyPI trusted publisher configured for this repository

## Automated Release

Release automation is defined in:

- `.github/workflows/release.yml`

### Tag-driven release

1. Create and push a tag: `vX.Y.Z`
2. Workflow validates package versions against the tag.
3. Workflow runs full TS/Python test + type + build gates.
4. Workflow publishes artifacts to npm/PyPI.
5. Workflow creates a GitHub Release with attached artifacts.

### Manual dry run

Use workflow dispatch and keep `run_publish=false` to run verification/build only.

## Post-release Checks

- Verify npm package install (`npm install @kyberon/memproof@X.Y.Z`)
- Verify PyPI package install (`pip install memproof==X.Y.Z`)
- Confirm release notes and artifact integrity
