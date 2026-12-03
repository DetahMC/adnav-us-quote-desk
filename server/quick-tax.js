// Quick sales tax for the Prices tab (Sean, 3 Dec 2026): a ZIP code is enough, a street is optional.
// No quote is built, so nothing here blocks: the same engine as quotes (server/tax.js) answers when it
// can confirm a rate, and otherwise the ZIP's rate from leadership's table is used, as quotes do when no
// street-address source answers. Where the ZIP alone cannot decide (the ZIP covers places with
// different rates, Arizona's single-item rule, Alaska's caps) the answer says so and asks for the street.
import { taxRate } from './tax.js';
import { zipTable, zipTableName } from './zip-table.js';
import { zipState } from '../web/core/zipstate.js';

const pc = (n) => `${(n * 100).toFixed(3).replace(/\.?0+$/, '')}%`;
const NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', PR: 'Puerto Rico', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

// The post office's town name for a ZIP (Zippopotam.us, free, no key). Only for the label next to
// the ZIP box and for the street lookup; the state always comes from the ZIP prefix if this fails.
const places = new Map();
export async function zipPlace(zip, { fetchImpl = fetch } = {}) {
  const z = String(zip || '').slice(0, 5);
  if (!/^\d{5}$/.test(z)) return { ok: false, error: 'Enter a 5-digit ZIP code.' };
  if (places.has(z)) return places.get(z);
  let city = ''; let state = zipState(z) || (/^00[6-9]/.test(z) ? 'PR' : '');
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetchImpl(`https://api.zippopotam.us/us/${z}`, { signal: ctl.signal }); clearTimeout(t);
    if (r.ok) { const p = (await r.json()).places?.[0]; if (p) { city = p['place name'] || ''; state = p['state abbreviation'] || state; } }
    else if (r.status === 404 && !zipTable(state, z)) return { ok: false, error: `ZIP ${z} is not a US ZIP code we can find.` };
  } catch { /* label only */ }
  if (!state) return { ok: false, error: `ZIP ${z} is not a US ZIP code we can find.` };
  const out = { ok: true, zip: z, city, state, stateName: NAMES[state] || state };
  places.set(z, out);
  return out;
}

/**
 * {zip, street?} -> {ok, zip, city, state, rate, exact, note, needStreet, rates, ...the caps the quote
 * pricing uses (floridaSurtax, tnSingleArticle, azSingleItem, akCaps), noTax, source}
 * rate null = no figure can be given from what was typed (the note says why).
 */
export async function quickTax({ zip, street = '' } = {}, { lookup = taxRate, place = zipPlace } = {}) {
  const p = await place(zip);
  if (!p.ok) return p;
  const { city, state } = p;
  const where = { zip: p.zip, city, state, stateName: p.stateName };
  const caps = (r) => ({ floridaSurtax: r.floridaSurtax || 0, tnSingleArticle: r.tnSingleArticle || null, azSingleItem: r.azSingleItem || null, akCaps: r.akCaps || null });
  const exact = (r, how) => ({ ok: true, ...where, rate: r.rate, exact: r.precision !== 'zip', precision: r.precision, noTax: !!r.noTax, ...caps(r), jurisdiction: r.jurisdiction || '', source: r.source || '', note: how });

  // 1. The street, when typed: the same answer a quote would get for that building.
  let streetNote = '';
  if (String(street).trim()) {
    const r = await lookup({ street: [String(street).trim()], city, state, zip: p.zip });
    if (r && r.ok && r.confirmed && typeof r.rate === 'number') return exact(r, r.precision === 'zip' ? '' : 'Rate for this street address.');
    streetNote = (r && (r.reason || r.error)) || 'the street could not be placed';
  }
  // 2. States where the ZIP alone settles it (no sales tax, Puerto Rico's one rate).
  const z0 = await lookup({ street: [], city: '', state, zip: p.zip });
  if (z0 && z0.ok && z0.confirmed && typeof z0.rate === 'number') return exact(z0, '');

  // 3. Leadership's ZIP table.
  const zt = zipTable(state, p.zip);
  if (!zt) return { ok: true, ...where, rate: null, exact: false, needStreet: true, note: `ZIP ${p.zip} is not in ${zipTableName().replace("Leadership's", "leadership's")}. Add the street for the rate.${streetNote ? ` (${streetNote})` : ''}` };
  const rates = zt.use == null ? [...new Set(zt.rates && zt.rates.length ? zt.rates : [zt.rate])].sort((a, b) => a - b) : [zt.use];
  const high = rates[rates.length - 1];
  const base = { ok: true, ...where, exact: false, source: `${zipTableName()} (${zt.file}), ZIP ${zt.zip}${zt.status === 'fixed' ? `, corrected to the state's rate (${zt.src})` : ''}`, jurisdiction: `ZIP ${zt.zip}, ${p.stateName}`, streetNote };
  // Alaska towns cap the tax on a single item or sale, each differently: a rate alone overcharges.
  if (state === 'AK' && high > 0) return { ...base, rate: null, needStreet: true, note: `Alaska towns limit the tax on a single item or sale, so the ZIP alone cannot give the amount. Add the street${streetNote ? '' : ' for it'}.` };
  // A Florida county surtax applies only to the first $5,000 of each item: the county part of the ZIP's rate.
  const fl = state === 'FL' && zt.use != null ? ((zt.parts || []).find((x) => x.kind === 'county') || {}).rate || 0 : 0;
  // Tennessee: local tax on the first $1,600 of each item, plus the state single article tax (TN DOR).
  const tn = state === 'TN' ? { tnSingleArticle: { localLimit: 1600, stateRate: 0.07, singleArticleRate: 0.0275, singleArticleFrom: 1600, singleArticleTo: 3200, source: 'Tennessee DOR, Single Article and Special Tax Rates' } } : {};
  if (rates.length > 1) return { ...base, rate: high, rates, needStreet: true, floridaSurtax: 0, ...tn, note: `This ZIP has ${rates.length} rates (${rates.map(pc).join(', ')}): the highest is shown. Add the street for the exact rate.` };
  // Arizona cities tax part of an expensive single item at a lower rate, and only the street names the city.
  if (state === 'AZ' && high > 0) return { ...base, rate: high, needStreet: true, note: 'Some Arizona cities tax less on the part of an item above a set price, so this may be a little high. Add the street for the exact amount.' };
  return { ...base, rate: high, floridaSurtax: fl, ...tn, note: '' };
}
