// Leadership's ZIP code tax table (server/data/zip-table.json.gz): every ZIP loads, and the rates
// match the files leadership gave us. Set QD_TAXRATES to the folder holding the
// TAXRATES_ZIP5_<ST><YYYYMM>.csv files to compare every row with the originals.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { zipTable, zipTableLabel } from '../server/zip-table.js';

const D = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../server/data/zip-table.json.gz', import.meta.url))).toString('utf8'));
const STATES = ['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS', 'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV', 'NY', 'OH', 'OK', 'OR', 'PA', 'PR', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY'];

test('all 52 files (50 states, DC, Puerto Rico) for one month, 40,969 ZIPs', () => {
  assert.equal(D.files.length, 52);
  assert.deepEqual(D.files.map((f) => f.slice(14, 16)).sort(), [...STATES].sort());
  assert.equal(zipTableLabel(), 'December 2026');
  assert.equal(Object.keys(D.zips).length, 40969);
});
test('every ZIP loads with a sane rate and a check result', () => {
  const seen = {};
  for (const key of Object.keys(D.zips)) {
    const z = zipTable(key.slice(0, 2), key.slice(2));
    assert.ok(z, key);
    assert.ok(z.rate >= 0 && z.rate < 0.2, `${key} ${z.rate}`);
    assert.ok(['ok', 'rule', 'fixed', 'split', 'unchecked'].includes(z.status), key);
    if (z.status === 'split') { assert.equal(z.use, null, key); assert.ok(z.rates.length >= 1 && z.why && z.src, key); }
    else { assert.ok(z.use >= 0 && z.use < 0.2, key); }
    if (z.status === 'fixed') assert.ok(z.why && z.src && Math.abs(z.use - z.rate) > 0.00004, key);
    seen[z.state] = (seen[z.state] || 0) + 1;
  }
  assert.equal(Object.keys(seen).length, 52);
});
test('known answers: checked against the states\' own data', () => {
  const z = (st, zip) => zipTable(st, zip);
  assert.equal(z('MS', '39532').use, 0.07);  // Leidos Long Beach (Salesforce ZIP)
  assert.equal(z('MS', '39560').use, 0.07);  // Long Beach's own ZIP
  assert.equal(z('NV', '89101').use, 0.08375); // table: 16.75% "4th & Stewart TID"
  assert.equal(z('TN', '37203').use, 0.0975); // Nashville transit surcharge since 1 Feb 2025; table 9.25%
  assert.equal(z('CT', '06338').use, 0.0635); // no local tax in Connecticut; table 13.7%
  assert.equal(z('HI', '96813').use, 0.04712); // Hawaii pass-on rate; table 4.5%
  assert.equal(z('PR', '00901').use, 0.115);
  assert.equal(z('OR', '97201').use, 0);
  assert.equal(z('LA', '70112').status, 'split'); // table names Harahan for New Orleans
  assert.equal(z('TX', '78701').use, 0.0825);
  assert.equal(z('XX', '12345'), null);
});
const dir = process.env.QD_TAXRATES;
test('every row matches the original files', { skip: !dir && 'set QD_TAXRATES to the folder with the TAXRATES_ZIP5 files' }, () => {
  let n = 0;
  for (const f of D.files) {
    const st = f.slice(14, 16);
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).slice(1);
    for (const l of lines) {
      const c = l.split(',');
      const z = zipTable(st, c[1]);
      assert.equal(z.rate, Math.round(+c[3] * 1e6) / 1e6, `${st} ${c[1]}`);
      n++;
    }
  }
  assert.equal(n, 40969);
});
