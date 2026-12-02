// Fills the yellow input cells of the original US Quote Price Calculator so
// BD Operations reviews the same workbook they know. Only input cells are
// written; every formula, list, format and sheet stays as approved. The
// workbook is flagged to recalculate when opened.
import { PAYMENT_TERMS, DELIVERY_TERMS, v1Special } from './pricing.js';
import { stateName } from './model.js';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const MAX_LINES = 15; // rows 21 to 35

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

/** Cell values for the Quote Calculator and Rates sheets. */
export function calculatorInputs(q, ev) {
  const calc = ev.calc;
  const pay = PAYMENT_TERMS.find((p) => p.value === q.paymentTerms) || PAYMENT_TERMS[0];
  const num = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
  const qc = {
    C4: q.customer, C5: q.sfQuote, C6: excelSerial(q.quoteDate), C8: q.preparedBy || (q.accountManager && q.accountManager.name) || '',
    C9: [q.shipTo.city, stateName(q.shipTo.state)].filter(Boolean).join(', '), C10: q.shipTo.zip || '',
    C11: (DELIVERY_TERMS[q.deliveryTerm] || {}).xl || '', C12: 'No', C13: pay.xl, C14: q.paymentApprover || '',
    C15: q.earlierPrice ? 'Yes' : 'No', C16: q.earlierPrice ? excelSerial(q.earlierPriceDate) : null,
    C17: num(q.feeDefault) !== null ? num(q.feeDefault) / 100 : null, C18: q.feeSetBy || '',
    K39: calc.taxConfirmed ?? 0, K40: q.deliveryTerm === 'FCA' ? 0 : (num(q.shipping.amount) ?? 0),
  };
  const lines = calc.lines.slice(0, MAX_LINES);
  for (let i = 0; i < MAX_LINES; i++) {
    const r = 21 + i; const l = lines[i];
    qc[`B${r}`] = l ? l.part : null;
    qc[`C${r}`] = l ? l.qty : null;
    // Policy v2 section 2 withdrew the volume price: "Yes" here is the v1 input that stops it.
    qc[`F${r}`] = l ? 'Yes' : null;
    // Interim pricing (until Calculator v7): the Desk's special price is the final unit price, while
    // Calculator v1 adds the fee and its duties line on top, so v1 gets the price before both.
    qc[`G${r}`] = l ? v1Special(l, calc.dutyRate) : null;
    qc[`H${r}`] = l ? l.approver || null : null;
    qc[`I${r}`] = l && l.lineFeeSet ? l.feePct / 100 : null;
  }
  const r = calc.rates; // quote rates merged over the defaults
  const rates = {
    B4: r.dutyRegular, B5: r.duty301, B7: excelSerial(q.quoteDate),
    B8: r.validityDays,
    // Policy v2: cost of money only when Troy Spier or Mike Cohen direct it.
    B9: q.costOfMoneyBy ? num(r.costOfMoneyRate) : 0,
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
