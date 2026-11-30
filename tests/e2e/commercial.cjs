// A brand-new salesperson types a commercial quote by hand: no email, no
// Salesforce PDF. Checks the deal is taken as commercial, the defense options
// never appear, and the Word quote carries no defense wording. Usage:
//   node tests/e2e/commercial.cjs [base-url] [output-folder] [width]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs'); const JSZip = require('jszip');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-commercial'; const W = +(process.argv[4] || 1400); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: W, height: 950 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur());
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.click('[data-action="new-manual"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(800);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(600);
  const fill = async (p, v) => { await page.fill(`[data-path="${p}"]`, v); await blur(); await page.waitForTimeout(250); };
  await fill('customer', 'Pilbara Rail Services Inc.'); await fill('shipContact.name', 'Sam Ortiz'); await fill('shipContact.email', 'sam.ortiz@example.com');
  await fill('shipTo.street', '1200 Industrial Blvd'); await fill('shipTo.city', 'Fort Worth'); await page.selectOption('[data-path="shipTo.state"]', 'TX'); await fill('shipTo.zip', '76106');
  await page.waitForTimeout(500);
  if (await page.$('.deal.on')) errors.push('a deal type was picked for the salesperson');
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(400);
  const deal = await page.$eval('.deal.on b', (e) => e.innerText); console.log('DEAL', deal); if (deal !== 'Commercial') errors.push('deal choice: ' + deal);
  if (/Blocked/.test(await page.$eval('#step', (e) => e.innerText))) errors.push('a plain commercial quote was blocked');
  if (await page.$('[data-path="dpas"]')) errors.push('DPAS field shown on a commercial quote');
  await page.click('[data-action="tag"][data-v="RAIL"]'); await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/1-customer.png`, fullPage: true });
  await go('items'); await page.fill('[data-path="lines.0.part"]', 'certus mini d'); await blur(); await page.fill('[data-path="lines.0.qty"]', '2'); await blur(); await page.waitForTimeout(800);
  await go('delivery');
  await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])'); await page.waitForTimeout(500);
  await page.waitForTimeout(12000); await settleTax(page, errors, { rate: '8.25', source: 'Texas Comptroller sales tax rate locator, 30 Nov 2026 (test)' }); await page.screenshot({ path: `${out}/3-delivery.png`, fullPage: true });
  await go('questions');
  await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(400);
  for (const k of ['flowdownsOn', 'dutyFree']) if (await page.$(`[data-k="${k}"]`)) errors.push(`defense option ${k} shown on a commercial quote`);
  await page.screenshot({ path: `${out}/4-wording.png`, fullPage: true });
  await go('review'); await page.waitForTimeout(3000);
  const status = await page.$eval('#step', (e) => e.innerText.replace(/\s+/g, ' ').slice(0, 300)); console.log('REVIEW', status);
  if (!/The quote is complete/.test(status)) errors.push('commercial quote not complete: ' + status);
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-action="dl"][data-what="docx"]')]);
  const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p);
  const xml = await (await JSZip.loadAsync(fs.readFileSync(p))).file('word/document.xml').async('string');
  const txt = xml.replace(/<w:p[ >]/g, '\n$&').replace(/<[^>]+>/g, '');
  const bad = /DPAS|DFARS|\bFAR\b|[Ff]lowdown|prime contract|Government(?! Entity)/.exec(txt);
  if (bad) errors.push('defense wording in the commercial Word quote: ' + txt.slice(Math.max(0, bad.index - 60), bad.index + 60));
  if (/Lead time/.test(txt)) errors.push('lead time on the quote');
  console.log('DOCX', d.suggestedFilename(), txt.length, 'chars');
  console.log('ERRORS', errors); await b.close(); process.exit(errors.length ? 1 : 0);
})();
