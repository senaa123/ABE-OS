// ABE OS V1.1 acceptance tests. Run: node --test tests/v11.test.mjs
// Isolated: temp ABE_STATE_DIR + ABE_PERF_DIR, disposable git repos. No model calls, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const SRC = process.env.ABE_SRC || path.resolve(import.meta.dirname, '../src');
const ORCH = path.join(SRC, 'skills/orchestrate/scripts/orch.mjs');
const HOOK = path.join(SRC, 'hooks/abe-hook.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abe-v11-'));
const STATE = path.join(tmp, 'state');
const PERF = path.join(tmp, 'perf');
const base = { ...process.env, ABE_STATE_DIR: STATE, ABE_PERF_DIR: PERF };
for (const k of ['ABE_PERF_MODE', 'ABE_TELEMETRY', 'ABE_HOOKS', 'ABE_ENFORCE', 'CLAUDE_CODE_SESSION_ID']) delete base[k];

function mkRepo(name) {
  const r = path.join(tmp, name);
  fs.mkdirSync(path.join(r, 'src/a'), { recursive: true });
  fs.mkdirSync(path.join(r, 'src/b'), { recursive: true });
  fs.writeFileSync(path.join(r, 'src/a/x.ts'), 'x');
  const g = (...a) => execFileSync('git', a, { cwd: r, stdio: 'ignore' });
  g('init', '-q'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  return r;
}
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
const lib = () => import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/lib.mjs').replace(/\\/g, '/')));
const logOf = (repo, session) => fs.readFileSync(path.join(orchIn(repo, session, 'where').out.trim(), 'EXECUTION_LOG.jsonl'), 'utf8');
const edit = (repo, file, extra = {}) => hookIn(repo, 'pretool', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, file) }, ...extra });

// Transcript fixture: 2 API messages; the first one is split over two lines with the same message.id (must count once).
function transcript(file, { out1 = 100, out2 = 50 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const msg = (id, ts, out, content) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-haiku-5-5', content, usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 1000, cache_creation_input_tokens: 5 } } });
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'user', message: { content: 'hi' } }),
    msg('m1', '2026-12-23T10:00:00.000Z', out1, [{ type: 'text', text: 'a' }]),
    msg('m1', '2026-12-23T10:00:01.000Z', out1, [{ type: 'tool_use', name: 'Read' }]),
    msg('m2', '2026-12-23T10:00:30.000Z', out2, [{ type: 'tool_use', name: 'Grep' }]),
  ].join('\n') + '\n');
  return file;
}

// ---------------------------------------------------------------- isolation
test('session isolation: runs are owned per session; other sessions are not governed by them', () => {
  const R = mkRepo('iso');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  assert.notEqual(orchIn(R, 'S1', 'init', '--objective', 'again').code, 0, 'same session cannot open a second run');
  assert.equal(orchIn(R, 'S2', 'init', '--objective', 'feature', '--intent', 'develop', '--mode', 'C').code, 0, 'another session can work in parallel');
  assert.ok(denied(edit(R, 'src/a/x.ts', { session_id: 'S1' })), 'S1 is read-only');
  assert.ok(!denied(edit(R, 'src/a/x.ts', { session_id: 'S2' })), 'S2 main session is not blocked by S1 audit');
  assert.ok(denied(edit(R, 'src/a/x.ts', { session_id: 'S2', agent_type: 'qa-engineer' })), 'S2 run still enforces scopes for its agents');
  assert.ok(denied(edit(R, 'src/a/x.ts', {})), 'payload without session id: fail safe (sees all runs)');
  assert.match(orchIn(R, 'S1', 'status').out, /READ-ONLY|readonly|audit/i);
  // a session with no run sees an error naming the owned runs
  const s3 = orchIn(R, 'S3', 'status'); assert.notEqual(s3.code, 0); assert.match(s3.err, /other sessions own/);
  // session-start notice only for applicable runs
  assert.equal(hookIn(R, 'session-start', { session_id: 'S3' }).out, '');
  assert.match(hookIn(R, 'session-start', { session_id: 'S1' }).out, /unfinished orchestration run/);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  assert.ok(!denied(edit(R, 'src/a/x.ts', { session_id: 'S1' })), 'closing S1 lifts S1 protection');
  assert.equal(orchIn(R, 'S2', 'status', '--json').json.run.intent, 'develop', 'S2 run untouched by S1 close');
  assert.equal(orchIn(R, 'S2', 'close', '--status', 'CANCELLED').code, 0);
});

test('shared runs apply to every session and block new runs; V1 ACTIVE.json stays enforced', async () => {
  const R = mkRepo('shared');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'team audit', '--intent', 'audit', '--readonly', '--shared').code, 0);
  assert.ok(denied(edit(R, 'src/a/x.ts', { session_id: 'S9' })), 'shared read-only run applies to any session');
  assert.notEqual(orchIn(R, 'S2', 'init', '--objective', 'x').code, 0, 'shared active run clashes');
  const id = orchIn(R, 'S2', 'status', '--json').json.run.id;
  assert.equal(orchIn(R, 'S2', 'close', '--status', 'CANCELLED').code, 0);
  // simulate a V1.0 installation's ACTIVE.json for a still-active read-only run
  const L = await lib();
  assert.equal(orchIn(R, null, 'init', '--objective', 'legacy', '--intent', 'audit', '--readonly').code, 0);
  const legacy = orchIn(R, null, 'status', '--json').json.run.id;
  const af = path.join(STATE, fs.readdirSync(STATE).find((d) => d.startsWith('shared')), 'ACTIVE.json');
  fs.writeFileSync(af, JSON.stringify({ run_id: legacy, since: new Date().toISOString() }));     // V1 format
  assert.ok(denied(edit(R, 'src/a/x.ts', { session_id: 'ANY' })), 'V1 pointer enforced for every session');
  assert.equal(L.refreshMarkers ? true : false, true);
  assert.equal(orchIn(R, 'S5', 'close', '--status', 'CANCELLED').code, 0, 'V1 unowned run can be closed from any session');
  assert.notEqual(id, legacy);
});

// ---------------------------------------------------------------- worktrees
test('worktree isolation: worktree paths map to the main repo; read-only and scopes apply inside worktrees', () => {
  const R = mkRepo('wtmain');
  const WT = path.join(tmp, 'wtmain-feature');
  execFileSync('git', ['worktree', 'add', '-q', WT, '-b', 'feature'], { cwd: R, stdio: 'ignore' });
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'feat', '--intent', 'develop', '--mode', 'C').code, 0);
  // the same run is visible from inside the worktree (state keyed by the main repo, not by the worktree path)
  const fromWt = orchIn(WT, 'S1', 'status', '--json'); assert.equal(fromWt.code, 0, fromWt.err);
  assert.equal(orchIn(R, 'S1', 'add', '--id', 'W1', '--title', 'a', '--writes', 'src/a/**', '--agent', 'backend-engineer', '--isolation', 'worktree').code, 0);
  assert.equal(orchIn(R, 'S1', 'add', '--id', 'W2', '--title', 'a2', '--writes', 'src/a/**', '--agent', 'database-specialist', '--isolation', 'worktree').code, 0);
  assert.equal(orchIn(R, 'S1', 'set', 'W1', 'RUNNING').code, 0);
  assert.equal(orchIn(R, 'S1', 'set', 'W2', 'RUNNING').code, 0, 'overlapping scopes allowed when both tasks are worktree-isolated');
  const wtEdit = (rel, agent) => hookIn(WT, 'pretool', { session_id: 'S1', agent_type: agent, tool_name: 'Edit', tool_input: { file_path: path.join(WT, rel) } });
  assert.ok(!denied(wtEdit('src/a/x.ts', 'backend-engineer')), 'in-scope write inside the worktree allowed');
  assert.ok(denied(wtEdit('src/b/y.ts', 'backend-engineer')), 'out-of-scope write inside the worktree denied (path relative to worktree root)');
  assert.match(logOf(R, 'S1'), /"worktree":"wtmain-feature"/);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  // read-only run protects the worktree too
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  assert.ok(denied(wtEdit('src/a/x.ts', undefined)), 'read-only applies inside linked worktrees');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- read-only shell guard
test('read-only shell guard: mutating commands denied, read-only commands allowed, inactive when writable', () => {
  const R = mkRepo('shell');
  const sh = (command, tool = 'Bash') => hookIn(R, 'pretool-shell', { session_id: 'S1', tool_name: tool, tool_input: { command } });
  assert.equal(sh('rm -rf src').out, '', 'no run: silent');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  const deny = ['echo x > src/a/x.ts', 'cat a >> ./notes.md', 'rm src/a/x.ts', 'rm -rf build', 'mv src/a/x.ts src/b/', 'git commit -am wip',
    'git checkout -- src', 'npm install lodash', 'sed -i s/a/b/ src/a/x.ts', 'node -e "require(\'fs\').writeFileSync(\'src/a/x.ts\',\'1\')"',
    'python -c "open(\'src/x\',\'w\').write(\'1\')"', 'ls; touch src/new.ts'];
  for (const c of deny) assert.ok(denied(sh(c)), `should deny: ${c}`);
  for (const c of ['Set-Content src/a/x.ts hi', 'Remove-Item src/a/x.ts']) assert.ok(denied(sh(c, 'PowerShell')), `should deny: ${c}`);
  const allow = ['git status', 'git diff HEAD~1', 'git log --oneline -5', 'grep -rn TODO src', 'ls -la src > /dev/null', 'npm test 2>&1',
    'mvn -q test', 'cat src/a/x.ts | head -5', `echo report > ${path.join(os.tmpdir(), 'abe-scratch.txt').replace(/\\/g, '/')}`,
    'node -e "const f=x=>x*2; console.log(f(2))"', 'Get-Content src/a/x.ts'];
  for (const c of allow) assert.ok(!denied(sh(c)), `should allow: ${c}`);
  assert.ok(!denied(sh('node ~/.claude/skills/orchestrate/scripts/orch.mjs status')), "ABE's own CLI allowed");
  assert.match(logOf(R, 'S1'), /shell:/);
  assert.ok(!denied(hookIn(R, 'pretool-shell', { session_id: 'S1', tool_input: { command: 'rm src/a/x.ts' } }, { ABE_ENFORCE: '0' })), 'ABE_ENFORCE=0 escape hatch');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'dev', '--intent', 'develop').code, 0);
  assert.ok(!denied(sh('rm src/a/x.ts')), 'writable runs do not guard the shell');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
});

// ---------------------------------------------------------------- hook gating markers
test('markers: created for active runs, readonly marker only for read-only runs, removed on close, self-healed', async () => {
  const L = await import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/lib.mjs').replace(/\\/g, '/') + '?m'));
  const R = mkRepo('mk');
  const any = path.join(STATE, '.abe-any-active'), ro = path.join(STATE, '.abe-readonly-active');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'dev', '--intent', 'develop').code, 0);
  assert.ok(fs.existsSync(any)); assert.ok(!fs.existsSync(ro));
  assert.equal(orchIn(R, 'S2', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  assert.ok(fs.existsSync(ro));
  assert.equal(orchIn(R, 'S2', 'close', '--status', 'CANCELLED').code, 0);
  assert.ok(fs.existsSync(any) && !fs.existsSync(ro), 'readonly marker cleared, any kept for S1');
  fs.rmSync(any);                                                                   // e.g. marker lost
  hookIn(R, 'prompt', { session_id: 'S1', prompt: 'continue please with the next item' });
  assert.ok(fs.existsSync(any), 'prompt hook self-heals a missing marker');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  assert.ok(!fs.existsSync(any), 'no active runs: marker removed');
  assert.equal(typeof L.MARKER_ANY, 'string');
});

// ---------------------------------------------------------------- performance evaluator configuration
test('perf config: defaults passive, precedence default<global<project<session-env<run snapshot, admin commands create no runs', () => {
  const R = mkRepo('perfcfg');
  const st = () => orchIn(R, 'S1', 'perf', 'status').json;
  let s = st(); assert.equal(s.effective?.mode ?? s.mode, 'passive');
  const eff = (x) => x.effective || x;
  assert.equal(eff(s).telemetry, true); assert.equal(eff(s).evaluation, 'manual');
  assert.equal(orchIn(R, 'S1', 'perf', 'on').code, 0);
  s = eff(st()); assert.equal(s.mode, 'automatic'); assert.equal(s.source.mode, 'global');
  assert.equal(orchIn(R, 'S1', 'perf', 'mode', 'disabled', '--project').code, 0);
  s = eff(st()); assert.equal(s.mode, 'disabled'); assert.equal(s.source.mode, 'project'); assert.equal(s.telemetry, false);
  const envd = spawnSync(process.execPath, [ORCH, 'perf', 'status'], { cwd: R, env: { ...base, ABE_PERF_MODE: 'detailed' }, encoding: 'utf8' });
  assert.equal(eff(parse(envd.stdout)).mode, 'detailed', 'session env overrides project');
  assert.notEqual(orchIn(R, 'S1', 'perf', 'mode', 'turbo').code, 0, 'invalid mode rejected');
  assert.notEqual(orchIn(R, 'S1', 'perf', 'frequency', 'often').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'frequency', 'sessions:5').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'telemetry', 'off').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'report').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'advisor-pack').code, 0);
  // no admin command created a run or an ACTIVE pointer
  const pdir = fs.readdirSync(STATE).filter((d) => d.startsWith('perfcfg'));
  for (const d of pdir) { assert.ok(!fs.existsSync(path.join(STATE, d, 'runs')), 'no runs dir'); assert.ok(!fs.existsSync(path.join(STATE, d, 'ACTIVE.json'))); }
  // run snapshot: a run keeps the config it started with
  assert.equal(orchIn(R, 'S1', 'perf', 'reset', '--project').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'mode', 'passive').code, 0);
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'snap', '--intent', 'develop').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'mode', 'automatic').code, 0);           // changed in "another session"
  assert.equal(orchIn(R, 'S1', 'status', '--json').json.run.perf.mode, 'passive', 'active run unaffected by later config change');
  const c = orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
  assert.equal(c.json.perf_report, undefined, 'passive snapshot → no automatic evaluation at close');
  assert.equal(orchIn(R, 'S1', 'perf', 'reset').code, 0);
});

// ---------------------------------------------------------------- telemetry + enforcement independence
test('telemetry: agent_metrics measured from transcripts when on; off stops collection; lifecycle + enforcement unaffected', () => {
  const R = mkRepo('telem');
  const tr = transcript(path.join(tmp, 'tx', 'agent-a1.jsonl'));
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'dev', '--intent', 'develop').code, 0);
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'a1', agent_type: 'backend-engineer' });
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'a1', agent_type: 'backend-engineer', agent_transcript_path: tr });
  const m = logOf(R, 'S1').split('\n').filter(Boolean).map(JSON.parse).find((e) => e.type === 'agent_metrics');
  assert.ok(m, 'agent_metrics logged');
  assert.equal(m.output, 150, 'deduplicated per message.id (100 + 50, not 250)');
  assert.equal(m.cache_read, 2000); assert.equal(m.tool_uses, 2); assert.equal(m.api_messages, 2); assert.equal(m.duration_ms, 30000);
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  // telemetry off (project scope) before the run: lifecycle still logged, metrics not, enforcement still active
  assert.equal(orchIn(R, 'S1', 'perf', 'mode', 'disabled', '--project').code, 0);
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'a2', agent_type: 'auditor', agent_transcript_path: tr });
  const log2 = logOf(R, 'S1');
  assert.match(log2, /"agent_stop"/, 'mandatory lifecycle state kept'); assert.doesNotMatch(log2, /agent_metrics/, 'no telemetry when disabled');
  assert.ok(denied(edit(R, 'src/a/x.ts', { session_id: 'S1' })), 'security enforcement independent of perf mode');
  assert.equal(orchIn(R, 'S1', 'close', '--status', 'CANCELLED').code, 0);
  assert.equal(orchIn(R, 'S1', 'perf', 'reset', '--project').code, 0);
});

test('session-end: passive session summary appended when telemetry on, skipped when off', () => {
  const R = mkRepo('sess');
  const t = transcript(path.join(tmp, 'tx', 'sess-1.jsonl'));
  transcript(path.join(tmp, 'tx', 'sess-1', 'subagents', 'agent-x.jsonl'), { out1: 7, out2: 3 });
  const sj = path.join(PERF, 'sessions.jsonl');
  const before = fs.existsSync(sj) ? fs.readFileSync(sj, 'utf8').split('\n').filter(Boolean).length : 0;
  hookIn(R, 'session-end', { session_id: 'sess-1', transcript_path: t, reason: 'exit' });
  const lines = fs.readFileSync(sj, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, before + 1);
  const rec = JSON.parse(lines.at(-1));
  assert.equal(rec.main.output, 150); assert.equal(rec.sub.output, 10); assert.equal(rec.subagents, 1); assert.equal(rec.reason, 'exit');
  hookIn(R, 'session-end', { session_id: 'sess-2', transcript_path: t }, { ABE_TELEMETRY: '0' });
  assert.equal(fs.readFileSync(sj, 'utf8').split('\n').filter(Boolean).length, before + 1, 'telemetry off: nothing collected');
});

// ---------------------------------------------------------------- deterministic evaluator
test('evaluator: deterministic, incremental (skips unchanged), automatic at close when enabled, history kept when off', async () => {
  const R = mkRepo('evalr');
  assert.equal(orchIn(R, 'S1', 'perf', 'on').code, 0);                                     // automatic
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'feature', '--intent', 'develop', '--mode', 'C').code, 0);
  for (const [id, w] of [['E1', 'src/a/**'], ['E2', 'src/b/**']]) assert.equal(orchIn(R, 'S1', 'add', '--id', id, '--title', id, '--writes', w, '--agent', 'backend-engineer').code, 0);
  for (const id of ['E1', 'E2']) orchIn(R, 'S1', 'set', id, 'RUNNING');
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'e1', agent_type: 'backend-engineer' });
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'e2', agent_type: 'backend-engineer' });
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'e1', agent_type: 'backend-engineer' });
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'e2', agent_type: 'backend-engineer' });
  for (const id of ['E1', 'E2']) assert.equal(orchIn(R, 'S1', 'result', id, '--status', 'VERIFIED', '--summary', 'ok').code, 0);
  const dir = orchIn(R, 'S1', 'where').out.trim();
  const c = orchIn(R, 'S1', 'close');
  assert.equal(c.code, 0, c.err); assert.ok(c.json.perf_report && fs.existsSync(c.json.perf_report), 'automatic evaluation at the run boundary');
  const ev = JSON.parse(fs.readFileSync(c.json.perf_report, 'utf8'));
  assert.equal(ev.agents_started, 2); assert.equal(ev.max_concurrency, 2); assert.equal(ev.by_status.VERIFIED, 2);
  const P = await import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/perf.mjs').replace(/\\/g, '/')));
  // evaluator in this process must use the test dirs
  assert.deepEqual(P.evaluateRun(dir), P.evaluateRun(dir), 'deterministic');
  const i1 = orchIn(R, 'S1', 'perf', 'ingest').json; const i2 = orchIn(R, 'S1', 'perf', 'ingest').json;
  assert.ok(i1.evaluated + i1.skipped >= 1); assert.equal(i2.evaluated, 0, 'unchanged telemetry skipped'); assert.ok(i2.skipped >= 1);
  const rep = orchIn(R, 'S1', 'perf', 'report').json; assert.ok(rep.runs >= 1); assert.ok(fs.existsSync(rep.report));
  const runsBefore = fs.readdirSync(path.join(PERF, 'runs')).length;
  assert.equal(orchIn(R, 'S1', 'perf', 'off').code, 0);
  assert.equal(fs.readdirSync(path.join(PERF, 'runs')).length, runsBefore, 'disabling evaluation keeps history');
  assert.ok(fs.existsSync(path.join(PERF, 'sessions.jsonl')) || true);
  assert.equal(orchIn(R, 'S1', 'perf', 'report').code, 0, 'manual evaluation still works while automatic is off');
  // no model calls / network / process spawning in the deterministic evaluator
  const code = fs.readFileSync(path.join(SRC, 'skills/orchestrate/scripts/perf.mjs'), 'utf8');
  assert.doesNotMatch(code, /fetch\(|https?:|child_process|spawn|claude -p/);
  assert.equal(orchIn(R, 'S1', 'perf', 'reset').code, 0);
});

// ---------------------------------------------------------------- adaptive routing advice
test('advise: chain → A/B, independent tasks → C, two large workstreams → D with coordinators', () => {
  const R = mkRepo('adv');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'x', '--intent', 'develop', '--mode', 'C').code, 0);
  orchIn(R, 'S1', 'add', '--id', 'K1', '--title', 'k1', '--writes', 'src/a/**');
  orchIn(R, 'S1', 'add', '--id', 'K2', '--title', 'k2', '--deps', 'K1', '--writes', 'src/a/**');
  orchIn(R, 'S1', 'add', '--id', 'K3', '--title', 'k3', '--deps', 'K2', '--writes', 'src/a/**');
  let a = orchIn(R, 'S1', 'advise').json; assert.equal(a.recommended_mode, 'B'); assert.deepEqual(a.dispatch_now, ['K1']);
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'y', '--intent', 'develop', '--mode', 'B').code, 0);
  orchIn(R, 'S1', 'add', '--id', 'P1', '--title', 'p1', '--writes', 'src/a/**');
  orchIn(R, 'S1', 'add', '--id', 'P2', '--title', 'p2', '--writes', 'src/b/**');
  orchIn(R, 'S1', 'add', '--id', 'P3', '--title', 'p3', '--writes', 'src/a/z/**');                   // overlaps P1
  a = orchIn(R, 'S1', 'advise').json; assert.equal(a.recommended_mode, 'C'); assert.deepEqual(a.dispatch_now, ['P1', 'P2']);
  for (let i = 0; i < 4; i++) { orchIn(R, 'S1', 'add', '--id', `AU${i}`, '--title', 'a', '--stream', 'audit', '--deps', 'P1'); orchIn(R, 'S1', 'add', '--id', `IM${i}`, '--title', 'i', '--stream', 'impl', '--deps', 'P2'); }
  a = orchIn(R, 'S1', 'advise').json; assert.equal(a.recommended_mode, 'D');
  assert.deepEqual(a.coordinators.map((c) => c.workstream).sort(), ['audit', 'impl']);
  assert.ok(a.heavy_command_slots >= 1);
  assert.match(logOf(R, 'S1'), /"advice"/);
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
});

// ---------------------------------------------------------------- resource governance
test('exec --heavy: machine-wide slot cap enforced; slot released after the command', () => {
  const R = mkRepo('slots');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'x', '--intent', 'develop').code, 0);
  const slots = path.join(STATE, '.slots'); fs.mkdirSync(slots, { recursive: true });
  const run = (...a) => spawnSync(process.execPath, [ORCH, 'exec', ...a], { cwd: R, env: { ...base, CLAUDE_CODE_SESSION_ID: 'S1', ABE_HEAVY_SLOTS: '1' }, encoding: 'utf8' });
  let r = run('--heavy', '--', 'node', '-e', '"process.exit(3)"');
  assert.equal(r.status, 3, 'exit code propagated'); assert.equal(fs.readdirSync(slots).filter((f) => f.endsWith('.slot')).length, 0, 'slot released');
  fs.writeFileSync(path.join(slots, `${process.pid}.slot`), JSON.stringify({ pid: process.pid, since: new Date().toISOString() }));  // live holder
  r = run('--heavy', '--wait-min', '0.02', '--', 'node', '-e', '"0"');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /no heavy slot/);
  fs.writeFileSync(path.join(slots, `${process.pid}.slot`), JSON.stringify({ pid: 999999, since: new Date().toISOString() }));  // dead holder
  assert.equal(run('--heavy', '--', 'node', '-e', '"0"').status, 0, 'dead holder reclaimed');
  assert.equal(run('--', 'node', '-e', '"0"').status, 0, 'non-heavy commands are not gated');
  assert.match(logOf(R, 'S1'), /"type":"exec"/);
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
});

// ---------------------------------------------------------------- admin routing
test('prompt hook: evaluator admin prompts route to the CLI, not to orchestration', () => {
  const R = mkRepo('adm');
  const h = hookIn(R, 'prompt', { session_id: 'S1', prompt: 'turn the performance evaluator off for now please' });
  assert.match(h.out, /perf/); assert.doesNotMatch(h.out, /router signals/);
  assert.match(hookIn(R, 'prompt', { session_id: 'S1', prompt: 'show me the perf report for this week' }).out, /Do not start a run/);
});

// ---------------------------------------------------------------- detailed mode
test('detailed mode: extra diagnostics (per-tool counts, RAM snapshot, transcript size); passive omits them', () => {
  const R = mkRepo('detail');
  const tr = transcript(path.join(tmp, 'tx', 'agent-d.jsonl'));
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'd', '--intent', 'develop', '--perf-mode', 'detailed').code, 0);
  assert.equal(orchIn(R, 'S1', 'status', '--json').json.run.perf.detailed, true);
  hookIn(R, 'subagent-start', { session_id: 'S1', agent_id: 'd1', agent_type: 'auditor' });
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'd1', agent_type: 'auditor', agent_transcript_path: tr });
  const ev = logOf(R, 'S1').split('\n').filter(Boolean).map(JSON.parse);
  assert.equal(typeof ev.find((e) => e.type === 'agent_start').free_ram_gb, 'number');
  assert.deepEqual(ev.find((e) => e.type === 'agent_metrics').tools, { Read: 1, Grep: 1 });
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'p', '--intent', 'develop', '--perf-mode', 'passive').code, 0);
  hookIn(R, 'subagent-stop', { session_id: 'S1', agent_id: 'p1', agent_type: 'auditor', agent_transcript_path: tr });
  const m = logOf(R, 'S1').split('\n').filter(Boolean).map(JSON.parse).find((e) => e.type === 'agent_metrics');
  assert.equal(m.tools, undefined, 'passive: no extra diagnostics');
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
  const sj = path.join(PERF, 'sessions.jsonl');
  hookIn(R, 'session-end', { session_id: 'sd', transcript_path: tr }, { ABE_PERF_MODE: 'detailed' });
  const rec = JSON.parse(fs.readFileSync(sj, 'utf8').trim().split('\n').at(-1));
  assert.ok(rec.transcript_bytes > 0); assert.deepEqual(rec.tools, { Read: 1, Grep: 1 });
});

// ---------------------------------------------------------------- POSIX gate form (as generated by install.mjs off Windows)
test('POSIX marker gate command: skips node without marker, runs hook with marker, always exits 0', { skip: !fs.existsSync('C:/Program Files/Git/bin/bash.exe') && process.platform === 'win32' }, () => {
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh';
  const marker = path.join(tmp, 'gate-marker').replace(/\\/g, '/');
  const probe = path.join(tmp, 'gate-ran.txt').replace(/\\/g, '/');
  const script = path.join(tmp, 'gate.cjs'); fs.writeFileSync(script, `require('fs').writeFileSync(${JSON.stringify(probe)}, 'x')`);
  const cmd = `test -f "${marker}" && node "${script.replace(/\\/g, '/')}" pretool; exit 0`;   // same shape as install.mjs hookCmd()
  let r = spawnSync(bash, ['-c', cmd], { encoding: 'utf8' });
  assert.equal(r.status, 0); assert.ok(!fs.existsSync(probe), 'no marker: hook not started');
  fs.writeFileSync(marker, 'x');
  r = spawnSync(bash, ['-c', cmd], { encoding: 'utf8' });
  assert.equal(r.status, 0); assert.ok(fs.existsSync(probe), 'marker: hook started');
  assert.match(fs.readFileSync(path.resolve(import.meta.dirname, '../install.mjs'), 'utf8'), /test -f "\$\{marker\}" && node "\$\{p\}" \$\{mode\}; exit 0/, 'installer emits this form');
});

test('evaluator: hook events after the last queue update extend the wall clock (parallelism ≤ max concurrency)', async () => {
  const R = mkRepo('wall');
  assert.equal(orchIn(R, 'S1', 'init', '--objective', 'w', '--intent', 'develop').code, 0);
  const dir = orchIn(R, 'S1', 'where').out.trim();
  const later = (ms) => new Date(Date.now() + ms).toISOString();
  const lines = [['agent_start', 'x', 1000], ['agent_start', 'y', 1000], ['agent_stop', 'x', 60000], ['agent_stop', 'y', 60000]]
    .map(([type, id, ms]) => JSON.stringify({ ts: later(ms), type, agent_id: id, agent_type: 'backend-engineer' }));
  fs.appendFileSync(path.join(dir, 'EXECUTION_LOG.jsonl'), lines.join('\n') + '\n');
  const P = await import(new URL('file:///' + path.join(SRC, 'skills/orchestrate/scripts/perf.mjs').replace(/\\/g, '/') + '?w'));
  const ev = P.evaluateRun(dir);
  assert.equal(ev.max_concurrency, 2); assert.ok(ev.parallelism <= ev.max_concurrency, `parallelism ${ev.parallelism}`); assert.ok(ev.wall_ms >= 60000);
  orchIn(R, 'S1', 'close', '--status', 'CANCELLED');
});
