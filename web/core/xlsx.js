// Fills the yellow input cells of the US Quote Price Calculator v12 so
// BD Operations reviews the same workbook they know. Only input cells are
// written; every formula, list, format and sheet stays as approved. The
// workbook is flagged to recalculate when opened.
import { PAYMENT_TERMS, DELIVERY_TERMS, FINANCE_ON_ACCOUNT } from './pricing.js';
import { stateName } from './model.js';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const MAX_LINES = 15; // rows 25 to 39
export const FIRST_ROW = 25;

const kids = (n, name) => Array.from(n.childNodes || []).filter((c) => c.nodeType === 1 && c.localName === name);
function colNum(ref) { const m = /^([A-Z]+)/.exec(ref)[1]; let n = 0; for (const ch of m) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function rowNum(ref) { return Number(/(\d+)$/.exec(ref)[1]); }

export function excelSerial(iso) {
  if (!iso) return null;
  return Math.round((Date.UTC(...iso.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))) - Date.UTC(1899, 11, 30)) / 86400000);
}

function getCell(doc, ref) {
  const sheetData = doc.getElementsByTagNameNS(S, 'sheetData')[0];
  const r = rowNum(ref);
  let row = kids(sheetData, 'row').find((x) => Number(x.getAttribute('r')) === r);
  if (!row) {
    row = doc.createElementNS(S, 'row'); row.setAttribute('r', String(r));
    const after = kids(sheetData, 'row').find((x) => Number(x.getAttribute('r')) > r);
    sheetData.insertBefore(row, after || null);
  }
  let c = kids(row, 'c').find((x) => x.getAttribute('r') === ref);
  if (!c) {
    c = doc.createElementNS(S, 'c'); c.setAttribute('r', ref);
    const after = kids(row, 'c').find((x) => colNum(x.getAttribute('r')) > colNum(ref));
    row.insertBefore(c, after || null);
  }
  return c;
}

export function setCell(doc, ref, value) {
  const c = getCell(doc, ref);
  if (kids(c, 'f').length) throw new Error(`Refusing to overwrite formula cell ${ref}`);
  for (const ch of Array.from(c.childNodes)) c.removeChild(ch);
  c.removeAttribute('t');
  if (value === null || value === undefined || value === '') return;
  if (typeof value === 'number') {
    const v = doc.createElementNS(S, 'v'); v.appendChild(doc.createTextNode(String(value))); c.appendChild(v);
  } else {
    c.setAttribute('t', 'inlineStr');
    const is = doc.createElementNS(S, 'is'); const t = doc.createElementNS(S, 't');
    t.appendChild(doc.createTextNode(String(value))); is.appendChild(t); c.appendChild(is);
  }
}

/** Sales tax as Calculator v12 takes it: a rate (C14), the exemption (C15) and whether shipping is taxed (C16). */
export function calculatorTax(q, calc) {
  const t = q.tax || {};
  if (t.status === 'exempt') return { C14: null, C15: 'Yes', C16: 'No' };
  const tax = calc.taxConfirmed;
  const ship = calc.shippingQuoted || 0;
  const shipTaxed = q.deliveryTerm === 'FCA' ? 0 : Math.min(ship, Number(t.shippingTaxedAmount ?? (t.shippingTaxable ? ship : 0)) || 0);
  const fullShip = ship > 0 && shipTaxed >= ship;
  const base = Math.round((calc.subtotal + (fullShip ? ship : 0)) * 100) / 100;
  if (!(tax > 0) || !(base > 0)) return { C14: typeof t.rate === 'number' && t.status === 'calculated' ? t.rate : 0, C15: 'No', C16: fullShip ? 'Yes' : 'No' };
  // The published rate when the workbook's ROUND(base x rate) gives the same tax; otherwise
  // (single-item caps, part of shipping taxed, an amount Finance gave) the rate that does.
  const r2 = (n) => Math.round(Number((n * 100).toPrecision(15))) / 100;
  let rate = typeof t.rate === 'number' && t.status === 'calculated' ? t.rate : null;
  if (rate === null || r2(base * rate) !== tax) rate = tax / base;
  return { C14: rate, C15: 'No', C16: fullShip ? 'Yes' : 'No' };
}

/** Cell values for the Quote Calculator and Rates sheets (Calculator v12). */
export function calculatorInputs(q, ev) {
  const calc = ev.calc;
  const pay = PAYMENT_TERMS.find((p) => p.value === q.paymentTerms) || PAYMENT_TERMS[0];
  const num = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
  const dest = DELIVERY_TERMS[q.deliveryTerm] && ['DAP', 'FOBD'].includes(q.deliveryTerm);
  const heldDate = calc.lines.filter((l) => l.earlierDate && (l.special !== null || l.requested !== null)).map((l) => l.earlierDate).sort()[0] || '';
  const qc = {
    C4: q.customer, C5: q.sfQuote, C6: excelSerial(q.quoteDate), C8: q.preparedBy || (q.accountManager && q.accountManager.name) || '',
    C9: q.docType === 'estimate' ? 'Budgetary estimate (not an offer)' : 'Quotation (firm offer)',
    C10: [q.shipTo.city, stateName(q.shipTo.state)].filter(Boolean).join(', '), C11: q.shipTo.zip || '',
    C12: (DELIVERY_TERMS[q.deliveryTerm] || {}).xl || '', C13: dest ? q.deliveryDoc || '' : '',
    ...calculatorTax(q, calc),
    C17: pay.xl, C18: pay.days ? (q.paymentApprover === FINANCE_ON_ACCOUNT ? 'Already approved by Finance for this account' : q.paymentApprover || '') : '',
    // An earlier price is entered as a special price on its line, with its date: the oldest date goes here.
    C19: heldDate ? 'Yes' : 'No', C20: heldDate ? excelSerial(heldDate) : null,
    C21: num(q.feeDefault) !== null ? num(q.feeDefault) / 100 : null, C22: q.feeSetBy || '',
    L42: q.deliveryTerm === 'FCA' ? 0 : (num(q.shipping.amount) ?? 0),
  };
  const lines = calc.lines.slice(0, MAX_LINES);
  for (let i = 0; i < MAX_LINES; i++) {
    const r = FIRST_ROW + i; const l = lines[i];
    qc[`B${r}`] = l ? l.calcPart || l.part : null; // the calculator's own name, so its price lookup finds it
    qc[`C${r}`] = l ? l.qty : null;
    // A price still waiting for Mike Cohen goes in as the special price with "Not yet" as its approver: the calculator's
    // own check then says it is not approved, which is true until the File and approve step's Approved press.
    qc[`G${r}`] = l && l.special !== null ? l.special : l && l.requested !== null ? l.requested : null;
    qc[`H${r}`] = l && l.special !== null ? l.approver || null : l && l.requested !== null ? 'Not yet: Mike Cohen' : null;
    qc[`I${r}`] = l && l.lineFeeSet ? l.feePct / 100 : null;
  }
  const r = calc.rates; // quote rates merged over the defaults
  const rates = {
    B4: r.dutyRegular, B5: r.duty301, B8: r.validityDays,
    // Policy v2 section 10: cost of money only when Troy Spier or Mike Cohen direct it, at the rate they give.
    B9: q.costOfMoneyBy ? num(r.costOfMoneyRate) : null,
    B10: r.standardFee,
  };
  return { qc, rates, truncated: calc.lines.length > MAX_LINES };
}

export async function buildCalculatorXlsx(templateBytes, q, ev, { JSZip, DOMParser, XMLSerializer }) {
  const zip = await JSZip.loadAsync(templateBytes);
  const { qc, rates } = calculatorInputs(q, ev);
  const edit = async (path, values) => {
    const xml = await zip.file(path).async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    for (const [ref, v] of Object.entries(values)) setCell(doc, ref, v);
    // Drop cached results of every formula so no stale figure from the
    // template can show before the workbook recalculates.
    for (const c of Array.from(doc.getElementsByTagNameNS(S, 'c'))) {
      if (!kids(c, 'f').length) continue;
      for (const v of kids(c, 'v')) c.removeChild(v);
      if (c.getAttribute('t') === 'str' || c.getAttribute('t') === 'e' || c.getAttribute('t') === 'b') c.removeAttribute('t');
    }
    zip.file(path, new XMLSerializer().serializeToString(doc));
  };
  await edit('xl/worksheets/sheet1.xml', qc);
  await edit('xl/worksheets/sheet3.xml', rates);
  // Recalculate everything when the workbook opens.
  let wb = await zip.file('xl/workbook.xml').async('string');
  wb = wb.replace(/<calcPr([^>]*?)\/>/, (m, a) => `<calcPr${a.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`);
  zip.file('xl/workbook.xml', wb);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
