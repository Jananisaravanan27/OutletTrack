// Demo week (3-6 Aug 2026) so the boss dashboard is not empty on first run. Rows are tagged source='demo' and labelled in the UI.
import { APP_TODAY, CHECKLISTS, PLAN_SIZE } from './config.js';
import { scoreOutlets, buildPlan, weekStart, addDays, isProductive } from './priority.js';

let seedv = 7; const rnd = () => (seedv = (seedv * 1664525 + 1013904223) % 4294967296) / 4294967296;
const pick = a => a[Math.floor(rnd() * a.length)];
// How each BDM behaves in the demo: share of visits taken from the suggested plan, share verified, usual checklist quality.
const PROFILE = { default: { plan: 0.6, ver: 0.75, yes: 3.5 }, BDM001: { plan: 0.9, ver: 0.95, yes: 4.4 }, BDM002: { plan: 0.85, ver: 0.9, yes: 4.2 },
  BDM005: { plan: 0.9, ver: 0.9, yes: 4.0 }, BDM008: { plan: 0.8, ver: 0.9, yes: 4.1 }, BDM007: { plan: 0.15, ver: 0.45, yes: 2.2 }, BDM011: { plan: 0.2, ver: 0.5, yes: 2.5 } };

export function addDemoVisits(db) {
  if (db.prepare("SELECT COUNT(*) n FROM visits WHERE source='demo'").get().n) return 0;
  const ws = weekStart(APP_TODAY);
  const scored = scoreOutlets(db, ws);
  const ins = db.prepare(`INSERT INTO visits(bdm_code,outlet_code,visit_date,started_at,completed_at,status,planned,source,checklist_json,yes_count,
    order_units,collected_amount,followup_date,note,unverified_reason,productive,duration_min) VALUES (?,?,?,?,?,?,?,'demo',?,?,?,?,?,?,?,?,?)`);
  let n = 0; db.exec('BEGIN');
  for (const b of db.prepare('SELECT * FROM bdms').all()) {
    const prof = PROFILE[b.bdm_code] || PROFILE.default;
    const plan = buildPlan(scored, b.territory).flatMap(d => d.outlets).sort((a, b) => b.score - a.score);
    const mine = scored.filter(o => o.town === b.territory);
    const easy = mine.filter(o => o.state === 'never' || o.state === 'lapsed_old');
    const used = new Set();
    for (let d = 0; d < 4; d++) {
      const date = addDays(ws, d);
      for (let k = 0; k < 4 + Math.floor(rnd() * 3); k++) {
        const fromPlan = rnd() < prof.plan;
        const pool = (fromPlan ? plan : (prof.plan < 0.3 ? easy : mine)).filter(o => !used.has(o.outlet_code));
        const o = fromPlan ? pool[0] : pick(pool); used.add(o.outlet_code);
        const items = CHECKLISTS[o.type];
        const yes = Math.max(0, Math.min(5, Math.round(prof.yes + (rnd() - 0.5) * 2)));
        const cl = items.map((t, i) => i < yes ? 'yes' : (rnd() < 0.5 ? 'no' : 'na'));
        const verified = rnd() < prof.ver && o.hasPhone;
        const reason = verified ? null : (!o.hasPhone ? 'no_phone' : pick(['owner_not_available', 'owner_refused', 'network']));
        const order = (o.state === 'active' || o.state === 'declining') && rnd() < 0.5 ? 1 + Math.floor(rnd() * 6) : 0;
        const coll = rnd() < 0.25 ? 20000 * (1 + Math.floor(rnd() * 8)) : 0;
        const fu = !order && !coll && rnd() < 0.5 ? addDays(date, 7) : null;
        const dur = Math.max(4, Math.round((prof.yes * 5) + rnd() * 10));
        const hh = String(10 + Math.floor(rnd() * 7)).padStart(2, '0'), mm = String(Math.floor(rnd() * 50)).padStart(2, '0');
        ins.run(b.bdm_code, o.outlet_code, date, `${date}T${hh}:${mm}:00`, `${date}T${hh}:${String(Math.min(59, +mm + dur)).padStart(2, '0')}:00`,
          verified ? 'verified' : 'unverified', plan.some(p => p.outlet_code === o.outlet_code) ? 1 : 0, JSON.stringify(cl), cl.filter(x => x === 'yes').length,
          order, coll, fu, null, reason, isProductive(cl.filter(x => x === 'yes').length, order, coll, fu) ? 1 : 0, dur);
        n++;
      }
    }
  }
  db.exec('COMMIT'); return n;
}
