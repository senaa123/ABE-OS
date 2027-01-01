# Workflow: Documentation
Authorization: documentation files only.
1. Audience + doc type (API reference, architecture overview, runbook, onboarding guide, report).
2. Discover the **current implementation** (source of truth for "what is"): routes/controllers, schemas, config. Requirements docs for "why". Treat old docs as leads, never as evidence of current behaviour.
3. `context-scout` for large codebases. `documentation-specialist` writes (parallel per area for large doc sets).
4. Validate: every endpoint/parameter/example checked against code. Runnable examples executed where feasible.
5. Place docs per project convention. Update the docs index if the project has one. Note discrepancies found between old docs and code.
