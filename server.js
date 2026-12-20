import express from 'express';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './lib/db.js';
import { addDemoVisits } from './lib/demo.js';
import { APP_TODAY, DEMO_MODE, CHECKLISTS, TOP_N, PLAN_SIZE, UNVERIFIED_REASONS, WEIGHTS, DUE_DAYS, NOT_REAL, MONTHS } from './lib/config.js';
import { scoreOutlets, buildPlan, priorityList, briefFor, weekStart, addDays, dayDiff, km, isProductive, territoryOutlets } from './lib/priority.js';

const { db, fresh } = openDb();
if (fresh || !db.prepare("SELECT 1 FROM visits WHERE source='demo' LIMIT 1").get()) console.log('demo visits:', addDemoVisits(db));

const app = express();
app.use(express.json({ limit: '100kb' }));
const HERE = dirname(fileURLToPath(import.meta.url));
app.use('/vendor/leaflet', express.static(join(HERE, 'node_modules', 'leaflet', 'dist')));   // map library served locally, no CDN needed
app.use(express.static(join(HERE, 'public')));

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const WS = weekStart(APP_TODAY);
const nowIso = () => new Date().toISOString();
const realCovered = `status IN ('verified','unverified') AND COALESCE(unverified_reason,'')<>'owner_not_available'`;

// ---- demo auth: header x-user = BDM code or BOSS. (Real auth is listed under "next" in the README.)
function who(req, res, next) {
  const u = req.get('x-user');
  if (u === 'BOSS') { req.user = { role: 'boss' }; return next(); }
  const b = db.prepare('SELECT * FROM bdms WHERE bdm_code=?').get(u || '');
  if (!b) return bad(res, 401, 'Not logged in');
  req.user = { role: 'bdm', ...b }; next();
}
const needBdm = (req, res, next) => req.user.role === 'bdm' ? next() : bad(res, 403, 'BDM only');
const needBoss = (req, res, next) => req.user.role === 'boss' ? next() : bad(res, 403, 'Boss only');
const slim = o => ({ outlet_code: o.outlet_code, name: o.name, type: o.type, owner: o.owner, town: o.town, score: o.score, state: o.state,
  reason: o.reason, hasPin: o.hasPin, hasPhone: o.hasPhone, lat: o.lat, lon: o.lon, daysSince: o.daysSince, credit_days: o.credit_days });

app.get('/api/bdms', (req, res) => res.json({ bdms: db.prepare('SELECT bdm_code, name, territory FROM bdms ORDER BY bdm_code').all(),
  today: APP_TODAY, demo: DEMO_MODE }));

// ---------------- BDM: weekly plan ----------------
app.get('/api/plan', who, needBdm, (req, res) => {
  const b = req.user, scored = scoreOutlets(db, WS);
  const skips = db.prepare('SELECT outlet_code, reason FROM plan_skips WHERE bdm_code=? AND week_start=?').all(b.bdm_code, WS);
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  const days = buildPlan(scored, b.territory, skips.map(s => s.outlet_code), isFinite(lat) && isFinite(lon) ? { lat, lon } : null);
  const done = new Map(db.prepare(`SELECT outlet_code, status FROM visits WHERE bdm_code=? AND visit_date>=? AND ${realCovered.replace('status IN', 'status IN')}`).all(b.bdm_code, WS).map(r => [r.outlet_code, r.status]));
  const open = new Map(db.prepare(`SELECT outlet_code, id, status FROM visits WHERE bdm_code=? AND status IN ('in_progress','awaiting_code')`).all(b.bdm_code).map(r => [r.outlet_code, r]));
  const out = days.map(d => ({ day: d.day, outlets: d.outlets.map(o => ({ ...slim(o), done: done.get(o.outlet_code) || null, open: open.get(o.outlet_code) || null })) }));
  const all = out.flatMap(d => d.outlets);
  res.json({ bdm: { code: b.bdm_code, name: b.name, territory: b.territory }, weekStart: WS, today: APP_TODAY, days: out,
    skipped: skips, summary: { planned: all.length, done: all.filter(o => o.done).length }, planSize: PLAN_SIZE });
});

app.post('/api/plan/skip', who, needBdm, (req, res) => {
  const { outlet_code, reason } = req.body || {};
  if (!outlet_code || !reason || reason.trim().length < 3) return bad(res, 400, 'Give a reason (a few words)');
  db.prepare('INSERT INTO plan_skips(bdm_code,week_start,outlet_code,reason,created_at) VALUES (?,?,?,?,?)').run(req.user.bdm_code, WS, outlet_code, reason.trim(), nowIso());
  res.json({ ok: true });
});

app.get('/api/outlets', who, needBdm, (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const list = territoryOutlets(scoreOutlets(db, APP_TODAY), req.user.territory)
    .filter(o => !q || o.name.toLowerCase().includes(q) || (o.owner || '').toLowerCase().includes(q) || o.outlet_code.toLowerCase().includes(q))
    .sort((a, b) => b.score - a.score).slice(0, 60).map(slim);
  res.json({ outlets: list });
});

// ---------------- BDM: pre-visit brief ----------------
app.get('/api/outlets/:code/brief', who, needBdm, (req, res) => {
  const o = scoreOutlets(db, APP_TODAY).find(x => x.outlet_code === req.params.code);
  if (!o) return bad(res, 404, 'Unknown outlet');
  if (o.town !== req.user.territory) return bad(res, 403, 'Outlet is outside your territory');
  const hist = db.prepare(`SELECT date, purpose, remarks FROM visits_history WHERE outlet_code=? AND f_duplicate=0 ORDER BY date DESC LIMIT 3`).all(o.outlet_code);
  const app_ = db.prepare(`SELECT visit_date date, status, order_units, collected_amount, followup_date, note FROM visits WHERE outlet_code=? AND status IN ('verified','unverified') ORDER BY visit_date DESC LIMIT 3`).all(o.outlet_code);
  const lastAll = [...app_.map(v => ({ date: v.date, purpose: 'App visit', remarks: v.followup_date ? `follow-up promised for ${v.followup_date}` : v.note })), ...hist].sort((a, b) => b.date.localeCompare(a.date));
  res.json({ outlet: { ...slim(o), phone_masked: o.phone ? o.phone.slice(0, 2) + 'xxxxxx' + o.phone.slice(-2) : null, series: o.series, units: o.units, months: MONTHS,
    parts: o.parts, onboarded: o.onboarded }, talking_points: briefFor(o, lastAll), recent_visits: lastAll.slice(0, 3), checklist: CHECKLISTS[o.type] });
});

// ---------------- BDM: visit flow ----------------
const getVisit = (req, res) => {
  const v = db.prepare('SELECT * FROM visits WHERE id=? AND bdm_code=?').get(req.params.id, req.user.bdm_code);
  if (!v) bad(res, 404, 'Visit not found'); return v;
};
app.post('/api/visits', who, needBdm, (req, res) => {
  const { outlet_code, lat, lon } = req.body || {};
  const o = db.prepare('SELECT * FROM outlets WHERE outlet_code=?').get(outlet_code);
  if (!o) return bad(res, 404, 'Unknown outlet');
  if (o.town !== req.user.territory) return bad(res, 403, 'Outlet is outside your territory');
  const existing = db.prepare(`SELECT * FROM visits WHERE bdm_code=? AND outlet_code=? AND status IN ('in_progress','awaiting_code')`).get(req.user.bdm_code, outlet_code);
  if (existing) return res.json({ visit: existing, checklist: CHECKLISTS[o.type] });
  const sc = scoreOutlets(db, WS).find(x => x.outlet_code === outlet_code);
  const inPlan = buildPlan(scoreOutlets(db, WS), o.town, db.prepare('SELECT outlet_code FROM plan_skips WHERE bdm_code=? AND week_start=?').all(req.user.bdm_code, WS).map(s => s.outlet_code))
    .some(d => d.outlets.some(x => x.outlet_code === outlet_code));
  let dist = null;
  if (isFinite(lat) && isFinite(lon) && o.lat != null) dist = Math.round(km({ lat, lon }, o) * 1000);
  const r = db.prepare(`INSERT INTO visits(bdm_code,outlet_code,visit_date,started_at,status,planned,source,start_lat,start_lon,dist_m) VALUES (?,?,?,?, 'in_progress',?, 'app',?,?,?)`)
    .run(req.user.bdm_code, outlet_code, APP_TODAY, nowIso(), inPlan ? 1 : 0, isFinite(lat) ? lat : null, isFinite(lon) ? lon : null, dist);
  res.json({ visit: db.prepare('SELECT * FROM visits WHERE id=?').get(r.lastInsertRowid), checklist: CHECKLISTS[o.type] });
});

app.post('/api/visits/:id/complete', who, needBdm, (req, res) => {
  const v = getVisit(req, res); if (!v) return;
  if (v.status !== 'in_progress') return bad(res, 409, 'Visit is already submitted');
  const o = db.prepare('SELECT * FROM outlets WHERE outlet_code=?').get(v.outlet_code);
  const items = CHECKLISTS[o.type], { checklist, order_units = 0, collected_amount = 0, followup_date = null, note = null } = req.body || {};
  if (!Array.isArray(checklist) || checklist.length !== items.length || checklist.some(x => !['yes', 'no', 'na'].includes(x))) return bad(res, 400, 'Answer every checklist item');
  const ou = Math.max(0, parseInt(order_units) || 0), ca = Math.max(0, parseInt(collected_amount) || 0);
  if (followup_date && !/^\d{4}-\d{2}-\d{2}$/.test(followup_date)) return bad(res, 400, 'Bad follow-up date');
  const yes = checklist.filter(x => x === 'yes').length;
  const dur = Math.max(1, Math.round((Date.now() - Date.parse(v.started_at)) / 60000));
  const code = String(randomInt(1000, 10000));
  db.prepare(`UPDATE visits SET checklist_json=?, yes_count=?, order_units=?, collected_amount=?, followup_date=?, note=?, status='awaiting_code', owner_code=?, code_expires=?, productive=?, duration_min=? WHERE id=?`)
    .run(JSON.stringify(checklist), yes, ou, ca, followup_date || null, note ? String(note).slice(0, 300) : null, o.phone ? code : null,
      new Date(Date.now() + 15 * 60000).toISOString(), isProductive(yes, ou, ca, followup_date) ? 1 : 0, dur, v.id);
  res.json({ status: 'awaiting_code', can_send_code: !!o.phone, phone_masked: o.phone ? o.phone.slice(0, 2) + 'xxxxxx' + o.phone.slice(-2) : null,
    owner: o.owner, demo_code: DEMO_MODE && o.phone ? code : undefined, reasons: UNVERIFIED_REASONS });
});

app.post('/api/visits/:id/verify', who, needBdm, (req, res) => {
  const v = getVisit(req, res); if (!v) return;
  if (v.status !== 'awaiting_code') return bad(res, 409, 'Visit is not waiting for a code');
  if (!v.owner_code) return bad(res, 400, 'This outlet has no owner phone; use "Could not verify"');
  if (v.code_attempts >= 3) return bad(res, 429, 'Too many wrong codes. Use "Could not verify" and give the reason.');
  if (Date.now() > Date.parse(v.code_expires)) return bad(res, 410, 'Code expired. Submit the visit again to get a new one.');
  if (String(req.body?.code || '').trim() !== v.owner_code) {
    db.prepare('UPDATE visits SET code_attempts=code_attempts+1 WHERE id=?').run(v.id);
    return bad(res, 400, `Wrong code (${2 - v.code_attempts} tries left)`);
  }
  db.prepare("UPDATE visits SET status='verified', completed_at=?, owner_code=NULL WHERE id=?").run(nowIso(), v.id);
  res.json({ status: 'verified' });
});

app.post('/api/visits/:id/unverified', who, needBdm, (req, res) => {
  const v = getVisit(req, res); if (!v) return;
  if (!['awaiting_code', 'in_progress'].includes(v.status)) return bad(res, 409, 'Visit already closed');
  const { reason, note } = req.body || {};
  if (!UNVERIFIED_REASONS[reason]) return bad(res, 400, 'Pick a reason');
  if (v.status === 'in_progress') return bad(res, 400, 'Fill the checklist first');
  db.prepare("UPDATE visits SET status='unverified', unverified_reason=?, note=COALESCE(?,note), completed_at=?, owner_code=NULL WHERE id=?")
    .run(reason, note ? String(note).slice(0, 300) : null, nowIso(), v.id);
  res.json({ status: 'unverified' });
});

app.get('/api/visits/mine', who, needBdm, (req, res) => {
  res.json({ visits: db.prepare(`SELECT v.id, v.visit_date, v.status, v.yes_count, v.order_units, v.collected_amount, v.productive, v.source, o.name outlet FROM visits v JOIN outlets o USING(outlet_code)
    WHERE v.bdm_code=? AND v.visit_date>=? AND v.status IN ('verified','unverified') ORDER BY v.visit_date DESC, v.id DESC`).all(req.user.bdm_code, WS) });
});

// ---------------- Boss ----------------
function bdmStats(b, scored) {
  const list = priorityList(scored, b.territory, TOP_N), codes = list.map(o => o.outlet_code);
  const vs = db.prepare(`SELECT * FROM visits WHERE bdm_code=? AND visit_date>=? AND visit_date<=? AND status IN ('verified','unverified')`).all(b.bdm_code, WS, APP_TODAY);
  const real = vs.filter(v => v.unverified_reason !== 'owner_not_available');
  const coveredSet = new Set(real.map(v => v.outlet_code)), verifiedCovered = new Set(real.filter(v => v.status === 'verified').map(v => v.outlet_code));
  const skips = db.prepare('SELECT outlet_code, reason FROM plan_skips WHERE bdm_code=? AND week_start=?').all(b.bdm_code, WS);
  // legacy: same priority list against the old log in the one week before (same window length as this week)
  const l0 = addDays(WS, -7), noReal = NOT_REAL.map(() => '?').join(',');
  const lg = new Set(db.prepare(`SELECT DISTINCT outlet_code c FROM visits_history WHERE bdm_code=? AND date>=? AND date<? AND f_duplicate=0 AND (remarks IS NULL OR remarks NOT IN (${noReal}))`).all(b.bdm_code, l0, WS, ...NOT_REAL).map(r => r.c));
  const flags = [];
  const n = vs.length, ver = vs.filter(v => v.status === 'verified').length;
  if (n && ver / n < 0.6) flags.push(`Only ${Math.round(100 * ver / n)}% of visits verified by the owner`);
  if (n && vs.filter(v => v.planned).length / n < 0.5) flags.push('Most visits were outside the suggested plan');
  if (n && vs.filter(v => v.yes_count <= 1).length / n > 0.3) flags.push('Many visits with almost no checklist covered');
  if (codes.length && codes.filter(c => coveredSet.has(c)).length / codes.length < 0.4) flags.push('Fewer than 40% of top-priority outlets visited this week');
  if (vs.some(v => v.dist_m != null && v.dist_m > 1000)) flags.push('Some check-ins were over 1 km from the outlet pin');
  return { code: b.bdm_code, name: b.name, territory: b.territory, visits: n, verified: ver, verifiedPct: n ? Math.round(100 * ver / n) : null,
    productive: vs.filter(v => v.productive).length, planned: vs.filter(v => v.planned).length,
    priority: { total: codes.length, covered: codes.filter(c => coveredSet.has(c)).length, verifiedCovered: codes.filter(c => verifiedCovered.has(c)).length },
    legacyCovered: codes.filter(c => lg.has(c)).length, skipped: skips.length, flags,
    demoShare: n ? Math.round(100 * vs.filter(v => v.source === 'demo').length / n) : 0 };
}

app.get('/api/boss/overview', who, needBoss, (req, res) => {
  const scored = scoreOutlets(db, WS);
  const rows = db.prepare('SELECT * FROM bdms ORDER BY bdm_code').all().map(b => bdmStats(b, scored));
  const t = rows.reduce((a, r) => ({ visits: a.visits + r.visits, verified: a.verified + r.verified, productive: a.productive + r.productive,
    pc: a.pc + r.priority.covered, pt: a.pt + r.priority.total, lc: a.lc + r.legacyCovered }), { visits: 0, verified: 0, productive: 0, pc: 0, pt: 0, lc: 0 });
  res.json({ weekStart: WS, today: APP_TODAY, rows, totals: t, topN: TOP_N, demo: rows.some(r => r.demoShare > 0) });
});

app.get('/api/boss/bdm/:code', who, needBoss, (req, res) => {
  const b = db.prepare('SELECT * FROM bdms WHERE bdm_code=?').get(req.params.code); if (!b) return bad(res, 404, 'Unknown BDM');
  const scored = scoreOutlets(db, WS), stats = bdmStats(b, scored);
  const visits = db.prepare(`SELECT v.*, o.name outlet, o.type FROM visits v JOIN outlets o USING(outlet_code) WHERE v.bdm_code=? AND v.status IN ('verified','unverified') ORDER BY v.visit_date DESC, v.id DESC LIMIT 60`).all(b.bdm_code)
    .map(v => ({ date: v.visit_date, outlet: v.outlet, type: v.type, status: v.status, reason: v.unverified_reason ? UNVERIFIED_REASONS[v.unverified_reason] : null, planned: !!v.planned,
      yes: v.yes_count, order: v.order_units, collected: v.collected_amount, productive: !!v.productive, dur: v.duration_min, dist: v.dist_m, source: v.source }));
  const vset = new Map(db.prepare(`SELECT outlet_code, MAX(status='verified') ver FROM visits WHERE bdm_code=? AND visit_date>=? AND ${realCovered} GROUP BY outlet_code`).all(b.bdm_code, WS).map(r => [r.outlet_code, r.ver]));
  const priority = priorityList(scored, b.territory, TOP_N).map(o => ({ ...slim(o), visited: vset.has(o.outlet_code), verified: !!vset.get(o.outlet_code),
    skipReason: db.prepare('SELECT reason FROM plan_skips WHERE bdm_code=? AND week_start=? AND outlet_code=?').get(b.bdm_code, WS, o.outlet_code)?.reason || null }));
  res.json({ stats, visits, priority });
});

app.get('/api/boss/legacy', who, needBoss, (req, res) => {
  const scored = scoreOutlets(db, '2026-07-31'), by = new Map(scored.map(o => [o.outlet_code, o]));
  const h = db.prepare('SELECT * FROM visits_history').all(); const N = h.length;
  const flagKeys = ['f_duplicate', 'f_territory', 'f_odd_hour', 'f_sunday', 'f_overload', 'f_closed_long', 'f_missing'];
  const any = h.filter(r => flagKeys.some(k => r[k])).length;
  const counts = {}; h.forEach(r => { const s = by.get(r.outlet_code)?.state || '?'; counts[s] = (counts[s] || 0) + 1; });
  const oc = {}; scored.forEach(o => oc[o.state] = (oc[o.state] || 0) + 1);
  const vc = new Map(); h.forEach(r => vc.set(r.outlet_code, (vc.get(r.outlet_code) || 0) + 1));
  const xs = scored.map(o => vc.get(o.outlet_code) || 0), ys = scored.map(o => o.total), mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  const corr = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0));
  const topOutlets = new Set(scored.filter(o => o.total > 0).sort((a, b) => b.total - a.total).slice(0, Math.round(scored.length * 0.1)).map(o => o.outlet_code));
  const topVisits = h.filter(r => topOutlets.has(r.outlet_code)).length;
  const perBdm = db.prepare('SELECT bdm_code, name FROM bdms ORDER BY bdm_code').all().map(b => { const r = h.filter(x => x.bdm_code === b.bdm_code);
    return { code: b.bdm_code, name: b.name, visits: r.length, flaggedPct: Math.round(100 * r.filter(x => flagKeys.some(k => x[k])).length / r.length), outside: r.filter(x => x.f_territory).length, overload: r.filter(x => x.f_overload).length }; });
  res.json({ total: N, flaggedAny: any, flags: Object.fromEntries(flagKeys.map(k => [k, h.filter(r => r[k]).length])),
    visitsByState: counts, outletsByState: oc, correlation: Math.round(corr * 100) / 100, topTenPct: { outletShare: 10, visitShare: Math.round(1000 * topVisits / N) / 10 }, verified: 0, perBdm });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`BDM visit tool running on http://localhost:${port}  (demo clock: ${APP_TODAY})`));
