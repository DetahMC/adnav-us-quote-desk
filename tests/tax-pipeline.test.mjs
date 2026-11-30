// The sales tax pipeline confirms a rate only from an official source for the
// street address, and blocks everything else. Network answers are stubbed here;
// tests/verify/tax-spotcheck.mjs runs the real services against official tables.
import test from 'node:test';
import assert from 'node:assert/strict';

const answers = {};
globalThis.fetch = async (url) => {
  const u = String(url);
  const hit = Object.entries(answers).find(([k]) => u.includes(k));
  const body = hit ? hit[1] : null;
  return { ok: !!body, status: body ? 200 : 404, headers: new Map(), json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
};
const census = (state, zip, countyFips, county, place = '') => ({ result: { addressMatches: [{ matchedAddress: '', addressComponents: { zip, state }, geographies: { Counties: [{ GEOID: countyFips, NAME: county }], 'Incorporated Places': place ? [{ NAME: place }] : [] } }] } });
const gv = (total, status = 'resolved', confidence = 'rooftop') => ({ geo: { matched_address: '' }, fetched_at: '2026-11-30', rate: { status, confidence, total_rate: total, source: 'state_file', official_source_url: 'https://example.gov/rates', breakdown: [{ label: 'State', rate: 0.0625 }, { label: 'Local', rate: total - 0.0625 }] } });
const { taxRate } = await import('../server/tax.js');
const reset = () => { for (const k of Object.keys(answers)) delete answers[k]; };
let n = 0; const addr = (state, zip, city = 'Town') => ({ street: [`${100 + n++} Main St`], city, state, zip });

test('no-tax state is confirmed at 0 without any lookup', async () => {
  reset(); const r = await taxRate(addr('OR', '97201'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0);
});
test('Montana is confirmed at 0 and says why (resort taxes are for businesses in the resort town)', async () => {
  reset(); const r = await taxRate(addr('MT', '59937', 'Whitefish'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0); assert.match(r.source, /7-6-1503/);
});
test('Geoverio alone is a lead, not a confirmed rate (its tables were wrong in spot checks)', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('LA', '70112', '22071', 'Orleans Parish'); answers['tax.geoverio.com'] = gv(0.1025);
  process.env.GEOVERIO_API_KEY = 'test';
  const r = await taxRate(addr('LA', '70112', 'New Orleans'));
  assert.equal(r.confirmed, false); assert.equal(r.candidates[0].rate, 0.1025); assert.match(r.candidates[0].source, /lead only/);
});
test('Geoverio data set checked against the official table (Alaska ARSSTC) confirms on its own', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('AK', '99501', '02020', 'Anchorage Municipality');
  answers['tax.geoverio.com'] = { geo: { matched_address: '' }, rate: { status: 'resolved', confidence: 'rooftop', total_rate: 0, source: 'ak_arsstc', breakdown: [] } };
  const r = await taxRate(addr('AK', '99501', 'Anchorage'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0);
});
test('Lincoln St is not Lincoln Ave, and another town or ZIP is another address', async () => {
  reset();
  answers['geocoding.geo.census.gov'] = { result: { addressMatches: [{ matchedAddress: '100 LINCOLN AVE, SITKA, AK, 99836', addressComponents: { zip: '99836', state: 'AK' }, geographies: { Counties: [{ GEOID: '02198', NAME: 'Prince of Wales-Hyder Census Area' }] } }] } };
  answers['tax.geoverio.com'] = { geo: { matched_address: '100 LINCOLN AVE, SITKA, AK, 99836' }, rate: { status: 'resolved', confidence: 'rooftop', total_rate: 0, source: 'ak_arsstc', breakdown: [] } };
  const r = await taxRate({ street: ['100 Lincoln St'], city: 'Sitka', state: 'AK', zip: '99835' });
  assert.equal(r.confirmed, false); assert.equal(r.suggested.zip, '99836');
});
test('ZIP-level answer is not confirmed', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('LA', '70802', '22033', 'East Baton Rouge Parish'); answers['tax.geoverio.com'] = gv(0.0915, 'resolved', 'zip-level');
  const r = await taxRate(addr('LA', '70802', 'Baton Rouge'));
  assert.equal(r.confirmed, false); assert.match(r.reason, /ZIP code/);
});
test('manual_lookup jurisdiction (e.g. a Louisiana parish) is not confirmed and points to the official page', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('LA', '70802', '22033', 'East Baton Rouge Parish'); answers['tax.geoverio.com'] = { ...gv(null, 'manual_lookup'), rate: { status: 'manual_lookup', confidence: 'rooftop', total_rate: null, official_source_url: 'https://parish.example.gov' } };
  const r = await taxRate(addr('LA', '70802', 'Baton Rouge'));
  assert.equal(r.confirmed, false); assert.equal(r.officialLookup, 'https://parish.example.gov');
});
test("the state's own table wins over a different Geoverio figure", async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('FL', '33131', '12086', 'Miami-Dade County'); answers['tax.geoverio.com'] = gv(0.075);
  const bad = await taxRate(addr('FL', '33131', 'Miami'));
  assert.equal(bad.confirmed, true); assert.equal(bad.rate, 0.07); assert.ok(bad.notes.some((n) => /Geoverio gives 7\.500%/.test(n)));
  answers['tax.geoverio.com'] = gv(0.07);
  const ok = await taxRate(addr('FL', '33131', 'Miami'));
  assert.equal(ok.confirmed, true); assert.equal(ok.rate, 0.07); assert.equal(ok.agreeing, 2);
});
test('no key and no official source: not confirmed', async () => {
  reset(); delete process.env.GEOVERIO_API_KEY; answers['geocoding.geo.census.gov'] = census('TX', '78701', '48453', 'Travis County');
  const r = await taxRate(addr('TX', '78701', 'Austin'));
  assert.equal(r.confirmed, false); assert.match(r.reason, /key is not set/); assert.match(r.officialLookup, /cpa\.texas\.gov/);
});
test('a ZIP alone never confirms a rate', async () => {
  reset(); process.env.GEOVERIO_API_KEY = 'test';
  const r = await taxRate({ street: [], city: '', state: 'GA', zip: '30303' });
  assert.equal(r.confirmed, false); assert.match(r.reason, /street address/);
});
test('a lookup that moved the address to another street is not confirmed', async () => {
  reset(); process.env.GEOVERIO_API_KEY = 'test';
  answers['geocoding.geo.census.gov'] = { result: { addressMatches: [{ matchedAddress: '3400 E SPRING ST, LONG BEACH, CA, 90806', addressComponents: { zip: '90806', state: 'CA' }, geographies: { Counties: [{ GEOID: '06037', NAME: 'Los Angeles County' }] } }] } };
  answers['tax.geoverio.com'] = gv(0.11);
  const r = await taxRate({ street: ['3400 W Spring St'], city: 'Long Beach', state: 'CA', zip: '90806' });
  assert.equal(r.confirmed, false); assert.match(r.reason, /not the address typed/); assert.equal(r.suggested.line1, '3400 E SPRING ST');
});
test('spacing inside a street name does not block (LaSalle = La Salle)', async () => {
  reset(); process.env.GEOVERIO_API_KEY = 'test';
  answers['geocoding.geo.census.gov'] = { result: { addressMatches: [{ matchedAddress: '121 N LA SALLE ST, CHICAGO, IL, 60602', addressComponents: { zip: '60602', state: 'IL' }, geographies: { Counties: [{ GEOID: '17031', NAME: 'Cook County' }] } }] } };
  answers['tax.geoverio.com'] = gv(0.1025);
  const r = await taxRate({ street: ['121 N LaSalle St'], city: 'Chicago', state: 'IL', zip: '60602' });
  assert.doesNotMatch(r.reason || '', /not the address typed/);
});
test('Illinois: the state address file gives the rate; an address listed at two rates blocks', async () => {
  reset(); delete process.env.GEOVERIO_API_KEY;
  answers['geocoding.geo.census.gov'] = { result: { addressMatches: [{ matchedAddress: '300 S 2ND ST, SPRINGFIELD, IL, 62701', addressComponents: { zip: '62701', state: 'IL' }, geographies: { Counties: [{ GEOID: '17167', NAME: 'Sangamon County' }] } }] } };
  let r = await taxRate({ street: ['300 S 2nd St'], city: 'Springfield', state: 'IL', zip: '62701' });
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.1025); assert.match(r.source, /Illinois Department of Revenue/);
  reset();
  answers['geocoding.geo.census.gov'] = { result: { addressMatches: [{ matchedAddress: '381 2ND ST, ANTIOCH, IL, 60002', addressComponents: { zip: '60002', state: 'IL' }, geographies: { Counties: [{ GEOID: '17097', NAME: 'Lake County' }] } }] } };
  r = await taxRate({ street: ['381 2nd St'], city: 'Antioch', state: 'IL', zip: '60002' });
  assert.equal(r.confirmed, false); assert.match(r.notes.join(' '), /9\.25% \(district R02\) and 8\.25%/);
});
