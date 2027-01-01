---
name: orchestrate
description: "Adaptive engineering orchestration (ABE OS) for backend, web frontend and full-stack work. Use for non-trivial objectives: multi-file or cross-module features, complex UI, API contract and integration work, system/security/accessibility/production-readiness audits, audit-and-fix, hard investigations, migrations, architecture, large refactors, test or doc campaigns, cross-repo changes. Routes to direct work or real specialist subagents with a dependency-aware task graph, enforced write scopes and resumable state. Also /orchestrate [objective | status | resume | close | profile=…] and evaluator controls /orchestrate evaluator on|off|status|report|mode|frequency|telemetry|analyze."
argument-hint: "[objective | status | resume | close | evaluator <on|off|status|report|mode|frequency|telemetry|analyze>] [profile=…]"
allowed-tools: Bash(node ~/.claude/skills/orchestrate/scripts/orch.mjs *), PowerShell(node $HOME/.claude/skills/orchestrate/scripts/orch.mjs *)
---

# ABE OS 1.2: Master Orchestrator procedure

You are the Master Orchestrator and the single owner of the objective. Read **only** the modules named below for the
chosen mode, domain and workflow. Never load the whole skill directory.

`ORCH` = `node ~/.claude/skills/orchestrate/scripts/orch.mjs` (Bash) or `node $HOME/.claude/skills/orchestrate/scripts/orch.mjs` (PowerShell).
State lives outside the repo, at `~/.claude/orchestration/state/<project>/runs/<run>/`.

Arguments: $ARGUMENTS
- `status` → `ORCH status`. `resume` → follow policies/failure-recovery.md#resuming. `close` → acceptance check, then `ORCH close`.
- `profile=…` or natural-language profile words → policies/profiles.md.
- `evaluator …` (or short plain-language requests to switch performance evaluation/telemetry on or off, show its status or
  report): administrative only. Run one command, show the result, stop. Do not create a run, read other modules or start agents.
  on → `ORCH perf on` · off → `ORCH perf off` (passive telemetry continues) · status → `ORCH perf status` ·
  report → `ORCH perf report` (`--domain/--mode/--intent/--pool` filter it; `--full` only if asked) ·
  mode <disabled|passive|automatic|detailed> → `ORCH perf mode <m>` · frequency <run-end|manual|sessions:N> → `ORCH perf frequency <f>` ·
  telemetry on|off → `ORCH perf telemetry on|off`. Add `--project` when the user means only this project. Active runs keep their snapshot.
  analyze → only on this explicit request: `ORCH perf advisor-pack`, then give at most 5 concrete suggestions from those
  summarized metrics. Never change policies or config yourself; the user decides. Never run analyze automatically.
- Otherwise the argument (or the current request) is the objective.

## Procedure

1. **Route.** Read [core/router.md](core/router.md). Classify intent and domain, score complexity, pick mode A–D and the
   profile. `ORCH route --text "<objective>"` gives a deterministic hint (input, not authority).
   - **Mode A:** stop reading. Do the task directly, verify, done. No run state, no agents.
2. **Context.** `ORCH detect` once per project (cached, fingerprinted; refreshes itself when manifests change): stack,
   domains present, design system, contracts, verification tooling. Frontend/full-stack objectives: also read
   [context/domain-context.md](context/domain-context.md). Never re-derive what detect or the run's context map already holds.
3. **Workflow.** Read only the matching file(s) in `workflows/`. Backend/shared: development, audit, audit-remediation,
   investigation, design, testing, refactoring, migration, infrastructure, performance, research, documentation.
   Frontend: frontend (features, UI implementation, design reproduction), ui-ux-design, frontend-verification (functional,
   browser, visual, responsive, accessibility). Cross-domain: fullstack (contracts, API integration, full-stack features,
   cross-repo, end-to-end acceptance). Compose several when needed. Keep each intent's authorization separate.
4. **Read-only intents (audit, investigate, design, research, acceptance) in any mode B–D:** first run
   `ORCH init --objective "…" --intent <i> --mode <B|C|D> --domain <d> --readonly`. This arms the hook that blocks all
   project edits, so it is mandatory. Close it at the end (`ORCH close`).
   **Mode B (focused).** Dispatch 1–3 specialists directly with compact packages (core/scheduler.md#dispatch-package).
   A task graph is optional for one repository. **Writes in more than one repository (any mode):** first run
   `ORCH init … --repos "<name>=<path>,…"` with only the authorized repos and add one task per specialist with
   `--repo/--writes/--agent`, then `ORCH set <id> RUNNING --agent <type>` before each dispatch. Without run state the hooks
   cannot enforce repository authorization or write scopes.
   **Dispatch:** the first line of every specialist package is `ABE-TASK: <id>` (`ORCH set <id> RUNNING` prints it). Permissions are
   per instance: parallel agents of one type never share scopes.
   **Another repository (any mode):** never write to a repository the run does not authorize. The hook blocks it and opens a
   request. Describe it (`ORCH repo request --id <id> --reason … --change … --scope … --specialists yes|no`), show the user
   `ORCH repo show <id>` and ask them to reply `approve <id>` or `deny <id>`. Only their reply decides; you cannot approve,
   and silence is not approval. Approval lasts until the run closes and never covers commits, pushes, deploys or deletions.
   Specialists that need another repository report it; they never get access themselves.
5. **Modes C/D.**
   a. `ORCH init --objective "…" --intent <i> --mode <C|D> --domain <backend|frontend|fullstack> --profile <p> [--readonly]`.
      Cross-repo: add `--repos "be=<path>,fe=<path>"` with **only** the repositories the user authorized (see workflows/fullstack.md).
   b. Shared discovery per [context/context-intelligence.md](context/context-intelligence.md). Save the map with
      `ORCH ctx --file <map> --refs <files it summarizes>` (freshness is tracked; resume flags stale maps).
   c. Build the task graph with acceptance criteria, disjoint write scopes and V1.2 metadata (`--domain --capability --repo
      --contract --gates`). Contract-owning tasks come first. Run the Planning gate.
   d. `ORCH advise`: deterministic mode/concurrency/coordinator recommendation plus warnings (missing contract deps,
      duplicate assignments, generic agents, heavy waves, cross-domain waiting). Follow it unless you have a reason (log
      escalations with `ORCH event mode_change`). Scheduler loop: [core/scheduler.md](core/scheduler.md), strategies:
      [core/strategies.md](core/strategies.md). Before each dispatch `ORCH set <id> RUNNING --agent <type>` and dispatch
      that exact `subagent_type` (this activates its hook-enforced write scope). On each handoff, `ORCH result`.
   e. Mode D: read [core/coordination.md](core/coordination.md) and activate coordinators only where it says.
   f. Gates per [policies/quality-gates.md](policies/quality-gates.md) (only the ones the change needs). Failures per
      [policies/failure-recovery.md](policies/failure-recovery.md).
   g. `ORCH accept --report-file <md>` then `ORCH close`. Report to the user with evidence classes.
6. Read [policies/token-governance.md](policies/token-governance.md) once per run (handoff format, model/effort routing).
   Read [policies/resource-governance.md](policies/resource-governance.md) before heavy commands or parallel writers.
   Heavy commands (builds, full suites, browser tests, dev servers, Docker, load tests) go through
   `ORCH exec --auto -- <cmd>` (or `--heavy`), a machine-wide weighted slot cap.
7. **Isolation.** Runs belong to the session that created them. `--shared` only for a run several sessions must share.
   Overlapping write scopes need `--isolation worktree` tasks dispatched with the Agent tool's worktree isolation (the hook
   only grants them writes inside a real linked worktree) plus an integration task. Check `ORCH worktrees` before removing any.

## Specialists

28 agent types in four pools (shared 10 · backend 8 · frontend 7 · cross-domain 3). Summary and boundaries:
[core/registry.md](core/registry.md); machine-readable: `ORCH registry [--pool p] [--id x]`. Pick the narrowest specialist
that fits. Multiple instances of one type are fine for independent tasks. Fixes found by RO specialists are implemented by RW ones.

## Non-negotiables

- Real execution only: never describe agents, tests, browser checks or results that did not actually run.
- Audit-only requests never modify application code. Unnamed repositories are never modified.
- No commits, pushes, deploys or destructive operations unless the user explicitly asked.
- Respect project CLAUDE.md and rules over these defaults where they conflict on project matters.
- Final report: verified (runtime/browser/static) vs assumed vs skipped vs blocked, plus changed files and residual risks.
