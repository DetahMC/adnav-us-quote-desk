// Autosave. Quotes live in localStorage; uploaded files (Salesforce PDF,
// customer documents) live in IndexedDB. Every change is saved immediately, so
// a refresh or a closed tab never loses work.
const KEY = 'qd.quotes.v1';
const PREF = 'qd.prefs.v1';

function readAll() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function writeAll(all) { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; } }

export function listQuotes() {
  return Object.values(readAll()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
export function getQuote(id) { return readAll()[id] || null; }
export function saveQuote(q) {
  const all = readAll(); q.updatedAt = new Date().toISOString(); all[q.id] = q; return writeAll(all);
}
export function deleteQuote(id) { const all = readAll(); delete all[id]; writeAll(all); delFiles(id); }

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
export async function putFile(quoteId, slot, file) { try { await tx('readwrite', (s) => s.put(file, `${quoteId}:${slot}`)); } catch { /* storage unavailable: file stays in memory only */ } }
export async function getFiles(quoteId) {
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
export async function delFile(quoteId, slot) { try { await tx('readwrite', (s) => s.delete(`${quoteId}:${slot}`)); } catch { /* ignore */ } }
async function delFiles(quoteId) { const f = await getFiles(quoteId); for (const k of Object.keys(f)) await delFile(quoteId, k); }
