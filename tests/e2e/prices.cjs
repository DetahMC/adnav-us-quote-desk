// The Prices tab and the step lock, in Chromium. Usage:
//   node tests/e2e/prices.cjs [base-url] [output-folder] [width]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-prices'; const width = +(process.argv[4] || 1280); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width, height: 900 } }); await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const num = (t) => Number(String(t).replace(/[^0-9.]/g, ''));
  await page.goto(base.replace(/\/?$/, '/') + '#/prices'); await page.waitForSelector('[data-price="0.part"]');
  if (!(await page.$eval('.top-nav a.on', (e) => e.textContent)).includes('Prices')) errors.push('Prices tab not highlighted');
  // The part picker: a short list under the box, filtered as you type, never the browser's full-screen list.
  { const ph = await page.getAttribute('[data-price="0.part"]', 'placeholder'); console.log('PLACEHOLDER', ph); if (/CERTUS-EVO-EK/.test(ph)) errors.push('end-of-life example part');
    await page.click('[data-price="0.part"]'); await page.keyboard.type('gc2 p'); await page.waitForSelector('#part-pop:not([hidden]) .combo-opt');
    const box = await page.$eval('#part-pop', (e) => { const r = e.getBoundingClientRect(); return { h: r.height, top: r.top, w: r.width, n: e.querySelectorAll('.combo-opt').length, first: e.querySelector('.combo-opt b').textContent }; });
    const inp = await page.$eval('[data-price="0.part"]', (e) => e.getBoundingClientRect().bottom);
    console.log('PICKER', JSON.stringify(box)); await page.screenshot({ path: `${out}/picker-${width}.png` });
    if (box.h > 400 || box.top < inp || box.first !== 'GC2-POE') errors.push('part picker: ' + JSON.stringify(box));
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    if ((await page.inputValue('[data-price="0.part"]')) !== 'GC2-POE') errors.push('arrow and Enter did not pick the part');
    if (!(await page.$eval('#part-pop', (e) => e.hidden))) errors.push('picker stayed open after a pick');
    await page.fill('[data-price="0.part"]', ''); }
  await page.fill('[data-price="0.part"]', 'certus evo ek'); await page.fill('[data-price="0.qty"]', '2');
  await page.click('[data-action="price-add"]'); await page.fill('[data-price="1.part"]', 'GC2-POE'); await page.fill('[data-price="1.qty"]', '3');
  await page.click('[data-action="price-add"]'); await page.fill('[data-price="2.part"]', 'NOT-A-PART');
  await page.waitForTimeout(300);
  // While still typing, the part is not called unknown yet; leaving the box explains it.
  if (/Not in Calculator v11/.test(await page.textContent('[data-price-name="2"]'))) errors.push('unknown part flagged while still typing');
  await page.press('[data-price="2.part"]', 'Tab'); await page.waitForTimeout(300);
  const u0 = num(await page.textContent('[data-price-unit="0"]')), e0 = num(await page.textContent('[data-price-ext="0"]'));
  const u1 = num(await page.textContent('[data-price-unit="1"]')), e1 = num(await page.textContent('[data-price-ext="1"]'));
  const sub = num(await page.textContent('#price-sub'));
  console.log('PRICES', u0, e0, u1, e1, sub, '|', await page.textContent('[data-price-name="2"]'));
  if (!(u0 > 0) || Math.abs(e0 - 2 * u0) > 0.01 || !(u1 > 0) || Math.abs(e1 - 3 * u1) > 0.01 || Math.abs(sub - e0 - e1) > 0.01) errors.push('price arithmetic');
  if (!/Not in Calculator v11/.test(await page.textContent('[data-price-name="2"]'))) errors.push('unknown part not explained');
  if (/tax|shipping|duty|tariff/i.test(await page.$eval('.price-table', (e) => e.innerText))) errors.push('tax, shipping or duty shown in the price table');
  await page.screenshot({ path: `${out}/prices-${width}.png`, fullPage: true });
  await page.click('[data-action="price-remove"][data-i="2"]');
  // Start a quote: the lines carry over, and later steps stay locked until the earlier ones are done.
  await page.click('[data-action="price-quote"]'); await page.waitForSelector('#stepper');
  if (!/\/customer$/.test(page.url())) errors.push('quote did not open on Customer: ' + page.url());
  const locked = await page.$$eval('#stepper li.locked', (l) => l.length); console.log('LOCKED', locked);
  if (locked < 6) errors.push(`${locked} steps locked on a new quote, expected 6`);
  await page.goto(page.url().replace(/\/customer$/, '/review')); await page.waitForTimeout(1500);
  if (!/\/customer$/.test(page.url())) errors.push('a locked step opened by its address: ' + page.url());
  await page.goto(page.url().replace(/\/customer$/, '/items')); await page.waitForTimeout(1500);
  if (!/\/customer$/.test(page.url())) errors.push('Products opened before Customer was done');
  const parts = await page.evaluate(() => { const q = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /quote/i.test(k) && localStorage.getItem(k).includes('CERTUS-EVO-EK'))) || '{}'); return JSON.stringify(q).match(/CERTUS-EVO-EK|GC2-POE/g); });
  if (!parts || !parts.includes('GC2-POE')) errors.push('lines did not carry into the quote');
  await page.screenshot({ path: `${out}/locked-${width}.png` });
  console.log('ERRORS', errors); await b.close();
})();
