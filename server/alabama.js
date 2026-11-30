// Alabama local sales tax from the Alabama Department of Revenue's own monthly rate file
// (server/data/al-rates.json, built by tools/tax-tables/al_rates.py). Rate = 4% state + the city's
// rate + the county taxes the file lists for that city in the address's county.
//
// What blocks (a person checks the city's or county's own rate):
//   - the Census city name cannot be matched to exactly one city in the file;
//   - the city has special districts inside it (Spanish Fort);
//   - the city's sales tax and sellers use tax differ. Advanced Navigation Corp. is located in
//     Huntsville, and the state says sellers use tax applies to sellers located outside the taxing
//     area, so outside Huntsville the two rates must agree for the rate to be certain;
//   - outside city limits, any city within 3 miles: Alabama cities may tax in a police jurisdiction
//     up to 3 miles beyond their limits (Code of Ala. 11-40-10), and no map of those lines exists;
//   - a county tax whose area cannot be read from its name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
let DATA = null;
const data = () => (DATA ||= JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'al-rates.json'), 'utf8')));
export const AL_SOURCE = 'Alabama Department of Revenue local tax rates file';
export const AL_LOOKUP = 'https://www.revenue.alabama.gov/sales-use/tax-rates/';

// Census names that the state file spells differently.
const ALIAS = { MADISON: ['MADISON CITY'], 'LA FAYETTE': ['LAFAYETTE'], 'OWENS CROSS ROADS': ['OWENS CROSS RD'], FAIRFIELD: ['FAIRFIELD S&U'], SAMSON: ['SAMSON SALES'], WESTOVER: ['WESTOVER SALES & USE'], GENEVA: ['GENEVA CITY'], TALLADEGA: ['TALLADEGA CITY'], TUSCALOOSA: ['TUSCALOOSA CITY'], 'PHENIX CITY': ['PHENIX CITY WITHIN LEE CO', 'PHENIX CITY WITHIN RUSSELL CO'], TALLASSEE: ['TALLASSEE WITHIN ELMORE CO', 'TALLASSEE WITHIN TALLAPOOSA CO'] };
// Taxing places the Census does not list as cities: an address there blocks.
const NOT_CENSUS_CITIES = ['FREDONIA', 'KILPATRICK', 'PINE LEVEL'];
const DISTRICT_CITIES = { 'SPANISH FORT': 'Spanish Fort has special tax districts inside the city (Eastern Shore and Town Center)' };
const SELLER_CITY = 'HUNTSVILLE'; const SELLER_COUNTY = 45; // Advanced Navigation Corp., Huntsville, Madison County

const key = (s) => String(s || '').replace(/ (city|town|CDP)$/i, '').replace(/[.']/g, '').toUpperCase().trim();
const pct = (n) => `${Number((n * 100).toFixed(4))}%`;
// Alabama county FIPS codes are the counties in alphabetical order, numbered 1, 3, 5...; the state
// file numbers them 1, 2, 3... in the same order (Autauga 001 = 1, Madison 089 = 45, Winston 133 = 67).
const countyNo = (fips) => (Number(String(fips).slice(2)) + 1) / 2;

/** geo = Census match {countyFips, county, place}; nearbyCities(miles) returns Census city names near the address. */
export async function alabamaRate(geo, typedCity, nearbyCities) {
  const d = data();
  const cn = countyNo(geo.countyFips);
  const county = d.counties[String(cn)];
  if (!county) return { none: `${geo.county} is not in the state file` };
  const parts = [{ kind: 'state', name: 'Alabama', rate: 0.04 }];
  const pk = key(geo.place);
  if (pk) {
    if (DISTRICT_CITIES[pk]) return { block: DISTRICT_CITIES[pk] };
    const names = ALIAS[pk] || [pk];
    let cand = Object.entries(d.cities).filter(([, c]) => names.includes(c.name));
    if (cand.length > 1) cand = cand.filter(([, c]) => !/ WITHIN /.test(c.name) || c.name.includes(` WITHIN ${String(geo.county).replace(/ County$/i, '').toUpperCase()} CO`));
    if (cand.length !== 1) return { block: cand.length ? `${geo.place} is listed more than once in the state file` : `${geo.place} is not in the state's local rate file` };
    const [code, city] = cand[0];
    // The file lists, for each city, the county taxes for the city and for its police jurisdiction.
    // Inside the city: a county tax for city limits ("CL") replaces the general county tax; police
    // jurisdiction taxes never apply. (Checked: Tuscaloosa, Mobile, Anniston 10%, Huntsville 9%.)
    const listed = city.countyCodes.map((cc) => county.find((x) => x.code === cc)).filter(Boolean);
    if (listed.some((x) => x.area == null && x.st)) return { block: `a ${geo.county} tax listed for ${geo.place} does not say where it applies` };
    const inCounty = listed.some((x) => x.area === 'cl') ? listed.filter((x) => x.area === 'cl') : listed.filter((x) => x.area !== 'pj');
    // A county tax named for unincorporated areas, or for "all but N cities", cannot be placed inside
    // a city from its name alone: block rather than guess. "EXC CL HUNTSVILLE" names the one city it skips.
    const unclear = inCounty.filter((x) => x.st && (/UNINC/.test(x.name) || (/\bEXC\b/.test(x.name) && !/\bEXC CL [A-Z]/.test(x.name)) || (/\bEXC CL ([A-Z ]+)$/.exec(x.name)?.[1] || '').startsWith(city.name.replace(/ CITY$/, ''))));
    if (unclear.length) return { block: `whether ${unclear.map((x) => titleCase(x.name)).join(' and ')} applies inside ${geo.place} cannot be read from the state file` };
    const sum = (k) => (city[k] ?? 0) + inCounty.reduce((a, x) => a + (x[k] ?? 0), 0);
    const st = sum('st') / 100; const su = sum('su') / 100;
    const atSeller = pk === SELLER_CITY && cn === SELLER_COUNTY;
    if (!atSeller && Math.abs(st - su) > 1e-9) return { block: `${geo.place} has a sales tax rate (${pct(0.04 + st)} in all) and a different sellers use tax rate (${pct(0.04 + su)}); which one applies to a delivery from Huntsville needs the city's answer` };
    parts.push({ kind: 'city', name: `${titleCase(city.name)} (${code})`, rate: (city.st ?? 0) / 100 });
    for (const x of inCounty) if (x.st) parts.push({ kind: 'county', name: `${titleCase(x.name)} (${x.code})`, rate: x.st / 100 });
    return { rate: +(0.04 + st).toFixed(6), parts, jurisdiction: `${geo.place.replace(/ (city|town)$/, '')}, ${geo.county}, Alabama`, how: atSeller ? 'sales tax (seller located here)' : 'sales tax and sellers use tax rates agree' };
  }
  // Outside city limits.
  if (NOT_CENSUS_CITIES.includes(key(typedCity))) return { block: `${typedCity} levies its own tax but the Census Bureau has no city boundary for it` };
  const near = await nearbyCities(3);
  if (near == null) return { block: 'the Census Bureau city map could not be reached to check for nearby cities' };
  if (near.length) return { block: `the address is outside city limits but within 3 miles of ${near.join(', ')}, where a city police jurisdiction tax may apply` };
  if (county.some((x) => x.area == null && x.st)) return { block: `a ${geo.county} tax in the state file does not say where it applies` };
  const uninc = county.filter((x) => x.area === 'uninc');
  const st = uninc.reduce((a, x) => a + (x.st ?? 0), 0) / 100; const su = uninc.reduce((a, x) => a + (x.su ?? 0), 0) / 100;
  if (cn !== SELLER_COUNTY && Math.abs(st - su) > 1e-9) return { block: `${geo.county} has a sales tax rate and a different sellers use tax rate for unincorporated areas` };
  for (const x of uninc) if (x.st) parts.push({ kind: 'county', name: `${titleCase(x.name)} (${x.code})`, rate: x.st / 100 });
  return { rate: +(0.04 + st).toFixed(6), parts, jurisdiction: `${geo.county} (outside city limits), Alabama`, unincorporated: true };
}
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bCo\b/g, 'County').replace(/\bCl\b/g, 'city limits').replace(/\bExc\b/g, 'except');
export const alabamaMonth = () => data().month;
