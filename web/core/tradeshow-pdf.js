// Trade shows as a PDF to read, print or send (Sean, 22 Dec 2026: useful and informative, nothing decorative).
// One plain table, split by the answer people look for first: Going, then Maybe, then Not going, each in date order.
// Black type on white in Helvetica. The only colour is red, for a show we are going to that still needs people.
import { STATUS, counts, longDate, yearsOf } from './tradeshow-model.js';

const INK = '#111111'; const GREY = '#555555'; const RED = '#b00020';
const W = 792; const H = 612; const M = 36; const FLOOR = H - 36;
const COLS = [['Dates', 88], ['Show', 240], ['City', 104], ["Who's going", 144], ['Notes', 144]]; // adds up to W - 2 * M
// Helvetica in a PDF knows Western European letters only; any other letter loses its accent, or becomes "?".
const WIN = /[^\x20-\x7e\xa0-\xff–—‘’“”•…€ŒœŠšŽžŸ]/g;
const plain = (t) => String(t ?? '').replace(/Ł/g, 'L').replace(/ł/g, 'l').replace(WIN, (c) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(WIN, '?'));

/** The PDF as bytes. opts: { asOf: 'YYYY-MM-DD', scope: what the page was showing }. */
export function tradeShowPdf(rows, opts, JsPDF) {
  const d = new JsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape', compress: true });
  const years = yearsOf(rows); const title = `Trade shows${years ? ` ${years}` : ''}`; const n = counts(rows); const long = years.includes('–');
  d.setProperties({ title, author: 'Advanced Navigation' });
  const font = (size, bold, color = INK) => { d.setFont('helvetica', bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(color); };
  const rule = (y, w, color) => { d.setLineWidth(w); d.setDrawColor(color); d.line(M, y, W - M, y); };
  const year = (r) => (long && r.month && r.start ? `, ${(r.end || r.start).slice(0, 4)}` : ''); // said only when it is not the same for every show

  let size; let lead; let pad;
  const measure = (r) => {
    const cells = [r.dates + year(r), r.name, r.city, r.who, r.notes].map((t, i) => { font(size, i === 1); return t ? d.splitTextToSize(plain(t), COLS[i][1] - 10) : []; });
    return { r, cells, h: Math.max(...cells.map((c) => c.length)) * lead + pad * 2 };
  };
  let y = M + 14;
  font(18, true); d.text(plain(title), M, y); y += 17;
  font(10.5, false, GREY); d.text(plain(`${opts.scope}, as of ${longDate(opts.asOf)}. ${n.yes} going, ${n.maybe} maybe, ${n.no} not going.`), M, y); y += 26;

  const TOP = M + 12; const HEAD = 38;
  const heading = (text) => {
    font(13, true); d.text(text, M, y); y += 17;
    let x = M; font(9, true, GREY); for (const [t, w] of COLS) { d.text(t, x, y); x += w; } y += 5; rule(y, 1, INK);
  };
  // The largest type that keeps the shows we are going to on the first page.
  for (size of [10.5, 10, 9.5, 9]) {
    lead = size * 1.2; pad = size * 0.4;
    if (y + HEAD + rows.filter((r) => r.status === 'yes').reduce((t, r) => t + measure(r).h, 0) <= FLOOR) break;
  }
  STATUS.forEach(([key, label]) => {
    const list = rows.filter((r) => r.status === key).map(measure); if (!list.length) return;
    const tall = HEAD + list.reduce((t, l) => t + l.h, 0);
    // A list that fits on a page of its own is never cut in two.
    if (y + tall > FLOOR && y > TOP && (tall <= FLOOR - TOP || y + HEAD + list[0].h > FLOOR)) { d.addPage(); y = TOP; }
    heading(`${label} (${list.length})`);
    for (const { r, cells, h } of list) {
      if (y + h > FLOOR) { d.addPage(); y = TOP; heading(`${label}, continued`); }
      let x = M;
      cells.forEach((c, i) => { font(size, i === 1, i === 3 && r.gap ? RED : INK); c.forEach((t, j) => d.text(t, x, y + pad + size * 0.9 + j * lead)); x += COLS[i][1]; });
      y += h; rule(y, 0.4, '#c4c4c4');
    }
    y += 28;
  });
  const total = d.getNumberOfPages();
  for (let i = 1; i <= total; i++) { d.setPage(i); font(8.5, false, GREY); d.text(`Advanced Navigation, ${title}`.replace(', T', ', t'), M, H - 20); d.text(`Page ${i} of ${total}`, W - M, H - 20, { align: 'right' }); }
  return new Uint8Array(d.output('arraybuffer'));
}
