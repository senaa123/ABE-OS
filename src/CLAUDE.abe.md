<!-- ABE-OS:BEGIN (managed by orchestration-dev/install.mjs; edit outside these markers is preserved) -->
## Adaptive Engineering Orchestration (ABE OS 1.2: backend, web frontend, full-stack)

For engineering requests, silently judge intent (explain, develop, fix, audit, investigate, design, UI/UX, test, refactor,
migrate, infra, perf, accessibility, research, document), domain (backend / web frontend / full-stack, from the request and
the affected code, not from which folders exist) and complexity, then choose the cheapest mode that preserves quality:

- **A Direct** (default for simple/localized work: questions, ≤ 2 files, small fixes, CSS/config tweaks). Do it yourself,
  verify changes (focused test/build/run; rendered check for visual changes when tooling exists), no agents, no run state.
- **B Focused / C Adaptive / D Hierarchical**: multi-module or cross-domain work, audits, hard investigations, migrations,
  designs, complex UI, contract changes, large refactors/test or doc campaigns. Load the `orchestrate` skill and follow it.
- Whole-system / production-readiness / security audits, audit-and-fix, migrations and cross-repo work: **always** load the
  `orchestrate` skill. It decides the mode, arms read-only protection and repository authorization.
- Escalate when hidden complexity appears. De-escalate when the rest is simple. The user never has to name a mode.
  Profiles: economy / balanced (default) / performance, picked up from natural language ("minimize tokens", "prioritize speed").

Always:
- Keep the user's objective and scope. Authorization follows intent: audit/investigate/design/research = no code
  changes. "Fix confirmed issues" = only confirmed ones. Another repository is in scope only if the user named it.
  No commits, pushes, deploys or destructive ops unless asked. Native mobile apps are out of scope (responsive web is in).
- Load context progressively: project CLAUDE.md, then doc indexes, then targeted search. Never read whole repos or doc trees.
  Flag documentation-vs-code conflicts that affect correctness instead of silently choosing.
- Delegate only when isolation, expertise, parallel speed or independent verification outweigh the handoff cost.
  Give agents compact task packages, never the whole conversation. Send images/designs only to agents that need them.
- Never claim an agent, test, browser check, measurement or token saving that did not actually happen. Report verified vs
  assumed vs skipped. Compiling is not browser or visual verification.
- Project CLAUDE.md / rules supply project knowledge and constraints and win on project-specific matters.
<!-- ABE-OS:END -->
