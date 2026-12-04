// Sales and use tax rate for a US ship-to address: one pipeline, no guessing.
//
// A rate is CONFIRMED only when it comes from one of these, for the street address:
//   1. The law itself: states with no sales tax that applies to us (DE, NH, OR;
//      Montana, whose local resort taxes only apply to sales made by businesses
//      inside the resort town, MCA 7-6-1503) and states with one rate everywhere.
//   2. The state's own address lookup: California CDTFA, Washington DOR.
//   3. Official state tables applied to the county the US Census Bureau places
//      the address in: Florida DR-15DSS, Pennsylvania, New York Publication 718.
//      Also by county and incorporated city (server/local-tables.js): South Carolina ST-575,
//      Virginia Tax locality table, Arizona remote seller tables, Mississippi, Idaho and Hawaii (state rate plus the
//      cities and counties those states list with their own tax).
//      New Mexico TRD gross receipts tax location map (public ArcGIS service).
//      Illinois DOR address-specific rate file (server/illinois.js).
//      Texas Comptroller's quarterly address and rate files (server/texas.js).
//   4. Streamlined Sales Tax member states' own rate and boundary files (server/sst.js):
//      every street address range with its county, city and special districts.
//   5. Geoverio Sales Tax Finder (free key in GEOVERIO_API_KEY) is a cross-check and a
//      lead. On its own it confirms only data sets checked against the official
//      tables (Alaska ARSSTC). When it disagrees with a state's own data, the state wins.
//   6. Leadership's ZIP code tax table (server/zip-table.js): the rate leadership uses, for every ZIP
//      in the 50 states, DC and Puerto Rico, checked ZIP by ZIP against the states' own data when it
//      was loaded. It is shown on every quote. Where a street-address source above answers, that
//      rate is for the building itself and is used, with any difference from the table shown. Where
//      none answers, the table's rate for the ZIP is used (corrected where the state's data has a
//      different single rate for the whole ZIP). Only a ZIP the state's data splits between
//      different rates still needs the street address to decide.
// Official sources covering the same address must agree, or the rate is not
// confirmed. Anything not confirmed comes back confirmed: false with the reason
// and the state's own lookup, and the quote is blocked until the salesperson
// enters the rate from that official lookup. Only street, city, state and ZIP
// are ever sent out.
import { sstRate, SST_LOCAL, SOURCE as SST_SOURCE } from './sst.js';
import { localTable } from './local-tables.js';
import { texasRate, TX_SOURCE } from './texas.js';
import { alabamaRate, AL_SOURCE, AL_LOOKUP, alabamaMonth } from './alabama.js';
import { missouriRate, MO_SOURCE, MO_LOOKUP } from './missouri.js';
import { alaskaRate, AK_LOOKUP, akSource } from './alaska.js';
import { coloradoRate, CO_LOOKUP, coSource } from './colorado.js';
import { illinoisRate, IL_SOURCE } from './illinois.js';
import { zipTable, zipTableName } from './zip-table.js';
import { verifyAddress } from './address.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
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
const NO_TAX_WHY = { MT: 'Montana has no state sales tax. Its local resort taxes apply only to sales by businesses located in the resort community (MCA 7-6-1503), not to goods shipped in from Alabama.' };
// The state's own rate lookup, for the salesperson when a rate cannot be confirmed. Each link checked 30 Nov 2026.
export const OFFICIAL_LOOKUP = {
  AL: 'https://www.revenue.alabama.gov/sales-use/tax-rates/', AZ: 'https://azdor.gov/business/transaction-privilege-tax/tax-rate-table', CA: 'https://maps.cdtfa.ca.gov/', FL: 'https://floridarevenue.com/taxes/taxesfees/Pages/discretionary.aspx',
  GA: 'https://dor.georgia.gov/sales-tax-rates-general', ID: 'https://tax.idaho.gov/taxes/sales-use/sales-tax/local-sales-tax/city-sales-tax/', SC: 'https://dor.sc.gov/sales-use-tax-index/local-sales-taxes', VA: 'https://www.tax.virginia.gov/sales-tax-rate-and-locality-code-lookup', HI: 'https://tax.hawaii.gov/geninfo/countysurcharge/', IL: 'https://mytax.illinois.gov/_/',
  IL: 'https://mytax.illinois.gov/', KS: 'https://www.ksrevenue.gov/atrl.html', MN: 'https://www.revenue.state.mn.us/sales-tax-rate-calculator', MS: 'https://www.dor.ms.gov/business/sales-tax-rates',
  NC: 'https://www.ncdor.gov/taxes-forms/sales-and-use-tax/sales-and-use-tax-rates-other-information', NM: 'https://www.tax.newmexico.gov/governments/gross-receipts-location-code-and-tax-rate-map/',
  NV: 'https://tax.nv.gov/tax-types/sales-use-tax/', PA: 'https://www.revenue.pa.gov/TaxTypes/SUT/Pages/default.aspx', SD: 'https://dor.sd.gov/businesses/taxes/sales-use-tax/',
  TX: 'https://gis.cpa.texas.gov/search/', WA: 'https://webgis.dor.wa.gov/taxratelookup/SalesTax.aspx', WI: 'https://www.revenue.wi.gov/Pages/FAQS/pcs-taxrates.aspx',
  WV: 'https://tax.wv.gov/Business/SalesAndUseTax/MunicipalSalesAndUseTax/Pages/MunicipalSalesAndUseTax.aspx',
};
// One rate everywhere in the state (no local sales taxes on general goods).
const FLAT = { CT: 'Connecticut', DC: 'District of Columbia', IN: 'Indiana', KY: 'Kentucky', MA: 'Massachusetts', MD: 'Maryland', ME: 'Maine', MI: 'Michigan', NJ: 'New Jersey', RI: 'Rhode Island' };
const STATE_FIPS = { AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11', FL: '12', GA: '13', HI: '15', ID: '16', IL: '17', IN: '18', IA: '19', KS: '20', KY: '21', LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29', MT: '30', NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39', OK: '40', OR: '41', PA: '42', RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49', VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56', PR: '72' };
// Florida DR-15DSS (2026): discretionary sales surtax by county FIPS.
export const FL_SURTAX = { '12001': 0.015, '12003': 0.01, '12005': 0.01, '12007': 0.01, '12009': 0.01, '12011': 0.01, '12013': 0.015, '12015': 0.01, '12017': 0, '12019': 0.015, '12021': 0, '12023': 0.015, '12027': 0.015, '12029': 0.01, '12031': 0.015, '12033': 0.015, '12035': 0.01, '12037': 0.015, '12039': 0.015, '12041': 0.01, '12043': 0.01, '12045': 0.01, '12047': 0.02, '12049': 0.01, '12051': 0.015, '12053': 0.005, '12055': 0.015, '12057': 0.015, '12059': 0.015, '12061': 0.01, '12063': 0.015, '12065': 0.01, '12067': 0.01, '12069': 0.01, '12071': 0.005, '12073': 0.015, '12075': 0.01, '12077': 0.015, '12079': 0.015, '12081': 0.01, '12083': 0.015, '12085': 0.005, '12086': 0.01, '12087': 0.015, '12089': 0.01, '12091': 0.01, '12093': 0.01, '12095': 0.005, '12097': 0.015, '12099': 0.005, '12101': 0.01, '12103': 0.01, '12105': 0.01, '12107': 0.01, '12109': 0.005, '12111': 0.01, '12113': 0.01, '12115': 0.01, '12117': 0.01, '12119': 0.01, '12121': 0.01, '12123': 0.01, '12125': 0.01, '12127': 0.005, '12129': 0.015, '12131': 0.01, '12133': 0.015 };
const NYC_COUNTIES = new Set(['36005', '36047', '36061', '36081', '36085']);
const SRC = {
  CA: 'California CDTFA address lookup, services.maps.cdtfa.ca.gov',
  WA: 'Washington DOR address lookup, webgis.dor.wa.gov',
  census: 'US Census Bureau geocoder',
  PA: 'Pennsylvania Department of Revenue local sales tax (Allegheny 1%, Philadelphia 2%)',
  FL: 'Florida DOR DR-15DSS discretionary surtax table, 2026',
  NYC: 'NYC Department of Finance: New York City 8.875%',
  NY: `New York Publication 718 rate table, effective ${NY718.effective}`,
};

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const cache = new Map(); // address key -> {at, value}
const TTL = 7 * 24 * 3600e3; // local rates change at most once a quarter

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

// New York outside NYC: county rate, or the city's own rate where Publication 718 lists one.
export function newYork(geo) {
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
  const qs = new URLSearchParams({ street: addr.line1, city: addr.city, state: addr.state, zip: addr.zip.slice(0, 5), benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties,Incorporated Places,Federal American Indian Reservations', format: 'json' });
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
  const resv = row.geographies?.['Federal American Indian Reservations']?.[0];
  return { found: true, unique: m.length === 1, reservation: resv?.NAME || '', x: row.coordinates?.x, y: row.coordinates?.y, matched: row.matchedAddress, zip: row.addressComponents?.zip, state: row.addressComponents?.state, countyFips: county?.GEOID, county: county?.NAME, place: place?.NAME || '', placeFips: place?.GEOID ? String(place.GEOID).slice(2) : '' };
}

// When the Census Bureau has no record of a street address (it misses some, e.g. 24 Eagle St,
// Albany), OpenStreetMap may have the building. Its point is used only when OpenStreetMap has the
// same house number, street, city and ZIP; the county and city then come from the Census
// Bureau's own boundary map at that point. A rate found this way needs two sources that agree.
async function mapLocate(addr) {
  const q = `${addr.line1}, ${addr.city}, ${addr.state} ${addr.zip.slice(0, 5)}`;
  const p = await get('https://photon.komoot.io/api/?limit=5&layer=house&bbox=-180,15,-60,72&q=' + encodeURIComponent(q), { timeout: 8000 });
  const hit = (p.body?.features || []).map((f) => ({ f, pr: f.properties || {} })).find(({ pr }) => pr.countrycode === 'US' && pr.housenumber && pr.street && String(pr.postcode || '').slice(0, 5) === addr.zip.slice(0, 5)
    && sameAddress(addr, `${pr.housenumber} ${pr.street}, ${pr.city || pr.town || pr.village || ''}, ${addr.state}, ${String(pr.postcode).slice(0, 5)}`));
  if (!hit) return { found: false };
  const [x, y] = hit.f.geometry.coordinates;
  const qs = new URLSearchParams({ x, y, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties,Incorporated Places,Federal American Indian Reservations,States', format: 'json' });
  const r = await get('https://geocoding.geo.census.gov/geocoder/geographies/coordinates?' + qs);
  const g = r.body?.result?.geographies; if (!r.ok || !g) return { found: false };
  const county = g.Counties?.[0]; const place = g['Incorporated Places']?.[0]; const resv = g['Federal American Indian Reservations']?.[0];
  const stateFips = g.States?.[0]?.STATE;
  if (!county || (stateFips && stateFips !== STATE_FIPS[addr.state])) return { found: false };
  const pr = hit.pr;
  return { found: true, unique: true, viaMap: true, reservation: resv?.NAME || '', x, y, matched: `${pr.housenumber} ${pr.street}, ${pr.city || addr.city}, ${addr.state}, ${addr.zip.slice(0, 5)}`.toUpperCase(), zip: addr.zip.slice(0, 5), state: addr.state, countyFips: county.GEOID, county: county.NAME, place: place?.NAME || '', placeFips: place?.GEOID ? String(place.GEOID).slice(2) : '' };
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

const NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' };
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
  if (value.ok && value.confirmed) cache.set(key, { at: Date.now(), value });
  return value;
}

// Geoverio Sales Tax Finder. Free tier; the key stays on the server (Render environment).
async function geoverio(addr) {
  const key = process.env.GEOVERIO_API_KEY; if (!key) return { off: true };
  const q = `${addr.line1}, ${addr.city}, ${addr.state} ${addr.zip.slice(0, 5)}`;
  let r;
  try { r = await get('https://tax.geoverio.com/v1/tax?' + new URLSearchParams({ address: q }), { headers: { Authorization: `Bearer ${key}` }, timeout: 15000 }); } catch { return { error: 'Geoverio did not respond' }; }
  if (r.status === 429) return { error: 'Geoverio asked us to slow down', retryAfter: Number(r.headers.get('retry-after')) || 30 };
  if (!r.ok || !r.body?.rate) return { error: `Geoverio answered ${r.status}${r.body?.detail ? ': ' + r.body.detail : ''}` };
  const b = r.body; const t = b.rate;
  const parts = (t.breakdown || []).map((p) => ({ kind: /state/i.test(p.label) ? 'state' : /county|parish|borough/i.test(p.label) ? 'county' : /city|town|village/i.test(p.label) ? 'city' : 'district', name: p.label, rate: p.rate }));
  return {
    status: t.status, confidence: t.confidence, rate: typeof t.total_rate === 'number' ? t.total_rate : null, parts,
    jurisdiction: [t.city_name, t.county_name, t.state_name].filter(Boolean).join(', '),
    source: `Geoverio Sales Tax Finder, from ${t.source || 'the state'} data${t.official_source_url ? ' (' + t.official_source_url + ')' : ''}`,
    dataset: t.source || '', sourceUrl: t.official_source_url || '', dataAsOf: b.fetched_at || '', effective: t.effective_date || '', matched: b.geo?.matched_address || '', sourceNote: t.notes || '',
  };
}

// New Mexico Taxation and Revenue Department's gross receipts tax map (its public ArcGIS service):
// the location code area at the Census point for the address, checked 40 m around the point so an
// address near a boundary between two rates is never guessed. Tribal areas and areas the map marks
// with a schedule note go to a person. The tax passed on is not itself gross receipts (NMSA 7-9-3.5).
const NM_MAP = 'https://services5.arcgis.com/f4lpEvI6fkgVYigk/arcgis/rest/services/New_Mexico_gross_receipts_tax_July_2026_June_2027_pub_WM/FeatureServer/2/query';
SRC.NM = 'New Mexico Taxation and Revenue Department gross receipts tax location code map, July 2026 to June 2027';
async function newMexico(geo) {
  if (typeof geo?.x !== 'number') return null;
  const qs = new URLSearchParams({ geometry: `${geo.x},${geo.y}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', distance: '40', units: 'esriSRUnit_Meter', outFields: 'name,county,locat_cdr,locat_cd1,locat_cd2,grt_rate,grt_rate2,note_key', returnGeometry: 'false', f: 'json' });
  const r = await get(NM_MAP + '?' + qs);
  const f = (r.body?.features || []).map((x) => x.attributes);
  if (!r.ok || !f.length) return { none: 'the state map has no area at this address' };
  const rates = [...new Set(f.map((a) => a.grt_rate))];
  if (f.length > 1 && rates.length > 1) return { ambiguous: `the address is within 40 m of the line between ${f.map((a) => `${a.name} (${a.grt_rate}%)`).join(' and ')}` };
  const a = f[0];
  if ((a.locat_cd1 || '').trim() || (a.locat_cd2 || '').trim() || a.grt_rate2) return { ambiguous: `${a.name} is a tribal area with more than one rate` };
  if ((a.note_key || '').trim()) return { ambiguous: `the state map marks ${a.name} with a rate schedule note (${a.note_key.trim()})` };
  if (!(a.grt_rate > 0) || !(a.locat_cdr || '').trim()) return { ambiguous: `the state map gives no rate for ${a.name}` };
  const rate = r6(a.grt_rate / 100);
  return { rate, precision: 'address', jurisdiction: `${a.name}, ${a.county} County, New Mexico (location code ${a.locat_cdr})`, parts: [{ kind: 'state', name: 'New Mexico', rate: 0.04875 }, { kind: 'local', name: a.name, rate: r6(rate - 0.04875) }], source: `${SRC.NM}, location code ${a.locat_cdr}`, official: true };
}

// Same street? House number, direction and street name must match after the usual
// abbreviations, so a lookup that "corrected" West to East is never taken as confirmed.
const ABBR = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', BOULEVARD: 'BLVD', LANE: 'LN', COURT: 'CT', PLACE: 'PL', PARKWAY: 'PKWY', HIGHWAY: 'HWY', CIRCLE: 'CIR', TERRACE: 'TER', TRAIL: 'TRL', SUITE: 'STE', FREEWAY: 'FWY', EXPRESSWAY: 'EXPY', SQUARE: 'SQ', PIKE: 'PIKE', WAY: 'WAY' };
const SUFFIX = new Set(['ST', 'AVE', 'RD', 'DR', 'BLVD', 'LN', 'CT', 'PL', 'PKWY', 'HWY', 'CIR', 'TER', 'TRL', 'WAY', 'FWY', 'EXPY', 'SQ', 'PIKE']);
export function streetKey(s) {
  const w = String(s || '').toUpperCase().split(',')[0].replace(/[.#]/g, ' ').split(/\s+/).filter(Boolean).map((x) => ABBR[x] || x);
  const cut = w.findIndex((x) => /^(STE|APT|UNIT|BLDG|FL|RM)$/.test(x));
  return (cut > 0 ? w.slice(0, cut) : w).join(' ');
}
function sameStreet(typed, matched) {
  if (!matched) return true;
  const a = streetKey(typed); const b = streetKey(matched);
  if (a === b) return true;
  const [na, ...ra] = a.split(' '); const [nb, ...rb] = b.split(' ');
  if (na !== nb) return false;
  const dirs = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
  const da = ra.filter((x) => dirs.has(x)); const db = rb.filter((x) => dirs.has(x));
  if (da.length && db.length && da.join() !== db.join()) return false;
  // Street type (St, Ave...) may be left off by one side, but if both give it, it must match:
  // Lincoln St and Lincoln Ave are different streets (and here, different towns).
  const sa = ra.filter((x) => SUFFIX.has(x)); const sb = rb.filter((x) => SUFFIX.has(x));
  if (sa.length && sb.length && sa.join() !== sb.join()) return false;
  // LaSalle = La Salle, McFarland = Mc Farland: spacing inside the name does not matter.
  const core = (r) => r.filter((x) => !dirs.has(x) && !SUFFIX.has(x)).join('');
  return core(ra) === core(rb);
}
// "100 LINCOLN AVE, SITKA, AK, 99836" -> {line1, city, state, zip}
export function splitMatched(m) {
  const p = String(m || '').split(',').map((x) => x.trim()).filter(Boolean);
  const zip = (p.find((x) => /^\d{5}(-\d{4})?$/.test(x)) || (p[p.length - 1] || '').match(/\d{5}/)?.[0] || '').slice(0, 5);
  return { line1: p[0] || '', city: p[1] || '', state: (p[2] || '').replace(/\s*\d{5}.*$/, ''), zip };
}
const cityKey = (c) => String(c || '').toUpperCase().replace(/^(SAINT|ST\.?)\s/, 'ST ').replace(/[^A-Z ]/g, '').trim();
// Same building: same street, same city, same ZIP. Anything else is a different address.
function sameAddress(addr, matched) {
  if (!matched) return true;
  const m = splitMatched(matched);
  if (!sameStreet(addr.line1, m.line1)) return false;
  if (m.city && addr.city && cityKey(m.city) !== cityKey(addr.city)) return false;
  if (m.zip && addr.zip && m.zip !== addr.zip.slice(0, 5)) return false;
  return true;
}
// Geoverio data sets we checked against the official tables (tests/verify/tax-spotcheck.mjs).
// Any other Geoverio answer is shown as a lead, never used as a confirmed rate on its own:
// e.g. its Louisiana table uses parish rates and missed Lafayette's city tax (7% vs 9%).
const GEOVERIO_TRUSTED = new Set(['ak_arsstc']);

// Tennessee single article local tax base limitation by county (TN DOR chart): $1,600
// everywhere except Hamblen County outside Morristown ($300) and Hancock County ($375).
function tnLocalLimit(geo) {
  const c = String(geo?.county || '').replace(/ County$/i, '').toUpperCase();
  if (c === 'HAMBLEN') return /^Morristown city$/i.test(geo?.place || '') ? 1600 : 300;
  if (c === 'HANCOCK') return 375;
  return 1600;
}
async function resolve(addr, date) {
  const notes = []; const tried = [];
  const base = { ok: true, checked: date, state: addr.state, notes, tried, officialLookup: OFFICIAL_LOOKUP[addr.state] || '' };
  let zt = zipTable(addr.state, addr.zip);
  const pc = (n) => `${(n * 100).toFixed(3)}%`;
  const ztInfo = (agrees) => (zt ? { zipTable: { zip: zt.zip, rate: zt.rate, region: zt.region, status: zt.status, use: zt.use, rates: zt.rates, why: zt.why, src: zt.src, url: zt.url, file: zt.file, label: zt.label, agrees } } : {});
  // Every confirmed rate is compared with leadership's ZIP table and the result is said plainly.
  const done = (r) => {
    const rate = r6(r.rate);
    if (!zt) { notes.push(`ZIP ${addr.zip.slice(0, 5)} is not in ${zipTableName().replace("Leadership's", "leadership's")}; the rate comes from the state's own data only.`); return { ...base, confirmed: true, ...r, rate, ...ztInfo(null) }; }
    if (r.fromTable) return { ...base, confirmed: true, ...r, rate, ...ztInfo(true) };
    const agrees = Math.abs(zt.rate - rate) < 0.00005;
    if (agrees) return { ...base, confirmed: true, ...r, rate, source: `${zipTableName()} (${zt.file}): ${pc(zt.rate)} for ZIP ${zt.zip}, confirmed for the street address by ${r.source}`, ...ztInfo(true) };
    notes.push(`${zipTableName()} has ${pc(zt.rate)} for ZIP ${zt.zip} (${zt.region}). The quote uses ${pc(rate)}, the state's own rate for this street address (${r.source.split(/ \(|,|;/)[0]}).${zt.why ? ` Why they differ: ${zt.why}.` : ''}`);
    return { ...base, confirmed: true, ...r, rate, ...ztInfo(false) };
  };
  const notConfirmed = (reason, extra = {}) => ({ ...base, confirmed: false, precision: 'none', rate: null, reason, ...ztInfo(null), ...extra });
  // No street-address source answered: the ZIP's rate from leadership's table, unless the state's
  // data shows the ZIP is split between different rates (then only the street address can decide).
  const fromTable = (why, extra = {}) => {
    if (!zt) return notConfirmed(`${why}. ZIP ${addr.zip.slice(0, 5)} is not in ${zipTableName().replace("Leadership's", "leadership's")} either. Check the ZIP, or enter the rate from the state's own lookup.`, extra);
    if (zt.use == null) return notConfirmed(`${why}. ${zt.rates.length > 1 ? `ZIP ${zt.zip} covers places with different tax rates (${zt.rates.map(pc).join(', ')}; ${zt.src})` : `${zt.why[0].toUpperCase()}${zt.why.slice(1)}`}, so the ZIP code alone cannot set the rate. Check the street address on the state's own lookup and enter the rate.`, { candidates: zt.rates.map((x) => ({ rate: x, source: Math.abs(x - zt.rate) < 0.00005 ? `${zipTableName()} (${zt.region})` : zt.src })), ...extra });
    notes.push(`${why[0].toUpperCase()}${why.slice(1)}, so the rate is the ZIP code rate from ${zipTableName().replace("Leadership's", "leadership's")}${zt.status === 'fixed' ? `, corrected: ${zt.why} (${zt.src})` : zt.status === 'ok' ? `, which ${zt.src} confirms for the whole ZIP` : zt.status === 'unchecked' ? '; no state data covers this ZIP to check it' : ''}.`);
    const parts = zt.status === 'fixed' ? [{ kind: 'state', name: stateName(addr.state), rate: zt.use }] : zt.parts.map((x) => (x.kind === 'state' ? { ...x, name: stateName(addr.state) } : x));
    return done({ rate: zt.use, precision: 'zip', fromTable: true, jurisdiction: `ZIP ${zt.zip} (${zt.region}), ${stateName(addr.state)}`, parts, source: `${zipTableName()} (${zt.file}), ZIP ${zt.zip}${zt.status === 'fixed' ? `, corrected to the state's rate (${zt.src})` : ''}` });
  };
  if (NO_SALES_TAX[addr.state]) return done({ rate: 0, precision: 'address', jurisdiction: NO_SALES_TAX[addr.state], parts: [], source: NO_TAX_WHY[addr.state] || `${NO_SALES_TAX[addr.state]} has no general sales tax, state or local`, noTax: true });

  // The Census Bureau checks the street, corrects the ZIP and names the county.
  let geo = null; let verified = null;
  if (addr.line1 && addr.city) {
    try { geo = await census(addr); tried.push(SRC.census); } catch { geo = { error: 'Census geocoder unavailable' }; }
    if (geo.found) {
      if (geo.state && geo.state !== addr.state) return notConfirmed(`The Census Bureau places this street in ${stateName(geo.state)}, not ${stateName(addr.state)}. Fix the address.`);
      // Only the ZIP is wrong (same street and city): the rate is for the building the Census found,
      // and the salesperson is told to correct the ZIP. Any other difference is another address.
      const m0 = splitMatched(geo.matched);
      if (!sameAddress(addr, geo.matched) && m0.zip && m0.zip !== addr.zip.slice(0, 5) && sameAddress({ ...addr, zip: m0.zip }, geo.matched)) {
        notes.push(`The US Census Bureau puts ${addr.line1}, ${addr.city} in ZIP ${m0.zip}, not ${addr.zip.slice(0, 5)}. The rate is for that building; correct the ZIP on the Customer step so the quote and the shipping label match.`);
        base.zipFix = { typed: addr.zip.slice(0, 5), census: m0.zip }; base.suggestion = geo.matched; base.suggested = m0;
        addr = { ...addr, zip: m0.zip }; zt = zipTable(addr.state, addr.zip);
      }
      if (!sameAddress(addr, geo.matched)) return notConfirmed(`The US Census Bureau found ${geo.matched}, which is not the address typed (${addr.line1}, ${addr.city} ${addr.zip}). Correct the address on the Customer step so the rate is for the right building.`, { suggestion: geo.matched, suggested: splitMatched(geo.matched) });
    } else if (geo.found === false) {
      const m = await mapLocate(addr).catch(() => ({ found: false }));
      if (m.found) { geo = m; tried.push('OpenStreetMap (Photon) for the building, Census Bureau boundary map for the county and city'); notes.push(`The Census Bureau has no record of this street address. OpenStreetMap has the building, and the Census Bureau's boundary map puts it in ${[m.place, m.county].filter(Boolean).join(', ')}. The rate needs two sources that agree.`); }
      else {
        // Not in the Census street list: Google Maps or Geoverio may still have the exact address (Sean, 4 Dec 2026).
        const v = await verifyAddress(addr).catch(() => ({ found: false }));
        if (v.found) { verified = v; tried.push(`${v.source} for the street address`); }
        else notes.push('The Census Bureau could not find this street address. Check the street, city and ZIP.');
      }
    }
  }
  base.address = { line1: addr.line1, city: addr.city, state: addr.state, zip: addr.zip, county: geo?.county || '', matched: geo?.matched || '', ...(verified ? { verifiedBy: verified.source, verifiedAs: verified.matched } : {}) };
  if (addr.state === 'PR') return done({ rate: 0.115, precision: 'address', jurisdiction: 'Puerto Rico', parts: [{ kind: 'state', name: 'Puerto Rico (state)', rate: 0.105 }, { kind: 'city', name: 'Municipal', rate: 0.01 }], source: 'Puerto Rico sales and use tax (IVU): 10.5% plus 1% municipal in every municipality (PR Internal Revenue Code secs. 4020.01 and 6080.14)' });
  if (FLAT[addr.state]) return done({ rate: STATE_RATES[addr.state], precision: 'address', jurisdiction: FLAT[addr.state], parts: [{ kind: 'state', name: FLAT[addr.state], rate: STATE_RATES[addr.state] }], source: `${FLAT[addr.state]} has one rate statewide and no local sales tax (checked ${CHECKED})` });
  if (!addr.line1 || !addr.city) return notConfirmed('Enter the street address and city. A ZIP code alone can cross city and district lines, so it cannot confirm a rate.');

  // Every official source that covers this address, then Geoverio. All that answer must agree.
  const found = [];
  const official = { CA: california, WA: washington }[addr.state];
  if (official) { try { const r = await official(addr); tried.push(SRC[addr.state]); if (r && r.precision === 'address') found.push(r); else if (r) notes.push(`The ${stateName(addr.state)} state lookup could only place the ZIP code, not the street.`); } catch { notes.push(`The ${stateName(addr.state)} state lookup did not respond.`); } }
  if (geo?.found && geo.countyFips?.startsWith(STATE_FIPS[addr.state])) {
    if (addr.state === 'PA') { const local = { '42003': 0.01, '42101': 0.02 }[geo.countyFips] || 0; found.push({ rate: 0.06 + local, precision: 'address', jurisdiction: `${geo.county}, Pennsylvania`, parts: [{ kind: 'state', name: 'Pennsylvania', rate: 0.06 }, ...(local ? [{ kind: 'county', name: geo.county, rate: local }] : [])], source: SRC.PA }); }
    if (addr.state === 'FL' && geo.countyFips in FL_SURTAX) { const sx = FL_SURTAX[geo.countyFips]; found.push({ rate: 0.06 + sx, precision: 'address', jurisdiction: `${geo.county}, Florida`, parts: [{ kind: 'state', name: 'Florida', rate: 0.06 }, ...(sx ? [{ kind: 'county', name: `${geo.county} surtax`, rate: sx }] : [])], source: SRC.FL, floridaSurtax: sx }); }
    if (addr.state === 'NY') { const ny = NYC_COUNTIES.has(geo.countyFips) ? { rate: 0.08875, precision: 'address', jurisdiction: `New York City (${geo.county})`, parts: [{ kind: 'state', name: 'New York', rate: 0.04 }, { kind: 'city', name: 'New York City', rate: 0.045 }, { kind: 'district', name: 'Metropolitan Commuter Transportation District', rate: 0.00375 }], source: SRC.NYC } : newYork(geo); if (ny) { tried.push(SRC.NY); found.push(ny); } }
  }
  if (SST_LOCAL.has(addr.state) && geo?.found) {
    try {
      const r = await sstRate({ state: addr.state, street: geo.matched, zip: addr.zip.slice(0, 5), date, county: geo.county, place: geo.place, countyFips: geo.countyFips, placeFips: geo.placeFips, suffixes: SUFFIX, stateRate: STATE_RATES[addr.state] });
      tried.push(SST_SOURCE);
      if (r.rate != null) found.push({ rate: r.rate, precision: 'address', jurisdiction: [geo.place, geo.county, stateName(addr.state)].filter(Boolean).join(', '), parts: r.parts.map((p) => p.kind === 'state' ? { ...p, name: stateName(addr.state) } : p), source: `${stateName(addr.state)}'s official rate and boundary file (${r.file}, Streamlined Sales Tax, matched by ${r.how})`, official: true });
      else notes.push(`${stateName(addr.state)}'s official address file: ${r.ambiguous || r.none}.`);
    } catch (e) { notes.push(`${stateName(addr.state)}'s official address file could not be read (${e.message}).`); }
  }
  if (addr.state === 'NM' && geo?.found) {
    try { const r = await newMexico(geo); tried.push(SRC.NM); if (r?.rate != null) found.push(r); else if (r) notes.push(`New Mexico's gross receipts tax map: ${r.ambiguous || r.none}.`); } catch { notes.push("New Mexico's gross receipts tax map did not respond."); }
  }
  if (addr.state === 'IL' && geo?.found) {
    try {
      const r = illinoisRate(geo.matched, geo.zip || addr.zip, addr.line1);
      tried.push(IL_SOURCE);
      if (r.rate != null) found.push({ rate: r.rate, precision: 'address', jurisdiction: [geo.place, geo.county, 'Illinois'].filter(Boolean).join(', ') + ` (location code ${r.loc}${r.district && r.district !== 'R00' ? ', district ' + r.district : ''})`, parts: [{ kind: 'state', name: 'Illinois', rate: 0.0625 }, ...(r.rate > 0.0625 ? [{ kind: 'local', name: 'Local and district taxes', rate: r6(r.rate - 0.0625) }] : [])], source: `${IL_SOURCE} (${r.file}), matched by ${r.how}`, official: true });
      else notes.push(`Illinois's address file: ${r.ambiguous || r.none}.`);
    } catch (e) { notes.push(`Illinois's address file could not be read (${e.message}).`); }
  }
  if (addr.state === 'TX' && geo?.found && geo.countyFips?.startsWith('48')) {
    try {
      const r = await texasRate({ street: geo.matched, zip: addr.zip.slice(0, 5), countyFips: geo.countyFips, date, suffixes: SUFFIX });
      tried.push(TX_SOURCE);
      if (r.rate != null) found.push({ rate: r.rate, precision: 'address', jurisdiction: [geo.place, geo.county, 'Texas'].filter(Boolean).join(', '), parts: r.parts, source: `${TX_SOURCE}, ${r.file}, matched by ${r.how}`, official: true });
      else notes.push(`Texas Comptroller's address file: ${r.ambiguous || r.none}.`);
    } catch (e) { notes.push(`The Texas Comptroller's address file could not be read (${e.message}).`); }
  }
  if (addr.state === 'MO' && geo?.found) {
    try {
      const r = missouriRate(geo.matched, geo.zip || addr.zip, addr.line1);
      tried.push(MO_SOURCE);
      if (r.rate != null) found.push({ rate: r.rate, precision: 'address', jurisdiction: [geo.place, geo.county, 'Missouri'].filter(Boolean).join(', ') + ` (jurisdiction ${r.code})`, parts: [{ kind: 'state', name: 'Missouri use tax', rate: 0.04225 }, { kind: 'local', name: `Local use taxes (${r.code})`, rate: +(r.rate - 0.04225).toFixed(6) }], source: `${r.file}, use tax rate (we ship from outside Missouri)${r.salesRate !== r.rate ? `; the sales tax rate there is ${(r.salesRate * 100).toFixed(3)}%` : ''}`, official: true });
      else { base.officialLookup = MO_LOOKUP; notes.push(`Missouri's rate and boundary file: ${r.ambiguous || r.none}.`); }
    } catch (e) { notes.push(`Missouri's rate and boundary file could not be read (${e.message}).`); }
  }
  let akBlock = '';
  if (addr.state === 'AK' && geo?.found && geo.countyFips?.startsWith('02')) {
    const r = alaskaRate(geo);
    tried.push('Alaska Remote Seller Sales Tax Commission rate sheet');
    if (r.block) { akBlock = r.block; base.officialLookup = AK_LOOKUP; }
    else found.push({ rate: r.rate, precision: 'address', jurisdiction: r.jurisdiction, parts: r.layers.map((l) => ({ kind: 'local', name: l.name, rate: l.rate })), akLayers: r.layers, source: akSource(), official: true });
  }
  let alUninc = false;
  if (addr.state === 'AL' && geo?.found && geo.countyFips?.startsWith('01')) {
    try {
      const near = async (miles) => {
        const qs = new URLSearchParams({ geometry: `${geo.x},${geo.y}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', distance: String(miles), units: 'esriSRUnit_StatuteMile', outFields: 'NAME', returnGeometry: 'false', f: 'json' });
        const r = await get('https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer/28/query?' + qs);
        return r.ok && Array.isArray(r.body?.features) ? r.body.features.map((f) => f.attributes.NAME) : null;
      };
      const r = await alabamaRate(geo, addr.city, near);
      tried.push(AL_SOURCE);
      if (r.rate != null) { found.push({ rate: r.rate, precision: 'address', jurisdiction: r.jurisdiction, parts: r.parts, source: `${AL_SOURCE} (${alabamaMonth()})${r.how ? `, ${r.how}` : ''}`, official: true }); alUninc = !!r.unincorporated; }
      else { base.officialLookup = AL_LOOKUP; notes.push(`Alabama's local rate file: ${r.block || r.none}.`); }
    } catch (e) { notes.push(`Alabama's local rate file could not be read (${e.message}).`); }
  }
  let coBlock = '';
  if (addr.state === 'CO' && geo?.found && geo.countyFips?.startsWith('08')) {
    try {
      const r = coloradoRate(geo, String(date || '').slice(0, 10));
      tried.push('Colorado Department of Revenue jurisdiction codes and rates');
      base.officialLookup = CO_LOOKUP;
      if (r.rate == null) coBlock = r.block;
      else {
        // The rate list has no map, so city limits are checked twice: the Census Bureau and the state's
        // own municipal boundary map (Department of Local Affairs) must agree for about 50 m around
        // the address, or the quote stops.
        const d = 0.0005; const [x, y] = [Number(geo.x), Number(geo.y)];
        const sq = `POLYGON((${x - d} ${y - d},${x + d} ${y - d},${x + d} ${y + d},${x - d} ${y + d},${x - d} ${y - d}))`;
        const m = await get('https://data.colorado.gov/resource/w6jq-7em5.json?' + new URLSearchParams({ $select: 'city,first_city', $where: `intersects(the_geom,'${sq}')` }), { timeout: 15000 });
        const cities = m.ok && Array.isArray(m.body) ? [...new Map(m.body.map((c) => [c.city, c.first_city])).entries()] : null;
        const incorporated = geo.place && !/ CDP$/i.test(geo.place);
        if (!cities) coBlock = 'the state\'s municipal boundary map could not be reached to check city limits';
        else if (incorporated && !(cities.length === 1 && cities[0][0] === geo.placeFips)) coBlock = cities.length ? `the Census Bureau places the address in ${geo.place.replace(/ (city|town)$/i, '')}, but the state's municipal boundary map shows ${cities.map((c) => c[1]).join(' and ')} within 50 m` : `the Census Bureau places the address in ${geo.place.replace(/ (city|town)$/i, '')}, but the state's municipal boundary map does not`;
        else if (!incorporated && cities.length) coBlock = `the Census Bureau places the address outside city limits, but the state's municipal boundary map shows ${cities.map((c) => c[1]).join(' and ')} within 50 m`;
        else found.push({ rate: r.rate, precision: 'address', jurisdiction: r.jurisdiction, parts: r.parts, source: `${coSource()}; city limits checked on the Census Bureau and Colorado Department of Local Affairs maps`, official: true });
      }
      if (coBlock) notes.push(`Colorado's rate list: ${coBlock}.`);
    } catch (e) { coBlock = `the state's rate list could not be read (${e.message})`; }
  }
  let tableBlock = null;
  if (geo?.found && geo.countyFips?.startsWith(STATE_FIPS[addr.state])) {
    const t = localTable(addr.state, geo, addr);
    if (t?.block) { tableBlock = t.block; if (t.lookup) base.officialLookup = t.lookup; }
    else if (t) { tried.push(t.source.split(',')[0]); found.push({ ...t, precision: 'address', official: true }); }
  }
  const gv = await geoverio(addr);
  if (!gv.off) tried.push('Geoverio Sales Tax Finder');
  let gvWhy = ''; let lead = null;
  if (gv.off) gvWhy = 'the Geoverio key is not set on the server';
  else if (gv.error) gvWhy = gv.error;
  else if (gv.status !== 'resolved') { gvWhy = `the free lookup has no street-level rate for this area`; if (gv.sourceUrl) base.officialLookup = gv.sourceUrl; }
  else if (gv.confidence !== 'rooftop') gvWhy = `Geoverio could place only the ${gv.confidence === 'zip-level' ? 'ZIP code' : 'state'}, not the street`;
  else if (!sameAddress(addr, gv.matched)) gvWhy = `Geoverio matched ${gv.matched}, not the address typed`;
  else if (!GEOVERIO_TRUSTED.has(gv.dataset) && !found.length) { gvWhy = `Geoverio suggests ${(gv.rate * 100).toFixed(3)}%, but no official source we can reach confirms it`; lead = gv; }
  else found.push({ ...gv, precision: 'address' });
  if (gv.sourceUrl && !base.officialLookup) base.officialLookup = gv.sourceUrl;

  // Alaska towns and boroughs cap the tax on a single item or sale, each differently (ARSSTC
  // "Tax Caps" sheet), so a rate alone can overcharge. The salesperson enters the amount.
  if (addr.state === 'AK' && akBlock) return notConfirmed(`${akBlock}. Work out the tax from the ARSSTC rate sheet and enter it.`);
  // Tennessee taxes only part of an expensive single item locally (TN DOR single article rules).
  const tn = addr.state === 'TN' ? { tnSingleArticle: { localLimit: tnLocalLimit(geo), stateRate: 0.07, singleArticleRate: 0.0275, singleArticleFrom: 1600, singleArticleTo: 3200, source: 'Tennessee DOR, Single Article and Special Tax Rates (single_article.pdf)' } } : {};
  const viaTable = (why, extra) => {
    if (addr.state === 'AK' && zt && zt.use > 0) return notConfirmed(`${why}. Leadership's table has ${pc(zt.use)} for ZIP ${zt.zip}, but Alaska towns limit the tax on a single item or sale differently, so work out the amount from the ARSSTC rate sheet and enter it.`);
    const r = fromTable(why, extra);
    return r.confirmed ? { ...r, ...tn } : r;
  };
  if (coBlock) return viaTable(`Colorado's rate list cannot place this address: ${coBlock}`);
  if (tableBlock) return viaTable(`The state's own table cannot place this address: ${tableBlock}`);
  if (!found.length) return viaTable(`No state source placed this street address (${gvWhy || 'no street-address source covers it'})`, { ...(gv.retryAfter ? { retryAfter: gv.retryAfter } : {}) });
  // Official sources outrank Geoverio: when the state's own data answers, a different Geoverio
  // figure is noted, not used (it was wrong for Wichita, KS: 9.5% against the state's 7.5%).
  const officialFound = found.filter((f) => !/^Geoverio/.test(f.source));
  if (officialFound.length && officialFound.length < found.length) {
    const g = found.find((f) => /^Geoverio/.test(f.source));
    if (officialFound.every((f) => r6(f.rate) !== r6(g.rate))) { notes.push(`Geoverio gives ${(g.rate * 100).toFixed(3)}%; the state's own data is used.`); found.splice(found.indexOf(g), 1); }
  }
  const rates = [...new Set(found.map((f) => r6(f.rate)))];
  if (rates.length > 1) return notConfirmed(`The sources disagree: ${found.map((f) => `${(f.rate * 100).toFixed(3)}% (${f.source})`).join(' vs ')}. Check the state's own lookup.`, { candidates: found.map((f) => ({ rate: f.rate, source: f.source })) });
  // Where one source alone is not enough, leadership's ZIP table counts as the second source when the
  // state's data confirms the table's rate for the whole ZIP (or the table is corrected to it).
  const tableAgrees = zt && zt.use != null && zt.status !== 'unchecked' && Math.abs(zt.use - found[0].rate) < 0.00005;
  if (tableAgrees && found.length < 2 && (alUninc || geo?.viaMap)) notes.push(`${zipTableName()} has the same rate for the whole of ZIP ${zt.zip}${zt.status === 'fixed' ? ' after correction' : ''}.`);
  if (alUninc && found.length < 2 && !tableAgrees) return notConfirmed(`Outside city limits in Alabama the county taxes are read from their names in the state file, so the rate needs a second source that agrees, and only one answered (${(found[0].rate * 100).toFixed(3)}%). Check the state's own lookup.`, { candidates: [...found.map((f) => ({ rate: f.rate, source: f.source })), ...(zt ? [{ rate: zt.rate, source: `${zipTableName()} (ZIP ${zt.zip})` }] : [])] });
  if (geo?.viaMap && found.length < 2 && !tableAgrees) return notConfirmed(`The Census Bureau has no record of this street address, so the rate needs two sources that agree, and only one answered (${(found[0].rate * 100).toFixed(3)}%, ${found[0].source.split(',')[0]}). Check the state's own lookup.`, { candidates: [...found.map((f) => ({ rate: f.rate, source: f.source })), ...(zt ? [{ rate: zt.rate, source: `${zipTableName()} (ZIP ${zt.zip})` }] : [])] });
  const best = found.find((f) => f.source !== found[found.length - 1].source) || found[0];
  if (found.length > 1) notes.push(`Two independent sources agree on ${(best.rate * 100).toFixed(3)}%: ${found.map((f) => f.source.split(',')[0]).join(' and ')}.`);
  if (addr.state === 'AK' && best.rate > 0 && !best.akLayers) return notConfirmed(`The rate here is ${(best.rate * 100).toFixed(3)}%, but the Commission's rate sheet could not place the address, and Alaska towns limit the tax on a single item or sale differently. Work out the amount from the ARSSTC rate sheet and enter it.`);
  const ak = best.akLayers ? { akCaps: best.akLayers } : {};
  return done({ ...best, agreeing: found.length, ...ak, ...tn });
}
