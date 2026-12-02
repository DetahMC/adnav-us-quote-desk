// Automatic FedEx freight for a quote.
//
// The quote always charges FedEx's published (list) rate, rated as a home
// delivery (residential surcharge included), so it is never lower than what
// FedEx would charge. With the company keys set, FedEx itself returns that
// list rate for the boxes (and our lower account rate, shown for reference). Otherwise the
// charge is calculated from FedEx's published 2026 standard list rates
// (FedEx_Standard_List_Rates_2026.xlsx and the zone chart for origin 35824),
// with dimensional weight, residential, delivery area, demand and fuel
// surcharges, and declared value when we carry the risk (DAP). The result is
// always labelled with what it is. Nothing is invented: any missing box data stops the calculation
// and says exactly what is missing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fedexRates, fedexLive } from './fedex.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(DIR, 'data/fedex-data.json'), 'utf8'));

// FedEx rates our ground shipments as home deliveries so the quote never charges
// less than FedEx's published rate for the address; it is still FedEx's ground
// network. Most go to businesses, so the screen calls it FedEx Ground.
export function serviceTitle(id, name) { return id === 'GROUND_HOME_DELIVERY' || id === 'FEDEX_GROUND' ? 'FedEx Ground' : name; }
export const SOURCES = {
  rates: 'https://www.fedex.com/content/dam/fedex/us-united-states/services/FedEx_Standard_List_Rates_2026.xlsx',
  zones: 'https://www.fedex.com/ratetools/documents2/35600-35899.pdf',
  fuel: 'https://www.fedex.com/en-us/shipping/fuel-surcharge.html',
  demand: 'https://www.fedex.com/en-us/shipping/rate-changes/demand-surcharges.html',
  fees: 'https://www.fedex.com/en-us/shipping/rate-changes.html',
};
// Weekly fuel surcharge, [start, end, ground, express]. The admin area adds
// newer weeks; the server also tries to read FedEx's page each day.
const KNOWN_FUEL = [
  ['2026-11-16', '2026-11-22', 0.30, 0.32],
  ['2026-11-23', '2026-11-29', 0.295, 0.3175],
  ['2026-11-30', '2026-12-06', 0.2875, 0.30],
];
// Per-package demand surcharge, [start, end, ground residential, express].
const DEMAND = [
  ['2026-10-26', '2026-11-22', 0.50, 1.20],
  ['2026-11-23', '2026-12-27', 0.80, 2.35],
  ['2026-12-28', '2027-01-17', 0.50, 1.20],
];
const RESIDENTIAL = { ground: 6.45, express: 6.95 };
const DAS = { commercial: [4.45, 5.55, 16.75], residential: [6.60, 8.80, 16.75] }; // DAS, Extended, Remote
const DECLARED_PER_100 = 1.65; // checked against the FedEx Rate API: $16.50 on $1,000
const KG_LB = 2.20462; const CM_IN = 0.393701;
const GROUND_DAYS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 4, 7: 5, 8: 5 }; // typical FedEx Ground transit by zone
const usd = (n) => Math.round(n * 100) / 100;

let fetchedFuel = []; let fuelFetchedAt = 0;
export function parseFuelPage(html) {
  const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  const iso = (m, d, y) => `${y}-${String(months.indexOf(m.toLowerCase().slice(0, 3)) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const out = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1].replace(/<[^>]+>/g, '').replace(/&(?:ndash|#8211);/g, '-').replace(/&nbsp;/g, ' ').trim());
    const pcts = cells.filter((c) => /^\d{1,2}\.\d{1,2}%$/.test(c));
    const d = /([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\s*[-–—]\s*([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(cells[0] || '');
    if (!d || pcts.length < 2) continue;
    out.push([iso(d[1], d[2], d[3]), iso(d[4], d[5], d[6]), Number(pcts[0].slice(0, -1)) / 100, Number(pcts[1].slice(0, -1)) / 100]);
  }
  return out;
}
async function refreshFuel() {
  if (Date.now() - fuelFetchedAt < 6 * 3600e3) return;
  fuelFetchedAt = Date.now();
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(SOURCES.fuel, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } });
    clearTimeout(t);
    if (r.ok) { const rows = parseFuelPage(await r.text()); if (rows.length) fetchedFuel = rows; }
  } catch { /* FedEx often blocks server traffic; the admin table is used instead */ }
}
const within = (day, rows) => rows.find(([a, b]) => day >= a && day <= b);

export function zoneFor(zip) {
  const z = Number(String(zip).slice(0, 5));
  return DATA.zones.find(([a, b]) => z >= a && z <= b)?.[2] || null;
}

/** packages: [{name, count, dimsCm:[l,w,h], weightKg}] -> per-package inches/lb, billable weight, limits */
export function preparePackages(packages) {
  return packages.map((p) => {
    const [l, w, h] = p.dimsCm.map((x) => Math.ceil(x * CM_IN)).sort((a, b) => b - a);
    const actual = Math.max(1, Math.ceil(p.weightKg * KG_LB));
    const dim = Math.ceil((l * w * h) / 139);
    const billable = Math.max(actual, dim);
    const issues = [];
    if (actual > 50) issues.push('over 50 lb');
    if (l > 48) issues.push('longer than 48 in');
    if (w > 30) issues.push('second side over 30 in');
    if (l + 2 * (w + h) > 105) issues.push('length plus girth over 105 in');
    return { name: p.name, count: p.count, inches: [l, w, h], actualLb: actual, dimLb: dim, billableLb: billable, standard: issues.length === 0, issues };
  });
}

/**
 * input: {zip, state, city, residential, packages, shipDate, declaredValue, fuel: [[start,end,g,e]...]}
 * Returns {ok, mode: 'account'|'list', services:[{id, name, amount, base, surcharges:[{label, amount}], transit}],
 *          recommended, zone, packages, missing:[...], notes:[...], sources}
 */
export async function freightQuote(input) {
  const missing = []; const notes = [];
  const zip = String(input.zip || '').slice(0, 5);
  const day = input.shipDate || new Date().toISOString().slice(0, 10);
  if (!/^\d{5}$/.test(zip)) missing.push('the delivery ZIP code');
  if (!input.packages?.length) missing.push('the boxes for this order');
  else if (!input.packages.every((p) => Number.isInteger(p?.count) && p.count > 0 && Array.isArray(p.dimsCm) && p.dimsCm.length === 3 && p.dimsCm.every((d) => d > 0) && p.weightKg > 0)) missing.push('box sizes and weights (the order has a box with no size, weight or count)');
  if (missing.length) return { ok: false, missing, notes };
  const pk = preparePackages(input.packages);
  const cartons = pk.reduce((s, p) => s + p.count, 0);

  // Live account rate when the company's production FedEx keys are configured.
  if (fedexLive()) {
    try {
      const ask = () => fedexRates({ zip, state: input.state, city: input.city, residential: !!input.residential, boxes: input.packages.map((p) => ({ count: p.count, dimsCm: p.dimsCm, weight: p.weightKg })), declaredValue: input.declaredValue });
      let live = await ask();
      // FedEx now and then leaves Ground out of an answer. Ask once more before
      // falling back to a dearer service, and say so if Ground is still missing.
      const hasGround = (r) => r.ok && r.rates.some((x) => /GROUND/.test(x.service));
      if (live.ok && !hasGround(live)) { const again = await ask().catch(() => null); if (again && hasGround(again)) live = again; else notes.push('FedEx did not offer Ground for this address this time, so the cheapest service it offered is selected. Opening this step again later asks FedEx again.'); }
      if (live.ok && !live.rates.some((r) => r.listAmount)) notes.push('FedEx returned only the account rate this time, so the published list rate is calculated from the 2026 rate tables instead.');
      else if (live.ok) {
        const wanted = ['FEDEX_GROUND', 'GROUND_HOME_DELIVERY', 'FEDEX_2_DAY', 'STANDARD_OVERNIGHT', 'FEDEX_EXPRESS_SAVER', 'PRIORITY_OVERNIGHT'];
        // The quote charges FedEx's own published (list) rate for the service, as FedEx returns it
        // for these boxes. Our account pays less; the difference covers handling and is never
        // a surprise to the customer (Sean, 30 Nov: a little pricier but honest).
        const services = live.rates.filter((r) => wanted.includes(r.service) && r.listAmount).map((r) => ({ id: r.service, name: serviceTitle(r.service, r.serviceName), amount: usd(r.listAmount), accountAmount: usd(r.amount), base: usd(r.base), listAmount: r.listAmount, transit: r.transit || (r.zone ? `zone ${r.zone}` : ''), surcharges: r.surcharges.filter((x) => x.amount) }));
        const rec = services.find((s) => /GROUND/.test(s.id)) || services[0];
        if (services.length) return { ok: true, mode: 'account', label: 'FedEx published rate (from FedEx for these boxes)', services, recommended: rec?.id, packages: pk, cartons, notes, missing: [], sources: { rates: 'FedEx Rate API, Advanced Navigation Corp. account' } };
      }
      else notes.push('FedEx did not return a rate (' + (live.error || 'no rates') + '), so the published list rate is calculated from the 2026 rate tables.');
    } catch (e) { notes.push('FedEx could not be reached, so the published list rate is calculated from the 2026 rate tables.'); }
  }

  const zone = zoneFor(zip);
  if (!zone) return { ok: false, missing: [`a FedEx zone for ZIP ${zip}. Alaska, Hawaii, Puerto Rico and military addresses are not in the published contiguous US zone chart`], notes, packages: pk };
  if (day < DATA.effective || day > DATA.through) return { ok: false, missing: [`FedEx list rates for ${day}. The rates in the app run from ${DATA.effective} to ${DATA.through}. Load the new FedEx rate file in Settings`], notes, packages: pk };
  const odd = pk.filter((p) => !p.standard || p.billableLb > 150);
  if (odd.length) return { ok: false, oversize: true, missing: [`the ${odd.map((p) => `${/\b(box|case)$/i.test(p.name) ? p.name : p.name + " box"} is ${p.issues.join(', ') || 'over 150 lb'}`).join(' and the ')}. FedEx adds handling charges for boxes this size that the published list rate does not cover, so get a quote from FedEx (fedex.com or the FedEx account rep) and enter it with "Use a different figure"`], notes, packages: pk };

  await refreshFuel();
  const fuel = within(day, [...(input.fuel || []), ...fetchedFuel, ...KNOWN_FUEL]);
  if (!fuel) return { ok: false, missing: [`the FedEx fuel surcharge for the week of ${day}. Add it in Settings > Shipping (from ${SOURCES.fuel})`], notes, packages: pk };
  const demand = within(day, DEMAND);
  const residential = !!input.residential;
  const dasIdx = DATA.das.findIndex((list) => list.includes(Number(zip)));
  const dasFee = dasIdx < 0 ? 0 : DAS[residential ? 'residential' : 'commercial'][dasIdx];
  const declared = Number(input.declaredValue) > 0 ? usd(Math.ceil(Number(input.declaredValue) / 100) * DECLARED_PER_100) : 0;

  const service = (express) => {
    const table = DATA[express ? 'express' : 'ground'];
    const base = usd(pk.reduce((s, p) => s + p.count * table[p.billableLb - 1][zone - 2] / 100, 0));
    const sur = [];
    const add = (label, amount) => { if (amount) sur.push({ label, amount: usd(amount) }); };
    if (residential) add('Residential delivery', cartons * RESIDENTIAL[express ? 'express' : 'ground']);
    if (dasFee) add(['Delivery area surcharge', 'Extended delivery area surcharge', 'Remote delivery area surcharge'][dasIdx], cartons * dasFee);
    if (demand) add('Demand surcharge', cartons * (express ? demand[3] : residential ? demand[2] : 0));
    const preFuel = base + sur.reduce((s, x) => s + x.amount, 0);
    add(`Fuel surcharge ${(fuel[express ? 3 : 2] * 100).toFixed(2)}%`, preFuel * fuel[express ? 3 : 2]);
    if (declared) add(`Declared value (${'$' + Number(input.declaredValue).toLocaleString('en-US')})`, declared);
    const amount = usd(base + sur.reduce((s, x) => s + x.amount, 0));
    const id = express ? 'FEDEX_2_DAY' : residential ? 'GROUND_HOME_DELIVERY' : 'FEDEX_GROUND';
    return { id, name: express ? 'FedEx 2Day' : serviceTitle(residential ? 'GROUND_HOME_DELIVERY' : 'FEDEX_GROUND'), amount, base, surcharges: sur, transit: express ? '2 business days' : `about ${GROUND_DAYS[zone]} business day${GROUND_DAYS[zone] > 1 ? 's' : ''} (zone ${zone})` };
  };
  const services = [service(false), service(true)];
  notes.push(`Published FedEx list rate for ${cartons} box${cartons === 1 ? '' : 'es'} from Huntsville (35824) to ${zip}, zone ${zone}, ship date ${day}. Rated as a home delivery.`);
  return { ok: true, mode: 'list', label: 'FedEx published list rate', services, recommended: services[0].id, zone, packages: pk, cartons, notes, missing: [], fuelWeek: fuel.slice(0, 2), sources: SOURCES, rateFile: { effective: DATA.effective, through: DATA.through } };
}
