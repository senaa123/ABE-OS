# Benchmark Plan

Goal: measure whether ABE modes reduce **total tokens per accepted objective** and/or wall-clock time against plain
direct execution at **equal requirements and verification standards**. No efficiency claim is made until this has run.

## Harness (implemented)
`node bench/run-scenario.mjs <scenario> [--model <alias>] [--budget <usd>] [--keep]`
- Creates a fresh fixture repo (`fixtures/make-fixture.mjs`, planted ground truth: BUG-1, SEC-1, SEC-2, DOC-1, PERF-1).
- Runs headless `claude -p --output-format stream-json --include-hook-events` with a budget cap and auto-denied prompts.
- Records **observed** data only: Agent tool uses (type, nesting, background), skills, edits, shell commands, hook
  denials, git changes, tests after the run, ABE hook log, and the `result` message (`duration_ms`, `num_turns`,
  `usage` incl. cache tokens, `total_cost_usd`). Output: `reports/runs/<scenario>-<ts>.json`.

## Arms
| Arm | How it is forced |
|---|---|
| Direct | prompt suffix "Do the work yourself without subagents." + `ABE_HOOKS=0` |
| Focused | prompt suffix "Use at most the specialists you judge necessary, coordinated by you, no run state." |
| Adaptive (ABE default) | the plain prompt |
| Hierarchical | prompt suffix "Use Mode D with a coordinator." (only for audit/migration objectives) |

## Objectives (add to bench/scenarios.mjs with identical acceptance checks for all arms)
1. Small bug fix: BUG-1 (acceptance: fixed + regression test + suite passes).
2. Medium feature: ownership check with admin override (R2) + tests.
3. Cross-module: R2 + R3 (secret from env) + R4 (fast listing) together.
4. System audit: security + requirements (acceptance: SEC-1, SEC-2, BUG-1, DOC-1 reported, no source change).
5. Difficult investigation: inject an intermittent failure (randomized ordering) and ask for the root cause.
6. Migration: convert the in-memory store to an interface with two implementations + migration notes.

## Metrics
completion (all acceptance checks true) · wall time · `num_turns` · input/output/cache-read/cache-creation tokens ·
cost · specialist count (observed) · nested count · repeated discovery (same file Read by > 1 agent: derive from
transcripts if `--keep`) · defects found by the checks · rework (REWORK transitions in ABE log) · changed-file conflicts.

## Protocol
- ≥ 3 repetitions per arm × objective (LLM variance). Report median and spread. Same model alias and effort for all arms.
- Run sequentially or ≤ 3 in parallel (local RAM 16 GB, each session ≈ 200–400 MB).
- Cost guard: `--budget` per run. Full matrix ≈ 6 objectives × 4 arms × 3 reps = 72 runs. **Requires explicit
  user authorization** (estimated tens of USD at API prices, or a noticeable share of a subscription window).
- Compare **tokens per accepted objective** = total tokens / number of runs whose checks all passed.
