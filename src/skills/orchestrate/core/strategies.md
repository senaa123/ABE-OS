# Adaptive Execution Strategies

The mode (A–D) says how much orchestration; the strategy says how work flows. Combine strategies per objective and
change them as the graph evolves. None is a mandatory sequence. Keep dispatching newly READY work whenever
dependencies and resources allow.

| Strategy | Use when | Shape |
|---|---|---|
| direct | Mode A | you do it, focused verification |
| parallel-discovery | ≥ 2 unfamiliar areas/repos | one scout per area/repo in one message, then one merged map |
| parallel-implementation | disjoint write scopes | independent slices dispatched together |
| dependency-driven | chains with real ordering | `orch ready` order: critical path, then unblocking count |
| contract-first | backend and frontend share an interface | contract task (api-contract-specialist) first. Consumers depend on it **or** work against an approved mock recorded with `orch decide` |
| incremental-integration | several slices meet at a boundary | integrate and verify each pair as soon as both sides are done, not at the end |
| independent-verification | high risk (auth, money, data, breaking contract) | fresh reviewer/security specialist, never the implementer |
| competing-hypotheses | uncertain root cause, one domain | one investigator per hypothesis, each tries to refute its own |
| collaborative-cross-domain-investigation | failure crosses the API boundary | first localize at the boundary (browser network log / API test / server log), then one investigator per side with a shared evidence file |
| iterative-ui-refinement | visual work with a render path | implement → render (screenshot at the agreed viewports) → compare with reference/spec → fix the largest gap. Stop at acceptance or 3 rounds |
| hierarchical-workstreams | Mode D | coordinators per workstream (coordination.md) |
| risk-based-regression | changes to existing behaviour | run the tests covering changed units and their direct consumers. Run the full suite once at integration |

Example (full-stack feature, not a fixed recipe): parallel discovery of both sides → contract-first task → backend
endpoint ∥ frontend page against the approved mock → incremental integration against the real endpoint → security and
functional verification in parallel → focused regression.

Bounded iteration: UI refinement ≤ 3 rounds and rework ≤ 3 attempts per task (`orch set` enforces attempts). Never loop
spawning agents for the same task.
