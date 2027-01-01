# Conditional Workstream Coordinators (Mode D)

Native basis (verified on CLI 2.1.357, see CAPABILITIES.md): subagents can spawn subagents, depth ≤ 3 by default
(`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`). Only the `coordinator` agent definition includes the `Agent` tool;
specialists do not, so recursion stops at main → coordinator → specialist. Agent Teams is experimental and off by
default. It is not required.

## When to activate

`ORCH advise` computes the deterministic signal: it recommends D (and lists one coordinator per workstream) when at
least two workstreams have ≥ 4 open tasks, or more than 8 independent tasks are READY. Group tasks with `--stream <name>`
when adding them. The rules below still decide; advise is input, not authority.

Activate a coordinator for a workstream only if **two or more** hold:
- the workstream needs ≥ 4 specialists, or > ~8 concurrent specialists exist overall;
- its tasks exchange many intermediate results that you would otherwise relay;
- your own context would fill with workstream detail you do not need for acceptance;
- the workstream has its own internal gate (e.g. migration step verification) that can be evaluated locally.

Profiles (put one in the package; one definition serves all): **backend**, **frontend**, **cross-domain** (owns the
contract-first ordering and integration tasks), **QA** (verification campaign across domains), **audit**, **infrastructure**,
**migration**. `orch advise` labels each recommended coordinator with a profile from its stream name.

Typical: Audit coordinator for a repo-wide audit (partitions ≥ 5 areas), Migration coordinator for a multi-module
upgrade, Implementation coordinator for one large feature slice among several. Never all at once by default.
Small/medium objectives: you coordinate directly.

## Coordinator contract (put this in its dispatch package)

- Scope: the task IDs it owns (from the global graph) plus their write scopes. It must not create tasks outside them.
  It proposes new ones in its result.
- It may spawn specialists for its tasks, parallel when independent. It may NOT spawn coordinators.
- It updates run state with `orch.mjs set/result` for its own tasks only (`--by coordinator:<name>`).
- It keeps architectural decisions consistent with `DECISIONS` in run state. It records new ones with `orch.mjs decide`.
- It returns ONE structured handoff for the workstream (not specialist transcripts): task statuses, merged findings,
  changed files, verification evidence, blockers, proposed follow-up tasks.
- It releases specialists when their tasks are done.

## Flat fallback

If nested spawning fails at runtime (tool unavailable, depth limit, error), the coordinator instead returns a
**dispatch plan** (task → agent type → context package) and the main session dispatches it. Record a
`coordination_fallback` event. Same graph, same gates.

## Optional: Agent Teams (experimental, opt-in)

Only for long, highly conversational workstreams where teammates must message each other directly. Enable per
session/shell with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`. Limits: one team per session, no nesting, teammates
are not resumed in-process, not available in `-p`/SDK sessions. ABE does not depend on it.
