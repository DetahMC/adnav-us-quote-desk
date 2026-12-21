// Trade shows as a PDF to read, print or send (Sean, 21 Dec 2026). Same look as the page: shows by month with
// their answer, names and notes, then one page with each person's shows and what is still to sort out.
// Drawn straight onto Letter landscape pages with jsPDF, loaded only when someone asks for the PDF.
import { TEAM, byPerson, clashes, counts, groupName, longDate } from './tradeshow-model.js';

const C = { navy: '#101c2e', brand: '#0054a0', teal: '#00b8a1', ink: '#0e1a2a', ink2: '#4d576b', ink3: '#767676', line: '#dde2e8', tint: '#e6eaf0', white: '#ffffff', onDark: '#c4d0e0' };
const LOOK = { yes: ['#e8f6f3', '#00806f', '#a9dcd3'], maybe: ['#fdf6e7', '#8a5a00', '#ecd39a'], no: ['#eef1f5', '#4d576b', '#cfd6df'] };
const W = 792; const H = 612; const M = 36; const FLOOR = H - 40;
const COL = { date: M + 8, show: M + 108, st: M + 352, who: M + 424, notes: M + 582 };
const WIDE = { show: 236, who: 150, notes: W - M - 8 - COL.notes };

/** The PDF as bytes. opts: { asOf, scope, logo: PNG bytes, fonts: { medium, bold } as base64 }. */
export function tradeShowPdf(rows, opts, JsPDF) {
  const d = new JsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape', compress: true, putOnlyUsedFonts: true });
  d.addFileToVFS('u-m.ttf', opts.fonts.medium); d.addFont('u-m.ttf', 'Urbanist', 'normal');
  d.addFileToVFS('u-b.ttf', opts.fonts.bold); d.addFont('u-b.ttf', 'Urbanist', 'bold');
  d.setProperties({ title: 'Trade shows', author: 'Advanced Navigation America' });
  const font = (size, bold, color) => { d.setFont('Urbanist', bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(color); };
  const wrap = (t, w) => (t ? d.splitTextToSize(String(t), w) : []);
  let y = 0;

  const band = (title, big) => {
    const h = big ? 84 : 44;
    d.setFillColor(C.navy); d.rect(0, 0, W, h, 'F'); d.setFillColor(C.teal); d.rect(0, h, W, 2, 'F');
    font(big ? 24 : 15, true, C.white); d.text(title, M, big ? 42 : 28);
    if (big) { font(10.5, false, C.onDark); d.text(`${opts.scope} · as of ${longDate(opts.asOf)}`, M, 61); }
    const lh = big ? 38 : 24; if (opts.logo) d.addImage(opts.logo, 'PNG', W - M - lh * 420 / 127, (h - lh) / 2, lh * 420 / 127, lh, 'logo', 'FAST');
    y = h + 2;
  };
  const heads = () => {
    font(8, true, C.ink3); y += 20;
    for (const [k, t] of [['date', 'DATES'], ['show', 'SHOW'], ['st', 'ATTENDING'], ['who', "WHO'S GOING"], ['notes', 'NOTES']]) d.text(t, COL[k], y, { charSpace: 0.5 });
    y += 8; d.setDrawColor(C.line); d.setLineWidth(0.7); d.line(M, y, W - M, y);
  };
  const month = (g, more) => {
    d.setFillColor(C.tint); d.rect(M, y, W - 2 * M, 18, 'F');
    font(9, true, C.brand); d.text(groupName(g).toUpperCase() + (more ? ' (CONTINUED)' : ''), COL.date, y + 12.3, { charSpace: 0.6 }); y += 18;
  };
  // Name chips, wrapped inside the column. Returns the height; draws only when `at` is given.
  const chips = (r, at) => {
    const list = [...(r.everyone ? [[TEAM, 'team']] : []), ...r.who.map((n) => [n, 'who'])];
    const open = r.seats && !r.everyone ? r.seats - r.who.length : 0;
    if (open > 0) list.push([`+${open} open`, 'open']); else if (!list.length && r.status === 'yes') list.push(['Nobody named yet', 'open']);
    let x = 0; let line = 0;
    font(8.5, true, C.brand);
    for (const [t, kind] of list) {
      const w = Math.min(d.getTextWidth(t) + 13, WIDE.who);
      if (x && x + w > WIDE.who) { x = 0; line++; }
      if (at !== undefined) {
        const cx = COL.who + x; const cy = at + line * 18;
        d.setLineWidth(0.7);
        if (kind === 'team') { d.setFillColor(C.navy); d.setDrawColor(C.navy); } else if (kind === 'who') { d.setFillColor('#eef4fa'); d.setDrawColor('#b7cde3'); } else { d.setFillColor(C.white); d.setDrawColor('#c99a3a'); d.setLineDashPattern([2, 1.6], 0); }
        d.roundedRect(cx, cy, w, 15, 7.5, 7.5, 'FD'); d.setLineDashPattern([], 0);
        d.setTextColor(kind === 'team' ? C.white : kind === 'who' ? C.brand : LOOK.maybe[1]); d.text(t, cx + 6.5, cy + 10.4);
      }
      x += w + 4;
    }
    return list.length ? (line + 1) * 18 - 3 : 0;
  };
  let pad = 12; // space above and below the words in a row, together
  const measure = (r) => {
    font(10.5, true, C.ink); const name = wrap(r.name, WIDE.show);
    font(8.5, false, C.ink3); const notes = wrap([r.booth, r.notes].filter(Boolean).join('. ').replace(/\.\. /g, '. '), WIDE.notes);
    const nameH = name.length * 12.5 + (r.city ? 11 : 0);
    return { name, notes, nameH, h: Math.max(nameH, notes.length * 10.8, chips(r), 16) + pad };
  };

  // How many shows land on each page at the current spacing (the same sums as the drawing below).
  const plan = () => {
    const pages = [0]; let at = 86 + 28;
    rows.forEach((r, i) => {
      const { h } = measure(r); const starts = !i || rows[i - 1].month !== r.month;
      if (at + h + (starts ? 18 : 0) > FLOOR) { pages.push(0); at = 46 + 28 + 18; } else if (starts) at += 18;
      at += h; pages[pages.length - 1]++;
    });
    return pages;
  };
  // A last page with only a few shows on it is pulled back onto the page before by setting the rows a little tighter.
  const loose = plan();
  if (loose.length > 1 && loose.at(-1) <= 5) {
    while (pad > 6 && plan().length === loose.length) pad -= 1;
    if (plan().length === loose.length) pad = 12;
  }

  // ------------------------------------------------------------ the shows
  band('Trade shows', true);
  const n = counts(rows); let kx = W - M - 38 * 420 / 127 - 36;
  for (const [num, t] of [[n.no, 'not going'], [n.maybe, 'maybe'], [n.yes, 'going']]) {
    font(10.5, false, C.onDark); kx -= d.getTextWidth(t); d.text(t, kx, 50); font(20, true, C.white); kx -= d.getTextWidth(String(num)) + 4; d.text(String(num), kx, 50); kx -= 20;
  }
  heads();
  rows.forEach((r, i) => {
    const m = measure(r); const starts = !i || rows[i - 1].month !== r.month;
    if (y + m.h + (starts ? 18 : 0) > FLOOR) { d.addPage(); band('Trade shows', false); heads(); month(r.month, !starts); } else if (starts) month(r.month);
    const off = r.status === 'no'; const mid = y + m.h / 2;
    font(10, true, off ? C.ink3 : C.ink); d.text(r.dates, COL.date, mid + 3.5);
    let ty = mid - m.nameH / 2 + 9.5;
    font(10.5, true, off ? C.ink3 : C.ink); for (const l of m.name) { d.text(l, COL.show, ty); ty += 12.5; }
    font(8.5, false, C.ink3); if (r.city) d.text(r.city, COL.show, ty - 1.5);
    const [bg, fg, ln] = LOOK[r.status] || LOOK.maybe;
    d.setFillColor(bg); d.setDrawColor(ln); d.setLineWidth(0.7); d.roundedRect(COL.st, mid - 8, 56, 16, 8, 8, 'FD');
    font(8.5, true, fg); d.text(r.attending, COL.st + 28, mid + 3, { align: 'center' });
    const ch = chips(r); if (ch) chips(r, mid - ch / 2);
    font(8.5, false, C.ink2); m.notes.forEach((l, j) => d.text(l, COL.notes, mid - m.notes.length * 10.8 / 2 + 8.3 + j * 10.8));
    y += m.h; d.setDrawColor(C.line); d.setLineWidth(0.5); d.line(M, y, W - M, y);
  });

  // ------------------------------------------------------------ people, and what is open
  const people = byPerson(rows);
  const going = rows.filter((r) => r.status === 'yes');
  // The lists have no month headings, so the year is added when the shows run over more than one.
  const years = new Set(rows.map((r) => r.month.slice(0, 4)).filter(Boolean)).size > 1;
  const when = (r) => r.dates + (years && r.month ? `${r.start ? ', ' : ' '}${r.month.slice(0, 4)}` : '');
  const span = (r) => `${r.name} (${when(r)})`;
  const todo = [
    ['Going, nobody named yet', going.filter((r) => !r.everyone && !r.who.length).map(span)],
    ['Going, more names needed', going.filter((r) => r.who.length && !r.everyone && r.seats > r.who.length).map((r) => `${span(r)}: ${r.seats - r.who.length} of ${r.seats} still open`)],
    ['Going, dates not confirmed', going.filter((r) => !r.start).map((r) => `${r.name} (${r.month ? groupName(r.month) : 'no month yet'})`)],
    ['Same person, same day', clashes(rows).map((c) => `${c.name}: ${span(c.a)} and ${span(c.b)}`)],
    ['Still deciding', rows.filter((r) => r.status === 'maybe').map(span)],
  ].filter((t) => t[1].length);
  if (people.length || todo.length) {
    const DATE = years ? 116 : 96; const gap = 28; const cw = (W - 2 * M - gap) / 2;
    const cols = [{ x: M, title: "Who's going where", list: people.map((p) => [p.name, rows.filter((r) => p.going.includes(r) || p.maybe.includes(r)).map((r) => [when(r), r.name + (r.status === 'maybe' ? ' (maybe)' : '')])]) },
      { x: M + cw + gap, title: 'Still to sort out', list: todo.map(([t, l]) => [t, l.map((v) => ['', v])]) }];
    const from = d.getNumberOfPages() + 1; const top = 46;
    const go = (p) => { while (d.getNumberOfPages() < p) { d.addPage(); band('People and open items', false); } d.setPage(p); };
    for (const c of cols) {
      // A list a little too long for its page is set tighter rather than leaving one name on a page of its own.
      font(9, false, C.ink2);
      const need = c.list.reduce((h, [, items]) => h + 25 + items.reduce((n, [w, t]) => n + wrap(t, cw - (w ? DATE : 0)).length * 11.5 + 2, 0), 0);
      const k = Math.max(0.85, Math.min(1, (FLOOR - top - 38) / need)); const LH = 11.5 * k;
      let p = from; go(p); y = top;
      const title = () => { font(13, true, C.ink); d.text(c.title, c.x, y + 26); y += 34; d.setDrawColor(C.brand); d.setLineWidth(1.2); d.line(c.x, y, c.x + cw, y); y += 4; };
      const room = (h) => { if (y + h > FLOOR) { p++; go(p); y = top; title(); return true; } return false; };
      title();
      for (const [head, items] of c.list) {
        const lay = items.map(([when, t]) => { font(9, false, C.ink2); return [when, wrap(t, cw - (when ? DATE : 0))]; });
        room(20 + (lay[0]?.[1].length || 1) * LH);
        const label = (more) => { font(10, true, C.brand); d.text(head + (more ? ' (continued)' : ''), c.x, y + 14); if (!more && items.length > 1) { const w = d.getTextWidth(head); font(9, false, C.ink3); d.text(String(items.length), c.x + w + 6, y + 14); } y += 19 * k; };
        label();
        for (const [when, ls] of lay) {
          if (room(ls.length * LH + 2 * k)) label(true);
          if (when) { font(9, true, C.ink); d.text(when, c.x, y + 8.5); }
          font(9, false, C.ink2); ls.forEach((l, j) => d.text(l, c.x + (when ? DATE : 0), y + 8.5 + j * LH)); y += ls.length * LH + 2 * k;
        }
        y += 5 * k; d.setDrawColor(C.line); d.setLineWidth(0.5); d.line(c.x, y, c.x + cw, y); y += 1;
      }
    }
  }
  const total = d.getNumberOfPages();
  for (let i = 1; i <= total; i++) { d.setPage(i); font(8, false, C.ink3); d.text(`Trade shows · ${longDate(opts.asOf)}`, M, H - 20); d.text(`Page ${i} of ${total}`, W - M, H - 20, { align: 'right' }); }
  return new Uint8Array(d.output('arraybuffer'));
}
