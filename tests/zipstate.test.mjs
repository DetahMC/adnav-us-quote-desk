// ZIP code to state (web/core/zipstate.js). The Desk warns when a ship-to ZIP and state do not go
// together; it must never warn falsely. Every ZIP in leadership's tax table is checked against its
// own state here. Set QD_ZCTA (Census tab20_zcta520_county20_natl.txt) and QD_GEONAMES (GeoNames
// US.txt) to also check every ZIP those sources place in a state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { zipState, zipStates, zipStateMismatch, zipStatesText } from '../web/core/zipstate.js';
import { evaluate } from '../web/core/rules.js';
import { newQuote } from '../web/core/model.js';

const D = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../server/data/zip-table.json.gz', import.meta.url))).toString('utf8'));

test('every ZIP in leadership\'s tax table (40,969 rows, 52 files) is accepted in its own state', () => {
  const bad = Object.keys(D.zips).filter((k) => zipStateMismatch(k.slice(2), k.slice(0, 2)));
  assert.equal(Object.keys(D.zips).length, 40969);
  assert.deepEqual(bad, []);
});

test('southeastern Connecticut (063xx) is Connecticut; only 06390 Fishers Island is New York', () => {
  for (const z of ['06379', '06320', '06340', '06355', '06360', '06385', '06389']) {
    assert.deepEqual(zipStates(z), ['CT'], z);
    assert.equal(zipStateMismatch(z, 'CT'), false, z);
    assert.equal(zipStateMismatch(z, 'NY'), true, z);
  }
  assert.deepEqual(zipStates('06390'), ['NY']);
});

test('ZIPs that cross a state line are accepted in every state they touch', () => {
  for (const [z, sts] of [['57717', ['MT', 'SD', 'WY']], ['82082', ['CO', 'NE', 'WY']], ['03579', ['ME', 'NH']], ['20135', ['VA', 'WV']], ['89421', ['NV', 'OR']], ['99362', ['OR', 'WA']], ['63673', ['IL', 'MO']]]) {
    for (const s of sts) assert.equal(zipStateMismatch(z, s), false, `${z} ${s}`);
  }
  assert.equal(zipStateMismatch('57717', 'ND'), true);
});

test('odd ZIPs: Puerto Rico, IRS Austin, CVG airport, ZIP+4, bad input', () => {
  assert.equal(zipState('00901'), 'PR');
  assert.equal(zipState('73301'), 'TX');
  assert.equal(zipStateMismatch('45275', 'KY'), false);
  assert.equal(zipState('06379-1234'), 'CT');
  assert.equal(zipState('0637'), '');
  assert.equal(zipStateMismatch('0637', 'NY'), false);
  assert.equal(zipStateMismatch('06379', ''), false);
  assert.equal(zipStateMismatch('06379', 'ct'), false);
});

test('a real mismatch still warns, in plain words', () => {
  assert.equal(zipStateMismatch('90210', 'NV'), true);
  assert.equal(zipStatesText(['CA']), 'a California ZIP');
  assert.equal(zipStatesText(['AZ']), 'an Arizona ZIP');
  assert.equal(zipStatesText(['MT', 'SD', 'WY']), 'a ZIP in Montana, South Dakota and Wyoming');
});

test('the review questions carry the warning only for a real mismatch', () => {
  const q = newQuote();
  Object.assign(q.shipTo, { city: 'Pawcatuck', state: 'CT', zip: '06379' });
  const texts = (r) => [...r.questions, ...r.blockers].map((x) => x.text).join('\n');
  assert.doesNotMatch(texts(evaluate(q)), /ZIP 06379 is/);
  q.shipTo.state = 'NY';
  assert.match(texts(evaluate(q)), /Ship-to ZIP 06379 is a Connecticut ZIP, but the state is New York/);
});

const FIPS = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', 10: 'DE', 11: 'DC', 12: 'FL', 13: 'GA', 15: 'HI', 16: 'ID', 17: 'IL', 18: 'IN', 19: 'IA', 20: 'KS', 21: 'KY', 22: 'LA', 23: 'ME', 24: 'MD', 25: 'MA', 26: 'MI', 27: 'MN', 28: 'MS', 29: 'MO', 30: 'MT', 31: 'NE', 32: 'NV', 33: 'NH', 34: 'NJ', 35: 'NM', 36: 'NY', 37: 'NC', 38: 'ND', 39: 'OH', 40: 'OK', 41: 'OR', 42: 'PA', 44: 'RI', 45: 'SC', 46: 'SD', 47: 'TN', 48: 'TX', 49: 'UT', 50: 'VT', 51: 'VA', 53: 'WA', 54: 'WV', 55: 'WI', 56: 'WY', 72: 'PR' };
test('every Census 2020 ZIP area is accepted in every state it touches', { skip: !process.env.QD_ZCTA && 'set QD_ZCTA' }, () => {
  const bad = []; let n = 0;
  for (const line of fs.readFileSync(process.env.QD_ZCTA, 'utf8').split('\n').slice(1)) {
    const c = line.split('|'); const st = c[9] && FIPS[c[9].slice(0, 2)];
    if (!c[1] || !st) continue; n++;
    if (zipStateMismatch(c[1], st)) bad.push(`${c[1]} ${st}`);
  }
  assert.ok(n > 40000, String(n));
  assert.deepEqual(bad, []);
});
test('every GeoNames US postal code is accepted in its state', { skip: !process.env.QD_GEONAMES && 'set QD_GEONAMES' }, () => {
  const bad = []; let n = 0;
  for (const line of fs.readFileSync(process.env.QD_GEONAMES, 'utf8').split('\n')) {
    const c = line.split('\t'); if (c[0] !== 'US' || !FIPS[Object.keys(FIPS).find((k) => FIPS[k] === c[4])]) continue; n++;
    if (zipStateMismatch(c[1], c[4])) bad.push(`${c[1]} ${c[4]}`);
  }
  assert.ok(n > 40000, String(n));
  assert.deepEqual(bad, []);
});
