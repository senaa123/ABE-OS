# Workflow: Development (feature / fix)
Authorization: code changes within the requested scope.
1. **Requirements**: restate objective + acceptance criteria. Find REQ sources (context-intelligence ladder). Flag REQ/IMPL conflicts.
2. **Design** (skip for small fixes): existing patterns to follow, contracts to add/change, data changes. `architect` (design mode) only for cross-module or unclear designs.
3. **Decompose**: contract task first (critical) → independent implementation slices with disjoint `--writes` → tests → review → integration.
4. **Implement**: narrowest backend specialist per slice. **api-engineer** (endpoints, DTOs, errors), **domain-logic-specialist** (rules, state machines), **data-persistence-engineer** (ORM, transactions), **database-specialist** (schema, migrations), otherwise **backend-engineer**. Parallel when scopes are disjoint. Each runs focused tests. Backend-internal design questions go to **backend-architect**. Frontend work: frontend.md. Both sides: fullstack.md.
5. **Verify**: Implementation gate per task. Independent review if risk ≥ medium (see quality-gates). **backend-qa-engineer** for missing backend tests (API, transaction, concurrency, failure paths).
6. **Integrate**: combined build + relevant integration tests once. Resolve contract drift.
7. **Accept**: map each criterion to evidence. Report changed files.
Mode A variant: read → change → run focused test → report. No run state.
