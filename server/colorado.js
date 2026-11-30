// Colorado local sales tax from the Colorado Department of Revenue's jurisdiction code and rate
// list (server/data/co-rates.json, built by tools/tax-tables/co_rates.py; published twice a year,
// no login). Each row of the list is one tax location: a city in one county, a county's
// unincorporated area, or an area inside a special district (RTD, cultural, fire, metropolitan,
// local improvement districts and others) with its total rate.
//
// The list has no map, so an address is matched only where the Census city and county leave
// exactly one possible row:
//   - inside a city: the city has one row in that county and no rows for parts of the city
//     ("AURORA (CD ONLY)", "COLORADO SPRINGS (COMMERCIAL AERONAUTICAL ZONE)", "... LID", "... PIF");
//   - outside city limits: the county has one unincorporated row and no rows for special district
//     areas, unincorporated towns or towns without a city tax, which the Census cannot tell apart.
// Everything else blocks, and server/tax.js also asks for a second source that agrees.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
let DATA = null;
const data = () => (DATA ||= JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'co-rates.json'), 'utf8')));
export const CO_LOOKUP = 'https://salestaxlookup.colorado.gov/';
export const coSource = () => data().source;

const up = (s) => String(s || '').toUpperCase().replace(/[.']/g, '').replace(/\s+/g, ' ').trim();
// Row names: drop "(MAIL VIA ...)", which only says which post office serves the town.
const rowName = (s) => up(s).replace(/\s*\(MAIL VIA [^)]*\)\s*$/, '').trim();
const countyOf = (s) => up(s).replace(/\s*\(.*$/, '').trim(); // "SUMMIT (BRECKENRIDGE IGA)" -> SUMMIT
const ALIAS = { 'CHERRY HILLS VILLAGE': 'CHERRY HILLS VLG', WILLIAMSBURG: 'WILLAMSBURG' };
const LABEL = { State: 'Colorado', County: 'County', City: 'City', RTD: 'Regional Transportation District', CD: 'Scientific and Cultural Facilities District', RTA: 'Rural Transportation Authority', FPD: 'Fire Protection District', MTS: 'Mass Transit', HSD: 'Health Services District', PSI: 'Public Safety Improvements', ECD: 'Early Childhood District', MDT: 'Metropolitan District', LID: 'Local Improvement District', MHA: 'Multi-Jurisdictional Housing Authority', AD: 'Ambulance District' };
const KIND = { State: 'state', County: 'county', City: 'city' };

/** geo: Census match {county, place}; date 'YYYY-MM-DD'. Returns {rate, parts, jurisdiction, row} or {block}. */
export function coloradoRate(geo, date) {
  const d = data();
  if (date && (date < d.validFrom || date > d.validThrough)) return { block: `the state's rate list on file covers ${d.validFrom} to ${d.validThrough}, not ${date}` };
  const county = up(geo.county).replace(/ COUNTY$/, '');
  const inCounty = d.rows.filter((r) => countyOf(r.county) === county);
  if (!inCounty.length) return { block: `${geo.county} is not in the state's rate list` };
  const place = String(geo.place || '');
  const cdp = / CDP$/i.test(place);
  const city = place && !cdp ? up(place.replace(/ (city|town)$/i, '')) : '';
  let row;
  if (city) {
    const name = ALIAS[city] || city;
    const re = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Z])`);
    let cand = inCounty.filter((r) => re.test(rowName(r.name)));
    const plain = cand.filter((r) => rowName(r.name) === name);
    // A longer name with no city tax ("PUEBLO WEST") is a separate unincorporated place, not part of a city that taxes.
    if (plain.length === 1 && plain[0].parts.some((p) => p.type === 'City')) cand = cand.filter((r) => r === plain[0] || r.parts.some((p) => p.type === 'City'));
    if (!cand.length) return { block: `${place.replace(/ (city|town)$/i, '')} is not listed for ${geo.county} in the state's rate list` };
    if (cand.length > 1 || !plain.length) return { block: `the state lists ${cand.length > 1 ? 'more than one rate area' : 'only special areas'} for ${place.replace(/ (city|town)$/i, '')} in ${geo.county} (${cand.map((r) => r.name).join('; ')}), and no public map shows which one the address is in` };
    row = plain[0];
  } else {
    const uninc = inCounty.filter((r) => /UNINCORPORATED/.test(up(r.name)));
    const other = inCounty.filter((r) => !uninc.includes(r) && !r.parts.some((p) => p.type === 'City'));
    if (!uninc.length && !other.length) return { block: `the state's list has no area outside city limits in ${geo.county}` };
    if (uninc.length !== 1 || other.length) return { block: `outside city limits, ${geo.county} has more than one rate area (${[...uninc, ...other].map((r) => r.name).join('; ')}), and no public map shows which one the address is in` };
    row = uninc[0];
  }
  if (row.partsDisagree) return { block: `the state's list gives ${row.name} a total rate that its own parts do not add up to` };
  const where = city ? `${place.replace(/ (city|town)$/i, '')}, ${geo.county}` : `${geo.county} (outside city limits)`;
  return {
    rate: row.rate, row,
    parts: row.parts.map((p) => ({ kind: KIND[p.type] || 'district', name: p.type === 'County' ? geo.county : p.type === 'City' ? (row.homeRule ? `${titleCase(rowName(row.name))} (home-rule city, collects its own tax)` : titleCase(rowName(row.name))) : (LABEL[p.type] || p.type), rate: p.rate })),
    jurisdiction: `${where}, Colorado (location code ${row.code})`,
  };
}
const titleCase = (s) => String(s).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
