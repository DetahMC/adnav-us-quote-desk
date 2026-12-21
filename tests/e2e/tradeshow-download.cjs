// Trade shows page: download the Excel file and the PDF (21 Dec 2026). Usage:
//   node tests/e2e/tradeshow-download.cjs [base-url] [output-folder] [width]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = (process.argv[2] || 'http://localhost:8080/').replace(/\/?$/, '/'); const out = process.argv[3] || 'out/e2e-tradeshow-download'; const width = +(process.argv[4] || 1400); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width, height: 950 }, acceptDownloads: true, deviceScaleFactor: 2 });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(base + '#/trade-shows'); await page.waitForSelector('.ts-table');
  const get = async (kind, tag) => {
    await page.click('[data-ts="dl-menu"]'); const note = await page.textContent('.ts-menu-note');
    if (kind === 'xlsx') await page.screenshot({ path: `${out}/menu-${tag}-${width}.png` });
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click(`[data-ts="dl"][data-v="${kind}"]`)]);
    const f = `${out}/${tag}.${kind}`; await d.saveAs(f); const head = fs.readFileSync(f).subarray(0, 4).toString('latin1');
    if (head !== (kind === 'pdf' ? '%PDF' : 'PK\u0003\u0004')) errors.push(`${kind}: not a ${kind} file`);
    if (!new RegExp(`^AdNav Trade Shows \\d{4}-\\d\\d-\\d\\d\\.${kind}$`).test(d.suggestedFilename())) errors.push('name: ' + d.suggestedFilename());
    await page.waitForSelector('[data-ts="dl-menu"]:not(:disabled)');
    console.log(tag, kind, d.suggestedFilename(), fs.statSync(f).size, '|', note.trim());
    return note;
  };
  const rows = () => page.$$eval('.ts-table tr[data-ts="open"]', (r) => r.length);
  for (const kind of ['xlsx', 'pdf']) if (!(await get(kind, 'all')).includes(`${await rows()} upcoming`)) errors.push('the menu count is not what the page shows');
  await page.click('[data-ts="filter"][data-v="maybe"]');
  if (!(await get('xlsx', 'maybe')).startsWith(`${await rows()} upcoming`)) errors.push('filtered count');
  await page.click('[data-ts="dl-menu"]'); await page.keyboard.press('Escape'); if (await page.isVisible('#ts-menu')) errors.push('Escape did not close the menu');
  await page.click('[data-ts="dl-menu"]'); await page.click('h1'); if (await page.isVisible('#ts-menu')) errors.push('a click outside did not close the menu');
  await page.fill('#ts-q', 'zzzz'); await page.click('[data-ts="dl-menu"]'); if (await page.isEnabled('[data-ts="dl"][data-v="pdf"]')) errors.push('an empty list can be downloaded');
  console.log('ERRORS', JSON.stringify(errors)); await b.close(); process.exit(errors.length ? 1 : 0);
})();
