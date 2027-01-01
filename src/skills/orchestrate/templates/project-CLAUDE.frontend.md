# <Project name> (web frontend)

<!-- ABE OS frontend project template. Copy to <repo>/CLAUDE.md or merge. Keep it short, link instead of copying, delete
     what does not apply. `orch detect` finds most of the stack automatically. Write down what it cannot know. -->

## Stack
- Framework: <e.g. Next.js 15 App Router / Vue 3 + Vite / Angular 19> · Rendering: <SSR / CSR / SSG / mixed>
- Package manager: <pnpm> · Language: <TypeScript strict>
- Styling: <Tailwind + CSS variables / CSS modules / styled-components> · Component library: <shadcn/ui / MUI / in-house `src/ui`>
- State: <Zustand / Redux Toolkit / Pinia / server state via TanStack Query> · API client: <`src/api/client.ts`, generated from openapi>

## Application map
| Path | Responsibility |
|---|---|
| `src/app/` (or `src/pages/`) | routes |
| `src/components/ui/` | design-system primitives (reuse first) |
| `src/features/<x>/` | feature modules |
| `src/styles/tokens.css` | design tokens (colour roles, spacing, radii, typography) |

## Design system and references
- Tokens: <path>. Never hard-code colours/spacing that a token covers. Dark mode: <how>.
- Breakpoints: <sm 640 / md 768 / lg 1024 / xl 1280>. Supported browsers: <evergreen>.
- Design references: <Figma file/page names, or `docs/design/`>. Access: <Figma integration available? yes/no>.
- Conventions: <icon set, motion rules, empty/error/loading patterns, copy tone>.

## Commands
- Dev server: `<pnpm dev>` (port <3000>) · Typecheck: `<pnpm typecheck>` · Lint: `<pnpm lint>`
- Unit/component tests: `<pnpm test>` · Single test: `<pnpm vitest run path>`
- Browser e2e (heavy): `<pnpm playwright test --workers=2>` · Visual snapshots: `<…>` · Storybook: `<pnpm storybook>`
- Production build (heavy): `<pnpm build>`

## Verification expectations
<e.g. visual changes need a Playwright screenshot at 375/1280 px; new interactive components need an axe check and
keyboard pass; e2e auth uses the seeded test account `<…>` on the local backend only>

## Restrictions
- <e.g. never edit generated `src/api/generated/**`; regenerate with `<cmd>`>
- <e.g. no new styling libraries; no new dependencies without approval>
- <e.g. client-side permission checks are UX only; the API enforces authorization>
