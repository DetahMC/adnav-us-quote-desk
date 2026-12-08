// End-to-end package tests on the real Salesforce quote Q-030347 and on
// variations of it that exercise every conditional part of the template.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { env, read } from './env.mjs';
import { pdfItems } from './pdfitems.mjs';
import { parseSalesforceItems } from '../web/core/salesforce.js';
import { fromSalesforce } from '../web/core/model.js';
import { buildPackage, NUMBERED_FOLDERS, pathCheck, PATH_WARN, safe, isApproved, sameVersion, filingWhere, versionNo, folderNames } from '../web/core/package.js';
import { money } from '../web/core/pricing.js';
import { evaluate, contentHash, hasPending, pendingItems, approvePending } from '../web/core/rules.js';

const parsed = parseSalesforceItems(await pdfItems(new URL('./fixtures/Q-030347.pdf', import.meta.url).pathname));
const base = () => {
  const q = fromSalesforce(parsed.fields, 'Q-030347.pdf', { accountManager: { name: 'Max Van Lancker', title: 'Account Manager', email: 'max.vanlancker@adnav.us' } });
  q.quoteDate = '2026-11-25';
  q.shipping = { status: 'confirmed', amount: 125, source: "Our own figure" };
  // The answers the salesperson gives on screen (none is assumed by the import).
  Object.assign(q, { docType: 'quotation', dealType: 'defense', terms: 'standard', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true } });
  return q;
};

function emlAttachments(bytes) {
  const s = new TextDecoder().decode(bytes);
  const out = {};
  const re = /filename="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g; let m;
  while ((m = re.exec(s))) out[m[1]] = Buffer.from(m[2].replace(/\r\n/g, ''), 'base64');
  return { text: s, attachments: out };
}

test('Salesforce import reads every field of Q-030347', () => {
  const f = parsed.fields;
  assert.equal(f.sfQuote, 'Q-030347');
  assert.equal(f.customerName, 'Leidos Long Beach');
  assert.equal(f.contactName, 'Debora Bourgeois');
  assert.equal(f.shipTo.zip, '39532'); assert.equal(f.shipTo.state, 'MS'); assert.equal(f.shipTo.city, 'Long Beach');
  assert.equal(f.paymentTermsRaw, 'Prepay'); assert.equal(f.shippingTermsRaw, 'CPT'); assert.equal(f.shippingVia, 'DHL');
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty, l.sfUnit]), [['GC-POE-CABLE-20M', 1, 160]]);
  assert.equal(f.sfShipping[0].sfTotal, 286.19, 'Salesforce shipping is captured but kept apart');
  assert.equal(parsed.missing.length, 0);
});

test('Leidos package: Calculator v12 unit price, totals, files and emails consistent', async () => {
  const q = base();
  const out = await buildPackage(q, env, { salesforcePdf: { name: 'Q-030347.pdf', bytes: read('tests/fixtures/Q-030347.pdf') } });
  // Calculator v12: list $160 + 14.3% duty on the $136 transfer price = $179.45 (Price List H), no fee.
  assert.equal(out.ev.calc.lines[0].unit, 179.45);
  assert.equal(out.ev.calc.duties, 0, 'no duties line (Policy v2 section 4)');
  assert.equal(out.ev.calc.total, 304.45);
  assert.deepEqual(out.leftovers, [], 'no red template text left');
  assert.doesNotMatch(out.quoteText, /\[[^\]]*\]/, 'no [placeholder] left in the quote');
  for (const s of ['$179.45', '$125.00', '$304.45', 'Q-030347', 'Debora Bourgeois', '25 December 2026', 'Prepayment', 'CPT, Long Beach, Mississippi', 'Accessories: 90 days', 'This request did not include prime contract flowdowns.']) assert.ok(out.quoteText.includes(s), `quote contains ${s}`);
  assert.doesNotMatch(out.quoteText, /Boreas: three years|Duties and Tariffs/);
  assert.doesNotMatch(out.quoteText, /286\.19/, 'Salesforce shipping never reaches the quote');
  // ZIP: nine folders and files in place
  const z = await JSZip.loadAsync(out.zipBytes);
  const root = 'Leidos/Leidos Long Beach/Q-030347 GC-POE-CABLE-20M 1 unit/';
  for (const f of NUMBERED_FOLDERS) assert.ok(z.folder(root + f) && Object.keys(z.files).some((k) => k.startsWith(root + f + '/')), f);
  const docxInZip = await z.file(root + '06 Proposal or Quote/' + out.names.quoteDocx).async('uint8array');
  assert.deepEqual(Buffer.from(docxInZip), Buffer.from(out.quoteDocx));
  assert.deepEqual(out.emails.map((e) => e.file.split(' - ')[0]), ['1 Review request to usasales@adnav.us', '2 Quotation to customer']);
  const rev = emlAttachments(out.emlFiles[0].bytes);
  assert.match(rev.text, /^To: usasales@adnav\.us/m);
  assert.match(rev.text, /X-Unsent: 1/);
  assert.deepEqual(rev.attachments[out.names.quoteDocx], Buffer.from(out.quoteDocx));
  assert.deepEqual(rev.attachments[out.names.calc], Buffer.from(out.calcXlsx));
  const body = out.emails[0].text;
  assert.match(body, /Total: \$304\.45/);
  assert.match(body, /Unit prices: from the US Quote Price Calculator v12/);
  assert.doesNotMatch(body, /Calculator v1\b|interim|v7/);
  assert.match(body, /quick-turn quotation/);
  // Sean, 5 Dec: no nag about the customer's email or Salesforce in the email itself. The salesperson attaches the
  // original email in Outlook; the File and approve step tells them to (Policy v2 section 9).
  assert.doesNotMatch(body, /not in the Quote Desk yet|Salesforce prices differ|priced from Australia/);
  assert.match(read('web/app.js').toString(), /attach the customer's original email, and send it/);
  assert.doesNotMatch(body, /attached separately/);
  const withMail = await buildPackage(q, env, { customerDocs: [{ name: 'Customer email RFQ.txt', bytes: new TextEncoder().encode('hi'), mime: 'text/plain' }] });
  assert.match(withMail.emails[0].text, /What the customer sent is attached: Customer email RFQ\.txt\./);
});

test('FCA removes the shipping line and the shipping sentence', async () => {
  const q = base(); q.deliveryTerm = 'FCA';
  const out = await buildPackage(q, env);
  assert.equal(out.ev.calc.total, 179.45);
  assert.doesNotMatch(out.quoteText, /Delivery basis\. CPT/);
  assert.doesNotMatch(out.quoteText, /Shipping, /);
  assert.doesNotMatch(out.quoteText, /Shipping from our Huntsville facility/);
  assert.match(out.quoteText, /FCA \(Free Carrier, Incoterms 2020\)/);
  assert.equal(out.emails.length, 2, 'review and customer emails only');
});

test('DAP with Beth\'s figure, confirmed tax, Net 60 with cost of money directed, fee: same unit price at any quantity', async () => {
  const q = base();
  q.deliveryTerm = 'DAP'; q.deliveryDoc = 'Leidos PO terms, clause 4'; q.shipping = { status: 'confirmed', amount: 410, source: 'Beth Barrett', beth: true };
  q.tax = { status: 'confirmed', amount: '50.00', source: 'State tax lookup' };
  q.paymentTerms = 'Net 60'; q.paymentApprover = 'Troy Spier'; q.costOfMoneyBy = 'Troy Spier'; q.rates.costOfMoneyRate = 0.08;
  q.lines = [{ part: 'BOREAS-D90-MX5-BLK-EK', qty: 100, desc: 'Boreas D90 kit' }, { part: 'SUBSEA-ANT-2', qty: 150, desc: 'Antenna' }];
  q.feeDefault = 5; q.feeSetBy = 'Carlos Aguirre';
  const ev = evaluate(q);
  assert.ok(ev.ready, ev.blockers.map((b) => b.text).join('; '));
  const out = await buildPackage(q, env);
  const c = out.ev.calc;
  // Calculator v12 How to use, example line: 88,980 + 14.3% of the 57,561 transfer price = 97,211.22, then the 5% fee.
  assert.equal(c.lines[0].before, 97211.22);
  assert.equal(c.lines[0].unit, Math.round(97211.22 * 1.05 * 100) / 100, 'same unit price at 100 units: no volume price');
  assert.ok(c.costOfMoney > 0);
  assert.match(out.quoteText, /Cost of Money, payment terms of Net 60 days/);
  assert.match(out.quoteText, /Sales or Use Tax[^|]*\| \$50\.00/);
  assert.match(out.quoteText, /DAP \(Delivered at Place, Incoterms 2020\)/);
  assert.match(out.quoteText, /Boreas: three years from delivery/);
  assert.match(out.quoteText, /Payment Terms: \| Net 60 days from invoice/);
  assert.doesNotMatch(out.quoteText, /\[[^\]]*\]/);
  assert.ok(out.quoteText.includes(money(c.total)));
  assert.match(out.emails[0].text, /Beth Barrett/);
  // Without Troy Spier or Mike Cohen directing it, Net 60 carries no cost of money (Policy v2 section 10).
  q.costOfMoneyBy = '';
  assert.equal(evaluate(q).calc.costOfMoney, 0);
});

test('Customer terms, prototype, flowdowns: renumbered sections, terms check in 05, still quick-turn', async () => {
  const q = base();
  q.terms = 'customer'; q.customerTermsDoc = 'Leidos Terms LGL-50 Rev F, 1 June 2026';
  q.exceptions = [{ clause: '12 Liability', change: 'Cap at order value', reason: 'Commercial item' }];
  q.prototype = true; q.prototypeProduct = 'Chimera Air Release 2';
  q.flowdowns = 'FAR 52.204-21 noted.'; q.flowdownsOn = true; q.signatureOn = true;
  const out = await buildPackage(q, env);
  const t = out.quoteText;
  assert.match(t, /^4\. Exceptions to customer terms/m);
  assert.match(t, /\(a\) 12 Liability\. Requested change: Cap at order value\. Reason: Commercial item\./);
  assert.match(t, /^5\. Special terms for prototype units/m);
  assert.match(t, /Chimera Air Release 2: Section 5\./, 'commercial-item row names the prototype product and refers to Section 5, nothing more');
  assert.match(t, /^6\. Prime contract flowdowns/m);
  assert.match(t, /FAR 52\.204-21 noted\./);
  assert.match(t, /^7\. Contacts/m);
  assert.match(t, /with the exceptions in Section 4/);
  assert.match(t, /Accepted for and on behalf of Leidos Long Beach/);
  assert.doesNotMatch(t, /\[[^\]]*\]/);
  assert.deepEqual(out.leftovers, []);
  assert.ok(out.ev.termsCheck.length, 'terms check before it goes out');
  const z = await JSZip.loadAsync(out.zipBytes);
  const keys = Object.keys(z.files);
  assert.ok(keys.some((k) => k.includes('05 Compliance Matrix and Exceptions/') && k.endsWith('_Terms_Check_Request.eml')), 'terms check request in 05');
});

test('Services or non-catalog work stop the Desk: send it to usasales@adnav.us today (Policy v2 section 16)', () => {
  const q = base(); q.nonCatalog = true; q.nonCatalogReason = 'integration services';
  const ev = evaluate(q);
  assert.equal(ev.path, 'full');
  assert.match(ev.blockers[0].text, /send the customer's request to usasales@adnav\.us today/);
});

test('Standard quote without prototype drops the Section 5 reference and renumbers', async () => {
  const out = await buildPackage(base(), env);
  assert.doesNotMatch(out.quoteText, /Section 5 applies/);
  assert.match(out.quoteText, /^4\. Prime contract flowdowns/m);
  assert.match(out.quoteText, /^5\. Contacts/m);
  assert.doesNotMatch(out.quoteText, /Accepted for and on behalf/, 'signature block removed by default');
});

test('Approvals are void after any change', async () => {
  const { contentHash, approvalStatus } = await import('../web/core/rules.js');
  const q = base();
  q.approvals = [{ key: 'bdops', by: 'Dominic Day', date: '2026-11-25', hash: contentHash(q) }];
  assert.equal(approvalStatus(q)[0].valid, true);
  q.lines[0].qty = 2;
  assert.equal(approvalStatus(q)[0].valid, false);
});

test('Calculated tax from the address rate flows into the quote, calculator total and email', async () => {
  const q = base();
  q.tax = { status: 'calculated', rate: 0.07, jurisdiction: 'Mississippi', source: 'OpenTaxRate address lookup', precision: 'address', shippingTaxable: true };
  const out = await buildPackage(q, env);
  const c = out.ev.calc;
  assert.equal(c.taxBase, 304.45);
  assert.equal(c.tax, 21.31);
  assert.equal(c.total, 325.76);
  assert.match(out.quoteText, /Sales or Use Tax, 7% \(USD\) \| \$21\.31/);
  assert.match(out.emails[0].text, /Sales or use tax: \$21\.31, shown as its own line: 7\.000% for Mississippi/);
  q.tax.shippingTaxable = false;
  const out2 = await buildPackage(q, env);
  assert.equal(out2.ev.calc.tax, 12.56); // 7% of the $179.45 cable only
});

test('Florida county surtax applies to the first $5,000 of each item only', async () => {
  const { calculate } = await import('../web/core/pricing.js');
  const q = base();
  q.lines = [{ part: 'BOREAS-D90-MX5-BLK-EK', qty: 1 }];
  q.tax = { status: 'calculated', rate: 0.065, floridaSurtax: 0.005, dutiesTaxable: false, shippingTaxable: false };
  const c = calculate(q);
  assert.equal(c.tax, Math.round((c.subtotal * 0.06 + 5000 * 0.005) * 100) / 100);
});

test('No Program row when there is no program; 1.1 states the quantity; UEI only when set', async () => {
  const q = base();
  let out = await buildPackage(q, env);
  assert.doesNotMatch(out.quoteText, /Program:/);
  assert.doesNotMatch(out.quoteText, /N\/A/);
  assert.match(out.quoteText, /^1\.1 1 unit/m);
  assert.doesNotMatch(out.quoteText, /Unique Entity ID/);
  q.program = 'Next Gen MCM'; q.uei = 'ABCDEFGH1234';
  q.lines = [{ part: 'GC-POE-CABLE-20M', qty: 2 }, { part: 'SUBSEA-ANT-2', qty: 2 }];
  out = await buildPackage(q, env);
  assert.match(out.quoteText, /Program: \| Next Gen MCM/);
  assert.match(out.quoteText, /^1\.1 2 units of each product/m);
  assert.match(out.quoteText, /Unique Entity ID \(SAM\.gov\) ABCDEFGH1234/);
});

test('Approved quote: 07 holds what went to the customer, bank letter named per the filing guide', async () => {
  const { contentHash, evaluate } = await import('../web/core/rules.js');
  const { approvalKey } = await import('../web/core/package.js');
  const q = base();
  const ev = evaluate(q); const h = contentHash(q);
  q.approvals = ev.approvals.map((a, i) => ({ key: approvalKey(a, i), by: 'Dominic Day', date: '2026-11-26', hash: h }));
  const out = await buildPackage(q, { ...env, bankLetter: new Uint8Array(read('web/templates/bank-letter.pdf')), toPdf: async () => new Uint8Array([37, 80, 68, 70]) });
  assert.equal(out.approved, true);
  assert.equal(out.names.bankLetter, 'Attachment A - AdNav Leidos Q-030347 Bank Letter JPMorgan.pdf');
  const z = await JSZip.loadAsync(out.zipBytes);
  const s7 = 'Leidos/Leidos Long Beach/Q-030347 GC-POE-CABLE-20M 1 unit/07 Gate 4 Record and Submission/';
  for (const n of [out.names.quotePdf, out.names.bankLetter, out.names.gate4]) assert.ok(z.file(s7 + n), n);
  assert.ok(!z.file(s7 + out.names.sentEmail), 'the drafted email is not filed as what was sent');
  assert.match(out.gate4, /\[x\] BD Operations approval in writing before the quotation goes to the customer\. Approved by Dominic Day on 26 November 2026/);
  const cust = emlAttachments(out.emlFiles[1].bytes);
  assert.ok(cust.attachments[out.names.bankLetter], 'customer email carries the bank letter');
  assert.ok(cust.attachments[out.names.quotePdf], 'customer email carries the PDF');
});

test('Filing: a change after the files are in SharePoint is a new version, with no question (Sean, 4 Dec 2026)', async () => {
  const { contentHash } = await import('../web/core/rules.js');
  const { filingWhere, versionNo, fileNames } = await import('../web/core/package.js');
  const q = { customer: 'Leidos', sfQuote: 'Q-030347', docType: 'quotation', lines: [{ part: 'A', qty: 1 }], filing: {} };
  assert.equal(filingWhere(q), '');
  q.filed = { hash: contentHash(q), where: 'site', n: 1, date: '2026-12-04' };
  assert.equal(filingWhere(q), 'site', 'unchanged: still the first filing');
  q.lines[0].qty = 2;
  assert.equal(filingWhere(q), 'revision');
  assert.equal(versionNo(q), 2);
  assert.equal(fileNames(q).pdf07.endsWith('_v2.pdf'), true);
  assert.equal(fileNames(q).quotePdf.endsWith('_Quote.pdf'), true);
  // "Not a new version?" on this version is kept; an answer from before the change is not.
  q.filing = { where: 'ask', at: contentHash(q) };
  assert.equal(filingWhere(q), '');
  q.filing = { where: 'site', at: 'old' };
  assert.equal(filingWhere(q), 'revision');
  // Quotes filed before this change only have done.folders: a change after it is still a new version.
  const old = { customer: 'X', lines: [{ part: 'A', qty: 1 }], filing: { where: 'site' } };
  old.done = { folders: contentHash(old) };
  assert.equal(filingWhere(old), 'site');
  old.lines[0].qty = 3;
  assert.equal(filingWhere(old), 'revision');
  // The third version after a filed revision.
  q.filing = {}; q.filed = { hash: contentHash(q), where: 'site', n: 2 };
  q.lines[0].qty = 5;
  assert.equal(versionNo(q), 3);
  // A new version goes into the folders as filed, even when the change alters the request name.
  const { folderNames } = await import('../web/core/package.js');
  q.filed.folders = { cust: 'Leidos', div: 'Leidos Long Beach', req: 'Q-030347 GC-POE-CABLE-20M 1 unit' };
  q.requestFolder = 'Q-030347 GC-POE-CABLE-20M 5 units';
  assert.equal(folderNames(q).req, 'Q-030347 GC-POE-CABLE-20M 1 unit');
  q.filing = { where: 'ask', at: contentHash(q) };
  assert.equal(folderNames(q).req, 'Q-030347 GC-POE-CABLE-20M 5 units', 'not a new version: its own folder');
});

test('Filing: the download is exactly the folder to drag, for each answer (Sean, 4 Dec 2026)', async () => {
  const q = base();
  const top = async (out) => [...new Set(Object.keys((await JSZip.loadAsync(out.dragZip)).files).map((k) => k.split('/')[0]))];
  q.filing = { where: 'newCustomer' };
  let out = await buildPackage(q, env);
  assert.match(out.filing.steps.join(' '), /drag the "Leidos" folder into Bids \(deal files\)/);
  assert.deepEqual(await top(out), ['Leidos']);
  let z = await JSZip.loadAsync(out.dragZip);
  assert.ok(z.file('Leidos/Leidos Long Beach/Q-030347 GC-POE-CABLE-20M 1 unit/06 Proposal or Quote/AdNav_Leidos_Q030347_Quote.docx'));
  assert.ok(!Object.keys(z.files).some((k) => /Emails|START HERE/.test(k)), 'no emails or START HERE in the folder to drag');
  // Customer folder exists: the download is the site folder holding the request, so it works whether
  // or not the site folder is there yet (Sean, 4 Dec: no division question for the salesperson).
  for (const filing of [{ where: 'site' }, { where: 'newSite' }, { newCustomer: false }]) {
    q.filing = filing;
    out = await buildPackage(q, env);
    assert.deepEqual(await top(out), ['Leidos Long Beach']);
    assert.match(out.filing.steps.join(' '), /Open "Leidos"\. If "Leidos Long Beach" is there, open it and drag in the "Q-030347 GC-POE-CABLE-20M 1 unit" folder from inside the download\. If it is not there, drag in the whole "Leidos Long Beach" folder\./);
  }
  // A new version (Sean, 4 Dec: overwrite in 06): the working files on their own, with the same names, so
  // SharePoint replaces the old drafts. 07 copies get _v2 so what went to the customer is never replaced.
  q.filing = { where: 'revision' };
  out = await buildPackage(q, env);
  assert.equal(out.names.quoteDocx, 'AdNav_Leidos_Q030347_Quote.docx');
  assert.equal(out.names.pdf07, 'AdNav_Leidos_Q030347_Quote_v2.pdf');
  assert.equal(out.names.gate4, 'AdNav_Leidos_Q030347_Gate4_Record_v2.txt');
  { const k = Object.keys((await JSZip.loadAsync(out.dragZip)).files).sort();
    assert.ok(k.includes('AdNav_Leidos_Q030347_Quote.docx') && k.includes('BACKGROUND_AdNav_Leidos_Q030347_PriceCalc.xlsx'), k.join());
    assert.ok(k.every((x) => !x.includes('/') || x.startsWith('05 ')), 'only loose 06 files (and a 05 terms check): ' + k.join()); }
  assert.match(out.filing.steps.join(' '), /06 Proposal or Quote.*click Replace/);
  assert.doesNotMatch(out.filing.steps.join(' '), /NOT CURRENT/);
  // The All files package keeps the full structure.
  z = await JSZip.loadAsync(out.zipBytes);
  assert.ok(z.file('START HERE.html'));
  q.filing = {};
  q.tax = { status: 'exempt', note: 'Resale certificate' };
  out = await buildPackage(q, env);
  assert.match(out.filing.steps.join(' '), /exemption certificate in 03 Customer Request/);
});

test('Customer terms: the quote names their document as written and never makes up wording', async () => {
  const q = base();
  q.terms = 'customer'; q.customerTermsDoc = '';
  // Template Option 3 needs "[customer terms, revision and date]": the site never invents it (Sean, 30 Nov 2026: no new quote wording).
  assert.ok(evaluate(q).blockers.some((b) => /Their terms: name, revision and date/.test(b.text)));
  q.customerTermsDoc = 'Leidos Terms LT-4 Rev C, 1 June 2026';
  const ev = evaluate(q);
  assert.ok(!ev.blockers.some((b) => /terms|exception/i.test(b.text)), ev.blockers.map((b) => b.text).join('; '));
  let out = await buildPackage(q, env);
  // No exceptions yet: the template phrase "with the exceptions in Section 4" is removed, not reworded.
  assert.match(out.quoteText, /This quotation is offered under Leidos Terms LT-4 Rev C, 1 June 2026\. Where those terms do not address a matter/);
  assert.doesNotMatch(out.quoteText, /Exceptions to customer terms|To be (completed|confirmed)|without exceptions|supplied with the request/);
  q.exceptions = [{ clause: '9 Warranty', change: '', reason: '' }];
  assert.ok(evaluate(q).blockers.some((b) => /clause, the change/.test(b.text)), 'a half-typed exception is caught');
  q.exceptions = [{ clause: '9 Warranty', change: 'Our warranty applies', reason: 'Commercial item' }];
  out = await buildPackage(q, env);
  assert.match(out.quoteText, /\(a\) 9 Warranty\. Requested change: Our warranty applies\. Reason: Commercial item\./);
});

test('Lead time: the template row is kept only when the toggle is on and filled', async () => {
  const q = base();
  let out = await buildPackage(q, env);
  assert.doesNotMatch(out.quoteText, /Lead time/);
  q.leadTimeOn = true;
  assert.ok(evaluate(q).blockers.some((b) => /Lead time: type the weeks/.test(b.text)));
  q.leadTimeText = '6 weeks after receipt of order';
  out = await buildPackage(q, env);
  assert.match(out.quoteText, /^Lead time \| 6 weeks after receipt of order$/m);
});

test('Budgetary estimate: its own template, extra quantities as 1.2, no bank letter, never called a quote', async () => {
  const q = base(); q.docType = 'estimate';
  q.extraQtys = [{ qty: 5, shipping: { status: 'confirmed', amount: 140 } }];
  const out = await buildPackage(q, env);
  assert.deepEqual(out.leftovers, []);
  assert.match(out.quoteText, /^BUDGETARY ESTIMATE ONLY\./m);
  assert.match(out.quoteText, /^1\.2 5 units/m);
  assert.match(out.quoteText, /GC-POE-CABLE-20M \| [^|]+ \| 5 \| \$179\.45 \| \$897\.25/);
  assert.doesNotMatch(out.quoteText, /Attachment A|Accepted for and on behalf/);
  assert.match(out.names.quoteDocx, /_Estimate\.docx$/);
  assert.equal(out.emails[1].file.split(' - ')[0], '2 Estimate to customer');
  assert.ok(!emlAttachments(out.emlFiles[1].bytes).attachments[out.names.bankLetter]);
});

test('The Attachments line names the bank letter file the customer receives, and Word shows no proofing marks', async () => {
  const out = await buildPackage(base(), env);
  assert.ok(out.quoteText.includes(out.names.bankLetter), out.names.bankLetter);
  const z = await JSZip.loadAsync(out.quoteDocx);
  const st = await z.file('word/settings.xml').async('string');
  assert.match(st, /<w:hideSpellingErrors\/>/); assert.match(st, /<w:hideGrammaticalErrors\/>/);
});

test('[Filing step 3] the division folder never repeats the customer folder', async () => {
  const { deriveNames } = await import('../web/core/model.js');
  const q = { customer: 'Optimum Solutions Engineering LLC', shipTo: { city: 'HUNTSVILLE', state: 'AL' }, lines: [], contact: {} };
  deriveNames(q);
  assert.equal(q.customerFolder, 'Optimum Solutions Engineering LLC');
  assert.equal(q.division, 'Optimum Solutions Engineering LLC Huntsville');
  const l = { customer: 'Leidos Long Beach', shipTo: { city: 'Long Beach', state: 'MS' }, lines: [], contact: {} };
  deriveNames(l);
  assert.deepEqual([l.customerFolder, l.division], ['Leidos', 'Leidos Long Beach']);
});

test('Their emails from the Customer step go in 03 and with the review email (Filing Guide v2 steps 4 and 8; Sean 7 Dec 2026)', async () => {
  const q = base();
  const none = await buildPackage(q, env, {});
  assert.match(await (await JSZip.loadAsync(none.zipBytes)).file('START HERE.html').async('string'), /Attach the customer's original email/);
  const mail = { name: 'RE- RFQ 4471.msg', bytes: new Uint8Array([1, 2, 3]), mime: 'application/vnd.ms-outlook' };
  const out = await buildPackage(q, env, { customerDocs: [mail] });
  const z = await JSZip.loadAsync(out.zipBytes);
  assert.ok(Object.keys(z.files).some((k) => /03 Customer Request[^/]*\/RE- RFQ 4471\.msg$/.test(k)));
  assert.ok(out.filing.files.some(([f, n]) => f.startsWith('03') && n === 'RE- RFQ 4471.msg'));
  assert.ok(emlAttachments(out.emlFiles[0].bytes).attachments['RE- RFQ 4471.msg'], 'attached to the review email');
  const fwd = await buildPackage(q, env, { customerDocs: [{ name: 'Fwd- RFQ.eml', bytes: new TextEncoder().encode('Subject: x\r\n\r\nhi'), mime: 'message/rfc822' }] });
  assert.doesNotMatch(new TextDecoder().decode(fwd.emlFiles[0].bytes), /Content-Type: message\/rfc822; name=/, 'a .eml goes as a plain file, never a base64 message/rfc822 part');
  assert.ok(emlAttachments(fwd.emlFiles[0].bytes).attachments['Fwd- RFQ.eml'], 'the .eml is attached');
  const start = await z.file('START HERE.html').async('string');
  assert.match(start, /The customer's email is already attached/);
  const app = read('web/app.js').toString();
  assert.match(app, /Add their emails<input type="file" multiple hidden accept="\.msg,\.eml/);
  assert.doesNotMatch(app, /Other emails to keep/);
});

test('Calculator v12 file: every yellow cell from the Desk, special price final, fee set by named', async () => {
  const q = base();
  q.lines = [{ part: 'BOREAS-D90-MX5-BLK-EK', qty: 150, desc: '' }, { part: 'SUBSONUS-H', qty: 3, desc: '', specialPrice: 1000, approver: 'Mike Cohen' }, { part: 'GC-POE-CABLE-20M', qty: 2, desc: '', fee: 4 }];
  Object.assign(q, { feeDefault: 4, feeSetBy: 'Carlos Aguirre', tax: { status: 'calculated', rate: 0.07, jurisdiction: 'Mississippi', source: 'test', shippingTaxable: true } });
  const out = await buildPackage(q, env);
  const sheet = await (await JSZip.loadAsync(out.calcXlsx)).file('xl/worksheets/sheet1.xml').async('string');
  const cell = (r) => (sheet.match(new RegExp(`<c r="${r}"[^>]*>(.*?)</c>`)) || [])[1] || '';
  assert.match(cell('B25'), /BOREAS-D90-MX5-BLK-EK/); assert.match(cell('C25'), /<v>150<\/v>/);
  assert.match(cell('G26'), /<v>1000<\/v>/, 'special price goes in as the final price'); assert.match(cell('H26'), /Mike Cohen/);
  assert.match(cell('I27'), /<v>0.04<\/v>/); assert.match(cell('C21'), /<v>0.04<\/v>/); assert.match(cell('C22'), /Carlos Aguirre/);
  assert.match(cell('C14'), /<v>0.07<\/v>/); assert.match(cell('C16'), /Yes/); assert.match(cell('L42'), /<v>125<\/v>/);
  assert.match(cell('C9'), /Quotation \(firm offer\)/); assert.match(cell('C17'), /Prepayment \(default\)/);
  const c = out.ev.calc;
  assert.equal(c.lines[1].unit, 1000); assert.equal(c.lines[1].feePct, 0, 'no fee on a special price');
  assert.equal(c.lines[2].feePct, 4, 'a line fee is used on that line'); assert.equal(c.lines[2].check, 'OK', 'v12 has no standard fee, so no fee is below it');
  assert.match(out.emails[0].text, /Unit prices: from the US Quote Price Calculator v12/);
});

test('Budgetary estimate: the Gate 4 record never calls it a quote and has no Valid until', async () => {
  const q = { ...base(), docType: 'estimate', deliveryTerm: 'CPT', terms: '', answered: {}, tax: { status: 'confirmed', amount: 100 } };
  const out = await buildPackage(q, env);
  assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));
  assert.doesNotMatch(out.gate4, /Valid until|Quote number|Quote date|change to the quote/);
  assert.match(out.gate4, /Budgetary estimate only, not an offer/);
});

test('Validity beyond 30 days goes to Leadership, whose method is still pending (Policy v2 section 7)', () => {
  const q = base(); q.rates = { ...q.rates, validityDays: 60 };
  const ev = evaluate(q);
  assert.ok([...ev.approvals, ...ev.checks].some((a) => /Leadership/.test(a.who) && /60 days/.test(a.what)));
  assert.ok(![...ev.approvals, ...ev.checks].some((a) => a.who === 'Finance' && /validity/i.test(a.what)));
});

test('Duty-free entry: never on the quotation, and BD Operations is told the clause changes nothing (Policy v2 section 4)', async () => {
  const q = base();
  q.flowdowns = 'Flowdowns noted: DFARS 252.225-7013, DFARS 252.204-7012, FAR 52.204-21.';
  const out = await buildPackage(q, env);
  assert.match(out.quoteText, /^DFARS 252\.204-7012, FAR 52\.204-21\.$/m);
  assert.doesNotMatch(out.quoteText, /Flowdowns noted/);
  assert.doesNotMatch(out.quoteText, /252\.225-7013|duty|tariff|\bfees?\b/i);
  assert.ok(evaluate(q).info.some((i) => /duty-free entry clause \(DFARS 252\.225-7013\)[\s\S]*changes nothing/.test(i)));
  q.flowdowns = 'Flowdowns noted: DFARS 252.225-7013.';
  assert.match((await buildPackage(q, env)).quoteText, /This request did not include prime contract flowdowns\./);
  // Kept, but nothing listed: the salesperson must list the clauses; nothing is made up.
  q.flowdownsOn = true; q.flowdowns = 'Flowdowns named in the request; see the email in folder 03.';
  assert.ok(evaluate(q).blockers.some((b) => b.field === 'flowdowns'));
  assert.doesNotMatch((await buildPackage(q, env)).quoteText, /folder 03|Flowdowns named/);
});

test('Customer signature block: removed by default, there when the salesperson keeps it (Sean, 2 Dec)', async () => {
  const q = base(); q.signatureOn = true;
  assert.match((await buildPackage(q, env)).quoteText, /Accepted for and on behalf of Leidos Long Beach/);
  delete q.signatureOn;
  const out = await buildPackage(q, env);
  assert.doesNotMatch(out.quoteText, /Accepted for and on behalf of|Name and title/);
  assert.deepEqual(out.leftovers, []);
});

// Sean, 8 Dec 2026: one review email asks for the special price and the net terms. The review copy carries what was
// asked, marked PENDING APPROVAL (a watermark: no template wording changes), and one Approved press makes it final.
test('Special price asked for: the review copy shows it, marked pending; the Approved press makes it final', async () => {
  const q = base(); q.tax = { status: 'confirmed', amount: 0 };
  Object.assign(q.lines[0], { specialPrice: 160, approver: '', earlierDate: '2026-11-01' }); // below today's $179.45
  let ev = evaluate(q);
  assert.ok(ev.blockers.some((b) => b.field === 'line-0' && /only Mike Cohen approves it/.test(b.text)), 'no approver named: blocked, with the way out');
  q.lines[0].approver = 'Not yet';
  ev = evaluate(q);
  assert.equal(ev.calc.lines[0].unit, 160, 'review copy: the asked price');
  assert.equal(ev.calc.lines[0].requested, 160); assert.ok(ev.calc.lines[0].ok); assert.ok(!ev.blockers.some((b) => b.field === 'line-0'));
  assert.ok(hasPending(q));
  let out = await buildPackage(q, env);
  assert.match(out.emails[0].text, /Earlier or negotiated price: GC-POE-CABLE-20M: \$160\.00, dated [^(]+\(today \$179\.45; please take it to Mike Cohen for approval/);
  assert.match(out.emails[0].text, /Special price asked for, not approved yet: GC-POE-CABLE-20M \(\$160\.00, today \$179\.45\)\. Please take it to Mike Cohen\. The attached quotation shows the asked price, marked PENDING APPROVAL/);
  assert.match(out.quoteText, /GC-POE-CABLE-20M \| [^|]+ \| 1 \| \$160\.00/);
  assert.match(out.names.quoteDocx, /_Quote_PENDING\.docx$/); assert.match(out.names.calc, /_PriceCalc_PENDING\.xlsx$/);
  let dz = await JSZip.loadAsync(out.quoteDocx);
  assert.match(await dz.file('word/header1.xml').async('string'), /string="PENDING APPROVAL"/, 'review copy: watermark');
  assert.doesNotMatch(await dz.file('word/document.xml').async('string'), /PENDING/, 'no template wording changes');
  let sheet = await (await JSZip.loadAsync(out.calcXlsx)).file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, /<c r="G25"[^>]*><v>160<\/v>/); assert.match(sheet, /<c r="H25"[^>]*t="inlineStr"[^>]*>.*?Not yet: Mike Cohen/);

  // The review copy was filed and sent for review; then BD Operations approves.
  const h0 = contentHash(q);
  q.filing = { where: 'site', at: h0 }; q.filed = { hash: h0, date: '2026-12-08', n: 1, folders: folderNames(q), where: 'site' }; q.done = { folders: h0, foldersZip: h0 }; q.submittedHash = h0;
  const f = approvePending(q, { by: 'Alli Martin', date: '2026-12-08' });
  const h1 = contentHash(f);
  assert.notEqual(h1, h0);
  assert.deepEqual(f.finalized, { from: h0, to: h1, date: '2026-12-08', items: [{ part: 'GC-POE-CABLE-20M', asked: 160, result: 160 }] });
  assert.equal(f.lines[0].approver, 'Mike Cohen'); assert.ok(!hasPending(f));
  assert.ok(isApproved(f, evaluate(f), h1), 'BD Operations approval recorded on the final version');
  assert.ok(sameVersion(f, h0), 'filed and reviewed as the review copy: carries over');
  assert.equal(filingWhere(f), 'site', 'not a new version'); assert.equal(versionNo(f), 1);
  out = await buildPackage(f, env);
  const l = out.ev.calc.lines[0];
  assert.equal(l.unit, 160); assert.equal(l.approver, 'Mike Cohen'); assert.ok(l.ok);
  assert.match(out.names.quoteDocx, /_Quote\.docx$/);
  dz = await JSZip.loadAsync(out.quoteDocx);
  assert.doesNotMatch(await dz.file('word/header1.xml').async('string'), /PENDING/, 'final quote: no watermark');
  sheet = await (await JSZip.loadAsync(out.calcXlsx)).file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, /<c r="G25"[^>]*><v>160<\/v>/); assert.match(sheet, /<c r="H25"[^>]*t="inlineStr"[^>]*>.*?Mike Cohen/);
  assert.match(sheet, /<c r="C19"[^>]*t="inlineStr"[^>]*>.*?Yes/, 'calculator: they hold an earlier price');
  assert.match(out.gate4, /Sent for review as version [0-9a-f]{8}, marked PENDING APPROVAL/);
  assert.match(out.gate4, /GC-POE-CABLE-20M: special price \$160\.00 approved by Mike Cohen/);
  assert.match(out.gate4, /\[x\] BD Operations approval in writing[^\n]*Approved by Alli Martin/);

  // A different price from the approver, typed over the asked one; a cleared price is declined.
  const g = approvePending(q, { by: 'Alli Martin', date: '2026-12-08', prices: { 0: '170' } });
  assert.equal(g.lines[0].specialPrice, 170); assert.equal(evaluate(g).calc.lines[0].unit, 170);
  const d = approvePending(q, { by: 'Alli Martin', date: '2026-12-08', prices: { 0: '' } });
  assert.equal(evaluate(d).calc.lines[0].unit, 179.45, 'declined: today\'s price');
  assert.equal(d.finalized.items[0].result, 'declined');
  q.lines[0].approver = 'Mike Cohen'; q.lines[0].earlierDate = '';
  out = await buildPackage(q, env);
  assert.match(out.emails[0].text, /Earlier or negotiated price: none\./, 'a special price without a date is not an earlier price');
});

test('Net terms asked for in the review email: pending until the Approved press names Finance', async () => {
  const q = base(); q.tax = { status: 'confirmed', amount: 0 };
  q.paymentTerms = 'Net 30'; q.paymentApprover = 'Not yet: ask Finance';
  const ev = evaluate(q);
  assert.ok(!ev.blockers.some((b) => b.field === 'paymentApprover'), 'asked for: not a blocker');
  assert.ok(hasPending(q)); assert.deepEqual(pendingItems(q), [{ kind: 'terms', terms: 'Net 30' }]);
  const out = await buildPackage(q, env);
  assert.match(out.emails[0].text, /Net payment terms asked for: Net 30, not approved yet/);
  const f = approvePending(q, { by: 'Alli Martin', date: '2026-12-08' });
  assert.equal(f.paymentApprover, 'Troy Spier'); assert.ok(!hasPending(f));
  const out2 = await buildPackage(f, env);
  assert.match(out2.emails[0].text, /Net payment terms: Net 30, approved by Troy Spier in Finance/);
});

// Sean, 4 Dec 2026: Windows refused to unzip (0x80010135, path too long) and SharePoint got empty files.
// Windows stops at 260 characters. Filing Guide v2 step 2 needs the full legal name on the customer folder,
// so the request folder, file names and ZIP name are short instead, and the File step warns (pathCheck)
// when a path could still be too long. The estimate is never shorter than a real path in the ZIP.
test('Folder ZIP paths stay short enough for Windows, even with long names', async () => {
  const q = base();
  Object.assign(q, { customer: 'Applied Physical Sciences Corporation, a General Dynamics Company', customerFolder: '', division: '', requestFolder: '', customerRef: 'RFQ-2026-000123-AMENDMENT-0002' });
  const long = 'Fwd- RE- Request for Quotation - Certus Evo evaluation kits and spares for the Groton test range program.txt';
  const out = await buildPackage(q, env, { salesforcePdf: { name: 'Q-030347.pdf', bytes: read('tests/fixtures/Q-030347.pdf') }, customerDocs: [{ name: long, bytes: new TextEncoder().encode('hello') }], correspondence: [{ name: long.replace('.txt', '.eml'), bytes: new TextEncoder().encode('hi') }] });
  const z = await JSZip.loadAsync(out.zipBytes);
  const paths = Object.keys(z.files);
  assert.ok(!paths.some((p) => p.startsWith('SharePoint/')), 'no extra SharePoint wrapper folder');
  const worst = Math.max(...paths.map((p) => p.length));
  assert.ok(worst <= pathCheck(q).inside && out.zipName.length <= 20, `deepest path is ${worst} characters: ${paths.sort((a, b) => b.length - a.length)[0]}`);
  assert.ok(paths.some((p) => p.startsWith('Applied Physical Sciences Corporation, a General Dynamics Company/')), 'full legal name on the customer folder');
  assert.ok(pathCheck(q).long, 'a name this long gets the plain warning');
  assert.ok(paths.some((p) => /\/03 Customer Request \(Gate 3 trigger\)\/.+\.txt$/.test(p)), 'long customer file kept with its extension');
  for (const p of paths.filter((x) => !x.endsWith('/'))) assert.ok((await z.file(p).async('uint8array')).length > 0, 'empty file in the ZIP: ' + p);
});

// Sean, 4 Dec 2026: "Applied Physical Sciences" held another "Applied Physical Sciences" folder.
// Filing Guide v2 worked example: customer folder, then the division or site folder named with the site.
test('The division folder never repeats the customer folder name, even when names are shortened', async () => {
  const { deriveNames } = await import('../web/core/model.js');
  const { folderNames } = await import('../web/core/package.js');
  for (const customer of ['Applied Physical Sciences', 'Applied Physical Sciences Corporation, a General Dynamics Company']) {
    const q = base();
    Object.assign(q, { customer, customerFolder: '', division: '', requestFolder: '' });
    q.shipTo = { ...q.shipTo, city: 'Groton' };
    deriveNames(q);
    const n = folderNames(q);
    assert.notEqual(n.div, n.cust, `${customer}: ${n.cust} > ${n.div}`);
    assert.match(n.div, /Groton$/);
    const out = await buildPackage({ ...q, filing: { where: 'newCustomer' } }, env);
    const paths = Object.keys((await JSZip.loadAsync(out.dragZip)).files);
    assert.ok(Math.max(...paths.map((p) => p.length)) <= pathCheck(q).inside, 'estimate too short: ' + paths.sort((a, b) => b.length - a.length)[0]);
  }
});

// Sean, 4 Dec 2026: the site folder came out as "Applied Physical Science Corp" inside "Applied Physical Science".
test('The site folder is the customer folder plus the ship-to city, even when the company name differs', async () => {
  const { deriveNames } = await import('../web/core/model.js');
  const q = base();
  Object.assign(q, { customer: 'Applied Physical Science Corp', customerFolder: 'Applied Physical Science', division: '', requestFolder: '' });
  q.shipTo = { ...q.shipTo, city: 'GROTON' };
  deriveNames(q);
  assert.equal(q.division, 'Applied Physical Science Groton');
});

// Sean, 4 Dec 2026, third report: filing must be right for every name and city, including quotes saved
// earlier (stored or typed site names). Every combination below is built for real and its ZIP opened.
test('Filing matrix: site folder is always "<customer folder> <city>", ZIPs open on Windows, no empty files', async () => {
  const { deriveNames } = await import('../web/core/model.js');
  const { folderNames } = await import('../web/core/package.js');
  const customers = ['Leidos', 'Applied Physical Sciences Corp', 'Applied Physical Sciences', 'L3Harris ForceX', 'AT&T Government Solutions, Inc.', 'Applied Physical Sciences Corporation, a General Dynamics Company', 'Sierra Nevada Corporation'];
  const cities = ['PAWCATUCK', 'Long Beach', 'Winston-Salem', 'St. Louis', 'Rancho Santa Margarita', 'Corp'];
  const title = (c) => c.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase());
  let n = 0;
  for (const customer of customers) for (const city of cities) for (const stored of ['', 'fresh', 'typed']) {
    const q = base();
    Object.assign(q, { customer, customerFolder: '', division: '', requestFolder: '', namesEdited: false });
    q.shipTo = { ...q.shipTo, city };
    deriveNames(q);
    if (stored === 'fresh') q.division = customer; // what older versions stored
    if (stored === 'typed') Object.assign(q, { division: customer + ' Corp', namesEdited: true });
    const f = folderNames(q);
    const town = title(city);
    assert.ok(f.div.startsWith(f.cust + ' '), `${customer} / ${city} / ${stored}: "${f.cust}" > "${f.div}"`);
    assert.equal(f.cust, safe(q.customerFolder || customer), 'Filing Guide v2 step 2: the full legal name, never shortened');
    assert.equal(f.div, `${f.cust} ${safe(town)}`);
    assert.ok(f.div.includes(town.slice(0, 12)), `${customer} / ${city}: city missing from "${f.div}"`);
    assert.notEqual(f.div, f.cust);
    for (const where of ['newCustomer', 'site', 'revision']) {
      if (where !== 'newCustomer' && n % 3) continue; // every answer is built, not every combination thrice
      const out = await buildPackage({ ...q, filing: { where } }, env, { salesforcePdf: { name: 'Q-030347.pdf', bytes: read('tests/fixtures/Q-030347.pdf') } });
      const z = await JSZip.loadAsync(out.dragZip);
      const paths = Object.keys(z.files);
      const top = [...new Set(paths.map((p) => p.split('/')[0]))];
      if (where === 'newCustomer') assert.deepEqual(top, [f.cust]);
      if (where === 'site') assert.deepEqual(top, [f.div]);
      if (where === 'newCustomer') assert.ok(paths.some((p) => p.startsWith(`${f.cust}/${f.div}/${f.req}/06 Proposal or Quote/`)));
      const worst = Math.max(...paths.map((p) => p.length));
      const pc = pathCheck(q, out.approved);
      assert.ok(worst <= pc.inside, `${customer} / ${city}: ${worst} characters, estimate ${pc.inside}`);
      if (!pc.long) assert.ok(pc.total <= PATH_WARN, 'no warning means the path fits'); globalThis.__worst = Math.max(globalThis.__worst || 0, worst);
      for (const p of paths.filter((x) => !x.endsWith('/'))) assert.ok((await z.file(p).async('uint8array')).length > 0, 'empty: ' + p);
    }
    n++;
  }
  assert.equal(n, customers.length * cities.length * 3); console.log("WORST PATH", globalThis.__worst);
});

// Coordinator, 4 Dec 2026: the customer folder carries the full legal name (Filing Guide v2 step 2), and only a
// path that could still be too long for Windows gets a plain warning. Sean's own Pawcatuck quote gets none.
test('Full legal customer name on the folders; a warning only when the path is really too long', async () => {
  const { deriveNames } = await import('../web/core/model.js');
  const { folderNames } = await import('../web/core/package.js');
  const make = (customer, city, sfQuote) => { const q = base(); Object.assign(q, { customer, sfQuote, customerFolder: '', division: '', requestFolder: '', namesEdited: false }); q.shipTo = { ...q.shipTo, city }; return deriveNames(q); };
  const aps = make('Applied Physical Sciences Corp', 'PAWCATUCK', 'Q-030414');
  assert.deepEqual([folderNames(aps).cust, folderNames(aps).div], ['Applied Physical Sciences Corp', 'Applied Physical Sciences Corp Pawcatuck']);
  assert.equal(pathCheck(aps).long, false, `Q-030414 estimate ${pathCheck(aps).total}`);
  assert.equal(pathCheck(make('Leidos', 'Long Beach', 'Q-030347')).long, false);
  const mystic = make('Mystic River Autonomous Marine Systems Research and Development Laboratories LLC', 'PAWCATUCK', 'Q-030999');
  const f = folderNames(mystic);
  assert.equal(f.cust, 'Mystic River Autonomous Marine Systems Research and Development Laboratories LLC');
  assert.equal(f.div, f.cust + ' Pawcatuck');
  assert.ok(pathCheck(mystic).long);
  const out = await buildPackage({ ...mystic, filing: { where: 'newCustomer' } }, env);
  const paths = Object.keys((await JSZip.loadAsync(out.dragZip)).files);
  assert.deepEqual([...new Set(paths.map((p) => p.split('/')[0]))], [f.cust]);
  assert.ok(paths.some((p) => p.startsWith(`${f.cust}/${f.div}/${f.req}/06 Proposal or Quote/`)));
});

// Sean, 8 Dec 2026: a customer already approved for Net 30 and buying on it is not sent to Finance again
// (Policy v2 section 10: prepay "unless Finance has approved net terms for it").
test('Net terms already approved on the customer\'s account: no new Finance approval asked', async () => {
  const q = base(); q.tax = { status: 'confirmed', amount: 0 };
  q.paymentTerms = 'Net 30'; q.paymentApprover = 'Already approved';
  const ev = evaluate(q);
  assert.ok(!ev.blockers.some((b) => b.field === 'paymentApprover')); assert.ok(!hasPending(q));
  const out = await buildPackage(q, env);
  assert.match(out.emails[0].text, /Net payment terms: Net 30, already approved by Finance for this customer's account and used on earlier orders, so not asked again/);
  assert.match(out.quoteText, /Net 30/);
  assert.doesNotMatch(out.names.quoteDocx, /PENDING/);
  const sheet = await (await JSZip.loadAsync(out.calcXlsx)).file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, /<c r="C18"[^>]*t="inlineStr"[^>]*>.*?Already approved by Finance for this account/);
});
