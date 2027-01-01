# ABE OS 1.2: Adaptive Full-Stack Engineering Orchestration for Claude Code

A native Claude Code setup (global CLAUDE.md block + one skill + 28 specialist subagents in backend, web frontend, shared
and cross-domain pools + one lightweight hook script + a run-state CLI). Native mobile apps are out of scope, but
responsive web is in. Start with [USER_GUIDE.md](USER_GUIDE.md). It routes every engineering request to the cheapest adequate mode: direct work, focused
delegation, adaptive multi-agent orchestration, or hierarchical coordination. Execution is real, state is resumable,
and enforced governance (read-only audits, per-agent write scopes) applies where it matters.

| Where | What |
|---|---|
| `~/.claude/CLAUDE.md` | ABE block (between markers): router summary, ~25 lines, always loaded |
| `~/.claude/skills/orchestrate/` | SKILL.md (procedure) + core/ context/ policies/ workflows/ schemas/ scripts/ templates/, loaded on demand |
| `~/.claude/agents/*.md` | 28 specialists: see `src/skills/orchestrate/core/registry.md` (or `orch registry`) |
| `~/.claude/hooks/abe-hook.mjs` | UserPromptSubmit hints · PreToolUse(Edit/Write) enforcement · SessionStart resume notice · SubagentStart/Stop telemetry |
| `~/.claude/orchestration/state/` | per-project, per-run state (created on first run) |

This workspace (`E:\Tools\Claude\orchestration-dev`) is the **source and test bed**. Runtime config is generated
from `src/` by `install.mjs`.

| File | Purpose |
|---|---|
| [INSTALL.md](INSTALL.md) | install, usage, profiles, project integration, extension, troubleshooting, rollback |
| [DESIGN.md](DESIGN.md) | architecture, component → mechanism map, enforcement semantics, limitations |
| [CAPABILITIES.md](CAPABILITIES.md) | native capability matrix for CLI 2.1.357 / VS Code |
| [VALIDATION_REPORT.md](VALIDATION_REPORT.md) | executed tests and runtime scenarios with observed evidence |
| [BENCHMARK_PLAN.md](BENCHMARK_PLAN.md) | how to measure efficiency claims (harness included) |
| [IMPLEMENTATION_CHECKPOINT.md](IMPLEMENTATION_CHECKPOINT.md) | current status / resume point for further development |
| `src/` | staged runtime config · `tests/` unit+integration tests · `fixtures/` disposable repo generator · `bench/` runtime harness · `reports/runs/` observed scenario records |

Quick start: just use Claude Code normally. `/orchestrate <objective>` forces the orchestrator.
`node ~/.claude/skills/orchestrate/scripts/orch.mjs status` inspects the active run of the current project.
