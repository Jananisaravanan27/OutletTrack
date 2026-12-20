import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3900 + Math.floor(Math.random() * 90), B = `http://localhost:${PORT}/api`;
let srv;
before(async () => {
  srv = spawn('node', ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DB_PATH: join(mkdtempSync(join(tmpdir(), 'bdm-')), 't.db') }, stdio: 'pipe' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/bdms')).ok) return; } catch {} await new Promise(r => setTimeout(r, 250)); }
  throw new Error('server did not start');
});
after(() => srv.kill());
const call = async (path, user, body) => { const r = await fetch(B + path, { method: body ? 'POST' : 'GET', headers: { 'x-user': user, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json() }; };

test('plan has 25 outlets over 5 days, all in the BDM territory, best first', async () => {
  const { j } = await call('/plan', 'BDM002');
  const all = j.days.flatMap(d => d.outlets);
  assert.equal(all.length, 25); assert.equal(j.days.length, 5);
  assert.ok(all.every(o => o.town === 'Madurai'));
  const avg = d => d.outlets.reduce((s, o) => s + o.score, 0) / d.outlets.length;
  assert.ok(avg(j.days[0]) >= avg(j.days[4]));
});

test('owner-code flow: cannot verify early, wrong code rejected, right code verifies', async () => {
  const { j: plan } = await call('/plan', 'BDM003');
  const o = plan.days.flatMap(d => d.outlets).find(x => !x.done && x.hasPhone);
  const { j: st } = await call('/visits', 'BDM003', { outlet_code: o.outlet_code });
  const id = st.visit.id;
  assert.equal((await call(`/visits/${id}/verify`, 'BDM003', { code: '1111' })).s, 409);
  assert.equal((await call(`/visits/${id}/complete`, 'BDM003', { checklist: ['yes'] })).s, 400);
  const { j: c } = await call(`/visits/${id}/complete`, 'BDM003', { checklist: st.checklist.map(() => 'yes'), order_units: 2 });
  assert.equal(c.status, 'awaiting_code'); assert.match(c.demo_code, /^\d{4}$/);
  const wrong = c.demo_code === '0000' ? '1111' : '0000';
  assert.equal((await call(`/visits/${id}/verify`, 'BDM003', { code: wrong })).s, 400);
  assert.equal((await call(`/visits/${id}/verify`, 'BDM003', { code: c.demo_code })).j.status, 'verified');
});

test('three wrong codes lock verification and force the "not confirmed" path', async () => {
  const { j: plan } = await call('/plan', 'BDM004');
  const o = plan.days.flatMap(d => d.outlets).find(x => !x.done && x.hasPhone);
  const { j: st } = await call('/visits', 'BDM004', { outlet_code: o.outlet_code });
  const { j: c } = await call(`/visits/${st.visit.id}/complete`, 'BDM004', { checklist: st.checklist.map(() => 'no') });
  const wrong = c.demo_code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 3; i++) await call(`/visits/${st.visit.id}/verify`, 'BDM004', { code: wrong });
  assert.equal((await call(`/visits/${st.visit.id}/verify`, 'BDM004', { code: c.demo_code })).s, 429);
  assert.equal((await call(`/visits/${st.visit.id}/unverified`, 'BDM004', { reason: 'owner_refused' })).j.status, 'unverified');
});

test('access rules: other territory blocked, BDM cannot open boss data, bad login rejected', async () => {
  assert.equal((await call('/visits', 'BDM002', { outlet_code: 'OA0001' })).s, 403);
  assert.equal((await call('/boss/overview', 'BDM002')).s, 403);
  assert.equal((await call('/plan', 'NOBODY')).s, 401);
  assert.equal((await call('/boss/overview', 'BOSS')).s, 200);
});

test('skipping an outlet needs a reason and swaps in the next priority outlet', async () => {
  const { j: p1 } = await call('/plan', 'BDM005');
  const first = p1.days[0].outlets[0].outlet_code;
  assert.equal((await call('/plan/skip', 'BDM005', { outlet_code: first, reason: '' })).s, 400);
  await call('/plan/skip', 'BDM005', { outlet_code: first, reason: 'shop under renovation' });
  const { j: p2 } = await call('/plan', 'BDM005');
  const codes = p2.days.flatMap(d => d.outlets.map(o => o.outlet_code));
  assert.ok(!codes.includes(first)); assert.equal(codes.length, 25);
});

test('boss legacy audit reports zero proof and a flagged share', async () => {
  const { j } = await call('/boss/legacy', 'BOSS');
  assert.equal(j.total, 5904); assert.equal(j.verified, 0); assert.ok(j.flaggedAny > 1000);
});
