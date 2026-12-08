// Builds the full package for many combinations of the quote options and checks
// every output for blanks, leftover template text, broken punctuation and
// statements that contradict the numbers. Each combination is a real quote a
// salesperson could make.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { env } from './env.mjs';
import { newQuote } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { evaluate } from '../web/core/rules.js';
import { money } from '../web/core/pricing.js';

const AM = { name: 'Alex Morgan', title: 'Account Executive', email: 'alex.morgan@example.com', phone: '256-555-0100', role: 'Account Executive' };
function base(over = {}) {
  const q = newQuote({});
  Object.assign(q, {
    docType: 'quotation',
    quoteDate: '2026-11-30', customer: 'Acme Robotics Inc.', accountManager: AM, preparedBy: AM.name,
    contact: { name: 'Jamie Lee', title: 'Buyer', email: 'jamie.lee@example.com', phone: '(512) 555-0101' },
    shipTo: { company: 'Acme Robotics Inc.', street: ['100 Congress Ave', 'Suite 400'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' },
    customerRef: 'RFQ-5521',
    lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '' }, { part: 'AN-CABLE-M12-ETHERNET', qty: 2, desc: 'Ethernet cable, M12' }],
    shipping: { status: 'confirmed', amount: 42.5, source: 'FedEx published rate' },
    tax: { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test', precision: 'address', shippingTaxable: true, parts: [] },
    // The answers a salesperson gives on screen.
    terms: 'standard', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true },
  });
  q.billTo = { ...q.shipTo };
  return Object.assign(q, over);
}
const BETH = (amount) => ({ status: 'confirmed', amount, source: 'Beth Barrett, with transit insurance', beth: true });
const SCEN = {
  'plain CPT, tax calculated': {},
  'FCA, no shipping line': { deliveryTerm: 'FCA' },
  'FOB Origin required by their order': { deliveryTerm: 'FOBO', deliveryDoc: 'Acme PO terms T-4, clause 6' },
  'DAP with Beth\'s freight figure': { deliveryTerm: 'DAP', deliveryDoc: 'Acme contract C-12, section 8', shipping: BETH(180) },
  'FOB Destination with Beth\'s freight figure': { deliveryTerm: 'FOBD', deliveryDoc: 'Acme PO 4471', shipping: BETH(195) },
  'Net 30 approved by Finance': { paymentTerms: 'Net 30', paymentApprover: 'Elizabeth Gomez' },
  'Net 30 already approved on their account': { paymentTerms: 'Net 30', paymentApprover: 'Already approved' },
  'Net 60 with cost of money directed by Troy': { paymentTerms: 'Net 60', paymentApprover: 'Troy Spier', costOfMoneyBy: 'Troy Spier', rates: { ...newQuote().rates, costOfMoneyRate: 0.08 } },
  'Net 60 without cost of money': { paymentTerms: 'Net 60', paymentApprover: 'Troy Spier' },
  'Prepay, tax exempt': { paymentTerms: 'Prepay', taxExempt: 'yes', tax: { status: 'exempt', note: 'Texas resale certificate on file' } },
  'tax unresolved: blocks the quote': { tax: { status: 'unresolved', note: 'no official source confirmed the full rate' } },
  'tax not collected in state': { tax: { status: 'not-collected', note: 'we do not collect in Texas' } },
  'tax typed in by hand': { tax: { status: 'confirmed', amount: '77.10', source: 'entered by hand' } },
  'Salesforce number present': { sfQuote: 'Q-031122' },
  'no customer reference, no Salesforce number': { customerRef: '' },
  'lead time on': { leadTimeOn: true, leadTimeText: '8 weeks after receipt of order' },
  'customer terms with exceptions': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }] },
  'customer terms, no exceptions yet': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B, 1 June 2026' },
  'agreed terms': { terms: 'agreed', agreedTerms: 'Master Supply Agreement MSA-2025-14', agreedTermsDate: '2025-06-01' },
  'prototype units': { prototype: true, prototypeProduct: 'Chimera Air Release 2', answered: { flowdownsOn: true, prototype: true } },
  'flowdowns in the request': { flowdowns: 'DFARS 252.204-7012 and 252.225-7048 flowed down from prime contract W15P7T-26-C-0001.' },
  'fee on every line': { feeOn: true, feeDefault: 5, feeSetBy: 'Carlos Aguirre' },
  'special price': { lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '', specialPrice: '3100', approver: 'Mike Cohen' }] },
  '120 units: same unit price as one': { lines: [{ part: 'CERTUS-MINI-A', qty: 120, desc: '' }, { part: 'AN-CABLE-M12-ETHERNET', qty: 120, desc: 'Ethernet cable, M12' }] },
  'over $1M needs President': { lines: [{ part: 'BOREAS-D90-MX5-BLK', qty: 30, desc: '' }] },
  'earlier price within 31 days': { lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '', specialPrice: 3000, approver: 'Mike Cohen', earlierDate: '2026-11-15' }, { part: 'AN-CABLE-M12-ETHERNET', qty: 2, desc: 'Ethernet cable, M12' }] },
  'special price asked for, not approved yet': { lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '', specialPrice: 3000, approver: 'Not yet', earlierDate: '2026-11-15' }] },
  'residential DAP to Florida': { deliveryTerm: 'DAP', deliveryDoc: 'Home Office PO 12', shipping: BETH(240), shipTo: { company: 'Home Office', street: ['12 Palm Ct'], city: 'Miami', state: 'FL', zip: '33131', country: 'United States', phone: '' }, tax: { status: 'calculated', rate: 0.07, jurisdiction: 'Miami-Dade', source: 'test', precision: 'address', floridaSurtax: 0.01, parts: [] } },
  'separate bill-to': { billTo: { company: 'Acme Robotics Accounts Payable', street: ['PO Box 9'], city: 'Dallas', state: 'TX', zip: '75201', country: 'United States', phone: '' } },
  'DPAS and program': { dpas: 'DO-A7', program: 'Project Falcon' },
  'no contact phone or title': { contact: { name: 'Jamie Lee', title: '', email: 'jamie.lee@example.com', phone: '' } },
  'Subsonus: no warranty sentence in the template': { lines: [{ part: 'SUBSONUS-H', qty: 1, desc: '' }] },
  'estimate, CPT': { docType: 'estimate' },
  'estimate, FCA with lead time': { docType: 'estimate', deliveryTerm: 'FCA', leadTimeOn: true, leadTimeText: '10 to 12 weeks after receipt of order' },
  'estimate with two extra quantities': { docType: 'estimate', extraQtys: [{ qty: 10, shipping: { status: 'confirmed', amount: 80 } }, { qty: 25, shipping: { status: 'confirmed', amount: 130 } }] },
  'estimate, tax exempt': { docType: 'estimate', taxExempt: 'yes', tax: { status: 'exempt', note: 'certificate on file' } },
};
// Each of these must stop the package: the Desk never sends them out.
const BLOCK = {
  'tax unresolved: blocks the quote': /Sales tax rate not found/,
  'no document type chosen': /Quotation \(a firm offer\) or budgetary estimate/,
  'Net 30 without a Finance approver': /prepayment is the default/,
  'DAP without the customer document': /used only when the customer's order or contract requires it/,
  'DAP without Beth\'s figure': /Beth Barrett's freight figure/,
  'services: full path': /send the customer's request to usasales@adnav\.us today/,
  'ship-to outside the US': /outside the United States/,
  'estimate asks for DAP': /assumes FCA Huntsville or CPT only/,
  'lead time on, nothing typed': /Lead time: type the weeks/,
};
const BLOCKED_OVER = {
  'no document type chosen': { docType: '' },
  'Net 30 without a Finance approver': { paymentTerms: 'Net 30' },
  'DAP without the customer document': { deliveryTerm: 'DAP', shipping: BETH(180) },
  'DAP without Beth\'s figure': { deliveryTerm: 'DAP', deliveryDoc: 'Acme contract C-12' },
  'services: full path': { nonCatalog: true, nonCatalogReason: 'engineering services' },
  'ship-to outside the US': { shipTo: { company: 'Acme UK', street: ['1 High St'], city: 'Leeds', state: '', zip: 'LS1 1AA', country: 'United Kingdom', phone: '' } },
  'estimate asks for DAP': { docType: 'estimate', deliveryTerm: 'DAP', deliveryDoc: 'x', shipping: BETH(100) },
  'lead time on, nothing typed': { leadTimeOn: true },
};
const BAD = [
  [/\bundefined\b|\bNaN\b|\bnull\b|\[object/, 'code value leaked'],
  [/\[[^\]]{2,}\]/, 'unfilled [placeholder]'],
  [/ ,|,,|(?<!\.)\.\.(?!\.)|, \.|\(\s*\)|:\s*\.$/m, 'broken punctuation'],
  [/\$-|\$\s*$/m, 'bad money'],
  [/2027-|20\d\d-\d\d-\d\d/, 'ISO date in customer text'],
  [/[Tt]o be (confirmed|completed|advised)|\bTBD\b|\bTBC\b/, 'placeholder wording left for the customer'],
];
const DEFENSE_WORDS = /DPAS|DFARS|\bFAR\b|[Ff]lowdown|252\.2|52\.2|prime contract|Government(?! Entity)/;
for (const [name, over] of Object.entries(BLOCKED_OVER)) {
  test(`blocked: ${name}`, () => {
    const ev = evaluate({ ...base(over), dealType: 'defense' });
    assert.ok(!ev.ready, 'must not be ready');
    assert.ok(ev.blockers.some((b) => BLOCK[name].test(b.text)), ev.blockers.map((b) => b.text).join(' | '));
  });
}
for (const dealType of ['defense', 'commercial']) for (const [name, over] of Object.entries(SCEN)) {
  test(`scenario (${dealType}): ${name}`, async () => {
    const q = { ...base(over), dealType };
    if (dealType === 'commercial') { q.flowdowns = ''; q.dpas = ''; }
    const ev = evaluate(q);
    // Sean, 30 Nov: an unconfirmed sales tax rate stops the quote; it never goes out with a guess or a vague line.
    if (BLOCK[name]) { assert.ok(!ev.ready); assert.ok(ev.blockers.some((b) => BLOCK[name].test(b.text))); return; }
    const out = await buildPackage(q, env);
    const c = out.ev.calc;
    const est = q.docType === 'estimate';
    if (process.env.DUMP) { const fs = await import('node:fs'); fs.writeFileSync(`${process.env.DUMP}/${dealType}_${name.replace(/[^a-z0-9]+/gi, '_')}.txt`, out.quoteText + '\n\n===== REVIEW EMAIL =====\n' + out.emails[0].text + '\n\n===== CUSTOMER EMAIL =====\n' + (out.emails[1]?.text || '') + '\n\n===== BLOCKERS/WARN =====\n' + JSON.stringify({ blockers: ev.blockers, path: ev.path, approvals: ev.approvals.map((a) => a.what + ' / ' + a.who), checks: ev.checks.map((a) => a.what + ' / ' + a.who) }, null, 1)); }
    assert.ok(ev.ready, `ready: ${ev.blockers.map((b) => b.text).join('; ')}`);
    assert.deepEqual(out.leftovers, [], 'no red template text left');
    if (dealType === 'commercial') { const m = DEFENSE_WORDS.exec(out.quoteText); assert.ok(!m, `defense wording in a commercial document: "${m && out.quoteText.slice(Math.max(0, m.index - 80), m.index + 60)}"`); }
    for (const [re, why] of BAD) { const m = re.exec(out.quoteText); assert.ok(!m, `${why} in document: "${m && out.quoteText.slice(Math.max(0, m.index - 60), m.index + 60)}"`); }
    for (const e of out.emails) for (const [re, why] of BAD.slice(0, 3)) { const m = re.exec(e.text); assert.ok(!m, `${why} in ${e.file}: "${m && e.text.slice(Math.max(0, m.index - 60), m.index + 60)}"`); }
    // The total on the document is the calculator total, and the review email shows the same.
    assert.ok(out.quoteText.includes(money(c.total)), `document shows total ${money(c.total)}`);
    assert.ok(out.emails[0].text.includes(money(c.total)), 'review email shows the same total');
    // Policy v2 section 4: duties are inside the unit price; there is never a duties line.
    assert.doesNotMatch(out.quoteText, /Duties and Tariffs \(USD\)|14\.3%/);
    assert.equal(c.duties, 0);
    // Consistency between numbers and words.
    if (q.deliveryTerm === 'FCA') assert.doesNotMatch(out.quoteText, /Shipping, /);
    else assert.ok(out.quoteText.includes(money(c.shippingQuoted)), 'shipping line amount');
    if (c.taxConfirmed !== null && c.taxConfirmed > 0) assert.ok(out.quoteText.includes(money(c.taxConfirmed)), 'tax amount shown');
    else assert.doesNotMatch(out.quoteText, /Sales or Use Tax, /);
    if (c.costOfMoney > 0) assert.ok(out.quoteText.includes(money(c.costOfMoney)), 'cost of money shown');
    assert.equal(c.costOfMoney > 0, !!q.costOfMoneyBy && !est, 'cost of money only when Troy Spier or Mike Cohen direct it');
    // Quotations carry the signature block; estimates never do.
    assert.equal(/Accepted for and on behalf of/.test(out.quoteText), false, 'signature block removed by default (Sean, 2 Dec)');
    assert.equal(/BUDGETARY ESTIMATE/.test(out.quoteText), est);
    assert.equal(/Lead time \||Estimated lead time \|/.test(out.quoteText), !!q.leadTimeOn, 'lead time row follows the toggle');
    if (q.leadTimeOn) assert.ok(out.quoteText.includes(q.leadTimeText));
    if (q.prototype && !est) assert.match(out.quoteText, /Chimera Air Release 2/);
    if (!est && q.terms === 'customer') assert.match(out.quoteText, /Acme Terms AT-9 Rev B/);
    if (!est && q.terms === 'agreed') assert.match(out.quoteText, /MSA-2025-14/);
    if (est) for (const x of q.extraQtys || []) assert.match(out.quoteText, new RegExp(`^1\\.\\d ${x.qty} units of each product$`, 'm'));
    assert.match(out.quoteText, new RegExp(AM.email.replace('.', '\\.')), 'sender contact on the document');
    // Destination terms: Beth's figure, and BD Operations and Beth review the term (Policy v2 section 5).
    if (['DAP', 'FOBD'].includes(q.deliveryTerm)) assert.match(out.emails[0].text, /Beth Barrett/);
    // An estimate never calls itself a quote to the customer.
    if (est) { assert.doesNotMatch(out.emails[1].text, /\bquot(e|ation)\b(?! on request)/i); assert.doesNotMatch(out.emails[1].text, /firm quotation(?! on request)/); }
    // ZIP has the folders and the document inside.
    const z = await JSZip.loadAsync(out.zipBytes);
    const names = Object.keys(z.files);
    assert.ok(names.some((n) => n.endsWith(out.names.quoteDocx)), 'Word document in the ZIP');
    assert.match(out.names.quoteDocx, est ? /_Estimate(_PENDING)?\.docx$/ : /_Quote(_PENDING)?\.docx$/);
    assert.equal(/Attachment A/.test(out.quoteText), !est, 'bank letter (Attachment A) with quotations only');
    assert.ok(names.some((n) => n.endsWith('START HERE.html')), 'filing instructions in the ZIP');
  });
}
