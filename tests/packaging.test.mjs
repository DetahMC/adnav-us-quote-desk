// Every price-list part must have its boxes, so FedEx can be priced without asking anyone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPackaging, packOrder } from '../web/core/packaging.js';

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
loadPackaging(read('../web/data/packaging.json'), {});
const parts = read('../web/data/pricelist.json').map((r) => r[0]);

test('every price-list part has packing', () => {
  const missing = parts.filter((p) => packOrder([{ part: p, qty: 1 }]).unknown.length);
  assert.deepEqual(missing, []);
});

test('packing follows the guide', () => {
  const boxes = (lines) => Object.fromEntries(packOrder(lines).boxes.map((b) => [b.box, b.count]));
  assert.deepEqual(boxes([{ part: 'CERTUS-MINI-D', qty: 13 }]), { Large: 1, Small: 1 });
  assert.deepEqual(boxes([{ part: 'GC-POE-CABLE-20M', qty: 1 }]), { Medium: 1 });
  assert.deepEqual(boxes([{ part: 'SUBSONUS-EK', qty: 1 }]), { Large: 2, Medium: 1, 'Compass Box': 1 });
  // The re-sent Shipping Guide (2 Dec 2026) has no GNSS Compass Evaluation Kit row: one Compass Box per kit, flagged.
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 1 }]), { 'Compass Box': 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }]), { 'Compass Box': 2 });
  assert.deepEqual(packOrder([{ part: 'GC2-EK-POE', qty: 1 }]).assumed.map((x) => x.part), ['GC2-EK-POE']);
  // Compass cables always follow the guide's Large cables rule (Accessories sheet), with or without a kit.
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }, { part: 'GC-POE-CABLE-20M', qty: 3 }]), { 'Compass Box': 2, Medium: 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 5 }, { part: 'GC-POE-CABLE-20M', qty: 5 }]), { 'Compass Box': 5, Large: 1 });
  assert.deepEqual(boxes([{ part: 'WARRANTY-2YR-CERTUS', qty: 1 }]), {});
});

test('boxes set by hand replace the guide boxes and keep the guide answer', async () => {
  const { quotePacking, boxesText } = await import('../web/core/packaging.js');
  const auto = quotePacking([{ part: 'GC2-EK-POE', qty: 2 }], null);
  assert.equal(auto.manual, undefined);
  const m = quotePacking([{ part: 'GC2-EK-POE', qty: 2 }], [{ box: 'Large', count: 1 }, { box: 'Large', count: '2' }, { box: 'No such box', count: 3 }, { box: 'Large', count: 0 }]);
  assert.equal(m.manual, true);
  assert.deepEqual(m.boxes.map((b) => [b.box, b.count]), [['Large', 3]]);
  assert.equal(boxesText(m.auto.boxes), boxesText(auto.boxes));
  assert.deepEqual(m.unknown, []);
  assert.equal(quotePacking([{ part: 'GC2-EK-POE', qty: 1 }], []).complete, false);
});
