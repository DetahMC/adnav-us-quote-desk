// FedEx Rate API (REST, OAuth client credentials). Configure with:
//   FEDEX_CLIENT_ID, FEDEX_CLIENT_SECRET, FEDEX_ACCOUNT_NUMBER
//   FEDEX_ENV=sandbox for the test environment (default: production)
// Keys come from a free FedEx Developer Portal project linked to the
// Advanced Navigation Corp. FedEx account. Rates returned are the account's
// rates for the actual boxes, so they are a carrier quote, not an estimate.
const BASE = () => (process.env.FEDEX_ENV === 'sandbox' ? 'https://apis-sandbox.fedex.com' : 'https://apis.fedex.com');
export const fedexConfigured = () => !!(process.env.FEDEX_CLIENT_ID && process.env.FEDEX_CLIENT_SECRET && process.env.FEDEX_ACCOUNT_NUMBER);

let token = null; let tokenExp = 0;
async function getToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  const r = await fetch(`${BASE()}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.FEDEX_CLIENT_ID, client_secret: process.env.FEDEX_CLIENT_SECRET }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`FedEx sign-in failed: ${JSON.stringify(j.errors || j)}`);
  token = j.access_token; tokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return token;
}

const KG_TO_LB = 2.20462; const CM_TO_IN = 0.393701;
/** input: { zip, state, city, residential, boxes: [{box, count, dimsCm:[l,w,h], weight}], declaredValue } */
export async function fedexRates(input) {
  const packages = [];
  for (const b of input.boxes || []) for (let i = 0; i < b.count; i++) {
    const [l, w, h] = b.dimsCm;
    packages.push({ weight: { units: 'LB', value: Math.max(1, Math.ceil(b.weight * KG_TO_LB)) }, dimensions: { length: Math.ceil(l * CM_TO_IN), width: Math.ceil(w * CM_TO_IN), height: Math.ceil(h * CM_TO_IN), units: 'IN' } });
  }
  if (!packages.length) return { ok: false, error: 'No packages to rate' };
  const req = {
    accountNumber: { value: process.env.FEDEX_ACCOUNT_NUMBER },
    requestedShipment: {
      shipper: { address: { postalCode: process.env.FEDEX_ORIGIN_ZIP || '35824', stateOrProvinceCode: 'AL', countryCode: 'US' } },
      recipient: { address: { postalCode: input.zip, stateOrProvinceCode: input.state, city: input.city, countryCode: 'US', residential: !!input.residential } },
      pickupType: 'DROPOFF_AT_FEDEX_LOCATION',
      rateRequestType: ['ACCOUNT'],
      requestedPackageLineItems: packages,
    },
  };
  const r = await fetch(`${BASE()}/rate/v1/rates/quotes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}`, 'X-locale': 'en_US' }, body: JSON.stringify(req) });
  const j = await r.json();
  if (!r.ok) return { ok: false, error: (j.errors || []).map((e) => e.message).join('; ') || `HTTP ${r.status}` };
  const rates = (j.output?.rateReplyDetails || []).map((d) => {
    const s = (d.ratedShipmentDetails || []).find((x) => x.rateType === 'ACCOUNT') || (d.ratedShipmentDetails || [])[0] || {};
    return { service: d.serviceType, serviceName: d.serviceName || d.serviceType, amount: Number(s.totalNetCharge ?? s.totalNetFedExCharge ?? 0), transit: d.commit?.dateDetail?.dayFormat || d.operationalDetail?.transitTime || '' };
  }).filter((x) => x.amount > 0).sort((a, b) => a.amount - b.amount);
  return { ok: rates.length > 0, rates, packages: packages.length, error: rates.length ? undefined : 'FedEx returned no rates' };
}
