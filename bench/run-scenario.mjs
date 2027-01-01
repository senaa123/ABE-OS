#!/usr/bin/env node
// Runtime validation / benchmark harness. Runs a real headless Claude Code session on a disposable fixture
// and records OBSERVED behaviour only (from stream-json), never model self-reports.
//   node bench/run-scenario.mjs <scenarioId> [--model <alias>] [--keep] [--budget <usd>]
// Output: reports/runs/<scenario>-<ts>.json  (metrics + observations), prints a one-line summary.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { SCENARIOS } from './scenarios.mjs';
const L = await import(new URL('file:///' + path.join(os.homedir(), '.claude/skills/orchestrate/scripts/lib.mjs').replace(/\\/g, '/')));

const DEV = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CLAUDE = process.env.CLAUDE_BIN || 'claude';
const args = process.argv.slice(2);
const id = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const sc = SCENARIOS[id];
if (!sc) { console.error(`unknown scenario. Available: ${Object.keys(SCENARIOS).join(', ')}`); process.exit(1); }

const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
const repo = path.join(DEV, '.runtime', `${id}-${ts}-${Math.random().toString(36).slice(2, 6)}`);
if (sc.repoUrl) execFileSync('git', ['clone', '-q', '--depth', '1', sc.repoUrl, repo], { stdio: 'ignore' });
else execFileSync(process.execPath, [path.join(DEV, 'fixtures', 'make-fixture.mjs'), repo, ...(sc.large ? ['--large'] : []), ...(sc.xl ? ['--xl'] : [])], { stdio: 'ignore' });
const ORCH = path.join(os.homedir(), '.claude', 'skills', 'orchestrate', 'scripts', 'orch.mjs');
const orch = (...a) => execFileSync(process.execPath, [ORCH, ...a], { cwd: repo, encoding: 'utf8' });
if (sc.setup) sc.setup({ repo, orch });

const allowed = ['Read', 'Grep', 'Glob', 'Agent', 'Skill', 'TodoWrite', 'Bash(node *)', 'Bash(npm test*)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(ls *)',
  'PowerShell(node *)', 'PowerShell(npm test*)', 'PowerShell(git status*)', 'PowerShell(git diff*)', 'PowerShell(git log*)', ...(sc.allowEdits ? ['Edit', 'Write'] : [])];
const cliArgs = ['-p', sc.prompt + (process.env.ABE_ARM_SUFFIX || ''), '--output-format', 'stream-json', '--verbose', '--include-hook-events',
  '--permission-mode', sc.allowEdits ? 'acceptEdits' : 'default', '--permission-prompts', 'none',
  '--allowedTools', allowed.join(','), '--max-budget-usd', opt('--budget', String(sc.budget || 3)), '--no-session-persistence'];
if (opt('--model')) cliArgs.push('--model', opt('--model'));

const t0 = Date.now();
const obs = { agents: [], nestedAgents: [], skills: [], edits: [], bash: [], denials: [], hookEvents: {}, toolUses: 0 };
let result = null; let buf = '';
const child = spawn(CLAUDE, cliArgs, { cwd: repo, env: { ...process.env } });
child.stdout.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === 'result') result = m;
    if (m.type === 'system' && /hook/.test(m.subtype || '')) { const k = `${m.hook_event || m.hook_event_name || m.subtype}`; obs.hookEvents[k] = (obs.hookEvents[k] || 0) + 1; }
    const content = m.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c.type === 'tool_use') {
        obs.toolUses++;
        const nested = !!m.parent_tool_use_id;
        if (c.name === 'Agent' || c.name === 'Task') (nested ? obs.nestedAgents : obs.agents).push({ type: c.input?.subagent_type || 'general-purpose', bg: !!c.input?.run_in_background, model: c.input?.model, desc: c.input?.description });
        if (c.name === 'Skill') obs.skills.push(c.input?.skill || c.input?.name);
        if (['Edit', 'Write', 'MultiEdit'].includes(c.name)) obs.edits.push({ file: path.relative(repo, c.input?.file_path || '').replace(/\\/g, '/'), nested });
        if (c.name === 'Bash' || c.name === 'PowerShell') obs.bash.push(String(c.input?.command).slice(0, 160));
      }
      if (c.type === 'tool_result' && /ABE governance/.test(JSON.stringify(c.content || ''))) obs.denials.push(String(JSON.stringify(c.content)).slice(0, 200));
    }
  }
});
let stderr = ''; child.stderr.on('data', (d) => { stderr += d; });
child.on('exit', (code) => {
  const diff = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
  let tests = null; if (sc.repoUrl) tests = 'n/a'; else try { execFileSync('npm', ['test'], { cwd: repo, stdio: 'ignore', shell: true }); tests = 'PASS'; } catch { tests = 'FAIL'; }
  // ABE telemetry written by hooks (measured)
  const logs = [];
  const rd = path.join(L.projectStateDir(repo), 'runs');
  for (const r of fs.existsSync(rd) ? fs.readdirSync(rd) : []) {
    const f = path.join(rd, r, 'EXECUTION_LOG.jsonl');
    if (fs.existsSync(f)) logs.push(...fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  }
  const rec = {
    scenario: id, arm: process.env.ABE_ARM || "adaptive", prompt: sc.prompt, ts, exit: code, wall_ms: Date.now() - t0, repo,
    metrics: result ? { duration_ms: result.duration_ms, num_turns: result.num_turns, total_cost_usd: result.total_cost_usd, usage: result.usage, is_error: result.is_error, subtype: result.subtype } : null,
    observed: obs, changed_files: diff, tests_after: tests,
    abe_log: logs.map((l) => ({ type: l.type, agent_type: l.agent_type, task: l.task, to: l.to, decision: l.decision, file: l.file, readonly: l.readonly, mode: l.mode })),
    final_text: (result?.result || '').slice(0, 4000), stderr: stderr.slice(0, 1000),
  };
  rec.checks = sc.expect ? sc.expect(rec) : {};
  const outDir = path.join(DEV, 'reports', 'runs'); fs.mkdirSync(outDir, { recursive: true });
  const f = path.join(outDir, `${id}-${rec.arm}-${path.basename(repo)}.json`); fs.writeFileSync(f, JSON.stringify(rec, null, 2));
  const pass = Object.values(rec.checks).every(Boolean);
  console.log(`${id}: ${pass ? 'PASS' : 'CHECK-FAIL'} ${JSON.stringify(rec.checks)} agents=${obs.agents.map((a) => a.type)} nested=${obs.nestedAgents.map((a) => a.type)} skills=${obs.skills} edits=${obs.edits.map((e) => e.file)} denials=${obs.denials.length} changed=${diff.length} turns=${rec.metrics?.num_turns} cost=${rec.metrics?.total_cost_usd} ms=${rec.metrics?.duration_ms}\n  -> ${f}`);
  if (!args.includes('--keep') && pass) fs.rmSync(repo, { recursive: true, force: true });
});
