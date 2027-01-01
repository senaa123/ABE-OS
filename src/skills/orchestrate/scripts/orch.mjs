#!/usr/bin/env node
// ABE OS run-state CLI. Persists orchestration state outside the repository. It does not execute agents.
// Usage: node orch.mjs <command> [args]   (run `node orch.mjs help`)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import * as L from './lib.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const pos = []; const opt = {};
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) opt[k] = true; else { opt[k] = v; i++; } }
  else pos.push(a);
}
const list = (v) => (v === undefined || v === true ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));
const out = (o) => process.stdout.write((typeof o === 'string' ? o : JSON.stringify(o, null, 2)) + '\n');
class OrchError extends Error {}
const die = (msg) => { throw new OrchError(msg); };
const now = () => new Date().toISOString();
const ROOT = L.findProjectRoot(opt.cwd || process.cwd());
const PDIR = L.projectStateDir(ROOT);
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

// V1.1 session isolation: the session id comes from the environment Claude Code gives to shell commands
// (CLAUDE_CODE_SESSION_ID). It is never asked of the model. --session overrides. --shared creates an unowned (V1-style) run.
const SESSION = opt.session || process.env.CLAUDE_CODE_SESSION_ID || null;
function currentRunId() {
  if (opt.run) return opt.run;
  const runs = L.readActiveMap(ROOT);
  const ids = Object.keys(runs);
  const mine = ids.filter((id) => SESSION && runs[id]?.session === SESSION);
  const shared = ids.filter((id) => !runs[id]?.session);
  const pick = mine[0] || shared[0];
  if (!pick) die(ids.length ? `no active run of this session in ${ROOT} (other sessions own: ${ids.join(', ')}). Use --run <id>` : `no active run for ${ROOT} (use init, or --run <id>)`);
  return pick;
}
const perfMod = () => import('./perf.mjs');
// V1.2: a run may be linked from another authorized repo; its directory and lock live in the run's home project
const runDirFor = (runId) => L.runDirOf(ROOT, runId, L.readActiveMap(ROOT)[runId]);
const lockDirFor = (dir) => path.dirname(path.dirname(dir));
function mutate(fn, { runId = currentRunId(), log } = {}) {
  const dir = runDirFor(runId);
  return L.withLock(lockDirFor(dir), () => {
    const st = L.readJson(path.join(dir, 'TASK_QUEUE.json'));
    if (!st) die(`run ${runId} not found`);
    const res = fn(st, dir);
    for (const [id, from, to] of L.reconcile(st.tasks)) L.appendLog(dir, { type: 'task_state', task: id, from, to, by: 'auto' });
    st.run.updated = now();
    L.atomicWrite(path.join(dir, 'TASK_QUEUE.json'), JSON.stringify(st, null, 2));
    writeViews(st, dir);
    if (log) L.appendLog(dir, log);
    L.ensureMarkers(st);                      // V1.2: protection never depends on a marker that went missing
    return res;
  });
}
function load(runId = currentRunId()) {
  const dir = runDirFor(runId);
  const st = L.readJson(path.join(dir, 'TASK_QUEUE.json'));
  if (!st) die(`run ${runId} not found`);
  return { st, dir };
}
const task = (st, id) => st.tasks.find((t) => t.id === id) || die(`unknown task ${id}`);

function table(st) {
  const rows = st.tasks.map((t) => `| ${t.id} | ${t.status} | ${(t.title || '').slice(0, 60)} | ${t.agent || '-'} | ${t.domain || '-'}${t.repo ? '@' + t.repo : ''} | ${(t.deps || []).join(',') || '-'} | ${(t.writes || []).join(',') || (t.readonly ? 'RO' : '-')} |`);
  return ['| id | status | title | agent | domain@repo | deps | writes |', '|---|---|---|---|---|---|---|', ...rows].join('\n');
}
function writeViews(st, dir) {
  const counts = {}; for (const t of st.tasks) counts[t.status] = (counts[t.status] || 0) + 1;
  const blockers = st.tasks.filter((t) => t.status === 'BLOCKED').map((t) => `- ${t.id}: ${t.blockers?.at(-1)?.reason || ''}`);
  const md = [`# Checkpoint: ${st.run.id}`, '', `Objective: ${st.run.objective}`,
    `Intent: ${st.run.intent} · Domain: ${st.run.domain || 'n/a'} · Mode: ${st.run.mode} · Profile: ${st.run.profile} · Read-only: ${st.run.readonly} · Status: ${st.run.status}`,
    ...(st.run.repos ? [`Authorized repos: ${Object.entries(st.run.repos).map(([k, v]) => `${k}=${v}`).join(' · ')}`] : []),
    `Updated: ${st.run.updated}`, `Counts: ${JSON.stringify(counts)}`, '', table(st), '',
    '## Blockers', blockers.join('\n') || '- none', '', '## Decisions', ...(st.decisions.map((d) => `- [${d.ts}] ${d.text}`)), ''].join('\n');
  L.atomicWrite(path.join(dir, 'CHECKPOINT.md'), md);
  L.atomicWrite(path.join(dir, 'DECISIONS.md'), ['# Decisions', '', ...st.decisions.map((d) => `- [${d.ts}]${d.by ? ` (${d.by})` : ''} ${d.text}`), ''].join('\n'));
}

const cmds = {
  help() {
    out(`ABE orch.mjs: run state (project root: ${ROOT})
init --objective "..." [--intent develop] [--mode C] [--profile balanced] [--readonly] [--force]
add  --id T1 --title "..." [--deps T0,..] [--writes "src/a/**"] [--reads "..."] [--expertise x] [--agent type]
     [--priority 1-5] [--critical] [--accept "..."] [--verify "..."] [--resources "..."] [--ctx "refs"]
add  --file tasks.json            (array of task objects, validated as a whole)
set  <id> <STATE> [--agent type] [--by who] [--note "..."] [--force]
result <id> --status COMPLETED|VERIFIED|REVIEW|FAILED|BLOCKED [--summary ".."] [--files a,b] [--evidence ".."]
block <id> --reason "..."        decide --text "..." [--by who]       ctx --file path | --text "..."
ready [--json]   status [--json]   resume   validate   event <type> [--data '{json}']   resources
accept --report "markdown" | --report-file path      close [--status COMPLETED|FAILED|CANCELLED]
runs   where
V1.1:
advise                                         deterministic mode/concurrency/coordinator recommendation for the graph
exec [--heavy] [--wait-min 30] -- <cmd ...>    run a command, heavy ones through the machine-wide slot semaphore
add ... [--stream name] [--isolation worktree] task workstream label and worktree isolation (overlap allowed)
init ... [--shared] [--perf-mode m]            runs are owned by this session (CLAUDE_CODE_SESSION_ID) unless --shared
perf status|on|off|mode <m>|telemetry on|off|frequency <f>|report [--full] [--domain d] [--mode m] [--intent i] [--pool p]|advisor-pack|ingest|reset [--project]
V1.2:
route --text "objective"                       deterministic intent/domain/mode/specialists/gates hint (no run needed)
detect [--refresh] [--repo <path>]             stack, domains, design system, contracts, verification tooling (cached, fingerprinted)
registry [--pool shared|backend|frontend|cross] [--id <agent>]     specialist capability registry
init ... [--domain d] [--repos "fe=../web,be=."]  authorized repositories of a cross-repo run (others are not writable)
add ... [--domain d] [--capability c] [--repo name] [--contract name|path] [--gates a,b] [--coordinator name]
exec --auto -- <cmd>                           classify the command and take weighted heavy slots only when it is heavy
shot <url|file> [--viewports 375,1280] [--out dir]   headless system-browser screenshots + rendered DOM (no install)
browse --steps s.json [--out dir] [--mask a,b]   zero-install interactive browser check: click/type/assert, console+network errors
classify -- <cmd>        worktrees        version
V1.2.1:
instances                                      specialist instances (native agent id → task attempt), active or expired
repo list | show <id> | request --path <repo> [--reason ..] [--change ..] [--scope globs] [--specialists yes|no] | revoke <id>
                                               repository requests; decisions come ONLY from the user's prompt ("approve <id>")`);
  },
  where() { const a = opt.run || L.readJson(L.activeFile(ROOT))?.run_id; out(a ? runDirFor(a) : PDIR); },
  runs() {
    const d = path.join(PDIR, 'runs');
    const runs = fs.existsSync(d) ? fs.readdirSync(d) : [];
    const act = L.readJson(L.activeFile(ROOT));
    out(runs.map((r) => { const s = L.readJson(path.join(d, r, 'TASK_QUEUE.json')); return `${r === act?.run_id ? '*' : ' '} ${r}  ${s?.run.status}  ${s?.run.objective?.slice(0, 70)}`; }).join('\n') || 'no runs');
  },
  init() {
    if (!opt.objective) die('--objective required');
    const owner = opt.shared ? null : SESSION;
    if (opt['perf-mode'] && !L.PERF_MODES.includes(opt['perf-mode'])) die(`--perf-mode must be one of ${L.PERF_MODES.join('|')}`);
    // V1.2 cross-repo authorization: only explicitly listed repositories are governed (and writable) by this run
    let repos = null;
    if (opt.repos) {
      repos = {};
      for (const pair of list(opt.repos)) {
        const [name, p] = pair.includes('=') ? pair.split('=') : [path.basename(path.resolve(pair)), pair];
        const abs = path.resolve(ROOT, p);
        if (!fs.existsSync(abs)) die(`--repos: ${abs} does not exist`);
        const main = L.findProjectRoot(abs);
        if (!/^[A-Za-z0-9._-]+$/.test(name)) die(`--repos: invalid repo name ${name}`);
        repos[name] = main;
      }
      if (!Object.values(repos).some((r) => L.norm(r) === L.norm(ROOT))) repos.primary = ROOT;
    }
    return L.withLock(PDIR, () => {
      const runs = L.readActiveMap(ROOT);
      for (const [rid, meta] of Object.entries(runs)) {
        const s = L.readJson(path.join(L.runDirOf(ROOT, rid, meta), 'TASK_QUEUE.json'));
        if (s?.run.status !== 'ACTIVE') { delete runs[rid]; continue; }               // self-heal stale pointers
        const sameOwner = (meta?.session || null) === owner;
        const sharedClash = !meta?.session || !owner;                                // unowned runs apply to everyone
        if ((sameOwner || sharedClash) && !opt.force && !L.isStale(s)) die(`run ${rid} is still ACTIVE${meta?.session ? ' for this session' : ' (shared)'}. Resume it, close it, or pass --force`);
      }
      const id = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')}-${Math.random().toString(36).slice(2, 6)}`;
      const dir = L.runDir(ROOT, id);
      const perf = L.resolvePerf({ root: ROOT }); delete perf.source;
      if (opt['perf-mode']) Object.assign(perf, { mode: opt['perf-mode'], ...L.modeFlags(opt['perf-mode']) });
      const st = { schema: 'abe/1', version: L.ABE_VERSION, run: {
        id, objective: opt.objective, intent: opt.intent || 'develop', mode: opt.mode || 'C', profile: opt.profile || 'balanced',
        domain: opt.domain || null, repos,
        readonly: !!opt.readonly, status: 'ACTIVE', project_root: ROOT, created: now(), updated: now(), session: owner, perf,
        baseline: { head: git('rev-parse', 'HEAD'), dirty: (git('status', '--porcelain') || '').split('\n').filter(Boolean).slice(0, 200) },
      }, tasks: [], decisions: [] };
      L.atomicWrite(path.join(dir, 'TASK_QUEUE.json'), JSON.stringify(st, null, 2));
      runs[id] = { session: owner, since: now() };
      L.writeActiveMap(ROOT, runs);
      // linked entries: hooks started in another authorized repo find this run through that repo's ACTIVE map
      for (const r of Object.values(repos || {})) {
        if (L.norm(r) === L.norm(ROOT)) continue;
        L.withLock(L.projectStateDir(r), () => { const m = L.readActiveMap(r); m[id] = { session: owner, since: now(), dir }; L.writeActiveMap(r, m); });
      }
      writeViews(st, dir);
      L.appendLog(dir, { type: 'run_init', intent: st.run.intent, mode: st.run.mode, profile: st.run.profile, readonly: st.run.readonly, session_owned: !!owner, perf_mode: perf.mode, domain: st.run.domain, repos: repos ? Object.keys(repos).length : 1, version: L.ABE_VERSION });
      L.refreshMarkers();
      out({ run_id: id, dir, readonly: st.run.readonly, owner: owner ? 'this session' : 'shared', perf_mode: perf.mode, baseline_dirty_files: st.run.baseline.dirty.length, ...(repos ? { authorized_repos: repos } : {}) });
    });
  },
  add() {
    const incoming = opt.file ? L.readJson(path.resolve(opt.file)) : [{
      id: opt.id, title: opt.title, deps: list(opt.deps), writes: list(opt.writes), reads: list(opt.reads),
      expertise: opt.expertise, agent: opt.agent, priority: opt.priority ? Number(opt.priority) : 3, critical: !!opt.critical,
      accept: opt.accept, verify: opt.verify, resources: opt.resources, ctx: opt.ctx, intent: opt.intent,
      stream: opt.stream, isolation: opt.isolation === 'worktree' ? 'worktree' : undefined,
      domain: opt.domain, capability: opt.capability, repo: opt.repo, contract: opt.contract, gates: opt.gates ? list(opt.gates) : undefined, coordinator: opt.coordinator,
    }];
    if (!Array.isArray(incoming)) die('--file must contain a JSON array of tasks');
    let warnings = null;
    mutate((st, dir) => {
      const okRepos = { ...(st.run.repos || { primary: 1 }), ...Object.fromEntries(L.approvedRepos(dir).filter((r) => r.specialists).map((r) => [r.name, 1])) };
      for (const t of incoming) {
        if (!t.id || !/^[A-Za-z0-9._-]+$/.test(t.id)) die(`invalid task id ${t.id}`);
        if (st.tasks.some((x) => x.id === t.id)) die(`task ${t.id} already exists`);
        if (st.run.readonly && (t.writes || []).length) die(`run is read-only; task ${t.id} may not declare write scope`);
        // V1.2: an audit/review/design/... capability never carries implementation permissions, even in a writable run
        if (t.capability && L.READONLY_CAPS.has(t.capability) && (t.writes || []).length) die(`task ${t.id}: capability '${t.capability}' is read-only and may not declare a write scope`);
        if (t.repo && !okRepos[t.repo]) die(`task ${t.id}: repo '${t.repo}' is not authorized for this run (authorized: ${Object.keys(okRepos).join(', ')}). A new repository needs the user's approval: orch repo request --path <repo> --specialists yes`);
        if (t.agent) t.agent = L.resolveAgent(t.agent);
        if (t.agent && !L.isGenericAgent(t.agent) && !L.loadRegistry().specialists[t.agent]) (warnings ||= []).push(`${t.id}: agent '${t.agent}' is not in the ABE registry (fine for project-specific agents)`);
        st.tasks.push({ priority: 3, deps: [], writes: [], reads: [], ...t, status: 'PENDING', attempts: [], results: [], blockers: [], created: now() });
      }
      const errs = L.validateState(st);
      if (errs.length) die(`rejected, state would be invalid:\n  ${errs.join('\n  ')}`);
    }, { log: { type: 'tasks_added', tasks: incoming.map((t) => t.id) } });
    out({ added: incoming.map((t) => t.id), ready: L.readyQueue(load().st.tasks).map((r) => r.id), ...(warnings ? { warnings } : {}) });
  },
  set() {
    const [id, to] = pos; if (!id || !to) die('usage: set <id> <STATE>');
    if (!L.STATES.includes(to)) die(`unknown state ${to}`);
    const res = mutate((st, dir) => {
      const t = task(st, id); const from = t.status;
      if (!L.canTransition(from, to) && !opt.force) die(`illegal transition ${id}: ${from} -> ${to}`);
      if (['ASSIGNED', 'RUNNING'].includes(to) && !L.depsDone(t, st.tasks) && !opt.force) die(`${id} has unfinished dependencies: ${t.deps.filter((d) => !L.DONE.has(task(st, d).status)).join(',')}`);
      if (opt.agent) opt.agent = L.resolveAgent(opt.agent);
      // V1.2 agent-selection integrity: a task assigned to a registered specialist is not dispatched as a generic agent
      // (fork/general-purpose get no write scope and lack the specialist's tool restrictions)
      if (opt.agent && t.agent && t.agent !== opt.agent && L.isGenericAgent(opt.agent) && L.loadRegistry().specialists[t.agent] && !opt.force)
        die(`${id} is assigned to '${t.agent}'. Dispatch that agent type, not '${opt.agent}' (or pass --force with a reason in --note)`);
      if (to === 'RUNNING') {
        // Tasks that both run in their own git worktree (isolation: worktree) cannot collide on disk, so overlap is allowed.
        // Their integration must be a separate task.
        const clash = st.tasks.filter((o) => o.id !== id && o.status === 'RUNNING' && L.globsOverlap(t.writes, o.writes) && !(t.isolation === 'worktree' && o.isolation === 'worktree'));
        if (clash.length && !opt.force) die(`write-scope conflict with RUNNING ${clash.map((c) => c.id).join(',')}: serialize, re-scope or use worktree isolation`);
        if (t.attempts.length >= L.MAX_ATTEMPTS && !opt.force) die(`${id} reached ${L.MAX_ATTEMPTS} attempts: mark BLOCKED and escalate`);
        t.attempts.push({ n: t.attempts.length + 1, started: now(), agent: opt.agent || t.agent || null, by: opt.by || null });
      }
      if (opt.agent) t.agent = opt.agent;
      if (opt.coordinator) t.coordinator = opt.coordinator;
      t.status = to; t.updated = now();
      if (opt.note) (t.notes ||= []).push({ ts: now(), note: opt.note });
      L.appendLog(dir, { type: 'task_state', task: id, from, to, agent: t.agent || null, by: opt.by || 'orchestrator', note: opt.note });
      return to === 'RUNNING' ? { id, from, to, attempt: t.attempts.length, dispatch: { subagent_type: t.agent || null, prompt_tag: `ABE-TASK: ${id}` } } : { id, from, to };
    });
    out(res);
  },
  result() {
    const [id] = pos; const status = opt.status || 'COMPLETED';
    const res = mutate((st, dir) => {
      const t = task(st, id); const from = t.status;
      if (from !== status && !L.canTransition(from, status) && !opt.force) die(`illegal transition ${id}: ${from} -> ${status}`);
      const r = { ts: now(), status, summary: opt.summary || '', files: list(opt.files), evidence: opt.evidence || '', by: opt.by || t.agent || null };
      t.results.push(r); t.status = status; t.updated = now();
      const att = t.attempts.at(-1); if (att && !att.ended) { att.ended = now(); att.outcome = status; }
      if (status === 'BLOCKED') t.blockers.push({ ts: now(), reason: opt.summary || 'see result' });
      L.appendLog(dir, { type: 'task_result', task: id, from, to: status, files: r.files.length, agent: r.by,
        duration_ms: att?.started ? Date.parse(att.ended) - Date.parse(att.started) : null });
      return { id, from, to: status };
    });
    out({ ...res, ready: L.readyQueue(load().st.tasks).map((r) => r.id) });
  },
  block() {
    const [id] = pos; if (!opt.reason) die('--reason required');
    out(mutate((st, dir) => { const t = task(st, id); const from = t.status;
      if (from !== 'BLOCKED' && !L.canTransition(from, 'BLOCKED')) die(`illegal transition ${id}: ${from} -> BLOCKED`);
      t.status = 'BLOCKED'; t.blockers.push({ ts: now(), reason: opt.reason });
      L.appendLog(dir, { type: 'task_state', task: id, from, to: 'BLOCKED', note: opt.reason }); return { id, blocked: true }; }));
  },
  decide() {
    if (!opt.text) die('--text required');
    mutate((st) => { st.decisions.push({ ts: now(), text: opt.text, by: opt.by || null }); }, { log: { type: 'decision', text: opt.text.slice(0, 200) } });
    out('recorded');
  },
  ctx() {
    const { dir } = load();
    const text = opt.file ? fs.readFileSync(path.resolve(opt.file), 'utf8') : opt.text;
    if (!text) die('--file or --text required');
    L.atomicWrite(path.join(dir, 'context.md'), text);
    // V1.2 freshness tracking: the revision and the source files the map was derived from (--refs) invalidate it on change
    const refs = list(opt.refs).map((p) => { try { return { path: p, mtime: fs.statSync(path.resolve(ROOT, p)).mtimeMs }; } catch { return { path: p, mtime: null }; } });
    L.atomicWrite(path.join(dir, 'context.meta.json'), JSON.stringify({ head: git('rev-parse', 'HEAD'), written: now(), refs }, null, 2));
    L.appendLog(dir, { type: 'context_map', bytes: Buffer.byteLength(text), refs: refs.length });
    out(path.join(dir, 'context.md'));
  },
  ready() {
    const { st } = load(); const q = L.readyQueue(st.tasks);
    if (opt.json) return out(q);
    out(q.length ? q.map((r) => `${r.id}  score=${r.score}${r.critical ? ' CRITICAL' : ''} unblocks=${r.unblocks}${r.conflictsWith.length ? ` CONFLICTS:${r.conflictsWith}` : ''}  ${r.title || ''}`).join('\n') : 'no ready tasks');
  },
  status() {
    const { st, dir } = load();
    if (opt.json) return out(st);
    out(fs.readFileSync(path.join(dir, 'CHECKPOINT.md'), 'utf8'));
  },
  validate() {
    const { st } = load(); const errs = L.validateState(st);
    out(errs.length ? { valid: false, errors: errs } : { valid: true, tasks: st.tasks.length });
    if (errs.length) process.exitCode = 2;
  },
  resume() {
    const { st, dir } = load();
    const unfinished = st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED');
    const orphaned = st.tasks.filter((t) => L.ACTIVE_STATES.has(t.status));
    const stale = [];
    for (const t of st.tasks.filter((x) => L.DONE.has(x.status))) {
      const r = t.results.at(-1); if (!r) continue;
      for (const f of r.files) { try { if (fs.statSync(path.resolve(ROOT, f)).mtimeMs > Date.parse(r.ts) + 2000) { stale.push(`${t.id}:${f}`); } } catch { stale.push(`${t.id}:${f} (missing)`); } }
    }
    const unevidenced = st.tasks.filter((t) => L.DONE.has(t.status) && (t.writes || []).length && !t.results.some((r) => r.files.length || r.evidence)).map((t) => t.id);
    const head = git('rev-parse', 'HEAD');
    if (st.run.status === 'ACTIVE' && L.isStale(st)) mutate(() => {}, { runId: st.run.id, log: { type: 'run_revived' } });   // stale runs are not enforced; resuming re-arms them
    const meta = L.readJson(path.join(dir, 'context.meta.json'));
    const ctxStale = meta ? (meta.head && head && meta.head !== head ? ['git HEAD changed'] : []).concat((meta.refs || []).filter((r) => { try { return fs.statSync(path.resolve(ROOT, r.path)).mtimeMs !== r.mtime; } catch { return true; } }).map((r) => r.path)) : [];
    L.appendLog(dir, { type: 'resume', unfinished: unfinished.length, orphaned: orphaned.map((t) => t.id), stale: stale.length });
    out([`RESUME ${st.run.id}: ${st.run.objective}`, `intent=${st.run.intent} mode=${st.run.mode} profile=${st.run.profile} readonly=${st.run.readonly}`,
      `git HEAD: baseline=${st.run.baseline.head || 'n/a'} now=${head || 'n/a'}${head !== st.run.baseline.head ? '  (CHANGED: check before continuing)' : ''}`,
      `Decisions: ${st.decisions.length}`, ...st.decisions.slice(-10).map((d) => `  - ${d.text}`),
      `Unfinished (${unfinished.length}): ${unfinished.map((t) => `${t.id}[${t.status}]`).join(' ') || 'none'}`,
      `Orphaned (were active in a previous session, so verify partial changes, then 'set <id> READY'): ${orphaned.map((t) => t.id).join(' ') || 'none'}`,
      `Stale completed work (files changed after result, so re-verify): ${stale.join(' ') || 'none'}`,
      `Unevidenced completions (writable task done without changed files or evidence; verify against source before relying on them): ${unevidenced.join(' ') || 'none'}`,
      `Ready now: ${L.readyQueue(st.tasks).map((r) => r.id).join(' ') || 'none'}`,
      fs.existsSync(path.join(dir, 'context.md')) ? `Context map: ${path.join(dir, 'context.md')}${ctxStale.length ? `  (STALE: ${ctxStale.slice(0, 8).join(', ')}: refresh the affected sections before reuse)` : meta ? '  (fresh)' : ''}` : 'Context map: none'].join('\n'));
  },
  event() {
    const [type] = pos; if (!type) die('usage: event <type> [--data json]');
    let data = {}; if (opt.data) { try { data = JSON.parse(opt.data); } catch { die('--data must be JSON'); } }
    const { dir } = load(); L.appendLog(dir, { type, ...data, source: 'model-reported' }); out('logged');
  },
  resources() {
    const r = { cpus: os.cpus().length, free_ram_gb: +(os.freemem() / 2 ** 30).toFixed(1), total_ram_gb: +(os.totalmem() / 2 ** 30).toFixed(1) };
    try { const s = fs.statfsSync(ROOT); r.free_disk_gb = +((s.bavail * s.bsize) / 2 ** 30).toFixed(1); } catch {}
    try { r.docker_running = execFileSync('docker', ['ps', '-q'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean).length; } catch { r.docker_running = 'unavailable'; }
    r.heavy_slots = r.free_ram_gb < 6 ? 1 : Math.max(1, Math.floor(r.free_ram_gb / 3));
    out(r);
  },
  accept() {
    const report = opt['report-file'] ? fs.readFileSync(path.resolve(opt['report-file']), 'utf8') : opt.report;
    if (!report) die('--report or --report-file required');
    const { st, dir } = load();
    const open = st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED');
    const failed = st.tasks.filter((t) => t.status === 'FAILED');
    const hdr = `# Acceptance Report: ${st.run.id}\n\nObjective: ${st.run.objective}\nGenerated: ${now()}\n` +
      `Tasks: ${st.tasks.length} · unfinished: ${open.length} · failed: ${failed.length}\n\n`;
    L.atomicWrite(path.join(dir, 'ACCEPTANCE_REPORT.md'), hdr + report + '\n');
    L.appendLog(dir, { type: 'acceptance', unfinished: open.length, failed: failed.length });
    out({ report: path.join(dir, 'ACCEPTANCE_REPORT.md'), unfinished: open.map((t) => t.id), failed: failed.map((t) => t.id),
      warning: open.length ? 'unfinished tasks remain: do not claim completion for them' : undefined });
  },
  close() {
    const status = opt.status || 'COMPLETED';
    const runId = currentRunId();
    const cdir = runDirFor(runId);                                     // resolve before the ACTIVE entry is released
    const readSt = () => L.readJson(path.join(cdir, 'TASK_QUEUE.json'));
    mutate((st) => {
      const open = st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED');
      if (status === 'COMPLETED' && open.length && !opt.force) die(`cannot close as COMPLETED: unfinished ${open.map((t) => t.id).join(',')} (use --status FAILED|CANCELLED or --force)`);
      st.run.status = status; st.run.closed = now();
      const ap = [...L.approvalState(cdir).values()].filter((r) => ['approved', 'pending'].includes(r.status));
      if (ap.length) L.appendLog(cdir, { type: 'approvals_expired', ids: ap.map((r) => r.id) });
    }, { runId, log: { type: 'run_close', status } });
    L.withLock(PDIR, () => { const runs = L.readActiveMap(ROOT); delete runs[runId]; L.writeActiveMap(ROOT, runs); });
    const homeRoot = readSt().run.project_root;
    for (const r of [...Object.values(readSt().run.repos || {}), homeRoot].filter(Boolean)) if (L.norm(r) !== L.norm(ROOT)) L.withLock(L.projectStateDir(r), () => { const m = L.readActiveMap(r); delete m[runId]; L.writeActiveMap(r, m); });
    L.refreshMarkers();
    const res = { closed: runId, status };
    // Automatic evaluation at the run boundary, only if this run's perf snapshot says so. The output is one path,
    // and the report content stays out of the model context.
    const st = readSt();
    if (st.run.perf?.evaluation === 'auto' && st.run.perf?.frequency !== 'manual') {
      return perfMod().then((P) => {
        try { const ev = P.evaluateRun(cdir); const f = path.join(L.PERF_ROOT, 'runs', `${path.basename(lockDirFor(cdir))}__${runId}.json`); L.atomicWrite(f, JSON.stringify(ev, null, 2)); res.perf_report = f; }
        catch (e) { res.perf_report = `skipped: ${e.message}`; }   // evaluation is optional; never block closing
        out(res);
      }, () => out(res));
    }
    out(res);
  },
  // ---- V1.1: deterministic routing advice from the task graph (the model decides, this computes) ----
  advise() {
    const { st } = load();
    const ready = L.readyQueue(st.tasks);
    const independent = []; for (const r of ready) if (!independent.some((x) => L.globsOverlap(st.tasks.find((t) => t.id === x).writes, st.tasks.find((t) => t.id === r.id).writes))) independent.push(r.id);
    const open = st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED');
    const streams = {}; for (const t of open) { const k = t.stream || t.expertise || t.agent || 'general'; (streams[k] ||= []).push(t.id); }
    const big = Object.entries(streams).filter(([, ids]) => ids.length >= 4);
    const ds = L.downstreamCount(open);
    const chain = open.every((t) => (t.deps || []).filter((d) => open.some((o) => o.id === d)).length <= 1) && independent.length <= 1;
    let mem = 0; try { mem = os.freemem() / 2 ** 30; } catch {}
    const heavySlots = mem < 6 ? 1 : Math.max(1, Math.floor(mem / 3));
    let mode = st.run.mode; const why = [];
    if (big.length >= 2 || independent.length > 8) { mode = 'D'; why.push(big.length >= 2 ? `${big.length} workstreams with ≥ 4 open tasks (${big.map(([k]) => k).join(', ')})` : `${independent.length} independent READY tasks`); }
    else if (independent.length >= 2) { mode = 'C'; why.push(`${independent.length} independent READY tasks`); }
    else if (open.length && chain) { mode = open.length <= 2 ? 'A' : 'B'; why.push('remaining work is a sequential chain'); }
    const advice = { current_mode: st.run.mode, recommended_mode: mode, reasons: why,
      dispatch_now: independent, concurrency: independent.length, heavy_command_slots: heavySlots,
      coordinators: mode === 'D' ? big.map(([k, ids]) => ({ workstream: k, tasks: ids })) : [],
      critical_next: [...open].sort((a, b) => (ds.get(b.id) || 0) - (ds.get(a.id) || 0))[0]?.id || null,
      note: 'deterministic recommendation. Escalate/de-escalate with: orch.mjs event mode_change --data {"from":"C","to":"D","reason":"..."}' };
    // ---- V1.2 additions (all deterministic graph analysis; dispatch stays model-driven) ----
    const reg = L.loadRegistry();
    const byId = new Map(st.tasks.map((t) => [t.id, t]));
    const warnings = [];
    // suggested agent per ready task (assigned agent, else the registry's specialist for its domain/capability)
    advice.dispatch_plan = independent.map((id) => { const t = byId.get(id); return { task: id, agent: t.agent || null, domain: t.domain || null, repo: t.repo || null, capability: t.capability || null,
      heavy: /heavy/i.test(t.resources || '') || null }; });
    for (const p of advice.dispatch_plan) if (!p.agent) warnings.push(`${p.task}: no agent assigned. Pick a registered specialist (orch.mjs registry --pool ${p.domain === 'frontend' ? 'frontend' : p.domain === 'backend' ? 'backend' : 'shared'})`);
    // contract-first: a task that consumes a contract must depend (transitively) on the task that owns it
    const owners = new Map(); for (const t of st.tasks) if (t.contract && (t.capability === 'contract' || t.agent === 'api-contract-specialist' || /contract/i.test(t.title || ''))) owners.set(t.contract, t.id);
    const ancestors = (id, seen = new Set()) => { for (const d of byId.get(id)?.deps || []) if (!seen.has(d)) { seen.add(d); ancestors(d, seen); } return seen; };
    advice.contracts = [...owners].map(([c, owner]) => ({ contract: c, owner, status: byId.get(owner).status, consumers: st.tasks.filter((t) => t.contract === c && t.id !== owner).map((t) => t.id) }));
    for (const t of open) if (t.contract && owners.has(t.contract) && owners.get(t.contract) !== t.id && !ancestors(t.id).has(owners.get(t.contract)))
      warnings.push(`${t.id} consumes contract '${t.contract}' but does not depend on its owner ${owners.get(t.contract)}: add the dependency, or mark it as working against an approved mock`);
    for (const t of open) if (t.contract && !owners.has(t.contract)) warnings.push(`${t.id}: contract '${t.contract}' has no owner task. Establish contract ownership before dependent work`);
    // duplicate assignments: same agent and same write scope or same title among open tasks
    const seenDup = new Map(); for (const t of open) { const k = `${t.agent || '?'}|${(t.writes || []).join(',') || (t.title || '').toLowerCase().trim()}`; if ((t.writes || []).length || t.title) { if (seenDup.has(k)) warnings.push(`possible duplicate assignment: ${seenDup.get(k)} and ${t.id} (same agent and scope/title)`); else seenDup.set(k, t.id); } }
    // generic agents on tasks that have a registered specialist
    for (const t of open) if (t.agent && L.isGenericAgent(t.agent)) warnings.push(`${t.id}: assigned to generic '${t.agent}'. Prefer a registered specialist unless none fits`);
    // heavy work: never more ready heavy tasks in one wave than slots
    const heavyReady = advice.dispatch_plan.filter((p) => p.heavy).map((p) => p.task);
    if (heavyReady.length > heavySlots) warnings.push(`${heavyReady.length} heavy READY tasks but ${heavySlots} heavy slot(s): their commands queue in orch exec --heavy; agents can still run in parallel`);
    // domains, repos, coordinators per domain workstream
    const domains = {}; for (const t of open) { const d = t.domain || 'unclassified'; domains[d] = (domains[d] || 0) + 1; }
    advice.domains = domains;
    const repos = [...new Set(open.map((t) => t.repo).filter(Boolean))];
    if (repos.length > 1) advice.cross_repo = { repos, note: 'each repo keeps its own CLAUDE.md, conventions and write ownership. Integration tasks need both sides verified' };
    const crossWait = open.filter((t) => (t.deps || []).some((d) => byId.get(d)?.domain && t.domain && byId.get(d).domain !== t.domain && !L.DONE.has(byId.get(d).status))).map((t) => t.id);
    if (crossWait.length) advice.cross_domain_waiting = crossWait;
    if (advice.coordinators.length) advice.coordinators = advice.coordinators.map((c) => ({ ...c, profile: ['backend', 'frontend', 'fullstack', 'qa', 'audit', 'infrastructure'].find((p) => c.workstream.toLowerCase().includes(p)) || 'workstream' }));
    if (warnings.length) advice.warnings = warnings;
    void reg;
    L.appendLog(runDirFor(currentRunId()), { type: 'advice', recommended: mode, concurrency: independent.length });
    out(advice);
  },
  // ---- V1.1: enforced heavy-command semaphore. `orch exec --heavy -- <cmd...>` waits for a free slot ----
  exec() {
    const i = argv.indexOf('--'); if (i < 0) die('usage: exec [--heavy] [--timeout-min 30] -- <command ...>');
    const cmdline = argv.slice(i + 1); if (!cmdline.length) die('no command given');
    const tWait = Date.now();
    const slotsDir = path.join(L.STATE_ROOT, '.slots');
    const free = os.freemem() / 2 ** 30; const cap = Number(process.env.ABE_HEAVY_SLOTS || (free < 6 ? 1 : Math.max(1, Math.floor(free / 3))));
    let slot = null;
    const cls = L.classifyCommand(cmdline.join(' '));
    if (opt.auto && cls.heavy) opt.heavy = true;
    const weight = opt.heavy ? Math.max(1, Number(opt.weight || (cls.heavy ? cls.weight : 1))) : 0;
    if (opt.heavy) {
      const deadline = Date.now() + Number(opt['wait-min'] || 30) * 6e4;
      while (!slot) {
        L.withLock(slotsDir, () => {
          fs.mkdirSync(slotsDir, { recursive: true });
          const liveFiles = fs.readdirSync(slotsDir).filter((f) => f.endsWith('.slot')).filter((f) => {
            const s = L.readJson(path.join(slotsDir, f)); let alive = false; try { process.kill(s.pid, 0); alive = true; } catch {}
            if (!alive || Date.now() - Date.parse(s.since) > 6 * 3600e3) { fs.rmSync(path.join(slotsDir, f), { force: true }); return false; } return true; });
          const used = liveFiles.reduce((n, f) => n + (L.readJson(path.join(slotsDir, f))?.weight || 1), 0);
          // weighted slots (V1.2); a job heavier than the whole cap still runs, but alone
          if (used + weight <= cap || used === 0) { slot = path.join(slotsDir, `${process.pid}.slot`); fs.writeFileSync(slot, JSON.stringify({ pid: process.pid, since: now(), cmd: cmdline.join(' ').slice(0, 200), project: ROOT, weight, kind: cls.kind })); }
        });
        if (!slot) { if (Date.now() > deadline) die(`no heavy slot free within wait time (cap ${cap})`); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); }
      }
    }
    const t0 = Date.now();
    const r = spawnSync(cmdline[0], cmdline.slice(1), { cwd: process.cwd(), stdio: 'inherit', shell: true });
    if (slot) fs.rmSync(slot, { force: true });
    try { const run = currentRunId(); L.appendLog(runDirFor(run), { type: 'exec', heavy: !!opt.heavy, kind: cls.kind, weight, waited_ms: opt.heavy ? t0 - tWait : 0, cap: opt.heavy ? cap : null, exit: r.status, duration_ms: Date.now() - t0, cmd: cmdline.join(' ').slice(0, 120) }); } catch {}
    process.exitCode = r.status ?? 1;
  },
  // ---- V1.2: routing, detection, registry, worktrees, classification (no run needed, no agents) ----
  route() {
    const text = opt.text || pos.join(' '); if (!text) die('usage: route --text "objective"');
    out(L.route(text, L.cachedDetect(ROOT) || (opt.detect ? L.detectProject(ROOT) : null)));
  },
  detect() {
    const root = opt.repo ? L.findProjectRoot(path.resolve(opt.repo)) : ROOT;
    const d = L.detectProject(root, { refresh: !!opt.refresh });
    if (opt.json) return out(d);
    const { key_files, scripts, ...summary } = d;           // compact by default: the full record stays in the cache file
    out({ ...summary, scripts: Object.fromEntries(Object.entries(scripts).slice(0, 4)), key_files: key_files.length, cache: path.join(L.projectStateDir(root), 'detect.json') });
  },
  registry() {
    const r = L.loadRegistry();
    if (opt.id) { const id = L.resolveAgent(opt.id); const s = r.specialists[id]; if (!s) die(`unknown specialist ${opt.id}`); return out({ id, pool: L.poolOf(id), ...s }); }
    const pools = opt.pool ? { [opt.pool]: r.pools[opt.pool] || die(`unknown pool ${opt.pool}`) } : r.pools;
    out(Object.entries(pools).map(([p, ids]) => `${p} (${ids.length}):\n` + ids.map((id) => `  ${id.padEnd(34)} ${r.specialists[id].access.padEnd(8)} ${r.specialists[id].caps.join(',')}`).join('\n')).join('\n') +
      `\naliases: ${Object.entries(r.aliases).map(([a, b]) => `${a}→${b}`).join(', ')}`);
  },
  worktrees() {
    const raw = git('worktree', 'list', '--porcelain'); if (raw === null) die('not a git repository');
    const wts = raw.split(/\n\n+/).filter(Boolean).map((b) => Object.fromEntries(b.split('\n').map((l) => { const i = l.indexOf(' '); return i < 0 ? [l, true] : [l.slice(0, i), l.slice(i + 1)]; })));
    const main = wts[0]?.worktree;
    out(wts.map((w) => {
      const g = (...a) => { try { return execFileSync('git', a, { cwd: w.worktree, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
      const dirty = (g('status', '--porcelain') || '').split('\n').filter(Boolean).length;
      const base = w.worktree === main ? null : git('rev-parse', 'HEAD');
      const ahead = base ? Number(g('rev-list', '--count', `${base}..HEAD`) || 0) : 0;
      return { path: w.worktree, branch: w.branch || (w.detached ? 'detached' : null), main: w.worktree === main, dirty_files: dirty, commits_not_in_main_head: ahead,
        safe_to_remove: w.worktree !== main && dirty === 0 && ahead === 0 };
    }));
  },
  // V1.2 zero-install visual evidence: headless system browser screenshots per viewport + rendered DOM (no interaction)
  shot() {
    const target = pos[0]; if (!target) die('usage: shot <url|file> [--viewports 375,1280] [--height 900] [--out dir] [--wait-ms 1500]');
    const browser = opt.browser || L.cachedDetect(ROOT)?.browser?.system_browser || L.detectProject(ROOT).browser.system_browser;
    if (!browser || !fs.existsSync(browser)) die('no system browser found (Chrome/Edge). Report browser verification as unavailable; do not install one without authorization');
    const url = /^[a-z]+:\/\//i.test(target) ? target : 'file:///' + path.resolve(target).replace(/\\/g, '/');
    const outDir = path.resolve(opt.out || path.join(os.tmpdir(), 'abe-shots', new Date().toISOString().replace(/[-:.]/g, '')));
    fs.mkdirSync(outDir, { recursive: true });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'abe-chrome-'));   // disposable profile: no cookies/sessions of the user
    const common = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, `--virtual-time-budget=${Number(opt['wait-ms'] || 1500)}`];
    const shots = [];
    try {
      for (const vw of list(opt.viewports || '375,1280').map(Number)) {
        const file = path.join(outDir, `shot-${vw}.png`);
        const r = spawnSync(browser, [...common, `--window-size=${vw},${Number(opt.height || 900)}`, `--screenshot=${file}`, url], { timeout: 60000, stdio: 'ignore' });
        shots.push({ viewport: vw, file, ok: fs.existsSync(file) && fs.statSync(file).size > 0, exit: r.status });
      }
      const dom = spawnSync(browser, [...common, '--dump-dom', url], { timeout: 60000, encoding: 'utf8', maxBuffer: 32 * 2 ** 20 });
      const domFile = path.join(outDir, 'dom.html'); fs.writeFileSync(domFile, dom.stdout || '');
      out({ url, browser, shots, dom: domFile, dom_bytes: Buffer.byteLength(dom.stdout || ''), level: 'visual: headless render + post-script DOM. No interaction, console or network capture: use Playwright/Cypress or session browser tools for those' });
    } finally { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }
  },
  // V1.2 zero-install interactive browser verification (CDP over the system browser): steps JSON → evidence JSON
  browse() {
    const file = opt.steps || pos[0]; if (!file) die('usage: browse --steps steps.json [--out dir] [--timeout-ms 15000] [--mask "secret,a@b.c"]');
    const steps = L.readJson(path.resolve(file)); if (!Array.isArray(steps)) die('--steps must be a JSON array of steps');
    const browser = opt.browser || L.cachedDetect(ROOT)?.browser?.system_browser || L.detectProject(ROOT).browser.system_browser;
    if (!browser || !fs.existsSync(browser)) die('no system browser found (Chrome/Edge). Report browser verification as unavailable; do not install one without authorization');
    const outDir = path.resolve(opt.out || path.join(os.tmpdir(), 'abe-browse', new Date().toISOString().replace(/[-:.]/g, '')));
    return import('./browser.mjs').then((B) => B.runScenario({ browser, steps, outDir, timeoutMs: Number(opt['timeout-ms'] || 15000), maskText: list(opt.mask) })).then((r) => {
      out({ ...r, level: r.ok ? 'browser (real headless page driven; console + network observed)' : 'browser: FAILED', out: outDir });
      try { L.appendLog(runDirFor(currentRunId()), { type: 'browser_check', ok: r.ok, steps: r.steps.length, console_errors: r.console.length, exceptions: r.exceptions.length, http_errors: r.http_errors.length, screenshots: r.screenshots.length }); } catch {}
      if (!r.ok) process.exitCode = 3;
    });
  },
  classify() { const i = argv.indexOf('--'); out(L.classifyCommand(i < 0 ? pos.join(' ') : argv.slice(i + 1).join(' '))); },
  version() { out({ abe: L.ABE_VERSION, specialists: Object.keys(L.loadRegistry().specialists).length }); },
  // V1.2.1 repository authorization. There is deliberately no "approve" here: decisions come only from the user's prompt.
  repo() {
    const sub = pos[0] || 'list';
    if (['approve', 'grant', 'allow', 'deny'].includes(sub)) die('repository decisions come only from the user: show them `orch repo show <id>` and ask them to reply "approve <id>" or "deny <id>"');
    const runId = currentRunId(); const dir = runDirFor(runId);
    const st = L.readJson(path.join(dir, 'TASK_QUEUE.json')); if (!st) die(`run ${runId} not found`);
    const act = { dir, st, root: ROOT };
    const reqs = () => [...L.approvalState(dir).values()];
    const yes = (v) => (v == null ? undefined : /^(y|yes|true|1)$/i.test(String(v)));
    const scope = opt.scope ? list(opt.scope) : undefined;
    const details = { reason: opt.reason, change: opt.change, scope, specialists: yes(opt.specialists) };
    const hasDetails = Object.values(details).some((v) => v !== undefined);
    const show = (r) => ({ id: r.id, status: r.status, repo: r.repo, scope: r.scope, specialists: r.specialists, text: L.requestText(r, st) });
    if (sub === 'list') return out({ run: runId, authorized: st.run.repos || { primary: st.run.project_root || ROOT }, requests: reqs() });
    if (sub === 'show') { const r = reqs().find((x) => x.id === pos[1]); if (!r) die(`no request ${pos[1]}`); return out(show(r)); }
    if (sub === 'revoke') {
      const r = reqs().find((x) => x.id === pos[1]); if (!r) die(`no request ${pos[1]}`);
      if (!['approved', 'pending'].includes(r.status)) die(`${r.id} is ${r.status}`);
      L.appendEvent(dir, L.APPROVALS_FILE, { ev: 'revoke', id: r.id, by: 'orch' }); L.appendLog(dir, { type: 'repo_revoke', id: r.id, repo: r.repo });
      return out({ id: r.id, status: 'revoked' });
    }
    if (sub !== 'request') die('repo list | show <id> | request (--id <id> | --path <repo>) [--reason ..] [--change ..] [--scope globs] [--specialists yes|no] [--force] | revoke <id>');
    let r;
    if (opt.id) { r = reqs().find((x) => x.id === opt.id); if (!r) die(`no request ${opt.id}`); }
    else {
      if (!opt.path) die('--path <repository> or --id <request> required');
      const info = L.gitRootInfo(path.resolve(opt.path)); if (!info) die(`not a git repository: ${opt.path}`);
      if (Object.values(st.run.repos || { p: st.run.project_root || ROOT }).some((x) => L.canon(x) === L.canon(info.main)) && !opt.force) die(`${info.main} is already authorized for this run`);
      const res = L.requestRepo(act, { repo: info.main, by: 'main', ...details, force: !!opt.force });
      r = res.req; if (res.created) { L.appendLog(dir, { type: 'repo_request', id: r.id, repo: r.repo, via: 'orch' }); return out({ created: true, ...show(r) }); }
    }
    if (hasDetails) {
      if (r.status !== 'pending') die(`${r.id} is ${r.status}: details change only while pending (new request: --path <repo> --force)`);
      L.appendEvent(dir, L.APPROVALS_FILE, { ev: 'detail', id: r.id, by: 'orch', ...Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined)) });
      r = L.approvalState(dir).get(r.id);
    }
    return out({ created: false, ...show(r) });
  },
  instances() {
    const runId = currentRunId(); const dir = runDirFor(runId);
    const st = L.readJson(path.join(dir, 'TASK_QUEUE.json')); if (!st) die(`run ${runId} not found`);
    const id = L.identityState(dir);
    const rows = [...id.byAgent.values()].map((i) => {
      const t = st.tasks.find((x) => x.id === i.task); const b = L.instanceBlock(i, st);
      return { iid: i.iid, agent_id: i.agent_id, type: i.type, task: i.task, attempt: i.attempt, parent: i.parent, depth: i.depth, session: i.session,
        repo: t?.repo || null, isolation: t?.isolation || null, writes: t?.writes || [], bound_by: i.source, status: b ? (b === 'ended' ? 'ended' : `inactive (${b})`) : 'active' };
    });
    const pending = [...id.dispatches.values()].filter((d) => !d.agent_id).map((d) => ({ tool_use_id: d.tool_use_id, type: d.type, task: d.task, attempt: d.attempt, source: d.source }));
    out({ run: runId, instances: rows, pending_dispatches: pending });
  },
  // ---- V1.1: Performance Intelligence controls (no agents, no runs) ----
  perf() {
    const sub = pos[0] || 'status';
    const gfile = L.globalPerfFile(), pfile = L.projectPerfFile(ROOT);
    const target = opt.project ? pfile : gfile;
    const cfg = L.readJson(target, {});
    const save = (patch) => { const next = { ...cfg, ...patch, updated: now() }; L.atomicWrite(target, JSON.stringify(next, null, 2)); return next; };
    const scope = opt.project ? `project (${path.basename(PDIR)})` : 'global';
    const note = 'Active runs keep the config they snapshotted at init. Changes apply to new runs and sessions.';
    switch (sub) {
      case 'status': { const eff = L.resolvePerf({ root: ROOT }); const P = L.readJson(path.join(L.PERF_ROOT, 'index.json'), { runs: {} });
        let sess = 0; try { sess = fs.readFileSync(path.join(L.PERF_ROOT, 'sessions.jsonl'), 'utf8').split('\n').filter(Boolean).length; } catch {}
        return out({ effective: eff, precedence: 'run snapshot > env ABE_PERF_MODE/ABE_TELEMETRY > project > global > default', data: { runs_indexed: Object.keys(P.runs).length, session_summaries: sess, dir: L.PERF_ROOT } }); }
      case 'on': return out({ scope, saved: save({ mode: 'automatic', ...L.modeFlags('automatic') }), note });
      case 'off': return out({ scope, saved: save({ mode: 'passive', ...L.modeFlags('passive') }), note: 'Evaluation off. Passive telemetry continues (use "perf telemetry off" or "perf mode disabled" to stop it). History kept. ' + note });
      case 'mode': { const m = pos[1]; if (!L.PERF_MODES.includes(m)) die(`mode must be one of ${L.PERF_MODES.join('|')}`); return out({ scope, saved: save({ mode: m, ...L.modeFlags(m) }), note }); }
      case 'telemetry': { const v = pos[1]; if (!['on', 'off'].includes(v)) die('telemetry on|off'); return out({ scope, saved: save({ telemetry: v === 'on' }), note }); }
      case 'frequency': { const v = pos[1]; if (!/^(run-end|manual|sessions:\d+)$/.test(v || '')) die('frequency run-end | manual | sessions:<N>'); return out({ scope, saved: save({ frequency: v }), note }); }
      case 'reset': { if (fs.existsSync(target)) fs.rmSync(target); return out({ scope, reset: true }); }
      case 'report': return perfMod().then((P) => { const r = P.buildReport({ sinceDays: opt.days ? Number(opt.days) : null, filter: { domain: opt.domain, mode: opt.mode, intent: opt.intent, pool: opt.pool } }); out(opt.full ? P.toMarkdown(r) : { report: path.join(L.PERF_ROOT, 'reports', r.filtered ? 'filtered.md' : 'latest.md'), runs: r.runs, sessions: r.sessions.count, ...(r.filtered ? { filter: r.filter } : {}), observations: r.observations }); });
      case 'advisor-pack': return perfMod().then((P) => out(P.advisorPack()));
      case 'ingest': return perfMod().then((P) => out(P.ingestAll()));
      default: die('perf status | on | off | mode <disabled|passive|automatic|detailed> | telemetry on|off | frequency <run-end|manual|sessions:N> | report [--full] [--days N] | advisor-pack | ingest | reset   [--project]');
    }
  },
};

if (!cmd || !cmds[cmd]) { cmds.help(); process.exit(cmd ? 1 : 0); }
Promise.resolve().then(() => cmds[cmd]()).catch((e) => { process.stderr.write(`orch: ${e.message}\n`); process.exitCode = 1; });
