import test from 'node:test';
import assert from 'node:assert/strict';
import './env.mjs';
// Sean, 4 Dec 2026 price check: the quote printed M1.6X4MM-SH-SS; Calculator v12 spells it M1.6x4MM-SH-SS.
test('a line keeps the part number exactly as Calculator v12 spells it, however it was typed', async () => {
  const { calculate } = await import('../web/core/pricing.js');
  const c = calculate({ lines: [{ part: 'm1.6X4mm-sh-ss', qty: 1 }, { part: 'gc2-poe', qty: 2 }] });
  assert.deepEqual(c.lines.map((l) => l.part), ['M1.6x4MM-SH-SS', 'GC2-POE']);
});
