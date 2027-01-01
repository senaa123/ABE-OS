# Context Intelligence Layer

Goal: give every task exactly the context it needs. Discover each thing once, distribute references, and keep
everything else out.

## 0. Deterministic detection first (V1.2)

`orch detect` (cached per project, invalidated by a fingerprint of manifests, lockfile-bearing dirs and the root listing)
returns stack, languages, build tools, package managers, domains present, frameworks, design system and token files,
design references, contracts, docs, scripts and the reachable verification levels (source, unit-component, api, browser,
visual, accessibility-automated). `--repo <path>` for other authorized repos. Give its output, or the cache path, to the scout
and specialists instead of letting each rediscover the stack. Frontend, design and contract discovery: context/domain-context.md.

## 1. Discovery ladder: stop as soon as the objective is covered

1. Already loaded: global + project CLAUDE.md, `.claude/rules/*`, run state (`orch.mjs status`) if resuming.
2. Indexes: `docs/INDEX.md`, `doc/README*`, `docs/README*`, `README*`, `ARCHITECTURE*`, `CONTRIBUTING*`, ADR dirs,
   and the project CLAUDE.md "Documentation map" section if present.
3. Targeted search: Glob/Grep by domain terms from the objective (entity names, endpoints, error text).
   Read only matching sections (offset/limit) of large docs.
4. Contracts & data: OpenAPI/proto/GraphQL schemas, migrations dir (latest few + relevant ones), ORM models.
5. Build/test entry points: package manifest, build files, test config, CI workflow, so you know how to verify.
6. Source: entry points → the modules touched by the objective. Never read a whole repo.

Arbitrary layouts are supported: locate docs by Glob (`**/{doc,docs,documentation,spec,specs,adr}/**/*.md`,
depth-limited) instead of assuming paths. Never ask a project to reorganize its docs.

For large or unfamiliar repos in modes C/D, dispatch **one** `context-scout` (cheap model) to produce the shared
context map instead of exploring yourself or letting every specialist explore.

## 2. Classify what you find

Tag facts as: **REQ** (intended requirement) · **IMPL** (observed in code) · **HIST** (historical decision/ADR) ·
**SUPERSEDED** · **ASSUMED** (unverified) · **RUNTIME** (observed behaviour/logs/tests).
Prefer: current code + tests for "what is", requirement specs for "what should be", newest dated doc over older.

**Conflicts:** if REQ and IMPL disagree in a way that affects correctness, record it (`orch.mjs decide` or in the
report) and either resolve it from a more authoritative source or ask the user. Never silently pick one.

## 3. Shared context map (modes C/D)

Store once per run as `context.md` in the run directory (`orch.mjs ctx --file <path>` or written by the scout),
≤ ~80 lines:
stack · build/test commands · module map (path → responsibility) · key contracts (path refs) · doc map (path → topic,
authority, freshness) · conflicts found · hot spots/risks. Specialists receive the **path** to it plus their slice.

## 4. Context packages

Each specialist gets only: objective slice, relevant requirements (quoted briefly, with refs), constraints, paths to
read first, contracts, existing findings by reference, write/read scope, risks, acceptance criteria, verification.
Never forward the whole conversation, whole doc trees, or another agent's transcript.

## 5. Validation & staleness

- Shared findings are leads, not truth. A specialist must open the cited source before relying on a material claim;
  security/audit/data claims need independent confirmation before they are reported as confirmed.
- Freshness: save maps with `orch ctx --file m.md --refs <files the map summarizes>`. `orch resume` marks the map STALE
  when HEAD or any ref changed. Refresh only the affected sections, never the whole map.
- Stale-context check on resume or after long runs: `git status` / `git log -1` vs. the commit recorded in the run;
  if files in a task's scope changed since its result was recorded, re-verify that task.
