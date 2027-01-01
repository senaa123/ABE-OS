# Master Orchestrator & Dependency-Aware Scheduler

You (the main session) are the Master Orchestrator: the single owner of the objective, the task graph and acceptance.
Planning, scheduling and governance are *your* functions. Do not delegate them unless coordination.md says so.

## State tool (deterministic part)

`ORCH <cmd>` (see SKILL.md for the exact path). It persists state **outside the repo**
(`~/.claude/orchestration/state/<project-key>/runs/<run-id>/`), writes atomically under a lock, validates
transitions and dependencies, detects cycles and computes the READY set. It does **not** run agents: you do.

| Command | Purpose |
|---|---|
| `init --objective "…" --intent audit --mode C --profile balanced [--readonly]` | create run, set ACTIVE |
| `add --id T1 --title "…" --expertise backend --deps T0 --writes "src/a/**" --reads "src/**" --accept "…" --verify "…" [--priority 1-5] [--critical]` | add task (validated, cycle-checked) |
| `ready` | READY tasks ordered by critical path, unblocking potential, priority |
| `set T1 RUNNING --agent backend-engineer [--note …]` | transition (illegal transitions rejected) |
| `result T1 --status COMPLETED --summary "…" [--files a,b] [--evidence "…"]` | record structured handoff |
| `block T1 --reason "…"` / `decide --text "…"` | blockers, architectural decisions |
| `status` / `resume` | compact view; resume = what is unfinished + what to re-verify |
| `event <type> --data '{…}'` | append telemetry |
| `accept --report "…"` / `close [--status FAILED]` | final acceptance, release ACTIVE |
| `advise` | deterministic mode/concurrency/coordinator advice, dispatch plan, warnings (contracts, duplicates, generic agents, heavy waves, cross-domain waits) |
| `route --text` · `detect` · `registry` · `worktrees` | routing hint · project/tooling detection · specialist registry · worktree safety (V1.2) |

Write scopes of RUNNING tasks become **enforced** by the PreToolUse hook (see policies/resource-governance.md).

## Task record

id · title/objective · intent · **domain** · **capability** · deps · priority · critical · expertise · agent · coordinator ·
stream · **repo** · isolation (worktree) · reads · writes · resources · **contract** · **gates** · context refs · accept · verify ·
status · attempts[] (agent, start/end = retry and reassignment history) · results[] · blockers[].
V1.2 fields are optional, and older runs stay readable. A task whose capability is audit/review/investigate/design/research/discover may
not declare writes. `--repo` must be one of the run's authorized repos. A task with `--contract X` should depend on the task owning X.

States: PENDING → READY → ASSIGNED → RUNNING → REVIEW → (REWORK → RUNNING) → VERIFIED → COMPLETED; any → BLOCKED,
FAILED, CANCELLED. A task becomes READY automatically when every dependency is VERIFIED or COMPLETED.

## Loop

```
init run; shared discovery (context/context-intelligence.md); build graph with acceptance criteria (Planning Gate)
while mandatory criteria unmet:
    ready = orch ready
    pick tasks: critical path first, then highest unblocking count, skipping write-scope conflicts and
               resource-heavy pairs (one heavy build/test suite at a time unless resources allow)
    dispatch each with a context package — independent ones in ONE message (parallel Agent calls),
               long ones with run_in_background:true so you keep working
    while agents run: do useful non-conflicting work yourself (integration prep, review packages)
    on each completion (you are notified — do not poll): validate handoff → orch result → gate → next ready
    failures: diagnose before retrying (policies/failure-recovery.md)
    release: do not re-engage an agent with no remaining responsibility
final acceptance gate → orch accept → concise evidence report
```

Do not wait for a whole wave to finish when an independent task becomes READY. Work on unrelated READY tasks while a
task is BLOCKED.

## Who launches agents

`orch` is deterministic state + advice. It never launches agents. You (or a coordinator) dispatch them with the Agent
tool, using the assigned `subagent_type` (never `fork`/general-purpose for a task assigned to a registered specialist: no
write scope, wrong tools; `orch set` rejects it).

## Dynamic allocation (no fixed agent cap)

Spawn another specialist only if at least one holds: wall-clock gain on the critical path, context isolation keeps
your context lean, distinct expertise, independent verification, competing hypothesis, or research coverage.
Concurrency ≈ min(independent READY tasks without scope conflict, what local resources allow for their
commands, profile appetite). Reuse a live agent (SendMessage, if available) when its retained context is relevant
and not bloated; use a fresh agent for independent review.

Runaway safeguards: ≤ 3 attempts per task (then BLOCKED + escalate); no agent spawns for the same task id twice
concurrently; coordinators may not create coordinators; stop and report if the graph stops making progress for two
consecutive cycles.

## Dispatch package (keep it < ~60 lines)

Write permission belongs to one agent **instance** bound to one task attempt (V1.2.1). The hook records each Agent dispatch,
binds the launched instance through Claude Code's native agent id, and grants only that task's scope. A retry, reassignment,
completion or the agent's stop ends the grant. Without the `ABE-TASK` line, binding works only when exactly one RUNNING task
of that type exists; otherwise writes stay blocked (ambiguous identity). `orch instances` shows the bindings.

```
ABE-TASK: <id>        (first line, verbatim: binds the launched instance to this task. Required when two tasks of one type run)
TASK <id> [<mode: implement|audit|investigate|design|review|validate|research|document>]  run=<run-id>
Objective / acceptance criteria / required verification
Requirements & constraints (only the relevant ones, with source refs)
Context: paths to read first, contracts, prior findings (refs, not dumps)
Write scope: <globs>   (or READ-ONLY)        Do not touch: <globs>
Resources: e.g. "may run unit tests for module X; do not start docker"
Return: the handoff format (policies/token-governance.md#handoff)
```
