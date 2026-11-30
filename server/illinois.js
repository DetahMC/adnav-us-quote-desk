// Illinois Department of Revenue "Machine Readable Files - Address Specific": every Illinois
// mailing address with its location code, taxing district and general merchandise rate.
// tools/tax-tables/il_address.py turns the state's 94-million-row file into
// server/data/il-address.json.gz: per ZIP code, one rate when every address shares it,
// otherwise each street's house-number ranges. Loaded the first time an Illinois quote needs it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'il-address.json.gz');
let DATA = null;
function data() { if (!DATA) DATA = JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8')); return DATA; }
export const IL_SOURCE = 'Illinois Department of Revenue address-specific sales tax rate file';

const streetKey = (s) => String(s || '').toUpperCase().replace(/[.#]/g, ' ').replace(/\s+/g, ' ').trim();

/** matched: Census-matched street line ("100 N MAIN ST"). */
export function illinoisRate(matched, zip, typed) {
  const first = one(matched, zip);
  // The Census sometimes drops a direction ("1 E Main St" matched as "1 MAIN ST"): try the street as typed too.
  if (first.none && typed && streetKey(typed) !== streetKey(String(matched || '').split(',')[0])) { const t = one(typed, zip); if (!t.none) return t; }
  return first;
}
function one(matched, zip) {
  const d = data();
  const m = /^(\d+)\s+(.+)$/.exec(String(matched || '').split(',')[0].trim());
  if (!m) return { none: 'the address has no house number' };
  const num = Number(m[1]); const street = streetKey(m[2]);
  const z = d.zips[String(zip).slice(0, 5)];
  if (z === undefined) return { none: `the state file has no addresses in ZIP ${zip}` };
  const out = (code, how) => {
    if (Array.isArray(code)) {
      const alts = code.map((k) => { const [rate, , dist] = d.codes[k].split('|'); return `${rate}%${dist && dist !== 'R00' ? ` (district ${dist})` : ''}`; });
      return { ambiguous: `the state file lists this address more than once, at different rates: ${alts.join(' and ')}. Check it with the Illinois Tax Rate Finder on MyTax Illinois`, rates: code.map((k) => Number(d.codes[k].split('|')[0]) / 100) };
    }
    const [rate, loc, dist] = d.codes[code].split('|');
    return { rate: Math.round(Number(rate) * 1e4) / 1e6, loc, district: dist, how, file: d.source };
  };
  if (typeof z === 'number') return out(z, 'ZIP code (one rate for every address in it)');
  // The state file spells out SAINT and MOUNT; the Census often abbreviates them (ST, MT) before the name.
  const side = num % 2 ? 'O' : 'E';
  const spelled = street.replace(/(^|\s)ST\s(?=\S+\s)/g, '$1SAINT ').replace(/(^|\s)MT\s(?=\S+\s)/g, '$1MOUNT ');
  const ranges = z[`${street}|${side}`] || z[`${spelled}|${side}`];
  if (!ranges) return { none: `the state file has no ${street} in ZIP ${zip}` };
  const i = ranges.findIndex(([lo, hi]) => lo <= num && num <= hi);
  if (i >= 0) return out(ranges[i][2], ranges[i][0] === ranges[i][1] ? 'the exact address' : 'house numbers on the street');
  return { none: `${num} ${street} is not in the state file (it lists every Illinois mailing address)` };
}
