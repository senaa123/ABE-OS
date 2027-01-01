# Workflow: Migration (framework / dependency / database / data)
Authorization: staged changes. Destructive data operations need explicit user approval.
1. **Assess**: current → target versions, official migration guides (`researcher`), breaking changes, transitive dependency conflicts, deprecated APIs in use (grep), data/schema impact, backward compatibility needs.
2. **Plan**: ordered steps, each independently verifiable. Rollback for each step (down migrations, version pins). Migration ID allocation owned by one task.
3. **Sequence**: build tooling/dependency bump first (critical path) → per-module code adaptation (parallel, disjoint scopes) → data/schema migrations → config.
4. **Verify per step**: build, focused tests, migrate up (and down where supported) on a disposable DB.
5. **Integrate**: full test suite once. Startup smoke test.
6. Report: what changed, compatibility notes, rollback procedure, residual risks. Large multi-module upgrades → Migration coordinator.
