// Example part numbers shown as hints must be current Calculator v11 parts (Sean, 2 Dec: an
// end-of-life example was showing on the Prices tab).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const v11 = new Set(JSON.parse(fs.readFileSync(new URL('../web/data/pricelist.json', import.meta.url), 'utf8')).map((r) => r[0]));
const END_OF_LIFE = ['CERTUS-EVO-EK']; // named end of life by Sean, although v11 still prices it

test('Every example part the site offers is in Calculator v11 and not end of life', () => {
  const list = /const EXAMPLE_PARTS = \[([^\]]*)\]/.exec(app); assert.ok(list, 'EXAMPLE_PARTS not found');
  const parts = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(parts.length > 0);
  for (const p of parts) { assert.ok(v11.has(p), `${p} is not in Calculator v11`); assert.ok(!END_OF_LIFE.includes(p), `${p} is end of life`); }
});

test('No hint or placeholder hard-codes a part number', () => {
  const hints = [...app.matchAll(/placeholder="([^"]*)"|\bph: '([^']*)'/g)].map((m) => m[1] || m[2]);
  assert.ok(hints.length > 10);
  const code = /\b(?:CERTUS|BOREAS|MOTUS2?|GC2|HYDRUS|SUBSONUS|ADU2|CHIMERA|POC)-[A-Z0-9-]+/;
  for (const h of hints) assert.doesNotMatch(h, code, `hint "${h}" names a part number: use examplePart()`);
});
