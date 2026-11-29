// FedEx Rate API (REST, OAuth client credentials). Rates only: nothing here
// creates shipments or labels. The company's production keys and account are
// built in (server/data/fedex-credentials.json). Host settings override them:
//   FEDEX_CLIENT_ID, FEDEX_CLIENT_SECRET   keys from a FedEx Developer Portal project
//   FEDEX_ACCOUNT_NUMBER                   the company's 9-digit FedEx account
//   FEDEX_ENV=sandbox                      only for FedEx test keys (sample prices)
// With production keys linked to the company account, the rates returned are the
// account's rates for the actual boxes: a carrier quote, not an estimate.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const SANDBOX_TEST_ACCOUNT = '510087020'; // FedEx's public test account for sandbox keys
// Built-in company credentials (server/data/fedex-credentials.json); host environment variables win.
const BUILT_IN = (() => { try { return JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'data/fedex-credentials.json'), 'utf8')); } catch { return {}; } })();
const ID = () => process.env.FEDEX_CLIENT_ID || (process.env.FEDEX_ENV === 'sandbox' ? '' : BUILT_IN.clientId) || '';
const SECRET = () => process.env.FEDEX_CLIENT_SECRET || (process.env.FEDEX_ENV === 'sandbox' ? '' : BUILT_IN.clientSecret) || '';

export const fedexEnv = () => (process.env.FEDEX_ENV === 'sandbox' ? 'sandbox' : 'production');
const BASE = () => (fedexEnv() === 'sandbox' ? 'https://apis-sandbox.fedex.com' : 'https://apis.fedex.com');
const hasKeys = () => !!(ID() && SECRET());
const account = () => process.env.FEDEX_ACCOUNT_NUMBER || (fedexEnv() === 'sandbox' ? SANDBOX_TEST_ACCOUNT : BUILT_IN.accountNumber || '');
/** True when quotes can use real account rates: production keys plus the account number. */
export const fedexConfigured = () => hasKeys() && !!account();
export const fedexLive = () => fedexConfigured() && fedexEnv() === 'production';

let token = null; let tokenExp = 0; let tokenEnv = '';
async function getToken() {
  if (token && tokenEnv === fedexEnv() && Date.now() < tokenExp - 60000) return token;
  const r = await fetch(`${BASE()}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: ID(), client_secret: SECRET() }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.errors || []).map((x) => x.message).join('; ') || `HTTP ${r.status}`); e.code = (j.errors || [])[0]?.code; throw e; }
  token = j.access_token; tokenExp = Date.now() + (j.expires_in || 3600) * 1000; tokenEnv = fedexEnv();
  return token;
}

const KG_TO_LB = 2.20462; const CM_TO_IN = 0.393701;
/** input: { zip, state, city, residential, boxes: [{count, dimsCm:[l,w,h], weight (kg)}], declaredValue } */
export async function fedexRates(input) {
  const packages = [];
  for (const b of input.boxes || []) for (let i = 0; i < b.count; i++) {
    const [l, w, h] = b.dimsCm;
    packages.push({ weight: { units: 'LB', value: Math.max(1, Math.ceil(b.weight * KG_TO_LB)) }, dimensions: { length: Math.ceil(l * CM_TO_IN), width: Math.ceil(w * CM_TO_IN), height: Math.ceil(h * CM_TO_IN), units: 'IN' } });
  }
  if (!packages.length) return { ok: false, error: 'No packages to rate' };
  // Declared value (DAP: we carry the risk) is spread evenly over the boxes.
  if (input.declaredValue > 0) { const each = Math.ceil(input.declaredValue / packages.length); packages.forEach((p) => { p.declaredValue = { amount: each, currency: 'USD' }; }); }
  const req = {
    accountNumber: { value: account() },
    // Transit days come back with the rates in production (the sandbox refused this field).
    ...(fedexEnv() === 'production' ? { rateRequestControlParameters: { returnTransitTimes: true } } : {}),
    requestedShipment: {
      shipper: { address: { postalCode: process.env.FEDEX_ORIGIN_ZIP || '35824', stateOrProvinceCode: 'AL', countryCode: 'US' } },
      recipient: { address: { postalCode: input.zip, stateOrProvinceCode: input.state, city: input.city, countryCode: 'US', residential: !!input.residential } },
      pickupType: 'USE_SCHEDULED_PICKUP',
      rateRequestType: ['ACCOUNT', 'LIST'],
      requestedPackageLineItems: packages,
    },
  };
  const r = await fetch(`${BASE()}/rate/v1/rates/quotes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}`, 'X-locale': 'en_US' }, body: JSON.stringify(req) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: (j.errors || []).map((e) => e.message).join('; ') || `HTTP ${r.status}` };
  const rates = (j.output?.rateReplyDetails || []).map((d) => {
    const det = d.ratedShipmentDetails || [];
    const acct = det.find((x) => x.rateType === 'ACCOUNT') || det[0] || {};
    const list = det.find((x) => x.rateType === 'LIST');
    const sd = acct.shipmentRateDetail || {};
    return {
      service: d.serviceType, serviceName: String(d.serviceName || d.serviceType).replace(/[®™]/g, ''),
      amount: Number(acct.totalNetCharge ?? acct.totalNetFedExCharge ?? 0), listAmount: list ? Number(list.totalNetCharge) : null,
      base: Number(acct.totalBaseCharge ?? 0), surcharges: (sd.surCharges || []).map((x) => ({ label: x.description || x.type, amount: Number(x.amount) || 0 })),
      zone: sd.rateZone, billableLb: sd.totalBillingWeight?.value,
      transit: transitText(d),
    };
  }).filter((x) => x.amount > 0).sort((a, b) => a.amount - b.amount);
  return { ok: rates.length > 0, rates, packages: packages.length, error: rates.length ? undefined : 'FedEx returned no rates' };
}

const DAYS = { ONE_DAY: 1, TWO_DAYS: 2, THREE_DAYS: 3, FOUR_DAYS: 4, FIVE_DAYS: 5, SIX_DAYS: 6, SEVEN_DAYS: 7 };
function transitText(d) {
  const t = d.operationalDetail?.transitTime || d.commit?.transitDays?.description || '';
  const n = DAYS[t] || DAYS[d.commit?.transitDays?.minimumTransitTime];
  if (n) return `${n} business day${n > 1 ? 's' : ''}`;
  const when = d.commit?.dateDetail?.dayFormat || d.operationalDetail?.deliveryDate;
  if (!when) return '';
  const dt = new Date(String(when).slice(0, 10) + 'T12:00:00Z');
  return isNaN(dt) ? '' : 'delivered by ' + dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Settings > Shipping "Test the FedEx connection": sign in and rate one Medium box to Long Beach, CA. */
export async function fedexCheck() {
  if (!hasKeys()) return { ok: false, state: 'no-keys', message: 'No FedEx keys are set on the host, so quotes use the FedEx published list rates.' };
  try { await getToken(); } catch (e) {
    if (/sandbox credentials not allowed/i.test(e.message)) return { ok: false, state: 'sandbox-keys', message: 'These are FedEx test (sandbox) keys. FedEx only gives sample prices for test keys, so quotes keep using the published list rates. Real account rates need production keys from the same FedEx Developer Portal project, linked to the company FedEx account.' };
    return { ok: false, state: 'sign-in-failed', message: `FedEx refused the keys: ${e.message}` };
  }
  if (!account()) return { ok: false, state: 'no-account', message: 'FedEx accepted the keys, but no FedEx account number is set (FEDEX_ACCOUNT_NUMBER). Add it and the account rates start working.' };
  const sample = await fedexRates({ zip: '90808', state: 'CA', city: 'Long Beach', residential: false, boxes: [{ count: 1, dimsCm: [22, 31, 26], weight: 4 }] }).catch((e) => ({ ok: false, error: e.message }));
  if (!sample.ok) return { ok: false, state: 'rate-failed', env: fedexEnv(), message: `FedEx signed in, but the test rate failed: ${sample.error}` };
  const g = sample.rates.find((x) => /GROUND/.test(x.service)) || sample.rates[0];
  if (fedexEnv() === 'sandbox') return { ok: false, state: 'sandbox', sample: g, message: `Connected to the FedEx test system. Its prices are samples (test: ${g.serviceName} $${g.amount.toFixed(2)}), so quotes keep using the published list rates until production keys are set.` };
  return { ok: true, state: 'live', sample: g, message: `Connected to the company FedEx account. Test: one Medium box Huntsville to Long Beach, CA, ${g.serviceName} $${g.amount.toFixed(2)}. Quotes now use the account rate.` };
}
