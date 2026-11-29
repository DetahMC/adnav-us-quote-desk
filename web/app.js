// US Quote Desk: the salesperson-facing app. All business logic lives in
// web/core; this file only collects answers, shows status and hands files out.
import { loadPriceList, priceEntry, allParts, money, longDate, PAYMENT_TERMS, APPROVERS_PRICE, FEE_SETTERS, pct, isAccessory } from './core/pricing.js';
import { parseSalesforceItems } from './core/salesforce.js';
import { newQuote, fromSalesforce, deriveNames, defaultRequestFolder, defaultRequestTitle, todayISO, destination } from './core/model.js';
import { evaluate, contentHash, approvalStatus } from './core/rules.js';
import { buildPackage, sharepointPath } from './core/package.js';
import { loadPackaging, packOrder } from './core/packaging.js';
import { loadLeadTimes, suggestLeadTime, leadTimeSource } from './core/leadtime.js';
import { loadTaxRates, autoTax, taxRatesInfo } from './core/tax.js';
import { US_STATES } from './core/salesforce.js';
import * as store from './core/store.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let SETTINGS = {}; let TEMPLATES = {}; let SERVER = { pdf: false, fedex: false };
let Q = null; let FILES = {};

// ---------------------------------------------------------------- boot
async function boot() {
  const j = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });
  const b = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.arrayBuffer(); }).then((x) => new Uint8Array(x));
  try {
    const [pl, pk, st, tx, lt, bid, calc] = await Promise.all([j('data/pricelist.json'), j('data/packaging.json'), j('data/settings.json'), j('data/tax-rates.json').catch(() => null), j('data/leadtimes.json').catch(() => null), b('templates/bid-template.docx'), b('templates/price-calculator.xlsx')]);
    loadPriceList(pl); loadPackaging(pk); if (tx) loadTaxRates(tx); if (lt) loadLeadTimes(lt);
    SETTINGS = st; TEMPLATES = { bid, calc };
  } catch (e) {
    app.innerHTML = `<div class="banner bad">The quote desk could not load its data files (${esc(e.message)}). Reload the page. If it keeps happening, the site was deployed without the web/data or web/templates folders.</div>`;
    return;
  }
  try { const h = await fetch('api/health').then((r) => (r.ok ? r.json() : {})); SERVER = { pdf: !!h.pdf, fedex: !!h.fedex }; } catch { /* static hosting: no server features */ }
  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const dl = document.createElement('datalist'); dl.id = 'parts';
  dl.innerHTML = allParts().map((p) => `<option value="${esc(p.part)}">${esc(p.list)} · ${money(p.highest)}</option>`).join('');
  document.body.appendChild(dl);
  window.addEventListener('hashchange', route);
  document.addEventListener('click', onClick);
  app.addEventListener('input', onInput);
  app.addEventListener('change', onChange);
  route();
}

function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms); }

function route() {
  const m = /^#\/q\/(.+)$/.exec(location.hash);
  if (m) { const q = store.getQuote(m[1]); if (q) return openQuote(q); }
  Q = null; renderHome();
}

// ---------------------------------------------------------------- home
function renderHome() {
  const qs = store.listQuotes();
  app.innerHTML = `<div class="home">
    <h1>Start a quote</h1>
    <p class="muted">Drop the Salesforce quote PDF and everything else is filled in for you: price, Word quote, calculator, approval email and SharePoint folders.</p>
    <label class="drop" id="drop" tabindex="0">
      <div class="big-ico">&#8679;</div>
      <b>Drop a Salesforce quote PDF here</b>
      <span class="muted">or click to choose the file</span>
      <input type="file" id="sf-file" accept="application/pdf,.pdf" hidden>
    </label>
    <div class="or">No Salesforce quote yet? <button class="btn link" data-action="new-manual">Start one by typing the details</button></div>
    <div class="recent">
      <h2>Your quotes</h2>
      ${qs.length ? qs.map((q) => { const ev = safeEval(q); return `<a class="recent-row" href="#/q/${esc(q.id)}"><div class="grow"><div class="t">${esc(q.customer || 'Untitled quote')} <span class="muted">${esc(q.sfQuote || '')}</span></div><div class="small muted">${esc(q.request || '')} · ${esc(longDate((q.updatedAt || '').slice(0, 10)))}</div></div><div>${ev ? money(ev.calc.total) : ''}</div>${stagePill(q, ev)}</a>`; }).join('') : '<p class="muted">Quotes you start appear here and are saved automatically on this computer.</p>'}
    </div></div>`;
  const drop = $('#drop'); const inp = $('#sf-file');
  inp.addEventListener('change', () => inp.files[0] && importSalesforce(inp.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) importSalesforce(f); });
}
function safeEval(q) { try { return evaluate(q); } catch { return null; } }
function stage(q, ev) {
  const ap = approvalStatus(q);
  if (q.issuedAt && ap.some((a) => a.key === 'bdops' && a.valid)) return ['Sent to customer', 'ok'];
  if (ap.some((a) => a.key === 'bdops' && a.valid)) return ['Approved', 'ok'];
  if (q.submittedHash && q.submittedHash === contentHash(q)) return ['Waiting for approval', 'info'];
  if (q.submittedHash) return ['Changed since review: resend', 'warn'];
  return ev && ev.ready ? ['Ready for review', 'info'] : ['In progress', 'warn'];
}
function stagePill(q, ev) { const [t, c] = stage(q, ev); return `<span class="pill ${c}">${esc(t)}</span>`; }

async function importSalesforce(file) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return toast('That is not a PDF. Choose the Salesforce quote PDF.');
  app.innerHTML = `<div class="home"><div class="banner info"><span class="spinner"></span> Reading ${esc(file.name)}…</div></div>`;
  let bytes, parsed;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await window.pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const items = [];
    for (let p = 1; p <= doc.numPages; p++) { const tc = await (await doc.getPage(p)).getTextContent(); for (const it of tc.items) items.push({ page: p, x: it.transform[4], y: it.transform[5], str: it.str }); }
    parsed = parseSalesforceItems(items);
  } catch (e) {
    renderHome(); return showImportError(`The PDF could not be read (${e.message}). It may be a scanned image or damaged. Start the quote by typing the details instead.`);
  }
  if (!parsed.ok) { renderHome(); return showImportError(parsed.error || `Could not find: ${parsed.missing.join(', ')}. Start the quote by typing the details instead.`); }
  const q = fromSalesforce(parsed.fields, file.name, mySettings());
  q.importNotes = [...parsed.warnings, ...parsed.missing.map((m) => `Not found in the PDF: ${m}. Please fill it in.`)];
  learnFromQuote(q);
  applyMemory(q);
  store.saveQuote(q);
  FILES = { salesforce: { name: file.name, bytes, mime: 'application/pdf' } };
  await store.putFile(q.id, 'salesforce', FILES.salesforce);
  location.hash = `#/q/${q.id}`;
}
function showImportError(msg) { const d = document.createElement('div'); d.className = 'banner bad'; d.textContent = msg; $('.home').prepend(d); }

function mySettings() {
  const p = store.getPrefs();
  return { accountManager: p.me || { name: '', title: '', email: '', phone: '' }, preparedBy: (p.me && p.me.name) || '', rates: SETTINGS.rates || {} };
}
// Remember descriptions and customer details so nobody types them twice.
function learnFromQuote(q) {
  const p = store.getPrefs(); const desc = p.descriptions || {}; const cust = p.customers || {};
  for (const l of q.lines) if (l.part && l.desc) desc[l.part.toUpperCase()] = l.desc;
  if (q.customer) cust[q.customer] = { contact: q.contact, billTo: q.billTo, shipTo: q.shipTo, customerFolder: q.customerFolder, division: q.division };
  store.setPrefs({ descriptions: desc, customers: cust });
}
function applyMemory(q) {
  const p = store.getPrefs();
  for (const l of q.lines) if (l.part && !l.desc && p.descriptions && p.descriptions[l.part.toUpperCase()]) l.desc = p.descriptions[l.part.toUpperCase()];
}

// ---------------------------------------------------------------- quote
async function openQuote(q) {
  Q = q;
  FILES = await store.getFiles(q.id);
  if (!Q.rates) Q.rates = { ...SETTINGS.rates };
  refreshAuto();
  renderQuote();
}
function refreshAuto() {
  const t = autoTax(Q, SETTINGS);
  if (!Q.tax || Q.tax.auto || Q.tax.status === 'unresolved' || Q.tax.status === 'not-collected') Q.tax = t;
}
function save() { learnFromQuote(Q); if (!store.saveQuote(Q)) toast('Could not save on this computer (storage full or blocked). Download the package to keep your work.'); }

function field(path, label, opts = {}) {
  const v = get(Q, path) ?? '';
  const need = opts.need && !String(v).trim();
  const type = opts.type || 'text';
  const sf = opts.sf && Q.source === 'salesforce' && String(v).trim() ? '<span class="from-sf">from Salesforce</span>' : '';
  const inner = opts.options
    ? `<select data-path="${path}" class="${need ? 'need' : ''}">${opts.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`
    : opts.area ? `<textarea data-path="${path}" rows="${opts.rows || 2}" placeholder="${esc(opts.ph || '')}">${esc(Array.isArray(v) ? v.join('\n') : v)}</textarea>`
      : `<input type="${type}" data-path="${path}" value="${esc(v)}" placeholder="${esc(opts.ph || '')}" class="${need ? 'need' : ''}" ${opts.list ? `list="${opts.list}"` : ''} ${opts.step ? `step="${opts.step}"` : ''} ${opts.min !== undefined ? `min="${opts.min}"` : ''}>`;
  return `<label class="f ${opts.cls || 'c6'}">${esc(label)}${opts.optional ? ' <span class="opt">(optional)</span>' : ''}${sf}${inner}${opts.hint ? `<span class="small muted">${opts.hint}</span>` : ''}</label>`;
}
const stateOpts = [['', 'State…'], ...Object.entries(US_STATES).map(([k, v]) => [k, v])];
function addr(prefix, title) {
  return `<div class="c6"><div class="sec">${title}</div><div class="grid" style="margin-top:8px">
    ${field(prefix + '.company', 'Company', { cls: 'c12', need: true, sf: true })}
    ${field(prefix + '.street', 'Street address', { cls: 'c12', area: true, rows: 2, sf: true })}
    ${field(prefix + '.city', 'City', { cls: 'c5', need: true, sf: true })}
    ${field(prefix + '.state', 'State', { cls: 'c4', options: stateOpts, need: true })}
    ${field(prefix + '.zip', 'ZIP', { cls: 'c3', need: true, sf: true })}
  </div></div>`;
}

function renderQuote() {
  const ev = evaluate(Q);
  const c = ev.calc;
  const sfNotes = (Q.importNotes || []);
  const sfShip = (Q.sfShipping || []).length;
  app.innerHTML = `
  <div class="qhead"><div class="grow"><h1>${esc(Q.customer || 'New quote')}</h1><div class="sub">${Q.sfQuote ? 'Salesforce ' + esc(Q.sfQuote) + ' · ' : ''}${Q.source === 'salesforce' ? 'Imported from ' + esc(Q.sourceFileName) : 'Typed in'} · saved automatically</div></div>${stagePill(Q, ev)}</div>
  ${sfNotes.length ? `<div class="banner warn"><b>Check these after import:</b><ul>${sfNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
  ${Q.source === 'salesforce' ? `<div class="banner info">Everything below was read from the Salesforce quote. Prices are re-priced from the FY27 price list${sfShip ? ', and the Salesforce shipping line was dropped because it is priced from Australia' : ''}. Review, answer anything marked in yellow, then download the package.</div>` : ''}
  <div class="layout"><div class="stack">
    ${cardCustomer()}
    ${cardItems(ev)}
    ${cardDelivery(ev)}
    ${cardTax(ev)}
    ${cardUnusual(ev)}
    ${cardFiling(ev)}
  </div><aside class="side" id="side">${sidePanel(ev)}</aside></div>`;
}

function cardCustomer() {
  const doneN = Q.customer && Q.shipTo.zip ? 'done' : '';
  return `<section class="card" id="sec-customer"><div class="hd"><span class="num ${doneN}">1</span><h2>Customer and request</h2></div><div class="bd"><div class="grid">
    ${field('customer', 'Customer legal name (as on their purchase orders)', { cls: 'c6', need: true, sf: true, list: 'customers' })}
    ${field('sfQuote', 'Salesforce quote number', { cls: 'c3', need: true, sf: true })}
    ${field('quoteDate', 'Quote date (the day it is sent)', { cls: 'c3', type: 'date', need: true })}
    ${field('contact.name', 'Customer contact', { cls: 'c3', sf: true })}
    ${field('contact.title', 'Title', { cls: 'c3', optional: true })}
    ${field('contact.email', 'Email', { cls: 'c3', type: 'email', optional: true, hint: 'Used for the customer email' })}
    ${field('contact.phone', 'Phone', { cls: 'c3', optional: true })}
    ${field('request', 'What they asked for (shown as "Request" on the quote)', { cls: 'c8', ph: 'For example RFQ 1234 of 1 December 2026' })}
    ${field('responseDue', 'Answer needed by', { cls: 'c4', type: 'date', optional: true })}
    ${addr('billTo', 'Bill to')}
    ${addr('shipTo', 'Ship to')}
    <div class="c12"><button class="btn link" data-action="ship-same">Ship to the bill-to address</button></div>
  </div>
  <details class="more"><summary>Customer reference, program, DPAS, your contact details</summary><div class="grid" style="margin-top:10px">
    ${field('customerRef', "Customer's own reference or RFQ number", { cls: 'c4', optional: true })}
    ${field('program', 'Program', { cls: 'c4', optional: true, ph: 'N/A' })}
    ${field('dpas', 'DPAS rating', { cls: 'c4', optional: true, ph: 'Not stated in the request' })}
    ${field('accountManager.name', 'Your name (Contacts section)', { cls: 'c3' })}
    ${field('accountManager.title', 'Your title', { cls: 'c3' })}
    ${field('accountManager.email', 'Your email', { cls: 'c3' })}
    ${field('accountManager.phone', 'Your phone', { cls: 'c3', optional: true })}
    <p class="c12 small muted" style="margin:0">Your details are remembered for your next quotes.</p>
  </div></details>
  <datalist id="customers">${Object.keys(store.getPrefs().customers || {}).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
  </div></section>`;
}

function lineNote(l) {
  if (!l.entry) return `<div class="line-note bad">Not on the FY27 price list. Ask Carlos for a price, or check the part number.</div>`;
  const bits = [];
  if (l.vol !== null && l.special === null) bits.push(`<span class="line-note ok">Volume price applied (100+ units): ${money(l.vol)} instead of ${money(l.start)}</span>`);
  if (l.qty >= 100 && l.accessory && l.entry.volume < l.entry.highest) bits.push(`<span class="line-note warn">Accessory: kept at full price (policy)</span>`);
  if (l.special !== null) bits.push(`<span class="line-note ${l.ok ? 'ok' : 'bad'}">Special price ${money(l.special)}${l.approver ? ', approved by ' + esc(l.approver) : ''}</span>`);
  if (l.feePct) bits.push(`<span class="line-note ok">Fee ${l.feePct}% built into the unit price</span>`);
  if (l.sfUnit !== null && l.unit !== null && Math.abs(l.sfUnit - l.unit) > 0.005) bits.push(`<span class="line-note warn">Salesforce had ${money(l.sfUnit)}${l.sfDisc ? ` (${l.sfDisc}% off)` : ''}. The quote uses the policy price; fix Salesforce by hand.</span>`);
  if (!l.ok && l.entry) bits.push(`<span class="line-note bad">${esc(l.check)}</span>`);
  return bits.length ? `<div>${bits.join('<br>')}</div>` : '';
}
function cardItems(ev) {
  const lines = Q.lines.length ? Q.lines : [];
  const byIndex = new Map(ev.calc.lines.map((l) => [l.index, l]));
  let k = -1;
  const rows = lines.map((l, i) => {
    if (String(l.part || '').trim()) k++;
    const cl = String(l.part || '').trim() ? byIndex.get(k) : null;
    const open = l._exc || l.specialPrice || l.fee;
    return `<tr data-line="${i}"><td class="part"><input data-path="lines.${i}.part" list="parts" value="${esc(l.part)}" placeholder="Part number" class="${!l.part ? 'need' : ''}">
        <div data-note="${i}">${cl ? lineNote(cl) : ''}</div></td>
      <td><input data-path="lines.${i}.desc" value="${esc(l.desc)}" placeholder="Description from the datasheet"></td>
      <td><input class="qty" type="number" min="1" step="1" data-path="lines.${i}.qty" value="${esc(l.qty)}"></td>
      <td class="n" data-unit="${i}">${cl && cl.unit !== null ? money(cl.unit) : ''}</td>
      <td class="n" data-ext="${i}">${cl && cl.ext !== null ? money(cl.ext) : ''}</td>
      <td><button class="x" title="Remove line" data-action="del-line" data-i="${i}">&times;</button></td></tr>
      <tr class="exc ${open ? '' : 'hidden'}" data-exc="${i}"><td colspan="6"><div class="grid">
        ${field(`lines.${i}.specialPrice`, 'Approved special unit price (USD)', { cls: 'c4', type: 'number', step: '0.01', optional: true })}
        ${field(`lines.${i}.approver`, 'Approved by', { cls: 'c4', options: [['', 'Choose…'], ...APPROVERS_PRICE.map((a) => [a, a])] })}
        ${field(`lines.${i}.fee`, 'Fee for this line (%)', { cls: 'c4', type: 'number', step: '0.1', optional: true, hint: 'Set by Carlos or Ted' })}
      </div></td></tr>
      <tr class="${open ? 'hidden' : ''}" data-exc-link="${i}"><td colspan="6" style="padding-top:0;border:0"><button class="btn link small" data-action="show-exc" data-i="${i}">Special price or fee for this line</button></td></tr>`;
  }).join('');
  return `<section class="card" id="sec-items"><div class="hd"><span class="num ${ev.calc.lines.length && ev.calc.lines.every((l) => l.ok) ? 'done' : ''}">2</span><h2>Items</h2><span class="grow"></span><span class="small muted">Prices come from the FY27 September price list</span></div><div class="bd">
    <table class="items"><thead><tr><th>Part number</th><th>Description</th><th>Qty</th><th style="text-align:right">Unit price</th><th style="text-align:right">Extended</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <button class="btn" style="margin-top:12px" data-action="add-line">+ Add item</button>
  </div></section>`;
}

function cardDelivery(ev) {
  const c = ev.calc;
  const term = Q.deliveryTerm;
  const choice = (val, title, text) => `<label class="choice ${term === val ? 'on' : ''}"><input type="radio" name="dt" data-path="deliveryTerm" value="${val}" ${term === val ? 'checked' : ''}><b>${title}</b><span>${text}</span></label>`;
  const pack = packOrder(c.lines);
  const shipBlock = term === 'FCA' ? '<p class="small muted" style="margin:10px 0 0">No shipping line. The quote asks for the customer\'s carrier account number on the purchase order.</p>' : `
    <div class="grid" style="margin-top:12px">
      ${field('shipping.amount', term === 'DAP' ? 'Freight, Huntsville to customer, including transit insurance (USD)' : 'Freight, Huntsville to customer (USD)', { cls: 'c5', type: 'number', step: '0.01', need: true })}
      ${field('shipping.source', 'Where the figure came from', { cls: 'c4', options: [['', 'Choose…'], ["Beth Barrett's figure", "Beth Barrett's figure"], ['FedEx account rate', 'FedEx account rate'], ['Other confirmed figure', 'Other confirmed figure']] })}
      <div class="c3" style="align-self:end">${SERVER.fedex ? '<button class="btn" data-action="fedex">Get FedEx rate</button>' : ''}</div>
      <div class="c12 small muted">Packaging from the shipping guide: ${pack.boxes.length ? pack.boxes.map((b) => `${b.count} × ${esc(b.box)} (${b.dims} cm)`).join(', ') + `, about ${pack.totalWeight} kg` : 'none known'}${pack.unknown.length ? `. No packaging data for ${esc(pack.unknown.join(', '))}` : ''}. ${Q.shipping.status !== 'confirmed' ? 'The package includes a ready-to-send freight request to Beth with these details.' : ''}</div>
    </div>`;
  const payOpts = PAYMENT_TERMS.map((p) => [p.value, p.label]);
  return `<section class="card" id="sec-delivery"><div class="hd"><span class="num ${term === 'FCA' || Q.shipping.status === 'confirmed' ? 'done' : ''}">3</span><h2>Delivery and payment</h2></div><div class="bd">
    <div class="choices">
      ${choice('CPT', 'We ship it (CPT)', 'Default. We arrange freight and charge it; risk passes at our dock.')}
      ${choice('FCA', 'Customer collects (FCA)', 'Customer uses its own carrier account, or is in Huntsville.')}
      ${choice('DAP', 'Delivered to site (DAP)', 'Their PO says "FOB Destination" or they ask. We carry the risk.')}
    </div>
    ${Q.sfShippingRaw ? `<p class="small muted" style="margin:8px 0 0">Salesforce said: ${esc(Q.sfShippingRaw)}.</p>` : ''}
    ${shipBlock}
    <div class="grid" style="margin-top:14px">
      ${field('paymentTerms', 'Payment terms', { cls: 'c4', options: payOpts })}
      ${c.paymentDays > 45 ? field('paymentApprover', 'Approved by', { cls: 'c4', need: true, options: [['', 'Choose…'], ...APPROVERS_PRICE.map((a) => [a, a])] }) : ''}
      ${field('leadTime', 'Lead time', { cls: c.paymentDays > 45 ? 'c4' : 'c8', ph: 'For example: 4 to 6 weeks after receipt of order', hint: 'From Chuck Matheny or Elizabeth Gomez' })}
    </div>
    ${leadHint()}
    ${Q.sfPaymentRaw ? `<p class="small muted" style="margin:6px 0 0">Salesforce said: ${esc(Q.sfPaymentRaw)}.</p>` : ''}
    ${Q.dutyFree ? '' : `<div class="tog" style="margin:10px -10px 0"><label><input type="checkbox" data-action="rate-confirm" ${Q.rates.rateConfirmedOn && Q.rates.rateConfirmedOn === Q.quoteDate ? 'checked' : ''}> Beth Barrett confirmed the ${pct(c.dutyRate)} duties and tariffs rate for ${esc(longDate(Q.quoteDate))}</label><div class="hint" style="margin-left:28px">Policy: confirm on every quote date. If it is not ticked, the review email says the rate is unconfirmed and the freight email asks Beth.</div></div>`}
  </div></section>`;
}

function leadHint() {
  const sg = suggestLeadTime(Q.lines);
  if (sg.text && Q.leadTime === sg.text) return `<p class="small muted" style="margin:6px 0 0">From the Salesforce lead-time report (${esc(leadTimeSource().replace(/^.*last modified /, 'updated '))}). Check it with Chuck Matheny or Elizabeth Gomez if the order is unusual.</p>`;
  if (sg.text) return `<p class="small" style="margin:6px 0 0">Lead-time report suggests <b>${esc(sg.text)}</b> (${sg.perLine.map((x) => `${esc(x.part)}: ${x.weeks} wk`).join(', ')}). <button class="btn link" data-action="use-lead" data-v="${esc(sg.text)}">Use this</button></p>`;
  if (sg.ask.length) return `<p class="small muted" style="margin:6px 0 0">The lead-time report has no figure for ${esc(sg.ask.join(', '))} at this quantity ("Consult Ops" or not listed). Ask Chuck Matheny or Elizabeth Gomez.</p>`;
  return '';
}

function cardTax(ev) {
  const t = Q.tax; const c = ev.calc;
  const info = taxRatesInfo();
  const st = Q.shipTo.state;
  const status = {
    confirmed: ['ok', `Confirmed tax of ${money(c.taxConfirmed)} shows as its own line on the quote.`],
    exempt: ['ok', 'Customer is exempt. The quote uses the standard tax wording; keep the exemption certificate on file before shipment.'],
    'not-collected': ['ok', `${t.note}. The quote uses the standard tax wording.`],
    unresolved: ['warn', `Not confirmed yet. The quote uses the standard tax wording ("Prices exclude any applicable state or local sales or use tax…") instead of a tax line, and Troy approves it in the review. Nothing is treated as $0.`],
  }[t.status] || ['warn', ''];
  const est = t.rate ? `<div class="small" style="margin-top:6px">Rate at the ship-to address: <b>${pct(t.rate, 2)}</b> <span class="muted">(${esc(t.source)})</span> · about ${money(c.subtotal * t.rate)} on the equipment. <span class="muted">Estimate only.</span></div>` : (st ? `<div class="small muted" style="margin-top:6px">${info && info.stateCount ? 'No rate on file for this ZIP.' : 'Tax rate tables have not been loaded yet (see the README).'}</div>` : '');
  return `<section class="card" id="sec-tax"><div class="hd"><span class="num ${status[0] === 'ok' ? 'done' : ''}">4</span><h2>Sales tax</h2></div><div class="bd">
    <div class="banner ${status[0] === 'ok' ? 'ok' : 'warn'}" style="margin:0">${esc(status[1])}${est}</div>
    <div class="grid" style="margin-top:12px">
      ${field('tax.status', 'Tax on this quote', { cls: 'c6', options: [['unresolved', 'Not confirmed: use the standard wording'], ['confirmed', 'Finance confirmed an amount'], ['exempt', 'Customer is exempt (certificate)'], ['not-collected', 'We do not collect in this state']] })}
      ${t.status === 'confirmed' ? field('tax.amount', 'Confirmed tax amount (USD)', { cls: 'c3', type: 'number', step: '0.01', need: true }) + field('tax.source', 'Confirmed by', { cls: 'c3', ph: 'Troy Spier' }) : ''}
      ${t.status === 'exempt' ? field('tax.note', 'Exemption (certificate, reason)', { cls: 'c6', ph: 'Resale certificate on file' }) : ''}
    </div></div></section>`;
}

function tog(path, label, hint, inner) {
  const on = !!get(Q, path);
  return `<div class="tog"><label><input type="checkbox" data-path="${path}" ${on ? 'checked' : ''}> ${label}</label>${hint ? `<div class="hint" style="margin-left:28px">${hint}</div>` : ''}${on && inner ? `<div class="more-fields grid">${inner}</div>` : ''}</div>`;
}
function cardUnusual(ev) {
  const termsOn = Q.terms !== 'standard';
  return `<section class="card" id="sec-unusual"><div class="hd"><span class="num done">5</span><h2>Anything unusual?</h2><span class="grow"></span><span class="small muted">Leave all unticked for a routine quote</span></div><div class="bd"><div class="toggles">
    <div class="tog"><label><input type="checkbox" data-action="terms-toggle" ${termsOn ? 'checked' : ''}> The customer sent terms, or we already have agreed terms with them</label>
      ${termsOn ? `<div class="more-fields grid">${field('terms', 'Which applies?', { cls: 'c12', options: [['customer', 'They sent their own terms with this request (terms check by Leah and Alli)'], ['agreed', 'Terms are already agreed with this customer (Leah confirms)']] })}
        ${Q.terms === 'agreed' ? field('agreedTerms', 'Agreed terms: name, revision and date', { cls: 'c8', need: true }) + field('agreedTermsDate', 'Agreed on', { cls: 'c4', type: 'date' }) : ''}
        ${Q.terms === 'customer' ? field('customerTermsDoc', 'Their terms: document name, revision and date', { cls: 'c12', need: true }) + exceptionsEditor() : ''}</div>` : ''}</div>
    ${tog('flowdownsOn', 'The request includes prime contract flowdowns', '', field('flowdowns', 'Clarifications to state in the quote', { cls: 'c12', area: true, ph: 'For example: Flowdowns FAR 52.204-21 and DFARS 252.204-7012 noted; no exceptions.' }))}
    ${tog('dutyFree', 'DFARS 252.225-7013 duty-free entry is flowed down in their purchase order', 'Removes the duties line. Beth and BD Operations confirm eligibility.')}
    ${tog('earlierPrice', 'The customer holds an earlier price from us for these items', '', field('earlierPriceDate', 'Date of that earlier price', { cls: 'c4', type: 'date', need: true }) + `<p class="c8 small muted" style="margin:0;align-self:end">${ev.calc.earlierPriceAgeDays !== null ? `It is ${ev.calc.earlierPriceAgeDays} days old. ` + (ev.calc.earlierPriceAgeDays <= 31 && Q.earlierPriceDate >= '2026-10-01' ? 'It can be honored once: enter it as a special price on the line.' : 'Too old to honor without approval from Mike Cohen, Dominic Day, Troy Spier and Chuck Matheny; quote current pricing unless they approve.') : ''}</p>`)}
    ${tog('feeOn', 'Carlos or Ted set a fee for this quote', 'Added into the unit prices before duties. Never shown as its own line.', field('feeDefault', 'Fee for every line (%)', { cls: 'c4', type: 'number', step: '0.1' }) + field('feeSetBy', 'Set by', { cls: 'c4', need: true, options: [['', 'Choose…'], ...FEE_SETTERS.map((a) => [a, a])] }))}
    ${tog('prototype', 'Includes prototype or development units', 'Adds the prototype terms and routes the quote as a full bid.', field('prototypeProduct', 'Prototype product', { cls: 'c6', need: true, ph: 'Chimera Air Release 2' }))}
    ${tog('budgetary', 'Also show budgetary pricing for planning (not an offer)', '', field('budgetaryText', 'Budgetary quantities and prices', { cls: 'c12', area: true, need: true, ph: '50 units in 2027: $X per unit…' }))}
    ${tog('nonCatalog', 'This is not a routine catalog order', 'Development, services, a data deliverable, a new certification, a formal RFP, a white paper or a multi-year agreement. Makes it a full bid.', field('nonCatalogReason', 'What makes it non-routine?', { cls: 'c12' }))}
    ${tog('acceptanceBlock', "The customer's documents require a signature or acceptance block", '')}
  </div></div></section>`;
}
function exceptionsEditor() {
  const ex = Q.exceptions || [];
  return `<div class="c12"><div class="sec" style="margin-bottom:6px">Exceptions (from the terms check)</div>${ex.map((e, i) => `<div class="grid" style="margin-bottom:8px">
    ${field(`exceptions.${i}.clause`, 'Clause', { cls: 'c3' })}${field(`exceptions.${i}.change`, 'Requested change', { cls: 'c4' })}${field(`exceptions.${i}.reason`, 'Reason', { cls: 'c4' })}<div class="c1" style="align-self:end"><button class="x" data-action="del-exc" data-i="${i}">&times;</button></div></div>`).join('')}
    <button class="btn link" data-action="add-exc">+ Add exception</button> <span class="small muted">Leave empty until Leah and Alli's terms check comes back; the quote marks them "to be completed".</span></div>`;
}

function cardFiling(ev) {
  const docs = Object.entries(FILES).filter(([k]) => k.startsWith('doc:'));
  return `<section class="card" id="sec-filing"><div class="hd"><span class="num done">6</span><h2>SharePoint filing</h2><span class="grow"></span><span class="small muted">Filled in for you</span></div><div class="bd"><div class="grid">
    ${field('customerFolder', 'Customer folder', { cls: 'c4' })}
    ${field('division', 'Division folder', { cls: 'c4' })}
    ${field('requestFolder', 'Request folder', { cls: 'c4' })}
    <p class="c12 small muted" style="margin:0">Destination: <b>${esc(sharepointPath(Q))}</b>. The ZIP holds this exact folder tree with all nine numbered folders and every file in place.</p>
    <div class="c12"><div class="sec" style="margin-bottom:6px">Documents the customer sent (go in folder 03 and attach to the review email)</div>
      ${docs.map(([k, f]) => `<div class="small">${esc(f.name)} <button class="btn link small danger" data-action="del-doc" data-k="${esc(k)}">remove</button></div>`).join('') || '<div class="small muted">None added.</div>'}
      <label class="btn" style="margin-top:8px">Add documents<input type="file" multiple hidden data-action="add-docs"></label></div>
  </div></div></section>`;
}

function sidePanel(ev) {
  const c = ev.calc;
  const needs = [...ev.blockers.map((b) => ['bad', b.text, b.field]), ...ev.questions.map((x) => [x.soft ? 'info' : 'warn', x.text, x.field])];
  const ap = approvalStatus(Q);
  const hash = contentHash(Q);
  return `
  <section class="card total"><div class="small muted">Quote total</div><div class="amt">${money(c.total)}</div>
    <table>
      <tr><td>Equipment</td><td class="n">${money(c.subtotal)}</td></tr>
      <tr><td>${Q.dutyFree ? 'Duties and tariffs (duty-free)' : `Duties and tariffs ${pct(c.dutyRate)}`}</td><td class="n">${money(c.duties)}</td></tr>
      <tr><td>Sales tax</td><td class="n">${Q.tax.status === 'confirmed' ? money(c.tax) : '<span class="muted">wording</span>'}</td></tr>
      <tr><td>Shipping</td><td class="n">${Q.deliveryTerm === 'FCA' ? '<span class="muted">none (FCA)</span>' : Q.shipping.status === 'confirmed' ? money(c.shippingQuoted) : '<span class="pill warn">needed</span>'}</td></tr>
      ${c.costOfMoney > 0 ? `<tr><td>Cost of money</td><td class="n">${money(c.costOfMoney)}</td></tr>` : ''}
      <tr class="t"><td>Total</td><td class="n">${money(c.total)}</td></tr>
    </table>
    ${c.over1M ? '<div class="banner warn" style="margin:10px 0 0">Over US$1 million: the US President approves at Gate 4.</div>' : ''}
  </section>
  <section class="card">
    <div class="box">${ev.ready ? '<span class="pill ok">Ready for review</span>' : `<span class="pill warn">${ev.blockers.length} to finish</span>`} <span class="small muted">${ev.path === 'quick' ? 'Quick-turn quote' : 'Full bid path'}</span>
      ${needs.length ? `<ul class="status-list" style="margin-top:8px">${needs.map(([k, t, f]) => `<li><span class="dot ${k}"></span><button class="btn link" data-action="goto" data-field="${esc(f)}">${esc(t)}</button></li>`).join('')}</ul>` : '<p class="small" style="margin:8px 0 0">Every check passes.</p>'}
    </div>
    <div class="box">
      <button class="btn primary big" data-action="download-zip">Download everything (.zip)</button>
      <div class="small muted" style="margin-top:6px">${ev.ready ? 'Word quote, Excel calculator, ' + (SERVER.pdf ? 'PDF, ' : '') + 'emails with attachments, SharePoint folders.' : 'You can download now. Items still open are listed in the approval email, so nothing is hidden.'}</div>
      <div class="files">
        <button class="btn" data-action="preview">Preview quote</button>
        <button class="btn" data-action="dl" data-what="docx">Word</button>
        <button class="btn" data-action="dl" data-what="xlsx">Excel</button>
        <button class="btn" data-action="dl" data-what="pdf">PDF</button>
        <button class="btn" data-action="dl" data-what="review">Review email</button>
        <button class="btn" data-action="dl" data-what="customer">Customer email</button>
      </div>
      <div class="small muted" style="margin-top:8px">Version ${hash}. Files are built from the current details every time, so they are never out of date.</div>
    </div>
    <div class="box"><h3>Approvals</h3>
      <p class="small muted" style="margin:4px 0 6px">Tick only when you have the approval email. Changing the quote afterwards voids it.</p>
      ${approvalRows(ev, ap)}
    </div>
    ${ev.info.length ? `<div class="box"><h3>Handled for you</h3><ul class="status-list">${ev.info.map((i) => `<li><span class="dot ok"></span><span>${esc(i)}</span></li>`).join('')}</ul></div>` : ''}
  </section>
  <button class="btn ghost danger" data-action="delete-quote">Delete this quote</button>`;
}
function approvalRows(ev, ap) {
  const rows = [{ key: 'bdops', what: 'BD Operations approved (sales@adnav.us)' }, { key: 'gate4', what: ev.approvals[1].what.replace(/ \(.*$/, '') + ': ' + ev.approvals[1].who }, ...ev.approvals.slice(2).map((a, i) => ({ key: 'x' + i + ':' + a.what.slice(0, 40), what: `${a.what}: ${a.who}` }))];
  return rows.map((r) => {
    const rec = ap.find((a) => a.key === r.key);
    const void_ = rec && !rec.valid;
    return `<div class="approval"><input type="checkbox" data-action="approve" data-key="${esc(r.key)}" ${rec && rec.valid ? 'checked' : ''}><div>${esc(r.what)}${rec ? `<div class="small ${void_ ? 'void' : 'muted'}">${void_ ? 'Void: the quote changed after this approval. Get it approved again.' : `Recorded ${esc(longDate(rec.date))}${rec.by ? ' by ' + esc(rec.by) : ''}`}</div>` : ''}</div></div>`;
  }).join('') + `<div class="approval"><input type="checkbox" data-action="issued" ${Q.issuedAt ? 'checked' : ''}><div>Sent to the customer${Q.issuedAt ? `<div class="small muted">${esc(longDate(Q.issuedAt.slice(0, 10)))}</div>` : ''}</div></div>`;
}

// ---------------------------------------------------------------- state updates
function get(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function set(o, path, v) { const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] ??= /^\d+$/.test(k) ? [] : {}), o); t[last] = v; }

function coerce(path, el) {
  if (el.type === 'checkbox') return el.checked;
  if (/\.street$/.test(path)) return el.value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (/lines\.\d+\.qty$/.test(path)) return el.value === '' ? '' : Number(el.value);
  if (/lines\.\d+\.part$/.test(path)) return el.value.toUpperCase().trim();
  return el.value;
}
const STRUCTURAL = /^(deliveryTerm|paymentTerms|terms|tax\.status|dutyFree|earlierPrice|feeOn|prototype|budgetary|nonCatalog|acceptanceBlock|flowdownsOn|shipTo\.state)$/;

function onInput(e) {
  const el = e.target; const path = el.dataset.path; if (!path || !Q) return;
  if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT') return; // handled on change
  apply(path, coerce(path, el));
  if (/^lines\.\d+\.part$/.test(path)) { const i = Number(path.split('.')[1]); const p = store.getPrefs(); const d = p.descriptions && p.descriptions[Q.lines[i].part]; if (d && !Q.lines[i].desc) { Q.lines[i].desc = d; const di = app.querySelector(`[data-path="lines.${i}.desc"]`); if (di) di.value = d; } }
  if (path === 'customer') { const mem = (store.getPrefs().customers || {})[el.value]; if (mem && !Q.shipTo.zip) { Object.assign(Q, JSON.parse(JSON.stringify({ contact: mem.contact, billTo: mem.billTo, shipTo: mem.shipTo, customerFolder: mem.customerFolder, division: mem.division }))); return renderKeep(); } }
  updateLive();
}
function onChange(e) {
  const el = e.target;
  if (el.dataset.action === 'add-docs') return addDocs(el.files);
  if (el.dataset.action === 'terms-toggle') { Q.terms = el.checked ? 'customer' : 'standard'; afterChange(); return renderKeep(); }
  if (el.dataset.action === 'approve') return approve(el.dataset.key, el.checked);
  if (el.dataset.action === 'rate-confirm') { Q.rates.rateConfirmedOn = el.checked ? Q.quoteDate : ''; save(); return renderKeep(); }
  if (el.dataset.action === 'issued') { Q.issuedAt = el.checked ? new Date().toISOString() : ''; save(); return renderKeep(); }
  const path = el.dataset.path; if (!path || !Q) return;
  // Text fields were already applied on "input"; re-applying on blur would
  // redraw the page under the user's next click.
  if (el.tagName !== 'SELECT' && !['checkbox', 'radio', 'date'].includes(el.type) && !STRUCTURAL.test(path)) return;
  apply(path, coerce(path, el));
  if (path === 'feeOn' && !el.checked) { Q.feeDefault = ''; Q.feeSetBy = ''; }
  if (path === 'flowdownsOn' && !el.checked) Q.flowdowns = '';
  if (path === 'tax.status') Q.tax.auto = false;
  if (path === 'shipping.source' && el.value && Q.shipping.amount !== '') Q.shipping.status = 'confirmed';
  if (STRUCTURAL.test(path) || el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio') { afterChange(); renderKeep(); } else updateLive();
}
function apply(path, v) {
  set(Q, path, v);
  if (path === 'shipping.amount') Q.shipping.status = v === '' ? 'unresolved' : 'confirmed';
  if (path === 'tax.amount') Q.tax.auto = false;
  if (/^(shipTo\.(zip|state))$/.test(path)) refreshAuto();
  if (path === 'accountManager.name' || path.startsWith('accountManager.')) { store.setPrefs({ me: Q.accountManager }); Q.preparedBy = Q.accountManager.name; }
  if (/^(customer|sfQuote|customerRef|lines\.0\.part|lines\.\d+\.qty)$/.test(path)) autoNames();
  afterChange();
}
// Names follow the data until a person edits them.
function autoNames() {
  if (!Q._namesEdited) { Q.customerFolder = ''; Q.division = ''; Q.requestFolder = ''; if (!Q._requestEdited) Q.request = ''; deriveNames(Q); }
}
function afterChange() { save(); }
function renderKeep() { const y = window.scrollY; const a = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.path; renderQuote(); window.scrollTo(0, y); if (a) { const el = app.querySelector(`[data-path="${CSS.escape(a)}"]`); if (el) el.focus(); } }

function updateLive() {
  const ev = evaluate(Q);
  let k = -1;
  Q.lines.forEach((l, i) => {
    if (!String(l.part || '').trim()) return; k++;
    const cl = ev.calc.lines.find((x) => x.index === k);
    const u = app.querySelector(`[data-unit="${i}"]`), x = app.querySelector(`[data-ext="${i}"]`), n = app.querySelector(`[data-note="${i}"]`);
    if (u) u.textContent = cl && cl.unit !== null ? money(cl.unit) : '';
    if (x) x.textContent = cl && cl.ext !== null ? money(cl.ext) : '';
    if (n) n.innerHTML = cl ? lineNote(cl) : '';
  });
  const side = $('#side'); const html = sidePanel(ev);
  if (side._html !== html) { side.innerHTML = html; side._html = html; }
  for (const el of app.querySelectorAll('input[data-path]')) {
    const p = el.dataset.path;
    if (['customer', 'sfQuote', 'quoteDate', 'billTo.company', 'billTo.city', 'billTo.zip', 'shipTo.company', 'shipTo.city', 'shipTo.zip', 'shipping.amount', 'agreedTerms', 'customerTermsDoc', 'prototypeProduct', 'earlierPriceDate'].includes(p)) el.classList.toggle('need', !String(el.value).trim());
  }
  for (const id of ['customerFolder', 'division', 'requestFolder', 'request']) { const el = app.querySelector(`[data-path="${id}"]`); if (el && document.activeElement !== el) el.value = Q[id] || ''; }
}

// ---------------------------------------------------------------- actions
async function onClick(e) {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action;
  if (b.tagName === 'INPUT' && b.type !== 'button') return; // file inputs and checkboxes use change
  if (a === 'new-manual') { const q = newQuote(mySettings()); q.lines = [{ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }]; store.saveQuote(q); location.hash = `#/q/${q.id}`; return; }
  if (!Q && !['close-preview', 'print-preview'].includes(a)) return;
  switch (a) {
    case 'add-line': Q.lines.push({ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }); save(); renderKeep(); app.querySelector(`[data-path="lines.${Q.lines.length - 1}.part"]`)?.focus(); break;
    case 'del-line': Q.lines.splice(Number(b.dataset.i), 1); autoNames(); save(); renderKeep(); break;
    case 'show-exc': Q.lines[Number(b.dataset.i)]._exc = true; save(); renderKeep(); break;
    case 'ship-same': Q.shipTo = { ...JSON.parse(JSON.stringify(Q.billTo)) }; refreshAuto(); save(); renderKeep(); break;
    case 'add-exc': (Q.exceptions ||= []).push({ clause: '', change: '', reason: '' }); save(); renderKeep(); break;
    case 'del-exc': Q.exceptions.splice(Number(b.dataset.i), 1); save(); renderKeep(); break;
    case 'del-doc': delete FILES[b.dataset.k]; await store.delFile(Q.id, b.dataset.k); renderKeep(); break;
    case 'use-lead': Q.leadTime = b.dataset.v; save(); renderKeep(); break;
    case 'goto': gotoField(b.dataset.field); break;
    case 'download-zip': await withBuild(b, (out) => download(out.zipBytes, out.zipName, 'application/zip')); break;
    case 'dl': await withBuild(b, (out) => downloadOne(out, b.dataset.what)); break;
    case 'preview': await withBuild(b, (out) => showPreview(out)); break;
    case 'close-preview': $('#preview').close(); break;
    case 'print-preview': window.print(); break;
    case 'fedex': await fedexRate(b); break;
    case 'delete-quote': if (confirmDelete()) { store.deleteQuote(Q.id); location.hash = '#/'; } break;
  }
}
function confirmDelete() { return window.confirm('Delete this quote from this computer? Downloaded files are not affected.'); }
function gotoField(f) {
  const map = { lines: 'sec-items', shipTo: 'sec-customer', shipping: 'sec-delivery', paymentApprover: 'sec-delivery', leadTime: 'sec-delivery', rateConfirmedOn: 'sec-delivery', feeSetBy: 'sec-unusual', earlierPriceDate: 'sec-unusual', agreedTerms: 'sec-unusual', customerTermsDoc: 'sec-unusual', prototypeProduct: 'sec-unusual' };
  let el = app.querySelector(`[data-path="${CSS.escape(f || '')}"]`) || app.querySelector(`[data-path^="${CSS.escape(f || '')}."]`);
  if (!el && /^line-(\d+)$/.test(f || '')) el = app.querySelectorAll('tr[data-line]')[Number(f.split('-')[1])];
  if (!el) el = document.getElementById(map[f] || 'sec-customer');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (el.focus) setTimeout(() => el.focus(), 350);
}

async function addDocs(list) {
  for (const f of list) { const k = 'doc:' + Date.now() + ':' + f.name; FILES[k] = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || 'application/octet-stream' }; await store.putFile(Q.id, k, FILES[k]); }
  renderKeep();
}

function approve(key, on) {
  Q.approvals = (Q.approvals || []).filter((a) => a.key !== key);
  if (on) {
    const by = window.prompt('Who approved it? (as written in the approval email)') || '';
    Q.approvals.push({ key, by, date: todayISO(), hash: contentHash(Q) });
  }
  save(); renderKeep();
}

async function serverPdf(docx) {
  const r = await fetch('api/pdf', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: docx });
  if (!r.ok) throw new Error(await r.text());
  return new Uint8Array(await r.arrayBuffer());
}
const BUILD = { hash: null, out: null };
async function build() {
  const h = contentHash(Q) + ':' + Object.keys(FILES).join(',');
  if (BUILD.hash === h && BUILD.out) return BUILD.out;
  const env = { JSZip: window.JSZip, DOMParser, XMLSerializer, bidTemplate: TEMPLATES.bid, calcTemplate: TEMPLATES.calc, directory: SETTINGS.directory || {}, toPdf: SERVER.pdf ? serverPdf : null };
  const attachments = { salesforcePdf: FILES.salesforce || null, customerDocs: Object.entries(FILES).filter(([k]) => k.startsWith('doc:')).map(([, f]) => f) };
  const out = await buildPackage(Q, env, attachments);
  if (out.leftovers.length) console.warn('Template text not resolved:', out.leftovers);
  BUILD.hash = h; BUILD.out = out;
  return out;
}
async function withBuild(btn, fn) {
  const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Building…';
  try { const out = await build(); await fn(out); if (out.pdfError) toast('The PDF could not be made on the server, so it was left out. Use Preview > Print to save one.'); }
  catch (e) { console.error(e); toast(`Something went wrong building the files: ${e.message}. Your quote is saved; press the button again to retry.`, 7000); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}
function download(bytes, name, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  if (/\.zip$/.test(name) && !Q.submittedHash) { /* nothing */ }
}
async function downloadOne(out, what) {
  if (what === 'docx') return download(out.quoteDocx, out.names.quoteDocx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (what === 'xlsx') return download(out.calcXlsx, out.names.calc, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (what === 'pdf') { if (out.quotePdf) return download(out.quotePdf, out.names.quotePdf, 'application/pdf'); await showPreview(out); toast('Choose "Save as PDF" in the print dialog.'); setTimeout(() => window.print(), 600); return; }
  if (what === 'review') { Q.submittedHash = contentHash(Q); save(); updateLive(); const e = out.emlFiles[0]; return download(e.bytes, e.name, 'message/rfc822'); }
  if (what === 'customer') { const e = out.emlFiles.find((x) => /customer/i.test(x.name)); return download(e.bytes, e.name, 'message/rfc822'); }
}
async function showPreview(out) {
  const body = $('#preview-body'); body.innerHTML = '';
  $('#preview-note').textContent = `Version ${out.version}`;
  $('#preview').showModal();
  await window.docx.renderAsync(new Blob([out.quoteDocx]), body, null, { inWrapper: true, ignoreLastRenderedPageBreak: true, experimental: true });
}

async function fedexRate(btn) {
  const pack = packOrder(evaluate(Q).calc.lines);
  if (!pack.boxes.length) return toast('No packaging data for these items, so FedEx cannot be asked. Use the freight request to Beth.');
  btn.disabled = true;
  try {
    const r = await fetch('api/fedex/rate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zip: Q.shipTo.zip, state: Q.shipTo.state, city: Q.shipTo.city, residential: false, boxes: pack.boxes, declaredValue: evaluate(Q).calc.subtotal }) }).then((x) => x.json());
    if (!r.ok) throw new Error(r.error || 'no rates');
    const best = r.rates.find((x) => /GROUND/.test(x.service)) || r.rates[0];
    Q.shipping = { status: 'confirmed', amount: best.amount, source: `FedEx account rate, ${best.serviceName}, ${todayISO()}`, note: r.rates.map((x) => `${x.serviceName}: ${money(x.amount)}`).join('; ') };
    save(); renderKeep(); toast(`FedEx ${best.serviceName}: ${money(best.amount)}`);
  } catch (e) { toast(`FedEx did not return a rate (${e.message}). Use the freight request to Beth.`, 6000); }
  finally { btn.disabled = false; }
}

boot();
