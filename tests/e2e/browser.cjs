// Drives the real site in Chromium like a salesperson: upload Q-030347,
// enter the freight figure, download the package. Saves screenshots.
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/';
  const out = process.argv[3] || 'out/e2e';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(base);
  await page.waitForSelector('#drop');
  await page.screenshot({ path: `${out}/1-home.png` });
  await page.setInputFiles('#sf-file', path.resolve('tests/fixtures/Q-030347.pdf'));
  await page.waitForSelector('#sec-items', { timeout: 20000 });
  await page.screenshot({ path: `${out}/2-imported.png`, fullPage: true });
  const val = (p) => page.$eval(`[data-path="${p}"]`, (e) => e.value);
  const fields = {}; for (const p of ['customer', 'sfQuote', 'contact.name', 'billTo.company', 'shipTo.city', 'shipTo.state', 'shipTo.zip', 'paymentTerms', 'lines.0.part', 'lines.0.qty']) fields[p] = await val(p);
  console.log('FIELDS', JSON.stringify(fields));
  await page.fill('[data-path="shipping.amount"]', '125');
  await page.selectOption('[data-path="shipping.source"]', "Beth Barrett's figure");
  await page.fill('[data-path="leadTime"]', '4 to 6 weeks after receipt of order');
  await page.waitForTimeout(300);
  console.log('TOTAL', await page.$eval('.total .amt', (e) => e.textContent));
  console.log('STATUS', await page.$eval('#side .box', (e) => e.innerText.replace(/\s+/g, ' ')));
  await page.screenshot({ path: `${out}/3-ready.png`, fullPage: true });
  await page.click('[data-action="download-zip"]'); await page.waitForTimeout(8000); console.log('TOAST', await page.$eval('#toast', (e) => e.textContent), 'ERR', errors);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-action="download-zip"]')]);
  const zp = `${out}/${dl.suggestedFilename()}`; await dl.saveAs(zp); console.log('ZIP', zp);
  // Reload: work must survive a refresh.
  await page.reload(); await page.waitForSelector('#sec-items');
  console.log('AFTER RELOAD shipping', await val('shipping.amount'), 'lead', await val('leadTime'));
  await page.click('[data-action="preview"]'); await page.waitForSelector('#preview-body section.docx', { timeout: 30000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/4-preview.png` });
  console.log('ERRORS', errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
