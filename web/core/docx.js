// Fills the US Bid Template v2 (a quotation) or the US Budgetary Estimate
// Template v1 (word/document.xml and header1.xml) for one quote. Both templates
// mark every placeholder and drafting instruction in red (C00000). Each red
// item is resolved here on purpose: placeholders become the quote's values,
// chosen options keep their approved wording, drafting instructions and unused
// alternatives are removed, exactly as the red text says. Black wording is never
// changed, only kept or removed where the template says so. Formatting, header,
// footer and the bank letter (Attachment A) come straight from the template.
import { money, longDate, pct } from './pricing.js';
import { addressLines, destination, stateName, quoteRef, billContact } from './model.js';
import { DELIVERY, customerFlowdowns } from './rules.js';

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

export function paymentText(term) {
  if (!/^Net \d+/.test(term || '')) return 'Prepayment';
  return `Net ${/^Net (\d+)/.exec(term)[1]} days from invoice`;
}
/** The Delivery Basis value in the header table. */
export function deliveryHeader(q) {
  const d = destination(q);
  switch (q.deliveryTerm) {
    case 'FCA': return 'FCA Huntsville';
    case 'CPT': return ['CPT', d].filter(Boolean).join(', ');
    case 'FOBO': return 'FOB Origin, Huntsville, Alabama';
    case 'DAP': return ['DAP', d].filter(Boolean).join(', ');
    case 'FOBD': return ['FOB Destination', d].filter(Boolean).join(', ');
    default: return '';
  }
}
export function namedPlace(q) { return [q.shipTo.street.join(', '), destination(q), q.shipTo.zip].filter(Boolean).join(', '); }

// Bid Template v2 Section 2 warranty sentences, kept whole for the product families quoted.
const WARRANTY = [
  ['Boreas: three years from delivery.', (f) => f.has('boreas')],
  ['Certus, Motus, Compass and Chimera production units: one year.', (f) => ['certus', 'motus', 'compass', 'chimera'].some((x) => f.has(x))],
  ['Firmware and software: one year.', (f) => ['boreas', 'certus', 'motus', 'compass', 'chimera', 'other'].some((x) => f.has(x))],
  ['Accessories: 90 days.', (f) => f.has('accessory')],
  ['Remedy at our discretion: repair, resupply, or a full or partial refund.', () => true],
  ['Prototype units: no warranty.', (f, q) => f.has('prototype') || !!q.prototype],
];
export function warrantyText(calc, q) {
  const fam = new Set(calc.lines.map((l) => l.family));
  return WARRANTY.filter(([, keep]) => keep(fam, q)).map(([t]) => t).join(' ');
}
/** Product families the templates give no warranty line for (flagged for BD Operations). */
export function warrantyGaps(calc) {
  return [...new Set(calc.lines.filter((l) => l.family === 'other').map((l) => l.part))];
}
/** Heading text for 1.1, from the quantities quoted. */
export function quantityNote(calc) {
  const ls = calc.lines.filter((l) => l.qty);
  if (!ls.length) return 'Firm fixed price';
  const u = (n) => `${n} ${n === 1 ? 'unit' : 'units'}`;
  if (ls.length === 1) return u(ls[0].qty);
  const qs = new Set(ls.map((l) => l.qty));
  if (qs.size === 1) return `${u(ls[0].qty)} of each product`;
  return 'Quantities as listed';
}
export function taxRateText(q, calc) {
  const t = q.tax || {};
  let r = typeof t.rate === 'number' ? t.rate : null;
  if (r === null && calc.taxBase) r = calc.taxConfirmed / calc.taxBase;
  if (r === null && calc.subtotal) r = calc.taxConfirmed / (calc.subtotal + (calc.shippingQuoted || 0));
  return r === null ? '' : String(Number((r * 100).toFixed(3)));
}
function listJoin(a) { return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

/** Lines for the header table's Reference cell. */
function refValue(q, t) {
  if (t === '[Customer reference]') return q.customerRef || undefined;
  if (t === '[Salesforce quote number]') return q.sfQuote || (q.customerRef ? undefined : q.deskRef);
  return undefined;
}

/** Fill one price table (rows of items, then subtotal, tax, shipping, cost of money, total). */
function fillPriceTable(tbl, q, calc, est) {
  const isFCA = q.deliveryTerm === 'FCA';
  const dest = destination(q);
  const rows = kids(tbl, 'tr');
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
    tbl.insertBefore(tr, tmpl);
  }
  for (const r of itemRows) remove(r);
  const taxed = calc.taxConfirmed !== null && q.tax && q.tax.status !== 'exempt';
  for (const tr of kids(tbl, 'tr')) {
    const t = text(tr).replace(/^Estimated /, '');
    const val = (v) => resolveRed(tr, (x) => {
      if (x.startsWith('[$0.00')) return v;
      if (x === '[rate]') return taxRateText(q, calc);
      if (x === '[CPT, FOB Origin, DAP or FOB Destination]' || x === '[CPT]') return DELIVERY[q.deliveryTerm] ? DELIVERY[q.deliveryTerm].line : q.deliveryTerm;
      if (x === '[destination]') return dest;
      if (x === '[60]') return String(calc.paymentDays);
      return undefined; // drafting notes in the row
    });
    if (t.startsWith('Equipment Subtotal')) val(money(calc.subtotal));
    else if (t.startsWith('Sales or Use Tax')) { if (taxed) val(money(calc.tax)); else remove(tr); }
    else if (t.startsWith('Shipping,')) { if (isFCA) remove(tr); else val(money(calc.shippingQuoted)); }
    else if (t.startsWith('Cost of Money')) { if (!est && calc.costOfMoney > 0) val(money(calc.costOfMoney)); else remove(tr); }
    else if (t.startsWith('Total')) val(money(calc.total));
  }
}

/** Header table rows shared by both templates. */
function fillInfoTable(infoTbl, q, calc, est) {
  const cust = q.customer;
  const sent = longDate(q.quoteDate);
  const until = longDate(calc.validUntil);
  const days = (q.rates && q.rates.validityDays) || 30;
  for (const tr of kids(infoTbl, 'tr')) {
    const rowText = text(tr);
    resolveRed(tr, (t) => {
      if (t === '[Customer reference]' || t === '[Salesforce quote number]') return refValue(q, t);
      if (t === '[Date sent]' || t === '[date sent]') return sent;
      if (t === '[Date]') return until;
      if (t === '[Customer legal name]') return cust;
      if (t === '[Buyer name and title]') return [q.contact.name, q.contact.title].filter(Boolean).join(', ') || 'Purchasing';
      if (t === '[Program name, or delete this row]') return q.program || undefined;
      if (t.startsWith('[FCA Huntsville or CPT (destination)')) return deliveryHeader(q);
      if (t === '[Rating as stated, or "Not stated in the request"]') return q.dpas || 'Not stated in the request';
      if (t.startsWith('[Customer request number')) return q.request || quoteRef(q);
      return undefined; // drafting notes, e.g. after "Prepayment"
    });
    if (/Reference:/.test(rowText) && !(refValue(q, '[Customer reference]') && refValue(q, '[Salesforce quote number]'))) {
      for (const t of all(tr, 't')) if (t.textContent === ' / ') remove(t.parentNode);
    }
    // Commercial documents carry no DPAS rating (Training Deck v9 slide 11): blank its label and value.
    if (q.dealType === 'commercial') for (const tc of kids(tr, 'tc')) if (/^DPAS Rating:?$/.test(text(tc).trim()) || text(tc).trim() === 'Not stated in the request') for (const t of all(tc, 't')) t.textContent = '';
    if (!q.program) for (const tc of kids(tr, 'tc')) if (text(tc).trim() === 'Program:') for (const t of all(tc, 't')) t.textContent = '';
    if (/Valid Until:/.test(rowText) && days !== 30) replaceInRuns(tr, '(30 days', `(${days} days`);
    if (/Payment Terms:/.test(rowText)) {
      for (const t of all(tr, 't')) if (/^Prepayment\s*$/.test(t.textContent)) t.textContent = paymentText(q.paymentTerms);
    }
  }
}

function fillAddresses(addrTbl, q) {
  const cust = q.customer;
  const [billTc, shipTc] = kids(kids(addrTbl, 'tr')[1], 'tc');
  const billAddr = addressLines(q.billTo, { includeCompany: false });
  // Each side shows a company, a contact, or both (Sean, 3 Dec 2026): "CACI" over "Accounts Payable".
  const bc = billContact(q);
  const billName = String(bc.name || '').trim();
  const billCo = String((q.billTo && q.billTo.company) || '').trim() || (billName ? '' : cust);
  const contactLine = [bc.phone, bc.email].filter(Boolean).join('  |  ');
  resolveRed(billTc, (t) => ({
    '[Buyer name]': billName || undefined,
    '[Customer legal name]': billCo || undefined,
    '[Billing address]': billAddr.join('\n') || undefined,
    '[Phone and email]': contactLine || undefined,
  })[t]);
  // A different person at the ship-to address gets an "Attn:" line and their own phone and email.
  // With no ship-to company, the person's name takes the company line.
  const sc = q.shipContact || {};
  const scName = String(sc.name || '').trim();
  const shipCo = String((q.shipTo && q.shipTo.company) || '').trim();
  const otherPerson = scName && scName !== billName;
  const shipAddr = [...(otherPerson && shipCo ? [`Attn: ${scName}`] : []), ...addressLines(q.shipTo, { includeCompany: false })];
  const shipPhone = otherPerson ? [sc.phone || q.shipTo.phone, sc.email].filter(Boolean).join('  |  ') : q.shipTo.phone;
  resolveRed(shipTc, (t) => ({
    '[Customer legal name]': shipCo || scName || cust,
    '[Delivery address]': shipAddr.join('\n') || undefined,
    '[Phone]': shipPhone || undefined,
  })[t]);
  for (const tc of [billTc, shipTc]) for (const p of kids(tc, 'p')) if (!text(p).trim() && kids(tc, 'p').length > 1) remove(p);
}

/** Section 2 table, shared rows. */
function fillDetails(detailTbl, q, calc, est, secRef) {
  const sent = longDate(q.quoteDate);
  const until = longDate(calc.validUntil);
  const days = (q.rates && q.rates.validityDays) || 30;
  const products = calc.lines.filter((l) => l.family !== 'service' && l.family !== 'warranty').map((l) => l.part);
  for (const tr of kids(detailTbl, 'tr')) {
    const [k, v] = kids(tr, 'tc');
    const key = text(k).trim();
    if (key === 'Validity') {
      resolveRed(v, (t) => (t === '[date sent]' ? sent : t === '[valid until date]' ? until : undefined));
      if (days !== 30) replaceInRuns(v, 'valid for 30 days', `valid for ${days} days`);
    } else if (key === 'Status') resolveRed(v, (t) => (t === '[date sent]' ? sent : undefined));
    else if (key === 'Warranty') setCell(v, warrantyText(calc, q));
    else if (key === 'Lead time' || key === 'Estimated lead time') {
      // Toggle (Sean, 2 Dec 2026): include the row with the weeks typed in, or leave it out.
      if (!q.leadTimeOn || !String(q.leadTimeText || '').trim()) { remove(tr); continue; }
      setCell(v, String(q.leadTimeText).trim());
    } else if (key === 'CAGE code') resolveRed(v, () => (q.uei ? `Unique Entity ID (SAM.gov) ${q.uei}.` : undefined));
    else if (key === 'Country of origin') resolveRed(v, (t) => (t === '[Product]' ? listJoin(products) || 'All products' : undefined));
    else if (key === 'Commercial Item Determination' && q.dealType === 'commercial') { remove(tr); continue; } // FAR 2.101 is government-contract wording (deck slide 11)
    else if (key === 'Commercial Item Determination') resolveRed(v, () => (!est && q.prototype ? `${q.prototypeProduct}: ${secRef(5)}.` : undefined));
    else if (key === 'Pricing') {
      resolveRed(v, () => undefined);
      if (calc.specialApplied) for (const r of runs(v)) if (text(r).includes('No volume discount or special pricing applies.')) setText(r, text(r).replace(' No volume discount or special pricing applies.', '').replace('No volume discount or special pricing applies.', ''));
    } else resolveRed(v, () => undefined);
    replaceInRuns(v, '  ', ' ');
  }
}

function fillContacts(blocks, q, heading) {
  const s7 = findPara(blocks, heading);
  if (!s7) return;
  const p1 = s7.nextSibling, p2 = p1.nextSibling;
  const am = q.accountManager || {};
  const sc = q.secondContact || {};
  const amLine = [am.name, am.title, am.email, am.phone].filter(Boolean).join(', ');
  const scLine = [sc.name, sc.title, sc.email].filter(Boolean).join(', ');
  resolveRed(p1, () => amLine || 'BD Operations, usasales@adnav.us');
  if (scLine) resolveRed(p2, () => scLine); else remove(p2);
}

function tidyDoc(doc) {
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
  // Safety net: no red text may reach the customer.
  const leftovers = [];
  for (const r of runs(doc)) if (isRed(r) && text(r).trim()) { leftovers.push(text(r)); remove(r); }
  return leftovers;
}

/**
 * @param {Document} doc    parsed word/document.xml of the template for q.docType
 * @param {Document} header parsed word/header1.xml
 * @param {object} q quote, {object} ev result of rules.evaluate(q)
 * opts: { bankLetterName, scenarios: [{label, calc}] extra quantity tables (estimate only) }
 */
export function fillTemplate(doc, header, q, ev, opts = {}) {
  return q.docType === 'estimate' ? fillEstimate(doc, header, q, ev, opts) : fillQuotation(doc, header, q, ev, opts);
}

function fillHeader(header, q) {
  replaceInRuns(header, '[Customer]', q.customer);
  replaceInRuns(header, '[Program or request]', q.program || q.request || quoteRef(q));
}
function dropTopInstructions(doc) {
  for (const b of bodyBlocks(doc).slice(0, 8)) if (b.localName === 'p' && allRed(b)) remove(b);
}

export function fillQuotation(doc, header, q, ev, opts = {}) {
  const calc = ev.calc;
  const cust = q.customer;
  const isFCA = q.deliveryTerm === 'FCA';
  const dest = destination(q);
  const exempt = q.tax && q.tax.status === 'exempt';
  const generic = (t) => {
    if (t === '[customer]' || t === '[Customer]' || t === '[customer legal name]' || t === '[Customer legal name]') return cust;
    if (t === '[destination]') return dest;
    if (t === '[date sent]' || t === '[Date sent]') return longDate(q.quoteDate);
    return undefined;
  };
  fillHeader(header, q);
  dropTopInstructions(doc);
  let blocks = bodyBlocks(doc);
  const [infoTbl, addrTbl, priceTbl, detailTbl, acceptTbl] = blocks.filter((b) => b.localName === 'tbl');
  fillInfoTable(infoTbl, q, calc, false);
  fillAddresses(addrTbl, q);

  // Attachments line and the bank letter page heading: the name the customer receives (Filing Guide v2 naming habit).
  if (opts.bankLetterName) {
    for (const att of all(doc, 'p').filter((p) => /^Attachment A - Advanced Navigation Corp Bank Letter JPMorgan(\.pdf)?$/.test(text(p).trim()))) {
      const rs = runs(att).filter((r) => text(r)); if (!rs.length) continue;
      setText(rs[0], /\.pdf$/.test(text(att).trim()) ? opts.bankLetterName : opts.bankLetterName.replace(/\.pdf$/, '')); unred(rs[0]);
      for (const r of rs.slice(1)) remove(r);
    }
  }

  // Opening paragraph: kept as written. "Under FCA, delete the shipping sentence. If the customer sent
  // an exemption certificate, delete the tax sentence."
  const opening = findPara(blocks, /^Advanced Navigation Corp\., our United States company/);
  if (opening) {
    const rs = runs(opening);
    if (isFCA) {
      const i = rs.findIndex((r) => text(r).includes('Shipping from our Huntsville facility to '));
      if (i >= 0) {
        setText(rs[i], text(rs[i]).replace('Shipping from our Huntsville facility to ', ''));
        for (let j = i + 1; j < rs.length; j++) { const t = text(rs[j]); remove(rs[j]); if (t.includes('is shown as a separate line.')) break; }
      }
    }
    if (exempt) for (const r of runs(opening)) if (text(r).includes('Sales or use tax is shown as a separate line. ')) setText(r, text(r).replace('Sales or use tax is shown as a separate line. ', ''));
    resolveRed(opening, generic);
    replaceInRuns(opening, '  ', ' ');
  }

  const h11 = findPara(blocks, /^1\.1 /);
  if (h11) resolveRed(h11, () => quantityNote(calc));
  fillPriceTable(priceTbl, q, calc, false);

  blocks = bodyBlocks(doc);
  for (const b of blocks) if (b.localName === 'p' && allRed(b) && /^\[Copy every figure/.test(text(b))) remove(b);
  const taxP = findPara(blocks, /^Sales and use tax: sales or use tax is charged/);
  if (taxP) {
    if (exempt) { const rs = runs(taxP); setText(rs[0], 'Sales and use tax: not charged. An exemption certificate is on file.'); unred(rs[0]); for (const r of rs.slice(1)) remove(r); }
    else resolveRed(taxP, () => undefined);
  }

  // Optional sections and their numbers.
  const exceptions = (q.exceptions || []).filter((e) => e.clause && e.change && e.reason);
  const keep4 = q.terms === 'customer' && exceptions.length > 0;
  const keep5 = !!q.prototype;
  const keep6 = q.dealType !== 'commercial'; // prime contract flowdowns are government contract wording (deck slide 11)
  const num = { 4: 4, 5: keep4 ? 5 : 4, 6: 4 + (keep4 ? 1 : 0) + (keep5 ? 1 : 0) };
  num[7] = num[6] + (keep6 ? 1 : 0);
  const secRef = (n) => `Section ${num[n]}`;
  fillDetails(detailTbl, q, calc, false, secRef);

  // Section 3
  blocks = bodyBlocks(doc);
  for (const b of blocks) if (b.localName === 'p' && allRed(b) && /^\[(Keep one of the three|Delivery basis: keep|FCA Huntsville\. Standard|CPT\. Standard|FOB Origin\. Use|DAP and FOB Destination\.|All five:)/.test(text(b))) remove(b);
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
      if (!keep5) replaceInRuns(p, ' Section 5 applies to prototype units.', '');
      else replaceInRuns(p, 'Section 5 applies', `${secRef(5)} applies`);
    }
    if (q.terms === 'customer') {
      if (keep4) replaceInRuns(p, 'exceptions in Section 4', `exceptions in ${secRef(4)}`);
      else replaceInRuns(p, ' with the exceptions in Section 4.', '.'); // no exceptions: the phrase is removed, never reworded
    }
    replaceInRuns(p, '  ', ' ');
  }
  const del = blocks.filter((b) => b.localName === 'p' && /^Delivery basis\./.test(text(b)));
  const delKeep = { FCA: 'Option A', CPT: 'Option B', FOBO: 'Option C', DAP: 'Option D', FOBD: 'Option E' }[q.deliveryTerm];
  for (const p of del) {
    if (!text(p).includes(`[${delKeep}`)) { remove(p); continue; }
    resolveRed(p, (t) => (t.startsWith('[Option') ? undefined : t === '[named place]' ? namedPlace(q) : t === '[delivery address]' ? namedPlace(q) : generic(t)));
    replaceInRuns(p, '  ', ' ');
  }
  const acc = findPara(blocks, /^Acceptance\./); if (acc) resolveRed(acc, generic);
  const pay = findPara(blocks, /^Payment terms\./);
  if (pay) {
    resolveRed(pay, () => undefined);
    if (/^Net \d+/.test(q.paymentTerms || '')) replaceInRuns(pay, 'Prepayment. Payment in full is due before the order is processed.', `${paymentText(q.paymentTerms)}.`);
  }

  // Section 4 exceptions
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

  // Section 5 prototype terms
  blocks = bodyBlocks(doc);
  const s5 = findPara(blocks, /^5\. Special terms for prototype units/);
  if (s5) {
    const group = [s5]; let n = s5.nextSibling;
    while (n && !(n.localName === 'p' && /^6\. Prime contract/.test(text(n)))) { group.push(n); n = n.nextSibling; }
    if (!keep5) group.forEach(remove);
    else for (const p of group) resolveRed(p, (t) => (t === '[prototype product]' ? q.prototypeProduct : t === '[delete if not used]' ? undefined : generic(t)));
  }

  // Section 6 flowdowns
  blocks = bodyBlocks(doc);
  const s6 = findPara(blocks, /^6\. Prime contract flowdowns/);
  if (s6) {
    const p = s6.nextSibling;
    if (!keep6) { remove(p); remove(s6); }
    else resolveRed(p, () => (q.flowdownsOn !== false && customerFlowdowns(q.flowdowns) ? customerFlowdowns(q.flowdowns) : 'This request did not include prime contract flowdowns.'));
  }
  fillContacts(bodyBlocks(doc), q, /^7\. Contacts/);
  for (const [from, to] of [[6, num[6]], [7, num[7]]]) {
    const h = findPara(bodyBlocks(doc), new RegExp(`^${from}\\. `));
    if (h && from !== to) replaceInRuns(h, `${from}. `, `${to}. `);
  }
  if (keep5 && !keep4) { const h = findPara(bodyBlocks(doc), /^5\. Special terms/); if (h) replaceInRuns(h, '5. ', '4. '); }

  if (acceptTbl && q.signatureOn !== true) remove(acceptTbl); // Sean, 2 Dec: removed unless kept
  else if (acceptTbl) resolveRed(acceptTbl, generic);

  return { leftovers: tidyDoc(doc) };
}

export function fillEstimate(doc, header, q, ev, opts = {}) {
  const calc = ev.calc;
  const cust = q.customer;
  const isFCA = q.deliveryTerm === 'FCA';
  const dest = destination(q);
  const generic = (t) => {
    if (t === '[customer]' || t === '[Customer]' || t === '[Customer legal name]') return cust;
    if (t === '[destination]') return dest;
    if (t === '[date sent]' || t === '[Date sent]') return longDate(q.quoteDate);
    return undefined;
  };
  fillHeader(header, q);
  dropTopInstructions(doc);
  let blocks = bodyBlocks(doc);
  const [infoTbl, addrTbl, priceTbl, detailTbl] = blocks.filter((b) => b.localName === 'tbl');
  fillInfoTable(infoTbl, q, calc, true);
  fillAddresses(addrTbl, q);

  // Opening paragraph: "Under FCA, delete the words about shipping."
  const opening = findPara(blocks, /^Advanced Navigation Corp\., our United States company/);
  if (opening) {
    if (isFCA) {
      const rs = runs(opening);
      const i = rs.findIndex((r) => text(r).includes(' and estimated shipping from our Huntsville facility to '));
      if (i >= 0) { setText(rs[i], text(rs[i]).replace(' and estimated shipping from our Huntsville facility to ', '')); if (rs[i + 1] && isRed(rs[i + 1])) remove(rs[i + 1]); }
    }
    resolveRed(opening, generic);
    replaceInRuns(opening, '  ', ' ');
  }
  const note = findPara(blocks, /^BUDGETARY ESTIMATE FOR PLANNING PURPOSES ONLY/);
  if (note) resolveRed(note, generic);

  // 1.1 table, then one copy of the heading and table for each extra quantity
  // ("Copy this heading and the table for each quantity the customer asked about").
  const h11 = findPara(blocks, /^1\.1 /);
  const extra = (opts.scenarios || []);
  const copies = extra.map(() => [h11.cloneNode(true), priceTbl.cloneNode(true)]);
  resolveRed(h11, () => quantityNote(calc));
  fillPriceTable(priceTbl, q, calc, true);
  let after = priceTbl;
  extra.forEach((sc, i) => {
    const [h, t] = copies[i];
    replaceInRuns(h, '1.1 ', `1.${i + 2} `);
    resolveRed(h, () => quantityNote(sc.calc));
    fillPriceTable(t, sc.q || q, sc.calc, true);
    after.parentNode.insertBefore(h, after.nextSibling);
    h.parentNode.insertBefore(t, h.nextSibling);
    after = t;
  });

  blocks = bodyBlocks(doc);
  for (const b of blocks) if (b.localName === 'p' && allRed(b) && /^\[(Build the figures|Keep all four)/.test(text(b))) remove(b);
  fillDetails(detailTbl, q, calc, true, () => '');
  const asm = findPara(bodyBlocks(doc), /^Assumptions\./);
  if (asm) {
    resolveRed(asm, (t) => (t.startsWith('[FCA Huntsville, or CPT') ? (isFCA ? 'FCA Huntsville' : ['CPT to', dest].filter(Boolean).join(' ')) : undefined));
    if (/^Net \d+/.test(q.paymentTerms || '')) replaceInRuns(asm, 'payment by prepayment', `payment ${paymentText(q.paymentTerms)}`);
    replaceInRuns(asm, '  ', ' ');
  }
  fillContacts(bodyBlocks(doc), q, /^4\. Contacts/);
  return { leftovers: tidyDoc(doc) };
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
