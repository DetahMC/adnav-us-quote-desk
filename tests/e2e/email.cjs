// Drives the site like a salesperson who only has the customer's email:
// paste it, pick who the quote is from, walk all seven steps with no
// Salesforce quote number, and download every file. Usage:
//   node tests/e2e/email.cjs [base-url] [output-folder] [width]
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-email'; const W = +(process.argv[4] || 1400); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: W, height: 950 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const dl = async (sel, name) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(sel)]); const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p); console.log('DL', name, d.suggestedFilename()); return p; };
  const wide = async (where) => { const w = await page.evaluate(() => document.documentElement.scrollWidth); if (w > W + 1) errors.push(`${where}: page is ${w}px wide at ${W}px`); };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); await wide(s); };
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', fs.readFileSync(path.resolve(__dirname, '../fixtures/emails/rfq-paperwork.txt'), 'utf8'));
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(300); await wide('intake');
  console.log('FOUND', (await page.$eval('.found', (e) => e.innerText)).replace(/\s+/g, ' '));
  await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(3000);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  if (await page.$('#own_role')) await page.selectOption('#own_role', 'Account Manager');
  if (await page.$('#own_email')) await page.fill('#own_email', 'sales.person@example.com');
  if (await page.$('#own_phone')) await page.fill('#own_phone', '256-555-0100');
  if (await page.$('[data-action="save-owner"]')) { await page.click('[data-action="save-owner"]'); await page.waitForTimeout(800); }
  await wide('customer'); await page.screenshot({ path: `${out}/1-customer.png`, fullPage: true });
  await go('items'); await page.screenshot({ path: `${out}/2-items.png`, fullPage: true });
  if (await page.$('[data-action="lead-manual"]')) { await page.click('[data-action="lead-manual"]'); await page.waitForTimeout(300); await page.fill('[data-path="leadTime"]', '6 weeks after receipt of order'); }
  await go('delivery'); await page.waitForTimeout(9000); await page.screenshot({ path: `${out}/3-delivery.png`, fullPage: true });
  console.log('TAX', (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').match(/Sales tax.{0,220}/)?.[0]);
  await go('questions'); await page.screenshot({ path: `${out}/4-questions.png`, fullPage: true });
  await page.fill('[data-path="customerTermsDoc"]', 'Orbital Test Co Terms OT-100 Rev C, 1 June 2026'); await page.waitForTimeout(400);
  // The quote is not finished until the terms check is back.
  await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.waitForTimeout(300);
  const blocked = await page.$eval('.status-card', (e) => e.innerText);
  if (!/Terms check/.test(blocked)) errors.push('terms check is not shown as outstanding: ' + blocked.replace(/\s+/g, ' '));
  await dl('[data-action="terms-email"]', 'terms check');
  await page.click('[data-action="terms-check"][data-v="exceptions"]'); await page.waitForTimeout(300);
  await page.fill('[data-path="exceptions.0.clause"]', '14 Limitation of Liability'); await page.fill('[data-path="exceptions.0.change"]', 'Limit liability to the order value');
  await page.fill('[data-path="exceptions.0.reason"]', 'Commercial item sold at list price'); await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/4b-terms-check.png`, fullPage: true });
  await go('review'); await page.waitForTimeout(3000); await page.screenshot({ path: `${out}/5-review.png`, fullPage: true });
  console.log('REVIEW', (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 500));
  await dl('[data-action="dl"][data-what="docx"]', 'docx'); await dl('[data-action="dl"][data-what="pdf"]', 'pdf');
  await go('approval'); await page.waitForTimeout(2500);
  await dl('[data-action="download-zip"].primary', 'zip'); await dl('[data-action="dl"][data-what="review"]', 'review');
  const keys = await page.$$eval('[data-appr-by]', (els) => els.map((e) => e.dataset.apprBy));
  for (const k of keys) { await page.fill(`[data-appr-by="${k}"]`, 'Mike Cohen'); await page.click(`[data-action="approve"][data-key="${k}"]`); await page.waitForTimeout(500); }
  await page.screenshot({ path: `${out}/6-approval.png`, fullPage: true });
  await go('send'); await page.waitForTimeout(2000); await page.screenshot({ path: `${out}/7-send.png`, fullPage: true });
  console.log('SEND', (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 700));
  await dl('[data-action="dl"][data-what="customer"]', 'customer');
  console.log('ERRORS', errors); await b.close();
})();
