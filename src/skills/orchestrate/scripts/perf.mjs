// ABE OS V1.2: Performance Evaluator (deterministic, local, zero model calls).
// Reads ABE run state/logs and passive telemetry, and writes reports under PERF_ROOT. It never modifies run state or
// policies, and never deletes history.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as L from './lib.mjs';

const P = (...a) => path.join(L.PERF_ROOT, ...a);
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const fp = (files) => crypto.createHash('sha1').update(files.map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return `${f}:-`; } }).join('|')).digest('hex').slice(0, 16);

// ---- per-run evaluation ----
// Bump when evaluateRun's logic changes, so stored results are recomputed by the incremental index.
export const EVAL_VERSION = 4;   // 3 = V1.2 domain, scheduling, quality and context metrics; 4 = V1.2.1 identity + repo authorization
export function evaluateRun(dir) {
  const st = L.readJson(path.join(dir, 'TASK_QUEUE.json'));
  if (!st) return null;
  const log = readLines(path.join(dir, 'EXECUTION_LOG.jsonl'));
  const t0 = Date.parse(st.run.created);
  // hooks append to the log without touching the queue, so the wall clock ends at the later of the queue update and the last event
  const lastEvt = log.reduce((m, e) => Math.max(m, Date.parse(e.ts) || 0), 0);
  const t1 = Math.max(Date.parse(st.run.closed || st.run.updated || st.run.created), lastEvt);
  const byStatus = {}; for (const t of st.tasks) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
  const attempts = st.tasks.reduce((s, t) => s + (t.attempts?.length || 0), 0);
  const rework = log.filter((e) => e.type === 'task_state' && e.to === 'REWORK').length;
  // agent concurrency sweep from hook-measured start/stop events
  const ev = log.filter((e) => e.type === 'agent_start' || e.type === 'agent_stop').map((e) => [Date.parse(e.ts), e.type === 'agent_start' ? 1 : -1]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, maxConc = 0, busy = 0, last = null;
  for (const [ts, d] of ev) { if (last !== null && cur > 0) busy += (ts - last) * cur; cur = Math.max(0, cur + d); maxConc = Math.max(maxConc, cur); last = ts; }
  const agentTypes = {}; for (const e of log.filter((x) => x.type === 'agent_start')) agentTypes[e.agent_type || '?'] = (agentTypes[e.agent_type || '?'] || 0) + 1;
  const tok = { input: 0, output: 0, cache_read: 0, cache_creation: 0, agents_measured: 0 };
  for (const e of log.filter((x) => x.type === 'agent_metrics')) { tok.input += e.input || 0; tok.output += e.output || 0; tok.cache_read += e.cache_read || 0; tok.cache_creation += e.cache_creation || 0; tok.agents_measured++; }
  const taskDur = log.filter((e) => e.type === 'task_result' && e.duration_ms).map((e) => e.duration_ms);
  const wall = Math.max(0, t1 - t0);
  return {
    run_id: st.run.id, project: path.basename(path.dirname(path.dirname(dir))), objective: st.run.objective.slice(0, 120),
    intent: st.run.intent, mode: st.run.mode, profile: st.run.profile, readonly: st.run.readonly, status: st.run.status,
    owned_by_session: !!st.run.session, wall_ms: wall, tasks: st.tasks.length, by_status: byStatus,
    attempts, rework, rework_rate: st.tasks.length ? +(rework / st.tasks.length).toFixed(2) : 0,
    blocked: byStatus.BLOCKED || 0, failed: byStatus.FAILED || 0,
    agents_started: ev.filter((x) => x[1] === 1).length, agent_types: agentTypes, max_concurrency: maxConc,
    agent_busy_ms: busy, parallelism: wall ? +(busy / wall).toFixed(2) : 0,
    mean_task_ms: taskDur.length ? Math.round(taskDur.reduce((a, b) => a + b, 0) / taskDur.length) : null,
    denials: log.filter((e) => e.type === 'write_check' && e.decision === 'deny').length,
    mode_changes: log.filter((e) => e.type === 'mode_change').map((e) => `${e.from}->${e.to}`),
    agent_tokens: tok, measured: 'hook/orch logs. Agent tokens only where telemetry recorded agent_metrics',
    ...v12Metrics(st, log),
    ...v121Metrics(dir, log),
  };
}
// V1.2.1 identity + repository authorization (read from the append-only state files; absent in older runs)
function v121Metrics(dir, log) {
  const rd = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  const idv = rd('IDENTITY.jsonl'), apv = rd('APPROVALS.jsonl');
  const binds = idv.filter((e) => e.ev === 'bind');
  const bySource = binds.reduce((m, e) => ((m[e.source] = (m[e.source] || 0) + 1), m), {});
  const deny = (re) => log.filter((e) => e.type === 'write_check' && e.decision === 'deny' && re.test(String(e.reason))).length;
  const dec = (d) => apv.filter((e) => e.ev === 'decision' && e.decision === d).length;
  return {
    identity: { dispatches: idv.filter((e) => e.ev === 'dispatch').length, instances: binds.length, bound_by: bySource,
      unresolved_dispatches: log.filter((e) => e.type === 'dispatch_unresolved').length, identity_denials: deny(/^identity:/) },
    repo_authorization: { requests: apv.filter((e) => e.ev === 'request').length, approved: dec('approve'), denied: dec('deny'),
      revoked: apv.filter((e) => e.ev === 'revoke').length, approval_denials: deny(/^repo-approval|outside-approved-scope/) },
  };
}

// ---- incremental index: re-evaluates a run only when its files changed ----
function runIndex() { return L.readJson(P('index.json'), { runs: {} }); }
export function ingestAll({ root = null } = {}) {
  const idx = runIndex(); let evaluated = 0, skipped = 0;
  const projects = root ? [L.projectStateDir(root)] : (fs.existsSync(L.STATE_ROOT) ? fs.readdirSync(L.STATE_ROOT).filter((p) => !p.startsWith('.')).map((p) => path.join(L.STATE_ROOT, p)) : []);
  for (const pd of projects) {
    const rd = path.join(pd, 'runs');
    for (const r of fs.existsSync(rd) ? fs.readdirSync(rd) : []) {
      const dir = path.join(rd, r);
      const key = `${path.basename(pd)}/${r}`;
      const h = EVAL_VERSION + ':' + fp(['TASK_QUEUE.json', 'EXECUTION_LOG.jsonl', 'IDENTITY.jsonl', 'APPROVALS.jsonl'].map((f) => path.join(dir, f)));   // logic change => re-evaluate
      if (idx.runs[key]?.hash === h) { skipped++; continue; }
      const ev = evaluateRun(dir); if (!ev) continue;
      L.atomicWrite(P('runs', `${key.replace('/', '__')}.json`), JSON.stringify(ev, null, 2));
      idx.runs[key] = { hash: h, at: new Date().toISOString(), status: ev.status };
      evaluated++;
    }
  }
  L.atomicWrite(P('index.json'), JSON.stringify(idx, null, 2));
  return { evaluated, skipped, total: Object.keys(idx.runs).length };
}

// ---- global report (deterministic aggregation) ----
export function buildReport({ sinceDays = null, filter = {} } = {}) {
  const ing = ingestAll();
  const cutoff = sinceDays ? Date.now() - sinceDays * 864e5 : 0;
  const runs = (fs.existsSync(P('runs')) ? fs.readdirSync(P('runs')) : []).map((f) => L.readJson(P('runs', f))).filter(Boolean)
    .filter((r) => !cutoff || Date.parse(r.run_id.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2}).*/, '$1-$2-$3T$4:$5:$6Z')) >= cutoff);
  const f = Object.fromEntries(Object.entries(filter || {}).filter(([, v]) => v && v !== true));
  const filtered = Object.keys(f).length > 0;
  const runsAll = runs.length;
  if (filtered) runs.splice(0, runs.length, ...runs.filter((r) => (!f.domain || (r.domain || 'unclassified') === f.domain || (r.task_domains || {})[f.domain])
    && (!f.mode || r.mode === f.mode) && (!f.intent || r.intent === f.intent) && (!f.pool || (r.pools?.starts || {})[f.pool])));
  // A resumed session writes a new cumulative summary for the same transcript, so keep the LAST record per session id.
  const sessions = Object.values(readLines(P('sessions.jsonl')).reduce((m, s) => ((m[s.session] = s), m), {}))
    .filter((s) => !cutoff || Date.parse(s.ts) >= cutoff);
  const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const avg = (a, f) => (a.length ? sum(a, f) / a.length : 0);
  const group = (a, k) => a.reduce((m, x) => ((m[x[k]] ||= []).push(x), m), {});
  const byMode = Object.fromEntries(Object.entries(group(runs, 'mode')).map(([m, rs]) => [m, {
    runs: rs.length, completed: rs.filter((r) => r.status === 'COMPLETED').length, mean_wall_min: +(avg(rs, (r) => r.wall_ms) / 6e4).toFixed(1),
    mean_agents: +avg(rs, (r) => r.agents_started).toFixed(1), mean_max_concurrency: +avg(rs, (r) => r.max_concurrency).toFixed(1),
    mean_parallelism: +avg(rs, (r) => r.parallelism).toFixed(2), rework_rate: +avg(rs, (r) => r.rework_rate).toFixed(2) }]));
  const byDomain = Object.fromEntries(Object.entries(group(runs.map((r) => ({ ...r, domain: r.domain || 'unclassified' })), 'domain')).map(([d, rs]) => [d, {
    runs: rs.length, completed: rs.filter((r) => r.status === 'COMPLETED').length, mean_agents: +avg(rs, (r) => r.agents_started).toFixed(1),
    mean_parallelism: +avg(rs, (r) => r.parallelism).toFixed(2), rework_rate: +avg(rs, (r) => r.rework_rate).toFixed(2),
    first_pass_rate: (() => { const q = rs.filter((r) => r.quality?.first_pass_rate != null); return q.length ? +avg(q, (r) => r.quality.first_pass_rate).toFixed(2) : null; })() }]));
  const pools = {}; for (const r of runs) for (const [p, n] of Object.entries(r.pools?.starts || {})) pools[p] = (pools[p] || 0) + n;
  const agentTypes = {}; for (const r of runs) for (const [t, n] of Object.entries(r.agent_types || {})) agentTypes[t] = (agentTypes[t] || 0) + n;
  const sess = {
    count: sessions.length, with_subagents: sessions.filter((s) => s.subagents > 0).length,
    mean_output_tokens: Math.round(avg(sessions, (s) => s.main?.output)), mean_subagent_output_tokens: Math.round(avg(sessions, (s) => s.sub?.output)),
    mean_cache_read: Math.round(avg(sessions, (s) => (s.main?.cache_read || 0) + (s.sub?.cache_read || 0))),
    subagent_output_share: (() => { const m = sum(sessions, (s) => s.main?.output), a = sum(sessions, (s) => s.sub?.output); return m + a ? +(a / (m + a)).toFixed(2) : 0; })(),
  };
  // deterministic observations (rules, not AI)
  const obs = [];
  for (const [m, s] of Object.entries(byMode)) {
    if (s.runs >= 3 && s.rework_rate > 0.3) obs.push(`Mode ${m}: rework rate ${s.rework_rate}, above 0.3. Check task packages/acceptance criteria.`);
    if ((m === 'C' || m === 'D') && s.runs >= 3 && s.mean_parallelism < 1.1) obs.push(`Mode ${m}: mean parallelism ${s.mean_parallelism}. Little real concurrency, so B may be cheaper for these objectives.`);
  }
  const generic = sum(runs, (r) => r.generic_agent_starts), mism = sum(runs, (r) => r.agent_mismatches);
  if (mism) obs.push(`${mism} generic-agent start(s) while registered specialists were assigned (agent_mismatch). Dispatch the assigned subagent_type: generic agents get no write scope.`);
  else if (generic >= 3) obs.push(`${generic} generic-agent starts inside runs. Check whether registered specialists fit those tasks.`);
  const dups = sum(runs, (r) => r.duplicate_assignments); if (dups) obs.push(`${dups} duplicate assignment(s) (same agent and write scope). Merge or re-scope those tasks.`);
  const rescout = runs.filter((r) => (r.context?.scout_starts || 0) > 1).length; if (rescout) obs.push(`${rescout} run(s) started context-scout more than once: possible repeated discovery. Reuse the run's context map.`);
  const xw = runs.filter((r) => r.scheduling?.mean_cross_domain_wait_ms && r.scheduling?.mean_dependency_wait_ms && r.scheduling.mean_cross_domain_wait_ms > 2 * r.scheduling.mean_dependency_wait_ms).length;
  if (xw) obs.push(`${xw} run(s) where cross-domain dependencies waited > 2× other dependencies: consider contract-first with approved mocks so frontend work can start earlier.`);
  for (const [d, s2] of Object.entries(byDomain)) if (s2.runs >= 3 && s2.first_pass_rate != null && s2.first_pass_rate < 0.6) obs.push(`Domain ${d}: first-pass acceptance ${s2.first_pass_rate}. Check context packages and acceptance criteria for that domain.`);
  const fails = runs.filter((r) => r.status === 'FAILED').length; if (fails) obs.push(`${fails} run(s) FAILED. Inspect with orch.mjs resume --run <id>.`);
  const denials = sum(runs, (r) => r.denials); if (denials) obs.push(`${denials} governance denial(s) recorded (read-only/scope). Expected for probes. Otherwise check write scopes.`);
  if (sess.count >= 5 && sess.subagent_output_share > 0.6) obs.push(`Subagents produce ${Math.round(sess.subagent_output_share * 100)} % of output tokens. Check delegation granularity.`);
  const rep = { generated: new Date().toISOString(), window_days: sinceDays, ...(filtered ? { filtered: true, filter: f, runs_unfiltered: runsAll } : {}), ingest: ing, runs: runs.length, by_mode: byMode, by_domain: byDomain, pools, agent_types: agentTypes, sessions: sess,
    observations: obs, evidence: 'MEASURED from local ABE logs, hook telemetry and transcript usage. No model calls. Costs not computed (no pricing data).' };
  const name = filtered ? 'filtered' : 'latest';                // a filtered view never replaces the full latest report
  L.atomicWrite(P('reports', `${name}.json`), JSON.stringify(rep, null, 2));
  L.atomicWrite(P('reports', `${name}.md`), toMarkdown(rep));
  return rep;
}
export function toMarkdown(r) {
  const lines = [`# ABE performance report (${r.generated})`, '', `Runs: ${r.runs} (evaluated now: ${r.ingest.evaluated}, unchanged: ${r.ingest.skipped}) · Sessions with telemetry: ${r.sessions.count}`, '',
    '| Mode | Runs | Completed | Mean wall (min) | Mean agents | Max conc. (mean) | Parallelism | Rework rate |', '|---|---|---|---|---|---|---|---|',
    ...Object.entries(r.by_mode).map(([m, s]) => `| ${m} | ${s.runs} | ${s.completed} | ${s.mean_wall_min} | ${s.mean_agents} | ${s.mean_max_concurrency} | ${s.mean_parallelism} | ${s.rework_rate} |`), '',
    ...(r.filtered ? [`Filter: ${JSON.stringify(r.filter)} (${r.runs} of ${r.runs_unfiltered} runs)`, ''] : []),
    ...(r.by_domain && Object.keys(r.by_domain).length ? ['| Domain | Runs | Completed | Mean agents | Parallelism | Rework rate | First-pass rate |', '|---|---|---|---|---|---|---|',
      ...Object.entries(r.by_domain).map(([d, s]) => `| ${d} | ${s.runs} | ${s.completed} | ${s.mean_agents} | ${s.mean_parallelism} | ${s.rework_rate} | ${s.first_pass_rate ?? 'n/a'} |`), ''] : []),
    `Specialist pools used: ${Object.entries(r.pools || {}).map(([p, n]) => `${p}×${n}`).join(', ') || 'none recorded'}`,
    `Agent types used: ${Object.entries(r.agent_types).map(([t, n]) => `${t}×${n}`).join(', ') || 'none'}`,
    `Sessions: mean main output tokens ${r.sessions.mean_output_tokens}, mean subagent output tokens ${r.sessions.mean_subagent_output_tokens}, subagent share ${r.sessions.subagent_output_share}`, '',
    '## Observations (deterministic rules)', ...(r.observations.length ? r.observations.map((o) => `- ${o}`) : ['- none']), '', `_${r.evidence}_`, ''];
  return lines.join('\n');
}
// Compact pack for the OPTIONAL, explicitly invoked AI Optimization Advisor: summarized metrics, never raw histories.
export function advisorPack() {
  const r = buildReport();                                     // incremental: unchanged runs are skipped
  const recent = (fs.existsSync(P('runs')) ? fs.readdirSync(P('runs')) : []).map((f) => L.readJson(P('runs', f))).filter(Boolean)
    .sort((a, b) => b.run_id.localeCompare(a.run_id)).slice(0, 10)
    .map((x) => `${x.run_id} ${x.intent}/${x.mode}/${x.domain || 'unclassified'} ${x.status} tasks=${x.tasks} agents=${x.agents_started} conc=${x.max_concurrency} par=${x.parallelism} rework=${x.rework} wall=${Math.round(x.wall_ms / 6e4)}m${x.mode_changes.length ? ' modes:' + x.mode_changes : ''}`);
  return [toMarkdown(r), '## Last 10 runs', ...recent].join('\n');
}

// ---- passive session summary (SessionEnd hook) ----
export function summarizeSession(transcriptPath, { project = null, detailed = false } = {}) {
  const main = L.transcriptUsage(transcriptPath);
  if (!main) return null;
  const subDir = transcriptPath.replace(/\.jsonl$/, '') + path.sep + 'subagents';
  const sub = { input: 0, output: 0, cache_read: 0, cache_creation: 0, tool_uses: 0 }; let n = 0;
  if (fs.existsSync(subDir)) for (const f of fs.readdirSync(subDir).filter((x) => x.endsWith('.jsonl'))) {
    const u = L.transcriptUsage(path.join(subDir, f)); if (!u) continue; n++;
    for (const k of Object.keys(sub)) sub[k] += u[k] || 0;
  }
  const rec = { session: path.basename(transcriptPath, '.jsonl'), project, subagents: n,
    main: { input: main.input, output: main.output, cache_read: main.cache_read, cache_creation: main.cache_creation, tool_uses: main.tool_uses, messages: main.messages },
    sub, models: main.models, first: main.first, last: main.last,
    wall_ms: main.first && main.last ? Date.parse(main.last) - Date.parse(main.first) : null };
  if (detailed) { rec.tools = main.tools; rec.transcript_bytes = main.bytes; }
  return rec;
}

// ---- V1.2 metrics. Every value is derived from recorded state/log events; missing data stays null, never guessed ----
function v12Metrics(st, log) {
  const tasks = st.tasks || [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const count = (arr) => arr.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {});
  const taskDomains = count(tasks.map((t) => t.domain || 'unclassified'));
  const known = Object.entries(taskDomains).filter(([d]) => d !== 'unclassified');
  const domain = st.run.domain || (known.length > 1 ? 'fullstack' : known[0]?.[0]) || 'unclassified';
  const crossDeps = tasks.reduce((n, t) => n + (t.deps || []).filter((d) => byId.get(d)?.domain && t.domain && byId.get(d).domain !== t.domain).length, 0);
  // state timeline per task from task_state events (auto promotions are logged too)
  const firstTs = (id, to) => { const e = log.find((x) => x.type === 'task_state' && x.task === id && x.to === to); return e ? Date.parse(e.ts) : null; };
  const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const queueWait = [], depWait = [], crossWait = [];
  for (const t of tasks) {
    const ready = firstTs(t.id, 'READY'), running = firstTs(t.id, 'RUNNING'), created = Date.parse(t.created);
    if (ready && running && running >= ready) queueWait.push(running - ready);
    if (ready && created && (t.deps || []).length) { depWait.push(ready - created); if ((t.deps || []).some((d) => byId.get(d)?.domain && t.domain && byId.get(d).domain !== t.domain)) crossWait.push(ready - created); }
  }
  // critical path: longest dependency chain by recorded attempt durations
  const dur = (t) => (t.attempts || []).reduce((s2, a) => s2 + (a.started && a.ended ? Date.parse(a.ended) - Date.parse(a.started) : 0), 0);
  const memo = new Map();
  const cp = (id, seen = new Set()) => { if (memo.has(id)) return memo.get(id); if (seen.has(id)) return 0; seen.add(id); const t = byId.get(id); const v = dur(t) + Math.max(0, ...(t.deps || []).filter((d) => byId.has(d)).map((d) => cp(d, seen))); memo.set(id, v); return v; };
  const critical = tasks.length && tasks.some((t) => (t.attempts || []).length) ? Math.max(...tasks.map((t) => cp(t.id))) : null;
  // per-agent busy time from start/stop pairs (agent_id), grouped by pool
  const starts = new Map(), busyByPool = {}, startsByPool = {}, busyByType = {};
  for (const e of log) {
    if (e.type === 'agent_start') { starts.set(e.agent_id || e.ts, e); const p = e.pool || L.poolOf(e.agent_type || '') || (L.isGenericAgent(e.agent_type) ? 'generic' : 'other'); startsByPool[p] = (startsByPool[p] || 0) + 1; }
    if (e.type === 'agent_stop' && starts.has(e.agent_id)) { const s0 = starts.get(e.agent_id); const p = s0.pool || L.poolOf(s0.agent_type || '') || 'other'; const ms = Date.parse(e.ts) - Date.parse(s0.ts); busyByPool[p] = (busyByPool[p] || 0) + ms; busyByType[s0.agent_type || '?'] = (busyByType[s0.agent_type || '?'] || 0) + ms; }
  }
  const coordStarts = log.filter((e) => e.type === 'agent_start' && /coordinator/.test(e.agent_type || '')).length;
  const done = tasks.filter((t) => L.DONE.has(t.status));
  const reworked = new Set(log.filter((e) => e.type === 'task_state' && e.to === 'REWORK').map((e) => e.task));
  const firstPass = done.filter((t) => (t.attempts || []).length <= 1 && !reworked.has(t.id)).length;
  const reassigned = tasks.filter((t) => new Set((t.attempts || []).map((a) => a.agent).filter(Boolean)).size > 1).length;
  const dupKeys = count(tasks.filter((t) => (t.writes || []).length).map((t) => `${t.agent}|${t.writes.join(',')}`));
  const reported = (type) => log.filter((e) => e.type === type).length;
  const execs = log.filter((e) => e.type === 'exec');
  return {
    domain, task_domains: taskDomains, capabilities: count(tasks.map((t) => t.capability).filter(Boolean)),
    repos: st.run.repos ? Object.keys(st.run.repos).length : 1, cross_repo: !!st.run.repos && Object.keys(st.run.repos).length > 1,
    cross_domain_deps: crossDeps, contract_tasks: tasks.filter((t) => t.contract).length,
    scheduling: { mean_queue_wait_ms: mean(queueWait), mean_dependency_wait_ms: mean(depWait), mean_cross_domain_wait_ms: mean(crossWait), critical_path_ms: critical,
      handoffs: log.filter((e) => e.type === 'task_result').length, reassignments: reassigned },
    pools: { starts: startsByPool, busy_ms: busyByPool },
    coordinators: { starts: coordStarts, busy_share: (() => { const all = Object.values(busyByType).reduce((x, y) => x + y, 0); return all && busyByType.coordinator ? +(busyByType.coordinator / all).toFixed(2) : null; })() },
    generic_agent_starts: startsByPool.generic || 0, agent_mismatches: reported('agent_mismatch'),
    quality: { done: done.length, first_pass: firstPass, first_pass_rate: done.length ? +(firstPass / done.length).toFixed(2) : null,
      reported: { defects: reported('defect_confirmed'), integration_failures: reported('integration_failure'), regression_failures: reported('regression_failure'),
        contract_incompatibilities: reported('contract_incompatibility'), visual_regressions: reported('visual_regression') } },
    duplicate_assignments: Object.values(dupKeys).filter((n) => n > 1).length,
    context: { maps_written: reported('context_map'), scout_starts: log.filter((e) => e.type === 'agent_start' && e.agent_type === 'context-scout').length },
    resources: { heavy_execs: execs.filter((e) => e.heavy).length, resource_wait_ms: execs.reduce((a, e) => a + (e.waited_ms || 0), 0) },
    v12_measured: 'derived from orch state + hook events. reported.* are model-reported (orch event). Hook latency and per-screenshot tokens are not measured.',
  };
}
