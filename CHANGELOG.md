# Changelog

## 1.2.1 (2026-12-31): Identity and Authorization Hardening
- **Instance-level specialist identity:** write permission belongs to one native agent instance bound to one task attempt,
  not to an agent type. The new `pretool-agent` hook records every Agent dispatch (`tool_use_id`, type, task from the
  `ABE-TASK: <id>` prompt line or a unique match). The subagent's native `agent_id` is bound to that dispatch through
  Claude Code's subagent meta file (`toolUseId`), else the only pending dispatch, else the only RUNNING task of the type.
  An ambiguous identity is never guessed: writes stay denied. A retry, reassignment, completion or the agent's stop ends the
  grant. Nested dispatch records the parent instance and depth. `orch instances`; `orch set … RUNNING` prints the tag.
- **Approval-based master repository authorization:** an orchestrator write (Edit/Write, best-effort shell) to a repository the
  run does not authorize is blocked and opens one pending request per repository. Only a line in the user's own prompt,
  `approve <id>` / `deny <id>`, decides it (UserPromptSubmit hook). Embedded mentions, ambiguous lines and system
  notifications never count. There is no approve command. Approvals carry a scope (globs), specialist access (yes/no) and last
  until the run closes (`approvals_expired` logged); `orch repo list|show|request|revoke`. Approval never covers commits,
  pushes, deploys or deletions, and never bypasses Claude Code's own permissions.
- **Also governed now:** other git repositories during single-repo runs; repository identity is canonical (junctions,
  symlinks, case, worktrees → main repo). Authorization state files (APPROVALS/IDENTITY.jsonl) cannot be written by tools.
- **Evaluator:** EVAL_VERSION 4 adds `identity` and `repo_authorization` metrics (no model calls).
- **Hooks:** + PreToolUse `Agent|Task` (marker-gated). The Bash/PowerShell hook is now gated on any active run (was: read-only
  runs only): ~88 ms per shell call while a run is active, unchanged outside runs.
- 15 new tests (57 total). Unchanged: routing, specialists (28), workflows, always-loaded instructions.

## 1.2.0 (2026-12-31): Adaptive Full-Stack Engineering
- **Specialists:** 28 native agent types in 4 pools (shared 10 · backend 8 · frontend 7 · cross-domain 3). New: backend-architect,
  api-engineer, domain-logic-specialist, data-persistence-engineer, backend-qa-engineer, frontend-architect,
  ui-implementation-engineer, ui-ux-specialist, frontend-logic-engineer, frontend-qa-engineer, frontend-performance-engineer,
  accessibility-specialist, api-integration-specialist, api-contract-specialist, fullstack-integration-specialist. All 13 V1.1 ids
  kept. `backend-performance-engineer` is an alias of `performance-engineer`. Machine-readable `core/registry.json` (+ `orch registry`).
- **Routing:** deterministic multi-domain `route()` (intent, domain, mode hint, specialists, conditional gates, workflows,
  strategies), shared by the prompt hook and `orch route`. Fix: long briefs that mention the evaluator are no longer routed as
  evaluator administration (V1.1 bug: admin needs ≤ 240 chars).
- **Context:** `orch detect` (stack, domains, design system/tokens, design refs, contracts, verification tooling; fingerprint-cached).
  `orch ctx --refs` freshness tracking. `resume` flags stale maps. New context/domain-context.md.
- **Scheduling:** task fields domain/capability/repo/contract/gates. Read-only capabilities cannot declare writes. Generic agents
  cannot replace an assigned specialist in `set`. `advise` adds dispatch plan, contract-ownership checks, duplicate/generic-agent
  warnings, heavy-wave and cross-domain-wait analysis, coordinator profiles. core/strategies.md (execution strategies).
- **Cross-repo:** `init --repos` authorization. Linked ACTIVE entries so hooks in every authorized repo enforce the run. Subagent
  writes to unauthorized repos are denied.
- **Hardening:** worktree isolation verified at write time. Both gating markers self-heal on every `orch` mutation and in the
  prompt/session-start hooks. `resume` re-arms stale runs. Read-only shell guard covers formatters, generators, browser
  installers and DB mutations. Installer backups are unique per invocation (fix: same-second runs overwrote a backup).
- **Resources:** `orch exec --auto` classification with weighted slots (browser tests, Docker, load tests = 2). `orch classify`.
- **Frontend verification:** workflows frontend, ui-ux-design, frontend-verification and fullstack. Evidence levels source → visual.
  `orch shot` gives zero-install headless screenshots + rendered DOM with the system browser. `orch browse` runs a scripted
  journey (goto/viewport/type/click/press/waitFor/assert/eval/screenshot) over CDP and captures console errors, exceptions,
  failed requests and HTTP ≥ 400, with masking. Detect adds the `browser-cdp` level.
- **Cross-repo hardening:** writes in more than one repository need `init --repos` + tasks in every mode (a live Mode B run
  skipped run state, so repository authorization would not have been hook-enforced).
- **Quality gates:** 11 conditional gate categories (requirements, architecture, implementation, contract, security, data integrity,
  UI fidelity, accessibility, performance, regression, final acceptance).
- **Performance Intelligence:** EVAL_VERSION 3 adds domain, pool, scheduling (queue/dependency/cross-domain wait, critical path,
  handoffs, reassignments), quality (first-pass, model-reported defects), duplicate/generic-agent, context and resource metrics.
  `perf report --domain/--mode/--intent/--pool` writes filtered.md (latest.md untouched). Old runs re-evaluate unchanged.
- **Installer:** `--verify` checks registry ↔ definitions ↔ access class and version. `--restore <backup>` rolls ABE back to a
  backed-up version. Templates for frontend and full-stack projects.
- 19 new tests (42 total).

## 1.1.0 (2026-12-23)
- **Isolation:** runs are owned by the creating session (`CLAUDE_CODE_SESSION_ID`). `--shared` keeps the V1 behaviour.
  `ACTIVE.json` v2 holds several runs and still reads V1 files. Hooks check every applicable run and fail safe
  without a session id.
- **Audit protection:** read-only runs also deny file-mutating Bash/PowerShell commands (best-effort pattern guard).
- **Worktrees:** worktree paths map to the main repository's run. `--isolation worktree` tasks may overlap scopes.
- **Routing:** `orch advise` gives a deterministic A/B/C/D + concurrency + coordinator recommendation. `--stream` groups
  tasks into workstreams.
- **Resources:** `orch exec --heavy -- <cmd>` is a machine-wide heavy-command semaphore.
- **Hook efficiency:** marker-gated exec-form `cmd.exe` launchers (≈ 20 ms idle vs ≈ 141 ms). Markers self-heal.
- **Performance Intelligence Layer:** passive telemetry (subagent token metrics from transcripts, session summaries),
  a deterministic incremental evaluator, reports, and an optional explicit AI advisor pack. Modes are disabled /
  passive (default) / automatic / detailed, with global → project → session → run precedence. Controls:
  `/orchestrate evaluator …`, natural language, or `orch perf …`.
- New hooks: PreToolUse `Bash|PowerShell`, SessionEnd. 12 new tests. Details: VALIDATION_REPORT §15, DESIGN §5a.

## 1.0.0
- Initial release.
