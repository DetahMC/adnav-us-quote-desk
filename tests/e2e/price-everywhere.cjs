// Sean, 4 Dec 2026: "make sure the calculator is giving the right prices everywhere on the website".
// For every Calculator v12 part, in batches of 15 (the calculator's line rows), with quantities 1, 150 and 7:
//  - Prices tab: unit, total and subtotal as shown;
//  - "Start a quote with these" -> Products step: unit and line total as shown;
//  - the site's own code and templates (served by the site) build the quotation, the budgetary estimate, the
//    calculator workbook, the PDF (the site's PDF service) and the review email; every unit, line total and
//    the grand total must be in them.
// The workbooks are saved for an independent recalculation (tests/verify/recalc-check.py).
// Usage: node tests/e2e/price-everywhere.cjs [base-url] [output-folder] <truth.json: { part: [unitPriceColumnH, ...] }>
const { chromium } = require('playwright'); const fs = require('fs'); const { execFileSync } = require('child_process');
(async () => {
  const base = (process.argv[2] || 'http://localhost:8091/').replace(/\/?$/, '/'); const out = process.argv[3] || 'out/e2e-prices-all'; fs.mkdirSync(out, { recursive: true });
  const truth = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] }); const page = await ctx.newPage();
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const num = (t) => { const s = String(t || '').replace(/[^0-9.]/g, ''); return s ? Number(s) : null; };
  const r2 = (n) => Math.round(n * 100) / 100;
  const all = Object.keys(truth); const priced = all.filter((p) => typeof truth[p][0] === 'number'); const unpriced = all.filter((p) => typeof truth[p][0] !== 'number');
  const qtyOf = (i) => [1, 150, 7][i % 3];
  const stats = { prices: 0, products: 0, docx: 0, estimate: 0, pdf: 0, email: 0, workbooks: 0 }; const expected = {};
  const lastB = Number(process.env.BATCHES || 99);
  for (let bi = 0; bi * 15 < all.length && bi < lastB; bi++) {
    const batch = all.slice(bi * 15, bi * 15 + 15);
    await page.goto(base + '#/prices'); await page.evaluate(() => sessionStorage.removeItem('qd-prices')); await page.reload(); await page.waitForSelector('[data-price="0.part"]', { timeout: 90000 });
    for (let i = 0; i < batch.length; i++) {
      if (i) await page.click('[data-action="price-add"]');
      await page.fill(`[data-price="${i}.part"]`, batch[i]); await page.fill(`[data-price="${i}.qty"]`, String(qtyOf(i))); await page.press(`[data-price="${i}.qty"]`, 'Tab');
    }
    await page.waitForTimeout(600);
    let sub = 0;
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i]; const h = truth[p][0]; const u = num(await page.textContent(`[data-price-unit="${i}"]`)); const e = num(await page.textContent(`[data-price-ext="${i}"]`));
      if (typeof h !== 'number') { if (u !== null) errors.push(`Prices tab: ${p} is not priced in v12 but shows ${u}`); continue; }
      stats.prices++; sub = r2(sub + r2(h * qtyOf(i)));
      if (u !== h || e !== r2(h * qtyOf(i))) errors.push(`Prices tab: ${p} x${qtyOf(i)} shows ${u} / ${e}, v12 ${h} / ${r2(h * qtyOf(i))}`);
    }
    const shownSub = num(await page.textContent('#price-sub')); if (shownSub !== sub && !batch.some((p) => unpriced.includes(p))) errors.push(`Prices tab subtotal batch ${bi}: ${shownSub} vs ${sub}`);
    if (bi === 0) { await page.click('[data-action="price-copy"]'); await page.waitForTimeout(300); const clip = await page.evaluate(() => navigator.clipboard.readText()); fs.writeFileSync(`${out}/copied-prices.txt`, clip);
      for (let i = 0; i < batch.length; i++) { const h = truth[batch[i]][0]; if (typeof h === 'number' && !clip.includes(batch[i]) ) errors.push('copied text lacks ' + batch[i]); if (typeof h === 'number' && !clip.includes(h.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))) errors.push(`copied text lacks the unit price of ${batch[i]}`); } }
    console.log(`batch ${bi}: Prices tab read`);
    // Products step of a quote started from these rows.
    await page.click('[data-action="price-quote"]'); await page.waitForSelector('#stepper');
    // The Products step opens once the Customer step is finished: fill it the way a salesperson would have.
    await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(200);
    await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(200);
    await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(500);
    const qid = page.url().split('/q/')[1].split('/')[0]; await page.goto(base + '#/'); await page.waitForTimeout(800);
    await page.evaluate((id) => { const all = JSON.parse(localStorage.getItem('qd.quotes.v1')); const q = all[id];
      const addr = { company: 'Verify Co', street: ['1 Test St'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' };
      Object.assign(q, { customer: 'Verify Co', docType: 'quotation', dealType: 'commercial', shipTo: addr, billTo: { ...addr }, contact: { name: 'Pat Buyer', title: 'Buyer', email: 'pat@verify.example', phone: '' }, shipContact: { name: 'Pat Buyer', title: '', email: '', phone: '' } });
      all[id] = q; localStorage.setItem('qd.quotes.v1', JSON.stringify(all)); }, qid);
    await page.goto(base + `#/q/${qid}/items`); await page.reload(); await page.waitForTimeout(2000);
    if (!/\/items$/.test(page.url()) || !(await page.$('[data-unit="0"]'))) { errors.push(`Products step did not open (batch ${bi}): ` + (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 200)); }
    for (let i = 0; i < batch.length; i++) {
      const p = batch[i]; const h = truth[p][0]; if (typeof h !== 'number') continue;
      const u = num(await page.textContent(`[data-unit="${i}"]`, { timeout: 2000 }).catch(() => '')); const e = num(await page.textContent(`[data-ext="${i}"]`, { timeout: 2000 }).catch(() => '')); stats.products++;
      if (u !== h || e !== r2(h * qtyOf(i))) errors.push(`Products step: ${p} x${qtyOf(i)} shows ${u} / ${e}, v12 ${h}`);
    }
    console.log(`batch ${bi}: Products step read`);
    // Documents, built by the site's own code and templates.
    const lines = batch.filter((p) => priced.includes(p)).map((p, i) => ({ part: p, qty: qtyOf(i) }));
    const res = await page.evaluate(async ({ lines, base }) => {
      const [{ buildPackage }, { newQuote }, { money }] = await Promise.all([import(base + 'core/package.js'), import(base + 'core/model.js'), import(base + 'core/pricing.js')]);
      const bin = async (u) => new Uint8Array(await (await fetch(base + u)).arrayBuffer());
      const env = { JSZip: window.JSZip, DOMParser, XMLSerializer, bidTemplate: await bin('templates/bid-template.docx'), estimateTemplate: await bin('templates/estimate-template.docx'), calcTemplate: await bin('templates/price-calculator.xlsx'), bankLetter: await bin('templates/bank-letter.pdf'), directory: {},
        toPdf: async (docx) => { const r = await fetch(base + 'api/pdf', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: docx }); if (!r.ok) throw new Error(await r.text()); return new Uint8Array(await r.arrayBuffer()); } };
      const mk = (docType) => { const q = newQuote({}); Object.assign(q, { customer: 'Verify Co', sfQuote: 'Q-TEST', quoteDate: '2026-12-04', docType, dealType: 'commercial', terms: 'standard', deliveryTerm: 'CPT', taxExempt: 'no', paymentTerms: 'Net 30', shipping: { status: 'confirmed', amount: 125.5 }, tax: { status: 'calculated', rate: 0.0825, jurisdiction: 'Austin, Texas', source: 'test' }, accountManager: { name: 'Test Person' } });
        q.shipTo = { company: 'Verify Co', street: ['1 Test St'], city: 'Austin', state: 'TX', zip: '78701', country: 'United States', phone: '' }; q.contact = { name: 'Pat Buyer', title: '', email: 'pat@verify.example', phone: '' };
        q.lines = lines.map((l) => ({ ...l, desc: '', specialPrice: '', approver: '', fee: '', accessory: null })); return q; };
      const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
      const o = await buildPackage(mk('quotation'), env); const est = await buildPackage(mk('estimate'), { ...env, toPdf: null });
      const c = o.ev.calc;
      return { text: o.quoteText, estText: est.quoteText, review: o.emails[0].text, pdf: o.quotePdf ? b64(o.quotePdf) : '', pdfError: String(o.pdfError || ''), xlsx: b64(o.calcXlsx),
        calc: { lines: c.lines.map((l) => ({ part: l.part, unit: l.unit, ext: l.ext })), subtotal: c.subtotal, ship: c.shippingQuoted, tax: c.tax, total: c.total }, m: { total: money(c.total), subtotal: money(c.subtotal), tax: money(c.tax) }, mu: c.lines.map((l) => [money(l.unit), money(l.ext)]) };
    }, { lines, base });
    const name = `batch-${String(bi).padStart(2, '0')}.xlsx`; fs.writeFileSync(`${out}/${name}`, Buffer.from(res.xlsx, 'base64')); expected[name] = res.calc; stats.workbooks++;
    let pdfText = ''; if (res.pdf) { fs.writeFileSync(`${out}/batch-${bi}.pdf`, Buffer.from(res.pdf, 'base64')); pdfText = execFileSync('pdftotext', ['-layout', `${out}/batch-${bi}.pdf`, '-']).toString(); } else errors.push(`no PDF for batch ${bi}: ${res.pdfError}`);
    const flat = (t) => t.replace(/\s+/g, ' ');
    lines.forEach((l, i) => {
      const h = truth[l.part][0]; const c = res.calc.lines[i];
      if (c.unit !== h || c.ext !== r2(h * l.qty)) errors.push(`calculation: ${l.part} ${c.unit}/${c.ext} vs v12 ${h}`);
      const [mu, me] = res.mu[i]; const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const row = new RegExp(`${esc(l.part)} \\|[^\\n]*\\| ${l.qty} \\| ${esc(mu)} \\| ${esc(me)}`);
      if (row.test(res.text)) stats.docx++; else errors.push(`quotation document: no line "${l.part} ... ${l.qty} ... ${mu}"`);
      if (row.test(res.estText)) stats.estimate++; else errors.push(`estimate document: no line "${l.part} ... ${l.qty} ... ${mu}"`);
      if (pdfText) { if (flat(pdfText).includes(mu.replace('$', '')) && flat(pdfText).includes(me.replace('$', ''))) stats.pdf++; else errors.push(`PDF: ${l.part} ${mu} / ${me} not found`); }
    });
    for (const [k, v] of Object.entries(res.m)) { if (!res.text.includes(v)) errors.push(`quotation document lacks ${k} ${v} (batch ${bi})`); if (pdfText && !flat(pdfText).includes(v.replace('$', ''))) errors.push(`PDF lacks ${k} ${v} (batch ${bi})`); }
    if (res.review.includes(res.m.total)) stats.email++; else errors.push(`review email lacks the total ${res.m.total} (batch ${bi})`);
    console.log(`batch ${bi}: ${batch.length} parts, total ${res.m.total}, errors so far ${errors.length}`);
  }
  fs.writeFileSync(`${out}/expected.json`, JSON.stringify(expected));
  console.log('CHECKED', JSON.stringify(stats), 'unpriced:', unpriced.join(', '));
  console.log('ERRORS', errors.length ? errors : []); await b.close();
})();
