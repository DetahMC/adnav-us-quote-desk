// Trade shows page (Sean, 3 Dec 2026). The team's show calendar from Trade_Show_Attendance_2026-2027_v3.xlsx,
// edited live by everyone: Going / Maybe / Not going, who is going, open seats, booth, notes, and the people list.
// Every change is one small request (server/tradeshows.js) that is saved for everyone straight away, in the
// private data repository, so nothing is lost on a deploy. Other people's changes appear within 20 seconds.

import { STATUS, BOOTH, dateText, byDate, groupOf, groupName, exportRows } from './core/tradeshow-model.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MIRROR = 'qd-tradeshows';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

let S = null; // { data:{shows,people}, seeded, updated, storage }
let ctx = null; // { app, toast, owners(), download(bytes, name, type) }
let view = { filter: 'all', person: '', q: '', past: false };
let panel = null; // { kind:'show', id|null, draft } | { kind:'people' }
let poll = null; let saving = 0; let pendingTimers = {};

const api = async (body) => {
  saving++; mark();
  try {
    const r = await fetch('api/tradeshows', { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({ ok: false, error: 'The server did not answer' }));
    if (!j.ok) throw new Error(j.error || 'Not saved');
    return j;
  } finally { saving--; mark(); }
};

// ---------------------------------------------------------------- dates
const isPast = (s) => { const last = s.end || s.start; return !!last && last < today(); };

// ---------------------------------------------------------------- people
const person = (id) => S.data.people.find((p) => p.id === id);
function ownerOf(p) { return p && p.ownerId ? (ctx.owners() || []).find((o) => o.id === p.ownerId) : null; }
function detail(p, k) { const o = ownerOf(p); return p[k] || (o && (k === 'name' ? o.name : o[k])) || ''; }
const fullName = (p) => { const o = ownerOf(p); return o && o.name && o.name.toLowerCase().startsWith(p.name.toLowerCase()) ? o.name : p.name; };
function chips(s, removable) {
  const out = [];
  if (s.everyone) out.push(`<span class="ts-who team">Entire team${removable ? ` <button type="button" data-ts="everyone-off" aria-label="Remove entire team">×</button>` : ''}</span>`);
  for (const id of s.people) {
    const p = person(id); if (!p) continue;
    out.push(`<span class="ts-who" title="${esc(fullName(p))}">${esc(p.name)}${removable ? ` <button type="button" data-ts="who-remove" data-id="${esc(id)}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}</span>`);
  }
  const open = s.seats && !s.everyone ? s.seats - s.people.length : 0;
  if (open > 0) out.push(`<span class="ts-who open">+${open} open</span>`);
  return out.join('');
}

// ---------------------------------------------------------------- page
export async function renderTradeShows(c) {
  ctx = c;
  c.app.innerHTML = `<div class="page ts-page"><div class="qhead"><div class="grow"><div class="eyebrow">Events</div><h1>Trade shows</h1></div></div><div class="loading-card"><span class="muted">Loading the show list…</span></div></div>`;
  try { S = await api(); } catch (e) {
    c.app.innerHTML = `<div class="page ts-page"><div class="qhead"><div class="grow"><div class="eyebrow">Events</div><h1>Trade shows</h1></div></div><div class="empty">The show list could not be loaded (${esc(e.message)}). Reload the page to try again.</div></div>`;
    return;
  }
  await restoreIfForgotten();
  remember();
  draw();
  bind();
  clearInterval(poll);
  poll = setInterval(refresh, 20000);
}
export function leaveTradeShows() { clearInterval(poll); poll = null; closePanel(true); }

// The free host can forget saved data if the permanent storage key is not set up yet. A browser that saw a
// later copy puts it back, but only over the untouched starting list (the server refuses anything else).
async function restoreIfForgotten() {
  if (!S.seeded) return;
  let mine = null; try { mine = JSON.parse(localStorage.getItem(MIRROR) || 'null'); } catch { /* none */ }
  if (!mine || !mine.data || !Array.isArray(mine.data.shows)) return;
  try { const j = await api({ op: 'restore', value: mine.data }); if (j.data) S = { ...S, ...j }; } catch { /* next visit */ }
}
function remember() { if (S && !S.seeded) { try { localStorage.setItem(MIRROR, JSON.stringify({ data: S.data, updated: S.updated })); } catch { /* private window */ } } }

async function refresh() {
  if (document.hidden || saving || Object.keys(pendingTimers).length) return;
  try {
    const j = await api();
    if (JSON.stringify(j.data) === JSON.stringify(S.data)) { S = j; mark(); return; }
    S = j; remember(); drawTable();
    const typing = document.activeElement && document.activeElement.closest('.ts-panel');
    if (panel && !typing) drawPanel();
  } catch { /* try again in 20 seconds */ }
}

function visible() {
  const q = view.q.trim().toLowerCase();
  return S.data.shows.filter((s) => (view.filter === 'all' || s.status === view.filter)
    && (!view.person || s.everyone || s.people.includes(view.person))
    && (!q || `${s.name} ${s.city} ${s.notes}`.toLowerCase().includes(q)))
    .sort(byDate);
}

function draw() {
  const shows = S.data.shows;
  const years = [...new Set(shows.map((s) => (s.start || s.month || '').slice(0, 4)).filter(Boolean))].sort();
  const n = (st) => shows.filter((s) => s.status === st && !isPast(s)).length;
  const upcoming = shows.filter((s) => !isPast(s)).length;
  ctx.app.innerHTML = `<div class="page ts-page">
    <div class="qhead"><div class="grow"><div class="eyebrow">Events${years.length ? ` · ${years[0]}${years.length > 1 ? `–${years[years.length - 1]}` : ''}` : ''}</div><h1>Trade shows</h1></div>
      <div class="ts-kpi" id="ts-kpi"><span><b>${upcoming}</b> upcoming</span><span><b>${n('yes')}</b> going</span><span><b>${n('maybe')}</b> maybe</span><span><b>${n('no')}</b> not going</span></div></div>
    <section class="card ts-card">
      <div class="ts-bar">
        <div class="seg" role="group" aria-label="Show">${[['all', 'All'], ...STATUS].map(([v, t]) => `<button type="button" data-ts="filter" data-v="${v}" class="${view.filter === v ? 'on' : ''}" aria-pressed="${view.filter === v}">${t}</button>`).join('')}</div>
        <select id="ts-person" aria-label="Who is attending"><option value="">Anyone attending</option>${S.data.people.map((p) => `<option value="${esc(p.id)}" ${view.person === p.id ? 'selected' : ''}>${esc(fullName(p))}</option>`).join('')}</select>
        <input type="search" id="ts-q" placeholder="Search shows or cities" value="${esc(view.q)}" aria-label="Search shows or cities">
        <span class="grow"></span>
        <div class="ts-dl"><button type="button" class="btn" data-ts="dl-menu" aria-haspopup="true" aria-expanded="false">${DOWN} Download</button><div class="ts-menu" id="ts-menu" hidden></div></div>
        <button type="button" class="btn" data-ts="people">People</button>
        <button type="button" class="btn primary" data-ts="add">+ Add a show</button>
      </div>
      <div id="ts-table"></div>
      <div class="ts-foot" id="ts-foot"></div>
    </section></div>`;
  drawTable();
}

function drawTable() {
  const el = document.getElementById('ts-table'); if (!el) return;
  const list = visible();
  const now = list.filter((s) => !isPast(s)); const past = list.filter(isPast);
  const groups = [];
  for (const s of now) { const g = groupOf(s); let last = groups[groups.length - 1]; if (!last || last.g !== g) groups.push(last = { g, rows: [] }); last.rows.push(s); }
  // Shows with no date at all go last, not first.
  groups.sort((a, b) => (a.g ? 0 : 1) - (b.g ? 0 : 1));
  const row = (s) => `<tr data-ts="open" data-id="${esc(s.id)}" class="${s.status === 'no' ? 'is-no' : ''}" tabindex="0">
      <td class="d">${esc(dateText(s))}${s.start && !s.end && s.month !== '' ? '' : ''}</td>
      <td class="n"><b>${esc(s.name)}</b>${s.pending ? ' <span class="pill warn">Details pending</span>' : ''}<div class="muted small">${esc(s.city || 'Location TBD')}</div></td>
      <td class="st"><select class="ts-status ${s.status}" data-ts="status" data-id="${esc(s.id)}" aria-label="Attending ${esc(s.name)}">${STATUS.map(([v, t]) => `<option value="${v}" ${s.status === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      <td class="w">${chips(s, false) || '<span class="ts-add">Add people</span>'}</td>
      <td class="nt muted small">${s.booth ? `<span class="ts-booth">${esc(BOOTH.find((b) => b[0] === s.booth)[1])}</span> ` : ''}${esc(s.notes)}</td></tr>`;
  el.innerHTML = list.length ? `<table class="ts-table"><thead><tr><th>Dates</th><th>Show</th><th>Attending</th><th>Who's going</th><th>Notes</th></tr></thead>
    ${groups.map((g) => `<tbody><tr class="mo"><td colspan="5">${esc(groupName(g.g))}</td></tr>${g.rows.map(row).join('')}</tbody>`).join('')}
    ${past.length ? `<tbody><tr class="mo past"><td colspan="5"><button type="button" class="ts-link" data-ts="past">${view.past ? 'Hide' : 'Show'} ${past.length} past show${past.length > 1 ? 's' : ''}</button></td></tr>${view.past ? past.reverse().map(row).join('') : ''}</tbody>` : ''}
  </table>` : `<div class="ts-none">No shows match. <button type="button" class="ts-link" data-ts="clear">Show all shows</button></div>`;
  const shows = S.data.shows; const n = (st) => shows.filter((s) => s.status === st && !isPast(s)).length;
  const k = document.getElementById('ts-kpi'); if (k) k.innerHTML = `<span><b>${shows.filter((s) => !isPast(s)).length}</b> upcoming</span><span><b>${n('yes')}</b> going</span><span><b>${n('maybe')}</b> maybe</span><span><b>${n('no')}</b> not going</span>`;
  mark();
}

// ---------------------------------------------------------------- download (Excel or PDF, Sean 21 Dec 2026)
// The files hold the shows the page is showing: filters, search and the past-shows switch all count, and the menu
// says so before anyone downloads. The file code and the PDF library load only when they are first needed.
const DOWN = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>';
const shown = () => visible().filter((s) => view.past || !isPast(s));
function scopeText(n) {
  const by = [view.filter !== 'all' && STATUS.find((x) => x[0] === view.filter)[1], view.person && person(view.person) && fullName(person(view.person)), view.q.trim() && `“${view.q.trim()}”`].filter(Boolean);
  const kind = view.past ? 'show' : 'upcoming show';
  return by.length ? `${n} ${kind}${n === 1 ? '' : 's'}: ${by.join(', ')}` : n === 1 ? `1 ${kind}` : `All ${n} ${kind}s`;
}
function closeMenu(focus) {
  const m = document.getElementById('ts-menu'); if (!m || m.hidden) return;
  m.hidden = true; const b = document.querySelector('[data-ts="dl-menu"]'); b?.setAttribute('aria-expanded', 'false'); if (focus) b?.focus();
}
function openMenu() {
  const m = document.getElementById('ts-menu'); const n = shown().length;
  if (!m.hidden) return closeMenu();
  m.innerHTML = `<button type="button" data-ts="dl" data-v="xlsx" ${n ? '' : 'disabled'}><b>Excel</b><span>Travel board and a list to edit</span></button>
    <button type="button" data-ts="dl" data-v="pdf" ${n ? '' : 'disabled'}><b>PDF</b><span>The year on a page, to print or send</span></button>
    <div class="ts-menu-note">${n ? `${esc(scopeText(n))}` : 'No shows on the page to download'}</div>`;
  m.hidden = false; document.querySelector('[data-ts="dl-menu"]').setAttribute('aria-expanded', 'true');
  m.querySelector('button:not(:disabled)')?.focus();
}
const bytesOf = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error('a file it needs did not load'); return new Uint8Array(await r.arrayBuffer()); };
const base64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
let exporting = false;
async function exportShows(kind) {
  if (exporting) return; exporting = true;
  const btn = document.querySelector('[data-ts="dl-menu"]'); closeMenu(true);
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span> Building…'; }
  try {
    await refresh(); // someone else may have changed a show in the last few seconds
    const list = shown(); const asOf = today();
    if (!list.length) throw new Error('there are no shows on the page');
    const rows = exportRows(list, (id) => { const p = person(id); return p ? fullName(p) : ''; });
    const opts = { asOf, scope: scopeText(list.length), logo: await bytesOf('logo.png') };
    const name = `AdNav Trade Shows ${asOf}`;
    if (kind === 'xlsx') {
      const { tradeShowXlsx } = await import('./core/tradeshow-xlsx.js');
      ctx.download(await tradeShowXlsx(rows, { ...opts, people: S.data.people.map(fullName) }, window.JSZip), `${name}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } else {
      if (!window.jspdf) await new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = 'vendor/jspdf.umd.min.js'; sc.onload = ok; sc.onerror = () => bad(new Error('the PDF maker did not load')); document.head.appendChild(sc); });
      const [{ tradeShowPdf }, medium, bold] = await Promise.all([import('./core/tradeshow-pdf.js'), bytesOf('vendor/fonts/Urbanist-Medium.ttf'), bytesOf('vendor/fonts/Urbanist-Bold.ttf')]);
      ctx.download(tradeShowPdf(rows, { ...opts, fonts: { medium: base64(medium), bold: base64(bold) } }, window.jspdf.jsPDF), `${name}.pdf`, 'application/pdf');
    }
    ctx.toast(`${kind === 'pdf' ? 'PDF' : 'Excel file'} downloaded`);
  } catch (e) { ctx.toast(`Not downloaded: ${e.message}. Try again.`); } finally {
    exporting = false;
    if (btn) { btn.disabled = false; btn.innerHTML = `${DOWN} Download`; }
  }
}

function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function mark() {
  const f = document.getElementById('ts-foot'); if (!f || !S) return;
  const st = S.storage || {};
  const lasting = st.backend === 'github' && !st.error;
  const when = S.updated && S.updated.at ? ` · last change ${ago(S.updated.at)}` : S.seeded ? ' · from the trade show spreadsheet, no changes yet' : '';
  f.innerHTML = saving ? '<span>Saving…</span>' : lasting
    ? `<span class="ok-dot"></span><span>Saved for everyone${when}</span>`
    : `<span class="warn-dot"></span><span>Changes are shared, but not yet kept permanently: ${st.error ? esc(st.error) : 'the GitHub key is not set up on the server yet'}${when}</span>`;
  const p = document.querySelector('.ts-panel .ts-saved'); if (p) p.textContent = saving || Object.keys(pendingTimers).length ? 'Saving…' : 'Saved';
}

// ---------------------------------------------------------------- changes
async function change(body, quiet) {
  try {
    const j = await api(body);
    S = { ...S, ...j }; remember(); drawTable();
    return j;
  } catch (e) { ctx.toast(`Not saved: ${e.message}`); if (!quiet) { try { S = await api(); drawTable(); } catch { /* keep */ } } return null; }
}
function patch(id, p) { const s = S.data.shows.find((x) => x.id === id); if (s) Object.assign(s, p); return change({ op: 'patchShow', id, patch: p }); }
// Typed fields save after a short pause, so every key press is not a separate save.
function later(key, fn, ms = 700) {
  clearTimeout(pendingTimers[key]);
  pendingTimers[key] = setTimeout(() => { delete pendingTimers[key]; fn(); }, ms);
  mark();
}
function flush() { for (const [k, t] of Object.entries(pendingTimers)) { clearTimeout(t); delete pendingTimers[k]; FLUSH[k] && FLUSH[k](); } }
const FLUSH = {};

// ---------------------------------------------------------------- side panel
function openShow(id) { panel = { kind: 'show', id, del: false, newWho: false }; drawPanel(); setTimeout(() => document.querySelector('.ts-panel [data-f="name"]')?.focus(), 30); }
function closePanel(silent) {
  flush();
  panel = null;
  document.querySelector('.ts-shade')?.remove(); document.querySelector('.ts-panel')?.remove();
  document.body.classList.remove('ts-locked');
  if (!silent) drawTable();
}
function drawPanel() {
  document.querySelector('.ts-shade')?.remove(); document.querySelector('.ts-panel')?.remove();
  if (!panel) return;
  const shade = document.createElement('div'); shade.className = 'ts-shade'; shade.dataset.ts = 'close';
  const el = document.createElement('aside'); el.className = 'ts-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = panel.kind === 'people' ? peopleHtml() : showHtml();
  document.body.append(shade, el); document.body.classList.add('ts-locked');
}
function showHtml() {
  const isNew = !panel.id;
  const s = isNew ? (panel.draft ||= { name: '', start: '', end: '', month: '', city: '', status: 'maybe', people: [], everyone: false, seats: null, booth: '', notes: '', pending: false }) : S.data.shows.find((x) => x.id === panel.id);
  if (!s) { panel = null; return '<p>That show was deleted.</p>'; }
  const mode = s.start ? 'exact' : s.month ? 'month' : 'none';
  const named = s.people.length; const open = s.seats ? s.seats - named : 0;
  const others = S.data.people.filter((p) => !s.people.includes(p.id));
  return `<div class="ts-ph"><div class="grow"><div class="eyebrow">${isNew ? 'New show' : 'Edit show'}</div><h2>${esc(s.name || 'New show')}</h2></div><span class="ts-saved muted small">${isNew ? '' : 'Saved'}</span><button type="button" class="icon-x" data-ts="close" aria-label="Close">×</button></div>
  <div class="ts-pb">
    <label class="ts-l" for="ts-f-name">Show name</label><input id="ts-f-name" data-f="name" value="${esc(s.name)}" placeholder="For example SOF Week" autocomplete="off">
    <span class="ts-l">Dates</span>
    <div class="seg small-seg" role="group" aria-label="Dates">${[['exact', 'Exact dates'], ['month', 'Month only'], ['none', 'Not known']].map(([v, t]) => `<button type="button" data-ts="datemode" data-v="${v}" class="${mode === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${mode === 'exact' ? `<div class="ts-2"><div><label class="ts-l sub" for="ts-f-start">Starts</label><input type="date" id="ts-f-start" data-f="start" value="${esc(s.start)}"></div><div><label class="ts-l sub" for="ts-f-end">Ends</label><input type="date" id="ts-f-end" data-f="end" value="${esc(s.end)}" min="${esc(s.start)}"></div></div>`
    : mode === 'month' ? `<div class="ts-2"><div><label class="ts-l sub" for="ts-f-month">Month</label><input type="month" id="ts-f-month" data-f="month" value="${esc(s.month)}"></div><div></div></div>` : ''}
    <label class="ts-l" for="ts-f-city">City</label><input id="ts-f-city" data-f="city" value="${esc(s.city)}" placeholder="For example Tampa, FL" autocomplete="off">
    <span class="ts-l">Attending?</span>
    <div class="seg" role="group" aria-label="Attending">${STATUS.map(([v, t]) => `<button type="button" data-ts="set" data-k="status" data-v="${v}" class="${s.status === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    <span class="ts-l">Who's going</span>
    <div class="ts-chips">${chips(s, true) || '<span class="muted small">Nobody yet</span>'}</div>
    <div class="ts-2 ts-addrow"><select data-ts="who-add" aria-label="Add a person"><option value="">Add a person…</option>${others.map((p) => `<option value="${esc(p.id)}">${esc(fullName(p))}</option>`).join('')}<option value="__new">+ Someone new…</option></select>
      <label class="ts-check"><input type="checkbox" data-ts="everyone" ${s.everyone ? 'checked' : ''}> Entire team</label></div>
    ${panel.newWho ? `<div class="ts-2 ts-addrow ts-newwho"><input id="ts-who-new" placeholder="Name of someone new" aria-label="Name of someone new" autocomplete="off"><button type="button" class="btn" data-ts="who-new">Add to this show</button></div>` : ''}
    <div class="ts-seats"><label for="ts-f-seats">Seats planned</label><input type="number" min="0" max="999" inputmode="numeric" id="ts-f-seats" data-f="seats" value="${s.seats ?? ''}" placeholder="–"><span class="muted small">${s.everyone ? 'Entire team' : open > 0 ? `${open} still open` : s.seats ? 'All named' : 'Optional'}</span></div>
    <span class="ts-l">Booth</span>
    <div class="seg" role="group" aria-label="Booth">${BOOTH.map(([v, t]) => `<button type="button" data-ts="set" data-k="booth" data-v="${v}" class="${s.booth === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    <label class="ts-l" for="ts-f-notes">Notes</label><textarea id="ts-f-notes" data-f="notes" rows="3" placeholder="Anything the team should know">${esc(s.notes)}</textarea>
    <label class="ts-check top"><input type="checkbox" data-ts="pending" ${s.pending ? 'checked' : ''}> Details still pending</label>
  </div>
  <div class="ts-pf">${isNew ? `<button type="button" class="btn ghost" data-ts="close">Cancel</button><span class="grow"></span><button type="button" class="btn primary" data-ts="create">Add show</button>`
    : `<button type="button" class="btn ghost danger" data-ts="delete">${panel.del ? 'Click again to delete' : 'Delete show'}</button><span class="grow"></span><button type="button" class="btn primary" data-ts="close">Done</button>`}</div>`;
}
function peopleHtml() {
  const count = (id) => S.data.shows.filter((s) => s.people.includes(id) && !isPast(s)).length;
  const row = (p) => {
    const o = ownerOf(p);
    return `<div class="ts-person" data-pid="${esc(p.id)}">
      <div class="ts-2"><input data-p="name" value="${esc(p.name)}" placeholder="Name" aria-label="Name"><input data-p="title" value="${esc(p.title)}" placeholder="${esc((o && o.title) || 'Title')}" aria-label="Title"></div>
      <div class="ts-2"><input type="email" data-p="email" value="${esc(p.email)}" placeholder="${esc((o && o.email) || 'Email')}" aria-label="Email"><input type="tel" data-p="phone" value="${esc(p.phone)}" placeholder="${esc((o && o.phone) || 'Phone')}" aria-label="Phone"></div>
      <div class="ts-prow"><span class="muted small">${count(p.id)} upcoming show${count(p.id) === 1 ? '' : 's'}${o ? ` · details from the owners list (${esc(o.name)})` : ''}</span><span class="grow"></span><button type="button" class="ts-link danger" data-ts="person-del" data-id="${esc(p.id)}">${panel.delId === p.id ? 'Click again to remove' : 'Remove'}</button></div></div>`;
  };
  return `<div class="ts-ph"><div class="grow"><div class="eyebrow">Trade shows</div><h2>People</h2></div><span class="ts-saved muted small">Saved</span><button type="button" class="icon-x" data-ts="close" aria-label="Close">×</button></div>
  <div class="ts-pb"><p class="muted small">Everyone who can be picked for a show. Changes save as you type.</p>
    ${S.data.people.map(row).join('')}
    <div class="ts-person new"><div class="ts-2"><input id="ts-new-name" placeholder="Name of someone new" aria-label="New person's name"><button type="button" class="btn" data-ts="person-add">Add</button></div></div>
  </div><div class="ts-pf"><span class="grow"></span><button type="button" class="btn primary" data-ts="close">Done</button></div>`;
}

// ---------------------------------------------------------------- events
let bound = false;
function bind() {
  if (bound) return; bound = true;
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', (e) => {
    if (!S || !ctx || !document.querySelector('.ts-page')) return;
    if (e.key === 'Escape') closeMenu(true);
    if (e.key === 'Escape' && panel) { e.preventDefault(); closePanel(); }
    if (e.key === 'Enter' && e.target.matches?.('tr[data-ts="open"]')) openShow(e.target.dataset.id);
    if (e.key === 'Enter' && e.target.id === 'ts-new-name') { e.preventDefault(); addPerson(); }
    if (e.key === 'Enter' && e.target.id === 'ts-who-new') { e.preventDefault(); addWho(); }
  });
}
function current() { return panel && panel.kind === 'show' ? (panel.id ? S.data.shows.find((x) => x.id === panel.id) : panel.draft) : null; }
function setField(k, v, typed) {
  const s = current(); if (!s) return;
  s[k] = v;
  if (!panel.id) return; // a new show is saved by "Add show"
  const id = panel.id;
  if (typed) { FLUSH[`${id}.${k}`] = () => patch(id, { [k]: s[k] }); later(`${id}.${k}`, FLUSH[`${id}.${k}`]); } else patch(id, { [k]: v });
}
async function onClick(e) {
  if (!document.querySelector('.ts-page')) return;
  if (!e.target.closest('.ts-dl')) closeMenu();
  const t = e.target.closest('[data-ts]'); if (!t) return;
  const a = t.dataset.ts;
  if (a === 'status' || a === 'who-add' || a === 'everyone' || a === 'pending') return; // handled on change
  if (a === 'open') { if (e.target.closest('select')) return; return openShow(t.dataset.id); }
  if (a === 'dl-menu') return openMenu();
  if (a === 'dl') return exportShows(t.dataset.v);
  if (a === 'filter') { view.filter = t.dataset.v; document.querySelectorAll('[data-ts="filter"]').forEach((b) => { b.classList.toggle('on', b === t); b.setAttribute('aria-pressed', b === t); }); return drawTable(); }
  if (a === 'past') { view.past = !view.past; return drawTable(); }
  if (a === 'clear') { view = { ...view, filter: 'all', person: '', q: '' }; return draw(); }
  if (a === 'add') { panel = { kind: 'show', id: null, draft: null }; drawPanel(); return setTimeout(() => document.getElementById('ts-f-name')?.focus(), 30); }
  if (a === 'people') { panel = { kind: 'people' }; return drawPanel(); }
  if (a === 'close') return closePanel();
  const s = current();
  if (a === 'set' && s) { setField(t.dataset.k, t.dataset.v); return drawPanel(); }
  if (a === 'datemode' && s) {
    const v = t.dataset.v;
    const p = v === 'exact' ? { month: '', start: s.start || (s.month ? `${s.month}-01` : '') } : v === 'month' ? { start: '', end: '', month: s.month || (s.start ? s.start.slice(0, 7) : today().slice(0, 7)) } : { start: '', end: '', month: '' };
    if (v === 'exact' && !p.start) { Object.assign(s, p, { start: '' }); drawPanel(); return document.getElementById('ts-f-start')?.focus(); }
    Object.assign(s, p); if (panel.id) patch(panel.id, p); return drawPanel();
  }
  if (a === 'who-remove' && s) { setField('people', s.people.filter((x) => x !== t.dataset.id)); return drawPanel(); }
  if (a === 'everyone-off' && s) { setField('everyone', false); return drawPanel(); }
  if (a === 'delete' && panel.id) {
    if (!panel.del) { panel.del = true; return drawPanel(); }
    const id = panel.id; panel = null; closePanel(true);
    S.data.shows = S.data.shows.filter((x) => x.id !== id); drawTable();
    await change({ op: 'deleteShow', id }); return ctx.toast('Show deleted');
  }
  if (a === 'create' && s) {
    if (!s.name.trim()) { ctx.toast('Enter the show name'); return document.getElementById('ts-f-name')?.focus(); }
    const j = await change({ op: 'addShow', show: s });
    if (j) { closePanel(); ctx.toast(`${s.name} added`); }
    return;
  }
  if (a === 'who-new' && s) return addWho();
  if (a === 'person-add') return addPerson();
  if (a === 'person-del') {
    if (panel.delId !== t.dataset.id) { panel.delId = t.dataset.id; return drawPanel(); }
    panel.delId = null; S.data.people = S.data.people.filter((p) => p.id !== t.dataset.id);
    await change({ op: 'deletePerson', id: t.dataset.id }); return drawPanel();
  }
}
async function addPerson(name) {
  const inp = document.getElementById('ts-new-name');
  const n = (name ?? inp?.value ?? '').trim(); if (!n) { inp?.focus(); return null; }
  const j = await change({ op: 'savePerson', person: { name: n } });
  if (j && panel && panel.kind === 'people') { drawPanel(); document.getElementById('ts-new-name')?.focus(); }
  return j;
}
async function addWho() {
  const s = current(); const inp = document.getElementById('ts-who-new'); const n = (inp?.value || '').trim();
  if (!s || !n) return inp?.focus();
  const same = S.data.people.find((p) => p.name.toLowerCase() === n.toLowerCase() || fullName(p).toLowerCase() === n.toLowerCase());
  const id = same ? same.id : (await change({ op: 'savePerson', person: { name: n } }))?.id;
  if (!id) return;
  panel.newWho = false;
  if (!s.people.includes(id)) setField('people', [...s.people, id]);
  drawPanel();
}
function onInput(e) {
  if (!document.querySelector('.ts-page')) return;
  const t = e.target;
  if (t.id === 'ts-q') { view.q = t.value; return drawTable(); }
  if (t.dataset.f && current()) {
    const k = t.dataset.f;
    if (k === 'seats') { const v = t.value === '' ? null : Math.max(0, Math.round(+t.value)) || null; setField('seats', v, true); const sp = t.parentElement.querySelector('span'); const s = current(); const open = s.seats ? s.seats - s.people.length : 0; if (sp) sp.textContent = s.everyone ? 'Entire team' : open > 0 ? `${open} still open` : s.seats ? 'All named' : 'Optional'; return; }
    if (k === 'name' || k === 'city' || k === 'notes') { setField(k, t.value, true); if (k === 'name') { const h = document.querySelector('.ts-panel h2'); if (h) h.textContent = t.value || 'New show'; } }
  }
  if (t.dataset.p) {
    const pid = t.closest('[data-pid]').dataset.pid; const p = person(pid); if (!p) return;
    p[t.dataset.p] = t.value;
    FLUSH[`p.${pid}`] = () => { if (p.name.trim()) change({ op: 'savePerson', person: p }, true); };
    later(`p.${pid}`, FLUSH[`p.${pid}`]);
  }
}
async function onChange(e) {
  if (!document.querySelector('.ts-page')) return;
  const t = e.target;
  if (t.id === 'ts-person') { view.person = t.value; return drawTable(); }
  if (t.dataset.ts === 'status') { t.className = `ts-status ${t.value}`; return patch(t.dataset.id, { status: t.value }); }
  if (t.dataset.f && current()) {
    const k = t.dataset.f; const s = current();
    if (k === 'start') { const p = { start: t.value, ...(s.end && s.end < t.value ? { end: '' } : {}) }; Object.assign(s, p); if (panel.id) patch(panel.id, p); return drawPanel(); }
    if (k === 'end' || k === 'month') { setField(k, t.value); return; }
    if (k === 'seats' || k === 'name' || k === 'city' || k === 'notes') { flush(); }
  }
  if (t.dataset.ts === 'everyone') { setField('everyone', t.checked); return drawPanel(); }
  if (t.dataset.ts === 'pending') { setField('pending', t.checked); return; }
  if (t.dataset.ts === 'who-add') {
    const s = current(); let id = t.value; if (!id || !s) return;
    if (id === '__new') { panel.newWho = true; drawPanel(); return document.getElementById('ts-who-new')?.focus(); }
    setField('people', [...s.people, id]); return drawPanel();
  }
}
