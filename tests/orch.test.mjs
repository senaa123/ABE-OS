// Run: node --test tests/   (uses an isolated ABE_STATE_DIR and a disposable git repo)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const SRC = process.env.ABE_SRC || path.resolve(import.meta.dirname, '../src');
const ORCH = path.join(SRC, 'skills/orchestrate/scripts/orch.mjs');
const HOOK = path.join(SRC, 'hooks/abe-hook.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abe-test-'));
const STATE = path.join(tmp, 'state');
const REPO = path.join(tmp, 'repo');
fs.mkdirSync(path.join(REPO, 'src/a'), { recursive: true });
fs.mkdirSync(path.join(REPO, 'src/b'), { recursive: true });
execFileSync('git', ['init', '-q'], { cwd: REPO });
const env = { ...process.env, ABE_STATE_DIR: STATE, ABE_PERF_DIR: path.join(tmp, 'perf'), CLAUDE_CODE_SESSION_ID: 'S1' };
delete env.ABE_PERF_MODE; delete env.ABE_TELEMETRY;

const orch = (...args) => {
  const r = spawnSync(process.execPath, [ORCH, ...args], { cwd: REPO, env, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() };
};
const hook = (mode, input) => {
  const r = spawnSync(process.execPath, [HOOK, mode], { cwd: REPO, env, input: JSON.stringify({ cwd: REPO, session_id: 'S1', ...input }), encoding: 'utf8' });
  return { code: r.status, out: r.stdout, json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() };
};
const denied = (h) => h.json?.hookSpecificOutput?.permissionDecision === 'deny';

test('lib: glob matching and overlap', async () => {
  const L = await import(new URL('file://' + path.join(SRC, 'skills/orchestrate/scripts/lib.mjs').replace(/\\/g, '/')));
  assert.ok(L.matchAny('src/a/x/y.ts', ['src/a/**']));
  assert.ok(L.matchAny('src/a/y.ts', ['src/a/*.ts']));
  assert.ok(!L.matchAny('src/b/y.ts', ['src/a/**']));
  assert.ok(L.matchAny('src/a/deep/f.js', ['src/a']));
  assert.ok(L.matchAny('db/V3__x.sql', ['db/*.{sql,xml}']));
  assert.ok(L.globsOverlap(['src/**'], ['src/a/**']));
  assert.ok(!L.globsOverlap(['src/a/**'], ['src/b/**']));
  assert.ok(L.globsOverlap(['src/a/f.ts'], ['src/a']));
  assert.ok(!L.globsOverlap(['src/a/f.ts'], ['src/a/g.ts']));
});

test('no active run → hooks are silent no-ops', () => {
  assert.equal(hook('pretool', { tool_name: 'Edit', tool_input: { file_path: path.join(REPO, 'src/a/x.ts') } }).out, '');
  assert.equal(hook('session-start', { source: 'startup' }).out, '');
  assert.equal(hook('prompt', { prompt: 'what does this do' }).out, '');
});

test('prompt router hints: simple prompt silent, complex prompt flagged, profile detected', () => {
  assert.equal(hook('prompt', { prompt: 'Fix the typo in README line 3' }).out, '');
  const h = hook('prompt', { prompt: 'Audit authentication and fix confirmed issues, use economy mode' });
  const ctx = h.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /audit/); assert.match(ctx, /audit\+remediate/); assert.match(ctx, /economy/);
  assert.equal(hook('prompt', { prompt: '/orchestrate audit the whole backend please' }).out, '');
  assert.match(hook('prompt', { prompt: 'Perform a security audit of the payment module please' }).out, /init --readonly/);
  assert.doesNotMatch(h.out, /init --readonly/, 'remediation prompts get no read-only hint');
  assert.match(hook('prompt', { prompt: 'Design an architectural change to move orders to events' }).out, /design.*init --readonly/);
  assert.match(hook('prompt', { prompt: 'Implement order export across the orders and billing modules' }).out, /develop/);
});

test('scheduler: dependencies, cycles, readiness, conflicts, attempts', () => {
  assert.equal(orch('init', '--objective', 'feature X', '--intent', 'develop', '--mode', 'C').code, 0);
  assert.notEqual(orch('init', '--objective', 'second').code, 0, 'second active run refused');
  assert.equal(orch('add', '--id', 'T1', '--title', 'contract', '--writes', 'src/contract/**', '--critical').code, 0);
  assert.equal(orch('add', '--id', 'T2', '--title', 'impl a', '--deps', 'T1', '--writes', 'src/a/**', '--agent', 'backend-engineer').code, 0);
  assert.equal(orch('add', '--id', 'T3', '--title', 'impl b', '--deps', 'T1', '--writes', 'src/b/**', '--agent', 'backend-engineer').code, 0);
  assert.equal(orch('add', '--id', 'T4', '--title', 'tests', '--deps', 'T2,T3', '--writes', 'src/a/**,src/b/**').code, 0);
  const bad = orch('add', '--id', 'T5', '--deps', 'NOPE');
  assert.notEqual(bad.code, 0); assert.match(bad.err, /unknown dependency/);
  // cycle via bulk file
  const f = path.join(tmp, 'cyc.json');
  fs.writeFileSync(f, JSON.stringify([{ id: 'C1', deps: ['C2'] }, { id: 'C2', deps: ['C1'] }]));
  const cyc = orch('add', '--file', f); assert.notEqual(cyc.code, 0); assert.match(cyc.err, /cycle/);
  // readiness
  let ready = orch('ready', '--json').json; assert.deepEqual(ready.map((r) => r.id), ['T1']);
  assert.notEqual(orch('set', 'T2', 'RUNNING').code, 0, 'blocked by deps');
  assert.equal(orch('set', 'T1', 'RUNNING', '--agent', 'architect').code, 0);
  assert.equal(orch('result', 'T1', '--status', 'VERIFIED', '--summary', 'ok').code, 0);
  ready = orch('ready', '--json').json; assert.deepEqual(ready.map((r) => r.id).sort(), ['T2', 'T3']);
  assert.equal(orch('set', 'T2', 'RUNNING').code, 0);
  assert.equal(orch('set', 'T3', 'RUNNING').code, 0, 'disjoint scopes run in parallel');
  assert.equal(orch('illegal').code, 1);
  assert.notEqual(orch('set', 'T2', 'PENDING').code, 0, 'illegal transition rejected');
  // rework loop and attempt cap
  assert.equal(orch('set', 'T2', 'REWORK', '--note', 'test failed').code, 0);
  assert.equal(orch('set', 'T2', 'RUNNING').code, 0);
  assert.equal(orch('set', 'T2', 'REWORK').code, 0);
  assert.equal(orch('set', 'T2', 'RUNNING').code, 0);
  assert.equal(orch('set', 'T2', 'REWORK').code, 0);
  const cap = orch('set', 'T2', 'RUNNING'); assert.notEqual(cap.code, 0); assert.match(cap.err, /attempts/);
  assert.equal(orch('validate').json.valid, true);
});

test('governance hook: write scope enforced per agent type; main session allowed', () => {
  const inA = path.join(REPO, 'src/b/file.ts');   // T3 (backend-engineer) RUNNING with src/b/**
  const out = path.join(REPO, 'src/other/file.ts');
  assert.ok(!denied(hook('pretool', { tool_name: 'Edit', agent_id: 'x1', agent_type: 'backend-engineer', tool_input: { file_path: inA } })));
  assert.ok(denied(hook('pretool', { tool_name: 'Write', agent_id: 'x1', agent_type: 'backend-engineer', tool_input: { file_path: out } })));
  assert.ok(denied(hook('pretool', { tool_name: 'Write', agent_id: 'x2', agent_type: 'qa-engineer', tool_input: { file_path: inA } })));
  assert.ok(!denied(hook('pretool', { tool_name: 'Write', tool_input: { file_path: out } })), 'main session integrates');
  assert.ok(!denied(hook('pretool', { tool_name: 'Write', agent_type: 'qa-engineer', tool_input: { file_path: path.join(os.tmpdir(), 'x.txt') } })), 'outside project');
  // telemetry
  hook('subagent-start', { agent_id: 'x1', agent_type: 'backend-engineer' });
  hook('subagent-stop', { agent_id: 'x1', agent_type: 'backend-engineer' });
  const log = fs.readFileSync(path.join(orch('where').out.trim(), 'EXECUTION_LOG.jsonl'), 'utf8');
  assert.match(log, /"agent_start"/); assert.match(log, /"agent_stop"/); assert.match(log, /"write_check","decision":"deny"/);
  // session-start notice for unfinished run
  assert.match(hook('session-start', { source: 'resume' }).json.hookSpecificOutput.additionalContext, /unfinished orchestration run/);
});

test('recovery: resume reports orphaned + stale work; close guards completion', () => {
  assert.equal(orch('add', '--id', 'T6', '--title', 'orphan', '--writes', 'src/c/**').code, 0);
  assert.equal(orch('set', 'T6', 'RUNNING', '--agent', 'backend-engineer').code, 0); // session "dies" here
  fs.writeFileSync(path.join(REPO, 'src/b/done.ts'), 'x');
  assert.equal(orch('result', 'T3', '--status', 'VERIFIED', '--files', 'src/b/done.ts').code, 0);
  const t = new Date(Date.now() + 10000); fs.utimesSync(path.join(REPO, 'src/b/done.ts'), t, t); // modified after result
  const r = orch('resume').out;
  assert.match(r, /Orphaned[^\n]*T6/); assert.match(r, /Stale.*T3:src\/b\/done.ts/); assert.match(r, /Unfinished/); assert.match(r, /Unevidenced completions[^\n]*T1/);
  assert.notEqual(orch('close').code, 0, 'cannot close COMPLETED with unfinished tasks');
  assert.equal(orch('accept', '--report', 'partial').json.unfinished.includes('T4'), true);
  assert.equal(orch('close', '--status', 'FAILED').code, 0);
  assert.equal(hook('session-start', { source: 'startup' }).out, '', 'no notice after close');
});

test('read-only audit run: all project writes denied, even for main session; tasks cannot declare writes', () => {
  assert.equal(orch('init', '--objective', 'audit', '--intent', 'audit', '--readonly').code, 0);
  assert.notEqual(orch('add', '--id', 'A1', '--writes', 'src/**').code, 0);
  assert.equal(orch('add', '--id', 'A1', '--title', 'audit api').code, 0);
  assert.ok(denied(hook('pretool', { tool_name: 'Edit', tool_input: { file_path: path.join(REPO, 'src/a/x.ts') } })));
  assert.ok(!denied(hook('pretool', { tool_name: 'Write', tool_input: { file_path: path.join(STATE, 'notes.md') } })), 'state dir writable');
  // stale expiry: same run, hook with ABE_STALE_HOURS tiny => not enforced
  const r2 = spawnSync(process.execPath, [HOOK, 'pretool'], { cwd: REPO, env: { ...env, ABE_STALE_HOURS: '0.0000001' }, input: JSON.stringify({ cwd: REPO, tool_name: 'Edit', tool_input: { file_path: path.join(REPO, 'src/a/x.ts') } }), encoding: 'utf8' });
  assert.equal(r2.stdout, '', 'stale run not enforced');
  assert.equal(orch('close', '--status', 'CANCELLED').code, 0);
});

test('concurrency: parallel writers do not corrupt state', async () => {
  orch('init', '--objective', 'concurrency');
  const procs = Array.from({ length: 12 }, (_, i) => new Promise((res) => {
    import('node:child_process').then(({ spawn }) => {
      const p = spawn(process.execPath, [ORCH, 'add', '--id', `P${i}`, '--title', `p${i}`], { cwd: REPO, env });
      p.on('exit', (c) => res(c));
    });
  }));
  const codes = await Promise.all(procs);
  assert.ok(codes.every((c) => c === 0), `codes ${codes}`);
  const st = orch('status', '--json').json;
  assert.equal(st.tasks.length, 12);
  assert.equal(orch('validate').json.valid, true);
  orch('close', '--status', 'CANCELLED');
});
