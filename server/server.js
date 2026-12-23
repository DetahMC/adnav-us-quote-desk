// Small, dependency-free server: serves the web app and adds two optional
// features the browser cannot do alone.
//   POST /api/pdf          Word quote -> PDF (needs LibreOffice installed; the Docker image has it)
//   POST /api/fedex/rate   FedEx account rates (needs FEDEX_* environment variables)
//   POST /api/quick-tax    Prices tab: sales tax for a ZIP (and optional street); GET /api/zip names the town
// The web app works without this server (any static host); these features
// then fall back to print-to-PDF and the freight request email.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fedexRates, fedexConfigured, fedexLive, fedexEnv, fedexCheck } from './fedex.js';
import { taxRate } from './tax.js';
import { quickTax, zipPlace } from './quick-tax.js';
import { suggestAddress, placeDetails, stateOfIp } from './address.js';
import { freightQuote } from './freight.js';
import { loadConfig, saveSection, backend, storageStatus } from './config-store.js';
import { getTradeShows, changeTradeShows } from './tradeshows.js';
import { listQuotes, saveQuote, deleteQuote, listFiles, getFile, saveFile, deleteFile, quotesStatus, flush as flushQuotes, MAX_FILE } from './quotes-store.js';

const SECTIONS = new Set(['owners', 'company', 'tax', 'shipping', 'packaging', 'rates', 'customers', 'catalog']);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const readJson = async (req, limit = 2e6) => {
  const raw = (await body(req, limit)).toString('utf8') || '{}';
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error('The request was not valid JSON.'), { status: 400 }); }
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const PORT = Number(process.env.PORT || 8080);
// Which build is running: the Git commit on Render, else when this server started.
const BUILD = (process.env.RENDER_GIT_COMMIT || process.env.SOURCE_VERSION || '').slice(0, 7) || `local-${Date.now()}`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };

const SOFFICE = process.env.SOFFICE_PATH || ['/usr/bin/soffice', '/usr/local/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice', 'C:\\Program Files\\LibreOffice\\program\\soffice.exe'].find((p) => fs.existsSync(p));

function body(req, limit = 30e6) {
  return new Promise((res, rej) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > limit) { rej(new Error('too large')); req.destroy(); } else chunks.push(c); }); req.on('end', () => res(Buffer.concat(chunks))); req.on('error', rej); });
}
let pdfQueue = Promise.resolve();
function toPdf(docx) {
  // LibreOffice runs one conversion at a time per profile; queue requests.
  const job = pdfQueue.then(async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qd-'));
    try {
      const inFile = path.join(dir, 'quote.docx');
      await fsp.writeFile(inFile, docx);
      await new Promise((res, rej) => execFile(SOFFICE, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, inFile], { timeout: 120000 }, (err) => (err ? rej(err) : res())));
      return await fsp.readFile(path.join(dir, 'quote.pdf'));
    } finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
  pdfQueue = job.catch(() => {});
  return job;
}

// Optional team password (set SITE_PASSWORD on the host). The site holds the
// price list and the bank letter, so a public deployment should always set it.
// The browser asks once for a user name (anything) and the password.
const PASSWORD = process.env.SITE_PASSWORD || '';
function authorized(req) {
  if (!PASSWORD) return true;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
  if (!m) return false;
  const pass = Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':');
  const a = Buffer.from(pass); const b = Buffer.from(PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
  // Internal tool: keep it out of search engines.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
  if (!authorized(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="US Quote Desk", charset="UTF-8"', 'Content-Type': 'text/plain' }); return res.end('Sign in with the team password.'); }
  try {
    // The page asks this when it comes back into view: a new deploy reloads open pages (see web/app.js).
    if (url.pathname === '/api/version') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ version: BUILD })); }
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, pdf: !!SOFFICE, fedex: fedexLive(), fedexMode: fedexLive() ? 'production' : fedexConfigured() ? 'not-live' : 'none', tax: true, freight: true, settings: backend(), storage: storageStatus(), quotes: true, adminPassword: !!ADMIN_PASSWORD, version: (process.env.RENDER_GIT_COMMIT || process.env.SOURCE_VERSION || '').slice(0, 7) });
    if (url.pathname === '/api/address') {
      // The salesperson's own state (from their internet address) puts nearby places first, like a maps search box.
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
      const near = await stateOfIp(ip);
      return json(res, 200, { ...(await suggestAddress({ q: url.searchParams.get('q'), city: url.searchParams.get('city'), state: url.searchParams.get('state'), zip: url.searchParams.get('zip'), near, session: url.searchParams.get('session') })), near });
    }
    if (url.pathname === '/api/address/place') return json(res, 200, await placeDetails(url.searchParams.get('id'), url.searchParams.get('session')));
    if (url.pathname === '/api/tax' && req.method === 'POST') {
      const a = await readJson(req, 1e4);
      // Only the delivery address is used; nothing else from the quote is sent anywhere.
      return json(res, 200, await taxRate({ street: a.street, city: a.city, state: a.state, zip: a.zip }, { date: a.date }));
    }
    // Prices tab (3 Dec 2026): a ZIP (and an optional street) only.
    if (url.pathname === '/api/quick-tax' && req.method === 'POST') { const a = await readJson(req, 1e4); return json(res, 200, await quickTax({ zip: a.zip, street: a.street })); }
    if (url.pathname === '/api/zip') return json(res, 200, await zipPlace(url.searchParams.get('zip')));
    if (url.pathname === '/api/fedex/check') return json(res, 200, await fedexCheck());
    if (url.pathname === '/api/freight' && req.method === 'POST') return json(res, 200, await freightQuote(await readJson(req, 1e5)));
    const test = req.headers['x-quote-desk-test'] === '1'; // automated checks: a throwaway copy of the settings
    if (url.pathname === '/api/tradeshows' && req.method === 'GET') return json(res, 200, await getTradeShows(test));
    if (url.pathname === '/api/tradeshows' && req.method === 'POST') {
      try { return json(res, 200, await changeTradeShows(await readJson(req, 1e6), test)); } catch (e) { return json(res, 400, { ok: false, error: e.message, storage: storageStatus() }); }
    }
    // Saved quotes, for every browser and computer (server/quotes-store.js).
    if (url.pathname === '/api/quotes' && req.method === 'GET') return json(res, 200, { ok: true, quotes: await listQuotes(test), storage: quotesStatus() });
    const qm = /^\/api\/quotes\/([A-Za-z0-9_-]+)(?:\/files(?:\/([^/]+))?)?$/.exec(url.pathname);
    if (qm) {
      const [, id, slotRaw] = qm; const isFiles = url.pathname.includes('/files'); const slot = slotRaw ? decodeURIComponent(slotRaw) : '';
      if (!isFiles && req.method === 'PUT') { const q = await readJson(req, 5e6); if (q.id !== id) return json(res, 400, { ok: false, error: 'Quote id does not match' }); return json(res, 200, { ok: true, quote: await saveQuote(q, test) }); }
      if (!isFiles && req.method === 'DELETE') return json(res, 200, { ok: true, quote: await deleteQuote(id, test) });
      if (isFiles && !slot && req.method === 'GET') return json(res, 200, { ok: true, files: await listFiles(id, test) });
      if (slot && req.method === 'GET') { const f = await getFile(id, slot, test); return json(res, f ? 200 : 404, f ? { ok: true, file: f } : { ok: false, error: 'not found' }); }
      if (slot && req.method === 'PUT') return json(res, 200, { ok: await saveFile(id, slot, await readJson(req, MAX_FILE * 1.5), test) });
      if (slot && req.method === 'DELETE') return json(res, 200, { ok: await deleteFile(id, slot, test) });
      return json(res, 405, { ok: false, error: 'not allowed' });
    }
    if (url.pathname === '/api/config' && req.method === 'GET') return json(res, 200, { ok: true, backend: backend(), data: await loadConfig(false, test) });
    // A salesperson fills in their own missing title, email or phone from the Customer step (no admin password).
    const om = /^\/api\/owner\/([A-Za-z0-9_-]+)\/contact$/.exec(url.pathname);
    if (om && req.method === 'PUT') {
      const { title, email, phone, role, base } = await readJson(req, 1e5);
      const clean = (v) => String(v || '').trim().slice(0, 120);
      let found = false;
      // Until an admin saves the owner list, it comes from the site's starting settings, which the browser sends as base.
      const data = await saveSection('owners', (cur) => ((cur && cur.length ? cur : Array.isArray(base) ? base.slice(0, 50) : [])).map((o) => {
        if (o.id !== om[1]) return o;
        found = true;
        const upd = { ...o };
        for (const [k, v] of Object.entries({ title, email, phone, role })) if (clean(v) && !o[k]) upd[k] = clean(v); // fills blanks only; admins change existing details
        return upd;
      }), 'account owner', '', test);
      return json(res, found ? 200 : 404, found ? { ok: true, backend: backend(), data } : { ok: false, error: 'Unknown account owner' });
    }
    // A salesperson adds themselves (or a colleague) to the "Quote from" list from the Customer step.
    if (url.pathname === '/api/owner' && req.method === 'POST') {
      const { name, role, title, email, phone, base } = await readJson(req, 1e5);
      const clean = (v) => String(v || '').trim().slice(0, 120);
      if (!clean(name)) return json(res, 400, { ok: false, error: 'Enter the name' });
      let id = '';
      const data = await saveSection('owners', (cur) => {
        const list = (cur && cur.length ? cur : Array.isArray(base) ? base.slice(0, 50) : []).slice(0, 200);
        const same = list.find((o) => o.name.trim().toLowerCase() === clean(name).toLowerCase());
        if (same) { id = same.id; return list.map((o) => (o === same ? { ...o, active: true, title: o.title || o.role || clean(title) || clean(role), email: o.email || clean(email), phone: o.phone || clean(phone) } : o)); }
        id = clean(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + crypto.randomBytes(2).toString('hex');
        return [...list, { id, name: clean(name), title: clean(title) || clean(role), email: clean(email), phone: clean(phone), active: true }];
      }, 'account owner', '', test);
      return json(res, 200, { ok: true, id, backend: backend(), data });
    }
    const cm = /^\/api\/config\/([a-z]+)$/.exec(url.pathname);
    if (cm && req.method === 'PUT') {
      if (!SECTIONS.has(cm[1])) return json(res, 404, { ok: false, error: 'Unknown settings section' });
      const isCustomers = cm[1] === 'customers' || cm[1] === 'catalog'; // salespeople save customer details as they quote
      if (ADMIN_PASSWORD && !isCustomers && req.headers['x-admin-password'] !== ADMIN_PASSWORD) return json(res, 403, { ok: false, error: 'The admin password is needed to change settings.' });
      const { value, merge, by, restoredAt } = await readJson(req);
      // restoredAt: a browser putting back its copy after the free host restarted keeps the original save time.
      const at = typeof restoredAt === 'string' && !Number.isNaN(Date.parse(restoredAt)) && Date.parse(restoredAt) <= Date.now() ? new Date(restoredAt).toISOString() : '';
      // merge: add or update keys without replacing the section, so two people saving customers at once do not overwrite each other.
      const data = await saveSection(cm[1], merge ? (cur) => ({ ...(cur || {}), ...merge }) : value, String(by || '').slice(0, 80) || 'someone', at, test);
      return json(res, 200, { ok: true, backend: backend(), data });
    }
    if (url.pathname === '/api/pdf' && req.method === 'POST') {
      if (!SOFFICE) return json(res, 501, { error: 'LibreOffice is not installed on the server' });
      const pdf = await toPdf(await body(req));
      res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end(pdf);
    }
    if (url.pathname === '/api/fedex/rate' && req.method === 'POST') {
      if (!fedexConfigured()) return json(res, 501, { ok: false, error: 'FedEx is not configured' });
      const input = JSON.parse((await body(req, 1e5)).toString('utf8'));
      return json(res, 200, await fedexRates(input));
    }
    // Static files
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(ROOT)) return json(res, 403, { error: 'forbidden' });
    const data = await fsp.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache, must-revalidate' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') return json(res, 404, { error: 'not found' });
    console.error(e);
    json(res, e.status || 500, { ok: false, error: String(e.message || e) });
  }
});
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }

// Render stops the server when the free plan idles: write any quote still waiting first.
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { flushQuotes().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });

server.listen(PORT, () => console.log(`US Quote Desk on http://localhost:${PORT}  (password: ${PASSWORD ? 'on' : 'OFF'}, PDF: ${SOFFICE ? 'on' : 'off'}, FedEx: ${fedexConfigured() ? 'on' : 'off'})`));
