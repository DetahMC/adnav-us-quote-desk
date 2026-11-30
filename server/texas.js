// Texas Comptroller's own address files (Sales Tax Rate Locator data, updated each quarter).
// One file per county lists every street address range with the taxing authorities (TAIDs) that
// cover it: county, city, transit authorities, special purpose districts. A second file gives each
// TAID's rate. Files come from the Comptroller's SIFT service with the free key in
// TX_COMPTROLLER_API_KEY (server environment only). Downloaded when a quote first needs a county,
// kept for the quarter in the server's temporary folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lines, parseStreet } from './sst.js';

const API = 'https://api.comptroller.texas.gov/sift/v1/sift/public/get-link?file-path=';
const DIR = path.join(os.tmpdir(), 'quote-desk', 'tx');
export const TX_SOURCE = 'Texas Comptroller address and rate files (Sales Tax Rate Locator)';
const STATE_RATE = 0.0625;

const quarter = (date) => { const [y, m] = String(date).split('-').map(Number); return `${y}Q${Math.floor((m - 1) / 3) + 1}`; };
const pending = new Map();
async function fetchFile(name) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  if (fs.existsSync(file)) return file;
  if (pending.has(file)) return pending.get(file);
  const key = process.env.TX_COMPTROLLER_API_KEY;
  if (!key) throw new Error('the Texas Comptroller key is not set on the server');
  const p = (async () => {
    const r = await fetch(API + encodeURIComponent('sift/gisss/' + name), { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`the Texas file ${name} answered ${r.status}`);
    const tmp = file + '.part';
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    fs.renameSync(tmp, file);
    return file;
  })().finally(() => pending.delete(file));
  pending.set(file, p); return p;
}

function csvRow(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out.map((s) => s.trim());
}

const rateCache = new Map(); // quarter -> Map(TAID -> {name, rate})
async function taidRates(q) {
  if (rateCache.has(q)) return rateCache.get(q);
  const map = new Map(); let head = true;
  for await (const line of lines(await fetchFile(`tax_jurisdiction_rates-${q}.csv`))) {
    if (head) { head = false; continue; }
    const [name, taid, rate] = csvRow(line); if (taid) map.set(taid, { name, rate: Number(rate) });
  }
  rateCache.set(q, map); return map;
}

const zipCache = new Map(); // quarter|county|zip -> rows
async function rows(q, county, zip) {
  const k = `${q}|${county}|${zip}`; if (zipCache.has(k)) return zipCache.get(k);
  const out = []; let cols = null;
  for await (const line of lines(await fetchFile(`TX-County-FIPS-${county}-${q}.zip`))) {
    if (!cols) { cols = csvRow(line); continue; }
    if (!line.includes(zip)) continue;
    const c = csvRow(line); const r = Object.fromEntries(cols.map((h, i) => [h, c[i] || '']));
    if (r.Zip === zip) out.push(r);
  }
  if (zipCache.size > 200) zipCache.clear();
  zipCache.set(k, out); return out;
}

const TAIDS = ['County TAID', 'City TAID', 'Transit Authority 1 TAID 1', 'Transit Authority 2 TAID 2', 'Special Purpose District 1 TAID 1', 'Special Purpose District 2 TAID 2', 'Special Purpose District 3 TAID 3', 'Special Purpose District 4 TAID 4', 'Unique Authority TAID'];
const KIND = { 'County TAID': 'county', 'City TAID': 'city' };
const num = (s) => { const m = /^\d+/.exec(String(s || '')); return m ? Number(m[0]) : null; };

/** street: the Census-matched street line. Returns {rate, parts, how, file} | {ambiguous} | {none}. */
export async function texasRate({ street, zip, countyFips, date, suffixes }) {
  const q = quarter(date);
  const county = String(countyFips || '').slice(2);
  if (!/^\d{3}$/.test(county)) return { none: 'no Texas county for this address' };
  const want = parseStreet(street, suffixes);
  if (want.num == null) return { none: 'the street address has no house number' };
  const all = await rows(q, county, zip);
  const same = all.filter((r) => {
    const s = parseStreet(`1 ${r['Pre Dir']} ${r.Street} ${r.Suffix} ${r['Post Dir']}`, suffixes);
    if (s.name !== want.name) return false;
    if (s.pre !== want.pre || s.post !== want.post) return false;
    return !(s.suf && want.suf && s.suf !== want.suf);
  });
  const parity = want.num % 2 ? 'O' : 'E';
  // The Comptroller's file lists some ranges high-to-low (e.g. Military Plz 114 to 2).
  const inRange = (r) => { const a = num(r.From); const b = num(r.To); return a != null && b != null && Math.min(a, b) <= want.num && want.num <= Math.max(a, b) && (!r['Even-Odd'] || r['Even-Odd'] === parity || r['Even-Odd'] === 'B'); };
  const ranges = same.filter((r) => r['Rec Type'] === 'R' && inRange(r));
  const points = same.filter((r) => r['Rec Type'] === 'A' && num(r.From) === want.num);
  const sig = (r) => TAIDS.map((t) => r[t] || '').join('|');
  const sets = new Set([...ranges, ...points].map(sig));
  const file = `TX-County-FIPS-${county}-${q}`;
  if (!ranges.length && !points.length) return { none: `the Texas address file (${file}) has no range for this street number`, file };
  if (sets.size > 1) return { ambiguous: `the Texas address file (${file}) lists more than one set of local taxes for this address`, file };
  const r = ranges[0] || points[0];
  const rates = await taidRates(q);
  const parts = [{ kind: 'state', name: 'Texas', rate: STATE_RATE }];
  for (const t of TAIDS) {
    const id = r[t]; if (!id) continue;
    const j = rates.get(id);
    if (!j) return { ambiguous: `the Texas rate file has no rate for taxing authority ${id}`, file };
    if (j.rate > 0) parts.push({ kind: KIND[t] || 'district', name: j.name.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()), rate: j.rate });
  }
  const rate = Math.round(parts.reduce((s, p) => s + p.rate, 0) * 1e6) / 1e6;
  if (rate - STATE_RATE > 0.02 + 1e-9) return { ambiguous: `the local taxes add up to more than Texas's 2% limit (${((rate - STATE_RATE) * 100).toFixed(3)}%)`, file };
  return { rate, parts, how: ranges.length ? 'street range' : 'address point', file };
}
