#!/usr/bin/env node
// Aggregate reports/runs/*.json by scenario and arm (only records that carry an arm tag, i.e. benchmark runs).
import fs from 'node:fs'; import path from 'node:path';
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../reports/runs');
const since = process.argv[2] || '';
const g = {};
for (const f of fs.readdirSync(dir)) { const r = JSON.parse(fs.readFileSync(path.join(dir, f))); if (!r.arm || r.ts < since) continue;
  const k = r.scenario + ' | ' + r.arm; (g[k] ||= []).push(r); }
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length; const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
console.log('| scenario | arm | n | accepted | mean cost $ (sd) | mean time s | mean turns | agents/run | out tokens (main) |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const [k, rs] of Object.entries(g).sort()) {
  const cost = rs.map((r) => r.metrics?.total_cost_usd || 0), t = rs.map((r) => (r.metrics?.duration_ms || 0) / 1000);
  const acc = rs.filter((r) => Object.values(r.checks).every(Boolean)).length;
  console.log(`| ${k.replace(' | ', ' | ')} | ${rs.length} | ${acc}/${rs.length} | ${mean(cost).toFixed(3)} (${sd(cost).toFixed(3)}) | ${mean(t).toFixed(0)} | ${mean(rs.map((r) => r.metrics?.num_turns || 0)).toFixed(1)} | ${mean(rs.map((r) => r.observed.agents.length)).toFixed(1)} | ${mean(rs.map((r) => r.metrics?.usage?.output_tokens || 0)).toFixed(0)} |`);
  console.log(`|  | tokens/accepted objective | | | ${acc ? (cost.reduce((a, b) => a + b, 0) / acc).toFixed(3) : 'n/a'} $/accepted | | | | |`);
}
