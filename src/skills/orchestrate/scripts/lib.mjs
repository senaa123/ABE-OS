// ABE OS shared library: state paths, locking, atomic IO, globbing, task graph logic.
// Zero dependencies. Node >= 18.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const IS_WIN = process.platform === 'win32';
export const STATE_ROOT = path.resolve(
  process.env.ABE_STATE_DIR || path.join(os.homedir(), '.claude', 'orchestration', 'state'));
export const MAX_ATTEMPTS = Number(process.env.ABE_MAX_ATTEMPTS || 3);

export const STATES = ['PENDING', 'READY', 'ASSIGNED', 'RUNNING', 'BLOCKED', 'REVIEW', 'REWORK',
  'VERIFIED', 'COMPLETED', 'FAILED', 'CANCELLED'];
export const DONE = new Set(['VERIFIED', 'COMPLETED']);
export const TERMINAL = new Set(['COMPLETED', 'CANCELLED', 'FAILED']);
export const ACTIVE_STATES = new Set(['ASSIGNED', 'RUNNING', 'REVIEW']);
const T = {
  PENDING: ['READY', 'ASSIGNED', 'BLOCKED', 'CANCELLED'],
  READY: ['PENDING', 'ASSIGNED', 'RUNNING', 'BLOCKED', 'CANCELLED'],
  ASSIGNED: ['RUNNING', 'READY', 'BLOCKED', 'CANCELLED', 'FAILED'],
  RUNNING: ['REVIEW', 'VERIFIED', 'COMPLETED', 'FAILED', 'BLOCKED', 'REWORK', 'READY'],
  REVIEW: ['VERIFIED', 'COMPLETED', 'REWORK', 'FAILED', 'BLOCKED'],
  REWORK: ['ASSIGNED', 'RUNNING', 'BLOCKED', 'FAILED', 'CANCELLED'],
  VERIFIED: ['COMPLETED', 'REWORK'],
  COMPLETED: ['REWORK'],
  BLOCKED: ['READY', 'PENDING', 'REWORK', 'CANCELLED', 'FAILED'],
  FAILED: ['READY', 'CANCELLED'],
  CANCELLED: [],
};
export const canTransition = (from, to) => (T[from] || []).includes(to);

// ---------- paths ----------
export const norm = (p) => {
  let s = path.resolve(p).replace(/\\/g, '/');
  return IS_WIN ? s.toLowerCase() : s;
};
// Resolves a linked git worktree (.git is a file 'gitdir: <main>/.git/worktrees/<name>') to its MAIN repository root,
// so state, enforcement and telemetry are shared between a repo and its worktrees (V1.1).
export function gitRootInfo(start) {
  let dir = path.resolve(start || process.cwd());
  for (;;) {
    const g = path.join(dir, '.git');
    let st = null; try { st = fs.statSync(g); } catch {}
    if (st?.isDirectory()) return { root: dir, worktree: null, main: dir };
    if (st?.isFile()) {
      try {
        const m = fs.readFileSync(g, 'utf8').match(/gitdir:\s*(.+)/);
        const gd = m && path.resolve(dir, m[1].trim());
        const w = gd && gd.replace(/\\/g, '/').match(/^(.*)\/\.git\/worktrees\/([^/]+)\/?$/);
        if (w) return { root: dir, worktree: w[2], main: path.resolve(w[1]) };
      } catch {}
      return { root: dir, worktree: null, main: dir };
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}
export function findProjectRoot(cwd) {
  const info = gitRootInfo(cwd);
  if (info) return info.main;
  let dir = path.resolve(cwd || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(cwd || process.cwd());
    dir = up;
  }
}
export function projectKey(root) {
  const n = norm(root);
  const base = path.basename(n).replace(/[^a-z0-9._-]/gi, '_').slice(0, 40) || 'root';
  return `${base}-${crypto.createHash('sha1').update(n).digest('hex').slice(0, 8)}`;
}
export const projectStateDir = (root) => path.join(STATE_ROOT, projectKey(root));
export const activeFile = (root) => path.join(projectStateDir(root), 'ACTIVE.json');
export const runDir = (root, runId) => path.join(projectStateDir(root), 'runs', runId);
export const isUnder = (p, dir) => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b + '/'); };

// ---------- io ----------
export const readJson = (f, dflt = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { try { fs.unlinkSync(tmp); } catch {} throw e; } sleep(25); }
  }
}
export function withLock(dir, fn, { staleMs = 30000, timeoutMs = 10000 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, '.lock');
  const start = Date.now();
  for (;;) {
    try { fs.mkdirSync(lock); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > staleMs) { fs.rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() - start > timeoutMs) throw new Error(`state lock busy: ${lock}`);
      sleep(20);
    }
  }
  try { return fn(); } finally { try { fs.rmSync(lock, { recursive: true, force: true }); } catch {} }
}
export function appendLog(dir, evt) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'EXECUTION_LOG.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ...evt }) + '\n');
}

// ---------- globs ----------
export function globToRegex(glob) {
  let g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { i++; if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { const j = g.indexOf('}', i); if (j < 0) { re += '\\{'; continue; }
      re += '(?:' + g.slice(i + 1, j).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|') + ')'; i = j; }
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  // a bare directory "src/a" or "src/a/" also covers everything below it
  if (!/[*?{]/.test(g)) re = re.replace(/\/$/, '') + '(?:/.*)?';
  return new RegExp('^' + re + '$', IS_WIN ? 'i' : '');
}
export const matchAny = (rel, globs) => (globs || []).some((g) => globToRegex(g).test(rel));
const staticPrefix = (g) => { const s = g.replace(/\\/g, '/').replace(/^\.\//, ''); const i = s.search(/[*?{]/); return (i < 0 ? s : s.slice(0, i)).toLowerCase(); };
// Conservative: true if two glob sets *could* match a common path.
export function globsOverlap(a, b) {
  for (const x of a || []) for (const y of b || []) {
    const px = staticPrefix(x), py = staticPrefix(y);
    const ex = !/[*?{]/.test(x), ey = !/[*?{]/.test(y);
    if (ex && ey) { const nx = px.replace(/\/$/, ''), ny = py.replace(/\/$/, ''); if (nx === ny || nx.startsWith(ny + '/') || ny.startsWith(nx + '/')) return true; continue; }
    if (px.startsWith(py) || py.startsWith(px)) return true;
  }
  return false;
}

// ---------- graph ----------
export function findCycle(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const color = new Map();
  const stack = [];
  const dfs = (id) => {
    color.set(id, 1); stack.push(id);
    for (const d of byId.get(id)?.deps || []) {
      if (!byId.has(d)) continue;
      if (color.get(d) === 1) return [...stack.slice(stack.indexOf(d)), d];
      if (!color.get(d)) { const c = dfs(d); if (c) return c; }
    }
    color.set(id, 2); stack.pop(); return null;
  };
  for (const t of tasks) if (!color.get(t.id)) { const c = dfs(t.id); if (c) return c; }
  return null;
}
export function dependents(tasks) {
  const m = new Map(tasks.map((t) => [t.id, []]));
  for (const t of tasks) for (const d of t.deps || []) m.get(d)?.push(t.id);
  return m;
}
export function downstreamCount(tasks) {
  const dep = dependents(tasks); const memo = new Map();
  const walk = (id, seen) => { for (const c of dep.get(id) || []) if (!seen.has(c)) { seen.add(c); walk(c, seen); } return seen; };
  for (const t of tasks) memo.set(t.id, walk(t.id, new Set()).size);
  return memo;
}
export function depsDone(task, tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return (task.deps || []).every((d) => DONE.has(byId.get(d)?.status));
}
// Promote PENDING→READY when deps are done; demote READY→PENDING when a dep regressed.
export function reconcile(tasks) {
  const changes = [];
  for (const t of tasks) {
    const ok = depsDone(t, tasks);
    if (t.status === 'PENDING' && ok) { t.status = 'READY'; changes.push([t.id, 'PENDING', 'READY']); }
    else if (t.status === 'READY' && !ok) { t.status = 'PENDING'; changes.push([t.id, 'READY', 'PENDING']); }
  }
  return changes;
}
export function readyQueue(tasks) {
  const ds = downstreamCount(tasks);
  const running = tasks.filter((t) => ACTIVE_STATES.has(t.status));
  return tasks.filter((t) => t.status === 'READY' || (t.status === 'REWORK' && depsDone(t, tasks)))
    .map((t) => ({
      id: t.id, title: t.title, expertise: t.expertise, critical: !!t.critical, priority: t.priority,
      unblocks: ds.get(t.id) || 0, status: t.status,
      conflictsWith: running.filter((r) => globsOverlap(t.writes, r.writes)).map((r) => r.id),
      score: (t.critical ? 1000 : 0) + (ds.get(t.id) || 0) * 10 + (6 - (t.priority || 3)),
    }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
export function validateState(st) {
  const errs = [];
  const ids = new Set();
  for (const t of st.tasks) {
    if (ids.has(t.id)) errs.push(`duplicate task id ${t.id}`); ids.add(t.id);
    if (!STATES.includes(t.status)) errs.push(`${t.id}: unknown status ${t.status}`);
  }
  for (const t of st.tasks) for (const d of t.deps || []) if (!ids.has(d)) errs.push(`${t.id}: unknown dependency ${d}`);
  const cyc = findCycle(st.tasks); if (cyc) errs.push(`dependency cycle: ${cyc.join(' -> ')}`);
  for (const t of st.tasks) if (ACTIVE_STATES.has(t.status) && !depsDone(t, st.tasks)) errs.push(`${t.id}: ${t.status} but dependencies not done`);
  const run = st.tasks.filter((t) => t.status === 'RUNNING');
  for (let i = 0; i < run.length; i++) for (let j = i + 1; j < run.length; j++)
    if (globsOverlap(run[i].writes, run[j].writes)) errs.push(`write-scope overlap between RUNNING ${run[i].id} and ${run[j].id}`);
  return errs;
}

// ---------- active runs (V1.1: several per project, isolated per owning session) ----------
// ACTIVE.json v2: { run_id: <latest, kept for V1 readers>, since, runs: { <runId>: { session: <id|null>, since } } }
// A V1 file ({ run_id, since }) is read as one run without an owner. Unowned runs apply to every session (V1 behaviour).
export function readActiveMap(root) {
  const a = readJson(activeFile(root));
  if (!a) return {};
  if (a.runs && typeof a.runs === 'object') return { ...a.runs };
  return a.run_id ? { [a.run_id]: { session: null, since: a.since } } : {};
}
export function writeActiveMap(root, runs) {
  const ids = Object.keys(runs);
  const f = activeFile(root);
  if (!ids.length) { try { fs.rmSync(f, { force: true }); } catch {} return; }
  const latest = ids.sort((x, y) => String(runs[y].since).localeCompare(String(runs[x].since)))[0];
  atomicWrite(f, JSON.stringify({ run_id: latest, since: runs[latest].since, runs }, null, 2));
}
export const isStale = (st) => { const h = Number(process.env.ABE_STALE_HOURS || 12); return h > 0 && Date.now() - Date.parse(st.run.updated || st.run.created) > h * 3600e3; };
// Active runs that apply to `session`: owned by it, or unowned. Runs owned by other sessions are invisible (isolation).
export function activeRunsFor(cwd, session) {
  const root = findProjectRoot(cwd);
  const out = [];
  for (const [id, meta] of Object.entries(readActiveMap(root))) {
    if (meta?.session && session && meta.session !== session) continue;
    // no session id (e.g. a hook payload without one): see every run, so enforcement fails safe
    const dir = runDirOf(root, id, meta);
    const st = readJson(path.join(dir, 'TASK_QUEUE.json'));
    if (!st || st.run?.status !== 'ACTIVE' || isStale(st)) continue;
    // root = the run's home project (write scopes are relative to its repos); linked = found via another authorized repo
    out.push({ root: st.run.project_root ? path.resolve(st.run.project_root) : root, dir, st, owned: !!meta?.session, linked: !!meta?.dir });
  }
  return out.sort((a, b) => (b.owned - a.owned) || String(b.st.run.updated).localeCompare(String(a.st.run.updated)));
}
// Backward-compatible single lookup: the most relevant active run for this session (owned first).
export function loadActive(cwd, session) { return activeRunsFor(cwd, session)[0] || null; }

// ---------- markers: let hook launchers skip Node entirely when nothing is active (V1.1 hook efficiency) ----------
export const MARKER_ANY = path.join(STATE_ROOT, '.abe-any-active');
export const MARKER_RO = path.join(STATE_ROOT, '.abe-readonly-active');
export function refreshMarkers() {
  let any = false, ro = false;
  try {
    for (const p of fs.readdirSync(STATE_ROOT)) {
      const a = readJson(path.join(STATE_ROOT, p, 'ACTIVE.json'));
      if (!a) continue;
      const runs = a.runs || (a.run_id ? { [a.run_id]: {} } : {});
      for (const id of Object.keys(runs)) {
        const st = readJson(path.join(runs[id]?.dir ? path.resolve(runs[id].dir) : path.join(STATE_ROOT, p, 'runs', id), 'TASK_QUEUE.json'));
        if (st?.run?.status === 'ACTIVE' && !isStale(st)) { any = true; if (st.run.readonly) ro = true; }
      }
    }
  } catch {}
  const set = (f, on) => { try { if (on) { fs.mkdirSync(STATE_ROOT, { recursive: true }); fs.writeFileSync(f, new Date().toISOString()); } else fs.rmSync(f, { force: true }); } catch {} };
  set(MARKER_ANY, any); set(MARKER_RO, ro);
  return { any, readonly: ro };
}

// ---------- performance intelligence configuration (V1.1) ----------
// Precedence (highest first): run snapshot (set at init) > env ABE_PERF_MODE / ABE_TELEMETRY (session) >
// project override (<state>/<project>/perf-config.json) > global (<orchestration>/perf/config.json) > defaults.
export const PERF_ROOT = path.resolve(process.env.ABE_PERF_DIR || path.join(STATE_ROOT, '..', 'perf'));
export const PERF_MODES = ['disabled', 'passive', 'automatic', 'detailed'];
export const PERF_DEFAULTS = { mode: 'passive', telemetry: true, evaluation: 'manual', detailed: false, frequency: 'run-end', session_summaries: true };
export function modeFlags(mode) {
  return {
    disabled: { telemetry: false, evaluation: 'manual', detailed: false },
    passive: { telemetry: true, evaluation: 'manual', detailed: false },
    automatic: { telemetry: true, evaluation: 'auto', detailed: false },
    detailed: { telemetry: true, evaluation: 'auto', detailed: true },
  }[mode];
}
export const globalPerfFile = () => path.join(PERF_ROOT, 'config.json');
export const projectPerfFile = (root) => path.join(projectStateDir(root), 'perf-config.json');
export function resolvePerf({ root = null, run = null } = {}) {
  const layers = [['default', PERF_DEFAULTS], ['global', readJson(globalPerfFile(), {})]];
  if (root) layers.push(['project', readJson(projectPerfFile(root), {})]);
  const env = {};
  if (process.env.ABE_PERF_MODE && PERF_MODES.includes(process.env.ABE_PERF_MODE)) Object.assign(env, { mode: process.env.ABE_PERF_MODE, ...modeFlags(process.env.ABE_PERF_MODE) });
  if (process.env.ABE_TELEMETRY === '0' || process.env.ABE_TELEMETRY === '1') env.telemetry = process.env.ABE_TELEMETRY === '1';
  layers.push(['session-env', env]);
  if (run?.perf) layers.push(['run', run.perf]);
  const eff = {}; const source = {};
  for (const [name, l] of layers) for (const [k, v] of Object.entries(l || {})) if (v !== undefined && k !== 'updated') { eff[k] = v; source[k] = name; }
  return { ...eff, source };
}

// ---------- transcript usage parser (passive telemetry; no model calls) ----------
// Sums usage of assistant messages in a Claude Code transcript JSONL. Each API message can appear several times
// (one line per content block) with the same message.id, so usage is counted once per id.
export function transcriptUsage(file, { since = null, until = null } = {}) {
  const r = { messages: 0, input: 0, output: 0, cache_read: 0, cache_creation: 0, tool_uses: 0, tools: {}, models: {}, first: null, last: null, bytes: 0 };
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  r.bytes = text.length;
  const seen = new Set();
  for (const line of text.split('\n')) {
    if (!line || line.indexOf('"assistant"') < 0) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type !== 'assistant' || !m.message) continue;
    if (since && m.timestamp && m.timestamp < since) continue;
    if (until && m.timestamp && m.timestamp > until) continue;
    if (m.timestamp) { if (!r.first || m.timestamp < r.first) r.first = m.timestamp; if (!r.last || m.timestamp > r.last) r.last = m.timestamp; }
    for (const c of m.message.content || []) if (c?.type === 'tool_use') { r.tool_uses++; r.tools[c.name] = (r.tools[c.name] || 0) + 1; }
    const id = m.message.id || m.uuid;
    if (seen.has(id)) continue; seen.add(id);
    const u = m.message.usage || {};
    r.messages++; r.input += u.input_tokens || 0; r.output += u.output_tokens || 0;
    r.cache_read += u.cache_read_input_tokens || 0; r.cache_creation += u.cache_creation_input_tokens || 0;
    if (m.message.model) r.models[m.message.model] = (r.models[m.message.model] || 0) + 1;
  }
  return r;
}
// Append to a JSONL file with size-based rotation (keeps storage bounded).
export function appendJsonl(file, obj, maxBytes = 5 * 2 ** 20) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.statSync(file).size > maxBytes) fs.renameSync(file, file.replace(/\.jsonl$/, `.${Date.now()}.jsonl`)); } catch {}
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...obj }) + '\n');
}

// =====================================================================================================================
// V1.2: registry, multi-domain router, project detection, command classification, cross-repo links, marker self-heal
// =====================================================================================================================
export const ABE_VERSION = '1.2.1';
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
let _reg = null;
export function loadRegistry() {
  if (!_reg) _reg = readJson(path.join(HERE, '..', 'core', 'registry.json'), { specialists: {}, pools: {}, aliases: {}, generic_agent_types: [] });
  return _reg;
}
export const resolveAgent = (id) => loadRegistry().aliases?.[id] || id;
export function poolOf(id) {
  const r = loadRegistry(); id = resolveAgent(id);
  for (const [p, ids] of Object.entries(r.pools || {})) if (ids.includes(id)) return p;
  return null;
}
export const isGenericAgent = (t) => !!t && (loadRegistry().generic_agent_types || []).some((g) => g.toLowerCase() === String(t).toLowerCase());
// capabilities that never need write access: a task with one of these may not declare a write scope
export const READONLY_CAPS = new Set(['discover', 'audit', 'investigate', 'review', 'design', 'research']);

// ---------- multi-domain router (deterministic heuristic; the model decides) ----------
const R = (s) => new RegExp(s, 'i');
const INTENTS = [
  ['audit+remediate', R(String.raw`\baudit\w*\b.*\b(and|then)\b.*\b(fix|remediat\w*)|\b(fix|remediat\w*|resolve)\b.*\bconfirmed\b`)],
  ['acceptance', R(String.raw`\b(full[- ]system|system[- ]wide|end[- ]to[- ]end|full[- ]stack)\s+acceptance\b|\bacceptance (test|verification)s? (of|for) the (whole|entire|full)\b`)],
  ['audit', R(String.raw`\baudit\w*\b|\bproduction[- ]readiness\b|\bsecurity (review|assessment)\b|\breview (the|our) (architecture|codebase)\b`)],
  ['investigate', R(String.raw`\binvestigat\w*\b|\bintermittent\b|\broot[- ]cause\b|\bwhy (is|does|do)\b|\brace condition\b|\bdeadlock\b|\bmemory leak\b|\bdiagnos\w*\b`)],
  ['migrate', R(String.raw`\b(upgrade|migrat\w*|port)\b.*\b(framework|database|db|version|spring|hibernate|django|rails|node|java|\.net|orm|react|vue|angular|next(\.?js)?|webpack|vite)\b`)],
  ['perf', R(String.raw`\b(optimi[sz]\w*|performance|latency|throughput|slow(ness)?|core web vitals|lcp|inp|bundle size|re-?renders?|n\+1)\b`)],
  ['accessibility', R(String.raw`\baccessib\w*\b|\ba11y\b|\bwcag\b|\bscreen[- ]reader\b|\bkeyboard navigation\b`)],
  ['ui-design', R(String.raw`\b(ux|user experience|user journeys?|information architecture|usability|wireframes?|mock-?ups?|design (review|spec\w*|the (ui|interface|page|screen)))\b`)],
  ['design', R(String.raw`\b(design|architect\w*|propose)\b.*\b(system|architecture|service|module|change|boundar\w*|approach)\b`)],
  ['test', R(String.raw`\b(write|add|run|create)\b.*\b(tests?|test cases|e2e|coverage)\b|\btest (campaign|suite|coverage)\b`)],
  ['refactor', R(String.raw`\brefactor\w*\b|\brestructur\w*\b|\bclean ?up\b`)],
  ['document', R(String.raw`\b(generate|write|update|create)\b.*\b(doc(s|umentation)?|readme|runbook|guide)\b`)],
  ['research', R(String.raw`\b(compare|evaluate|which (library|framework)|is \S+ compatible|research)\b`)],
  ['infra', R(String.raw`\b(docker\w*|ci/?cd|pipelines?|github actions|kubernetes|k8s|helm|terraform|nginx|reverse proxy|deploy\w*)\b`)],
  ['fix', R(String.raw`\b(fix|bug|broken|failing|error in|regression)\b`)],
  ['develop', R(String.raw`\b(implement|build|create|add|develop|integrate|connect|wire up|make|change|update|adjust)\b`)],
  ['explain', R(String.raw`^\s*(explain|how does|what is|what does|walk me through|describe)\b`)],
];
const READONLY_INTENTS = new Set(['audit', 'investigate', 'design', 'research', 'explain', 'acceptance']);
// strong = domain-specific vocabulary; weak = ambiguous words that only count when the project has that domain
const FE_STRONG = R(String.raw`\b(css|scss|sass|tailwind|stylesheet|ui|frontend|front-end|react|vue|svelte|angular|next\.?js|nuxt|astro|components?|dashboard|layout|responsive|dark mode|theme|figma|screenshots?|browser|hydration|re-?renders?|core web vitals|lcp|bundle|storybook|playwright|cypress|modal|dialog|navbar|sidebar|button|tooltip|dropdown|accessib\w*|a11y|wcag|wireframes?|mock-?ups?|ux|visual|animation|typography|font)\b`);
const FE_WEAK = R(String.raw`\b(page|form|screen|view|style|design|interface|client|landing|card|table|chart|widget|spacing)\b`);
const BE_STRONG = R(String.raw`\b(backend|back-end|server[- ]side|endpoints?|controllers?|database|db|sql|postgres\w*|mysql|mongo\w*|redis|schema|migrations?|orm|jpa|hibernate|repository|transactions?|kafka|rabbitmq|queue|cron|background jobs?|workers?|spring|django|rails|express|fastify|nestjs|flask|fastapi|laravel|n\+1|throughput|connection pool|thread pool|state machine|domain model|business rules?|eligibility|idempoten\w*|microservices?|monolith)\b`);
const BE_WEAK = R(String.raw`\b(api|services?|auth\w*|jwt|token|session|validation|data|model|entity|logic|rule|server|latency|webhook|job|scheduling|scheduler)\b`);
const XD = R(String.raw`\b(full[- ]?stack|end[- ]to[- ]end|e2e|cross[- ]repo\w*|both repos|frontend and backend|backend and frontend|contracts?|openapi|swagger)\b`);
const CONTRACT = R(String.raw`\b(contracts?|openapi|swagger|schema change|breaking change|dtos?|request/response|response (shape|format))\b`);
const CROSS_REPO = R(String.raw`\b(cross[- ]repo\w*|both repos|separate repos|multi[- ]repo|(frontend|backend|web|api|client|server) repo(sitory)? (and|&) (the )?(frontend|backend|web|api|client|server) repo(sitory)?)\b`);
const API_INTEGRATION = R(String.raw`\b(api integration|integrat\w*|connect|wire up|consume|hook up|fetch\w* (data )?from)\b`);
const SIMPLE = R(String.raw`\b(simple|small|minor|tiny|quick|typo|tweak|adjust|rename|single|one-line|colou?r|padding|margin|font size|spacing|label|wording)\b`);
const BIG = R(String.raw`\b(whole|entire|all (modules|services|pages)|system[- ]wide|full[- ]system|across|complex|dashboard|end[- ]to[- ]end|production[- ]readiness|multiple|several|many|cross[- ]repo\w*|redesign|subsystem|platform|module)\b`);
const GREENFIELD = R(String.raw`\b(new|greenfield|from scratch)\b`);
const ADMIN = R(String.raw`\b(perf(ormance)?\s+(evaluator|telemetry|report)|evaluator\s+(on|off|status|report|mode|frequency)|telemetry\s+(on|off)|(turn|switch)\s+(on|off)\s+(the\s+)?(performance\s+)?(evaluator|evaluation|telemetry))\b`);
const SECURITY = R(String.raw`\b(security|auth\w*|session|cookies?|csrf|cors|xss|injection|permissions?|secrets?|tenant|jwt|password|credentials?)\b`);
const DATA = R(String.raw`\b(database|db|schema|migrations?|transactions?|data integrity|persistence|orm|sql)\b`);

// Administrative evaluator requests are short. A long brief that merely mentions the evaluator is not one (V1.1 bug).
export function isAdminPrompt(text) { const t = String(text || ''); return t.length <= 240 && ADMIN.test(t); }

export function route(text, detect = null) {
  const t = String(text || '');
  if (isAdminPrompt(t)) return { admin: true, intents: ['admin'], domain: 'admin', mode: 'A', specialists: [], gates: [], workflows: [], strategies: [], readonly: true };
  let intents = INTENTS.filter(([, re]) => re.test(t)).map(([k]) => k);
  if (intents.includes('audit+remediate')) intents = intents.filter((i) => i !== 'audit' && i !== 'fix');
  if (intents.includes('acceptance')) intents = intents.filter((i) => i !== 'test');
  if (intents.includes('explain') && intents.length > 1) intents = intents.filter((i) => i !== 'explain');
  const dominated = ['fix', 'perf', 'migrate', 'refactor', 'test', 'document', 'audit', 'audit+remediate', 'acceptance', 'investigate', 'accessibility', 'research', 'design', 'infra'];
  if (intents.length > 1 && intents.some((i) => dominated.includes(i))) intents = intents.filter((i) => i !== 'develop');
  if (!intents.length) intents = ['develop'];
  const has = (i) => intents.includes(i);
  const present = new Set(detect?.domains_present || []);
  const knowFe = !detect || present.has('frontend'), knowBe = !detect || present.has('backend');
  const feStrong = FE_STRONG.test(t), beStrong = BE_STRONG.test(t);
  const fe = (feStrong ? 2 : 0) + (knowFe && FE_WEAK.test(t) ? 1 : 0) + (has('accessibility') || has('ui-design') ? 2 : 0);
  const be = (beStrong ? 2 : 0) + (knowBe && BE_WEAK.test(t) ? 1 : 0);
  const crossRepo = CROSS_REPO.test(t);
  const contract = CONTRACT.test(t);
  const apiIntegration = API_INTEGRATION.test(t) && /\b(api|endpoints?|backend|server)\b/i.test(t) && (feStrong || FE_WEAK.test(t));
  let domain;
  if (has('acceptance') || crossRepo || /\bfull[- ]?stack\b|frontend and backend|backend and frontend/i.test(t)) domain = 'fullstack';
  else if (apiIntegration && !beStrong) domain = 'frontend';
  else if (fe >= 2 && be >= 2) domain = contract || XD.test(t) || (feStrong && beStrong) ? 'fullstack' : (fe >= be ? 'frontend' : 'backend');
  else if (fe >= 2 || (fe > be && fe > 0)) domain = 'frontend';
  else if (be > 0) domain = 'backend';
  else if (has('infra')) domain = 'infrastructure';
  else if (has('research')) domain = 'research';
  else if (has('document')) domain = 'documentation';
  else if (present.size === 1) domain = [...present][0];
  else domain = 'shared';
  if (domain === 'fullstack' && detect && present.size === 1 && !crossRepo && !has('acceptance') && !(detect.repos?.length > 1)) domain = [...present][0];   // a single-domain repo stays single-domain
  const big = BIG.test(t), simple = SIMPLE.test(t) && !big;
  const writes = !intents.every((i) => READONLY_INTENTS.has(i) || i === 'ui-design' || (i === 'accessibility' && /\baudit|review|check|assess/i.test(t)));
  const S = new Set();
  const add = (...ids) => ids.forEach((i) => S.add(i));
  const building = has('develop') || has('fix') || has('refactor') || has('audit+remediate') || has('migrate');
  const isFE = domain === 'frontend' || domain === 'fullstack', isBE = domain === 'backend' || domain === 'fullstack';
  // ---- specialist selection per domain ----
  if (isBE) {
    if (building && !(domain === 'fullstack' && !beStrong && !BE_WEAK.test(t) && !contract)) {
      if (/\b(endpoints?|api|rest|graphql|websocket|routes?|controllers?|dtos?|pagination|contracts?|response|request)\b/i.test(t)) add('api-engineer');
      if (/\b(business rules?|state machine|workflows?|eligib\w*|scheduling polic\w*|invariants?|domain model)\b/i.test(t)) add('domain-logic-specialist');
      if (/\b(schema|migrations?|index(es)?|sql|constraints?|tables?)\b/i.test(t) && domain !== 'frontend') add('database-specialist');
      if (/\b(orm|repository|jpa|hibernate|entit(y|ies)|transactions?|locking|persistence)\b/i.test(t)) add('data-persistence-engineer');
      if (![...S].some((s) => poolOf(s) === 'backend')) add('backend-engineer');
      if (big || S.size >= 2) add('backend-qa-engineer');
    }
    if (has('audit') || has('audit+remediate')) { add('auditor'); if (/\barchitect\w*\b/i.test(t)) add(domain === 'fullstack' ? 'architect' : 'backend-architect'); if (DATA.test(t)) add('database-specialist'); }
    if (has('perf') && (domain === 'backend' || beStrong)) add('performance-engineer');
    if (has('design') && domain === 'backend') add('backend-architect');
    if (has('test') && domain === 'backend') add('backend-qa-engineer');
  }
  if (isFE) {
    const ui = /\b(css|scss|style|tailwind|layout|responsive|components?|page|screen|dashboard|ui|theme|dark mode|animation|visual|design|typography|spacing|button|modal|dialog|card|chart|widget)\b/i.test(t);
    const logic = /\b(forms?|validation|state|store|interactions?|filter\w*|sort\w*|search|wizard|permissions?|realtime|real-time|websocket)\b/i.test(t);
    if (building && (domain === 'frontend' || feStrong || FE_WEAK.test(t))) {
      if (ui || (!logic && domain === 'frontend')) add('ui-implementation-engineer');
      if (logic) add('frontend-logic-engineer');
      if (has('ui-design') || ((big || GREENFIELD.test(t)) && ui && !simple && /\b(dashboard|page|screen|app|interface|redesign|ui)\b/i.test(t))) add('ui-ux-specialist');
      if (big && !simple) add('frontend-qa-engineer');
    }
    if (apiIntegration || (domain === 'fullstack' && building)) add('api-integration-specialist');
    if (has('ui-design')) add('ui-ux-specialist');
    if (has('accessibility')) add('accessibility-specialist');
    if (has('perf') && (domain === 'frontend' || feStrong)) add('frontend-performance-engineer');
    if ((has('audit') || has('design')) && /\barchitect\w*\b/i.test(t) && domain === 'frontend') add('frontend-architect');
    if (has('audit') && domain === 'frontend' && !has('accessibility')) add('auditor');
    if (has('test') && domain === 'frontend') add('frontend-qa-engineer');
  }
  if (domain === 'fullstack') {
    if (contract || crossRepo || (building && big)) add('api-contract-specialist');
    if (crossRepo || (building && big) || has('acceptance')) add('fullstack-integration-specialist');
    if (building) add('qa-engineer');
    if (has('acceptance')) add('qa-engineer', 'backend-qa-engineer', 'frontend-qa-engineer', 'security-specialist');
    if (crossRepo && (has('design') || contract)) add('architect');
    if (has('design')) add('architect');
  }
  if (has('investigate')) add('investigator');
  if (SECURITY.test(t) && (has('audit') || has('audit+remediate') || /\bsecurity\b/i.test(t))) add('security-specialist');
  if (has('research')) add('researcher');
  if (has('document')) add('documentation-specialist');
  if (has('infra')) add('infrastructure-engineer');
  if (has('test') && !['backend', 'frontend'].includes(domain)) add('qa-engineer');
  // ---- mode hint (router.md thresholds; profiles shift them) ----
  const n = S.size;
  let mode;
  if (has('audit') || has('audit+remediate') || has('migrate') || has('acceptance')) mode = big || domain === 'fullstack' || n >= 3 ? 'C' : 'B';
  else if (simple && n <= 2 && !crossRepo) mode = 'A';
  else if (crossRepo || n >= 4 || (big && n >= 3)) mode = 'C';
  else if (n >= 2 || big || apiIntegration || (has('investigate') && !simple)) mode = 'B';
  else mode = 'A';
  const specialists = mode === 'A' ? [] : [...S];
  if (mode === 'A' && apiIntegration) S.add('api-integration-specialist');
  // ---- conditional gates (quality-gates.md) ----
  const gates = ['requirements'];
  if (mode !== 'A' && (has('design') || big || domain === 'fullstack' || /\barchitect\w*\b/i.test(t))) gates.push('architecture');
  if (writes) gates.push('implementation');
  if (contract || apiIntegration || domain === 'fullstack') gates.push('contract');
  const accept = has('acceptance');
  if (SECURITY.test(t) || accept) gates.push('security');
  if ((DATA.test(t) && domain !== 'frontend') || (accept && (!detect || present.has('backend')))) gates.push('data-integrity');
  if (accept && (!detect || present.has('frontend'))) gates.push('ui-fidelity');
  else if (isFE && writes && building && /\b(ui|page|screen|components?|layout|css|style|dashboard|responsive|design|visual|theme|button|modal|colou?r|padding|margin|spacing)\b/i.test(t)) gates.push('ui-fidelity');
  if (has('accessibility') || (isFE && writes && GREENFIELD.test(t) && /\b(components?|forms?|dialog|modal|page|dashboard)\b/i.test(t))) gates.push('accessibility');
  if (has('perf')) gates.push('performance');
  if (accept || (writes && !(GREENFIELD.test(t) && !has('fix') && !has('refactor')))) gates.push('regression');
  gates.push('final-acceptance');
  // ---- workflows + strategies ----
  const WF = { develop: domain === 'frontend' ? 'frontend' : domain === 'fullstack' ? 'fullstack' : 'development', fix: domain === 'frontend' ? 'frontend' : domain === 'fullstack' ? 'fullstack' : 'development',
    audit: 'audit', 'audit+remediate': 'audit-remediation', investigate: 'investigation', design: 'design', 'ui-design': 'ui-ux-design', test: domain === 'frontend' ? 'frontend-verification' : 'testing',
    refactor: 'refactoring', migrate: 'migration', infra: 'infrastructure', perf: 'performance', research: 'research', document: 'documentation', accessibility: 'frontend-verification', acceptance: 'fullstack' };
  const workflows = mode === 'A' ? [] : [...new Set(intents.map((i) => WF[i]).filter(Boolean))];
  if (mode !== 'A' && gates.includes('ui-fidelity') && !workflows.includes('frontend-verification')) workflows.push('frontend-verification');
  const strategies = [];
  if (mode !== 'A' && n >= 3) strategies.push('parallel-discovery');
  if (gates.includes('contract') && writes && domain === 'fullstack') strategies.push('contract-first', 'incremental-integration');
  if (has('investigate') && !simple) strategies.push(domain === 'fullstack' ? 'collaborative-cross-domain-investigation' : 'competing-hypotheses');
  if (gates.includes('ui-fidelity') && mode !== 'A') strategies.push('iterative-ui-refinement');
  if (writes && mode !== 'A' && n >= 2) strategies.push('parallel-implementation');
  if (mode !== 'A' && (gates.includes('security') || has('audit+remediate'))) strategies.push('independent-verification');
  if (gates.includes('regression') && mode !== 'A') strategies.push('risk-based-regression');
  if (mode === 'A') strategies.push('direct');
  return { admin: false, intents, domain, cross_repo: crossRepo, mode, specialists, candidates: mode === 'A' ? [...S] : [], gates, workflows, strategies, readonly: !writes,
    evidence: 'heuristic: keyword signals + cached project detection; the orchestrator decides' };
}

// ---------- project detection (stack, domains, verification tooling, design + contract context) ----------
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'out', 'coverage', 'venv', '__pycache__', 'bin', 'obj']);
const FE_DEPS = { react: 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@sveltejs/kit': 'SvelteKit', '@angular/core': 'Angular', 'solid-js': 'Solid', astro: 'Astro', preact: 'Preact', lit: 'Lit', '@remix-run/react': 'Remix', vite: 'Vite' };
const BE_NODE = { express: 'Express', fastify: 'Fastify', '@nestjs/core': 'NestJS', koa: 'Koa', '@hapi/hapi': 'hapi', hono: 'Hono', prisma: 'Prisma', typeorm: 'TypeORM', sequelize: 'Sequelize', mongoose: 'Mongoose', 'drizzle-orm': 'Drizzle', knex: 'Knex' };
const TOOL_DEPS = { '@playwright/test': 'playwright', playwright: 'playwright', cypress: 'cypress', vitest: 'vitest', jest: 'jest', '@testing-library/react': 'testing-library', '@testing-library/vue': 'testing-library', '@testing-library/dom': 'testing-library',
  storybook: 'storybook', 'axe-core': 'axe', '@axe-core/playwright': 'axe', 'jest-axe': 'axe', pa11y: 'pa11y', 'eslint-plugin-jsx-a11y': 'eslint-a11y', lighthouse: 'lighthouse',
  chromatic: 'visual-regression', backstopjs: 'visual-regression', loki: 'visual-regression', typescript: 'typescript', eslint: 'eslint', prettier: 'prettier', puppeteer: 'puppeteer', webdriverio: 'webdriverio', mocha: 'mocha', supertest: 'supertest' };
const DS_DEPS = { tailwindcss: 'Tailwind', '@mui/material': 'MUI', antd: 'Ant Design', '@chakra-ui/react': 'Chakra', 'styled-components': 'styled-components', '@emotion/react': 'Emotion', bootstrap: 'Bootstrap', '@radix-ui/react-slot': 'Radix', vuetify: 'Vuetify', '@angular/material': 'Angular Material', sass: 'Sass' };
const MANIFESTS = { 'pom.xml': 'Maven', 'build.gradle': 'Gradle', 'build.gradle.kts': 'Gradle', 'go.mod': 'Go', 'Cargo.toml': 'Cargo', 'pyproject.toml': 'Python', 'requirements.txt': 'Python', Gemfile: 'Ruby', 'composer.json': 'PHP', 'mix.exs': 'Elixir' };
function scanTree(root, maxDepth = 3) {
  const files = [];
  const walk = (dir, d) => {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents.slice(0, 500)) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && d < maxDepth) walk(p, d + 1); }
      else files.push(path.relative(root, p).replace(/\\/g, '/'));
    }
  };
  walk(root, 0); return files;
}
function fingerprintOf(root, files) {
  const h = crypto.createHash('sha1');
  try { h.update(fs.readdirSync(root).sort().join('|')); } catch {}
  for (const f of files) { try { const s = fs.statSync(path.join(root, f)); h.update(`${f}:${s.size}:${Math.round(s.mtimeMs)}`); } catch { h.update(`${f}:-`); } }
  return h.digest('hex').slice(0, 16);
}
export function detectProject(root, { refresh = false, cache = true } = {}) {
  root = path.resolve(root);
  const cf = path.join(projectStateDir(root), 'detect.json');
  const prev = cache && !refresh ? readJson(cf) : null;
  if (prev?.key_files && prev.version === ABE_VERSION && prev.fingerprint === fingerprintOf(root, prev.key_files)) return { ...prev, cached: true };
  const all = scanTree(root);
  const base = (f) => f.split('/').pop();
  const key = all.filter((f) => base(f) === 'package.json' || MANIFESTS[base(f)] || /\.(csproj|sln)$/.test(f) || /^(pnpm-workspace\.yaml|turbo\.json|nx\.json|lerna\.json|components\.json|CLAUDE\.md)$/.test(base(f)) || /(^|\/)(docker-compose[^/]*\.ya?ml|Dockerfile)$/.test(f));
  const out = { version: ABE_VERSION, root, detected: new Date().toISOString(), languages: [], build: [], package_managers: [], frameworks: { frontend: [], backend: [] },
    domains_present: [], test_tooling: [], design_system: [], design_refs: [], contracts: [], monorepo: null, docker: false, docs: [], scripts: {}, key_files: key };
  const push = (arr, v) => { if (v && !arr.includes(v)) arr.push(v); };
  for (const f of key) {
    const b = base(f);
    if (MANIFESTS[b]) { push(out.build, MANIFESTS[b]); push(out.frameworks.backend, MANIFESTS[b] === 'Maven' || MANIFESTS[b] === 'Gradle' ? 'JVM' : MANIFESTS[b]); }
    if (/\.(csproj|sln)$/.test(f)) { push(out.build, 'dotnet'); push(out.frameworks.backend, '.NET'); }
    if (/^(pnpm-workspace\.yaml|turbo\.json|nx\.json|lerna\.json)$/.test(b)) out.monorepo = b;
    if (/Dockerfile$|docker-compose/.test(f)) out.docker = true;
    if (b === 'components.json') push(out.design_system, 'shadcn/ui');
    if (b === 'package.json') {
      const pj = readJson(path.join(root, f), {}); const deps = { ...pj.dependencies, ...pj.devDependencies, ...pj.peerDependencies };
      if (pj.workspaces) out.monorepo ||= 'npm-workspaces';
      for (const [d, n] of Object.entries(FE_DEPS)) if (deps[d]) push(out.frameworks.frontend, n);
      for (const [d, n] of Object.entries(BE_NODE)) if (deps[d]) push(out.frameworks.backend, n);
      for (const [d, n] of Object.entries(TOOL_DEPS)) if (deps[d]) push(out.test_tooling, n);
      if (Object.keys(deps).some((k) => k.startsWith('@storybook/'))) push(out.test_tooling, 'storybook');
      for (const [d, n] of Object.entries(DS_DEPS)) if (deps[d]) push(out.design_system, n);
      push(out.languages, deps.typescript ? 'TypeScript' : 'JavaScript');
      push(out.build, 'node');
      const dir = path.dirname(path.join(root, f));
      for (const [lock, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm'], ['bun.lockb', 'bun'], ['bun.lock', 'bun']]) if (fs.existsSync(path.join(dir, lock))) push(out.package_managers, pm);
      if (pj.scripts) out.scripts[f] = Object.fromEntries(Object.entries(pj.scripts).filter(([k]) => /^(build|test|lint|typecheck|type-check|e2e|test:e2e|storybook|dev|start|preview)$/.test(k)).slice(0, 10));
    }
  }
  for (const [lang, re] of [['Java/Kotlin', /\.(java|kt)$/], ['Python', /\.py$/], ['Go', /\.go$/], ['C#', /\.cs$/], ['Rust', /\.rs$/], ['PHP', /\.php$/], ['Ruby', /\.rb$/]]) if (all.some((f) => re.test(f))) push(out.languages, lang);
  if (all.some((f) => /\.(vue|svelte|jsx|tsx)$/.test(f)) && !out.frameworks.frontend.length) push(out.frameworks.frontend, 'components (framework unidentified)');
  if (!out.frameworks.frontend.length && all.some((f) => /(^|\/)(public|static|www|web|site)\/[^/]*\.html?$/.test(f) || /^index\.html?$/.test(f))) push(out.frameworks.frontend, 'static HTML');
  for (const f of all) {
    if (/(openapi|swagger|asyncapi)[^/]*\.(ya?ml|json)$/i.test(f) || /\.(graphql|gql|proto)$/i.test(f)) push(out.contracts, f);
    if (/(^|\/)(tokens?|design-tokens|theme)[^/]*\.(json|js|ts|css|scss)$/i.test(f) || /tailwind\.config\.[cm]?[jt]s$/.test(f)) push(out.design_system, `tokens:${f}`);
    if ((/(^|\/)(design|designs|figma|mockups?|wireframes?)\//i.test(f) && /\.(png|jpe?g|webp|svg|pdf|md)$/i.test(f)) || /\.fig$/i.test(f)) push(out.design_refs, f);
    if (/(^|\/)(docs?|documentation|adr)\/[^/]+\.md$/i.test(f) || /^(README|ARCHITECTURE|CONTRIBUTING)[^/]*\.md$/i.test(f)) push(out.docs, f);
    const cfg = f.match(/(?:^|\/)(playwright|cypress|vitest|jest)\.config\.[cm]?[jt]s$/); if (cfg) push(out.test_tooling, cfg[1]);
  }
  out.design_refs = out.design_refs.slice(0, 20); out.docs = out.docs.slice(0, 30); out.contracts = out.contracts.slice(0, 20);
  if (out.frameworks.frontend.length) out.domains_present.push('frontend');
  if (out.frameworks.backend.length) out.domains_present.push('backend');
  // browser verification capability: project-installed runners first; a system browser alone is not a test runner
  const pkgDirs = [...new Set(key.filter((f) => base(f) === 'package.json').map((f) => path.dirname(path.join(root, f))))];
  const binHas = (n) => pkgDirs.some((d) => fs.existsSync(path.join(d, 'node_modules', '.bin', IS_WIN ? `${n}.cmd` : n)));
  const sysBrowser = IS_WIN ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p)) || null : null;
  const runner = (n) => (out.test_tooling.includes(n) ? (binHas(n) ? 'installed' : 'declared, not installed') : 'absent');
  out.browser = { playwright: runner('playwright'), cypress: runner('cypress'), system_browser: sysBrowser,
    session_tools: 'not visible to the CLI: check the session tool list for browser or Figma MCP tools' };
  const levels = ['source'];
  if (out.test_tooling.some((x) => ['vitest', 'jest', 'testing-library', 'mocha'].includes(x))) levels.push('unit-component');
  if (out.frameworks.backend.length) levels.push('api');
  if (out.browser.playwright === 'installed' || out.browser.cypress === 'installed') levels.push('browser', 'visual');
  if (out.test_tooling.some((x) => ['axe', 'pa11y', 'eslint-a11y', 'lighthouse'].includes(x))) levels.push('accessibility-automated');
  if (sysBrowser && !levels.includes('visual')) levels.push('visual-headless');   // orch shot: screenshots + rendered DOM, no interaction
  if (sysBrowser && !levels.includes('browser')) levels.push('browser-cdp');      // orch browse: scripted clicks/typing + console/network capture over CDP
  out.verification_levels = levels;
  out.fingerprint = fingerprintOf(root, key);
  if (cache) { try { atomicWrite(cf, JSON.stringify(out, null, 2)); } catch {} }
  return out;
}
export const cachedDetect = (root) => readJson(path.join(projectStateDir(root), 'detect.json'));

// ---------- command classification for the resource wrapper ----------
const HEAVY = [
  ['browser-tests', 2, /\b(playwright\s+test|cypress\s+run|wdio\s+run|testcafe)\b/i],
  ['docker', 2, /\bdocker(-compose|\s+compose)?\s+(build|up|run)\b/i],
  ['load-test', 2, /\b(k6\s+run|jmeter|artillery\s+run|autocannon|locust|gatling)\b/i],
  ['profiling', 1, /\b(lighthouse|clinic\s+(doctor|flame)|py-spy|dotnet-trace|async-profiler)\b/i],
  ['jvm-build', 1, /(^|[\s;&|/\\])(mvnw?|gradlew?)(\.cmd|\.bat)?(\s|$)/i],
  ['package-install', 1, /\b(npm|pnpm|yarn|bun)\s+(install|i|ci|add)\b|\bpip3?\s+install\b|\bpoetry\s+install\b/i],
  ['frontend-build', 1, /\b((npm|pnpm|yarn|bun)\s+(run\s+)?build|next\s+build|vite\s+build|nuxt\s+(build|generate)|ng\s+build|astro\s+build)\b|\bwebpack(\s|$)/i],
  ['dev-server', 1, /\b((npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview)|next\s+dev|vite\s+dev|ng\s+serve|nuxt\s+dev|storybook\s+dev)\b|\bvite\s*$/i],
  ['typecheck', 1, /\b(tsc|vue-tsc|svelte-check)\b/i],
  ['test-suite', 1, /\b((npm|pnpm|yarn|bun)\s+(run\s+)?test|jest|vitest|pytest|go\s+test\s+\.\/\.\.\.|dotnet\s+test|cargo\s+test|rspec|phpunit)\b/i],
];
export function classifyCommand(cmd) {
  const c = String(cmd || '');
  if (/--version\b|--help\b/.test(c)) return { heavy: false, kind: 'info', weight: 0 };
  for (const [kind, weight, re] of HEAVY) if (re.test(c)) return { heavy: true, kind, weight };
  return { heavy: false, kind: 'light', weight: 0 };
}

// ---------- cross-repo linking + marker self-heal ----------
// A cross-repo run lives in its home project's state. Every other authorized repo gets a linked ACTIVE entry
// ({ session, since, dir }) so hooks started from that repo find and enforce the same run.
export const runDirOf = (root, id, meta) => (meta?.dir ? path.resolve(meta.dir) : runDir(root, id));
// Hook launchers are gated on markers (V1.1 latency optimization). Protection must never depend on a marker that
// went missing, so every state mutation re-creates the markers its run needs (V1.2 hardening).
export function ensureMarkers(st) {
  if (st?.run?.status !== 'ACTIVE') return;
  try {
    fs.mkdirSync(STATE_ROOT, { recursive: true });
    if (!fs.existsSync(MARKER_ANY)) fs.writeFileSync(MARKER_ANY, new Date().toISOString());
    if (st.run.readonly && !fs.existsSync(MARKER_RO)) fs.writeFileSync(MARKER_RO, new Date().toISOString());
  } catch {}
}

// ======================================================================================================
// V1.2.1 instance-level specialist identity + approval-based repository authorization
// Native facts used (Claude Code 2.1.x, verified by payload capture): every subagent tool call carries agent_id +
// agent_type; the parent's Agent PreToolUse carries tool_use_id; the subagent meta file (<session>/subagents/
// agent-<id>.meta.json) records that toolUseId. Nothing here calls a model.
// ======================================================================================================
export const IDENTITY_FILE = 'IDENTITY.jsonl';
export const APPROVALS_FILE = 'APPROVALS.jsonl';
export const PROTECTED_STATE = [IDENTITY_FILE, APPROVALS_FILE];
export const TASK_TAG = /\bABE-TASK[:=\s]+([A-Za-z0-9_.-]+)/;
export function readJsonl(f) {
  let s = ''; try { s = fs.readFileSync(f, 'utf8'); } catch { return []; }
  const out = []; for (const l of s.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} } return out;
}
export function appendEvent(dir, file, evt) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, file), JSON.stringify({ ts: new Date().toISOString(), ...evt }) + '\n');
}
// canonical path: resolves junctions/symlinks/8.3 names through the nearest existing ancestor, then normalizes case
export function canon(p) {
  let abs = path.resolve(p); const rest = [];
  for (;;) {
    try { return norm(path.join(fs.realpathSync.native(abs), ...rest)); } catch {}
    const up = path.dirname(abs); if (up === abs) return norm(path.join(abs, ...rest));
    rest.unshift(path.basename(abs)); abs = up;
  }
}
export const typeMatches = (want, actual) => !!want && !!actual && (want === actual || actual.endsWith(':' + want) || want.endsWith(':' + actual));
const curAttempt = (t) => (t.attempts || []).length;
export const shortRun = (runId) => String(runId).split('-').pop();

// ---------- identity: append-only events folded on read (lock-free for concurrent hooks) ----------
export function identityState(dir) {
  const dispatches = new Map(), byAgent = new Map();
  for (const e of readJsonl(path.join(dir, IDENTITY_FILE))) {
    if (e.ev === 'dispatch') dispatches.set(e.tool_use_id, { ...e, agent_id: null });
    else if (e.ev === 'bind') {
      const d = e.tool_use_id ? dispatches.get(e.tool_use_id) : null; if (d) d.agent_id = e.agent_id;
      byAgent.set(e.agent_id, { iid: e.iid, agent_id: e.agent_id, type: e.type, task: e.task ?? null, attempt: e.attempt ?? null,
        tool_use_id: e.tool_use_id || null, parent: e.parent ?? null, depth: e.depth ?? null, session: e.session ?? null, source: e.source, bound: e.ts, ended: null });
    } else if (e.ev === 'end') { const i = byAgent.get(e.agent_id); if (i && !i.ended) i.ended = e.ts; }
  }
  return { dispatches, byAgent };
}
// Why an instance holds no write permission now (null = it may write within its task's scope)
export function instanceBlock(inst, st) {
  if (!inst) return 'unbound';
  if (inst.ended) return 'ended';
  if (!inst.task) return 'no-task';
  const t = st.tasks.find((x) => x.id === inst.task);
  if (!t) return 'no-task';
  if (!typeMatches(t.agent, inst.type)) return 'type-mismatch';
  if (t.status !== 'RUNNING') return 'task-not-running';
  if (curAttempt(t) !== inst.attempt) return 'stale-attempt';
  return null;
}
export const liveInstances = (st, id) => [...id.byAgent.values()].filter((i) => !instanceBlock(i, st));
// Task a dispatch belongs to: explicit ABE-TASK tag, else the only RUNNING task of that type with no live or pending holder
export function dispatchTask(st, id, subagentType, prompt) {
  const m = TASK_TAG.exec(String(prompt || ''));
  if (m) { const t = st.tasks.find((x) => x.id === m[1]); return t ? { task: t, source: 'tag' } : { task: null, source: 'tag-unknown', tag: m[1] }; }
  const held = new Set([...liveInstances(st, id).map((i) => `${i.task}#${i.attempt}`),
    ...[...id.dispatches.values()].filter((d) => !d.agent_id && d.task).map((d) => `${d.task}#${d.attempt}`)]);
  const c = st.tasks.filter((t) => t.status === 'RUNNING' && typeMatches(t.agent, subagentType) && !held.has(`${t.id}#${curAttempt(t)}`));
  return c.length === 1 ? { task: c[0], source: 'unique-task' } : { task: null, source: c.length ? 'ambiguous' : 'none', candidates: c.map((t) => t.id) };
}
export function recordDispatch(act, { tool_use_id, subagent_type, prompt, parent_agent_id, session }) {
  if (!tool_use_id || !subagent_type) return null;
  const id = identityState(act.dir);
  if (id.dispatches.has(tool_use_id)) return id.dispatches.get(tool_use_id);
  const r = dispatchTask(act.st, id, subagent_type, prompt);
  const t = r.task;
  const evt = { ev: 'dispatch', tool_use_id, type: subagent_type, task: t?.id || null,
    attempt: t && t.status === 'RUNNING' ? curAttempt(t) : null, parent: parent_agent_id || null, session: session || null, source: r.source,
    ...(r.candidates?.length ? { candidates: r.candidates } : {}), ...(r.tag ? { tag: r.tag } : {}) };
  appendEvent(act.dir, IDENTITY_FILE, evt);
  return evt;
}
// The native meta file of a subagent names the Agent tool_use_id that launched it.
export function agentMeta(transcriptPath, session, agentId) {
  if (!transcriptPath || !agentId) return null;
  const tp = path.resolve(transcriptPath);
  const dirs = path.basename(tp).startsWith('agent-') ? [path.dirname(tp)]
    : [path.join(path.dirname(tp), path.basename(tp, '.jsonl'), 'subagents'), ...(session ? [path.join(path.dirname(tp), session, 'subagents')] : [])];
  for (const d of dirs) { const m = readJson(path.join(d, `agent-${agentId}.meta.json`)); if (m) return m; }
  return null;
}
// Bind a native agent instance to one dispatch/task. Never guesses between candidates: ambiguous = no binding.
export function bindInstance(act, { agent_id, agent_type, transcript_path, session }, { allowInfer = true } = {}) {
  if (!agent_id) return { inst: null, why: 'no-native-id' };
  const id = identityState(act.dir);
  if (id.byAgent.has(agent_id)) return { inst: id.byAgent.get(agent_id) };
  const st = act.st;
  let disp = null, source = null, depth = null;
  const meta = agentMeta(transcript_path, session, agent_id);
  if (meta) depth = meta.spawnDepth ?? null;
  if (meta?.toolUseId && id.dispatches.has(meta.toolUseId)) { disp = id.dispatches.get(meta.toolUseId); source = 'native-meta'; }
  if (disp && disp.agent_id && disp.agent_id !== agent_id) return { inst: null, why: 'dispatch-claimed' };
  if (!disp && allowInfer) {
    const pend = [...id.dispatches.values()].filter((d) => !d.agent_id && typeMatches(d.type, agent_type));
    if (pend.length === 1) { disp = pend[0]; source = 'unique-pending-dispatch'; }
    else if (pend.length > 1) return { inst: null, why: 'ambiguous', candidates: pend.map((d) => d.task || '?') };
  }
  let task = null, attempt = null;
  if (disp) {
    task = disp.task; const t = task && st.tasks.find((x) => x.id === task);
    attempt = disp.attempt ?? (t && t.status === 'RUNNING' ? curAttempt(t) : null);
  } else if (allowInfer) {
    // no dispatch record at all (dispatch hook absent): the only RUNNING task of this type without a live holder
    const held = new Set(liveInstances(st, id).map((i) => `${i.task}#${i.attempt}`));
    const c = st.tasks.filter((t) => t.status === 'RUNNING' && typeMatches(t.agent, agent_type) && !held.has(`${t.id}#${curAttempt(t)}`));
    if (c.length !== 1) return { inst: null, why: c.length ? 'ambiguous' : 'no-task', candidates: c.map((t) => t.id) };
    task = c[0].id; attempt = curAttempt(c[0]); source = 'unique-running-task';
  } else return { inst: null, why: 'unbound' };
  const evt = { ev: 'bind', iid: `I-${shortRun(st.run.id)}-${agent_id.slice(-8)}`, agent_id, type: agent_type, task, attempt,
    tool_use_id: disp?.tool_use_id || null, parent: disp?.parent ?? null, depth, session: session || null, run: st.run.id, source };
  appendEvent(act.dir, IDENTITY_FILE, evt);
  return { inst: { ...evt, ended: null, bound: new Date().toISOString() } };
}
export function endInstance(act, agent_id) {
  if (!agent_id) return;
  const id = identityState(act.dir);
  if (id.byAgent.has(agent_id) && !id.byAgent.get(agent_id).ended) appendEvent(act.dir, IDENTITY_FILE, { ev: 'end', agent_id });
}

// ---------- repository approvals: requested by hooks/orch, decided ONLY from the user's own prompt ----------
export const APPROVAL_LINE = /^\s*(approve|deny)\s+(ABE-R\d+-[a-z0-9]+(?:\s*,\s*ABE-R\d+-[a-z0-9]+)*)\s*[.!]?\s*$/gim;
export const SYSTEM_TEXT = /<task-notification|<system-reminder|\[SYSTEM NOTIFICATION|<command-name>|<local-command-stdout>/i;
export function approvalState(dir) {
  const reqs = new Map();
  for (const e of readJsonl(path.join(dir, APPROVALS_FILE))) {
    const r = reqs.get(e.id);
    if (e.ev === 'request' && !r) reqs.set(e.id, { id: e.id, repo: e.repo, name: e.name, status: 'pending', scope: e.scope || ['**'],
      specialists: !!e.specialists, duration: 'objective', reason: e.reason || null, change: e.change || null, by: e.by || 'main',
      first_file: e.file || null, requested: e.ts, decided: null, source: null });
    else if (e.ev === 'detail' && r && r.status === 'pending') {
      for (const k of ['reason', 'change']) if (e[k] != null) r[k] = e[k];
      if (Array.isArray(e.scope) && e.scope.length) r.scope = e.scope;
      if (e.specialists != null) r.specialists = !!e.specialists;
    } else if (e.ev === 'decision' && r && r.status === 'pending' && e.source === 'user-prompt') {
      r.status = e.decision === 'approve' ? 'approved' : 'denied'; r.decided = e.ts; r.source = e.source;
    } else if (e.ev === 'revoke' && r && ['approved', 'pending'].includes(r.status)) { r.status = 'revoked'; r.decided = e.ts; }
  }
  return reqs;
}
export function approvedRepos(dir) {
  const out = []; for (const r of approvalState(dir).values()) if (r.status === 'approved') out.push(r); return out;
}
export function nextRequestId(dir, runId) { return `ABE-R${approvalState(dir).size + 1}-${shortRun(runId)}`; }
// Find or create the pending request for a repository (no repeated prompts for the same repo)
export function requestRepo(act, { repo, file, by, reason, scope, specialists, change, force = false }) {
  const c = canon(repo);
  const all = [...approvalState(act.dir).values()].filter((r) => canon(r.repo) === c);
  const open = all.find((r) => r.status === 'pending');
  if (open && !force) return { req: open, created: false };
  const denied = all.filter((r) => r.status === 'denied').at(-1);
  if (denied && !force) return { req: denied, created: false };
  const id = nextRequestId(act.dir, act.st.run.id);
  const evt = { ev: 'request', id, repo: path.resolve(repo), name: path.basename(repo), file: file || null, by: by || 'main',
    ...(reason ? { reason } : {}), ...(scope ? { scope } : {}), ...(specialists != null ? { specialists } : {}), ...(change ? { change } : {}) };
  appendEvent(act.dir, APPROVALS_FILE, evt);
  return { req: approvalState(act.dir).get(id), created: true };
}
export function requestText(r, st) {
  return [`Repository authorization request ${r.id} (run ${st.run.id})`,
    `- Repository: ${r.name}  (${r.repo})`,
    `- Objective: ${String(st.run.objective || '').slice(0, 160)}`,
    `- Reason: ${r.reason || '(the orchestrator has not stated one: ask it)'}`,
    `- Proposed change: ${r.change || '(not stated)'}`,
    `- Write scope in that repository: ${r.scope.join(', ')}`,
    `- Specialist access: ${r.specialists ? 'yes (tasks may target this repo)' : 'no (orchestrator only)'}`,
    `- Duration: until this objective's run closes. Does NOT allow commits, pushes, deploys or destructive operations.`,
    `Reply with a line containing exactly "approve ${r.id}" or "deny ${r.id}".`].join('\n');
}
// Parse the user's own prompt for decisions. Returns [{id, decision}] with ambiguous ids (both verbs) dropped.
export function parseDecisions(prompt) {
  const p = String(prompt || '');
  if (SYSTEM_TEXT.test(p)) return [];
  const seen = new Map();
  for (const m of p.matchAll(APPROVAL_LINE)) for (const id of m[2].split(',').map((s) => s.trim())) {
    const d = m[1].toLowerCase(); seen.set(id, seen.has(id) && seen.get(id) !== d ? 'ambiguous' : d);
  }
  return [...seen].filter(([, d]) => d !== 'ambiguous').map(([id, decision]) => ({ id, decision }));
}
