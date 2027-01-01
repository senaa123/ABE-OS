# <Product name> (full-stack)

<!-- ABE OS full-stack template. Use it in a monorepo root, or in each repo of a multi-repo product (each repo keeps its own
     CLAUDE.md; this section names the others). Keep it short. Per-side detail lives in the backend/frontend templates. -->

## Repositories and authorization
| Name | Path | Role | ABE may modify? |
|---|---|---|---|
| be | `<../shop-api>` | backend API + DB | when the objective names it |
| fe | `<../shop-web>` | web frontend | when the objective names it |
| contracts | `<../shop-contracts>` or `<be>/openapi.yaml` | shared contract | contract tasks only |

Cross-repo runs: `orch init … --repos "be=<path>,fe=<path>"`. Repositories not listed are never modified.

## Shared contracts
- Source of truth: <`openapi.yaml` in be / GraphQL schema / shared `packages/types`> · Owner: <team/person>
- Client generation: `<cmd>` (output `<path>`, never hand-edited) · Compatibility rule: <additive only without version bump>
- Auth contract: <cookie session + CSRF header / bearer JWT + refresh> · Error shape: <RFC 7807 / `{error:{code,message}}`>

## Integration environment
- Local stack: `<docker compose up db>` + `<be dev cmd>` + `<fe dev cmd>` (heavy: run through `orch exec --auto`)
- Test accounts: <seeded disposable users>. Never use production data or credentials.
- Rollout order for breaking changes: <backend expand → frontend migrate → backend contract>

## Cross-domain acceptance
<definition of done across repos: contract check, both suites green, e2e journeys X/Y in a browser, security review for
auth changes, docs/changelog updated in both repos>
