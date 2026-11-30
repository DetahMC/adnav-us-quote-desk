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
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 1 }]), { 'Compass Box': 1, Medium: 1 });
  // Two Compass kits: two compasses, and their cables together in one Medium box (guide: Compass cables 1 to 4 in one Medium).
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }]), { 'Compass Box': 2, Medium: 1 });
  assert.deepEqual(boxes([{ part: 'GC2-EK-POE', qty: 2 }, { part: 'GC-POE-CABLE-20M', qty: 3 }]), { 'Compass Box': 2, Large: 1 });
  assert.match(packOrder([{ part: 'GC2-EK-POE', qty: 2 }]).notes[0], /no row for GNSS Compass evaluation kits/);
  assert.deepEqual(boxes([{ part: 'WARRANTY-2YR-CERTUS', qty: 1 }]), {});
});
