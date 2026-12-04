// An open page picks up a new deploy by itself (4 Dec 2026: a fix was live but Sean's open page still
// ran the old code). Starts the server, opens a quote, restarts the server (a new build), then checks
// the page reloads on the next step change, keeps the quote, and runs the new build.
// Usage: node tests/e2e/update.cjs
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path');
const ROOT = path.resolve(__dirname, '../..'); const PORT = 8093; const base = `http://localhost:${PORT}/`;
const start = () => new Promise((res) => { const p = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } }); p.stdout.on('data', (d) => /localhost/.test(d) && res(p)); });
(async () => {
  const errors = []; let srv = await start();
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  await page.goto(base); await page.waitForSelector('#drop');
  await page.setInputFiles('#sf-file', path.resolve(__dirname, '../fixtures/Q-030347.pdf'));
  await page.waitForSelector('#stepper', { timeout: 30000 }); await page.waitForTimeout(3000);
  await page.selectOption('[data-path="shipTo.state"]', 'CT'); await page.fill('[data-path="shipTo.zip"]', '06379'); await page.press('[data-path="shipTo.zip"]', 'Tab'); await page.waitForTimeout(800);
  const v1 = await page.evaluate(() => fetch('api/version').then((r) => r.json()));
  await page.evaluate(() => { window.__oldPage = true; });
  srv.kill(); await new Promise((r) => setTimeout(r, 500)); srv = await start();
  const v2 = await page.evaluate(() => fetch('api/version').then((r) => r.json()));
  if (v1.version === v2.version) errors.push('server build did not change');
  const url = page.url();
  await page.evaluate(() => { location.hash = location.hash.replace(/\/[a-z]+$/, '/items'); });
  await page.waitForFunction(() => !window.__oldPage, null, { timeout: 15000 }).catch(() => errors.push('page did not reload after the update'));
  await page.waitForTimeout(3000);
  const toast = await page.$eval('#toast', (e) => e.textContent).catch(() => '');
  if (!/updated/.test(toast)) errors.push('no update toast: ' + toast);
  await page.goto(url); await page.waitForTimeout(2500);
  const st = await page.$eval('[data-path="shipTo.state"]', (e) => e.value); const zip = await page.$eval('[data-path="shipTo.zip"]', (e) => e.value);
  if (st !== 'CT' || zip !== '06379') errors.push(`quote not kept: ${st} ${zip}`);
  const warn = await page.$eval('#addr-check', (e) => e.innerText);
  if (/is a .* ZIP/.test(warn)) errors.push('warning: ' + warn);
  console.log('build', v1.version, '->', v2.version, '| toast:', toast, '| kept', st, zip);
  await b.close(); srv.kill();
  if (errors.length) { console.error('FAIL\n' + errors.join('\n')); process.exit(1); }
  console.log('PASS'); process.exit(0);
})();
