// Builds US Quote Price Calculator v12 workbooks for every price-list part under many
// scenarios, plus the figures the Desk shows, so an independent spreadsheet engine
// (LibreOffice) can recalculate the real workbook and compare (tests/verify/compare.py).
import fs from 'fs';
import { env } from '../env.mjs';
import { allParts } from '../../web/core/pricing.js';
import { newQuote } from '../../web/core/model.js';
import { evaluate, effectiveQuote } from '../../web/core/rules.js';
import { buildCalculatorXlsx } from '../../web/core/xlsx.js';

const outDir = process.argv[2] || 'out/verify';
fs.mkdirSync(outDir, { recursive: true });
const parts = allParts().map((p) => p.part);
const TX = { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test' };
const scenarios = [
  { id: 'qty1-cpt-tax', qty: () => 1, q: { deliveryTerm: 'CPT', shipping: { status: 'confirmed', amount: 125.5 }, tax: TX } },
  { id: 'qty100-fca-tax', qty: () => 100, q: { deliveryTerm: 'FCA', tax: TX } },
  { id: 'qty99-dap-shiptaxed', qty: () => 99, q: { deliveryTerm: 'DAP', deliveryDoc: 'PO 1 clause 4', shipping: { status: 'confirmed', amount: 410.37, beth: true }, tax: { ...TX, shippingTaxable: true } } },
  { id: 'qty250-fee-net60-com', qty: (i) => 250 + i, q: { feeDefault: 12.5, feeSetBy: 'Carlos Aguirre', paymentTerms: 'Net 60', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Troy Spier', rates: { costOfMoneyRate: 0.08 }, shipping: { status: 'confirmed', amount: 99 }, tax: TX } },
  { id: 'mixed-special-linefee-exempt-net90-estimate', qty: (i) => (i % 3 === 0 ? 150 : 3), line: (i) => (i % 4 === 1 ? { specialPrice: 50, approver: 'Mike Cohen' } : i % 4 === 2 ? { fee: 4 } : i % 4 === 3 ? { fee: 15 } : {}), q: { docType: 'estimate', paymentTerms: 'Net 90', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Mike Cohen', rates: { costOfMoneyRate: 0.1 }, feeSetBy: 'Ted Evans', shipping: { status: 'confirmed', amount: 77.77 }, tax: { status: 'exempt', note: 'certificate' }, taxExempt: 'yes' } },
  { id: 'fob-origin-partial-ship-tax', qty: (i) => 1 + (i % 7), q: { deliveryTerm: 'FOBO', deliveryDoc: 'Contract 7', shipping: { status: 'confirmed', amount: 200 }, tax: { ...TX, shippingTaxable: true, shippingTaxedAmount: 120 } } },
];
const expected = {};
for (const sc of scenarios) {
  for (let b = 0; b < parts.length; b += 15) {
    const chunk = parts.slice(b, b + 15);
    const base = newQuote();
    const q = Object.assign(base, { customer: 'Verify Co', sfQuote: 'Q-TEST', quoteDate: '2026-12-02', docType: 'quotation', deliveryTerm: 'CPT', taxExempt: 'no', accountManager: { name: 'Test Person' } }, sc.q, { rates: { ...base.rates, ...(sc.q.rates || {}) } });
    q.shipTo = { company: 'Verify Co', street: ['1 Test St'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' };
    q.lines = chunk.map((p, i) => ({ part: p, qty: sc.qty(i), desc: '', ...(sc.line ? sc.line(i, p) : {}) }));
    const ev = evaluate(q);
    const qe = effectiveQuote(q); // what buildPackage fills the workbook from
    const name = `${sc.id}-${String(b / 15).padStart(2, '0')}.xlsx`;
    fs.writeFileSync(`${outDir}/${name}`, await buildCalculatorXlsx(env.calcTemplate, qe, ev, env));
    const c = ev.calc;
    expected[name] = {
      lines: c.lines.map((l) => ({ part: l.part, list: l.listPrice, duty: l.dutyUnit, before: l.before, fee: l.feePct, unit: l.unit, ext: l.ext, ok: l.ok, check: l.check })),
      L41: c.subtotal, L43: c.shippingQuoted, L44: c.tax, L45: c.costOfMoney, L46: c.total, L47: c.dutiesInside,
      linesOk: c.lines.every((l) => l.ok),
    };
  }
}
fs.writeFileSync(`${outDir}/expected.json`, JSON.stringify(expected, null, 1));
console.log(Object.keys(expected).length, 'workbooks');
