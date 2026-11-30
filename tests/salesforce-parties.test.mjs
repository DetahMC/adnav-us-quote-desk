// Salesforce address blocks: phone and tax ID lines under the address, and the contact printed
// above the company on Ship To instead of Bill To (layout of Q-030362, with made-up names).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSalesforceItems } from '../web/core/salesforce.js';
import { looksGarbled } from '../web/core/ocr-items.js';
import { fromSalesforce } from '../web/core/model.js';

const row = (y, left, right) => [...(left ? [{ page: 1, x: 61, y, str: left }] : []), ...(right ? [{ page: 1, x: 307, y, str: right }] : [])];
const items = [
  ...row(689, 'Bill To:', 'Ship To:'),
  ...row(680, 'Board of Trustees of Example State University', 'Pat Jones'),
  ...row(672, 'Example State University', 'Example State University'),
  ...row(664, 'Radar Lab', 'Radar Lab'),
  ...row(655, '100 Main Street, #2', '100 Main Street, #2'),
  ...row(647, 'Norman, Oklahoma, 73019', 'Norman, Oklahoma, 73019'),
  ...row(638, 'United States', 'United States'),
  ...row(630, 'Tax ID: 11-1111111', 'Phone: +1-555-555-0100'),
  { page: 1, x: 60, y: 595, str: 'Quote (USD)' },
  { page: 1, x: 61, y: 578, str: 'Quote #:' }, { page: 1, x: 135, y: 578, str: 'Q-000001' }, { page: 1, x: 307, y: 578, str: 'Shipping Terms:' }, { page: 1, x: 381, y: 578, str: 'CPT' },
  { page: 1, x: 61, y: 530, str: 'Qty' }, { page: 1, x: 85, y: 530, str: 'Code' }, { page: 1, x: 165, y: 530, str: 'Description' }, { page: 1, x: 396, y: 530, str: 'Unit Price' }, { page: 1, x: 466, y: 530, str: 'Disc.' }, { page: 1, x: 511, y: 530, str: 'Total Price' },
  { page: 1, x: 61, y: 515, str: '2' }, { page: 1, x: 85, y: 515, str: 'GC2-EK-POE' }, { page: 1, x: 165, y: 515, str: 'GNSS Compass V2 Ethernet Evaluation Kit' }, { page: 1, x: 399, y: 515, str: '2,560.00' }, { page: 1, x: 461, y: 515, str: '0.00%' }, { page: 1, x: 519, y: 515, str: '5,120.00' },
  { page: 1, x: 395, y: 484, str: 'Subtotal Exc Tax (USD)' }, { page: 1, x: 519, y: 484, str: '5,620.00' },
  { page: 1, x: 426, y: 469, str: 'Plus Tax (USD)' }, { page: 1, x: 535, y: 469, str: '0.00' },
  { page: 1, x: 410, y: 453, str: 'Total Inc Tax (USD)' }, { page: 1, x: 519, y: 453, str: '5,120.00' },
];
test('ZIP, phone and tax ID are read when Salesforce prints Phone or Tax ID under the address', () => {
  const r = parseSalesforceItems(items);
  assert.deepEqual(r.missing, []);
  assert.equal(r.fields.shipTo.zip, '73019'); assert.equal(r.fields.shipTo.state, 'OK'); assert.equal(r.fields.shipTo.phone, '+1-555-555-0100');
  assert.equal(r.fields.billTo.zip, '73019'); assert.equal(r.fields.billTo.taxId, '11-1111111');
});
test('the contact above the company on Ship To, and the legal entity above it on Bill To', () => {
  const f = parseSalesforceItems(items).fields;
  assert.equal(f.customerName, 'Example State University');
  assert.equal(f.shipContactName, 'Pat Jones'); assert.equal(f.contactName, 'Pat Jones');
  assert.equal(f.billCompany, 'Board of Trustees of Example State University');
});
test('a misread subtotal is corrected from the lines and the total, not reported as a missing line', () => {
  const r = parseSalesforceItems(items);
  assert.equal(r.fields.sfSubtotal, 5120);
  assert.ok(!r.warnings.some((w) => /add up to/.test(w)));
});
test('PDF text that is only drawn (printed through Adobe PDF) is recognised as unreadable', () => {
  assert.equal(looksGarbled([{ str: '9  ÿ  7 ÿ7' }, { str: '"# $ÿ%&&$&\' (%&' }]), true);
  assert.equal(looksGarbled(items), false);
});

// Layout of Q-030370 (made-up names): the same person heads both blocks, the company is the
// second line, and Bill To and Ship To are different addresses with a suite line.
test('Same contact on both blocks: the company, not the person, is the customer; each block keeps its own address', () => {
  const r2 = parseSalesforceItems([
    ...row(689, 'Bill To:', 'Ship To:'),
    ...row(680, 'Sam Rivera', 'Sam Rivera'),
    ...row(672, 'Example Engineering LLC', 'Example Engineering LLC'),
    ...row(664, '12 Orange Gln', '500 Sample Road'),
    ...row(655, 'Escondido, California, 92025', 'Suite 140'),
    ...row(647, 'United States', 'San Diego, California, 92127'),
    ...row(638, 'Tax ID: 22-2222222', 'United States'),
    ...row(630, '', 'Phone: +1-555-555-0199'),
    ...items.filter((i) => i.y < 600),
  ]);
  assert.deepEqual(r2.missing, []);
  assert.equal(r2.fields.customerName, 'Example Engineering LLC');
  assert.equal(r2.fields.contactName, 'Sam Rivera');
  const q = fromSalesforce(r2.fields, 'Q-000002.pdf');
  assert.equal(q.customer, 'Example Engineering LLC'); assert.equal(q.contact.name, 'Sam Rivera');
  assert.equal(q.shipTo.company, 'Example Engineering LLC'); assert.equal(q.billTo.company, 'Example Engineering LLC');
  assert.deepEqual(q.shipTo.street, ['500 Sample Road', 'Suite 140']);
  assert.equal(q.shipTo.zip, '92127'); assert.equal(q.shipTo.city, 'San Diego'); assert.equal(q.shipTo.state, 'CA');
  assert.deepEqual(q.billTo.street, ['12 Orange Gln']);
  assert.equal(q.billTo.zip, '92025'); assert.equal(q.billTo.city, 'Escondido');
});
