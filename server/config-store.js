// Shared settings for everyone who uses the site: account owner profiles,
// company tax setup, shipping reference, rates, saved customers.
//
// Free hosting has no lasting disk, so the settings are kept in a JSON file in
// a PRIVATE GitHub repository when GITHUB_TOKEN is set (Sean, 3 Dec 2026): each
// save is a small commit to shared-settings.json in DetahMC/adnav-quote-desk-data
// (GITHUB_DATA_REPO overrides it). That repository is separate from the site's
// code, so a save never redeploys the site, a deploy never touches the data, and
// names and phone numbers stay out of the public code. Without GitHub the settings
// are kept in a local file (lasting on a normal server, lost on a free-host
// restart) and the admin page offers a download as a backup.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// The app folder is read-only on Render (EACCES on /app/config), so the first
// failed write moves the file to the system temp folder. Render's free plan
// still wipes that on a restart; the browsers that saved the settings keep a
// copy and put them back (web/app.js restoreShared).
let LOCAL = process.env.CONFIG_FILE || path.join(DIR, '../config/shared-settings.json');
const FALLBACK = path.join(os.tmpdir(), 'quote-desk', 'shared-settings.json');
const GH_PATH = process.env.GITHUB_CONFIG_PATH || 'shared-settings.json';
// No branch named by default: GitHub uses the data repository's default branch, which also lets the
// first save create that branch in a brand-new, empty repository.
const gh = () => (process.env.GITHUB_TOKEN ? { token: process.env.GITHUB_TOKEN.trim(), repo: process.env.GITHUB_DATA_REPO || 'DetahMC/adnav-quote-desk-data', branch: process.env.GITHUB_DATA_BRANCH || '' } : null);
let lastError = '';
const API = process.env.GITHUB_API_URL || 'https://api.github.com'; // tests point this at a stand-in
export function storageStatus() { return { backend: backend(), ...(gh() ? { repo: gh().repo } : {}), ...(lastError ? { error: lastError } : {}) }; }

let state = null; // {data, sha, loadedAt, backend}
// Automated checks send X-Quote-Desk-Test: 1 and get a throwaway copy, so a test run against the live
// site can never change the real owners, customers or settings (2 Dec: a live check overwrote Sean's list).
let sandbox = null;
let saving = Promise.resolve();

async function ghRequest(method, body) {
  const g = gh();
  const url = `${API}/repos/${g.repo}/contents/${GH_PATH}` + (method === 'GET' && g.branch ? `?ref=${encodeURIComponent(g.branch)}` : '');
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${g.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'quote-desk', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
}

export function backend() { return gh() ? 'github' : 'file'; }

export async function loadConfig(force = false, test = false) {
  if (test) { if (!sandbox) sandbox = JSON.parse(JSON.stringify(await loadConfig(force))); return sandbox; }
  if (state && !force && Date.now() - state.loadedAt < 60e3) return state.data;
  if (gh()) {
    try {
      const r = await ghRequest('GET');
      if (r.ok) { lastError = ''; state = { data: JSON.parse(Buffer.from(r.body.content, 'base64').toString('utf8')), sha: r.body.sha, loadedAt: Date.now(), backend: 'github' }; return state.data; }
      // 404 with a working token: the data repository is empty (first run). Start from whatever this
      // server still has locally; browsers then put back what they remember (web/app.js restoreShared).
      if (r.status === 404 && (await repoReachable())) { lastError = ''; state = { data: state?.data || (await readLocal()) || {}, sha: null, loadedAt: Date.now(), backend: 'github' }; return state.data; }
      lastError = `GitHub read failed (${r.status} ${r.body?.message || ''})`.trim();
      console.error('Settings:', lastError);
    } catch (e) { console.error('Settings: GitHub unreachable', e.message); }
    if (state) return state.data; // keep the last good copy
  }
  state = { data: (await readLocal()) || {}, loadedAt: Date.now(), backend: 'file' };
  return state.data;
}
async function readLocal() {
  for (const f of [LOCAL, FALLBACK]) { try { const d = JSON.parse(await fs.readFile(f, 'utf8')); LOCAL = f; return d; } catch { /* next */ } }
  return null;
}
async function repoReachable() {
  const g = gh();
  try { const r = await fetch(`${API}/repos/${g.repo}`, { headers: { Authorization: `Bearer ${g.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'quote-desk' } }); return r.ok; } catch { return false; }
}

/** Replace one section (owners, company, tax, shipping, packaging, rates, customers). */
export function saveSection(name, value, who = 'someone', at = '', test = false) {
  if (test) {
    return loadConfig(false, true).then((cur) => {
      const next = typeof value === 'function' ? value(cur[name]) : value;
      sandbox = { ...cur, [name]: next, _updated: { ...(cur._updated || {}), [name]: { at: at || new Date().toISOString(), by: who } } };
      return sandbox;
    });
  }
  const job = saving.then(async () => {
    await loadConfig(true);
    const next = typeof value === 'function' ? value(state.data[name]) : value;
    const data = { ...state.data, [name]: next, _updated: { ...(state.data._updated || {}), [name]: { at: at || new Date().toISOString(), by: who } } };
    if (gh() && state.backend !== 'github') { lastError = lastError || 'GitHub storage could not be reached'; throw new Error(`Not saved: ${lastError}. Try again in a minute.`); }
    if (gh()) {
      let body = data;
      let r = await ghRequest('PUT', { message: `${who}: ${name}`.slice(0, 120), content: Buffer.from(JSON.stringify(body, null, 2) + '\n').toString('base64'), ...(gh().branch ? { branch: gh().branch } : {}), ...(state.sha ? { sha: state.sha } : {}) });
      if (r.status === 409 || r.status === 422) { // someone else's save landed first: apply this change on top of theirs
        state.loadedAt = 0; await loadConfig(true);
        const again = typeof value === 'function' ? value(state.data[name]) : value;
        body = { ...state.data, [name]: again, _updated: { ...(state.data._updated || {}), [name]: { at: at || new Date().toISOString(), by: who } } };
        r = await ghRequest('PUT', { message: `${who}: ${name}`.slice(0, 120), content: Buffer.from(JSON.stringify(body, null, 2) + '\n').toString('base64'), ...(gh().branch ? { branch: gh().branch } : {}), ...(state.sha ? { sha: state.sha } : {}) });
      }
      if (!r.ok) { lastError = `Could not save to GitHub (${r.status} ${r.body?.message || ''})`.trim(); throw new Error(lastError); }
      lastError = '';
      state = { data: body, sha: r.body.content.sha, loadedAt: Date.now(), backend: 'github' };
      return body;
    } else {
      const text = JSON.stringify(data, null, 2) + '\n';
      try { await fs.mkdir(path.dirname(LOCAL), { recursive: true }); await fs.writeFile(LOCAL, text); } catch (e) {
        if (LOCAL === FALLBACK) throw e;
        console.error('Settings: cannot write', LOCAL, e.code, '- using', FALLBACK);
        LOCAL = FALLBACK; await fs.mkdir(path.dirname(LOCAL), { recursive: true }); await fs.writeFile(LOCAL, text);
      }
      state = { data, loadedAt: Date.now(), backend: 'file' };
    }
    return data;
  });
  saving = job.catch(() => {});
  return job;
}
