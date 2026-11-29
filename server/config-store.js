// Shared settings for everyone who uses the site: account owner profiles,
// company tax setup, shipping reference, rates, saved customers.
//
// Free hosting has no lasting disk, so the settings are kept in a JSON file in
// the GitHub repository when GITHUB_TOKEN and GITHUB_REPO are set (each save
// is a small commit to config/shared-settings.json; render.yaml ignores that
// folder so a save does not redeploy the site). Without GitHub the settings
// are kept in a local file (lasting on a normal server, lost on a free-host
// restart) and the admin page offers a download as a backup.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOCAL = process.env.CONFIG_FILE || path.join(DIR, '../config/shared-settings.json');
const GH_PATH = process.env.GITHUB_CONFIG_PATH || 'config/shared-settings.json';
const gh = () => (process.env.GITHUB_TOKEN && process.env.GITHUB_REPO ? { token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPO, branch: process.env.GITHUB_BRANCH || 'main' } : null);

let state = null; // {data, sha, loadedAt, backend}
let saving = Promise.resolve();

async function ghRequest(method, body) {
  const g = gh();
  const url = `https://api.github.com/repos/${g.repo}/contents/${GH_PATH}` + (method === 'GET' ? `?ref=${encodeURIComponent(g.branch)}` : '');
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${g.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'quote-desk', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
}

export function backend() { return gh() ? 'github' : 'file'; }

export async function loadConfig(force = false) {
  if (state && !force && Date.now() - state.loadedAt < 60e3) return state.data;
  if (gh()) {
    try {
      const r = await ghRequest('GET');
      if (r.ok) { state = { data: JSON.parse(Buffer.from(r.body.content, 'base64').toString('utf8')), sha: r.body.sha, loadedAt: Date.now(), backend: 'github' }; return state.data; }
      if (r.status === 404) { state = { data: {}, sha: null, loadedAt: Date.now(), backend: 'github' }; return state.data; }
      console.error('Settings: GitHub read failed', r.status, r.body?.message);
    } catch (e) { console.error('Settings: GitHub unreachable', e.message); }
    if (state) return state.data; // keep the last good copy
  }
  try { state = { data: JSON.parse(await fs.readFile(LOCAL, 'utf8')), loadedAt: Date.now(), backend: 'file' }; } catch { state = { data: {}, loadedAt: Date.now(), backend: 'file' }; }
  return state.data;
}

/** Replace one section (owners, company, tax, shipping, packaging, rates, customers). */
export function saveSection(name, value, who = 'someone') {
  const job = saving.then(async () => {
    await loadConfig(true);
    const next = typeof value === 'function' ? value(state.data[name]) : value;
    const data = { ...state.data, [name]: next, _updated: { ...(state.data._updated || {}), [name]: { at: new Date().toISOString(), by: who } } };
    if (gh()) {
      const r = await ghRequest('PUT', { message: `Settings: update ${name}`, content: Buffer.from(JSON.stringify(data, null, 2) + '\n').toString('base64'), branch: gh().branch, ...(state.sha ? { sha: state.sha } : {}) });
      if (!r.ok) throw new Error(`Could not save to GitHub (${r.status} ${r.body?.message || ''})`);
      state = { data, sha: r.body.content.sha, loadedAt: Date.now(), backend: 'github' };
    } else {
      await fs.mkdir(path.dirname(LOCAL), { recursive: true });
      await fs.writeFile(LOCAL, JSON.stringify(data, null, 2) + '\n');
      state = { data, loadedAt: Date.now(), backend: 'file' };
    }
    return data;
  });
  saving = job.catch(() => {});
  return job;
}
