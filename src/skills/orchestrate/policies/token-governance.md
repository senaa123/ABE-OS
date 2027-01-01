# Token & Context Governance

Optimize **total tokens per successfully completed objective**, not agent count.

| Mechanism | Rule |
|---|---|
| Lazy activation | No agents, run state, or workflow files until the router says the mode needs them. |
| Progressive disclosure | Global CLAUDE.md stays small. Read only the skill modules for the chosen mode and workflow(s). |
| Shared discovery | One discovery pass (you or one `context-scout`). Distribute the context map **path**, not its content per agent. |
| Partitioning | Each agent gets its slice only. No "read the whole repo". No forwarding of parent conversation. |
| Granularity | Split a task if it has > 1 independent write scope or needs > ~15 files read. Merge tasks that would each be < ~5 min sequential work for the same files. |
| Context growth | When your context is large (see `/context`), checkpoint (`orch.mjs status` is the durable record), push detail-heavy remaining work to agents, and let compaction happen. Run state survives compaction. |
| Reuse | Continue a live agent (SendMessage) when its context is relevant and not bloated. Otherwise start fresh. Reviewers are always fresh. |
| Duplicate prevention | Check `orch.mjs status` findings before assigning research. Identical parallel investigations only when deliberately competing hypotheses. |
| Verification | Focused tests for changed units first. Full suite once at integration, not per task. |
| Management | No status-only messages. One synthesis at the end. Do not re-summarize handoffs already recorded in state. |

## Model / effort routing (aliases, never pinned versions)

Specialist choice and model choice are separate decisions. Definitions set defaults: `haiku` for context-scout. `sonnet` for
researcher, documentation, infrastructure and the QA types (system, backend, frontend). `inherit` (the user's model) for
architects, security, investigator, auditor, coordinator and implementers (backend, API, domain, persistence, database, UI,
frontend logic, integration, contract, performance). Per dispatch, the Agent tool `model` parameter may downshift simple
extraction or routine edits, or upshift after a failed attempt, a hard root cause or a high-risk decision. That choice is made at
**dispatch time** only. A running agent's model does not change. Deterministic work (metrics, graph checks, detection,
aggregation) runs in `orch` scripts, not in a model. Profiles: economy downshifts routine work. Performance keeps defaults.
Override per dispatch with the Agent tool `model` parameter when a task is clearly easier/harder than its default.
User-selected models and explicit instructions always win. `CLAUDE_CODE_SUBAGENT_MODEL(_FORCE)` also overrides.

## Frontend-specific economy

One design-system/token discovery per run, shared by reference. Reuse component references instead of re-reading
components. Images and design frames only for agents that need visual context, and only the relevant frames. Capture
screenshots only for changed screens and agreed viewports. Browser verification returns a compact verdict (criterion,
level, viewport, evidence path), not logs. Distribute only the contract slice a task consumes. One production build at
integration, not per task.

## Handoff format (every specialist returns exactly this, ≤ ~40 lines)

```
TASK: <id>   STATUS: COMPLETED | PARTIAL | BLOCKED | FAILED
FINDINGS: bullets with file:line evidence; mark CONFIRMED / SUSPECTED
CHANGED FILES: path (+/- summary)   (or: none, read-only)
DECISIONS: …
VERIFICATION: command → result (PASS/FAIL/SKIPPED + reason)
RISKS / LIMITATIONS: …
BLOCKERS: …
NEXT: recommended next action
```
No transcripts, no full file contents, no restating the task.

## Review packages

Give reviewers: requirements + acceptance criteria, relevant architecture/decisions, changed files list, `git diff`
command to run (not the pasted diff when large), test evidence, risk areas, known limitations. They must read the
source themselves.

## Measurement integrity

Context-window occupancy (`/context`, statusline `context_window.used_percentage`) ≠ cumulative tokens ≠ cost ≠
subscription allowance. Measured sources: `/usage` (session tokens/cost), statusline JSON (`cost.*`,
`context_window.total_*`, `rate_limits.*` for subscribers), Agent tool completion usage (`subagent_tokens`,
`duration_ms` when shown), OpenTelemetry (`claude_code.token.usage`) if the user enables it.
Never claim savings without a measured comparison (see the benchmark plan).
