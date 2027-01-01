# Quality & Acceptance Engine: conditional gates

Eleven gate **categories**, not eleven stages. Activate only the ones the change's scope, risk and impact need.
`orch route` lists suggested gates, and tasks may carry `--gates`. The Planning step decides.

| # | Gate | Activate when | Checks | Evidence / who |
|---|---|---|---|---|
| 1 | Requirements | always (A: one-line restatement) | scope, intent authorization, constraints, testable acceptance criteria, REQ/IMPL conflicts flagged | you |
| 2 | Architecture | C/D, design work, new module, cross-domain/cross-repo change | fits existing boundaries (backend, frontend, system), dependency direction, decisions recorded | you, or architect / backend- / frontend-architect for high stakes |
| 3 | Implementation | every modifying task | builds/typechecks for touched modules, focused tests pass, diff within write scope, no unrelated changes | implementer handoff + your spot-check |
| 4 | Contract | API, DTO, schema, event or auth-contract change, frontend API integration, full-stack | schema valid, request/response/error shapes match both sides, consumers listed, breaking changes classified and rollout-safe | api-contract-specialist or you |
| 5 | Security | authN/authZ, sessions/cookies, CSRF/CORS, input handling, secrets, tenant/data exposure | access control on every entry point, client-side token handling, XSS/injection sinks, no secrets | fresh security-specialist (high risk) |
| 6 | Data integrity | schema/migration, transactions, persistence, data backfills | migrate up (and down) on disposable DB, constraints, transaction boundaries, no data loss | database-specialist / data-persistence-engineer |
| 7 | UI fidelity | visual/UI change with a reference or established conventions | matches reference/spec and tokens at the agreed viewports, all states present, no unrelated visual change | rendered check (frontend-verification.md); else stated as not visually verified |
| 8 | Accessibility | new/changed interactive components, forms, dialogs, navigation; a11y requests | semantics, names, keyboard/focus, contrast, errors announced | automated + manual pass; accessibility-specialist for audits |
| 9 | Performance | perf objective, or change on a known hot path / bundle budget | baseline and after under identical conditions | performance-engineer / frontend-performance-engineer |
| 10 | Regression | change to existing behaviour | tests covering changed units and direct consumers. Full suite once at integration | implementer / QA |
| 11 | Final acceptance | always | every mandatory criterion mapped to evidence at the required level | you (`orch accept`) |

Examples: a CSS-only tweak → 1, 3, 7 (rendered if cheap), 10 (visual neighbours), 11. No data or contract gates.
An API authentication redesign → 1–5, 10, 11 with independent security review. A full-stack feature → 1–4, 7, 10, 11 plus 5/6
when touched, and cross-domain integration testing. Visual implementation → a real rendered check when the environment supports it.

Independent review (balanced): **high risk only**: auth/security, money, persistent-data migrations, concurrency on real
shared state, breaking public API/contract. Medium risk → self-review checklist + focused tests. Trivial → none.
Performance profile / "comprehensive" requests: medium+ too. Never waive a mandatory gate for a high-risk change to save tokens.

Self-review checklist (medium risk, no extra agent): re-read the diff against each acceptance criterion · edge cases
(empty, duplicate, concurrent call, failure midway; UI: long text, empty data, slow network, narrow viewport) tested ·
no scope creep · errors handled · tests fail without the change.

Measured basis (V1): an independent review of a medium-risk in-memory change cost 1.8× tokens and 3.2× time with no defect found.

Defects found at any gate → task to REWORK (`orch.mjs set T REWORK --note …`) → fix → re-run that gate only. Record
model-observed outcomes for telemetry: `orch event defect_confirmed|integration_failure|regression_failure|contract_incompatibility|visual_regression --data '{"task":"T3"}'`.

## Evidence classes (use these words in reports)

**VERIFIED-RUNTIME** (command executed, output observed) · **VERIFIED-BROWSER** (real browser drove the UI) ·
**VERIFIED-VISUAL** (rendered screenshots compared) · **VERIFIED-STATIC** (source inspected) · **MANUAL** · **ASSUMED** ·
**SKIPPED** (with reason) · **UNSUPPORTED** · **BLOCKED**. Compilation is not runtime evidence, and a passing build is not
browser evidence. Never report a test as passed unless it ran in this objective. Audit findings: CONFIRMED only with
file:line evidence (and reproduction where feasible). Otherwise SUSPECTED.
