# Workflow: System Audit (READ-ONLY)
Authorization: **no application code changes.** Start the run with `--readonly` (hook-enforced for Edit/Write).
1. **Scope**: areas (architecture, API, business logic, requirements compliance, security, DB, dependencies, code quality, observability, tests, reliability, production readiness; frontend: frontend architecture, accessibility, UI consistency, client security, Web Vitals). Pick only those the user asked for, or all for "production readiness".
2. **Shared discovery**: one `context-scout` builds the context map (stack, modules, docs map, build/test commands).
3. **Partition**: one `auditor` (or `security-specialist`, `database-specialist` in audit mode, `backend-architect` / `frontend-architect` for architecture audits, `accessibility-specialist` for a11y) per area or per module. Full-stack security: see fullstack.md. Disjoint focus, each gets the map path + its checklist. Repo-wide with ≥ 5 partitions → optionally an Audit coordinator.
4. **Evidence**: findings need file:line, the violated requirement/practice, severity (critical/high/medium/low), confidence (CONFIRMED/SUSPECTED). Runtime evidence (running tests, `npm audit`, build) is allowed if non-mutating.
5. **Deduplicate & validate**: merge duplicates across partitions. Independently re-check every critical/high finding (fresh auditor or you, reading the source).
6. **Report**: executive summary, findings table sorted by severity, per-area notes, what was not inspected, recommended remediation order. Save via `orch.mjs accept`. Offer the report to the user. Do not fix.
