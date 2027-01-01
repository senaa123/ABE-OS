# Native Capability Matrix: Claude Code 2.1.357 CLI / 2.1.353 VS Code extension (Windows 11)

Note: the VS Code extension bundles its own binary (2.1.353). Agent discovery, skills and hooks were verified with both binaries.

Sources: installed CLI `--help`, the tool set observed in this VS Code session, official docs
(code.claude.com/docs: sub-agents, skills, hooks, settings, agent-teams, memory, costs, statusline, monitoring-usage,
fetched 2026-12-23), and the runtime scenarios in VALIDATION_REPORT.md.

Legend: **S** supported · **E** experimental · **U** unsupported · **NV** not verified.
"Runtime" = observed in this environment, not just documented.

| Capability | Status | Evidence | VS Code ext. | ABE usage |
|---|---|---|---|---|
| Global `~/.claude/CLAUDE.md` | S | docs (memory). Path resolves through the E: junction | yes (shared config dir) | ABE block (marker-delimited) |
| Project CLAUDE.md, `.claude/rules/*.md` (`paths:`) | S | docs | yes | project integration template |
| User/project skills, `${CLAUDE_SKILL_DIR}`, supporting files | S, **runtime** | skill hot-loaded into this session immediately after install | yes | `orchestrate` skill |
| Automatic skill activation (description match) | S (model-driven) | docs. Runtime: see scenarios | yes | discovery description |
| Explicit `/orchestrate` | S | skills are slash-invocable (`user-invocable` default true) | yes | yes |
| Custom subagents `~/.claude/agents/*.md` (note: the `/agents` wizard is removed in this version; inspect by asking Claude or by listing the folder) | S, **runtime** | scenarios (real `subagent_type` dispatch) | yes | 13 definitions |
| Subagent frontmatter: tools, disallowedTools, model, effort, permissionMode, maxTurns, isolation, background, memory, color… | S | docs | yes | tools/model/color used |
| Parallel subagents (multiple Agent calls in one message) | S, **runtime** | this build session ran agents concurrently. Audit scenario | yes | scheduler dispatch |
| Background agents (`run_in_background`) + completion notification | S, **runtime** | used during this build (docs-research agent) | yes | long tasks |
| Nested delegation (subagent → subagent), depth ≤ 3 default | S (docs) / runtime see `nested` scenario | docs: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | yes | coordinator only |
| Agent-to-agent messaging / continuing an agent (SendMessage) | S | tool present in this session (deferred) | yes | agent reuse |
| Agent Teams (TeamCreate, teammates, inboxes) | **E** | docs: `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, off by default, not in `-p`/SDK | NV | **not enabled**, optional opt-in |
| Dynamic Workflows (Workflow tool) | S in this build, **opt-in only** | tool present. Its contract requires explicit user opt-in | yes | not auto-used by ABE |
| Worktree isolation (`isolation: worktree`) | S | docs + Agent tool parameter | yes | parallel overlapping writers |
| Context isolation per subagent | S | architecture of the Agent tool | yes | context packages |
| Compaction (auto, `--autocompact`, PreCompact/PostCompact hooks) | S | CLI help + docs | yes | run state survives compaction |
| Hook events (35, incl. UserPromptSubmit, PreToolUse, SessionStart, SubagentStart/Stop, TaskCreated/Completed, PreCompact) | S, **runtime** | docs + hook-written logs in scenarios | yes (same settings) | 5 events registered |
| Hook input `agent_id` / `agent_type` inside subagents | S, **runtime** | docs + `enforce` scenario | yes | per-agent write scopes |
| PreToolUse deny (`permissionDecision: deny`) | S, **runtime** | `readonly`/`enforce` scenarios | yes | governance |
| Permission rules / tool restrictions | S | docs, CLI `--allowedTools` | yes | RO agents have no Edit/Write |
| Session persistence / resume (`--resume`, `--continue`) | S | CLI help | yes | complements ABE checkpoint recovery |
| Native task tracking (TaskCreate/TaskList…) | S in sessions that expose Task tools | docs (agent-teams). Not exposed in this session | NV | ABE uses its own `orch.mjs` state |
| Usage telemetry: `/usage`, `/context`, statusline JSON (`cost`, `context_window`, `rate_limits`), OTel | S | docs | yes | measurement guidance |
| Token usage passed to hooks | **U** (only `context_window` fields) | docs | n/a | telemetry records events, not tokens |
| Programmatic: `-p`, `--output-format stream-json`, `--include-hook-events`, `--max-budget-usd`, Agent SDK | S, **runtime** | benchmark harness uses it | n/a (CLI) | bench/run-scenario.mjs |
| Per-subagent token usage | S (partial) | Agent completion reports `subagent_tokens`, `duration_ms` to the parent | yes | model-visible measurement |

## Decisions derived

- **Agent Teams stays disabled globally.** Subagents + nesting + SendMessage cover ABE's needs without changing
  ordinary subagent behaviour. Opt-in is documented in INSTALL.md.
- **Coordinators are real agents** (nesting supported). Only the `coordinator` definition has the `Agent` tool. Recursion
  is therefore bounded natively at main → coordinator → specialist.
- **Deterministic enforcement via hooks only where valuable:** read-only runs, per-agent write scopes, telemetry,
  resumption notices, routing hints. No hook on Read/Grep/Bash (avoids per-tool overhead).
- **Scheduler = model-driven loop + deterministic state machine** (`orch.mjs`). A programmatic scheduler that launches
  agents itself would require an Agent-SDK application. That is out of scope and documented in DESIGN.md §9.

## V1.1 additions (verified in VALIDATION_REPORT §15)
| Capability | Status |
|---|---|
| Session-owned runs, shared runs, V1 state compatibility | tested + runtime-verified (subagent inherits parent session id) |
| Read-only shell-write guard (Bash/PowerShell) | tested + runtime-verified (headless). Best effort |
| Worktree → main repo mapping, worktree-isolated parallel tasks | tested with real `git worktree` |
| `orch advise` deterministic routing advice | tested |
| `orch exec --heavy` machine-wide slots | tested |
| Marker-gated hooks (≈ 20 ms idle) | measured |
| Passive telemetry, deterministic evaluator, reports, evaluator controls | tested + runtime-verified |
| AI optimization advisor | explicit only (`/orchestrate evaluator analyze`). Not exercised in validation |
