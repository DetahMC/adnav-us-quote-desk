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
    quoteDate: '2026-11-30', customer: 'Acme Robotics Inc.', accountManager: AM, preparedBy: AM.name,
    contact: { name: 'Jamie Lee', title: 'Buyer', email: 'jamie.lee@example.com', phone: '(512) 555-0101' },
    shipTo: { company: 'Acme Robotics Inc.', street: ['100 Congress Ave', 'Suite 400'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' },
    customerRef: 'RFQ-5521', leadTime: '8 weeks after receipt of order',
    lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '' }, { part: 'AN-CABLE-M12-ETHERNET', qty: 2, desc: 'Ethernet cable, M12' }],
    shipping: { status: 'confirmed', amount: 42.5, source: 'FedEx account rate' },
    tax: { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test', precision: 'address', shippingTaxable: true, parts: [] },
    // The answers a salesperson gives on screen.
    terms: 'standard', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true, dutyFree: true },
  });
  q.billTo = { ...q.shipTo };
  return Object.assign(q, over);
}
const SCEN = {
  'plain CPT, tax calculated': {},
  'FCA, no shipping line': { deliveryTerm: 'FCA' },
  'DAP, Net 60 with cost of money': { deliveryTerm: 'DAP', paymentTerms: 'Net 60', paymentApprover: 'Troy Spier', rates: { ...newQuote().rates, costOfMoneyRate: 0.08 } },
  'Prepay, tax exempt': { paymentTerms: 'Prepay', taxExempt: 'yes', tax: { status: 'exempt', note: 'Texas resale certificate on file' } },
  'tax unresolved: blocks the quote': { tax: { status: 'unresolved', note: 'no official source confirmed the full rate' } },
  'tax not collected in state': { tax: { status: 'not-collected', note: 'we do not collect in Texas' } },
  'tax typed in by hand': { tax: { status: 'confirmed', amount: '77.10', source: 'entered by hand' } },
  'Salesforce number present': { sfQuote: 'Q-031122' },
  'no customer reference, no Salesforce number': { customerRef: '' },
  'duty-free DFARS': { dutyFree: true, flowdowns: 'Flowdowns noted: DFARS 252.225-7013.' },
  'customer terms with exceptions': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }] },
  'customer terms, no exceptions yet': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B, 1 June 2026' },
  'agreed terms': { terms: 'agreed', agreedTerms: 'Master Supply Agreement MSA-2025-14', agreedTermsDate: '2025-06-01' },
  'prototype full bid': { prototype: true, prototypeProduct: 'Chimera Air Release 2', nonCatalog: true, nonCatalogReason: 'Prototype units' },
  'budgetary prices': { budgetary: true, budgetaryText: '50 units in 2027 at about $8,000 each' },
  'acceptance block': { acceptanceBlock: true },
  'fee on every line': { feeOn: true, feeDefault: 5, feeSetBy: 'Carlos Aguirre' },
  'special price': { lines: [{ part: 'CERTUS-MINI-D', qty: 2, desc: '', specialPrice: '2100', approver: 'Mike Cohen' }] },
  '100+ units volume price with accessory': { lines: [{ part: 'CERTUS-MINI-A', qty: 120, desc: '' }, { part: 'AN-CABLE-M12-ETHERNET', qty: 120, desc: 'Ethernet cable, M12' }] },
  'over $1M needs President': { lines: [{ part: 'BOREAS-D90', qty: 30, desc: '' }] },
  'earlier price within 31 days': { earlierPrice: true, earlierPriceDate: '2026-11-15' },
  'residential DAP to Florida': { deliveryTerm: 'DAP', shipTo: { company: 'Home Office', street: ['12 Palm Ct'], city: 'Miami', state: 'FL', zip: '33131', country: 'United States', phone: '' }, tax: { status: 'calculated', rate: 0.07, jurisdiction: 'Miami-Dade', source: 'test', precision: 'address', floridaSurtax: 0.01, parts: [] } },
  'separate bill-to': { billTo: { company: 'Acme Robotics Accounts Payable', street: ['PO Box 9'], city: 'Dallas', state: 'TX', zip: '75201', country: 'United States', phone: '' } },
  'DPAS and program': { dpas: 'DO-A7', program: 'Project Falcon' },
  'no contact phone or title': { contact: { name: 'Jamie Lee', title: '', email: 'jamie.lee@example.com', phone: '' } },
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
for (const dealType of ['defense', 'commercial']) for (const [name, over] of Object.entries(SCEN)) {
  test(`scenario (${dealType}): ${name}`, async () => {
    const q = { ...base(over), dealType };
    if (dealType === 'commercial') { q.dutyFree = false; q.flowdowns = ''; q.dpas = ''; }
    const ev = evaluate(q);
    // Sean, 30 Nov: an unconfirmed sales tax rate stops the quote; it never goes out with a guess or a vague line.
    if (name.startsWith('tax unresolved')) { assert.ok(!ev.ready); assert.ok(ev.blockers.some((b) => b.field === 'tax' && /not confirmed/.test(b.text))); return; }
    const out = await buildPackage(q, env);
    const c = out.ev.calc;
    if (process.env.DUMP) { const fs = await import('node:fs'); fs.writeFileSync(`${process.env.DUMP}/${dealType}_${name.replace(/[^a-z0-9]+/gi, '_')}.txt`, out.quoteText + '\n\n===== REVIEW EMAIL =====\n' + out.emails[0].text + '\n\n===== CUSTOMER EMAIL =====\n' + (out.emails[1]?.text || '') + '\n\n===== BLOCKERS/WARN =====\n' + JSON.stringify({ blockers: ev.blockers, path: ev.path, approvals: ev.approvals.map((a) => a.what + ' / ' + a.who) }, null, 1)); }
    assert.deepEqual(out.leftovers, [], 'no red template text left');
    if (dealType === 'commercial') { const m = DEFENSE_WORDS.exec(out.quoteText); assert.ok(!m, `defense wording in a commercial quote: "${m && out.quoteText.slice(Math.max(0, m.index - 80), m.index + 60)}"`); }
    for (const [re, why] of BAD) { const m = re.exec(out.quoteText); assert.ok(!m, `${why} in quote: "${m && out.quoteText.slice(Math.max(0, m.index - 60), m.index + 60)}"`); }
    for (const e of out.emails) for (const [re, why] of BAD.slice(0, 3)) { const m = re.exec(e.text); assert.ok(!m, `${why} in ${e.file}: "${m && e.text.slice(Math.max(0, m.index - 60), m.index + 60)}"`); }
    // The total on the quote is the calculator total.
    assert.ok(out.quoteText.includes(money(c.total)), `quote shows total ${money(c.total)}`);
    assert.ok(out.emails[0].text.includes(money(c.total)), 'review email shows the same total');
    // Consistency between numbers and words.
    if (q.deliveryTerm === 'FCA') assert.doesNotMatch(out.quoteText, /Shipping, /);
    else assert.ok(out.quoteText.includes(money(c.shippingQuoted)), 'shipping line amount');
    if (q.dutyFree) assert.doesNotMatch(out.quoteText, /charged on the Duties and Tariffs line|Duties and Tariffs \(USD\)/);
    else assert.ok(out.quoteText.includes(money(c.duties)), 'duties amount');
    if (c.taxConfirmed !== null && c.taxConfirmed > 0) assert.ok(out.quoteText.includes(money(c.taxConfirmed)), 'tax amount shown');
    else { assert.doesNotMatch(out.quoteText, /Sales or Use Tax \(USD\)/); assert.doesNotMatch(out.quoteText, /Any sales or use tax is shown as a separate line/); }
    if (c.costOfMoney > 0) assert.ok(out.quoteText.includes(money(c.costOfMoney)), 'cost of money shown');
    if (q.acceptanceBlock) assert.match(out.quoteText, /Accepted for and on behalf of/); else assert.doesNotMatch(out.quoteText, /Accepted for and on behalf of/);
    if (q.budgetary) assert.match(out.quoteText, /planning/i);
    if (q.prototype) assert.match(out.quoteText, /Chimera Air Release 2/);
    if (q.terms === 'customer') assert.match(out.quoteText, q.customerTermsDoc ? /Acme Terms AT-9 Rev B/ : /terms and conditions supplied with the request, without exceptions/);
    if (q.terms === 'agreed') assert.match(out.quoteText, /MSA-2025-14/);
    assert.match(out.quoteText, new RegExp(AM.email.replace('.', '\\.')), 'sender contact on the quote');
    assert.ok(!out.emails.some((e) => /Beth|Troy Spier will (book|confirm) (freight|tax)/.test(e.text)), 'no freight or tax steps routed to Beth or Troy');
    // ZIP has the nine folders and the quote inside.
    const z = await JSZip.loadAsync(out.zipBytes);
    const names = Object.keys(z.files);
    assert.ok(names.some((n) => n.endsWith(out.names.quoteDocx)), 'Word quote in the ZIP');
    assert.ok(names.some((n) => n.endsWith('START HERE.html')), 'filing instructions in the ZIP');
    assert.ok(ev.ready, `ready: ${ev.blockers.map((b) => b.text).join('; ')}`);
  });
}
