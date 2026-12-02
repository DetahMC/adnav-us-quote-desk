// Builds calculator workbooks for every catalog item under many scenarios,
// plus the figures our engine expects, so an independent spreadsheet engine
// (LibreOffice) can recalculate the real workbook and compare.
import fs from 'fs';
import { env } from '../env.mjs';
import { allParts } from '../../web/core/pricing.js';
import { newQuote } from '../../web/core/model.js';
import { evaluate } from '../../web/core/rules.js';
import { buildCalculatorXlsx } from '../../web/core/xlsx.js';

const outDir = process.argv[2] || 'out/verify';
fs.mkdirSync(outDir, { recursive: true });
const parts = allParts().map((p) => p.part);
const scenarios = [
  { id: 'qty1-cpt', qty: () => 1, q: { deliveryTerm: 'CPT', shipping: { status: 'confirmed', amount: 125.5 } } },
  { id: 'qty100-fca', qty: () => 100, q: { deliveryTerm: 'FCA' } },
  { id: 'qty99-dap-tax', qty: () => 99, q: { deliveryTerm: 'DAP', shipping: { status: 'confirmed', amount: 410.37 }, tax: { status: 'confirmed', amount: 1234.56 } } },
  { id: 'qty250-fee-net60', qty: (i) => 250 + i, q: { feeDefault: 7.5, feeSetBy: 'Carlos Aguirre', paymentTerms: 'Net 60', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Troy Spier', rates: { costOfMoneyRate: 0.08 }, shipping: { status: 'confirmed', amount: 99 } } },
  { id: 'mixed-special-linefee-dutyfree-net90', qty: (i) => (i % 3 === 0 ? 150 : 3), line: (i, p) => (i % 4 === 1 ? { specialPrice: 50, approver: 'Mike Cohen' } : i % 4 === 2 ? { fee: 12 } : {}), q: { paymentTerms: 'Net 90', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Mike Cohen', rates: { costOfMoneyRate: 0.1 }, feeDefault: 3, feeSetBy: 'Ted Evans', shipping: { status: 'confirmed', amount: 77.77 } } },
];
const expected = {};
for (const sc of scenarios) {
  for (let b = 0; b < parts.length; b += 15) {
    const chunk = parts.slice(b, b + 15);
    const base = newQuote();
    const q = Object.assign(base, { customer: 'Verify Co', sfQuote: 'Q-TEST', quoteDate: '2026-11-25', deliveryTerm: 'CPT', taxExempt: 'no' }, sc.q, { rates: { ...base.rates, ...(sc.q.rates || {}) } });
    q.shipTo = { company: 'Verify Co', street: ['1 Test St'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' };
    q.lines = chunk.map((p, i) => ({ part: p, qty: sc.qty(i), desc: '', ...(sc.line ? sc.line(i, p) : {}) }));
    const ev = evaluate(q);
    const name = `${sc.id}-${String(b / 15).padStart(2, '0')}.xlsx`;
    fs.writeFileSync(`${outDir}/${name}`, await buildCalculatorXlsx(env.calcTemplate, q, ev, env));
    const c = ev.calc;
    expected[name] = { dutyRate: c.dutyRate, lines: c.lines.map((l) => ({ part: l.part, qty: l.qty, unit: l.unit, ext: l.ext, ok: l.ok, check: l.check, feePct: l.feePct, special: l.special })), subtotal: c.subtotal, tax: c.tax, shipping: c.shippingQuoted, costOfMoney: c.costOfMoney, total: c.total, v1Total: c.v1Total };
  }
}
fs.writeFileSync(`${outDir}/expected.json`, JSON.stringify(expected, null, 1));
console.log(Object.keys(expected).length, 'workbooks');
