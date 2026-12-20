// Priority score + weekly plan. Pure functions over the database, no side effects.
import { MONTHS, WEIGHTS, STATE_WEIGHT, DUE_DAYS, NOT_REAL, PLAN_SIZE, TOP_N } from './config.js';

export const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const weekStart = d => { const x = new Date(d + 'T00:00:00Z'); const w = (x.getUTCDay() + 6) % 7; return addDays(d, -w); };
const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
const mon = m => new Date(m + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });

export function km(a, b) {
  const R = 6371, t = x => x * Math.PI / 180;
  const dLat = t(b.lat - a.lat), dLon = t(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Last "real" visit date per outlet on or before asOf (a closed shop / absent owner is not a conversation).
export function lastRealVisits(db, asOf) {
  const m = new Map();
  const put = (c, d, src) => { const o = m.get(c); if (!o || d > o.date) m.set(c, { date: d, source: src }); };
  const noReal = NOT_REAL.map(() => '?').join(',');
  for (const r of db.prepare(`SELECT outlet_code c, MAX(date) d FROM visits_history
      WHERE f_duplicate=0 AND date<=? AND (remarks IS NULL OR remarks NOT IN (${noReal})) GROUP BY outlet_code`).all(asOf, ...NOT_REAL)) put(r.c, r.d, 'legacy');
  for (const r of db.prepare(`SELECT outlet_code c, MAX(visit_date) d FROM visits
      WHERE visit_date<=? AND status IN ('verified','unverified') AND COALESCE(unverified_reason,'')<>'owner_not_available' GROUP BY outlet_code`).all(asOf)) put(r.c, r.d, 'app');
  return m;
}

export function scoreOutlets(db, asOf) {
  const outlets = db.prepare('SELECT * FROM outlets').all();
  const bill = new Map();
  for (const r of db.prepare('SELECT * FROM billing_monthly').all()) {
    if (!bill.has(r.outlet_code)) bill.set(r.outlet_code, { v: Array(6).fill(0), u: Array(6).fill(0) });
    const i = MONTHS.indexOf(r.month); if (i >= 0) { bill.get(r.outlet_code).v[i] = r.value; bill.get(r.outlet_code).u[i] = r.units; }
  }
  const last = lastRealVisits(db, asOf);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const rows = outlets.map(o => {
    const b = bill.get(o.outlet_code) || { v: Array(6).fill(0), u: Array(6).fill(0) };
    const total = b.v.reduce((x, y) => x + y, 0);
    const base = avg(b.v.slice(0, 3)), recent = avg(b.v.slice(3));
    const lastIdx = b.v.reduce((acc, x, i) => x > 0 ? i : acc, -1);
    let state;
    if (total === 0) state = 'never';
    else if (b.v[5] > 0) state = (base > 0 && recent < 0.7 * base) ? 'declining' : 'active';
    else state = lastIdx >= 2 ? 'lapsed_recent' : 'lapsed_old';
    const lv = last.get(o.outlet_code);
    const daysSince = lv ? dayDiff(lv.date, asOf) : null;
    return { ...o, series: b.v, units: b.u, total, base, recent, state, lastVisit: lv || null, daysSince, lastIdx };
  });
  const sorted = rows.filter(r => r.total > 0).sort((a, b) => a.total - b.total);
  sorted.forEach((r, i) => { r.valuePct = sorted.length > 1 ? i / (sorted.length - 1) : 1; });
  for (const r of rows) {
    r.valuePct ??= 0;
    const due = r.daysSince == null ? 1 : Math.min(r.daysSince / DUE_DAYS, 1);
    r.parts = { value: r.valuePct, state: STATE_WEIGHT[r.state], due };
    r.score = Math.round(100 * (WEIGHTS.value * r.parts.value + WEIGHTS.state * r.parts.state + WEIGHTS.due * r.parts.due));
    r.reason = reasonFor(r);
    r.hasPin = r.lat != null; r.hasPhone = !!r.phone;
  }
  return rows;
}

function reasonFor(r) {
  const seen = r.daysSince == null ? 'never visited' : `last real visit ${r.daysSince} days ago`;
  switch (r.state) {
    case 'declining': return `Falling: ${inr(r.base)}/mo → ${inr(r.recent)}/mo · ${seen}`;
    case 'lapsed_recent': return `Stopped buying after ${mon(MONTHS[r.lastIdx])} (was ${inr(r.series[r.lastIdx])}) · ${seen}`;
    case 'lapsed_old': return `Quiet since ${mon(MONTHS[r.lastIdx])} · ${seen}`;
    case 'never': return `No billing in 6 months · ${seen}`;
    default: return `Buying ${inr(r.series[5])} in ${mon(MONTHS[5])} · ${seen}`;
  }
}

export const territoryOutlets = (scored, town) => scored.filter(o => o.town === town);

export function priorityList(scored, town, n = TOP_N) {
  return territoryOutlets(scored, town).sort((a, b) => b.score - a.score || b.total - a.total).slice(0, n);
}

// Weekly plan: top outlets (scored at the start of the week so the plan does not shift mid-week),
// grouped by geography into 5 days, most important day first.
export function buildPlan(scored, town, skippedCodes = [], start = null) {
  const skip = new Set(skippedCodes);
  const picks = territoryOutlets(scored, town).filter(o => !skip.has(o.outlet_code))
    .sort((a, b) => b.score - a.score || b.total - a.total).slice(0, PLAN_SIZE);
  const pinned = picks.filter(o => o.hasPin), unpinned = picks.filter(o => !o.hasPin);
  const chain = []; const left = [...pinned];
  let cur = start || (left[0] && { lat: left[0].lat, lon: left[0].lon });
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((o, i) => { const d = km(cur, o); if (d < bd) { bd = d; bi = i; } });
    const [o] = left.splice(bi, 1); chain.push(o); cur = o;
  }
  // split the geographic chain into 5 near-equal days, then spread pin-less outlets onto the lightest days
  const days = []; const base = Math.floor(chain.length / 5), extra = chain.length % 5; let at = 0;
  for (let i = 0; i < 5; i++) { const n = base + (i < extra ? 1 : 0); days.push(chain.slice(at, at + n)); at += n; }
  for (const o of unpinned) days.reduce((m, d) => d.length < m.length ? d : m).push(o);
  days.sort((a, b) => avgScore(b) - avgScore(a));
  return days.map((d, i) => ({ day: i + 1, outlets: d }));
}
const avgScore = d => d.length ? d.reduce((s, o) => s + o.score, 0) / d.length : 0;

export function briefFor(o, history) {
  const pts = [];
  const m = o.series, u = o.units;
  const lastB = m[5], prevB = m[4];
  if (o.state === 'declining') pts.push(`Sales are down: average ${inr(o.base)}/month in ${mon(MONTHS[0])}–${mon(MONTHS[2])} against ${inr(o.recent)}/month in ${mon(MONTHS[3])}–${mon(MONTHS[5])}. Ask what changed: stock, price, a competitor, or credit.`);
  else if (o.state === 'lapsed_recent' || o.state === 'lapsed_old') pts.push(`Has not bought since ${mon(MONTHS[o.lastIdx])} (last month billed: ${u[o.lastIdx]} units, ${inr(m[o.lastIdx])}). Find out why they stopped and offer a restart order.`);
  else if (o.state === 'never') pts.push('No billing in the last 6 months. Check if the shop is still trading and whether they want to start.');
  else {
    const ch = prevB ? Math.round(100 * (lastB - prevB) / prevB) : null;
    const how = ch == null ? `Bought ${inr(lastB)} in ${mon(MONTHS[5])}.` : Math.abs(ch) < 10 ? `Steady: ${inr(lastB)} in ${mon(MONTHS[5])} against ${inr(prevB)} in ${mon(MONTHS[4])}.`
      : ch < 0 ? `Dipped ${-ch}% last month: ${inr(lastB)} in ${mon(MONTHS[5])} against ${inr(prevB)} in ${mon(MONTHS[4])}. Ask what slowed.` : `Up ${ch}% last month: ${inr(lastB)} in ${mon(MONTHS[5])} against ${inr(prevB)} in ${mon(MONTHS[4])}. Ask what worked.`;
    pts.push(`${how} Ask about the next order and any model they are short of.`);
  }
  if (o.credit_days != null) pts.push(o.credit_days === 0 ? 'Terms: cash on delivery.' : `Credit terms: ${o.credit_days} days. Ask whether any payment is due (no dues data is held yet, so ask the owner and record it).`);
  else pts.push('Credit terms are not recorded for this outlet. Confirm them with the owner.');
  const lv = history[0];
  if (lv) pts.push(`Last visit ${lv.date}${lv.purpose ? ` (${lv.purpose})` : ''}${lv.remarks ? `: "${lv.remarks}"` : ''}. Follow up on it.`);
  return pts;
}

export const isProductive = (yes, orderUnits, collected, followup) => yes >= 3 && (orderUnits > 0 || collected > 0 || !!followup);
