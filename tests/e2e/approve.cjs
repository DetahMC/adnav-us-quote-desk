// 8 Dec 2026 (Sean): one review email asks BD Operations, Mike Cohen (special price) and Finance (net terms) at once.
// The review copy carries what was asked, marked PENDING APPROVAL; one Approved press makes the final quote.
// This builds a quote with an asked-for special price and net terms, files it, downloads the review email,
// presses Approved with a different price from Mike, and checks the final files, the 06/07 download and Send.
// Usage: node tests/e2e/approve.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs'); const JSZip = require('jszip');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-approve'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const txt = async () => (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ');
  let n = 0;
  const dl = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click(sel)]); const p = `${out}/${++n} ${d.suggestedFilename()}`; await d.saveAs(p); return [p, d.suggestedFilename()]; };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  const open = async (id) => { const t = await page.$(`.task-hd[data-id="${id}"][aria-expanded="false"]`); if (t) { await t.click(); await page.waitForTimeout(600); } };
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Sam Rivera <sam.rivera@example.com>\nSubject: Quote request\n\nHi, please quote 2 x GC2-POE for our San Diego site.\n\nThanks,\nSam Rivera\nBuyer\n(555) 555-0100\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(2500);
  await page.fill('[data-path="shipTo.company"]', 'Example Approvals Test LLC');
  const street = page.locator('[data-path="shipTo.street"]'); await street.click(); await street.fill('');
  await street.pressSequentially('12555 High Bluff Drive, San Diego, CA 92130', { delay: 15 }); await page.waitForTimeout(3000);
  await page.click('[data-action="use-typed"]'); await page.waitForTimeout(9000);
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(300);
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(300);
  // Products: a special price asked for, not approved yet.
  await go('items');
  const list = Number((await page.$eval('[data-unit="0"]', (e) => e.innerText)).replace(/[$,]/g, ''));
  const asked = Math.round(list * 0.9 * 100) / 100; const given = Math.round(list * 0.95 * 100) / 100;
  await page.click('[data-action="show-exc"][data-i="0"]'); await page.waitForTimeout(500);
  await page.fill('[data-path="lines.0.specialPrice"]', String(asked)); await page.press('[data-path="lines.0.specialPrice"]', 'Tab'); await page.waitForTimeout(500);
  await page.selectOption('[data-path="lines.0.approver"]', 'Not yet'); await page.waitForTimeout(1200);
  const unitShown = Number((await page.$eval('[data-unit="0"]', (e) => e.innerText)).replace(/[$,]/g, ''));
  if (unitShown !== asked) errors.push(`review copy unit ${unitShown}, expected the asked ${asked}`);
  await page.screenshot({ path: `${out}/1 products - asked price.png` });
  // Delivery: net terms asked for in the same email.
  await go('delivery');
  if (!(await page.$('label.choice.on input[data-path="deliveryTerm"]'))) await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])');
  await page.waitForTimeout(15000); await settleTax(page, errors, { useSuggested: true, rate: '7.75', source: 'CDTFA rate lookup' });
  await page.selectOption('[data-path="paymentTerms"]', 'Net 30'); await page.waitForTimeout(800);
  await page.fill('[data-path="paymentApprover"]', 'Not yet: ask Finance'); await page.press('[data-path="paymentApprover"]', 'Tab'); await page.waitForTimeout(800);
  await go('questions'); await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(300);
  for (const k of ['leadTimeOn']) { const e = await page.$(`[data-action="yn"][data-k="${k}"][data-v="no"]`); if (e) { await e.click(); await page.waitForTimeout(300); } }
  await go('review'); await page.waitForTimeout(4000); if (!/is complete/.test(await txt())) errors.push('quote not complete: ' + (await txt()).slice(0, 400));
  // File the review copy, send it for review.
  await go('approval'); await page.click('[data-action="filing"][data-k="where"][data-v="newCustomer"]'); await page.waitForTimeout(500);
  const [zp] = await dl('[data-action="download-zip"][data-task]');
  const first = Object.keys((await JSZip.loadAsync(fs.readFileSync(zp))).files);
  if (!first.some((e) => /06 [^/]+\/AdNav_[^/]+_Quote_PENDING\.docx$/.test(e))) errors.push('06 has no _PENDING quote: ' + first.filter((e) => e.includes('06 ')).join(', '));
  await page.click('[data-action="placed"]'); await page.waitForTimeout(800);
  await open('review'); const [rp] = await dl('[data-action="dl"][data-what="review"]');
  const eml = fs.readFileSync(rp, 'latin1');
  if (!/Quote_PENDING\.pdf|Quote_PENDING\.docx/.test(eml)) errors.push('review email attachments are not the _PENDING copy');
  if (!/marked PENDING APPROVAL/.test(eml.replace(/=\r?\n/g, ''))) errors.push('review email does not say the copy is marked pending');
  // The approval comes back: Mike gave a different price.
  await page.waitForTimeout(1000); await open('approvals');
  const before = await txt(); if (!/press Approved/.test(before)) errors.push('no Approved press shown: ' + before.slice(0, 400));
  await page.fill('[data-appr-by="bdops"]', 'Alli Martin');
  await page.fill('[data-pend-price="0"]', String(given));
  await page.screenshot({ path: `${out}/2 approval - before.png` });
  await page.click('[data-action="approve"][data-key="bdops"]'); await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/3 approval - after.png` });
  const after = await txt();
  if (!/Approved by Alli Martin/.test(after)) errors.push('approval not recorded: ' + after.slice(0, 400));
  if (/Put the files in SharePoint[^]*After/.test('') ) {}
  // Send: open, the quote PDF is the final one.
  await go('send'); const s = await txt();
  if (/Not ready to send yet|Waiting for approval/.test(s)) errors.push('Send is not open: ' + s.slice(0, 300));
  await page.screenshot({ path: `${out}/4 send.png` });
  const [pp, pname] = await dl('[data-action="dl"][data-what="pdf"]');
  if (/PENDING/.test(pname)) errors.push('final PDF still named pending: ' + pname);
  if (/PENDING APPROVAL/.test(fs.readFileSync(pp, 'latin1'))) errors.push('final PDF still carries the watermark');
  await open('folder07');
  const s7 = await txt(); if (!/NOT CURRENT/.test(s7)) errors.push('07 task does not say NOT CURRENT for the review copy');
  const [z7, n7] = await dl('[data-action="dl"][data-what="folder07"]');
  const e7 = Object.keys((await JSZip.loadAsync(fs.readFileSync(z7))).files);
  console.log('07 download', n7, e7);
  if (!e7.some((e) => /^06 [^/]+\/AdNav_[^/]+_Quote\.docx$/.test(e))) errors.push('07 download has no final 06 quote');
  if (!e7.some((e) => /^07 [^/]+\/AdNav_[^/]+_Quote\.pdf$/.test(e))) errors.push('07 download has no sent copy');
  const g4 = e7.find((e) => /Gate4_Record/.test(e)); const g4t = g4 ? await (await JSZip.loadAsync(fs.readFileSync(z7))).file(g4).async('string') : '';
  if (!new RegExp(`special price \\$${given.toLocaleString('en-US', { minimumFractionDigits: 2 }).replace(/[.$]/g, '\\$&')} approved by Mike Cohen \\(asked`).test(g4t)) errors.push('Gate 4 record misses the approved price: ' + g4t.slice(0, 600));
  if (!/Net terms Net 30: approved by Troy Spier/.test(g4t)) errors.push('Gate 4 record misses the net terms approval');
  fs.writeFileSync(`${out}/gate4.txt`, g4t);
  console.log('\nERRORS', errors); await b.close(); process.exit(errors.length ? 1 : 0);
})();
