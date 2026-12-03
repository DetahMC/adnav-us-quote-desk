// Trade shows page (Sean, 3 Dec 2026): the team's show calendar, who is going, and the people list.
// Kept as the "tradeshows" section of the shared settings (config-store.js), so it lives in the private
// data repository with everything else and survives every deploy. Each change is sent as one small
// operation and applied to the newest saved copy, so two people editing at once never undo each other.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveSection, storageStatus } from './config-store.js';

const SEED = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'data/tradeshows-seed.json'), 'utf8'));
const STATUS = new Set(['yes', 'maybe', 'no']);
const BOOTH = new Set(['', 'booth', 'floor']);
const str = (v, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v)) ? v : '');
const newId = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;

function current(cfg) {
  const t = cfg.tradeshows;
  return t && Array.isArray(t.shows) && Array.isArray(t.people) ? t : null;
}

export async function getTradeShows(test = false) {
  const cfg = await loadConfig(false, test);
  const t = current(cfg);
  return { ok: true, seeded: !t, data: t || SEED, updated: (cfg._updated || {}).tradeshows || null, storage: storageStatus() };
}

/** Only the fields a show can have, cleaned. `patch` true keeps out fields that were not sent. */
function cleanShow(s, patch) {
  const out = {};
  const has = (k) => !patch || Object.prototype.hasOwnProperty.call(s, k);
  if (has('name')) out.name = str(s.name, 160);
  if (has('start')) out.start = day(s.start);
  if (has('end')) out.end = day(s.end);
  if (has('month')) out.month = /^\d{4}-\d{2}$/.test(s.month || '') ? s.month : '';
  if (has('city')) out.city = str(s.city, 120);
  if (has('status')) out.status = STATUS.has(s.status) ? s.status : 'maybe';
  if (has('people')) out.people = Array.isArray(s.people) ? [...new Set(s.people.map((x) => str(x, 60)).filter(Boolean))].slice(0, 60) : [];
  if (has('everyone')) out.everyone = !!s.everyone;
  if (has('seats')) out.seats = Number.isInteger(+s.seats) && +s.seats > 0 && +s.seats < 1000 && s.seats !== '' && s.seats != null ? +s.seats : null;
  if (has('booth')) out.booth = BOOTH.has(s.booth) ? s.booth : '';
  if (has('notes')) out.notes = String(s.notes ?? '').trim().slice(0, 2000);
  if (has('pending')) out.pending = !!s.pending;
  return out;
}
function cleanPerson(p) {
  return { name: str(p.name, 80), title: str(p.title, 120), email: str(p.email, 120), phone: str(p.phone, 40), ...(p.ownerId ? { ownerId: str(p.ownerId, 60) } : {}) };
}

/** One change from the page. Returns { result, data } or throws a message for the person. */
export async function changeTradeShows(body, test = false) {
  const op = String(body.op || '');
  let result = {};
  let label = 'Trade shows';
  const apply = (cur) => {
    const t = cur && Array.isArray(cur.shows) && Array.isArray(cur.people) ? cur : JSON.parse(JSON.stringify(SEED));
    const shows = t.shows.slice(); let people = t.people.slice();
    const show = (id) => shows.findIndex((s) => s.id === id);
    if (op === 'addShow') {
      const s = { id: newId('show'), name: '', start: '', end: '', month: '', city: '', status: 'maybe', people: [], everyone: false, seats: null, booth: '', notes: '', pending: false, ...cleanShow(body.show || {}, true) };
      if (!s.name) throw new Error('Enter the show name');
      shows.push(s); result = { id: s.id }; label = `Trade shows: added ${s.name}`;
    } else if (op === 'patchShow') {
      const i = show(body.id); if (i < 0) throw new Error('That show was deleted by someone else');
      const p = cleanShow(body.patch || {}, true);
      if ('name' in p && !p.name) delete p.name;
      shows[i] = { ...shows[i], ...p }; label = `Trade shows: ${shows[i].name} (${Object.keys(p).join(', ')})`;
    } else if (op === 'deleteShow') {
      const i = show(body.id); if (i >= 0) { label = `Trade shows: deleted ${shows[i].name}`; shows.splice(i, 1); }
    } else if (op === 'savePerson') {
      const p = cleanPerson(body.person || {});
      if (!p.name) throw new Error('Enter the name');
      const i = people.findIndex((x) => x.id === body.person.id);
      if (i >= 0) { people[i] = { ...people[i], ...p }; result = { id: people[i].id }; } else {
        const same = people.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
        if (same) throw new Error(`${p.name} is already on the list`);
        const n = { id: newId('person'), ...p }; people.push(n); result = { id: n.id };
      }
      people.sort((a, b) => a.name.localeCompare(b.name)); label = `Trade shows: person ${p.name}`;
    } else if (op === 'deletePerson') {
      const gone = people.find((x) => x.id === body.id);
      people = people.filter((x) => x.id !== body.id);
      for (let i = 0; i < shows.length; i++) if (shows[i].people.includes(body.id)) shows[i] = { ...shows[i], people: shows[i].people.filter((x) => x !== body.id) };
      label = `Trade shows: removed ${gone?.name || 'person'}`;
    } else if (op === 'restore') {
      // A browser putting back its copy after the free host forgot it. Only ever over the untouched seed.
      if (cur && Array.isArray(cur.shows)) { result = { skipped: true }; return cur; }
      const v = body.value || {};
      if (!Array.isArray(v.shows) || !Array.isArray(v.people)) throw new Error('Nothing to restore');
      result = { restored: true }; label = 'Trade shows: restored from a browser copy';
      return { shows: v.shows.slice(0, 500).map((s) => ({ id: str(s.id, 60) || newId('show'), ...cleanShow(s, false) })), people: v.people.slice(0, 300).map((p) => ({ id: str(p.id, 60) || newId('person'), ...cleanPerson(p) })) };
    } else throw new Error('Unknown change');
    return { shows, people };
  };
  // Validate before queuing so a bad request never reaches storage.
  apply(current(await loadConfig(false, test)));
  const cfg = await saveSection('tradeshows', apply, label, '', test);
  return { ok: true, ...result, seeded: false, data: cfg.tradeshows, updated: (cfg._updated || {}).tradeshows || null, storage: storageStatus() };
}
