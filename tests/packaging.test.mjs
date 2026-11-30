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
  // A GNSS Compass evaluation kit ships complete in one Compass Box, kit cables included (guide, Kits & Systems).
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 1 }]), { 'Compass Box': 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }]), { 'Compass Box': 2 });
  // Compass cables ordered on their own use the Large cables rule; the kits add nothing to them.
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }, { part: 'GC-POE-CABLE-20M', qty: 3 }]), { 'Compass Box': 2, Medium: 1 });
  assert.deepEqual(packOrder([{ part: 'GC2-EK-POE', qty: 1 }]).assumed, []);
  assert.deepEqual(boxes([{ part: 'WARRANTY-2YR-CERTUS', qty: 1 }]), {});
});
