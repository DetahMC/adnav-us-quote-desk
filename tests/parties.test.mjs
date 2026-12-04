// Ship to and Bill to each take a company, a contact, or both (Sean, 3 Dec 2026):
// bill to CACI, attention Accounts Payable; ship to a company and a person, or just a person.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { env } from './env.mjs';
import { newQuote, partyName, customerName } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { evaluate } from '../web/core/rules.js';
import { customerEmail } from '../web/core/emails.js';

const src = fs.readFileSync(new URL('./scenarios.test.mjs', import.meta.url), 'utf8');
const { base } = new Function('newQuote', src.slice(src.indexOf('const AM'), src.indexOf('const BAD')) + '; return { base };')(newQuote);
const billShip = (t) => { const m = t.match(/Bill To \| Ship To\n([^\n]*)\n/); return m ? m[1] : ''; };
const person = (name, extra = {}) => ({ name, title: '', email: '', phone: '', ...extra });
const partyBlockers = (q) => evaluate(q).blockers.filter((b) => /^(Ship|Bill) to:/.test(b.text)).map((b) => b.text);

test('both "same as shipping" boxes ticked: Bill to needs nothing typed', async () => {
  const q = base({}); q.dealType = 'commercial';
  q.shipTo.company = 'CACI'; q.billTo = { ...q.shipTo }; q.shipContact = person('Jordan Lee'); q.contact = { ...q.shipContact }; q.contactSame = true;
  q.customer = customerName(q);
  assert.deepEqual(partyBlockers(q), []);
  const out = await buildPackage(q, env);
  assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));
  assert.match(billShip(out.quoteText), /^Jordan Lee \/ CACI \/ .* \| Jordan Lee\s*CACI \/ /); // Ship To shows the person too (Sean, 4 Dec)
});

test('Bill to CACI, contact Accounts Payable; ship to a company and a person', async () => {
  const q = base({}); q.dealType = 'commercial';
  q.shipTo.company = 'CACI Chantilly'; q.shipContact = person('Jordan Lee', { phone: '703-555-0100' });
  q.billTo = { ...q.shipTo, company: 'CACI' }; q.contactSame = false; q.contact = person('Accounts Payable', { email: 'ap@caci.example' });
  q.customer = customerName(q);
  assert.equal(q.customer, 'CACI');
  const out = await buildPackage(q, env);
  assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));
  const row = billShip(out.quoteText);
  assert.match(row, /^Accounts Payable \/ CACI \/ /);
  assert.match(row, /\| Jordan Lee\s*CACI Chantilly \/ [^|]* \/ 703-555-0100$/);
  assert.doesNotMatch(out.quoteText, /\[[^\]]*\]/);
  assert.match(customerEmail(q, out.ev, {}).text, /^Dear Accounts Payable,/m);
});

test('ship to a person with no company: the name takes the company line', async () => {
  const q = base({}); q.dealType = 'commercial';
  q.shipTo.company = ''; q.shipContact = person('Pat Kim'); q.billTo = { ...q.shipTo, company: '' }; q.contact = { ...q.shipContact }; q.contactSame = true;
  q.customer = customerName(q);
  assert.equal(q.customer, 'Pat Kim');
  assert.deepEqual(partyBlockers(q), []);
  const out = await buildPackage(q, env);
  assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));
  const row = billShip(out.quoteText);
  assert.match(row, /^Pat Kim \/ [^|]* \| Pat Kim \/ /);
  assert.doesNotMatch(row, /Attn:/);
});

test('a company alone is enough on each side', () => {
  const q = base({}); q.shipContact = person(''); q.contact = person(''); q.contactSame = true;
  q.shipTo.company = 'Acme'; q.billTo = { ...q.shipTo };
  assert.deepEqual(partyBlockers(q), []);
  assert.equal(partyName(q, 'bill'), 'Acme');
});

test('neither a company nor a contact: both sides say so', () => {
  const q = base({}); q.shipContact = person(''); q.contact = person(''); q.contactSame = false;
  q.shipTo.company = ''; q.billTo = { ...q.shipTo, company: '' };
  assert.deepEqual(partyBlockers(q), ['Ship to: a company or a contact (or both)', 'Bill to: a company or a contact (or both)']);
});
