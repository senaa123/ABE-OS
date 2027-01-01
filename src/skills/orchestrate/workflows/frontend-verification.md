# Workflow: Frontend verification (functional, browser, visual, responsive, accessibility)
Authorization: test files and evidence artifacts only (screenshots in the scratchpad/temp dir or the project's test-results dir). Defects are reported, or fixed only if authorized.

## Verification levels (report the highest one actually reached, per criterion)
**source** (code read) · **unit-component** (Vitest/Jest/Testing Library ran) · **api** (requests checked against a running server or contract) ·
**browser** (real page driven: navigation, clicks, forms, console/network errors observed) · **visual** (screenshots compared with reference/spec at named viewports) ·
**manual** (the user or you looked at it, stated as such) · **unverified**. Compiling or a passing build is source level, never browser level.

## Tooling (prefer what the project has; `orch detect` → `browser`, `verification_levels`)
- Project-installed Playwright/Cypress/Storybook/axe: use them via Bash. Run browser suites through `orch exec --auto` (weighted heavy slot) and with few workers on 16 GB machines (`--workers=2`).
- No runner installed but Chrome/Edge present (detect level `visual-headless`): `orch shot <url|file> --viewports 375,1280` captures screenshots and the post-script DOM with a disposable profile, without installing anything. That is visual evidence only. Serve the app with its dev server first (`orch exec --auto`).
- Same situation, interaction needed (detect level `browser-cdp`): `orch browse --steps steps.json [--mask secret,…]` drives the system browser over the DevTools protocol (zero install, disposable profile). Steps: `{"goto":url}` `{"viewport":[w,h]}` `{"type":[sel,text]}` `{"click":sel}` `{"press":"Enter"}` `{"waitFor":sel}` `{"assertText":[sel,text]}` `{"assertVisible":sel}` `{"eval":js}` `{"screenshot":name}`. Output: per-step ok/error, console errors/warnings, page exceptions, failed requests, HTTP ≥ 400, screenshots (masked text and input values). Exit 3 on a failed step or page exception. That is browser-level evidence for the scripted journey only, not a test suite.
- Session browser tools (browser MCP, Claude in Chrome): only the main session can use them. Run the check yourself and pass results on.
- Missing essential tooling: **do not install** browsers or frameworks silently. Report the limitation and the exact command that would add it, then ask.

## Activities (pick only those the change needs)
- Functional: user journeys, forms and validation, permission-dependent UI, loading/error/empty states (force errors via mocks or a disposable backend).
- Responsive: the breakpoints the project defines (fallback 375 / 768 / 1280 px). Check overflow, wrapping, hit targets.
- Visual: one screenshot per changed screen per viewport. Compare with the reference or the previous screenshot. Do not re-capture unchanged screens.
- Accessibility (`accessibility-specialist` for audits): automated checks (axe/pa11y/lint plugin) **plus** a manual keyboard/focus/name/contrast pass on changed components. Never claim WCAG compliance from automated results alone.
- Performance: hand off to frontend-performance-engineer (performance.md) with a measurement method.

## Data protection
Disposable test accounts and local/dev environments. Never capture or log real credentials, tokens or session cookies. Mask personal data in screenshots. Delete temporary storage-state files after the run.

## Report
Per acceptance criterion: level reached, evidence (command + result, screenshot path, viewport), defects (severity, steps), and what remains unverified and why.
