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
const AZ = load('az-rsmp.json');
const r6 = (n) => Math.round(n * 1e6) / 1e6;

// "Mount Pleasant town" -> "MOUNTPLEASANT"; "Lake City city" -> "LAKECITY".
const placeKey = (censusName) => String(censusName || '').replace(/\s+(city|town|village|borough)$/i, '').toUpperCase().replace(/^MT\.? /, 'MOUNT ').replace(/^ST\.? /, 'SAINT ').replace(/[^A-Z]/g, '');
const tableKey = (name) => String(name || '').toUpperCase().replace(/^MT\.? /, 'MOUNT ').replace(/^ST\.? /, 'SAINT ').replace(/[^A-Z]/g, '');
// The Census places the address outside every city, but the city typed has its own tax: city limits
// change (new towns such as San Tan Valley, AZ, annexations), so a person checks.
const outsideButNamed = (geo, addr, names) => !geo.place && addr && names.has(tableKey(addr.city));
const countyName = (geo) => String(geo.county || '').replace(/ (County|city)$/i, '').trim();

// South Carolina DOR ST-575: every municipality (by county) and every county outside city limits.
const SC_PLACES = new Map(Object.entries(SC.places).map(([k, v]) => [tableKey(k), v]));
function southCarolina(geo, addr) {
  const county = countyName(geo).toUpperCase();
  const typed = !geo.place && addr ? SC_PLACES.get(tableKey(addr.city))?.[county] : null;
  if (typed && typed.rate !== SC.unincorporated[county]?.rate) return { block: `The Census Bureau places this address outside ${addr.city} city limits, where the rate is different. Check with the city whether it is inside` };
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
function mississippi(geo, addr) {
  const city = placeKey(geo.place) || (addr && MS_BLOCK[tableKey(addr.city)] ? tableKey(addr.city) : '');
  if (MS_BLOCK[city]) return { block: `${MS_BLOCK[city]} (Mississippi DOR, Tourism and Economic Development Taxes)`, lookup: 'https://www.dor.ms.gov/business/sales-and-use-tax/tourism-and-economic-development-taxes' };
  return { rate: 0.07, jurisdiction: `${geo.place ? geo.place.replace(/\s+(city|town|village)$/i, '') + ', ' : ''}${geo.county}, Mississippi`, parts: [{ kind: 'state', name: 'Mississippi', rate: 0.07 }], source: 'Mississippi 7% (Miss. Code 27-65-17, use tax 27-67-5); Mississippi DOR lists no other local tax on general sales in this city or county (Tourism and Economic Development Taxes page)' };
}

// Idaho State Tax Commission "City Sales Taxes": only these resort cities add a local sales tax,
// each with its own base, so an address inside them goes to a person. Everywhere else 6%.
const ID_CITIES = ['Bellevue', 'Bonners Ferry', 'Cascade', 'Crouch', 'Donnelly', 'Driggs', 'Hailey', 'Harrison', 'Irwin', 'Kellogg', 'Ketchum', 'Lava Hot Springs', 'Mackay', 'McCall', 'Ponderay', 'Riggins', 'Salmon', 'Sandpoint', 'Stanley', 'Sun Valley', 'Swan Valley', 'Tetonia', 'Victor'];
const ID_SET = new Set(ID_CITIES.map(tableKey));
function idaho(geo, addr) {
  if (outsideButNamed(geo, addr, ID_SET)) return { block: `The Census Bureau places this address outside ${addr.city} city limits, but ${addr.city} has its own local sales tax. Check with the city whether it is inside`, lookup: 'https://tax.idaho.gov/taxes/sales-use/sales-tax/local-sales-tax/city-sales-tax/' };
  if (ID_SET.has(placeKey(geo.place))) return { block: `${geo.place.replace(/\s+city$/i, '')} is an Idaho resort city with its own local sales tax (Idaho State Tax Commission, City Sales Taxes); ask the city for its rate`, lookup: 'https://tax.idaho.gov/taxes/sales-use/sales-tax/local-sales-tax/city-sales-tax/' };
  return { rate: 0.06, jurisdiction: `${geo.place ? geo.place.replace(/\s+city$/i, '') + ', ' : ''}${geo.county}, Idaho`, parts: [{ kind: 'state', name: 'Idaho', rate: 0.06 }], source: 'Idaho 6% (Idaho Code 63-3619); not one of the resort cities with a local sales tax (Idaho State Tax Commission, City Sales Taxes); auditorium district taxes apply to lodging only' };
}

// Hawaii has no sales tax: the general excise tax (4% + 0.5% county surcharge) is due from the seller
// on its gross income, and an amount added to the invoice for the tax is itself gross income
// (HRS 237-13; Department of Taxation, County Surcharge page). Adding 4.712% of the price is the
// only figure that exactly covers the tax this sale creates: 0.045 / (1 - 0.045) = 4.712%, the
// rate the Department publishes as the maximum that may be passed on. Kalawao has no surcharge listed.
const HI_COUNTY = { 15001: 'County of Hawaii', 15003: 'City and County of Honolulu', 15007: 'County of Kauai', 15009: 'County of Maui' };
function hawaii(geo) {
  const name = HI_COUNTY[geo.countyFips];
  if (!name) return { block: `${geo.county || 'This county'} has no published Hawaii pass-on rate in our table`, lookup: 'https://tax.hawaii.gov/geninfo/countysurcharge/' };
  return { rate: 0.04712, jurisdiction: `${name}, Hawaii`, parts: [{ kind: 'state', name: 'Hawaii general excise tax 4% + 0.5% county surcharge, passed on at the published maximum', rate: 0.04712 }], source: 'Hawaii Department of Taxation, County Surcharge on General Excise and Use Tax: 4.5% general excise tax is due on the price including the amount passed on, which makes it 4.712% of the price (the published maximum pass-on rate, through 31 Dec 2030)' };
}

// Arizona DOR remote seller rate tables: state + county (Table 1, business code 605) plus the city
// (Table 2). Some cities tax only part of a single expensive item at the full city rate; that is
// returned as azSingleItem and applied per item. Reservations and the downtown Phoenix stadium
// district have their own codes, so a person checks them.
const AZ_COUNTY = { Apache: 'APA', Cochise: 'COH', Coconino: 'COC', Gila: 'GLA', Graham: 'GRA', Greenlee: 'GRN', 'La Paz': 'LAP', Maricopa: 'MAR', Mohave: 'MOH', Navajo: 'NAV', Pima: 'PMA', Pinal: 'PNL', 'Santa Cruz': 'STC', Yavapai: 'YAV', Yuma: 'YMA' };
const AZ_CITIES = new Map(Object.entries(AZ.cities).filter(([n]) => !/Special/i.test(n)).map(([n, v]) => [tableKey(n), { ...v, name: n }]));
const AZ_LOOKUP = 'https://azdor.gov/business/transaction-privilege-tax/tax-rate-table';
function arizona(geo, addr) {
  if (geo.reservation) return { block: `${geo.reservation} is an Indian reservation, which has its own Arizona tax code`, lookup: AZ_LOOKUP };
  const code = AZ_COUNTY[countyName(geo)];
  const base = AZ.county[code];
  if (!base) return { block: `${geo.county} is not on Arizona's rate table`, lookup: AZ_LOOKUP };
  if (outsideButNamed(geo, addr, new Set(AZ_CITIES.keys()))) return { block: `The Census Bureau places this address outside ${addr.city} town limits, but ${addr.city} has its own city tax (Arizona DOR rate table). Check it with the Arizona tax rate look-up`, lookup: AZ_LOOKUP };
  const city = geo.place ? AZ_CITIES.get(placeKey(geo.place)) : null;
  if (geo.place && !city) return { block: `${geo.place} is not on Arizona's remote seller rate table`, lookup: AZ_LOOKUP };
  if (city?.unreadable) return { block: `Arizona's ${AZ.source} prints ${city.name} unreadably`, lookup: AZ_LOOKUP };
  if (city?.code === 'PX' && /^85004/.test(addr?.zip || '')) return { block: 'Downtown Phoenix may be in the County Stadium District, which Arizona says to check with its rate look-up', lookup: AZ_LOOKUP };
  const cityRate = city ? city.rate : 0;
  const parts = [{ kind: 'state', name: 'Arizona', rate: 0.056 }, ...(base > 0.056 ? [{ kind: 'county', name: geo.county, rate: r6(base - 0.056) }] : []), ...(city ? [{ kind: 'city', name: city.name, rate: cityRate }] : [])];
  return { rate: r6(base + cityRate), jurisdiction: `${city ? city.name + ', ' : ''}${geo.county}, Arizona`, parts, source: `${AZ.source}, ${code}${city ? ' + ' + city.code : ''}`, ...(city?.singleOver ? { azSingleItem: { cityRate, over: city.singleOver, overRate: city.singleRate, city: city.name } } : {}) };
}

export const LOCAL_TABLES = { AZ: arizona, SC: southCarolina, VA: virginia, MS: mississippi, ID: idaho, HI: hawaii };
export function localTable(state, geo, addr) {
  const fn = LOCAL_TABLES[state];
  return fn && geo?.found ? fn(geo, addr) : null;
}
