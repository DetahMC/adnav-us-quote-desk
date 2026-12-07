// Autosave. Every change is saved at once in this browser (localStorage for quotes, IndexedDB for uploaded
// files), so a refresh or a closed tab never loses work. Since 7 Dec 2026 each quote and its files are also
// sent to the site (server/quotes-store.js), and the list is merged with what the site has, so every browser,
// profile, private window and computer shows the same quotes. A browser that cannot reach the site keeps
// working on its own copy and sends it the next time it can.
const KEY = 'qd.quotes.v1';
const PREF = 'qd.prefs.v1';
let online = false; // the page sets this once it knows the site's server answers
export function useServer(on) { online = !!on; }

function readAll() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function writeAll(all) { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; } }

export function listQuotes() {
  return Object.values(readAll()).filter((q) => q && !q.deleted).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
export function getQuote(id) { const q = readAll()[id]; return q && !q.deleted ? q : null; }
export function saveQuote(q) {
  const all = readAll(); q.updatedAt = new Date().toISOString(); all[q.id] = q; const ok = writeAll(all);
  pushSoon(q.id);
  return ok;
}
export function deleteQuote(id) {
  const all = readAll(); delete all[id]; writeAll(all); delFiles(id);
  if (online) fetch(`api/quotes/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}

// ---- the site's copy
const pending = new Map();
function pushSoon(id) {
  if (!online) return;
  clearTimeout(pending.get(id));
  pending.set(id, setTimeout(() => { pending.delete(id); pushQuote(id); }, 1200));
}
async function pushQuote(id) {
  const q = readAll()[id]; if (!q) return false;
  try { const r = await fetch(`api/quotes/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q), keepalive: JSON.stringify(q).length < 60000 }); return r.ok; } catch { return false; }
}
/** Send anything still waiting (the page is being hidden or reloaded). */
export function flushPushes() { for (const [id, t] of pending) { clearTimeout(t); pending.delete(id); pushQuote(id); } }

/**
 * Merge this browser's quotes with the site's: the newer copy of each quote wins, quotes only here are sent
 * (with their files), quotes only on the site are added here, and a quote deleted anywhere is removed here.
 * Returns true when this browser's list changed.
 */
let syncOk = false;
export const lastSyncOk = () => syncOk;
export async function syncQuotes() {
  syncOk = false;
  if (!online) return false;
  let remote;
  try { const r = await fetch('api/quotes', { cache: 'no-store' }); const j = await r.json(); if (!r.ok || !j.ok) return false; remote = j.quotes || []; } catch { return false; }
  syncOk = true;
  const all = readAll(); let changed = false; const send = [];
  const seen = new Set();
  for (const s of remote) {
    if (!s || !s.id) continue; seen.add(s.id);
    const l = all[s.id];
    if (s.deleted) { if (l && !l.deleted && String(l.updatedAt || '') <= String(s.updatedAt || '')) { delete all[s.id]; changed = true; delFiles(s.id); } continue; }
    if (!l || String(s.updatedAt || '') > String(l.updatedAt || '')) { all[s.id] = s; changed = true; } else if (String(l.updatedAt || '') > String(s.updatedAt || '')) send.push([s.id, false]);
  }
  for (const id of Object.keys(all)) if (!seen.has(id) && all[id] && !all[id].deleted) send.push([id, true]);
  if (changed) writeAll(all);
  for (const [id, isNew] of send) { if (await pushQuote(id) && isNew) await pushFiles(id); }
  return changed;
}
async function pushFiles(id) { const f = await localFiles(id); for (const [slot, file] of Object.entries(f)) await sendFile(id, slot, file); }
function b64(bytes) { const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(t) { const s = atob(t); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
async function sendFile(id, slot, file) {
  if (!online || !file || file.bytes == null) return;
  try { await fetch(`api/quotes/${encodeURIComponent(id)}/files/${encodeURIComponent(slot)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, mime: file.mime, b64: b64(file.bytes) }) }); } catch { /* sent with the next merge */ }
}

export function getPrefs() { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; } }
export function setPrefs(p) { try { localStorage.setItem(PREF, JSON.stringify({ ...getPrefs(), ...p })); } catch { /* private mode */ } }

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('qd-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction('files', mode); const s = t.objectStore('files'); const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); });
}
export async function putFile(quoteId, slot, file) { try { await tx('readwrite', (s) => s.put(file, `${quoteId}:${slot}`)); } catch { /* storage unavailable: file stays in memory only */ } sendFile(quoteId, slot, file); }
/** The quote's files: this browser's, plus any the site has that this browser does not (kept here once fetched). */
export async function getFiles(quoteId) {
  const out = await localFiles(quoteId);
  if (!online) return out;
  try {
    const j = await fetch(`api/quotes/${encodeURIComponent(quoteId)}/files`, { cache: 'no-store' }).then((r) => r.json());
    for (const slot of (j && j.files) || []) {
      if (out[slot]) continue;
      const f = await fetch(`api/quotes/${encodeURIComponent(quoteId)}/files/${encodeURIComponent(slot)}`).then((r) => r.json());
      if (!f || !f.ok || !f.file) continue;
      out[slot] = { name: f.file.name, mime: f.file.mime, bytes: unb64(f.file.b64) };
      try { await tx('readwrite', (s) => s.put(out[slot], `${quoteId}:${slot}`)); } catch { /* keep in memory */ }
    }
  } catch { /* the site is unreachable: this browser's files */ }
  return out;
}
async function localFiles(quoteId) {
  try {
    const d = await db();
    return await new Promise((res) => {
      const out = {}; const t = d.transaction('files'); const s = t.objectStore('files');
      const req = s.openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return res(out); if (String(c.key).startsWith(quoteId + ':')) out[String(c.key).slice(quoteId.length + 1)] = c.value; c.continue(); };
      req.onerror = () => res(out);
    });
  } catch { return {}; }
}
export async function delFile(quoteId, slot, local = false) {
  try { await tx('readwrite', (s) => s.delete(`${quoteId}:${slot}`)); } catch { /* ignore */ }
  if (online && !local) fetch(`api/quotes/${encodeURIComponent(quoteId)}/files/${encodeURIComponent(slot)}`, { method: 'DELETE' }).catch(() => {});
}
async function delFiles(quoteId) { const f = await localFiles(quoteId); for (const k of Object.keys(f)) await delFile(quoteId, k, true); }
