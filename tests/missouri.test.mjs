// Missouri use tax from the state's rate and boundary databases (server/missouri.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { missouriRate } from '../server/missouri.js';

test('address ranges give the use tax rate; sales rate shown for reference', () => {
  const r = missouriRate('1200 MARKET ST, ST LOUIS, MO, 63103', '63103');
  assert.equal(r.rate, 0.09013); assert.equal(r.salesRate, 0.09679);
});
test('an address not in the file blocks unless its whole ZIP is one tax area', () => {
  assert.ok(missouriRate('701 E BROADWAY, COLUMBIA, MO, 65201', '65201').none);
});
