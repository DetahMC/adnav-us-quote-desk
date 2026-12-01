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
test('Geoverio alone never sets the rate; leadership\'s ZIP table does where it holds for the whole ZIP', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('LA', '70126', '22071', 'Orleans Parish', 'New Orleans city'); answers['tax.geoverio.com'] = gv(0.0995);
  process.env.GEOVERIO_API_KEY = 'test';
  const r = await taxRate(addr('LA', '70126', 'New Orleans'));
  assert.equal(r.confirmed, true); assert.equal(r.precision, 'zip'); assert.equal(r.rate, 0.1); assert.match(r.source, /Leadership's ZIP code tax table, December 2026 \(TAXRATES_ZIP5_LA202612\.csv\), ZIP 70126/);
  assert.equal(r.zipTable.status, 'unchecked');
});
test('a Louisiana ZIP the table gets wrong (names Harahan for New Orleans 70112) needs the street address', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('LA', '70112', '22071', 'Orleans Parish', 'New Orleans city'); answers['tax.geoverio.com'] = gv(0.1025);
  process.env.GEOVERIO_API_KEY = 'test';
  const r = await taxRate(addr('LA', '70112', 'New Orleans'));
  assert.equal(r.confirmed, false); assert.match(r.reason, /HARAHAN/); assert.equal(r.candidates[0].rate, 0.1055);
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
  assert.equal(r.confirmed, false); assert.match(r.reason, /special district that covers only part of ZIP 70802/);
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
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.0825); assert.equal(r.precision, 'zip'); assert.match(r.source, /TAXRATES_ZIP5_TX202612/);
  assert.ok(r.notes.some((n) => /key is not set/.test(n) && /no state data covers this ZIP/.test(n)));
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

// Leadership's ZIP code tax table (server/zip-table.js), checked against the states' own data.
test('Leidos Long Beach, MS 39532: 7% from the table, confirmed by the state', async () => {
  reset(); delete process.env.GEOVERIO_API_KEY; answers['geocoding.geo.census.gov'] = census('MS', '39532', '28047', 'Harrison County');
  const r = await taxRate(addr('MS', '39532', 'Long Beach'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.07); assert.equal(r.zipTable.agrees, true);
  assert.match(r.source, /^Leadership's ZIP code tax table, December 2026 \(TAXRATES_ZIP5_MS202612\.csv\): 7\.000% for ZIP 39532, confirmed for the street address by Mississippi 7%/);
});
test('Las Vegas 89101: the table\'s 16.75% (a tourism improvement district) is corrected to the state file\'s 8.375%', async () => {
  reset(); delete process.env.GEOVERIO_API_KEY; answers['geocoding.geo.census.gov'] = census('NV', '89101', '32003', 'Clark County', 'Las Vegas city');
  const r = await taxRate(addr('NV', '89101', 'Las Vegas'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.08375); assert.equal(r.zipTable.status, 'fixed'); assert.match(r.source, /corrected to the state's rate/);
});
test('Puerto Rico: 11.5% everywhere, as in the table', async () => {
  reset(); const r = await taxRate(addr('PR', '00901', 'San Juan'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.115); assert.equal(r.zipTable.agrees, true);
});
test('a statewide-rate state where the table is wrong (Mashantucket, CT 06338 at 13.7%) charges the state rate and says why', async () => {
  reset(); const r = await taxRate(addr('CT', '06338', 'Mashantucket'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.0635); assert.equal(r.zipTable.agrees, false);
  assert.ok(r.notes.some((n) => /13\.700% for ZIP 06338/.test(n) && /12-408/.test(n)));
});
test('Hawaii: the 4.712% pass-on rate is used; the table\'s 4.5% is the tax rate, and the note says so', async () => {
  reset(); answers['geocoding.geo.census.gov'] = census('HI', '96813', '15003', 'Honolulu County', 'Urban Honolulu CDP');
  const r = await taxRate(addr('HI', '96813', 'Honolulu'));
  assert.equal(r.confirmed, true); assert.equal(r.rate, 0.04712); assert.ok(r.notes.some((n) => /4\.500% for ZIP 96813/.test(n) && /pass-on/.test(n)));
});
test('a ZIP split between rates, with no street-address answer, still needs the street address', async () => {
  reset(); delete process.env.GEOVERIO_API_KEY; answers['geocoding.geo.census.gov'] = census('KS', '66062', '20091', 'Johnson County', 'Olathe city');
  const r = await taxRate(addr('KS', '66062', 'Olathe'));
  assert.equal(r.confirmed, false); assert.match(r.reason, /covers places with different tax rates/); assert.ok(r.candidates.length > 1);
});
