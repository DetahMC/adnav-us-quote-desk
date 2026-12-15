// Steven covers for Seta (15 Dec 2026): from the home page he picks her name under "See someone else's quotes",
// sees her quotes, opens one, comes back, and his own name and his own list are unchanged.
// Usage: node tests/e2e/cover.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(base); await page.waitForSelector('#q-me', { timeout: 30000 });
  const ids = await page.$$eval('#q-me option', (os) => os.map((o) => [o.value, o.textContent]).filter((x) => x[0]));
  if (ids.length < 2) throw new Error('need two people in the list, got ' + JSON.stringify(ids));
  const [me, them] = ids;
  await page.click('[data-action="new-manual"]'); await page.waitForTimeout(3000);
  const seed = await page.evaluate(() => { const all = JSON.parse(localStorage.getItem('qd.quotes.v1') || '{}'); return Object.values(all).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0]; });
  if (!seed) throw new Error('could not start a quote to copy');
  await page.evaluate(([me, them, seed]) => {
    const all = JSON.parse(localStorage.getItem('qd.quotes.v1') || '{}'); delete all[seed.id]; const now = Date.now();
    const mk = (id, owner, customer, n) => ({ ...JSON.parse(JSON.stringify(seed)), id, ownerId: owner[0], createdBy: '', customer, request: 'Test request', step: 'customer', updatedAt: new Date(now - n * 1000).toISOString() });
    all.qcov_me1 = mk('qcov_me1', me, 'My Customer Co', 1);
    all.qcov_th1 = mk('qcov_th1', them, 'Their Customer A', 2);
    all.qcov_th2 = mk('qcov_th2', them, 'Their Customer B', 3);
    localStorage.setItem('qd.quotes.v1', JSON.stringify(all));
    localStorage.setItem('qd.prefs.v1', JSON.stringify({ ...(JSON.parse(localStorage.getItem('qd.prefs.v1') || '{}')), ownerId: me[0], syncedOnce: true }));
  }, [me, them, seed]);
  const prefKey = await page.evaluate(() => Object.keys(localStorage).find((k) => /pref/i.test(k)));
  await page.evaluate(([k, me]) => localStorage.setItem(k, JSON.stringify({ ...(JSON.parse(localStorage.getItem(k) || '{}')), ownerId: me, syncedOnce: true })), [prefKey, me[0]]);
  await page.goto(base + '#/'); await page.reload(); await page.waitForSelector('#q-view', { timeout: 30000 }); await page.waitForTimeout(2500);
  const list = async () => (await page.$eval('.recent', (e) => e.innerText)).replace(/\s+/g, ' ');
  let t = await list(); console.log('MINE', t.slice(0, 200));
  if (!/Your quotes/.test(t) || !/My Customer Co/.test(t) || /Their Customer/.test(t)) errors.push('own list wrong: ' + t);
  await page.screenshot({ path: `${out}/1 your quotes.png` });
  await page.selectOption('#q-view', them[0]); await page.waitForTimeout(600);
  t = await list(); console.log('THEIRS', t.slice(0, 200));
  if (!t.includes(`${them[1]}'s quotes`) || !/Their Customer A/.test(t) || !/Their Customer B/.test(t) || /My Customer Co/.test(t)) errors.push('their list wrong: ' + t);
  await page.screenshot({ path: `${out}/2 their quotes.png` });
  await page.click('.recent-row:has-text("Their Customer A")'); await page.waitForSelector('#stepper', { timeout: 20000 }); await page.waitForTimeout(1500);
  { const st = (await page.$eval('#app', (e) => e.innerText)).replace(/\s+/g, ' '); if (!/Their Customer A/.test(st) && !(await page.$$eval('input', (is) => is.some((i) => i.value === 'Their Customer A')))) errors.push('opened quote is not theirs'); }
  await page.screenshot({ path: `${out}/2b their quote open.png` });
  await page.goto(base); await page.waitForSelector('#q-view'); await page.waitForTimeout(1500);
  t = await list(); if (!t.includes(`${them[1]}'s quotes`)) errors.push('view not kept after opening a quote: ' + t);
  await page.selectOption('#q-view', '*'); await page.waitForTimeout(600); t = await list(); console.log('EVERYONE', t.slice(0, 260));
  if (!/Everyone's quotes/.test(t) || !/My Customer Co/.test(t) || !/Their Customer A/.test(t) || !t.includes(them[1] + ' ·')) errors.push('everyone list wrong: ' + t);
  await page.screenshot({ path: `${out}/3 everyone.png` });
  await page.click('#q-mine'); await page.waitForTimeout(600); t = await list();
  if (!/Your quotes/.test(t) || /Their Customer/.test(t)) errors.push('back to mine failed: ' + t);
  const meNow = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).ownerId, prefKey); if (meNow !== me[0]) errors.push('this computer\'s person changed to ' + meNow);
  await page.evaluate(() => { const all = JSON.parse(localStorage.getItem('qd.quotes.v1')); for (const k of Object.keys(all)) if (k.startsWith('qcov_')) delete all[k]; localStorage.setItem('qd.quotes.v1', JSON.stringify(all)); });
  await b.close();
  console.log(errors.length ? 'FAIL\n' + errors.join('\n') : 'PASS'); process.exit(errors.length ? 1 : 0);
})();
