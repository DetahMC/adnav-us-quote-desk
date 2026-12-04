// Customer step: the ZIP/state warning appears only for a real mismatch (4 Dec 2026: 06379
// Pawcatuck, CT was called a New York ZIP). Usage: node tests/e2e/zipstate.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const base = (process.argv[2] || 'http://localhost:8091/').replace(/\/?$/, '/'); const out = process.argv[3] || 'out/e2e-zipstate'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(base); await page.waitForSelector('#drop');
  await page.setInputFiles('#sf-file', path.resolve(__dirname, '../fixtures/Q-030347.pdf'));
  await page.waitForSelector('#stepper', { timeout: 30000 }); await page.waitForTimeout(3000);
  const check = async (state, zip, expect) => {
    await page.selectOption('[data-path="shipTo.state"]', state);
    await page.fill('[data-path="shipTo.zip"]', zip); await page.press('[data-path="shipTo.zip"]', 'Tab'); await page.waitForTimeout(700);
    const t = (await page.$eval('#addr-check', (e) => e.innerText)).trim();
    const warned = /ZIP \S+ is .*but the state is/.test(t);
    console.log(state, zip, warned ? 'WARN' : 'ok', '|', t.split('\n')[0].slice(0, 140));
    if (warned !== !!expect) errors.push(`${state} ${zip}: ${warned ? 'warned' : 'no warning'}: ${t}`);
    if (expect && !t.includes(expect)) errors.push(`${state} ${zip}: wording ${t}`);
    await page.screenshot({ path: `${out}/${state}-${zip}.png` });
  };
  await check('CT', '06379', '');
  await check('NY', '06379', 'is a Connecticut ZIP, but the state is New York');
  await check('NY', '06390', '');
  await check('WY', '57717', '');
  await check('ND', '57717', 'is a ZIP in Montana, South Dakota and Wyoming');
  await check('KY', '45275', '');
  await check('CT', '06379', '');
  await b.close();
  if (errors.length) { console.error('FAIL\n' + errors.join('\n')); process.exit(1); }
  console.log('PASS');
})();
