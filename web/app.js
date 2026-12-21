// US Quote Desk: the salesperson-facing app. A guided, step-by-step flow.
// All business logic lives in web/core; this file asks only the questions a
// person can answer, runs the automatic lookups (sales tax, freight,
// packing) and hands the finished files out.
import { calculate, loadPriceList, allParts, nearParts, makerPart, normalizePart, productName, isAccessory, money, longDate, PAYMENT_TERMS, APPROVERS_PRICE, REQUEST_APPROVAL, FEE_SETTERS, FINANCE_APPROVERS, FINANCE_PENDING, FINANCE_ON_ACCOUNT, isPendingName, pct } from './core/pricing.js';
import { parseSalesforceItems, US_STATES } from './core/salesforce.js';
import { parseTypedAddress, buildingStyleNumber } from './core/address-typed.js';
import { looksGarbled, ocrLinesToItems } from './core/ocr-items.js';
import { newQuote, fromSalesforce, fromEmail, deriveNames, healAddresses, partyName, customerName, todayISO, stateName, quoteRef, destination } from './core/model.js';
import { parseRequestEmail } from './core/intake.js';
import { zipStates, zipStateMismatch, zipStatesText } from './core/zipstate.js';
import { evaluate, contentHash, DEAL_TYPES, dealEvidence, REVIEW_TO, DELIVERY, isDestinationTerm, COST_OF_MONEY_BY, pendingItems, approvePending } from './core/rules.js';
import { scanText, scanFileName } from './core/evidence.js';
import { msgText } from './core/msg.js';
import { buildPackage, sharepointPath, approvalKey, isApproved, safe, NUMBERED_FOLDERS, filingWhere, filedHash, versionNo, folderNames as folderNamesOf, pathCheck, SHAREPOINT_HOME, FOLDER_USE, sameVersion } from './core/package.js';
window.NUMBERED_FOLDERS = NUMBERED_FOLDERS;
import { loadPackaging, packOrder, quotePacking, boxesText, setPackagingOverrides, packagingInfo, guideGroupFor } from './core/packaging.js';
import { deriveTax, collects } from './core/tax.js';
import { SHIPPING_TAX, shippingTaxBase } from './core/shipping-tax.js';
import { TAX_STATES, TAX_GENERAL, taxStateInfo } from './core/tax-states.js';
import * as store from './core/store.js';
import { renderTradeShows, leaveTradeShows } from './tradeshows.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
// Policy v2 section 7: a budgetary estimate is never called a quote.
const isEst = () => !!Q && Q.docType === 'estimate';
const noun = () => (!Q ? 'quote' : Q.docType === 'estimate' ? 'estimate' : Q.docType === 'quotation' ? 'quotation' : 'quotation or estimate');
let DEFAULTS = {}; let SHARED = {}; let CFG = {}; let TEMPLATES = {};
let SERVER = { ok: false, pdf: false, settings: 'none' };
let Q = null; let FILES = {}; let STEP = 'customer';

const STEPS = [
  { id: 'customer', title: 'Customer', sub: 'Quotation or estimate, and who for' },
  { id: 'items', title: 'Products', sub: 'Parts and quantities' },
  { id: 'delivery', title: 'Delivery and tax', sub: 'Shipping, payment, sales tax' },
  { id: 'questions', title: 'Wording', sub: 'Terms and optional lines' },
  { id: 'review', title: 'Preview', sub: 'Read the finished document' },
  { id: 'approval', title: 'File and approve', sub: 'SharePoint and BD Operations' },
  { id: 'send', title: 'Send', sub: 'Email the customer' },
];
const stepIndex = (id) => STEPS.findIndex((s) => s.id === id);
function stepOf(field) {
  const f = String(field || '');
  if (/^nonCatalog/.test(f)) return 'customer';
  if (/^(deliveryTerm|deliveryDoc|residential|taxExempt|shipTax|shipOptional|shipCost|costOfMoney|paymentApprover|bethFreight)/.test(f)) return 'delivery';
  if (/^(docType|dealType|customer$|customerRef|customerFolder|sfQuote|quoteDate|shipTo|billTo|contact|shipContact|owner|accountManager|request|responseDue|program|dpas)/.test(f)) return 'customer';
  if (/^(lines|line-|extraQtys)/.test(f)) return 'items';
  if (/^(shipping|paymentApprover|tax)/.test(f)) return 'delivery';
  return 'questions';
}

// ------------------------------------------------------------------ boot
async function boot() {
  const j = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });
  const b = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.arrayBuffer(); }).then((x) => new Uint8Array(x));
  try {
    const [pl, pk, st, bid, estimate, calc, bank] = await Promise.all([j('data/pricelist.json'), j('data/packaging.json'), j('data/settings.json'), b('templates/bid-template.docx'), b('templates/estimate-template.docx'), b('templates/price-calculator.xlsx'), b('templates/bank-letter.pdf').catch(() => null)]);
    loadPriceList(pl); loadPackaging(pk);
    DEFAULTS = st; TEMPLATES = { bid, estimate, calc, bank };
  } catch (e) {
    app.innerHTML = `<div class="page narrow"><div class="note bad"><div>The quote desk could not load its data files (${esc(e.message)}). Reload the page. If it keeps happening, tell whoever looks after the site.</div></div></div>`;
    return;
  }
  try { const h = await fetch('api/health').then((r) => (r.ok ? r.json() : null)); if (h && h.ok) SERVER = { ...h, ok: true }; } catch { /* static hosting */ }
  store.useServer(!!(SERVER.ok && SERVER.quotes));
  await loadShared();
  watchForUpdates();
  // Quotes waiting to go to the site are sent before the page is hidden or closed.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') store.flushPushes(); });
  window.addEventListener('pagehide', () => store.flushPushes());
  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  initPartCombo();
  window.addEventListener('hashchange', route);
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', onSuggKey);
  // Leaving the street box closes its list (a click on a suggestion lands first: see the mousedown below).
  // A part number is checked against the calculator once the salesperson leaves the box, never mid-typing.
  document.addEventListener('focusout', (e) => { const d = e.target?.dataset || {}; if (/^lines\.\d+\.part$/.test(d.path || '') || /\.part$/.test(d.price || '')) setTimeout(() => { if (d.price) livePrices(); else if (Q && $('#step')) refresh(); }, 0); });
  document.addEventListener('focusout', (e) => { const m = /^(shipTo|billTo)\.street$/.exec(e.target?.dataset?.path || ''); if (m) setTimeout(() => { if (document.activeElement?.dataset?.path !== e.target.dataset.path) closeSugg(m[1]); }, 150); });
  document.addEventListener('mousedown', (e) => { if (e.target.closest?.('.sugg')) e.preventDefault(); });
  route();
}

async function loadShared() {
  if (SERVER.ok) { try { const r = await fetch('api/config').then((x) => x.json()); if (r.ok) { SHARED = r.data || {}; await restoreShared(); } } catch { /* keep defaults */ } }
  mergeCfg();
}
// The free host forgets saved settings when it restarts. Every browser keeps a
// copy of the last settings it saw and puts back anything newer than what the
// server has, so owners, titles and saved customers survive a restart as long
// as anyone who used the site comes back. No account or password needed.
const MIRROR = 'qd-shared-settings';
// The copy only ever grows: a server that answers with less (an empty store, a failed read, 3 Dec 2026) can
// never wipe what this browser remembers. Owners are merged person by person; customers and saved parts key by
// key; any other section the server lacks is kept from the old copy.
function mirrorShared() {
  try {
    let old = null; try { old = JSON.parse(localStorage.getItem(MIRROR) || 'null'); } catch { /* none */ }
    const out = { ...SHARED };
    if (old && typeof old === 'object') {
      for (const [k, v] of Object.entries(old)) {
        if (v == null) continue;
        if (out[k] == null) { out[k] = v; continue; }
        if (k === 'owners' && Array.isArray(v) && Array.isArray(out[k])) out[k] = mergeOwners(out[k], v, true);
        else if ((k === 'customers' || k === 'catalog') && typeof v === 'object') out[k] = { ...v, ...out[k] };
      }
      out._updated = { ...(old._updated || {}), ...(SHARED._updated || {}) };
    }
    localStorage.setItem(MIRROR, JSON.stringify(out));
  } catch { /* private mode */ }
}
async function restoreShared() {
  let mine = null; try { mine = JSON.parse(localStorage.getItem(MIRROR) || 'null'); } catch { /* none */ }
  const at = (d, k) => ((d._updated || {})[k] || {}).at || '';
  // Owners are merged person by person, never replaced: a browser that has not seen the saved list (a new
  // laptop, a cleared browser) must never be able to wipe the people another browser still remembers.
  // People are never deleted, only taken out of the list (active: false), so a merge cannot bring anyone back.
  if (mine && Array.isArray(mine.owners) && mine.owners.length) {
    const server = Array.isArray(SHARED.owners) ? SHARED.owners : [];
    const merged = mergeOwners(server, mine.owners, at(SHARED, 'owners') >= at(mine, 'owners'));
    if (JSON.stringify(merged) !== JSON.stringify(server)) {
      try {
        const newest = [at(SHARED, 'owners'), at(mine, 'owners')].sort().pop();
        const r = await fetch('api/config/owners', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: merged, by: ((mine._updated || {}).owners || {}).by || 'restored', restoredAt: newest }) });
        const j = await r.json().catch(() => ({})); if (r.ok && j.ok) SHARED = j.data || SHARED;
      } catch { /* try again next visit */ }
    }
  }
  for (const k of ['company', 'tax', 'shipping', 'packaging', 'rates', 'customers', 'catalog']) {
    if (!mine || mine[k] == null) continue;
    const merge = ['customers', 'catalog'].includes(k);
    const missing = merge ? Object.fromEntries(Object.entries(mine[k]).filter(([key]) => !(SHARED[k] || {})[key])) : null;
    if (merge ? !Object.keys(missing).length : SHARED[k] != null && at(mine, k) <= at(SHARED, k)) continue;
    try {
      const r = await fetch(`api/config/${k}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(merge ? { merge: missing } : { value: mine[k], by: ((mine._updated || {})[k] || {}).by || 'restored', restoredAt: at(mine, k) }) });
      const j = await r.json().catch(() => ({})); if (r.ok && j.ok) SHARED = j.data || SHARED;
    } catch { /* try again next visit */ }
  }
  mirrorShared();
}
/** One owner list from two: everyone in either; for someone in both, the newer copy, with blanks filled from the older. */
function mergeOwners(a, b, aNewer) {
  const key = (o) => o.id || String(o.name || '').trim().toLowerCase();
  const [newer, older] = aNewer ? [a, b] : [b, a];
  const out = newer.map((o) => { const x = older.find((y) => key(y) === key(o)); if (!x) return o; const m = { ...o }; for (const [k, v] of Object.entries(x)) if ((m[k] === '' || m[k] == null) && v !== '' && v != null) m[k] = v; return m; });
  for (const o of older) if (!out.some((x) => key(x) === key(o) || String(x.name || '').trim().toLowerCase() === String(o.name || '').trim().toLowerCase())) out.push(o);
  return out;
}
function mergeCfg() {
  const s = SHARED;
  CFG = {
    directory: DEFAULTS.directory || {},
    owners: s.owners || DEFAULTS.owners || [],
    company: { ...DEFAULTS.company, ...(s.company || {}) },
    rates: { ...DEFAULTS.rates, ...(s.rates || {}) },
    tax: { ...DEFAULTS.tax, ...(s.tax || {}) },
    shipping: { ...DEFAULTS.shipping, ...(s.shipping || {}) },
    packaging: s.packaging || { overrides: {} },
    customers: s.customers || {},
    catalog: s.catalog || {},
  };
  CFG.company.secondContact = { name: '', title: '', email: '', ...(CFG.company.secondContact || {}) };
  setPackagingOverrides(CFG.packaging.overrides || {});
}
async function saveShared(section, body) {
  if (!SERVER.ok) { toast('Settings can only be saved when the site runs on its server.'); return false; }
  const headers = { 'Content-Type': 'application/json' };
  const pw = sessionGet('adminPw'); if (pw) headers['X-Admin-Password'] = pw;
  try {
    const r = await fetch(`api/config/${section}`, { method: 'PUT', headers, body: JSON.stringify({ ...body, by: (currentOwner() || {}).name || '' }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403) { const p = window.prompt('Changing settings needs the admin password.'); if (p) { sessionSet('adminPw', p); return saveShared(section, body); } return false; }
    if (!r.ok || !j.ok) { toast(`Could not save: ${j.error || r.status}`, 6000); return false; }
    SHARED = j.data || SHARED; mirrorShared(); mergeCfg(); return true;
  } catch (e) { toast(`Could not save: ${e.message}`, 6000); return false; }
}
const sessionGet = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const sessionSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } };
// One job title per person, typed freely. The list only suggests titles already in use.
const ownerTitle = (o) => (o && (o.title || o.role)) || '';
const titleList = () => `<datalist id="titles">${[...new Set([...(CFG.owners || []).map(ownerTitle), 'Account Manager', 'Account Executive', 'Sales Development Representative'].filter(Boolean))].map((t) => `<option value="${esc(t)}">`).join('')}</datalist>`;
const catalogDesc = (part) => (CFG.catalog || {})[String(part || '').toUpperCase()] || (store.getPrefs().descriptions || {})[String(part || '').toUpperCase()] || '';
function currentOwner() {
  const os = (CFG.owners || []).filter((o) => o.active !== false);
  const mine = store.getPrefs().ownerId;
  return os.find((o) => o.id === mine) || os.find((o) => o.isDefault) || os[0] || null;
}

// A page left open keeps running the code it loaded. When the site is updated, an open page saves
// the quote and reloads itself: when it comes back into view, on the next step, or within 2 minutes
// while nobody is typing. Without this a fix stays invisible until someone reloads by hand.
let BUILD_SEEN = '';
async function currentBuild() {
  try { const r = await fetch('api/version', { cache: 'no-store' }); return r.ok ? (await r.json()).version || '' : ''; } catch { return ''; }
}
async function checkForUpdate(force) {
  const v = await currentBuild();
  if (!v) return;
  if (!BUILD_SEEN) { BUILD_SEEN = v; return; }
  if (v === BUILD_SEEN) return;
  const busy = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.visibilityState === 'visible';
  if (busy && !force) return;
  save(); store.flushPushes();
  sessionStorage.setItem('qd-updated', '1');
  location.reload();
}
function watchForUpdates() {
  checkForUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(true); });
  window.addEventListener('focus', () => checkForUpdate(true));
  window.addEventListener('pageshow', (e) => { if (e.persisted) checkForUpdate(true); }); // back button restores the old page
  window.addEventListener('hashchange', () => checkForUpdate(true));
  setInterval(() => checkForUpdate(false), 120000);
  if (sessionStorage.getItem('qd-updated')) { sessionStorage.removeItem('qd-updated'); setTimeout(() => toast('The Quote Desk was updated. Your quote is saved.'), 500); }
}
function toast(msg, ms = 3600) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms); }

function route() {
  const h = location.hash;
  const tab = h.startsWith('#/settings') ? 'settings' : h.startsWith('#/prices') ? 'prices' : h.startsWith('#/trade-shows') ? 'tradeshows' : 'quotes';
  document.querySelectorAll('.top-nav a').forEach((a) => a.classList.toggle('on', a.dataset.nav === tab));
  leaveTradeShows();
  if (tab === 'tradeshows') { Q = null; return renderTradeShows({ app, toast, download, owners: () => CFG.owners || [] }); }
  if (tab === 'prices') { Q = null; return renderPrices(); }
  let m = /^#\/q\/([^/]+)(?:\/([a-z]+))?$/.exec(h);
  if (m) {
    const q = store.getQuote(m[1]); if (q) return openQuote(q, m[2]);
    // A quote saved from another browser or computer: fetch the site's list once, then open it.
    const id = m[1], st = m[2];
    if (!route.fetched?.has(id)) { (route.fetched ||= new Set()).add(id); app.innerHTML = '<div class="page narrow"><p class="muted">Opening the quote…</p></div>'; store.syncQuotes().then(() => { if (location.hash === h) { const q2 = store.getQuote(id); if (q2) openQuote(q2, st); else { Q = null; renderHome(); } } }); return; }
  }
  m = /^#\/settings(?:\/([a-z]+))?$/.exec(h);
  if (m) { Q = null; return renderSettings(m[1] || 'owners'); }
  Q = null; renderHome();
}

// ------------------------------------------------------------------ prices (Sean, 2 Dec)
// A quick price check: part numbers and quantities give the Calculator v12 unit prices, with the
// duty already inside (and any fee, when one is set), exactly as a quote would show them. No tax or shipping.
let PRICES = null;
// The example part in the part box. Current products only (Sean, 2 Dec: CERTUS-EVO-EK is end of life even
// though Calculator v12 still prices it), and only if v12 still lists it, so the hint can never show a
// part the desk cannot price. tests/examples.test.mjs checks every one is in v12.
const EXAMPLE_PARTS = ['BOREAS-D90-MX5-BLK', 'GC2-POE', 'CERTUS-MINI-D'];
const examplePart = () => { const have = new Set(allParts().map((x) => x.part)); return EXAMPLE_PARTS.find((p) => have.has(p)) || ''; };
function priceRows() {
  if (!PRICES) { try { PRICES = JSON.parse(sessionStorage.getItem('qd-prices') || 'null'); } catch { PRICES = null; } }
  if (!PRICES || !Array.isArray(PRICES) || !PRICES.length) PRICES = [{ part: '', qty: 1 }];
  return PRICES;
}
function savePrices() { try { sessionStorage.setItem('qd-prices', JSON.stringify(PRICES)); } catch { /* private window */ } }
function priceCalc() {
  const q = newQuote({}); q.rates = { ...q.rates, ...CFG.rates };
  q.lines = priceRows().map((r) => ({ part: r.part, qty: r.qty, desc: '', specialPrice: '', approver: '', fee: '' }));
  return calculate(q);
}
function renderPrices() {
  const rows = priceRows();
  app.innerHTML = `<div class="page narrow prices">
    <div class="qhead"><div class="grow"><div class="eyebrow">Price check</div><h1>Prices</h1></div></div>
    <p class="muted">Type a part number and a quantity for today's price from the US Quote Price Calculator v12, as it would show on a quote. No fee is added unless one is set on a quote. Turn on shipping or sales tax to see them for a ZIP code.</p>
    <section class="card"><div class="card-bd">
      <div class="price-table" role="table" aria-label="Prices">
        <div class="price-row head" role="row"><span role="columnheader">Part number</span><span role="columnheader">Qty</span><span role="columnheader" class="num unit">Unit price</span><span role="columnheader" class="num ext">Total</span><span></span></div>
        ${rows.map((r, i) => `<div class="price-row" role="row">
          <span class="part"><input data-combo="part" role="combobox" aria-autocomplete="list" aria-expanded="false" data-price="${i}.part" value="${esc(r.part)}" placeholder="${examplePart() ? `For example ${examplePart()}` : 'Part number'}" autocomplete="off" spellcheck="false" aria-label="Part number, row ${i + 1}"><small data-price-name="${i}"></small></span>
          <span><input type="number" min="1" step="1" inputmode="numeric" data-price="${i}.qty" value="${esc(r.qty)}" aria-label="Quantity, row ${i + 1}"></span>
          <span class="num unit" data-price-unit="${i}">–</span><span class="num strong ext" data-price-ext="${i}">–</span>
          <span class="rm">${rows.length > 1 ? `<button class="icon-btn" data-action="price-remove" data-i="${i}" title="Remove this part" aria-label="Remove row ${i + 1}">${ICON.x}</button>` : ''}</span>
        </div>`).join('')}
        <div class="price-row foot"><span><button class="btn small" data-action="price-add">${ICON.plus} Add a part</button></span><span class="num muted sublbl">Equipment subtotal</span><span class="num strong ext" id="price-sub">–</span></div>
      </div>
      ${extrasHtml()}
      <div class="price-actions"><button class="btn" data-action="price-copy">Copy prices</button><button class="btn ghost" data-action="price-clear">Clear</button><span class="grow"></span><button class="btn primary" data-action="price-quote">Start a quote with these ${ICON.right}</button></div>
    </div></section>
  </div>`;
  livePrices();
}
function livePrices() {
  const c = priceCalc(); let k = -1;
  priceRows().forEach((r, i) => {
    const name = app.querySelector(`[data-price-name="${i}"]`), u = app.querySelector(`[data-price-unit="${i}"]`), x = app.querySelector(`[data-price-ext="${i}"]`);
    if (!String(r.part || '').trim()) { if (name) name.textContent = ''; if (u) u.textContent = '–'; if (x) x.textContent = '–'; return; }
    const l = c.lines[++k];
    const mk = !l.entry ? makerPart(r.part) : null;
    const near = !l.entry && !mk ? nearParts(r.part) : [];
    const typing = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.price === `${i}.part`;
    if (name && !l.entry && typing) { name.textContent = ''; name.className = 'muted'; } else if (name) { name.textContent = l.entry && l.unit === null ? 'No confirmed price in Calculator v12 yet: ask Troy Spier before quoting it' : l.entry ? (productName(l.part) || catalogDesc(l.part) || '') : mk ? `Same model as ${mk}, the version in Calculator v12: if they can take it, type ${mk}` : near.length ? `Not in Calculator v12. Did you mean ${near.join(', ')}?` : 'Not in Calculator v12: end of life, or check the part number'; name.className = l.entry && l.unit !== null ? 'muted' : 'bad-text'; }
    if (u) u.textContent = l.unit !== null ? money(l.unit) : '–';
    if (x) x.textContent = l.ext !== null && l.ok ? money(l.ext) : '–';
  });
  const sub = $('#price-sub'); if (sub) sub.textContent = c.lines.length ? money(c.subtotal) : '–';
  showExtras(); extrasSoon();
}
function pricesText() {
  const c = priceCalc();
  const out = c.lines.filter((l) => l.unit !== null).map((l) => `${l.part}\t${l.qty ?? ''}\t${money(l.unit)}\t${l.ext !== null ? money(l.ext) : ''}`);
  const x = extrasNow(); const more = [];
  if (x.ship && x.ship.amount != null) more.push(`\t\t${x.ship.name} to ${x.where}\t${money(x.ship.amount)}`);
  if (x.tax && x.tax.amount != null) more.push(`\t\tSales tax ${x.tax.rateText}${x.tax.estimate ? ' (estimate)' : ''}\t${money(x.tax.amount)}`);
  if (more.length && x.total != null) more.push(`\t\tTotal\t${money(x.total)}`);
  return ['Part number\tQty\tUnit price\tTotal', ...out, `\t\tEquipment subtotal\t${money(c.subtotal)}`, ...more].join('\n');
}

// ---- Prices tab: FedEx shipping and sales tax for a ZIP code (Sean, 3 Dec 2026). Two switches, both
// off at first; either one shows the ZIP box. The same packing (Shipping Guide), FedEx published
// rate and sales tax engine as quotes. Shipping tax follows the state's rule for a quote shipped by
// FedEx under CPT, the usual term. Nothing here is saved with a quote.
let PX = null; const PXL = { place: null, tax: null, freight: null };
function px() {
  if (!PX) { try { PX = JSON.parse(sessionStorage.getItem('qd-prices-x') || 'null'); } catch { PX = null; } }
  return (PX ||= { ship: false, tax: false, zip: '', street: '', svc: '' });
}
function savePx() { try { sessionStorage.setItem('qd-prices-x', JSON.stringify(px())); } catch { /* private window */ } }
const zip5 = () => (/^\d{5}$/.test(px().zip) ? px().zip : '');
const ratePct = (r) => `${(r * 100).toFixed(3).replace(/\.?0+$/, '')}%`;
function extrasHtml() {
  const x = px(); const on = x.ship || x.tax;
  const sw = (k, t) => `<label class="sw"><input type="checkbox" data-px="${k}" ${x[k] ? 'checked' : ''}><i aria-hidden="true"></i>${t}</label>`;
  return `<div class="qx">
    <div class="qx-bar">${sw('ship', 'Add FedEx shipping')}${sw('tax', 'Add sales tax')}
      <span class="zipbox ${on ? '' : 'hidden'}" id="px-zipbox"><label for="px-zip">Ship-to ZIP</label><input id="px-zip" data-px="zip" value="${esc(x.zip)}" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="ZIP"><span class="place" id="px-place"></span></span></div>
    <div class="tot ${on ? '' : 'hidden'}" id="px-tot">
      <span class="l" data-row="ship"><select id="px-svc" data-px="svc" aria-label="FedEx service" class="hidden"></select><span id="px-ship-t"></span><small id="px-ship-s"></small></span><span class="v strong" data-row="ship" id="px-ship-v"></span><span data-row="ship"></span>
      <span class="l" data-row="tax"><span id="px-tax-t"></span><small id="px-tax-s"></small><span class="px-street hidden" id="px-street-w"><input data-px="street" id="px-street" value="${esc(x.street)}" placeholder="Street, for the exact rate" autocomplete="off" aria-label="Street address"></span></span><span class="v strong" data-row="tax" id="px-tax-v"></span><span data-row="tax"></span>
    </div>
    <div class="tot g ${on ? '' : 'hidden'}" id="px-total"><span class="l grand">Total</span><span class="v grand" id="px-total-v">–</span><span></span></div>
  </div>`;
}
function pxInput(el) {
  const x = px(); const k = el.dataset.px;
  if (k === 'ship' || k === 'tax') x[k] = el.checked;
  else if (k === 'zip') { const v = el.value.replace(/\D/g, '').slice(0, 5); if (v !== el.value) el.value = v; if (v !== x.zip) { x.zip = v; x.street = ''; const st = $('#px-street'); if (st) st.value = ''; } }
  else if (k === 'street') x.street = el.value;
  else if (k === 'svc') x.svc = el.value;
  savePx();
  const on = x.ship || x.tax;
  ['#px-zipbox', '#px-tot', '#px-total'].forEach((s) => $(s)?.classList.toggle('hidden', !on));
  if ((k === 'ship' || k === 'tax') && on && !x.zip) $('#px-zip')?.focus();
  showExtras(); extrasSoon(k === 'street' ? 700 : 250);
}
function extrasSoon(ms = 250) { clearTimeout(extrasSoon.t); extrasSoon.t = setTimeout(runExtras, ms); }
const postJson = (u, body) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
function pricePack() { const c = priceCalc(); return { c, pack: quotePacking(c.lines.filter((l) => l.entry && l.ok), null) }; }
async function runExtras() {
  const x = px(); const z = zip5();
  if (!(x.ship || x.tax) || !z || !SERVER.ok) return;
  if (!PXL.place || PXL.place.key !== z) {
    PXL.place = { key: z, pending: true }; showExtras();
    try { PXL.place = { key: z, result: await fetch(`api/zip?zip=${z}`).then((r) => r.json()) }; } catch { PXL.place = { key: z, result: { ok: false, error: 'The ZIP lookup could not be reached.' } }; }
    if (zip5() !== z) return;
  }
  const place = PXL.place.result; showExtras();
  if (!place || !place.ok) return;
  const jobs = [];
  if (x.tax) {
    const key = `${z}|${x.street.trim().toUpperCase()}`;
    if (!PXL.tax || PXL.tax.key !== key) {
      PXL.tax = { key, pending: true };
      jobs.push(postJson('api/quick-tax', { zip: z, street: x.street.trim() }).then((r) => ({ result: r }), () => ({ result: { ok: false, error: 'The tax lookup could not be reached.' } })).then((v) => { if (PXL.tax.key === key) PXL.tax = { key, ...v }; }));
    }
  }
  if (x.ship) {
    const { pack } = pricePack();
    const key = JSON.stringify([z, pack.boxes.map((b) => b.box + b.count)]);
    if (pack.boxes.length && !pack.unknown.length && (!PXL.freight || PXL.freight.key !== key)) {
      PXL.freight = { key, pending: true };
      const body = { zip: z, state: place.state, city: place.city, residential: true, shipDate: todayISO(), declaredValue: 0, fuel: CFG.shipping.fuel || [], packages: pack.boxes.map((b) => ({ name: b.box, count: b.count, dimsCm: b.dimsCm, weightKg: b.weight })) };
      jobs.push(postJson('api/freight', body).then((r) => ({ result: r }), () => ({ result: { ok: false, missing: ['the freight calculator could not be reached'] } })).then((v) => { if (PXL.freight.key === key) PXL.freight = { key, ...v }; }));
    }
  }
  if (jobs.length) { showExtras(); await Promise.all(jobs); showExtras(); }
}
/** What the shipping and tax lines show right now, from the lookups so far. */
function extrasNow() {
  const x = px(); const z = zip5(); const { c, pack } = pricePack();
  const out = { on: x.ship || x.tax, ship: null, tax: null, total: null, where: '' };
  if (!out.on) return out;
  const pl = PXL.place && PXL.place.key === z ? PXL.place : null;
  const place = pl && pl.result && pl.result.ok ? pl.result : null;
  out.placeText = !z ? '' : pl && pl.pending ? 'Finding it' : place ? `${place.city ? place.city + ', ' : ''}${place.state}` : pl && pl.result ? pl.result.error || 'ZIP not found' : '';
  out.placeBad = !!(pl && pl.result && !pl.result.ok);
  out.where = place ? `${place.city ? place.city + ', ' : ''}${place.state} ${z}` : z;
  const need = !z ? 'Enter the ZIP code it ships to' : !SERVER.ok ? 'Needs the site server' : out.placeBad ? 'Check the ZIP code' : '';
  const hasParts = c.lines.length > 0; const bad = c.lines.filter((l) => !l.entry || !l.ok);
  // Shipping
  let shipAmt = 0; let shipCost = '';
  if (x.ship) {
    const s = out.ship = { name: 'FedEx Ground', amount: null, text: '', sub: '', services: [] };
    if (!hasParts) s.text = 'Add a part first';
    else if (bad.length) s.text = `Fix ${bad.map((l) => l.part).join(', ')} first`;
    else if (pack.unknown.length) s.text = `The shipping guide has no box for ${pack.unknown.join(', ')}. Start a quote to choose one`;
    else if (!pack.boxes.length) { s.text = 'Nothing to ship'; s.amount = 0; }
    else if (need) s.text = need;
    else {
      const f = PXL.freight; const fkey = JSON.stringify([z, pack.boxes.map((b) => b.box + b.count)]);
      s.sub = `${pack.totalBoxes} box${pack.totalBoxes === 1 ? '' : 'es'}: ${boxesText(pack.boxes)} · ${pack.totalWeight} kg${pack.assumed.length ? ` · ${pack.assumed.map((a) => a.part).join(', ')} not in the shipping guide, packed as ${pack.assumed[0].packedAs}` : ''}`;
      if (!f || f.key !== fkey || f.pending) { s.text = 'Getting the FedEx rate'; s.pending = true; }
      else if (!f.result || !f.result.ok) s.text = ((f.result && f.result.missing) || []).join('; ') || 'FedEx could not rate this shipment';
      else {
        const r = f.result; const seen = new Set();
        s.services = r.services.filter((v) => !seen.has(v.id) && seen.add(v.id));
        const v = s.services.find((y) => y.id === x.svc) || s.services.find((y) => y.id === r.recommended) || s.services[0];
        s.id = v.id; s.name = v.name; s.amount = v.amount; s.transit = v.transit || '';
        shipCost = r.mode !== 'list' && typeof v.accountAmount === 'number' ? v.accountAmount : '';
      }
    }
    shipAmt = s.amount || 0;
  }
  // Sales tax
  if (x.tax) {
    const t = out.tax = { amount: null, text: 'Sales tax', sub: '', rateText: '' };
    const lk = PXL.tax && PXL.tax.key === `${z}|${x.street.trim().toUpperCase()}` ? PXL.tax : null; const r = lk && lk.result;
    if (!hasParts) t.sub = 'Add a part first';
    else if (need) t.sub = need;
    else if (place && !collects(CFG, place.state)) { t.text = `No sales tax collected in ${stateName(place.state)}`; t.amount = 0; t.sub = 'Company tax setup in Settings'; }
    else if (!lk || lk.pending) { t.sub = 'Looking up the rate'; t.pending = true; }
    else if (!r || !r.ok) t.sub = (r && r.error) || 'The rate lookup failed';
    else {
      t.needStreet = !!r.needStreet; t.streetTried = !!x.street.trim() && !r.exact;
      if (r.rate == null) { t.sub = r.note; t.warn = true; if (t.streetTried && r.streetNote) t.sub = r.streetNote; }
      else {
        // The quote's own arithmetic: Florida surtax, Tennessee single article and Arizona single item rules.
        const q = { deliveryTerm: 'CPT', shipping: { amount: shipAmt, cost: shipCost } };
        const sb = x.ship && shipAmt > 0 && !r.noTax ? shippingTaxBase(q, place.state) : { amount: 0 };
        const qq = newQuote({}); qq.rates = { ...qq.rates, ...CFG.rates }; qq.deliveryTerm = 'CPT';
        qq.lines = priceRows().map((w) => ({ part: w.part, qty: w.qty, desc: '', specialPrice: '', approver: '', fee: '' }));
        qq.shipping = { amount: shipAmt }; qq.tax = { status: 'calculated', rate: r.rate, floridaSurtax: r.floridaSurtax || 0, tnSingleArticle: r.tnSingleArticle || null, azSingleItem: r.azSingleItem || null, akCaps: r.akCaps || null, shippingTaxedAmount: sb.need ? 0 : sb.amount };
        const k = calculate(qq);
        t.rateText = ratePct(r.rate); t.estimate = !r.exact && !r.noTax;
        t.text = r.noTax ? `No sales tax in ${stateName(place.state)}` : `Sales tax ${t.rateText} · ${place.city ? place.city + ', ' : ''}${place.state}`;
        t.amount = k.taxConfirmed != null ? k.taxConfirmed : null;
        if (k.taxRange) t.sub = `Between ${money(k.taxRange.low)} and ${money(k.taxRange.high)}: start a quote to settle it`;
        const capped = r.floridaSurtax || r.tnSingleArticle || r.azSingleItem || (r.akCaps && r.akCaps.length);
        const base = r.noTax ? '' : !x.ship || !shipAmt ? 'on the equipment' : sb.need ? 'on the equipment (shipping depends on our FedEx cost: start a quote)' : sb.amount >= shipAmt ? `on equipment and shipping (${stateName(place.state)} taxes shipping)` : sb.amount > 0 ? `on equipment and ${money(sb.amount)} of shipping` : `on the equipment (${stateName(place.state)} does not tax this shipping)`;
        if (!k.taxRange) t.sub = [base, capped && !r.noTax ? 'with the state\'s per-item limits' : '', r.exact && x.street.trim() ? 'for this street' : ''].filter(Boolean).join(', ');
        if (r.note && !r.exact) { t.note = r.note; t.warn = true; }
        if (t.streetTried) t.note = `That street could not be placed, so ${r.rates ? 'the highest rate is still shown' : 'this is the ZIP code rate'}.`;
      }
    }
  }
  const shipReady = !x.ship || (out.ship && out.ship.amount != null);
  const taxReady = !x.tax || (out.tax && out.tax.amount != null);
  if (hasParts && shipReady && taxReady) out.total = Math.round((c.subtotal + (x.ship ? out.ship.amount : 0) + (x.tax ? out.tax.amount : 0)) * 100) / 100;
  return out;
}
function showExtras() {
  if (!$('#px-tot')) return;
  const x = px(); const o = extrasNow();
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  const pl = $('#px-place'); if (pl) { pl.textContent = o.placeText || ''; pl.classList.toggle('bad-text', !!o.placeBad); }
  app.querySelectorAll('[data-row="ship"]').forEach((e) => e.classList.toggle('hidden', !x.ship));
  app.querySelectorAll('[data-row="tax"]').forEach((e) => e.classList.toggle('hidden', !x.tax));
  if (o.ship) {
    const sel = $('#px-svc'); const s = o.ship;
    if (sel) {
      sel.classList.toggle('hidden', !s.services.length);
      const html = s.services.map((v) => `<option value="${esc(v.id)}" ${v.id === s.id ? 'selected' : ''}>${esc(v.name)}${v.transit ? ` · ${esc(v.transit)}` : ''}</option>`).join('');
      if (sel.dataset.h !== html) { sel.innerHTML = html; sel.dataset.h = html; }
    }
    set('#px-ship-t', s.services.length ? '' : s.amount === 0 ? s.text : s.text || s.name);
    set('#px-ship-s', s.sub); $('#px-ship-t')?.classList.toggle('muted', !s.services.length && s.amount == null);
    $('#px-ship-v').innerHTML = s.pending ? '<span class="spinner sm"></span>' : s.amount != null ? money(s.amount) : '–';
  }
  if (o.tax) {
    const t = o.tax;
    set('#px-tax-t', t.text); set('#px-tax-s', [t.sub, t.note].filter(Boolean).join('. '));
    $('#px-tax-s')?.classList.toggle('warn-text', !!t.warn);
    $('#px-street-w')?.classList.toggle('hidden', !(t.needStreet || t.streetTried || (x.street && x.street.trim())));
    $('#px-tax-v').innerHTML = t.pending ? '<span class="spinner sm"></span>' : t.amount != null ? money(t.amount) : '–';
  }
  set('#px-total-v', o.total != null ? money(o.total) : '–');
}

// ------------------------------------------------------------------ home
// Sean, 7 Dec 2026: quotes are saved on the site, and each salesperson sees only their own: the quotes they are
// the "Quote from" person on, or started before picking one. The computer remembers who it belongs to (picked
// below, in Settings, or the first time they pick themselves on a quote).
const meId = () => store.getPrefs().ownerId || '';
function learnMe(id) { if (id && id !== '__new' && !meId()) { store.setPrefs({ ownerId: id }); claimLocalQuotes(); } }
const isMine = (q, me) => !!me && (q.ownerId === me || (!q.ownerId || q.ownerId === '__new') && q.createdBy === me);
/**
 * Quotes made in this browser before it knew who it belongs to: the ones saved before quotes went to the site
 * (everything here before the first merge), and drafts started before a name was picked. Before the first merge
 * the browser also works out whose it is from its own quotes. Only quotes made here are ever marked, so a quote
 * that came from the site is never changed by just being listed.
 */
function claimLocalQuotes() {
  const p = store.getPrefs(); const legacy = !p.syncedOnce;
  const local = store.listQuotes().filter((q) => legacy || (p.madeHere || []).includes(q.id));
  if (!meId() && legacy) {
    const n = {}; for (const q of local) if (q.ownerId && q.ownerId !== '__new') n[q.ownerId] = (n[q.ownerId] || 0) + 1;
    const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0]; if (top) store.setPrefs({ ownerId: top[0] });
  }
  const me = meId(); if (!me) return;
  for (const q of local) if ((!q.ownerId || q.ownerId === '__new') && !q.createdBy) { q.createdBy = me; store.saveQuote(q); }
  store.setPrefs({ madeHere: [] });
}
let SYNCED = false;
async function syncHome() {
  if (!SYNCED) claimLocalQuotes();
  const changed = await store.syncQuotes(); const first = !SYNCED; SYNCED = true;
  if (SERVER.quotes && !store.getPrefs().syncedOnce && store.lastSyncOk()) store.setPrefs({ syncedOnce: true });
  if ((changed || first) && !Q && /^(#\/?)?$/.test(location.hash)) renderHome(true);
}
function renderHome(fromSync) {
  if (!fromSync) syncHome();
  const me = meId();
  const people = (CFG.owners || []).filter((o) => o.active !== false || o.id === me);
  // Sean, 15 Dec 2026: someone covering for a teammate opens that person's quotes from here. Only this tab
  // remembers it (never "who this computer is"), so their own new quotes stay theirs.
  let view = sessionStorage.getItem('qd.view') || ''; if (view && view !== '*' && !people.some((o) => o.id === view)) view = '';
  if (view === me) view = '';
  const viewName = view === '*' ? 'Everyone' : view ? (people.find((o) => o.id === view) || {}).name : '';
  const all = store.listQuotes();
  const qs = view === '*' ? all.filter((q) => !q.deleted) : all.filter((q) => isMine(q, view || me));
  const ownerName = (q) => { const o = (CFG.owners || []).find((x) => x.id === (q.ownerId && q.ownerId !== '__new' ? q.ownerId : q.createdBy)); return o ? o.name : ''; };
  const others = `<select id="q-view" aria-label="See someone else's quotes"><option value="">${view ? 'Back to my quotes' : 'See someone else\'s quotes'}</option>${people.filter((o) => o.id !== me).map((o) => `<option value="${esc(o.id)}" ${o.id === view ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}<option value="*" ${view === '*' ? 'selected' : ''}>Everyone</option></select>`;
  const who = `<select id="q-me" aria-label="Whose quotes"><option value="">Choose your name</option>${people.map((o) => `<option value="${esc(o.id)}" ${o.id === me ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`;
  app.innerHTML = `<div class="page narrow home">
    <div class="hero">
      <div class="kicker">Advanced Navigation America</div>
      <h1>Start a quotation or estimate</h1>
      <p>Start from whatever you were sent. The desk does the rest: pricing, FedEx shipping, sales tax, the Word and PDF document, the price calculator, the review email and the SharePoint folders.</p>
      <p class="small muted">No Controlled Unclassified Information (CUI) goes into the Quote Desk: it runs on a commercial web host (Policy v2). Larger RFQs, RFPs and formal bids are not built here: send them to ${REVIEW_TO} the day they arrive.</p>
    </div>
    <div class="start-grid three">
      <button class="start primary-start" data-action="new-email">
        <span class="start-ico" aria-hidden="true">${ICON.mail}</span>
        <span class="tag">Fastest</span>
        <b>Paste the customer's email</b>
        <span>Their request email has what we need. The desk reads it and fills the quote in</span>
      </button>
      <label class="start drop" id="drop" tabindex="0">
        <span class="start-ico" aria-hidden="true">${ICON.upload}</span>
        <b>Upload a Salesforce quote</b>
        <span>Drop the PDF here, or click to choose it</span>
        <input type="file" id="sf-file" accept="application/pdf,.pdf,.eml,message/rfc822,.txt" hidden>
      </label>
      <button class="start" data-action="new-manual">
        <span class="start-ico alt" aria-hidden="true">${ICON.pen}</span>
        <b>Type it in</b>
        <span>A phone call or anything else: answer a few questions</span>
      </button>
    </div>
    <section class="recent">
      <div class="recent-head"><h2>${view === '*' ? 'Everyone\'s quotes' : view ? `${esc(viewName)}'s quotes` : 'Your quotes'}</h2>${qs.length > 3 ? '<input type="search" id="q-search" placeholder="Find a quote" aria-label="Find a quote">' : ''}${others}${view ? '<button class="btn ghost" data-action="view-mine" id="q-mine">Back to my quotes</button>' : who}</div>
      ${view ? (qs.length ? `<div class="recent-list">${qs.map((q) => quoteRow(q, view === '*' ? ownerName(q) : '')).join('')}</div>` : `<div class="empty">${esc(viewName)} has no saved quotes${SYNCED || !SERVER.quotes ? '' : ' yet (loading…)'}.</div>`)
      : !me ? '<div class="empty">Choose your name above to see your quotes. This computer remembers it.</div>' : qs.length ? `<div class="recent-list">${qs.map((q) => quoteRow(q)).join('')}</div>` : `<div class="empty">${SYNCED || !SERVER.quotes ? 'Quotes you start are saved automatically and listed here, on any computer.' : 'Loading your quotes…'}</div>`}
    </section></div>`;
  const drop = $('#drop'); const inp = $('#sf-file');
  inp.addEventListener('change', () => inp.files[0] && importSalesforce(inp.files[0]));
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) importSalesforce(f); });
  const sel = $('#q-me'); if (sel) sel.addEventListener('change', () => { const had = meId(); store.setPrefs({ ownerId: sel.value }); if (!had) claimLocalQuotes(); renderHome(true); });
  const v = $('#q-view'); if (v) v.addEventListener('change', () => { if (v.value) sessionStorage.setItem('qd.view', v.value); else sessionStorage.removeItem('qd.view'); renderHome(true); });
  const vm = $('#q-mine'); if (vm) vm.addEventListener('click', () => { sessionStorage.removeItem('qd.view'); renderHome(true); });
  const s = $('#q-search'); if (s) s.addEventListener('input', () => { const t = s.value.toLowerCase(); document.querySelectorAll('.recent-row').forEach((r) => r.classList.toggle('hidden', !r.textContent.toLowerCase().includes(t))); });
}
function quoteRow(q, who) {
  const ev = safeEval(q);
  const [label, kind] = stage(q, ev);
  return `<a class="recent-row" href="#/q/${esc(q.id)}/${esc(q.step || 'customer')}"><div class="grow"><div class="t">${esc(q.customer || 'Untitled quote')} <span class="muted">${esc(q.sfQuote || q.customerRef || '')}</span></div><div class="small muted">${who ? esc(who) + ' · ' : ''}${esc(q.request || '')}${q.updatedAt ? ' · ' + esc(longDate(q.updatedAt.slice(0, 10))) : ''}</div></div><div class="amt">${ev ? money(ev.calc.total) : ''}</div><div class="stat"><span class="pill ${kind}">${esc(label)}</span>${expiryPill(ev)}</div></a>`;
}
// Sean, 4 Dec: flag a quote in its last 7 days, from the "Valid until" date on the document (quote date plus the
// validity), whatever its status.
function expiryPill(ev) {
  const until = ev && ev.calc && ev.calc.validUntil;
  if (!until) return '';
  const days = Math.round((Date.parse(until + 'T00:00:00Z') - Date.parse(todayISO() + 'T00:00:00Z')) / 864e5);
  if (days > 7) return '';
  const t = days < 0 ? 'Expired' : days === 0 ? 'Expires today' : days === 1 ? 'Expires tomorrow' : `Expires in ${days} days`;
  return `<span class="exp ${days < 0 ? 'bad' : 'warn'}" title="Valid until ${esc(longDate(until))}">${ICON.clock}${t}</span>`;
}
function safeEval(q) { try { return evaluate(q); } catch { return null; } }
function stage(q, ev) {
  if (issuedNow(q)) return ['Sent', 'ok'];
  if (ev && isApproved(q, ev, contentHash(q))) return ['Approved: send it', 'ok'];
  if (q.submittedHash && q.submittedHash === contentHash(q)) return ['Waiting on BD Ops', 'info'];
  if (q.submittedHash) return ['Changed: send for review again', 'warn'];
  return ev && ev.ready ? ['Ready to file', 'info'] : ['In progress', 'neutral'];
}

/** PDF text items back into lines, one string per page, for the evidence scan. */
function pageTexts(items) {
  const pages = [];
  for (const it of items) {
    const pg = (pages[it.page - 1] ||= new Map()); const y = Math.round(it.y / 3);
    if (!pg.has(y)) pg.set(y, []); pg.get(y).push(it);
  }
  return pages.map((pg) => [...(pg || new Map()).entries()].sort((a, b) => b[0] - a[0]).map(([, row]) => row.sort((a, b) => a.x - b.x).map((r) => r.str).join(' ').replace(/\s+/g, ' ').trim()).join('\n'));
}
// Text recognition for PDFs with no readable text, loaded only when one turns up.
let OCR_WORKER = null;
async function ocrPdf(doc) {
  if (!window.Tesseract) await new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = 'vendor/tesseract/tesseract.min.js'; sc.onload = ok; sc.onerror = () => bad(new Error('the text reader could not be loaded')); document.head.appendChild(sc); });
  OCR_WORKER ||= await window.Tesseract.createWorker('eng', 1, { workerPath: 'vendor/tesseract/worker.min.js', corePath: 'vendor/tesseract/', langPath: 'vendor/tesseract/', gzip: true });
  const out = []; const scale = 300 / 72;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p); const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const { data } = await OCR_WORKER.recognize(canvas, {}, { blocks: true });
    const lines = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((pp) => pp.lines));
    out.push(...ocrLinesToItems(lines, { scale, pageHeight: page.getViewport({ scale: 1 }).height, page: p }));
  }
  return out;
}
async function importSalesforce(file) {
  if (/\.(eml|txt)$/i.test(file.name) || file.type === 'message/rfc822') return renderIntake(await file.text(), file.name);
  if (/\.msg$/i.test(file.name)) return toast('Outlook .msg files cannot be read in the browser. In Outlook, select the email text and paste it instead, or use File > Save As > .eml.', 8000);
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return toast('That is not a PDF. Choose the Salesforce quote PDF.');
  app.innerHTML = `<div class="page narrow"><div class="loading-card"><span class="spinner"></span><div><b>Reading ${esc(file.name)}</b><div class="small muted">Finding the customer, products, prices and addresses.</div></div></div></div>`;
  let bytes, parsed;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await window.pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const items = [];
    for (let p = 1; p <= doc.numPages; p++) { const tc = await (await doc.getPage(p)).getTextContent(); for (const it of tc.items) items.push({ page: p, x: it.transform[4], y: it.transform[5], str: it.str }); }
    let ocr = false;
    if (looksGarbled(items)) {
      // Printed through Adobe PDF: the text is only drawn, so read the page images (Q-030362).
      const note = $('.loading-card .small'); if (note) note.textContent = 'This PDF has no readable text (it was printed to PDF), so the desk is reading the page itself. This takes about 10 seconds.';
      items.length = 0; items.push(...(await ocrPdf(doc))); ocr = true;
    }
    parsed = parseSalesforceItems(items);
    parsed.pages = pageTexts(items);
    if (ocr) parsed.warnings.unshift('This PDF was printed to PDF, so its text was read from the page image. Check the part numbers, quantities and addresses against the PDF.');
  } catch (e) {
    renderHome(); return homeError(`This PDF could not be read (${e.message}). It may be a scanned image. Start the quote with "Type it in" instead.`);
  }
  if (!parsed.ok) { renderHome(); return homeError(parsed.error || `This does not look like a Salesforce quote (could not find ${parsed.missing.join(', ')}). Start the quote with "Type it in" instead.`); }
  const q = fromSalesforce(parsed.fields, file.name, {});
  q.evidence = { salesforce: scanText(parsed.pages, 'Salesforce quote PDF') };
  q.importNotes = [...parsed.warnings, ...parsed.missing.map((m) => `Not found in the PDF: ${m}. Please fill it in.`)];
  initQuote(q);
  learnDescriptions(q);
  store.saveQuote(q);
  FILES = { salesforce: { name: file.name, bytes, mime: 'application/pdf' } };
  await store.putFile(q.id, 'salesforce', FILES.salesforce);
  Q = q;
  location.hash = `#/q/${q.id}/customer`;
}
// ---- start from the customer's email
let INTAKE = null;
function renderIntake(text = '', fileName = '') {
  INTAKE = { text, fileName, result: null };
  app.innerHTML = `<div class="page narrow intake">
    <a class="btn ghost" href="#/">${ICON.left} All quotes</a>
    <h1>Paste the customer's email</h1>
    <p class="muted">Copy the whole email from Outlook (Ctrl+A, Ctrl+C in the open email) and paste it here, including their signature. Or drop a saved .eml file on the box.</p>
    <textarea id="intake-text" class="intake-text" placeholder="Paste the email here" spellcheck="false">${esc(text)}</textarea>
    <div class="row-btns"><span class="small muted">${fileName ? 'From ' + esc(fileName) : 'Nothing leaves this computer except the delivery address, for tax and shipping.'}</span><span class="grow"></span><button class="btn primary" data-action="intake-read">Read the email ${ICON.right}</button></div>
    <div id="intake-out"></div></div>`;
  const ta = $('#intake-text');
  ta.addEventListener('dragover', (e) => { e.preventDefault(); ta.classList.add('over'); });
  ta.addEventListener('dragleave', () => ta.classList.remove('over'));
  ta.addEventListener('paste', () => setTimeout(() => { if (ta.value.trim().length >= 20) readIntake(); }, 0)); // read it as soon as it is pasted
  ta.addEventListener('drop', async (e) => { e.preventDefault(); ta.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) { if (/\.msg$/i.test(f.name)) return toast('Outlook .msg files cannot be read in the browser. Paste the email text instead, or save it as .eml.', 8000); ta.value = await f.text(); INTAKE.fileName = f.name; readIntake(); } });
  if (text) readIntake(); else ta.focus();
}
function readIntake() {
  const raw = $('#intake-text').value;
  if (raw.trim().length < 20) { toast('Paste the email first.'); return; }
  const r = parseRequestEmail(raw, allParts().map((x) => x.part));
  INTAKE.text = raw; INTAKE.result = r;
  $('#intake-out').innerHTML = card('What the desk found', `<dl class="found">${r.found.map(([k, v]) => `<div class="${/^Not /.test(k) ? 'warn' : ''}"><dt>${esc(k)}</dt><dd>${esc(/needed by/.test(k) ? longDate(v) : v)}</dd></div>`).join('')}</dl>
    ${r.missing.length ? note('warn', `Not in the email: ${esc(r.missing.join(', ').replace(/, ([^,]*)$/, ' and $1'))}. You fill ${r.missing.length > 1 ? 'these' : 'it'} in on the next screens.`) : (r.fields.unmatched || []).length || (r.fields.unknownParts || []).length ? note('warn', 'Some of what they asked for is not matched to a part yet. Check the products against their email on the Products step.') : note('ok', 'Everything a quote needs was found. Check it on the next screens.')}
    <div class="row-btns"><span class="small muted">The email is saved with the quote and filed in folder 03.</span><span class="grow"></span><button class="btn primary" data-action="intake-start">Start the quote ${ICON.right}</button></div>`);
  $('#intake-out').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function startFromIntake() {
  const r = INTAKE && INTAKE.result; if (!r) return;
  const q = fromEmail(r.fields, {});
  q.evidence = { email: scanText(INTAKE.text || '', 'Their email') };
  q.importNotes = r.missing.map((m) => `Not in the email: ${m}. Please fill it in.`);
  q.unmatched = [...(r.fields.unmatched || []), ...(r.fields.unknownParts || []).map((u) => u.text)];
  initQuote(q);
  store.saveQuote(q);
  const name = `Customer email ${safe(r.fields.subject || q.customer || 'request').slice(0, 60)}.${/^[A-Za-z-]+:.*\n/m.test(INTAKE.text.slice(0, 400)) && /\n\n/.test(INTAKE.text) && INTAKE.fileName && /\.eml$/i.test(INTAKE.fileName) ? 'eml' : 'txt'}`;
  FILES = {};
  const k = 'doc:' + Date.now() + ':email';
  FILES[k] = { name, bytes: new TextEncoder().encode(INTAKE.text), mime: name.endsWith('.eml') ? 'message/rfc822' : 'text/plain' };
  await store.putFile(q.id, k, FILES[k]);
  Q = q; INTAKE = null;
  location.hash = `#/q/${q.id}/customer`;
}
function homeError(msg) { const d = document.createElement('div'); d.className = 'note bad'; d.innerHTML = `<span class="note-ico">${ICON.bad}</span><div>${esc(msg)}</div>`; $('.home').prepend(d); }

/** Fill everything a new quote can take from settings and from earlier quotes. */
// "Billing address is the shipping address" copies the address only: the Bill To company is the
// customer's legal name (Q-030362: Board of Regents of the University of Oklahoma), kept as read.
function billFromShip() { return clone(Q.shipTo); }
// "Billing information is the same as shipping": same company, same person, same address.
function sameBilling(q) {
  const t = (v) => String(v || '').trim().toLowerCase();
  const b = q.billTo || {}, s = q.shipTo || {};
  const sameAddr = t((b.street || []).join(' ')) === t((s.street || []).join(' ')) && t(b.zip).slice(0, 5) === t(s.zip).slice(0, 5);
  const sameCo = !t(b.company) || t(b.company) === t(s.company);
  const sameWho = q.contactSame !== false && (!t(q.contact && q.contact.name) || t(q.contact.name) === t(q.shipContact && q.shipContact.name));
  return sameAddr && sameCo && sameWho;
}
function initQuote(q) {
  q.ownerId = ''; // always chosen by the salesperson: no default
  q.createdBy = store.getPrefs().ownerId || ''; // whose list it shows in until a "Quote from" person is picked
  if (!q.createdBy) store.setPrefs({ madeHere: [...(store.getPrefs().madeHere || []), q.id].slice(-200) }); // claimed once the computer knows who it belongs to
  q.rates = { ...q.rates, ...CFG.rates };
  q.dealType = ''; // always the salesperson's own choice (see dealCard)
  if (!String(q.billTo.company || '').trim() && q.customer) q.billTo.company = q.customer;

  const known = customerMemory(q.customer);
  if (known) {
    // A division remembered from before 30 Nov repeats the customer folder name ("X" inside "X"); the filing guide
    // names the division after the site ("L3Harris ForceX Nashville"), so such a name is not reused.
    q.customerFolder = known.customerFolder || q.customerFolder; if (known.namesEdited && known.division && known.division !== (known.customerFolder || q.customerFolder)) q.division = known.division; // only a site the salesperson typed; otherwise customer + ship-to city
    if (known.taxExempt) { q.taxExempt = known.taxExempt; q.taxExemptNote = known.taxExemptNote || ''; q.taxExemptSource = `Your answer on ${known.lastQuote || 'the last quote'} for this customer`; }
    if (!q.contact.email && known.contact && known.contact.name === q.contact.name) q.contact = { ...q.contact, ...known.contact };
  }
  // A shipping contact read from the Salesforce Ship To block stays; otherwise it is the quote's contact.
  if (!(q.shipContact && q.shipContact.name) || q.shipContact.name === q.contact.name) q.shipContact = { ...q.contact, phone: q.contact.phone || (q.shipContact && q.shipContact.phone) || '' };
  else if (q.contact.name) q.contactSame = false;
  q.billSame = sameBilling(q); q.contactSame = q.billSame;
  for (const l of q.lines) if (l.part && !l.desc) l.desc = catalogDesc(l.part);
  if (!String(q.customer || '').trim()) q.customer = customerName(q); // a person with no company: the quote is for them
  deriveNames(q);
  return q;
}
const custKey = (name) => String(name || '').trim().toLowerCase();
function customerMemory(name) { return (CFG.customers || {})[custKey(name)] || (store.getPrefs().customers || {})[name] || null; }
function rememberCustomer() {
  if (!Q || !Q.customer) return;
  const rec = { customer: Q.customer, customerFolder: Q.customerFolder, division: Q.division, namesEdited: !!Q.namesEdited, contact: Q.contact, shipContact: Q.shipContact, billTo: Q.billTo, shipTo: Q.shipTo, taxExempt: Q.taxExempt || '', taxExemptNote: Q.taxExemptNote || '', lastQuote: Q.sfQuote || '' };
  const k = custKey(Q.customer);
  if (JSON.stringify((CFG.customers || {})[k]) === JSON.stringify(rec)) return;
  const local = store.getPrefs().customers || {}; local[Q.customer] = rec; store.setPrefs({ customers: local });
  CFG.customers = { ...(CFG.customers || {}), [k]: rec };
  SHARED.customers = { ...(SHARED.customers || {}), [k]: rec }; mirrorShared();
  if (SERVER.ok) fetch('api/config/customers', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merge: { [k]: rec } }) }).catch(() => {});
}
function learnDescriptions(q) {
  const add = {};
  for (const l of q.lines) if (l.part && l.desc && catalogDesc(l.part) !== l.desc) add[l.part.toUpperCase()] = l.desc;
  if (!Object.keys(add).length) return;
  const p = store.getPrefs(); store.setPrefs({ descriptions: { ...(p.descriptions || {}), ...add } });
  CFG.catalog = { ...CFG.catalog, ...add };
  SHARED.catalog = { ...(SHARED.catalog || {}), ...add }; mirrorShared();
  if (SERVER.ok) fetch('api/config/catalog', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merge: add }) }).catch(() => {});
}

// ------------------------------------------------------------------ quote state
// Quotes saved before 3 Dec 2026 had a separate "earlier price" card. Its prices move onto the product lines as special
// prices with their date (Calculator v12: an earlier price is entered as a special price): approved ones with Mike
// Cohen's name, lower ones still waiting as "Not yet". One at or above today's price never changed the quote, so it is dropped.
function moveEarlierPrices(q) {
  if (!('earlierPrice' in q)) return;
  const today = calculate(q).lines;
  let k = -1;
  for (const l of q.lines) {
    if (!String(l.part || '').trim()) continue;
    k++;
    const was = q.earlierPrice && l.earlierUnit !== '' && l.earlierUnit != null && !isNaN(Number(l.earlierUnit)) ? Number(l.earlierUnit) : null;
    const start = today[k] ? today[k].start : null;
    if (was !== null && start !== null && was < start && String(l.specialPrice ?? '').trim() === '') {
      l.specialPrice = was; l.earlierDate = q.earlierPriceDate || '';
      l.approver = q.earlierApproved === true || l.earlierBy === 'Mike Cohen' ? 'Mike Cohen' : REQUEST_APPROVAL;
    }
    delete l.earlierUnit; delete l.earlierBy; delete l.earlierFrom;
  }
  delete q.earlierPrice; delete q.earlierPriceDate; delete q.earlierApproved;
}
async function openQuote(q, step) {
  if (!Q || Q.id !== q.id || !Object.keys(FILES).length) FILES = await store.getFiles(q.id);
  if (!Q || Q.id !== q.id) Q = q; // keep in-memory lookups when moving between steps
  if (!Q.rates) Q.rates = { ...CFG.rates };
  if (!Q.deskRef) Q.deskRef = newQuote().deskRef;
  if (!Q.shipContact) Q.shipContact = { ...Q.contact }; // quotes saved before ship-to and bill-to had their own contacts
  if (!String(Q.billTo.company || '').trim() && Q.customer) Q.billTo.company = Q.customer; // before 3 Dec the Bill to company box was the customer name
  if (Q.billSame !== false && !sameBilling(Q)) Q.billSame = false; // before 3 Dec contact and address had separate switches
  Q.contactSame = Q.billSame !== false;
  moveEarlierPrices(Q);
  healAddresses(Q); // older quotes: a phone read as the ship-to country
  STEP = STEPS.some((s) => s.id === step) ? step : (Q.step || 'customer');
  sync();
  {
    const ev = evaluate(Q);
    const why = gateFor(STEP, ev);
    if (why) {
      const to = [...STEPS].reverse().find((s) => stepIndex(s.id) < stepIndex(STEP) && !gateFor(s.id, ev)) || STEPS[0];
      toast(`${STEPS[stepIndex(STEP)].title} opens once the steps before it are done. ${why}.`, 5000);
      STEP = to.id; history.replaceState(null, '', `#/q/${Q.id}/${STEP}`);
    }
  }
  Q.step = STEP;
  renderQuote();
  window.scrollTo(0, 0);
  autoLookups();
  save();
}
/** Apply every automatic decision to Q. Cheap and synchronous; run after each change. */
function sync() {
  // Sean, 2 Dec: fees are set in the calculator for now, not on the Desk. A fee left on an older quote is cleared.
  if (Q.feeOn || Q.feeDefault || Q.feeSetBy || Q.lines.some((l) => l.fee)) { Q.feeOn = false; Q.feeDefault = ''; Q.feeSetBy = ''; for (const l of Q.lines) l.fee = ''; }
  const o = (CFG.owners || []).find((x) => x.id === Q.ownerId);
  if (o) { Q.accountManager = { name: o.name, title: ownerTitle(o), email: o.email || '', phone: o.phone || '', role: ownerTitle(o) }; Q.preparedBy = o.name; } else { Q.accountManager = { name: '', title: '', email: '', phone: '', role: '' }; Q.preparedBy = ''; }
  const sc = CFG.company.secondContact || {};
  Q.secondContact = { name: sc.name || '', title: sc.title || '', email: sc.email || '' };
  Q.uei = CFG.company.uei || '';
  if (Q.rates.costOfMoneyRate == null && CFG.rates.costOfMoneyRate != null) Q.rates.costOfMoneyRate = CFG.rates.costOfMoneyRate;
  // Cost of money: only at the rate Troy Spier or Mike Cohen gave (Policy v2 section 10).
  if (Q.costOfMoneyBy) Q.rates.costOfMoneyRate = Q.costOfMoneyPct !== '' && Q.costOfMoneyPct != null && !isNaN(Number(Q.costOfMoneyPct)) ? Number(Q.costOfMoneyPct) / 100 : null;
  // Estimate extra quantities: a figure typed by hand wins over the FedEx price.
  for (const x of Q.extraQtys || []) if (x.manual !== '' && x.manual != null && !isNaN(Number(x.manual))) x.shipping = { ...(x.shipping || {}), status: 'confirmed', amount: Number(x.manual), source: 'entered by hand', pending: false };
  Q.shipping = deriveShipping();
  Q.tax = deriveTax(Q, CFG); // after shipping: the shipping rule needs the charge and our cost
}
function save() { if (Q && !store.saveQuote(Q)) toast('Could not save on this computer (storage full or blocked). Download the files to keep your work.', 7000); }

// ---- automatic lookups (sales tax and freight), debounced
function taxKeyOf() { const a = Q.shipTo; return JSON.stringify([(a.street || []).join('|'), a.city, a.state, a.zip]); }
function packagesNow() { const ev = evaluate(Q); return { ev, pack: quotePacking(ev.calc.lines.filter((l) => l.entry), Q.boxesManual) }; }
function freightKeyOf() {
  const { ev, pack } = packagesNow();
  return JSON.stringify([Q.deliveryTerm, Q.shipTo.zip, Q.shipTo.state, true, pack.boxes.map((b) => b.box + b.count), pack.unknown, 0, Q.quoteDate]);
}
let lookupTimer = null;
// Address suggestions while typing the street (server/address.js), like a maps search box:
// pick one (click, or arrow keys and Enter) to fill street, city, state and ZIP.
const SUGG = {}; const SUGG_HIT = {}; const SUGG_SRC = {}; const SUGG_NONE = {}; const SUGG_SESSION = {}; const SUGG_CACHE = new Map(); let suggTimer = null; let suggSeq = 0;
const SUGG_CREDIT = { google: 'Powered by Google', geoverio: 'Address search: Geoverio · US Census Bureau', geoapify: 'Address search: <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · US Census Bureau', photon: 'Address search: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (Photon) · US Census Bureau', census: 'Address search: US Census Bureau' };
function closeSugg(pre) { SUGG[pre] = []; SUGG_HIT[pre] = -1; SUGG_NONE[pre] = false; const box = document.getElementById('sugg-' + pre); if (box) box.innerHTML = ''; }
function drawSugg(pre) {
  const box = document.getElementById('sugg-' + pre); if (!box) return;
  const list = SUGG[pre] || []; const hit = SUGG_HIT[pre] ?? -1;
  // Sean, 4 Dec 2026: an address the map services do not know (Kennedy Space Center "L6-1581 Roberts Road")
  // can always be used exactly as typed. A whole address typed in the street box fills every field.
  const a = Q[pre] || {}; const line = String((a.street || [])[0] || '').trim(); const full = parseTypedAddress(line);
  const asTyped = full ? [full.street, full.city, `${full.state} ${full.zip}`].join(', ') : [line, a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const typedBtn = line.split(/\s+/).length >= 2 ? `<button type="button" class="sugg typed" data-action="use-typed" data-pre="${pre}" tabindex="-1">${ICON.pin || ''}<span>Use this address as typed: <b>${esc(asTyped)}</b></span></button>` : '';
  if (!list.length && SUGG_NONE[pre]) { box.innerHTML = `<div class="sugg-list">${typedBtn}<div class="sugg-none">No matching address found. Use it as typed, or keep typing the street and add the city after it.</div></div>`; return; }
  if (!list.length && full) { box.innerHTML = `<div class="sugg-list">${typedBtn}</div>`; return; }
  box.innerHTML = list.length ? `<div class="sugg-list" role="listbox" aria-label="Suggested addresses">${list.map((x, i) => `<button type="button" class="sugg${i === hit ? ' on' : ''}" data-action="use-addr" data-pre="${pre}" data-i="${i}" role="option" aria-selected="${i === hit}" tabindex="-1">${ICON.pin || ''}<span><b>${esc(x.street)}</b>, ${esc([x.city, [x.state, x.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</span></button>`).join('')}${typedBtn}<div class="sugg-credit">${SUGG_CREDIT[SUGG_SRC[pre]] || SUGG_CREDIT.census}</div></div>` : '';
}
function suggestSoon(pre) {
  clearTimeout(suggTimer);
  const box = document.getElementById('sugg-' + pre); if (!box || !SERVER.ok) return;
  const a = Q[pre]; const line = String((a.street || [])[0] || '').trim();
  // A house number and at least two letters of the street, counting a direction ("4369 E A"),
  // or at least four letters of a place name ("Leid", searched by Google only).
  const hasNum = /^\d+\w*\s+\S/.test(line);
  if (hasNum ? line.replace(/^\d+\w*\s+/, '').replace(/\s/g, '').length < 2 : /^\d/.test(line) || line.replace(/\s/g, '').length < 4) { closeSugg(pre); return; }
  if (!SUGG_SESSION[pre]) SUGG_SESSION[pre] = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/[^\w-]/g, '');
  const qs = new URLSearchParams({ q: line, city: a.city || '', state: a.state || '', zip: a.zip || '' }).toString();
  const show = (r) => {
    SUGG[pre] = (r.suggestions || []).filter((x) => !(x.street.toUpperCase() === line.toUpperCase() && x.zip === a.zip));
    SUGG_HIT[pre] = -1; SUGG_SRC[pre] = r.source; SUGG_NONE[pre] = !(r.suggestions || []).length && line.split(/\s+/).length >= 3; drawSugg(pre);
  };
  if (SUGG_CACHE.has(qs)) { suggSeq++; show(SUGG_CACHE.get(qs)); return; }
  suggTimer = setTimeout(async () => {
    const seq = ++suggSeq;
    try {
      const r = await fetch('api/address?' + qs + '&session=' + SUGG_SESSION[pre]).then((x) => x.json());
      if (r.suggestions?.length) { SUGG_CACHE.set(qs, r); if (SUGG_CACHE.size > 200) SUGG_CACHE.delete(SUGG_CACHE.keys().next().value); }
      if (seq !== suggSeq || document.activeElement?.dataset?.path !== pre + '.street') return;
      show(r);
    } catch { if (seq === suggSeq) closeSugg(pre); }
  }, 150);
}
// Arrow keys move through the list, Enter picks, Escape closes. Without an open list the keys work as usual.
// ------------------------------------------------------------------ part picker (Sean, 2 Dec)
// Replaces the browser's own part list, which ran the full height of the screen in the system's colours:
// a short list under the box, in the site's style, filtered as you type, with the product name.
const COMBO = { input: null, items: [], hit: -1 };
const squash = (t) => String(t || '').toUpperCase().replace(/[\s_-]+/g, '');
// Today's one-unit price for every part, worked out once, so the part list can show it.
let UNIT_CACHE = null;
function unitPrice(part) {
  if (!UNIT_CACHE) {
    UNIT_CACHE = {};
    try {
      const q = newQuote({}); q.rates = { ...q.rates, ...CFG.rates };
      q.lines = allParts().map((x) => ({ part: x.part, qty: 1, desc: '', specialPrice: '', approver: '', fee: '' }));
      for (const l of calculate(q).lines) if (l.unit !== null) UNIT_CACHE[l.part] = l.unit;
    } catch { /* no prices: the list shows names only */ }
  }
  return UNIT_CACHE[part] ?? null;
}
function partMatches(text, max = 60) {
  const t = String(text || '').trim().toUpperCase(); const q = squash(t);
  const all = allParts().map((x) => ({ part: x.part, name: productName(x.part) || catalogDesc(x.part) || '' }));
  if (!q) return all.slice(0, max);
  // Another version of a maker's model (Calian 33-3990XF-14-01): the calculator item of that model comes first.
  const mk = makerPart(t); const maker = mk ? all.filter((x) => x.part === mk).map((x) => ({ ...x, maker: true })) : [];
  const rank = (x) => { const P = x.part.toUpperCase(); const S = squash(P); return P === t ? 0 : P.startsWith(t) || S.startsWith(q) ? 1 : S.includes(q) ? 2 : squash(x.name).includes(q) ? 3 : 9; };
  const ranked = all.map((x) => [rank(x), x]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0] || a[1].part.localeCompare(b[1].part)).map(([, x]) => x).filter((x) => x.part !== mk);
  return [...maker, ...ranked].slice(0, max);
}
function initPartCombo() {
  const pop = document.createElement('div'); pop.id = 'part-pop'; pop.className = 'combo-pop'; pop.setAttribute('role', 'listbox'); pop.setAttribute('aria-label', 'Part numbers'); pop.hidden = true;
  document.body.appendChild(pop);
  pop.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box
  pop.addEventListener('click', (e) => { const o = e.target.closest('.combo-opt'); if (o) pickPart(+o.dataset.i); });
  document.addEventListener('focusin', (e) => { if (e.target?.dataset?.combo === 'part') { COMBO.input = e.target; drawCombo(); } });
  document.addEventListener('input', (e) => { if (e.target === COMBO.input) { COMBO.hit = -1; drawCombo(); } });
  document.addEventListener('focusout', (e) => { if (e.target === COMBO.input) setTimeout(() => { if (document.activeElement !== e.target) closeCombo(); }, 120); });
  document.addEventListener('keydown', comboKey);
  window.addEventListener('resize', placeCombo); window.addEventListener('scroll', placeCombo, true);
}
function drawCombo() {
  const pop = $('#part-pop'); const inp = COMBO.input; if (!pop || !inp || !inp.isConnected) return closeCombo();
  COMBO.items = partMatches(inp.value);
  pop.innerHTML = COMBO.items.length
    ? COMBO.items.map((x, i) => `<div class="combo-opt${i === COMBO.hit ? ' on' : ''}" role="option" id="po-${i}" aria-selected="${i === COMBO.hit}" data-i="${i}"><b>${esc(x.part)}</b>${unitPrice(x.part) !== null ? `<em class="combo-price">${money(unitPrice(x.part))}</em>` : ''}${x.maker ? `<span>Same model as ${esc(inp.value.trim())}: check the version${x.name ? '. ' + esc(x.name) : ''}</span>` : x.name ? `<span>${esc(x.name)}</span>` : ''}</div>`).join('')
    : '<div class="combo-none">No part in Calculator v12 matches. It may be end of life.</div>';
  pop.hidden = false; inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'part-pop');
  if (COMBO.hit >= 0) inp.setAttribute('aria-activedescendant', `po-${COMBO.hit}`); else inp.removeAttribute('aria-activedescendant');
  placeCombo();
  const on = pop.querySelector('.combo-opt.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function placeCombo() {
  const pop = $('#part-pop'); const inp = COMBO.input; if (!pop || pop.hidden || !inp) return;
  if (!inp.isConnected) return closeCombo();
  const r = inp.getBoundingClientRect(); const below = window.innerHeight - r.bottom;
  pop.style.left = `${Math.max(8, r.left)}px`; pop.style.width = `${Math.min(Math.max(r.width, 280), window.innerWidth - 16)}px`;
  if (below < 200 && r.top > below) { pop.style.top = ''; pop.style.bottom = `${window.innerHeight - r.top + 4}px`; } else { pop.style.bottom = ''; pop.style.top = `${r.bottom + 4}px`; }
}
function closeCombo() { const pop = $('#part-pop'); if (pop) { pop.hidden = true; pop.innerHTML = ''; } if (COMBO.input) { COMBO.input.setAttribute('aria-expanded', 'false'); COMBO.input.removeAttribute('aria-activedescendant'); } COMBO.input = null; COMBO.hit = -1; }
function pickPart(i) {
  const x = COMBO.items[i]; const inp = COMBO.input; if (!x || !inp) return;
  inp.value = x.part; closeCombo();
  inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
}
function comboKey(e) {
  if (!COMBO.input || e.target !== COMBO.input) return;
  const pop = $('#part-pop'); const n = COMBO.items.length;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); if (pop.hidden) drawCombo(); COMBO.hit = e.key === 'ArrowDown' ? (COMBO.hit + 1) % n : (COMBO.hit <= 0 ? n - 1 : COMBO.hit - 1); drawCombo(); }
  else if (e.key === 'Enter' && !pop.hidden && COMBO.hit >= 0) { e.preventDefault(); pickPart(COMBO.hit); }
  else if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); const inp = COMBO.input; closeCombo(); COMBO.input = inp; }
  else if (e.key === 'Tab') closeCombo();
}
function onSuggKey(e) {
  const m = /^(shipTo|billTo)\.street$/.exec(e.target?.dataset?.path || ''); if (!m) return;
  const pre = m[1]; const list = SUGG[pre] || []; if (!list.length) return;
  const hit = SUGG_HIT[pre] ?? -1;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); SUGG_HIT[pre] = e.key === 'ArrowDown' ? (hit + 1) % list.length : (hit <= 0 ? list.length - 1 : hit - 1); drawSugg(pre); }
  else if (e.key === 'Enter' && hit >= 0) { e.preventDefault(); useSuggestion(pre, hit); }
  else if (e.key === 'Escape') { e.preventDefault(); closeSugg(pre); }
}
async function useSuggestion(pre, i) {
  let x = (SUGG[pre] || [])[i]; if (!x) return;
  // A Google suggestion carries no ZIP yet: one lookup when picked fills it in.
  if (x.placeId) {
    const session = SUGG_SESSION[pre]; SUGG_SESSION[pre] = '';
    try { const d = await fetch('api/address/place?' + new URLSearchParams({ id: x.placeId, session })).then((r) => r.json()); if (d.error || !d.zip) throw new Error(d.error); x = d; }
    catch { toast('That address could not be completed. Type the city, state and ZIP, or pick another.', 6000); return; }
  }
  SUGG_SESSION[pre] = '';
  const a = Q[pre]; const rest = (a.street || []).slice(1);
  Object.assign(a, { street: [x.street, ...rest], city: x.city, state: x.state, zip: x.zip });
  if (pre === 'shipTo' && Q.billSame !== false) Q.billTo = billFromShip();
  closeSugg(pre); suggSeq++; rememberCustomer(); save(); rerenderStep(); if (pre === 'shipTo') autoLookups(0);
}
function autoLookups(delay = 0) {
  clearTimeout(lookupTimer);
  lookupTimer = setTimeout(() => { runTax(); runFreight(); runExtraFreight(); }, delay);
}
async function runTax(force) {
  if (!Q || !SERVER.ok) return;
  const a = Q.shipTo; if (!a.state || !/^\d{5}/.test(a.zip || '')) return;
  const key = taxKeyOf(); const lk = Q._taxLookup || {};
  if (!force && lk.key === key && (lk.result || lk.pending)) return;
  const qid = Q.id;
  Q._taxLookup = { key, pending: true, retries: lk.retries || 0, result: force === 'auto' ? lk.result : undefined }; if (force !== 'auto') refresh();
  try {
    const r = await fetch('api/tax', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ street: a.street, city: a.city, state: a.state, zip: a.zip }) }).then((x) => x.json());
    if (!Q || Q.id !== qid || taxKeyOf() !== key) return;
    const retries = force === 'auto' ? (lk.retries || 0) + 1 : 0;
    Q._taxLookup = { key, result: r, at: Date.now(), retries };
    // The street-level service asked us to wait: check again by itself, a few times at most.
    if (r && r.retryAfter && retries < 4) { clearTimeout(runTax.t); runTax.t = setTimeout(() => { if (Q && Q.id === qid && taxKeyOf() === key) runTax('auto'); }, (r.retryAfter + 2) * 1000); }
  } catch { if (Q && Q.id === qid) Q._taxLookup = { key, error: 'the tax lookup could not be reached' }; }
  refresh(true);
}
async function runFreight(force) {
  if (!Q || !SERVER.ok || !Q.deliveryTerm || Q.deliveryTerm === 'FCA' || isDestinationTerm(Q.deliveryTerm)) return;
  const { pack } = packagesNow();
  if (!/^\d{5}/.test(Q.shipTo.zip || '') || !pack.boxes.length || pack.unknown.length) { Q._freight = null; return refresh(); }
  const key = freightKeyOf(); const fl = Q._freight || {};
  if (!force && fl.key === key && (fl.result || fl.pending)) return;
  const qid = Q.id;
  Q._freight = { key, pending: true }; refresh();
  const body = { zip: Q.shipTo.zip, state: Q.shipTo.state, city: Q.shipTo.city, residential: true, shipDate: Q.quoteDate, declaredValue: 0, fuel: CFG.shipping.fuel || [], packages: pack.boxes.map((b) => ({ name: b.box, count: b.count, dimsCm: b.dimsCm, weightKg: b.weight })) };
  try {
    const r = await fetch('api/freight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json());
    if (!Q || Q.id !== qid || freightKeyOf() !== key) return;
    Q._freight = { key, result: r, at: Date.now() };
  } catch { if (Q && Q.id === qid) Q._freight = { key, error: 'the freight calculator could not be reached' }; }
  refresh(true);
}
// Budgetary estimate: a FedEx price for each extra quantity the customer asked about.
async function runExtraFreight() {
  if (!Q || Q.docType !== 'estimate' || Q.deliveryTerm !== 'CPT' || !SERVER.ok) return;
  const qid = Q.id; let changed = false;
  for (const x of Q.extraQtys || []) {
    const n = Number(x.qty);
    if (!(n > 0 && Number.isInteger(n)) || (x.manual !== '' && x.manual != null)) continue;
    const ev = evaluate({ ...Q, lines: Q.lines.map((l) => ({ ...l, qty: l.part ? n : l.qty })) });
    const pack = quotePacking(ev.calc.lines.filter((l) => l.entry), null);
    const key = JSON.stringify([n, Q.shipTo.zip, Q.shipTo.state, pack.boxes.map((b) => b.box + b.count), Q.quoteDate, Q.shipService || '']);
    if (x.shipping && x.shipping.key === key && (x.shipping.status === 'confirmed' || x.shipping.pending)) continue;
    changed = true;
    if (!/^\d{5}/.test(Q.shipTo.zip || '') || !pack.boxes.length || pack.unknown.length) { x.shipping = { key, status: 'unresolved', missing: 'enter the ship-to ZIP code and check the packing first' }; continue; }
    x.shipping = { key, status: 'unresolved', pending: true }; refresh();
    const body = { zip: Q.shipTo.zip, state: Q.shipTo.state, city: Q.shipTo.city, residential: true, shipDate: Q.quoteDate, declaredValue: 0, fuel: CFG.shipping.fuel || [], packages: pack.boxes.map((b) => ({ name: b.box, count: b.count, dimsCm: b.dimsCm, weightKg: b.weight })) };
    try {
      const r = await fetch('api/freight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((y) => y.json());
      if (!Q || Q.id !== qid) return;
      const svc = r.ok && (r.services.find((v) => v.id === Q.shipService) || r.services.find((v) => v.id === r.recommended) || r.services[0]);
      x.shipping = svc ? { key, status: 'confirmed', amount: svc.amount, source: `${r.label}, ${svc.name}` } : { key, status: 'unresolved', missing: (r.missing || []).join('; ') || 'FedEx could not rate this shipment' };
    } catch { if (Q && Q.id === qid) x.shipping = { key, status: 'unresolved', missing: 'the freight calculator could not be reached' }; }
  }
  if (changed && Q && Q.id === qid) { save(); refresh(true); }
}
function deriveShipping() {
  if (Q.deliveryTerm === 'FCA') return { status: 'confirmed', amount: '', source: 'FCA: customer collects' };
  // Policy v2 section 5: DAP and FOB Destination carry Beth Barrett's freight figure, with transit insurance.
  if (isDestinationTerm(Q.deliveryTerm)) {
    const b = Q.bethFreight || {};
    return b.amount !== '' && b.amount != null && !isNaN(Number(b.amount)) ? { status: 'confirmed', amount: Number(b.amount), source: `Beth Barrett's freight figure, including transit insurance${b.note ? ' (' + b.note + ')' : ''}`, beth: true, cost: Q.shipCost !== '' && Q.shipCost != null ? Number(Q.shipCost) : '', costSource: Q.shipCost !== '' && Q.shipCost != null ? 'entered by hand' : '' } : { status: 'unresolved', amount: '', missing: "Beth Barrett's freight figure" };
  }
  const m = Q.shippingManual;
  if (m && m.on) return m.amount !== '' && m.amount != null ? { status: 'confirmed', amount: Number(m.amount), source: m.source || 'figure entered by hand', cost: Q.shipCost !== '' && Q.shipCost != null ? Number(Q.shipCost) : '', costSource: 'entered by hand' } : { status: 'unresolved', amount: '', missing: 'enter the shipping figure' };
  const { pack, ev } = packagesNow();
  const badParts = ev.calc.lines.filter((l) => !l.entry).map((l) => l.part);
  if (badParts.length) return { status: 'unresolved', amount: '', missing: `${badParts.join(', ')} ${badParts.length > 1 ? 'are' : 'is'} not on the price list. Fix the part number on the Products step first` };
  if (pack.unknown.length) return { status: 'unresolved', amount: '', missing: `we do not know how ${pack.unknown.join(', ')} ${pack.unknown.length > 1 ? 'are' : 'is'} packed. Choose the box on the Products step` };
  if (!pack.boxes.length) return Q.lines.some((l) => l.part) ? { status: 'confirmed', amount: 0, source: 'nothing to ship' } : { status: 'unresolved', amount: '', missing: 'add products first' };
  if (!/^\d{5}/.test(Q.shipTo.zip || '')) return { status: 'unresolved', amount: '', missing: 'enter the ship-to ZIP code' };
  if (!SERVER.ok) return { status: 'unresolved', amount: '', missing: 'the freight calculator needs the site server. Enter the figure by hand' };
  // Nothing is looked up until the salesperson picks how it ships (no spinner that never ends).
  if (!Q.deliveryTerm) return { status: 'unresolved', amount: '', missing: 'choose the delivery term first' };
  const fl = Q._freight || {};
  if (fl.pending || (!fl.result && !fl.error)) return { status: 'unresolved', amount: '', missing: 'working it out', pending: true };
  if (!fl.result) return { status: 'unresolved', amount: '', missing: fl.error };
  const r = fl.result;
  if (!r.ok) return { status: 'unresolved', amount: '', missing: (r.missing || []).join('; ') || 'FedEx could not rate this shipment' };
  const svc = r.services.find((s) => s.id === Q.shipService) || r.services.find((s) => s.id === r.recommended) || r.services[0];
  // The breakdown is shown only when its parts add up to the charge on the quote (FedEx's live breakdown is for the account rate, which the quote never charges).
  const parts = (svc.base ?? 0) + (svc.surcharges || []).reduce((t, x) => t + x.amount, 0);
  const detail = svc.base != null && Math.abs(parts - svc.amount) < 0.01 ? `${r.cartons} box${r.cartons === 1 ? '' : 'es'}: ${money(svc.base)} base${svc.surcharges.map((x) => ` + ${x.label} ${money(x.amount)}`).join('')}.` : `${r.cartons} box${r.cartons === 1 ? '' : 'es'}, FedEx published rate ${money(svc.amount)}.`;
  // Our own cost (FedEx account rate) matters where a state taxes only what is charged above cost.
  const cost = r.mode !== 'list' && typeof svc.accountAmount === 'number' ? svc.accountAmount : (Q.shipCost !== '' && Q.shipCost != null ? Number(Q.shipCost) : '');
  return { status: 'confirmed', amount: svc.amount, cost, costSource: r.mode !== 'list' && typeof svc.accountAmount === 'number' ? 'FedEx account rate' : cost !== '' ? 'entered by hand' : '', source: `${r.label}, ${svc.name}`, service: svc.id, mode: r.mode, detail };
}

// ------------------------------------------------------------------ rendering
function renderQuote() {
  const ev = evaluate(Q);
  const i = stepIndex(STEP);
  app.innerHTML = `<div class="page quote">
    <div class="qhead">
      <div class="grow"><div class="eyebrow">${esc(quoteRef(Q))} · ${Q.source === 'salesforce' ? 'From ' + esc(Q.sourceFileName) : Q.source === 'email' ? 'From the customer\'s email' : 'Typed in'}</div><h1>${esc(Q.customer || (isEst() ? 'New estimate' : 'New quotation'))}</h1></div>
      <div class="saved small muted">${ICON.check} Saved automatically</div>
    </div>
    <nav class="stepper" id="stepper" aria-label="Quote steps">${stepperHtml(ev)}</nav>
    <div class="layout">
      <div class="main"><div id="step" class="step">${stepHtml(ev)}</div>
        <div class="step-nav" id="step-nav">${stepNavHtml(i, ev)}</div>
      </div>
      <aside class="side" id="side">${sideHtml(ev)}</aside>
    </div></div>`;
  afterStep();
}
// Steven, 30 Nov: nobody moves on to filing or sending until the step before is
// really finished. The button stays, greyed, and says exactly what is left.
function gateFor(id, ev) {
  // Sean, 2 Dec: a step opens once every step before it is finished. Going back to fix
  // one thing never locks anything again unless the fix leaves an earlier step unfinished.
  const st = stepStatus(ev);
  const open = STEPS.slice(0, Math.min(stepIndex(id), 4)).find((s) => st[s.id]);
  if (open) return `Finish ${open.title} first: ${st[open.id]} thing${st[open.id] > 1 ? 's' : ''} still open`;
  if (id === 'approval' && !ev.ready) return `Finish the ${noun()} first: ${ev.blockers.length} thing${ev.blockers.length > 1 ? 's' : ''} still open`;
  if (id === 'send' && !ev.ready) return `Finish the ${noun()} first: ${ev.blockers.length} thing${ev.blockers.length > 1 ? 's' : ''} still open`;
  if (id === 'send') {
    const t = finishTasks(ev).find((x) => x.stage === 'approval' && !x.done);
    if (t) return { folders: 'First put the files in SharePoint (step 1 above)', review: 'First download the review email and send it (step 2 above)', approvals: 'First record BD Operations\' approval (step 3 above)' }[t.id];
  }
  return '';
}
function stepNavHtml(i, ev) {
  return `${i > 0 ? `<a class="btn" href="#/q/${Q.id}/${STEPS[i - 1].id}">${ICON.left} Back</a>` : '<a class="btn ghost" href="#/">All quotes</a>'}<span class="grow"></span>${i < STEPS.length - 1 ? continueBtn(STEPS[i + 1], ev) : '<a class="btn" href="#/">All quotes</a>'}`;
}
function continueBtn(next, ev) {
  const why = gateFor(next.id, ev);
  const label = `Continue to ${esc(next.title.toLowerCase())} ${ICON.right}`;
  return why ? `<span class="gate-why">${ICON.lock || ''}${esc(why)}</span><button class="btn primary" disabled aria-disabled="true">${label}</button>` : `<a class="btn primary" href="#/q/${Q.id}/${next.id}">${label}</a>`;
}
function afterStep() {
  if (STEP === 'review') renderPreviewInline();
  if (STEP === 'approval') renderFilingSteps();
}
function stepStatus(ev) {
  const out = Object.fromEntries(STEPS.map((s) => [s.id, 0]));
  for (const b of ev.blockers) out[stepOf(b.field)]++;
  return out;
}
function stepperHtml(ev) {
  const st = stepStatus(ev); const cur = stepIndex(STEP);
  const approved = isApproved(Q, ev, contentHash(Q));
  const visited = Q.visited || {};
  return `<ol>${STEPS.map((s, i) => {
    const attention = i < 4 && st[s.id] && (visited[s.id] || i < cur);
    let done = i < 4 ? !st[s.id] && (visited[s.id] || i < cur) : s.id === 'review' ? ev.ready && (visited.review || i < cur) : s.id === 'approval' ? approved : issuedNow(Q);
    if (i === cur && i < 4 && st[s.id]) done = false;
    const cls = [i === cur ? 'current' : '', attention ? 'attention' : '', done ? 'done' : ''].join(' ');
    const lock = i > cur && gateFor(s.id, ev);
    if (lock) return `<li class="locked"><span class="step-link" title="${esc(lock)}" aria-disabled="true"><span class="dot">${ICON.lock}</span><span class="lbl"><b>${esc(s.title)}</b><small>${esc(s.sub)}</small></span></span></li>`;
    return `<li class="${cls}"><a href="#/q/${Q.id}/${s.id}" ${i === cur ? 'aria-current="step"' : ''}><span class="dot">${attention ? '!' : done ? ICON.check : i + 1}</span><span class="lbl"><b>${esc(s.title)}</b><small>${attention ? `${st[s.id]} to finish` : esc(s.sub)}</small></span></a></li>`;
  }).join('')}</ol><div class="stepper-mobile"><div><b>Step ${cur + 1} of ${STEPS.length}</b> · ${esc(STEPS[cur].title)}</div><div class="bar"><i style="width:${((cur + 1) / STEPS.length) * 100}%"></i></div></div>`;
}
function stepHtml(ev) {
  (Q.visited ||= {})[STEP] = true;
  switch (STEP) {
    case 'customer': return stepCustomer(ev);
    case 'items': return stepItems(ev);
    case 'delivery': return stepDelivery(ev);
    case 'questions': return stepQuestions(ev);
    case 'review': return stepReview(ev);
    case 'approval': return stepApproval(ev);
    case 'send': return stepSend(ev);
    default: return '';
  }
}

// ---- form helpers
function get(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function set(o, path, v) { const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] ??= /^\d+$/.test(k) ? [] : {}), o); t[last] = v; }
function field(path, label, opts = {}) {
  const v = get(Q, path) ?? '';
  const need = opts.need && !String(Array.isArray(v) ? v.join('') : v).trim();
  const type = opts.type || 'text';
  const id = 'f_' + path.replace(/\W/g, '_');
  const inner = opts.options
    ? `<select id="${id}" data-path="${path}" class="${need ? 'need' : ''}">${opts.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`
    : opts.area ? `<textarea id="${id}" data-path="${path}" rows="${opts.rows || 2}" placeholder="${esc(opts.ph || '')}" class="${need ? 'need' : ''}">${esc(Array.isArray(v) ? v.join('\n') : v)}</textarea>`
      : `<input id="${id}" type="${type}" data-path="${path}" value="${esc(v)}" placeholder="${esc(opts.ph || '')}" class="${need ? 'need' : ''}" ${opts.list ? `list="${opts.list}"` : ''} ${opts.step ? `step="${opts.step}"` : ''} ${opts.min !== undefined ? `min="${opts.min}"` : ''} ${opts.auto ? `autocomplete="${opts.auto}"` : ''} ${opts.mode ? `inputmode="${opts.mode}"` : ''}>`;
  return `<div class="f ${opts.cls || 'c6'}"><label for="${id}">${esc(label)}${opts.optional ? ' <span class="opt">optional</span>' : ''}</label>${inner}${opts.hint ? `<span class="hint">${opts.hint}</span>` : ''}</div>`;
}
const stateOpts = [['', 'Choose a state'], ...Object.entries(US_STATES).map(([k, v]) => [k, v])];
function yesNo(key, on, question, help, inner) {
  return `<div class="q ${on ? 'open' : ''}"><div class="q-row"><div class="q-text"><b>${question}</b>${help ? `<span>${help}</span>` : ''}</div>
    <div class="seg" role="group" aria-label="${esc(question)}"><button class="${!on ? 'on' : ''}" data-action="yn" data-k="${key}" data-v="no" aria-pressed="${!on}">No</button><button class="${on ? 'on' : ''}" data-action="yn" data-k="${key}" data-v="yes" aria-pressed="${on}">Yes</button></div></div>
    ${on && inner ? `<div class="q-more grid">${inner}</div>` : ''}</div>`;
}
const card = (title, body, opts = {}) => `<section class="card ${opts.cls || ''}" ${opts.id ? `id="${opts.id}"` : ''}><div class="card-hd"><h2>${title}</h2>${opts.aside ? `<span class="grow"></span>${opts.aside}` : ''}</div>${opts.lead ? `<p class="lead">${opts.lead}</p>` : ''}<div class="card-bd">${body}</div></section>`;
const note = (kind, html) => `<div class="note ${kind}"><span class="note-ico">${ICON[kind] || ''}</span><div>${html}</div></div>`;
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const pctTxt = (r) => (r * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '%';

// ---- step 1: customer
// A building number such as "L6-1581" (Kennedy Space Center) is never in the Census Bureau's street list, so its
// miss is expected, not a mistake to fix: say so plainly, and that the ZIP code's rate is used.
// The Census Bureau's street list misses some real addresses: business campuses, new buildings, building numbers
// on bases (Sean, 4 Dec 2026: 5600 West Sand Lake Road, Orlando, which Google suggests). When the ZIP has one tax
// rate the street is not needed, so this is a calm note. Only when the rate depends on the street is it a warning.
function censusMissNote(n, lk) {
  const street = esc(((Q.shipTo.street || []).find((x) => /^\d/.test(String(x || '').trim())) || (Q.shipTo.street || [])[0] || '').trim());
  const zip = esc(String(Q.shipTo.zip || '').slice(0, 5));
  if (buildingStyleNumber(Q.shipTo.street)) return note('info', `${street} is a building number that the US Census Bureau's street list does not have (common on bases and space centers). Nothing to fix: sales tax uses the rate for ZIP ${zip}.`);
  if (lk && lk.confirmed) return note('info', `${street} is not in the US Census Bureau's street list (it misses some business sites and newer buildings). Nothing to fix: ZIP ${zip} has one sales tax rate, and that is the rate used.`);
  return note('warn', `${street} is not in the US Census Bureau's street list, and ZIP ${zip} has more than one sales tax rate, so the rate needs the street. Check the street, city and ZIP. If they are right, enter the rate under Sales tax.`);
}
function addrCheckHtml() {
  if (zipStateMismatch(Q.shipTo.zip, Q.shipTo.state)) return note('warn', `ZIP ${esc(Q.shipTo.zip)} is ${esc(zipStatesText(zipStates(Q.shipTo.zip)))}, but the state is ${esc(stateName(Q.shipTo.state))}. Check both: tax and shipping depend on them.`);
  const lk = (Q._taxLookup || {}).result;
  if (lk && lk.suggested) { const g = lk.suggested; const label = [titleCase(g.line1), titleCase(g.city), g.zip].filter(Boolean).join(', '); const typed = [(Q.shipTo.street || []).find((x) => /^\d/.test(String(x || '').trim())) || '', Q.shipTo.city, String(Q.shipTo.zip || '').slice(0, 5)].filter(Boolean).join(', '); void typed; return note('warn', `The US Census Bureau has this address as <b>${esc(label)}</b>. <button class="btn link" data-action="use-street" data-street="${esc(titleCase(g.line1))}" data-city="${esc(titleCase(g.city))}" data-zip="${esc(g.zip)}">Use it</button>, or check it with the customer.${lk.confirmed ? '' : ' Sales tax waits until this is settled.'}`); }
  if (!lk || !lk.ok || !lk.address) return '';
  if (lk.address.matched) return note('ok', `Address found: ${esc(lk.address.matched)}${lk.address.county ? ', ' + esc(lk.address.county) : ''}.`);
  if (lk.address.verifiedBy) return note('ok', `Address found (${esc(lk.address.verifiedBy)}): ${esc(lk.address.verifiedAs || '')}.`);
  return (lk.notes || []).filter((n) => /could not find this street/.test(n)).map((n) => censusMissNote(n, lk)).join('');
}
// Ship to and Bill to each need a company, a contact, or both (Sean, 3 Dec 2026).
function partyOk(which) { return !!partyName(Q, which); }
function partyNote(which) { return partyOk(which) ? '' : `<p class="c12 small muted" style="margin:0">A company, a contact, or both.</p>`; }
function stepCustomer() {
  const owners = (CFG.owners || []).filter((o) => o.active !== false);
  const o = owners.find((x) => x.id === Q.ownerId);
  const missing = o ? ['title', 'email', 'phone'].filter((k) => !(k === 'title' ? ownerTitle(o) : o[k])) : [];
  // A "not found" line goes away as soon as that field is filled in.
  const filled = { 'Ship-to ZIP code': () => /^\d{5}/.test(Q.shipTo.zip || ''), 'Ship-to address': () => (Q.shipTo.street || []).some(Boolean) && Q.shipTo.city, 'Customer name': () => Q.customer, 'Quote number': () => Q.sfQuote, 'Line items': () => (Q.lines || []).some((l) => l.part) };
  const imp = (Q.importNotes || []).filter((n) => { const m = /^Not (?:found in the PDF|in the email): (.+?)\. Please fill it in\.$/.exec(n); return !(m && filled[m[1]] && filled[m[1]]()); });
  const sameAddr = Q.billSame !== false;
  const sameContact = Q.billSame !== false; // one switch: billing information is the same as shipping
  return `
  ${Q.source === 'salesforce' ? note('info', `Read from <b>${esc(Q.sourceFileName)}</b>. ${imp.length ? 'Check the details and fill in anything marked.' : 'Check the details.'}${imp.length ? '<ul>' + imp.map((n) => `<li>${esc(n)}</li>`).join('') + '</ul>' : ''}`) : ''}
  ${docCard()}
  ${dealCard()}
  ${card('From', `<p class="lead">The account manager, AE or SDR whose name, email and phone go on the ${noun()} and sign the emails.</p><div class="grid">
    ${field('ownerId', `Who is this ${noun()} from?`, { cls: 'c6', options: [['', 'Choose a person'], ...owners.map((x) => [x.id, ownerTitle(x) ? `${x.name}, ${ownerTitle(x)}` : x.name]), ['__new', '+ Someone not on the list']], need: true })}
    ${o ? `<div class="c6 owner-card"><b>${esc(o.name)}</b><span>${esc([ownerTitle(o), o.email, o.phone].filter(Boolean).join(' · ') || 'No contact details yet')}</span></div>` : ''}
    ${Q.ownerId === '__new' ? `<div class="c12"><div class="grid tight">
      <div class="f c4"><label for="nw_name">Name</label><input id="nw_name" data-new-owner="name" autocomplete="name"></div>
      <div class="f c8"><label for="nw_title">Job title on the quote</label><input id="nw_title" data-new-owner="title" list="titles" placeholder="For example, Account Executive">${titleList()}</div>
      <div class="f c6"><label for="nw_email">Email</label><input id="nw_email" type="email" data-new-owner="email"></div>
      <div class="f c6"><label for="nw_phone">Phone</label><input id="nw_phone" type="tel" data-new-owner="phone"></div>
      <div class="c12"><button class="btn primary" data-action="add-owner">Add and use on this quote</button> <span class="small muted">Saved for everyone, so next time it is in the list.</span></div></div></div>` : ''}
    ${o && missing.length ? `<div class="c12">${note('warn', `The ${noun()} shows ${esc(o.name)}'s ${missing.map((k) => (k === 'title' ? 'job title' : k)).join(', ').replace(/, ([^,]*)$/, ' and $1')}. Add ${missing.length > 1 ? 'them' : 'it'} once and every quote uses ${missing.length > 1 ? 'them' : 'it'}.`)}<div class="grid tight">
      ${missing.map((k) => k === 'title' ? `<div class="f c4"><label for="own_title">Job title</label><input id="own_title" data-owner-field="title" list="titles">${titleList()}</div>` : `<div class="f c4"><label for="own_${k}">${{ email: 'Email', phone: 'Phone' }[k]}</label><input id="own_${k}" data-owner-field="${k}" type="${k === 'email' ? 'email' : 'tel'}"></div>`).join('')}
      <div class="c12"><button class="btn" data-action="save-owner">Save to ${esc(o.name)}'s details</button></div></div></div>` : ''}
  </div>`)}
  ${card('Ship to', `<div class="grid">
    ${partyNote('ship')}
    ${field('shipTo.company', 'Company', { cls: 'c6', need: !partyOk('ship'), list: 'customers', auto: 'off' })}
    ${field('shipContact.name', 'Contact', { cls: 'c6', need: !partyOk('ship'), hint: 'The person receiving the goods' })}
    ${field('shipContact.title', 'Job title', { cls: 'c4', optional: true })}
    ${field('shipContact.email', 'Email', { cls: 'c4', optional: true, type: 'email' })}
    ${field('shipContact.phone', 'Phone or cell', { cls: 'c4', optional: true, type: 'tel' })}
    ${field('shipTo.street', 'Street address', { cls: 'c12', area: true, rows: 2, need: true, ph: 'Start typing: number and street. Suite or building on the next line.' })}
    <div class="c12 addr-sugg" id="sugg-shipTo"></div>
    ${field('shipTo.city', 'City', { cls: 'c5', need: true })}
    ${field('shipTo.state', 'State', { cls: 'c4', options: stateOpts, need: true })}
    ${field('shipTo.zip', 'ZIP code', { cls: 'c3', need: true, mode: 'numeric' })}
    <div class="c12" id="addr-check">${addrCheckHtml()}</div>
  </div>`)}
  ${card('Bill to', `<div class="grid">
    <label class="check c12"><input type="checkbox" data-action="bill-same" ${sameAddr ? 'checked' : ''}> Billing information is the same as shipping</label>
    ${sameAddr ? '' : `${partyNote('bill')}
    ${field('billTo.company', 'Company', { cls: 'c6', need: !partyOk('bill'), list: 'customers', auto: 'off', hint: 'Legal name, as on their purchase orders' })}
    ${field('contact.name', 'Contact', { cls: 'c6', need: !partyOk('bill'), ph: 'A person, or a team such as Accounts Payable', hint: `The ${noun()} is addressed to them` })}
    ${field('contact.title', 'Job title', { cls: 'c4', optional: true })}
    ${field('contact.email', 'Email', { cls: 'c4', optional: true, type: 'email' })}
    ${field('contact.phone', 'Phone or cell', { cls: 'c4', optional: true, type: 'tel' })}
    ${field('billTo.street', 'Street address', { cls: 'c12', area: true, rows: 2, need: true, ph: 'Start typing: number and street. Suite or building on the next line.' })}
    <div class="c12 addr-sugg" id="sugg-billTo"></div>
    ${field('billTo.city', 'City', { cls: 'c5', need: true })}
    ${field('billTo.state', 'State', { cls: 'c4', options: stateOpts, need: true })}
    ${field('billTo.zip', 'ZIP code', { cls: 'c3', need: true, mode: 'numeric' })}`}
  </div><datalist id="customers">${Object.values(CFG.customers || {}).map((c) => `<option value="${esc(c.customer)}">`).join('')}</datalist>`)}
  ${card('Their request', `${yesNo('nonCatalog', !!Q.nonCatalog, 'Is any of it more than a catalog order?', 'Most answer No. Development, integration, services, a data deliverable, a new certification, a formal RFP, a white paper or a multi-year agreement. <b>If YES, it is not built in the Quote Desk.</b>', field('nonCatalogReason', 'What is it?', { cls: 'c12', need: true }))}
    <div class="grid">
    ${field('request', 'What they asked for', { cls: 'c12', hint: `Shown as "Request" on the ${noun()}. Filled in for you; change it if you like.` })}
    ${field('sfQuote', 'Salesforce quote number', { cls: 'c6', optional: true, ph: 'Q-000000', hint: Q.sfQuote ? 'Shown in the Reference field' : `Policy v2: make a Salesforce quote for every offer (never sent) and type its number here. Until then the ${noun()} carries ${quoteRef(Q)}.` })}
    ${field('quoteDate', 'Date', { cls: 'c6', type: 'date', need: true, hint: 'The day it goes out' })}
  </div>
  <details class="breakdown more-req" ${['customerRef', 'requestDate', 'responseDue', 'program', 'dpas'].some((k) => Q[k]) ? 'open' : ''}><summary>More from their request (optional): RFQ number, dates, program${Q.dealType === 'commercial' ? '' : ', DPAS rating'}</summary><div class="grid">
    ${field('customerRef', "Customer's RFQ or reference number", { cls: 'c6', optional: true, hint: 'Shown in the Reference field' })}
    ${field('program', 'Program name', { cls: 'c6', optional: true, hint: 'Only if the customer named one' })}
    ${field('requestDate', 'Date of their request', { cls: 'c4', type: 'date', optional: true })}
    ${field('responseDue', 'They need our answer by', { cls: 'c4', type: 'date', optional: true })}
    ${Q.dealType === 'commercial' ? '' : field('dpas', 'DPAS rating', { cls: 'c4', optional: true, ph: 'Not stated' })}
  </div></details>
  ${docsHtml()}`)}`;
}

// ---- step 2: products
function lineNote(l) {
  if (!l.entry) {
    const P = String(l.part || '').toUpperCase();
    const mk = makerPart(P);
    if (mk) return `<div class="line-note"><span class="warn">${esc(l.part)} looks like another version of the same model as ${esc(mk)}${productName(mk) || catalogDesc(mk) ? ' (' + esc(productName(mk) || catalogDesc(mk)) + ')' : ''}, the version in Calculator v12. If they can take ${esc(mk)}, use it to price this line:</span> <button class="btn small" data-action="use-part" data-from="${esc(l.part)}" data-part="${esc(mk)}" data-keep="1">Use ${esc(mk)}</button></div>`;
    const near = nearParts(P);
    return `<div class="line-note"><span class="bad">${esc(l.part)} is not in the US Quote Price Calculator v12, so it cannot be quoted (it may be end of life).${near.length ? ' Current parts close to it:' : ' Check the part number, or ask Carlos.'}</span>${near.map((x) => ` <button class="btn small" data-action="use-part" data-from="${esc(l.part)}" data-part="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  }
  const bits = [];
  if (l.special !== null) bits.push(`<span class="${l.ok ? 'ok' : 'bad'}">Special price ${money(l.special)}${l.approver ? ', approved by ' + esc(l.approver) : ''}.</span>`);
  if (l.requested !== null) bits.push(`<span class="warn">Special price ${money(l.requested)} waiting for Mike Cohen. The review copy shows it, marked PENDING APPROVAL, and the review email asks BD Operations to take it to him. When it comes back approved, press Approved on the File and approve step.</span>`);
  if (l.feePct) bits.push(`<span class="ok">${!l.lineFeeSet && l.feePct === l.stdFee ? 'Standard fee' : 'Fee'} of ${l.feePct}% built into the unit price.</span>`);
  if (l.note) bits.push(`<span class="warn">Price list note: ${esc(l.note)}</span>`);
  if (l.sfUnit !== null && l.unit !== null && Math.abs(l.sfUnit - l.unit) > 0.005) bits.push(`<span class="warn">Salesforce had ${money(l.sfUnit)}${l.sfDisc ? ` (${l.sfDisc}% off)` : ''}. The quote uses the policy price; correct Salesforce afterwards.</span>`);
  if (!l.ok) bits.push(`<span class="bad">${esc(l.check)}</span>`);
  return bits.length ? `<div class="line-note">${bits.join(' ')}</div>` : '';
}
function packOptions(sel) {
  const { boxes, groups } = packagingInfo();
  return `<option value="">Choose</option><optgroup label="Its own box, one per unit">${Object.entries(boxes).map(([b, d]) => `<option value="box:${esc(b)}" ${sel === 'box:' + b ? 'selected' : ''}>${esc(boxName(b))} (${d.dims.join(' × ')} cm, ${d.weight} kg packed)</option>`).join('')}</optgroup>
    <optgroup label="Packed together with similar items">${Object.entries(groups).map(([g, d]) => `<option value="${esc(g)}" ${sel === g ? 'selected' : ''}>Same as ${esc(d.label)}</option>`).join('')}</optgroup>
    <option value="none" ${sel === 'none' ? 'selected' : ''}>Nothing to ship (service, licence, warranty, document)</option>`;
}
// The salesperson's own boxes for this quote, when the guide's answer is wrong.
function boxEditorHtml(pack) {
  const { boxes } = packagingInfo();
  const rows = Q.boxesManual.map((r, i) => `<div class="grid tight box-row"><div class="f c6"><label for="bx_${i}">Box</label><select id="bx_${i}" data-box-i="${i}">${Object.entries(boxes).map(([b, d]) => `<option value="${esc(b)}" ${r.box === b ? 'selected' : ''}>${esc(boxName(b))} (${d.dims.join(' × ')} cm, ${d.weight} kg packed)</option>`).join('')}</select></div>
    <div class="f c3"><label for="bn_${i}">How many</label><input id="bn_${i}" type="number" min="1" step="1" inputmode="numeric" value="${esc(r.count)}" data-boxn-i="${i}"></div>
    <div class="c3 end"><button class="btn link" data-action="box-del" data-i="${i}">Remove</button></div></div>`).join('');
  const guide = pack.auto.unknown.length ? `The packaging guide has no answer for ${esc(pack.auto.unknown.join(', '))}.` : `The packaging guide gives ${esc(boxesText(pack.auto.boxes.map((b) => ({ ...b, box: boxName(b.box) }))))}.`;
  return `${note('info', `<b>Boxes set by hand for this quote.</b> ${guide} FedEx is priced from the boxes below, and the review email says they were changed.`)}
    ${rows || '<p class="small muted">No boxes yet.</p>'}
    <div class="row-btns"><button class="btn" data-action="box-add">Add a box</button><span class="grow"></span><button class="btn link" data-action="boxes-auto">Use the packaging guide's boxes</button></div>
    <p class="small muted">About ${pack.totalWeight} kg in total. To change how a product ships on every quote, use Settings, Shipping and packing.</p>`;
}
function packingHtml(ev) {
  const pack = quotePacking(ev.calc.lines.filter((l) => l.entry), Q.boxesManual);
  if (pack.manual) return boxEditorHtml(pack);
  const packHtml = (pack.unknown.length ? pack.unknown.map((p) => `<div class="unknown-part">${note('warn', `How does <b>${esc(p)}</b> ship? It is not in the packaging guide yet. Choose once and it is remembered for everyone.`)}
      <div class="grid tight"><div class="f c8"><label for="pk_${esc(p)}">Packing for ${esc(p)}</label><select id="pk_${esc(p)}" data-pack-part="${esc(p)}">${packOptions('')}</select></div>
      <div class="c4 end"><button class="btn" data-action="save-pack" data-part="${esc(p)}">Save</button></div></div></div>`).join('') : '')
    + (pack.boxes.length ? `<div class="boxes">${pack.boxes.map((b) => `<div class="box-chip"><b>${b.count} × ${esc(boxName(b.box))}</b><span>${b.dims} cm · ${b.weight} kg each</span></div>`).join('')}</div><p class="small muted">From the shipping packaging guide. About ${pack.totalWeight} kg in total. <button class="btn link" data-action="boxes-edit">Change the boxes</button></p>${(pack.assumed || []).length ? note('warn', `<b>Not in the shipping guide:</b> ${pack.assumed.map((x) => `${esc(x.part)} (packed as ${esc(x.packedAs)})`).join(', ')}. The shipping charge uses this packing. Check it with whoever packs the order; the review email flags it too.`) : ''}${(pack.notes || []).map((n) => note('info', esc(n))).join('')}` : (!pack.unknown.length ? '<p class="small muted">Nothing to ship for these lines.</p>' : '')) + (pack.unknown.length || !pack.boxes.length ? `<p class="small muted"><button class="btn link" data-action="boxes-edit">Set the boxes by hand for this quote</button></p>` : '');
  return packHtml;
}
const boxName = (b) => (/\b(box|case)$/i.test(b) ? b : `${b} box`);
function stepItems(ev) {
  const byIndex = new Map(ev.calc.lines.map((l) => [l.index, l]));
  let k = -1;
  const rows = Q.lines.map((l, i) => {
    if (String(l.part || '').trim()) k++;
    const cl = String(l.part || '').trim() ? byIndex.get(k) : null;
    const open = l.showExc || l.specialPrice;
    return `<div class="line" data-line="${i}">
      <div class="line-grid">
        <div class="f"><label for="lp${i}">Part number</label><input id="lp${i}" data-path="lines.${i}.part" data-combo="part" role="combobox" aria-autocomplete="list" aria-expanded="false" value="${esc(l.part)}" placeholder="Start typing" class="${!l.part ? 'need' : ''} mono" autocomplete="off"></div>
        <div class="f"><label for="ld${i}">Description on the ${noun()}</label><input id="ld${i}" data-path="lines.${i}.desc" value="${esc(l.desc)}" placeholder="${esc(productName(l.part) ? productName(l.part) + ' (automatic)' : 'From the datasheet')}"></div>
        <div class="f qty"><label for="lq${i}">Quantity</label><input id="lq${i}" type="number" min="1" step="1" inputmode="numeric" data-path="lines.${i}.qty" value="${esc(l.qty)}"></div>
        <div class="price"><span>Unit</span><b data-unit="${i}">${cl && cl.unit !== null ? money(cl.unit) : '–'}</b></div>
        <div class="price"><span>Line total</span><b data-ext="${i}">${cl && cl.ext !== null ? money(cl.ext) : '–'}</b></div>
        <button class="icon-btn" title="Remove this line" aria-label="Remove line ${i + 1}" data-action="del-line" data-i="${i}">${ICON.x}</button>
      </div>
      <div data-note="${i}">${cl ? lineNote(cl) : ''}</div>
      ${open ? `<div class="grid exc">
        ${field(`lines.${i}.specialPrice`, 'Special unit price (USD)', { cls: 'c4', type: 'number', step: '0.01', optional: true })}
        ${field(`lines.${i}.approver`, 'Approved by', { cls: 'c4', options: [['', 'Choose'], ...APPROVERS_PRICE.map((a) => [a, a]), [REQUEST_APPROVAL, 'Not yet: ask Mike Cohen']] })}
        ${field(`lines.${i}.earlierDate`, 'Date of their earlier price', { cls: 'c4', type: 'date', optional: true, hint: 'Only when they already hold this price from us.' })}
      </div>` : `<button class="btn link small" data-action="show-exc" data-i="${i}">Special price on this line</button>`}
    </div>`;
  }).join('');
  const packHtml = packingHtml(ev);
  return `
  ${(Q.unmatched || []).length ? note('warn', `Their email also asks for ${Q.unmatched.map((u) => `<b>"${esc(u)}"</b>`).join(', ')}, which the desk could not match to a part. Add the right part below, or <button class="btn link" data-action="unmatched-ok">dismiss this</button>.`) : ''}
  ${card('Products', `<div class="lines">${rows}</div><button class="btn" data-action="add-line">${ICON.plus} Add a product</button>`, { lead: 'One unit price per item, the same at any quantity (Policy v2 section 2), from the US Quote Price Calculator v12: import costs and the standard fee are already inside it.', aside: `<b class="subtotal">Equipment ${money(ev.calc.subtotal)}</b>` })}
  ${card('Packing', packHtml, { id: 'pack-card', lead: 'The boxes are used to work out the FedEx charge.' })}
  ${isEst() ? extraQtysCard(ev) : ''}`;
}

// Budgetary estimate: more quantities the customer asked about. Each gets its own
// table (1.2, 1.3...) with the same unit prices and its own FedEx charge.
function extraQtysCard(ev) {
  const xs = Q.extraQtys || [];
  const fca = Q.deliveryTerm === 'FCA';
  const rows = xs.map((x, i) => {
    const sh = x.shipping || {};
    const st = fca ? '<span class="muted">no shipping line (FCA)</span>' : sh.pending ? '<span class="spinner sm"></span> FedEx…' : sh.status === 'confirmed' ? `<b>${money(sh.amount)}</b> <small class="muted">${esc(sh.source || '')}</small>` : sh.missing ? `<span class="pill warn">${esc(sh.missing)}</span>` : '';
    return `<div class="grid tight exc-row">${field(`extraQtys.${i}.qty`, `Table 1.${i + 2}: units of each product`, { cls: 'c3', type: 'number', min: 1, step: 1, mode: 'numeric', need: !(Number(x.qty) > 0) })}
      <div class="c5 end small">${Number(x.qty) > 0 ? st : ''}</div>
      ${fca ? '' : field(`extraQtys.${i}.manual`, 'Or shipping figure (USD)', { cls: 'c3', type: 'number', step: '0.01', optional: true })}
      <div class="c1 end"><button class="icon-btn" aria-label="Remove quantity" data-action="del-qty" data-i="${i}">${ICON.x}</button></div></div>`;
  }).join('');
  return card('More quantities', `${rows || '<p class="small muted">Only if the customer asked about other quantities. Each one gets its own priced table in the estimate.</p>'}
    <button class="btn" data-action="add-qty">${ICON.plus} Add a quantity</button>`, { lead: 'Same unit prices at every quantity; shipping and tax are worked out for each one.' });
}

// ---- step 3: delivery, payment and tax
function stepDelivery(ev) {
  const c = ev.calc; const term = Q.deliveryTerm;
  const otherTerm = ['FOBO', 'DAP', 'FOBD'].includes(term);
  const choice = (val, title, text) => `<label class="choice ${term === val ? 'on' : ''}"><input type="radio" name="dt" data-path="deliveryTerm" value="${val}" ${term === val ? 'checked' : ''}><b>${title}</b><span>${text}</span></label>`;
  const fl = Q._freight || {}; const r = fl.result;
  let ship = '';
  if (term === 'FCA') ship = note('info', `The customer collects with its own carrier, so the ${noun()} has no shipping line.`);
  else if (isDestinationTerm(term)) {
    const pk = packagesNow().pack;
    ship = `${note('info', `${esc(DELIVERY[term].short)} is outside the standard terms. Under it we replace anything lost or damaged before delivery, so Beth Barrett gives the freight figure, including transit insurance for the full value (${money(c.subtotal)}). Send her the boxes (${esc(boxesText(pk.boxes.map((b) => ({ ...b, box: boxName(b.box) }))))}) and the ship-to address.`)}
      <div class="grid">${field('bethFreight.amount', "Beth Barrett's freight figure (USD)", { cls: 'c4', type: 'number', step: '0.01', need: !(Q.bethFreight && Q.bethFreight.amount !== '' && Q.bethFreight.amount != null) })}${field('bethFreight.note', 'From her email of', { cls: 'c8', optional: true, ph: 'For example: 2 December 2026' })}</div>`;
  }
  else if (Q.shippingManual && Q.shippingManual.on) ship = `<div class="grid">${field('shippingManual.amount', 'Shipping charge (USD)', { cls: 'c4', type: 'number', step: '0.01', need: true })}${field('shippingManual.source', 'Where the figure came from', { cls: 'c8', ph: 'For example: UPS quote 12345, 1 December 2026' })}</div><button class="btn link" data-action="ship-auto">Use the FedEx calculation instead</button>`;
  else {
    const sh = Q.shipping;
    if (sh.pending) ship = '<div class="loading-line"><span class="spinner sm"></span> Working out FedEx shipping…</div>';
    else if (r && r.ok && sh.status === 'confirmed') {
      ship = `${(r.notes || []).filter((n) => /did not offer Ground|could not be reached|did not return a rate|returned only the account rate/.test(n)).map((n) => note('warn', esc(n))).join('')}${(() => { const opt = (s) => `<label class="service ${sh.service === s.id ? 'on' : ''}"><input type="radio" name="svc" data-action="svc" value="${esc(s.id)}" ${sh.service === s.id ? 'checked' : ''}><span class="grow"><b>${esc(s.name)}</b>${s.id === r.recommended ? ' <span class="pill ok">Recommended</span>' : ''}<small>${esc(s.transit)}</small></span><b class="amt">${money(s.amount)}</b></label>`;
        // The chosen service shows; faster services only when the customer asks for them.
        const chosen = r.services.filter((s) => s.id === sh.service); const others = r.services.filter((s) => s.id !== sh.service);
        return `<div class="services">${(chosen.length ? chosen : r.services).map(opt).join('')}</div>${chosen.length && others.length ? `<details class="breakdown"><summary>Faster FedEx services (${others.length})</summary><div class="services">${others.map(opt).join('')}</div></details>` : ''}`; })()}
        <details class="breakdown"><summary>How this was worked out</summary><ul>${(r.packages || []).map((p) => `<li>${p.count} × ${esc(boxName(p.name))}, ${p.inches.join(' × ')} in, ${p.actualLb} lb actual, ${p.dimLb} lb dimensional: billed at ${p.billableLb} lb each</li>`).join('')}
          <li>${esc(sh.detail || '')}</li>${(r.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}${r.mode === 'list' && r.rateFile ? `<li>FedEx standard list rates ${esc(longDate(r.rateFile.effective))} to ${esc(longDate(r.rateFile.through))}; fuel surcharge for the week of ${esc(longDate((r.fuelWeek || [])[0] || ''))}.</li>` : ''}</ul></details>`;
    } else ship = note('warn', r && r.oversize ? `This order needs a quote from FedEx: ${esc(sh.missing)}.` : sh.pending ? 'Getting the FedEx price now.' : `Shipping could not be worked out: ${esc(sh.missing || 'unknown reason')}.`) + (fl.error || (r && !r.ok && !r.oversize) ? '<button class="btn" data-action="freight-retry">Try again</button> ' : '');
    ship += ' <button class="btn link" data-action="ship-manual">Use a different figure</button>';
  }
  const est = isEst();
  const isNet = /^Net \d+/.test(Q.paymentTerms || '');
  return `
  ${card('How does it get to them?', `<div class="choices">
      ${choice('CPT', 'We ship it', 'Most quotes. We send it by FedEx and charge for it on the shipping line (CPT).')}
      ${choice('FCA', 'They collect it', 'Their own carrier account, or collected in Huntsville (FCA). No shipping line.')}
      ${est ? '' : `<button type="button" class="choice ${otherTerm || Q._moreTerms ? 'on' : ''}" data-action="delivery-more"><b>Their order names the term</b><span>FOB Origin, DAP or FOB Destination, only when their order or contract requires it.</span></button>`}
    </div>
    ${est ? '<p class="small muted">A budgetary estimate assumes FCA Huntsville or CPT only.</p>' : otherTerm || Q._moreTerms ? `<div class="choices">
      ${choice('FOBO', 'FOB Origin, Huntsville', 'In place of CPT when their contract or purchase order requires it. Same freight and risk as CPT.')}
      ${choice('DAP', 'DAP, delivered to their site', 'Outside the standard terms. We carry the risk until it arrives; Beth Barrett gives the freight figure.')}
      ${choice('FOBD', 'FOB Destination', 'Outside the standard terms. Same as DAP, in FOB wording.')}
    </div>` : ''}
    ${DELIVERY[term] && DELIVERY[term].needsDoc ? `<div class="grid">${field('deliveryDoc', `Which of their documents requires ${DELIVERY[term].short}?`, { cls: 'c12', need: !String(Q.deliveryDoc || '').trim(), ph: 'For example: Leidos PO 4471, clause 6, or the customer asked in their email of 2 December', hint: isDestinationTerm(term) ? 'Named in the review email, so BD Operations and Beth Barrett review the term (Policy v2 section 5).' : 'Named in the review email.' })}</div>` : ''}
    ${Q.deliveryTermSource && term ? `<p class="small muted">${esc(Q.deliveryTermSource)}.</p>` : !term ? '<p class="small muted">Nothing is picked for you: the delivery term decides the shipping charge and who carries the risk in transit.</p>' : ''}
    ${evidenceList(['delivery'], { none: '' })}
    ${term && term !== 'FCA' && !isDestinationTerm(term) ? '<p class="small muted">FedEx Ground at FedEx\'s own published list rate for these boxes, including its residential surcharge, so the charge is never below FedEx\'s rate for any address.</p>' : ''}`)}
  ${card('Shipping charge', ship, { aside: term !== 'FCA' && Q.shipping.status === 'confirmed' ? `<b class="subtotal">${money(c.shippingQuoted)}</b>` : '' })}
  ${card(est ? 'Payment the estimate assumes' : 'Payment and validity', `<div class="grid">
    ${field('paymentTerms', 'Payment terms', { cls: 'c6', options: PAYMENT_TERMS.map((p) => [p.value, p.label]) })}
    ${isNet ? field('paymentApprover', 'Net terms approved by', { cls: 'c6', need: !String(Q.paymentApprover || '').trim(), options: financeOptions(), hint: Q.paymentApprover === FINANCE_ON_ACCOUNT ? 'Finance approved these terms for this customer before, and they have bought on them.' : isPendingName(Q.paymentApprover) ? 'The review email asks Finance, and the review copy is marked pending approval.' : '' }) : ''}
    ${!est && isNet && c.paymentDays > 45 ? field('costOfMoneyBy', 'Cost of money charge', { cls: 'c6', options: [['', 'None: not directed'], ...COST_OF_MONEY_BY.map((a) => [a, `Directed by ${a}`])], hint: 'Only when Troy Spier or Mike Cohen direct it (Policy v2 section 10).' }) : ''}
    ${!est && isNet && c.paymentDays > 45 && Q.costOfMoneyBy ? field('costOfMoneyPct', `Rate ${esc(Q.costOfMoneyBy)} gave (% a year)`, { cls: 'c6', type: 'number', step: '0.01', need: !(Number(Q.costOfMoneyPct) > 0) }) : ''}
    ${est ? '' : field('rates.validityDays', 'Prices valid for', { cls: 'c6', options: [[30, '30 days (standard)'], [45, '45 days (needs Leadership approval)'], [60, '60 days (needs Leadership approval)'], [90, '90 days (needs Leadership approval)']] })}
  </div><p class="small muted">${Q.paymentTermsSource ? esc(Q.paymentTermsSource) + '. ' : ''}Prepayment is the default (Policy v2 section 10). Change it only when Finance has approved net terms for this customer.</p>`)}
  ${card('Sales tax', taxHtml(ev), { aside: Q.tax.status === 'calculated' || Q.tax.status === 'confirmed' ? `<b class="subtotal">${money(c.tax)}</b>` : '' })}`;
}
// What applies in one state: tax or not, where the rate comes from, shipping, special rules.
const HOW_TXT = { auto: 'Automatic', partly: 'Automatic, except some places', manual: 'Entered by hand from the official lookup', none: 'No sales tax' };
function stateTaxRows(i, { short = false } = {}) {
  const sh = i.shipping;
  const shipTxt = !sh ? (i.how === 'none' ? 'Nothing to tax' : 'Not in the table') : { taxable: 'Taxed', exempt: 'Not taxed (separate line, FedEx straight to the customer)', 'exempt-to-cost': 'Taxed only above our FedEx cost', 'if-optional': 'Taxed (not taxed only if the customer could collect instead, which our quote does not offer)' }[sh.rule[sh.rule.length - 1]] || '';
  const ship = !sh ? shipTxt : sh.rule.includes('if-title-first') ? `Not taxed on CPT${sh.rule.includes('exempt-to-cost') ? ' up to our FedEx cost' : ''}; taxed on DAP` : sh.rule.includes('if-optional') ? 'Taxed (not taxed only if the customer could collect instead, which our quote does not offer)' : shipTxt;
  return `<dl class="tax-facts">
    <dt>Sales tax</dt><dd>${i.how === 'none' ? esc(i.source) : `${i.stateRate ? `State ${pctTxt(i.stateRate)}` : 'No state tax'}; local: ${esc(i.local)}`}</dd>
    <dt>Rate on the quote</dt><dd>${esc(HOW_TXT[i.how])}${i.source && i.how !== 'none' ? `: ${esc(i.source)}` : ''}${i.gaps ? `. Blocks for: ${esc(i.gaps)}` : ''}${i.lookup ? ` <a href="${esc(i.lookup)}" target="_blank" rel="noopener">Official lookup</a>` : ''}</dd>
    <dt>Shipping</dt><dd>${esc(ship)}${sh ? ` <a href="${esc(sh.url)}" target="_blank" rel="noopener" class="muted">${esc(sh.cite)}</a>` : ''}</dd>
    ${(i.special || []).length && !short ? `<dt>Special rules</dt><dd>${i.special.map(esc).join(' ')}</dd>` : ''}
  </dl>`;
}
function stateTaxHtml(st) {
  const i = taxStateInfo(st); if (!i) return '';
  return `<details class="breakdown"><summary>How sales tax works in ${esc(i.name)}</summary>${stateTaxRows(i)}<p class="small muted"><a href="#/settings/tax">Every state</a></p></details>`;
}
// Is the shipping line taxed? The state's own rule, its source, and the one question some states need.
// The one question some states need (our cost of the shipment), kept in view; the rule itself is folded away.
function shipCostField(st) { const t = Q.tax; return t.shippingCite ? shipTaxHtml(t, st, { onlyField: true }) : ''; }
function shipTaxHtml(t, st, opts = {}) {
  if (!t.shippingCite) return Q.deliveryTerm === 'FCA' || opts.onlyField ? '' : `<p class="small muted">${esc(t.shippingRule || '')}</p>`;
  const rule = SHIPPING_TAX[st] || { rule: [] };
  let h = opts.onlyField ? '<div class="ship-tax">' : `<div class="ship-tax"><p class="small"><b>Shipping in ${esc(stateName(st))}:</b> ${esc(t.shippingNeed ? t.shippingText : t.shippingRule)} <a href="${esc(t.shippingUrl)}" target="_blank" rel="noopener" class="muted">${esc(t.shippingCite)}</a></p>`;
  if (!opts.noField && rule.rule.includes('exempt-to-cost') && Q.shipping.amount && Q.shipping.costSource !== 'FedEx account rate' && !(rule.rule.includes('if-title-first') && Q.deliveryTerm === 'DAP')) h += `<div class="grid">${field('shipCost', 'What this shipment costs us (USD)', { cls: 'c6', type: 'number', step: '0.01', need: true, hint: `${stateName(st)} taxes only what is charged above our cost. Use the FedEx account rate from fedex.com or the shipping team.` })}</div>`;
  return h + '</div>';
}
// Leadership's ZIP code tax table: its rate for this ZIP, and whether the quote uses it.
function zipTableHtml(z, used) {
  if (!z) return '';
  const head = `<b>Leadership's ZIP tax table (${esc(z.label)})</b>: ${pctTxt(z.rate)} for ZIP ${esc(z.zip)} (${esc(z.region)})`;
  if (used == null) return `<p class="small zip-table">${head}.${z.why ? ` ${esc(z.why[0].toUpperCase() + z.why.slice(1))}.` : ''}</p>`;
  if (Math.abs(z.rate - used) < 0.00005) return `<p class="small zip-table">${head}. Same as the rate on this ${noun()}.</p>`;
  return `<p class="small zip-table">${head}. This ${noun()} uses ${pctTxt(used)}, the state's own rate${z.status === 'fixed' && z.use != null && Math.abs(z.use - used) < 0.00005 ? ' for this ZIP' : ' for this street address'}.${z.why ? ` Why: ${esc(z.why)}.` : ''}${z.url ? ` <a href="${esc(z.url)}" target="_blank" rel="noopener" class="muted">Source</a>` : ''}</p>`;
}
function taxHtml(ev) {
  const t = Q.tax; const c = ev.calc; const st = Q.shipTo.state;
  const r = (Q._taxLookup || {}).result;
  const exemptQ = `<div class="q-row plain"><div class="q-text"><b>Did ${esc(Q.customer || 'the customer')} send us its sales tax exemption certificate?</b><span>Never ask a customer whether it is exempt. Yes only when they sent the certificate (Policy v2 section 6).</span></div>
    <div class="seg"><button class="${Q.taxExempt !== 'yes' ? 'on' : ''}" data-action="exempt" data-v="no">No</button><button class="${Q.taxExempt === 'yes' ? 'on' : ''}" data-action="exempt" data-v="yes">Yes</button></div></div>
    ${Q.taxExemptSource && Q.taxExempt === 'yes' ? `<p class="small muted">${esc(Q.taxExemptSource)}. Change it if that has changed.</p>` : ''}
    ${evidenceList(['taxExempt'])}
    ${Q.taxExempt === 'yes' ? `<div class="grid">${field('taxExemptNote', 'Which certificate?', { cls: 'c12', ph: 'For example: Mississippi resale certificate, received 2 December 2026' })}</div>` : ''}`;
  let body = '';
  if (Q.taxManual && Q.taxManual.on) {
    body = `<p class="small muted">Enter the combined rate Finance gave you for the ship-to ZIP code (the desk works out the amount), or the tax amount they gave. Say who gave it and when: it goes to BD Operations in the review email.</p>
      <div class="grid">${field('taxManual.rate', 'Combined rate (%)', { cls: 'c3', type: 'number', step: '0.001', ph: 'e.g. 8.25' })}${field('taxManual.amount', 'or tax amount (USD)', { cls: 'c3', type: 'number', step: '0.01' })}${field('taxManual.source', 'Who in Finance gave it, and when', { cls: 'c6', need: true, ph: 'For example: Troy Spier, 2 December 2026' })}</div>`;
    if (t.status === 'calculated') body += `<p class="small" style="margin:10px 0 4px">Tax on the ${noun()}: <b>${money(c.tax)}</b> (${pctTxt(t.rate)} on ${money(c.taxBase)}).</p>`
    if (t.status === 'calculated') body += shipTaxHtml(t, st);
    body += '<button class="btn link" data-action="tax-auto">Use the automatic rate instead</button>';
  }
  else if (t.status === 'exempt') body = note('ok', `No sales tax line. File the exemption certificate in folder 03 and send a copy to Elizabeth Gomez and Troy Spier; the filing steps remind you.`);
  else if (t.status === 'not-collected') body = note('ok', `No sales tax line: ${esc(t.note)}. <a href="#/settings/tax">Company tax setup</a>`);
  else if (t.pending) body = `<div class="loading-line"><span class="spinner sm"></span> Looking up the rate for ${esc(Q.shipTo.city || 'the address')}…</div>`;
  else if (t.status === 'calculated') {
    body = `<div class="tax-result"><div class="tax-rate"><span class="big">${pctTxt(t.rate)}</span><span class="muted">${esc(t.jurisdiction || stateName(st))}</span></div>
      <div class="tax-amt"><span class="small muted">Tax on the ${noun()}</span><b>${money(c.tax)}</b><span class="small muted">on ${money(c.taxBase)}: equipment${t.shippingTaxable ? (t.shippingTaxedAmount < Q.shipping.amount ? `, ${money(t.shippingTaxedAmount)} of shipping` : ', shipping') : ''}</span></div></div>
      ${t.parts && t.parts.length > 1 ? `<div class="parts">${t.parts.map((p) => `<span>${esc(p.name)} <b>${pctTxt(p.rate)}</b></span>`).join('')}</div>` : ''}
      ${t.noTax ? '' : shipCostField(st)}`;
    const notes = (r && r.notes ? r.notes : []).filter((n) => !/Census Bureau lists ZIP/.test(n));
    body += notes.filter((n) => /busy|could not/i.test(n)).map((n) => (/could not find this street/.test(n) ? censusMissNote(n, r) : note('warn', esc(n)))).join('');
    const differs = t.zipTable && Math.abs(t.zipTable.rate - t.rate) >= 0.00005;
    body += `<details class="breakdown"><summary>How this rate was found${differs ? ' (differs from leadership\'s ZIP table)' : ''}</summary>
      ${zipTableHtml(t.zipTable, t.rate)}
      <p class="small muted">Source: ${esc(t.source)}${t.noTax ? '' : t.precision === 'zip' ? ' (rate for the ZIP code)' : ' (rate for the street address)'}, checked ${esc(longDate(t.checked))}.</p>${t.noTax ? '' : shipTaxHtml(t, st, { noField: true })}
      ${notes.filter((n) => !/busy|could not/i.test(n)).map((n) => `<p class="small muted">${esc(n)}</p>`).join('')}</details>`;
  } else if (!st || !/^\d{5}/.test(Q.shipTo.zip || '')) {
    body = `<p class="small muted">The rate comes from the ship-to address. Enter it on the Customer step first.</p>`;
  } else {
    const link = t.officialLookup ? `<a href="${esc(t.officialLookup)}" target="_blank" rel="noopener">${esc(stateName(st) || 'the state')}'s official rate lookup</a>` : `${esc(stateName(st) || 'the state')}'s tax department rate lookup`;
    body = note('bad', `<b>The ${noun()} cannot go out until the sales tax rate is confirmed.</b> ${esc(t.note || '')}${/\.$/.test(t.note || '') ? '' : '.'}<br>Ask Finance (Troy Spier) for the rate for ZIP ${esc(Q.shipTo.zip || '')}, then press <b>Enter the rate from Finance</b>. Do not look it up yourself (Policy v2 section 6). For reference only: ${link}.`);
    if (t.suggestion) { const g = t.suggested || { line1: t.suggestion.split(',')[0] }; const label = [titleCase(g.line1), g.city ? titleCase(g.city) : '', g.zip || ''].filter(Boolean).join(', '); body += `<p><button class="btn" data-action="use-street" data-street="${esc(titleCase(g.line1))}" data-city="${esc(g.city ? titleCase(g.city) : '')}" data-zip="${esc(g.zip || '')}">Use ${esc(label)}</button> <span class="small muted">Only if that is the customer's building.</span></p>`; }
    body += zipTableHtml(t.zipTable, null);
    if (t.candidates && t.candidates.length) body += `<ul class="small">${t.candidates.map((x) => `<li>${pctTxt(x.rate)}: ${esc(x.source)}</li>`).join('')}</ul>`;
    if (SERVER.ok && st && Q.shipTo.zip) body += '<button class="btn" data-action="tax-retry">Check again</button> ';
  }
  if (!(Q.taxManual && Q.taxManual.on) && t.status !== 'exempt') body += ' <button class="btn link" data-action="tax-manual">Enter the rate from Finance</button>';
  if (st) body += stateTaxHtml(st);
  return exemptQ + `<div class="tax-body">${body}</div>`;
}

// ---- step 4: quote wording
// Every optional part of the bid template in plain language. Each one is
// already set from the quote; the salesperson only flips a switch to change it.
// Nobody edits the Word file by hand.
function keepRow(key, on, title, desc, wording, inner, labels = ['Remove', 'Keep'], opts = {}) {
  // opts.ask: the salesperson must answer (nothing shown as chosen until they do).
  const open = !opts.ask || (Q.answered || {})[key];
  const need = opts.ask && !open;
  return `<div class="q ${on && open ? 'open' : ''} ${need ? 'need' : ''}"><div class="q-row"><div class="q-text"><b>${title}${need ? ' <span class="pill warn">Your answer</span>' : ''}</b><span>${desc}</span>${wording ? `<details class="wording"><summary>See the wording</summary><p>${wording}</p></details>` : ''}${opts.evidence || ''}</div>
    <div class="seg" role="group" aria-label="${esc(title)}"><button class="${open && !on ? 'on' : ''}" data-action="yn" data-k="${key}" data-v="no" aria-pressed="${open && !on}">${labels[0]}</button><button class="${open && on ? 'on' : ''}" data-action="yn" data-k="${key}" data-v="yes" aria-pressed="${open && on}">${labels[1]}</button></div></div>
    ${on && open && inner ? `<div class="q-more grid">${inner}</div>` : ''}</div>`;
}
function stepQuestions(ev) {
  const evd = (kind) => dealEvidence(Q).some((e) => e.kind === kind);
  const est = isEst();
  const t = Q.terms || '';
  const termsHard = dealEvidence(Q).filter((e) => e.kind === 'terms' && e.hard);
  const termChoice = (val, title, text) => `<label class="choice ${t === val ? 'on' : ''}"><input type="radio" name="gt" data-action="set-terms" value="${val}" ${t === val ? 'checked' : ''}><b>${title}</b><span>${text}</span></label>`;
  const termsMore = t === 'agreed' ? `<div class="grid">${field('agreedTerms', 'Name and revision of the agreed terms', { cls: 'c8', need: true, ph: 'For example: Master Supply Agreement MSA-2025-14 Rev 2' })}${field('agreedTermsDate', 'Agreed on', { cls: 'c4', type: 'date' })}</div>${note('info', 'Leah Hess confirms what is on file; the review email asks her.')}`
    : t === 'customer' ? `<div class="grid">${field('customerTermsDoc', 'Their terms (name, revision, date)', { cls: 'c12', ph: 'As written on their document, for example Acme Terms AT-9 Rev B, 1 June 2026' })}</div>
      ${note('info', 'Leah Hess and Alli Martin run a terms check before the quotation goes out (Policy v2 section 16). The download includes the request for it, filed in 05. If they come back with exceptions, add them below and the quotation gets a numbered exceptions section.')}${exceptionsEditor()}` : '';
  return `
  ${est ? card('Terms', `<p>A budgetary estimate assumes our standard terms and says so. It never accepts or answers customer terms.</p>${evidenceList(['terms'], { none: '' })}${termsHard.length || Q.customerTermsDoc ? note('info', 'They sent their own terms: the review email asks Leah Hess and Alli Martin to start the terms check now, before they ask for a quotation.') : ''}`)
  : card('Which terms govern the quotation?', `<div class="choices">
      ${termChoice('standard', 'Our standard terms', 'Most quotes. A first quote to them, or they sent no terms of their own.')}
      ${termChoice('agreed', 'Terms already agreed', 'They have a signed agreement with us, such as a master supply agreement.')}
      ${termChoice('customer', 'Their own terms', 'They sent terms and conditions with the request.')}
    </div>${evidenceList(['terms'], { none: 'Nothing in their documents mentions their own terms.' })}
    ${t === 'standard' && termsHard.length ? `<div class="note bad"><span class="note-ico">${ICON.bad}</span><div><b>Blocked: their documents refer to their own terms, but our standard terms are chosen.</b> Choose "Their own terms", or, if those terms really do not apply to this order, say why. BD Operations sees your reason in the review email.<div class="grid" style="margin-top:8px">${field('standardTermsReason', 'Why their terms do not apply', { cls: 'c12', area: true, need: !String(Q.standardTermsReason || '').trim(), ph: 'For example: the terms mentioned are from an older order; this quote answers a new request with no terms attached.' })}</div></div></div>` : ''}
    ${termsMore}`, { lead: t ? 'The quotation keeps the paragraph you pick and removes the other two.' : 'Nothing is picked for you. The quotation keeps the paragraph you pick and removes the other two.' })}
  ${card('Optional lines', `
    ${keepRow('leadTimeOn', !!Q.leadTimeOn, `${est ? 'Estimated lead time' : 'Lead time'} line`, 'Weeks after receipt of order for each product, from Chuck Matheny or Elizabeth Gomez. Left out, the line is removed.', `${est ? 'Estimated lead time' : 'Lead time'} | <i>what you type</i>`, field('leadTimeText', 'Lead time', { cls: 'c12', need: !String(Q.leadTimeText || '').trim(), ph: 'For example: Certus Mini D 6 weeks, cables 2 weeks, after receipt of order' }), ['Leave out', 'Include'])}
    ${est || Q.dealType === 'commercial' ? '' : keepRow('flowdownsOn', !!Q.flowdownsOn, 'Prime contract flowdowns', 'Lists the FAR or DFARS clauses from their government contract. Removed, the quotation says the request had none.', 'This request did not include prime contract flowdowns. <i>(or the clauses listed)</i>', field('flowdowns', 'The clauses their request lists', { cls: 'c12', area: true, need: !!Q.flowdownsOn && !String(Q.flowdowns || '').trim(), ph: 'For example: DFARS 252.204-7012, FAR 52.204-21.' }), undefined, { evidence: evidenceList(['defense'], { hardOnly: true, none: 'No FAR or DFARS clauses or flowdowns found in their documents.' }) })}
    ${est ? '' : keepRow('signatureOn', Q.signatureOn === true, 'Customer signature block', 'The box at the end where the customer signs to accept. Removed unless you keep it.', 'Accepted for and on behalf of <i>their legal name</i> | Signature | Name and title | Date')}
    ${est ? '' : keepRow('prototype', !!Q.prototype, 'Prototype unit terms', 'For development or prototype units: sold as-is, no warranty, limited liability. The price is the one Australia approved for the run.', 'The units are engineering units built to a prototype specification… sold as-is… liability limited to the price paid for the unit…', field('prototypeProduct', 'Which product is the prototype?', { cls: 'c8', need: true, ph: 'For example: Chimera Air Release 2' }), undefined, { ask: evd('prototype'), evidence: evidenceList(['prototype']) })}
  `, { lead: 'Anything with legal effect, or that their documents mention, waits for your answer.' })}
`;
}
function exceptionsEditor() {
  const ex = Q.exceptions || [];
  return `<div class="exc"><div class="sub-head">Exceptions from the terms check</div>${ex.map((e, i) => `<div class="grid exc-row">
    ${field(`exceptions.${i}.clause`, 'Clause', { cls: 'c3' })}${field(`exceptions.${i}.change`, 'Change we ask for', { cls: 'c4' })}${field(`exceptions.${i}.reason`, 'Why', { cls: 'c4' })}<div class="c1 end"><button class="icon-btn" aria-label="Remove exception" data-action="del-exc" data-i="${i}">${ICON.x}</button></div></div>`).join('')}
    <button class="btn link" data-action="add-exc">${ICON.plus} Add an exception</button> <span class="small muted">${ex.length ? 'Each one goes in the quote as a numbered exception.' : 'None: the quote accepts their terms.'}</span></div>`;
}

// ---- step 5: review
function stepReview(ev) {
  const fixes = ev.blockers.map((b) => `<li><span class="dot bad"></span><span class="grow">${esc(b.text)}</span><a class="btn small" href="#/q/${Q.id}/${stepOf(b.field)}">Fix</a></li>`);
  const asks = ev.questions.map((x) => `<li><span class="dot warn"></span><span class="grow">${esc(x.text)}</span><a class="btn small" href="#/q/${Q.id}/${stepOf(x.field)}">Open</a></li>`);
  return `
  ${ev.ready ? note('ok', `<b>The ${noun()} is complete.</b> Read it through below, then continue to file it and send it to BD Operations for approval.`) : card('Still to finish', `<ul class="todo">${fixes.join('')}</ul>`)}
  ${asks.length ? card('Worth checking', `<ul class="todo">${asks.join('')}</ul>`) : ''}
  ${card(isEst() ? 'The estimate' : 'The quotation', `<div class="row-btns"><button class="btn" data-action="dl" data-what="docx">${ICON.download} Word</button><button class="btn" data-action="dl" data-what="pdf">${ICON.download} PDF</button><button class="btn" data-action="dl" data-what="xlsx">${ICON.download} Price calculator</button></div><div id="preview-inline" class="preview-inline"><div class="loading-line"><span class="spinner sm"></span> Building the ${noun()}…</div></div>`)}
  ${ev.info.length ? card('Handled for you', `<details class="breakdown"><summary>Show the ${ev.info.length === 1 ? 'one thing' : ev.info.length + ' things'} the desk took care of</summary><ul class="done-list">${ev.info.map((i) => `<li>${ICON.check}<span>${esc(i)}</span></li>`).join('')}</ul></details>`) : ''}`;
}
async function renderPreviewInline() {
  const el = $('#preview-inline'); if (!el) return;
  try {
    const out = await build();
    const now = $('#preview-inline'); if (!now) return;
    now.innerHTML = '';
    await window.docx.renderAsync(new Blob([out.quoteDocx]), now, null, { inWrapper: true, ignoreLastRenderedPageBreak: true, experimental: true });
  } catch (e) { el.innerHTML = note('bad', `The preview could not be shown (${esc(e.message)}). Download the Word file instead.`); }
}

// ---- step 6: file and approve
// ---- steps 6 and 7: one guided task list. Only the current task is open;
// finished tasks fold away with a check, later ones wait their turn.
function finishTasks(ev) {
  const h = contentHash(Q); const d = Q.done || {};
  const approved = isApproved(Q, ev, h);
  return [
    { id: 'folders', stage: 'approval', title: 'Put the files in SharePoint', done: sameVersion(Q, d.folders) && sameVersion(Q, d.foldersZip), summary: sharepointPath(Q) },
    { id: 'review', stage: 'approval', title: 'Ask BD Operations to approve it', done: sameVersion(Q, Q.submittedHash), summary: 'Review email downloaded for this version' },
    { id: 'approvals', stage: 'approval', title: 'Record the approval', done: approved, summary: (() => { const r = (Q.approvals || []).find((a) => a.hash === h); return r ? `Approved by ${r.by} on ${longDate(r.date)}` : 'Waiting for BD Operations'; })() },
    { id: 'customer', stage: 'send', title: 'Send it to the customer', done: d.customer === h, summary: `To ${Q.contact.email || 'the customer'}` },
    { id: 'folder07', stage: 'send', title: 'Save it in folder 07', done: d.folder07 === h, summary: '07 Gate 4 Record and Submission' },
    { id: 'wrap', stage: 'send', title: 'Update Salesforce', done: issuedNow(Q), summary: issuedNow(Q) ? `Updated on ${longDate(Q.issuedAt.slice(0, 10))}` : '' },
  ];
}
function taskList(ev, stage, bodies) {
  const all = finishTasks(ev);
  const cur = all.find((t) => !t.done);
  const mine = all.filter((t) => t.stage === stage);
  const n0 = all.indexOf(mine[0]);
  return `<ol class="tasks">${mine.map((t, k) => {
    const i = n0 + k; const open = Q._open ? Q._open === t.id : cur === t;
    const later = !t.done && cur && all.indexOf(cur) < i;
    const cls = t.done ? 'done' : open ? 'current' : later ? 'later' : '';
    return `<li class="task ${cls} ${open ? 'open' : ''}">
      <button class="task-hd" data-action="task-open" data-id="${t.id}" aria-expanded="${open}"><span class="task-n">${t.done ? ICON.check : k + 1}</span><span class="grow"><b>${esc(t.title)}</b>${t.done && !open && t.summary ? `<small>${esc(t.summary)}</small>` : later && !open ? `<small>After ${mine.includes(cur) ? 'step ' + (mine.indexOf(cur) + 1) : esc(cur.title.toLowerCase())}</small>` : ''}</span>${t.done && !open ? '<span class="task-again">Show</span>' : ''}</button>
      ${open ? `<div class="task-bd">${later ? note('info', `First: ${esc(cur.title.toLowerCase())}.`) : bodies[t.id]()}</div>` : ''}</li>`;
  }).join('')}</ol>`;
}
function stepApproval(ev) {
  // An unfinished document is never filed or sent for review: the folders and emails would carry blanks.
  if (!ev.ready) return card(`Finish the ${noun()} first`, `${note('warn', `Filing and review open once ${ev.blockers.length > 1 ? `these ${ev.blockers.length} things are` : 'this is'} done.`)}<ul class="todo">${ev.blockers.map((b) => `<li><span class="dot bad"></span><span class="grow">${esc(b.text)}</span><a class="btn small" href="#/q/${Q.id}/${stepOf(b.field)}">Fix</a></li>`).join('')}</ul>`);
  const f = Q.filing || {};
  const h = contentHash(Q);
  const recs = (Q.approvals || []).filter((a) => a.hash === h);
  const stale = (Q.approvals || []).filter((a) => a.hash !== h).length;
  const bodies = {
    folders: () => {
      const got = sameVersion(Q, (Q.done || {}).foldersZip);
      const where = filingWhere(Q);
      const n = folderNamesOf(Q);
      const sameName = n.cust === n.div;
      const F = ICON.folder;
      const node = (lvl, name, extra = '', cls = '') => `<div class="ft-node ${cls}" style="--lvl:${lvl}">${F}<span>${name}</span>${extra}</div>`;
      const tag = '<span class="ft-tag">the download</span>';
      const yn = (v, t) => `<button class="${where === v || (v === 'site' && where === 'newSite') ? 'on' : ''}" data-action="filing" data-k="where" data-v="${v}">${t}</button>`;
      const isRev = where === 'revision';
      const top = where === 'newCustomer' ? n.cust : sameName ? n.req : n.div;
      const tree = !where ? '' : isRev
        ? `${node(0, 'Bids (deal files)')}${node(1, esc(n.cust))}${sameName ? '' : node(2, esc(n.div))}${node(sameName ? 2 : 3, esc(n.req))}${node(sameName ? 3 : 4, '<b>06 Proposal or Quote</b>', ' <span class="muted small">&larr; drop the files in here</span>', 'pick')}`
        : where === 'newCustomer'
          ? `${node(0, 'Bids (deal files)', ' <span class="muted small">&larr; drop it in here</span>')}${node(1, `<b>${esc(n.cust)}</b>`, tag, 'pick')}${node(2, esc(n.div))}${node(3, esc(n.req))}`
          : `${node(0, 'Bids (deal files)')}${node(1, esc(n.cust), ' <span class="muted small">&larr; open it</span>')}${sameName ? '' : node(2, `<b>${esc(n.div)}</b>`, tag, 'pick')}${node(sameName ? 2 : 3, sameName ? `<b>${esc(n.req)}</b>` : esc(n.req), sameName ? tag : '', sameName ? 'pick' : '')}`;
      const drag = isRev ? `Open <b>06 Proposal or Quote</b> in <b>${esc(n.req)}</b> and drag the files in. When SharePoint says a file already exists, click <b>Replace</b>. SharePoint keeps the old one in its version history.${(ev.termsCheck || []).length ? ` Drag the <b>05</b> folder into <b>${esc(n.req)}</b>.` : ''}`
        : where === 'newCustomer' ? `Drag the <b>${esc(n.cust)}</b> folder into <b>Bids (deal files)</b>.`
          : sameName ? `Open <b>${esc(n.cust)}</b> and drag the <b>${esc(n.req)}</b> folder in.`
            : `Open <b>${esc(n.cust)}</b>. If <b>${esc(n.div)}</b> is there, open it and drag in the <b>${esc(n.req)}</b> folder from inside the download. If not, drag in the whole <b>${esc(n.div)}</b> folder.`;
      return `
      ${isRev ? `<p class="where-q"><b>New version of a ${noun()} already in SharePoint</b>${Q.filed && Q.filed.date ? ` (filed ${esc(longDate(Q.filed.date))})` : ''}. Only the working files in 06 change. <button class="btn link small" data-action="filing" data-k="where" data-v="">Not a new version?</button></p>` : `<div class="q-row plain"><div class="q-text"><b>Is there already a folder for ${esc(n.cust)} in Bids (deal files)?</b></div>
        <div class="seg">${yn('site', 'Yes')}${yn('newCustomer', 'No')}</div></div>`}
      ${where && !isRev && pathCheck(Q, isApproved(Q, ev, h)).long ? note('warn', `<b>These folder names are long.</b> Windows may refuse to unzip the deepest files (it stops at 260 characters, counted from C:\\). Unzip into a short folder such as C:\\Q, or shorten the customer folder name under More options below.`) : ''}
      ${where ? `<div class="ftree pick-tree">${tree}</div>
      <ol class="do">
        <li class="${got ? 'did' : ''}"><b>Download it and unzip it.</b><div class="row-btns"><button class="btn ${got ? '' : 'primary'}" data-action="download-zip" data-task="foldersZip">${ICON.download} ${got ? 'Download again' : isRev ? 'Download the new files' : `Download "${esc(top)}"`}</button></div></li>
        <li>${drag}<div class="row-btns"><a class="btn" href="${SHAREPOINT_HOME}" target="_blank" rel="noopener">Open SharePoint</a></div><span class="small muted">Bids (deal files) is in the left menu.</span></li>
        <li><button class="btn ${got ? 'primary' : ''}" data-action="placed" ${got ? '' : 'disabled title="Download it first"'}>${ICON.check} It's in SharePoint</button></li></ol>` : ''}
      ${isRev ? '' : `<p class="small"><button class="btn link small" data-action="filing" data-k="where" data-v="revision">This is a new version of a ${noun()} already filed</button></p>`}
      <details class="breakdown"><summary>More options</summary>
        <div class="grid">${field('customerFolder', 'Customer folder', { cls: 'c6', hint: 'Legal name as on their POs' })}${field('requestFolder', 'Request folder', { cls: 'c6', hint: 'Request number and title' })}</div>
        <div id="filing-steps"><div class="loading-line"><span class="spinner sm"></span> Preparing…</div></div></details>`;
    },
    review: () => `<p>${hasCustomerEmail() ? "Download the review email and send it. The customer's email is already attached." : "Download the review email, attach the customer's original email, and send it. To have it attached for you, add their email on the Customer step."}</p>
      <div class="row-btns"><button class="btn primary" data-action="dl" data-what="review">${ICON.mail} Download the review email</button></div>
      ${Q.submittedHash && !sameVersion(Q, Q.submittedHash) ? note('warn', `The ${noun()} changed after you sent it for review. Send this version instead.`) : ''}`,
    approvals: () => pendingItems(Q).length && !isApproved(Q, ev, h) ? approvePendingHtml(ev) : `${Q.terms && Q.terms !== 'standard' ? note('warn', '<b>Not our standard terms.</b> BD Operations must approve this quotation before it goes to the customer, without exception.') : ''}${stale ? note('warn', `${stale} earlier approval${stale > 1 ? 's were' : ' was'} for a version that has since changed, so ${stale > 1 ? 'they no longer count' : 'it no longer counts'}.`) : ''}
      <p>When BD Operations replies that it's approved, enter who and when.</p><ul class="approvals">${ev.approvals.map((a, i) => {
        const key = approvalKey(a, i);
        const rec = recs.find((x) => x.key === key);
        const who = a.who.split(/, | or | and |\(|\)/).map((x) => x.trim()).filter((x) => /^[A-Z][a-z]+ [A-Z]/.test(x));
        return `<li class="appr ${rec ? 'done' : ''}"><div class="appr-main"><span class="dot ${rec ? 'ok' : 'warn'}">${rec ? ICON.check : ''}</span><div class="grow"><b>${esc(a.what)}</b><span class="small muted">${esc(a.who)}</span>
          ${rec ? `<span class="small">Approved by ${esc(rec.by)} on ${esc(longDate(rec.date))}. <button class="btn link small" data-action="unapprove" data-key="${esc(key)}">Undo</button></span>` : ''}</div></div>
          ${rec ? '' : `<div class="appr-form grid tight"><div class="f c5"><label for="ab_${i}">Approved by</label>${who.length > 1 ? `<select id="ab_${i}" data-appr-by="${esc(key)}"><option value="">Choose</option>${who.map((w) => `<option>${esc(w)}</option>`).join('')}</select>` : `<input id="ab_${i}" data-appr-by="${esc(key)}" value="${esc(who[0] || a.who.replace(/\s*\(.*\)\s*/g, ''))}">`}</div>
            <div class="f c4"><label for="ad_${i}">Date</label><input id="ad_${i}" type="date" data-appr-date="${esc(key)}" value="${todayISO()}"></div><div class="c3 end"><button class="btn" data-action="approve" data-key="${esc(key)}">Record</button></div></div>`}</li>`;
      }).join('')}</ul>`,
  };
  return taskList(ev, 'approval', bodies);
}
// One place for everything from the customer (Filing Guide v2 step 4: all of it goes in 03). Their emails
// (Sean, 7 Dec 2026) get their own upload button: like their documents they are filed in 03, checked for terms
// and defense wording, and attached to the review email, which Filing Guide v2 step 8 requires.
const isMailKey = (k) => k.startsWith('mail:') || /^doc:.*:email$/.test(k);
const hasCustomerEmail = () => Object.entries(FILES).some(([k, f]) => isMailKey(k) || /\.(eml|msg)$/i.test(f.name || ''));
function docsHtml() {
  const all = Object.entries(FILES).filter(([k]) => k.startsWith('doc:') || k.startsWith('mail:'));
  const files = [...all.filter(([k]) => isMailKey(k)), ...all.filter(([k]) => !isMailKey(k))];
  const pill = (k) => (((Q.evidence || {})[k] || []).some((e) => e.kind === 'unread') ? ' <span class="pill warn">Could not be read: check it yourself</span>' : (Q.evidence || {})[k] ? ' <span class="pill ok">Checked</span>' : '');
  const row = ([k, f]) => `<li>${isMailKey(k) || /\.(eml|msg)$/i.test(f.name) ? ICON.mail : ICON.file}<span class="grow">${esc(f.name)}${pill(k)}</span><button class="btn link small danger" data-action="del-doc" data-k="${esc(k)}">Remove</button></li>`;
  return `<div class="docs-box"><div class="sub-head">Their emails and documents <span class="opt">optional</span></div>
    ${files.length ? `<ul class="files">${files.map(row).join('')}</ul>` : ''}<p class="small muted">Their emails from Outlook (.msg or .eml), the RFQ, drawings or their terms. Filed in folder 03, checked for terms and defense wording, and attached to the review email.</p>
    <div class="row-btns"><label class="btn">${ICON.mail} Add their emails<input type="file" multiple hidden accept=".msg,.eml,.pdf,.txt,.htm,.html" data-action="add-mail"></label><label class="btn">${ICON.plus} Add documents<input type="file" multiple hidden data-action="add-docs"></label></div></div>`;
}
async function renderFilingSteps() {
  const el = $('#filing-steps'); if (!el) return;
  try {
    const out = await build(); const now = $('#filing-steps'); if (!now) return;
    const fs = out.filing; const ev = out.ev;
    const byFolder = {}; for (const [f, n, w] of fs.files) (byFolder[f.slice(0, 2)] ||= []).push([n, w]);
    const gateNote = (k) => {
      if (['01', '02', '04'].includes(k)) return 'Stays empty: quick-turn, Gates 1 to 3 waived (the reason is in the 07 record)';
      if (k === '07') return 'BD Operations approval recorded here';
      if (k === '08') return 'Empty until they send the purchase order';
      if (k === '05' && !byFolder['05']) return 'Empty: no customer terms to check';
      if (k === '09' && !byFolder['09']) return 'Empty for now: their emails go in 03 (add them on the Customer step)';
      return '';
    };
    const parts = fs.path.split(' > ');
    now.innerHTML = `<div class="ftree">
      ${parts.map((p, i) => `<div class="ft-node lvl${Math.min(i, 4)}" style="--lvl:${i}">${ICON.folder}<b>${esc(p)}</b>${i === 2 ? `<span class="ft-tag">${filingWhere(Q) === 'newCustomer' ? 'new: the download makes it' : 'customer folder'}</span>` : i === 4 ? '<span class="ft-tag">this request</span>' : ''}</div>`).join('')}
      <ul class="ft-folders">${Object.keys(FOLDER_USE).map((k) => {
        const name = (window.NUMBERED_FOLDERS || []).find((n) => n.startsWith(k)) || k;
        const files = byFolder[k] || []; const g = gateNote(k);
        return `<li class="${files.length ? 'has' : 'empty'}"><div class="ft-hd">${ICON.folder}<b>${esc(name)}</b><span class="muted small">${esc(FOLDER_USE[k])}</span></div>
          ${files.length ? `<ul class="ft-files">${files.map(([n, w]) => `<li>${ICON.file}<span class="mono">${esc(n)}</span><small>${esc(w)}</small></li>`).join('')}</ul>` : ''}${g ? `<p class="ft-note">${esc(g)}</p>` : ''}</li>`;
      }).join('')}</ul></div>
      <details class="breakdown"><summary>Step-by-step in SharePoint</summary><ol class="steps">${fs.steps.map((s) => `<li>${linkify(esc(s))}</li>`).join('')}</ol></details>`;
  } catch (e) { el.innerHTML = note('bad', esc(e.message)); }
}
const linkify = (s) => s.replace(/(https:\/\/[^\s]+?)(?=[.,]?(\s|$))/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

// ---- step 7: send
function stepSend(ev) {
  const h = contentHash(Q);
  const left = finishTasks(ev).filter((t) => t.stage === 'approval' && !t.done && t.id !== 'approvals');
  if (!ev.ready || left.length) return card('Not ready to send yet', `${note('warn', `The ${noun()} goes to the customer only after it is filed, reviewed and approved. Still to do:`)}<ul class="todo">${!ev.ready ? `<li><span class="dot bad"></span><span class="grow">Finish the ${noun()} (${ev.blockers.length} open)</span><a class="btn small" href="#/q/${Q.id}/review">Open</a></li>` : ''}${left.map((t) => `<li><span class="dot warn"></span><span class="grow">${esc(t.title)}</span><a class="btn small" href="#/q/${Q.id}/approval">Open</a></li>`).join('')}</ul>`);
  if (!isApproved(Q, ev, h)) {
    const recs = (Q.approvals || []).filter((a) => a.hash === h);
    const missing = ev.approvals.filter((a, i) => !recs.some((r) => r.key === approvalKey(a, i)));
    return card('Waiting for approval', `${note('warn', `The ${noun()} goes to the customer only after BD Operations' written approval is recorded.`)}<ul class="todo">${missing.map((a) => `<li><span class="dot warn"></span><span class="grow">${esc(a.what)}<br><span class="small muted">${esc(a.who)}</span></span></li>`).join('')}</ul><a class="btn" href="#/q/${Q.id}/approval">Record approvals</a>`);
  }
  const sfRow = (name, qty, amt, was) => `<tr><td>${name}</td><td class="num">${qty}</td><td class="num">${money(amt)}${was ? `<small class="warn"> (Salesforce has ${money(was)})</small>` : ''}</td></tr>`;
  const bodies = {
    customer: () => `<p>Download the ${noun()}${isEst() ? '' : ' and the bank letter'} and send ${isEst() ? 'it' : 'them'} to ${esc(Q.contact.email || 'the customer')} in your own email.</p>
      <div class="row-btns"><button class="btn primary" data-action="dl" data-what="pdf">${ICON.download} ${isEst() ? 'Estimate' : 'Quotation'} PDF</button>${isEst() ? '' : `<button class="btn" data-action="dl" data-what="bank">${ICON.download} Bank letter</button>`}<button class="btn link small" data-action="dl" data-what="customer">Want a draft email? (optional)</button></div>
      ${!SERVER.pdf ? note('warn', `This copy of the site cannot make PDFs. Open the Word ${noun()} and choose File > Save as > PDF.`) : ''}`,
    folder07: () => `<p>Required the same day (Policy v2 section 9). Download the 07 files, then drag in from Outlook the email you sent and BD Operations' approval email.</p>${finalNow() ? `<p>The download also holds the final working files for <b>06 Proposal or Quote</b>. In 06, put <b>NOT CURRENT -</b> in front of the names of the review copy (the files ending in _PENDING), then drag the new files in.</p>` : ''}
      <div class="row-btns"><button class="btn primary" data-action="dl" data-what="folder07">${ICON.download} Download the 07 files</button></div>
      <p class="small muted">${esc(sharepointPath(Q).split(' > ').slice(2).join(' > '))} &gt; 07 Gate 4 Record and Submission</p>
      ${Q.tax.status === 'exempt' ? `<p class="small">Also save their tax exemption certificate in 03 and send a copy to Elizabeth Gomez and Troy Spier.</p>` : ''}`,
    wrap: () => `<p>In Salesforce quote ${esc(Q.sfQuote || 'for this opportunity')}, type in these numbers:</p>
      <table class="sf-nums"><thead><tr><th>Line</th><th class="num">Qty</th><th class="num">Unit price</th></tr></thead><tbody>
      ${ev.calc.lines.filter((l) => l.part).map((l) => sfRow(esc(l.part), l.qty, l.unit, l.sfUnit !== null && l.unit !== null && Math.abs(l.sfUnit - l.unit) > 0.005 ? l.sfUnit : null)).join('')}
      ${ev.calc.shippingQuoted ? sfRow('Shipping', 1, ev.calc.shippingQuoted) : ''}${ev.calc.costOfMoney ? sfRow('Cost of money', 1, ev.calc.costOfMoney) : ''}
      </tbody><tfoot><tr><td>Total (no tax)</td><td></td><td class="num">${money(ev.calc.total - (ev.calc.tax || 0))}</td></tr></tfoot></table>
      <label class="check"><input type="checkbox" data-action="issued" ${issuedNow(Q) ? 'checked' : ''}> Salesforce is updated${issuedNow(Q) ? ` (${esc(longDate(Q.issuedAt.slice(0, 10)))})` : ''}</label>`,
  };
  return `${issuedNow(Q) ? note('ok', `<b>All done.</b> Sent, filed and in Salesforce.`) : ''}${taskList(ev, 'send', bodies)}`;
}

// Defense or commercial: the first choice, and always the salesperson's own.
// Nothing is picked for them. What their documents say is shown word for word,
// with where it was found, and a Commercial quote is blocked while the request
// carries defense contract wording, until they pick Defense or write down why.
function evidenceList(kinds, opts = {}) {
  const list = dealEvidence(Q).filter((e) => kinds.includes(e.kind) && (!opts.hardOnly || e.hard));
  if (!list.length) return opts.none ? `<p class="small muted evid-none">${opts.none}</p>` : '';
  // One entry per line of their document, with every finding on it marked.
  const groups = [];
  for (const e of list) {
    const text = e.line || (e.snippet.before + e.snippet.match + e.snippet.after);
    let g = groups.find((x) => x.where === e.where && x.text === text);
    if (!g) groups.push(g = { where: e.where, text, items: [] });
    g.items.push(e);
  }
  const mark = (g) => {
    const finds = [...new Set(g.items.map((e) => e.found))].sort((a, b) => b.length - a.length).map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const hard = new Set(g.items.filter((e) => e.hard).map((e) => e.found.toLowerCase()));
    return g.text.split(new RegExp(`(${finds.join('|')})`, 'gi')).map((part, i) => (i % 2 ? `<mark class="${hard.has(part.toLowerCase()) ? 'hard' : ''}">${esc(part)}</mark>` : esc(part))).join('');
  };
  return `<div class="evid ${opts.cls || ''}"><div class="evid-hd">${opts.title || 'What their documents say'}</div><ul>${groups.map((g) => `<li class="${g.items.some((e) => e.hard) ? 'hard' : ''}"><q>${mark(g)}</q><small>${esc([...new Set(g.items.map((e) => e.label))].join(', '))} · ${esc(g.where)}</small></li>`).join('')}</ul></div>`;
}
function docCard() {
  const d = Q.docType || '';
  const opt = (v, title, text) => `<button type="button" class="deal ${d === v ? 'on' : ''}" data-action="doc" data-v="${v}" aria-pressed="${d === v}"><span class="deal-ico">${v === 'quotation' ? ICON.file : ICON.pen}</span><b>${title}</b><span>${text}</span></button>`;
  return card('Quotation or budgetary estimate?', `
    <div class="deals">${opt('quotation', 'Quotation', 'A firm offer they can order against, valid for 30 days.')}${opt('estimate', 'Budgetary estimate', 'A planning number only. Nobody can order from it.')}</div>
    ${!d ? '<p class="small muted">Nothing is picked for you. They are separate documents and are never mixed (Policy v2 section 7).</p>' : ''}
    ${evidenceList(['budgetary'], { title: 'What the request says' })}`);
}
function dealCard() {
  const d = Q.dealType || '';
  const opt = (v, title) => `<button type="button" class="deal ${d === v ? 'on' : ''}" data-action="deal" data-v="${v}" aria-pressed="${d === v}"><span class="deal-ico">${v === 'defense' ? ICON.shield : ICON.globe}</span><b>${title}</b><span>${esc(DEAL_TYPES[v])}</span></button>`;
  const tags = (MISSION_TAGS.find(([g]) => g.toLowerCase() === d) || [null, []])[1];
  const ev = dealEvidence(Q).filter((e) => e.kind === 'defense');
  const hard = ev.filter((e) => e.hard);
  const conflict = d === 'commercial' && hard.length;
  return card('Is this a defense or a commercial deal?', `
    <div class="deals">${opt('defense', 'Defense')}${opt('commercial', 'Commercial')}</div>
    ${!d ? `<p class="small muted">Nothing is picked for you: this decides which legal wording the ${noun()} carries. Not sure? Ask BD Operations at ${REVIEW_TO} before you choose.</p>` : ''}
    ${ev.length && !hard.length ? `<p class="hint-line">${ICON.info || ''}<span>Hint: ${[...new Set(ev.map((e) => titleCase(e.found)))].map((x) => `<b>${esc(x)}</b>`).join(', ')} ${ev.every((e) => e.label === 'Defense customer or program') ? 'looks like a defense customer or program' : `(${esc([...new Set(ev.map((e) => e.label.toLowerCase()))].join(', '))})`}. You still choose.</span></p>` : evidenceList(['defense'], { title: ev.length ? 'What the request says (defense contract wording found)' : '', none: Q.source === 'manual' ? 'Typed in by hand, so there is no request document to check. Add their documents under Their request below and they are checked too.' : 'No DPAS rating, FAR or DFARS clauses, flowdowns, government contract or defense customer found in the request.', cls: conflict ? 'bad' : '' })}
    ${conflict ? `<div class="note bad"><span class="note-ico">${ICON.bad}</span><div><b>Blocked: the request has defense contract wording, but Commercial is chosen.</b> A commercial document leaves all of it out. Choose Defense, or, if this wording really does not apply to this order, say why below. BD Operations sees your reason at the top of the review email.
      <div class="grid" style="margin-top:8px">${field('commercialReason', 'Why this wording does not apply', { cls: 'c12', area: true, need: !String(Q.commercialReason || '').trim(), ph: 'For example: the DFARS clauses are in their standard email footer; this order is for a mining customer with no government contract.' })}</div>
      <button type="button" class="btn" data-action="deal" data-v="defense">Switch to Defense</button></div></div>` : ''}
    ${d ? `<div class="tagrow"><span class="small muted">Mission tag for Salesforce (optional):</span>${tags.map((t) => `<button type="button" class="tag ${Q.missionTag === t ? 'on' : ''}" data-action="tag" data-v="${t}">${t}</button>`).join('')}</div>` : ''}`);
}

// Policy section 15: "[TAG] customer or program, product and quantity".
const MISSION_TAGS = [['Defense', ['FIRES', 'UAS', 'CUAS', 'LAND', 'NGC2', 'MARITIME']], ['Commercial', ['MINING', 'ENERGY', 'RAIL', 'MARINE', 'AERO', 'COMM']]];

// ---- side panel
// On steps 1 to 4 the list shows only what is open on this step, so it always matches the
// Continue button. Later steps are counted, not listed (2 Dec 2026 usability review).
function sideTodo(ev) {
  const early = stepIndex(STEP) < 4;
  const ae = document.activeElement; const typing = ae && /^lp\d+$/.test(ae.id) ? String(ae.value || '').trim().toUpperCase() : '';
  const here = (early ? ev.blockers.filter((b) => stepOf(b.field) === STEP) : ev.blockers).filter((b) => !(typing && b.text.startsWith(typing + ':'))); // no "not on the price list" mid-typing
  const later = early ? ev.blockers.length - here.length : 0;
  if (!ev.blockers.length) return '<p class="small">Nothing missing.</p>';
  const list = here.length ? `<ul class="mini">${here.slice(0, 6).map((b) => `<li><a href="#/q/${Q.id}/${stepOf(b.field)}">${esc(b.text)}</a></li>`).join('')}${here.length > 6 ? `<li class="muted">and ${here.length - 6} more</li>` : ''}</ul>` : '<p class="small">Nothing open on this step.</p>';
  return list + (later ? `<p class="small muted">${later} more on later steps.</p>` : '');
}
function sideHtml(ev) {
  const c = ev.calc;
  const taxCell = Q.tax.status === 'calculated' || Q.tax.status === 'confirmed' ? money(c.tax) : Q.tax.status === 'exempt' ? '<span class="muted">exempt</span>' : Q.tax.status === 'not-collected' ? '<span class="muted">not collected</span>' : Q.tax.pending ? '<span class="spinner sm"></span>' : '<span class="pill warn">needed</span>';
  const shipCell = Q.deliveryTerm === 'FCA' ? '<span class="muted">they collect</span>' : Q.shipping.status === 'confirmed' ? money(c.shippingQuoted) : Q.shipping.pending ? '<span class="spinner sm"></span>' : '<span class="pill warn">needed</span>';
  const [label, kind] = stage(Q, ev);
  return `<section class="card total">
    <div class="small muted">${isEst() ? 'Estimated total' : Q.docType === 'quotation' ? 'Quotation total' : 'Total'}</div><div class="amt">${money(c.total)}</div>
    <table class="sum">
      <tr><td>Equipment</td><td>${money(c.subtotal)}</td></tr>
      <tr><td>Shipping</td><td>${shipCell}</td></tr>
      <tr><td>Sales tax</td><td>${taxCell}</td></tr>
      ${c.costOfMoney > 0 ? `<tr><td>Cost of money</td><td>${money(c.costOfMoney)}</td></tr>` : ''}
    </table>
    ${c.over1M ? note('warn', 'Over US$1 million: the US President approves at Gate 4.') : ''}
  </section>
  <section class="card status-card">
    <div class="status-top"><span class="pill ${kind}">${esc(label)}</span><span class="small muted">${ev.path === 'quick' ? 'Quick-turn' : 'Not for the Desk: send to ' + esc(REVIEW_TO)}</span></div>
    ${sideTodo(ev)}
    <div class="side-actions"><button class="btn small" data-action="preview">${ICON.eye} Preview</button>${ev.ready ? `<button class="btn small" data-action="download-zip">${ICON.download} All files</button>` : ''}</div>
  </section>
  <button class="btn ghost small danger" data-action="delete-quote">Delete this quote</button>`;
}

// ------------------------------------------------------------------ live updates
let saveTimer = null;
/** After any change or lookup result: recompute, update the side panel and stepper, and redraw async parts of the step. */
function refresh(fromLookup) {
  if (!Q || !$('#step')) return;
  sync();
  const ev = evaluate(Q);
  const side = $('#side'); if (side) side.innerHTML = sideHtml(ev);
  const sp = $('#stepper'); if (sp) sp.innerHTML = stepperHtml(ev);
  const nav = $('#step-nav'); if (nav && !nav.contains(document.activeElement)) nav.innerHTML = stepNavHtml(stepIndex(STEP), ev);
  if (fromLookup || STEP === 'delivery') {
    const ae = document.activeElement;
    const typing = ae && ae.closest && ae.closest('#step') && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
    if (STEP === 'delivery' && !typing) rerenderStep(ev);
    if (STEP === 'customer') { const ac = $('#addr-check'); if (ac) ac.innerHTML = addrCheckHtml(); }
  }
  if (STEP === 'items') liveItems(ev);
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 250);
}
function rerenderStep(ev) {
  const el = $('#step'); if (!el) return;
  const y = window.scrollY; const a = document.activeElement && document.activeElement.id;
  sync();
  ev = ev || evaluate(Q);
  el.innerHTML = stepHtml(ev);
  // The Continue button sits outside the step: refresh it too, so a finished task unlocks it at once.
  const nav = $('#step-nav'); if (nav) nav.innerHTML = stepNavHtml(stepIndex(STEP), ev);
  window.scrollTo(0, y);
  if (a) { const n = document.getElementById(a); if (n) { n.focus({ preventScroll: true }); if (n.setSelectionRange && /^(text|search|tel|email)$/.test(n.type)) { const l = n.value.length; try { n.setSelectionRange(l, l); } catch { /* ignore */ } } } }
  afterStep();
  const side = $('#side'); if (side) side.innerHTML = sideHtml(ev);
  const sp = $('#stepper'); if (sp) sp.innerHTML = stepperHtml(ev);
}
function liveItems(ev) {
  let k = -1;
  Q.lines.forEach((l, i) => {
    if (!String(l.part || '').trim()) return; k++;
    const cl = ev.calc.lines.find((x) => x.index === k);
    const u = app.querySelector(`[data-unit="${i}"]`), x = app.querySelector(`[data-ext="${i}"]`), n = app.querySelector(`[data-note="${i}"]`);
    if (u) u.textContent = cl && cl.unit !== null ? money(cl.unit) : '–';
    if (x) x.textContent = cl && cl.ext !== null ? money(cl.ext) : '–';
    const typing = document.activeElement && document.activeElement.id === `lp${i}`;
    if (n) n.innerHTML = cl && !(typing && !cl.entry) ? lineNote(cl) : '';
  });
  const st = app.querySelector('.subtotal'); if (st) st.textContent = `Equipment ${money(ev.calc.subtotal)}`;
  // Packing follows the parts and quantities; redraw it unless the user is typing in it.
  const html = packingHtml(ev); const ae = document.activeElement;
  const bd = app.querySelector('#pack-card .card-bd');
  if (bd && !(ae && bd.contains(ae)) && bd.dataset.html !== html) { bd.innerHTML = html; bd.dataset.html = html; }
}

function coerce(path, el) {
  if (el.type === 'checkbox') return el.checked;
  if (/\.street$/.test(path)) return el.value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (/lines\.\d+\.qty$/.test(path)) return el.value === '' ? '' : Number(el.value);
  if (/lines\.\d+\.part$/.test(path)) return el.value.toUpperCase().trim();
  if (path === 'rates.validityDays') return Number(el.value);
  return el.value;
}
// Changes that alter which questions are shown re-render the step.
const STRUCTURAL = /^(deliveryTerm|paymentTerms|costOfMoneyBy|ownerId|shipTo\.state|rates\.validityDays|lines\.\d+\.approver|missionTag)$/;
function onInput(e) {
  const el = e.target;
  if (el.dataset.action === 'pk-find') { const t = el.value.trim().toUpperCase(); document.querySelectorAll('.pack-row').forEach((r) => r.classList.toggle('hidden', !!t && !r.dataset.part.toUpperCase().includes(t))); return; }
  if (el.dataset.px) return pxInput(el);
  if (el.dataset.price) {
    const [i, k] = el.dataset.price.split('.'); const r = priceRows()[+i]; if (!r) return;
    if (k === 'part') { const n = normalizePart(el.value); if (n !== el.value) el.value = n; r.part = el.value.trim(); } else r.qty = el.value === '' ? '' : Number(el.value);
    savePrices(); livePrices(); return;
  }
  if (!Q) return;
  const path = el.dataset.path; if (!path) return;
  if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT') return;
  if (/^lines\.\d+\.part$/.test(path)) { const n = normalizePart(el.value); if (n !== el.value) el.value = n; }
  apply(path, coerce(path, el));
  if (/^shipTo\.(zip|state)$/.test(path)) { const ac = $('#addr-check'); if (ac) ac.innerHTML = addrCheckHtml(); }
  if (/^(shipTo|billTo)\.street$/.test(path)) suggestSoon(path.split('.')[0]);
  if (/^lines\.\d+\.part$/.test(path)) {
    const i = Number(path.split('.')[1]); const d = catalogDesc(Q.lines[i].part);
    if (d && !Q.lines[i].desc) { Q.lines[i].desc = d; const di = document.getElementById(`ld${i}`); if (di) di.value = d; }
  }
  if (path === 'billTo.company' || path === 'shipTo.company') {
    const mem = customerMemory(el.value);
    if (mem && Q.source !== 'salesforce' && !Q.shipTo.zip) {
      Object.assign(Q, clone({ customer: mem.customer, contact: mem.contact, shipContact: mem.shipContact || mem.contact, billTo: mem.billTo, shipTo: mem.shipTo, customerFolder: mem.customerFolder, division: mem.division }));
      if (!String(Q.billTo.company || '').trim()) Q.billTo.company = mem.customer;
      Q.taxExempt = mem.taxExempt || ''; Q.taxExemptNote = mem.taxExemptNote || '';
      Q.billSame = sameBilling(Q); Q.contactSame = Q.billSame;
      toast(`Filled in ${mem.customer}'s details from the last quote.`);
      rerenderStep(); autoLookups(300); return;
    }
  }
  if (String(el.value).trim()) el.classList.remove('need');
  if (/^(shipTo\.|lines\.|deliveryTerm|quoteDate)/.test(path)) autoLookups(1200);
  refresh();
}
function onChange(e) {
  const el = e.target;
  if (el.dataset.action === 'add-docs') return addDocs(el.files);
  if (el.dataset.action === 'add-mail') return addMails(el.files);
  if (el.dataset.action === 'set-restore' && el.files[0]) return restoreSettings(el.files[0]);
  if (el.dataset.action === 'set-quotes-restore' && el.files[0]) return restoreQuotes(el.files[0]);
  if (!Q) return;
  // One switch (Sean, 3 Dec 2026): on copies the whole Ship to (company, contact, address); off starts a blank Bill to.
  if (el.dataset.action === 'bill-same') {
    Q.billSame = el.checked; Q.contactSame = el.checked;
    Q.billTo = el.checked ? billFromShip() : { company: '', street: [], city: '', state: '', zip: '', country: 'United States', phone: '' };
    Q.contact = el.checked ? clone(Q.shipContact) : { name: '', title: '', email: '', phone: '' };
    const c = customerName(Q); if (c && c !== Q.customer) { Q.customer = c; autoNames(); }
    save(); return rerenderStep();
  }
  if (el.dataset.action === 'set-terms') { Q.terms = el.value; (Q.answered ||= {}).terms = true; save(); return rerenderStep(); }
  if (el.dataset.boxI != null) { Q.boxesManual[Number(el.dataset.boxI)].box = el.value; save(); rerenderStep(); return autoLookups(0); }
  if (el.dataset.boxnI != null) { Q.boxesManual[Number(el.dataset.boxnI)].count = el.value === '' ? '' : Number(el.value); save(); rerenderStep(); return autoLookups(0); }
  if (el.dataset.action === 'svc') { Q.shipService = el.value; save(); return rerenderStep(); }
  if (el.dataset.action === 'issued') { Q.issuedAt = el.checked ? new Date().toISOString() : ''; Q.issuedHash = el.checked ? contentHash(Q) : ''; save(); return rerenderStep(); }
  const path = el.dataset.path; if (!path) return;
  if (el.tagName !== 'SELECT' && !['checkbox', 'radio', 'date'].includes(el.type)) {
    // Text fields were applied on input. On leaving a field, remember what can be reused and look things up.
    if (/^lines\.\d+\.desc$/.test(path)) learnDescriptions(Q);
    if (/^(customer|contact\.|shipContact\.|shipTo\.|billTo\.)/.test(path)) rememberCustomer();
    if (/^(customer|program|dpas|flowdowns|billTo\.company|shipTo\.company|contact\.name|shipContact\.name)$/.test(path)) { save(); if (STEP === 'customer' || STEP === 'questions') return rerenderStep(); }
    if (/^(shipTo\.|lines\.)/.test(path)) autoLookups(0);
    if (path === 'taxManual.rate') { save(); return rerenderStep(); }
    if (/^extraQtys\.\d+\.(qty|manual)$/.test(path)) { if (/manual$/.test(path) && el.value === '') { const x = Q.extraQtys[Number(path.split('.')[1])]; if (x) x.shipping = null; } sync(); save(); rerenderStep(); return runExtraFreight(); }
    if (/^(bethFreight\.amount|costOfMoneyPct|deliveryDoc)$/.test(path)) { sync(); save(); return rerenderStep(); }
    if (STEP === 'delivery') refresh();
    return;
  }
  apply(path, coerce(path, el));
  if (path === 'ownerId') { learnMe(Q.ownerId); sync(); save(); return rerenderStep(); }
  if (/^(deliveryTerm|shipTo\.state|quoteDate)$/.test(path)) autoLookups(0);
  sync(); save();
  if (STRUCTURAL.test(path) || el.type === 'radio') rerenderStep(); else refresh();
}
function apply(path, v) {
  set(Q, path, v);
  if (path === 'request') Q.requestEdited = true;
  if (/^(customerFolder|division|requestFolder)$/.test(path)) Q.namesEdited = true;
  if (Q.billSame !== false && path.startsWith('shipTo.')) Q.billTo = billFromShip();
  if (Q.billSame !== false && path.startsWith('shipContact.')) Q.contact = clone(Q.shipContact);
  // The customer (folders, review email) is the bill-to company, else the ship-to company, else the contact.
  if (/^(billTo|shipTo)\.company$/.test(path) || (/^(contact|shipContact)\.name$/.test(path) && !String(Q.billTo.company || Q.shipTo.company || '').trim())) {
    const c = customerName(Q); if (c !== Q.customer) { Q.customer = c; autoNames(); }
  }
  if (/^(customer|sfQuote|customerRef|lines\.0\.part|lines\.\d+\.qty|shipTo\.city)$/.test(path)) autoNames();
}
function autoNames() {
  if (!Q.namesEdited) { Q.customerFolder = ''; Q.division = ''; Q.requestFolder = ''; }
  if (!Q.requestEdited) Q.request = '';
  deriveNames(Q);
  for (const id of ['customerFolder', 'division', 'requestFolder', 'request']) { const el = document.getElementById('f_' + id); if (el && document.activeElement !== el) el.value = Q[id] || ''; }
}

// ------------------------------------------------------------------ actions
async function onClick(e) {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action;
  if (b.tagName === 'INPUT') return; // checkboxes, radios and file inputs use change
  if (a === 'new-email') return renderIntake();
  if (a === 'intake-read') return readIntake();
  if (a === 'intake-start') return startFromIntake();
  if (a === 'price-add') { priceRows().push({ part: '', qty: 1 }); savePrices(); renderPrices(); const ins = app.querySelectorAll('[data-price$=".part"]'); ins[ins.length - 1]?.focus(); return; }
  if (a === 'price-remove') { priceRows().splice(+b.dataset.i, 1); savePrices(); return renderPrices(); }
  if (a === 'price-clear') { PRICES = [{ part: '', qty: 1 }]; savePrices(); return renderPrices(); }
  if (a === 'price-copy') { const t = pricesText(); try { await navigator.clipboard.writeText(t); toast('Copied. Paste into an email or a spreadsheet.'); } catch { toast('Could not copy here. Select the prices and copy them instead.'); } return; }
  if (a === 'price-quote') {
    const lines = priceRows().filter((r) => String(r.part || '').trim()).map((r) => ({ part: r.part, desc: '', qty: r.qty || 1, specialPrice: '', approver: '', fee: '', accessory: null }));
    const q = newQuote({}); q.lines = lines.length ? lines : [{ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }];
    // The ZIP (and street) typed for shipping or tax carry over to the ship-to address.
    const x = px(); const pl = PXL.place && PXL.place.key === zip5() && PXL.place.result;
    if ((x.ship || x.tax) && zip5()) { q.shipTo.zip = zip5(); if (pl && pl.ok) { q.shipTo.state = pl.state; q.shipTo.city = pl.city; } if (x.street.trim()) q.shipTo.street = [x.street.trim()]; }
    initQuote(q); store.saveQuote(q); FILES = {}; Q = q; location.hash = `#/q/${q.id}/customer`; return;
  }
  if (a === 'new-manual') { const q = newQuote({}); q.lines = [{ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }]; initQuote(q); store.saveQuote(q); FILES = {}; Q = q; location.hash = `#/q/${q.id}/customer`; return; }
  if (a === 'close-preview') return $('#preview').close();
  if (a === 'print-preview') return window.print();
  if (a.startsWith('set-')) return settingsAction(a, b);
  if (!Q) return;
  switch (a) {
    case 'yn': return answerYesNo(b.dataset.k, b.dataset.v === 'yes');
    case 'add-line': Q.lines.push({ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }); save(); rerenderStep(); document.getElementById(`lp${Q.lines.length - 1}`)?.focus(); break;
    case 'del-line': Q.lines.splice(Number(b.dataset.i), 1); autoNames(); save(); rerenderStep(); autoLookups(300); break;
    case 'delivery-more': Q._moreTerms = !Q._moreTerms || ['FOBO', 'DAP', 'FOBD'].includes(Q.deliveryTerm); rerenderStep(); break;
    case 'show-exc': Q.lines[Number(b.dataset.i)].showExc = true; rerenderStep(); break;
    case 'add-exc': (Q.exceptions ||= []).push({ clause: '', change: '', reason: '' }); save(); rerenderStep(); break;
    case 'deal': {
      Q.dealType = b.dataset.v;
      if (!(MISSION_TAGS.find(([g]) => g.toLowerCase() === Q.dealType) || [null, []])[1].includes(Q.missionTag)) Q.missionTag = '';
      save(); rerenderStep(); break;
    }
    case 'doc': Q.docType = b.dataset.v; (Q.answered ||= {}).docType = true; autoNames(); save(); rerenderStep(); autoLookups(0); break;
    case 'add-qty': (Q.extraQtys ||= []).push({ qty: '', manual: '', shipping: null }); save(); rerenderStep(); document.getElementById(`f_extraQtys_${Q.extraQtys.length - 1}_qty`)?.focus(); break;
    case 'del-qty': Q.extraQtys.splice(Number(b.dataset.i), 1); save(); rerenderStep(); break;
    case 'tag': Q.missionTag = Q.missionTag === b.dataset.v ? '' : b.dataset.v; save(); rerenderStep(); break;
    case 'unmatched-ok': Q.unmatched = []; save(); rerenderStep(); break;
    case 'del-exc': Q.exceptions.splice(Number(b.dataset.i), 1); save(); rerenderStep(); break;
    case 'del-doc': delete FILES[b.dataset.k]; if (Q.evidence) delete Q.evidence[b.dataset.k]; save(); await store.delFile(Q.id, b.dataset.k); rerenderStep(); break;
    case 'use-addr': useSuggestion(b.dataset.pre, Number(b.dataset.i)); break;
    case 'use-typed': { const pre = b.dataset.pre; const a = Q[pre]; const full = parseTypedAddress((a.street || [])[0]);
      if (full) Object.assign(a, { street: [full.street, ...(a.street || []).slice(1)], city: full.city, state: full.state, zip: full.zip });
      if (pre === 'shipTo' && Q.billSame !== false) Q.billTo = billFromShip();
      SUGG_SESSION[pre] = ''; closeSugg(pre); suggSeq++; rememberCustomer(); save(); rerenderStep(); if (pre === 'shipTo') autoLookups(0); break; }
    case 'use-zip': Q.shipTo.zip = b.dataset.zip; if (Q.billSame !== false) Q.billTo = billFromShip(); rememberCustomer(); save(); rerenderStep(); autoLookups(0); break;
    case 'resi': Q.residential = b.dataset.v; save(); rerenderStep(); autoLookups(0); break;
    case 'ship-manual': Q.shippingManual = { on: true, amount: '', source: '' }; save(); rerenderStep(); document.getElementById('f_shippingManual_amount')?.focus(); break;
    case 'ship-auto': Q.shippingManual = null; save(); rerenderStep(); autoLookups(0); break;
    case 'freight-retry': runFreight(true); break;
    case 'tax-manual': Q.taxManual = { on: true, rate: '', amount: '', source: '' }; save(); rerenderStep(); document.getElementById('f_taxManual_rate')?.focus(); break;
    case 'tax-auto': Q.taxManual = null; save(); rerenderStep(); autoLookups(0); break;
    case 'tax-retry': runTax(true); break;
    case 'exempt': Q.taxExempt = b.dataset.v; Q.taxExemptSource = ''; save(); rememberCustomer(); rerenderStep(); break;
    case 'filing': Q.filing = b.dataset.k === 'where' ? { where: b.dataset.v || 'ask', at: contentHash(Q) } : { ...(Q.filing || {}), [b.dataset.k]: b.dataset.v === 'true' }; if ((Q.done || {}).foldersZip) delete Q.done.foldersZip; save(); rerenderStep(); break;
    case 'save-owner': return saveOwnerProfile();
    case 'add-owner': return addOwner();
    case 'use-part': { const ln = Q.lines.find((x) => x.part === b.dataset.from); if (ln) { ln.part = b.dataset.part; ln.desc = catalogDesc(ln.part) || (b.dataset.keep ? ln.desc || '' : ''); delete ln.suggest; } autoNames(); sync(); save(); rerenderStep(); autoLookups(0); break; }
    case 'save-pack': return savePacking(b.dataset.part);
    case 'boxes-edit': { const { pack } = packagesNow(); Q.boxesManual = pack.boxes.length ? pack.boxes.map((x) => ({ box: x.box, count: x.count })) : [{ box: Object.keys(packagingInfo().boxes)[0], count: 1 }]; save(); rerenderStep(); autoLookups(0); break; }
    case 'boxes-auto': Q.boxesManual = null; save(); rerenderStep(); autoLookups(0); break;
    case 'box-add': Q.boxesManual.push({ box: Object.keys(packagingInfo().boxes)[0], count: 1 }); save(); rerenderStep(); autoLookups(0); break;
    case 'box-del': Q.boxesManual.splice(Number(b.dataset.i), 1); save(); rerenderStep(); autoLookups(0); break;
    case 'approve': return recordApproval(b.dataset.key);
    case 'unapprove': Q.approvals = (Q.approvals || []).filter((x) => x.key !== b.dataset.key); save(); rerenderStep(); break;
    case 'download-zip': if (!evaluate(Q).ready) { toast(`Finish the ${noun()} first: the Preview step lists what is open.`); break; } await withBuild(b, (out) => (b.dataset.task ? download(out.dragZip, out.zipName, 'application/zip') : download(out.zipBytes, out.zipName, 'application/zip')));
      if (b.dataset.task) { (Q.done ||= {})[b.dataset.task] = contentHash(Q); save(); rerenderStep(); toast('Downloaded. Unzip it, drag it into SharePoint, then confirm.', 6000); }
      break;
    case 'placed': if ((Q.done || {}).foldersZip !== contentHash(Q)) { toast('Download the folders first.'); break; }
      // Remember what is in SharePoint now, so a later change is filed as a new version of it.
      { const where = filingWhere(Q); const out = await build(); const n = out.names;
        Q.filed = { hash: contentHash(Q), date: todayISO(), n: versionNo(Q), folders: folderNamesOf(Q), where: where === 'revision' ? (Q.filed || {}).where || 'site' : where, names: [n.quoteDocx, out.quotePdf ? n.quotePdf : '', n.calc, (out.filing.files || []).some((x) => x[1] === n.salesforce) ? n.salesforce : ''].filter(Boolean) };
        Q.filing = {}; }
      markDone('folders'); break;
    case 'use-street': { const st = Q.shipTo.street || []; const i = Math.max(0, st.findIndex((x) => /^\d/.test(String(x || '').trim()))); st[i] = b.dataset.street; Q.shipTo.street = st; if (b.dataset.city) Q.shipTo.city = b.dataset.city; if (b.dataset.zip) Q.shipTo.zip = b.dataset.zip; if (Q.billSame !== false) Q.billTo = billFromShip(); save(); sync(); refresh(); runTax(true); break; }
    case 'task-open': Q._open = b.getAttribute('aria-expanded') === 'true' ? 'none' : b.dataset.id; rerenderStep(); break;
    case 'dl': if (['review', 'customer', 'folder07'].includes(b.dataset.what) && !evaluate(Q).ready) { toast(`Finish the ${noun()} first: the Preview step lists what is open.`); break; }
      if (b.dataset.what === 'review' && !finishTasks(evaluate(Q))[0].done) { toast('Put the files in SharePoint first (step 1).'); break; }
      if (['customer', 'folder07'].includes(b.dataset.what) && gateFor('send', evaluate(Q))) { toast(gateFor('send', evaluate(Q))); break; } await withBuild(b, (out) => downloadOne(out, b.dataset.what)); break;
    case 'preview': await withBuild(b, (out) => showPreview(out)); break;
    case 'delete-quote': if (window.confirm('Delete this quote from this computer? Files you downloaded are not affected.')) { store.deleteQuote(Q.id); location.hash = '#/'; } break;
  }
}
function answerYesNo(key, yes) {
  if (key === 'customerTerms') Q.terms = yes ? 'customer' : (Q.terms === 'customer' ? 'standard' : Q.terms);
  else if (key === 'agreedTerms') Q.terms = yes ? 'agreed' : (Q.terms === 'agreed' ? 'standard' : Q.terms);
  else {
    Q[key] = yes;
    if (key === 'feeOn' && !yes) { Q.feeDefault = ''; Q.feeSetBy = ''; }
    if (key === 'flowdownsOn' && !yes) Q.flowdowns = '';
    if (key === 'prototype' && !yes) Q.prototypeProduct = '';
    if (key === 'leadTimeOn' && !yes) Q.leadTimeText = '';
    if (key === 'nonCatalog' && !yes) Q.nonCatalogReason = '';
    if (key === 'programOn' && !yes) Q.program = '';
  }
  (Q.answered ||= {})[key] = true;
  save(); rerenderStep();
  if (yes) { const q = [...document.querySelectorAll(`[data-k="${key}"][data-v="yes"]`)].pop(); const inp = q && q.closest('.q').querySelector('.q-more input, .q-more textarea'); if (inp) inp.focus(); }
}

async function saveOwnerProfile() {
  const o = (CFG.owners || []).find((x) => x.id === Q.ownerId); if (!o) return;
  const upd = { ...o };
  document.querySelectorAll('[data-owner-field]').forEach((el) => { if (el.value.trim()) upd[el.dataset.ownerField] = el.value.trim(); });
  if (!SERVER.ok) return toast('Profiles can only be saved when the site runs on its server.');
  try {
    const r = await fetch(`api/owner/${encodeURIComponent(o.id)}/contact`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: upd.title, email: upd.email, phone: upd.phone, base: (SHARED.owners && SHARED.owners.length) ? undefined : CFG.owners }) });
    const j = await r.json();
    if (!r.ok || !j.ok) return toast(`Could not save: ${j.error || r.status}`, 6000);
    SHARED = j.data || SHARED; mirrorShared(); mergeCfg(); toast(`Saved to ${o.name}'s profile.`); save(); rerenderStep();
  } catch (e) { toast(`Could not save: ${e.message}`, 6000); }
}
async function addOwner() {
  const v = {}; document.querySelectorAll('[data-new-owner]').forEach((el) => { v[el.dataset.newOwner] = el.value.trim(); });
  if (!v.name) { toast('Enter the name.'); document.getElementById('nw_name')?.focus(); return; }
  if (!SERVER.ok) return toast('People can only be added when the site runs on its server.');
  try {
    const r = await fetch('api/owner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, base: (SHARED.owners && SHARED.owners.length) ? undefined : CFG.owners }) });
    const j = await r.json();
    if (!r.ok || !j.ok) return toast(`Could not add: ${j.error || r.status}`, 6000);
    SHARED = j.data || SHARED; mirrorShared(); mergeCfg(); Q.ownerId = j.id; learnMe(j.id); sync(); save(); rerenderStep(); toast(`${v.name} added.`);
  } catch (e) { toast(`Could not add: ${e.message}`, 6000); }
}
async function savePacking(part) {
  const sel = document.querySelector(`[data-pack-part="${CSS.escape(part)}"]`);
  if (!sel || !sel.value) return toast('Choose how it ships first.');
  const overrides = { ...((CFG.packaging || {}).overrides || {}), [part.toUpperCase()]: sel.value };
  if (await saveShared('packaging', { value: { ...(CFG.packaging || {}), overrides } })) toast(`Saved. ${part} now ships the same way on every quote.`);
  else { setPackagingOverrides(overrides); CFG.packaging = { ...(CFG.packaging || {}), overrides }; }
  save(); rerenderStep(); autoLookups(0);
}
// Who approved the net terms (Policy v2 section 10): a Finance name, terms already approved for this customer's account
// (Sean, 8 Dec 2026), or not yet. A name typed on an older quote stays in the list.
function financeOptions() {
  const v = String(Q.paymentApprover || '');
  const names = [...FINANCE_APPROVERS, ...(v && ![...FINANCE_APPROVERS, FINANCE_ON_ACCOUNT].includes(v) && !isPendingName(v) ? [v] : [])];
  return [['', 'Choose'], [FINANCE_ON_ACCOUNT, 'Already approved (on their account)'], ...names.map((a) => [a, a]), [isPendingName(v) ? v : FINANCE_PENDING, 'Not yet: ask Finance']];
}
// Sean, 8 Dec 2026: the review copy asked for a special price or net terms. When BD Operations' approval comes back, one
// press makes the final quote. A price the approver changed is typed over first; a cleared price means declined.
function approvePendingHtml(ev) {
  const items = pendingItems(Q);
  const fin = Q.paymentApprover && !/^not yet/i.test(Q.paymentApprover) && Q.paymentApprover !== FINANCE_ON_ACCOUNT ? Q.paymentApprover : FINANCE_APPROVERS[0];
  const rows = items.map((it) => it.kind === 'price'
    ? `<li><span class="grow">${esc(it.part)} <span class="small muted">(today ${money(it.start)})</span></span><label class="small" for="pp_${it.index}">Approved price</label> <input id="pp_${it.index}" class="sm-num" type="number" step="0.01" data-pend-price="${it.index}" value="${esc(String(it.price))}"></li>`
    : `<li><span class="grow">${esc(it.terms)} payment terms</span><label class="small" for="pp_fin">Approved by</label> <select id="pp_fin" data-pend-fin>${FINANCE_APPROVERS.map((a) => `<option ${a === fin ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></li>`).join('');
  return `<p>The review copy asked for ${items.length > 1 ? 'these' : 'this'}, marked PENDING APPROVAL. When BD Operations replies that it's approved, press <b>Approved</b>: the Desk makes the final ${noun()}. If a price came back different, type it in first.</p>
    <ul class="todo pend-list">${rows}</ul>
    <div class="appr-form grid tight"><div class="f c5"><label for="ab_0">BD Operations approval from</label><input id="ab_0" data-appr-by="bdops" placeholder="Name on the approval email"></div>
      <div class="f c4"><label for="ad_0">Date</label><input id="ad_0" type="date" data-appr-date="bdops" value="${todayISO()}"></div><div class="c3 end"><button class="btn primary" data-action="approve" data-key="bdops">${ICON.check} Approved</button></div></div>`;
}
function recordApproval(key) {
  Q._open = null;
  if (key === 'bdops' && pendingItems(Q).length) {
    const by = ($('[data-appr-by="bdops"]') || {}).value || ''; const date = ($('[data-appr-date="bdops"]') || {}).value || todayISO();
    if (!by.trim()) return toast('Enter who approved it, as written in the approval email.');
    const prices = {}; for (const el of document.querySelectorAll('[data-pend-price]')) prices[el.dataset.pendPrice] = el.value.trim();
    const financeBy = ($('[data-pend-fin]') || {}).value || undefined;
    const n = approvePending(Q, { by: by.trim(), date, prices, financeBy });
    for (const k of Object.keys(Q)) delete Q[k]; Object.assign(Q, n);
    save(); rerenderStep();
    return toast(`Approved. The final ${noun()} is ready: continue to Send.`);
  }
  const by = (document.querySelector(`[data-appr-by="${CSS.escape(key)}"]`) || {}).value || '';
  const date = (document.querySelector(`[data-appr-date="${CSS.escape(key)}"]`) || {}).value || todayISO();
  if (!by.trim()) return toast('Enter who approved it, as written in the approval email.');
  Q.approvals = (Q.approvals || []).filter((x) => x.key !== key);
  Q.approvals.push({ key, by: by.trim(), date, hash: contentHash(Q) });
  save(); rerenderStep();
  if (isApproved(Q, evaluate(Q), contentHash(Q))) toast('All approvals recorded. Continue to Send.');
}
const addMails = (list) => addDocs(list, 'mail:');
async function addDocs(list, prefix = 'doc:') {
  for (const f of list) {
    const k = prefix + Date.now() + ':' + f.name; FILES[k] = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || (/\.eml$/i.test(f.name) ? 'message/rfc822' : /\.msg$/i.test(f.name) ? 'application/vnd.ms-outlook' : 'application/octet-stream') }; await store.putFile(Q.id, k, FILES[k]);
    // Read what the document says, so the answers that depend on it show the wording.
    let found = scanFileName(f.name);
    const unread = { kind: 'unread', hard: false, label: 'Could not be read', found: f.name, snippet: { before: '', match: f.name, after: '' }, where: 'Read it yourself before answering the questions' };
    try { const pages = await docText(FILES[k]); if (pages) found = [...found, ...scanText(pages, f.name)]; else if (/\.msg$/i.test(f.name)) found.push(unread); } catch { found.push(unread); }
    (Q.evidence ||= {})[k] = found;
  }
  save(); rerenderStep();
}

async function docText(file) {
  const n = file.name.toLowerCase();
  if (/\.(txt|eml|csv|md|htm|html)$/.test(n)) return new TextDecoder().decode(file.bytes);
  if (/\.msg$/.test(n)) return msgText(file.bytes);
  if (/\.pdf$/.test(n) && window.pdfjsLib) {
    const doc = await window.pdfjsLib.getDocument({ data: file.bytes.slice() }).promise; const items = [];
    for (let p = 1; p <= doc.numPages; p++) { const tc = await (await doc.getPage(p)).getTextContent(); for (const it of tc.items) items.push({ page: p, x: it.transform[4], y: it.transform[5], str: it.str }); }
    return pageTexts(items);
  }
  if (/\.docx$/.test(n) && window.JSZip) {
    const z = await window.JSZip.loadAsync(file.bytes); const x = await z.file('word/document.xml').async('string');
    return x.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }
  return null;
}

// ------------------------------------------------------------------ files
async function serverPdf(docx) {
  const r = await fetch('api/pdf', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: docx });
  if (!r.ok) throw new Error(await r.text());
  return new Uint8Array(await r.arrayBuffer());
}
const BUILD = { hash: null, out: null, job: null };
async function build() {
  sync();
  const h = contentHash(Q) + ':' + JSON.stringify(Q.approvals || []) + JSON.stringify(Q.filing || {}) + JSON.stringify(Q.filed || {}) + ((Q.done || {}).folders || '') + ':' + Object.keys(FILES).join(',');
  if (BUILD.hash === h && (BUILD.out || BUILD.job)) return BUILD.out || BUILD.job;
  const env = { JSZip: window.JSZip, DOMParser, XMLSerializer, bidTemplate: TEMPLATES.bid, estimateTemplate: TEMPLATES.estimate, calcTemplate: TEMPLATES.calc, bankLetter: TEMPLATES.bank, directory: CFG.directory || {}, toPdf: SERVER.pdf ? serverPdf : null };
  const attachments = { salesforcePdf: FILES.salesforce || null, customerDocs: Object.entries(FILES).filter(([k]) => k.startsWith('doc:') || k.startsWith('mail:')).map(([, f]) => f) };
  BUILD.hash = h; BUILD.out = null;
  const job = buildPackage(clone(Q), env, attachments).then((out) => { if (out.leftovers.length) console.warn('Template text not resolved:', out.leftovers); if (BUILD.hash === h) BUILD.out = out; return out; });
  BUILD.job = job; job.catch(() => { if (BUILD.job === job) { BUILD.hash = null; BUILD.job = null; } });
  return job;
}
async function withBuild(btn, fn) {
  const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span> Preparing…';
  try { const out = await build(); await fn(out); if (out.pdfError) toast('The PDF could not be made this time, so it was left out. Use Word: File > Save as > PDF.', 7000); }
  catch (e) { console.error(e); toast(`Something went wrong building the files: ${e.message}. Your quote is saved; press the button again.`, 7000); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}
// Salesforce is updated for this version only: a new version of a filed quote is typed in again (Filing Guide v2 step 10).
function issuedNow(q) {
  if (!q.issuedAt) return false;
  const h = contentHash(q);
  if (q.issuedHash) return q.issuedHash === h;
  const filed = filedHash(q); return !filed || sameVersion(q, filed);
}
// The approved quote replaced a review copy marked PENDING APPROVAL that is already in 06 (Sean, 8 Dec 2026).
const finalNow = () => !!(Q.finalized && Q.finalized.to === contentHash(Q));
function markDone(task) { (Q.done ||= {})[task] = contentHash(Q); Q._open = null; save(); rerenderStep(); }
function download(bytes, name, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function downloadOne(out, what) {
  // Sean, 2 Dec: on the Send step, downloading the quotation or estimate itself counts as sending it; the email is optional.
  if (STEP === 'send' && ['pdf', 'docx'].includes(what)) setTimeout(() => markDone('customer'), 0);
  if (what === 'docx') return download(out.quoteDocx, out.names.quoteDocx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (what === 'xlsx') return download(out.calcXlsx, out.names.calc, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (what === 'bank') return TEMPLATES.bank ? download(TEMPLATES.bank, out.names.bankLetter, 'application/pdf') : toast('The bank letter is not available on this site.');
  if (what === 'pdf') { if (out.quotePdf) return download(out.quotePdf, out.names.quotePdf, 'application/pdf'); await showPreview(out); toast('Choose "Save as PDF" in the print window.'); setTimeout(() => window.print(), 700); return; }
  if (what === 'review') { Q.submittedHash = contentHash(Q); Q._open = null; save(); const e = out.emlFiles[0]; download(e.bytes, e.name, 'message/rfc822'); return rerenderStep(); }
  if (what === 'customer') { const e = out.emlFiles[1]; download(e.bytes, e.name, 'message/rfc822'); markDone('customer'); return; }
  if (what === 'folder07') {
    const z = new window.JSZip(); const f = z.folder('07 Gate 4 Record and Submission');
    if (finalNow()) { const w = z.folder('06 Proposal or Quote'); w.file(out.names.quoteDocx, out.quoteDocx); w.file(out.names.calc, out.calcXlsx); if (out.quotePdf) w.file(out.names.quotePdf, out.quotePdf); }
    if (out.quotePdf) f.file(out.names.pdf07, out.quotePdf);
    if (TEMPLATES.bank) f.file(out.names.bank07, TEMPLATES.bank);
    f.file(out.names.gate4, out.gate4.replace(/\n/g, '\r\n'));
    download(await z.generateAsync({ type: 'uint8array' }), `${safe(Q.customer)} ${safe(quoteRef(Q))} - ${finalNow() ? "06 and 07 final files" : "07 sent copies"}.zip`, 'application/zip'); markDone('folder07'); return;
  }
}
async function showPreview(out) {
  const body = $('#preview-body'); body.innerHTML = '';
  $('#preview-note').textContent = `Version ${out.version}`;
  $('#preview').showModal();
  await window.docx.renderAsync(new Blob([out.quoteDocx]), body, null, { inWrapper: true, ignoreLastRenderedPageBreak: true, experimental: true });
}

// ------------------------------------------------------------------ settings (admin)
const SET_TABS = [['owners', 'Account owners'], ['tax', 'Sales tax'], ['shipping', 'Shipping and packing'], ['company', 'Company and rates'], ['backup', 'Backup']];
function renderSettings(tab) {
  const where = SERVER.settings === 'github' ? 'Changes are saved for everyone and kept safely in the GitHub repository.' : SERVER.ok ? 'Changes are saved for everyone. The free host forgets them when it restarts, so every browser that has used the site keeps a copy and puts them back on its next visit.' : 'This copy of the site has no server, so settings cannot be changed here.';
  app.innerHTML = `<div class="page settings"><div class="qhead"><div class="grow"><div class="eyebrow">Admin</div><h1>Settings</h1></div></div>
    <p class="muted">${esc(where)} They apply to every quote from now on.</p>
    <div class="tabs" role="tablist">${SET_TABS.map(([id, t]) => `<a role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" href="#/settings/${id}">${t}</a>`).join('')}</div>
    <p class="small muted">${SERVER.version ? `Site version ${esc(SERVER.version)}. ` : ''}The site updates itself within a few minutes of every change pushed to GitHub.</p>
    <div class="settings-body">${({ owners: setOwners, tax: setTax, shipping: setShipping, company: setCompany, backup: setBackup }[tab] || setOwners)()}</div></div>`;
}
function setOwners() {
  const os = CFG.owners || [];
  return card('Who quotes can be from', `<p class="lead">Account managers, AEs and SDRs. Each quote picks one from a list (there is no default); their name, job title, email and phone go in the quote's Contacts section and sign the customer email. Salespeople can also add themselves from a quote.</p>
    <div class="owner-list">${os.map((o, i) => `<div class="owner-row ${o.active === false ? 'inactive' : ''}"><div class="grid tight">
      <div class="f c6"><label for="on${i}">Name</label><input id="on${i}" data-owner="${i}" data-k="name" value="${esc(o.name)}"></div>
      <div class="f c6"><label for="ot${i}">Job title</label><input id="ot${i}" data-owner="${i}" data-k="title" list="titles" value="${esc(ownerTitle(o))}" placeholder="Type any title"></div>
      <div class="f c6"><label for="oe${i}">Email</label><input id="oe${i}" type="email" data-owner="${i}" data-k="email" value="${esc(o.email)}"></div>
      <div class="f c6"><label for="op${i}">Phone</label><input id="op${i}" type="tel" data-owner="${i}" data-k="phone" value="${esc(o.phone)}"></div></div>
      <div class="owner-flags"><label class="check"><input type="checkbox" data-owner="${i}" data-k="active" ${o.active !== false ? 'checked' : ''}> In the list</label></div></div>`).join('')}</div>
    ${titleList()}<div class="row-btns"><button class="btn" data-action="set-owner-add">${ICON.plus} Add a person</button><span class="grow"></span><button class="btn primary" data-action="set-owners-save">Save</button></div>`);
}
function setTax() {
  // Sean, 30 Nov: no per-state tick boxes. Which rate applies is the lookup's job, not a setting.
  const t = CFG.tax;
  return card('Sales tax', `<p class="lead">Sales tax is added to every quote by default, from the ship-to address. A quote is tax-exempt only when the customer tells us and sends a certificate.</p>
    <div class="grid"><div class="f c6"><label for="tax-by">Confirmed by</label><input id="tax-by" value="${esc(t.confirmedBy || '')}" placeholder="Name in Finance"></div><div class="f c6"><label for="tax-on">Confirmed on</label><input id="tax-on" type="date" value="${esc(t.confirmedOn || '')}"></div></div>
    <div class="row-btns"><span class="grow"></span><button class="btn primary" data-action="set-tax-save">Save</button></div>`)
  + card('Every state', `<ul class="small">${TAX_GENERAL.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
    <div class="tax-states">${Object.keys(TAX_STATES).sort((a, b) => TAX_STATES[a].name.localeCompare(TAX_STATES[b].name)).map((k) => { const i = taxStateInfo(k); return `<details class="tax-state"><summary><b>${esc(i.name)}</b><span class="pill ${i.how === 'auto' || i.how === 'none' ? 'ok' : i.how === 'partly' ? 'warn' : 'bad'}">${esc(HOW_TXT[i.how])}</span></summary>${stateTaxRows(i)}</details>`; }).join('')}</div>`, { lead: 'What applies where: whether there is a sales or use tax, where the rate on the quote comes from, whether shipping is taxed, and any rule that changes the amount. Quotes follow this table automatically.' });
}
function setShipping() {
  const fuel = CFG.shipping.fuel || [];
  const ov = (CFG.packaging || {}).overrides || {};
  const unmapped = allParts().map((p) => p.part).filter((p) => !ov[p.toUpperCase()] && packOrder([{ part: p, qty: 1 }]).unknown.length);
  return card('FedEx', `<p class="lead">${SERVER.fedex ? 'The company FedEx account is connected. Every quote asks FedEx for its published rate for the boxes, rated as a home delivery, and charges that. The account rate (what we actually pay) is shown next to it for reference.' : 'Every quote is priced from its boxes with the FedEx 2026 published list rates (zones from Huntsville, dimensional weight, residential, delivery-area, demand, fuel and declared-value charges). Once the company FedEx account is connected, FedEx returns the same published rate directly.'}</p>
      <div class="row-btns"><button class="btn" data-action="set-fedex-check">Test the FedEx connection</button></div><div id="fedex-status"></div>
      ${SERVER.fedex ? '' : `<details class="breakdown"><summary>How to get the production FedEx keys (free, about 15 minutes)</summary><p class="small">The Rate API needs no FedEx certification. The only thing FedEx checks is that the account number and its billing address match the FedEx account.</p><ol class="small">
        <li>Have ready: the company's 9-digit FedEx account number and the exact billing address on that account (it is on any FedEx invoice). Whoever manages the company FedEx account can give both.</li>
        <li>Sign in at <a href="https://developer.fedex.com/api/en-us/get-started/shipper.html" target="_blank" rel="noopener">developer.fedex.com</a>. Use the organization the test keys came from (whoever created it is its administrator; only an administrator can add the account).</li>
        <li>On the <b>Add accounts</b> tile choose <b>Add shipping accounts</b>, then <b>+ Add Account</b>. Enter the account number, a nickname and the billing address, and accept the license agreement (or forward it to someone who can sign for the company).</li>
        <li>Go to <b>My Projects</b>, open the project with the Rates and Transit Times API, and open the <b>Production key</b> tab. Pick the account you just added. That moves the project to production.</li>
        <li>Copy the production API key and secret key straight away: FedEx shows the secret only once (it can be made again later).</li>
        <li>On Render, open the site's <b>Environment</b> page and set FEDEX_CLIENT_ID (API key), FEDEX_CLIENT_SECRET (secret key) and FEDEX_ACCOUNT_NUMBER. Delete FEDEX_ENV if it is there. Save; the site restarts by itself.</li>
        <li>Come back here and press <b>Test the FedEx connection</b>.</li></ol>
        <p class="small muted">Until then, quotes use the FedEx published list rates.</p></details>`}
      ${SERVER.fedex ? '' : `      <div class="sub-head">Fuel surcharge</div><p class="small muted">FedEx changes it every week (<a href="https://www.fedex.com/en-us/shipping/fuel-surcharge.html" target="_blank" rel="noopener">FedEx fuel surcharge page</a>). The site tries to read it automatically and has the weeks up to 6 December 2026 built in. Add newer weeks here if a quote says the fuel surcharge is missing.</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Week starting</th><th>Week ending</th><th>Ground %</th><th>Express %</th><th></th></tr></thead><tbody>
      ${fuel.map((r, i) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${(r[2] * 100).toFixed(2)}</td><td>${(r[3] * 100).toFixed(2)}</td><td><button class="btn link small danger" data-action="set-fuel-del" data-i="${i}">Remove</button></td></tr>`).join('')}
      <tr><td><input type="date" id="fu-a" aria-label="Week starting"></td><td><input type="date" id="fu-b" aria-label="Week ending"></td><td><input id="fu-g" inputmode="decimal" placeholder="28.75" aria-label="Ground percent"></td><td><input id="fu-e" inputmode="decimal" placeholder="30.00" aria-label="Express percent"></td><td><button class="btn small" data-action="set-fuel-add">Add</button></td></tr></tbody></table></div>`}`)
    + card('Packing for every product', `<p class="lead">How each price-list part ships, from the shipping packaging guide (box sizes and weights: ${Object.entries(packagingInfo().boxes).map(([b, d]) => `${esc(b)} ${d.dims.join(' × ')} cm, ${d.weight} kg`).join('; ')}). FedEx is priced from these boxes. ${esc(packagingInfo().mapped || '')}</p>
      <div class="grid tight"><div class="f c6"><label for="pk-find">Find a part</label><input id="pk-find" type="search" placeholder="For example CERTUS" data-action="pk-find"></div><div class="c6 end small muted">${Object.keys(ov).length ? `${Object.keys(ov).length} part${Object.keys(ov).length > 1 ? 's' : ''} changed from the guide.` : 'Nothing changed from the guide.'}</div></div>
      <div class="pack-list">${allParts().map((x) => x.part).map((p) => { const guide = guideGroupFor(p) || ''; const cur = ov[p.toUpperCase()] || guide; const one = packOrder([{ part: p, qty: 1 }]); return `<div class="pack-row" data-part="${esc(p)}"><label class="mono" for="ov_${esc(p)}">${esc(p)}${ov[p.toUpperCase()] ? ' <span class="pill info">changed</span>' : ''}</label><select id="ov_${esc(p)}" data-ovr="${esc(p)}" data-guide="${esc(guide)}">${packOptions(cur).replace('<option value="">Choose</option>', guide ? '' : '<option value="">Not set</option>')}</select><span class="small muted">${one.boxes.length ? 'One unit: ' + one.boxes.map((b) => `${b.count} × ${esc(b.box)}`).join(', ') : cur === 'none' ? 'Nothing ships' : ''}</span></div>`; }).join('')}</div>
      <div class="row-btns"><span class="grow"></span><button class="btn primary" data-action="set-pack-save">Save packing</button></div>`);
}
function setCompany() {
  const c = CFG.company; const r = CFG.rates;
  return card('Second contact on every quote', `<p class="lead">Optional. Shown under the account owner in the Contacts section. Leave it empty to show only the account owner.</p><div class="grid">
      <div class="f c4"><label for="sc-n">Name</label><input id="sc-n" value="${esc(c.secondContact.name)}"></div><div class="f c4"><label for="sc-t">Job title</label><input id="sc-t" value="${esc(c.secondContact.title)}"></div><div class="f c4"><label for="sc-e">Email</label><input id="sc-e" type="email" value="${esc(c.secondContact.email)}"></div></div>`)
    + card('Unique Entity ID (SAM.gov)', `<p class="lead">The bid template says to add it only after confirming it on SAM.gov. Leave it empty until then.</p><div class="grid"><div class="f c6"><label for="uei">UEI</label><input id="uei" class="mono" value="${esc(c.uei)}" maxlength="12"></div></div>`)
    + card('Rates', `<div class="grid">
      <div class="f c4"><label for="r-com">Cost of money, yearly rate (%)</label><input id="r-com" inputmode="decimal" value="${r.costOfMoneyRate != null ? esc(+(r.costOfMoneyRate * 100).toFixed(4)) : ''}" placeholder="Not set by Finance yet"><span class="hint">Charged when payment terms are longer than Net 45</span></div>
      <div class="f c4"><label for="r-d1">Regular duty (%)</label><input id="r-d1" inputmode="decimal" value="${esc(+(r.dutyRegular * 100).toFixed(4))}"><span class="hint">HTS 9014.80.40.00</span></div>
      <div class="f c4"><label for="r-d2">Section 301 tariff (%)</label><input id="r-d2" inputmode="decimal" value="${esc(+(r.duty301 * 100).toFixed(4))}"></div></div>`)
    + '<div class="row-btns"><span class="grow"></span><button class="btn primary" data-action="set-company-save">Save</button></div>';
}
function setBackup() {
  return card('Backup', `<p class="lead">Download every shared setting (account owners, tax setup, packing, saved customers) as one file.</p><div class="row-btns"><button class="btn" data-action="set-backup">${ICON.download} Download settings</button><label class="btn">${ICON.upload} Restore from a file<input type="file" accept=".json,application/json" hidden data-action="set-restore"></label></div><p class="small muted">${SERVER.settings === 'github' ? 'Settings are kept in the GitHub repository, so they survive restarts of the host.' : 'This copy of the site keeps settings on its own disk. On a free host that disk is wiped when the site restarts, so download the settings after changing them, and restore them here if they disappear.'}</p>`)
    + card('Your quotes', `<p class="lead">Quotes are saved on the site, so they show in any browser or computer. You can also download a copy of the quotes this browser has.</p><div class="row-btns"><button class="btn" data-action="set-quotes-backup">${ICON.download} Download my quotes</button><label class="btn">${ICON.upload} Restore quotes from a file<input type="file" accept=".json,application/json" hidden data-action="set-quotes-restore"></label></div><p class="small muted">Restoring adds the quotes in the file; quotes already here are kept. Attached customer documents are not in the file.</p>`);
}
async function restoreSettings(file) {
  let data; try { data = JSON.parse(await file.text()); } catch { return toast('That file is not a settings backup.'); }
  const sections = ['owners', 'company', 'tax', 'shipping', 'packaging', 'rates', 'customers', 'catalog'].filter((k) => data && data[k] !== undefined);
  if (!sections.length) return toast('That file is not a settings backup.');
  for (const k of sections) if (!(await saveShared(k, { value: data[k] }))) return;
  toast(`Settings restored (${sections.length} sections).`); renderSettings('backup');
}
async function restoreQuotes(file) {
  let list; try { list = JSON.parse(await file.text()); } catch { return toast('That file is not a quotes backup.'); }
  if (!Array.isArray(list)) list = Object.values(list || {});
  const ok = list.filter((q) => q && q.id && Array.isArray(q.lines) && !store.getQuote(q.id));
  if (!ok.length) return toast('No new quotes in that file: they are all here already.');
  ok.forEach((q) => store.saveQuote(q));
  toast(`${ok.length} quote${ok.length > 1 ? 's' : ''} restored.`);
}
function collectOwners() {
  const os = clone(CFG.owners || []);
  document.querySelectorAll('[data-owner]').forEach((el) => {
    const o = os[Number(el.dataset.owner)]; const k = el.dataset.k;
    if (k === 'active') o.active = el.checked; else o[k] = el.value.trim();
  });
  os.forEach((o) => { delete o.isDefault; o.title = o.title || o.role || ''; delete o.role; if (!o.id) o.id = (o.name || 'person').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.random().toString(36).slice(2, 6); });
  return os.filter((o) => o.name);
}
async function settingsAction(a, b) {
  const pctIn = (id) => { const v = ($('#' + id) || {}).value; return v === '' || v == null ? null : Number(String(v).replace('%', '')) / 100; };
  switch (a) {
    case 'set-me': store.setPrefs({ ownerId: b.dataset.id }); renderSettings('owners'); toast('Remembered on this computer.'); break;
    case 'set-owner-add': CFG.owners = [...collectOwners(), { id: '', name: 'New person', title: '', email: '', phone: '', active: true }]; renderSettings('owners'); document.getElementById(`on${CFG.owners.length - 1}`)?.select(); break;
    case 'set-owners-save': if (await saveShared('owners', { value: collectOwners() })) { toast('Account owners saved.'); renderSettings('owners'); } break;
    case 'set-tax-save': {
      const v = { ...CFG.tax, confirmedBy: $('#tax-by').value.trim(), confirmedOn: $('#tax-on').value };
      if (await saveShared('tax', { value: v })) { toast('Sales tax setup saved.'); renderSettings('tax'); }
      break;
    }
    case 'set-fuel-add': {
      const r = [$('#fu-a').value, $('#fu-b').value, pctIn('fu-g'), pctIn('fu-e')];
      if (!r[0] || !r[1] || !(r[2] > 0) || !(r[3] > 0)) return toast('Enter both dates and both percentages.');
      if (await saveShared('shipping', { value: { ...CFG.shipping, fuel: [...(CFG.shipping.fuel || []), r].sort((x, y) => x[0].localeCompare(y[0])) } })) renderSettings('shipping');
      break;
    }
    case 'set-fuel-del': { const f = [...(CFG.shipping.fuel || [])]; f.splice(Number(b.dataset.i), 1); if (await saveShared('shipping', { value: { ...CFG.shipping, fuel: f } })) renderSettings('shipping'); break; }
    case 'set-fedex-check': {
      const el = $('#fedex-status'); el.innerHTML = '<div class="loading-line"><span class="spinner sm"></span> Asking FedEx…</div>';
      try { const r = await fetch('api/fedex/check').then((x) => x.json()); el.innerHTML = note(r.ok ? 'ok' : r.state === 'no-keys' || r.state === 'sandbox-keys' || r.state === 'sandbox' ? 'info' : 'warn', esc(r.message)); } catch (e) { el.innerHTML = note('bad', 'The site server did not answer.'); }
      break;
    }
    case 'set-pack-save': {
      const overrides = { ...((CFG.packaging || {}).overrides || {}) };
      document.querySelectorAll('[data-ovr]').forEach((s) => { const k = s.dataset.ovr.toUpperCase(); if (s.value && s.value !== s.dataset.guide) overrides[k] = s.value; else delete overrides[k]; });
      if (await saveShared('packaging', { value: { ...(CFG.packaging || {}), overrides } })) { toast('Packing saved.'); renderSettings('shipping'); }
      break;
    }
    case 'set-company-save': {
      const company = { ...CFG.company, secondContact: { name: $('#sc-n').value.trim(), title: $('#sc-t').value.trim(), email: $('#sc-e').value.trim() }, uei: $('#uei').value.trim().toUpperCase() };
      const rates = { ...CFG.rates, costOfMoneyRate: pctIn('r-com'), dutyRegular: pctIn('r-d1') ?? CFG.rates.dutyRegular, duty301: pctIn('r-d2') ?? CFG.rates.duty301 };
      if (await saveShared('company', { value: company }) && await saveShared('rates', { value: rates })) { toast('Saved.'); renderSettings('company'); }
      break;
    }
    case 'set-backup': download(new TextEncoder().encode(JSON.stringify(SHARED, null, 2)), `quote-desk-settings-${todayISO()}.json`, 'application/json'); break;
    case 'set-quotes-backup': download(new TextEncoder().encode(JSON.stringify(store.listQuotes(), null, 2)), `my-quotes-${todayISO()}.json`, 'application/json'); break;
  }
}

// ------------------------------------------------------------------ icons
const svg = (d, w = 18) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 13),
  upload: svg('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>', 24),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/>', 24),
  check: svg('<path d="M5 12l5 5 9-10"/>', 14),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 16),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 16),
  left: svg('<path d="M15 18l-6-6 6-6"/>', 16),
  right: svg('<path d="M9 6l6 6-6 6"/>', 16),
  download: svg('<path d="M12 4v12M7 11l5 5 5-5"/><path d="M5 20h14"/>', 16),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>', 16),
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 16),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>', 16),
  file: svg('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5z"/><path d="M14 3v5h5"/>', 16),
  ok: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>', 18),
  warn: svg('<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/>', 18),
  bad: svg('<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>', 18),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', 18),
  shield: svg('<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>', 22),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>', 22),
  tree: svg('<path d="M4 4h6v4H4zM14 10h6v4h-6zM14 17h6v4h-6z"/><path d="M7 8v11h7M7 12h7"/>', 16),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 14),
};

boot();
