// 8 Dec 2026 (Sean): Net 30 already approved for the customer's account is picked in one box, "Already approved",
// and the quote goes to review without asking Finance again. Usage: node tests/e2e/net-on-account.cjs [base-url] [out]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-net'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const txt = async () => (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ');
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Sam Rivera <sam.rivera@example.com>\nSubject: Quote request\n\nHi, please quote 1 x GC2-POE for our San Diego site.\n\nThanks,\nSam Rivera\nBuyer\n(555) 555-0100\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(2500);
  await page.fill('[data-path="shipTo.company"]', 'Example Net Terms Test LLC');
  const street = page.locator('[data-path="shipTo.street"]'); await street.click(); await street.fill('');
  await street.pressSequentially('12555 High Bluff Drive, San Diego, CA 92130', { delay: 15 }); await page.waitForTimeout(3000);
  await page.click('[data-action="use-typed"]'); await page.waitForTimeout(9000);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(300);
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(300);
  await go('items'); await go('delivery');
  if (!(await page.$('label.choice.on input[data-path="deliveryTerm"]'))) await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])');
  await page.waitForTimeout(15000); await settleTax(page, errors, { useSuggested: true, rate: '7.75', source: 'CDTFA rate lookup' });
  await page.selectOption('[data-path="paymentTerms"]', 'Net 30'); await page.waitForTimeout(800);
  const opts = await page.$$eval('[data-path="paymentApprover"] option', (o) => o.map((x) => x.textContent));
  console.log('options', opts);
  await page.selectOption('[data-path="paymentApprover"]', 'Already approved'); await page.waitForTimeout(1000);
  await page.locator('[data-path="paymentApprover"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/net terms already approved.png` });
  await go('questions'); await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(300);
  for (const k of ['leadTimeOn']) { const e = await page.$(`[data-action="yn"][data-k="${k}"][data-v="no"]`); if (e) { await e.click(); await page.waitForTimeout(300); } }
  await go('review'); await page.waitForTimeout(4000); const r = await txt();
  if (!/is complete/.test(r)) errors.push('quote not complete: ' + r.slice(0, 400));
  if (!/Net 30/.test(r)) errors.push('Net 30 not on the preview');
  await go('approval'); await page.click('[data-action="filing"][data-k="where"][data-v="newCustomer"]'); await page.waitForTimeout(500);
  { const [z] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('[data-action="download-zip"][data-task]')]); await z.saveAs(`${out}/${z.suggestedFilename()}`); }
  await page.click('[data-action="placed"]'); await page.waitForTimeout(800);
  const t = await page.$('.task-hd[data-id="review"][aria-expanded="false"]'); if (t) { await t.click(); await page.waitForTimeout(500); }
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('[data-action="dl"][data-what="review"]')]);
  const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p);
  const eml = fs.readFileSync(p, 'latin1').replace(/=\r?\n/g, '');
  if (!/already approved by Finance for this customer's account/.test(eml)) errors.push('review email does not say the terms are already approved');
  if (/_PENDING/.test(eml)) errors.push('review copy marked pending');
  console.log('\nERRORS', errors); await b.close(); process.exit(errors.length ? 1 : 0);
})();
