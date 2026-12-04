// Addresses the map services do not know can be used as typed (Sean, 4 Dec 2026: Kennedy Space Center).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTypedAddress, buildingStyleNumber } from '../web/core/address-typed.js';

test('a whole address typed in the street box fills street, city, state and ZIP', () => {
  const want = { street: 'L6-1581 Roberts Road', city: 'Kennedy Space Center', state: 'FL', zip: '32815' };
  assert.deepEqual(parseTypedAddress('L6-1581 Roberts Road, Kennedy Space Center, FL 32815'), want);
  assert.deepEqual(parseTypedAddress('L6-1581 Roberts Road, Kennedy Space Center, florida, 32815'), want);
  assert.deepEqual(parseTypedAddress('5098 A Ave, Long Beach, MS 39560-1234, USA'), { street: '5098 A Ave', city: 'Long Beach', state: 'MS', zip: '39560' });
  assert.equal(parseTypedAddress('L6-1581 Roberts Road'), null, 'a street alone is kept as typed, nothing else changes');
  assert.equal(parseTypedAddress('Roberts Road, Somewhere, ZZ 32815'), null);
});

test('building-style numbers are recognised, ordinary street numbers are not', () => {
  for (const s of ['L6-1581 Roberts Road', 'Bldg 4', 'Building M7-355']) assert.equal(buildingStyleNumber(s), true, s);
  for (const s of ['5098 A Ave', '123-45 Main St', '2100 Technology Dr', '']) assert.equal(buildingStyleNumber(s), false, s);
  assert.equal(buildingStyleNumber(['', 'L6-1581 Roberts Road']), true);
});
