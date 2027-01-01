# Resource & Conflict Governance

AI-agent concurrency (cheap, remote) is separate from local execution concurrency (CPU/RAM-bound, shared).

## Local resources

- Before heavy commands, check capacity once: `ORCH resources` (logical CPUs, free RAM,
  free disk, running docker containers if docker is available).
- Heavy = full builds, full test suites, docker compose up, DB servers, load tests. Allow at most one heavy command
  concurrently when free RAM < 6 GB. Otherwise ≤ max(1, floor(freeGB/3)). Light commands (unit test of one module,
  lint, grep) are unrestricted. Put the resource limit in each dispatch package.
- **Enforced (V1.1):** run heavy commands as `ORCH exec --heavy [--wait-min 30] -- <cmd>`. It takes one machine-wide slot
  (shared by all sessions and agents; cap = the rule above, or env `ABE_HEAVY_SLOTS`), waits for a free one, releases
  it on exit and reclaims slots of dead processes. Put this exact form in dispatch packages for heavy commands.
- **Classification (V1.2):** `ORCH exec --auto -- <cmd>` classifies the command (`ORCH classify -- <cmd>` shows it) and only heavy
  ones take slots, **weighted**: browser test runners (Playwright/Cypress), Docker build/up and load tests weigh 2. Maven/Gradle,
  package installs, frontend production builds, dev servers, TypeScript checks, profilers and full test suites weigh 1. Focused
  tests, lint and git are light. A job heavier than the whole cap still runs, but alone. Waiting time is logged (`waited_ms`).
- 16 GB machines: one frontend production build or one browser suite at a time. Browser suites with `--workers=2` (Playwright)
  unless RAM is plentiful. Do not keep a dev server and a production build running for the same app. Reuse one running dev
  server across verification tasks instead of starting one per task. Avoid repeated full frontend builds: typecheck + unit
  tests per task, one production build at integration.
- **Enforcement boundary:** slots govern only commands started through `orch exec`. A command run directly (by you, an agent
  or the user) bypasses them, and nothing machine-level stops it. The dispatch package must spell out the `orch exec` form.
  Slots of dead processes are reclaimed on the next acquisition. No monitoring process runs between commands.
- Long servers/containers that you start: record them (`orch.mjs event resource_start --data '{"kind":"docker","id":…}'`)
  and stop exactly those at the end.
- No GPU assumptions. Model inference is remote.

## File ownership: enforced

- Every modifying task declares `--writes` globs. `orch.mjs set <id> RUNNING` **rejects** a task whose write globs
  overlap a RUNNING task's globs (conservative prefix-overlap check).
- While a run is ACTIVE and not read-only, the PreToolUse hook (Edit|Write|MultiEdit|NotebookEdit) checks writes
  from **subagents**: path must match the write globs of a RUNNING task assigned to that `agent_type`. Otherwise
  it is denied with a reason. Main-session writes are allowed (you integrate), except in read-only runs.
- `--readonly` runs (audit, investigate, design, research): the hook denies every Edit/Write in the project.
  Writing state files under `~/.claude/orchestration/` stays allowed.
- Read-only runs (V1.1): a second hook (PreToolUse Bash|PowerShell) denies shell commands that would modify project
  files: redirects into the project, rm/mv/cp/touch/mkdir/sed -i/tee, mutating git subcommands, package installs,
  PowerShell write cmdlets and inline node/python file writes. Builds and tests stay allowed. This is pattern-based
  (best effort): an obfuscated command can evade it. Read-only agent definitions additionally have no Edit/Write tools.
- Read-only runs (V1.2) also deny formatters/auto-fixers (prettier --write, eslint --fix, black, gofmt -w…), code generators and
  scaffolders (openapi-generator, prisma generate/migrate, ng generate, npx create-*), browser installers (playwright install)
  and database-mutating commands (flyway/liquibase/knex/alembic/rails db:*, psql/mysql with DROP/DELETE/UPDATE/INSERT/ALTER,
  docker compose down -v). Builds and test runs stay allowed even though they write build output and test results:
  that is authorized temporary output, not source modification. All of this is pattern matching, **not a sandbox**.
- Writable runs: shell writes are not scope-checked (only Edit/Write are). Scope compliance of Bash use is instruction-governed.
- **Cross-repo runs (V1.2):** `init --repos` lists the authorized repositories. Subagent Edit/Write into any other git
  repository is denied, and main-session writes there are logged as `unauthorized-repo` (allowed: the user's own decision).
  Task write scopes are relative to the task's `--repo`. The other repos get linked ACTIVE entries, so hooks started there enforce the run.
- **Worktree isolation is verified at write time (V1.2):** a task added with `--isolation worktree` only gets write grants for
  paths inside a real linked git worktree of the run's repository. A write into the main checkout is denied. Before cleanup,
  `ORCH worktrees` lists dirty files and commits not in the main HEAD. Never remove a worktree with `safe_to_remove: false`.
- Parallel writers on overlapping areas → add the tasks with `--isolation worktree`, dispatch them with the Agent
  tool's `isolation: "worktree"`, and add an integration task that depends on them. Otherwise serialize them.
  `set RUNNING` allows overlapping scopes only when both tasks are worktree-isolated. The hooks map worktree paths to
  the main repository's run, so read-only protection and per-agent scopes apply inside worktrees too.
- Never overwrite unrelated uncommitted changes: run `git status --porcelain` at run start and record it
  (`orch.mjs init` does this automatically when in a git repo). Treat pre-existing modified files as user-owned.

## Database governance

Allocate migration identifiers centrally (one task owns "next migration number", others depend on it). Use isolated
test databases/schemas per parallel test task. No destructive DB operations (drop, truncate, delete without
where, reset) on non-disposable databases without explicit user authorization. Transaction-sensitive changes get an
independent review.

## Contract governance

Shared contracts (API schemas, DTOs, events, DB schema) are defined in an early task that dependent tasks depend on.
A contract change after dispatch: `orch.mjs decide` + message/redispatch affected tasks. Never let two agents
invent the same contract independently.

## Hook gating and fail-safe (V1.2)

Enforcement hooks are gated on marker files for latency. Missing markers would silently skip enforcement, so markers are
re-created by every `orch` state change, by the (ungated) prompt and session-start hooks for every active run, and on install.
`orch resume` re-arms a run that went stale (> ABE_STALE_HOURS without updates, default 12). Stale runs are not enforced.
Without a session id in a hook payload, every run applies (fail safe). `ABE_HOOKS=0` / `ABE_ENFORCE=0` are explicit opt-outs.

## Permissions

Never bypass permission checks, never enable bypassPermissions for agents, no commits/pushes/deploys/destructive
operations unless the user explicitly asked in this objective.
