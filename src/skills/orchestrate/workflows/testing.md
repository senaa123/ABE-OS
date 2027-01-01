# Workflow: Testing & Acceptance
Authorization: test files/fixtures only, unless asked to fix defects found.
1. Requirements → testable behaviours. Find existing test framework, fixtures, factories, naming conventions.
2. Coverage gaps: map behaviours to existing tests. List untested ones by risk.
3. Plan the level per behaviour: unit / integration / API contract / e2e / regression.
4. `backend-qa-engineer` (backend), `frontend-qa-engineer` (component/browser, see frontend-verification.md), `qa-engineer` (cross-domain flows, acceptance) write tests (parallel by module). Use isolated test DBs. Respect heavy-command slots.
5. Execute. Report **passed / failed / skipped / not executed** separately, with the command used. Failing tests that expose real defects → report (or fix if authorized), never weaken assertions to pass.
