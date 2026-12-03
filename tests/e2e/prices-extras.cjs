// Prices tab: FedEx shipping and sales tax for a ZIP code (3 Dec 2026). Usage:
//   node tests/e2e/prices-extras.cjs [base-url] [output-folder] [width]
// Needs the site server (FedEx and the tax lookups); checks the arithmetic against the server's answers.
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = (process.argv[2] || 'http://localhost:8091/').replace(/\/?$/, '/'); const out = process.argv[3] || 'out/e2e-prices-extras'; const width = +(process.argv[4] || 1280); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width, height: 1000 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const num = (t) => Number(String(t).replace(/[^0-9.]/g, ''));
  const text = (s) => page.$eval(s, (e) => e.textContent.trim());
  const settle = async () => { await page.waitForTimeout(400); await page.waitForFunction(() => !document.querySelector('#px-tot .spinner') && !/Finding it/.test(document.querySelector('#px-place')?.textContent || ''), null, { timeout: 60000 }); };
  await page.goto(base + '#/prices'); await page.waitForSelector('[data-price="0.part"]');
  // Off at first: no ZIP box, no extra lines.
  if (!(await page.$eval('#px-zipbox', (e) => e.classList.contains('hidden')))) errors.push('ZIP box shown before a switch is on');
  await page.fill('[data-price="0.part"]', 'BOREAS-D90-MX5-BLK'); await page.fill('[data-price="0.qty"]', '2');
  await page.click('[data-action="price-add"]'); await page.fill('[data-price="1.part"]', 'GC2-POE'); await page.press('[data-price="1.part"]', 'Tab');
  const sub = num(await text('#price-sub'));
  // 1. Houston: both on. Texas taxes shipping.
  await page.click('label.sw:has([data-px="ship"])'); await page.click('label.sw:has([data-px="tax"])');
  if (await page.evaluate(() => document.activeElement?.id) !== 'px-zip') errors.push('ZIP box not focused after turning a switch on');
  await page.fill('#px-zip', '77002'); await settle();
  const place = await text('#px-place'); const ship = num(await text('#px-ship-v')); const tax = num(await text('#px-tax-v')); const total = num(await text('#px-total-v'));
  const svc = await page.$eval('#px-svc', (e) => e.selectedOptions[0]?.textContent || '');
  console.log('HOUSTON', place, svc, ship, tax, total, '|', await text('#px-tax-s'), '|', await text('#px-ship-s'));
  if (place !== 'Houston, TX') errors.push('place: ' + place);
  if (!/^FedEx Ground/.test(svc) || !(ship > 0)) errors.push('shipping: ' + svc + ' ' + ship);
  if (Math.abs(tax - Math.round((sub + ship) * 0.0825 * 100) / 100) > 0.011) errors.push(`Texas tax ${tax} is not 8.25% of ${sub} + ${ship}`);
  if (Math.abs(total - (sub + ship + tax)) > 0.011) errors.push('total arithmetic');
  if (!/Texas taxes shipping/.test(await text('#px-tax-s'))) errors.push('Texas shipping rule not said');
  await page.screenshot({ path: `${out}/houston-${width}.png`, fullPage: true });
  // A faster service changes the shipping and the tax.
  const opts = await page.$$eval('#px-svc option', (o) => o.map((x) => x.value));
  if (opts.length < 2 || new Set(opts).size !== opts.length) errors.push('service list: ' + opts.join(','));
  await page.selectOption('#px-svc', opts[1]); await settle();
  const ship2 = num(await text('#px-ship-v'));
  if (!(ship2 > ship)) errors.push('faster service not dearer');
  await page.selectOption('#px-svc', opts[0]); await settle();
  // Copy includes the extra lines.
  const copied = await page.evaluate(async () => { let t = ''; const orig = navigator.clipboard.writeText; navigator.clipboard.writeText = async (v) => { t = v; }; document.querySelector('[data-action="price-copy"]').click(); await new Promise((r) => setTimeout(r, 100)); return t; });
  if (!/FedEx Ground to Houston, TX 77002/.test(copied) || !/Sales tax 8\.25%/.test(copied) || !/\tTotal\t/.test(copied)) errors.push('copy text: ' + copied);
  // 2. A ZIP with more than one rate: highest shown, street box appears.
  await page.click('label.sw:has([data-px="ship"])');
  await page.fill('#px-zip', '30024'); await settle();
  const t2 = await text('#px-tax-t'); const s2 = await text('#px-tax-s'); const street = await page.$eval('#px-street-w', (e) => !e.classList.contains('hidden'));
  console.log('SPLIT', t2, '|', s2, street, await text('#px-tax-v'));
  if (!/7\.75%/.test(t2) || !/3 rates/.test(s2) || !street) errors.push('split ZIP: ' + t2 + ' ' + s2);
  if (!(await page.$eval('[data-row="ship"]', (e) => e.classList.contains('hidden')))) errors.push('shipping row still shown when off');
  if (Math.abs(num(await text('#px-total-v')) - (sub + num(await text('#px-tax-v')))) > 0.011) errors.push('total without shipping');
  await page.screenshot({ path: `${out}/split-${width}.png`, fullPage: true });
  await page.fill('#px-street', '330 Town Center Ave'); await page.waitForTimeout(900); await settle();
  const t3 = await text('#px-tax-t'); console.log('STREET', t3, '|', await text('#px-tax-s'));
  if (!/6%/.test(t3) || !/for this street/.test(await text('#px-tax-s'))) errors.push('street rate: ' + t3);
  // 3. No sales tax state.
  await page.fill('#px-zip', '97201'); await settle();
  console.log('OREGON', await text('#px-tax-t'), await text('#px-tax-v'));
  if (!/No sales tax in Oregon/.test(await text('#px-tax-t')) || num(await text('#px-tax-v')) !== 0) errors.push('Oregon');
  if (await page.inputValue('#px-street') !== '') errors.push('street kept after the ZIP changed');
  // 4. Tennessee: per-item limits make the tax less than the plain rate.
  await page.fill('#px-zip', '37203'); await settle();
  const tn = num(await text('#px-tax-v')); console.log('TENNESSEE', await text('#px-tax-t'), tn, await text('#px-tax-s'));
  if (!(tn > 0 && tn < sub * 0.0975 - 1)) errors.push('Tennessee single article rule not applied: ' + tn);
  // 5. Bad ZIP.
  await page.fill('#px-zip', '99999'); await settle();
  if (!/not a US ZIP/.test(await text('#px-place'))) errors.push('bad ZIP not explained: ' + await text('#px-place'));
  // 6. Survives a reload; Start a quote carries the ZIP.
  await page.fill('#px-zip', '77002'); await settle();
  await page.reload(); await page.waitForSelector('#px-zip'); await settle();
  if (await page.inputValue('#px-zip') !== '77002' || !(num(await text('#px-tax-v')) > 0)) errors.push('lost on reload');
  await page.click('[data-action="price-quote"]'); await page.waitForSelector('#stepper');
  const q = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /quote/i.test(x)); return k ? localStorage.getItem(k) : ''; });
  if (!/77002/.test(q)) errors.push('ZIP not carried into the quote');
  await page.screenshot({ path: `${out}/quote-${width}.png` });
  await b.close();
  console.log(errors.length ? 'ERRORS\n' + errors.join('\n') : 'OK');
  process.exit(errors.length ? 1 : 0);
})();
