// BDM Visit Tool front end: plain JS, no build step.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const MON = ['Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul'];
let S = { user: null, geo: null, day: 0, cfg: null, v: null, map: null };
try { S.user = localStorage.getItem('user'); } catch {}
const setUser = u => { S.user = u; try { u ? localStorage.setItem('user', u) : localStorage.removeItem('user'); } catch {} };

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2800); }
async function api(path, body) {
  const r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-user': S.user || '' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401) { setUser(null); location.hash = ''; } throw new Error(j.error || 'Something went wrong'); }
  return j;
}
const view = (html, { title = '', sub = '', back = null, logout = true } = {}) => {
  $('#app').innerHTML = `<header class="top">${back ? `<button onclick="location.hash='${back}'">‹ Back</button>` : ''}<h1>${esc(title)}<small>${esc(sub)}</small></h1>${logout && S.user ? '<button onclick="logout()">Log out</button>' : ''}</header><main>${html}</main>`;
  window.scrollTo(0, 0);
};
window.logout = () => { setUser(null); location.hash = ''; route(); };
const scoreCls = n => n >= 65 ? 's-hi' : n >= 45 ? 's-md' : 's-lo';
const stateLbl = { declining: 'Falling', lapsed_recent: 'Recently stopped', lapsed_old: 'Quiet', never: 'Never billed', active: 'Buying' };

// ---------------- login ----------------
async function login() {
  S.cfg = await fetch('/api/bdms').then(r => r.json());
  $('#app').innerHTML = `<div class="login"><h1>BDM Visit Tool</h1><p class="muted">Plan your week, walk in prepared, and get the visit confirmed by the owner.</p>
  <label>I am</label><select id="who">${S.cfg.bdms.map(b => `<option value="${b.bdm_code}">${esc(b.name)} · ${esc(b.territory)}</option>`).join('')}</select>
  <div class="actions"><button class="btn" id="go">Open my week</button></div>
  <p class="muted" style="margin-top:22px;text-align:center">Manager? <a href="#" id="boss">Open the manager view</a></p>
  <p class="muted" style="text-align:center;font-size:12px">Demo sign-in (no password). Demo date: ${esc(S.cfg.today)}</p></div>`;
  $('#go').onclick = () => { setUser($('#who').value); location.hash = '#/plan'; };
  $('#boss').onclick = e => { e.preventDefault(); setUser('BOSS'); location.hash = '#/boss'; };
}

// ---------------- BDM: plan ----------------
function nav(active) {
  return `<div class="tabs"><a class="tab ${active === 'plan' ? 'on' : ''}" href="#/plan">This week</a><a class="tab ${active === 'outlets' ? 'on' : ''}" href="#/outlets">All my outlets</a><a class="tab ${active === 'mine' ? 'on' : ''}" href="#/mine">My visits</a></div>`;
}
function card(o, extra = '') {
  const st = o.done === 'verified' ? '<div class="ok small">✓ Visited and confirmed by owner</div>' : o.done ? '<div class="warnc small">Visited, not confirmed by owner</div>' :
    o.open ? '<div class="warnc small">Visit in progress, tap Resume</div>' : '';
  return `<div class="card"><div class="row"><div class="score ${scoreCls(o.score)}">${o.score}<small>priority</small></div><div class="grow">
    <b>${esc(o.name)}</b><div style="margin:3px 0"><span class="chip">${esc(o.type)}</span><span class="chip">${esc(stateLbl[o.state])}</span>${o.hasPin ? '' : '<span class="chip">no map pin</span>'}</div>
    <div class="muted">${esc(o.reason)}</div>${st}</div></div>
    <div class="actions"><button class="btn sec sm" onclick="location.hash='#/brief/${o.outlet_code}'">Brief</button>
    <button class="btn sm" ${o.done ? 'disabled' : ''} onclick="location.hash='#/visit/${o.outlet_code}'">${o.open ? 'Resume' : 'Start visit'}</button>${extra}</div></div>`;
}
async function plan() {
  const q = S.geo ? `?lat=${S.geo.lat}&lon=${S.geo.lon}` : '';
  const d = await api('/plan' + q);
  S.day = Math.min(S.day, d.days.length - 1);
  const day = d.days[S.day];
  view(`${nav('plan')}
    <div class="card"><div class="row"><div class="grow"><b>${d.summary.done} of ${d.summary.planned} planned outlets visited</b><div class="muted">Week of ${esc(d.weekStart)} · most important outlets first, grouped so each day is a sensible route</div></div></div>
    <div class="bar" style="margin-top:8px"><i style="width:${100 * d.summary.done / Math.max(1, d.summary.planned)}%"></i></div></div>
    <div class="tabs">${d.days.map((x, i) => { const dn = x.outlets.filter(o => o.done).length; return `<button class="tab ${i === S.day ? 'on' : ''}" onclick="S.day=${i};route()">Day ${x.day} · ${dn}/${x.outlets.length}</button>`; }).join('')}</div>
    <div id="map" style="display:none"></div>
    <div class="actions" style="margin:0 0 10px"><button class="btn sec sm" id="geo">📍 Order today's stops from where I am</button></div>
    ${day.outlets.map((o, i) => card(o, `<button class="btn warn sm" onclick="skip('${o.outlet_code}')">Skip</button>`)).join('')}
    ${d.skipped.length ? `<p class="muted">Skipped this week: ${d.skipped.length}. Skips and reasons are visible to your manager, and the next most important outlet takes the place.</p>` : ''}`,
    { title: d.bdm.name, sub: `${d.bdm.territory} territory` });
  $('#geo').onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => { S.geo = { lat: p.coords.latitude, lon: p.coords.longitude }; route(); }, () => toast('Location not available. Using the plan as is.')) : toast('Location not supported');
  drawMap(day.outlets);
}
function drawMap(list) {
  const pins = list.filter(o => o.hasPin);
  if (!window.L || !pins.length) return;
  $('#map').style.display = 'block';
  const m = L.map('map', { zoomControl: true }).setView([pins[0].lat, pins[0].lon], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(m);
  const b = [];
  pins.forEach((o, i) => { b.push([o.lat, o.lon]); L.marker([o.lat, o.lon], { icon: L.divIcon({ className: '', html: `<div style="background:${o.score >= 65 ? '#b42318' : o.score >= 45 ? '#b45309' : '#6b7168'};color:#fff;width:26px;height:26px;border-radius:50%;text-align:center;line-height:26px;font-weight:700;border:2px solid #fff">${list.indexOf(o) + 1}</div>` }) }).addTo(m).bindPopup(esc(o.name)); });
  m.fitBounds(b, { padding: [24, 24], maxZoom: 15 });
}
window.skip = async code => { const r = prompt('Why are you skipping this outlet this week? (a few words)'); if (!r) return; try { await api('/plan/skip', { outlet_code: code, reason: r }); toast('Skipped. Next priority outlet added.'); route(); } catch (e) { toast(e.message); } };
window.S = S;

async function outlets() {
  const render = async q => {
    const d = await api('/outlets?q=' + encodeURIComponent(q || ''));
    $('#list').innerHTML = d.outlets.map(o => card(o)).join('') || '<p class="muted">No outlet found.</p>';
  };
  view(`${nav('outlets')}<input id="q" placeholder="Search name, owner or code" autocomplete="off"><div id="list" style="margin-top:10px"></div>
    <p class="muted">Showing the top 60 by priority. Visits outside your suggested plan are allowed and are recorded as unplanned.</p>`, { title: 'All my outlets', sub: 'Sorted by priority' });
  let t; $('#q').oninput = e => { clearTimeout(t); t = setTimeout(() => render(e.target.value), 250); }; render('');
}
async function mine() {
  const d = await api('/visits/mine');
  view(`${nav('mine')}${d.visits.map(v => `<div class="card"><div class="row"><div class="grow"><b>${esc(v.outlet)}</b><div class="muted">${esc(v.visit_date)} · checklist ${v.yes_count}/5${v.order_units ? ` · order ${v.order_units} units` : ''}${v.collected_amount ? ` · collected ${inr(v.collected_amount)}` : ''}</div></div>
    <div>${v.status === 'verified' ? '<span class="ok small">✓ Confirmed</span>' : '<span class="warnc small">Not confirmed</span>'}</div></div></div>`).join('') || '<p class="muted">No visits yet this week.</p>'}`, { title: 'My visits', sub: 'This week' });
}

// ---------------- BDM: brief ----------------
async function brief(code) {
  const d = await api(`/outlets/${code}/brief`), o = d.outlet, mx = Math.max(...o.series, 1);
  const bars = `<svg viewBox="0 0 300 110" width="100%" role="img" aria-label="Monthly billing">${o.series.map((v, i) => { const h = Math.round(70 * v / mx); return `<rect x="${12 + i * 48}" y="${85 - h}" width="32" height="${Math.max(h, 1)}" rx="4" fill="${i === 5 ? '#14532d' : '#9bbf9f'}"/><text x="${28 + i * 48}" y="102" text-anchor="middle" font-size="11" fill="#6b7168">${MON[i]}</text><text x="${28 + i * 48}" y="${80 - h}" text-anchor="middle" font-size="10" fill="#1c1f1b">${v ? (v / 100000).toFixed(1) + 'L' : '0'}</text>`; }).join('')}</svg>`;
  view(`<div class="card"><div class="row"><div class="score ${scoreCls(o.score)}">${o.score}<small>priority</small></div><div class="grow"><b style="font-size:18px">${esc(o.name)}</b>
    <div style="margin:3px 0"><span class="chip">${esc(o.type)}</span><span class="chip">${esc(stateLbl[o.state])}</span></div>
    <div class="muted">Owner: ${esc(o.owner)}${o.phone_masked ? ' · ' + esc(o.phone_masked) : ' · no phone on file'}</div></div></div></div>
    <h3>What to talk about</h3>${d.talking_points.map(p => `<div class="pt">${esc(p)}</div>`).join('')}
    <h3>Billing, last 6 months (₹ lakh)</h3><div class="card">${bars}<div class="muted small">Units: ${o.units.join(' · ')}</div></div>
    <h3>Recent visits</h3>${d.recent_visits.length ? d.recent_visits.map(v => `<div class="card small"><b>${esc(v.date)}</b> ${esc(v.purpose || '')}<div class="muted">${esc(v.remarks || 'No remark recorded')}</div></div>`).join('') : '<p class="muted">No earlier visit on record.</p>'}
    <h3>You will be asked (tap answers, max 5)</h3><div class="card small">${d.checklist.map((c, i) => `<div>${i + 1}. ${esc(c)}</div>`).join('')}</div>
    <div class="actions"><button class="btn" onclick="location.hash='#/visit/${code}'">Start visit</button></div>`, { title: 'Before you walk in', sub: o.name, back: '#/plan' });
}

// ---------------- BDM: visit flow ----------------
async function visit(code) {
  if (!S.v || S.v.code !== code) {
    let pos = null;
    if (navigator.geolocation) pos = await new Promise(r => navigator.geolocation.getCurrentPosition(p => r({ lat: p.coords.latitude, lon: p.coords.longitude }), () => r(null), { timeout: 2500 }));
    const d = await api('/visits', { outlet_code: code, ...(pos || {}) });
    const b = await api(`/outlets/${code}/brief`);
    S.v = { code, id: d.visit.id, name: b.outlet.name, items: d.checklist, ans: d.visit.checklist_json ? JSON.parse(d.visit.checklist_json) : d.checklist.map(() => null), order: 0, coll: 0, fu: '', note: '',
      step: d.visit.status === 'awaiting_code' ? 'verify' : 'check', info: null, owner: b.outlet.owner };
  }
  drawVisit();
}
function drawVisit() {
  const v = S.v, steps = ['check', 'outcome', 'verify'], i = steps.indexOf(v.step);
  const head = `<div class="muted" style="margin-bottom:8px">Step ${Math.min(i + 1, 3)} of 3 · ${['Checklist', 'Outcome', 'Owner confirmation'][Math.min(i, 2)]}</div>`;
  let body = '';
  if (v.step === 'check') {
    body = head + `<div class="card">${v.items.map((t, k) => `<div class="q"><div>${k + 1}. ${esc(t)}</div><div class="seg">
      ${[['y', 'yes', 'Yes'], ['n', 'no', 'No'], ['a', 'na', 'N/A']].map(([c, val, l]) => `<button class="${c} ${v.ans[k] === val ? 'on' : ''}" onclick="ans(${k},'${val}')">${l}</button>`).join('')}</div></div>`).join('')}</div>
      <div class="actions"><button class="btn" id="next" ${v.ans.includes(null) ? 'disabled' : ''} onclick="S.v.step='outcome';drawVisit()">Next</button></div>`;
  } else if (v.step === 'outcome') {
    body = head + `<div class="card"><label>Order taken (units)</label><div class="stepper"><button onclick="bump(-1)">−</button><b>${v.order}</b><button onclick="bump(1)">+</button></div>
      <label>Payment collected (₹)</label><input type="number" inputmode="numeric" min="0" id="coll" value="${v.coll || ''}" placeholder="0">
      <label>Follow-up date, if you agreed one</label><input type="date" id="fu" value="${esc(v.fu)}">
      <label>Note (optional)</label><textarea id="note" rows="2" maxlength="300" placeholder="e.g. wants better margin on Pro models">${esc(v.note)}</textarea></div>
      <div class="actions"><button class="btn sec" onclick="S.v.step='check';drawVisit()">Back</button><button class="btn" onclick="submitVisit()">Submit and get owner code</button></div>`;
  } else if (v.step === 'verify') {
    const f = v.info || {};
    body = head + `<div class="card"><b>Ask ${esc(v.owner)} to confirm this visit.</b>
      ${f.can_send_code === false ? `<p class="red small">This outlet has no working phone number on file, so a code cannot be sent. Use “Could not confirm” below.</p>` :
      `<p class="small muted">A 4-digit code was sent to the owner's phone ${esc(f.phone_masked || '')}. Ask them to read it out to you.</p>
      ${f.demo_code ? `<div class="phone"><div class="small muted">DEMO ONLY: what the owner's phone would show (a real SMS or WhatsApp message in production)</div><div class="code">${f.demo_code}</div></div>` : ''}
      <label>Code from the owner</label><input class="codein" id="code" inputmode="numeric" maxlength="4" placeholder="••••"><div class="actions"><button class="btn" onclick="verify()">Confirm visit</button></div>`}</div>
      <div class="card"><b class="small">Owner not around or code not working?</b><label>Reason</label><select id="why">${Object.entries(f.reasons || { owner_not_available: 'Owner not available', no_phone: 'No working owner phone number', owner_refused: 'Owner declined the code', network: 'Network / SMS problem' }).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select>
      <div class="actions"><button class="btn warn" onclick="unverified()">Save as not confirmed</button></div><p class="muted small">Your manager will see this visit as “not confirmed” with your reason. That is fine when the reason is genuine.</p></div>`;
  } else {
    body = `<div class="card" style="text-align:center;padding:30px 14px"><div style="font-size:44px">${v.final === 'verified' ? '✅' : '📝'}</div><h2>${v.final === 'verified' ? 'Visit confirmed' : 'Visit saved (not confirmed)'}</h2>
      <p class="muted">${esc(v.name)}</p></div><div class="actions"><button class="btn" onclick="S.v=null;location.hash='#/plan'">Back to my week</button></div>`;
  }
  view(body, { title: 'Visit', sub: v.name, back: v.step === 'done' ? null : '#/plan' });
}
window.ans = (k, val) => { S.v.ans[k] = val; drawVisit(); };
window.bump = n => { S.v.order = Math.max(0, S.v.order + n); S.v.coll = +($('#coll')?.value || 0); S.v.fu = $('#fu')?.value || ''; S.v.note = $('#note')?.value || ''; drawVisit(); };
window.submitVisit = async () => {
  const v = S.v; v.coll = +($('#coll').value || 0); v.fu = $('#fu').value; v.note = $('#note').value;
  try { v.info = await api(`/visits/${v.id}/complete`, { checklist: v.ans, order_units: v.order, collected_amount: v.coll, followup_date: v.fu || null, note: v.note }); v.step = 'verify'; drawVisit(); } catch (e) { toast(e.message); }
};
window.verify = async () => { try { await api(`/visits/${S.v.id}/verify`, { code: $('#code').value }); S.v.final = 'verified'; S.v.step = 'done'; drawVisit(); } catch (e) { toast(e.message); } };
window.unverified = async () => { try { await api(`/visits/${S.v.id}/unverified`, { reason: $('#why').value }); S.v.final = 'unverified'; S.v.step = 'done'; drawVisit(); } catch (e) { toast(e.message); } };

// ---------------- Boss ----------------
const bnav = a => `<div class="tabs"><a class="tab ${a === 'ov' ? 'on' : ''}" href="#/boss">This week</a><a class="tab ${a === 'lg' ? 'on' : ''}" href="#/boss/legacy">Old visit log audit</a></div>`;
async function boss() {
  const d = await api('/boss/overview'), t = d.totals;
  view(`${bnav('ov')}${d.demo ? '<div class="banner">Demo data: Mon 3 to Thu 6 Aug 2026 was generated for the dashboard. Visits you make in the app appear here too. Real use would show only live visits.</div>' : ''}
    <div class="kpis"><div class="kpi"><b>${t.visits}</b><span>visits logged this week</span></div>
    <div class="kpi"><b>${t.visits ? Math.round(100 * t.verified / t.visits) : 0}%</b><span>confirmed by the shop owner</span></div>
    <div class="kpi"><b>${t.pc} / ${t.pt}</b><span>top-${d.topN} priority outlets visited</span></div>
    <div class="kpi"><b>${t.productive}</b><span>productive visits (order, collection or follow-up)</span></div></div>
    <div class="card scroll"><table><tr><th>BDM</th><th class="n">Visits</th><th class="n">Owner-confirmed</th><th>Top-${d.topN} outlets covered</th><th class="n">Old log, prior week</th><th class="n">Productive</th><th>Flags</th></tr>
    ${d.rows.map(r => `<tr class="click" onclick="location.hash='#/boss/bdm/${r.code}'"><td><b>${esc(r.name)}</b><div class="muted">${esc(r.territory)}</div></td><td class="n">${r.visits}</td><td class="n">${r.verifiedPct ?? '–'}${r.verifiedPct != null ? '%' : ''}</td>
    <td><div class="bar"><i style="width:${100 * r.priority.covered / Math.max(1, r.priority.total)}%"></i></div><span class="small">${r.priority.covered}/${r.priority.total}</span></td><td class="n">${r.legacyCovered}/${r.priority.total}</td><td class="n">${r.productive}</td>
    <td>${r.flags.length ? `<span class="flag">${r.flags.length} to look at</span>` : '<span class="ok small">OK</span>'}</td></tr>`).join('')}</table></div>
    <p class="muted">“Covered” counts a visit that included a real conversation. A closed shop or absent owner does not count. “Old log, prior week” is the same priority list measured against the old visit log in the four weeks before.</p>`, { title: 'Manager view', sub: 'Week of ' + d.weekStart });
}
async function bossBdm(code) {
  const d = await api('/boss/bdm/' + code), s = d.stats;
  view(`<div class="kpis"><div class="kpi"><b>${s.visits}</b><span>visits</span></div><div class="kpi"><b>${s.verifiedPct ?? '–'}%</b><span>owner-confirmed</span></div>
    <div class="kpi"><b>${s.priority.covered}/${s.priority.total}</b><span>priority outlets visited</span></div><div class="kpi"><b>${s.skipped}</b><span>priority skips (with reasons)</span></div></div>
    ${s.flags.length ? `<div class="card"><b>To look at</b><div>${s.flags.map(f => `<span class="flag">${esc(f)}</span>`).join('')}</div><p class="muted small">Prompts for a conversation, not proof of wrongdoing.</p></div>` : ''}
    <h3>Priority outlets this week</h3><div class="card scroll"><table><tr><th class="n">Score</th><th>Outlet</th><th>Why it matters</th><th>This week</th></tr>
    ${d.priority.map(o => `<tr><td class="n"><b>${o.score}</b></td><td>${esc(o.name)}<div class="muted">${esc(o.type)}</div></td><td class="small">${esc(o.reason)}</td>
    <td>${o.verified ? '<span class="ok">✓ confirmed</span>' : o.visited ? '<span class="warnc">visited, not confirmed</span>' : `<span class="red">not visited</span>${o.skipReason ? `<div class="muted">Skipped: ${esc(o.skipReason)}</div>` : ''}`}</td></tr>`).join('')}</table></div>
    <h3>Visits</h3><div class="card scroll"><table><tr><th>Date</th><th>Outlet</th><th>Owner confirmed</th><th class="n">Checklist</th><th>Outcome</th><th class="n">Min</th></tr>
    ${d.visits.map(v => `<tr><td>${esc(v.date)}</td><td>${esc(v.outlet)}<div class="muted">${v.planned ? 'planned' : 'unplanned'}</div></td><td>${v.status === 'verified' ? '<span class="ok">Yes</span>' : `<span class="warnc">No</span><div class="muted">${esc(v.reason || '')}</div>`}</td>
    <td class="n">${v.yes}/5</td><td class="small">${v.order ? v.order + ' units ' : ''}${v.collected ? inr(v.collected) + ' ' : ''}${v.productive ? '' : '<span class="muted">none</span>'}</td><td class="n">${v.dur ?? ''}</td></tr>`).join('')}</table></div>`,
    { title: s.name, sub: s.territory + ' · manager view', back: '#/boss' });
}
async function legacy() {
  const d = await api('/boss/legacy'), pct = (n, t = d.total) => (100 * n / t).toFixed(0) + '%';
  const names = { f_duplicate: 'Repeat entry: same BDM, outlet and day', f_territory: 'Outlet outside the BDM\'s territory', f_odd_hour: 'Check-in before 8am or after 7pm', f_sunday: 'Visit on a Sunday',
    f_overload: 'Visits on days with more than 12 logged', f_closed_long: '"Shop closed" but 15+ minutes logged', f_missing: 'Time, duration or purpose missing' };
  const S_ = ['active', 'declining', 'lapsed_recent', 'lapsed_old', 'never'], oc = Object.values(d.outletsByState).reduce((a, b) => a + b, 0);
  view(`${bnav('lg')}<div class="banner">This is the old visit log (1 May to 31 Jul 2026), read against billing. None of its ${d.total} visits has any proof the visit took place.</div>
    <div class="kpis"><div class="kpi"><b>${pct(d.flaggedAny)}</b><span>of visits have at least one red flag</span></div><div class="kpi"><b>${d.correlation}</b><span>correlation between visits and billing (0 means no link)</span></div>
    <div class="kpi"><b>${d.topTenPct.visitShare}%</b><span>of visits go to the top 10% of outlets by billing (they would get far more if it followed value)</span></div><div class="kpi"><b>0</b><span>visits with proof</span></div></div>
    <h3>Where the visits went</h3><div class="card scroll"><table><tr><th>Outlet status (from billing)</th><th class="n">Outlets</th><th class="n">Share of outlets</th><th class="n">Share of visits</th></tr>
    ${S_.map(s => `<tr><td>${esc(stateLbl[s])}</td><td class="n">${d.outletsByState[s] || 0}</td><td class="n">${pct(d.outletsByState[s] || 0, oc)}</td><td class="n"><b>${pct(d.visitsByState[s] || 0)}</b></td></tr>`).join('')}</table>
    <p class="muted small">Visit shares almost equal outlet shares. The time is spread evenly instead of following where the business is slipping. About ${pct(d.visitsByState.never || 0)} of visits went to outlets that bought nothing in six months.</p></div>
    <h3>Red flags in the old log</h3><div class="card scroll"><table>${Object.entries(d.flags).map(([k, n]) => `<tr><td>${esc(names[k])}</td><td class="n"><b>${n}</b></td><td class="n">${pct(n)}</td></tr>`).join('')}</table></div>
    <h3>By BDM</h3><div class="card scroll"><table><tr><th>BDM</th><th class="n">Visits</th><th class="n">With a flag</th><th class="n">Outside territory</th><th class="n">Overload visits</th></tr>
    ${d.perBdm.map(b => `<tr><td>${esc(b.name)}</td><td class="n">${b.visits}</td><td class="n">${b.flaggedPct}%</td><td class="n">${b.outside}</td><td class="n">${b.overload}</td></tr>`).join('')}</table></div>`, { title: 'Old visit log audit', sub: 'Why the log cannot be trusted', back: '#/boss' });
}

// ---------------- router ----------------
async function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/'), p = h[0] || '';
  try {
    if (!S.user) return login();
    if (S.user === 'BOSS') { if (p === 'boss' && h[1] === 'legacy') return legacy(); if (p === 'boss' && h[1] === 'bdm') return bossBdm(h[2]); return boss(); }
    if (p === 'outlets') return outlets(); if (p === 'mine') return mine(); if (p === 'brief') return brief(h[1]); if (p === 'visit') return visit(h[1]);
    return plan();
  } catch (e) { toast(e.message); }
}
window.addEventListener('hashchange', route); route();
