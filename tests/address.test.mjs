// Address suggestions: only the typed house number on the typed street is ever offered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTyped, streetContinues, suggestAddress, placeDetails, stateOfIp } from '../server/address.js';

test('typed text splits into house number and street words', () => {
  assert.deepEqual(parseTyped('3800 Hamner Av'), { num: '3800', words: ['HAMNER', 'AV'] });
  assert.equal(parseTyped('Hamner Ave'), null);
});

test('a street continues what was typed, with USPS short and long words', () => {
  assert.ok(streetContinues(['W', 'OCEAN', 'AV'], 'West Ocean Avenue'));
  assert.ok(streetContinues(['OCEAN', 'AV'], 'W Ocean Ave')); // direction left out
  assert.ok(streetContinues(['PENN'], 'Pennsylvania Ave NW'));
  assert.ok(streetContinues(['HAMNER', 'AVE'], 'Hamner Avenue'));
  assert.ok(!streetContinues(['HAMNER'], 'Hammersmith Lane'));
  assert.ok(!streetContinues(['HAMNER'], 'Woodward Avenue'));
  assert.ok(!streetContinues(['INFINITE', 'LO'], 'East 11th Street'));
});

const fake = (list, censusAnswer = () => []) => ({ photon: async () => ({ list }), census: async (line) => censusAnswer(line) });
const P = (num, streetName, city, state, zip) => ({ num, streetName, city, state, zip });

test('guesses on another street or another house number are dropped', async () => {
  const r = await suggestAddress({ q: '3800 Hamner' }, { fetchers: fake([P('3800', 'Woodward Avenue', 'Detroit', 'MI', '48201'), P('3802', 'Hamner Avenue', 'Norco', 'CA', '92860')]) });
  assert.deepEqual(r.suggestions, []);
});

test('the Census spelling is used when it finds the same building', async () => {
  const r = await suggestAddress({ q: '3800 Hamner A' }, { fetchers: fake([P('3800', 'Hamner Avenue', 'Norco', 'CA', '92860')], () => [{ street: '3800 Hamner Ave', city: 'Norco', state: 'CA', zip: '92860' }]) });
  assert.deepEqual(r.suggestions, [{ street: '3800 Hamner Ave', city: 'Norco', state: 'CA', zip: '92860', census: true }]);
});

test('a street found without the house number is offered only if the Census finds that building', async () => {
  const list = [P('', 'Hamner Avenue', 'Norco', 'CA', '92860'), P('', 'Hamner Road', 'Elsewhere', 'TX', '75001')];
  const r = await suggestAddress({ q: '3800 Hamner Av' }, { fetchers: fake(list, (line) => (/Norco/.test(line) ? [{ street: '3800 Hamner Ave', city: 'Norco', state: 'CA', zip: '92860' }] : [])) });
  assert.deepEqual(r.suggestions.map((s) => s.city), ['Norco']);
});

test('a Census answer on a different street is not used', async () => {
  const r = await suggestAddress({ q: '1 Infinite Loo' }, { fetchers: fake([P('1', 'Infinite Loop', 'Cupertino', 'CA', '95014')], () => [{ street: '315 E 11th St', city: 'Long Beach', state: 'CA', zip: '90813' }]) });
  assert.deepEqual(r.suggestions, [{ street: '1 Infinite Loop', city: 'Cupertino', state: 'CA', zip: '95014', census: false }]);
});

test('a state and ZIP already on the quote put matching places first, and never hide the others', async () => {
  const list = [P('500', 'West Ocean Avenue', 'Edgewater', 'FL', '32132'), P('500', 'West Ocean Front', 'Newport Beach', 'CA', '92661')];
  let searched = '';
  const f = { photon: async (t) => { searched = t; return { list }; }, census: async () => [] };
  const r = await suggestAddress({ q: '500 W Ocean', city: 'Long Beach', state: 'CA', zip: '90813' }, { fetchers: f });
  assert.deepEqual(r.suggestions.map((s) => s.city), ['Newport Beach', 'Edgewater']);
  assert.equal(searched, '500 W Ocean'); // an earlier city does not steer the search
  const r2 = await suggestAddress({ q: '500 W Ocean', state: 'MS', zip: '39560' }, { fetchers: f });
  assert.equal(r2.suggestions.length, 2);
});

test('Geoapify answers are read when the server has its key', async () => {
  const real = globalThis.fetch; process.env.GEOAPIFY_API_KEY = 'test-key'; const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (String(url).includes('geoapify')) return { ok: true, json: async () => ({ results: [{ housenumber: '3800', street: 'Hamner Avenue', city: 'Norco', state: 'California', state_code: 'CA', postcode: '92860', country_code: 'us' }] }) };
    return { ok: true, json: async () => ({ result: { addressMatches: [{ matchedAddress: '3800 HAMNER AVE, NORCO, CA, 92860' }] } }) };
  };
  try {
    const r = await suggestAddress({ q: '3800 Hamner Ave' });
    assert.equal(r.source, 'geoapify');
    assert.deepEqual(r.suggestions, [{ street: '3800 Hamner Ave', city: 'Norco', state: 'CA', zip: '92860', census: true }]);
    assert.ok(asked[0].includes('filter=countrycode%3Aus%2Cpr') && asked[0].includes('apiKey=test-key'));
  } finally { globalThis.fetch = real; delete process.env.GEOAPIFY_API_KEY; }
});

test('Geoverio answers first with the sales tax key, and a busy Geoverio hands over to the free map', async () => {
  const real = globalThis.fetch; process.env.GEOVERIO_API_KEY = 'gv_test'; const asked = []; let busy = false;
  globalThis.fetch = async (url, opts) => {
    asked.push([String(url), opts?.headers?.Authorization]);
    if (String(url).includes('autocomplete.geoverio.com')) return busy ? { ok: false, status: 429 } : { ok: true, json: async () => ({ suggestions: [{ house: '1406', street: 'Oak Hill Dr', city: 'Austin', state: 'TX', zip: '78745' }] }) };
    if (String(url).includes('photon')) return { ok: true, json: async () => ({ features: [{ properties: { countrycode: 'US', housenumber: '1406', street: 'Oak Hill Drive', city: 'Elsewhere', state: 'Ohio', postcode: '44001' } }] }) };
    return { ok: true, json: async () => ({ result: { addressMatches: [] } }) };
  };
  try {
    const r = await suggestAddress({ q: '1406 Oak Hil', state: 'TX' });
    assert.equal(r.source, 'geoverio');
    assert.deepEqual(r.suggestions, [{ street: '1406 Oak Hill Dr', city: 'Austin', state: 'TX', zip: '78745', census: false }]);
    assert.ok(asked[0][0].includes('state=TX') && asked[0][1] === 'Bearer gv_test');
    busy = true;
    const r2 = await suggestAddress({ q: '1406 Oak Hill' });
    assert.equal(r2.source, 'photon'); assert.equal(r2.suggestions[0].city, 'Elsewhere');
  } finally { globalThis.fetch = real; delete process.env.GEOVERIO_API_KEY; }
});

test('a city typed after the street still matches, and a source with nothing on that street hands over', async () => {
  assert.ok(streetContinues(['HAMNER', 'AVE', 'NORCO'], 'Hamner Avenue'));
  assert.ok(streetContinues(['OCEAN', 'PARK', 'BLVD', 'SANTA'], 'Ocean Park Boulevard'));
  assert.ok(!streetContinues(['HAMNER', 'NORCO'], 'Hamner Avenue'));
  const real = process.env.GEOVERIO_API_KEY; process.env.GEOVERIO_API_KEY = 'gv_test';
  try {
    const r = await suggestAddress({ q: '2701 Ocean Park Blv' }, { fetchers: {
      geoverio: async () => ({ list: [P('2701', 'Ocean Ave', 'Somewhere', 'OR', '97000')] }),
      photon: async () => ({ list: [P('2701', 'Ocean Park Boulevard', 'Santa Monica', 'CA', '90405')] }),
      census: async () => [] } });
    assert.equal(r.source, 'photon'); assert.deepEqual(r.suggestions.map((s) => s.city), ['Santa Monica']);
  } finally { if (real === undefined) delete process.env.GEOVERIO_API_KEY; else process.env.GEOVERIO_API_KEY = real; }
});

test('a half-typed last word asks again without it, keeping only streets it starts', async () => {
  const asked = [];
  const r = await suggestAddress({ q: '1406 Oak Hill D' }, { fetchers: {
    photon: async (t) => { asked.push(t); return { list: t.endsWith(' D') ? [] : [P('1406', 'Oak Hill Dr', 'Kemp', 'TX', '75143'), P('1406', 'Oak Hill Rd', 'Elsewhere', 'OH', '44001')] }; },
    census: async () => [] } });
  assert.deepEqual(asked, ['1406 Oak Hill D', '1406 Oak Hill']);
  assert.deepEqual(r.suggestions.map((s) => s.street), ['1406 Oak Hill Dr']);
});

test('Google answers first when its key is set; the ZIP comes from one lookup when a suggestion is picked', async () => {
  const real = globalThis.fetch; process.env.GOOGLE_MAPS_API_KEY = 'g_test'; const asked = [];
  globalThis.fetch = async (url, opts) => {
    asked.push([String(url), opts?.body ? JSON.parse(opts.body) : null, opts?.headers]);
    if (String(url).endsWith('places:autocomplete')) return { ok: true, json: async () => ({ suggestions: [
      { placePrediction: { placeId: 'ChIJabc123xyz', structuredFormat: { mainText: { text: '1406 Oak Hill Dr' }, secondaryText: { text: 'Austin, TX, USA' } } } },
      { placePrediction: { placeId: 'ChIJother0001', structuredFormat: { mainText: { text: 'Oak Hill Park' }, secondaryText: { text: 'Austin, TX, USA' } } } }] }) };
    if (String(url).includes('places/ChIJabc123xyz')) return { ok: true, json: async () => ({ addressComponents: [
      { longText: '1406', shortText: '1406', types: ['street_number'] }, { longText: 'Oak Hill Drive', shortText: 'Oak Hill Dr', types: ['route'] },
      { longText: 'Austin', shortText: 'Austin', types: ['locality'] }, { longText: 'Texas', shortText: 'TX', types: ['administrative_area_level_1'] },
      { longText: '78745', shortText: '78745', types: ['postal_code'] }, { longText: 'United States', shortText: 'US', types: ['country'] }] }) };
    return { ok: true, json: async () => ({ result: { addressMatches: [{ matchedAddress: '1406 OAK HILL DR, AUSTIN, TX, 78745' }] } }) };
  };
  try {
    const r = await suggestAddress({ q: '1406 Oak Hi', near: 'TX', session: 's1' });
    assert.equal(r.source, 'google');
    assert.deepEqual(r.suggestions, [{ street: '1406 Oak Hill Dr', city: 'Austin', state: 'TX', zip: '', placeId: 'ChIJabc123xyz' }]);
    assert.equal(asked[0][1].sessionToken, 's1'); assert.ok(asked[0][1].locationBias.circle.center.latitude);
    const d = await placeDetails('ChIJabc123xyz', 's1');
    assert.deepEqual(d, { street: '1406 Oak Hill Dr', city: 'Austin', state: 'TX', zip: '78745', census: true });
    assert.equal(asked.find((a) => a[0].includes('places/ChIJ'))[2]['X-Goog-FieldMask'], 'addressComponents');
  } finally { globalThis.fetch = real; delete process.env.GOOGLE_MAPS_API_KEY; }
});

test('the salesperson state comes from their internet address, once a day', async () => {
  const real = globalThis.fetch; const asked = [];
  globalThis.fetch = async (url) => { asked.push(String(url)); return { ok: true, json: async () => ({ country_code: 'US', region: 'Texas' }) }; };
  try {
    assert.equal(await stateOfIp('203.0.113.9'), 'TX'); assert.equal(await stateOfIp('203.0.113.9'), 'TX'); assert.equal(asked.length, 1);
    assert.ok(asked[0].includes('get.geojs.io/v1/ip/geo/203.0.113.9.json'));
    assert.equal(await stateOfIp('10.0.0.1'), ''); assert.equal(await stateOfIp('172.20.1.1'), ''); assert.equal(asked.length, 1);
  } finally { globalThis.fetch = real; }
});

test('a wrong town from the source is replaced by the Census town when the street and ZIP match', async () => {
  const lines = [];
  const r = await suggestAddress({ q: '300 Atwood D' }, { fetchers: {
    photon: async () => ({ list: [P('300', 'Atwood Dr', 'Jessamine CO', 'KY', '40515')] }),
    census: async (line) => { lines.push(line); return /Jessamine/.test(line) ? [] : [{ street: '300 Atwood Dr', city: 'Lexington', state: 'KY', zip: '40515' }]; } } });
  assert.deepEqual(r.suggestions, [{ street: '300 Atwood Dr', city: 'Lexington', state: 'KY', zip: '40515', census: true }]);
  assert.equal(lines[1], '300 Atwood Dr, KY 40515');
});

test('a wrong town and ZIP: one building of that number on that street in the state is taken from the Census', async () => {
  const r = await suggestAddress({ q: '300 Atwood Dri' }, { fetchers: {
    photon: async () => ({ list: [P('300', 'Atwood Drive', 'Jessamine CO', 'KY', '40514')] }),
    census: async (line) => (line === '300 Atwood Drive, KY' ? [{ street: '300 Atwood Dr', city: 'Lexington', state: 'KY', zip: '40515' }] : []) } });
  assert.deepEqual(r.suggestions, [{ street: '300 Atwood Dr', city: 'Lexington', state: 'KY', zip: '40515', census: true }]);
});

test('a place name with no house number is searched with Google only, and listed as Google gives it', async () => {
  const real = process.env.GOOGLE_MAPS_API_KEY; process.env.GOOGLE_MAPS_API_KEY = 'g_test';
  try {
    const r = await suggestAddress({ q: 'Leidos Long Beach', near: 'MS' }, { fetchers: { googleNames: async () => ({ list: [{ label: 'Leidos', city: 'Long Beach', state: 'MS', placeId: 'ChIJleidos0001' }, { label: 'Elsewhere', city: 'Paris', state: '', placeId: 'x' }] }) } });
    assert.deepEqual(r.suggestions, [{ street: 'Leidos', city: 'Long Beach', state: 'MS', zip: '', placeId: 'ChIJleidos0001' }]);
    delete process.env.GOOGLE_MAPS_API_KEY;
    assert.deepEqual((await suggestAddress({ q: 'Leidos Biloxi' })).suggestions, []);
  } finally { if (real === undefined) delete process.env.GOOGLE_MAPS_API_KEY; else process.env.GOOGLE_MAPS_API_KEY = real; }
});

// Sean, 4 Dec 2026: 5600 West Sand Lake Road, Orlando FL 32819 is not in the Census street list, but Google has it.
test('verifyAddress: Google Maps or Geoverio confirms the exact house number, street, state and ZIP', async () => {
  const { verifyAddress } = await import('../server/address.js');
  const addr = { line1: '5600 West Sand Lake Road', city: 'Orlando', state: 'FL', zip: '32819' };
  const google = async () => ({ list: [{ num: '5600', streetName: 'W Sand Lake Rd', city: 'Orlando', state: 'FL', placeId: 'place-1' }, { num: '5600', streetName: 'Sand Lake Rd', city: 'Orlando', state: 'FL', placeId: 'place-2' }] });
  const details = async () => ({ street: '5600 W Sand Lake Rd', city: 'Orlando', state: 'FL', zip: '32819' });
  assert.deepEqual(await verifyAddress(addr, { fetchers: { google, details } }), { found: true, source: 'Google Maps', matched: '5600 W Sand Lake Rd, Orlando, FL 32819' });
  // Another house number, another ZIP or another street is not the same address.
  assert.equal((await verifyAddress({ ...addr, line1: '5601 West Sand Lake Road' }, { fetchers: { google, details } })).found, false);
  assert.equal((await verifyAddress(addr, { fetchers: { google, details: async () => ({ street: '5600 W Sand Lake Rd', city: 'Orlando', state: 'FL', zip: '32821' }) } })).found, false);
  assert.equal((await verifyAddress({ ...addr, line1: '5600 East Sand Lake Road' }, { fetchers: { google, details } })).found, false);
  const geoverio = async () => ({ list: [{ num: '5600', streetName: 'W Sand Lake Rd', city: 'Orlando', state: 'FL', zip: '32819' }] });
  assert.deepEqual(await verifyAddress(addr, { fetchers: { google: async () => ({ list: [] }), geoverio } }), { found: true, source: 'Geoverio', matched: '5600 W Sand Lake Rd, Orlando, FL 32819' });
});
