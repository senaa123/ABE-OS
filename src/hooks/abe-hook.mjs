#!/usr/bin/env node
// ABE OS V1.2.1 hook entry: node abe-hook.mjs <prompt|pretool|pretool-shell|pretool-agent|session-start|session-end|subagent-start|subagent-stop>
// Design: fast path exits in a few ms when no ABE run is active. Fail-open: any internal error exits 0 silently,
// so a bug here can never break a Claude Code session. Only deliberate policy denials block.
// Disable entirely with env ABE_HOOKS=0. Disable write enforcement only with ABE_ENFORCE=0.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const mode = process.argv[2];
if (process.env.ABE_HOOKS === '0') process.exit(0);

let L;
try { L = await import(new URL('../skills/orchestrate/scripts/lib.mjs', import.meta.url)); } catch { process.exit(0); }

// Read stdin as a stream: fs.readFileSync(0) is unreliable on Windows pipes (EOF/EAGAIN), which made the hook
// fail open silently. Hard cap of 3 s so a missing EOF can never hang a session.
let raw = '';
try {
  raw = await new Promise((resolve) => {
    let buf = ''; const done = () => resolve(buf);
    const t = setTimeout(done, 3000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { buf += d; });
    process.stdin.on('end', () => { clearTimeout(t); done(); });
    process.stdin.on('error', () => { clearTimeout(t); done(); });
  });
} catch { process.exit(0); }
let input = {};
try { input = JSON.parse(raw || '{}'); } catch { process.exit(0); }
const cwd = input.cwd || process.cwd();
const emit = (event, extra) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...extra } }));

// ---- UserPromptSubmit: deterministic routing hint (model still decides) ----
const SIGNALS = [
  [/\baudit\b|\bproduction[- ]readiness\b|\bsecurity review\b/i, 'audit'],
  [/\b(fix|remediat\w*|resolve)\b.*\b(confirmed|findings|issues)\b|\baudit\b.*\b(and|then)\b.*\bfix/i, 'audit+remediate'],
  [/\binvestigat\w*\b|\bintermittent\b|\broot[- ]cause\b|\brace condition\b|\bdeadlock\b|\bmemory leak\b/i, 'investigate'],
  [/\b(upgrade|migrat\w*)\b.*\b(framework|database|db|version|spring|hibernate|django|rails|node|java|\.net|orm|schema)\b/i, 'migrate'],
  [/\b(implement|build|create|add)\b.*\b(modules?|features?|services?|subsystems?|integrations?|apis?|endpoints?)\b/i, 'develop'],
  [/\b(design|architect\w*|propose)\b.*\b(system|architecture|service|module|change)\b/i, 'design'],
  [/\b(across|cross[- ]module|multiple (services|modules)|end[- ]to[- ]end|whole (backend|codebase|repo))\b/i, 'broad-scope'],
  [/\brefactor\b/i, 'refactor'],
  [/\b(generate|write)\b.*\bdoc(s|umentation)?\b/i, 'document'],
  [/\b(optimi[sz]e|performance|latency|throughput|slow)\b/i, 'perf'],
];
const PROFILE = [[/\b(economy|minimi[sz]e tokens|cheap(ly)?|low cost)\b/i, 'economy'], [/\b(performance mode|prioriti[sz]e (execution )?speed|as fast as possible|parallel(ize|ise) aggressively)\b/i, 'performance']];

const SESSION = input.session_id || null;
// V1.2: only short prompts are administrative. A long brief that mentions the evaluator is engineering work (V1.1 misrouted those).
const isEvaluatorPrompt = (p) => L.isAdminPrompt(p);

function onPrompt() {
  const p = String(input.prompt || '');
  if (!p) return;
  const parts = [];
  const acts = L.activeRunsFor(cwd, SESSION);
  // V1.2.1: explicit user decisions on pending repository requests. The model cannot produce a user prompt, so this is
  // the approval channel. Ambiguous lines, embedded mentions and system notifications are ignored (never approval).
  const decisions = acts.length ? L.parseDecisions(p) : [];
  for (const a of acts) {
    if (!decisions.length) break;
    const reqs = L.approvalState(a.dir);
    for (const d of decisions) {
      const r = reqs.get(d.id);
      if (!r || r.status !== 'pending') continue;
      L.appendEvent(a.dir, L.APPROVALS_FILE, { ev: 'decision', id: d.id, decision: d.decision, source: 'user-prompt', scope: r.scope, specialists: r.specialists });
      L.appendLog(a.dir, { type: 'repo_decision', id: d.id, decision: d.decision, repo: r.repo, scope: r.scope, specialists: r.specialists, source: 'user-prompt' });
      parts.push(d.decision === 'approve'
        ? `ABE: the user APPROVED ${d.id}: ${r.repo}, write scope ${r.scope.join(', ')}, specialist access ${r.specialists ? 'yes (tasks need --repo ' + r.name + ')' : 'no'}, valid until run ${a.st.run.id} closes. Not an approval to commit, push, deploy or delete. Retry the pending write.`
        : `ABE: the user DENIED ${d.id} (${r.repo}). Do not write there. Keep existing work, replan without it or report the blocker.`);
    }
  }
  if (p.trimStart().startsWith('/')) { if (parts.length) emit('UserPromptSubmit', { additionalContext: parts.join(' ') }); return; }
  const act = acts[0] || null;
  for (const a of acts) L.ensureMarkers(a.st);                            // self-heal BOTH launcher gating markers (V1.2)
  if (act) {
    const open = act.st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED').length;
    parts.push(`ABE: active run ${act.st.run.id} (${act.st.run.intent}${act.st.run.readonly ? ', READ-ONLY' : ''}, ${open} unfinished tasks). If this prompt continues it: orch.mjs status. If unrelated, ignore.`);
  }
  if (isEvaluatorPrompt(p)) {
    // administrative request: route to the CLI, never to an orchestration run or specialists
    parts.push('ABE: performance-evaluator administration. Use `orch.mjs perf <status|on|off|mode|telemetry|frequency|report>` directly. Do not start a run or agents.');
  } else if (p.length >= 25) {
    const hits = [...new Set(SIGNALS.filter(([re]) => re.test(p)).map(([, k]) => k))];
    // V1.2 multi-domain route hint (deterministic heuristic; uses only the cached project detection, never scans)
    let rt = null; try { rt = L.route(p, L.cachedDetect(L.findProjectRoot(cwd))); } catch {}
    if (rt && !rt.admin && rt.mode !== 'A') parts.push(`ABE route (heuristic): domain=${rt.domain}${rt.cross_repo ? ' cross-repo' : ''} mode≥${rt.mode}; specialists: ${rt.specialists.join(', ') || 'none'}; gates: ${rt.gates.filter((g) => !['requirements', 'final-acceptance'].includes(g)).join(', ') || 'basic'}.`);
    if (hits.length) parts.push(`ABE router signals: ${hits.join(', ')}. ${hits.some((k) => ['audit', 'audit+remediate', 'migrate'].includes(k)) ? 'Load the orchestrate skill (required for audits/migrations).' : 'Assess mode (A direct … D hierarchical). For B–D load the orchestrate skill. Stay direct if simple.'}`);
    if (hits.some((k) => ['audit', 'investigate', 'design'].includes(k)) && !hits.includes('audit+remediate') && !/\b(fix|implement|remediat)/i.test(p) && !act)
      parts.push('Read-only intent: before delegating, run orch.mjs init --readonly (arms edit blocking).');
  }
  const prof = PROFILE.find(([re]) => re.test(p));
  if (prof) parts.push(`ABE profile override requested: ${prof[1]}.`);
  if (parts.length) emit('UserPromptSubmit', { additionalContext: parts.join(' ') });
}

// ---- governed path resolution: worktrees map to their main repository (V1.1) ----
function governed(absTarget, act) {
  if (L.isUnder(absTarget, L.STATE_ROOT)) return null;                       // ABE state is always writable
  // nearest existing ancestor: the file may not exist yet
  let probe = absTarget; while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) break; probe = up; }
  const info = L.gitRootInfo(fs.existsSync(probe) && fs.statSync(probe).isDirectory() ? probe : path.dirname(probe));
  // V1.2: a cross-repo run governs every authorized repository (and its worktrees); single-repo runs only their own
  const repos = act.st.run.repos || { primary: act.root };
  // V1.2.1: canonical comparison (junctions, symlinks, case) so an alias path cannot escape or spoof a repository
  const mainC = info ? L.canon(info.main) : null, absC = L.canon(absTarget);
  const under = (rootC) => absC === rootC || absC.startsWith(rootC + '/');
  // relative paths keep the caller's casing; an alias path (junction) falls back to the canonical relative path
  const relTo = (root) => { const r = path.relative(root, absTarget); return (r && !r.startsWith('..') && !path.isAbsolute(r) ? r : path.relative(L.canon(root), absC)).replace(/\\/g, '/'); };
  const relGit = () => path.relative(info.root, absTarget).replace(/\\/g, '/');
  for (const [name, root] of Object.entries(repos)) {
    const primary = L.norm(root) === L.norm(act.root);
    const repo = primary && !act.st.run.repos ? null : name;
    const rootC = L.canon(root);
    if (info && mainC === rootC) return { rel: relGit(), worktree: info.worktree, repo, primary };
    if (under(rootC)) return { rel: relTo(root), worktree: null, repo, primary };
  }
  // V1.2.1: repositories the user explicitly approved for this objective
  for (const r of L.approvedRepos(act.dir)) {
    const rootC = L.canon(r.repo);
    if ((info && mainC === rootC) || under(rootC)) return { rel: info && mainC === rootC ? relGit() : relTo(r.repo), worktree: info?.worktree || null, repo: r.name, approved: r };
  }
  // any other git repository: discovering it on disk grants nothing (V1.2.1: also in single-repo runs)
  if (info) return { unauthorized: true, rel: absTarget.replace(/\\/g, '/'), worktree: info.worktree, repoRoot: info.main };
  return null;                                                              // outside any repository: not governed
}
const deny = (why) => emit('PreToolUse', { permissionDecision: 'deny', permissionDecisionReason: `ABE governance: ${why}` });
const logCheck = (act, decision, file, reason, extra = {}) => { try { L.appendLog(act.dir, { type: 'write_check', decision, file, agent_type: input.agent_type || 'main', reason, ...extra }); } catch {} };

// ---- PreToolUse(Edit|Write|MultiEdit|NotebookEdit): read-only runs, repository authorization, instance write scopes ----
const isProtectedState = (abs) => L.PROTECTED_STATE.includes(path.basename(abs)) && (L.isUnder(abs, L.STATE_ROOT) || L.canon(abs).startsWith(L.canon(L.STATE_ROOT) + '/'));
const curAttempt = (t) => (t.attempts || []).length;
// master write into a repository the run does not authorize: deny + one pending request (never asks twice for a repo)
function masterNeedsApproval(act, g, abs, via) {
  const { req, created } = L.requestRepo(act, { repo: g.repoRoot, file: abs, by: 'main' });
  if (created) L.appendLog(act.dir, { type: 'repo_request', id: req.id, repo: req.repo, via });
  logCheck(act, 'deny', g.rel, req.status === 'denied' ? 'repo-approval-denied' : 'repo-approval-required', { request: req.id, via });
  if (req.status === 'denied') return deny(`the user denied write access to ${req.repo} (${req.id}). Keep existing work and replan without this repository, or report the blocker. A new request needs a new reason: orch repo request --path "${req.repo}" --reason "…" --force.`);
  return deny(`${g.repoRoot} is not an authorized repository of run ${act.st.run.id}. Writing there needs the user's explicit approval: request ${req.id} is pending. (1) Describe it: orch repo request --id ${req.id} --reason "…" --change "…" --scope "glob,…" --specialists yes|no. (2) Show the user \`orch repo show ${req.id}\` and ask them to reply "approve ${req.id}" or "deny ${req.id}". (3) Do not write there until they answer; silence is not approval. If no user can answer (non-interactive), report this as blocked.`);
}
function onPreTool() {
  if (process.env.ABE_ENFORCE === '0') return;
  const ti = input.tool_input || {};
  const target = ti.file_path || ti.notebook_path || ti.path;
  if (!target) return;
  const abs = path.resolve(cwd, target);
  // V1.2.1: authorization state is written only by ABE (hooks + orch), never by a tool call of any agent
  if (isProtectedState(abs)) return deny(`${path.basename(abs)} is ABE authorization state. It is written only by ABE itself; repository approvals come only from the user's own prompt.`);
  // Every run that applies to this session is checked (an owned run plus a shared one, or all runs when the payload
  // carries no session id): any READ-ONLY run denies; otherwise a subagent write needs a grant from one governing run.
  const runs = L.activeRunsFor(cwd, SESSION).map((act) => ({ act, g: governed(abs, act) })).filter((x) => x.g);
  if (!runs.length) return;
  const ro = runs.find((x) => x.act.st.run.readonly);
  if (ro) {
    const { act, g } = ro;
    logCheck(act, 'deny', g.rel, 'readonly', { worktree: g.worktree });
    return deny(`run ${act.st.run.id} is READ-ONLY (${act.st.run.intent}). Do not modify project files${g.worktree ? ` (worktree ${g.worktree})` : ''}. Report findings instead. To change this, the user must authorize remediation and the orchestrator must close the run and start a writable one.`);
  }
  const unauth = runs.find((x) => x.g.unauthorized);
  if (unauth && runs.every((x) => x.g.unauthorized)) {
    const { act, g } = unauth;
    if (input.agent_type) {
      logCheck(act, 'deny', g.rel, 'unauthorized-repo', { agent_id: input.agent_id || null });
      return deny(`${g.repoRoot} is not an authorized repository of run ${act.st.run.id} (authorized: ${Object.keys(act.st.run.repos || { [path.basename(act.root)]: 1 }).join(', ')}). Specialists cannot obtain repository access. Report the need to the orchestrator, which can ask the user.`);
    }
    return masterNeedsApproval(act, g, abs, 'tool');
  }
  if (!input.agent_type) {
    // master in a user-approved repository: only inside the approved scope
    const ap = runs.find((x) => x.g.approved);
    if (ap && runs.every((x) => x.g.approved) && !L.matchAny(ap.g.rel, ap.g.approved.scope)) {
      logCheck(ap.act, 'deny', ap.g.rel, 'outside-approved-scope', { request: ap.g.approved.id });
      return deny(`${ap.g.rel} is outside the scope the user approved in ${ap.g.approved.id} (${ap.g.approved.scope.join(', ')}). Ask for an expansion: orch repo request --path "${ap.g.approved.repo}" --scope "…" --reason "…" --force, then wait for the user's decision.`);
    }
    return;                                                                 // master integrates in authorized repos
  }
  // ---- specialist instance (V1.2.1): permissions belong to ONE native agent instance bound to ONE task attempt ----
  const repoOk = (t, g) => (g.approved ? !!g.approved.specialists && t.repo === g.repo : (t.repo ? t.repo === g.repo : (g.primary !== false)));
  const grants = (t, g) => !!t && !g.unauthorized && repoOk(t, g) && L.matchAny(g.rel, t.writes) && (t.isolation !== 'worktree' || !!g.worktree);
  const results = runs.filter((x) => !x.g.unauthorized).map(({ act, g }) => {
    let inst = null, block = null, candidates = [];
    if (input.agent_id) {
      const b = L.bindInstance(act, { agent_id: input.agent_id, agent_type: input.agent_type, transcript_path: input.transcript_path, session: SESSION });
      inst = b.inst; block = inst ? L.instanceBlock(inst, act.st) : (b.why || 'unbound'); candidates = b.candidates || [];
    } else {
      // runtime without native agent ids: type-level authorization only when exactly one task could be meant
      const own = act.st.tasks.filter((t) => t.status === 'RUNNING' && L.typeMatches(t.agent, input.agent_type));
      if (own.length === 1) inst = { task: own[0].id, attempt: curAttempt(own[0]), type: input.agent_type, legacy: true };
      else { block = own.length ? 'ambiguous' : 'no-task'; candidates = own.map((t) => t.id); }
    }
    const t = inst?.task ? act.st.tasks.find((x) => x.id === inst.task) : null;
    return { act, g, inst, t, block };
  });
  if (results.some((r) => !r.block && grants(r.t, r.g))) return;
  const wtMiss = results.find((r) => !r.block && r.t && r.t.isolation === 'worktree' && !r.g.worktree && L.matchAny(r.g.rel, r.t.writes));
  if (wtMiss) { logCheck(wtMiss.act, 'deny', wtMiss.g.rel, 'worktree-isolation', { agent_id: input.agent_id || null }); return deny(`task ${wtMiss.t.id} is worktree-isolated, but ${wtMiss.g.rel} is in the main checkout. Write inside your own git worktree (dispatch with isolation: "worktree").`); }
  const r = results.find((x) => x.t) || results[0];
  if (!r) return;
  const { act, g, t, block } = r;
  const who = `${input.agent_type}${input.agent_id ? ' instance ' + input.agent_id : ''}`;
  logCheck(act, 'deny', g.rel, block ? `identity:${block}` : 'out-of-scope', { worktree: g.worktree, agent_id: input.agent_id || null, task: t?.id || null });
  if (block === 'ambiguous') return deny(`ABE cannot tell which task this ${who} belongs to (several RUNNING ${input.agent_type} tasks). Writes stay blocked until identity is unambiguous: the orchestrator must put "ABE-TASK: <id>" in each dispatch prompt.`);
  if (['ended', 'task-not-running', 'stale-attempt'].includes(block)) return deny(`${who} no longer holds write permission (${block}: task ${t?.id || '?'} was completed, cancelled, failed, retried or reassigned). A retry or reassignment is a new instance. Report back to the orchestrator.`);
  if (block) return deny(`no RUNNING task in run ${act.st.run.id} is assigned to this ${who} (${block}), so it has no write scope. Report back to the orchestrator instead of editing.`);
  deny(`${g.rel}${g.worktree ? ` (worktree ${g.worktree})` : ''} is outside the write scope of your task ${t.id}=[${t.writes.join(', ')}]${g.approved && !g.approved.specialists ? ' (the user approved this repository for the orchestrator only)' : ''}. Stay in scope or report the need in your handoff.`);
}

// ---- PreToolUse(Agent|Task): record each dispatch so the launched instance can be bound to exactly one task (V1.2.1) ----
function onPreToolAgent() {
  const ti = input.tool_input || {};
  if (!ti.subagent_type || !input.tool_use_id) return;
  for (const act of L.activeRunsFor(cwd, SESSION)) {
    try {
      const d = L.recordDispatch(act, { tool_use_id: input.tool_use_id, subagent_type: ti.subagent_type, prompt: ti.prompt, parent_agent_id: input.agent_id || null, session: SESSION });
      if (d && !d.task && ['ambiguous', 'tag-unknown'].includes(d.source)) L.appendLog(act.dir, { type: 'dispatch_unresolved', agent_type: ti.subagent_type, source: d.source, candidates: d.candidates || null, tag: d.tag || null });
    } catch {}
  }
}

// ---- PreToolUse(Bash|PowerShell) in READ-ONLY runs only: best-effort detection of file-mutating commands (V1.1) ----
const MUT_GIT = /\bgit\s+(?:-C\s+\S+\s+)?(commit|checkout|switch|reset|restore|apply|am|merge|rebase|stash|clean|push|pull|add|rm|mv|cherry-pick|revert|tag|worktree\s+add|branch\s+-[dDmM])\b/;
const MUT_PKG = /\b(npm|pnpm|yarn)\s+(install|i|ci|add|remove|uninstall|update|upgrade|link)\b|\bpip3?\s+install\b|\bgo\s+(get|mod\s+tidy)\b|\bcargo\s+(add|update)\b|\bdotnet\s+(add|remove)\b|\bmvn\b[^|;&]*\b(install|deploy|versions:set)\b/;
const MUT_PS = /\b(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|Set-ItemProperty)\b/i;
const MUT_INLINE = /\b(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|rmSync|unlinkSync|renameSync|mkdirSync|copyFileSync|rmdirSync)\b|\bopen\([^)]*['"](w|a|x|r\+)[b+]*['"]|\.write_text\(|\.write_bytes\(|shutil\.(rmtree|move|copy)|os\.(remove|rename|unlink)/;
const MUT_FMT = /\b(prettier\b[^|;&]*\s(--write|-w)\b|eslint\b[^|;&]*\s--fix\b|stylelint\b[^|;&]*\s--fix\b|black\s(?![^|;&]*--check)|ruff\s+(format|check\s[^|;&]*--fix)|gofmt\s+-w|go\s+fmt|rustfmt\b|cargo\s+fmt|dotnet\s+format|mvn\b[^|;&]*spotless:apply|gradlew?\b[^|;&]*spotlessApply|biome\s+(format|check)\b[^|;&]*--write)/i;
const MUT_GEN = /\b(openapi-generator(-cli)?\s+generate|swagger-codegen\s+generate|prisma\s+(generate|migrate|db\s+push)|graphql-codegen|buf\s+generate|protoc\b|npx\s+(?:-y\s+)?(create-|degit|shadcn(@\S+)?\s+add|storybook(@\S+)?\s+init)|ng\s+generate|rails\s+generate|nest\s+generate|playwright\s+install|cypress\s+install)/i;
const MUT_DB = /\b(flyway\s+(migrate|clean|repair)|liquibase\s+(update|rollback|drop)|knex\s+migrate|sequelize\s+db:|alembic\s+(upgrade|downgrade)|rails\s+db:|manage\.py\s+(migrate|flush)|typeorm\s+(migration:run|schema:drop)|drizzle-kit\s+(push|migrate)|docker(-compose|\s+compose)\s+down\s+[^|;&]*-v)\b|\b(psql|mysql|sqlite3|mongosh?)\b[^|;&]*\b(drop|truncate|delete\s+from|update\s+\w+\s+set|insert\s+into|alter\s+table)\b/i;
const MUT_CMD = /(^|[;&|(`]\s*|\$\(\s*)(rm|rmdir|mv|cp|touch|mkdir|ln|chmod|chown|truncate|dd|install|rsync|unzip|tar\s+-?x\w*|sed\s+(-\w*\s+)*-i|perl\s+(-\w*\s+)*-i\w*|tee)\b/;
function shellMutation(cmd, root) {
  const insideRoot = (p) => { if (!p || /^(\/dev\/null|nul|\$null|&\d)$/i.test(p)) return false; const abs = path.resolve(cwd, p.replace(/^["']|["']$/g, '')); return L.isUnder(abs, root) && !L.isUnder(abs, L.STATE_ROOT); };
  const tokens = cmd.split(/\s+/).filter((t) => t && !t.startsWith('-'));
  const pathArgs = tokens.filter((t) => /[\/\\.]/.test(t) && !/^https?:/.test(t));
  // output redirection into the project
  for (const m of cmd.matchAll(/(?:^|[^<>&\d=-])(?:\d|&)?>>?\s*("[^"]+"|'[^']+'|[^\s|;&<>]+)/g)) if (insideRoot(m[1])) return `redirects output into ${m[1]}`;
  if (MUT_GIT.test(cmd)) return 'mutating git command';
  if (MUT_PKG.test(cmd)) return 'package install/update changes project files';
  if (MUT_FMT.test(cmd)) return 'formatter/auto-fix rewrites source files';
  if (MUT_GEN.test(cmd)) return 'code generator/scaffolder/installer writes files';
  if (MUT_DB.test(cmd)) return 'database-mutating command';
  if (MUT_CMD.test(cmd) && (pathArgs.some(insideRoot) || !pathArgs.length)) return 'file-modifying shell command on project paths';
  if (MUT_PS.test(cmd) && (pathArgs.some(insideRoot) || !pathArgs.length)) return 'file-modifying PowerShell cmdlet on project paths';
  if (MUT_INLINE.test(cmd) && !/(tmp|temp|scratchpad)/i.test(cmd)) return 'inline script writes files (write to the temp/scratchpad dir instead)';
  return null;
}
// V1.2.1 writable runs, best effort: a write-like command naming a path inside an unauthorized git repository
const SHELL_WRITE = /(^|[^<>&\d-])>>?(?![&>])/;
function writableShell(cmd, acts, writes) {
  if (!writes) return;
  const toks = [...cmd.matchAll(/"([^"]+)"|'([^']+)'|(\S+)/g)].map((m) => m[1] || m[2] || m[3]).map((x) => x.replace(/^[>]+/, ''))
    .filter((x) => x && /[\/\\]/.test(x) && !/^(https?:|-)/.test(x) && !/^\/dev\//.test(x));
  for (const tok of toks.slice(0, 20)) {
    const abs = path.resolve(cwd, tok);
    for (const a of acts) {
      const g = governed(abs, a);
      if (!g?.unauthorized) continue;
      if (input.agent_type) { logCheck(a, 'deny', cmd.slice(0, 120), 'shell:unauthorized-repo', { agent_id: input.agent_id || null }); return deny(`this command writes into ${g.repoRoot}, which is not an authorized repository of run ${a.st.run.id}. Report the need to the orchestrator.`); }
      return masterNeedsApproval(a, g, abs, 'shell');
    }
  }
}
function onPreToolShell() {
  if (process.env.ABE_ENFORCE === '0') return;
  const cmd = String(input.tool_input?.command || '');
  if (!cmd) return;
  const acts = L.activeRunsFor(cwd, SESSION);
  if (!acts.length) return;
  const act = acts.find((a) => a.st.run.readonly);
  const writes = SHELL_WRITE.test(cmd) || MUT_CMD.test(cmd) || MUT_PS.test(cmd) || MUT_INLINE.test(cmd) || MUT_GIT.test(cmd);
  if (writes && L.PROTECTED_STATE.some((f) => cmd.includes(f))) { logCheck(acts[0], 'deny', cmd.slice(0, 120), 'shell:protected-state'); return deny('ABE authorization state (APPROVALS/IDENTITY) is written only by ABE itself.'); }
  if (!act) return writableShell(cmd, acts, writes);
  if (/orch\.mjs/.test(cmd) && !/[>]|\brm\b|\bmv\b/.test(cmd.replace(/orch\.mjs[^|;&]*/g, ''))) return; // ABE's own state CLI
  const why = shellMutation(cmd, act.root);
  if (!why) return;
  logCheck(act, 'deny', cmd.slice(0, 120), `shell:${why}`);
  deny(`run ${act.st.run.id} is READ-ONLY. Shell command blocked: ${why}. Use read-only commands (builds/tests that only write build output are allowed), or write scratch files to the temp/scratchpad directory.`);
}

function onSessionStart() {
  const acts = L.activeRunsFor(cwd, SESSION);
  const act = acts[0];
  if (!act) return;
  for (const a of acts) L.ensureMarkers(a.st);                      // self-heal both launcher gating markers
  const open = act.st.tasks.filter((t) => !L.TERMINAL.has(t.status) && t.status !== 'VERIFIED');
  emit('SessionStart', { additionalContext: `ABE: unfinished orchestration run ${act.st.run.id} in this project ("${act.st.run.objective.slice(0, 120)}", ${open.length} unfinished tasks). If the user wants to continue it, run the orchestrate skill's resume procedure. Do not act on it otherwise.` });
}

function onSubagent(kind) {
  const acts = L.activeRunsFor(cwd, SESSION);
  for (const a of acts) {
    try {
      // native-meta binding only (no inference here); at stop the meta file surely exists, so every instance is recorded
      L.bindInstance(a, { agent_id: input.agent_id, agent_type: input.agent_type, transcript_path: input.transcript_path, session: SESSION }, { allowInfer: false });
      if (kind === 'agent_stop') L.endInstance(a, input.agent_id);           // a finished instance keeps no write permission
    } catch {}
  }
  const act = acts[0] || null;
  if (!act) return;
  const perf = L.resolvePerf({ root: act.root, run: act.st.run });
  const evt = { type: kind, agent_id: input.agent_id || null, agent_type: input.agent_type || null, source: 'hook-measured' };
  try { evt.pool = input.agent_type ? (L.poolOf(input.agent_type) || (L.isGenericAgent(input.agent_type) ? 'generic' : 'other')) : null; } catch {}
  // V1.2 agent-selection integrity: a generic agent started while tasks assigned to registered specialists are RUNNING
  if (kind === 'agent_start' && L.isGenericAgent(input.agent_type)) {
    const assigned = act.st.tasks.filter((t) => t.status === 'RUNNING' && t.agent && L.loadRegistry().specialists[t.agent]).map((t) => `${t.id}:${t.agent}`);
    if (assigned.length) L.appendLog(act.dir, { type: 'agent_mismatch', agent_type: input.agent_type, agent_id: input.agent_id || null, running_assigned: assigned.slice(0, 10), source: 'hook-measured' });
  }
  if (perf.detailed) { try { evt.free_ram_gb = +(os.freemem() / 2 ** 30).toFixed(2); } catch {} }
  L.appendLog(act.dir, evt);                                                 // lifecycle event: always (mandatory state)
  if (kind === 'agent_stop' && perf.telemetry && input.agent_transcript_path) {
    const u = L.transcriptUsage(input.agent_transcript_path);               // optional telemetry: measured tokens, no model call
    if (u) L.appendLog(act.dir, { type: 'agent_metrics', agent_id: input.agent_id || null, agent_type: input.agent_type || null,
      input: u.input, output: u.output, cache_read: u.cache_read, cache_creation: u.cache_creation, tool_uses: u.tool_uses, api_messages: u.messages,
      duration_ms: u.first && u.last ? Date.parse(u.last) - Date.parse(u.first) : null, ...(perf.detailed ? { tools: u.tools } : {}), source: 'transcript-measured' });
  }
}

async function onSessionEnd() {
  const root = L.findProjectRoot(cwd);
  const perf = L.resolvePerf({ root });
  if (!perf.telemetry || perf.session_summaries === false || !input.transcript_path) return;
  const P = await import(new URL('../skills/orchestrate/scripts/perf.mjs', import.meta.url));
  const rec = P.summarizeSession(input.transcript_path, { project: L.projectKey(root), detailed: perf.detailed });
  if (!rec) return;
  rec.reason = input.reason || null;
  L.appendJsonl(path.join(L.PERF_ROOT, 'sessions.jsonl'), rec);
  const m = /^sessions:(\d+)$/.exec(perf.frequency || '');
  if (perf.evaluation === 'auto' && m) {
    let n = 0; try { n = fs.readFileSync(path.join(L.PERF_ROOT, 'sessions.jsonl'), 'utf8').split('\n').filter(Boolean).length; } catch {}
    if (n % Number(m[1]) === 0) P.buildReport();                             // deterministic, output stays on disk
  }
}

try {
  if (mode === 'prompt') onPrompt();
  else if (mode === 'pretool') onPreTool();
  else if (mode === 'pretool-shell') onPreToolShell();
  else if (mode === 'pretool-agent') onPreToolAgent();
  else if (mode === 'session-start') onSessionStart();
  else if (mode === 'session-end') await onSessionEnd();
  else if (mode === 'subagent-start') onSubagent('agent_start');
  else if (mode === 'subagent-stop') onSubagent('agent_stop');
} catch { /* fail-open */ }
process.exit(0);
