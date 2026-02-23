---
description: Prepare and tag a release (verify, tag, push)
argument-hint: <version> (e.g., 0.3.0)
allowed-tools: Bash(git *), Bash(PYTHONPATH=src *), Bash(npm *), Bash(python3 *), Bash(grep *), Bash(ls *)
---

Prepare and execute a release for memproof.

## Step 0. Parse version

Extract the version from `$ARGUMENTS`. It should be a semver string like `0.3.0`.
If no version is provided, ask the user what version to release.
Strip any leading `v` — the tag will be `v{version}` but the version in files is just `{version}`.

## Step 1. Pre-flight checks

Run ALL of the following and stop if any fail:

1. **Branch check**: Must be on `main`. If not, abort: "Switch to main before releasing."
2. **Clean tree**: `git status` must show nothing to commit. If dirty, abort: "Commit or stash changes first."
3. **Tag not taken**: `git tag -l v{version}` must return empty. If taken, abort: "Tag v{version} already exists."
4. **Python tests**: `cd python && source .venv/bin/activate && PYTHONPATH=src ruff check src tests && PYTHONPATH=src pytest -q && PYTHONPATH=src mypy src`
5. **TypeScript tests**: `cd typescript && npm run typecheck && npm test -- --runInBand && npm run build`

## Step 2. Verify versions in manifests

Check that both files declare the correct version:
- `python/pyproject.toml` version field
- `typescript/package.json` version field

If either doesn't match, show the user what's wrong and update both files.

## Step 3. Show release summary

Present a clear summary with version, tag, and test results.
List the commits since the last tag.

## Step 4. Ask for confirmation

Ask: "Ready to commit, tag v{version}, and push to origin?"

Wait for explicit "yes" from the user.

## Step 5. Commit, tag, and push

After user confirms:

```bash
git add CHANGELOG.md python/pyproject.toml typescript/package.json
git commit -m "chore: release v{version}"
git tag v{version}
git push origin main --tags
```

## Rules
- Do NOT skip pre-flight checks
- Do NOT push without user confirmation
- Do NOT add "Co-Authored-By" trailers to commit messages
