// ABE OS V1.2 acceptance tests. Run: node --test tests/v12.test.mjs
// Isolated: temp ABE_STATE_DIR + ABE_PERF_DIR, disposable git repos and web/backend fixtures. No model calls, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const SRC = process.env.ABE_SRC || path.resolve(import.meta.dirname, '../src');
const ORCH = path.join(SRC, 'skills/orchestrate/scripts/orch.mjs');
const HOOK = path.join(SRC, 'hooks/abe-hook.mjs');
const INSTALL = path.resolve(import.meta.dirname, '../install.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abe-v12-'));
const STATE = path.join(tmp, 'state');
const PERF = path.join(tmp, 'perf');
const base = { ...process.env, ABE_STATE_DIR: STATE, ABE_PERF_DIR: PERF };
for (const k of ['ABE_PERF_MODE', 'ABE_TELEMETRY', 'ABE_HOOKS', 'ABE_ENFORCE', 'CLAUDE_CODE_SESSION_ID', 'ABE_HEAVY_SLOTS', 'ABE_STALE_HOURS']) delete base[k];
process.env.ABE_STATE_DIR = STATE; process.env.ABE_PERF_DIR = PERF;          // for in-process lib imports

const w = (root, rel, s) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const gitInit = (r) => { const g = (...a) => execFileSync('git', a, { cwd: r, stdio: 'ignore' }); g('init', '-q'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'); return r; };
function mkRepo(name, files = { 'src/a/x.ts': 'x', 'src/b/y.ts': 'y' }) { const r = path.join(tmp, name); for (const [k, v] of Object.entries(files)) w(r, k, v); return gitInit(r); }
// small disposable web fixture: React + Vite + Tailwind + Vitest + Playwright (declared, not installed), tokens, design ref, contract
function mkWeb(name) {
  return mkRepo(name, {
    'package.json': JSON.stringify({ name: 'shop-web', private: true, scripts: { dev: 'vite', build: 'vite build', test: 'vitest run', e2e: 'playwright test' },
      dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0', '@tanstack/react-query': '^5' }, devDependencies: { vite: '^6', typescript: '^5', vitest: '^3', '@testing-library/react': '^16', '@playwright/test': '^1.50', tailwindcss: '^4', 'axe-core': '^4' } }),
    'pnpm-lock.yaml': 'lockfileVersion: 9\n', 'tailwind.config.ts': 'export default {}', 'src/styles/tokens.css': ':root{--color-primary:#3355ff}',
    'src/components/ui/Button.tsx': 'export const Button = () => null;', 'src/pages/Orders.tsx': 'export default () => null;', 'src/api/client.ts': 'export {}',
    'docs/design/orders.png': 'png', 'api/openapi.yaml': 'openapi: 3.1.0\n', 'playwright.config.ts': 'export default {}', 'CLAUDE.md': '# shop-web',
  });
}
const mkBackend = (name) => mkRepo(name, { 'package.json': JSON.stringify({ name: 'shop-api', dependencies: { express: '^5', prisma: '^6' } }), 'src/orders/service.js': 'x', 'src/orders/routes.js': 'x' });
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const orchIn = (repo, session, ...args) => {
  const env = { ...base, ...(session ? { CLAUDE_CODE_SESSION_ID: session } : {}) };
  const r = spawnSync(process.execPath, [ORCH, ...args], { cwd: repo, env, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, json: parse(r.stdout) };
};
const hookIn = (repo, mode, input, extraEnv = {}) => {
  const r = spawnSync(process.execPath, [HOOK, mode], { cwd: repo, env: { ...base, ...extraEnv }, input: JSON.stringify({ cwd: repo, ...input }), encoding: 'utf8' });
  return { code: r.status, out: r.stdout, json: parse(r.stdout) };
};
const denied = (h) => h.json?.hookSpecificOutput?.permissionDecision === 'deny';
const reason = (h) => h.json?.hookSpecificOutput?.permissionDecisionReason || '';
const lib = () => import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/lib.mjs').replace(/\\/g, '/')));
const perfLib = () => import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/perf.mjs').replace(/\\/g, '/')));
const runDirOf = (repo, session) => orchIn(repo, session, 'where').out.trim();
const logOf = (repo, session) => fs.readFileSync(path.join(runDirOf(repo, session), 'EXECUTION_LOG.jsonl'), 'utf8');
const editAs = (repo, file, agent, session = 'S1') => hookIn(repo, 'pretool', { session_id: session, ...(agent ? { agent_type: agent } : {}), tool_name: 'Edit', tool_input: { file_path: path.isAbsolute(file) ? file : path.join(repo, file) } });

// ---------------------------------------------------------------- specialists
test('registry: 28 specialists in 4 pools (10/8/7/3), every one a valid native definition with matching permissions', async () => {
  const L = await lib();
  const reg = L.loadRegistry();
  assert.deepEqual(Object.fromEntries(Object.entries(reg.pools).map(([p, v]) => [p, v.length])), { shared: 10, backend: 8, frontend: 7, cross: 3 });
  const ids = Object.values(reg.pools).flat();
  assert.equal(new Set(ids).size, 28); assert.deepEqual([...ids].sort(), Object.keys(reg.specialists).sort());
  const agentsDir = path.join(SRC, 'agents');
  assert.deepEqual(fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort(), [...ids].sort(), 'one definition per specialist, no duplicates');
  for (const id of ids) {
    const txt = fs.readFileSync(path.join(agentsDir, `${id}.md`), 'utf8');
    const fm = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1];
    assert.match(fm, new RegExp(`^name: ${id}$`, 'm'));
    const desc = fm.match(/^description: "(.*)"$/m)?.[1]; assert.ok(desc, `${id}: quoted description`);
    assert.ok(desc.startsWith('ABE ') && desc.length <= 210, `${id}: compact ABE description (${desc.length})`);
    assert.ok(!desc.includes('"'), `${id}: no inner quotes`);
    const tools = fm.match(/^tools: (.*)$/m)[1].split(',').map((x) => x.trim());
    const acc = reg.specialists[id].access;
    if (acc === 'ro') assert.ok(!tools.some((x) => ['Edit', 'Write'].includes(x)), `${id} is RO`);
    else if (acc !== 'dispatch') assert.ok(tools.includes('Edit') && tools.includes('Write'), `${id} can write`);
    assert.equal(tools.includes('Agent'), id === 'coordinator', `${id}: only the coordinator holds Agent`);
    assert.match(txt, /TASK: <id>\s+STATUS:/, `${id}: handoff block`);
    assert.match(fm, /^model: (inherit|haiku|sonnet|opus)$/m);
  }
  assert.equal(L.resolveAgent('backend-performance-engineer'), 'performance-engineer', 'backward-compatible backend performance identifier');
  assert.equal(L.poolOf('performance-engineer'), 'backend');
  for (const id of ['ui-implementation-engineer', 'ui-ux-specialist']) assert.equal(L.poolOf(id), 'frontend', 'dedicated UI implementation and UI/UX specialists');
  assert.ok(L.isGenericAgent('general-purpose') && L.isGenericAgent('fork') && !L.isGenericAgent('api-engineer'));
  const r = orchIn(tmp, null, 'registry', '--pool', 'cross'); assert.equal(r.code, 0); assert.match(r.out, /api-contract-specialist/);
});

test('always-loaded footprint stays bounded (agent descriptions, skill description, CLAUDE.md block)', () => {
  const agentsDir = path.join(SRC, 'agents');
  const descChars = fs.readdirSync(agentsDir).reduce((n, f) => n + (fs.readFileSync(path.join(agentsDir, f), 'utf8').match(/^description: (.*)$/m)[1].length), 0);
  const skill = fs.readFileSync(path.join(SRC, 'skills/orchestrate/SKILL.md'), 'utf8').match(/^description: (.*)$/m)[1].length;
  const block = fs.readFileSync(path.join(SRC, 'CLAUDE.abe.md'), 'utf8').length;
  console.log(`# footprint: agent descriptions ${descChars} chars (V1.1: 3385), skill ${skill} (742), CLAUDE block ${block} (2220)`);
  assert.ok(descChars <= 5400, `agent descriptions ${descChars}`); assert.ok(skill <= 800, `skill description ${skill}`); assert.ok(block <= 2900, `CLAUDE block ${block}`);
});

// ---------------------------------------------------------------- routing
test('router fixtures: 13 representative objectives route to the right domain, mode and pools', async () => {
  const L = await lib();
  const pools = (r) => new Set([...r.specialists, ...(r.candidates || [])].map((s) => L.poolOf(s)));
  const fe = (r) => [...r.specialists, ...(r.candidates || [])].some((s) => L.poolOf(s) === 'frontend');
  const be = (r) => [...r.specialists, ...(r.candidates || [])].some((s) => L.poolOf(s) === 'backend');
  const R = (t) => L.route(t);
  let r = R('Fix the validation bug in the orders service'); assert.equal(r.domain, 'backend'); assert.equal(r.mode, 'A'); assert.ok(!fe(r));
  r = R('Implement a notification module with email and push delivery, retries and a delivery history API'); assert.equal(r.domain, 'backend'); assert.ok(['B', 'C'].includes(r.mode)); assert.ok(r.specialists.includes('api-engineer')); assert.ok(!fe(r));
  r = R('Audit the backend architecture for layering violations'); assert.ok(r.readonly); assert.ok(r.specialists.includes('backend-architect')); assert.ok(!fe(r)); assert.ok(r.gates.includes('architecture'));
  r = R('Investigate why the orders API latency is slow under load'); assert.ok(r.specialists.includes('performance-engineer')); assert.ok(!fe(r));
  r = R('Change the button color on the login page to match the primary token'); assert.equal(r.domain, 'frontend'); assert.equal(r.mode, 'A'); assert.ok(!be(r));
  assert.ok(!r.gates.includes('data-integrity') && !r.gates.includes('security'), 'CSS tweak: no data/security gates'); assert.ok(r.gates.includes('ui-fidelity'));
  r = R('Create a new reusable date-picker component'); assert.equal(r.domain, 'frontend'); assert.ok(!be(r)); assert.ok(r.candidates.includes('ui-implementation-engineer') || r.specialists.includes('ui-implementation-engineer'));
  r = R('Build a complex analytics dashboard UI with charts, filters and responsive layout'); assert.equal(r.mode, 'C');
  for (const s of ['ui-implementation-engineer', 'frontend-logic-engineer', 'ui-ux-specialist', 'frontend-qa-engineer']) assert.ok(r.specialists.includes(s), s);
  assert.ok(!be(r)); assert.ok(r.strategies.includes('iterative-ui-refinement'));
  r = R('Integrate the orders page with the orders API'); assert.equal(r.domain, 'frontend'); assert.ok(r.specialists.includes('api-integration-specialist')); assert.ok(!be(r)); assert.ok(r.gates.includes('contract'));
  r = R('Run an accessibility audit of the checkout flow'); assert.ok(r.readonly); assert.deepEqual(r.specialists, ['accessibility-specialist']); assert.ok(!be(r));
  r = R('Investigate why the product page has poor LCP and a large bundle size'); assert.ok(r.specialists.includes('frontend-performance-engineer')); assert.ok(!r.specialists.includes('performance-engineer'));
  r = R('Implement a full-stack order tracking feature: backend endpoint, database table and frontend page'); assert.equal(r.domain, 'fullstack'); assert.equal(r.mode, 'C');
  assert.ok(pools(r).has('backend') && pools(r).has('frontend')); assert.ok(r.strategies.includes('contract-first')); assert.ok(r.gates.includes('contract') && r.gates.includes('data-integrity'));
  r = R('Change the order response contract in the backend repo and the frontend repo'); assert.ok(r.cross_repo); assert.ok(r.specialists.includes('api-contract-specialist') && r.specialists.includes('fullstack-integration-specialist'));
  r = R('Run full-system acceptance verification of the whole platform'); assert.equal(r.domain, 'fullstack'); assert.ok(r.readonly);
  for (const s of ['qa-engineer', 'backend-qa-engineer', 'frontend-qa-engineer', 'security-specialist']) assert.ok(r.specialists.includes(s), s);
  assert.ok(!r.specialists.includes('coordinator'), 'coordinators come only from advise on the actual graph');
  // administrative evaluator commands start nothing; long briefs that mention the evaluator are not administrative
  r = R('turn the performance evaluator off'); assert.ok(r.admin); assert.deepEqual(r.specialists, []);
  const brief = 'Upgrade the orchestration system: extend the performance evaluator with domain metrics, add frontend specialists, implement routing and update the installer. ' + 'x'.repeat(200);
  assert.ok(!L.route(brief).admin, 'long engineering brief is not an admin command (V1.1 misroute)');
});

test('router uses project detection: weak words do not pull a backend-only repo into frontend; a single-domain repo stays single-domain', async () => {
  const L = await lib();
  const beOnly = { domains_present: ['backend'] };
  assert.equal(L.route('Fix the form validation for the orders data', beOnly).domain, 'backend');
  assert.equal(L.route('Fix the form validation for the orders data', { domains_present: ['frontend'] }).domain, 'frontend');
  const r = L.route('Add an endpoint and a dashboard component for order stats', { domains_present: ['frontend'] });
  assert.equal(r.domain, 'frontend', 'frontend-only repo: no full-stack expansion without cross-repo authorization');
});

test('prompt hook: route hint for complex objectives, silent for simple ones, long briefs are not misrouted as admin', () => {
  const R = mkRepo('prompt');
  const p = (prompt) => hookIn(R, 'prompt', { session_id: 'S1', prompt });
  assert.equal(p('Change the padding of the footer link').out, '', 'simple CSS: silent');
  const h = p('Build a complex analytics dashboard UI with charts, filters and responsive layout');
  assert.match(h.out, /ABE route \(heuristic\): domain=frontend mode≥C/); assert.match(h.out, /ui-implementation-engineer/); assert.doesNotMatch(h.out, /backend-engineer/);
  const brief = p('Upgrade the system. Extend passive performance intelligence and the performance evaluator with domain metrics, implement frontend specialists across the routing, scheduler and installer modules. ' + 'Details follow. '.repeat(20));
  assert.doesNotMatch(brief.out, /evaluator administration/); assert.match(brief.out, /router signals|ABE route/);
  assert.match(p('turn the performance evaluator off').out, /Do not start a run/);
});

// ---------------------------------------------------------------- detection
test('detect: web fixture → framework, design system, tokens, design refs, contracts, verification tooling; cached and invalidated', () => {
  const W = mkWeb('web');
  const d = orchIn(W, null, 'detect', '--json').json;
  assert.ok(d.frameworks.frontend.includes('React') && d.frameworks.frontend.includes('Vite'));
  assert.deepEqual(d.domains_present, ['frontend'], 'frontend-only repo is not full-stack');
  assert.ok(d.design_system.includes('Tailwind') && d.design_system.some((x) => x.startsWith('tokens:')));
  assert.ok(d.design_refs.includes('docs/design/orders.png')); assert.ok(d.contracts.includes('api/openapi.yaml'));
  assert.ok(d.test_tooling.includes('playwright') && d.test_tooling.includes('vitest') && d.test_tooling.includes('axe'));
  assert.equal(d.browser.playwright, 'declared, not installed', 'declared runner without node_modules is reported, not assumed');
  assert.ok(!d.verification_levels.includes('browser'), 'no browser level without an installed runner');
  assert.ok(d.verification_levels.includes('unit-component') && d.verification_levels.includes('accessibility-automated'));
  assert.ok(d.package_managers.includes('pnpm'));
  assert.equal(orchIn(W, null, 'detect', '--json').json.cached, true, 'second call served from cache');
  // simulate an installed runner: the cache invalidates on manifest change and the browser level appears
  w(W, 'node_modules/.bin/' + (process.platform === 'win32' ? 'playwright.cmd' : 'playwright'), '');
  const pj = JSON.parse(fs.readFileSync(path.join(W, 'package.json'), 'utf8')); pj.devDependencies.cypress = '^14'; w(W, 'package.json', JSON.stringify(pj));
  const d2 = orchIn(W, null, 'detect', '--json').json;
  assert.ok(!d2.cached); assert.equal(d2.browser.playwright, 'installed'); assert.ok(d2.verification_levels.includes('browser'));
  const B = mkBackend('api');
  assert.deepEqual(orchIn(B, null, 'detect', '--json').json.domains_present, ['backend']);
  // route picks up the cached detection
  assert.equal(orchIn(B, null, 'route', '--text', 'Fix the form validation for the orders data').json.domain, 'backend');
});

// ---------------------------------------------------------------- task metadata + agent integrity
test('tasks: read-only capabilities cannot carry writes; unauthorized repos rejected; generic agent cannot replace an assigned specialist', () => {
  const R = mkRepo('meta');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'feat', '--intent', 'develop', '--domain', 'frontend').code, 0);
  const bad = orchIn(R, 'S1', 'add', '--id', 'A1', '--title', 'audit ui', '--capability', 'audit', '--writes', 'src/**');
  assert.notEqual(bad.code, 0); assert.match(bad.err, /read-only and may not declare a write scope/);
  assert.notEqual(orchIn(R, 'S1', 'add', '--id', 'A2', '--title', 'x', '--repo', 'elsewhere').code, 0, 'repo must be authorized');
  const ok = orchIn(R, 'S1', 'add', '--id', 'T1', '--title', 'page', '--domain', 'frontend', '--capability', 'implement', '--agent', 'ui-implementation-engineer', '--writes', 'src/a/**', '--gates', 'ui-fidelity,regression');
  assert.equal(ok.code, 0, ok.err);
  const custom = orchIn(R, 'S1', 'add', '--id', 'T2', '--title', 'custom', '--agent', 'my-project-agent'); assert.match(custom.out, /not in the ABE registry/);
  assert.equal(orchIn(R, 'S1', 'add', '--id', 'T3', '--title', 'perf', '--agent', 'backend-performance-engineer').code, 0);
  const st = orchIn(R, 'S1', 'status', '--json').json;
  assert.equal(st.tasks.find((t) => t.id === 'T3').agent, 'performance-engineer', 'alias resolved to the native id');
  assert.deepEqual(st.tasks.find((t) => t.id === 'T1').gates, ['ui-fidelity', 'regression']); assert.equal(st.run.domain, 'frontend'); assert.equal(st.version, '1.2.1');
  const gen = orchIn(R, 'S1', 'set', 'T1', 'RUNNING', '--agent', 'general-purpose');
  assert.notEqual(gen.code, 0); assert.match(gen.err, /assigned to 'ui-implementation-engineer'/);
  assert.equal(orchIn(R, 'S1', 'set', 'T1', 'RUNNING', '--agent', 'ui-implementation-engineer').code, 0);
  // SubagentStart of a generic agent while a specialist task runs → agent_mismatch telemetry
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'g1', agent_type: 'general-purpose' });
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'u1', agent_type: 'ui-implementation-engineer' });
  const log = logOf(R, 'S1');
  assert.match(log, /"type":"agent_mismatch".*"running_assigned":\["T1:ui-implementation-engineer"\]/);
  assert.match(log, /"agent_type":"ui-implementation-engineer","source":"hook-measured","pool":"frontend"/);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- cross-repo
test('cross-repo: only authorized repos are governed and writable; linked entries let hooks in the other repo enforce the run', () => {
  const BE = mkBackend('x-be'), FE = mkWeb('x-fe'), OTHER = mkRepo('x-other');
  const init = orchIn(BE, 'S1', 'init', '--objective', 'contract change', '--intent', 'develop', '--domain', 'fullstack', '--repos', `be=.,fe=${FE}`);
  assert.equal(init.code, 0, init.err); assert.deepEqual(Object.keys(init.json.authorized_repos).sort(), ['be', 'fe']);
  assert.equal(orchIn(BE, 'S1', 'add', '--id', 'C1', '--title', 'contract', '--capability', 'contract', '--contract', 'orders', '--repo', 'be', '--writes', 'api/**', '--agent', 'api-contract-specialist').code, 0);
  assert.equal(orchIn(BE, 'S1', 'add', '--id', 'F1', '--title', 'client', '--repo', 'fe', '--contract', 'orders', '--deps', 'C1', '--writes', 'src/api/**', '--agent', 'api-integration-specialist').code, 0);
  assert.equal(orchIn(BE, 'S1', 'add', '--id', 'B1', '--title', 'endpoint', '--repo', 'be', '--writes', 'src/orders/**', '--agent', 'api-engineer').code, 0);
  assert.equal(orchIn(BE, 'S1', 'set', 'C1', 'RUNNING').code, 0); assert.equal(orchIn(BE, 'S1', 'result', 'C1', '--status', 'COMPLETED').code, 0);
  assert.equal(orchIn(BE, 'S1', 'set', 'F1', 'RUNNING').code, 0); assert.equal(orchIn(BE, 'S1', 'set', 'B1', 'RUNNING').code, 0);
  // the run is visible from the frontend repo (linked ACTIVE entry), and its scope is relative to the fe repo
  assert.equal(orchIn(FE, 'S1', 'status', '--json').code, 0, 'linked run resolvable from the other repo');
  assert.ok(!denied(editAs(FE, 'src/api/client.ts', 'api-integration-specialist')), 'in-scope write in the authorized fe repo');
  assert.ok(denied(editAs(FE, 'src/pages/Orders.tsx', 'api-integration-specialist')), 'out-of-scope write in fe denied');
  assert.ok(denied(editAs(FE, 'src/orders/service.js', 'api-engineer')), 'be task scope does not apply inside the fe repo');
  assert.ok(!denied(editAs(BE, 'src/orders/service.js', 'api-engineer')), 'be task writes in be');
  const un = editAs(OTHER, path.join(OTHER, 'src/a/x.ts'), 'api-engineer');
  assert.ok(!denied(un), 'cwd elsewhere: the run is not found from an unrelated repo, so it is not governed there');
  const un2 = editAs(BE, path.join(OTHER, 'src/a/x.ts'), 'api-engineer');
  assert.ok(denied(un2), 'subagent write into an unauthorized repo denied'); assert.match(reason(un2), /not an authorized repository/);
  const m = editAs(BE, path.join(OTHER, 'src/a/x.ts'), undefined);
  assert.ok(denied(m), 'V1.2.1: main session needs user approval for an unauthorized repo'); assert.match(reason(m), /approve ABE-R1-/);
  assert.match(logOf(BE, 'S1'), /unauthorized-repo/); assert.match(logOf(BE, 'S1'), /repo-approval-required/);
  // advise: contract ownership is established and consumers depend on it
  const adv = orchIn(BE, 'S1', 'advise').json; assert.deepEqual(adv.contracts[0], { contract: 'orders', owner: 'C1', status: 'COMPLETED', consumers: ['F1'] });
  assert.equal(orchIn(BE, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  assert.equal(orchIn(FE, 'S1', 'status').code, 1, 'linked entry released on close');
});

test('worktree isolation is verified at write time: isolated tasks write only inside a linked worktree', () => {
  const R = mkRepo('wt12');
  const WT = path.join(tmp, 'wt12-feature');
  execFileSync('git', ['worktree', 'add', '-q', WT, '-b', 'feature'], { cwd: R, stdio: 'ignore' });
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'feat', '--intent', 'develop').code, 0);
  assert.equal(orchIn(R, 'S1', 'add', '--id', 'W1', '--title', 'a', '--writes', 'src/a/**', '--agent', 'ui-implementation-engineer', '--isolation', 'worktree').code, 0);
  assert.equal(orchIn(R, 'S1', 'set', 'W1', 'RUNNING').code, 0);
  const main = editAs(R, 'src/a/x.ts', 'ui-implementation-engineer');
  assert.ok(denied(main), 'flagged isolated but writing into the main checkout'); assert.match(reason(main), /worktree-isolated/);
  assert.ok(!denied(editAs(WT, 'src/a/x.ts', 'ui-implementation-engineer')), 'inside the real worktree: allowed');
  const wts = orchIn(R, 'S1', 'worktrees').json;
  assert.equal(wts.length, 2); assert.equal(wts.find((x) => x.main).safe_to_remove, false);
  w(WT, 'src/a/new.ts', 'unintegrated');
  assert.equal(orchIn(R, 'S1', 'worktrees').json.find((x) => !x.main).safe_to_remove, false, 'dirty worktree is not safe to remove');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- hardening
test('hook gating fail-safe: missing markers are re-created by orch mutations and by the prompt hook; stale runs re-armed by resume', async () => {
  const L = await lib();
  const R = mkRepo('heal');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  const gone = () => { fs.rmSync(L.MARKER_ANY, { force: true }); fs.rmSync(L.MARKER_RO, { force: true }); };
  gone(); assert.equal(orchIn(R, 'S1', 'decide', '--text', 'scope fixed').code, 0);
  assert.ok(fs.existsSync(L.MARKER_ANY) && fs.existsSync(L.MARKER_RO), 'any orch state change heals both markers');
  gone(); hookIn(R, 'prompt', { session_id: 'S1', prompt: 'continue please' });
  assert.ok(fs.existsSync(L.MARKER_RO), 'prompt hook heals the read-only marker too (V1.1 healed only the any-marker)');
  // stale run: not enforced; resume re-arms it
  const q = path.join(runDirOf(R, 'S1'), 'TASK_QUEUE.json'); const st = JSON.parse(fs.readFileSync(q, 'utf8'));
  st.run.updated = st.run.created = '2026-01-01T00:00:00.000Z'; fs.writeFileSync(q, JSON.stringify(st));
  assert.ok(!denied(editAs(R, 'src/a/x.ts', undefined)), 'stale run is not enforced');
  assert.equal(orchIn(R, 'S1', 'resume', '--run', st.run.id).code, 0);
  assert.ok(denied(editAs(R, 'src/a/x.ts', undefined)), 'resume re-arms read-only protection');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

test('read-only shell guard V1.2: formatters, generators, installers and DB mutations denied; checks and test runs allowed', () => {
  const R = mkRepo('guard12');
  const sh = (command) => hookIn(R, 'pretool-shell', { session_id: 'S1', tool_name: 'Bash', tool_input: { command } });
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  for (const c of ['npx prettier --write src', 'npx eslint src --fix', 'black src', 'gofmt -w .', 'npx prisma migrate dev', 'npx prisma generate', 'npx playwright install chromium',
    'openapi-generator-cli generate -i api.yaml -g typescript', 'psql -c "DROP TABLE orders"', 'mysql -e "delete from users"', 'docker compose down -v', 'flyway migrate', 'npx create-next-app x'])
    assert.ok(denied(sh(c)), `should deny: ${c}`);
  for (const c of ['npx prettier --check src', 'npx eslint src', 'npx playwright test --reporter=line', 'psql -c "select count(*) from orders"', 'npx vitest run', 'npx tsc --noEmit', 'black --check src', 'npm run build'])
    assert.ok(!denied(sh(c)), `should allow: ${c}`);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- resources
test('resource classification and weighted heavy slots (exec --auto)', async () => {
  const L = await lib();
  const c = (x) => L.classifyCommand(x);
  assert.deepEqual([c('npx playwright test').kind, c('npx playwright test').weight], ['browser-tests', 2]);
  assert.equal(c('mvn -q verify').kind, 'jvm-build'); assert.equal(c('./gradlew build').kind, 'jvm-build'); assert.equal(c('pnpm build').kind, 'frontend-build');
  assert.equal(c('npm run dev').kind, 'dev-server'); assert.equal(c('npx tsc --noEmit').kind, 'typecheck'); assert.equal(c('docker compose up -d db').weight, 2);
  assert.equal(c('k6 run load.js').kind, 'load-test'); assert.equal(c('git status').heavy, false); assert.equal(c('node --test test/a.test.js').heavy, false);
  assert.equal(c('npx playwright --version').heavy, false);
  const R = mkRepo('slots');
  const slots = path.join(STATE, '.slots'); fs.mkdirSync(slots, { recursive: true });
  const held = path.join(slots, `${process.pid}.slot`);
  fs.writeFileSync(held, JSON.stringify({ pid: process.pid, since: new Date().toISOString(), weight: 1 }));
  const env = { ...base, ABE_HEAVY_SLOTS: '2' };
  const run = (...a) => spawnSync(process.execPath, [ORCH, 'exec', ...a], { cwd: R, env, encoding: 'utf8' });
  const blocked = run('--auto', '--wait-min', '0.03', '--', 'node', '-e', '0', 'playwright', 'test');
  assert.match(blocked.stderr, /no heavy slot free/, 'weight-2 job cannot join a held weight-1 slot under cap 2');
  assert.equal(run('--auto', '--wait-min', '0.03', '--', 'node', '-e', '0', 'git', 'status').status, 0, 'light command needs no slot');
  fs.rmSync(held);
  const ok = run('--auto', '--wait-min', '0.03', '--', 'node', '-e', '0', 'playwright', 'test'); assert.equal(ok.status, 0, ok.stderr);
  assert.equal(fs.readdirSync(slots).filter((f) => f.endsWith('.slot')).length, 0, 'slot released');
});

// ---------------------------------------------------------------- advise + context freshness
test('advise V1.2: missing contract dependency, duplicate assignment, generic agent, domains, coordinator profiles', () => {
  const R = mkRepo('adv12');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'fs feature', '--intent', 'develop', '--domain', 'fullstack').code, 0);
  const tasks = [
    { id: 'C1', title: 'contract', capability: 'contract', contract: 'orders', agent: 'api-contract-specialist', domain: 'backend', writes: ['api/**'] },
    { id: 'B1', title: 'endpoint', agent: 'api-engineer', domain: 'backend', contract: 'orders', deps: ['C1'], writes: ['src/a/**'] },
    { id: 'F1', title: 'page', agent: 'ui-implementation-engineer', domain: 'frontend', contract: 'orders', writes: ['web/pages/**'] },
    { id: 'F2', title: 'page again', agent: 'ui-implementation-engineer', domain: 'frontend', writes: ['web/pages/**'], deps: ['C1'] },
    { id: 'G1', title: 'misc', agent: 'general-purpose', domain: 'frontend' },
  ];
  const f = path.join(tmp, 'adv12.json'); fs.writeFileSync(f, JSON.stringify(tasks));
  assert.equal(orchIn(R, 'S1', 'add', '--file', f).code, 0);
  const a = orchIn(R, 'S1', 'advise').json;
  const W = a.warnings.join('\n');
  assert.match(W, /F1 consumes contract 'orders' but does not depend on its owner C1/);
  assert.match(W, /possible duplicate assignment: F1 and F2/);
  assert.match(W, /G1: assigned to generic 'general-purpose'/);
  assert.deepEqual(a.domains, { backend: 2, frontend: 3 });
  assert.ok(a.dispatch_plan.some((p) => p.task === 'C1' && p.agent === 'api-contract-specialist'));
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

test('context map freshness: ctx --refs records sources; resume flags the map STALE after a source changes', () => {
  const R = mkRepo('ctx12');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'x', '--intent', 'develop').code, 0);
  assert.equal(orchIn(R, 'S1', 'ctx', '--text', '# map\nsrc/a/x.ts: thing', '--refs', 'src/a/x.ts').code, 0);
  assert.match(orchIn(R, 'S1', 'resume').out, /context\.md\s+\(fresh\)/);
  const f = path.join(R, 'src/a/x.ts'); fs.writeFileSync(f, 'changed'); const t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);
  assert.match(orchIn(R, 'S1', 'resume').out, /STALE: src\/a\/x\.ts/);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- performance intelligence
test('evaluator V1.2: domain/scheduling/quality metrics, filters never replace the full report, old runs still evaluate', async () => {
  const R = mkRepo('perf12');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'fs', '--intent', 'develop', '--domain', 'fullstack', '--perf-mode', 'passive').code, 0);
  const f = path.join(tmp, 'perf12.json');
  fs.writeFileSync(f, JSON.stringify([
    { id: 'C1', title: 'contract', domain: 'backend', capability: 'contract', contract: 'o', agent: 'api-contract-specialist', writes: ['api/**'] },
    { id: 'F1', title: 'page', domain: 'frontend', deps: ['C1'], contract: 'o', agent: 'ui-implementation-engineer', writes: ['web/**'] },
  ]));
  assert.equal(orchIn(R, 'S1', 'add', '--file', f).code, 0);
  for (const [id, agent] of [['C1', 'api-contract-specialist'], ['F1', 'ui-implementation-engineer']]) {
    assert.equal(orchIn(R, 'S1', 'set', id, 'RUNNING', '--agent', agent).code, 0);
    hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: id, agent_type: agent });
    hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: id, agent_type: agent });
    assert.equal(orchIn(R, 'S1', 'result', id, '--status', 'COMPLETED', '--evidence', 'tests PASS').code, 0);
  }
  orchIn(R, 'S1', 'event', 'contract_incompatibility', '--data', '{"task":"F1"}');
  const dir = runDirOf(R, 'S1');
  assert.equal(orchIn(R, 'S1', 'close').code, 0);
  const P = await perfLib();
  const ev = P.evaluateRun(dir);
  assert.equal(ev.domain, 'fullstack'); assert.deepEqual(ev.task_domains, { backend: 1, frontend: 1 }); assert.equal(ev.cross_domain_deps, 1); assert.equal(ev.contract_tasks, 2);
  assert.equal(ev.quality.done, 2); assert.equal(ev.quality.first_pass, 2); assert.equal(ev.quality.reported.contract_incompatibilities, 1);
  assert.ok(ev.scheduling.handoffs === 2 && ev.scheduling.critical_path_ms >= 0 && ev.scheduling.mean_queue_wait_ms >= 0);
  assert.deepEqual(ev.pools.starts, { cross: 1, frontend: 1 }); assert.equal(ev.generic_agent_starts, 0);
  // an old (V1.1-shaped) run without any V1.2 fields still evaluates
  const old = path.join(STATE, 'legacy-00000000', 'runs', '20261201-000000-old1'); fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'TASK_QUEUE.json'), JSON.stringify({ schema: 'abe/1', run: { id: '20261201-000000-old1', objective: 'legacy', intent: 'audit', mode: 'C', profile: 'balanced', readonly: true, status: 'COMPLETED', created: '2026-12-01T00:00:00Z', updated: '2026-12-01T01:00:00Z' }, tasks: [{ id: 'T1', status: 'COMPLETED', deps: [], writes: [], attempts: [], results: [] }], decisions: [] }));
  fs.writeFileSync(path.join(old, 'EXECUTION_LOG.jsonl'), JSON.stringify({ ts: '2026-12-01T00:10:00Z', type: 'agent_start', agent_type: 'auditor' }) + '\n');
  const evOld = P.evaluateRun(old); assert.equal(evOld.domain, 'unclassified'); assert.deepEqual(evOld.pools.starts, { shared: 1 });
  const full = orchIn(R, null, 'perf', 'report').json; assert.ok(full.runs >= 2);
  const latest = fs.readFileSync(path.join(PERF, 'reports', 'latest.md'), 'utf8');
  const filt = orchIn(R, null, 'perf', 'report', '--domain', 'fullstack').json;
  assert.ok(filt.runs >= 1 && filt.runs < full.runs, 'filter narrows the run set'); assert.match(filt.report, /filtered\.md$/);
  assert.equal(fs.readFileSync(path.join(PERF, 'reports', 'latest.md'), 'utf8'), latest, 'a filtered view never overwrites the full report');
  assert.match(fs.readFileSync(path.join(PERF, 'reports', 'filtered.md'), 'utf8'), /\| fullstack \| \d+ \|/);
  assert.ok(!fs.existsSync(path.join(PERF, 'advisor')), 'no AI advisor artefacts produced by routine evaluation');
});

test('orch shot: zero-install headless screenshots per viewport + rendered DOM with the system browser', { skip: !['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].some((p) => fs.existsSync(p)) && 'no system browser' }, () => {
  const W = path.join(tmp, 'shotfx'); w(W, 'index.html', '<!doctype html><p id=s>Loading</p><script>setTimeout(()=>{s.textContent="Ready"},30)</script>');
  const r = orchIn(W, null, 'shot', path.join(W, 'index.html'), '--viewports', '375,1024', '--out', path.join(W, 'out'));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.shots.map((s) => [s.viewport, s.ok]), [[375, true], [1024, true]]);
  assert.match(fs.readFileSync(r.json.dom, 'utf8'), /<p id="s">Ready<\/p>/, 'DOM after scripts ran');
  assert.match(r.json.level, /No interaction/);
});

test('orch browse: zero-install CDP scenario — type, click, assert, console + network capture, masked screenshot', { skip: !['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].some((p) => fs.existsSync(p)) && 'no system browser' }, () => {
  const W = path.join(tmp, 'browsefx');
  w(W, 'index.html', '<!doctype html><label>Email <input id=e></label><button id=b>Save</button><p id=o></p><script>b.onclick=()=>{o.textContent="Saved "+e.value;console.error("boom-check")}</script>');
  const url = 'file:///' + path.join(W, 'index.html').replace(/\\/g, '/');
  w(W, 'steps.json', JSON.stringify([{ goto: url }, { viewport: 375 }, { type: ['#e', 'secret@x.io'] }, { click: '#b' }, { assertText: ['#o', 'Saved'] }, { screenshot: 'after' }]));
  const r = orchIn(W, null, 'browse', '--steps', path.join(W, 'steps.json'), '--out', path.join(W, 'out'), '--mask', 'secret@x.io');
  assert.equal(r.code, 0, r.err || r.out);
  assert.ok(r.json.ok, JSON.stringify(r.json).slice(0, 400));
  assert.ok(r.json.console.some((c) => /boom-check/.test(c.text)), 'console error captured');
  assert.ok(r.json.steps.every((s) => s.ok));
  const bad = orchIn(W, null, 'browse', '--steps', (w(W, 'bad.json', JSON.stringify([{ goto: url }, { assertText: ['#o', 'Never'] }])), path.join(W, 'bad.json')), '--timeout-ms', '1500');
  assert.equal(bad.code, 3, 'failed assertion → exit 3');
});

// ---------------------------------------------------------------- installer
test('installer: staged install into a disposable target preserves user config, verifies the registry, is idempotent and uninstalls cleanly', () => {
  const T = path.join(tmp, 'cfg'); fs.mkdirSync(path.join(T, 'agents'), { recursive: true });
  w(T, 'agents/ui-ux-specialist.md', '---\nname: ui-ux-specialist\ndescription: "my own designer agent"\ntools: Read\n---\nmine');
  w(T, 'agents/unrelated.md', '---\nname: unrelated\ndescription: "user agent"\n---\nx');
  w(T, 'settings.json', JSON.stringify({ model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-hook' }] }] } }));
  w(T, 'CLAUDE.md', '# my rules\nkeep me\n');
  const inst = (...a) => spawnSync(process.execPath, [INSTALL, '--target', T, ...a], { env: base, encoding: 'utf8' });
  let r = inst(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /skipped \(user-owned name clash\): ui-ux-specialist\.md/);
  assert.equal(fs.readFileSync(path.join(T, 'agents/ui-ux-specialist.md'), 'utf8').includes('mine'), true, 'user agent with the same name untouched');
  r = inst('--verify'); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /registry: 28 specialists/); assert.match(r.stdout, /version: 1\.2\.1/); assert.match(r.stdout, /WARNING: agents\/ui-ux-specialist\.md is user-owned/);
  assert.equal(inst().status, 0, 'second install (upgrade path)');
  const s = JSON.parse(fs.readFileSync(path.join(T, 'settings.json'), 'utf8'));
  assert.equal(s.model, 'opus'); assert.ok(s.hooks.PreToolUse.some((g) => g.hooks.some((h) => h.command === 'echo user-hook')), 'user hook kept');
  const abeHooks = Object.values(s.hooks).flat().flatMap((g) => g.hooks).filter((h) => [h.command, ...(h.args || [])].join(' ').includes('abe-hook.mjs'));
  assert.equal(abeHooks.length, 8, 'no duplicated ABE hook entries after reinstall');
  assert.match(fs.readFileSync(path.join(T, 'CLAUDE.md'), 'utf8'), /keep me[\s\S]*ABE-OS:BEGIN[\s\S]*ABE OS 1\.2/);
  assert.ok(fs.readdirSync(path.join(T, 'backups')).length >= 1, 'install writes a backup (second-resolution stamp)');
  r = inst('--uninstall'); assert.equal(r.status, 0, r.stderr);
  const left = fs.readdirSync(path.join(T, 'agents')).sort(); assert.deepEqual(left, ['ui-ux-specialist.md', 'unrelated.md'], 'only ABE agents removed');
  assert.doesNotMatch(fs.readFileSync(path.join(T, 'CLAUDE.md'), 'utf8'), /ABE-OS/); assert.match(fs.readFileSync(path.join(T, 'CLAUDE.md'), 'utf8'), /keep me/);
  assert.ok(!fs.existsSync(path.join(T, 'skills/orchestrate')));
  const s2 = JSON.parse(fs.readFileSync(path.join(T, 'settings.json'), 'utf8')); assert.equal(s2.model, 'opus'); assert.equal(s2.hooks.PreToolUse.length, 1);
});

test('installer --restore: rolls ABE back to the version in a backup, removes newer ABE agents, keeps user config', () => {
  const T = path.join(tmp, 'cfg-restore'); fs.mkdirSync(T, { recursive: true });
  w(T, 'settings.json', JSON.stringify({ model: 'opus' })); w(T, 'CLAUDE.md', '# mine\n'); w(T, 'agents/unrelated.md', '---\nname: unrelated\ndescription: "user"\n---\n');
  const inst = (...a) => spawnSync(process.execPath, [INSTALL, '--target', T, ...a], { env: base, encoding: 'utf8' });
  assert.equal(inst().status, 0);
  fs.writeFileSync(path.join(T, 'skills/orchestrate/VERSION'), 'old\n'); fs.rmSync(path.join(T, 'agents/api-engineer.md'));   // simulate the previous version
  const t0 = Date.now(); while (Date.now() - t0 < 1100); assert.equal(inst().status, 0, 'upgrade');                          // distinct backup stamp
  const B = fs.readdirSync(path.join(T, 'backups')).sort().map((d) => path.join(T, 'backups', d)).find((d) => fs.existsSync(path.join(d, 'skills/orchestrate/VERSION')) && fs.readFileSync(path.join(d, 'skills/orchestrate/VERSION'), 'utf8').startsWith('old'));
  assert.ok(B, 'upgrade backup holds the previous version');
  const r = inst('--restore', B); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /removed \(not in backup\): api-engineer\.md/, 'OUT:' + r.stdout + ' ERR:' + r.stderr + ' B:' + B);
  assert.equal(fs.readFileSync(path.join(T, 'skills/orchestrate/VERSION'), 'utf8').trim(), 'old');
  assert.ok(!fs.existsSync(path.join(T, 'agents/api-engineer.md')) && fs.existsSync(path.join(T, 'agents/unrelated.md')));
  const s = JSON.parse(fs.readFileSync(path.join(T, 'settings.json'), 'utf8')); assert.equal(s.model, 'opus'); assert.equal(Object.values(s.hooks).flat().length, 8);
  assert.match(fs.readFileSync(path.join(T, 'CLAUDE.md'), 'utf8'), /# mine[\s\S]*ABE-OS:BEGIN/);
  assert.notEqual(inst('--restore', path.join(T, 'nope')).status, 0, 'refuses a non-backup directory');
});
