// Trade shows as a PDF to read, print or send, in the website's own look (Sean's pick, 22 Dec 2026):
//   first  the shows by month: dates, show and city, Going / Maybe / Not going, who is going, notes
//   last   who goes where: a dot under each person, and how many shows each has
// Colour always means something: green going, amber maybe, grey not going, red still needs people.
// Drawn on Letter portrait pages with jsPDF. Sizes below are screen pixels (816 x 1056 to a page).
import { TEAM, byMonth, counts, dayText, goes, groupName, longDate, shortNames, travelers, yearsOf } from './tradeshow-model.js';

const C = { navy: '#101c2e', blue: '#0054a0', teal: '#00b8a1', ink: '#0e1a2a', ink2: '#5b6575', ink3: '#8a929e', line: '#e3e7ec', tint: '#eef4fa', tagLine: '#b7cde3', white: '#ffffff', onDark: '#b9c6d8', red: '#b42318' };
const LABEL = { yes: ['#e3f5f1', '#00705f'], maybe: ['#fdf1d8', '#8a5a00'], no: ['#edf0f4', '#5b6575'] };
const W = 816; const H = 1056; const M = 44; const FLOOR = H - 42; const K = 0.75; // points in a pixel

/** The PDF as bytes. opts: { asOf, scope, logo: PNG bytes, fonts: { medium, bold } as base64 }. */
export function tradeShowPdf(rows, opts, JsPDF) {
  const d = new JsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  d.addFileToVFS('u-m.ttf', opts.fonts.medium); d.addFont('u-m.ttf', 'Urbanist', 'normal');
  d.addFileToVFS('u-b.ttf', opts.fonts.bold); d.addFont('u-b.ttf', 'Urbanist', 'bold');
  const years = yearsOf(rows); const title = `Trade shows${years ? ` ${years}` : ''}`; const n = counts(rows);
  d.setProperties({ title, author: 'Advanced Navigation America' });

  let dry = false; // true while a layout is only being measured
  const font = (size, bold, color = C.ink) => { d.setFont('Urbanist', bold ? 'bold' : 'normal'); d.setFontSize(size * K); d.setTextColor(color); };
  const wide = (t) => d.getTextWidth(String(t)) / K;
  const text = (t, x, y, align = 'left') => { if (!dry) d.text(String(t), x * K, y * K, { align }); };
  const wrap = (t, w) => (t ? d.splitTextToSize(String(t), w * K) : []);
  const box = (x, y, w, h, r, fill, line) => { if (dry) return; if (fill) d.setFillColor(fill); if (line) { d.setDrawColor(line); d.setLineWidth(0.8 * K); } d.roundedRect(x * K, y * K, w * K, h * K, r * K, r * K, fill && line ? 'FD' : fill ? 'F' : 'S'); };
  const rule = (x1, x2, y, color, w = 1) => { if (dry) return; d.setDrawColor(color); d.setLineWidth(w * K); d.line(x1 * K, y * K, x2 * K, y * K); };
  /** The text cut to a width with "…" when it is too long. */
  const fit = (t, w) => { let s = String(t); if (wide(s) <= w) return s; while (s && wide(`${s}…`) > w) s = s.slice(0, -1); return `${s.trimEnd()}…`; };
  /** A rounded label; returns its width. */
  const tag = (t, x, mid, fill, line, color) => { font(11.5, true, color); const w = wide(t) + 18; box(x, mid - 9.5, w, 19, 9.5, fill, line); text(t, x + 9, mid + 4); return w; };

  const header = (words, tally) => {
    if (dry) return;
    d.setFillColor(C.navy); d.rect(0, 0, W * K, 84 * K, 'F'); d.setFillColor(C.teal); d.rect(0, 84 * K, W * K, 3 * K, 'F');
    const lh = 42; const lw = lh * 420 / 127; if (opts.logo) d.addImage(opts.logo, 'PNG', M * K, 21 * K, lw * K, lh * K, 'logo', 'FAST');
    const x = M + lw + 22; d.setDrawColor('#3a475a'); d.setLineWidth(0.8); d.line(x * K, 25 * K, x * K, 59 * K);
    font(24, true, C.white); text(words, x + 22, 51);
    let r = W - M;
    for (const [num, t] of tally) { font(13, false, C.onDark); text(t, r, 50, 'right'); r -= wide(t) + 5; font(20, true, C.white); text(num, r, 50, 'right'); r -= wide(num) + 18; }
  };
  const tally = [[n.no, 'not going'], [n.maybe, 'maybe'], [n.yes, 'going']].filter((t) => t[0]);
  const months = byMonth(rows); const manyYears = years.includes('–');
  const monthName = (g) => (g ? (manyYears ? groupName(g) : groupName(g).slice(0, -5)) : 'No dates yet');

  // ------------------------------------------------------------ the shows, month by month
  const TOP = 102; const X = { day: M + 12, show: M + 88, label: M + 420, who: M + 506 }; const WHO = W - M - X.who - 4;
  const lay = (r) => {
    font(13, true); const name = wrap(r.name, X.label - X.show - 10); font(11.5, false); const city = wrap(r.city, X.label - X.show - 10);
    // Name tags run on to a second line when they do not fit.
    const tags = [...(r.everyone ? [TEAM] : []), ...r.people].map((t) => ({ t, team: t === TEAM && r.everyone }));
    if (r.nobody) tags.push({ t: 'No one yet', need: true }); if (r.more) tags.push({ t: `+${r.more} needed`, need: true });
    let x = 0; let line = 0;
    for (const g of tags) { font(11.5, true); g.w = wide(g.t) + (g.need ? 0 : 18); if (x && x + g.w > WHO) { x = 0; line++; } g.x = x; g.line = line; x += g.w + 5; }
    font(10.5, false); const notes = wrap(r.notes, WHO);
    const right = (tags.length ? (line + 1) * 22 : 0) + notes.length * 13;
    return { r, name, city, tags, notes, right, left: name.length * 16 + city.length * 15 };
  };
  const all = months.map(([g, list]) => [g, list.map(lay)]);
  const BAND = 26; const GAP = 9;
  /** Draws the list with this much air around each row, and returns the number of pages it takes. */
  const list = (pad) => {
    let page = 1; let y = TOP; header(title, tally);
    const next = () => { page++; if (!dry) d.addPage(); header(title, tally); y = TOP; };
    const band = (words) => { box(M, y, W - 2 * M, BAND, 6, C.tint); font(13.5, true, C.blue); text(words, X.day, y + 17.5); y += BAND + 1; };
    for (const [g, items] of all) {
      const h = (i) => Math.max(i.left, i.right) + pad * 2; const total = BAND + items.reduce((t, i) => t + h(i), 0);
      // A month is not cut in two when that only leaves a little of the page empty.
      if (y > TOP && y + total > FLOOR && (y + BAND + h(items[0]) > FLOOR || (y > FLOOR * 0.7 && total < FLOOR - TOP))) next();
      band(monthName(g));
      for (const i of items) {
        const rh = h(i); if (y + rh > FLOOR) { next(); band(`${monthName(g)}, continued`); }
        const { r } = i; const mid = y + rh / 2; const off = r.status === 'no';
        font(14, true, off ? C.ink3 : C.ink); text(dayText(r), X.day, mid + 5);
        let ty = mid - i.left / 2 + 12.5; font(13, true, off ? C.ink3 : C.ink); for (const t of i.name) { text(t, X.show, ty); ty += 16; }
        ty -= 0.5; font(11.5, false, off ? C.ink3 : C.ink2); for (const t of i.city) { text(t, X.show, ty); ty += 15; }
        tag(r.attending, X.label, mid, LABEL[r.status][0], null, LABEL[r.status][1]);
        const top = mid - i.right / 2;
        for (const t of i.tags) {
          const at = top + t.line * 22 + 11;
          if (t.need) { font(11.5, true, C.red); text(t.t, X.who + t.x, at + 4); } else tag(t.t, X.who + t.x, at, t.team ? C.navy : C.white, t.team ? C.navy : C.tagLine, t.team ? C.white : C.blue);
        }
        let ny = top + i.right - i.notes.length * 13 + 9.5; font(10.5, false, C.ink2); for (const t of i.notes) { text(t, X.who, ny); ny += 13; }
        y += rh; rule(M, W - M, y, C.line);
      }
      y += GAP;
    }
    return page;
  };
  // As much air as the page count allows: a tighter list only when it saves a page.
  dry = true; const airs = [7, 6, 5, 4]; const pages = airs.map(list); dry = false;
  list(airs[pages.indexOf(Math.min(...pages))]);

  // ------------------------------------------------------------ who goes where
  const people = travelers(rows);
  if (people.length || rows.some((r) => r.everyone)) {
    const cols = people.length ? people : [TEAM]; const short = shortNames(cols); const NEED = 58; const DAY = 64;
    const cw = Math.min(34.5, 390 / cols.length); const right = W - M + 14; const left = M - 14; const gx = right - NEED - cw * cols.length; const sx = left + DAY;
    const MON = 19;
    // Rows close up a little when that keeps everything on one page.
    const even = (FLOOR - 119 - 26 - MON * months.length) / rows.length; const ROW = even >= 18 ? Math.min(22, even) : 20; let y = 0;
    const start = () => {
      d.addPage(); header('Who goes where', tally); y = 112;
      font(11.5, true); text('Date and show', left, y);
      // Names stand upright only while they fit over their column.
      const size = Math.min(11.5, ...cols.map((p) => 11.5 * (cw - 3) / wide(short[p])));
      if (size >= 8) { font(size, true); cols.forEach((p, i) => text(short[p], gx + cw * (i + 0.5), y, 'center')); }
      else { y += 46; font(10, true); cols.forEach((p, i) => d.text(fit(short[p], 66), (gx + cw * (i + 0.5) + 4) * K, y * K, { angle: 90 })); }
      font(11.5, true); text('Still need', right, y, 'right'); y += 7; rule(left, right, y, C.navy, 2);
    };
    start();
    for (const [g, items] of months) {
      if (y + MON + ROW > FLOOR) start();
      font(12, true, C.blue); text(monthName(g), left, y + 14.5); y += MON; rule(left, right, y, C.tagLine);
      for (const r of items) {
        if (y + ROW > FLOOR) start();
        const off = r.status === 'no'; const base = y + ROW / 2 + 4.2; const end = gx + cw * cols.length;
        font(12, true, off ? C.ink3 : C.ink); text(dayText(r), left, base);
        font(11.7, true, off ? C.ink3 : C.ink); const name = fit(r.name, gx - sx - 6); text(name, sx, base); const cx = sx + wide(name) + 6;
        font(9.8, false, off ? C.ink3 : C.ink2); if (cx + wide(r.city) < gx - 2) text(r.city, cx, base); // the list has every city
        if (r.status !== 'yes') { const [bg, fg] = LABEL[r.status]; d.setFillColor(bg); d.rect(gx * K, y * K, (end - gx) * K, ROW * K, 'F'); font(11, true, fg); const who = r.people.map((p) => short[p]).join(', '); text(fit(who ? `${r.attending}: ${who}` : r.attending, end - gx - 8), (gx + end) / 2, base, 'center'); }
        else {
          d.setDrawColor(C.line); d.setLineWidth(0.6 * K); for (let i = 0; i <= cols.length; i++) d.line((gx + cw * i) * K, y * K, (gx + cw * i) * K, (y + ROW) * K);
          if (r.everyone) { box(gx + 6, y + 3, end - gx - 12, ROW - 6, (ROW - 6) / 2, C.blue); font(10.5, true, C.white); text(TEAM, (gx + end) / 2, y + ROW / 2 + 3.8, 'center'); }
          else cols.forEach((p, i) => { if (goes(r, p)) { d.setFillColor(C.blue); d.circle((gx + cw * (i + 0.5)) * K, (y + ROW / 2) * K, Math.min(6.5, cw / 2 - 2) * K, 'F'); } });
          font(11, true, C.red); if (r.nobody || r.more) text(r.nobody ? 'No one yet' : `${r.more} more`, right, base, 'right');
        }
        y += ROW; rule(left, right, y, C.line);
      }
    }
    if (people.length) {
      if (y + 25 > FLOOR) start();
      rule(left, right, y, C.navy, 2); font(12, true); text(rows.some((r) => r.everyone) ? `Shows per person, counting the ${TEAM.toLowerCase()} ones` : 'Shows per person', left, y + 18);
      cols.forEach((p, i) => text(rows.filter((r) => goes(r, p)).length, gx + cw * (i + 0.5), y + 18, 'center'));
    }
  }

  const total = d.getNumberOfPages();
  for (let i = 1; i <= total; i++) { d.setPage(i); font(10.5, false, C.ink2); text(`${opts.scope} · as of ${longDate(opts.asOf)}`, M, H - 20); text(`Page ${i} of ${total}`, W - M, H - 20, 'right'); }
  return new Uint8Array(d.output('arraybuffer'));
}
