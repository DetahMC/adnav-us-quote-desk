// 7 Dec 2026: a salesperson had two tabs whose browsers kept separate storage (another profile or a private
// window). One tab listed only the quote she had just sent, the other listed only her other quotes.
// Two browser contexts with separate storage play the two tabs: each holds quotes made only there, stored the
// way the older desk saved them (no "who am I" remembered yet). After the site's merge both must list the same
// quotes, only the salesperson's own, and a quote made in one opens in the other with its attached email.
// Usage: node tests/e2e/two-browsers.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-two-browsers'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const errors = [];
  let old = true; // until the merge: both tabs behave like the older desk, which kept quotes in the browser only
  const open = async () => {
    const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 } });
    await ctx.route('**/api/**', (r) => (old && /\/api\/quotes/.test(r.request().url()) ? r.abort() : r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }))); // never change real data
    const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.goto(base); await page.waitForSelector('#q-me'); return page;
  };
  const A = await open(); const B = await open();
  const ids = await A.$$eval('#q-me option', (o) => o.map((x) => x.value).filter(Boolean));
  const [OWN, OTHER] = ids; if (!OWN || !OTHER) throw new Error('need two people on the list');
  const tag = 'T' + Date.now().toString(36).toUpperCase();
  // Start quotes the normal way (customer email), then store them the way the older desk did.
  const start = async (page, n) => {
    const made = [];
    for (let i = 0; i < n; i++) {
      await page.goto(base); await page.click('[data-action="new-email"]');
      await page.fill('#intake-text', `From: Sam Rivera <sam.rivera@example.com>\nSubject: Quote request ${i}\n\nHi, please quote ${i + 1} x CERTUS-MINI-N-EK.\n\nThanks,\nSam Rivera\nBuyer\n`);
      await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(1500);
      made.push(await page.evaluate(() => location.hash.split('/')[2]));
    }
    await page.goto(base + '#/'); await page.waitForTimeout(2500); // leave the quote so nothing open saves over the stored copy
    return made;
  };
  const shape = (page, edits) => page.evaluate(({ edits, tag }) => {
    const all = JSON.parse(localStorage.getItem('qd.quotes.v1'));
    for (const [id, e] of Object.entries(edits)) { const q = all[id]; Object.assign(q, e); q.sfQuote = tag + '-' + e.sfQuote; delete q.createdBy; q.updatedAt = new Date().toISOString(); }
    localStorage.setItem('qd.quotes.v1', JSON.stringify(all)); localStorage.removeItem('qd.prefs.v1');
  }, { edits, tag });
  const [a1] = await start(A, 1);
  await shape(A, { [a1]: { customer: 'Example Solutions Engineering LLC', sfQuote: 'SENT', ownerId: OWN, createdAt: '2026-11-28T16:00:00.000Z', issuedAt: new Date().toISOString(), shipTo: { company: 'Example Solutions Engineering LLC', street: ['500 Sample Road'], city: 'San Diego', state: 'CA', zip: '92127', country: 'Phone: +1-858-735-2197', phone: '' } } });
  const [b1, b2, b3, b4] = await start(B, 4);
  await shape(B, { [b1]: { customer: 'Example Numeric Inc.', sfQuote: 'B1', ownerId: OWN }, [b2]: { customer: 'Example Drone Co', sfQuote: 'B2', ownerId: OWN }, [b3]: { customer: 'Example Radar Corp.', sfQuote: 'B3', ownerId: OWN }, [b4]: { customer: 'Someone Else Customer', sfQuote: 'B4', ownerId: OTHER } });
  // Each tab now comes back to the home page (the new build loads, or she refreshes).
  old = false;
  const list = async (page) => { await page.goto(base + '#/'); await page.reload(); await page.waitForSelector('.recent'); await page.waitForTimeout(4000); return page.$$eval('.recent-row', (r) => r.map((e) => e.innerText.replace(/\s+/g, ' '))); };
  await list(A); await list(B); // first visit sends each browser's quotes to the site
  const la = (await list(A)).filter((t) => t.includes(tag)); const lb = (await list(B)).filter((t) => t.includes(tag));
  console.log('TAB A\n  ' + la.join('\n  ')); console.log('TAB B\n  ' + lb.join('\n  '));
  await A.screenshot({ path: `${out}/tab-a.png` }); await B.screenshot({ path: `${out}/tab-b.png` });
  for (const [name, l] of [['A', la], ['B', lb]]) {
    if (l.length !== 4) errors.push(`tab ${name} lists ${l.length} of the 4 own quotes`);
    if (!l.some((t) => /Example Solutions Engineering LLC .*Sent/.test(t))) errors.push(`tab ${name} is missing the sent quote`);
    if (l.some((t) => t.includes('Someone Else'))) errors.push(`tab ${name} lists another person's quote`);
  }
  const me = await A.evaluate(() => JSON.parse(localStorage.getItem('qd.prefs.v1') || '{}').ownerId);
  if (me !== OWN) errors.push('tab A did not work out whose browser it is: ' + me);
  // The quote made in tab A opens in tab B, with the customer's email that was attached in A.
  await B.goto(`${base}#/q/${a1}/customer`); await B.waitForSelector('#stepper'); await B.waitForTimeout(2500);
  const files = await B.evaluate((id) => new Promise((res) => { const r = indexedDB.open('qd-files', 1); r.onsuccess = () => { const out = []; const c = r.result.transaction('files').objectStore('files').openCursor(); c.onsuccess = () => { const x = c.result; if (!x) return res(out); if (String(x.key).startsWith(id + ':')) out.push(x.value.name); x.continue(); }; }; }), a1);
  console.log('FILES IN TAB B', files);
  if (!files.some((n) => /Customer email/.test(n))) errors.push('attached email did not come across to tab B');
  const country = await B.evaluate((id) => JSON.parse(localStorage.getItem('qd.quotes.v1'))[id].shipTo.country, a1);
  if (country !== 'United States') errors.push('older quote not healed when opened in tab B: ' + country);
  // Switching the name shows that person's quotes instead.
  await A.goto(base + '#/'); await A.waitForSelector('#q-me'); await A.selectOption('#q-me', OTHER); await A.waitForTimeout(800);
  const other = (await A.$$eval('.recent-row', (r) => r.map((e) => e.innerText))).filter((t) => t.includes(tag));
  if (other.length !== 1 || !/Someone Else/.test(other[0])) errors.push('other person\'s list: ' + other.join(' | '));
  await b.close();
  console.log(errors.length ? 'FAIL\n' + errors.join('\n') : 'PASS'); process.exit(errors.length ? 1 : 0);
})();
