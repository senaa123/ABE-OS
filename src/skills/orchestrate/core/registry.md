# Specialist Registry (V1.2): 28 capability types in 4 pools

Machine-readable source: `core/registry.json` (`ORCH registry [--pool shared|backend|frontend|cross] [--id <agent>]`).
Each type is one native agent definition. The dispatch package selects the execution capability
(discover · design · implement · audit · investigate · review · validate · optimize · research · document) and the focus.
Pick the **narrowest** fitting type. Counts are available capabilities, not agents to start.

Access classes. **RO**: the definition has no Edit/Write tools, which is natively enforced. **RW / tests / docs / design /
contract / config**: Edit/Write tools are present. While an ABE run is ACTIVE, the hook limits subagent writes to the write
scope of a RUNNING task assigned to that agent type. The file class (tests only, docs only…) is instruction-governed.
An audit-capability task never gets a write scope: `orch add` rejects it. **dispatch**: only the coordinator holds `Agent`.

| Pool | Type | Access | Owns (boundary) |
|---|---|---|---|
| shared | context-scout | RO, haiku | one shared context map; starts from `orch detect` |
| shared | architect | RO | **system-wide** and cross-repo architecture, shared contracts, major decisions |
| shared | auditor | RO | audits, requirements compliance, independent review of changes |
| shared | investigator | RO | root cause, reproduction, competing hypotheses, cross-domain diagnosis |
| shared | security-specialist | RO | server and client security, sessions/cookies, CSRF/CORS, XSS, secrets |
| shared | researcher | RO, web | sourced facts on versions, libraries, compatibility |
| shared | qa-engineer | tests | **system** acceptance, e2e business flows, regression strategy |
| shared | infrastructure-engineer | config | Docker, CI/CD, env, deployment prep (never deploys) |
| shared | documentation-specialist | docs | docs, guides, runbooks, reports |
| shared | coordinator | dispatch | Mode D workstream (profile: backend, frontend, QA, audit, infra, cross-domain) |
| backend | backend-engineer | RW | general server-side change when no narrower type fits |
| backend | backend-architect | RO | **internal** backend structure, boundaries, consistency/transactions |
| backend | api-engineer | RW | **service-side** endpoints, DTOs, errors, versioning, idempotency |
| backend | domain-logic-specialist | RW | business rules, state machines, invariants (one authoritative place) |
| backend | database-specialist | RW / audit RO | **schema**, migrations, SQL, indexes, constraints |
| backend | data-persistence-engineer | RW | **ORM**, repositories, mapping, transactions, locking |
| backend | backend-qa-engineer | tests | backend unit/integration/API/contract/concurrency tests |
| backend | performance-engineer (alias backend-performance-engineer) | RW | backend latency, throughput, DB, memory, load |
| frontend | frontend-architect | RO | app structure, routing, state architecture, SSR/CSR, data fetching |
| frontend | ui-implementation-engineer | RW | pages, components, layout, styling, responsive, states, design fidelity |
| frontend | ui-ux-specialist | design | journeys, IA, hierarchy, usability, design specs and reviews (no app source) |
| frontend | frontend-logic-engineer | RW | client state, forms, validation, interactions (server stays authoritative) |
| frontend | frontend-qa-engineer | tests | component, interaction, responsive, visual, browser e2e tests |
| frontend | frontend-performance-engineer | RW | Web Vitals, bundles, re-renders, hydration, assets |
| frontend | accessibility-specialist | RO | WCAG-oriented audit; fixes go to UI engineers |
| cross | api-contract-specialist | contract | **contract governance**: schemas, compatibility, breaking changes, consumers |
| cross | api-integration-specialist | RW | **client-side consumption**: API clients, auth/session/CSRF, caching |
| cross | fullstack-integration-specialist | RW | cross-repo features, e2e data/auth flows, integration defects |

Overlap rules: architect (system) > backend-architect / frontend-architect (internal). api-contract-specialist decides the
contract, api-engineer implements the service side, api-integration-specialist consumes it. database-specialist (schema)
and data-persistence-engineer (application side) coordinate through handoffs. qa-engineer owns acceptance;
backend-/frontend-qa-engineer own domain test depth. ui-ux-specialist designs/reviews, ui-implementation-engineer builds.

## Agent-selection integrity

Dispatch the task's assigned `subagent_type`. `orch set <id> RUNNING --agent general-purpose|fork` is rejected when the task
is assigned to a registered specialist (override: `--force --note`). The SubagentStart hook logs `agent_mismatch` when a
generic agent starts while specialist tasks are RUNNING, and the evaluator reports it. General-purpose agents stay
legitimate for work no specialist fits; give such tasks no `--agent`, or a generic one, deliberately.

## Browser and design tools

Specialist tool lists are explicit (no MCP tools), so specialists cannot use session-only browser or Figma MCP tools.
They use project-installed runners through Bash (Playwright, Cypress, Storybook). When only MCP tools can reach a browser
or a design file, the orchestrator uses them itself and passes the specialist the extracted facts or saved image paths.

## Extending

Add `src/agents/<name>.md` (frontmatter: name, quoted description ≤ ~200 chars starting with "ABE ", tools, model, color),
copy the operating-rules and handoff block, add an entry to `core/registry.json` (pool + access + caps), run the tests and
`node install.mjs`. `install.mjs --verify` checks registry ↔ definition ↔ access class. Omit `Agent` unless it is a
coordinator. Project-specific agents in `<repo>/.claude/agents/` take precedence over user-level ones with the same name.
