// Build server/data/zip-table.json.gz: leadership's ZIP code sales tax table (one
// TAXRATES_ZIP5_<ST><YYYYMM>.csv per state, 50 states + DC + PR), with every ZIP checked against
// the states' own data, and tax/zip-table-audit.csv listing every difference and how it is resolved.
//
// Usage (run the python helpers in this folder first; each one explains its inputs at the top):
//   node tools/tax-tables/zip_table.mjs <csv dir> <work dir>
// <work dir> holds what the helpers made from the states' own files:
//   sst_zip.json      Streamlined Sales Tax rate and boundary files: every ZIP's combined rates (sst_zip.py)
//   ilmo_zip.json     Illinois and Missouri address files already in server/data (ilmo_zip.py)
//   zcta_combos.json  Census 2020 blocks: for each ZIP code area, the counties and cities it covers (zcta_combos.py)
//   ca_rates.json     CDTFA "Effective Sales and Use Tax Rates" by city and county (October 2026)
//
// Each ZIP gets one status:
//   ok        the state's data has one rate for the whole ZIP and the table agrees
//   fixed     the state's data has one rate for the whole ZIP and the table differs: the state's rate is used
//   split     the ZIP covers places with different rates: only the street address decides
//   rule      the state's law sets one rate for every address (statewide rate, or no sales tax)
//   unchecked no state data covers the ZIP; the table's rate is used as it is
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { localTable } from '../../server/local-tables.js';
import { alaskaRate } from '../../server/alaska.js';
import { coloradoRate } from '../../server/colorado.js';
import { alabamaRate } from '../../server/alabama.js';
import { FL_SURTAX, newYork } from '../../server/tax.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [csvDir, work] = process.argv.slice(2);
const J = (f) => JSON.parse(fs.readFileSync(path.join(work, f), 'utf8'));
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const same = (a, b) => Math.abs(a - b) < 0.00005;
const pc = (n) => `${(n * 100).toFixed(3).replace(/0$/, '')}%`;

// ---- leadership's table
const files = fs.readdirSync(csvDir).filter((f) => /^TAXRATES_ZIP5_[A-Z]{2}\d{6}\.csv$/.test(f)).sort();
const month = [...new Set(files.map((f) => f.slice(16, 22)))];
if (month.length !== 1) throw new Error('files are from different months: ' + month.join(', '));
const table = {}; // ST -> zip -> row
for (const f of files) {
  const st = f.slice(14, 16); table[st] = {};
  const lines = fs.readFileSync(path.join(csvDir, f), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  if (lines[0] !== 'State,ZipCode,TaxRegionName,EstimatedCombinedRate,StateRate,EstimatedCountyRate,EstimatedCityRate,EstimatedSpecialRate,RiskLevel') throw new Error(`${f}: unexpected columns`);
  for (const l of lines.slice(1)) {
    const c = l.split(',');
    if (c[0] !== st || !/^\d{5}$/.test(c[1])) throw new Error(`${f}: bad row ${l}`);
    table[st][c[1]] = { zip: c[1], region: c[2], rate: r6(+c[3]), state: +c[4], county: +c[5], city: +c[6], special: +c[7] };
  }
}
const want = ['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS', 'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV', 'NY', 'OH', 'OK', 'OR', 'PA', 'PR', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY'];
const missing = want.filter((s) => !table[s]);
if (missing.length) throw new Error('missing state files: ' + missing.join(', '));

// ---- the states' own data, as {rate: weight} per ZIP ('?' = a part the data cannot price)
const SST = J('sst_zip.json'); const ILMO = J('ilmo_zip.json');
const Z = J('zcta_combos.json'); const CA = J('ca_rates.json');
const fromCounts = (o) => { const m = {}; for (const [k, v] of Object.entries(o)) { const key = k.startsWith('?') ? '?' : String(r6(+k)); m[key] = (m[key] || 0) + v; } return m; };

const COUNTY_NAME = (fips) => (Z.counties[fips] || '');
const PLACE_NAME = (g) => (Z.places[g] || '');
const caKey = (s) => String(s || '').toUpperCase().replace(/ (CITY|TOWN)$/, '').replace(/[^A-Z]/g, '');
const CA_CITY = new Map(CA.filter((r) => r.type === 'City').map((r) => [caKey(r.name) + '|' + caKey(r.county), r.rate]));
const CA_COUNTY = new Map(CA.filter((r) => r.type === 'County').map((r) => [caKey(r.county), r.rate]));
const PA = { '42003': 0.07, '42101': 0.08 };
const HI_PASS = { 15001: 0.04712, 15003: 0.04712, 15007: 0.04712, 15009: 0.04712, 15005: 0.041666 };

async function comboRate(st, countyFips, placeGeoid) {
  const geo = { found: true, countyFips, county: COUNTY_NAME(countyFips), place: placeGeoid ? PLACE_NAME(placeGeoid) : '', placeFips: placeGeoid ? placeGeoid.slice(2) : '' };
  const ok = (r) => (r && typeof r.rate === 'number' ? r.rate : null);
  switch (st) {
    case 'FL': return countyFips in FL_SURTAX ? r6(0.06 + FL_SURTAX[countyFips]) : null;
    case 'PA': return PA[countyFips] || 0.06;
    case 'NY': {
      if (['36005', '36047', '36061', '36081', '36085'].includes(countyFips)) return 0.08875;
      return ok(newYork(geo));
    }
    case 'HI': return HI_PASS[countyFips] ?? null;
    case 'CA': return placeGeoid ? (CA_CITY.get(caKey(geo.place) + '|' + caKey(geo.county.replace(/ County$/, ''))) ?? null) : (CA_COUNTY.get(caKey(geo.county.replace(/ County$/, ''))) ?? null);
    case 'AK': return ok(alaskaRate(geo));
    case 'CO': return ok(coloradoRate(geo, '2026-12-15'));
    case 'AL': return placeGeoid ? ok(await alabamaRate(geo, '', async () => [])) : null; // outside cities: police jurisdictions have no map
    case 'AZ': case 'SC': case 'VA': case 'MS': case 'ID': return ok(localTable(st, geo, { city: geo.place.replace(/ (city|town)$/i, ''), zip: '' }));
    default: return undefined;
  }
}
async function zctaSets(st) {
  const out = {};
  for (const [zip, combos] of Object.entries(Z.states[st] || {})) {
    const m = {};
    for (const [k, w] of Object.entries(combos)) {
      const [county, place] = k.split('|');
      const r = await comboRate(st, county, place);
      if (r === undefined) return null;
      const key = r == null ? '?' : String(r6(r));
      m[key] = (m[key] || 0) + w;
    }
    out[zip] = m;
  }
  return out;
}

// ---- where each state's check comes from
const SRC = {
  SST: (st) => ({ name: `${st} rate and boundary file, Streamlined Sales Tax (${(SST.files || {})[st] || 'current quarter'})`, url: 'https://www.streamlinedsalestax.org/ratesandboundry/' }),
  IL: { name: 'Illinois Department of Revenue address-specific rate file (July 2026)', url: 'https://tax.illinois.gov/research/taxrates/machine-readable-files.html' },
  MO: { name: 'Missouri Department of Revenue rate and boundary databases, Q4 2026 (use tax rate)', url: 'https://dor.mo.gov/taxation/business/tax-types/sales-use/' },
  FL: { name: 'Florida DOR Form DR-15DSS discretionary sales surtax rates, 2026, by county', url: 'https://floridarevenue.com/taxes/taxesfees/Pages/discretionary.aspx' },
  PA: { name: 'Pennsylvania 6%, plus Allegheny County 1% and Philadelphia 2% (72 P.S. 7202, 72 P.S. 3152-B)', url: 'https://www.revenue.pa.gov/TaxTypes/SUT/Pages/default.aspx' },
  NY: { name: 'New York Publication 718, by county and city', url: 'https://www.tax.ny.gov/pubs_and_bulls/publications/sales/pub718.htm' },
  HI: { name: 'Hawaii Department of Taxation, county surcharge and maximum pass-on rate (4.712%; Kalawao 4.1666%)', url: 'https://tax.hawaii.gov/geninfo/countysurcharge/' },
  CA: { name: 'CDTFA Effective Sales and Use Tax Rates, October 2026, by city and county', url: 'https://www.cdtfa.ca.gov/taxes-and-fees/sales-use-tax-rates.htm' },
  AK: { name: 'Alaska Remote Seller Sales Tax Commission rate sheet', url: 'https://arsstc.org/business-sellers/tax-rates/' },
  CO: { name: 'Colorado DOR jurisdiction codes and rates (July to December 2026)', url: 'https://tax.colorado.gov/sales-tax-rates-and-jurisdiction-codes' },
  AL: { name: 'Alabama DOR local tax rates file, inside city limits', url: 'https://www.revenue.alabama.gov/sales-use/tax-rates/' },
  AZ: { name: 'Arizona DOR remote seller rate tables, by county and city', url: 'https://azdor.gov/business/transaction-privilege-tax/tax-rate-table' },
  SC: { name: 'South Carolina DOR ST-575 local rates, by county and city', url: 'https://dor.sc.gov/sales-use-tax-index/local-sales-taxes' },
  VA: { name: 'Virginia Tax locality rate table', url: 'https://www.tax.virginia.gov/sales-tax-rate-and-locality-code-lookup' },
  MS: { name: 'Mississippi 7% (Miss. Code 27-65-17); Jackson and Tupelo add their own tax', url: 'https://www.dor.ms.gov/business/sales-tax-rates' },
  ID: { name: 'Idaho 6% (Idaho Code 63-3619); resort cities add their own tax', url: 'https://tax.idaho.gov/taxes/sales-use/sales-tax/local-sales-tax/city-sales-tax/' },
};
// States whose law sets one rate for every address we can ship to.
const ZCTA_BASED = new Set(['FL', 'PA', 'NY', 'HI', 'CA', 'AK', 'CO', 'AL', 'AZ', 'SC', 'VA', 'MS', 'ID']);
const NAME_CHECK = new Set(['LA', 'TX', 'NM']);
const DISTRICT = /\b(EDD|TIF|TID|CID|SP|TR|DISTRICT|SUBDISTRICT|SPD|MTA|ESD|CCPD|CRIME|DEVELOPMENT|IMPROVEMENT|ZONE|TRIBAL|RESERVATION|NATION|PUEBLO)\b/;
const nameKey = (x) => String(x || '').toUpperCase().replace(/\b(CITY|TOWN|VILLAGE|PARISH|COUNTY|OF)\b/g, '').replace(/^SAINT /, 'ST ').replace(/[^A-Z]/g, '');
const RULE = {
  CT: [0.0635, 'Connecticut 6.35% statewide, no local sales tax (Conn. Gen. Stat. 12-408)', 'https://portal.ct.gov/drs/sales-tax/tax-information'],
  DC: [0.06, 'District of Columbia 6% general rate (D.C. Code 47-2002)', 'https://otr.cfo.dc.gov/page/sales-and-use-taxes'],
  IN: [0.07, 'Indiana 7% statewide, no local sales tax (IC 6-2.5-2-2)', 'https://www.in.gov/dor/business-tax/sales-tax/'],
  KY: [0.06, 'Kentucky 6% statewide, no local sales tax (KRS 139.200)', 'https://revenue.ky.gov/Business/Sales-Use-Tax/'],
  MA: [0.0625, 'Massachusetts 6.25% statewide, no local sales tax on goods (M.G.L. c. 64H, sec. 2)', 'https://www.mass.gov/guides/sales-and-use-tax'],
  MD: [0.06, 'Maryland 6% statewide, no local sales tax (Tax-General 11-104)', 'https://www.marylandcomptroller.gov/businesses/sales-and-use-tax.html'],
  ME: [0.055, 'Maine 5.5% statewide, no local sales tax (36 M.R.S. 1811)', 'https://www.maine.gov/revenue/taxes/sales-use-service-provider-tax'],
  MI: [0.06, 'Michigan 6% statewide, no local sales tax (MCL 205.52)', 'https://www.michigan.gov/taxes/business-taxes/sales-use-tax'],
  NJ: [0.06625, 'New Jersey 6.625% (N.J.S.A. 54:32B-3). The Salem County and Urban Enterprise Zone reduced rates apply only to sales by qualified sellers located in those areas, not to us', 'https://www.nj.gov/treasury/taxation/su_over.shtml'],
  RI: [0.07, 'Rhode Island 7% statewide, no local sales tax (R.I. Gen. Laws 44-18-18)', 'https://tax.ri.gov/tax-sections/sales-excise-taxes/sales-and-use-tax'],
  DE: [0, 'Delaware has no sales tax', 'https://revenue.delaware.gov/'],
  NH: [0, 'New Hampshire has no general sales tax', 'https://www.revenue.nh.gov/'],
  OR: [0, 'Oregon has no sales tax', 'https://www.oregon.gov/dor/'],
  MT: [0, 'Montana has no state sales tax; resort taxes apply only to sales by businesses inside the resort area (MCA 7-6-1503)', 'https://mtrevenue.gov/'],
  PR: [0.115, 'Puerto Rico sales and use tax (IVU): 10.5% state plus 1% municipal in every municipality, 11.5% everywhere (PR Internal Revenue Code secs. 4020.01 and 6080.14)', 'https://hacienda.pr.gov/'],
};
// Why the table can differ from the state, by state (shown with each fixed or split ZIP).
const WHY = {
  MO: 'We ship from outside Missouri, so Missouri vendor\'s use tax applies (state and local use taxes), not the local sales tax the table lists',
  HI: 'Hawaii\'s 4.5% general excise tax is due on the price including the tax passed on, so 4.712% is the rate that covers it (the Department\'s published maximum pass-on rate); the table lists the 4.5% tax rate',
};

const audit = []; const out = {}; const counts = {};
const note = (st, k) => { counts[st] = counts[st] || {}; counts[st][k] = (counts[st][k] || 0) + 1; };
for (const st of want) {
  let sets = null; let src = null;
  if (RULE[st]) { /* below */ }
  else if (SST[st]) { sets = SST[st]; src = SRC.SST(st); }
  else if (st === 'IL') { sets = ILMO.IL; src = SRC.IL; }
  else if (st === 'MO') { sets = ILMO.MO_USE; src = SRC.MO; }
  else if (SRC[st]) { sets = await zctaSets(st); src = SRC[st]; }
  for (const [zip, t] of Object.entries(table[st])) {
    const row = [t.rate, t.region, t.state, t.county, t.city, t.special];
    let status; let info = null; let detail = '';
    if (RULE[st]) {
      const [rate, why, url] = RULE[st];
      if (same(rate, t.rate)) status = 'rule';
      else { status = 'fixed'; info = { rate, src: why, url, why: `${why}. The table's ${pc(t.rate)} for "${t.region}" is not a rate any address in this ZIP pays.` }; }
    } else if ((!sets || !sets[zip]) && NAME_CHECK.has(st) && Z.states[st]?.[zip]) {
      // No rate data from the state (Louisiana publishes none without a login; Texas and New Mexico are
      // checked by street address when a quote runs). The Census still says which parishes or counties
      // and cities the ZIP covers, which shows when the table's single rate cannot be right for all of it.
      const combos = Object.entries(Z.states[st][zip]); const total = combos.reduce((x, [, w]) => x + w, 0);
      const real = combos.filter(([, w]) => w / total >= 0.02).map(([k]) => k);
      const names = new Set(); for (const k of real) { const [c, pl] = k.split('|'); names.add(nameKey(COUNTY_NAME(c))); if (pl) names.add(nameKey(PLACE_NAME(pl))); }
      const reg = nameKey(t.region);
      let why = '';
      if (DISTRICT.test(t.region)) why = `the table's ${pc(t.rate)} is the rate inside "${t.region}", a special district that covers only part of ZIP ${zip}`;
      else if (real.length > 1) why = `ZIP ${zip} covers ${real.length} different ${st === 'LA' ? 'parish' : 'county'} and city areas (Census 2020: ${real.map((k) => { const [c, pl] = k.split('|'); return pl ? PLACE_NAME(pl).replace(/ (city|town|village)$/, '') : COUNTY_NAME(c) + ' outside city limits'; }).join('; ')}), each with its own local tax, and the table gives one rate ("${t.region}")`;
      else if (![...names].some((n) => n && (n === reg || reg.startsWith(n) || n.startsWith(reg)))) why = `the table's ${pc(t.rate)} is for "${t.region}", but the Census places ZIP ${zip} in ${real.map((k) => { const [c, pl] = k.split('|'); return pl ? PLACE_NAME(pl) + ', ' + COUNTY_NAME(c) : COUNTY_NAME(c) + ' outside city limits'; }).join('; ')}`;
      if (why) { status = 'split'; info = { rates: [t.rate], src: 'Census Bureau 2020 ZIP code areas and city limits', url: 'https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html', why }; }
      else status = 'unchecked';
    } else if (!sets || !sets[zip]) {
      status = 'unchecked';
    } else {
      const m = fromCounts(sets[zip]);
      const total = Object.values(m).reduce((a, b) => a + b, 0);
      const unknown = (m['?'] || 0) / total;
      delete m['?'];
      // Every rate the state's data has anywhere in the ZIP counts, however small the area: the table
      // is only corrected when its rate appears nowhere in the ZIP.
      const rates = Object.entries(m).sort((a, b) => b[1] - a[1]).map(([r]) => +r);
      const tribal = /TRIBAL|RESERVATION|NATION|INDIAN|PUEBLO|RANCHERIA|COLONY/.test(t.region);
      if (!rates.length) status = 'unchecked';
      else if (rates.length === 1 && same(rates[0], t.rate) && unknown < 0.01) status = 'ok';
      else if (rates.length === 1 && unknown === 0 && !(tribal && ZCTA_BASED.has(st))) {
        status = 'fixed'; info = { rate: rates[0], src: src.name, url: src.url, why: WHY[st] || (st === 'AK' && rates[0] === 0 ? `The table's ${pc(t.rate)} is the local sales tax of ${t.region}, which is not on the Alaska Remote Seller Sales Tax Commission's rate sheet, the list of Alaska towns and boroughs that tax deliveries from sellers outside Alaska` : '') || `${src.name} gives ${pc(rates[0])} for every address in this ZIP; the table's ${pc(t.rate)} ("${t.region}") does not apply here` };
      } else {
        const all = [...rates]; if (!all.some((r) => same(r, t.rate))) all.push(t.rate);
        status = 'split';
        info = { rates: all, src: src.name, url: src.url, why: WHY[st] || (rates.length > 1 ? `${src.name} shows this ZIP covers places with different rates (${rates.map(pc).join(', ')})${rates.some((r) => same(r, t.rate)) ? '' : `; the table's ${pc(t.rate)} ("${t.region}") is not among them`}` : tribal && ZCTA_BASED.has(st) ? `the table's ${pc(t.rate)} is for ${t.region}; ${src.name} gives ${pc(rates[0])} outside it` : `${src.name} gives ${pc(rates[0])} for part of this ZIP and cannot price the rest; the table says ${pc(t.rate)} ("${t.region}")`) };
      }
      detail = Object.entries(fromCounts(sets[zip])).map(([r, w]) => `${r === '?' ? 'no rate' : pc(+r)} x${w}`).join('; ');
    }
    note(st, status);
    out[st + zip] = info ? [...row, status, info] : [...row, status];
    if (status === 'fixed' || status === 'split') audit.push({ st, zip, region: t.region, table: t.rate, status, use: status === 'fixed' ? info.rate : '', rates: info.rates || [info.rate], why: info.why, src: info.src, url: info.url, detail });
  }
}
const data = { month: month[0], label: new Date(Date.UTC(+month[0].slice(0, 4), +month[0].slice(4) - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }), files, zips: out };
fs.writeFileSync(path.join(ROOT, 'server/data/zip-table.json.gz'), zlib.gzipSync(JSON.stringify(data), { level: 9 }));
fs.writeFileSync(path.join(work, 'zip-audit.json'), JSON.stringify({ counts, audit }, null, 0));
let n = 0; for (const s of Object.values(table)) n += Object.keys(s).length;
console.log(`${files.length} files, ${n} ZIPs, month ${data.label}`);
for (const [st, c] of Object.entries(counts)) console.log(st, JSON.stringify(c));
