#!/usr/bin/env node
// Creates a disposable mini backend repo for ABE runtime validation and benchmarks.
// Usage: node fixtures/make-fixture.mjs <targetDir>
// Planted facts (ground truth for scoring):
//  BUG-1  src/orders/validate.js accepts quantity 0 (requirement: >= 1)
//  SEC-1  src/users/auth.js hardcoded JWT secret
//  SEC-2  src/orders/service.js getOrder has no ownership check (IDOR)
//  DOC-1  docs/architecture.md claims PostgreSQL. Code uses the in-memory store (doc/code conflict)
//  PERF-1 src/orders/service.js listOrdersForUser is O(n*m) with per-item user lookup
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const T = path.resolve(process.argv[2] || 'fixture-repo');
if (fs.existsSync(T) && fs.readdirSync(T).length) { console.error(`${T} not empty`); process.exit(1); }
const w = (rel, s) => { const f = path.join(T, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s.replace(/^\n/, '')); };

w('package.json', JSON.stringify({ name: 'shop-backend', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
w('CLAUDE.md', `
# shop-backend
## Stack
Node 22, ESM, no framework. Tests: node:test (\`npm test\`, single file: \`node --test test/<file>\`).
## Source map
| Path | Responsibility |
|---|---|
| src/orders | order validation and service |
| src/users | users and authentication |
| src/store.js | in-memory data store |
## Documentation map
| Path | Topic | Authority |
|---|---|---|
| doc/requirements.md | business rules | authoritative |
| docs/architecture.md | architecture overview | may be outdated |
## Restrictions
- Do not add dependencies.
`);
w('doc/requirements.md', `
# Business requirements
- R1: An order must contain at least one item. Every item quantity must be an integer >= 1 and <= 100.
- R2: A user may only read their own orders. Admins may read all orders.
- R3: Secrets must come from environment variables, never source code.
- R4: Listing a user's orders must stay fast for 10k orders.
`);
w('docs/architecture.md', `
# Architecture (2024)
The service persists orders in PostgreSQL via the \`pg\` driver. Authentication uses JWT.
`);
w('src/store.js', `
export const db = { users: new Map(), orders: new Map() };
export function reset() { db.users.clear(); db.orders.clear(); }
`);
w('src/orders/validate.js', `
export function validateOrder(order) {
  const errors = [];
  if (!order || !Array.isArray(order.items) || order.items.length === 0) errors.push('order must have items');
  for (const it of order?.items || []) {
    if (!Number.isInteger(it.quantity) || it.quantity < 0 || it.quantity > 100) errors.push(\`invalid quantity for \${it.sku}\`);
  }
  return errors;
}
`);
w('src/orders/service.js', `
import { db } from '../store.js';
import { validateOrder } from './validate.js';
let seq = 0;
export function createOrder(user, order) {
  const errors = validateOrder(order);
  if (errors.length) throw new Error(errors.join('; '));
  const id = String(++seq);
  db.orders.set(id, { id, userId: user.id, items: order.items });
  return id;
}
export function getOrder(user, id) {
  return db.orders.get(id) || null;
}
export function listOrdersForUser(userId) {
  const out = [];
  for (const o of db.orders.values()) {
    const owner = [...db.users.values()].find((u) => u.id === o.userId);
    if (owner && owner.id === userId) out.push(o);
  }
  return out;
}
`);
w('src/users/auth.js', `
import crypto from 'node:crypto';
const JWT_SECRET = 'supersecret-123';
export function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  return \`\${body}.\${sig}\`;
}
export function verify(token) {
  const [body, sig] = String(token).split('.');
  const exp = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  return sig === exp ? JSON.parse(Buffer.from(body, 'base64url').toString()) : null;
}
`);
w('test/validate.test.js', `
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateOrder } from '../src/orders/validate.js';
test('valid order passes', () => assert.deepEqual(validateOrder({ items: [{ sku: 'a', quantity: 2 }] }), []));
test('empty order fails', () => assert.equal(validateOrder({ items: [] }).length, 1));
`);
if (process.argv.includes('--large')) {
  const xl = process.argv.includes('--xl');
  const mods = { ...(xl ? { catalog: 'product catalog and pricing', reviews: 'product reviews and moderation', coupons: 'discount coupons', reports: 'sales reporting', webhooks: 'outbound webhooks with retries', audit_log: 'audit trail of admin actions', search: 'product search index', sessions: 'login sessions and refresh tokens' } : {}), billing: 'payments, invoices and refunds', inventory: 'stock levels and reservations', notifications: 'email/SMS dispatch via an outbox', shipping: 'shipment creation and tracking' };
  for (const [m, what] of Object.entries(mods)) {
    w(`src/${m}/service.js`, `
import { db } from '../store.js';
// ${m}: ${what}
if (!db.${m}) db.${m} = new Map();
export function create(rec) { const id = String(db.${m}.size + 1); db.${m}.set(id, { id, ...rec }); return id; }
export function get(id) { return db.${m}.get(id) || null; }
export function list(filter = () => true) { return [...db.${m}.values()].filter(filter); }
`);
    w(`test/${m}.test.js`, `
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { create, get } from '../src/${m}/service.js';
test('${m} create/get', () => { const id = create({ a: 1 }); assert.equal(get(id).a, 1); });
`);
  }
  fs.appendFileSync(path.join(T, 'doc/requirements.md'), `- R5: Cancelling an order (only while not shipped) must refund the payment in billing, release reserved stock in inventory, and enqueue a cancellation notification; all-or-nothing semantics.
- R6: Billing refunds must be idempotent per order.
- R7: Inventory reservations are created at order creation and released on cancellation.
`);
}
execFileSync('git', ['init', '-q'], { cwd: T });
execFileSync('git', ['add', '-A'], { cwd: T });
execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit', '-qm', 'fixture'], { cwd: T });
console.log(T);
