// ABE OS V1.2: zero-install interactive browser verification over the Chrome DevTools Protocol.
// Uses the system Chrome/Edge (headless, disposable profile) and Node's built-in WebSocket. No npm packages, no installs.
// Steps (JSON array): {"goto":url} {"viewport":[w,h]} {"click":sel} {"type":[sel,text]} {"press":"Enter"} {"waitFor":sel|{"text":t}}
//   {"assertText":[sel,substring]} {"assertVisible":sel} {"eval":"js expr"} {"screenshot":name} {"sleep":ms}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runScenario({ browser, steps, outDir, timeoutMs = 15000, maskText = [] }) {
  if (typeof WebSocket === 'undefined') throw new Error('Node lacks a global WebSocket (needs Node >= 22)');
  fs.mkdirSync(outDir, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'abe-cdp-'));     // disposable: no user cookies or sessions
  const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const res = { steps: [], console: [], exceptions: [], network_failures: [], http_errors: [], screenshots: [], ok: true };
  let ws;
  try {
    // DevToolsActivePort: "<port>\n<browser ws path>"
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await sleep(100); } }
    if (!port) throw new Error('browser did not expose a DevTools port');
    let targets = [];
    for (let i = 0; i < 50 && !targets.length; i++) { try { targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page'); } catch {} if (!targets.length) await sleep(100); }
    if (!targets.length) throw new Error('no page target');
    ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error('CDP connect failed')); });
    let id = 0; const pending = new Map(); const waiters = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(typeof m.data === 'string' ? m.data : Buffer.from(m.data).toString());
      if (msg.id && pending.has(msg.id)) { const { ok, bad } = pending.get(msg.id); pending.delete(msg.id); msg.error ? bad(new Error(msg.error.message)) : ok(msg.result); return; }
      const p = msg.params || {};
      if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(p.type)) res.console.push({ type: p.type, text: (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
      if (msg.method === 'Runtime.exceptionThrown') res.exceptions.push((p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 300));
      if (msg.method === 'Network.loadingFailed' && !p.canceled) res.network_failures.push({ error: p.errorText, type: p.type });
      if (msg.method === 'Network.responseReceived' && p.response?.status >= 400) res.http_errors.push({ status: p.response.status, url: p.response.url.slice(0, 200) });
      for (const w of waiters.splice(0)) w(msg); };
    const send = (method, params = {}) => new Promise((ok, bad) => { const i = ++id; pending.set(i, { ok, bad }); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.has(i)) { pending.delete(i); bad(new Error(`${method} timed out`)); } }, timeoutMs); });
    const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
    const until = async (fn, what) => { const t0 = Date.now(); for (;;) { if (await fn()) return; if (Date.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`); await sleep(100); } };
    const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
    for (const d of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await send(d);
    for (const step of steps) {
      const [kind, arg] = Object.entries(step)[0];
      const rec = { step: kind, arg: typeof arg === 'string' ? arg.slice(0, 120) : arg };
      try {
        if (kind === 'goto') { await send('Page.navigate', { url: arg }); await until(() => evaluate('document.readyState === "complete"'), 'page load'); }
        else if (kind === 'viewport') await send('Emulation.setDeviceMetricsOverride', (([vw, vh]) => ({ width: vw, height: vh || 900, deviceScaleFactor: 1, mobile: vw < 600 }))([].concat(arg).map(Number)));
        else if (kind === 'click') { await until(() => evaluate(`!!${q(arg)}`), arg); await evaluate(`(${q(arg)}).scrollIntoView(); (${q(arg)}).click(); true`); }
        else if (kind === 'type') { const [sel, text] = arg; await until(() => evaluate(`!!${q(sel)}`), sel);
          await evaluate(`(() => { const e = ${q(sel)}; e.focus(); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')?.set; set ? set.call(e, ${JSON.stringify(text)}) : (e.value = ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); }
        else if (kind === 'press') { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: arg, code: arg, windowsVirtualKeyCode: arg === 'Enter' ? 13 : arg === 'Tab' ? 9 : 0, ...(type === 'keyDown' && arg === 'Enter' ? { text: '\r' } : {}) }); }
        else if (kind === 'waitFor') await until(() => evaluate(typeof arg === 'string' ? `!!${q(arg)}` : `document.body.innerText.includes(${JSON.stringify(arg.text)})`), JSON.stringify(arg));
        else if (kind === 'assertText') { const [sel, sub] = arg; let got = '';
          try { await until(async () => (got = (await evaluate(`(${q(sel)})?.innerText ?? ''`)) || '').includes(sub), `"${sub}" in ${sel}`); } catch { throw new Error(`expected ${sel} to contain "${sub}", got "${String(got).slice(0, 120)}"`); } }
        else if (kind === 'assertVisible') { const vis = await evaluate(`(() => { const e = ${q(arg)}; if (!e) return false; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; })()`); if (!vis) throw new Error(`${arg} not visible`); }
        else if (kind === 'eval') rec.value = await evaluate(arg);
        else if (kind === 'screenshot') {
          for (const t of maskText) await evaluate(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) n.nodeValue = n.nodeValue.split(${JSON.stringify(t)}).join('•••'); document.querySelectorAll('input,textarea').forEach((e) => { if (e.value.includes(${JSON.stringify(t)})) e.value = e.value.split(${JSON.stringify(t)}).join('•••'); }); return true; })()`);
          const r = await send('Page.captureScreenshot', { format: 'png' }); const f = path.join(outDir, `${String(arg).replace(/[^\w.-]/g, '_')}.png`);
          fs.writeFileSync(f, Buffer.from(r.data, 'base64')); res.screenshots.push(f); rec.file = f; }
        else if (kind === 'sleep') await sleep(Number(arg));
        else throw new Error(`unknown step ${kind}`);
        rec.ok = true;
      } catch (e) { rec.ok = false; rec.error = e.message; res.ok = false; res.steps.push(rec); break; }
      res.steps.push(rec);
    }
    if (res.exceptions.length) res.ok = false;
  } finally {
    try { ws?.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
  return res;
}
