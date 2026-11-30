// Fills the approved US Bid Template (word/document.xml) for one quote.
// The template marks every placeholder and drafting instruction in red
// (C00000). Each red item is resolved here on purpose: placeholders become the
// quote's values, chosen options keep their approved wording, and drafting
// instructions and unused alternatives are removed. Formatting, header, footer
// and the bank letter (Attachment A) come straight from the template.
import { money, longDate, pct } from './pricing.js';
import { addressLines, destination, stateName, quoteRef } from './model.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const RED = 'C00000';

const kids = (n, name) => Array.from(n.childNodes || []).filter((c) => c.nodeType === 1 && c.localName === name);
const all = (n, name) => Array.from(n.getElementsByTagNameNS(W, name));
const text = (n) => all(n, 't').map((t) => t.textContent).join('');
const remove = (n) => n && n.parentNode && n.parentNode.removeChild(n);
function isRed(r) {
  const rPr = kids(r, 'rPr')[0];
  const c = rPr && kids(rPr, 'color')[0];
  return !!c && (c.getAttributeNS(W, 'val') || c.getAttribute('w:val')) === RED;
}
function unred(r) {
  // Filled-in values read as normal text, like the rest of the approved wording.
  const rPr = kids(r, 'rPr')[0];
  if (!rPr) return;
  for (const name of ['color', 'b', 'bCs']) for (const el of kids(rPr, name)) remove(el);
}
function setText(r, s) {
  const doc = r.ownerDocument;
  for (const c of Array.from(r.childNodes)) if (c.nodeType === 1 && ['t', 'br', 'tab'].includes(c.localName)) r.removeChild(c);
  String(s).split('\n').forEach((line, i) => {
    if (i) r.appendChild(doc.createElementNS(W, 'w:br'));
    const t = doc.createElementNS(W, 'w:t');
    t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
    t.appendChild(doc.createTextNode(line));
    r.appendChild(t);
  });
}
const runs = (n) => all(n, 'r');

/**
 * Resolve red runs inside `scope`. `resolve(redText, run)` returns a string to
 * keep (in black), or undefined/null to delete the run. Returns the number of
 * red runs that were not resolved to text.
 */
function resolveRed(scope, resolve) {
  for (const r of runs(scope)) {
    if (!isRed(r)) continue;
    const v = resolve(text(r), r);
    if (v === undefined || v === null || v === '') remove(r);
    else { setText(r, v); unred(r); }
  }
}
function setCell(tc, value) {
  // Replace the whole cell text with value, keeping the first run's formatting.
  const ps = kids(tc, 'p');
  const first = ps[0];
  const rs = runs(first);
  const keep = rs[0];
  for (const p of ps.slice(1)) remove(p);
  for (const r of rs.slice(1)) remove(r);
  if (keep) { setText(keep, value); unred(keep); }
}
function replaceInRuns(scope, from, to) {
  for (const t of all(scope, 't')) if (t.textContent.includes(from)) t.textContent = t.textContent.split(from).join(to);
}
function bodyBlocks(doc) { return Array.from(kids(all(doc, 'body')[0], 'p').concat(kids(all(doc, 'body')[0], 'tbl'))).sort((a, b) => position(a) - position(b)); }
function position(n) { let i = 0; while ((n = n.previousSibling)) i++; return i; }
function findPara(blocks, re) { return blocks.find((b) => b.localName === 'p' && re.test(text(b))); }
function allRed(p) { const rs = runs(p).filter((r) => text(r)); return rs.length > 0 && rs.every(isRed); }

export const CPT_OPTIONAL = 'Shipping is optional: you may instead collect the items in Huntsville or use your own carrier account (FCA), and the Shipping line is then removed.';
export function paymentText(term) {
  if (term === 'Prepay') return 'Payment in advance, before shipment';
  const m = /^Net (\d+)/.exec(term || 'Net 30');
  return `Net ${m ? m[1] : 30} days from invoice`;
}
export function deliveryHeader(q) {
  if (q.deliveryTerm === 'FCA') return 'FCA (Incoterms 2020), Advanced Navigation Corp., Huntsville, Alabama';
  if (q.deliveryTerm === 'DAP') return ['DAP (Incoterms 2020)', namedPlace(q)].filter(Boolean).join(', ');
  return ['CPT (Incoterms 2020)', destination(q)].filter(Boolean).join(', ');
}
export function namedPlace(q) { return [q.shipTo.street.join(', '), destination(q), q.shipTo.zip].filter(Boolean).join(', '); }

export function warrantyText(calc, q) {
  const fam = new Set(calc.lines.map((l) => l.family));
  const parts = [];
  if (fam.has('boreas')) parts.push('Boreas: three years from delivery.');
  const one = ['certus', 'motus', 'compass', 'chimera'].filter((f) => fam.has(f));
  const names = { certus: 'Certus', motus: 'Motus', compass: 'Compass', chimera: 'Chimera' };
  if (one.length) parts.push(`${listJoin(one.map((f) => names[f]))} production units: one year.`);
  if (fam.has('other')) parts.push('Other products: one year.');
  if (one.length || fam.has('boreas') || fam.has('other')) parts.push('Firmware and software: one year.');
  if (fam.has('accessory')) parts.push('Accessories: 90 days.');
  if (fam.has('warranty')) parts.push('Extended warranties: as stated on the line item.');
  parts.push('Remedy at our discretion: repair, resupply, or a full or partial refund.');
  if (q.prototype || fam.has('prototype')) parts.push('Prototype units: no warranty.');
  return parts.join(' ');
}
/** Heading text for 1.1, from the quantities quoted. */
export function quantityNote(calc) {
  const ls = calc.lines.filter((l) => l.qty);
  if (!ls.length) return 'Firm fixed price';
  const u = (n) => `${n} ${n === 1 ? 'unit' : 'units'}`;
  if (ls.length === 1) return u(ls[0].qty);
  const qs = new Set(ls.map((l) => l.qty));
  if (qs.size === 1) return `${u(ls[0].qty)} of each item`;
  return 'Quantities as listed';
}
function listJoin(a) { return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

/**
 * @param {Document} doc    parsed word/document.xml
 * @param {Document} header parsed word/header1.xml
 * @param {object} q quote, {object} ev result of rules.evaluate(q)
 */
export function fillTemplate(doc, header, q, ev, opts = {}) {
  const calc = ev.calc;
  const cust = q.customer;
  const isFCA = q.deliveryTerm === 'FCA';
  const dest = destination(q);
  const sent = longDate(q.quoteDate);
  const until = longDate(calc.validUntil);
  const days = q.rates.validityDays || 30;
  const generic = (t) => {
    if (t === '[customer]' || t === '[Customer]') return cust;
    if (t === '[customer legal name]' || t === '[Customer legal name]') return cust;
    if (t === '[destination]') return dest;
    if (t === '[date sent]' || t === '[Date sent]') return sent;
    return undefined;
  };

  // Header: "[Customer]  |  [Program or request]"
  replaceInRuns(header, '[Customer]', cust);
  replaceInRuns(header, '[Program or request]', q.program || q.request || quoteRef(q));

  let blocks = bodyBlocks(doc);
  // Drafting instruction paragraphs at the top (fully red).
  for (const b of blocks.slice(0, 6)) if (b.localName === 'p' && allRed(b)) remove(b);
  blocks = bodyBlocks(doc);
  const tables = blocks.filter((b) => b.localName === 'tbl');
  const [infoTbl, addrTbl, priceTbl, detailTbl, acceptTbl] = tables;

  // ---- Information table
  for (const tr of kids(infoTbl, 'tr')) {
    const rowText = text(tr);
    resolveRed(tr, (t) => {
      switch (t) {
        case '[Customer reference]': return q.customerRef || undefined;
        case '[Salesforce quote number]': return q.sfQuote || (q.customerRef ? undefined : q.deskRef);
        case '[Date sent]': return sent;
        case '[Date]': return until;
        case '[date sent]': return sent;
        case '[Customer legal name]': return cust;
        case '[Buyer name and title]': return [q.contact.name, q.contact.title].filter(Boolean).join(', ') || 'Purchasing';
        case '[Program name, or delete this row]': return q.program || undefined;
        case '[FCA Huntsville, CPT (destination) or DAP (named place): pick one in Section 3]': return deliveryHeader(q);
        case '[Rating as stated, or "Not stated in the request"]': return q.dpas || 'Not stated in the request';
        default:
          if (t.startsWith('[Customer request number')) return q.request || quoteRef(q);
          return undefined;
      }
    });
    if (/Reference:/.test(rowText) && !(q.customerRef && q.sfQuote)) {
      for (const t of all(tr, 't')) if (t.textContent === ' / ') remove(t.parentNode);
    }
    // Commercial quotes carry no DPAS rating: blank its label and value (it shares the row with Payment Terms).
    if (q.dealType === 'commercial') for (const tc of kids(tr, 'tc')) if (/^DPAS Rating:?$/.test(text(tc).trim()) || text(tc).trim() === 'Not stated in the request') for (const t of all(tc, 't')) t.textContent = '';
    // "Program" shares its row with "Request": with no program, blank the label (the value is already removed).
    if (!q.program) for (const tc of kids(tr, 'tc')) if (text(tc).trim() === 'Program:') for (const t of all(tc, 't')) t.textContent = '';
    if (/Valid Until:/.test(rowText) && days !== 30) replaceInRuns(tr, '(30 days', `(${days} days`);
    if (/Payment Terms:/.test(rowText)) replaceInRuns(tr, 'Net 30 days from invoice ', paymentText(q.paymentTerms));
  }

  // ---- Bill To / Ship To
  const [billTc, shipTc] = kids(kids(addrTbl, 'tr')[1], 'tc');
  const billAddr = addressLines(q.billTo, { includeCompany: false });
  const contactLine = [q.contact.phone, q.contact.email].filter(Boolean).join('  |  ');
  resolveRed(billTc, (t) => ({
    '[Buyer name]': q.contact.name || undefined,
    '[Customer legal name]': cust,
    '[Billing address]': billAddr.join('\n') || undefined,
    '[Phone and email]': contactLine || undefined,
  })[t]);
  // A different person at the ship-to address gets an "Attn:" line and their own phone and email.
  const sc = q.shipContact || {};
  const otherPerson = sc.name && sc.name.trim() !== String(q.contact.name || '').trim();
  const shipAddr = [...(otherPerson ? [`Attn: ${sc.name.trim()}`] : []), ...addressLines(q.shipTo, { includeCompany: false })];
  const shipPhone = otherPerson ? [sc.phone || q.shipTo.phone, sc.email].filter(Boolean).join('  |  ') : q.shipTo.phone;
  resolveRed(shipTc, (t) => ({
    '[Customer legal name]': q.shipTo.company || cust,
    '[Delivery address]': shipAddr.join('\n') || undefined,
    '[Phone]': shipPhone || undefined,
  })[t]);
  for (const tc of [billTc, shipTc]) for (const p of kids(tc, 'p')) if (!text(p).trim() && kids(tc, 'p').length > 1) remove(p);

  // ---- Attachments line: the name the customer actually receives (Filing Guide naming habit).
  if (opts.bankLetterName) {
    // The line in the header table and the heading on the bank letter page itself.
    for (const att of all(doc, 'p').filter((p) => /^Attachment A - Advanced Navigation Corp Bank Letter JPMorgan(\.pdf)?$/.test(text(p).trim()))) {
      const rs = runs(att).filter((r) => text(r)); if (!rs.length) continue;
      setText(rs[0], /\.pdf$/.test(text(att).trim()) ? opts.bankLetterName : opts.bankLetterName.replace(/\.pdf$/, '')); unred(rs[0]);
      for (const r of rs.slice(1)) remove(r);
    }
  }

  // ---- Opening paragraph
  const opening = findPara(blocks, /^Advanced Navigation Corp\., our United States company/);
  if (opening) {
    const rs = runs(opening);
    if (isFCA) {
      // "Under FCA, delete the shipping sentence."
      const i = rs.findIndex((r) => text(r).includes('Shipping from our Huntsville facility to '));
      if (i >= 0) {
        const r = rs[i];
        setText(r, text(r).replace('Shipping from our Huntsville facility to ', ''));
        remove(rs[i + 1]); remove(rs[i + 2]);
      }
    }
    if (q.dutyFree) {
      const r = rs.find((x) => text(x).includes('Import duties and tariffs are shown as a separate line and are paid by '));
      if (r) {
        setText(r, text(r).replace('Import duties and tariffs are shown as a separate line and are paid by ', 'Import duties and tariffs are not charged: duty-free entry under DFARS 252.225-7013 applies'));
        const next = r.nextSibling; if (next && isRed(next)) remove(next);
      }
    }
    if (!(calc.taxConfirmed !== null && calc.taxConfirmed > 0)) {
      // No tax row on the quote: don't claim one is shown.
      // The tax paragraph after the price table explains it instead.
      const r = rs.find((x) => text(x).includes('Any sales or use tax is shown as a separate line.'));
      if (r) setText(r, text(r).replace('Any sales or use tax is shown as a separate line. ', '').replace('Any sales or use tax is shown as a separate line.', ''));
    }
    resolveRed(opening, generic);
    replaceInRuns(opening, '  ', ' ');
  }

  // ---- 1.1 heading
  const h11 = findPara(blocks, /^1\.1 /);
  if (h11) resolveRed(h11, () => q.quantityNote || quantityNote(calc));

  // ---- Price table
  const rows = kids(priceTbl, 'tr');
  const itemRows = rows.filter((tr) => text(tr).includes('[Part number]'));
  const tmpl = itemRows[0];
  for (const l of calc.lines) {
    const tr = tmpl.cloneNode(true);
    const tcs = kids(tr, 'tc');
    setCell(tcs[0], l.part);
    setCell(tcs[1], l.desc || (l.entry ? l.part : ''));
    setCell(tcs[2], String(l.qty));
    setCell(tcs[3], money(l.unit));
    setCell(tcs[4], money(l.ext));
    priceTbl.insertBefore(tr, tmpl);
  }
  for (const r of itemRows) remove(r);
  const rate = pct(calc.dutyRate);
  for (const tr of kids(priceTbl, 'tr')) {
    const t = text(tr);
    const val = (v) => resolveRed(tr, (x) => (x.startsWith('[$0.00') ? v : (x === '[CPT or DAP]' ? q.deliveryTerm : (x === '[destination]' ? dest : (x === '[60]' ? String(calc.paymentDays) : undefined)))));
    if (t.startsWith('Equipment Subtotal')) val(money(calc.subtotal));
    else if (t.startsWith('Duties and Tariffs')) { if (q.dutyFree) remove(tr); else { replaceInRuns(tr, '14.3%', rate); val(money(calc.duties)); } }
    else if (t.startsWith('Sales or Use Tax')) { if (calc.taxConfirmed !== null && calc.taxConfirmed > 0) val(money(calc.tax)); else remove(tr); }
    else if (t.startsWith('Shipping,')) { if (isFCA) remove(tr); else val(money(calc.shippingQuoted)); }
    else if (t.startsWith('Cost of Money')) { if (calc.costOfMoney > 0) val(money(calc.costOfMoney)); else remove(tr); }
    else if (t.startsWith('Total')) val(money(calc.total));
  }

  blocks = bodyBlocks(doc);
  // Instruction paragraph after the table.
  for (const b of blocks) if (b.localName === 'p' && allRed(b) && /^\[Copy every figure/.test(text(b))) remove(b);

  // ---- Duties, duty-free and tax paragraphs
  const dutyP = findPara(blocks, /^Duties and tariffs are priced in/);
  const dfP = findPara(blocks, /^Duty-free entry under DFARS/);
  const taxP = findPara(blocks, /^Sales and use tax: prices exclude/);
  if (q.dutyFree) {
    remove(dutyP);
    // Section 3 must not point at a Duties and Tariffs line that duty-free entry removed.
    const impP = findPara(blocks, /^Import\. Advanced Navigation Corp\. is the importer of record/);
    if (impP) replaceInRuns(impP, 'These are charged on the Duties and Tariffs line of this quotation.', `Under the duty-free entry noted in Section 1, they are not charged on this quotation; if duty-free entry does not apply, they are added at ${rate} of the equipment subtotal.`);
    if (dfP) {
      const rs = runs(dfP);
      setText(rs[0], `Duty-free entry under DFARS 252.225-7013: duties and tariffs are not charged on this quotation because ${cust}'s prime contract with the United States Government includes DFARS 252.225-7013 (Duty-Free Entry), flowed down into the purchase order issued to Advanced Navigation Corp. The clause must be incorporated into our purchase order, and the required duty-free entry certificates and customs documentation must be used at import. If it is not, duties and tariffs of ${rate} of the equipment subtotal will be added.`);
      for (const r of rs.slice(1)) remove(r);
    }
  } else {
    if (dutyP) {
      resolveRed(dutyP, () => undefined);
      replaceInRuns(dutyP, '14.3%', rate);
      replaceInRuns(dutyP, '1.8% duty', `${pct(q.rates.dutyRegular)} duty`);
      replaceInRuns(dutyP, '12.5% Section 301', `${pct(q.rates.duty301)} Section 301`);
    }
    if (dfP) resolveRed(dfP, (t) => (t === '[equipment subtotal plus tax and shipping]' ? money(calc.totalDutyFree) : generic(t)));
  }
  if (q.dealType === 'commercial' && !q.dutyFree && dfP) remove(dfP); // DFARS duty-free entry applies only under a US government prime contract
  if (taxP) { if (calc.taxConfirmed !== null && calc.taxConfirmed > 0) remove(taxP); else resolveRed(taxP, () => undefined); }

  // ---- 1.2 Budgetary
  const b12 = findPara(blocks, /^1\.2 Budgetary/);
  if (b12) {
    const bBody = b12.nextSibling; const bInstr = bBody && bBody.nextSibling;
    if (q.budgetary && q.budgetaryText) {
      resolveRed(b12, () => undefined);
      resolveRed(bBody, generic);
      setText(runs(bInstr)[0], q.budgetaryText); unred(runs(bInstr)[0]);
      for (const r of runs(bInstr).slice(1)) remove(r);
    } else { remove(b12); remove(bBody); remove(bInstr); }
  }

  // ---- Section numbering (sections 4 and 5 are conditional)
  // Section 4 only when the terms check came back with exceptions.
  const exceptions = (q.exceptions || []).filter((e) => e.clause && e.change && e.reason);
  const keep4 = q.terms === 'customer' && exceptions.length > 0;
  const keep5 = !!q.prototype;
  const keep6 = q.dealType !== 'commercial'; // prime contract flowdowns are government-contract wording
  const num = { 4: 4, 5: keep4 ? 5 : 4, 6: 4 + (keep4 ? 1 : 0) + (keep5 ? 1 : 0) };
  num[7] = num[6] + (keep6 ? 1 : 0);
  const secRef = (n) => `Section ${num[n]}`;

  // ---- Quotation details table
  for (const tr of kids(detailTbl, 'tr')) {
    const [k, v] = kids(tr, 'tc');
    const key = text(k).trim();
    if (key === 'Validity') {
      resolveRed(v, (t) => (t === '[date sent]' ? sent : t === '[valid until date]' ? until : (t.startsWith('[Section 1.2') && q.budgetary ? 'Section 1.2 is budgetary pricing for planning only.' : undefined)));
      if (days !== 30) replaceInRuns(v, 'valid for 30 days', `valid for ${days} days`);
    } else if (key === 'Warranty') setCell(v, warrantyText(calc, q));
    else if (key === 'Lead time') { remove(tr); continue; } // lead times change, so the quote never states one
    else if (key === 'CAGE code') resolveRed(v, () => (q.uei ? `Unique Entity ID (SAM.gov) ${q.uei}.` : undefined));
    else if (key === 'Country of origin') resolveRed(v, (t) => (t === '[Product]' ? 'All products quoted' : undefined));
    else if (key === 'Commercial Item Determination' && q.dealType === 'commercial') { remove(tr); continue; } // FAR 2.101 is government-contract wording
    else if (key === 'Commercial Item Determination') resolveRed(v, () => (q.prototype ? `The ${q.prototypeProduct} prototype units are not commercial products; ${secRef(5)} applies to them.` : undefined));
    else if (key === 'Pricing') {
      resolveRed(v, () => (calc.volumeApplied ? 'The volume price for 100 or more units of the same item on one purchase order is applied.' : undefined));
      if (calc.specialApplied) for (const r of runs(v)) if (text(r).includes('No other volume discount')) remove(r);
    } else resolveRed(v, () => undefined);
    replaceInRuns(v, '  ', ' ');
  }

  // ---- Section 3 Terms
  blocks = bodyBlocks(doc);
  for (const b of blocks) if (b.localName === 'p' && allRed(b) && /^\[(Keep one of the three|Delivery basis: keep|FCA Huntsville\. Use|CPT, the default|DAP\. Use|All three:)/.test(text(b))) remove(b);
  blocks = bodyBlocks(doc);
  const gov = blocks.filter((b) => b.localName === 'p' && /^Governing terms\./.test(text(b)));
  const govKeep = { standard: 'Option 1', agreed: 'Option 2', customer: 'Option 3' }[q.terms] || 'Option 1';
  for (const p of gov) {
    if (!text(p).includes(`[${govKeep}`)) { remove(p); continue; }
    resolveRed(p, (t) => {
      if (t.startsWith('[Option')) return undefined;
      if (t === '[name, revision and date of the agreed terms]') return q.agreedTerms;
      if (t === '[date]') return longDate(q.agreedTermsDate) || q.agreedTermsDate;
      if (t === '[customer terms, revision and date]') return q.customerTermsDoc || `${cust}'s terms and conditions supplied with the request`;
      return generic(t);
    });
    if ((q.terms || 'standard') === 'standard') {
      if (!q.prototype) replaceInRuns(p, ' Section 5 applies to prototype units.', '');
      else replaceInRuns(p, 'Section 5 applies', `${secRef(5)} applies`);
    }
    if (q.terms === 'customer') {
      if (keep4) replaceInRuns(p, 'exceptions in Section 4', `exceptions in ${secRef(4)}`);
      else replaceInRuns(p, ' with the exceptions in Section 4.', ', without exceptions.');
    }
    replaceInRuns(p, '  ', ' ');
  }
  const del = blocks.filter((b) => b.localName === 'p' && /^Delivery basis\./.test(text(b)));
  const delKeep = { FCA: 'Option A', CPT: 'Option B', DAP: 'Option C' }[q.deliveryTerm];
  for (const p of del) {
    if (!text(p).includes(`[${delKeep}`)) { remove(p); continue; }
    resolveRed(p, (t) => (t.startsWith('[Option') ? undefined : t === '[named place]' ? namedPlace(q) : generic(t)));
    // The shipping line is optional on a CPT quote; saying so keeps it out of the sales tax
    // in states that tax only delivery the customer cannot avoid (CO, FL, IL, MO: shipping-tax.js).
    if (q.deliveryTerm === 'CPT') { const rs = runs(p).filter((r) => text(r)); const last = rs[rs.length - 1]; if (last) setText(last, text(last).replace(/\s*$/, '') + ' ' + CPT_OPTIONAL); }
    replaceInRuns(p, '  ', ' ');
  }
  const acc = findPara(blocks, /^Acceptance\./); if (acc) resolveRed(acc, generic);
  const pay = findPara(blocks, /^Payment terms\./);
  if (pay) { resolveRed(pay, () => undefined); replaceInRuns(pay, 'Net 30 days from invoice. ', paymentText(q.paymentTerms) + '.'); }

  // ---- Section 4 exceptions
  blocks = bodyBlocks(doc);
  const s4 = findPara(blocks, /^4\. Exceptions to customer terms/);
  if (s4) {
    const intro = s4.nextSibling, item = intro.nextSibling;
    if (!keep4) { remove(s4); remove(intro); remove(item); }
    else {
      resolveRed(s4, () => undefined);
      resolveRed(intro, (t) => (t === '[document name, revision and date]' ? q.customerTermsDoc || `${cust}'s terms and conditions` : undefined));
      exceptions.forEach((e, i) => {
        const p = item.cloneNode(true);
        replaceInRuns(p, '(a) ', `(${String.fromCharCode(97 + i)}) `);
        resolveRed(p, (t) => {
          if (t === '[Clause number and title.]') return /[.?!]$/.test(e.clause.trim()) ? e.clause.trim() : e.clause.trim() + '.';
          if (t.startsWith('[replacement wording')) return e.change.trim().replace(/[.]$/, '');
          if (t.startsWith('[the effect on us')) return e.reason.trim().replace(/[.]$/, '');
          return undefined;
        });
        item.parentNode.insertBefore(p, item);
      });
      remove(item);
    }
  }

  // ---- Section 5 prototype terms
  blocks = bodyBlocks(doc);
  const s5 = findPara(blocks, /^5\. Special terms for prototype units/);
  if (s5) {
    const group = [s5]; let n = s5.nextSibling;
    while (n && !(n.localName === 'p' && /^6\. Prime contract/.test(text(n)))) { group.push(n); n = n.nextSibling; }
    if (!keep5) group.forEach(remove);
    else for (const p of group) resolveRed(p, (t) => (t === '[prototype product]' ? q.prototypeProduct : t === '[delete if not used]' ? undefined : generic(t)));
  }

  // ---- Section 6 flowdowns, 7 contacts
  blocks = bodyBlocks(doc);
  const s6 = findPara(blocks, /^6\. Prime contract flowdowns/);
  if (s6) {
    const p = s6.nextSibling;
    if (!keep6) { remove(p); remove(s6); }
    else resolveRed(p, () => (q.flowdowns && q.flowdowns.trim() ? q.flowdowns.trim() : 'This request did not include prime contract flowdowns.'));
  }
  const s7 = findPara(blocks, /^7\. Contacts/);
  if (s7) {
    const p1 = s7.nextSibling, p2 = p1.nextSibling;
    const am = q.accountManager || {};
    const sc = q.secondContact || {};
    const amLine = [am.name, am.title, am.email, am.phone].filter(Boolean).join(', ');
    const scLine = [sc.name, sc.title, sc.email].filter(Boolean).join(', ');
    resolveRed(p1, () => amLine || 'BD Operations, sales@adnav.us');
    if (scLine) resolveRed(p2, () => scLine); else remove(p2);
  }
  // Renumber 6 and 7 after optional sections.
  for (const [from, to] of [[6, num[6]], [7, num[7]]]) {
    const h = findPara(bodyBlocks(doc), new RegExp(`^${from}\\. `));
    if (h && from !== to) replaceInRuns(h, `${from}. `, `${to}. `);
  }
  if (keep5 && !keep4) { const h = findPara(bodyBlocks(doc), /^5\. Special terms/); if (h) replaceInRuns(h, '5. ', '4. '); }

  // ---- Customer acceptance block (only when the customer's document requires one)
  if (acceptTbl) {
    const prev = acceptTbl.previousSibling;
    if (!q.acceptanceBlock) { remove(acceptTbl); if (prev && prev.localName === 'p' && !text(prev).trim()) remove(prev); }
    else resolveRed(acceptTbl, generic);
  }

  // ---- Tidy spacing left where drafting runs were removed.
  for (const p of all(doc, 'p')) {
    const ts = all(p, 't').filter((t) => t.textContent !== '');
    for (let i = 1; i < ts.length; i++) if (/\s$/.test(ts[i - 1].textContent) && /^\s/.test(ts[i].textContent)) ts[i].textContent = ts[i].textContent.replace(/^\s+/, '');
    if (ts.length) ts[ts.length - 1].textContent = ts[ts.length - 1].textContent.replace(/\s+$/, '');
    // A name ending in a period ("Acme Inc.") followed by the sentence's own period.
    for (let i = 0; i < ts.length; i++) {
      ts[i].textContent = ts[i].textContent.replace(/([A-Za-z])\.\.(?!\.)/g, '$1.');
      if (i && /[A-Za-z]\.$/.test(ts[i - 1].textContent) && /^\.(?!\.)/.test(ts[i].textContent)) ts[i].textContent = ts[i].textContent.slice(1);
    }
  }

  // ---- Safety net: no red text may reach the customer.
  const leftovers = [];
  for (const r of runs(doc)) if (isRed(r) && text(r).trim()) { leftovers.push(text(r)); remove(r); }
  return { leftovers };
}

/** Plain-text rendering of the filled document, used for checks and tests. */
export function documentText(doc) {
  const body = all(doc, 'body')[0];
  const out = [];
  const walk = (n) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 'p') out.push(text(c));
      else if (c.localName === 'tbl') for (const tr of kids(c, 'tr')) out.push(kids(tr, 'tc').map((tc) => kids(tc, 'p').map(text).join(' / ')).join(' | '));
    }
  };
  walk(body);
  return out.join('\n');
}
