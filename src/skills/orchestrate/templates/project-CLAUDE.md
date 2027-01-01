# <Project name>

<!-- Backend project integration template for ABE OS (frontend: project-CLAUDE.frontend.md, full-stack/multi-repo:
     project-CLAUDE.fullstack.md). Copy to <repo>/CLAUDE.md (or merge into an existing one).
     Keep it short. Link to docs instead of copying them. Delete sections that do not apply. -->

## Stack
- Language/runtime: <e.g. Java 21 / Spring Boot 3.3>  · Build: <mvn / gradle / npm / dotnet>
- Datastores: <PostgreSQL 16 (Flyway), Redis>  · Messaging: <Kafka / RabbitMQ / none>

## Architecture
<2–5 lines: style (modular monolith, hexagonal, microservices), module boundaries, key flows.>

## Source map
| Path | Responsibility |
|---|---|
| `src/main/.../api` | REST controllers, DTOs |
| `src/main/.../domain` | business logic |
| `db/migration` | Flyway migrations (`V<n>__desc.sql`, next number = highest + 1) |

## Documentation map (ABE context discovery reads this first)
| Path | Topic | Authority |
|---|---|---|
| `doc/requirements/` | business requirements (BRS) | authoritative for "should" |
| `docs/architecture.md` | architecture overview | may lag code; verify |
| `docs/api/openapi.yaml` | API contract | authoritative |
| `docs/INDEX.md` | full docs index (optional, see DOCS_INDEX template) | |

## Commands
- Build: `<cmd>` · Unit tests (fast): `<cmd>` · Single module/test: `<cmd>` · Integration (heavy, needs docker): `<cmd>`
- Local run: `<cmd>` · Lint/format: `<cmd>`

## Testing conventions
<framework, location, naming, fixtures/test containers, test DB isolation>

## Restrictions
- <e.g. Never edit generated code in target/ or build/>
- <e.g. Migrations are append-only, never modify an applied migration>
- <e.g. Public API changes need versioning>

## Security constraints
<authN/authZ model, tenant isolation rules, secret handling, PII rules>

## Acceptance requirements
<definition of done: tests, coverage threshold, lint clean, docs updated, …>
