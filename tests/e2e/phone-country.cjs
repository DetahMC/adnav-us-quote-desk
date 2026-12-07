// A saved quote whose ship-to country holds the Salesforce phone line ("Phone: +1-858-735-2197",
// ship-to San Diego 92127, Dec 2026) was blocked on the Customer step as a foreign customer.
// The quote is stored the way the older reader saved it, then opened: the blocker must be gone,
// the stored country must read United States and the phone must sit in its own box.
// Usage: node tests/e2e/phone-country.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-phone-country'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Sam Rivera <sam.rivera@example.com>\nSubject: Quote request\n\nHi, please quote 2 x CERTUS-MINI-N-EK.\n\nThanks,\nSam Rivera\nBuyer\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(2000);
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  // Store the ship-to exactly as the older reader saved it.
  await page.evaluate((id) => {
    const all = JSON.parse(localStorage.getItem('qd.quotes.v1')); const q = all[id];
    q.shipTo = { company: 'Example Engineering LLC', street: ['500 Sample Road', 'Suite 140'], city: 'San Diego', state: 'CA', zip: '92127', country: 'Phone: +1-858-735-2197', phone: '' };
    q.billTo = { ...q.shipTo, street: ['12 Orange Gln'], city: 'Escondido', zip: '92025', country: 'Tax ID: 22-2222222' };
    localStorage.setItem('qd.quotes.v1', JSON.stringify(all));
  }, id);
  await page.goto(base); await page.waitForTimeout(1500); await page.goto(`${base}#/q/${id}/customer`); await page.reload(); await page.waitForSelector('#stepper'); await page.waitForTimeout(3000);
  const body = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  const blocked = /ship-to country is/i.test(body); console.log('BLOCKER SHOWN:', blocked, '|', body.match(/The ship-to country is.{0,60}/)?.[0] || '');
  if (blocked) errors.push('country blocker still shown');
  const stored = await page.evaluate((id) => JSON.parse(localStorage.getItem('qd.quotes.v1'))[id], id);
  console.log('STORED shipTo', JSON.stringify(stored.shipTo)); console.log('STORED billTo', JSON.stringify(stored.billTo));
  if (stored.shipTo.country !== 'United States') errors.push('ship-to country not healed: ' + stored.shipTo.country);
  if (stored.billTo.country !== 'United States') errors.push('bill-to country not healed: ' + stored.billTo.country);
  if (stored.shipTo.phone !== '+1-858-735-2197') errors.push('ship-to phone not moved: ' + stored.shipTo.phone);
  await page.screenshot({ path: `${out}/customer.png`, fullPage: true });
  await b.close();
  console.log(errors.length ? 'FAIL\n' + errors.join('\n') : 'PASS'); process.exit(errors.length ? 1 : 0);
})();
