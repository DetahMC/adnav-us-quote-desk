// Colorado local sales tax from the state's jurisdiction code and rate list (server/colorado.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { coloradoRate } from '../server/colorado.js';

const at = (place, county) => coloradoRate({ place, county }, '2026-11-30');
test('a city with one rate area in its county', () => {
  assert.equal(at('Denver city', 'Denver County').rate, 0.0915);
  assert.equal(at('Greeley city', 'Weld County').rate, 0.0701);
  assert.equal(at('Pueblo city', 'Pueblo County').rate, 0.076); // Pueblo West is a separate place without a city tax
  const b = at('Boulder city', 'Boulder County');
  assert.equal(b.rate, 0.09195);
  assert.equal(+b.parts.reduce((a, p) => a + p.rate, 0).toFixed(6), b.rate);
});
test('cities split into several rate areas block', () => {
  for (const [p, c] of [['Aurora city', 'Arapahoe County'], ['Colorado Springs city', 'El Paso County'], ['Lakewood city', 'Jefferson County'], ['Broomfield city', 'Broomfield County']]) assert.match(at(p, c).block, /more than one rate area|only special areas/, p);
});
test('outside city limits: only a county with a single unincorporated area', () => {
  assert.equal(at('', 'Moffat County').rate, 0.049);
  assert.match(at('', 'Boulder County').block, /more than one rate area/);
  assert.match(at('Niwot CDP', 'Boulder County').block, /more than one rate area/);
});
test('a row whose parts do not add up, an unknown city, and an out-of-date list block', () => {
  assert.match(at('Superior town', 'Boulder County').block, /do not add up/);
  assert.match(at('Nowhere city', 'Denver County').block, /not listed/);
  assert.match(coloradoRate({ place: 'Denver city', county: 'Denver County' }, '2027-01-02').block, /covers 2026-07-01 to 2026-12-31/);
});
