# Workflow: Frontend feature / UI implementation
Authorization: frontend source within the requested scope. Backend changes are out of scope unless the user asked (then: fullstack.md).
1. **Requirements**: user-visible behaviour, states (loading, empty, error, disabled, success), viewports, design reference or "none", acceptance criteria. Flag requirement/design conflicts.
2. **Context** (domain-context.md): framework, closest existing components, tokens/theme, API client, state store, test tooling (`orch detect`).
3. **Scenario**
   - *Existing design or interface*: preserve tokens, components and interaction patterns. A localized request gets a localized change, with no unrelated redesign.
   - *Authorized design reproduction* (Figma/screenshot the user owns or supplied): map the reference to existing components first, then to tokens. Implement the delta. Note deviations explicitly.
   - *Greenfield*: `ui-ux-specialist` writes a short design spec (hierarchy, layout, components, states, breakpoints, a11y notes) only when visual complexity or usability warrants it. Otherwise you write five lines of direction.
4. **Decompose**: UI (`ui-implementation-engineer`) ∥ client logic (`frontend-logic-engineer`) ∥ API consumption (`api-integration-specialist`) with disjoint `--writes`. Shared component changes are one task that others depend on.
5. **Implement**: each slice runs typecheck/lint/unit tests for what it touched (heavy builds via `orch exec --auto`).
6. **Verify**: frontend-verification.md, at the level the change needs. Visual changes get a rendered check when tooling exists. Otherwise state "not visually verified".
7. **Iterate** (core/strategies.md#iterative-ui-refinement) ≤ 3 rounds, then **accept**: map criteria to evidence and report the verification level reached.
Mode A variant: read the component → change → typecheck/unit test → render if cheap → report.
