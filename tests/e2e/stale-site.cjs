// Sean, 4 Dec 2026: a quote saved earlier kept the site folder "Applied Physical Science Corp" inside
// "Applied Physical Science". Opening it must work the site folder out again (customer folder + city).
// Usage: node tests/e2e/stale-site.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(base); await page.waitForTimeout(2500);
  const id = await page.evaluate(async () => {
    const m = await import('/core/model.js'); const q = m.newQuote({});
    Object.assign(q, { customer: 'Applied Physical Sciences Corp', customerFolder: '', division: 'Applied Physical Sciences Corp', namesEdited: true, requestFolder: 'Q-030414 GNSS Compass POE', sfQuote: 'Q-030414' });
    q.shipTo = { ...q.shipTo, city: 'PAWCATUCK', state: 'CT', zip: '06379' };
    q.lines = [{ part: 'GC-POE-CABLE-20M', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }];
    const all = JSON.parse(localStorage.getItem('qd.quotes.v1') || '{}'); all[q.id] = q; localStorage.setItem('qd.quotes.v1', JSON.stringify(all)); return q.id;
  });
  await page.goto(base + '#/q/' + id + '/customer'); await page.waitForTimeout(2500);
  const saved = await page.evaluate((id) => JSON.parse(localStorage.getItem('qd.quotes.v1'))[id], id);
  console.log('FOLDERS', saved.customerFolder, '>', saved.division, '>', saved.requestFolder);
  const n = await page.evaluate(async (q) => (await import('/core/package.js')).folderNames(q), saved); console.log('FILED AS', n.cust, '>', n.div, '>', n.req); if (n.div !== 'Applied Physical Sciences Corp Pawcatuck' || (await page.evaluate(async (q) => (await import('/core/package.js')).folderNames({ ...q, namesEdited: true }).div, saved)) !== 'Applied Physical Sciences Corp Pawcatuck') errors.push('site folder: ' + n.div);
  console.log('ERRORS', errors); await b.close();
})();
