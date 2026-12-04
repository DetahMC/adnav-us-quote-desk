// An address the map services do not know (Sean, 4 Dec 2026): "L6-1581 Roberts Road, Kennedy Space Center,
// FL 32815". Typed whole into the street box, "Use this address as typed" fills every field; nothing blocks
// or warns; sales tax is the ZIP's 7%; the quote goes through all seven steps. Usage:
//   node tests/e2e/ksc.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-ksc'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const txt = async () => (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ');
  const dl = async (sel, name) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click(sel)]); const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p); console.log('DL', name, d.suggestedFilename()); return p; };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Dana Cole <dana.cole@launchco.example>\nSubject: Quote request\n\nHi, please quote 2 x CERTUS-MINI-N-EK for our team at the Space Center.\n\nThanks,\nDana Cole\nBuyer, LaunchCo\n(555) 555-0100\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(2500);
  await page.fill('[data-path="shipTo.company"]', 'LaunchCo');
  const street = page.locator('[data-path="shipTo.street"]'); await street.click(); await street.fill('');
  await street.pressSequentially('L6-1581 Roberts Road, Kennedy Space Center, FL 32815', { delay: 15 }); await page.waitForTimeout(3000);
  const sugg = (await page.$eval('#sugg-shipTo', (e) => e.innerText)).replace(/\s+/g, ' '); console.log('SUGG', sugg.slice(0, 300));
  if (!/Use this address as typed: L6-1581 Roberts Road, Kennedy Space Center, FL 32815/.test(sugg)) errors.push('no "use as typed" choice: ' + sugg);
  await page.click('[data-action="use-typed"]'); await page.waitForTimeout(9000);
  const v = await page.evaluate(() => ['street', 'city', 'state', 'zip'].map((k) => document.querySelector(`[data-path="shipTo.${k}"]`).value));
  console.log('FIELDS', v); if (JSON.stringify(v) !== JSON.stringify(['L6-1581 Roberts Road', 'Kennedy Space Center', 'FL', '32815'])) errors.push('fields not filled: ' + v);
  const chk = (await page.$eval('#addr-check', (e) => e.innerHTML)); console.log('ADDR CHECK', chk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
  if (/note warn|note bad/.test(chk)) errors.push('address check warns: ' + chk);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(300);
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(300);
  await go('items'); await go('delivery');
  if (!(await page.$('label.choice.on input[data-path="deliveryTerm"]'))) await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])');
  await page.waitForTimeout(15000); await settleTax(page, errors);
  const d = await txt(); console.log('DELIVERY', d.match(/Shipping charge.{0,60}/)?.[0], '|', d.match(/Sales tax.{0,330}/)?.[0]);
  if (!/7% ZIP 32815/.test(d)) errors.push('tax is not the ZIP 32815 rate of 7%');
  if (/note warn/.test(await page.$eval('#step', (e) => e.innerHTML)) && /could not find this street/.test(d)) errors.push('Census warning still shown on the delivery step');
  await page.screenshot({ path: `${out}/delivery.png`, fullPage: true });
  await go('questions'); await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(300);
  for (const k of ['leadTimeOn']) { const e = await page.$(`[data-action="yn"][data-k="${k}"][data-v="no"]`); if (e) { await e.click(); await page.waitForTimeout(300); } }
  await go('review'); await page.waitForTimeout(4000); const rv = await txt(); console.log('REVIEW', rv.slice(0, 160)); if (!/is complete/.test(rv)) errors.push('quote not complete: ' + rv.slice(0, 300));
  await dl('[data-action="dl"][data-what="docx"]', 'docx'); const pdf = await dl('[data-action="dl"][data-what="pdf"]', 'pdf');
  await go('approval'); await page.click('[data-action="filing"][data-k="where"][data-v="newCustomer"]'); await page.waitForTimeout(500);
  await dl('[data-action="download-zip"][data-task]', 'zip'); await page.click('[data-action="placed"]'); await page.waitForTimeout(500); await dl('[data-action="dl"][data-what="review"]', 'review');
  const keys = await page.$$eval('[data-appr-by]', (els) => els.map((e) => e.dataset.apprBy));
  for (const k of keys) { const el = await page.$(`[data-appr-by="${k}"]`); if (await el.evaluate((e) => e.tagName === 'SELECT')) await el.selectOption({ index: 1 }); await page.click(`[data-action="approve"][data-key="${k}"]`); await page.waitForTimeout(500); }
  await go('send'); await page.waitForTimeout(2000); console.log('SEND', (await txt()).slice(0, 200));
  if (!/Send it to the customer/.test(await txt())) errors.push('Send step not open');
  console.log('PDF', pdf);
  console.log('ERRORS', errors); await b.close();
})();
