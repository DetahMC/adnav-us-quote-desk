// Automatic sales and use tax rate for a US ship-to address.
//
// Only the street, city, state and ZIP are sent to outside services, never the
// customer's name or any price. Sources are tried in this order and the first
// address-level answer wins:
//   1. State rules that need no lookup (no sales tax; one rate statewide).
//   2. The state's own official lookup (California CDTFA, Washington DOR).
//   3. US Census geocoder: checks the address, corrects the ZIP and finds the
//      county, so the county tables (PA, FL, New York City) can be applied.
//   4. OpenTaxRate (free public address-level rate service).
//   5. Streamlined Sales Tax official ZIP tables (24 member states).
//   6. The state's base rate only, reported as "not resolved", never as final.
// The answer says how precise it is, so the app never presents a guess as a
// confirmed rate.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SST = JSON.parse(fs.readFileSync(path.join(DIR, 'data/sst-data.json'), 'utf8'));
const NY718 = JSON.parse(fs.readFileSync(path.join(DIR, 'data/ny-pub718.json'), 'utf8'));

const CHECKED = '2026-11-29';
// Statewide general rates (state portion), as published by each state revenue department.
export const STATE_RATES = {
  AL: 0.04, AK: 0, AZ: 0.056, AR: 0.065, CA: 0.0725, CO: 0.029, CT: 0.0635, DE: 0, DC: 0.06, FL: 0.06,
  GA: 0.04, HI: 0.04, ID: 0.06, IL: 0.0625, IN: 0.07, IA: 0.06, KS: 0.065, KY: 0.06, LA: 0.05, ME: 0.055,
  MD: 0.06, MA: 0.0625, MI: 0.06, MN: 0.06875, MS: 0.07, MO: 0.04225, MT: 0, NE: 0.055, NV: 0.0685, NH: 0,
  NJ: 0.06625, NM: 0.04875, NY: 0.04, NC: 0.0475, ND: 0.05, OH: 0.0575, OK: 0.045, OR: 0, PA: 0.06, RI: 0.07,
  SC: 0.06, SD: 0.042, TN: 0.07, TX: 0.0625, UT: 0.0485, VT: 0.06, VA: 0.043, WA: 0.065, WV: 0.06, WI: 0.05, WY: 0.04,
};
const NO_SALES_TAX = { DE: 'Delaware', NH: 'New Hampshire', OR: 'Oregon', MT: 'Montana' };
// One rate everywhere in the state (no local sales taxes on general goods).
const FLAT = { CT: 'Connecticut', DC: 'District of Columbia', IN: 'Indiana', KY: 'Kentucky', MA: 'Massachusetts', MD: 'Maryland', ME: 'Maine', MI: 'Michigan', NJ: 'New Jersey', RI: 'Rhode Island' };
const STATE_FIPS = { AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11', FL: '12', GA: '13', HI: '15', ID: '16', IL: '17', IN: '18', IA: '19', KS: '20', KY: '21', LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29', MT: '30', NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39', OK: '40', OR: '41', PA: '42', RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49', VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56' };
// Florida DR-15DSS (2026): discretionary sales surtax by county FIPS.
const FL_SURTAX = { '12001': 0.015, '12003': 0.01, '12005': 0.01, '12007': 0.01, '12009': 0.01, '12011': 0.01, '12013': 0.015, '12015': 0.01, '12017': 0, '12019': 0.015, '12021': 0, '12023': 0.015, '12027': 0.015, '12029': 0.01, '12031': 0.015, '12033': 0.015, '12035': 0.01, '12037': 0.015, '12039': 0.015, '12041': 0.01, '12043': 0.01, '12045': 0.01, '12047': 0.02, '12049': 0.01, '12051': 0.015, '12053': 0.005, '12055': 0.015, '12057': 0.015, '12059': 0.015, '12061': 0.01, '12063': 0.015, '12065': 0.01, '12067': 0.01, '12069': 0.01, '12071': 0.005, '12073': 0.015, '12075': 0.01, '12077': 0.015, '12079': 0.015, '12081': 0.01, '12083': 0.015, '12085': 0.005, '12086': 0.01, '12087': 0.015, '12089': 0.01, '12091': 0.01, '12093': 0.01, '12095': 0.005, '12097': 0.015, '12099': 0.005, '12101': 0.01, '12103': 0.01, '12105': 0.01, '12107': 0.01, '12109': 0.005, '12111': 0.01, '12113': 0.01, '12115': 0.01, '12117': 0.01, '12119': 0.01, '12121': 0.01, '12123': 0.01, '12125': 0.01, '12127': 0.005, '12129': 0.015, '12131': 0.01, '12133': 0.015 };
const NYC_COUNTIES = new Set(['36005', '36047', '36061', '36081', '36085']);
const SRC = {
  CA: 'California CDTFA address lookup, services.maps.cdtfa.ca.gov',
  WA: 'Washington DOR address lookup, webgis.dor.wa.gov',
  census: 'US Census Bureau geocoder',
  otr: 'OpenTaxRate address lookup, opentaxrate.com',
  sst: `Streamlined Sales Tax official ZIP tables, ${SST.version}`,
  PA: 'Pennsylvania Department of Revenue local sales tax (Allegheny 1%, Philadelphia 2%)',
  FL: 'Florida DOR DR-15DSS discretionary surtax table, 2026',
  NYC: 'NYC Department of Finance: New York City 8.875%',
  MS: 'Mississippi DOR: 7% state rate; Jackson adds its 1% special infrastructure tax',
  NY: `New York Publication 718 rate table, effective ${NY718.effective}`,
};

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const cache = new Map(); // address key -> {at, value}
const TTL = 7 * 24 * 3600e3; // local rates change at most once a quarter
let otrPausedUntil = 0;

async function get(url, { timeout = 12000, text = false, headers = {} } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'quote-desk/1.0', Accept: text ? '*/*' : 'application/json', ...headers } });
    const body = text ? await r.text() : await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, body, headers: r.headers };
  } finally { clearTimeout(t); }
}

export function cleanAddress(a) {
  const street = (Array.isArray(a.street) ? a.street : [a.street || a.line1 || '']).map((s) => String(s || '').trim()).filter(Boolean);
  // The delivery line is the one that starts with a house number; attention
  // lines, building names and suite lines are left out of lookups.
  const line1 = street.find((s) => /^\d+[A-Za-z]?\s/.test(s)) || street[street.length - 1] || '';
  return { line1, city: String(a.city || '').trim(), state: String(a.state || '').trim().toUpperCase(), zip: String(a.zip || '').trim() };
}

// How the state treats a separately stated FedEx delivery charge on taxable goods.
function deliveryRule(b) {
  const d = b?.taxability?.['delivery.taxable_goods.carrier'];
  if (!d || !d.treatment) return null;
  const rule = d.taxes?.[0]?.rule || {};
  let treatment = d.treatment;
  if (treatment === 'conditional') {
    // We ship by common carrier (FedEx), state the charge separately and bill FedEx's actual charge.
    const c = (rule.conditions || []).find((x) => /common carrier|contract carrier|separately stated/i.test(x.when || ''));
    treatment = c ? c.treatment : 'conditional';
  }
  return { taxable: treatment === 'taxable' ? true : treatment === 'exempt' ? false : null, treatment, summary: rule.summary || '', citation: rule.citations?.[0]?.title || '' };
}

// New York outside NYC: county rate, or the city's own rate where Publication 718 lists one.
function newYork(geo) {
  const county = (geo.county || '').replace(/ County$/i, '').toUpperCase();
  const city = (geo.place || '').replace(/ city$/i, '').toUpperCase();
  const c = NY718.cities[city] && city ? { ...NY718.cities[city], name: titleCase(city) + ' (city)' } : NY718.counties[county] ? { ...NY718.counties[county], name: geo.county } : null;
  if (!c) return null;
  const mctd = c.mctd ? 0.00375 : 0;
  const parts = [{ kind: 'state', name: 'New York', rate: 0.04 }, { kind: NY718.cities[city] ? 'city' : 'county', name: c.name, rate: r6(c.rate - 0.04 - mctd) }];
  if (mctd) parts.push({ kind: 'district', name: 'Metropolitan Commuter Transportation District', rate: mctd });
  return { rate: c.rate, precision: 'address', jurisdiction: `${c.name}, New York`, parts, source: SRC.NY };
}

async function census(addr) {
  const qs = new URLSearchParams({ street: addr.line1, city: addr.city, state: addr.state, zip: addr.zip.slice(0, 5), benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties,Incorporated Places', format: 'json' });
  let r = await get('https://geocoding.geo.census.gov/geocoder/geographies/address?' + qs);
  let m = r.body?.result?.addressMatches;
  if (r.ok && (!m || !m.length) && addr.zip) { // a wrong ZIP is the most common error: retry without it
    qs.delete('zip');
    r = await get('https://geocoding.geo.census.gov/geocoder/geographies/address?' + qs);
    m = r.body?.result?.addressMatches;
  }
  if (!r.ok) return { error: 'Census geocoder unavailable' };
  if (!m || !m.length) return { found: false };
  const row = m[0];
  const county = row.geographies?.Counties?.[0];
  const place = row.geographies?.['Incorporated Places']?.[0];
  return { found: true, unique: m.length === 1, matched: row.matchedAddress, zip: row.addressComponents?.zip, state: row.addressComponents?.state, countyFips: county?.GEOID, county: county?.NAME, place: place?.NAME || '' };
}

async function california(addr) {
  const qs = new URLSearchParams({ address: addr.line1, city: addr.city, zip: addr.zip.slice(0, 5) });
  const r = await get('https://services.maps.cdtfa.ca.gov/api/taxrate/GetRateByAddress?' + qs);
  const row = r.body?.taxRateInfo?.[0]; const geo = r.body?.geocodeInfo || {};
  if (!r.ok || !row || !(row.rate > 0)) return null;
  const exact = geo.confidence === 'High' && r.body.taxRateInfo.length === 1;
  return { rate: row.rate, jurisdiction: `${titleCase(row.jurisdiction)}, ${titleCase(row.county)} County, California`, parts: [{ kind: 'state', name: 'California (state and statewide local)', rate: 0.0725 }, ...(row.rate > 0.0725 ? [{ kind: 'district', name: `${titleCase(row.jurisdiction)} district taxes`, rate: r6(row.rate - 0.0725) }] : [])], precision: exact ? 'address' : 'zip', source: SRC.CA, ref: row.tac, matched: geo.formattedAddress };
}

async function washington(addr) {
  const qs = new URLSearchParams({ output: 'xml', addr: addr.line1, city: addr.city, zip: addr.zip.slice(0, 5) });
  const r = await get('https://webgis.dor.wa.gov/webapi/AddressRates.aspx?' + qs, { text: true });
  if (!r.ok) return null;
  const attr = (tag, name) => (new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`, 'i').exec(r.body) || [])[1];
  const code = attr('response', 'code'); const rate = Number(attr('response', 'rate'));
  if (!['0', '1', '2', '3', '4'].includes(code) || !(rate > 0)) return null;
  const name = attr('rate', 'name') || 'Washington';
  return { rate, jurisdiction: `${titleCase(name)}, Washington (location code ${attr('response', 'loccode')})`, parts: [{ kind: 'state', name: 'Washington', rate: 0.065 }, { kind: 'local', name: titleCase(name), rate: r6(rate - 0.065) }], precision: code === '0' || code === '2' ? 'address' : 'zip', source: SRC.WA, zip: attr('addressline', 'zip') };
}

// OpenTaxRate is free and keyless, so calls go one at a time with a short gap,
// and a "slow down" answer is waited out (up to about 20 seconds) instead of
// falling back to a less exact rate.
let otrChain = Promise.resolve(); let otrLast = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function openTaxRate(addr) {
  const job = otrChain.then(() => openTaxRateNow(addr));
  otrChain = job.catch(() => {});
  return job;
}
async function openTaxRateNow(addr) {
  const qs = new URLSearchParams({ street: addr.line1, city: addr.city, state: addr.state, zip: addr.zip.slice(0, 5), code: 'goods.general,delivery.taxable_goods.carrier' });
  let waited = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (Date.now() < otrPausedUntil) {
      const wait = otrPausedUntil - Date.now();
      if (waited + wait > 25000) return { busy: true, retryAfter: Math.ceil(wait / 1000) };
      await sleep(wait); waited += wait;
    }
    const gap = 700 - (Date.now() - otrLast); if (gap > 0) await sleep(gap);
    otrLast = Date.now();
    let r;
    try { r = await get('https://api.opentaxrate.com/v1/rate?' + qs, { headers: process.env.OPENTAXRATE_KEY ? { 'x-api-key': process.env.OPENTAXRATE_KEY } : {} }); } catch { if (attempt < 1) { await sleep(1500); continue; } return null; }
    if (r.status === 429 || r.status >= 500) {
      const ra = Number(r.headers.get('retry-after')) || (r.status === 429 ? 5 : 2);
      otrPausedUntil = Date.now() + ra * 1000;
      continue;
    }
    const b = r.body;
    if (!r.ok || !b || typeof b.rate !== 'number') return null;
    // zip_area with settled jurisdictions means every part of the ZIP has the same rate.
    const precise = ['street', 'zip4', 'map', 'authority', 'statewide'].includes(b.match) || (b.match === 'zip_area' && b.jurisdictions === 'settled');
    return { rate: b.rate, parts: (b.parts || []).map((p) => ({ kind: p.kind, name: p.name, rate: p.rate })), jurisdiction: [...new Set((b.parts || []).filter((p) => p.kind !== 'state').map((p) => titleCase(p.name)))].join(', ') || stateName(addr.state), precision: precise && b.jurisdictions !== 'ambiguous' ? 'address' : 'zip', source: SRC.otr, alternatives: (b.alternatives || []).map((a) => a.rate), shipping: deliveryRule(b) };
  }
  return { busy: true, retryAfter: Math.max(5, Math.ceil((otrPausedUntil - Date.now()) / 1000)) };
}

function sstZip(addr, date) {
  const st = SST.states[addr.state]; if (!st) return null;
  const j = st.jurisdictions[st.zips[addr.zip.slice(0, 5)]]; if (!j) return null;
  const day = date.replaceAll('-', '');
  const [begin, end, comps] = j;
  if (day < begin || day > end || date > SST.through) return null;
  const rate = r6(comps.reduce((s, c) => s + c[2], 0));
  const kinds = { '45': 'state', '00': 'county', '01': 'city', '63': 'district' };
  return { rate, parts: comps.map(([k, code, rr]) => ({ kind: kinds[k] || 'local', name: `${kinds[k] || 'local'} ${code}`, rate: rr })), jurisdiction: `ZIP ${addr.zip.slice(0, 5)}`, precision: 'zip', source: SRC.sst };
}

const NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
const stateName = (s) => NAMES[s] || s;
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * address: {street:[...]|line1, city, state, zip}
 * Returns {ok, rate, precision: 'address'|'zip'|'state', jurisdiction, parts, source, checked,
 *          address: {corrected fields}, notes: [plain-English notes], tried: [sources]}
 */
export async function taxRate(address, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const addr = cleanAddress(address);
  if (!NAMES[addr.state]) return { ok: false, precision: 'none', error: 'Enter a US state for the delivery address.' };
  if (!/^\d{5}(-\d{4})?$/.test(addr.zip)) return { ok: false, precision: 'none', error: 'Enter the 5-digit ZIP code of the delivery address.' };
  const key = JSON.stringify([addr.line1.toUpperCase(), addr.city.toUpperCase(), addr.state, addr.zip.slice(0, 5)]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = await resolve(addr, date);
  if (value.ok && value.precision !== 'state' && !value.retryAfter) cache.set(key, { at: Date.now(), value });
  return value;
}

async function resolve(addr, date) {
  const notes = []; const tried = [];
  const base = { ok: true, checked: date, state: addr.state, notes, tried };
  const done = (r) => ({ ...base, ...r, rate: r6(r.rate) });
  if (NO_SALES_TAX[addr.state]) return done({ rate: 0, precision: 'address', jurisdiction: NO_SALES_TAX[addr.state], parts: [], source: `${NO_SALES_TAX[addr.state]} has no general sales tax`, noTax: true });

  // Census check first: it validates the street and corrects the ZIP, which every later source relies on.
  let geo = null;
  if (addr.line1 && addr.city) {
    try { geo = await census(addr); tried.push(SRC.census); } catch { geo = { error: 'Census geocoder unavailable' }; }
    if (geo.found) {
      if (geo.state && geo.state !== addr.state) notes.push(`The Census Bureau places this street in ${stateName(geo.state)}, not ${stateName(addr.state)}. Check the address.`);
      if (geo.zip && geo.zip !== addr.zip.slice(0, 5)) { notes.push(`The Census Bureau lists ZIP ${geo.zip} for this street (the quote has ${addr.zip.slice(0, 5)}). The tax lookup used ${geo.zip}. Check the ZIP before sending.`); addr = { ...addr, zip: geo.zip }; }
    } else if (geo.found === false) notes.push('The Census Bureau could not find this street address. Check the street, city and ZIP.');
  } else notes.push('No street address, so the rate is based on the ZIP code only.');
  base.address = { line1: addr.line1, city: addr.city, state: addr.state, zip: addr.zip, county: geo?.county || '', matched: geo?.matched || '' };

  if (FLAT[addr.state]) return done({ rate: STATE_RATES[addr.state], precision: 'address', jurisdiction: FLAT[addr.state], parts: [{ kind: 'state', name: FLAT[addr.state], rate: STATE_RATES[addr.state] }], source: `${FLAT[addr.state]} has one rate statewide and no local sales tax (checked ${CHECKED})` });

  const official = { CA: california, WA: washington }[addr.state];
  if (official && addr.line1) {
    try { const r = await official(addr); tried.push(SRC[addr.state]); if (r && r.precision === 'address') return done(r); } catch { notes.push(`The ${stateName(addr.state)} state lookup did not respond.`); }
  }
  if (geo?.countyFips && geo.countyFips.startsWith(STATE_FIPS[addr.state])) {
    if (addr.state === 'PA') { const local = { '42003': 0.01, '42101': 0.02 }[geo.countyFips] || 0; return done({ rate: 0.06 + local, precision: 'address', jurisdiction: `${geo.county}, Pennsylvania`, parts: [{ kind: 'state', name: 'Pennsylvania', rate: 0.06 }, ...(local ? [{ kind: 'county', name: geo.county, rate: local }] : [])], source: SRC.PA }); }
    if (addr.state === 'FL' && geo.countyFips in FL_SURTAX) { const s = FL_SURTAX[geo.countyFips]; return done({ rate: 0.06 + s, precision: 'address', jurisdiction: `${geo.county}, Florida`, parts: [{ kind: 'state', name: 'Florida', rate: 0.06 }, ...(s ? [{ kind: 'county', name: `${geo.county} surtax`, rate: s }] : [])], source: SRC.FL, floridaSurtax: s }); }
    if (addr.state === 'NY' && NYC_COUNTIES.has(geo.countyFips)) return done({ rate: 0.08875, precision: 'address', jurisdiction: `New York City (${geo.county})`, parts: [{ kind: 'state', name: 'New York', rate: 0.04 }, { kind: 'city', name: 'New York City', rate: 0.045 }, { kind: 'district', name: 'Metropolitan Commuter Transportation District', rate: 0.00375 }], source: SRC.NYC });
  }

  let otr = null;
  try { otr = await openTaxRate(addr); tried.push(SRC.otr); } catch { otr = null; }
  // The street as the Census Bureau spells it places more addresses on the map.
  if (!otr && geo?.matched) {
    const [street, city] = geo.matched.split(',').map((x) => x.trim());
    if (street && city && (street.toUpperCase() !== addr.line1.toUpperCase() || city.toUpperCase() !== addr.city.toUpperCase())) { try { otr = await openTaxRate({ ...addr, line1: street, city }); } catch { otr = null; } }
  }
  const retry = otr?.busy ? { retryAfter: otr.retryAfter || 60 } : {};
  if (otr?.busy) notes.push('The street-level tax service asked us to wait a moment. The desk checks again automatically.');
  const sst = sstZip(addr, date); if (sst) tried.push(SRC.sst);
  if (otr && !otr.busy && otr.precision === 'address') {
    if (sst && Math.abs(sst.rate - otr.rate) > 0.0001) notes.push(`The state's ZIP table gives ${(sst.rate * 100).toFixed(3)}% for this ZIP. The street-level rate (${(otr.rate * 100).toFixed(3)}%) is used because ZIP codes can cross city and district lines.`);
    if (otr.alternatives?.length) notes.push('The address sits near a tax boundary. Other possible rates: ' + otr.alternatives.map((x) => (x * 100).toFixed(3) + '%').join(', ') + '.');
    return done(otr);
  }
  if (addr.state === 'NY' && geo?.found && !(otr && !otr.busy)) {
    const ny = newYork(geo);
    if (ny) { tried.push(SRC.NY); return done({ ...ny, ...retry, notes: notes.concat('The street-level service could not place this address, so the rate is from New York\'s official county and city table for the county and city the Census Bureau placed it in.') }); }
  }
  // Mississippi has no general local sales tax except Jackson's 1% (MS DOR local tax listing).
  if (addr.state === 'MS' && geo?.found && !(otr && !otr.busy)) {
    const jackson = /^Jackson city$/i.test(geo.place || '');
    tried.push(SRC.MS);
    return done({ ...retry, rate: jackson ? 0.08 : 0.07, precision: 'address', jurisdiction: jackson ? 'Jackson (city), Mississippi' : `${geo.county || 'Mississippi'}, Mississippi`, parts: [{ kind: 'state', name: 'Mississippi', rate: 0.07 }, ...(jackson ? [{ kind: 'city', name: 'Jackson special infrastructure tax', rate: 0.01 }] : [])], source: SRC.MS, notes: notes.concat('The street-level service could not place this address. Mississippi has one state rate; the only general local sales tax is the City of Jackson\'s 1%, applied when the Census Bureau places the address inside Jackson city limits.') });
  }
  if (sst) return done({ ...sst, ...retry, notes: notes.concat(otr?.busy ? 'Until then the rate is from the state\'s official ZIP code table.' : 'This rate is from the state\'s official ZIP code table. A street-level check was not available, so confirm it if the customer questions it.') });
  if (otr && !otr.busy) return done({ ...otr, precision: 'zip' });
  notes.push(`Only the ${stateName(addr.state)} state rate is known. City, county and district taxes could not be looked up, so the quote will say tax is extra instead of showing an amount.`);
  return done({ ...retry, rate: STATE_RATES[addr.state], precision: 'state', jurisdiction: stateName(addr.state) + ' (state rate only)', parts: [{ kind: 'state', name: stateName(addr.state), rate: STATE_RATES[addr.state] }], source: `${stateName(addr.state)} state rate (local taxes not included)` });
}
