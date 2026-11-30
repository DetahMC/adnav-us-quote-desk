// Shipping taxability by state: each state's own rule (web/core/shipping-tax.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHIPPING_TAX, shippingTaxBase } from '../web/core/shipping-tax.js';
const NO_SALES_TAX = ['DE', 'MT', 'NH', 'OR'];

const q = (extra = {}) => ({ deliveryTerm: 'CPT', shipping: { status: 'confirmed', amount: 100, cost: 60 }, ...extra });

test('every state with a sales tax has a shipping rule with a source', () => {
  const all = ['AK','AL','AR','AZ','CA','CO','CT','DC','FL','GA','HI','IA','ID','IL','IN','KS','KY','LA','MA','MD','ME','MI','MN','MO','MS','NC','ND','NE','NJ','NM','NV','NY','OH','OK','PA','RI','SC','SD','TN','TX','UT','VA','VT','WA','WI','WV','WY'];
  for (const st of all) { const r = SHIPPING_TAX[st]; assert.ok(r, st); assert.ok(r.cite && /^https:\/\//.test(r.url) && r.text, st); }
  for (const st of NO_SALES_TAX) assert.equal(SHIPPING_TAX[st], undefined, st);
});
test('taxable, exempt and FCA', () => {
  assert.equal(shippingTaxBase(q(), 'TX').amount, 100);
  assert.equal(shippingTaxBase(q(), 'AL').amount, 0);
  assert.equal(shippingTaxBase(q({ deliveryTerm: 'FCA' }), 'TX').amount, 0);
});
test('Massachusetts and Michigan tax only what is charged above our cost', () => {
  assert.equal(shippingTaxBase(q(), 'MA').amount, 40);
  assert.match(shippingTaxBase(q({ shipping: { amount: 100, cost: '' } }), 'MI').need, /FedEx cost/);
});
test('California: CPT taxes only the amount above cost, DAP taxes all of it', () => {
  assert.equal(shippingTaxBase(q(), 'CA').amount, 40);
  assert.equal(shippingTaxBase(q({ deliveryTerm: 'DAP' }), 'CA').amount, 100);
});
test('Colorado, Florida, Missouri ask whether the customer could have avoided the charge', () => {
  for (const st of ['CO', 'FL', 'MO']) {
    assert.ok(shippingTaxBase(q(), st).need, st);
    assert.equal(shippingTaxBase(q({ shipOptional: 'yes' }), st).amount, 0, st);
    assert.equal(shippingTaxBase(q({ shipOptional: 'no' }), st).amount, 100, st);
  }
  assert.equal(shippingTaxBase(q({ shipOptional: 'yes' }), 'IL').amount, 40);
});
