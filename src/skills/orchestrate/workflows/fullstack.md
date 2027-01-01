# Workflow: Full-stack and cross-repository (contracts, API integration, features, investigation, acceptance)
Authorization: only the repositories the user named. `orch init --repos "be=<path>,fe=<path>"` records them. The hook then
denies subagent writes to any other git repository, and a task's `--repo` must be one of them. A sibling repo found on disk is
**not** authorized. Ask before including it. Never commit, push, merge or deploy across repos unless asked.
V1.2.1: the orchestrator's own writes to an unauthorized repository are blocked too, and open a request that only the user's
reply (`approve <id>` / `deny <id>`) decides (SKILL.md, "Another repository"). Approved specialist access (`--specialists yes`)
lets tasks use `--repo <name>` for that repository; each task still has its own write scope.

## Full-stack feature / contract change
1. **Boundaries**: repos, owners, existing contract source (OpenAPI, DTOs, GraphQL), consumers, auth model, rollout order.
2. **Contract-first**: one task (`--capability contract --contract <name>`, api-contract-specialist) defines or changes the
   contract and classifies the change as compatible or breaking, listing consumers. Record it with `orch decide`.
3. **Parallel sides**: backend tasks (api-engineer / domain-logic / persistence / database) and frontend tasks
   (ui-implementation / frontend-logic / api-integration) depend on the contract task, **or** proceed against an approved
   mock recorded with `orch decide`. Each task carries `--repo`, `--domain` and `--contract`.
4. **Compatibility**: breaking changes need a backward-compatible rollout (expand → migrate consumers → contract) unless the
   user accepts a coordinated break. Database changes follow migration.md.
5. **Incremental integration**: as soon as both sides of a slice are done, an integration task
   (fullstack-integration-specialist) runs them together: real requests, auth/session/CSRF, error paths.
6. **Verification**: Contract gate (schema validation and consumer check) · Security gate when auth/session/data exposure changed
   · functional and browser checks for the UI (frontend-verification.md) · focused regression on both sides.
7. **Contract drift** found later → `orch decide` + `orch event contract_incompatibility` + rework of the violating side.

## API integration (frontend consuming an existing API)
Domain frontend. api-integration-specialist owns client code. Verify against the running API or contract mocks. Mismatches
between API and contract are reported with evidence, never patched around silently.

## Cross-repo investigation
Localize at the boundary first (browser network log, API test, server log with correlation id). Then one investigator per
side with a shared evidence file in the run dir (collaborative-cross-domain-investigation). Read-only unless fixing was asked.

## Full-stack security assessment
audit.md with partitions per side plus the boundary: authN/authZ on every endpoint the UI calls, client token storage,
cookies (HttpOnly/Secure/SameSite), CSRF, CORS, XSS sinks, data over-exposure in responses. security-specialist per partition.

## End-to-end and full-system acceptance (read-only run)
1. Acceptance matrix: every mandatory criterion → business flow → verification level needed → owner.
2. Environments: disposable DB/test accounts. Start services through `orch exec --auto` and record them (`orch event resource_start`).
3. Run in parallel where resources allow: backend suites (backend-qa) ∥ frontend suites (frontend-qa) ∥ security checks. Then
   end-to-end flows (qa-engineer / fullstack-integration-specialist).
4. Report per criterion: PASS / FAIL / NOT VERIFIED with evidence level. Defects become remediation tasks only if authorized.
