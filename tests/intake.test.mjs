// Starting a quote from a customer's email (no Salesforce quote), end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { env, read } from './env.mjs';
import { allParts } from '../web/core/pricing.js';
import { parseRequestEmail, readEml } from '../web/core/intake.js';
import { fromEmail, quoteRef } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';

const parts = allParts().map((x) => x.part);
const today = '2026-11-29';
const plain = read('tests/fixtures/emails/rfq-plain.txt').toString();
const fwd = read('tests/fixtures/emails/rfq-forward.eml').toString();

test('plain pasted email: customer, parts, quantities, reference, due date, delivery', () => {
  const r = parseRequestEmail(plain, parts, { today });
  const f = r.fields;
  assert.deepEqual(f.lines.map((l) => [l.part, l.qty]).sort(), [['BOREAS-A70-EK', 1], ['CERTUS-MINI-A', 3], ['GC-POE-CABLE-20M', 3]]);
  assert.equal(f.customerRef, '2026-4471');
  assert.equal(f.responseDue, '2026-12-04');
  assert.equal(f.deliveryTerm, 'DAP');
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
