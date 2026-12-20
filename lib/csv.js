// Minimal RFC-4180 CSV reader (handles quotes, commas and newlines inside quotes).
import { readFileSync } from 'node:fs';
export function readCsv(path) {
  const t = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const [h, ...r] = rows;
  return r.filter(x => x.length === h.length).map(x => Object.fromEntries(h.map((k, i) => [k, x[i] === '' ? null : x[i]])));
}
