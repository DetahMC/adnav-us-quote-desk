import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPriceList } from '../web/core/pricing.js';
import { loadLeadTimes, suggestLeadTime } from '../web/core/leadtime.js';

loadPriceList(JSON.parse(fs.readFileSync('web/data/pricelist.json', 'utf8')));
loadLeadTimes(JSON.parse(fs.readFileSync('web/data/leadtimes.json', 'utf8')));

test('lead time: longest product line at its quantity band, kits use the unit row, accessories ignored', () => {
  const s = suggestLeadTime([{ part: 'BOREAS-A90', qty: 3 }, { part: 'CERTUS-MINI-D-EK', qty: 12 }, { part: 'GC-POE-CABLE-20M', qty: 1 }]);
  assert.equal(s.weeks, 14);
  assert.equal(s.text, '14 weeks after receipt of order');
  assert.deepEqual(s.perLine.map((x) => [x.part, x.weeks]), [['BOREAS-A90', 14], ['CERTUS-MINI-D-EK', 8]]);
});

test('lead time: "Consult Ops" or an unlisted product gives no suggestion', () => {
  assert.equal(suggestLeadTime([{ part: 'BOREAS-A90', qty: 30 }]).text, '');
  assert.deepEqual(suggestLeadTime([{ part: 'CHIMERA-AIR', qty: 1 }, { part: 'MOTUS2-OEM', qty: 1 }]).ask.length >= 1, true);
  assert.equal(suggestLeadTime([{ part: 'GC-POE-CABLE-20M', qty: 1 }]).text, '');
});
