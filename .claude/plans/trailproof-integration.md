# Plan: Trailproof Integration

## Spec
.claude/specs/trailproof-integration.md

## Branch
feature/trailproof-integration

## Tasks

- [ ] **Task 1:** Add trailproof dependency and delete old event files (Python) — scope: `python`, complexity: `small`
- [ ] **Task 2:** Update Python models, config, and EventType enum — scope: `python`, complexity: `medium`
- [ ] **Task 3:** Update Python orchestrator pipeline to emit via Trailproof — scope: `python`, complexity: `large`
- [ ] **Task 4:** Update Python Memproof class wiring and public API — scope: `python`, complexity: `large`
- [ ] **Task 5:** Update Python __init__.py exports — scope: `python`, complexity: `small`
- [ ] **Task 6:** Update Python tests (delete old, add new, adapt acceptance) — scope: `python`, complexity: `large`
- [ ] **Task 7:** Add trailproof dependency and delete old event files (TypeScript) — scope: `typescript`, complexity: `small`
- [ ] **Task 8:** Update TypeScript types, config, and EventType enum — scope: `typescript`, complexity: `medium`
- [ ] **Task 9:** Update TypeScript orchestrator pipeline to emit via Trailproof — scope: `typescript`, complexity: `large`
- [ ] **Task 10:** Update TypeScript Memproof class wiring and public API — scope: `typescript`, complexity: `large`
- [ ] **Task 11:** Update TypeScript index.ts exports — scope: `typescript`, complexity: `small`
- [ ] **Task 12:** Update TypeScript tests (delete old, add new, adapt acceptance) — scope: `typescript`, complexity: `large`
- [ ] **Task 13:** Add shared test vectors in fixtures/ — scope: `both`, complexity: `medium`
- [ ] **Task 14:** Update event schema (schemas/memory-operation-event.schema.json) — scope: `both`, complexity: `small`

### Task Order
1. Python tasks first (Tasks 1-6)
2. TypeScript mirror tasks after (Tasks 7-12)
3. Shared test vector tasks last (Tasks 13-14)

### Dependencies
- Task 2 depends on Task 1 (need trailproof installed)
- Task 3 depends on Task 2 (need updated EventType enum)
- Task 4 depends on Task 3 (need orchestrator updated before wiring)
- Task 5 depends on Task 4 (need new exports defined)
- Task 6 depends on Task 5 (need everything in place to test)
- Tasks 7-12 mirror Tasks 1-6 and depend on Python being complete
- Task 13 depends on both SDKs being complete (Tasks 6 and 12)
- Task 14 can run in parallel with Task 13
