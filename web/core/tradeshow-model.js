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

/**
 * One plain row per show, in date order, worded the way a person would type it. A gap is written where its answer
 * will go ("No one yet", "Feb, dates TBD"), and `gap` marks it so the files can print it in red.
 * `nameOf(id)` gives a person's full name ('' when they are gone).
 */
export function exportRows(shows, nameOf) {
  return shows.slice().sort(byDate).map((s) => {
    const who = s.people.map(nameOf).filter(Boolean); const going = s.status === 'yes';
    const names = [s.everyone ? TEAM : '', ...who].filter(Boolean).join(', ');
    const more = going && s.seats && !s.everyone && who.length ? Math.max(0, s.seats - who.length) : 0;
    const sentence = (t) => (t && !/[.!?)]$/.test(t) ? `${t}.` : t);
    return {
      name: s.name, city: s.city || '', start: s.start || '', end: s.end || '', month: groupOf(s), status: s.status,
      attending: STATUS.find((x) => x[0] === s.status)?.[1] || 'Maybe', dates: dateText(s).replace(' · ', ', '),
      who: names ? names + (more ? ` (${more} more needed)` : '') : going ? 'No one yet' : '', gap: going && (!names || more > 0),
      // The booth answer and the "details pending" tick have no column of their own, so they are said in the notes.
      notes: [s.pending ? 'Details pending.' : '', s.booth ? `${BOOTH.find((b) => b[0] === s.booth)[1]}.` : '', sentence(String(s.notes || '').replace(/\s*\n\s*/g, ' ').trim())].filter(Boolean).join(' '),
    };
  });
}
export const counts = (rows) => Object.fromEntries(STATUS.map(([k]) => [k, rows.filter((r) => r.status === k).length]));
/** "2027", or "2026–2027" when the shows run over a new year. '' when nothing has a date. */
export function yearsOf(rows) { const y = rows.flatMap((r) => [r.month, r.end]).filter(Boolean).map((m) => m.slice(0, 4)).sort(); return y.length ? (y[0] === y.at(-1) ? y[0] : `${y[0]}–${y.at(-1)}`) : ''; }
