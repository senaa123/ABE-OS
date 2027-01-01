# ABE OS 1.2: User Guide

ABE is active in every Claude Code session (CLI and VS Code). You do not name modes or agents. Describe the objective.

## Everyday use

| You say | What happens |
|---|---|
| "Fix the null check in OrderService" | Mode A: done directly, focused test, no agents |
| "Change the card padding on the orders page" | Mode A, frontend: direct CSS change, rendered check if cheap |
| "Implement order export across orders and billing" | Backend B/C: api-engineer / backend-engineer slices, backend-qa, focused tests |
| "Build an analytics dashboard with filters and charts" | Frontend C: ui-ux spec, UI implementation ∥ client logic, frontend QA, visual check |
| "Connect the orders page to the orders API" | Frontend B: ui-implementation + api-integration-specialist |
| "Add order tracking: endpoint, table and page" | Full-stack C: contract first, then backend ∥ frontend, integration, regression |
| "Audit the backend / frontend / accessibility / production readiness" | Read-only run (edits blocked), partitioned auditors, findings report |
| "Audit authentication and fix confirmed issues" | Audit run, then a separate remediation run for confirmed findings only |
| "Run full-system acceptance" | Read-only run, verification matrix across both sides |

Explicit form: `/orchestrate <objective>` · `/orchestrate status` · `/orchestrate resume` · `/orchestrate close`.
Profiles: say "economy" / "minimize tokens", or "performance mode" / "prioritize speed". Balanced is the default.

## Cross-repository work

Name the repositories: "Change the order response in `../shop-api` and update `../shop-web`". ABE starts the run with
`--repos "be=../shop-api,fe=../shop-web"`. Only those repos are writable for specialists. Other repos on disk are not
touched, even if related. Each repo's own CLAUDE.md and conventions apply. Nothing is committed, pushed, merged or deployed
unless you ask.

If the orchestrator later needs a repository you did not name, it is blocked and shows you a request (repository, reason,
proposed change, write scope, specialist access, duration). Reply with the line `approve ABE-R1-xxxx` or `deny ABE-R1-xxxx`.
Nothing else counts, silence included. An approval lasts until that objective's run closes, is asked only once per
repository, and never allows commits, pushes, deploys or deletions. `orch repo list` shows requests; `orch repo revoke <id>`
withdraws one. Claude Code may still ask its own permission for the folder; ABE never bypasses that.

## UI work

- With a design (Figma you can access in the session, screenshots, a spec): existing tokens and components are reused, and
  deviations are reported.
- Without a design: a short original visual direction first, then implementation, then a rendered check.
- Verification is reported by level: source · unit-component · api · browser · visual · manual · unverified. If no browser
  runner is installed, ABE uses `orch shot` (headless Chrome/Edge screenshots + rendered DOM) and `orch browse` (scripted
  clicks/typing/assertions with console and network error capture over the DevTools protocol), or says the UI was not verified. It does not install browsers or test frameworks without asking.

## Evaluator (performance intelligence)

Passive by default (local telemetry, no model calls). `/orchestrate evaluator status|on|off|report|mode <m>|frequency <f>|telemetry on|off`,
`report --domain frontend` (or `--mode C`, `--intent audit`, `--pool backend`) for filtered views. `analyze` (AI advice on
summarized metrics) runs only when you ask, and never changes policies.

## Useful commands (`node ~/.claude/skills/orchestrate/scripts/orch.mjs …`)

`route --text "…"` (what the router would do) · `detect` (stack and verification tooling) · `registry [--pool frontend]` ·
`status` · `resume` · `advise` · `worktrees` (what is safe to remove) · `shot <url> --viewports 375,1280` · `perf status`.

## Project setup (optional, recommended)

Copy a template from `~/.claude/skills/orchestrate/templates/` into the repo's CLAUDE.md: `project-CLAUDE.md` (backend),
`project-CLAUDE.frontend.md`, `project-CLAUDE.fullstack.md`. Keep it short. Your docs layout does not need to change.

## Adding a specialist

Add `src/agents/<name>.md` (copy a similar one), add it to `core/registry.json`, run
`node --test tests/orch.test.mjs tests/v11.test.mjs tests/v12.test.mjs`, then `node install.mjs` and `node install.mjs --verify`.

## Recovery and rollback

- Interrupted work: `/orchestrate resume` (re-arms the run, flags stale results and stale context maps).
- Disable quickly: env `ABE_HOOKS=0` (all hooks) or `ABE_ENFORCE=0` (write enforcement only).
- Roll back to V1.2: `node install.mjs --restore ~/.claude/backups/abe-20261231T092351`; to V1.1: `… --restore ~/.claude/backups/abe-20261231T080103`
  (run from `E:\Tools\Claude\orchestration-dev`).
  Remove ABE entirely: `node install.mjs --uninstall`. Run history and evaluator data are kept either way.

## What is enforced vs advised

Enforced by code: read-only runs (Edit/Write blocked, plus best-effort shell guard), per-instance write scopes during runs
(V1.2.1), authorized repos, user approval for the orchestrator's writes to other repos (V1.2.1), verified worktree isolation, task-state validity, attempt limits, heavy-command slots (only for commands run
through `orch exec`). Native: RO specialists have no edit tools. Advised (model-driven): routing, mode, specialist choice,
gates, strategies. ABE is not a security sandbox.
