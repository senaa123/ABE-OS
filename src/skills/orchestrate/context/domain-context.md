# Domain Context: frontend, design, contracts, cross-repo (load only for those objectives)

Start from `orch detect`. Read only what the objective touches. Record findings once in the run's context map, by
reference (paths, component names, token files), never as pasted content.

## Frontend context

Framework and rendering (SSR/CSR/SSG, islands) · app structure and routes touched · components to reuse (closest existing
ones first) · hooks/composables/stores · API client modules · styling system (CSS modules, Tailwind, CSS-in-JS, Sass) ·
theme and token files · component library · test conventions (unit/component/e2e locations, runner commands) · build and
typecheck commands. Prefer one representative component over reading the whole component tree.

## Design context

Supplied design references (Figma links, screenshots, specs), existing visual conventions (typography scale, spacing scale,
colour roles, breakpoints, elevation, motion), interaction specifications, empty/loading/error patterns already in use.
- Figma or other design tools: use only if the session actually has the integration (check the tool list). Do not install
  integrations. An inaccessible design file is **not inspected**: say so and work from what is available.
- Images go only to the specialists that need visual context (ui-implementation-engineer, ui-ux-specialist, frontend-qa
  for visual checks). Pass file paths, not pasted descriptions of every pixel, and only the frames relevant to the task.
- No design supplied (greenfield): the UI/UX specialist or you write a short visual direction (layout, hierarchy, tokens to
  use or create, states, breakpoints) before implementation. Keep it original and consistent with the product.
- Respect ownership and licensing of supplied references and assets. Do not reproduce third-party brands or products.

## Contract context

OpenAPI/JSON Schema/GraphQL/proto/AsyncAPI files (from detect) · DTOs and response models on the server · generated or
hand-written clients and their consumers · error response shapes · auth contract (cookie vs bearer, CSRF, refresh) ·
realtime event payloads · versioning and compatibility promises. Record the **authoritative** contract source and its owner
task with `orch decide`. A contract change after dispatch → `orch decide` + notify (re-dispatch) every task with that
`--contract`.

## Cross-repo context

One scout per repository, in parallel, each with that repo's own CLAUDE.md and rules. Merge into one map with a
section per repo plus the shared contracts. Each repo keeps its own conventions. Never apply one repo's rules to the other.

## Reuse and invalidation

- Reuse the map and detect cache across tasks and resumes. Do not re-read unchanged docs or component definitions.
- `orch ctx --refs` tracks the files a map section came from. A changed contract, token file or manifest invalidates only
  the sections built from it.
- Browser verification summaries: record the verdict, viewport and evidence path, not full logs or every screenshot.
