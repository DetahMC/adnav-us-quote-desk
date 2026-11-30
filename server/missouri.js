// Missouri Department of Revenue rate and boundary databases (section 144.637 RSMo), published
// each quarter: every address range with its jurisdiction code, and each code's total sales and
// use tax rate. Advanced Navigation Corp. ships from Alabama, so Missouri's use tax applies
// (vendor's use tax collected by a remote seller): the use rate is the one charged.
// tools/tax-tables/mo_address.py builds server/data/mo-address.json.gz.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'mo-address.json.gz');
let DATA = null;
const data = () => (DATA ||= JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8')));
export const MO_SOURCE = 'Missouri Department of Revenue rate and boundary databases';
export const MO_LOOKUP = 'https://dor.mo.gov/taxation/business/tax-types/sales-use/rate-map.html';
const streetKey = (s) => String(s || '').toUpperCase().replace(/[.#]/g, ' ').replace(/\s+/g, ' ').trim();

function one(line, zip) {
  const d = data();
  const m = /^(\d+)\s+(.+)$/.exec(String(line || '').split(',')[0].trim());
  if (!m) return { none: 'the address has no house number' };
  const num = Number(m[1]); const street = streetKey(m[2]);
  const z = d.zips[String(zip).slice(0, 5)];
  if (!z) return { none: `the state file has no addresses in ZIP ${zip}` };
  const side = num % 2 ? 'O' : 'E';
  const hits = new Set();
  for (const k of [`${street}|${side}`, `${street}|B`]) for (const [lo, hi, c] of z[k] || []) if (lo <= num && num <= hi) hits.add(c);
  if (!hits.size) {
    const u = d.uniform[String(zip).slice(0, 5)];
    if (u == null) return { none: `${num} ${street} is not in the state file for ZIP ${zip}` };
    hits.add(u); // every address in this ZIP is in the same tax area
  }
  const codes = [...hits].map((i) => d.codes[i]);
  const uses = [...new Set(codes.map((c) => d.rates[c][1]))];
  if (uses.length > 1) return { ambiguous: `the state file puts this address in more than one tax area (${codes.join(', ')}), with use tax rates of ${uses.map((u) => `${(u * 100).toFixed(3)}%`).join(' and ')}`, rates: uses };
  const [sales, use] = d.rates[codes[0]];
  return { rate: use, salesRate: sales, code: codes[0], file: d.source };
}
/** matched: Census-matched address line; typed: the street as entered (tried if the Census spelling is not in the file). */
export function missouriRate(matched, zip, typed) {
  const a = one(matched, zip);
  if (a.none && typed && streetKey(typed) !== streetKey(String(matched || '').split(',')[0])) { const b = one(typed, zip); if (!b.none) return b; }
  return a;
}
