# ABE OS: Install, Usage, Extension, Troubleshooting, Rollback

Requirements: Node.js ≥ 18 on PATH (`node -v`), Claude Code ≥ 2.1.x. Config dir `~/.claude` (junction → `E:\Tools\Claude\config` here).

## Install / upgrade
```bash
cd E:/Tools/Claude/orchestration-dev
node --test tests/orch.test.mjs                  # unit/integration tests of state + hooks
node install.mjs --dry-run                       # show what would change
node install.mjs                                 # backup → copy → merge settings hooks → add CLAUDE.md block
node install.mjs --verify                        # structural check of the installation
```
What it touches: `agents/<13 ABE files>` (never overwrites a same-named user agent without "ABE" in its
description, and reports the clash), `skills/orchestrate/` (ABE-owned), `hooks/abe-hook.mjs`, `settings.json`
(appends 5 hook entries, keeps every other key, removes only entries whose command contains `abe-hook.mjs`),
`CLAUDE.md` (only text between `<!-- ABE-OS:BEGIN` and `<!-- ABE-OS:END -->`). Backup: `~/.claude/backups/abe-<ts>/`.
New sessions pick up everything. Observed in an already-running VS Code session: the skill and the hooks took effect
at once, but the new agent types were not available until a new session started.

## Rollback
```bash
node install.mjs --uninstall        # removes ABE agents/skill/hook, ABE hook entries and the CLAUDE.md block (backs up first)
node install.mjs --restore ~/.claude/backups/abe-<ts> [--dry-run]   # V1.2: roll ABE back to the version saved in that backup
```
`--restore` puts back only ABE parts (skill, hook, ABE agents, the CLAUDE.md ABE block, ABE hook entries) and removes ABE agents
the backup did not have. It writes its own pre-restore backup, so it can be undone with another `--restore`. To return to V1.1:
`--restore` with the backup written by the V1.2 install (live: `abe-20261231T080103`). To return to V1.2 from 1.2.1:
`abe-20261231T092351`.
Full restore: copy `settings.json` / `CLAUDE.md` from the chosen `~/.claude/backups/abe-<ts>/` (pre-install state) back
to `~/.claude/`. Run state in `~/.claude/orchestration/` is kept. Delete it manually if unwanted.
Emergency disable without uninstall: set env `ABE_HOOKS=0` (all hooks no-op) or `ABE_ENFORCE=0` (write enforcement only).

## Usage
- **Just ask normally.** "Fix this validation bug" → direct. "Audit the backend for production readiness" →
  the orchestrate skill, read-only run, parallel auditors. "Upgrade the database framework" → migration workflow.
- **Explicit:** `/orchestrate <objective>`, `/orchestrate status`, `/orchestrate resume`, `/orchestrate close`.
- **Profiles:** add "use economy mode" / "minimize token consumption" / "prioritize execution speed" / "performance
  mode" / "comprehensive independent audit" to any request.
- **Inspect state:** `node ~/.claude/skills/orchestrate/scripts/orch.mjs status|ready|resume|runs|where`
  (run from inside the project). Files: `~/.claude/orchestration/state/<project>-<hash>/runs/<run>/`.
- **Recover an interrupted objective:** open the project, say "resume the orchestration run" (a SessionStart notice
  reminds the model of unfinished runs), or `/orchestrate resume`.
- **Measure usage:** `/usage` (session tokens/cost), `/context` (window occupancy), statusline JSON, or the benchmark harness.
- **Performance evaluator (V1.1).** `/orchestrate evaluator on|off|status|report|mode <m>|frequency <f>|telemetry on|off|analyze`,
  plain language ("turn the performance evaluator off"), or `orch.mjs perf …`. These are admin commands only: no
  run, no agents.
  - Default is **passive**: collect telemetry, evaluate only on request.
  - `on` = automatic: evaluate at run end.
  - `off` = back to passive (telemetry continues).
  - `mode disabled` / `telemetry off` stop collection.
  - `--project` limits a change to the current project.
  - `ABE_PERF_MODE` / `ABE_TELEMETRY=0` limit it to one session.
  - History is never deleted. Data lives in `~/.claude/orchestration/perf/` (report: `reports/latest.md`).
  - `analyze` is the only AI-assisted part and runs only when you ask for it.

## Project integration
Keep your project CLAUDE.md. Optionally add sections from `skills/orchestrate/templates/project-CLAUDE.md` (stack,
source map, **documentation map**, commands, restrictions). Large doc sets: add `docs/INDEX.md` from
`templates/DOCS_INDEX.md`. Nothing has to move. ABE discovers `doc/`, `docs/`, ADRs etc. by search.
Project-specific specialists: `<repo>/.claude/agents/*.md` (override user-level ones with the same name).

## Extending
- Specialist: copy an agent in `src/agents/`, change name/description (keep the leading `ABE ` and the quotes)/tools/
  model/body. Omit `Agent` from tools. Add a row to `src/skills/orchestrate/core/registry.md`. `node install.mjs`.
- Workflow: add `src/skills/orchestrate/workflows/<name>.md`, list it in SKILL.md step 2 and in core/router.md. Reinstall.
- Router signals: edit `SIGNALS` in `src/hooks/abe-hook.mjs`, add a test in tests/, reinstall.

## Optional: Agent Teams (experimental)
Not enabled. To try it in one shell: `set CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` before `claude`. Do not put it in
global settings unless you want it everywhere. ABE does not require it.

## Troubleshooting
| Symptom | Check |
|---|---|
| Agents not listed / not used | User-level agents load at **session start**: open a new Claude Code session after install (skills hot-reload, agents do not; observed). `node install.mjs --verify`. YAML descriptions must be quoted. The `/agents` wizard was **removed** in this Claude Code version: to check, ask Claude in a new tab "which subagent types can you use?" |
| "ABE governance: … READ-ONLY" deny | an audit/investigation run is ACTIVE: `orch.mjs status`, then `orch.mjs close --status CANCELLED` if stale |
| "no RUNNING task … assigned to agent type" | the orchestrator forgot `orch set <id> RUNNING --agent <type>` before dispatch |
| Edits blocked by an old run | runs with no state update for 12 h stop being enforced automatically (`ABE_STALE_HOURS`, 0 = never expire). Close explicitly with `orch.mjs close --status CANCELLED` |
| `state lock busy` | another orch process is running. Stale locks auto-expire after 30 s |
| Hook seems slow | V1.1 measured: Edit/Write, Bash/PowerShell and subagent hooks ≈ 20–23 ms when no run is active (cmd.exe marker gate), ≈ 112 ms with a run active. Prompt/SessionStart/SessionEnd hooks ≈ 141 ms (always Node). Reinstall with `ABE_HOOK_GATING=0` for the plain V1 form |
| Enforcement not applied although a run is active | the gate marker is missing: send any prompt (the prompt hook re-creates it). Do not set `ABE_STATE_DIR` per session (the markers are at the installed path) |
| A Bash command was blocked in an audit | read-only shell guard (V1.1). Use read-only commands or write scratch files to a temp dir. `ABE_ENFORCE=0` disables enforcement |
| Want ABE off for one session | `ABE_HOOKS=0`, and tell Claude not to orchestrate. Or `claude --safe-mode` |
