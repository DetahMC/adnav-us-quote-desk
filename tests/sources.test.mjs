// Every instruction in the source documents that the Quote Desk must follow,
// checked against what the Quote Desk actually produces (the Word quote text,
// the calculator inputs, the emails and the SharePoint folders).
//
// Each test names its source: [Policy §n] US Pricing and Bid Policy v2 (2 Dec 2026),
// [Filing step n] US Quote Filing Guide v2, [Template] US Bid Template v2,
// [Estimate] US Budgetary Estimate Template v1, [Calculator] US Quote Price Calculator v12
// (2 Dec 2026), [Shipping guide] Shipping and Packaging Guide.
//
// The source wording each rule rests on is in SOURCE_TEXT. When the source
// documents are available (QD_SOURCES=folder with policy.txt, filing.txt, bid.txt
// and estimate.txt, made by tests/verify/extract-sources.sh), the last test checks the
// wording is still in them, so a new revision of a document shows up as a failure.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import JSZip from 'jszip';
import { env, read } from './env.mjs';
import { newQuote } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { evaluate, GATE4_QUICK } from '../web/core/rules.js';
import { calculate, allParts, priceEntry, isAccessory } from '../web/core/pricing.js';
import { calculatorInputs } from '../web/core/xlsx.js';
import { packOrder } from '../web/core/packaging.js';

const AM = { name: 'Alex Morgan', title: 'Account Executive', email: 'alex.morgan@example.com', phone: '256-555-0100' };
function quote(over = {}) {
  const q = newQuote({});
  Object.assign(q, {
    dealType: 'defense', quoteDate: '2026-11-30', customer: 'Acme Robotics Inc.', accountManager: AM, preparedBy: AM.name,
    contact: { name: 'Jamie Lee', title: 'Buyer', email: 'jamie.lee@example.com', phone: '(512) 555-0101' },
    shipTo: { company: 'Acme Robotics Inc.', street: ['100 Congress Ave'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' },
    customerRef: 'RFQ-5521', sfQuote: 'Q-031122', lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, desc: '' }],
    shipping: { status: 'confirmed', amount: 42.5, source: 'FedEx account rate' }, tax: { status: 'unresolved', note: 'not looked up in this test' },
    docType: 'quotation', terms: 'standard', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true },
  });
  q.billTo = { ...q.shipTo };
  return Object.assign(q, over);
}
const SCEN = {
  defense: {}, commercial: { dealType: 'commercial' },
  exceptions: { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }] },
  agreed: { terms: 'agreed', agreedTerms: 'Master Supply Agreement MSA-2025-14', agreedTermsDate: '2025-06-01' },
  estimate: { docType: 'estimate' },
  prototype: { prototype: true, prototypeProduct: 'Chimera Air Release 2', answered: { flowdownsOn: true, prototype: true } },
  'term-FCA': { deliveryTerm: 'FCA' }, 'term-CPT': { deliveryTerm: 'CPT' },
  'term-FOBO': { deliveryTerm: 'FOBO', deliveryDoc: 'Acme PO 9' },
  'term-DAP': { deliveryTerm: 'DAP', deliveryDoc: 'Acme contract C-12', shipping: { status: 'confirmed', amount: 260, source: 'Beth Barrett', beth: true } },
  'term-FOBD': { deliveryTerm: 'FOBD', deliveryDoc: 'Acme PO 9', shipping: { status: 'confirmed', amount: 260, source: 'Beth Barrett', beth: true } },
};
const cache = new Map();
async function build(name, over = SCEN[name] || {}) {
  if (!cache.has(name)) cache.set(name, (async () => {
    const q = quote(over); const out = await buildPackage(q, env); const ev = evaluate(q);
    const z = await JSZip.loadAsync(out.zipBytes);
    const files = Object.keys(z.files);
    const review = out.emails[0].text; const customer = (out.emails[1] || {}).text || '';
    return { q, out, ev, text: out.quoteText, files, review, customer, z };
  })());
  return cache.get(name);
}
const flat = (s) => s.replace(/\s+/g, ' ');

// ---------------------------------------------------------------- Policy §1-2: price build
// Calculator v12: one-unit list price + 14.3% duty and tariff on the transfer price (Price List E). The
// standard fee is switched off (Rates B10 = 0%), so Price List H, the quotable unit price, is that sum.
const r2 = (n) => Math.round(Number((n * 100).toPrecision(15))) / 100;
const calcUnit = (p) => r2(p.highest + r2(p.transfer * 0.143));
test('[Policy §1-2] One unit price per item, the same at every quantity, for every one of the price-list items', () => {
  const parts = allParts();
  assert.equal(parts.length, 194, `Calculator v12 Price List has 194 items, the Desk has ${parts.length}`);
  let priced = 0;
  for (const p of parts) {
    const one = calculate(quote({ lines: [{ part: p.part, qty: 1 }] })).lines[0];
    const many = calculate(quote({ lines: [{ part: p.part, qty: 250 }] })).lines[0];
    assert.equal(one.unit, p.quoted, `${p.part}: the Desk's unit price must be Calculator v12 Price List column H`);
    if (p.quoted === null) {
      // v12: no confirmed transfer price ("Not confirmed"), so the workbook leaves H empty and the Desk cannot quote it.
      assert.equal(typeof p.transfer, 'string', p.part);
      assert.ok(!one.ok && /ask Troy Spier/.test(one.check), `${p.part}: unpriced part must be blocked`);
      continue;
    }
    priced++;
    assert.equal(one.unit, calcUnit(p), p.part);
    assert.equal(many.unit, one.unit, `${p.part}: no volume price (Policy v2 section 2)`);
  }
  assert.equal(priced, 193, 'Calculator v12 prices 193 of its 194 items (WARRANTY-2YR-HYDRUS has no confirmed transfer price)');
  assert.equal(priceEntry('WARRANTY-2YR-HYDRUS').quoted, null);
});
test('[Policy §2] A discount or an earlier lower price needs Mike Cohen, through BD Operations', () => {
  const ev = evaluate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000', approver: 'Mike Cohen' }] }));
  assert.ok(ev.checks.some((a) => /Mike Cohen/.test(a.who) && /Special price/.test(a.what)));
  // An earlier price is entered as a special price with its date (Calculator v12 "How to use"); one not approved yet goes to him too.
  const e2 = evaluate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000', approver: 'Not yet', earlierDate: '2026-11-20' }] }));
  assert.ok(e2.checks.some((a) => /Mike Cohen/.test(a.who) && /earlier price/i.test(a.what) && /asked for/.test(a.what)), 'no one-month rule: every earlier price goes to Mike Cohen');
  assert.ok(e2.ready || !e2.blockers.some((b) => /^line-/.test(b.field)), 'waiting for his approval does not block the quote');
});
test('[Policy §2, §11] A special price needs Mike Cohen\'s name and nobody else\'s', () => {
  assert.ok(!calculate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000' }] })).lines[0].ok);
  assert.ok(!calculate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000', approver: 'Ted Evans' }] })).lines[0].ok);
  assert.ok(calculate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000', approver: 'Mike Cohen' }] })).lines[0].ok);
});
test('[Policy §3] A fee goes inside the unit price and is never its own line or mentioned', async () => {
  const { out, ev } = await build('fee', { feeOn: true, feeDefault: 5, feeSetBy: 'Carlos Aguirre' });
  assert.equal(ev.calc.lines[0].unit, r2(calcUnit(priceEntry('BOREAS-D90-MX5-BLK')) * 1.05));
  // Policy v2 section 1 worked example (85,046 + 14.3% of 51,027.60 = 92,342.95) used an older transfer price; Calculator v12
  // uses Troy Spier's confirmed 43,373 and quotes 85,046 + 6,202.34 = 91,248.34 (column H).
  const b = priceEntry('BOREAS-D90-MX5-BLK');
  assert.equal(calcUnit({ ...b, transfer: 51027.6 }), 92342.95, 'Policy v2 section 1 worked example arithmetic');
  assert.equal(b.transfer, 43373);
  assert.equal(b.quoted, 91248.34);
  assert.doesNotMatch(out.quoteText, /\bfee\b/i, 'no fee wording on the quote');
  assert.doesNotMatch(out.emails[1].text, /\bfee\b/i, 'no fee wording to the customer');
});
test('[Policy §3, §11] A fee needs the name of who set it', () => {
  assert.ok(evaluate(quote({ feeOn: true, feeDefault: 5 })).blockers.some((b) => b.field === 'feeSetBy'));
});

// ---------------------------------------------------------------- Policy §4: duties never shown
test('[Policy §4, §12.5] No duties and tariffs line, and no wording about tariffs, duties or duty-free entry, in any document or customer email', async () => {
  for (const n of ['defense', 'commercial', 'estimate', 'term-FCA', 'term-DAP', 'prototype']) {
    const { text, ev, customer } = await build(n);
    assert.equal(ev.calc.duties, 0, n);
    for (const t of [text, customer]) assert.doesNotMatch(t, /dut(y|ies)|tariff|DFARS 252\.225-7013/i, n);
  }
});
test('[Policy §4] A duty-free clause in their terms changes nothing: same unit price', () => {
  const a = calculate(quote({})); const b = calculate(quote({ flowdowns: 'DFARS 252.225-7013 duty-free entry' }));
  assert.equal(a.lines[0].unit, b.lines[0].unit);
});
test('[Deck v9 slide 11, Sean 30 Nov] Commercial documents carry no DFARS, FAR, DPAS or flowdown wording', async () => {
  const { text } = await build('commercial', { dealType: 'commercial' });
  assert.doesNotMatch(text, /DPAS|DFARS|\bFAR\b|[Ff]lowdown|252\.2|52\.2|prime contract|Government(?! Entity)/);
});

// ---------------------------------------------------------------- Policy §5: delivery
test('[Policy §5] FCA: no shipping line; CPT, FOB Origin, DAP and FOB Destination: shipping line; the template paragraph matches the term', async () => {
  const r = {};
  for (const t of ['FCA', 'CPT', 'FOBO', 'DAP', 'FOBD']) r[t] = await build('term-' + t);
  assert.equal(r.FCA.ev.calc.shippingQuoted, 0); assert.doesNotMatch(r.FCA.text, /^Shipping,/m);
  assert.match(r.FCA.text, /Delivery basis\. FCA \(Free Carrier, Incoterms 2020\)/);
  assert.match(r.CPT.text, /^Shipping, CPT/m); assert.match(r.CPT.text, /Risk of loss passes to the customer when the items are handed to the first carrier in Huntsville/);
  assert.match(r.FOBO.text, /^Shipping, FOB Origin/m); assert.match(r.FOBO.text, /Delivery basis\. FOB Origin, Huntsville, Alabama\./);
  assert.match(r.DAP.text, /^Shipping, DAP/m); assert.match(r.DAP.text, /insures the items in transit/);
  assert.match(r.FOBD.text, /^Shipping, FOB Destination/m); assert.match(r.FOBD.text, /Delivery basis\. FOB Destination, /);
  for (const x of Object.values(r)) assert.equal((x.text.match(/^Delivery basis\./gm) || []).length, 1, 'exactly one delivery paragraph');
});
test('[Policy §5] The delivery term is never assumed: it comes from Salesforce or the salesperson picks it', () => {
  assert.equal(newQuote().deliveryTerm, '');
  assert.ok(evaluate(quote({ deliveryTerm: '' })).blockers.some((b) => b.field === 'deliveryTerm'));
});
test('[Policy §5, §11] FOB Origin, DAP and FOB Destination need the customer document; DAP and FOB Destination need Beth Barrett\'s figure and her review', async () => {
  for (const t of ['FOBO', 'DAP', 'FOBD']) assert.ok(evaluate(quote({ deliveryTerm: t, shipping: { status: 'confirmed', amount: 1, beth: true } })).blockers.some((b) => b.field === 'deliveryDoc'), t);
  for (const t of ['DAP', 'FOBD']) {
    assert.ok(evaluate(quote({ deliveryTerm: t, deliveryDoc: 'PO 1' })).blockers.some((b) => /Beth Barrett's freight figure, including transit insurance/.test(b.text)), t);
    const { review } = await build('term-' + t);
    assert.match(review, /Beth Barrett/); assert.match(review, /Acme contract C-12|Acme PO 9/);
  }
});
test('[Policy §5] No old "non-inclusive of tariffs and duties" wording and no Broker Select Option', async () => {
  for (const n of ['defense', 'commercial', 'estimate']) { const { text } = await build(n); assert.doesNotMatch(text, /non-inclusive|Broker Select|\bBSO\b/i); }
});

// ---------------------------------------------------------------- Policy §6: tax
test('[Policy §6] Sales or use tax on every document as its own line; no rate means ask Finance, never a guess', async () => {
  const { text, ev } = await build('tax', { tax: { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test', parts: [] } });
  assert.ok(ev.calc.taxConfirmed > 0); assert.match(text, /Sales or Use Tax, 8\.25% \(USD\)/);
  assert.ok(evaluate(quote({})).blockers.some((b) => b.field === 'tax' && /ask Finance/.test(b.text)));
});
test('[Policy §6] A confirmed tax amount is its own line on the Word document', async () => {
  const { text, ev } = await build('tax-hand', { tax: { status: 'confirmed', amount: '77.10', source: 'entered by hand' } });
  assert.equal(ev.calc.taxConfirmed, 77.1); assert.match(text, /Sales or Use Tax[^|]*\| \$77\.10/);
});
test('[Policy §6] Never ask about exemption: tax stays on until the customer sends its certificate; it is filed in 03 and copied to Elizabeth Gomez and Troy Spier', async () => {
  assert.equal(newQuote().taxExempt, 'no');
  const { out, text } = await build('exempt', { taxExempt: 'yes', tax: { status: 'exempt', note: 'Texas resale certificate' } });
  assert.doesNotMatch(text, /Sales or Use Tax, /);
  assert.match(out.filing.steps.join(' '), /exemption certificate in 03 Customer Request[^.]*Elizabeth Gomez and Troy Spier/);
});

// ---------------------------------------------------------------- Policy §7: quotation or estimate
test('[Policy §7, §12.1] The document type is chosen, never assumed; quotation and estimate are never mixed', async () => {
  assert.equal(newQuote().docType, '');
  assert.ok(evaluate(quote({ docType: '' })).blockers.some((b) => b.field === 'docType'));
  const q = await build('defense'); const e = await build('estimate');
  assert.doesNotMatch(q.text, /BUDGETARY|planning/i);
  assert.match(e.text, /^BUDGETARY ESTIMATE ONLY\. This document is not a quotation and is not an offer\./m);
});
test('[Policy §7] A budgetary estimate is never called a quote: not in the file name, the email or the text', async () => {
  const { out, text, customer } = await build('estimate');
  assert.match(out.names.quoteDocx, /_Estimate\.docx$/); assert.match(out.names.quotePdf, /_Estimate\.pdf$/);
  assert.doesNotMatch(text, /\bquote\b/i);
  assert.doesNotMatch(customer.replace(/firm quotation on request/, ''), /\bquot(e|ation)\b/i);
  assert.match(out.zipName, /^Q-\d+\.zip$/); assert.doesNotMatch(out.zipName, /quot/i);
});
test('[Policy §7, §12.8] Quotation: real Issued and Valid Until dates, 30 days', async () => {
  const { text } = await build('defense');
  assert.match(text, /Issued: \| 30 November 2026/); assert.match(text, /Valid Until: \| 30 December 2026 \(30 days/);
});
test('[Policy §7] Every quotation uses the standard opening paragraph, word for word', async () => {
  const { text } = await build('defense');
  assert.match(flat(text), /Advanced Navigation Corp\., our United States company in Huntsville, Alabama, is a wholly owned subsidiary of Advanced Navigation Pty Ltd\. It now supplies and supports Advanced Navigation products for United States customers, and this quotation is issued by it\. Please note the Huntsville address and Commercial and Government Entity code above, which will also appear on our invoices\. The unit prices in this quotation are taken from our current price list\. Sales or use tax is shown as a separate line\. Shipping from our Huntsville facility to Acme Robotics Inc\. is shown as a separate line\./);
});

// ---------------------------------------------------------------- Policy §8: prototypes
test('[Policy §8, §12.10] Prototype units: as-is, no warranty, liability capped, no insurance wording, price from Australia', async () => {
  const { text, ev } = await build('prototype');
  assert.match(text, /Special terms for prototype units/);
  assert.match(flat(text), /as.is/i); assert.match(flat(text), /no warranty/i); assert.match(flat(text), /liability .*limited to the price paid/i);
  assert.doesNotMatch(text, /insurance requirement/i);
  assert.ok(ev.checks.some((a) => /Australia/.test(a.who)));
});

// ---------------------------------------------------------------- Policy §9-10: quote rules and terms
test('[Policy §9, §12.2] Quoting entity, CAGE 8SY24 and the Huntsville address on every document', async () => {
  for (const n of ['defense', 'commercial', 'estimate']) {
    const { text } = await build(n);
    assert.match(text, /^Advanced Navigation Corp\.\n301 James Record Road SW, Suite 250, Huntsville, Alabama 35824/);
    assert.match(text, /CAGE code 8SY24/);
  }
});
test('[Policy §9, §12.3] The Salesforce quote number is in the Reference field', async () => {
  assert.match((await build('defense')).text, /Reference: \| [^\n]*Q-031122/);
  assert.match((await build('estimate')).text, /Reference: \| [^\n]*Q-031122/);
});
test('[Policy §9, §12.9] The bank letter is Attachment A on a quotation, none on an estimate; no Australian bank details', async () => {
  const { text } = await build('defense');
  assert.match(text, /Attachment A - AdNav Acme Robotics Inc Q-031122 Bank Letter JPMorgan/);
  assert.doesNotMatch(text, /\bBSB\b|\bABN\b|Australia and New Zealand Banking|Commonwealth Bank|Westpac|\bNAB\b/);
  assert.doesNotMatch((await build('estimate')).text, /Attachment A|Bank Letter/);
});
test('[Policy §9] US dollars; no internal approval language; never "Classified"', async () => {
  for (const n of ['defense', 'estimate']) {
    const { text } = await build(n);
    assert.match(text, /Currency: \| United States Dollars \(USD\)/);
    assert.doesNotMatch(text, /credit approv|BD Operations|Gate 4|approved by|Classified/i);
  }
});
test('[Template] The quotation\'s signature block is there when the salesperson keeps it; the estimate has none', async () => {
  assert.doesNotMatch((await build('defense')).text, /Accepted for and on behalf/, 'removed by default (Sean, 2 Dec)');
  assert.match((await build('defense-signed', { signatureOn: true })).text, /Accepted for and on behalf of Acme Robotics Inc\./);
  assert.doesNotMatch((await build('estimate')).text, /Accepted for and on behalf/);
});
test('[Policy §9] Exceptions to customer terms go inside the quote as a numbered section', async () => {
  const { text } = await build('exceptions');
  assert.match(text, /^4\. Exceptions to customer terms/m); assert.match(text, /12\.3 Liability/);
});
test('[Policy §10, §12.8] Payment: prepayment is the default; any net term needs a Finance approver', async () => {
  assert.equal(newQuote().paymentTerms, 'Prepay');
  assert.match((await build('defense')).text, /Payment terms\. Prepayment\./);
  for (const t of ['Net 30', 'Net 45', 'Net 60']) assert.ok(evaluate(quote({ paymentTerms: t })).blockers.some((b) => b.field === 'paymentApprover'), t);
  assert.ok(!evaluate(quote({ paymentTerms: 'Net 30', paymentApprover: 'Troy Spier' })).blockers.some((b) => b.field === 'paymentApprover'));
});
test('[Policy §10] Cost of money only when Troy Spier or Mike Cohen direct it', () => {
  const rates = { ...newQuote().rates, costOfMoneyRate: 0.08 };
  assert.equal(calculate(quote({ paymentTerms: 'Net 90', paymentApprover: 'Troy Spier', rates })).costOfMoney, 0);
  assert.ok(calculate(quote({ paymentTerms: 'Net 90', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Mike Cohen', rates })).costOfMoney > 0);
});
test('[Policy §10, §12.8] Warranty stated by product, only for the products quoted', async () => {
  const b = await build('defense'); assert.match(b.text, /Boreas: three years from delivery/); assert.doesNotMatch(b.text, /Certus[^\n]*one year/);
  const c = await build('certus', { lines: [{ part: 'CERTUS-MINI-D', qty: 2 }, { part: 'AN-CABLE-M12-ETHERNET', qty: 2 }] });
  assert.match(c.text, /Certus[^\n]*one year/i); assert.match(c.text, /Accessories: 90 days/); assert.doesNotMatch(c.text, /Boreas: three years/);
});
test('[Policy §10] Exactly one governing terms option, and the choice is never assumed', async () => {
  for (const n of ['defense', 'agreed', 'exceptions']) {
    const { text } = await build(n);
    assert.equal((text.match(/^Governing terms\./gm) || []).length, 1, n);
  }
  assert.equal(newQuote().terms, '');
  assert.ok(evaluate(quote({ terms: '' })).blockers.some((b) => b.field === 'terms'));
});
test('[Policy §10] Defense documents state the Commercial Item Determination; commercial ones leave the FAR statement out', async () => {
  assert.match((await build('defense')).text, /Commercial Item Determination/);
  assert.doesNotMatch((await build('commercial', { dealType: 'commercial' })).text, /Commercial Item Determination|FAR 2\.101/);
});

// ---------------------------------------------------------------- Policy §9, §11: review and approvals
test('[Policy §9] The review request goes to usasales@adnav.us with every item the policy lists', async () => {
  for (const n of ['defense', 'estimate']) {
    const { review, out } = await build(n);
    assert.equal(out.emails[0].to, 'usasales@adnav.us');
    for (const [what, re] of [
      ['no note about the customer email in the email itself (the salesperson attaches it, Sean 5 Dec)', /^(?![\s\S]*not in the Quote Desk yet)/],
      ['customer, division and contact', /Customer: Acme Robotics Inc\.[^\n]*Contact: Jamie Lee/],
      ['Salesforce quote number', /Q-031122/],
      ['what they asked for and when', /Asked for: [^\n]*Answer needed by/],
      ['their documents, terms, flowdowns', /Their documents: [^\n]*terms[^\n]*flowdowns/],
      ['parts, quantities, ship-to and delivery term', /Items:\n\s+BOREAS-D90-MX5-BLK x 1[\s\S]*Ship to: [^\n]*\n\s+Delivery: CPT/],
      ['calculator, draft and SharePoint link', /Files: draft [^\n]*price calculator attached[^\n]*\nSharePoint request folder: /],
      ['earlier or negotiated price', /Earlier or negotiated price: /],
      ['anything unusual', /Needs your attention/],
      ['a short summary at the top, the total first', /^Hello BD Operations,\n\nPlease review and approve[^\n]*\n\n  Customer: [^\n]*\n  Salesforce quote: [^\n]*\n  Asked for: [^\n]*\n  Total: \$/],
      ['deal type and the request wording', /Deal type: Defense, chosen by Alex Morgan\./],
    ]) assert.match(review, re, `${n}: ${what}`);
  }
});
test('[Policy §11] Every approval in the table is asked for when it applies', () => {
  const who = (over) => { const ev = evaluate(quote(over)); return [...ev.approvals, ...ev.checks].map((a) => `${a.what} | ${a.who}`).join('\n'); };
  // One approval gate on the site (Sean, 30 Nov 2026): BD Operations; the rest is what BD Operations gets or confirms.
  assert.equal(evaluate(quote({})).approvals.length, 1);
  assert.match(who({}), /BD Operations approval in writing before the quotation goes to the customer \| BD Operations \(usasales@adnav\.us\)/);
  assert.match(who({ docType: 'estimate' }), /before the estimate goes to the customer/);
  assert.match(who({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 1, specialPrice: '80000', approver: 'Mike Cohen' }] }), /Special price[^\n]*\| Mike Cohen/);
  assert.match(who({ paymentTerms: 'Net 60', paymentApprover: 'Troy Spier' }), /Net terms \(Net 60\) \| Finance/);
  assert.match(who({ feeOn: true, feeDefault: 5, feeSetBy: 'Ted Evans' }), /Fee set[^\n]*\| Ted Evans/);
  assert.match(who({ deliveryTerm: 'DAP', deliveryDoc: 'PO' }), /DAP delivery term[^\n]*\| BD Operations and Beth Barrett/);
  assert.match(who({ prototype: true, prototypeProduct: 'X' }), /Prototype unit price[^\n]*\| Australia/);
  assert.match(who({ terms: 'customer', exceptions: [{ clause: '1', change: 'x', reason: 'y', legal: true }] }), /Exceptions with legal effect \| US counsel \(Chris Lockwood\)/);
  assert.match(who({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 12 }] }), /US\$1 million[^\n]*\| US President/);
});

// ---------------------------------------------------------------- Policy §15-16: gates and paths
test('[Policy §16] Quick-turn path: Gate 4 by Dominic Day, Carlos, Ted Evans or Mike Cohen', () => {
  const ev = evaluate(quote());
  assert.equal(ev.path, 'quick'); assert.deepEqual(GATE4_QUICK, ['Dominic Day', 'Carlos Aguirre', 'Ted Evans', 'Mike Cohen']);
});
test('[Policy §16] Services and non-catalog work are not built in the Desk: send to usasales@adnav.us today; never full path for size alone', () => {
  const ev = evaluate(quote({ nonCatalog: true, nonCatalogReason: 'formal RFP' }));
  assert.equal(ev.path, 'full'); assert.ok(!ev.ready); assert.match(ev.blockers[0].text, /usasales@adnav\.us today/);
  assert.equal(evaluate(quote({ lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 30 }] })).path, 'quick', 'size alone is not a reason');
});
test('[Policy §16, Filing step 5] Their terms or flowdowns: the terms check by Leah Hess and Alli Martin before the quote goes out', async () => {
  for (const over of [{ terms: 'customer', customerTermsDoc: 'X' }, { flowdowns: 'DFARS 252.204-7012' }]) assert.ok(evaluate(quote(over)).termsCheck.length, JSON.stringify(over));
  assert.deepEqual(evaluate(quote({})).termsCheck, []);
});
test('[Policy scope] Customers outside the United States are not quoted: send to usasales@adnav.us first', () => {
  assert.ok(evaluate(quote({ shipTo: { company: 'X', street: ['1 Rd'], city: 'Perth', state: '', zip: '6000', country: 'Australia', phone: '' } })).blockers.some((b) => /outside the United States/.test(b.text)));
});
test('[Policy §15] Defense or commercial is the salesperson\'s choice; defense contract wording blocks Commercial', () => {
  assert.equal(newQuote().dealType, '');
  assert.ok(evaluate(quote({ dealType: '' })).blockers.some((b) => b.field === 'dealType'));
  assert.ok(evaluate(quote({ dealType: 'commercial', dpas: 'DO-A7' })).blockers.some((b) => b.field === 'dealType' && /defense contract wording/.test(b.text)));
});
test('[Policy §9, Filing Guide step 10] Salesforce step: type the final numbers into the existing quote; no opportunity to create or rename', async () => {
  const { out } = await build('defense');
  const html = await (await JSZip.loadAsync(out.zipBytes)).file('START HERE.html').async('string');
  assert.match(html, /Update Salesforce by hand/);
  assert.match(html, /Sales or use tax: leave it out of Salesforce/);
  assert.doesNotMatch(html, /Sales or use tax: add it/);
  assert.doesNotMatch(html, /Opportunity name/);
});

// ---------------------------------------------------------------- Filing Guide
const FOLDERS = ['01 Gate 1 Quad Chart', '02 Gate 2 Screening and Pwin', '03 Customer Request (Gate 3 trigger)', '04 Gate 3 Capture Plan', '05 Compliance Matrix and Exceptions', '06 Proposal or Quote', '07 Gate 4 Record and Submission', '08 Purchase Order and Terms Review', '09 Correspondence'];
test('[Filing steps 2-4] Customer, division and request folders with the nine numbered folders, named exactly', async () => {
  const { files } = await build('defense');
  for (const f of FOLDERS) assert.ok(files.some((k) => k.endsWith(`/${f}/`)), f);
  assert.ok(files.some((k) => /^Acme Robotics Inc\/[^/]+\/RFQ-5521 Boreas D90 MX5 BLK 1 unit\/$/.test(k)), 'request folder named with the request number and title: ' + files.filter((k) => k.split('/').length === 4).join(', '));
});
test('[Filing step 6] The calculator and the quotation are in 06, renamed with the customer and request number', async () => {
  const { files } = await build('defense');
  assert.ok(files.some((k) => /06 Proposal or Quote\/AdNav_AcmeRoboticsInc_RFQ5521_Quote\.docx$/.test(k)));
  assert.ok(files.some((k) => /06 Proposal or Quote\/BACKGROUND_AdNav_AcmeRoboticsInc_RFQ5521_PriceCalc\.xlsx$/.test(k)), 'internal support file starts with BACKGROUND_ (worked example)');
});
test('[Filing step 5] Customer terms: the terms check request for Leah Hess and Alli Martin goes to sales@adnav.us and is filed in 05', async () => {
  const { files, review } = await build('exceptions');
  assert.ok(files.some((k) => /05 Compliance Matrix and Exceptions\/.*Terms_Check_Request\.eml$/.test(k)));
  assert.match(review, /Leah Hess and Alli Martin/);
});
test('[Filing step 6] Calculator yellow cells get the quote\'s answers', async () => {
  const q = quote({ deliveryTerm: 'DAP', paymentTerms: 'Net 45', lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 2, specialPrice: '80000', approver: 'Mike Cohen' }] });
  const c = calculatorInputs(q, evaluate(q)).qc;
  assert.equal(c.C4, 'Acme Robotics Inc.'); assert.equal(c.C5, 'Q-031122'); assert.equal(c.C9, 'Quotation (firm offer)');
  assert.equal(c.C12, 'DAP customer site (outside standard terms)'); assert.equal(c.C13, q.deliveryDoc, 'DAP: the customer document that requires it');
  assert.equal(c.C17, 'Net 45 (needs approval)'); assert.equal(c.C18, q.paymentApprover);
  assert.equal(c.B25, 'BOREAS-D90-MX5-BLK'); assert.equal(c.C25, 2); assert.equal(c.G25, 80000, 'v12: the special price is the final unit price'); assert.equal(c.H25, 'Mike Cohen'); assert.equal(c.L42, 42.5);
  // Every value goes in a v12 dropdown exactly as the workbook lists it.
  assert.ok(['FCA', 'CPT', 'FOBO', 'DAP', 'FOBD'].every((t) => /^(FCA Huntsville \(customer uses its own carrier\)|CPT customer destination \(we arrange freight\)|FOB Origin Huntsville \(customer contract requires it\)|FOB Destination \(outside standard terms\)|DAP customer site \(outside standard terms\))$/.test(calculatorInputs({ ...q, deliveryTerm: t }, evaluate({ ...q, deliveryTerm: t })).qc.C12)));
});
test('[Filing step 7] Template: no red text, no [placeholders], no "delete if not used" sections left', async () => {
  for (const n of ['defense', 'commercial', 'exceptions', 'estimate', 'prototype', 'term-FCA', 'term-FOBO', 'term-DAP', 'term-FOBD']) {
    const { out, text } = await build(n);
    assert.deepEqual(out.leftovers, [], n);
    assert.doesNotMatch(text, /\[[^\]]+\]|delete if not used|RED TEXT/i, n);
  }
});
test('[Filing step 9] The customer email goes out after approval: a quotation with the bank letter, an estimate without', async () => {
  const { out } = await build('defense');
  assert.match(out.emails[1].text, /Attachment A/); assert.equal(out.emails[1].to, 'jamie.lee@example.com');
  const e = await build('estimate');
  assert.doesNotMatch(e.out.emails[1].text, /Attachment A|bank/i);
});

// ---------------------------------------------------------------- Shipping and Packaging Guide
test('[Shipping guide] Every price-list item packs into a box from the guide, with weight and size', () => {
  // Licences, warranties, services and POC- (proof-of-concept, priced as a service) ship nothing; every physical item has a box.
  let physical = 0;
  for (const p of allParts()) {
    const pack = packOrder([{ part: p.part, qty: 1 }]);
    assert.deepEqual(pack.unknown, [], p.part);
    if (pack.boxes.length) physical++; else assert.match(p.part, /LIC|WARRANTY|SUPPORT|REPAIR|CERT-|^POC-/, `${p.part} ships no box`);
    for (const b of pack.boxes) assert.ok(b.weight > 0 && b.dimsCm && b.dimsCm.every((d) => d > 0), `${p.part} box ${b.box}`);
  }
  assert.ok(physical > 150, `${physical} physical items`);
});

test('[Shipping guide] Every quantity 1 to 30 of every item group packs exactly as the guide\'s Boxes by Qty table, and every kit as Kits and Systems', { skip: !process.env.QD_SOURCES && 'set QD_SOURCES' }, () => {
  const g = JSON.parse(fs.readFileSync(`${process.env.QD_SOURCES}/packaging-guide.json`, 'utf8'));
  const SAMPLE = { 'Small evaluation kits': 'MOTUS2-RUG-EK', 'Air Data Unit with cable': 'ADU2-10-UNIT-IK', 'Subsonus Tag Pack': 'SUBSONUS-TAG-PCK', 'Large evaluation kits': 'CERTUS-EVO-EK', 'Individual units': 'CERTUS-MINI-D' };
  const rows = g['Quantity Data'].slice(1); let n = 0;
  for (const [grp, , qty, sm, md, lg] of rows) {
    const part = SAMPLE[grp]; assert.ok(part, `group ${grp} has no sample part`);
    const b = Object.fromEntries(packOrder([{ part, qty }]).boxes.map((x) => [x.box, x.count]));
    assert.deepEqual([b.Small || 0, b.Medium || 0, b.Large || 0], [sm, md, lg], `${grp} x ${qty}`); n++;
  }
  assert.ok(n >= 150, `${n} rows`);
  // Certus Mini evaluation kits are "Small evaluation kits" in the guide.
  assert.deepEqual(packOrder([{ part: 'CERTUS-MINI-D-EK', qty: 2 }]).boxes.map((x) => [x.box, x.count]), [['Medium', 1]]);
  const KITS = { Hydrus: 'HYDRUS-300-02', 'Boreas Kit': 'BOREAS-D90-EK', 'Boreas Unit': 'BOREAS-D90-MX5-BLK', 'Subsonus Evaluation Kit': 'SUBSONUS-EK', 'Subsonus Surface Only Kit': 'SUBSONUS-SURFACE-KIT', 'Subsonus Tag Evaluation Kit': 'SUBSONUS-TAG-EK', 'GNSS Compass Evaluation Kit': 'GC2-EK-POE' };
  const head = g['Kits & Systems'][0];
  for (const r of g['Kits & Systems'].slice(1)) {
    const b = Object.fromEntries(packOrder([{ part: KITS[r[0]], qty: 1 }]).boxes.map((x) => [x.box, x.count]));
    for (let i = 1; i <= 6; i++) assert.equal(b[head[i]] || 0, r[i], `${r[0]} ${head[i]}`);
  }
  // Sean, 4 Dec 2026 (guide reworded the same day): only what comes with the kit goes inside its Compass Box;
  // extra Compass cables get their own box under the Large cables rule.
  assert.match(String(g['Kits & Systems'].find((r) => r[0] === 'GNSS Compass Evaluation Kit')[7]), /Extra Compass cables ordered on top of the kit do not: they get their own box under the Large cables rule/);
  assert.deepEqual(packOrder([{ part: 'GC2-EK-POE', qty: 1 }, { part: 'GC-POE-CABLE-20M', qty: 2 }]).boxes.map((x) => [x.box, x.count]), [['Compass Box', 1], ['Medium', 1]]);
  for (const r of g.Cables.slice(1)) {
    // Each group is checked with a part of every family it covers (Boreas cables added 4 Dec 2026).
    const samples = /^Small cables/.test(r[0]) ? ['CABLE-CM-UNT-3M'] : ['GC-POE-CABLE-20M', 'SS-10M-CABLE', ...(/Boreas cables/.test(r[1]) ? ['CABLE-BOREAS50-UNT-3M', 'CABLE-38999-19-32-BREAKOUT'] : [])];
    for (const part of samples) for (const qty of [r[2], r[3]]) {
      const b = Object.fromEntries(packOrder([{ part, qty }]).boxes.map((x) => [x.box, x.count]));
      assert.deepEqual([b.Small || 0, b.Medium || 0, b.Large || 0], [r[4], r[5], r[6]], `${r[0]} ${part} x ${qty}`);
    }
  }
  assert.ok(g.Cables.some((r) => r[0] === 'Large cables' && /Boreas cables/.test(r[1])), 'the guide names Boreas cables under Large cables');
  // Quantity Rules: one Large box per Boreas unit.
  const boreasRule = g['Quantity Rules'].find((r) => r[0] === 'Boreas Unit');
  assert.ok(boreasRule && /1 Large box per Boreas unit/.test(boreasRule.join(' ')), 'Boreas Unit rule in Quantity Rules');
  for (const n of [1, 2, 5, 10]) assert.deepEqual(packOrder([{ part: 'BOREAS-D90-MX5-BLK', qty: n }]).boxes.map((x) => [x.box, x.count]), [['Large', n]]);
  {
  }
  for (const r of g['Box Sizes'].slice(1)) {
    const box = packOrder([{ part: { Small: 'SUBSONUS-TAG-PCK', Medium: 'CM-EK-CASE', Large: 'BOREAS-D90-MX5-BLK', 'Compass Box': 'GC2-POE', 'Boreas Case': 'BOREAS-D90-EK', 'Hydrus Case': 'HYDRUS-300-02' }[r[0]], qty: 1 }]).boxes.find((x) => x.box === r[0]);
    assert.deepEqual([...box.dimsCm, box.weight], [r[1], r[2], r[3], r[4]], r[0]);
  }
});
test('[Shipping guide] Parts the guide does not name are listed for the salesperson, never packed silently', () => {
  const pk = packOrder([{ part: 'SUBSONUS-H', qty: 1 }, { part: 'CERTUS-MINI-D', qty: 1 }]);
  assert.deepEqual(pk.assumed.map((x) => x.part), ['SUBSONUS-H']);
  assert.ok(evaluate(quote({ lines: [{ part: 'SUBSONUS-H', qty: 1 }] })).questions.some((x) => /the shipping guide does not list it/.test(x.text)));
});

// ---------------------------------------------------------------- the source wording is still current
const SOURCE_TEXT = {
  policy: [
    'There is no discount at 100 units, at any other quantity or at any price.',
    'Any fee is inside the unit price. It is never shown as its own line and never mentioned to a customer.',
    'There is no duties and tariffs line on any quotation or budgetary estimate.',
    'Two delivery terms are standard: FCA Huntsville and CPT.',
    'Do not quote CPT when the customer uses its own carrier account.',
    'Sales or use tax goes on every quotation and budgetary estimate, as its own line, at the rate for the ship-to address.',
    'Do not ask the customer whether it is exempt.',
    'They are separate documents on separate templates, and the two are never mixed in one document.',
    'Never call it a quote: not in the file name, not in the email and not in the text.',
    'Sold as is, with no warranty, express or implied.',
    'Its number goes in the Reference field of the quotation or estimate as our internal control number.',
    'A budgetary estimate carries no bank letter.',
    'Never put Australian bank details on a US quote.',
    'the exceptions go inside the quotation as a numbered section, not in a separate letter',
    'prepayment is the default',
    'it applies only when Troy Spier or Mike Cohen direct it, at the rate they give',
    'Boreas 3 years; Certus, Motus, Compass and Chimera production units 1 year',
    'Defense tags: FIRES, UAS, CUAS, LAND, NGC2 and MARITIME.',
    'Gate 4 sign-off still happens, by Dominic Day, Carlos, Ted Evans or Mike Cohen',
    'No Controlled Unclassified Information goes into the Quote Desk',
  ],
  filing: [
    '01 Gate 1 Quad Chart', '03 Customer Request (Gate', '07 Gate 4 Record and', 'Start internal-only support files with “BACKGROUND_”',
    'Leah Hess and Alli Martin run a terms check', 'Fill in only the yellow cells', 'A quotation goes with the bank letter. A budgetary estimate does not.',
  ],
  bid: [
    'Keep one of the three governing terms paragraphs below and delete the other two',
    'Delivery basis. [Option A: FCA.]', 'Delivery basis. [Option E: FOB Destination. Outside the standard terms.]',
    'Accepted for and on behalf of',
  ],
  estimate: [
    'BUDGETARY ESTIMATE ONLY. This document is not a quotation and is not an offer.',
    '3. Basis of this estimate',
  ],
};
const SRC = process.env.QD_SOURCES;
test('[Sources] The wording these rules rest on is still in the current source documents', { skip: !SRC && 'set QD_SOURCES to a folder made by tests/verify/extract-sources.sh to check' }, () => {
  const norm = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
  for (const [doc, list] of Object.entries(SOURCE_TEXT)) {
    const txt = norm(fs.readFileSync(`${SRC}/${doc}.txt`, 'utf8'));
    for (const s of list) assert.ok(txt.includes(norm(s)), `${doc}: "${s}" is no longer in the document`);
  }
});
test('[Calculator v12] Part numbers come only from Calculator v12: an end-of-life part cannot be quoted', () => {
  for (const eol of ['BOREAS-A70-EK', 'BOREAS-A90-EK', 'BOREAS-D70-EK', 'BOREAS-D90-EK', 'BOREAS-D90']) {
    assert.equal(priceEntry(eol), null, eol);
    const ev = evaluate(quote({ lines: [{ part: eol, qty: 1 }] }));
    assert.ok(!ev.ready && ev.blockers.some((b) => /Not on the price list/.test(b.text)), eol);
  }
});
