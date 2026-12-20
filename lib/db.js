import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsv } from './csv.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DB_PATH = process.env.DB_PATH || join(ROOT, 'db', 'app.db');
const CLEAN = join(ROOT, 'data', 'clean');

const SCHEMA = `
CREATE TABLE bdms(bdm_code TEXT PRIMARY KEY, name TEXT, territory TEXT, phone TEXT, joined TEXT);
CREATE TABLE outlets(outlet_code TEXT PRIMARY KEY, name TEXT, type TEXT, owner TEXT, phone TEXT, onboarded TEXT,
  lat REAL, lon REAL, status TEXT, credit_days INTEGER, town TEXT, merged_from TEXT);
CREATE TABLE billing_monthly(outlet_code TEXT, month TEXT, units INTEGER, value INTEGER, PRIMARY KEY(outlet_code, month));
CREATE TABLE visits_history(visit_id TEXT PRIMARY KEY, bdm_code TEXT, outlet_code TEXT, check_in TEXT, duration REAL,
  remarks TEXT, date TEXT, purpose TEXT, town TEXT, f_duplicate INT, f_territory INT, f_odd_hour INT, f_sunday INT,
  f_overload INT, f_multi_town INT, f_closed_long INT, f_missing INT);
CREATE TABLE visits(id INTEGER PRIMARY KEY AUTOINCREMENT, bdm_code TEXT, outlet_code TEXT, visit_date TEXT,
  started_at TEXT, completed_at TEXT, status TEXT, planned INT DEFAULT 1, source TEXT DEFAULT 'app',
  start_lat REAL, start_lon REAL, dist_m REAL, checklist_json TEXT, yes_count INT DEFAULT 0,
  order_units INT DEFAULT 0, collected_amount INT DEFAULT 0, followup_date TEXT, note TEXT,
  owner_code TEXT, code_expires TEXT, code_attempts INT DEFAULT 0, unverified_reason TEXT,
  productive INT DEFAULT 0, duration_min REAL);
CREATE TABLE plan_skips(id INTEGER PRIMARY KEY AUTOINCREMENT, bdm_code TEXT, week_start TEXT, outlet_code TEXT, reason TEXT, created_at TEXT);
CREATE INDEX ix_out_town ON outlets(town);
CREATE INDEX ix_vh_out ON visits_history(outlet_code);
CREATE INDEX ix_vh_bdm ON visits_history(bdm_code, date);
CREATE INDEX ix_v_bdm ON visits(bdm_code, visit_date);
CREATE INDEX ix_v_out ON visits(outlet_code);
`;

function load(db, table, file, cols, conv = {}) {
  const rows = readCsv(join(CLEAN, file));
  const st = db.prepare(`INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
  db.exec('BEGIN');
  for (const r of rows) st.run(...cols.map(c => { const v = (conv[c] ? conv[c](r[c]) : r[c]); return v === undefined ? null : v; }));
  db.exec('COMMIT');
  return rows.length;
}
const num = x => x == null ? null : Number(x);
const bool = x => x === 'True' ? 1 : 0;

export function seed(db) {
  db.exec(SCHEMA);
  const n = {};
  n.bdms = load(db, 'bdms', 'bdms.csv', ['bdm_code', 'name', 'territory', 'phone', 'joined']);
  n.outlets = load(db, 'outlets', 'outlets.csv',
    ['outlet_code', 'name', 'type', 'owner', 'phone', 'onboarded', 'lat', 'lon', 'status', 'credit_days', 'town', 'merged_from'],
    { lat: num, lon: num, credit_days: x => x == null ? null : Math.round(Number(x)) });
  n.billing = load(db, 'billing_monthly', 'billing.csv', ['outlet_code', 'month', 'units', 'value'], { units: num, value: num });
  const f = ['f_duplicate', 'f_territory', 'f_odd_hour', 'f_sunday', 'f_overload', 'f_multi_town', 'f_closed_long', 'f_missing'];
  n.visits_history = load(db, 'visits_history', 'visits.csv',
    ['visit_id', 'bdm_code', 'outlet_code', 'check_in', 'duration', 'remarks', 'date', 'purpose', 'town', ...f],
    { duration: num, ...Object.fromEntries(f.map(k => [k, bool])) });
  return n;
}

export function openDb({ force = false } = {}) {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  if (force && existsSync(DB_PATH)) rmSync(DB_PATH);
  const fresh = !existsSync(DB_PATH);
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF;');
  if (fresh) { console.log('First run: loading cleaned data ->', DB_PATH); console.log(seed(db)); }
  return { db, fresh };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { openDb({ force: true }); console.log('done'); }
