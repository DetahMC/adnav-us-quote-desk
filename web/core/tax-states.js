// Sales and use tax, state by state: one place that says, for every place we can ship to,
// whether tax applies, where the rate on the quote comes from, whether shipping is taxed,
// and any rule that changes the amount. The quote's tax card and Settings > Sales tax both
// read this table, and tests/tax-states.test.mjs checks it against the server's lookup code
// so the two cannot drift apart.
//
// Our rule (Sean, 30 Nov 2026): every state with a sales tax gets the full rate for the
// delivery address, unless the customer says it is exempt. What we collect is called sales tax
// in some states and seller's use tax in others; the customer pays the same rate either way.
import { SHIPPING_TAX } from './shipping-tax.js';

// How the rate on the quote is found.
const AUTO = 'auto';       // confirmed automatically from official data for the street address
const PARTLY = 'partly';   // automatic, except the places named in `gaps`, which block
const MANUAL = 'manual';   // not automatic yet: the quote blocks until the rate is entered from the official lookup
const NONE = 'none';       // no sales tax: nothing to charge

const S = (name, stateRate, local, how, source, extra = {}) => ({ name, stateRate, local, how, source, ...extra });

export const TAX_STATES = {
  AL: S('Alabama', 0.04, 'county and city (many cities and counties run their own tax)', PARTLY, 'Alabama Department of Revenue local rate file (monthly)', { gaps: 'Addresses outside city limits within 3 miles of a city (police jurisdiction taxes); cities whose sales tax and sellers use tax rates differ; Spanish Fort (special districts); county taxes the file does not place clearly.', lookup: 'https://www.revenue.alabama.gov/sales-use/tax-rates/', special: ['Cities can also tax in their police jurisdiction up to 3 miles outside city limits.', 'Outside Huntsville, a city\'s sellers use tax can apply instead of its sales tax; the quote confirms the rate only where the two are the same.'] }),
  AK: S('Alaska', 0, 'city and borough only (no state sales tax)', PARTLY, 'Alaska Remote Seller Sales Tax Commission rate sheet (monthly), with each town\'s tax caps', { gaps: 'Towns with seasonal rates (Sitka, Ketchikan city, Skagway, Craig, Seldovia, Pelican, Chignik, Excursion Inlet) and Haines Borough (townsite and rural rates differ).', lookup: 'https://arsstc.org/business-sellers/tax-rates/', special: ['Many towns tax only the first part of each item or of the sale (for example Homer and the Kenai Peninsula Borough: the first $500). The caps are applied automatically. Where an item cap makes the tax depend on how shipping is spread over the items, the quote shows both amounts and asks.'] }),
  AZ: S('Arizona', 0.056, 'county and city', PARTLY, 'Arizona DOR transaction privilege tax rate table', { gaps: 'Addresses on Indian reservations (their own tax codes).', special: ['Some cities tax only part of a single expensive item at the full city rate (applied automatically).'] }),
  AR: S('Arkansas', 0.065, 'county and city', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  CA: S('California', 0.0725, 'district taxes (county, city and special districts)', AUTO, 'CDTFA address lookup (official)'),
  CO: S('Colorado', 0.029, 'county, city and special districts; home-rule cities run their own tax', PARTLY, 'Colorado Department of Revenue jurisdiction codes and rates (twice a year), with city limits checked on the Census Bureau and state municipal boundary maps', { gaps: 'Cities the state splits into more than one rate area (for example Aurora, Colorado Springs, Lakewood, Littleton, Broomfield), unincorporated areas of counties with special districts, and addresses within about 50 m of city limits.', lookup: 'https://salestaxlookup.colorado.gov/', special: ['Home-rule cities (Denver, Aurora, Boulder and others) set their own rules and collect their own tax; the rate on the quote includes their tax.'] }),
  CT: S('Connecticut', 0.0635, 'none', AUTO, 'one statewide rate'),
  DE: S('Delaware', 0, 'none', NONE, 'no sales tax'),
  DC: S('District of Columbia', 0.06, 'none', AUTO, 'one rate for the District'),
  FL: S('Florida', 0.06, 'county surtax', AUTO, 'Florida DOR county surtax table (DR-15DSS)', { special: ['County surtax applies only to the first $5,000 of each item (applied automatically).'] }),
  GA: S('Georgia', 0.04, 'county and special districts', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  HI: S('Hawaii', 0.04, 'county surcharge', AUTO, 'Hawaii DOT county surcharge and pass-on rates', { special: ['Hawaii taxes the seller (4% general excise tax plus 0.5% county surcharge). The quote passes it on at 4.712%, the maximum the Department of Taxation publishes, which exactly covers the tax this sale creates.'] }),
  ID: S('Idaho', 0.06, 'resort cities only', PARTLY, 'Idaho State Tax Commission', { gaps: 'The resort cities with their own local sales tax.' }),
  IL: S('Illinois', 0.0625, 'county, city and special districts', AUTO, 'Illinois DOR address rate file (refreshed twice a year)', { gaps: 'Addresses the state file lists twice at different rates block, with both rates shown.' }),
  IN: S('Indiana', 0.07, 'none', AUTO, 'one statewide rate'),
  IA: S('Iowa', 0.06, 'local option', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  KS: S('Kansas', 0.065, 'county and city', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  KY: S('Kentucky', 0.06, 'none', AUTO, 'one statewide rate'),
  LA: S('Louisiana', 0.05, 'parish, city, school, fire, hospital and economic development districts; each parish collects its own tax', MANUAL, '', { lookup: 'https://remotesellers.louisiana.gov/', special: ['The Remote Sellers Commission lists a rate for every local "domicile" (Domicile Rate Listing), but no public map says which domicile a street address is in: big cities contain several development districts at different rates. Enter the rate from the parish collector.'] }),
  ME: S('Maine', 0.055, 'none', AUTO, 'one statewide rate'),
  MD: S('Maryland', 0.06, 'none', AUTO, 'one statewide rate'),
  MA: S('Massachusetts', 0.0625, 'none', AUTO, 'one statewide rate'),
  MI: S('Michigan', 0.06, 'none', AUTO, 'one statewide rate'),
  MN: S('Minnesota', 0.06875, 'county, city and special districts', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  MS: S('Mississippi', 0.07, 'a few cities (tourism and economic development taxes)', PARTLY, 'Mississippi DOR', { gaps: 'Jackson and Tupelo, which add their own tax.' }),
  MO: S('Missouri', 0.04225, 'county, city and special districts', PARTLY, 'Missouri DOR rate and boundary databases (quarterly), use tax rate', { gaps: 'Addresses the state file does not list, in ZIP codes split between tax areas.', lookup: 'https://dor.mo.gov/taxation/business/tax-types/sales-use/rate-map.html', special: ['We ship from outside Missouri, so Missouri use tax applies (state and local use taxes). It is often lower than the local sales tax rate, and the quote charges the use tax rate.'] }),
  MT: S('Montana', 0, 'resort taxes only on sales by businesses inside the resort area', NONE, 'no sales tax on goods shipped from Alabama (MCA 7-6-1503)'),
  NE: S('Nebraska', 0.055, 'city and county', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  NV: S('Nevada', 0.0685, 'county', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  NH: S('New Hampshire', 0, 'none', NONE, 'no sales tax'),
  NJ: S('New Jersey', 0.06625, 'none', AUTO, 'one statewide rate'),
  NM: S('New Mexico', 0.04875, 'county and city (gross receipts tax)', AUTO, 'New Mexico TRD gross receipts tax location map', { special: ['New Mexico taxes the seller (gross receipts tax) and the seller passes it on.'] }),
  NY: S('New York', 0.04, 'county and city', AUTO, 'New York Publication 718 rate table by county and city'),
  NC: S('North Carolina', 0.0475, 'county and transit', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  ND: S('North Dakota', 0.05, 'city and county', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  OH: S('Ohio', 0.0575, 'county and transit', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  OK: S('Oklahoma', 0.045, 'county and city', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  OR: S('Oregon', 0, 'none', NONE, 'no sales tax'),
  PA: S('Pennsylvania', 0.06, 'Allegheny County 1% and Philadelphia 2% only', AUTO, 'Pennsylvania DOR (6%, plus Allegheny and Philadelphia)'),
  RI: S('Rhode Island', 0.07, 'none', AUTO, 'one statewide rate'),
  SC: S('South Carolina', 0.06, 'county and city', PARTLY, 'South Carolina DOR ST-575 local rate list', { gaps: 'Addresses just outside a city with its own tax, where the Census places them outside city limits.' }),
  SD: S('South Dakota', 0.042, 'city', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  TN: S('Tennessee', 0.07, 'county and city', AUTO, 'Streamlined Sales Tax official rate and boundary files', { special: ['Local tax only on the first $1,600 of each single item, plus the state single article tax of 2.75% on the part between $1,600 and $3,200 (applied automatically).'] }),
  TX: S('Texas', 0.0625, 'city, county, transit and special districts', AUTO, 'Texas Comptroller address rate files'),
  UT: S('Utah', 0.0485, 'county, city and special districts', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  VT: S('Vermont', 0.06, 'some towns (1% local option)', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  VA: S('Virginia', 0.043, 'local 1% everywhere, plus regional taxes', AUTO, 'Virginia Tax locality rate table'),
  WA: S('Washington', 0.065, 'city, county and transit', AUTO, 'Washington DOR address lookup (official)'),
  WV: S('West Virginia', 0.06, 'some cities (1%)', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  WI: S('Wisconsin', 0.05, 'county, stadium and some cities', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  WY: S('Wyoming', 0.04, 'county', AUTO, 'Streamlined Sales Tax official rate and boundary files'),
  PR: S('Puerto Rico', 0.105, 'municipal 1%', MANUAL, '', { lookup: 'https://hacienda.pr.gov/', special: ['Puerto Rico sales and use tax (IVU).'] }),
};

// The same everywhere: when no tax is charged, and what the customer owes instead.
export const TAX_GENERAL = [
  'Every quote charges the full sales tax rate for the delivery address, state and local, unless the customer tells us they are exempt.',
  'Customers who tell us they are exempt (for example a resale or government exemption certificate) send the certificate; no tax goes on the quote, and the certificate is filed in their SharePoint folder.',
  'What we collect is called sales tax in some states and seller\'s use tax in others. The rate is the same and the customer pays it once.',
  'An automatic rate is for the street address, found by the US Census Bureau. If the Census cannot find the street, or finds a different one, the quote stops and shows the address it found.',
  'Duties and tariffs on the quote are taxed as part of the price (Settings > Sales tax).',
  'Under FCA the rate follows the ship-to address on the quote. If the customer picks the goods up in person in Huntsville, the ship-to address is Huntsville and Alabama tax applies.',
  'Local taxes follow the state\'s rule for shipping, except where cities or parishes run their own tax (Alabama, Colorado home-rule cities, Louisiana parishes, Alaska towns). Where those places block, the rate is entered by hand from the official lookup, so their own rules are checked there.',
];

/** Everything the quote needs to say about one state, for display. */
export function taxStateInfo(st) {
  const s = TAX_STATES[st]; if (!s) return null;
  return { ...s, code: st, shipping: SHIPPING_TAX[st] || null };
}
export const TAX_HOW = { AUTO, PARTLY, MANUAL, NONE };
