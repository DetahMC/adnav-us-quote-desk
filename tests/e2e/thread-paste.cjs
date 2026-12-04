// Sean, 4 Dec 2026: a whole Outlook thread pasted into the email reader (fixture is an anonymized real thread).
// Prints what the reader found, the Customer step fields, the Bill to switch and the quote lines.
// Usage: node tests/e2e/thread-paste.cjs [base-url] [output-folder] [email-file]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-thread'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', fs.readFileSync(process.argv[4] || 'tests/fixtures/emails/thread-variant-switch.txt', 'utf8'));
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(800);
  console.log('FOUND', (await page.$eval('#intake-out', (e) => e.innerText)).replace(/\n+/g, ' | '));
  await page.screenshot({ path: out + '/found.png', fullPage: true });
  await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(3000);
  const v = await page.$$eval('[data-path]', (els) => els.filter((e) => /^(shipTo|billTo|contact|shipContact|customer)/.test(e.dataset.path) && e.value).map((e) => e.dataset.path + '=' + e.value.replace(/\n/g, ' / ')));
  console.log('FIELDS', v.join(' ; '));
  console.log('BILL SAME', await page.$$eval('input[type=checkbox]', (els) => els.map((e) => (e.dataset.path || e.dataset.action || e.id) + ':' + e.checked).join(' ')));
  await page.screenshot({ path: out + '/customer.png', fullPage: true });
  console.log('LINES', JSON.stringify(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('qd.quotes.v1'))).map((q) => q.lines.map((l) => [l.part, l.qty])))));
  console.log('ERRORS', errors); await b.close();
})();
