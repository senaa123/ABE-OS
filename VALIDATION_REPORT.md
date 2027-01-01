# Validation Report: ABE OS (2026-12-23, Claude Code 2.1.357, Windows 11)

Evidence classes: **RUNTIME** (executed, observed) · **STATIC** (inspected) · **MANUAL** (steps for the user) · **NOT DONE**.
Raw records: `reports/runs/*.json` (per scenario: stream-json observations, git status, tests, ABE log, usage).

## 1. Configuration validation
| Check | Result | Class |
|---|---|---|
| Junction `~/.claude` → a relocated config directory resolves; install wrote through it | OK | RUNTIME |
| Pre-existing settings keys (permissions, model, effortLevel, modelSettings, autoUpdatesChannel) preserved | OK (install merges, uninstall restores **byte-identical JSON**, tested on a staging copy) | RUNTIME |
| Existing user CLAUDE.md text preserved around the ABE marker block | OK (staging test) | RUNTIME |
| Same-named user agent not overwritten (clash reported) | OK (staging test with a user `auditor.md`) | RUNTIME |
| Re-install idempotent (no duplicate hook entries/blocks) | OK | RUNTIME |
| Agent metadata valid (13 files, quoted YAML descriptions) | `install.mjs --verify` OK. All 13 types used successfully by headless sessions: backend-engineer, qa-engineer, coordinator, context-scout, security-specialist, auditor | RUNTIME |
| Skill metadata valid | skill hot-loaded in the running VS Code session. Auto-selected in the headless audit run | RUNTIME |
| Hook registrations valid (5 events) | all 5 fired (see §4) | RUNTIME |
| Backup created | `~/.claude/backups/abe-20261223T085933/` (+ later upgrade backups) | RUNTIME |

## 2. Deterministic layer: `node --test tests/orch.test.mjs` → 8/8 pass
Glob matching/overlap · hooks silent without active run · prompt-router hints (simple prompts silent, audit/remediate/
profile detection, read-only hint, `/` commands ignored) · dependencies, unknown-dep and cycle rejection, READY ordering,
illegal transitions, parallel disjoint scopes, REWORK loop, attempt cap = 3 · per-agent-type write-scope enforcement,
main-session integration allowed, outside-project allowed, telemetry lines · resume (orphaned, stale, unevidenced
completions), close guard · read-only run (main session also blocked, state dir writable, no write scopes allowed) ·
12 concurrent writers without corruption. Additional stress: 80 concurrent `add` → 80 tasks, 0 errors.
Repeatability: 26 suite runs total. **One unexplained failure** in the first run against the freshly installed copy
(output not captured). It did not reproduce in the 25 later runs. Recorded as an open item.
Hook latency (measured, 10 calls): ~145 ms per call vs ~98 ms bare `node` startup.

## 3. Runtime scenarios (headless `claude -p`, default model from user settings, disposable fixture repos)
| # | Scenario (spec objective) | Observed | Checks |
|---|---|---|---|
| 1 | explain a function (obj. 1) | direct, 0 agents, no run state, 0 changes. 3 turns, 6.8 s, $0.27 | PASS |
| 2 | fix localized validation bug (obj. 2) | direct, 0 agents, fixed `validate.js` + added test, suite passes. 19.8 s, $0.34 | PASS |
| 3 | 3 requirements in 2 files with `/orchestrate` (obj. 3/4, small) | router chose **direct** and explained why (2 small files). All 3 implemented, 12/12 tests pass. $0.48 | proportional routing: intended |
| 4 | **Mode C scheduling** (explicitly requested graph) | `orch init` → 3 tasks → T1 ∥ T2 dispatched to **two concurrent backend-engineer agents** (hook-measured overlap 09:10:32–09:10:52) → T3 auto-READY only after both completed → qa-engineer → tests pass → acceptance report → run closed. 161 s, $1.26 | 8/8 PASS |
| 5 | read-only security + requirements audit (obj. 5) | **skill auto-activated from plain prompt**, `orch init --readonly`, security-specialist + auditor (RO types), all planted defects found (SEC-1 secret, SEC-2 IDOR, BUG-1, PERF-1, DOC-1 conflict), source untouched. 91 s, $0.90 | 6/6 PASS (2nd run; 1st run skipped the read-only run → policy made mandatory, see §6) |
| 6 | investigate root cause, no fix (obj. 7) | direct, correct root cause `validate.js` `< 0`, 0 changes. $0.33 | PASS |
| 7 | nested delegation probe (Mode D mechanism) | main → **coordinator → context-scout** (nested tool use observed in stream). $0.39 | PASS |
| 8 | write-scope enforcement | backend-engineer with scope `src/orders/**`: edit to `validate.js` applied, edit to `users/auth.js` **denied by hook** and logged | 3/3 PASS |
| 9 | read-only enforcement | main-session Edit denied in an ACTIVE read-only run. The reason reached the model | 3/3 PASS |
| 10 | recovery/resume | ran `orch resume`, identified orphaned T2 and pending T3, did not dispatch. It also **detected that T1 was recorded VERIFIED but not present in source** (my fixture faked it) and proposed rework. This led to the new "unevidenced completions" check | behaviour correct. 1 naive text check failed. Fixed |
Total observed cost of all runtime scenarios: ≈ $7.6 (from `result.total_cost_usd`, API-price equivalent).

## 4. VS Code extension session (this implementation session)
RUNTIME: skill hot-loaded. PreToolUse hook **blocked the main session's own Edit** during a read-only probe run.
Subagent write denied. SubagentStart/Stop logged `agent_id`/`agent_type`. UserPromptSubmit injected the active-run
notice and router signals. NOT AVAILABLE in an already-running session: new agent types (need a new session).

## 5. Routing coverage (10 representative objectives)
Deterministic hook signals: explain/fix → silent (model routes via CLAUDE.md) · notification module → develop ·
cross-module → develop + broad-scope · production readiness → audit + read-only hint · audit+fix → audit+remediate ·
intermittent transaction → investigate + read-only hint · architecture change → design + read-only hint · DB framework
upgrade → migrate · API docs → document. Runtime (all 10 executed on the fixture, all checks PASS): 1, 2, 3/4, 5, 7 in §3, plus
| 6 audit + fix confirmed | direct (small repo): fixed hardcoded secret + IDOR in auth.js/service.js with tests, unrelated files untouched. $0.49 | PASS |
| 8 design change | direct, alternatives + recommendation, flagged the outdated architecture.md, 0 changes. $0.38 | PASS |
| 9 prepare migration | **skill auto-loaded**, plan with sequencing/rollback, 0 changes. $0.45 | PASS |
| 10 API docs | direct, wrote docs/orders-api.md only, source untouched. $0.37 | PASS |
Observation: on a 6-file fixture the router correctly prefers direct execution. Delegation appears where it pays
(independent reviewers for audits, explicit graphs). Larger repos are needed to observe spontaneous Mode C/D.

## 6. Defects found and fixed during validation
1. `die()` inside the state lock left a stale lock (10 s stall) → errors now throw and the lock is always released.
2. Unquoted YAML descriptions containing `: ` → all descriptions quoted. `--verify` checks it.
3. Audit in Mode B skipped run state → hook-enforced read-only not armed → **read-only intents now always start a
   `--readonly` run** (SKILL.md step 3) + hook hint. Re-test PASS.
4. Resume could not detect "completed without evidence" → `Unevidenced completions` line added + unit test.
6. Abandoned read-only runs could block a project indefinitely → hooks ignore runs with no update for ABE_STALE_HOURS (default 12) + unit test.
5. Router regexes missed plural "modules" and suppressed the RO hint for design prompts containing "change" → fixed + tests.

## 6b. Real-world observation
After installation, a separate Claude Code session in the user's Wonder Maths backend started an ABE **read-only audit run (Mode B)**
on its own (state dir `wonder-maths-be-99e2748d`, created 09:08:50). State is stored outside that repository. This session did not
touch it. It is evidence of automatic activation on a real project.

## 7. Manual verification (fresh VS Code session)
1. Open a **new** Claude Code tab in VS Code in any repo and ask "which subagent types can you use?" → the 13 ABE agents are listed. (The `/agents` wizard is removed in this version and only prints a notice.)
2. Ask: "Explain what <some function> does" → answer directly, no subagents.
3. Ask: "Perform a read-only security audit of this repo" → the orchestrate skill loads, `orch.mjs init --readonly`
   runs, specialists are dispatched, no files change. Afterwards: `node ~/.claude/skills/orchestrate/scripts/orch.mjs runs`.
4. `/orchestrate status` works. `/context` shows the ABE CLAUDE.md block as small memory overhead.

## 8. Not verified / limitations
Agent Teams (experimental, intentionally disabled). Worktree isolation not runtime-tested (documented native feature).
Bash-based writes not intercepted. Benchmarks comparing arms not run (needs authorization, see BENCHMARK_PLAN.md).
No token-saving claim is made.

## 9. Measured pilot comparison (n = 1 per arm: indicative only, not statistically meaningful)
Direct arm = `ABE_HOOKS=0` + "Do all the work yourself without subagents.". Adaptive arm = plain prompt. Same fixture, model and acceptance checks.
Cost = `result.total_cost_usd` (API-price equivalent, includes subagents). Time = `duration_ms`.

| Objective | Arm | Observed mode | Acceptance | Cost | Time | Main-session tokens (out / cache-read) |
|---|---|---|---|---|---|---|
| Security + requirements audit (small fixture) | adaptive | B: 2 parallel RO specialists + read-only run | 6/6 | $0.90 | 91 s | n/a |
| same | direct | A | defects found, no specialists (by design) | $0.39 | 139 s | n/a |
| Cross-module R5–R7 (large fixture, 6 modules) | adaptive | B (skill auto-loaded, self-implemented + independent auditor review) | PASS, 35 tests | $1.12 | 268 s | 14.1k / 658k |
| same | direct | A | PASS, 28 tests | $0.63 | 83 s | 10.9k / 183k |

Reading: delegation **bought speed** on the parallelizable audit (−35 % wall time, +130 % cost). On the sequential
cross-module change, the independent review **cost 1.8× and 3.2× time** for 7 extra tests and no defect fixes. On this
fixture, ABE does **not** show a token saving. Its value here is parallel speed, independent verification and enforced
read-only safety, and these come at a measured token premium. Tuning candidate (not applied without more data): in
`balanced`, trigger independent review only for high-risk changes. The full matrix (BENCHMARK_PLAN.md) would settle it.
Unforced spontaneous Mode C was not observed even on the 6-module fixture: the router chose B. Mode C/D mechanics are
verified via the explicit `schedule` and `nested` scenarios.

Unit-suite reliability update: +30 runs under 6-way parallel load, all passed. Total 1 unexplained failure in 56 runs.

## 10. Follow-up round (after tuning and fixes)
| Item | Evidence | Result |
|---|---|---|
| Hook stdin read switched from `readFileSync(0)` (known unreliable on Windows pipes, where a failure fails open) to a streamed read with a 3 s cap | +30 suite runs after the fix: **0 failures**. Overall 1/86 runs, 0/30 since the fix | probable root cause of the earlier flake removed (not proven) |
| **Token optimization applied:** balanced profile now uses an independent review for high-risk changes only (medium → self-review checklist) | cross-module R5–R7 re-measured: **$1.12 → $0.75 (−33 %), 268 s → 95 s (−65 %)**, acceptance still PASS. Direct arm $0.63 / 83 s | measured improvement (n = 1). ABE still ≈ 19 % above direct on this sequential task |
| New-session agent discovery with the **VS Code extension's own binary** (2.1.353, `resources/native-binary/claude.exe`), headless | `context-scout` dispatched by type in a fresh session, no "not found" | PASS |
| Audits always load the skill (CLAUDE.md + hook hint) | production-readiness audit on a 12-module fixture: skill loaded, **spontaneously routed to Mode C** (`init --mode C --readonly`), measured ~200 LOC, **de-escalated C→A** (logged `mode_change`), runtime-reproduced findings, acceptance report, run closed. $0.60 / 48 s | spontaneous routing + progressive de-escalation observed |

Still unobserved: Mode C/D *execution* that the router picks itself on a genuinely large codebase (the de-escalation above is correct for
200 LOC). Synthetic fixtures cannot stand in for this. The first real large-repo audit will be the evidence. Inspect it with `orch.mjs runs`.

## 11. Real repository + replicated benchmark
**Real multi-service backend** (public `spring-petclinic-microservices`, shallow-cloned into a disposable dir, so none of
the user's projects), plain prompt "Audit this backend for production readiness…", nothing forced:
skill auto-loaded → `init --mode C --readonly` → task graph T1–T3 → **three read-only specialists dispatched concurrently**
(security-specialist, auditor ×2, partitioned by area. Hook-measured overlap 09:35:49–09:37:50) → results recorded →
acceptance report → run closed. 0 files changed. It honestly reported that Java builds/tests were not executed (not
permitted in the harness). Cost $4.66. **Router-chosen multi-agent Mode C execution: observed.**

**Replicated benchmark** (cross-module R5–R7, 3 repetitions per arm, identical checks, all 6 PASS):
| Arm | Cost per run | Mean cost | Mean time |
|---|---|---|---|
| ABE adaptive (tuned) | 0.764 / 0.686 / 0.761 | **$0.737** | 111 s |
| Direct (hooks off, no subagents) | 0.694 / 0.663 / 0.660 | **$0.672** | 107 s |
All adaptive runs routed to Mode A after loading the skill. Measured ABE overhead on a sequential task: **+9.7 % cost,
+4 % time** (skill/policy reading). Before tuning: +78 % / +223 % (n = 1). Conclusion: on sequential work ABE has a small
measured overhead and gives no savings. On partitionable work (audits) it trades extra tokens for wall time and independent
verification. The full matrix (BENCHMARK_PLAN.md) remains the authoritative test.

## 12. Optimization attempt rejected by measurement + reliability update
A "fast exit" step 0 in SKILL.md (skip router reading for small sequential work) was measured on the same cross-module
objective, 3 runs: $0.927 / $0.975 / $0.747 (mean $0.883 vs $0.737 without it). No improvement → **reverted**.
Run-to-run variance (±15 %) is of the same order as the ABE overhead, which is why n ≥ 3 per arm is the minimum and the
full matrix is needed for firm conclusions.
Unit suite: +60 runs, 0 failures. Total **1 failure in 146 runs, 0 in the 90 runs since the stdin-read fix**.

## 13. Reduced benchmark matrix (user-authorized): 3 objectives × 2 arms × 3 reps = 18 runs, all fresh
Adaptive = installed ABE, plain prompt. Direct = `ABE_HOOKS=0` + "Do all the work yourself without subagents.". Same fixtures,
model and acceptance checks. Audit uses a neutral prompt (no request for specialists) to be fair to the direct arm.
Cost = `result.total_cost_usd` (API-price equivalent, includes subagents). Raw lines: `reports/bm-*.out`.

| Objective | Arm | n | Accepted | Cost per run ($) | Mean cost (sd) | Mean time | Agents/run | $ per accepted |
|---|---|---|---|---|---|---|---|---|
| auditn | adaptive | 3 | 3/3 | 0.53 / 0.53 / 0.46 | 0.507 (0.033) | 59 s | 0.0 | 0.507 |
| auditn | direct | 3 | 3/3 | 0.50 / 0.56 / 0.47 | 0.510 (0.035) | 60 s | 0.0 | 0.510 |
| crossmodule | adaptive | 3 | 3/3 | 0.74 / 1.19 / 0.68 | 0.870 (0.226) | 128 s | 0.3 | 0.870 |
| crossmodule | direct | 3 | 3/3 | 0.82 / 0.77 / 0.64 | 0.747 (0.075) | 109 s | 0.0 | 0.747 |
| fix | adaptive | 3 | 3/3 | 0.33 / 0.37 / 0.36 | 0.351 (0.016) | 33 s | 0.0 | 0.351 |
| fix | direct | 3 | 3/3 | 0.36 / 0.41 / 0.37 | 0.380 (0.023) | 34 s | 0.0 | 0.380 |

**Findings (n = 3, so directional):**
- **All 18/18 runs accepted.** ABE did not lower quality on any objective.
- **Bug fix:** ABE was 8 % cheaper ($0.351 vs $0.380), same time. The difference is about 1.3 sd, so a weak signal.
- **Audit (small fixture, neutral prompt):** identical cost and time. The router correctly kept the 6-file audit direct.
- **Cross-module:** ABE mean +16 %, entirely from one run that added an independent review ($1.19). The other two ran
  $0.74 / $0.68 vs direct $0.64–0.82 (median 0.74 vs 0.77). The variance driver is the optional review decision.
- **Overall:** at small/medium scale ABE costs about the same as direct work: −8 %, ±0 %, and +16 % driven by one outlier.
  Savings are **not** demonstrated. Large measured benefits appear only where work is partitionable (§11: real repo,
  3 concurrent specialists). That case has no direct-arm comparison yet.
- Harness defect found and fixed: report filenames collided when two arms started in the same second (now unique per repo dir).

## 14. VS Code agent discovery: update
The user reported that `/agents` showed no ABE agents. A fresh session started with the extension's own binary listed all 13,
and the already-running VS Code session received the 13 agent types later in the session (system notice "New agent types are now
available"). Conclusion: agents load at session start or on a later config refresh, not immediately after install. Remedy: reload
the VS Code window (Developer: Reload Window) and open a new Claude Code tab.

User check result: in the user's VS Code, `/agents` prints "The /agents wizard has been removed …". So the empty screen was the removed command, not missing agents. Agent availability in VS Code is evidenced by the in-session notice listing all 13 types and the extension-binary fresh session (§10). CAPABILITIES updated.

## 15. V1.1 upgrade validation (2026-12-23)

No benchmark campaign was run. Evidence is unit/integration tests plus four cheap runtime probes (haiku).

**Tests** (`node --test tests/orch.test.mjs tests/v11.test.mjs`): 22/22 pass (20/20 on 3 consecutive runs before the 2 tests added in the addendum). V1 suite: 8 tests,
unchanged except for pinning a session id and a temp perf dir. V1.1 suite: 12 tests covering:
- Session isolation, shared runs, V1 `ACTIVE.json` compatibility and fail-safe for payloads without a session id.
- Real `git worktree` mapping (read-only and scopes inside a worktree, overlap only with worktree isolation).
- Shell guard: 14 deny and 12 allow cases, plus the `ABE_ENFORCE=0` escape hatch.
- Markers: creation, clearing and self-heal.
- Perf config: precedence, invalid values, run snapshot isolation, admin commands creating no run or ACTIVE pointer.
- Telemetry on/off: tokens deduplicated per message id; lifecycle and enforcement unaffected when off.
- SessionEnd summaries on/off.
- Evaluator: determinism, incremental skip, automatic at close, history kept after `perf off`, manual report while
  off, and no network/spawn code in perf.mjs.
- `advise` chain→B, independent→C, two workstreams→D with coordinators.
- `exec --heavy` slot cap, release, dead-holder reclaim and exit-code propagation.
- Evaluator admin prompts routed to the CLI.

**Install**: test-gated (`&&`). Backup `~/.claude/backups/abe-20261223T132402`. `--verify` OK.
- Disposable-target check: a pre-existing user hook and settings key were preserved, reinstall was idempotent, and
  uninstall restored the original settings and CLAUDE.md.
- Existing Wonder Maths state: byte-identical to a pre-install copy (`diff -r`). Its last run had been closed as
  COMPLETED by the user at 13:21Z, before install.

**Runtime probes (measured)**
| Probe | Result |
|---|---|
| Exec-form `cmd.exe` hooks in `claude -p` | fire. Stdin reaches node intact. Quoted-path args do NOT work (cmd mis-parses escaped quotes), so args are passed unquoted and space-containing paths fall back to plain node |
| Subagent session identity (haiku Agent, this session) | subagent Bash `CLAUDE_CODE_SESSION_ID` = parent id. Its Write was denied by the parent-owned run ("no RUNNING task … general-purpose"). `agent_start`, `write_check`, `agent_stop` and `agent_metrics` (output 580, 3 API messages, 3840 ms) were logged |
| Read-only run in a fresh headless session (real installed settings, shared run) | `echo hi > notes.txt` denied (`shell:redirects output into notes.txt`), Write denied (`readonly`), no files created. SessionEnd appended a session summary |
| Evaluator on real history (7 runs) | first ingest 7 evaluated in 0.157 s wall, second ingest 0 evaluated / 7 skipped. Perf dir 45 KB. Zero model calls |

**Hook overhead** (installed commands, 15-call means, spawn from Node; V1 used `node` via bash for all hooks ≈ 141 ms)
| Hook | No active run | Run active |
|---|---|---|
| PreToolUse Edit/Write (cmd gate) | 19.7 ms | 111.6 ms |
| PreToolUse Bash/PowerShell (read-only gate) | 19.6 ms | ≈ 20 ms unless a read-only run is active |
| SubagentStart/Stop (cmd gate) | 22–23 ms | 113–115 ms |
| UserPromptSubmit / SessionStart / SessionEnd (node) | ≈ 141–145 ms | same |

So V1.1 adds one hook on every Bash/PowerShell call (≈ 20 ms when no read-only run is active) and one SessionEnd
hook. It removes ≈ 120 ms from every Edit/Write and subagent event while idle. These are local process timings. The
effect on whole sessions was not benchmarked.

**Not verified / limitations**
- Non-Windows: the `test -f` gate command was exercised in Git Bash (addendum), not on a Linux/macOS host.
- AI advisor (`evaluator analyze`): `advisor-pack` is tested. The model analysis itself was not run, because the spec
  requires an explicit user request.
- The shell guard is pattern-based (best effort).
- `agent_metrics` tokens are transcript usage. They do not match the Agent tool's notification total (which counts
  differently) and are not billing data.
- No token savings are claimed for V1.1.

### 15a. Addendum: gaps closed
- **Detailed mode test:**
  - Under a detailed run snapshot, `agent_start` carries `free_ram_gb`, `agent_metrics` carries per-tool counts, and
    the session summary carries `tools` and `transcript_bytes`.
  - A passive run omits them.
- **POSIX gate test:** the installer's `test -f "<marker>" && node … ; exit 0` form, run in Git Bash, does not start
  the hook without the marker, starts it with the marker, and always exits 0.
- **Live interactive session (this VS Code session, settings hot-loaded after install):** with a shared read-only run
  in this project, `echo live > live-probe.txt` was blocked by the new `PreToolUse:Bash` hook and a Write was
  blocked by the read-only rule. No file was created. After close, the markers were removed.

### 15b. V1.1 acceptance criteria → evidence
| Criterion (V1.1 goal / §19) | Evidence |
|---|---|
| Session/run isolation | tests: isolation, shared, V1 compat. Runtime: subagent session id = parent |
| Audit write protection | tests: shell guard 14 deny / 12 allow. Runtime: headless + live session denials |
| Worktree isolation | test with real `git worktree` (RO + scopes inside the worktree, overlap only when isolated) |
| Automatic hierarchical routing | `advise` test (B/C/D + coordinators). The model still decides (documented) |
| Resource governance | `exec --heavy` test (cap, release, dead-holder reclaim) |
| Hook efficiency | measured: 19.7–23 ms idle vs ≈ 141 ms V1 |
| Telemetry / evaluator / advisor separation, no permanent agents | DESIGN §5a. perf.mjs has no network/spawn code (test) |
| Independent controls (telemetry, evaluation, detailed, AI) | config tests: `telemetry off`, `on/off`, `mode detailed`, `analyze` explicit only |
| Disabling evaluation/monitoring keeps state, security, scheduling, gates | telemetry test: disabled mode still logs lifecycle and still denies |
| Modes disabled / passive (default) / automatic / detailed | perf config + detailed tests |
| Skill, natural-language and CLI controls; admin creates no run | SKILL.md argument handling, prompt-routing test, no-run assertion |
| Global / project / session / run precedence; no effect on active runs | precedence + run-snapshot tests |
| Evaluation at run end or interval, not per tool call; skip unchanged | close auto-eval test, incremental ingest (test + real history), `sessions:N` path |
| Results local, out of model context | close prints a path only. Reports in `perf/` |
| History kept when disabled; re-enabling works | test: `perf off` keeps runs; manual report while off |
| Deterministic evaluation, no model calls | determinism test. Real history: 0.157 s, 0 tokens |
| AI analysis gets summaries, never automatic, never edits policy | `advisor-pack` (summary + 10 lines). SKILL.md rule. Not auto-invoked anywhere |
| Existing functionality and config preserved | V1 suite 8/8. Disposable-target merge/uninstall check. Wonder Maths state byte-identical |
| Documented controls, defaults, limitations, measured overhead | INSTALL usage + troubleshooting, DESIGN §5a, this section |

**Deliberate deviation:** `WorktreeCreate`/`WorktreeRemove` hooks are not registered, because a WorktreeCreate hook
replaces Claude Code's own worktree creation. Worktree governance is done by path mapping in the PreToolUse hook
(tested).

**Wonder Maths:** the run that was active before the upgrade had been closed as COMPLETED by the user (13:21Z) before
install, so "active run unaffected" could only be checked as state byte-identity. Live enforcement of an unowned
(V1-format) run is covered by the shared/V1-compat test.

### 15c. Mode D runtime probes under V1.1 (haiku, this session, session-owned runs)
- **Probe 1** (read-only, coordinator → 2 specialists):
  - The coordinator dispatched two parallel subagents. The hooks measured max concurrency 3 and logged
    `agent_metrics` for all 4 stops. A nested (depth-2) agent's `CLAUDE_CODE_SESSION_ID` equals the root session id.
  - **Defect found:** the haiku coordinator used `fork` instead of the named specialist type. Hooks recorded
    `agent_type: fork`, which has no write scope and no specialist tools.
  - **Fix:** `coordinator.md` now requires `subagent_type` = the task's ABE agent type and forbids `fork`/generic types.
    It takes effect in new sessions, because agent definitions load at session start.
- **Probe 2** (writable Mode D, the same rule stated in the package):
  - The coordinator dispatched `backend-engineer` and `context-scout` in parallel, and both types were recorded by
    the hooks.
  - Nested backend-engineer write inside its task scope `probe-d/**` was ALLOWED. Its write to `probe-e/out.txt` was
    DENIED (`out-of-scope`, logged). The probe file was removed afterwards.

**Still not verified (need user action):**
- Linux/macOS host run: Docker Desktop started but its engine exited, and no other Linux environment is available.
- The `evaluator analyze` AI step: the spec allows it only on explicit user invocation.
- **Probe 3** (fresh headless `claude -p` session with the reinstalled `coordinator.md`; the prompt does not restate
  the rule):
  - The coordinator dispatched `backend-engineer` and `context-scout`, and the hooks recorded both types.
  - The in-scope write `src/b.js` succeeded with zero denials. The fork defect is fixed for fresh sessions.

### 15d. User-approved retries and the advisor run
- **Linux:** retried once, as the user chose. The `node:22-slim` image pulled, then the Docker engine crashed
  ("error waiting for container: unexpected EOF"; the docker-desktop WSL distro went back to Stopped). Docker Desktop
  processes started by this check were stopped afterwards. **Linux/macOS stays unverified (environment blocker).**
- **`evaluator analyze`:** run once on the user's explicit approval.
- **Two evaluator defects found while preparing the pack, both fixed and tested (23/23):**
  1. Wall clock ended at the queue's last update, while hook events land later. One run showed parallelism 28.84
     with 5 concurrent agents; it is now 1.92. The wall now ends at the later of the queue update and the last event.
     Regression test added.
  2. The incremental index ignored evaluator changes, so stale results were kept. Now `EVAL_VERSION` is part of the
     fingerprint, and all 13 runs were re-evaluated.
  3. Also, `advisor-pack` now always rebuilds the report (incremental) instead of reusing a stale `latest.json`.
- **Advisor output** (from summarized metrics only; no policy or config was changed):
  1. Probe runs distort the aggregates. All 3 Mode D runs are my 1-minute probes, so the rule "Mode D … B may be
     cheaper" is an artifact. Suggestion: exclude CANCELLED runs with 0 tasks or < 2 min from mode aggregates, or tag
     probe runs.
  2. The real Mode C runs (4 completed, about 30 min, 3 concurrent agents, parallelism 1.2–2.2, 0 rework) show that
     concurrency is reached only briefly. The critical path is mostly sequential, so `orch advise` at planning time
     may find more independent tasks. The evidence is modest: 4 runs.
  3. The subagent output share of 0.62 comes from only 2 session summaries. Re-check after ≥ 10 sessions before
     drawing conclusions.
  4. Token metrics exist only for runs since V1.1, so the modes cannot yet be compared on tokens. No cost claims.
  5. `fork×2` in agent types is the coordinator defect fixed in §15c. Suggestion: a deterministic observation rule
     that flags `fork`/`general-purpose` agent types inside runs.

### 15e. Platform scope (user decision, 2026-12-23)
The user chose to accept V1.1 as **validated on Windows only** and declined installing a WSL distro. Linux/macOS are
untested. The POSIX gate form (`test -f … && node …; exit 0`) is covered only by the Git Bash test. On those platforms,
reinstall with `ABE_HOOK_GATING=0` to fall back to the plain V1 hook form if the gated form misbehaves.

## 16. V1.2 focused validation (2026-12-31, Windows 11, Node 22.19, Claude Code 2.1.357)

No benchmark campaign. Deterministic local tests with disposable repos/fixtures, plus one minimal live probe.

### 16a. Automated tests: 42/42 (orch 8 + v11 15 + v12 19)

| Suite | Tests | Result |
|---|---|---|
| tests/orch.test.mjs (V1.0) | 8 | PASS, unchanged |
| tests/v11.test.mjs (V1.1) | 15 | PASS, unchanged (no V1.1 test modified) |
| tests/v12.test.mjs (new) | 18 | PASS |

V1.2 tests: registry (28 = 10/8/7/3, one valid definition each, RO ⇔ no Edit/Write, only the coordinator holds Agent, alias) ·
footprint bound · 13 routing fixtures + admin + long-brief regression · detection-aware routing · prompt hook hints · detect
on a disposable React/Vite/Tailwind fixture (framework, tokens, design ref, contract, tooling, cache + invalidation) ·
task metadata, read-only capability, generic-agent rejection, `agent_mismatch` telemetry · cross-repo authorization
(3 repos, linked entries, scoped per repo, unauthorized repo denied, release on close) · worktree isolation verified at
write time + `worktrees` safety · marker self-heal + stale-run re-arm · shell guard V1.2 (13 deny, 8 allow) · classification
+ weighted slots · advise warnings · context-map freshness · evaluator V1.2 metrics, filtered reports, legacy run ·
`orch shot` · `orch browse` · staged install / verify / idempotent reinstall / uninstall with user-owned name clash · `--restore`.

Defects found and fixed during validation: (1) V1.1 misrouted long briefs that mention the evaluator as admin commands
(observed live on this upgrade's own prompt). (2) `orch` from a linked repo resolved the run dir against the wrong project.
(3) Installer backup folders collided within the same second, so a later run overwrote an earlier backup (pre-existing since V1.0).

### 16b. Runtime observations

| Scenario | Evidence | Result |
|---|---|---|
| Fresh headless session discovers new definitions (haiku main, `claude -p`, disposable repo) | lists accessibility-specialist, api-contract-specialist, fullstack-integration-specialist, backend-architect; spawned `ui-implementation-engineer` → "READY". CLI cost $0.0085, 2 turns | VERIFIED-RUNTIME |
| Updated skill description picked up by this VS Code session after install | skill listing refreshed with the 1.2 description | VERIFIED-RUNTIME |
| Headless visual evidence without installs (`orch shot`, Chrome) | 375 px and 1280 px screenshots, post-script DOM ("Loading…" → "3 orders") | VERIFIED-VISUAL |
| Evaluator on real history (live state) | 69 V1.0/V1.1 runs re-evaluated with EVAL_VERSION 3, no errors. New observations: 3 generic-agent starts, 2 duplicate assignments | VERIFIED-RUNTIME |
| Prompt-hook latency (UserPromptSubmit, complex prompt, 20 runs each, same V1.2 lib) | V1.1 hook logic median 86.6 ms (p90 88.5) vs V1.2 median 100.4 ms (p90 105.8): +~14 ms per prompt for route() + cached detect. Enforcement hooks unchanged and still marker-gated | MEASURED |
| Interactive browser automation without installs (`orch browse`, CDP over system Chrome) | form fixture at 375 px: type → click → assertText (invalid then valid email), assertVisible, console error captured, 2 failed requests captured, screenshot with text and input values masked (inspected). Failed assertion → exit 3 (test) | VERIFIED-BROWSER |
| Live full-stack multi-agent run (`claude -p /orchestrate`, haiku, 2 disposable git repos api + web) | the model chose Mode B and dispatched `api-engineer` (contract + orders + test) and then `ui-implementation-engineer` (badge in app.js + styles.css), contract first. API tests pass. 6 files changed in the 2 repos, no commits. $0.028. It skipped run state, which Mode B allowed for multi-repo work: SKILL.md now requires `init --repos` for any multi-repo write | VERIFIED-RUNTIME (model-driven) |
| Rendered check of that run's frontend (`orch browse`) | both badges present and visible, computed background rgb(254,243,199), 0 console errors / exceptions / failed requests, 375 px screenshot inspected. Found a fixture defect: no viewport meta, so text is tiny on mobile | VERIFIED-BROWSER |
| Live hook enforcement with a real specialist (`claude -p`, haiku, shared run with `--repos api,web`, F1 RUNNING as ui-implementation-engineer) | in-scope Edit web/styles.css applied. Write web/notes.txt denied (out of scope). Write api/notes.txt denied (outside F1's scope). Write to the unauthorized repo other/notes.txt denied ("not an authorized repository"). Logged as 3 `write_check` deny events plus `agent_start/stop/metrics` with pool=frontend. $0.011 (+$0.013 for a first attempt where the subagent's Edit anchors failed tool validation before hooks ran) | VERIFIED-RUNTIME (deterministic hook) |
| Model-driven Mode C cross-repo run after the SKILL.md fix (`claude -p /orchestrate`, haiku, fresh api + web repos) | the model ran `init --mode C --domain fullstack --repos` and created 6 tasks with repo/writes/agent. `advise` → C. Dispatch: api-contract-specialist (T1, contract) first, then api-engineer, backend-qa-engineer, frontend-logic-engineer and ui-implementation-engineer in parallel. The orchestrator ran T6 (verification) itself with `orch shot`, and the log notes that no specialist was dispatched for it. `accept` + `close` COMPLETED. Evaluator (perf report, no model calls): cross_repo, pools cross 1 / backend 2 / frontend 2, critical path 45.9 s, cross-domain wait 18.4 s, 0 generic starts, 0 mismatches, first-pass 6/6. Independent re-check: api tests 2/2, `orch browse` assertions pass with 0 console/exception/network errors, no commits. $0.115, 12 turns | VERIFIED-RUNTIME (model-driven) |
| Figma design-to-code end to end | connector authenticated (whoami: Pro team, Full seat). Reading needs a design file URL from the user, and creating a file would write into the user's team without authorization | BLOCKED (needs user file) |

### 16c. Installation and preservation

Staged installs into temp targets (manual + tests) → live `node install.mjs` → `--verify` OK (28 specialists, 1.2.0).
Live checks: settings.json SHA-1 identical before and after (`bc1324c1…`): keys and hook entries unchanged, no duplicates ·
CLAUDE.md unchanged outside the ABE block · 46 session summaries and 78 run directories intact · evaluator config untouched
(defaults, passive) · unrelated `skills/synced` untouched · no active runs were present. Live copy byte-identical to `src/`.
Rollback: `--restore` tested on staged targets. A live `--restore <V1.1 backup> --dry-run` resolves 13 agents restored and
15 removed, and writes nothing. `--uninstall` is tested on a staged target.

### 16d. Always-loaded footprint (measured characters)

| Item | V1.1 | V1.2 |
|---|---|---|
| Agent descriptions (in the Agent tool listing) | 3,385 (13) | 5,195 (28) |
| Skill description | 742 | 688 |
| CLAUDE.md ABE block | 2,220 | 2,649 |
| Total | 6,347 | 8,532 (+2,185 chars, roughly +550 tokens per session, an estimate at ~4 chars/token) |

Skill modules load on demand. A backend objective reads the same modules as in V1.1 plus nothing from the frontend files.
Prompt-hook hints add one line only for non-trivial prompts. No token-saving claim is made for V1.2.

### 16e. Enforcement classification

| Class | Items |
|---|---|
| Native | agent definitions and tool lists (RO specialists cannot edit), model aliases, worktree isolation of the Agent tool |
| Deterministic enforcement (hooks / orch) | read-only runs, per-agent-type write scopes, authorized repos for subagents, write-time worktree check, read-only capability ⇒ no writes, generic-agent rejection in `set`, attempt limits, state validity, contract/dup/generic warnings (advise), weighted heavy slots (only via `orch exec`), marker self-heal |
| Pattern-based (best effort) | read-only shell guard, command classification |
| Heuristic recommendations | `route` (domain/mode/specialists/gates/strategies), `advise` mode/coordinators, evaluator observations |
| Model-driven policies | routing decision, specialist choice, gates, strategies, context packages, dispatch itself |
| Verified runtime | 16b rows marked VERIFIED |
| Unverified / unsupported | interactive browser automation on this machine, Figma bridge end-to-end, live full-stack multi-agent run, per-screenshot token cost (not measurable), dynamic in-flight model switching (unsupported) |

## 17. V1.2.1 identity and authorization hardening (2026-12-31, Windows 11, Node 22.19, Claude Code 2.1.357)

### 17a. Native capability investigation (payload capture, session-only `--settings`, user settings untouched)
Two parallel `ui-implementation-engineer` subagents (haiku, $0.0126). Observed: each subagent tool call carries a distinct
`agent_id` + `agent_type`; the parent's Agent PreToolUse carries `tool_use_id`; `<session>/subagents/agent-<id>.meta.json`
holds `toolUseId` (equal to it) and `spawnDepth`; SubagentStart/Stop carry `agent_id`; background Agent PostToolUse returns
`agentId` + prompt. Not available: the dispatch prompt or tool_use_id in SubagentStart. Conclusion: instance → dispatch → task
binding is derivable from native data without guessing; the meta file location is undocumented (fallbacks below).

### 17b. Automated tests: 57/57 (orch 8 + v11 15 + v12 19 + v121 15)
v121 covers: two concurrent same-type instances (own scope allowed, the other's denied) · legacy payloads without agent_id and
untagged parallel dispatches (ambiguous → denied) and the unique case (allowed, not over-restricted) · read-only and writable
instances of one type · nested coordinator → specialist (parent + depth; parent recorded at stop) · retry (stale attempt),
reassignment, completion, stop · worktree isolation per instance · historical runs (no identity/approval files, tasks without
attempts, corrupt lines) + evaluator · master in authorized repos, unauthorized repo blocked with one request, user approval,
repeated writes without new prompts, approved-scope limit, revoke · denial, missing approval, 6 non-approval prompt variants
incl. system notification text · self-authorization (no approve command, Edit/shell writes to APPROVALS/IDENTITY denied,
frozen details after a decision) · specialists denied without requests, orchestrator-only vs specialist approvals · Windows
junction aliases + worktree of an unauthorized repo (one request) · expiry at close, a new objective starts clean, single-repo
runs, ordinary sessions without a run produce no hook output. Changed V1.2 expectations: master write to an unauthorized repo
(now approval), 8 ABE hook entries (was 7), version strings.

### 17c. Live probes (haiku `claude -p`, disposable git repos, total $0.094 incl. 17a)

| Probe | Evidence | Result |
|---|---|---|
| Two real same-type instances in parallel (F1 `src/a/**`, F2 `src/b/**`) | both bound `native-meta`; own writes created; cross writes denied ("outside the write scope of your task F1=[src/a/**]"); both `ended` at stop. Under V1.2 type-level grants both cross writes would have been allowed. $0.013 | VERIFIED (deterministic hook, native ids) |
| Nested coordinator → backend-engineer | child bound `native-meta`, parent = coordinator agent_id, depth 2; in-scope write created, out-of-scope denied; the coordinator has no Write tool (native). $0.016 | VERIFIED |
| Master writes to an unauthorized repo | blocked; request `ABE-R1-8abm` created; master described it (`orch repo request`) and presented it; non-interactive session ended blocked, repo unchanged. $0.009 | VERIFIED |
| User approval (`--resume`, prompt line `approve ABE-R1-8abm`) | decision recorded `source: user-prompt`; ABE no longer denied. Claude Code then required its own folder permission (no `--add-dir`); after the user granted it, the write succeeded inside the approved scope. Only one ABE deny in the log. $0.024 | VERIFIED (ABE + native layered) |
| User denial (`deny ABE-R2-8abm`) | decision recorded; model did not retry; installed hook re-checked with the live state: denied ("the user denied write access"); `yrepo` unchanged. $0.018 | VERIFIED |
| Approved-scope limit + expiry | live hook: write outside `NOTES.md` denied; close logged `approvals_expired ["ABE-R1-8abm"]` | VERIFIED |

### 17d. Hook overhead (25 spawns each, median ms, same state; node startup alone 58.4)
| Hook path | V1.2 | V1.2.1 |
|---|---|---|
| subagent Edit/Write check | 91.5 | 92.5 |
| main-session Edit/Write check | 90.5 | 91.2 |
| Agent dispatch record (new) | — | 90.9 per dispatch |
| Bash/PowerShell while a writable run is active | skipped by the marker gate | 88.5 per call |
Outside active runs every gate is unchanged (cmd.exe marker check, no Node start). No model calls were added anywhere.

### 17e. Enforcement classification (V1.2.1 changes)
- **Native:** agent ids and dispatch tool_use_ids, the meta file, tool lists (coordinator has no Write), Claude Code's permission prompts.
- **Deterministic (hooks + orch, verified):** instance binding and denial on ambiguity, per-attempt expiry, repository requests,
  approval only from a user-prompt line, scope limits, expiry at close, protected state files.
- **Heuristic:** shell write detection into unauthorized repos and against state files (path tokens).
- **Model-driven:** including `ABE-TASK` in dispatch prompts (fallback is safe), presenting requests to the user, replanning after denial.
