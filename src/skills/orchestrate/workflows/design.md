# Workflow: Architecture & Design
Authorization: produce recommendations/docs. **Do not implement** unless asked.
1. Requirements + quality attributes (scale, consistency, latency, security, operability).
2. Existing constraints: current architecture, contracts, data model, deployment, team conventions (from code, not just docs).
3. 2–3 alternatives. For each: description, fit with existing system, trade-offs, risks, migration cost.
4. Evaluate against requirements. `researcher` for unfamiliar technology facts (official docs). Optional independent `architect` critique for high-stakes designs.
5. Recommendation + decision record (ADR format if the project uses ADRs) + implementation outline (task graph sketch) + open questions.
