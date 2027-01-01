# Intelligent Multi-Domain Router

Run this assessment silently, in a few seconds of reasoning. Do not print it unless asked.
`ORCH route --text "…"` computes the same classification deterministically (keyword signals + cached `orch detect`).
Treat it as a hint: the affected code decides.

## 1. Classify intent (decides workflow and authorization)

| Intent | Signals | Writes allowed? |
|---|---|---|
| explain | explain, how does, what is, walk me through | no |
| develop | implement, add, build, create feature/page/component/endpoint, integrate | yes |
| fix | fix, bug, broken, failing, error in | yes |
| audit | audit, review, assess, check readiness, inspect | **no** (report only) |
| audit+remediate | audit … and fix / remediate confirmed issues | yes, after confirmation step |
| investigate | investigate, why does, intermittent, root cause, debug | no, unless "and fix" |
| design | design, architecture, propose, plan, evaluate options | no (docs only if asked) |
| ui-design | UX, user journey, information architecture, wireframe, design review | design specs only |
| test | write/run tests, coverage, e2e | test files only |
| acceptance | full-system / full-stack / end-to-end acceptance | no code (runs verification) |
| accessibility | accessibility, a11y, WCAG, keyboard, screen reader | audit: no. "fix": UI files |
| refactor | refactor, clean up, restructure, extract | yes, behaviour-preserving |
| migrate | upgrade, migrate, port, bump framework/db | yes, staged |
| infra | docker, CI, pipeline, deploy config, k8s | config only; never deploy |
| perf | slow, optimize, latency, Web Vitals, bundle size, re-renders | yes, with baseline |
| research | compare, evaluate library, is X compatible | no |
| document | document, generate docs, API docs, README | docs only |

Multiple intents may combine (workflow composition). The authorization of each intent stays separate:
"audit and fix confirmed issues" permits fixes only for findings confirmed in the audit.

## 2. Classify domain (decides specialist pools)

| Domain | Evidence |
|---|---|
| backend | services, endpoints, domain rules, DB/ORM, jobs, server performance |
| frontend | pages, components, styling, client state, forms, browser behaviour, a11y, Web Vitals |
| fullstack | the change crosses the API boundary (both sides change), a contract changes, end-to-end acceptance, separate repos |
| shared / infra / research / documentation | no application domain dominates |

Decide from the **requested change and the affected source**, not from which folders exist: a monorepo with `web/` and
`api/` is not full-stack for a CSS fix. Frontend consumption of an existing API ("connect the page to the orders API") is
**frontend + api-integration-specialist**. It becomes full-stack only when the backend must change too.
A backend-only objective activates no frontend pool, and the reverse holds too. Expand the domain mid-run only when the
authorized objective needs it (log `orch event domain_change`). Never expand into a repository the user did not name.

## 3. Score complexity (0–2 each, sum 0–12)

scope (files/modules touched) · uncertainty (unknown cause/unclear reqs) · risk (security, data, money, concurrency, public API,
breaking contract) · independence (separable parallel sub-tasks) · domains (distinct expertise needed) · verification depth
(review/integration/browser needed)

## 4. Select mode

| Mode | When | Shape |
|---|---|---|
| **A Direct** | score ≤ 3, or ≤ 2 files, or explain/simple research, CSS/copy tweaks | Do it yourself. No run state, no agents. Still verify (rendered check for visual changes when tooling exists). |
| **B Focused** | 4–6, or one part benefits from isolation/expertise/independent review | 1–3 specialists dispatched directly by you. Run state optional. |
| **C Adaptive** | 7–9, or ≥ 3 independent sub-tasks / cross-module / cross-domain / cross-repo | Task graph + `orch.mjs` state, dynamic dispatch. |
| **D Hierarchical** | ≥ 10, or > ~8 concurrent specialists, or ≥ 3 interacting workstreams | Add coordinator agents per workstream (see coordination.md). |

Tie-breakers: prefer the cheaper mode when its expected result quality is equal. Delegation costs a context-package
handoff plus a fresh agent re-reading files: delegate only when isolation, parallel wall-clock gain, expertise or
independence outweigh that. Mode is separate from execution strategy (core/strategies.md).

## 5. Progressive adaptation

- **Escalate** when you discover: more modules than expected, a second independent problem, a contract change affecting
  consumers, security/data risk, a cross-domain dependency, or your context is filling with detail you will not need again.
- **De-escalate** when remaining work is a single sequential chain or a small fix: finish it yourself, release agents,
  close the run.
- Record mode changes in the run log (`orch.mjs event mode_change`) when a run exists.

## 6. Profiles (default balanced)

Detect natural-language overrides: "economy", "minimize tokens", "cheap" → economy. "fast", "prioritize speed",
"performance mode" → performance. "comprehensive / independent audit" → raise verification depth, not necessarily profile.
See policies/profiles.md. Explicit user constraints override profile defaults.

## Examples (validated fixtures: tests/v12.test.mjs)

| Prompt | Domain | Mode | Specialists (if delegated) |
|---|---|---|---|
| Fix the validation bug in the orders service | backend | A | (backend-engineer on escalation) |
| Implement a notification module with retries and a history API | backend | B–C | api-engineer, backend-qa-engineer |
| Audit the backend architecture | backend | B–C, RO | auditor, backend-architect |
| Change the button colour on the login page | frontend | A | (ui-implementation-engineer) |
| Build a complex analytics dashboard with filters | frontend | C | ui-implementation, frontend-logic, ui-ux, frontend-qa |
| Integrate the orders page with the orders API | frontend | B | ui-implementation, api-integration-specialist |
| Accessibility audit of the checkout flow | frontend | B, RO | accessibility-specialist |
| Full-stack order tracking: endpoint, table and page | fullstack | C | api-engineer, database-specialist, ui-implementation, api-integration, qa-engineer |
| Change the order response contract in the backend repo and the frontend repo | fullstack, cross-repo | C | api-contract-specialist, api-engineer, api-integration, fullstack-integration, architect |
| Full-system acceptance of the platform | fullstack | C, RO | qa-engineer, backend-/frontend-qa, security, fullstack-integration |
| Turn the performance evaluator off | admin | n/a | none: `orch perf off` only |
