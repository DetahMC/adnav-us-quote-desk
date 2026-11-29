// Small, dependency-free server: serves the web app and adds two optional
// features the browser cannot do alone.
//   POST /api/pdf          Word quote -> PDF (needs LibreOffice installed; the Docker image has it)
//   POST /api/fedex/rate   FedEx account rates (needs FEDEX_* environment variables)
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
import { fedexRates, fedexConfigured } from './fedex.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const PORT = Number(process.env.PORT || 8080);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json' };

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
  if (!authorized(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="US Quote Desk", charset="UTF-8"', 'Content-Type': 'text/plain' }); return res.end('Sign in with the team password.'); }
  try {
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, pdf: !!SOFFICE, fedex: fedexConfigured() });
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
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') return json(res, 404, { error: 'not found' });
    console.error(e);
    json(res, 500, { ok: false, error: String(e.message || e) });
  }
});
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }

server.listen(PORT, () => console.log(`US Quote Desk on http://localhost:${PORT}  (password: ${PASSWORD ? 'on' : 'OFF'}, PDF: ${SOFFICE ? 'on' : 'off'}, FedEx: ${fedexConfigured() ? 'on' : 'off'})`));
