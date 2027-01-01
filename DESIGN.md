# ABE OS: Design

## 1. Shape

```
User prompt
  │  UserPromptSubmit hook ─ deterministic signal scan → tiny hint (empty for simple prompts)
  ▼
Global CLAUDE.md (ABE block, ~25 lines, always loaded) ─ router summary
  │
  ├─ Mode A: main session does it directly (no skill load, no state)
  ▼
orchestrate skill (loaded on demand: description match or /orchestrate)
  SKILL.md (procedure) → reads only: core/router.md, the matching workflows/*.md, then per need
  context/, core/scheduler.md, core/coordination.md, policies/*.md
  │
  ▼
Master Orchestrator = main session          orch.mjs (deterministic state machine, outside repo)
  plans · schedules · governs · accepts  ◄──►  TASK_QUEUE.json · CHECKPOINT.md · DECISIONS.md
  │                                             EXECUTION_LOG.jsonl · context.md · ACCEPTANCE_REPORT.md
  ├─ Agent(subagent_type=…) ×N (parallel / background)      ▲
  │     specialists: RO or RW by definition                 │ SubagentStart/Stop hooks log lifecycle
  │     PreToolUse hook enforces write scope per agent type ┘ PreToolUse hook enforces read-only runs
  └─ Mode D: coordinator agents (only ones with Agent tool) → specialists
```

## 2. Logical components → implementation

| # | Component | Implementation | Enforcement class |
|---|---|---|---|
| 1 | Task Router | CLAUDE.md block + core/router.md + prompt hook signals | model-driven, deterministic hints |
| 2 | Context Intelligence | context/context-intelligence.md, `context-scout` agent, `orch ctx` | model-driven |
| 3 | Master Orchestrator | main session per SKILL.md | model-driven |
| 4 | Dependency-aware scheduler | core/scheduler.md loop + `orch.mjs` (deps, cycles, READY ordering, transition rules, attempt cap, conflict check) | state: deterministic. Dispatch: model-driven |
| 5 | Specialist registry | 13 `~/.claude/agents/*.md` + core/registry.md | native |
| 6 | Conditional coordinators | `coordinator` agent + core/coordination.md | native nesting, model-driven activation |
| 7 | Token/context governance | policies/token-governance.md, lazy skill loading, model aliases per agent | native (lazy loading) + model-driven |
| 8 | Resource/conflict governance | `orch set RUNNING` overlap rejection, PreToolUse hook, `orch resources` | deterministic (Edit/Write tools), model-driven (Bash, heavy-command slots) |
| 9 | Workflow registry | workflows/*.md (12) | model-driven |
| 10 | Quality/acceptance | policies/quality-gates.md, `orch accept/close` guards (cannot close COMPLETED with open tasks) | model-driven + deterministic guard |
| 11 | Persistent state/recovery | `orch.mjs` (atomic rename + mkdir lock), `resume`, SessionStart notice | deterministic |
| 12 | Telemetry | EXECUTION_LOG.jsonl: hook-measured agent start/stop and write checks, orch transitions with durations, model-reported events tagged `source` | deterministic where hook-measured |

## 3. Why these choices

- **Token efficiency:** always-loaded cost is the CLAUDE.md block (~2.3 KB) + one skill description + hook hint only
  when signals fire. Everything else loads on demand, per mode. Mode A never touches the skill.
- **One owner:** the main session keeps the graph and acceptance. Coordinators own task subsets and cannot create
  coordinators. Specialists cannot spawn at all (no Agent tool).
- **State outside repos** (`~/.claude/orchestration/state/<name>-<sha1(root)[:8]>/`): no repo pollution, no
  accidental commits. Per-project ACTIVE pointer. Concurrent sessions are serialized by a lock. A second ACTIVE run in
  the same project is refused unless `--force`.
- **Fail-open hooks:** any internal error → exit 0 silently, so ABE can never brick a session. `ABE_HOOKS=0` disables all.
- **Stale-run expiry:** hooks ignore ACTIVE runs with no update for `ABE_STALE_HOURS` (12). Abandoned runs cannot block a project.
- **Read-only by construction:** RO agent definitions lack Edit/Write. `--readonly` runs additionally deny Edit/Write
  for every actor including the main session.

## 4. Write-scope enforcement semantics (V1.2.1: per instance)

While a run is ACTIVE and not read-only, an Edit/Write/MultiEdit/NotebookEdit by a subagent is allowed only if its
**instance** (native `agent_id`) is bound to a RUNNING task attempt of its type, the path is in that task's repository and
`writes` globs, and (worktree tasks) the write lands in a linked worktree. Binding order: (1) native meta file
`<session>/subagents/agent-<id>.meta.json` → `toolUseId` → the dispatch the `pretool-agent` hook recorded (task from the
`ABE-TASK: <id>` line, or the only unheld RUNNING task of that type); (2) the only pending dispatch of that type; (3) no
dispatch record: the only unheld RUNNING task of that type. Anything else is ambiguous and denied. Bindings and ends are
append-only events in the run's IDENTITY.jsonl. A payload without `agent_id` (older runtimes) falls back to type-level
authorization only when exactly one RUNNING task of that type exists.
The main session may write in authorized and user-approved repositories (integration). Any other git repository needs the
user's approval: the hook denies and records one pending request (APPROVALS.jsonl); the UserPromptSubmit hook records a
decision only from a line `approve <id>` / `deny <id>` in the user's prompt. Paths outside any git repository and ABE state
(except APPROVALS/IDENTITY) are not governed.

## 5. Known limitations (honest)

- Shell writes: in read-only runs a pattern-based guard denies file-mutating Bash/PowerShell commands (V1.1). It is
  best effort: obfuscated or indirect writes (e.g. a script file that writes) can evade it. In writable runs shell
  writes are not scope-checked.
- Routing is model-driven. The hook only adds hints. No mechanism guarantees a given mode.
- The scheduler loop is executed by the model. `orch.mjs` guarantees consistency of state, not that the model calls it.
- Token telemetry: hooks do not receive token counts. V1.1 reads them from transcripts (SubagentStop
  `agent_transcript_path`, SessionEnd `transcript_path`), deduplicated per API message id. That is usage as recorded in
  the transcript, not billing. No cost is computed.
- V1.2.1 identity relies on the native subagent meta file (undocumented location, verified on Claude Code 2.1.357). If it moves,
  binding falls back to uniqueness; parallel untagged same-type dispatches are then denied (safe, not permissive).
- V1.2.1 approvals are tamper-resistant, not tamper-proof: the model cannot produce a user prompt, Edit/Write to the approval
  files is denied and shell writes naming them are denied, but a master with unrestricted shell access could still forge state
  through obfuscated commands. Claude Code's native permissions remain the hard boundary. Shell writes into unauthorized
  repositories are detected by path tokens (best effort); a script that writes elsewhere internally is not seen.
- V1.2.1: a request ID typed by the user approves exactly that request. A system notification containing such a line is
  ignored by marker; other injected prompt text is not distinguishable from the user's own typing.
- V1.2: the router is keyword-based. Unusual phrasing can misclassify the domain. The model and the affected code decide.
- V1.2: `orch exec` slots only govern commands run through it. Direct commands bypass them.
- V1.2: `orch shot` renders and dumps the DOM only. `orch browse` adds scripted interaction and console/network capture over CDP
  but is a single-journey driver (no fixtures, retries, tracing or parallel browsers). Real suites need the project's runner.

## 5a. V1.1 additions

**Session/run isolation.** `ACTIVE.json` v2 is a map `{runs: {<id>: {session, since}}}` (the V1 `{run_id}` form is still
read, as an unowned run). `orch init` records the owner from `CLAUDE_CODE_SESSION_ID` (`--shared` = unowned). Hooks
apply runs owned by the payload's `session_id` plus unowned runs. A payload without a session id sees all runs (fail
safe). All applicable runs are checked: any read-only run denies; a subagent write needs a grant from one of them.
Verified at runtime: a subagent's hook payload and Bash env carry the parent's session id.

**Worktrees.** `gitRootInfo` recognises a linked worktree (`.git` file pointing at `<main>/.git/worktrees/<name>`).
State is keyed by the main repo, so a run is visible from its worktrees. Scopes are matched relative to the worktree
root. `set RUNNING` allows overlapping scopes only when both tasks are `--isolation worktree`.
`WorktreeCreate`/`WorktreeRemove` hooks are deliberately not registered: a WorktreeCreate hook replaces Claude Code's
own worktree creation.

**Hook efficiency.** `orch` maintains two marker files in the state root (`.abe-any-active`, `.abe-readonly-active`).
Edit/Write and subagent hooks are registered as exec-form `cmd.exe /d /c if exist <marker> node <hook> <mode>`, and the
shell guard is gated on the read-only marker. The prompt hook (always on) re-creates a missing marker. Elsewhere than
Windows: `test -f <marker> && node …`.

**Routing and resources.** `orch advise` computes a recommendation from the graph: D if ≥ 2 workstreams have ≥ 4
open tasks or > 8 tasks are independent; C if ≥ 2 are independent; A/B for a chain. It also lists dispatchable tasks,
coordinators and heavy slots. `orch exec --heavy -- <cmd>` is a machine-wide semaphore (slot files with pid liveness).

**Performance Intelligence Layer.** It has three components and none is an agent:
1. *Collector*: hooks writing `agent_metrics` to the run log and session summaries to `perf/sessions.jsonl`.
2. *Evaluator*: `perf.mjs`, deterministic and local. It is incremental, keyed by a fingerprint of the run files.
   Results go to `~/.claude/orchestration/perf/`, never into model context.
3. *Optional advisor*: `perf advisor-pack` gives the model summarized metrics, only when the user explicitly asks for
   an analysis.

Modes are `disabled | passive (default) | automatic | detailed`. Precedence (highest first): run snapshot (taken at
init) > session env (`ABE_PERF_MODE`, `ABE_TELEMETRY`) > project override > global > defaults. Active runs keep
their snapshot, so a config change never alters a running run. Disabling evaluation or telemetry never deletes data
and never touches run state, enforcement, scheduling or gates (the lifecycle events `agent_start`/`agent_stop`
are mandatory state and always logged).

## 5b. V1.2 additions (full-stack)

- **Specialists as native definitions, capabilities as packages.** 28 agent types, one file each, because native tool
  restrictions (RO vs RW) and the hook's write-scope binding are per agent type. Execution capability (implement, audit,
  review…) is chosen in the dispatch package, never by a separate definition. An audit-capability task cannot carry a write
  scope (`orch add`), so switching capability never widens permissions. Descriptions stay ≤ ~200 chars because every
  definition's description is loaded into each session: 28 agents cost 5,195 chars vs 3,385 for 13 (+1,810 chars).
- **Router = model + deterministic hint.** `lib.route()` (keyword signals + cached detect) is shared by the prompt hook and
  `orch route` and is fixture-tested. The model still decides. Domain comes from the requested change, and a single-domain
  repo stays single-domain.
- **Detection is cached and fingerprinted** (manifests + root listing), so the prompt hook only reads a JSON file and never scans.
- **Cross-repo = authorization list + linked ACTIVE entries.** The run lives in its home project's state. Every authorized
  repo's ACTIVE map points to it (`dir`), so hooks and `orch` work from any of them, and locks use the home project.
  Subagent writes into any other git repo are denied. The main session is logged only (the user decides).
- **Isolation verified, not declared.** Worktree-isolated tasks get grants only for writes inside a linked worktree.
- **Fail-safe gating.** Markers are re-created by every state mutation and by the ungated hooks. A missing marker can delay
  enforcement only until the next `orch` call or prompt, not indefinitely.
- **Evaluator stays local.** EVAL_VERSION 3 metrics are derived from state and hook events. Model-reported outcomes
  (`orch event defect_confirmed…`) are labelled as such. Hook latency and per-screenshot tokens are not measured.
- Not built (by design): a programmatic agent launcher, dynamic in-flight model switching, global indexes or vector stores,
  permanent monitors, MCP tools inside specialists (token cost of large tool lists; the main session bridges them).

## 6. Profiles, modes, workflows

See skill files: core/router.md, policies/profiles.md, workflows/. No fixed agent caps anywhere. Concurrency is derived
from READY independent tasks, scope conflicts, local heavy-command slots and the profile's spawn test.

## 7. Failure handling

policies/failure-recovery.md: diagnose-before-retry, attempt cap 3 (enforced by `orch set RUNNING`), strategy change
on second failure, BLOCKED + continue unrelated work, escalation criteria, resume procedure.

## 8. Extension points

New agent: `~/.claude/agents/<name>.md` + row in core/registry.md. New workflow: `workflows/<name>.md` + one line in
SKILL.md step 2 + intent row in core/router.md. Project overrides: `<repo>/.claude/agents|skills|rules`.
Edit sources under `orchestration-dev/src/` and re-run `node install.mjs`. That keeps dev and runtime separate.

## 9. Stronger guarantees (not implemented, by design)

Deterministic agent dispatch, true per-instance locking and token budgets per task would require an external
orchestrator built on the Claude Agent SDK (it would launch every agent itself and own the event loop). ABE stays native
instead: lower overhead, works in VS Code, and the deterministic parts that matter (state, scopes, read-only) are enforced.
