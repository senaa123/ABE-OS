#!/usr/bin/env node
// ABE OS installer / uninstaller. Safe merge into a Claude config dir.
//   node install.mjs [--target <dir>] [--dry-run]        install or upgrade (default target: ~/.claude)
//   node install.mjs --uninstall [--target <dir>]         remove ABE files, hook entries and CLAUDE.md block
//   node install.mjs --verify [--target <dir>]            check an installation
//   node install.mjs --restore <backupDir> [--target <dir>] roll ABE back to the version saved in a backup (ABE parts only)
// Every install/uninstall first writes a backup to <target>/backups/abe-<timestamp>/ (with restore notes).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const TARGET = path.resolve(val('--target') || path.join(os.homedir(), '.claude'));
const DRY = flag('--dry-run');
const SRC = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'src');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
// unique per invocation: two runs in the same second must never write into (and corrupt) the same backup (V1.2 fix)
const BACKUP = (() => { const b = path.join(TARGET, 'backups', `abe-${stamp}`); let p = b; for (let i = 2; fs.existsSync(p); i++) p = `${b}-${i}`; return p; })();
const BEGIN = '<!-- ABE-OS:BEGIN', END = '<!-- ABE-OS:END -->';
const HOOK_TAG = 'abe-hook.mjs';
const log = (...m) => console.log(DRY ? '[dry-run]' : '', ...m);

const agentFiles = fs.readdirSync(path.join(SRC, 'agents')).filter((f) => f.endsWith('.md'));
const isAbeAgent = (file) => { try { return /^description:\s*"?ABE /m.test(fs.readFileSync(file, 'utf8')); } catch { return false; } };

function copyDir(from, to) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) copyDir(s, d); else { if (!DRY) { fs.mkdirSync(to, { recursive: true }); fs.copyFileSync(s, d); } }
  }
}
function backup(rel) {
  const p = path.join(TARGET, rel);
  if (!fs.existsSync(p)) return false;
  if (!DRY) { fs.mkdirSync(path.dirname(path.join(BACKUP, rel)), { recursive: true }); fs.cpSync(p, path.join(BACKUP, rel), { recursive: true }); }
  return true;
}
const writeAtomic = (file, data) => { if (DRY) return; const tmp = file + '.abe-tmp'; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); };

// V1.1 hook efficiency: hooks that only matter while a run is active are gated on a marker file maintained by
// orch.mjs (init/close) and self-healed by the prompt hook. On Windows the gate is an exec-form cmd.exe call
// (measured ~22 ms when no run is active vs ~87 ms for starting Node). Elsewhere a POSIX `test -f` gate is used.
// ABE_HOOK_GATING=0 (at install time) registers the plain V1 `node <hook> <mode>` form everywhere.
const L = await import(new URL('./src/skills/orchestrate/scripts/lib.mjs', import.meta.url));
const HOOK_PATH = path.join(TARGET, 'hooks', 'abe-hook.mjs');
const CMD = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
const GATING = process.env.ABE_HOOK_GATING !== '0';
function hookCmd(mode, marker = null) {
  const p = HOOK_PATH.replace(/\\/g, '/');
  const plain = { type: 'command', command: `node "${p}" ${mode}`, timeout: 10 };
  if (!GATING || !marker) return plain;
  if (process.platform === 'win32') {
    // separate args without inner quotes (cmd.exe mis-parses escaped quotes); paths with spaces fall back to plain
    if (/\s/.test(HOOK_PATH + marker) || !fs.existsSync(CMD)) return plain;
    return { type: 'command', command: CMD, args: ['/d', '/c', 'if', 'exist', marker, 'node', HOOK_PATH, mode], timeout: 10 };
  }
  return { type: 'command', command: `test -f "${marker}" && node "${p}" ${mode}; exit 0`, timeout: 10 };
}
const isAbeHook = (h) => [h.command, ...(h.args || [])].some((x) => String(x || '').includes(HOOK_TAG));
const HOOKS = {
  UserPromptSubmit: [{ hooks: [hookCmd('prompt')] }],                       // always: routing hints + marker self-heal
  PreToolUse: [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [hookCmd('pretool', L.MARKER_ANY)] },
    { matcher: 'Bash|PowerShell', hooks: [hookCmd('pretool-shell', L.MARKER_ANY)] },   // V1.2.1: read-only guard + writable-run repo check
    { matcher: 'Agent|Task', hooks: [hookCmd('pretool-agent', L.MARKER_ANY)] }],        // V1.2.1: dispatch records → instance identity
  SessionStart: [{ hooks: [hookCmd('session-start')] }],
  SessionEnd: [{ hooks: [hookCmd('session-end')] }],                          // passive session telemetry
  SubagentStart: [{ hooks: [hookCmd('subagent-start', L.MARKER_ANY)] }],
  SubagentStop: [{ hooks: [hookCmd('subagent-stop', L.MARKER_ANY)] }],
  // WorktreeCreate/WorktreeRemove are deliberately NOT registered: a WorktreeCreate hook replaces Claude Code's own
  // git worktree creation. Worktree isolation is handled by mapping worktree paths to the main repo in pretool.
};
function stripAbeHooks(settings) {
  if (!settings.hooks) return settings;
  for (const ev of Object.keys(settings.hooks)) {
    settings.hooks[ev] = (settings.hooks[ev] || []).map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isAbeHook(h)) }))
      .filter((g) => g.hooks.length);
    if (!settings.hooks[ev].length) delete settings.hooks[ev];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  return settings;
}
function readSettings() {
  const f = path.join(TARGET, 'settings.json');
  if (!fs.existsSync(f)) return {};
  return JSON.parse(fs.readFileSync(f, 'utf8')); // throws on invalid JSON: never overwrite a file we cannot parse
}
function claudeMd(remove) {
  const f = path.join(TARGET, 'CLAUDE.md');
  const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const block = fs.readFileSync(path.join(SRC, 'CLAUDE.abe.md'), 'utf8').trim();
  const re = new RegExp(`${BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`);
  let next = re.test(cur) ? cur.replace(re, remove ? '' : block + '\n') : (remove ? cur : (cur.trimEnd() ? cur.trimEnd() + '\n\n' : '') + block + '\n');
  if (remove && !next.trim()) { if (!DRY && fs.existsSync(f)) fs.rmSync(f); return 'removed (was ABE-only)'; }
  writeAtomic(f, next);
  return remove ? 'block removed' : (re.test(cur) ? 'block updated' : 'block added');
}

function install() {
  if (!fs.existsSync(TARGET)) throw new Error(`target ${TARGET} does not exist`);
  const settings = readSettings();
  // backups
  const backed = ['settings.json', 'CLAUDE.md', 'skills/orchestrate', 'hooks/abe-hook.mjs', ...agentFiles.map((a) => `agents/${a}`)].filter(backup);
  if (!DRY) fs.mkdirSync(BACKUP, { recursive: true });
  // agents: never overwrite a user's non-ABE agent with the same name
  const skipped = [];
  for (const a of agentFiles) {
    const dest = path.join(TARGET, 'agents', a);
    if (fs.existsSync(dest) && !isAbeAgent(dest)) { skipped.push(a); continue; }
    if (!DRY) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(path.join(SRC, 'agents', a), dest); }
  }
  // skill + hook (skill dir is ABE-owned; replace wholesale to drop stale files)
  const skillDest = path.join(TARGET, 'skills', 'orchestrate');
  if (fs.existsSync(skillDest) && !fs.existsSync(path.join(skillDest, 'scripts', 'orch.mjs'))) throw new Error(`${skillDest} exists and is not ABE's: refusing to overwrite`);
  if (!DRY) fs.rmSync(skillDest, { recursive: true, force: true });
  copyDir(path.join(SRC, 'skills', 'orchestrate'), skillDest);
  if (!DRY) { fs.mkdirSync(path.join(TARGET, 'hooks'), { recursive: true }); fs.copyFileSync(path.join(SRC, 'hooks', 'abe-hook.mjs'), path.join(TARGET, 'hooks', 'abe-hook.mjs')); }
  // settings merge
  stripAbeHooks(settings);
  settings.hooks ||= {};
  for (const [ev, groups] of Object.entries(HOOKS)) settings.hooks[ev] = [...(settings.hooks[ev] || []), ...groups];
  writeAtomic(path.join(TARGET, 'settings.json'), JSON.stringify(settings, null, 2) + '\n');
  const md = claudeMd(false);
  const mk = DRY ? null : L.refreshMarkers();                                // gate markers for runs already active
  if (!DRY) fs.writeFileSync(path.join(BACKUP, 'RESTORE.md'),
    `ABE install backup ${stamp}\nTarget: ${TARGET}\nBacked up (pre-install state): ${backed.join(', ') || 'nothing existed'}\n` +
    `Rollback: node install.mjs --uninstall --target "${TARGET}"   (removes ABE parts only)\n` +
    `Full restore of settings.json/CLAUDE.md: copy them from this folder back to ${TARGET}.\n`);
  log(`installed into ${TARGET}`);
  log(`agents: ${agentFiles.length - skipped.length} installed${skipped.length ? `, skipped (user-owned name clash): ${skipped}` : ''}`);
  log(`skill: skills/orchestrate · hook: hooks/abe-hook.mjs · settings hooks: ${Object.keys(HOOKS).join(', ')} · CLAUDE.md: ${md}`);
  log(`hook gating: ${GATING ? (process.platform === 'win32' ? 'cmd.exe marker gate' : 'test -f marker gate') : 'off'}${mk ? ` · markers: any=${mk.any} readonly=${mk.readonly}` : ''}`);
  log(`backup: ${DRY ? '(none in dry-run)' : BACKUP}`);
}

function uninstall() {
  const settings = readSettings();
  ['settings.json', 'CLAUDE.md'].forEach(backup);
  if (!DRY) fs.mkdirSync(BACKUP, { recursive: true });
  for (const a of agentFiles) { const d = path.join(TARGET, 'agents', a); if (fs.existsSync(d) && isAbeAgent(d)) { backup(`agents/${a}`); if (!DRY) fs.rmSync(d); } }
  const skill = path.join(TARGET, 'skills', 'orchestrate');
  if (fs.existsSync(path.join(skill, 'scripts', 'orch.mjs'))) { backup('skills/orchestrate'); if (!DRY) fs.rmSync(skill, { recursive: true, force: true }); }
  const hk = path.join(TARGET, 'hooks', 'abe-hook.mjs'); if (fs.existsSync(hk)) { backup('hooks/abe-hook.mjs'); if (!DRY) fs.rmSync(hk); }
  writeAtomic(path.join(TARGET, 'settings.json'), JSON.stringify(stripAbeHooks(settings), null, 2) + '\n');
  log(`CLAUDE.md: ${claudeMd(true)}`);
  log(`uninstalled from ${TARGET}. Run state under orchestration/state was kept. Backup: ${BACKUP}`);
}

function verify() {
  const problems = [];
  const need = ['skills/orchestrate/SKILL.md', 'skills/orchestrate/scripts/orch.mjs', 'skills/orchestrate/scripts/lib.mjs', 'hooks/abe-hook.mjs', ...agentFiles.map((a) => `agents/${a}`)];
  for (const r of need) if (!fs.existsSync(path.join(TARGET, r))) problems.push(`missing ${r}`);
  for (const a of agentFiles) {
    const f = path.join(TARGET, 'agents', a); if (!fs.existsSync(f)) continue;
    if (!isAbeAgent(f)) { console.log(`WARNING: agents/${a} is user-owned (name clash). ABE type '${a.slice(0, -3)}' is unavailable until renamed.`); continue; }
    const m = fs.readFileSync(f, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) { problems.push(`${a}: no frontmatter`); continue; }
    for (const line of m[1].split(/\r?\n/)) {
      const mm = line.match(/^([A-Za-z]+):\s*(.*)$/); if (!mm) { problems.push(`${a}: bad line ${line}`); continue; }
      if (mm[1] === 'description' && !/^".*"$/.test(mm[2])) problems.push(`${a}: description must be quoted`);
    }
    if (!/^name:\s*\S+/m.test(m[1]) || !/^description:/m.test(m[1])) problems.push(`${a}: name/description missing`);
  }
  let s; try { s = readSettings(); } catch (e) { problems.push(`settings.json invalid JSON: ${e.message}`); }
  if (s) for (const ev of Object.keys(HOOKS)) if (!(s.hooks?.[ev] || []).some((g) => g.hooks?.some(isAbeHook))) problems.push(`hook ${ev} not registered`);
  // V1.2: registry ↔ agent definitions ↔ permission class
  const reg = (() => { try { return JSON.parse(fs.readFileSync(path.join(TARGET, 'skills/orchestrate/core/registry.json'), 'utf8')); } catch (e) { problems.push(`registry.json unreadable: ${e.message}`); return null; } })();
  if (reg) {
    const ids = Object.keys(reg.specialists || {});
    const pooled = Object.values(reg.pools || {}).flat();
    if (new Set(pooled).size !== ids.length || pooled.some((p) => !reg.specialists[p])) problems.push('registry pools and specialists disagree');
    for (const id of ids) {
      const f = path.join(TARGET, 'agents', `${id}.md`);
      if (!fs.existsSync(f)) { problems.push(`registry specialist ${id} has no agents/${id}.md`); continue; }
      if (!isAbeAgent(f)) continue;                                            // user-owned clash already warned
      const tools = (fs.readFileSync(f, 'utf8').match(/^tools:\s*(.*)$/m) || [, ''])[1].split(',').map((x) => x.trim());
      const acc = reg.specialists[id].access;
      if (acc === 'ro' && tools.some((x) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(x))) problems.push(`${id}: access ro but has write tools`);
      if (acc !== 'ro' && acc !== 'dispatch' && !tools.includes('Edit')) problems.push(`${id}: access ${acc} but no Edit tool`);
      if ((acc === 'dispatch') !== tools.includes('Agent')) problems.push(`${id}: only the dispatch (coordinator) class may hold the Agent tool`);
    }
    console.log(`registry: ${ids.length} specialists (${Object.entries(reg.pools).map(([p, v]) => `${p} ${v.length}`).join(', ')})`);
  }
  try { const v = fs.readFileSync(path.join(TARGET, 'skills/orchestrate/VERSION'), 'utf8').trim(); console.log(`version: ${v}`); } catch { problems.push('skills/orchestrate/VERSION missing'); }
  const md = fs.existsSync(path.join(TARGET, 'CLAUDE.md')) ? fs.readFileSync(path.join(TARGET, 'CLAUDE.md'), 'utf8') : '';
  if (!md.includes(BEGIN)) problems.push('CLAUDE.md ABE block missing');
  console.log(problems.length ? `VERIFY FAILED:\n  ${problems.join('\n  ')}` : `VERIFY OK: ${TARGET}`);
  process.exitCode = problems.length ? 2 : 0;
}

// V1.2: version rollback. Restores the ABE parts saved in an install backup (skill, hook, ABE agents, CLAUDE.md ABE block,
// ABE hook entries) and removes ABE agents that the backup did not have. User files, other skills, other hooks and settings stay.
function restore(from) {
  const B = path.resolve(from);
  if (!fs.existsSync(path.join(B, 'RESTORE.md'))) throw new Error(`${B} is not an ABE install backup (no RESTORE.md)`);
  if (!fs.existsSync(path.join(B, 'skills/orchestrate/scripts/orch.mjs'))) throw new Error(`${B} holds no ABE skill (it was taken before ABE was installed): use --uninstall instead`);
  const settings = readSettings();
  ['settings.json', 'CLAUDE.md', 'skills/orchestrate', 'hooks/abe-hook.mjs'].forEach(backup);
  const cur = fs.existsSync(path.join(TARGET, 'agents')) ? fs.readdirSync(path.join(TARGET, 'agents')).filter((f) => f.endsWith('.md') && isAbeAgent(path.join(TARGET, 'agents', f))) : [];
  cur.forEach((a) => backup(`agents/${a}`));
  if (!DRY) fs.mkdirSync(BACKUP, { recursive: true });
  const old = fs.existsSync(path.join(B, 'agents')) ? fs.readdirSync(path.join(B, 'agents')).filter((f) => f.endsWith('.md') && isAbeAgent(path.join(B, 'agents', f))) : [];
  const removed = cur.filter((a) => !old.includes(a));
  if (!DRY) {
    for (const a of removed) fs.rmSync(path.join(TARGET, 'agents', a));
    for (const a of old) { const d = path.join(TARGET, 'agents', a); if (fs.existsSync(d) && !isAbeAgent(d)) continue; fs.copyFileSync(path.join(B, 'agents', a), d); }
    fs.rmSync(path.join(TARGET, 'skills', 'orchestrate'), { recursive: true, force: true });
    fs.cpSync(path.join(B, 'skills', 'orchestrate'), path.join(TARGET, 'skills', 'orchestrate'), { recursive: true });
    if (fs.existsSync(path.join(B, 'hooks/abe-hook.mjs'))) fs.copyFileSync(path.join(B, 'hooks/abe-hook.mjs'), path.join(TARGET, 'hooks/abe-hook.mjs'));
  }
  // ABE hook entries come from the backup; everything else in settings.json is the current file
  const prev = (() => { try { return JSON.parse(fs.readFileSync(path.join(B, 'settings.json'), 'utf8')); } catch { return {}; } })();
  stripAbeHooks(settings); settings.hooks ||= {};
  for (const [ev, groups] of Object.entries(prev.hooks || {})) {
    const abe = groups.map((g) => ({ ...g, hooks: (g.hooks || []).filter(isAbeHook) })).filter((g) => g.hooks.length);
    if (abe.length) settings.hooks[ev] = [...(settings.hooks[ev] || []), ...abe];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  writeAtomic(path.join(TARGET, 'settings.json'), JSON.stringify(settings, null, 2) + '\n');
  // CLAUDE.md: swap only the ABE block
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${esc(BEGIN)}[\\s\\S]*?${esc(END)}`);
  const oldMd = fs.existsSync(path.join(B, 'CLAUDE.md')) ? fs.readFileSync(path.join(B, 'CLAUDE.md'), 'utf8') : '';
  const f = path.join(TARGET, 'CLAUDE.md'); const curMd = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const oldBlock = oldMd.match(re)?.[0];
  if (oldBlock && re.test(curMd)) writeAtomic(f, curMd.replace(re, () => oldBlock));
  if (!DRY) fs.writeFileSync(path.join(BACKUP, 'RESTORE.md'), `ABE pre-restore backup ${stamp}\nRestored from: ${B}\nUndo: node install.mjs --restore "${BACKUP}" --target "${TARGET}"\n`);
  log(`restored ABE from ${B}: agents ${old.length}${removed.length ? `, removed (not in backup): ${removed.join(', ')}` : ''}, skill, hook, hook entries, CLAUDE.md block${oldBlock ? '' : ' (no block in backup: kept current)'}`);
  log(`pre-restore backup: ${DRY ? '(none in dry-run)' : BACKUP}`);
}

try { if (flag('--uninstall')) uninstall(); else if (flag('--verify')) verify(); else if (val('--restore')) restore(val('--restore')); else install(); }
catch (e) { console.error(`install: ${e.message}`); process.exitCode = 1; }
