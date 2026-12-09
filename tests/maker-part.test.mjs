import test from 'node:test';
import assert from 'node:assert/strict';
import './env.mjs';
// Sean, 9 Dec 2026: he typed Calian's own number 33-3990XF-01-10 and the Desk called it end of life.
// Calculator v12 sells that antenna as TW3990XF-G, so the Desk offers TW3990XF-G instead.
test("a maker's own part number leads to the Calculator v12 part that carries its model", async () => {
  const { makerPart } = await import('../web/core/pricing.js');
  for (const t of ['33-3990XF-00-10-5000', '33-3990XF-14-01', '33 3990XF 01 10', 'tw3990xf', 'TW3990XF-01']) assert.equal(makerPart(t), '33-3990XF-01-10', t);
  assert.equal(makerPart('33-990XF-00-01'), 'ARM990XF-1');
  assert.equal(makerPart('33-977XF-01-01'), 'AJ977XF');
  assert.equal(makerPart('VSP-6337L'), 'VSP6337L');
  // Digits-only models count only in Calian's 33-<model>-... format.
  assert.equal(makerPart('33-8825-01-10'), 'TW8825');
  assert.equal(makerPart('ABC-8825-01'), null);
  assert.equal(makerPart('8825'), null);
});
test('nothing is guessed: calculator parts, other numbers and near misses give no maker match', async () => {
  const { makerPart } = await import('../web/core/pricing.js');
  for (const t of ['TW3990XF-G', '33-3990XF-01-10', 'CERTUS-EVO', '33-3990-01-10', '33-3991XF-01-10', 'D38999/26WD35SN', 'RJ45', 'M12-POWER', '12VPWR', '', '33-4990XF-01']) assert.equal(makerPart(t), null, t);
});
test('a customer email quoting another Calian version of the antenna gets the suggestion, not "end of life"', async () => {
  const { allParts } = await import('../web/core/pricing.js');
  const { parseRequestEmail } = await import('../web/core/intake.js');
  const { fromEmail } = await import('../web/core/model.js');
  const parts = allParts().map((x) => x.part);
  const text = 'From: Jane Doe <jane@example.com>\nSubject: RFQ antennas\n\nHi,\nPlease quote 2 x 33-3990XF-14-01 (Calian TW3990XF antenna).\nThanks,\nJane Doe\nExample Corp';
  const r = parseRequestEmail(text, parts, { today: '2026-12-09' });
  const u = r.fields.unknownParts.find((x) => x.text === '33-3990XF-14-01');
  assert.ok(u && u.maker === '33-3990XF-01-10' && u.qty === 2, JSON.stringify(r.fields.unknownParts));
  assert.ok(r.found.some(([k, v]) => k === "Maker's part number" && /33-3990XF-01-10/.test(v)), JSON.stringify(r.found));
  assert.ok(!r.found.some(([k, v]) => /end of life/.test(k) && /3990XF/.test(v)));
});
// Purchasing (Jenny Tran-Cruz, 23 Jul 2026) renamed TW3990XF-G to its vendor number 33-3990XF-01-10;
// Sean, 9 Dec 2026: quotes print 33-3990XF-01-10, priced as Calculator v12's TW3990XF-G.
test('33-3990XF-01-10 is quoted under its new name at the TW3990XF-G price; the calculator copy keeps TW3990XF-G', async () => {
  const { calculate, normalizePart, allParts, isAccessory } = await import('../web/core/pricing.js');
  for (const typed of ['33-3990XF-01-10', 'tw3990xf-g']) {
    const c = calculate({ lines: [{ part: typed, qty: 2 }] });
    const l = c.lines[0];
    assert.equal(l.part, '33-3990XF-01-10', typed); assert.equal(l.calcPart, 'TW3990XF-G');
    assert.equal(l.unit, 538.34); assert.equal(l.ext, 1076.68); assert.ok(l.ok, l.check);
  }
  assert.equal(normalizePart('tw3990xf-g'), '33-3990XF-01-10'); assert.equal(normalizePart('33 3990XF 01 10'), '33-3990XF-01-10');
  const names = allParts().map((x) => x.part);
  assert.ok(names.includes('33-3990XF-01-10') && !names.includes('TW3990XF-G'));
  assert.equal(names.length, new Set(names).size, 'each item listed once');
  assert.ok(isAccessory('33-3990XF-01-10'));
});
test("the calculator copy writes TW3990XF-G, so the workbook's own price lookup finds it", async () => {
  const { newQuote } = await import('../web/core/model.js');
  const { evaluate } = await import('../web/core/rules.js');
  const { calculatorInputs, FIRST_ROW } = await import('../web/core/xlsx.js');
  const q = newQuote({}); q.lines = [{ part: '33-3990XF-01-10', qty: 2, desc: 'Calian TW3990XF Full Band antenna', specialPrice: '', approver: '', fee: '' }];
  const qc = calculatorInputs(q, evaluate(q)).qc;
  assert.equal(qc[`B${FIRST_ROW}`], 'TW3990XF-G'); assert.equal(qc[`C${FIRST_ROW}`], 2);
});
test('33-3990XF-01-10 packs as the guide packs TW3990XF-G, and an email naming either gets a 33-3990XF-01-10 line', async () => {
  const { packOrder } = await import('../web/core/packaging.js');
  const { allParts } = await import('../web/core/pricing.js');
  const { parseRequestEmail } = await import('../web/core/intake.js');
  const box = (part) => { const r = packOrder([{ part, qty: 2 }]); return [r.boxes, r.totalBoxes, r.totalWeight, r.assumed.map((a) => a.packedAs)]; };
  assert.deepEqual(box('33-3990XF-01-10'), box('TW3990XF-G'));
  assert.deepEqual(packOrder([{ part: '33-3990XF-01-10', qty: 2 }]).unknown, []);
  const parts = allParts().map((x) => x.part);
  for (const n of ['33-3990XF-01-10', 'TW3990XF-G']) {
    const r = parseRequestEmail(`From: Jane Doe <jane@example.com>\nSubject: RFQ\n\nPlease quote 2 x ${n} antennas.\nThanks,\nJane`, parts, { today: '2026-12-09' });
    assert.deepEqual(r.fields.lines.map((l) => [l.part, l.qty]), [['33-3990XF-01-10', 2]], n);
    assert.deepEqual(r.fields.unknownParts, [], n);
  }
});
