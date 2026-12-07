// A salesperson finished a quote that was started before 1 Dec (older saved shape, a phone line read as the
// ship-to country), sent it, refreshed the home page and did not see it under "Your quotes" (7 Dec 2026).
// Seeds three other quotes waiting on BD Ops, stores the new quote the old way, takes it all the way to Sent,
// refreshes, and checks it is listed first as Sent next to the other three.
// Usage: node tests/e2e/sent-listed.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const path = require('path'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 }, acceptDownloads: true }); await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } })); // never change the real settings
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + ' ' + (e.stack||'').split('\n')[1])); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const dl = async (sel, name) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(sel)]); const p = `${out}/${d.suggestedFilename()}`; await d.saveAs(p); console.log('DL', name, d.suggestedFilename()); return p; };
  const go = async (s) => { await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/' + s)); await page.waitForTimeout(2500); };
  await page.goto(base); await page.waitForSelector('#drop');
  await page.setInputFiles('#sf-file', path.resolve(__dirname, '../fixtures/Q-030347.pdf'));
  await page.waitForSelector('#stepper', { timeout: 30000 }); await page.waitForTimeout(4000);
  // Store it the way a quote started in late November was saved, plus three other quotes waiting on BD Ops.
  const QID = await page.evaluate(() => location.hash.split('/')[2]);
  await page.evaluate((id) => {
    const all = JSON.parse(localStorage.getItem('qd.quotes.v1')); const q = all[id];
    q.createdAt = '2026-11-28T16:00:00.000Z'; q.quoteDate = '2026-11-28'; delete q.shipContact; q.billTo.company = '';
    q.shipTo.country = 'Phone: +1-858-735-2197';
    for (const [n, name] of [[1, 'Other Co A'], [2, 'Other Co B'], [3, 'Other Co C']]) {
      const o = JSON.parse(JSON.stringify(q)); o.id = 'q_seed000' + n; o.customer = name; o.sfQuote = 'Q-03040' + n; o.submittedHash = 'x'; o.updatedAt = '2026-12-04T1' + n + ':00:00.000Z'; all[o.id] = o;
    }
    localStorage.setItem('qd.quotes.v1', JSON.stringify(all));
  }, QID);
  await page.goto(base); await page.waitForTimeout(1500); await page.goto(`${base}#/q/${QID}/customer`); await page.reload(); await page.waitForSelector('#stepper'); await page.waitForTimeout(4000);
  await page.waitForSelector('[data-action="use-street"]', { timeout: 20000 }); console.log('ADDRESS', await page.$eval('[data-action="use-street"]', (e) => e.closest('.note').innerText)); await page.click('[data-action="use-street"]'); await page.waitForTimeout(8000);
  await page.fill('[data-path="shipContact.email"]', 'debora.bourgeois@example.com');
  // No default sender: the salesperson picks who the quote is from.
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  if (await page.$('#own_role')) await page.selectOption('#own_role', 'Account Executive');
  if (await page.$('#own_email')) await page.fill('#own_email', 'sales.person@example.com');
  if (await page.$('#own_phone')) await page.fill('#own_phone', '256-555-0100');
  if (await page.$('[data-action="save-owner"]')) { await page.click('[data-action="save-owner"]'); await page.waitForTimeout(800); }
  // Nothing is picked for the salesperson: they choose the deal type, and see that the Salesforce PDF has no defense wording.
  if (await page.$('.deal.on')) errors.push('a document or deal type was picked for the salesperson');
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(400);
  await page.click('.deals [data-action="deal"][data-v="defense"]'); await page.waitForTimeout(400);
  await go('items');
  // The salesperson can correct the boxes for this quote, and go back to the guide's boxes.
  { await page.click('#pack-card [data-action="boxes-edit"]'); await page.waitForTimeout(600);
    await page.click('#pack-card [data-action="box-add"]'); await page.waitForTimeout(600);
    await page.selectOption('#bx_1', 'Large'); await page.waitForTimeout(600); await page.fill('#bn_1', '2'); await page.press('#bn_1', 'Tab'); await page.waitForTimeout(800);
    const t = (await page.$eval('#pack-card', (e) => e.innerText)).replace(/\s+/g, ' '); console.log('BOXES BY HAND', t.slice(0, 260));
    if (!/Boxes set by hand/.test(t) || !/The packaging guide gives/.test(t)) errors.push('box editor not shown: ' + t.slice(0, 200));
    if (!/\d+ × Large|"Large"/.test(t) && (await page.$eval('#bx_1', (e) => e.value)) !== 'Large') errors.push('hand-set box not kept');
    await page.click('#pack-card [data-action="boxes-auto"]'); await page.waitForTimeout(600);
    if (/Boxes set by hand/.test(await page.$eval('#pack-card', (e) => e.innerText))) errors.push('could not go back to the guide boxes'); }
  await go('delivery');
  // CPT comes from the Salesforce quote, and says so.
  if (!/Salesforce quote: "CPT/.test(await page.$eval('#step', (e) => e.innerText))) errors.push('delivery term source not shown');
  await page.waitForTimeout(9000); await settleTax(page, errors, { rate: '7', source: 'Mississippi DOR rate lookup, 30 Nov 2026 (test)' });
  await go('questions');
  await page.click('label.choice:has(input[data-action="set-terms"][value="standard"])'); await page.waitForTimeout(300);
  for (const k of ['flowdownsOn']) { await page.click(`[data-action="yn"][data-k="${k}"][data-v="no"]`); await page.waitForTimeout(300); }
  await go('review'); await page.waitForTimeout(4000); await page.screenshot({ path: `${out}/review.png`, fullPage: true });
  { const st = await page.$eval('#step', (e) => e.innerText.replace(/\s+/g, ' ').slice(0, 300)); console.log('REVIEW', st); if (!/The quotation is complete/.test(st)) errors.push('Leidos quotation not complete: ' + st);
    // The Census correction of the ZIP must reach the billing address too (billing = shipping is on).
    if (/39532/.test(await page.$eval('#step', (e) => e.innerText))) errors.push('billing address kept the old ZIP 39532 after the Census correction'); }
  await dl('[data-action="dl"][data-what="docx"]', 'docx'); await dl('[data-action="dl"][data-what="xlsx"]', 'xlsx'); await dl('[data-action="dl"][data-what="pdf"]', 'pdf');
  await go('approval'); await page.waitForTimeout(2500);
  // Steven, 30 Nov: Send stays locked until the folders are in SharePoint, the review email is out and approvals are in.
  { const nav = await page.$eval('.step-nav', (e) => e.innerText.replace(/\s+/g, ' ')); const dis = await page.$('.step-nav button[disabled]'); console.log('GATE', nav); if (!dis) errors.push('Continue to send was not locked before filing'); }
  await go('send'); await page.waitForTimeout(800); { const h = await page.evaluate(() => location.hash); if (!/\/approval$/.test(h)) errors.push('Send step opened before filing: ' + h); } await go('approval'); await page.waitForTimeout(2000);
  await page.click('[data-action="task-open"][data-id="review"]'); await page.waitForTimeout(300); if (await page.$('[data-action="dl"][data-what="review"]')) errors.push('Review email offered before the folders were placed'); await page.click('[data-action="task-open"][data-id="folders"]'); await page.waitForTimeout(300);
  if (await page.$('[data-action="download-zip"][data-task]')) errors.push('folders download offered before the folder question was answered'); await page.click('[data-action="filing"][data-k="where"][data-v="newCustomer"]'); await page.waitForTimeout(500);
  // Sean, 4 Dec: each answer downloads exactly the one folder to drag, and shows where it goes.
  { const JSZip = require('jszip'); const want = { site: 'Leidos Long Beach', revision: 'AdNav_Leidos_Q030347_Quote.docx', back: 'Leidos' };
    for (const v of ['site', 'revision', 'back']) {
      if (v === 'back') { await page.click('[data-action="filing"][data-k="where"][data-v=""]'); await page.waitForTimeout(400); if ((await page.$$('.seg [data-k="where"]')).length !== 2) errors.push('folder question is not just Yes and No'); }
      await page.click(`[data-action="filing"][data-k="where"][data-v="${v === 'back' ? 'newCustomer' : v}"]`); await page.waitForTimeout(600);
      await (await page.$('.task.open')).screenshot({ path: `${out}/filing-${v}.png` });
      const p = await dl('[data-action="download-zip"][data-task]', 'drag-' + v); const z = await JSZip.loadAsync(fs.readFileSync(p)); const tops = [...new Set(Object.keys(z.files).map((k) => k.split('/')[0]))];
      console.log('DRAG', v, tops.join(' | '), '|', (await page.$eval('.task.open ol.do', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 160));
      if (!tops.includes(want[v]) || tops.some((t) => /Emails|START HERE/.test(t)) || (v !== 'revision' && tops.length !== 1)) errors.push(`drag download for ${v}: ${tops.join(', ')}`);
      if (Math.max(...Object.keys(z.files).map((k) => k.length)) > 190) errors.push('path too long in drag download for ' + v);
    } }
  await dl('[data-action="download-zip"][data-task]', 'zip'); await page.click('[data-action="placed"]'); await page.waitForTimeout(500); await dl('[data-action="dl"][data-what="review"]', 'review');
  const keys = await page.$$eval('[data-appr-by]', (els) => els.map((e) => e.dataset.apprBy));
  for (const k of keys) { { const el = await page.$(`[data-appr-by="${k}"]`); if (await el.evaluate((e) => e.tagName === 'SELECT')) await el.selectOption({ index: 1 }); } await page.click(`[data-action="approve"][data-key="${k}"]`); await page.waitForTimeout(500); }
  await page.screenshot({ path: `${out}/approved.png`, fullPage: true });
  // Once every approval task is done, Continue to send unlocks without leaving the page.
  if (await page.$('.step-nav button[disabled]')) errors.push('Continue to send still locked after every approval task was done');
  await go('send'); await page.waitForTimeout(2000); await page.screenshot({ path: `${out}/send.png`, fullPage: true });
  console.log('SEND', (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 600));
  // Sean, 3 Dec: the customer email is optional; downloading the PDF completes the task.
  if (!(await page.$('[data-action="dl"][data-what="customer"].link'))) errors.push('draft customer email is not the small optional link');
  await dl('[data-action="dl"][data-what="bank"]', 'bank'); await dl('[data-action="dl"][data-what="pdf"]', 'pdf-send'); await page.waitForTimeout(800);
  { const z = await dl('[data-action="dl"][data-what="folder07"]', '07'); const JSZip = require('jszip'); const zz = await JSZip.loadAsync(fs.readFileSync(z)); const names = Object.keys(zz.files); console.log('07 ZIP', names.join(' | '));
    if (names.some((n) => /\.eml$/.test(n))) errors.push('07 zip still files the drafted email as sent'); }
  await page.waitForTimeout(500);
  // Update Salesforce: the numbers to type in, with the new price beside what Salesforce had.
  { const t = (await page.$eval('table.sf-nums', (e) => e.innerText)).replace(/\s+/g, ' '); console.log('SALESFORCE', t);
    if (!/GC-POE-CABLE-20M 1 \$179\.45 \(Salesforce has \$160\.00\)/.test(t) || !/Shipping 1 \$33\.23/.test(t) || !/Sales tax 1 \$14\.89/.test(t) || !/Total \$227\.57/.test(t)) errors.push('Salesforce numbers wrong: ' + t);
    if (await page.$('[data-action="copy-sf"], [data-path="missionTag"]')) errors.push('old copy/opportunity items still on the Send step'); }
  await page.screenshot({ path: `${out}/8-finish.png`, fullPage: true });
  await page.click('[data-action="issued"]'); await page.waitForTimeout(500);
  await page.goto(base + '#/'); await page.reload(); await page.waitForSelector('.recent'); await page.waitForTimeout(1500); await page.screenshot({ path: `${out}/home-after-sent.png` });
  { const rows = await page.$$eval('.recent-row', (els) => els.map((e) => ({ href: e.getAttribute('href'), t: e.innerText.replace(/\s+/g, ' ') })));
    rows.forEach((r) => console.log('ROW', r.href, '|', r.t));
    if (rows.length !== 4) errors.push('expected 4 quotes listed, got ' + rows.length);
    if (!rows[0] || !rows[0].href.includes(QID) || !/Sent/.test(rows[0].t)) errors.push('sent quote not listed first as Sent'); }
  console.log(errors.length ? 'FAIL\n' + errors.join('\n') : 'PASS'); await b.close(); process.exit(errors.length ? 1 : 0);
})();
