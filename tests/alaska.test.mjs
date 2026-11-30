// Alaska local sales tax from the ARSSTC rate sheet (server/alaska.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { alaskaRate } from '../server/alaska.js';

test('city inside a taxing borough: both layers with their caps', () => {
  const r = alaskaRate({ place: 'Homer city', county: 'Kenai Peninsula Borough' });
  assert.equal(r.rate, 0.0785);
  assert.deepEqual(r.layers.map((l) => [l.rate, l.item, l.txn]), [[0.03, 500, 500], [0.0485, 500, 500]]);
});
test('unified city and borough counted once; no member tax is 0%; seasonal and Haines block', () => {
  assert.equal(alaskaRate({ place: 'Juneau city and borough', county: 'Juneau City and Borough' }).rate, 0.05);
  assert.equal(alaskaRate({ place: 'Anchorage municipality', county: 'Anchorage Municipality' }).rate, 0);
  assert.match(alaskaRate({ place: 'Sitka city and borough', county: 'Sitka City and Borough' }).block, /seasonal/);
  assert.match(alaskaRate({ place: 'Haines CDP', county: 'Haines Borough' }).block, /townsite/);
});
