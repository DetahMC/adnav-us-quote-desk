// Starting a quote from a customer's email (no Salesforce quote), end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { env, read } from './env.mjs';
import { allParts } from '../web/core/pricing.js';
import { parseRequestEmail, readEml } from '../web/core/intake.js';
import { fromEmail, quoteRef } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { evaluate, dealEvidence } from '../web/core/rules.js';
import { scanText } from '../web/core/evidence.js';

const parts = allParts().map((x) => x.part);
const today = '2026-11-29';
const plain = read('tests/fixtures/emails/rfq-plain.txt').toString();
const fwd = read('tests/fixtures/emails/rfq-forward.eml').toString();

test('plain pasted email: customer, parts, quantities, reference, due date, delivery', () => {
  const r = parseRequestEmail(plain, parts, { today });
  const f = r.fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]).sort(), [['CERTUS-MINI-A', 3], ['GC-POE-CABLE-20M', 3]]);
  // BOREAS-A70-EK left the price list in Calculator v9: kept with its quantity and the nearest parts offered.
  const a70 = f.unknownParts.find((x) => x.text === 'BOREAS-A70-EK');
  assert.ok(a70 && a70.qty === 1 && a70.near.includes('BOREAS-A70-BLK-EK'), JSON.stringify(f.unknownParts));
  assert.equal(f.customerRef, '2026-4471');
  assert.equal(f.responseDue, '2026-12-04');
  assert.equal(f.deliveryTerm, 'FOBD', 'FOB Destination is its own term in Bid Template v2 (Option E)');
  assert.match(f.customer, /Northrop/);
  assert.ok(f.shipTo && f.shipTo.zip && f.shipTo.state, 'ship-to address found');
  assert.ok(f.contact.email, 'contact email found');
});

test('forwarded .eml: the customer is the original sender, unknown part gets suggestions', () => {
  const r = parseRequestEmail(fwd, parts, { today });
  const f = r.fields;
  assert.doesNotMatch(f.contact.email || '', /adnav/i, 'not our own salesperson');
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]), [['AN-CABLE-M12-ETHERNET', 4]]);
  const u = f.unknownParts.find((x) => /BOREAS-D90-MX5/.test(x.text));
  assert.ok(u && u.qty === 2 && u.near.length, 'unknown part kept with qty and suggestions');
  assert.equal(f.customerRef, 'DU-88213');
  assert.equal(f.responseDue, '2026-12-10');
});

test('HTML-only email is read as text', () => {
  const raw = ['From: "Ana Ruiz" <ana.ruiz@example.com>', 'To: sales@adnav.us', 'Subject: RFQ 55120', 'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '',
    '<html><body><p>Hi,</p><p>Please quote <b>2 x CERTUS-MINI-A</b> shipped to:</p><p>Acme Robotics<br>100 Main St<br>Austin, TX 78701</p><p>Thanks,<br>Ana Ruiz<br>Buyer, Acme Robotics</p></body></html>'].join('\r\n');
  const e = readEml(raw);
  assert.match(e.body, /2 x CERTUS-MINI-A/);
  const r = parseRequestEmail(raw, parts, { today });
  assert.deepEqual(r.fields.lines.map((l) => [l.part, l.qty]), [['CERTUS-MINI-A', 2]]);
  assert.equal(r.fields.shipTo.zip, '78701');
  assert.equal(r.fields.customerRef, '55120');
});

test('quote from an email with no Salesforce number builds a complete package', async () => {
  const r = parseRequestEmail(plain, parts, { today });
  const q = fromEmail(r.fields, {});
  q.quoteDate = '2026-11-29';
  q.accountManager = { name: 'Test Person', title: 'Account Executive', email: 'test@example.com', phone: '' };
  q.shipping = { status: 'confirmed', amount: 40, source: 'test' };
  Object.assign(q, { dealType: 'commercial', terms: 'standard', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'no' });
  assert.equal(q.sfQuote || '', '');
  assert.equal(quoteRef(q), '2026-4471', 'customer reference stands in for the quote number');
  const out = await buildPackage(q, env);
  assert.deepEqual(out.leftovers, [], 'no red template text left');
  assert.doesNotMatch(out.quoteText, /\[[^\]]*\]/, 'no [placeholder] left');
  assert.doesNotMatch(out.quoteText, /undefined|null|NaN/);
  assert.match(out.quoteText, /2026-4471/);
  assert.match(out.emails[0].subject || out.emails[0].text, /no Salesforce quote yet/);
  const z = await JSZip.loadAsync(out.zipBytes);
  assert.ok(Object.keys(z.files).some((k) => /03 [^/]*\//.test(k)), 'request folder present');
});

test('contract paperwork in the email is shown as evidence, never answered for the salesperson', () => {
  const raw = `From: Lee Park <lee.park@example.com>
Subject: RFQ 7781-B

Please quote 5 x CERTUS-MINI-A, delivered to:
Orbital Test Co
55 Rocket Way
Tucson, AZ 85701

The PO will flow down DFARS 252.225-7013, DFARS 252.204-7012 and FAR 52.204-21.
Our attached terms and conditions apply. Please sign and return the quote. We are tax exempt.

Lee Park
Buyer, Orbital Test Co`;
  const r = parseRequestEmail(raw, parts, { today });
  const q = fromEmail(r.fields, {});
  // Nothing answered for them.
  assert.equal(q.dealType, ''); assert.equal(q.terms, ''); assert.equal(q.deliveryTerm, ''); assert.equal(q.taxExempt, 'no', 'tax stays on until the salesperson says the customer told us they are exempt');
  assert.equal(!!q.flowdownsOn, false); assert.equal(q.docType, '');
  // The wording is ready if they keep the section.
  // The duty-free entry clause is left off: we no longer use duty-free entry (Policy v2 section 4).
  assert.equal(q.flowdowns, 'DFARS 252.204-7012, FAR 52.204-21.', 'only the clauses, no words of our own');
  assert.deepEqual(q.dutyFreeClauses, ['DFARS 252.225-7013']);
  // Every finding is shown, word for word, with where it was found.
  q.evidence = { email: scanText(raw, 'Their email') };
  const ev = dealEvidence(q);
  const has = (kind, found) => ev.some((e) => e.kind === kind && e.found === found && /Their email, line 9|Their email, line 10/.test(e.where));
  assert.ok(has('defense', '252.225-7013') && has('defense', '252.204-7012') && has('defense', '52.204-21'), JSON.stringify(ev.map((e) => [e.kind, e.found, e.where])));
  assert.ok(has('terms', 'attached terms and conditions'));
  assert.ok(has('signature', 'sign and return'));
  assert.ok(has('taxExempt', 'tax exempt'));
  // Each of those questions blocks until answered.
  const fields = evaluate(q).blockers.map((b) => b.field);
  for (const f of ['docType', 'dealType', 'terms', 'deliveryTerm']) assert.ok(fields.includes(f), f);
});

test('Commercial is blocked while the request has defense contract wording, until Defense is chosen or a reason is given', () => {
  const q = fromEmail(parseRequestEmail(read('tests/fixtures/emails/rfq-paperwork.txt').toString(), parts, { today }).fields, {});
  q.evidence = { email: scanText(read('tests/fixtures/emails/rfq-paperwork.txt').toString(), 'Their email') };
  q.dealType = 'commercial';
  const block = () => evaluate(q).blockers.find((b) => b.field === 'dealType');
  assert.match(block().text, /defense contract wording: .*252\.225-7013/);
  q.commercialReason = 'Clauses are in their standard footer; this order is for a civil survey vessel.';
  assert.equal(block(), undefined);
  assert.match(evaluate(q).overrides[0], /COMMERCIAL although the request has defense contract wording .*Reason given: Clauses are in their standard footer/);
  q.commercialReason = ''; q.dealType = 'defense';
  assert.equal(block(), undefined);
  // Sean, 2 Dec: flowdowns are removed by default, so they no longer block; kept, they need the clauses.
  assert.ok(!evaluate(q).blockers.some((b) => b.field === 'flowdownsOn'));
});

test('Our standard terms are blocked while their documents send their own terms, until changed or a reason is given', () => {
  const q = fromEmail(parseRequestEmail(read('tests/fixtures/emails/rfq-paperwork.txt').toString(), parts, { today }).fields, {});
  q.evidence = { email: scanText('Our attached terms and conditions apply.', 'Their email') };
  q.terms = 'standard';
  assert.ok(evaluate(q).blockers.some((b) => b.field === 'terms'));
  q.standardTermsReason = 'Leah confirmed those terms were for a past order';
  assert.ok(!evaluate(q).blockers.some((b) => b.field === 'terms'));
  q.terms = 'customer'; q.standardTermsReason = '';
  assert.ok(!evaluate(q).blockers.some((b) => b.field === 'terms'));
});

test('a plain commercial request has no defense evidence and no conflict', () => {
  const q = fromEmail(parseRequestEmail(plain, parts, { today }).fields, {});
  q.evidence = { email: scanText(plain, 'Their email') };
  assert.deepEqual(dealEvidence(q).filter((e) => e.kind === 'defense' && e.hard), []);
  q.dealType = 'commercial';
  assert.ok(!evaluate(q).blockers.some((b) => b.field === 'dealType'));
});

test('phone comes from the signature, never a DFARS clause number', () => {
  const r = parseRequestEmail(read('tests/fixtures/emails/rfq-paperwork.txt').toString(), parts, { today });
  assert.equal(r.fields.contact.phone, '(520) 555-0188');
  assert.equal(r.fields.customerRef, '7781-B');
  assert.equal(r.fields.responseDue, '2026-12-09');
});

test('quotation from an email with their terms, flowdowns and a signature request: no duties line, readable descriptions', async () => {
  const q = fromEmail(parseRequestEmail(read('tests/fixtures/emails/rfq-paperwork.txt').toString(), parts, { today }).fields, {});
  q.quoteDate = '2026-11-29'; q.customerTermsDoc = 'Orbital Test Co Terms OT-100 Rev C';
  // The salesperson's answers, given on screen with the email's wording beside each one.
  Object.assign(q, { signatureOn: true, docType: 'quotation', dealType: 'defense', terms: 'customer', deliveryTerm: 'CPT', residential: 'no', taxExempt: 'yes', tax: { status: 'exempt', note: 'certificate' }, flowdownsOn: true, answered: { flowdownsOn: true } });
  q.accountManager = { name: 'Test Person', title: 'Account Manager', email: 'test@example.com', phone: '256-555-0100' };
  q.shipping = { status: 'confirmed', amount: 24.82, source: 'test' };
  const out = await buildPackage(q, env);
  assert.deepEqual(out.leftovers, []);
  assert.doesNotMatch(out.quoteText, /Duties and Tariffs/);
  assert.match(out.quoteText, /Certus Mini A/);
  assert.match(out.quoteText, /\(520\) 555-0188/);
  // Bid Template v2 always carries the signature block on a quotation.
  assert.match(out.quoteText, /Accepted for and on behalf of Orbital Test Co/);
  // Their terms and flowdowns: the terms check runs before the quotation goes out.
  assert.ok(out.ev.termsCheck.length);
  assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));
});

// 2 Dec 2026 usability review: product names, kits in words, and never a false "everything found".
test('product names in words: the full name wins, and kits follow the product', () => {
  const mail = (t) => parseRequestEmail(`From: Mark Jensen <mjensen@pilbararail.com>\nSubject: Budget pricing\n\nHi,\n${t}\n\nShip to:\nPilbara Rail Services Inc\n1801 Wynkoop St\nDenver, CO 80202\n\nThanks,\nMark Jensen\n`, parts, { today });
  let f = mail('Could you send ballpark pricing for 6 Certus Evo units and 6 of the evaluation kits? Nothing firm, just numbers for planning.').fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]), [['CERTUS-EVO', 6], ['CERTUS-EVO-EK', 6]]);
  assert.deepEqual(f.unmatched, []);
  assert.equal(f.budgetary, true);
  f = mail('Please quote 6 x Certus Evo and 6 x Certus Evo evaluation kits.').fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]), [['CERTUS-EVO', 6], ['CERTUS-EVO-EK', 6]]);
  f = mail('Pricing for 3 Certus please.').fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]), [['CERTUS', 3]]);
  f = mail('Could you quote 2 CERTUS-EVO and 2 CERTUS-EVO-EK? Also 3 Boreas units.').fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]), [['CERTUS-EVO', 2], ['CERTUS-EVO-EK', 2]]);
  assert.deepEqual(f.unmatched, ['3 Boreas units']);
  // Generic words that happen to be part numbers are not read from plain English.
  f = mail('We may need support onsite later. Please quote 1 CERTUS-MINI-D.').fields;
  assert.deepEqual(f.lines.map((l) => l.part), ['CERTUS-MINI-D']);
});

test("a bare 'Terms and Conditions:' heading (the Salesforce form) is not the customer's terms", () => {
  assert.equal(scanText(['Terms and Conditions:'], 'Salesforce quote PDF').filter((e) => e.kind === 'terms').length, 0);
  assert.equal(scanText(['Please quote under our terms and conditions attached.'], 'Their email').filter((e) => e.kind === 'terms' && e.hard).length, 1);
});

test("the Salesforce form's own standard-terms line is not the customer's terms", () => {
  assert.equal(scanText(["Advanced Navigation's Standard Terms and Conditions apply to this quote and supersede Terms and Conditions present in the customer's purchase order."], 'Salesforce quote PDF').filter((e) => e.kind === 'terms').length, 0);
});

test('pasted thread, newest first: the newest customer ask under our own reply sets the quantity (Sean, 4 Dec 2026)', () => {
  // A real thread, anonymized: the newest customer messages ask about tax; below our reply the customer asks for
  // "qty 3 of CERTUS-MINI-N-EK"; an older message asks for "3 of these units"; every subject says "Certus Mini N".
  const r = parseRequestEmail(read('tests/fixtures/emails/thread-newest-ask.txt').toString(), parts, { today: '2026-12-04' });
  assert.deepEqual(r.fields.lines.map((l) => [l.part, l.qty, l.qtyFound]), [['CERTUS-MINI-N-EK', 3, true]]);
  assert.equal(r.fields.contact.name, 'Sam Rivera');
  assert.equal(r.fields.contact.email, 'Sam.Rivera@rocketco.example');
  assert.equal(r.fields.contact.title, '', "a colleague's signature title is not the contact's");
  assert.ok(!r.found.some(([k]) => /Not matched|Not in Calculator/.test(k)), JSON.stringify(r.found));
  assert.doesNotMatch(r.text, /My name is Pat Seller/, 'our own replies are dropped');
});

// Sean, 4 Dec 2026 (a real customer thread, anonymized): the whole thread pasted from his own newest reply. Our
// messages and signature are ignored; "Last, First M. [tag]" is the contact; an "Atten:" line is not the
// company (the company comes from their email domain); the address is for billing and shipping; and "change
// this quote over to the ethernet version of the GNSS compass" is 3 Ethernet kits (our quote was for three
// GNSS Compass Serial Kits), shown for confirmation with its evidence.
test('pasted thread: variant switch, Outlook name, Atten line, our top reply ignored', () => {
  const r = parseRequestEmail(read('tests/fixtures/emails/thread-variant-switch.txt').toString(), parts, { today: '2026-12-04' });
  const f = r.fields;
  assert.equal(f.customer, 'Northwind');
  assert.deepEqual([f.contact.name, f.contact.email, f.contact.phone, f.contact.title], ['Jamie Rivers', 'riversjk@northwind.example', '', '']);
  assert.deepEqual([f.shipTo.company, f.shipTo.street, f.shipTo.city, f.shipTo.state, f.shipTo.zip], ['', ['1200 Example Blvd', 'Suite 400'], 'Arlington', 'VA', '22209']);
  assert.equal(f.billTo, null, 'billing is the same address');
  assert.ok(r.found.some(([k, v]) => k === 'Bills to' && /^Same as ships to/.test(v)));
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty, !!l.confirm]), [['GC2-EK-POE', 3, true]]);
  assert.match(f.lines[0].from, /ethernet version of the GNSS compass/); assert.match(f.lines[0].from, /three GNSS Compass Serial Kits/);
  const q = fromEmail(f);
  assert.equal(q.shipTo.company, 'Northwind'); assert.equal(q.billTo.street.join(' '), '1200 Example Blvd Suite 400');
  assert.ok(!JSON.stringify(r.found).includes('555-555-0142'), 'our phone is never the customer\'s');
});

test('GNSS Compass by name, and numbers written as words', () => {
  const read1 = (t) => parseRequestEmail(t, parts, { today: '2026-12-04' }).fields.lines.map((l) => [l.part, l.qty]);
  assert.deepEqual(read1('Hi,\nPlease quote three serial GNSS Compass units.\nThanks,\nJo Smith\n'), [['GC2-SER', 3]]);
  assert.deepEqual(read1('Hi,\nPlease quote 2 GNSS Compass Ethernet evaluation kits.\nThanks,\nJo Smith\n'), [['GC2-EK-POE', 2]]);
  assert.deepEqual(read1('Hi,\nWe need two CERTUS-MINI-N for a trial.\nThanks,\nJo Smith\n'), [['CERTUS-MINI-N', 2]]);
});

// Sean, 4 Dec 2026 (a real defense-prime thread, anonymized): the customer never wrote a part number. "Billing/
// Shipping" heads the address block (same address for both), the From: line is a bare address while our To: line
// reads "Hale, Robin T (US)", and the newest ask is "bump the quote up to 2 units". The product comes from our own
// newest message ("Two Boreas D50 MX5 Kits"), shown with all three evidence lines; our price list is ignored.
test('pasted thread: quantity-only ask, Billing/Shipping block, name from our To: line', () => {
  const r = parseRequestEmail(read('tests/fixtures/emails/thread-bump-units.txt').toString(), parts, { today: '2026-12-04' });
  const f = r.fields;
  assert.equal(f.customer, 'Orbital Dynamics Corporation - Sensors Division');
  assert.deepEqual([f.contact.name, f.contact.email, f.contact.phone], ['Robin Hale', 'robin.t.hale@odc.example', '']);
  assert.deepEqual([f.shipTo.street, f.shipTo.city, f.shipTo.state, f.shipTo.zip, f.shipTo.shipTo, f.shipTo.billTo], [['100 Example Parkway'], 'Orlando', 'FL', '32819', true, true]);
  assert.equal(f.billTo, null);
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty, !!l.confirm]), [['BOREAS-D50-MX5-EK', 2, true]]);
  for (const t of [/bump the quote up to 2 units/, /2 Boreas-50 D-Series units/, /Two Boreas D50 MX5 Kits/]) assert.match(f.lines[0].from, t);
  assert.deepEqual(f.unmatched, [], 'nothing left unexplained');
});

test('names: bare address gives First Last; a D-Series named without a part lists the parts it can be', () => {
  const r = parseRequestEmail('From: jo.k.smith@acme.example <jo.k.smith@acme.example>\nSubject: quote\n\nHi,\nPlease quote 3 Boreas-70 D-Series units.\nThanks\n', parts, { today: '2026-12-04' });
  assert.equal(r.fields.contact.name, 'Jo Smith');
  assert.match(r.fields.unmatched.join(' '), /BOREAS-D70-MX5-BLK, BOREAS-D70-X20P-BLK/);
});

// Sean, 24 Dec 2026: a contractor's signature read "Contractor (DCS Corp)", so the quote, its folders and its files
// carried that name although the address block (and the Bill to) said "DCS Corporation".
test('contractor signature: the company is the name in the brackets, spelled as in the address block', () => {
  const mail = (sig, block = '') => `From: Jo Smith <jo.smith.ctr@agency.example>\nSubject: quote\n\nHi,\nPlease quote 2 CERTUS-MINI-N.\n${block}\nThanks,\n\nJo Smith\nProgram Manager\n${sig}\n(555) 555-0100\n`;
  const block = '\nPlease address the quote to:\nOrbital Corporation\n100 Example Parkway, Suite 5\nOrlando, FL 32819\n';
  const customer = (...a) => parseRequestEmail(mail(...a), parts, { today }).fields.customer;
  assert.equal(customer('Contractor (Orbital Corp)', block), 'Orbital Corporation');
  assert.equal(customer('Contractor (Orbital Corp)'), 'Orbital Corp');
  assert.equal(customer('Meridian Systems Inc', block), 'Meridian Systems Inc', 'a different company in the address does not replace the sender\'s');
  const q = fromEmail(parseRequestEmail(mail('Contractor (Orbital Corp)', block), parts, { today }).fields);
  assert.deepEqual([q.customer, q.customerFolder, q.division, q.billTo.company], ['Orbital Corporation', 'Orbital Corporation', 'Orbital Corporation Orlando', 'Orbital Corporation']);
});
