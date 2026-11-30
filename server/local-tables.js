// Official state tables applied to the county and incorporated city the US Census Bureau
// places a street address in. One function per state; each returns
//   {rate, parts, jurisdiction, source}   a confirmed rate from the state's own table, or
//   {block: reason, lookup?}              the state's own data says this place needs a human, or
//   null                                  no table for this state.
// Census "Incorporated Places" are real city and town limits (no census-designated places),
// which is what these state tables are keyed on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(fs.readFileSync(path.join(DIR, 'data', f), 'utf8'));
const SC = load('sc-st575.json');
const VA = load('va-rates.json');
const r6 = (n) => Math.round(n * 1e6) / 1e6;

// "Mount Pleasant town" -> "MOUNTPLEASANT"; "Lake City city" -> "LAKECITY".
const placeKey = (censusName) => String(censusName || '').replace(/\s+(city|town|village|borough)$/i, '').toUpperCase().replace(/^MT\.? /, 'MOUNT ').replace(/^ST\.? /, 'SAINT ').replace(/[^A-Z]/g, '');
const tableKey = (name) => String(name || '').toUpperCase().replace(/^MT\.? /, 'MOUNT ').replace(/^ST\.? /, 'SAINT ').replace(/[^A-Z]/g, '');
const countyName = (geo) => String(geo.county || '').replace(/ (County|city)$/i, '').trim();

// South Carolina DOR ST-575: every municipality (by county) and every county outside city limits.
const SC_PLACES = new Map(Object.entries(SC.places).map(([k, v]) => [tableKey(k), v]));
function southCarolina(geo) {
  const county = countyName(geo).toUpperCase();
  const row = geo.place ? SC_PLACES.get(placeKey(geo.place))?.[county] : SC.unincorporated[county];
  if (!row) return { block: geo.place ? `${geo.place} (${geo.county}) is not on South Carolina's ST-575 rate list` : `${geo.county} is not on South Carolina's ST-575 rate list` };
  const where = geo.place ? `${geo.place.replace(/\s+(city|town)$/i, '')}, ${geo.county}` : `${geo.county}, outside city limits`;
  const local = r6(row.rate - 0.06);
  return { rate: row.rate, jurisdiction: `${where}, South Carolina`, parts: [{ kind: 'state', name: 'South Carolina', rate: 0.06 }, ...(local ? [{ kind: 'local', name: `Local taxes: ${row.codes}`, rate: local }] : [])], source: `${SC.source}, row "${geo.place ? geo.place.replace(/\s+(city|town)$/i, '') : 'Unincorporated'} / ${countyName(geo)}"` };
}

// Virginia Tax rate table by county or independent city (Census county FIPS = Virginia's locality code).
function virginia(geo) {
  const row = VA.localities[geo.countyFips];
  if (!row) return { block: `${geo.county} (${geo.countyFips}) is not on Virginia Tax's locality rate table` };
  return { rate: row.rate, jurisdiction: `${row.name}, Virginia`, parts: [{ kind: 'state', name: 'Virginia (state and statewide local)', rate: 0.053 }, ...(row.rate > 0.053 ? [{ kind: 'local', name: `${row.name} regional and local`, rate: r6(row.rate - 0.053) }] : [])], source: `${VA.source}, locality ${geo.countyFips} ${row.name}` };
}

// Mississippi DOR "Tourism and Economic Development Taxes": the only local taxes on general
// sales are Jackson's 1% Special Infrastructure Tax and Tupelo's 0.25% Water Procurement Tax.
// Both have their own exemption rules, so those two cities go to a person. Use tax = sales tax rate (27-67-5).
const MS_BLOCK = { JACKSON: 'Jackson adds a 1% Special Infrastructure Tax with its own exemptions', TUPELO: 'Tupelo adds a 0.25% Water Procurement Facility Tax' };
function mississippi(geo) {
  const city = placeKey(geo.place);
  if (MS_BLOCK[city]) return { block: `${MS_BLOCK[city]} (Mississippi DOR, Tourism and Economic Development Taxes)`, lookup: 'https://www.dor.ms.gov/business/sales-and-use-tax/tourism-and-economic-development-taxes' };
  return { rate: 0.07, jurisdiction: `${geo.place ? geo.place.replace(/\s+(city|town|village)$/i, '') + ', ' : ''}${geo.county}, Mississippi`, parts: [{ kind: 'state', name: 'Mississippi', rate: 0.07 }], source: 'Mississippi 7% (Miss. Code 27-65-17, use tax 27-67-5); Mississippi DOR lists no other local tax on general sales in this city or county (Tourism and Economic Development Taxes page)' };
}

// Idaho State Tax Commission "City Sales Taxes": only these resort cities add a local sales tax,
// each with its own base, so an address inside them goes to a person. Everywhere else 6%.
const ID_CITIES = ['Bellevue', 'Bonners Ferry', 'Cascade', 'Crouch', 'Donnelly', 'Driggs', 'Hailey', 'Harrison', 'Irwin', 'Kellogg', 'Ketchum', 'Lava Hot Springs', 'Mackay', 'McCall', 'Ponderay', 'Riggins', 'Salmon', 'Sandpoint', 'Stanley', 'Sun Valley', 'Swan Valley', 'Tetonia', 'Victor'];
const ID_SET = new Set(ID_CITIES.map(tableKey));
function idaho(geo) {
  if (ID_SET.has(placeKey(geo.place))) return { block: `${geo.place.replace(/\s+city$/i, '')} is an Idaho resort city with its own local sales tax (Idaho State Tax Commission, City Sales Taxes); ask the city for its rate`, lookup: 'https://tax.idaho.gov/taxes/sales-use/sales-tax/local-sales-tax/city-sales-tax/' };
  return { rate: 0.06, jurisdiction: `${geo.place ? geo.place.replace(/\s+city$/i, '') + ', ' : ''}${geo.county}, Idaho`, parts: [{ kind: 'state', name: 'Idaho', rate: 0.06 }], source: 'Idaho 6% (Idaho Code 63-3619); not one of the resort cities with a local sales tax (Idaho State Tax Commission, City Sales Taxes); auditorium district taxes apply to lodging only' };
}

// Hawaii general excise tax is on the seller and may be passed on. The Department of Taxation
// publishes the maximum pass-on rate: 4.712% where the county has the 0.5% surcharge (Honolulu,
// Hawaii, Kauai, Maui counties, through 2030). Kalawao has no published surcharge: a person decides.
const HI_COUNTY = { 15001: 'County of Hawaii', 15003: 'City and County of Honolulu', 15007: 'County of Kauai', 15009: 'County of Maui' };
function hawaii(geo) {
  const name = HI_COUNTY[geo.countyFips];
  if (!name) return { block: `${geo.county || 'This county'} has no published Hawaii pass-on rate in our table`, lookup: 'https://tax.hawaii.gov/geninfo/countysurcharge/' };
  return { rate: 0.04712, jurisdiction: `${name}, Hawaii`, parts: [{ kind: 'state', name: 'Hawaii general excise tax 4% + 0.5% county surcharge, passed on at the published maximum', rate: 0.04712 }], source: 'Hawaii Department of Taxation, County Surcharge on General Excise and Use Tax: maximum pass-on rate 4.7120% (effective through 31 Dec 2030)' };
}

export const LOCAL_TABLES = { SC: southCarolina, VA: virginia, MS: mississippi, ID: idaho, HI: hawaii };
export function localTable(state, geo) {
  const fn = LOCAL_TABLES[state];
  return fn && geo?.found ? fn(geo) : null;
}
