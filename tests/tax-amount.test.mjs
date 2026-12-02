// Tax amounts where the law limits the taxable price of a single item.
import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from './env.mjs';
import { newQuote } from '../web/core/model.js';
import { calculate } from '../web/core/pricing.js';
void env;

function q(tax, lines, over = {}) {
  const x = newQuote({});
  return Object.assign(x, { quoteDate: '2026-11-30', lines, dutyFree: true, deliveryTerm: 'CPT', shipping: { status: 'confirmed', amount: 100 }, tax }, over);
}
test('Tennessee: local tax only on the first $1,600 of each item, 2.75% state single article tax from $1,600 to $3,200', () => {
  const tn = { localLimit: 1600, stateRate: 0.07, singleArticleRate: 0.0275, singleArticleFrom: 1600, singleArticleTo: 3200 };
  const c = calculate(q({ status: 'calculated', rate: 0.0975, shippingTaxable: true, dutiesTaxable: true, tnSingleArticle: tn }, [{ part: 'CERTUS', qty: 2, desc: '' }]));
  const p = c.lines[0].unit;
  assert.ok(p > 3200, 'test uses an item over $3,200');
  // Per item: 7% state on the full price, 2.75% local on the first $1,600, 2.75% single article on $1,600-$3,200. Shipping at the full 9.75%.
  const want = Math.round((2 * (0.07 * p + 0.0275 * 1600 + 0.0275 * 1600) + 100 * 0.0975) * 100) / 100;
  assert.equal(c.taxConfirmed, want);
  assert.ok(c.taxConfirmed < (2 * p + 100) * 0.0975, 'less than the full rate on the full price');
});
test('Tennessee: a cheap item is taxed at the full rate', () => {
  const tn = { localLimit: 1600, stateRate: 0.07, singleArticleRate: 0.0275, singleArticleFrom: 1600, singleArticleTo: 3200 };
  const c = calculate(q({ status: 'calculated', rate: 0.0975, shippingTaxable: false, dutiesTaxable: true, tnSingleArticle: tn }, [{ part: 'AN-CABLE-M12-ETHERNET', qty: 3, desc: '' }]));
  assert.ok(c.lines[0].unit < 1600);
  assert.equal(c.taxConfirmed, Math.round(c.subtotal * 0.0975 * 100) / 100);
});
test('Arizona: city tax at the full rate only on the first part of each single item (Phoenix: 2.8% to $14,338, 2% above)', () => {
  const az = { cityRate: 0.028, over: 14338, overRate: 0.02 };
  const c = calculate(q({ status: 'calculated', rate: 0.091, shippingTaxable: true, dutiesTaxable: true, azSingleItem: az }, [{ part: 'CERTUS', qty: 1, desc: '' }], { lines: [{ part: 'CERTUS', qty: 1, desc: '', specialPrice: 20000, approver: 'Troy Spier' }] }));
  const p = c.lines[0].unit;
  assert.equal(p, 20000);
  const want = Math.round((0.063 * p + 0.028 * 14338 + 0.02 * (p - 14338) + 100 * 0.091) * 100) / 100;
  assert.equal(c.taxConfirmed, want);
});
test('Alaska caps: Kenai Peninsula Borough 3% and Homer 4.85%, each only on the first $500 of the sale', () => {
  const caps = [{ name: 'Kenai Peninsula Borough', rate: 0.03, item: 500, txn: 500 }, { name: 'Homer City', rate: 0.0485, item: 500, txn: 500 }];
  const c = calculate(q({ status: 'calculated', rate: 0.0785, shippingTaxable: true, dutiesTaxable: true, akCaps: caps }, [{ part: 'CERTUS', qty: 2, desc: '' }]));
  assert.equal(c.taxConfirmed, Math.round((0.03 * 500 + 0.0485 * 500) * 100) / 100);
  assert.equal(c.taxRange, null);
});
test('Alaska caps: an item-only cap where spreading shipping over the items changes the tax blocks with both amounts', () => {
  const caps = [{ name: 'Ketchikan Gateway Borough', rate: 0.025, item: 2000, txn: null }];
  const c = calculate(q({ status: 'calculated', rate: 0.025, shippingTaxable: true, dutiesTaxable: true, akCaps: caps }, [{ part: 'AN-CABLE-M12-ETHERNET', qty: 1, desc: '' }, { part: 'CERTUS', qty: 1, desc: '' }]));
  assert.ok(c.lines[0].unit < 2000 && c.lines[1].unit > 2000);
  assert.equal(c.taxConfirmed, null); assert.ok(c.taxRange.low < c.taxRange.high);
});

test('Policy v2 section 6: sales tax cannot be switched off; only an exemption certificate removes the line', async () => {
  const { deriveTax } = await import('../web/core/tax.js');
  const { newQuote } = await import('../web/core/model.js');
  const q = newQuote(); q.shipTo.state = 'CO'; q.taxOnQuote = 'no'; // a setting from before Policy v2 is ignored
  assert.notEqual(deriveTax(q, {}).status, 'excluded');
  q.taxExempt = 'yes';
  assert.equal(deriveTax(q, {}).status, 'exempt');
});
