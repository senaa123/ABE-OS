# Failure Recovery, Escalation & Resumption

| Failure | Response |
|---|---|
| Agent returned FAILED/PARTIAL | Read its handoff. Diagnose: missing context? wrong scope? genuinely hard? Fix the cause (better package, split task, stronger model) before retry. `orch.mjs set T REWORK` records the attempt. |
| Same failure twice | Change strategy (different specialist, fresh context, decompose, competing hypothesis). Third failure → BLOCKED + escalate. |
| Tool/API error | Retry once if transient (network, rate limit). Otherwise treat as blocker for that task only. |
| Context exhaustion (agent hit maxTurns or truncated) | Resume it if native resume is available. Otherwise new agent with its partial handoff + narrower slice. |
| Build/test failure | Attribute to a task by changed files. Send to that task's REWORK. If pre-existing (fails on clean tree), record it and do not "fix" outside scope without asking. |
| Conflicting findings | Ask both sides for evidence, or dispatch an independent tie-break reviewer. Record the decision. |
| Ownership conflict (hook deny / `set RUNNING` rejected) | Serialize, re-scope, or use worktree isolation. Never widen scopes silently. |
| Dependency blocked | Mark BLOCKED with reason. Continue every unrelated READY task. |
| Insufficient local resources | Serialize heavy commands. Report if a required verification cannot run. |
| Integration conflict (both sides done, they do not fit) | Compare with the recorded contract (`orch status` decisions). The side that violates it goes to REWORK. If the contract itself was wrong, the contract task reworks first, then `orch decide` and re-dispatch consumers. Log `contract_incompatibility`. |
| Unexpected dependency discovered | Add the missing task and dependency (`orch add --deps`). Running tasks that need it go BLOCKED. Never let an agent widen its scope or touch an unauthorized repo to work around it. |
| Missing implementation result (agent ended without a handoff) | Check the tree for partial changes (`git status` in the task's repo/worktree), then REWORK with the partial state described, or READY if nothing changed. |
| Wrong agent type dispatched (`agent_mismatch`, rejected `set`) | Re-dispatch with the assigned `subagent_type`. Generic agents have no write scope in runs. |
| Capability unavailable | Use the documented fallback (e.g. flat coordination). Log `capability_fallback`. |

Escalate to the user only for: unresolved requirement/doc conflicts affecting correctness, authorization questions
(destructive ops, commits, deploys, scope expansion), or a genuine blocker. Bundle questions in one message.

## Resuming an interrupted objective

1. `orch.mjs resume`: prints objective, profile, mode, decisions, task table, unfinished tasks, and which completed
   tasks have files changed since their result (stale → re-verify).
2. Check `git status` against the run's recorded baseline. Do not assume earlier agents are alive. Native agent
   resumption (SendMessage to an old agent id) is only attempted if the session still lists it.
3. Tasks left RUNNING/ASSIGNED from a dead session: `orch.mjs set T READY --note "requeued after interruption"`
   after checking whether their partial changes exist in the tree.
4. Continue the scheduler loop. Never repeat COMPLETED+VERIFIED tasks whose files are unchanged.
Checkpoint recovery (this) ≠ native session resumption (`claude --resume`). Both can be combined.
