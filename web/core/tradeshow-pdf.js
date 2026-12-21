// Trade shows as a PDF to read, print or send (Sean, 21 Dec 2026). Built around what a reader asks, in order:
//   page 1  Where are we going this year?      a year planner, every show on one page
//   page 2  Who is traveling, and what is left to do?
//   page 3  The details: city, answer, names and notes in one tight table
// Drawn straight onto Letter landscape pages with jsPDF, loaded only when someone asks for the PDF.
import { TEAM, attention, byPerson, counts, dayText, daysOf, groupName, longDate, monthSpan, shortNames } from './tradeshow-model.js';

const C = { navy: '#101c2e', brand: '#0054a0', teal: '#00b8a1', ink: '#0e1a2a', ink2: '#4d576b', ink3: '#7a8494', line: '#dde2e8', card: '#f5f7fa', white: '#ffffff', onDark: '#b9c6d8', amber: '#d9922b', amberInk: '#8a5a00', amberBg: '#fdf6e7' };
const W = 792; const H = 612; const M = 32; const FLOOR = H - 34;

/** The PDF as bytes. opts: { asOf, scope, logo: PNG bytes, fonts: { medium, bold } as base64 }. */
export function tradeShowPdf(rows, opts, JsPDF) {
  const d = new JsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape', compress: true, putOnlyUsedFonts: true });
  d.addFileToVFS('u-m.ttf', opts.fonts.medium); d.addFont('u-m.ttf', 'Urbanist', 'normal');
  d.addFileToVFS('u-b.ttf', opts.fonts.bold); d.addFont('u-b.ttf', 'Urbanist', 'bold');
  d.setProperties({ title: 'Trade shows', author: 'Advanced Navigation America' });
  const font = (size, bold, color) => { d.setFont('Urbanist', bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(color); };
  const wrap = (t, w) => (t ? d.splitTextToSize(String(t), w) : []);
  const short = shortNames([...new Set(rows.flatMap((r) => r.who))]);
  const n = counts(rows); const live = rows.filter((r) => r.status !== 'no');
  const names = (r) => (r.everyone ? [TEAM] : []).concat(r.who.map((x) => short[x])).join(', ');
  const open = (r) => (r.status === 'yes' && r.seats && !r.everyone && r.who.length ? Math.max(0, r.seats - r.who.length) : 0);

  const BAND = 58;
  const band = (title, sub, tally) => {
    d.setFillColor(C.navy); d.rect(0, 0, W, BAND, 'F'); d.setFillColor(C.teal); d.rect(0, BAND, W, 2, 'F');
    font(19, true, C.white); d.text(title, M, 29); font(9.5, false, C.onDark); d.text(sub, M, 44);
    const lh = 32; const lw = lh * 420 / 127; if (opts.logo) d.addImage(opts.logo, 'PNG', W - M - lw, (BAND - lh) / 2, lw, lh, 'logo', 'FAST');
    let x = W - M - lw - 30;
    for (const [num, t] of tally || []) { font(9.5, false, C.onDark); x -= d.getTextWidth(t); d.text(t, x, 37); font(20, true, C.white); x -= d.getTextWidth(String(num)) + 5; d.text(String(num), x, 37); x -= 20; }
  };

  // ------------------------------------------------------------ page 1: the year
  const span = monthSpan(live); const tbd = live.filter((r) => !r.month);
  // Quiet months are kept while the whole year fits twelve boxes; otherwise only months with a show get one.
  let boxes = [...span, ...(tbd.length ? [''] : [])];
  if (boxes.length > 12) boxes = boxes.filter((g) => live.some((r) => r.month === g));
  const GAP = 10; const COLS = 4; const bw = (W - 2 * M - GAP * (COLS - 1)) / COLS; const DAY = 34;
  const drawShow = (r, x, y, k, draw) => {
    const color = r.status === 'yes' ? C.teal : C.amber;
    font(9.6 * k, true, C.ink); const day = dayText(r); const wide = r.start && day.length > 5; // "29 – Dec 3" takes its own line
    const nm = wrap(r.name, bw - DAY - 20);
    const who = names(r); const o = open(r);
    const line2 = [r.city, who + (o ? ` +${o} open` : '')].filter(Boolean).join('  ·  ');
    font(8 * k, false, C.ink2); const small = wrap(line2, bw - DAY - 20);
    const missing = r.status === 'yes' && !who;
    const h = (nm.length * 11 + small.length * 9.6 + (missing ? 9.6 : 0) + (wide ? 11 : 0)) * k;
    if (draw) {
      d.setFillColor(color); if (r.status === 'yes') d.roundedRect(x + 8, y, 3, h, 1.5, 1.5, 'F'); else { d.setDrawColor(color); d.setLineWidth(0.8); d.roundedRect(x + 8.4, y + 0.4, 2.2, h - 0.8, 1.1, 1.1, 'S'); }
      let ty = y + 8.4 * k;
      font(9.6 * k, true, r.status === 'yes' ? C.brand : C.amberInk); d.text(day, x + 16, ty); if (wide) ty += 11 * k;
      font(9.6 * k, true, C.ink); for (const l of nm) { d.text(l, x + 14 + DAY, ty); ty += 11 * k; }
      font(8 * k, false, C.ink2); for (const l of small) { d.text(l, x + 14 + DAY, ty - 0.6); ty += 9.6 * k; }
      if (missing) { font(8 * k, true, C.amberInk); d.text('Nobody named yet', x + 14 + DAY, ty - 0.6); }
    }
    return h;
  };
  const HEAD = 21; const boxH = (g, k) => HEAD + 7 + Math.max(16, live.filter((r) => r.month === g).reduce((h, r) => h + drawShow(r, 0, 0, k) + 7 * k, 0));
  const lines = []; for (let i = 0; i < boxes.length; i += COLS) lines.push(boxes.slice(i, i + COLS));
  const top = BAND + 34; const room = FLOOR - top;
  let k = 1; const need = () => lines.reduce((h, l) => h + Math.max(...l.map((g) => boxH(g, k))) + GAP, -GAP);
  while (lines.length <= 3 && need() > room && k > 0.8) k -= 0.02;
  const title = 'Trade show planner'; const sub = `${opts.scope} · as of ${longDate(opts.asOf)}`;
  const legend = () => {
    let x = M; const y = BAND + 20;
    for (const [t, kind] of [['Going', 'yes'], ['Maybe, still deciding', 'maybe']]) {
      if (kind === 'yes') { d.setFillColor(C.teal); d.roundedRect(x, y - 7, 3, 9, 1.5, 1.5, 'F'); } else { d.setDrawColor(C.amber); d.setLineWidth(0.8); d.roundedRect(x + 0.4, y - 6.6, 2.2, 8.2, 1.1, 1.1, 'S'); }
      font(8.5, true, C.ink2); d.text(t, x + 8, y); x += d.getTextWidth(t) + 26;
    }
    const no = rows.filter((r) => r.status === 'no');
    if (no.length) { font(8.5, false, C.ink3); const t = `Not going: ${no.map((r) => r.name).join(', ')}`; d.text(wrap(t, W - M - x)[0] + (wrap(t, W - M - x).length > 1 ? '…' : ''), W - M, y, { align: 'right' }); }
  };
  const planner = () => { band(title, sub, [[n.no, 'not going'], [n.maybe, 'maybe'], [n.yes, 'going']]); legend(); };
  planner(); let y = top;
  const spare = lines.length ? Math.max(0, Math.min(26, (room - need()) / lines.length)) : 0; // fill the page evenly
  for (const l of lines) {
    const h = Math.max(...l.map((g) => boxH(g, k))) + spare;
    if (y > top && y + h - spare > FLOOR + 1) { d.addPage(); planner(); y = top; }
    l.forEach((g, i) => {
      const x = M + i * (bw + GAP); const list = live.filter((r) => r.month === g);
      d.setFillColor(C.card); d.setDrawColor(C.line); d.setLineWidth(0.7); d.roundedRect(x, y, bw, h, 5, 5, 'FD');
      font(11, true, list.length ? C.navy : C.ink3); d.text(g ? groupName(g) : 'No dates yet', x + 9, y + 15);
      if (list.length) { font(8.5, true, C.ink3); d.text(String(list.length), x + bw - 9, y + 15, { align: 'right' }); }
      let ty = y + HEAD + 4; for (const r of list) ty += drawShow(r, x, ty, k, true) + 7 * k;
      if (!list.length) { font(8.5, false, C.ink3); d.text('No shows', x + 9, ty + 7); }
    });
    y += h + GAP;
  }

  // ------------------------------------------------------------ page 2: people, and what is left to do
  const people = byPerson(rows); const team = people.find((p) => p.name === TEAM); const todo = attention(rows);
  if (people.length || todo.length) {
    const first = d.getNumberOfPages() + 1; const PT = BAND + 18;
    const go = (p) => { while (d.getNumberOfPages() < p) { d.addPage(); band('Who is traveling', 'And what is still open', null); } d.setPage(p); };
    const RW = 250; const LW = W - 2 * M - RW - 20; const CW = (LW - GAP) / 2;
    // Person cards, two across, each put under the shorter column.
    const load = (p) => p.going.reduce((t, r) => t + daysOf(r), 0);
    const lay = (p) => { const list = rows.filter((r) => p.going.includes(r) || p.maybe.includes(r)); font(8.8, false, C.ink); return list.map((r) => ({ r, t: wrap(r.name + (r.status === 'maybe' ? ' (maybe)' : ''), CW - 92) })); };
    const heightOf = (l) => 27 + l.reduce((h, i) => h + i.t.length * 11 + 2.5, 0) + 5;
    const col = [{ p: first, y: PT }, { p: first, y: PT }];
    for (const p of [...(team ? [team] : []), ...people.filter((q) => q !== team).sort((a, b) => b.going.length - a.going.length || a.name.localeCompare(b.name))]) {
      const items = lay(p); const h = Math.min(heightOf(items), FLOOR - PT);
      const c = col[0].p < col[1].p || (col[0].p === col[1].p && col[0].y <= col[1].y) ? 0 : 1; const at = col[c];
      if (at.y + h > FLOOR) { at.p++; at.y = PT; }
      go(at.p); const x = M + c * (CW + GAP); const isTeam = p === team;
      d.setFillColor(isTeam ? C.navy : C.card); d.setDrawColor(isTeam ? C.navy : C.line); d.setLineWidth(0.7); d.roundedRect(x, at.y, CW, h, 5, 5, 'FD');
      font(11, true, isTeam ? C.white : C.navy); d.text(p.name, x + 10, at.y + 16);
      const days = load(p); const dated = p.going.filter((r) => r.start).length;
      font(8.5, false, isTeam ? C.onDark : C.ink3);
      d.text(`${p.going.length} show${p.going.length === 1 ? '' : 's'}${days ? ` · ${days}${dated < p.going.length ? '+' : ''} day${days === 1 ? '' : 's'}` : ''}`, x + CW - 10, at.y + 16, { align: 'right' });
      let ty = at.y + 32;
      for (const { r, t } of items) { font(8.8, true, isTeam ? C.white : r.status === 'yes' ? C.brand : C.amberInk); d.text(r.start ? r.dates : r.month ? `${r.dates.slice(0, 3)}, TBD` : 'TBD', x + 10, ty); font(8.8, false, isTeam ? C.white : C.ink); t.forEach((s, j) => d.text(s, x + 82, ty + j * 11)); ty += t.length * 11 + 2.5; }
      at.y += h + GAP;
    }
    // The to-do list, down the right side.
    let p = first; go(p); y = PT; const x = W - M - RW;
    const head = (more) => { font(12.5, true, C.ink); d.text(more ? 'Needs attention (continued)' : 'Needs attention', x, y + 12); if (!more) { font(9, true, C.amberInk); d.text(String(todo.length), W - M, y + 12, { align: 'right' }); } y += 18; d.setDrawColor(C.amber); d.setLineWidth(1.2); d.line(x, y, W - M, y); y += 5; };
    head();
    if (!todo.length) { font(9.5, false, C.ink2); d.text('Nothing. Every show we are going to has names and dates.', x, y + 12); y += 20; }
    for (const a of todo) {
      font(9.5, true, C.ink); const l1 = wrap(a.title, RW - 18); font(8.5, false, C.ink2); const l2 = wrap(a.text, RW - 18);
      const h = l1.length * 11.5 + l2.length * 10.4 + 9;
      if (y + h > FLOOR) { p++; go(p); y = PT; head(true); }
      d.setDrawColor(C.ink3); d.setLineWidth(0.8); d.roundedRect(x, y + 3.5, 8, 8, 1.5, 1.5, 'S'); // a box to tick on paper
      let ty = y + 11; font(9.5, true, C.ink); for (const t of l1) { d.text(t, x + 16, ty); ty += 11.5; } font(8.5, false, C.ink2); for (const t of l2) { d.text(t, x + 16, ty - 0.5); ty += 10.4; }
      y += h; d.setDrawColor(C.line); d.setLineWidth(0.5); d.line(x, y, W - M, y); y += 1;
    }
    const maybe = rows.filter((r) => r.status === 'maybe');
    if (maybe.length) {
      const next = maybe[0]; font(9, false, C.amberInk);
      const t = wrap(`${maybe.length} show${maybe.length === 1 ? ' is' : 's are'} still a maybe. The first is ${next.name} (${next.dates}).`, RW - 20); const h = t.length * 11.5 + 13;
      if (y + 10 + h > FLOOR) { p++; go(p); y = PT; }
      y += 10; d.setFillColor(C.amberBg); d.setDrawColor('#ecd39a'); d.setLineWidth(0.7); d.roundedRect(x, y, RW, h, 5, 5, 'FD'); t.forEach((s, j) => d.text(s, x + 10, y + 15 + j * 11.5));
    }
  }

  // ------------------------------------------------------------ page 3: the details
  const COL = [['DATES', M + 6, 82], ['SHOW', M + 90, 222], ['CITY', M + 316, 88], ['STATUS', M + 408, 48], ['WHO IS GOING', M + 460, 108], ['NOTES', M + 572, W - 2 * M - 578]];
  const start = () => { d.addPage(); band('All shows', sub, null); y = BAND + 18; font(7.5, true, C.ink3); for (const [t, x] of COL) d.text(t, x, y, { charSpace: 0.4 }); y += 6; };
  const setup = (r) => {
    font(8.8, true, C.ink); const a = wrap(r.name, COL[1][2]); font(8.2, false, C.ink); const b = wrap(r.city, COL[2][2]);
    const o = open(r); const who = wrap((names(r) || (r.status === 'yes' ? 'Nobody named yet' : '')) + (o ? ` (+${o} open)` : ''), COL[4][2]);
    const notes = wrap([r.booth && `${r.booth}.`, r.notes].filter(Boolean).join(' '), COL[5][2]);
    return { a, b, who, notes, rows: Math.max(a.length, b.length, who.length, notes.length) };
  };
  const all = rows.map((r) => ({ r, c: setup(r) }));
  // One page when that is possible at a readable spacing.
  const text = all.reduce((t, x) => t + x.c.rows * 9.6, 0); const pad = Math.max(3.4, Math.min(8, (FLOOR - BAND - 26 - text) / Math.max(1, all.length)));
  if (all.length) start();
  all.forEach(({ r, c }, i) => {
    const h = c.rows * 9.6 + pad; if (y + h > FLOOR + 2) start();
    if (!i || all[i - 1].r.month !== r.month) { d.setDrawColor(C.brand); d.setLineWidth(0.8); d.line(M, y, W - M, y); } else { d.setDrawColor(C.line); d.setLineWidth(0.5); d.line(M, y, W - M, y); }
    const off = r.status === 'no'; const ty = y + pad / 2 + 7.4; const put = (ls, j) => ls.forEach((t, q) => d.text(t, COL[j][1], ty + q * 9.6));
    font(8.8, true, off ? C.ink3 : C.ink); put([r.dates], 0); put(c.a, 1);
    font(8.2, false, off ? C.ink3 : C.ink2); put(c.b, 2); put(c.notes, 5);
    font(8.2, true, r.status === 'yes' ? '#00806f' : off ? C.ink3 : C.amberInk); put([r.attending], 3);
    font(8.2, false, r.status === 'yes' && !names(r) ? C.amberInk : C.ink); put(c.who, 4);
    y += h;
  });
  const total = d.getNumberOfPages();
  for (let i = 1; i <= total; i++) { d.setPage(i); font(8, false, C.ink3); d.text(`Advanced Navigation America · Trade shows · ${longDate(opts.asOf)}`, M, H - 15); d.text(`Page ${i} of ${total}`, W - M, H - 15, { align: 'right' }); }
  return new Uint8Array(d.output('arraybuffer'));
}
