// Streamlined Sales Tax files: street ranges first, then ZIP+4 records filtered by the
// Census county and city, and any split between local tax sets is not confirmed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pad = (a) => { const r = Array(89).fill(''); a.forEach((v, i) => { r[i] = v; }); return r.join(','); };
const A = (low, high, side, pre, name, suf, zip, county, place, special) => { const r = ['A', '20050101', '29991231', low, high, side, pre, name, suf, '', '', '', '', '', 'TOWN', zip, '', '', '', '', '', '', '20', '20', county, place, '', '', '']; if (special) r.push('ST', special, '63'); return pad(r); };
const F4 = (zip, county, place, special) => { const r = ['4', '20050101', '29991231', '', '', '', '', '', '', '', '', '', '', '', '', '', '', zip, '0000', zip, '9999', '', '20', '20', county, place, '', '', '']; if (special) r.push('ST', special, '63'); return pad(r); };
const boundary = [
  A('400', '498', 'E', 'N', 'MAIN', 'ST', '67202', '173', '79000'),
  A('401', '499', 'O', 'N', 'MAIN', 'ST', '67202', '173', '79000', '11AAA'),
  F4('67203', '173', '79000'), F4('67203', '173', '79000'), F4('67203', '173', ''),
  F4('67204', '173', '79000', '22BBB'), F4('67204', '173', '79000'), F4('67205', '173', '79000', '22BBB'),
].join('\n');
const rates = ['20,45,20,0.06500,0.06500,0,0,20230101,20991231', '20,00,173,0.01000,0.01000,0,0,20080101,20991231', '20,01,79000,0.01500,0.01500,0,0,20100101,20991231', '20,63,11AAA,0.00500,0.00500,0,0,20100101,20991231'].join('\n');
const names = { b: 'KSB2099Q1JAN01.csv', r: 'KSR2099Q1JAN01.csv' };
for (const f of Object.values(names)) fs.rmSync(path.join(os.tmpdir(), 'quote-desk', 'sst', f), { force: true });
globalThis.fetch = async (url) => {
  const u = String(url);
  const body = u.endsWith('/Boundary/') ? `<A HREF="/ratesandboundry/Boundary/${names.b}">` : u.endsWith('/Rates/') ? `<A HREF="/ratesandboundry/Rates/${names.r}">` : u.endsWith(names.b) ? boundary : u.endsWith(names.r) ? rates : null;
  return { ok: body != null, status: body != null ? 200 : 404, text: async () => body, arrayBuffer: async () => Buffer.from(body) };
};
const { sstRate } = await import('../server/sst.js');
const SUF = new Set(['ST', 'AVE']);
const q = (street, zip, countyFips = '20173', placeFips = '79000') => sstRate({ state: 'KS', street, zip, date: '2026-11-30', countyFips, placeFips, suffixes: SUF });

test('street range: even and odd sides can carry different districts', async () => {
  assert.equal((await q('450 N MAIN ST', '67202')).rate, 0.09);
  assert.equal((await q('451 N MAIN ST', '67202')).rate, 0.095);
});
test('no street range: ZIP+4 records in the same county and city decide, when they agree', async () => {
  const r = await q('10 ELM ST', '67203'); assert.equal(r.rate, 0.09); assert.match(r.how, /ZIP code, county and city/);
  assert.equal((await q('10 ELM ST', '67203', '20173', '')).rate, 0.075); // outside the city
});
test('a special district splitting the ZIP is not confirmed', async () => {
  const r = await q('10 ELM ST', '67204'); assert.equal(r.rate, undefined); assert.match(r.ambiguous, /ZIP\+4 decides/);
});
test('a district with no current rate is not confirmed', async () => {
  const r = await q('10 ELM ST', '67205'); assert.match(r.ambiguous, /no current rate for district 22BBB/);
});
