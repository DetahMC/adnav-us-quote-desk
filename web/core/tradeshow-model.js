// What the Trade shows page and its two downloads (Excel and PDF) share: dates in words, the order of the
// shows, and one plain row per show, so the page and the files can never say different things.
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const STATUS = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Not going']];
export const BOOTH = [['booth', 'Booth'], ['floor', 'Walking the floor'], ['', 'Not decided']];
export const TEAM = 'Entire team';

const parts = (iso) => { const [y, m, d] = iso.split('-').map(Number); return { y, m: m - 1, d }; };
export function dateText(s) {
  if (s.start) {
    const a = parts(s.start);
    if (!s.end || s.end === s.start) return `${MON[a.m]} ${a.d}`;
    const b = parts(s.end);
    return a.m === b.m && a.y === b.y ? `${MON[a.m]} ${a.d}–${b.d}` : `${MON[a.m]} ${a.d} – ${MON[b.m]} ${b.d}`;
  }
  if (s.month) return `${MON[+s.month.slice(5) - 1]} · dates TBD`;
  return 'Dates TBD';
}
export const longDate = (iso) => { const p = parts(iso); return `${MONTH_LONG[p.m]} ${p.d}, ${p.y}`; };
const sortKey = (s) => s.start || (s.month ? `${s.month}-99` : '9999');
export const byDate = (a, b) => sortKey(a).localeCompare(sortKey(b)) || (a.end || a.start).localeCompare(b.end || b.start) || a.name.localeCompare(b.name);
export const groupOf = (s) => (s.start ? s.start.slice(0, 7) : s.month || '');
export const groupName = (g) => (g ? `${MONTH_LONG[+g.slice(5) - 1]} ${g.slice(0, 4)}` : 'Dates not set');

/** What a show we are going to still lacks, in a few words. The Excel column works the same thing out by formula. */
export function stillNeeded(r) {
  if (r.status !== 'yes') return '';
  const more = r.seats && !r.everyone ? r.seats - r.who.length : 0;
  return [
    !r.everyone && !r.who.length ? 'Names' : more > 0 ? `${more} more name${more === 1 ? '' : 's'}` : '',
    r.start ? '' : 'Dates',
  ].filter(Boolean).join(', ');
}

/** One plain row per show, in date order. `nameOf(id)` gives a person's full name ('' when they are gone). */
export function exportRows(shows, nameOf) {
  return shows.slice().sort(byDate).map((s) => {
    const r = {
      name: s.name, city: s.city || '', start: s.start || '', end: s.end || '', month: groupOf(s), status: s.status,
      attending: STATUS.find((x) => x[0] === s.status)?.[1] || 'Maybe', everyone: !!s.everyone,
      who: s.people.map(nameOf).filter(Boolean), seats: s.seats || null,
      booth: s.booth ? BOOTH.find((b) => b[0] === s.booth)[1] : '',
      // The "details pending" tick on the page becomes words here, so it is not lost.
      notes: [s.pending ? 'Details pending.' : '', String(s.notes || '').replace(/\s*\n\s*/g, ' ').trim()].filter(Boolean).join(' '),
      dates: dateText(s),
    };
    r.whoText = [r.everyone ? TEAM : '', ...r.who].filter(Boolean).join(', ');
    r.needed = stillNeeded(r);
    return r;
  });
}

/** Who has at least one show, the whole team first, then by name: [{ name, going: rows, maybe: rows }]. */
export function byPerson(rows) {
  const names = [...new Set(rows.flatMap((r) => r.who))].sort((a, b) => a.localeCompare(b));
  const list = names.map((n) => ({ name: n, has: (r) => r.who.includes(n) }));
  if (rows.some((r) => r.everyone)) list.unshift({ name: TEAM, has: (r) => r.everyone });
  return list.map(({ name, has }) => ({ name, going: rows.filter((r) => r.status === 'yes' && has(r)), maybe: rows.filter((r) => r.status === 'maybe' && has(r)) }))
    .filter((p) => p.going.length || p.maybe.length);
}

/** Two shows the same person is going to on the same day: [{ name, a, b }]. */
export function clashes(rows) {
  const out = [];
  for (const p of byPerson(rows)) {
    const g = p.going.filter((r) => r.start);
    g.forEach((a, i) => g.slice(i + 1).forEach((b) => { if (b.start <= (a.end || a.start) && a.start <= (b.end || b.start)) out.push({ name: p.name, a, b }); }));
  }
  return out;
}

export const counts = (rows) => ({ total: rows.length, yes: rows.filter((r) => r.status === 'yes').length, maybe: rows.filter((r) => r.status === 'maybe').length, no: rows.filter((r) => r.status === 'no').length });

/** How long a show lasts, in days (0 while its dates are not known). */
export const daysOf = (r) => (r.start ? Math.round((Date.parse(r.end || r.start) - Date.parse(r.start)) / 864e5) + 1 : 0);
/** First names, or the full name where two people share a first name: { 'Bob Pyne': 'Bob' }. */
export function shortNames(names) {
  const first = (n) => n.split(' ')[0]; const all = names.map(first);
  return Object.fromEntries(names.map((n) => [n, all.filter((f) => f === first(n)).length > 1 ? n : first(n)]));
}
/** The days inside a month heading: "12–14", "29 – Dec 3", or "TBD". */
export function dayText(r) {
  if (!r.start) return 'TBD';
  const a = parts(r.start); const b = parts(r.end || r.start);
  return r.end && r.end !== r.start ? (a.m === b.m && a.y === b.y ? `${a.d}–${b.d}` : `${a.d} – ${MON[b.m]} ${b.d}`) : String(a.d);
}
/** Every month from the first show to the last, shows or not: ['2027-01', ...]. */
export function monthSpan(rows) {
  const has = rows.map((r) => r.month).filter(Boolean).sort(); if (!has.length) return [];
  const out = []; let [y, m] = has[0].split('-').map(Number);
  for (let g = has[0]; g <= has.at(-1); g = `${y}-${String(m).padStart(2, '0')}`) { out.push(g); if (++m > 12) { m = 1; y++; } }
  return out;
}
/** What someone has to do next, soonest first: [{ title, text }]. */
export function attention(rows) {
  const out = [];
  for (const r of rows.filter((x) => x.status === 'yes')) {
    const more = r.seats && !r.everyone ? r.seats - r.who.length : 0; const at = r.start ? `${r.dates} · ` : '';
    if (!r.everyone && !r.who.length) out.push({ r, title: r.name, text: `${at}Name who is going` });
    else if (more > 0) out.push({ r, title: r.name, text: `${at}Name ${more} more (${r.who.length} of ${r.seats} so far)` });
    if (!r.start) out.push({ r, title: r.name, text: `Confirm the dates (${r.month ? `expected ${groupName(r.month)}` : 'no month yet'})` });
  }
  for (const c of clashes(rows)) out.push({ r: c.a, title: `${c.name} is double-booked`, text: `${c.a.name} (${c.a.dates}) and ${c.b.name} (${c.b.dates})` });
  return out.sort((a, b) => rows.indexOf(a.r) - rows.indexOf(b.r));
}
