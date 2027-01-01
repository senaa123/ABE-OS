# Implementation Roadmap (as executed)

| Phase | Content | Status |
|---|---|---|
| 1 Foundation | capability discovery (CLI help, live tool set, official docs via one research agent), CAPABILITIES.md, global CLAUDE.md block, skill skeleton, router | done |
| 2 Context + specialists | context-intelligence.md, context-scout, 13 agent definitions (RO/RW split), registry | done |
| 3 Scheduling + coordination | scheduler.md, orch.mjs state machine (deps, cycles, READY ordering, conflicts, attempts), coordination.md + coordinator agent | done |
| 4 Governance + persistence | token governance, profiles, resource governance + PreToolUse enforcement, quality gates, failure recovery, atomic/locked state, telemetry | done |
| 5 Workflows | 12 workflows, composition rules, project templates, task-queue schema | done |
| 6 Validation + integration | unit tests (8), staging install/uninstall round-trip, live install, runtime scenarios, benchmark harness + plan | see IMPLEMENTATION_CHECKPOINT.md / VALIDATION_REPORT.md |

Future (optional): per-instance agent binding via SubagentStart `agent_id` → task, a Bash write heuristic in the hook,
statusline integration that shows the active run, full benchmark matrix (needs authorization).
