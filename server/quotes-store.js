// Saved quotes for the whole team (Sean, 7 Dec 2026). Until now each quote lived only in the browser it was
// made in, so a salesperson with two browser profiles, a private window or a second computer saw two different
// "Your quotes" lists. Every quote and its attached files are now kept in the private data repository, next to
// the shared settings, and every browser lists the same quotes.
//
// Layout in the data repository:
//   quotes/<id>.json                    the quote (or a tombstone { id, deleted: true, updatedAt } once deleted)
//   quote-files/<id>/<slot>.json        one attached file: { slot, name, mime, b64 } (slot in base64url)
// Without GITHUB_TOKEN the same layout is kept in a local folder. Automated checks (X-Quote-Desk-Test: 1) get
// a throwaway copy in memory, so a test run against the live site never adds or changes a real quote.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const gh = () => (process.env.GITHUB_TOKEN ? { token: process.env.GITHUB_TOKEN.trim(), repo: process.env.GITHUB_DATA_REPO || 'DetahMC/adnav-quote-desk-data', branch: process.env.GITHUB_DATA_BRANCH || '' } : null);
const LOCAL_DIR = process.env.QUOTES_DIR || path.join(os.tmpdir(), 'quote-desk-data');
export const MAX_FILE = 20e6; // bytes of one attached file

export const validId = (id) => /^q_[A-Za-z0-9_-]{3,40}$/.test(String(id || ''));
const slotName = (slot) => Buffer.from(String(slot), 'utf8').toString('base64url');
const slotOf = (name) => Buffer.from(name, 'base64url').toString('utf8');
const quotePath = (id) => `quotes/${id}.json`;
const filePath = (id, slot) => `quote-files/${id}/${slotName(slot)}.json`;

function blank() { return { quotes: new Map(), files: new Map(), loaded: null }; } // quotes: id -> {data, sha}; files: id -> Map(slot -> {sha, path, data?})
let real = blank();
let sandbox = null;
let lastError = '';
let queue = Promise.resolve();
const timers = new Map(); // path -> timeout (a quote saved many times in a row is written once)

async function ghFetch(method, url, body, accept = 'application/vnd.github+json') {
  const g = gh();
  const r = await fetch(`${API}/repos/${g.repo}${url}`, { method, headers: { Authorization: `Bearer ${g.token}`, Accept: accept, 'User-Agent': 'quote-desk', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
}

/** Everything in the data repository's quotes folders, read once when the server starts. */
async function loadGithub(s) {
  const repo = await ghFetch('GET', '');
  if (!repo.ok) throw new Error(`GitHub read failed (${repo.status} ${repo.body?.message || ''})`);
  const branch = gh().branch || repo.body.default_branch || 'main';
  const tree = await ghFetch('GET', `/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  if (tree.status === 404 || tree.status === 409) return; // empty repository: nothing saved yet
  if (!tree.ok) throw new Error(`GitHub read failed (${tree.status} ${tree.body?.message || ''})`);
  const items = (tree.body.tree || []).filter((t) => t.type === 'blob');
  const qs = items.filter((t) => /^quotes\/[^/]+\.json$/.test(t.path));
  for (const t of items) {
    const m = /^quote-files\/([^/]+)\/([^/]+)\.json$/.exec(t.path);
    if (!m) continue;
    if (!s.files.has(m[1])) s.files.set(m[1], new Map());
    s.files.get(m[1]).set(slotOf(m[2]), { sha: t.sha, path: t.path });
  }
  let i = 0;
  const worker = async () => {
    while (i < qs.length) {
      const t = qs[i++];
      const b = await ghFetch('GET', `/git/blobs/${t.sha}`);
      if (!b.ok) throw new Error(`GitHub read failed (${b.status} ${b.body?.message || ''})`);
      try { const data = JSON.parse(Buffer.from(b.body.content, 'base64').toString('utf8')); if (validId(data.id)) s.quotes.set(data.id, { data, sha: t.sha }); } catch { /* skip a damaged file */ }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}
async function loadLocal(s) {
  try {
    for (const f of await fs.readdir(path.join(LOCAL_DIR, 'quotes'))) {
      try { const data = JSON.parse(await fs.readFile(path.join(LOCAL_DIR, 'quotes', f), 'utf8')); if (validId(data.id)) s.quotes.set(data.id, { data }); } catch { /* skip */ }
    }
    for (const id of await fs.readdir(path.join(LOCAL_DIR, 'quote-files'))) {
      const m = new Map();
      for (const f of await fs.readdir(path.join(LOCAL_DIR, 'quote-files', id))) m.set(slotOf(f.replace(/\.json$/, '')), { path: `quote-files/${id}/${f}` });
      s.files.set(id, m);
    }
  } catch { /* nothing saved yet */ }
}
async function store(test) {
  if (test) { if (!sandbox) { const r = await store(false).catch(() => blank()); sandbox = { quotes: new Map([...r.quotes].map(([k, v]) => [k, { data: v.data }])), files: new Map([...r.files].map(([k, v]) => [k, new Map([...v].map(([s, f]) => [s, { ...f }]))])), loaded: Promise.resolve(), test: true }; } return sandbox; }
  if (!real.loaded) {
    const s = real;
    s.loaded = (gh() ? loadGithub(s) : loadLocal(s)).then(() => { lastError = ''; }, (e) => { lastError = e.message; console.error('Quotes:', e.message); real = blank(); throw e; });
  }
  await real.loaded;
  return real;
}

/** Write (or delete, when text is null) one file of the data repository, one write at a time. */
function write(s, p, text, message, done) {
  if (s.test) return Promise.resolve();
  const job = queue.then(async () => {
    if (!gh()) {
      const f = path.join(LOCAL_DIR, p);
      if (text == null) await fs.rm(f, { force: true });
      else { await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, text); }
      return;
    }
    const g = gh();
    const shaOf = () => done.sha;
    const send = () => (text == null
      ? ghFetch('DELETE', `/contents/${p}`, { message, sha: shaOf(), ...(g.branch ? { branch: g.branch } : {}) })
      : ghFetch('PUT', `/contents/${p}`, { message, content: Buffer.from(text).toString('base64'), ...(shaOf() ? { sha: shaOf() } : {}), ...(g.branch ? { branch: g.branch } : {}) }));
    if (text == null && !shaOf()) return;
    let r = await send();
    if (r.status === 409 || r.status === 422 || (r.status === 404 && text == null)) { // our copy of the file's version is out of date: read it and try once more
      const cur = await ghFetch('GET', `/contents/${p}${g.branch ? `?ref=${encodeURIComponent(g.branch)}` : ''}`);
      done.sha = cur.ok ? cur.body.sha : undefined;
      if (text == null && !done.sha) return;
      r = await send();
    }
    if (!r.ok) { lastError = `Could not save to GitHub (${r.status} ${r.body?.message || ''})`.trim(); throw new Error(lastError); }
    lastError = '';
    done.sha = text == null ? undefined : r.body.content?.sha;
  });
  queue = job.catch((e) => console.error('Quotes:', e.message));
  return job;
}
/** Quotes are saved on every change; wait a few seconds so a burst of changes is one commit. */
function writeSoon(s, p, getText, message, entry, delay = 4000) {
  if (s.test) return;
  clearTimeout(timers.get(p)?.t);
  const run = () => { timers.delete(p); return write(s, p, getText(), message, entry).catch(() => {}); };
  timers.set(p, { t: setTimeout(run, delay), run });
}

export function quotesStatus() { return { backend: gh() ? 'github' : 'file', ...(lastError ? { error: lastError } : {}) }; }

export async function listQuotes(test = false) {
  const s = await store(test);
  return [...s.quotes.values()].map((e) => e.data);
}

const newer = (a, b) => String(a.updatedAt || '') >= String(b.updatedAt || '');

/** Keep the newer copy. Returns the copy the server now has. */
export async function saveQuote(q, test = false) {
  if (!q || !validId(q.id)) throw Object.assign(new Error('Not a quote'), { status: 400 });
  const s = await store(test);
  const cur = s.quotes.get(q.id);
  if (cur && !newer(q, cur.data)) return cur.data;
  if (cur && cur.data.deleted && !q.deleted) return cur.data; // deleted by someone: stays deleted
  const entry = cur || {};
  entry.data = q;
  s.quotes.set(q.id, entry);
  const who = (q.accountManager && q.accountManager.name) || 'someone';
  writeSoon(s, quotePath(q.id), () => JSON.stringify(entry.data, null, 1) + '\n', `${who}: ${q.deleted ? 'delete' : 'save'} ${q.customer || 'quote'} ${q.sfQuote || q.deskRef || q.id}`.slice(0, 120), entry);
  return q;
}

export async function deleteQuote(id, test = false) {
  if (!validId(id)) throw Object.assign(new Error('Not a quote'), { status: 400 });
  const s = await store(test);
  const cur = s.quotes.get(id);
  const tomb = { id, deleted: true, updatedAt: new Date().toISOString(), customer: cur?.data?.customer || '', sfQuote: cur?.data?.sfQuote || '' };
  await saveQuote(tomb, test);
  for (const slot of [...(s.files.get(id) || new Map()).keys()]) await deleteFile(id, slot, test);
  return tomb;
}

export async function listFiles(id, test = false) {
  const s = await store(test);
  return [...(s.files.get(id) || new Map()).keys()];
}
export async function getFile(id, slot, test = false) {
  const s = await store(test);
  const f = s.files.get(id)?.get(slot);
  if (!f) return null;
  if (f.data) return f.data;
  if (!gh()) { try { return JSON.parse(await fs.readFile(path.join(LOCAL_DIR, f.path), 'utf8')); } catch { return null; } }
  if (!f.sha) return null;
  const b = await ghFetch('GET', `/git/blobs/${f.sha}`);
  if (!b.ok) throw new Error(`GitHub read failed (${b.status} ${b.body?.message || ''})`);
  return JSON.parse(Buffer.from(b.body.content, 'base64').toString('utf8'));
}
export async function saveFile(id, slot, file, test = false) {
  if (!validId(id) || !slot || String(slot).length > 200) throw Object.assign(new Error('Not a quote file'), { status: 400 });
  const s = await store(test);
  const rec = { slot: String(slot), name: String(file.name || 'file').slice(0, 200), mime: String(file.mime || 'application/octet-stream').slice(0, 120), b64: String(file.b64 || '') };
  if (rec.b64.length > MAX_FILE * 1.4) throw Object.assign(new Error('File too large'), { status: 413 });
  if (!s.files.has(id)) s.files.set(id, new Map());
  const entry = s.files.get(id).get(rec.slot) || { path: filePath(id, rec.slot) };
  if (s.test) entry.data = rec; // the throwaway copy keeps files in memory
  s.files.get(id).set(rec.slot, entry);
  await write(s, entry.path, JSON.stringify(rec), `file for ${id}: ${rec.name}`.slice(0, 120), entry);
  return true;
}
export async function deleteFile(id, slot, test = false) {
  const s = await store(test);
  const m = s.files.get(id); const entry = m && m.get(slot);
  if (!entry) return false;
  m.delete(slot);
  await write(s, entry.path, null, `remove file from ${id}`, entry);
  return true;
}
/** Tests: forget everything loaded, as if the server had restarted. */
export function _reset() { real = blank(); sandbox = null; for (const x of timers.values()) clearTimeout(x.t); timers.clear(); }
/** Tests and shutdown: write every pending quote now. */
export async function flush() { const runs = [...timers.values()]; for (const x of runs) { clearTimeout(x.t); x.run(); } await queue; }
