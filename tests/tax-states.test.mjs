// The state-by-state tax table shown in the website must match what the server actually does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TAX_STATES } from '../web/core/tax-states.js';
import { SHIPPING_TAX } from '../web/core/shipping-tax.js';
import { STATE_RATES } from '../server/tax.js';
import { SST_LOCAL } from '../server/sst.js';

test('every state and DC is in the table, with the server\'s state rate', () => {
  for (const [st, rate] of Object.entries(STATE_RATES)) {
    assert.ok(TAX_STATES[st], st);
    assert.equal(TAX_STATES[st].stateRate, rate, st);
  }
  assert.equal(Object.keys(STATE_RATES).length, 51);
});
test('no-tax states are the server\'s no-tax states, and every taxing state has a shipping rule', () => {
  for (const [st, s] of Object.entries(TAX_STATES)) {
    if (s.how === 'none') assert.equal(SHIPPING_TAX[st], undefined, st);
    else if (st !== 'PR') assert.ok(SHIPPING_TAX[st], st);
  }
  assert.deepEqual(Object.keys(TAX_STATES).filter((k) => TAX_STATES[k].how === 'none').sort(), ['DE', 'MT', 'NH', 'OR']);
});
test('states the server confirms from the SST files are shown as automatic', () => {
  for (const st of SST_LOCAL) assert.equal(TAX_STATES[st].how, 'auto', st);
});
test('states shown as entered by hand give the official lookup', () => {
  for (const [st, s] of Object.entries(TAX_STATES)) if (s.how === 'manual' || s.how === 'partly') assert.match(s.lookup || s.gaps || '', /\S/, st);
  for (const [st, s] of Object.entries(TAX_STATES)) if (s.how === 'manual') assert.match(s.lookup, /^https:\/\//, st);
});
