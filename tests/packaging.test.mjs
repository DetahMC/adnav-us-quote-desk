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
  // Shipping Guide, Kits & Systems (row added 2 Dec 2026 at Sean's request): one Compass Box per kit, not flagged.
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 1 }]), { 'Compass Box': 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }]), { 'Compass Box': 2 });
  assert.deepEqual(packOrder([{ part: 'GC2-EK-POE', qty: 1 }]).assumed, []);
  // Sean, 4 Dec 2026: the kit already holds its own cables; extra Compass cables ordered with a kit get their own box (Large cables rule).
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }, { part: 'GC-POE-CABLE-20M', qty: 3 }]), { 'Compass Box': 2, Medium: 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 5 }, { part: 'GC-POE-CABLE-20M', qty: 5 }]), { 'Compass Box': 5, Large: 1 });
  assert.deepEqual(boxes([{ part: 'WARRANTY-2YR-CERTUS', qty: 1 }]), {});
  // Sean, 4 Dec 2026 (Shipping Guide updated the same day): Boreas cables follow the Large cables rule, and
  // each Boreas unit ships in its own Large box (Quantity Rules).
  for (const p of ['CABLE-BOREAS50-UNT-3M', 'CABLE-38999-19-32-BREAKOUT', 'CABLE-38999-19-32-UNT-5M', 'CABLE-38999-RJ45-3M']) {
    assert.deepEqual(boxes([{ part: p, qty: 1 }]), { Medium: 1 }, p);
    assert.deepEqual(boxes([{ part: p, qty: 12 }]), { Large: 1, Medium: 1 }, p);
    assert.deepEqual(packOrder([{ part: p, qty: 1 }]).assumed, [], p + ' is named in the guide');
  }
  for (const n of [1, 2, 5, 10]) assert.deepEqual(boxes([{ part: 'BOREAS-D90-MX5-BLK', qty: n }]), { Large: n });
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
