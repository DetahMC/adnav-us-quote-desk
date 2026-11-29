// Drives the real site in Chromium like a salesperson: upload Q-030347, walk all
// seven steps, record approvals and download every file. Usage:
//   node tests/e2e/browser.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + ' ' + (e.stack||'').split('\n')[1])); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const dl = async (sel, name) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(sel)]); const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p); console.log('DL', name, d.suggestedFilename()); return p; };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.waitForSelector('#drop');
  await page.setInputFiles('#sf-file', path.resolve(__dirname, '../fixtures/Q-030347.pdf'));
  await page.waitForSelector('#stepper', { timeout: 30000 }); await page.waitForTimeout(4000);
  await page.click('[data-action="use-zip"]'); await page.waitForTimeout(500);
  await page.fill('[data-path="contact.email"]', 'debora.bourgeois@example.com');
  // No default sender: the salesperson picks who the quote is from.
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  if (await page.$('#own_role')) await page.selectOption('#own_role', 'Account Executive');
  if (await page.$('#own_email')) await page.fill('#own_email', 'sales.person@example.com');
  if (await page.$('#own_phone')) await page.fill('#own_phone', '256-555-0100');
  if (await page.$('[data-action="save-owner"]')) { await page.click('[data-action="save-owner"]'); await page.waitForTimeout(800); }
  await go('items'); await page.click('[data-action="lead-manual"]'); await page.waitForTimeout(300); await page.fill('[data-path="leadTime"]', 'Stock, ships within 1 week after receipt of order'); await page.waitForTimeout(300);
  await go('delivery'); await page.waitForTimeout(6000);
  await go('review'); await page.waitForTimeout(4000); await page.screenshot({ path: `${out}/review.png`, fullPage: true });
  await dl('[data-action="dl"][data-what="docx"]', 'docx'); await dl('[data-action="dl"][data-what="xlsx"]', 'xlsx'); await dl('[data-action="dl"][data-what="pdf"]', 'pdf');
  await go('approval'); await page.waitForTimeout(2500);
  await dl('[data-action="download-zip"].primary', 'zip'); await dl('[data-action="dl"][data-what="review"]', 'review');
  const keys = await page.$$eval('[data-appr-by]', (els) => els.map((e) => e.dataset.apprBy));
  for (const k of keys) { await page.fill(`[data-appr-by="${k}"]`, 'Mike Cohen'); await page.click(`[data-action="approve"][data-key="${k}"]`); await page.waitForTimeout(500); }
  await page.screenshot({ path: `${out}/approved.png`, fullPage: true });
  await go('send'); await page.waitForTimeout(2000); await page.screenshot({ path: `${out}/send.png`, fullPage: true });
  console.log('SEND', (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 600));
  // One task at a time: the customer email task closes once its email is downloaded.
  await dl('[data-action="dl"][data-what="bank"]', 'bank'); await dl('[data-action="dl"][data-what="customer"]', 'customer'); await page.waitForTimeout(500);
  await dl('[data-action="dl"][data-what="folder07"]', '07'); await page.waitForTimeout(500);
  // Finish up: name the Salesforce opportunity with its mission tag (policy section 15).
  await page.selectOption('[data-path="missionTag"]', 'UAS'); await page.waitForTimeout(500);
  const opp = await page.$eval('.opp code', (e) => e.innerText); console.log('OPPORTUNITY', opp);
  if (!/^\[UAS\] Leidos/.test(opp)) errors.push('opportunity name: ' + opp);
  await page.screenshot({ path: `${out}/8-finish.png`, fullPage: true });
  await page.click('[data-action="issued"]'); await page.waitForTimeout(500);
  await page.reload(); await page.waitForTimeout(3000);
  console.log('AFTER RELOAD', (await page.$eval('#stepper', (e) => e.innerText)).replace(/\s+/g, ' '));
  await page.goto(base + '#/'); await page.waitForTimeout(1500); await page.screenshot({ path: `${out}/home-after.png` });
  console.log('HOME', (await page.$eval('.recent', (e) => e.innerText)).replace(/\s+/g, ' '));
  console.log('ERRORS', errors); await b.close();
})();
