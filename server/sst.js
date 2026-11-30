// Streamlined Sales Tax (SST) official rate and boundary files.
// Each SST member state publishes, free, every street address range in the state with the
// county, city and special taxing districts that cover it, plus the rate of each. Sellers who
// use these state-certified files are relieved of liability for errors in them (SSUTA 305, 306).
// Files: https://www.streamlinedsalestax.org/ratesandboundry/ (Boundary/ and Rates/).
// Nothing is stored in the repository: the current file for a state is downloaded when a quote
// first needs it, kept for a day, and only the rows for that ZIP code are read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';

const BASE = 'https://www.streamlinedsalestax.org/ratesandboundry/';
const DIR = path.join(os.tmpdir(), 'quote-desk', 'sst');
const DAY = 24 * 3600 * 1000;
// Members with local taxes. (IN, KY, MI, NJ, RI are members too, but have one statewide rate.)
export const SST_LOCAL = new Set(['AR', 'GA', 'IA', 'KS', 'MN', 'NE', 'NV', 'NC', 'ND', 'OH', 'OK', 'SD', 'TN', 'UT', 'VT', 'WA', 'WV', 'WI', 'WY']);
export const SOURCE = 'Streamlined Sales Tax state rate and boundary files (streamlinedsalestax.org)';

let listing = null;
async function files() {
  if (listing && Date.now() - listing.at < DAY) return listing;
  const out = { at: Date.now(), Boundary: {}, Rates: {} };
  for (const kind of ['Boundary', 'Rates']) {
    const r = await fetch(BASE + kind + '/', { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`SST ${kind} list answered ${r.status}`);
    const html = await r.text();
    for (const [, f] of html.matchAll(/HREF="\/ratesandboundry\/[A-Za-z]+\/([A-Z]{2}[BR]\d{4}Q\d[A-Za-z]{3}\d+\.(?:zip|csv))"/gi)) {
      const st = f.slice(0, 2); const key = f.slice(3, 9); // YYYYQn
      if (!out[kind][st] || out[kind][st].key < key) out[kind][st] = { name: f, key };
    }
  }
  listing = out; return out;
}

const pending = new Map();
async function download(kind, name) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  try { if (Date.now() - fs.statSync(file).mtimeMs < 30 * DAY) return file; } catch {}
  if (pending.has(file)) return pending.get(file);
  const p = (async () => {
    const r = await fetch(BASE + kind + '/' + name, { signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`SST file ${name} answered ${r.status}`);
    const tmp = file + '.part';
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    fs.renameSync(tmp, file);
    return file;
  })().finally(() => pending.delete(file));
  pending.set(file, p); return p;
}

// Lines of a .csv, or of the first file inside a .zip (read straight from the zip, no unzip tool).
export function lines(file) {
  if (!/\.zip$/i.test(file)) return readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size;
  const tail = Buffer.alloc(Math.min(size, 66000)); fs.readSync(fd, tail, 0, tail.length, size - tail.length);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip file');
  const cdOff = tail.readUInt32LE(eocd + 16);
  const cd = Buffer.alloc(46); fs.readSync(fd, cd, 0, 46, cdOff);
  const method = cd.readUInt16LE(10); const csize = cd.readUInt32LE(20); const local = cd.readUInt32LE(42);
  const lh = Buffer.alloc(30); fs.readSync(fd, lh, 0, 30, local);
  const start = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  fs.closeSync(fd);
  let input = fs.createReadStream(file, { start, end: start + csize - 1 });
  if (method === 8) input = input.pipe(zlib.createInflateRaw());
  else if (method !== 0) throw new Error('unsupported zip method ' + method);
  return readline.createInterface({ input, crlfDelay: Infinity });
}

const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
const WORD = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', BOULEVARD: 'BLVD', LANE: 'LN', COURT: 'CT', PLACE: 'PL', PARKWAY: 'PKWY', HIGHWAY: 'HWY', CIRCLE: 'CIR', TERRACE: 'TER', TRAIL: 'TRL', SQUARE: 'SQ', EXPRESSWAY: 'EXPY', FREEWAY: 'FWY' };
const up = (s) => String(s || '').toUpperCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map((w) => WORD[w] || w);
// "455 N MAIN ST" -> {num: 455, pre: 'N', name: 'MAIN', suf: 'ST', post: ''}
export function parseStreet(line, suffixes) {
  const w = up(String(line || '').split(',')[0]);
  const num = /^\d+$/.test(w[0] || '') ? Number(w.shift()) : null;
  const pre = w.length > 1 && DIRS.has(w[0]) ? w.shift() : '';
  const post = w.length > 1 && DIRS.has(w[w.length - 1]) ? w.pop() : '';
  const suf = w.length > 1 && suffixes.has(w[w.length - 1]) ? w.pop() : '';
  return { num, pre, name: w.join(''), suf, post };
}

const norm = (x) => (/^\d+$/.test(String(x).trim()) ? String(Number(x)) : String(x).trim());
const rateCache = new Map();
async function rates(state) {
  const l = await files(); const f = l.Rates[state];
  if (!f) throw new Error(`no SST rate file for ${state}`);
  if (rateCache.get(state)?.name === f.name) return rateCache.get(state).map;
  const map = new Map();
  for await (const line of lines(await download('Rates', f.name))) {
    const c = line.split(','); if (c.length < 9) continue;
    const k = `${norm(c[1])}|${norm(c[2])}`; // jurisdiction type | code (files differ on leading zeros)
    if (!map.has(k)) map.set(k, []);
    map.get(k).push({ rate: Number(c[4]), from: c[7], to: c[8] }); // general interstate rate
  }
  rateCache.set(state, { name: f.name, map }); return map;
}

const zipCache = new Map(); // state|zip -> address rows
async function rows(state, zip) {
  const l = await files(); const f = l.Boundary[state];
  if (!f) throw new Error(`no SST boundary file for ${state}`);
  const key = `${f.name}|${zip}`;
  if (zipCache.has(key)) return zipCache.get(key);
  // A = a street address range; 4 = a ZIP+4 range; Z = a range of 5-digit ZIP codes.
  // Some states (MN, UT) publish only ZIP+4 and ZIP ranges, no street ranges.
  const out = []; const needle = `,${zip},`;
  const specialsOf = (c) => { const x = []; for (let i = 29; i + 2 < c.length; i += 3) if (c[i + 1]) x.push({ code: c[i + 1], type: c[i + 2] }); return x; };
  for await (const line of lines(await download('Boundary', f.name))) {
    const t = line[0];
    if (t === 'A') {
      if (!line.includes(needle)) continue;
      const c = line.split(',');
      if (c[15] !== zip) continue;
      out.push({ kind: 'A', from: c[1], to: c[2], low: Number(c[3]), high: Number(c[4]), side: c[5], pre: c[6], name: c[7].replace(/\s/g, ''), suf: c[8], post: c[9], city: c[14], county: c[24], place: c[25], specials: specialsOf(c) });
    } else if (t === '4' || t === 'Z' || t === 'z') {
      const c = line.split(',');
      if (!(c[17] <= zip && zip <= c[19])) continue;
      out.push({ kind: t === '4' ? '4' : 'Z', from: c[1], to: c[2], county: c[24], place: c[25], specials: specialsOf(c) });
    }
  }
  if (zipCache.size > 500) zipCache.clear();
  zipCache.set(key, out); return out;
}

const ymd = (d) => String(d).replace(/-/g, '');
const live = (r, d) => r.from <= d && d <= r.to;
function rateOf(map, type, code, d) {
  const list = map.get(`${norm(type)}|${norm(code)}`) || [];
  const hit = list.find((x) => live(x, d));
  return hit ? hit.rate : null;
}

/**
 * street: the Census-matched street line; zip: 5 digits; date: YYYY-MM-DD.
 * Returns {rate, parts, records} when every address range covering the house number names the
 * same jurisdictions; {ambiguous} when they differ; {none} when the street is not in the file.
 */
export async function sstRate({ state, street, zip, date, county, place, countyFips, placeFips, suffixes, stateRate }) {
  const d = ymd(date);
  const s = parseStreet(street, suffixes);
  if (s.num == null) return { none: 'no house number' };
  const all = (await rows(state, zip)).filter((r) => live(r, d));
  const sig = (r) => [r.county, r.place, ...r.specials.map((x) => x.type + x.code).sort()].join('|');
  let how = 'street address range';
  let hits = all.filter((r) => r.kind === 'A' && r.name === s.name && r.low <= s.num && s.num <= r.high
    && (r.side === 'B' || !r.side || (r.side === 'O') === (s.num % 2 === 1))
    && (!r.pre || !s.pre || r.pre === s.pre) && (!r.suf || !s.suf || r.suf === s.suf) && (!r.post || !s.post || r.post === s.post));
  if (!hits.length || new Set(hits.map(sig)).size > 1) {
    // No single street range: take every record in this ZIP that lies in the county and city
    // the Census Bureau places the address in. If they all name the same local taxes, that is
    // the answer; if they differ (a special district splits the area), it is not confirmed.
    const cf = String(countyFips || '').slice(-3); const pf = String(placeFips || '');
    if (!cf) return { none: `${street} is not in the state's address file for ZIP ${zip}` };
    // Most specific records first: street and ZIP+4 ranges, then whole-ZIP records.
    const area = (list) => {
      const usesPlace = list.some((r) => r.place); // e.g. Nevada and Wyoming tax by county only
      return list.filter((r) => (!r.county || norm(r.county) === norm(cf)) && (!usesPlace || norm(r.place || '') === norm(pf)));
    };
    // Street ranges are listed address by address, so a street not among them is covered by the
    // ZIP+4 records (or, failing those, the whole-ZIP records), never by another street's range.
    let inArea = area(all.filter((r) => r.kind === '4'));
    if (!inArea.length && !all.some((r) => r.kind === '4')) inArea = area(all.filter((r) => r.kind === 'Z'));
    if (!inArea.length) return { none: `the state's file has no record for ZIP ${zip} in this county and city` };
    hits = inArea; how = 'ZIP code, county and city';
  }
  const sigs = [...new Set(hits.map(sig))];
  if (sigs.length > 1) return { ambiguous: `the state's file splits this part of ZIP ${zip} between ${sigs.length} sets of local taxes, so the full ZIP+4 decides` };
  const r = hits[0]; const map = await rates(state);
  const fips = { AR: '05', GA: '13', IA: '19', KS: '20', MN: '27', NE: '31', NV: '32', NC: '37', ND: '38', OH: '39', OK: '40', SD: '46', TN: '47', UT: '49', VT: '50', WA: '53', WV: '54', WI: '55', WY: '56' }[state];
  const parts = []; const missing = [];
  const add = (kind, name, type, code) => { const v = rateOf(map, type, code, d); if (v == null) missing.push(`${kind} ${code}`); else parts.push({ kind, name, rate: v }); };
  // Vermont's rate file lists only local taxes; the state rate then comes from statute.
  if (rateOf(map, '45', fips, d) == null && typeof stateRate === 'number') parts.push({ kind: 'state', name: state, rate: stateRate });
  else add('state', state, '45', fips);
  if (r.county) add('county', county || `county ${r.county}`, '00', r.county);
  if (r.place) add('city', place || `city ${r.place}`, '01', r.place);
  for (const x of r.specials) add('district', `district ${x.code}`, x.type, x.code);
  if (missing.length) return { ambiguous: `the rate file has no current rate for ${missing.join(', ')}` };
  const rate = Math.round(parts.reduce((a, p) => a + p.rate, 0) * 1e6) / 1e6;
  return { rate, how, parts: parts.filter((p) => p.rate > 0 || p.kind === 'state'), records: hits.length, file: (await files()).Boundary[state].name };
}
