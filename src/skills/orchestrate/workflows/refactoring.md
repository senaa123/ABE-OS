# Workflow: Refactoring
Authorization: behaviour-preserving changes in the named scope. No redesign beyond the request.
1. Invariants: public APIs, contracts, observable behaviour, performance characteristics that must not change.
2. Safety net: existing tests covering the scope. Add characterization tests first if coverage is thin (qa-engineer).
3. Dependency map of the code to move/change (callers, reflection/DI, config references).
4. Small steps, each compiling and passing tests. Parallel only for disjoint modules.
5. Verify: same tests pass before/after, diff reviewed for accidental behaviour change (fresh auditor in review mode for large refactors).
