// 7 Dec 2026: a Commercial quote filed once (30 Nov), then changed, answered "No" on the File step: the screen
// showed customer > site > request, but the download held only the four 06 files with no folders.
// This goes through the steps, files the quote, changes the quantity, then answers No and Yes in turn and
// checks that each download holds exactly the tree on screen (all nine numbered folders included).
// Usage: node tests/e2e/refile.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs'); const JSZip = require('jszip');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-refile'; fs.mkdirSync(out, { recursive: true });
  const company = 'Example Solutions Engineering LLC';
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const txt = async () => (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ');
  let n = 0;
  const dl = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click(sel)]); const p = `${out}/${++n} ${d.suggestedFilename()}`; await d.saveAs(p); return [p, d.suggestedFilename()]; };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Sam Rivera <sam.rivera@example.com>\nSubject: Quote request\n\nHi, please quote 1 x GC2-POE for our San Diego site.\n\nThanks,\nSam Rivera\nBuyer\n(555) 555-0100\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(2500);
  await page.fill('[data-path="shipTo.company"]', company);
  const street = page.locator('[data-path="shipTo.street"]'); await street.click(); await street.fill('');
  await street.pressSequentially('12555 High Bluff Drive, San Diego, CA 92130', { delay: 15 }); await page.waitForTimeout(3000);
  await page.click('[data-action="use-typed"]'); await page.waitForTimeout(9000);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(300);
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(300);
  await go('items'); await go('delivery');
  if (!(await page.$('label.choice.on input[data-path="deliveryTerm"]'))) await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])');
  await page.waitForTimeout(15000); await settleTax(page, errors, { useSuggested: true, rate: '7.75', source: 'CDTFA rate lookup' });
  await go('questions'); await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(300);
  for (const k of ['leadTimeOn']) { const e = await page.$(`[data-action="yn"][data-k="${k}"][data-v="no"]`); if (e) { await e.click(); await page.waitForTimeout(300); } }
  await go('review'); await page.waitForTimeout(4000); if (!/is complete/.test(await txt())) errors.push('quote not complete: ' + (await txt()).slice(0, 300));
  // First filing, as on 30 Nov.
  await go('approval'); await page.click('[data-action="filing"][data-k="where"][data-v="newCustomer"]'); await page.waitForTimeout(500);
  await dl('[data-action="download-zip"][data-task]'); await page.click('[data-action="placed"]'); await page.waitForTimeout(800);
  // Then the quote changes.
  await go('items'); const qty = page.locator('[data-path="lines.0.qty"]'); await qty.fill('2'); await qty.press('Tab'); await page.waitForTimeout(1500);
  await go('delivery'); await page.waitForTimeout(15000); await settleTax(page, errors, { useSuggested: true, rate: '7.75', source: 'CDTFA rate lookup' });
  await go('review'); await page.waitForTimeout(3000);
  for (const [v, label] of [['newCustomer', 'No'], ['site', 'Yes']]) {
    await go('approval');
    if (await page.$('[data-action="filing"][data-k="where"][data-v=""]')) { await page.click('[data-action="filing"][data-k="where"][data-v=""]'); await page.waitForTimeout(500); }
    await page.click(`[data-action="filing"][data-k="where"][data-v="${v}"]`); await page.waitForTimeout(800);
    const tree = await page.$$eval('.pick-tree .ft-node', (els) => els.map((e) => e.querySelector('span').innerText.trim()));
    await page.screenshot({ path: `${out}/answer-${label}.png`, fullPage: false });
    const [p, name] = await dl('[data-action="download-zip"][data-task]');
    const entries = Object.keys((await JSZip.loadAsync(fs.readFileSync(p))).files).sort();
    console.log(`\n=== Answer ${label}: screen ${tree.join(' > ')} | file ${name}`); for (const e of entries) console.log('   ' + e);
    const shown = tree.slice(1); const start = v === 'newCustomer' ? 0 : 1; const prefix = shown.slice(start).join('/') + '/';
    if (!entries.every((e) => e.startsWith(prefix) || prefix.startsWith(e))) errors.push(`${label}: download is not ${prefix}`);
    if (entries.filter((e) => /^[^/]+\/$/.test(e.slice(prefix.length)) && /^\d\d /.test(e.slice(prefix.length))).length !== 9) errors.push(`${label}: not nine numbered folders under ${prefix}`);
    const empty = entries.filter((e) => /^\d\d [^/]+\/$/.test(e.slice(prefix.length)) && !entries.some((x) => x.startsWith(e) && !x.endsWith('/')));
    if (empty.length) errors.push(`${label}: empty folders SharePoint would skip: ${empty.join(', ')}`);
  }
  console.log('\nERRORS', errors); await b.close(); process.exit(errors.length ? 1 : 0);
})();
