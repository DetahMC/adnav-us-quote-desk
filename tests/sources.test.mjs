// Every instruction in the source documents that the Quote Desk must follow,
// checked against what the Quote Desk actually produces (the Word quote text,
// the calculator inputs, the emails and the SharePoint folders).
//
// Each test names its source: [Policy §n] US Pricing and Bid Policy v1,
// [Filing step n] US Quote Filing Guide v1, [Template] US Bid Template v1,
// [Calculator] US Quote Price Calculator v1, [Shipping guide] Shipping and Packaging Guide.
//
// The source wording each rule rests on is in SOURCE_TEXT. When the source
// documents are available (QD_SOURCES=folder with policy.txt, filing.txt and
// bid.txt, made by tests/verify/extract-sources.sh), the last test checks the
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
    customerRef: 'RFQ-5521', sfQuote: 'Q-031122', lines: [{ part: 'BOREAS-D90', qty: 1, desc: '' }],
    shipping: { status: 'confirmed', amount: 42.5, source: 'FedEx account rate' }, tax: { status: 'unresolved', note: 'not looked up in this test' },
    terms: 'standard', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true, dutyFree: true },
  });
  q.billTo = { ...q.shipTo };
  return Object.assign(q, over);
}
const SCEN = {
  defense: {}, commercial: { dealType: 'commercial' },
  exceptions: { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }] },
  agreed: { terms: 'agreed', agreedTerms: 'Master Supply Agreement MSA-2025-14', agreedTermsDate: '2025-06-01' },
  budgetary: { budgetary: true, budgetaryText: '50 units in 2027 at about $80,000 each' },
  prototype: { prototype: true, prototypeProduct: 'Chimera Air Release 2', answered: { flowdownsOn: true, dutyFree: true, prototype: true } },
  'term-FCA': { deliveryTerm: 'FCA' }, 'term-CPT': { deliveryTerm: 'CPT' }, 'term-DAP': { deliveryTerm: 'DAP' },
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
test('[Policy §1-2] Starting price is the highest price on the price list, for every one of the price-list items', () => {
  const parts = allParts();
  assert.ok(parts.length >= 200, `price list has ${parts.length} items`);
  for (const p of parts) {
    const c = calculate(quote({ lines: [{ part: p.part, qty: 1 }] }));
    assert.equal(c.lines[0].unit, p.highest, p.part);
  }
});
test('[Policy §2] Volume price (former 20-unit price) at exactly 100 units or more, never at 99, never on accessories', () => {
  const p = allParts().find((x) => !isAccessory(x.part) && x.volume < x.highest);
  const at = (qty) => calculate(quote({ lines: [{ part: p.part, qty }] })).lines[0].unit;
  assert.equal(at(99), p.highest); assert.equal(at(100), p.volume); assert.equal(at(250), p.volume);
  for (const a of allParts().filter((x) => isAccessory(x.part) && x.volume < x.highest)) assert.equal(calculate(quote({ lines: [{ part: a.part, qty: 500 }] })).lines[0].unit, a.highest, `${a.part} accessory keeps full price`);
});
test('[Policy §3] A fee goes inside the unit price, before duties, and is never its own line', async () => {
  const { out, ev } = await build('fee', { feeOn: true, feeDefault: 5, feeSetBy: 'Carlos Aguirre' });
  const start = priceEntry('BOREAS-D90').highest;
  assert.equal(ev.calc.lines[0].unit, Math.round(start * 1.05 * 100) / 100);
  assert.equal(ev.calc.duties, Math.round(ev.calc.subtotal * ev.calc.dutyRate * 100) / 100);
  assert.doesNotMatch(out.quoteText, /\bfee\b/i, 'no fee wording on the quote');
});
test('[Policy §3, §11] A fee needs the name of who set it (Carlos or Ted)', () => {
  assert.ok(evaluate(quote({ feeOn: true, feeDefault: 5 })).blockers.some((b) => b.field === 'feeSetBy'));
});

// ---------------------------------------------------------------- Policy §4: duties
test('[Policy §4] Duties and tariffs at 14.3% of the equipment subtotal only, as their own line, under every delivery term', async () => {
  for (const term of ['FCA', 'CPT', 'DAP']) {
    const { ev, text } = await build('term-' + term, { deliveryTerm: term });
    assert.equal(ev.calc.dutyRate, 0.143);
    assert.equal(ev.calc.duties, Math.round(ev.calc.subtotal * 0.143 * 100) / 100, term);
    assert.match(text, /Duties and Tariffs \(14\.3% of Equipment Subtotal; not applied to tax or shipping\)/, term);
  }
});
test('[Policy §4, calculator C54] Defense quotes offer the DFARS 252.225-7013 duty-free route; with it flowed down the duties row reads the calculator wording', async () => {
  const offer = await build('defense');
  assert.match(offer.text, /Duty-free entry under DFARS 252\.225-7013: the duties and tariffs shown above can be eliminated/);
  const df = await build('dutyfree', { dutyFree: true, flowdownsOn: true, flowdowns: 'Flowdowns noted: DFARS 252.225-7013.' });
  assert.equal(df.ev.calc.duties, 0);
  assert.match(df.text, /Duties and Tariffs \(14\.3%[^|]*\| Not charged: duty-free entry under DFARS 252\.225-7013/);
});
test('[Policy §4, Sean 30 Nov] Commercial quotes carry no DFARS, FAR, DPAS or flowdown wording', async () => {
  const { text } = await build('commercial', { dealType: 'commercial' });
  assert.doesNotMatch(text, /DPAS|DFARS|\bFAR\b|[Ff]lowdown|252\.2|52\.2|prime contract|Government(?! Entity)/);
});
test('[Policy §4] Chimera Air tariff code still open: flagged for the review, never silently decided', () => {
  const part = allParts().find((p) => /^CHIMERA-AIR/.test(p.part));
  if (!part) return;
  assert.ok(evaluate(quote({ lines: [{ part: part.part, qty: 1 }] })).info.some((i) => /Chimera Air tariff code is still open/.test(i)));
});

// ---------------------------------------------------------------- Policy §5: delivery
test('[Policy §5] FCA Huntsville: no shipping line; CPT and DAP: shipping line; the template paragraph matches the term', async () => {
  const f = await build('term-FCA', { deliveryTerm: 'FCA' }); const c = await build('term-CPT', { deliveryTerm: 'CPT' }); const d = await build('term-DAP', { deliveryTerm: 'DAP' });
  assert.equal(f.ev.calc.shippingQuoted, 0); assert.doesNotMatch(f.text, /^Shipping,/m);
  assert.match(f.text, /Delivery basis\. FCA \(Free Carrier, Incoterms 2020\)/);
  assert.match(c.text, /^Shipping, CPT/m); assert.match(c.text, /Risk of loss passes to the customer when the items are handed to the first carrier in Huntsville/);
  assert.match(d.text, /^Shipping, DAP/m); assert.match(d.text, /insures the items in transit/);
  for (const x of [f, c, d]) assert.equal((x.text.match(/^Delivery basis\./gm) || []).length, 1, 'exactly one delivery paragraph');
});
test('[Policy §5] The delivery term is never assumed: it comes from Salesforce or the salesperson picks it', () => {
  assert.equal(newQuote().deliveryTerm, '');
  assert.ok(evaluate(quote({ deliveryTerm: '' })).blockers.some((b) => b.field === 'deliveryTerm'));
});
test('[Policy §5, §12.7] No old "non-inclusive of tariffs and duties" wording and no Broker Select Option', async () => {
  for (const n of ['defense', 'commercial']) { const { text } = await build(n, n === 'commercial' ? { dealType: 'commercial' } : {}); assert.doesNotMatch(text, /non-inclusive|Broker Select|\bBSO\b/i); }
});

// ---------------------------------------------------------------- Policy §6: tax
test('[Policy §6] Without a confirmed amount the quote carries the interim tax wording, word for word', async () => {
  const { text } = await build('defense');
  assert.match(flat(text), /prices exclude any applicable state or local sales or use tax\. Tax will be added at invoice where it applies unless the customer provides a valid exemption certificate\./i);
});
test('[Policy §6] A confirmed tax amount is its own line on the Word quote', async () => {
  const { text, ev } = await build('tax', { tax: { status: 'confirmed', amount: '77.10', source: 'entered by hand' } });
  assert.equal(ev.calc.taxConfirmed, 77.1); assert.match(text, /Sales (and|or) [Uu]se [Tt]ax.*\$77\.10/);
});
test('[Policy §6, Sean 30 Nov] Sales tax is on by default; exempt only when the customer tells us', () => {
  assert.equal(newQuote().taxExempt, 'no');
  const t = { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test', parts: [] };
  assert.ok(calculate(quote({ tax: t })).taxConfirmed > 0);
  assert.ok(!evaluate(quote({ taxExempt: 'no' })).blockers.some((b) => b.field === 'taxExempt'));
});
test('[Policy §6] Exempt customers: the exemption is asked, never assumed, and the certificate goes in SharePoint', async () => {
  const { out } = await build('exempt', { taxExempt: 'yes', tax: { status: 'exempt', note: 'Texas resale certificate' } });
  assert.match(JSON.stringify(out.filing), /exemption certificate/i);
});

// ---------------------------------------------------------------- Policy §7: validity, budgetary, opening paragraph
test('[Policy §7, §12.9] Real Issued and Valid Until dates, 30 days', async () => {
  const { text } = await build('defense');
  assert.match(text, /Issued: \| 30 November 2026/); assert.match(text, /Valid Until: \| 30 December 2026 \(30 days/);
});
test('[Policy §7] Longer validity than 30 days needs Finance approval', () => {
  assert.ok(evaluate(quote({ rates: { ...newQuote().rates, validityDays: 60 } })).checks.some((a) => a.who === 'Finance'));
});
test('[Policy §7] Every quote uses the standard opening paragraph of the US Bid Template', async () => {
  const { text } = await build('defense');
  assert.match(flat(text), /Advanced Navigation Corp\., our United States company in Huntsville, Alabama, is a wholly owned subsidiary of Advanced Navigation Pty Ltd\. It now supplies and supports Advanced Navigation products for United States customers, and this quotation is issued by it\. Please note the Huntsville address and Commercial and Government Entity code above, which will also appear on our invoices\. The unit prices in this quotation are taken from our current price list\. Import duties and tariffs are shown as a separate line and are paid by/);
});
test('[Policy §7, §12.10] Budgetary pricing is labeled planning only, not an offer', async () => {
  const { text } = await build('budgetary', { budgetary: true, budgetaryText: '50 units in 2027 at about $80,000 each' });
  assert.match(text, /BUDGETARY PRICING FOR PLANNING PURPOSES ONLY\. This section is not an offer, and an award cannot be made from it\./);
});
test('Budgetary section 1.2 is off by default (Sean, 1 Dec 2026)', async () => {
  const { text } = await build('defense');
  assert.doesNotMatch(text, /1\.2 Budgetary quantity pricing/);
  assert.doesNotMatch(text, /BUDGETARY PRICING FOR PLANNING PURPOSES ONLY/);
});
test('Budgetary section 1.2 turned on with no planning prices keeps the template wording only', async () => {
  const { text } = await build('defense-budgetary', { budgetary: true });
  assert.match(text, /1\.2 Budgetary quantity pricing/);
  assert.match(text, /BUDGETARY PRICING FOR PLANNING PURPOSES ONLY\. This section is not an offer, and an award cannot be made from it\./);
  assert.doesNotMatch(text, /Budgetary quantities and prices\. Volume pricing applies/);
});
test('[Policy §7, §11] An earlier price older than a month needs the named approvers', () => {
  const ev = evaluate(quote({ earlierPrice: true, earlierPriceDate: '2026-04-01' }));
  assert.ok(ev.checks.some((a) => /Mike Cohen/.test(a.who) && /earlier price/i.test(a.what)));
});

// ---------------------------------------------------------------- Policy §8: prototypes
test('[Policy §8, §12.10] Prototype units: as-is, no warranty, liability capped, no volume price, makes it a full bid', async () => {
  const { text, ev } = await build('prototype');
  assert.match(text, /Special terms for prototype units/);
  assert.match(flat(text), /as.is/i); assert.match(flat(text), /no warranty/i); assert.match(flat(text), /liability .*limited to the price paid/i);
  assert.doesNotMatch(text, /insurance requirement/i);
  assert.equal(ev.path, 'full');
  for (const p of allParts().filter((x) => /^POC-/.test(x.part))) assert.equal(calculate(quote({ lines: [{ part: p.part, qty: 150 }] })).lines[0].unit, p.highest, `${p.part}: no volume price on prototype units`);
});

// ---------------------------------------------------------------- Policy §9-10: quote rules and terms
test('[Policy §9, §12.1] Quoting entity, CAGE 8SY24 and the Huntsville address on every quote', async () => {
  for (const n of ['defense', 'commercial']) {
    const { text } = await build(n, n === 'commercial' ? { dealType: 'commercial' } : {});
    assert.match(text, /^Advanced Navigation Corp\.\n301 James Record Road SW, Suite 250, Huntsville, Alabama 35824/);
    assert.match(text, /CAGE code 8SY24/);
  }
});
test('[Policy §9, §12.2] The Salesforce quote number is in the Reference field', async () => {
  assert.match((await build('defense')).text, /Reference: \| [^\n]*Q-031122/);
});
test('[Policy §9, §12.3] The bank letter is Attachment A; no Australian bank details', async () => {
  const { text } = await build('defense');
  assert.match(text, /Attachment A - AdNav Acme Robotics Inc Q-031122 Bank Letter JPMorgan/);
  assert.doesNotMatch(text, /\bBSB\b|\bABN\b|Australia and New Zealand Banking|Commonwealth Bank|Westpac|\bNAB\b/);
});
test('[Policy §9] US dollars; no internal approval language; never "Classified"; no AdNav signature block', async () => {
  const { text } = await build('defense');
  assert.match(text, /Currency: \| United States Dollars \(USD\)/);
  assert.doesNotMatch(text, /credit approv|BD Operations|Gate 4|approved by|Classified/i);
  assert.doesNotMatch(text, /Accepted for and on behalf of/);
});
test('[Policy §9] Signature block only when their document asks for one', async () => {
  const { text } = await build('signature', { acceptanceBlock: true, answered: { flowdownsOn: true, dutyFree: true, acceptanceBlock: true } });
  assert.match(text, /Accepted for and on behalf of Acme Robotics Inc\./);
  assert.doesNotMatch(text, /For and on behalf of Advanced Navigation/i);
});
test('[Policy §9] Exceptions to customer terms go inside the quote as a numbered section', async () => {
  const { text } = await build('exceptions');
  assert.match(text, /^4\. Exceptions to customer terms/m); assert.match(text, /12\.3 Liability/);
});
test('[Policy §10, §12.9] Payment: Net 30 standard; longer than Net 45 needs a named approver', async () => {
  assert.match((await build('defense')).text, /Payment terms\. Net 30 days from invoice\./);
  assert.ok(evaluate(quote({ paymentTerms: 'Net 60' })).blockers.some((b) => b.field === 'paymentApprover'));
  assert.ok(!evaluate(quote({ paymentTerms: 'Net 45' })).blockers.some((b) => b.field === 'paymentApprover'));
});
test('[Policy §10, §12.9] Warranty stated by product, only for the products quoted', async () => {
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
test('[Policy §10] Defense quotes state the Commercial Item Determination; commercial quotes leave the FAR statement out', async () => {
  assert.match((await build('defense')).text, /Commercial Item Determination/);
  assert.doesNotMatch((await build('commercial', { dealType: 'commercial' })).text, /Commercial Item Determination|FAR 2\.101/);
});

// ---------------------------------------------------------------- Policy §9, §11, §12.12: review and approvals
test('[Policy §9, §12.12] The review request goes to BD Operations (usasales@adnav.us, Sean 30 Nov 2026) with every item the policy lists', async () => {
  const { review, out } = await build('defense');
  assert.equal(out.emails[0].to, 'usasales@adnav.us');
  for (const [what, re] of [
    ['customer, division and contact', /customer: Acme Robotics Inc\.[^\n]*Contact: Jamie Lee/],
    ['Salesforce quote number', /Salesforce quote Q-031122/],
    ['what they asked for and when', /2\. Request: [^\n]*Answer needed by/],
    ['their documents, terms, flowdowns', /3\. Customer documents: [^\n]*(no customer terms|their terms)[^\n]*flowdowns/],
    ['parts, quantities, ship-to and delivery term', /4\. Items:\n\s+BOREAS-D90 x 1[\s\S]*Ship to: [^\n]*Delivery: CPT/],
    ['calculator, draft quote and SharePoint link', /5\. Files: draft quote and price calculator attached\. SharePoint folder: /],
    ['earlier or negotiated price', /6\. Earlier or negotiated price: /],
    ['anything unusual', /7\. Anything unusual: /],
    ['deal type and the request wording', /Deal type: Defense, chosen by Alex Morgan\./],
  ]) assert.match(review, re, what);
});
test('[Policy §11] Every approval in the table is asked for when it applies', () => {
  const who = (over) => { const ev = evaluate(quote(over)); return [...ev.approvals, ...ev.checks].map((a) => `${a.what} | ${a.who}`).join('\n'); };
  // One approval gate on the site (Sean, 30 Nov 2026): BD Operations; the rest is what BD Operations gets or confirms.
  assert.equal(evaluate(quote({})).approvals.length, 1);
  assert.match(who({}), /BD Operations approval before the quote goes to the customer \| BD Operations \(usasales@adnav\.us\)/);
  assert.match(who({ lines: [{ part: 'BOREAS-D90', qty: 1, specialPrice: '80000', approver: 'Mike Cohen' }] }), /Special price/);
  assert.match(who({ paymentTerms: 'Net 60', paymentApprover: 'Troy Spier' }), /Payment terms of Net 60/);
  assert.match(who({ prototype: true, prototypeProduct: 'X' }), /Prototype unit price \| Australia/);
  assert.match(who({ terms: 'customer', exceptions: [{ clause: '1', change: 'x', reason: 'y', legal: true }] }), /Exceptions with legal effect \| US counsel \(Chris Lockwood\)/);
  assert.match(who({ lines: [{ part: 'BOREAS-D90', qty: 12 }] }), /US\$1 million[^\n]*\| US President/);
});
test('[Policy §11, §12.4] A special price below the starting price needs a named approver', () => {
  const ev = evaluate(quote({ lines: [{ part: 'BOREAS-D90', qty: 1, specialPrice: '80000' }] }));
  assert.ok(ev.blockers.some((b) => /Special price: needs approval/.test(b.text)));
});

// ---------------------------------------------------------------- Policy §15-16: gates and paths
test('[Policy §16] Quick-turn path: Gate 4 by Dominic Day, Carlos, Ted Evans or Mike Cohen', () => {
  const ev = evaluate(quote());
  assert.equal(ev.path, 'quick'); assert.deepEqual(GATE4_QUICK, ['Dominic Day', 'Carlos Aguirre', 'Ted Evans', 'Mike Cohen']);
});
test('[Policy §16] Full path for customer terms, flowdowns, prototypes, services and non-routine work, never for size alone', () => {
  for (const over of [{ terms: 'customer' }, { flowdownsOn: true, flowdowns: 'DFARS 252.204-7012' }, { prototype: true, prototypeProduct: 'X' }, { nonCatalog: true, nonCatalogReason: 'formal RFP' }]) assert.equal(evaluate(quote(over)).path, 'full', JSON.stringify(over));
  assert.equal(evaluate(quote({ lines: [{ part: 'BOREAS-D90', qty: 30 }] })).path, 'quick', 'size alone is not a reason');
});
test('[Policy §15] Full bids get the opportunity overview in 04 and the compliance matrix in 05', async () => {
  const { files } = await build('exceptions');
  assert.ok(files.some((f) => /04 Gate 3 Capture Plan\/.+/.test(f)), '04 overview');
  assert.ok(files.some((f) => /05 Compliance Matrix and Exceptions\/.+/.test(f)), '05 matrix');
});
test('[Policy §15] Defense or commercial is the salesperson\'s choice; defense contract wording blocks Commercial', () => {
  assert.equal(newQuote().dealType, '');
  assert.ok(evaluate(quote({ dealType: '' })).blockers.some((b) => b.field === 'dealType'));
  assert.ok(evaluate(quote({ dealType: 'commercial', dpas: 'DO-A7' })).blockers.some((b) => b.field === 'dealType' && /defense contract wording/.test(b.text)));
});

// ---------------------------------------------------------------- Filing Guide
const FOLDERS = ['01 Gate 1 Quad Chart', '02 Gate 2 Screening and Pwin', '03 Customer Request (Gate 3 trigger)', '04 Gate 3 Capture Plan', '05 Compliance Matrix and Exceptions', '06 Proposal or Quote', '07 Gate 4 Record and Submission', '08 Purchase Order and Terms Review', '09 Correspondence'];
test('[Filing steps 2-4] Customer, division and request folders with the nine numbered folders, named exactly', async () => {
  const { files } = await build('defense');
  for (const f of FOLDERS) assert.ok(files.some((k) => k.endsWith(`/${f}/`)), f);
  assert.ok(files.some((k) => /^SharePoint\/Acme Robotics Inc\/[^/]+\/RFQ-5521 Boreas D90 1 unit\/$/.test(k)), 'request folder named with the request number and title: ' + files.filter((k) => k.split('/').length === 5).join(', '));
});
test('[Filing step 6] The calculator and the quote are in 06, renamed with the customer and request number', async () => {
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
  const q = quote({ deliveryTerm: 'DAP', paymentTerms: 'Net 45', lines: [{ part: 'BOREAS-D90', qty: 2, specialPrice: '80000', approver: 'Mike Cohen' }] });
  const c = calculatorInputs(q, evaluate(q)).qc;
  assert.equal(c.C4, 'Acme Robotics Inc.'); assert.equal(c.C5, 'Q-031122'); assert.match(String(c.C11), /DAP/); assert.equal(c.C12, 'No');
  assert.equal(c.B21, 'BOREAS-D90'); assert.equal(c.C21, 2); assert.equal(c.G21, 80000); assert.equal(c.H21, 'Mike Cohen'); assert.equal(c.K40, 42.5);
});
test('[Filing step 7] Template: no red text, no [placeholders], no "delete if not used" sections left', async () => {
  for (const n of ['defense', 'commercial', 'exceptions', 'budgetary', 'prototype', 'term-FCA', 'term-DAP']) {
    const { out, text } = await build(n);
    assert.deepEqual(out.leftovers, [], n);
    assert.doesNotMatch(text, /\[[^\]]+\]|delete if not used|RED TEXT/i, n);
  }
});
test('[Filing step 8] The customer email goes out with the bank letter after approval', async () => {
  const { out } = await build('defense');
  assert.match(out.emails[1].text, /Attachment A/); assert.equal(out.emails[1].to, 'jamie.lee@example.com');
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
  const rows = g['Boxes by Qty (Data)'].slice(1); let n = 0;
  for (const [grp, , qty, sm, md, lg] of rows) {
    const part = SAMPLE[grp]; assert.ok(part, `group ${grp} has no sample part`);
    const b = Object.fromEntries(packOrder([{ part, qty }]).boxes.map((x) => [x.box, x.count]));
    assert.deepEqual([b.Small || 0, b.Medium || 0, b.Large || 0], [sm, md, lg], `${grp} x ${qty}`); n++;
  }
  assert.ok(n >= 150, `${n} rows`);
  // Certus Mini evaluation kits are "Small evaluation kits" in the guide.
  assert.deepEqual(packOrder([{ part: 'CERTUS-MINI-D-EK', qty: 2 }]).boxes.map((x) => [x.box, x.count]), [['Medium', 1]]);
  const KITS = { Hydrus: 'HYDRUS-300-02', 'Boreas Kit': 'BOREAS-D90-EK', 'Boreas Unit': 'BOREAS-D90', 'Subsonus Evaluation Kit': 'SUBSONUS-EK', 'Subsonus Surface Only Kit': 'SUBSONUS-SURFACE-KIT', 'Subsonus Tag Evaluation Kit': 'SUBSONUS-TAG-EK', 'GNSS Compass Evaluation Kit': 'GC2-EK-POE' };
  const head = g['Kits & Systems'][0];
  for (const r of g['Kits & Systems'].slice(1)) {
    const b = Object.fromEntries(packOrder([{ part: KITS[r[0]], qty: 1 }]).boxes.map((x) => [x.box, x.count]));
    for (let i = 1; i <= 6; i++) assert.equal(b[head[i]] || 0, r[i], `${r[0]} ${head[i]}`);
  }
  for (const r of g.Accessories.slice(1)) {
    const part = /^Small cables/.test(r[0]) ? 'CABLE-CM-UNT-3M' : 'GC-POE-CABLE-20M';
    for (const qty of [r[2], r[3]]) {
      const b = Object.fromEntries(packOrder([{ part, qty }]).boxes.map((x) => [x.box, x.count]));
      assert.deepEqual([b.Small || 0, b.Medium || 0, b.Large || 0], [r[4], r[5], r[6]], `${r[0]} x ${qty}`);
    }
  }
  for (const r of g['Box Sizes'].slice(1)) {
    const box = packOrder([{ part: { Small: 'SUBSONUS-TAG-PCK', Medium: 'CM-EK-CASE', Large: 'BOREAS-D90', 'Compass Box': 'GC2-POE', 'Boreas Case': 'BOREAS-D90-EK', 'Hydrus Case': 'HYDRUS-300-02' }[r[0]], qty: 1 }]).boxes.find((x) => x.box === r[0]);
    assert.deepEqual([...box.dimsCm, box.weight], [r[1], r[2], r[3], r[4]], r[0]);
  }
});
test('[Shipping guide] Parts the guide does not name are listed for the salesperson, never packed silently', () => {
  const pk = packOrder([{ part: 'SUBSONUS-H', qty: 1 }, { part: 'CERTUS-MINI-D', qty: 1 }]);
  assert.deepEqual(pk.assumed.map((x) => x.part), ['SUBSONUS-H']);
  assert.ok(evaluate(quote({ lines: [{ part: 'SUBSONUS-H', qty: 1 }] })).questions.some((x) => /not in the shipping guide/.test(x.text)));
});

// ---------------------------------------------------------------- the source wording is still current
const SOURCE_TEXT = {
  policy: [
    'the highest per-unit price for the item on the FY27 September price list',
    'at 100 units or more of the same item on one purchase order, the unit price is the price a 20-unit order used to get',
    'It goes into the unit price before duties and is never shown as its own line',
    '14.3 percent',
    'every quote offers the DFARS 252.225-7013 route',
    'Do not quote CPT or DAP when the customer uses its own carrier account',
    'Prices exclude any applicable state or local sales or use tax. Tax will be added at invoice where it applies unless the customer provides a valid exemption certificate.',
    'Validity: 30 days from the date the quote is sent',
    'Budgetary pricing for planning only. Not an offer.',
    'Sold as is, with no warranty, express or implied.',
    'Put its number in the Reference field of the Word quote',
    'Never put Australian bank details on a US quote.',
    'no Advanced Navigation signature block unless the customer’s document requires one',
    'the exceptions go inside the quote as a numbered section, not in a separate letter',
    'Net 30 days from invoice is preferred',
    'Boreas 3 years; Certus, Motus, Compass and Chimera production units 1 year',
    'Defense tags: FIRES, UAS, CUAS, LAND, NGC2 and MARITIME.',
    'Gate 4 sign-off still happens, by Dominic Day, Carlos, Ted Evans or Mike Cohen',
  ],
  filing: [
    '01 Gate 1 Quad Chart', '03 Customer Request (Gate', '07 Gate 4 Record and', 'Start internal-only support files with “BACKGROUND_”',
    'Leah Hess and Alli Martin run a terms check', 'Fill in only the yellow cells', 'Save the final quote as a PDF and send it with the bank letter',
  ],
  bid: [
    'BUDGETARY PRICING FOR PLANNING PURPOSES ONLY. This section is not an offer, and an award cannot be made from it.',
    'Keep one of the three governing terms paragraphs below and delete the other two',
    'Delivery basis. [Option A: FCA.]', '5. Special terms for prototype units [delete if not used]',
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
