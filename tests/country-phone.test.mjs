// A phone number must never be read or kept as the ship-to country. A saved quote (ship-to
// San Diego 92127) held "Phone: +1-858-735-2197" as its country and was blocked as foreign.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSalesforceItems, cleanCountry, phoneInCountry } from '../web/core/salesforce.js';
import { healAddresses, newQuote } from '../web/core/model.js';
import { evaluate } from '../web/core/rules.js';

const row = (y, left, right) => [...(left ? [{ page: 1, x: 61, y, str: left }] : []), ...(right ? [{ page: 1, x: 307, y, str: right }] : [])];
const tail = [
  { page: 1, x: 60, y: 595, str: 'Quote (USD)' },
  { page: 1, x: 61, y: 578, str: 'Quote #:' }, { page: 1, x: 135, y: 578, str: 'Q-000003' }, { page: 1, x: 307, y: 578, str: 'Shipping Terms:' }, { page: 1, x: 381, y: 578, str: 'CPT' },
];
const ship = (lines) => parseSalesforceItems([...row(700, 'Bill To:', 'Ship To:'), ...lines.map((t, i) => row(690 - i * 8, i === 0 ? 'Example Engineering LLC' : '', t)).flat(), ...tail]).fields.shipTo;

test('Salesforce phone lines under the address are never the country, whatever their form', () => {
  for (const phoneLine of ['Phone: +1-858-735-2197', '​Phone: +1-858-735-2197', 'Phone : 858-735-2197', 'Phone： +1 858 735 2197', 'Tel. 858.735.2197', '+1-858-735-2197', '(858) 735-2197']) {
    for (const withCountry of [true, false]) {
      const s = ship(['Example Engineering LLC', '500 Sample Road', 'San Diego, California, 92127', ...(withCountry ? ['United States'] : []), phoneLine]);
      assert.equal(s.country, 'United States', phoneLine);
      assert.equal(s.zip, '92127', phoneLine); assert.equal(s.city, 'San Diego', phoneLine);
      assert.match(s.phone, /858\D{0,2}735\D?2197/, phoneLine);
    }
  }
});

test('a phone between the ZIP and the country line is not the country either', () => {
  const s = ship(['Example Engineering LLC', '500 Sample Road', 'San Diego, California, 92127', 'United States', 'Phone: +1-858-735-2197', 'Email: buyer@example.com']);
  assert.equal(s.country, 'United States'); assert.equal(s.phone, '+1-858-735-2197');
});

test('a saved quote holding a phone as its ship-to country heals when opened and is not blocked', () => {
  const q = newQuote();
  q.shipTo = { company: 'Example Engineering LLC', street: ['500 Sample Road', 'Suite 140'], city: 'San Diego', state: 'CA', zip: '92127', country: 'Phone: +1-858-735-2197', phone: '' };
  q.billTo = { company: 'Example Engineering LLC', street: ['12 Orange Gln'], city: 'Escondido', state: 'CA', zip: '92025', country: 'Tax ID: 22-2222222', phone: '' };
  // Even before healing, the rules never call a phone a foreign country.
  assert.ok(!evaluate(q).blockers.some((b) => /ship-to country/.test(b.text)));
  assert.equal(healAddresses(q), true);
  assert.equal(q.shipTo.country, 'United States'); assert.equal(q.shipTo.phone, '+1-858-735-2197');
  assert.equal(q.billTo.country, 'United States'); assert.equal(q.billTo.phone, '');
  assert.equal(healAddresses(q), false); // nothing left to fix
});

test('real foreign countries still stop the quote, and a phone typed by the user is kept', () => {
  assert.equal(cleanCountry({ country: 'Germany', zip: '10115' }), 'Germany');
  assert.equal(cleanCountry({ country: 'Australia', zip: '2000' }), 'Australia');
  assert.equal(cleanCountry({ country: 'Phone: +1-858-735-2197', zip: '92127', state: 'CA' }), 'United States');
  assert.equal(cleanCountry({ country: 'USA', zip: '' }), 'United States');
  assert.equal(phoneInCountry({ country: 'Phone: 858-735-2197' }), '858-735-2197');
  assert.equal(phoneInCountry({ country: 'Canada' }), '');
  const q = newQuote();
  q.shipTo = { ...q.shipTo, city: 'Sydney', state: '', zip: '2000', country: 'Australia' };
  assert.ok(evaluate(q).blockers.some((b) => /ship-to country is Australia/.test(b.text)));
  const q2 = newQuote();
  q2.shipTo = { ...q2.shipTo, city: 'San Diego', state: 'CA', zip: '92127', country: 'Phone: +1-858-735-2197', phone: '858-555-0100' };
  healAddresses(q2);
  assert.equal(q2.shipTo.phone, '858-555-0100'); assert.equal(q2.shipTo.country, 'United States');
});
