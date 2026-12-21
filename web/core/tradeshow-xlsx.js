// Trade shows as an Excel workbook people can work in (Sean, 21 Dec 2026). Built around what a reader asks:
//   Sheet 1 "Travel board": people down the side, months across, each box the shows that person is going to.
//     On top, the counts and the next show; underneath, what still needs doing. All of it is formulas.
//   Sheet 2 "Shows": the one place to edit. Real dates, pick lists, and a tick column for each person, so
//     changing who goes is one click and nobody has to type or spell a name.
// Written as plain sheet XML with JSZip (already on the site), so there is no spreadsheet library to load.
import { TEAM, STATUS, BOOTH, counts, dayText, daysOf, longDate, monthSpan, shortNames } from './tradeshow-model.js';
import { excelSerial } from './xlsx.js';

const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const T = 'TradeShows'; const TICK = '✓';
const letter = (n) => (n > 26 ? String.fromCharCode(64 + Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

// ------------------------------------------------------------------ styles
const FONTS = [
  '<sz val="11"/><color rgb="FF0E1A2A"/>', // 0 normal
  '<b/><sz val="22"/><color rgb="FFFFFFFF"/>', // 1 title
  '<sz val="11"/><color rgb="FFB9C6D8"/>', // 2 on navy
  '<b/><sz val="11"/><color rgb="FFFFFFFF"/>', // 3 header
  '<b/><sz val="11"/><color rgb="FF0E1A2A"/>', // 4 bold
  '<sz val="10"/><color rgb="FF4D576B"/>', // 5 quiet
  '<b/><sz val="11"/><color rgb="FF8A5A00"/>', // 6 still needed
  '<b/><sz val="22"/><color rgb="FF0054A0"/>', // 7 big number
  '<b/><sz val="14"/><color rgb="FF00806F"/>', // 8 tick
  '<b/><sz val="14"/><color rgb="FF0E1A2A"/>', // 9 section title, next show
  '<sz val="10"/><color rgb="FF0E1A2A"/>', // 10 board text
  '<b/><sz val="10"/><color rgb="FFFFFFFF"/>', // 11 board text on navy
];
const FILLS = ['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>', ...['FF101C2E', 'FF0054A0', 'FFF1F4F8', 'FFFDF6E7'].map((c) => `<patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill>`)];
const side = (n, c) => `<${n} style="thin"><color rgb="${c}"/></${n}>`;
const BORDERS = ['<left/><right/><top/><bottom/><diagonal/>', `<left/><right/><top/>${side('bottom', 'FFDDE2E8')}<diagonal/>`, `${['left', 'right', 'top', 'bottom'].map((n) => side(n, 'FFDDE2E8')).join('')}<diagonal/>`, '<left/><right/><top/><bottom style="medium"><color rgb="FFD9922B"/></bottom><diagonal/>'];
const XF = []; const xfAt = {};
/** Style number for a look, added the first time it is used. */
function style({ font = 0, fill = 0, border = 0, fmt = 0, h = '', v = 'center', wrap = false, indent = 0 }) {
  const k = JSON.stringify([font, fill, border, fmt, h, v, wrap, indent]);
  if (!(k in xfAt)) {
    xfAt[k] = XF.length;
    XF.push(`<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment${h ? ` horizontal="${h}"` : ''} vertical="${v}"${wrap ? ' wrapText="1"' : ''}${indent ? ` indent="${indent}"` : ''}/></xf>`);
  }
  return xfAt[k];
}
style({ v: 'bottom' }); // number 0 is every untouched cell
const L = { h: 'left', indent: 1 };
const S = {
  title: style({ font: 1, fill: 2, ...L }), sub: style({ font: 2, fill: 2, ...L, v: 'top' }), navy: style({ fill: 2 }), tip: style({ font: 5, ...L }),
  big: style({ font: 7, fill: 4, ...L, v: 'bottom' }), tint: style({ fill: 4 }), label: style({ font: 5, fill: 4, ...L, v: 'top' }), next: style({ font: 9, fill: 4, ...L, v: 'bottom' }),
  head: style({ font: 3, fill: 3, border: 1, ...L, wrap: true }), headC: style({ font: 3, fill: 3, border: 1, h: 'center', wrap: true }), headM: style({ font: 3, fill: 3, border: 2, h: 'center', fmt: 165 }),
  month: style({ border: 1, fmt: 165, ...L, font: 5 }), date: style({ border: 1, fmt: 164, ...L }), bold: style({ font: 4, border: 1, ...L, wrap: true }), text: style({ border: 1, ...L, wrap: true }),
  pick: style({ font: 4, border: 1, h: 'center' }), tick: style({ font: 8, border: 2, h: 'center' }), num: style({ border: 1, h: 'center' }), need: style({ font: 6, border: 1, ...L, wrap: true }), notes: style({ font: 5, border: 1, ...L, wrap: true }),
  name: style({ font: 4, border: 2, ...L, wrap: true }), count: style({ font: 4, border: 2, h: 'center', fmt: 166 }), box: style({ font: 10, border: 2, ...L, wrap: true }),
  teamName: style({ font: 3, fill: 2, border: 2, ...L, wrap: true }), teamCount: style({ font: 3, fill: 2, border: 2, h: 'center', fmt: 166 }), teamBox: style({ font: 11, fill: 2, border: 2, ...L, wrap: true }),
  maybeName: style({ font: 6, fill: 5, border: 2, ...L, wrap: true }), maybeCount: style({ font: 6, fill: 5, border: 2, h: 'center', fmt: 166 }), maybeBox: style({ font: 10, fill: 5, border: 2, ...L, wrap: true }),
  section: style({ font: 9, border: 3, ...L }), rule: style({ border: 3 }),
};
const dxf = (font, fill, extra = '') => `<dxf>${font ? `<font>${font}</font>` : ''}${fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor rgb="${fill}"/></patternFill></fill>` : ''}${extra}</dxf>`;
const DXFS = [
  dxf('<b/><color rgb="FF00806F"/>', 'FFDDF3EE'), dxf('<b/><color rgb="FF8A5A00"/>', 'FFFBEFD2'), dxf('<b/><color rgb="FF4D576B"/>', 'FFE6EAF0'), // Going, Maybe, Not going
  dxf('<color rgb="FF8D97A5"/>', ''), // the rest of a Not going row
  dxf('', 'FFDDF3EE'), // a ticked box, a board box with a show in it
  dxf('', '', '<border><top style="thin"><color rgb="FF0054A0"/></top></border>'), // a new month starts
  dxf('', '', `<border>${side('left', 'FFDDE2E8')}${side('right', 'FFDDE2E8')}${side('top', 'FF0054A0')}${side('bottom', 'FFDDE2E8')}</border>`), // the same across the tick boxes
  dxf('<b/><color rgb="FFB42318"/>', 'FFFDF0EF'), // double-booked
];
const stylesXml = () => `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="mmm\\ d\\,\\ yyyy"/><numFmt numFmtId="165" formatCode="mmm\\ yyyy"/><numFmt numFmtId="166" formatCode="0;;"/></numFmts>`
  + `<fonts count="${FONTS.length}">${FONTS.map((f) => `<font>${f}<name val="Calibri"/><family val="2"/></font>`).join('')}</fonts><fills count="${FILLS.length}">${FILLS.map((f) => `<fill>${f}</fill>`).join('')}</fills>`
  + `<borders count="${BORDERS.length}">${BORDERS.map((b) => `<border>${b}</border>`).join('')}</borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${XF.length}">${XF.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
  + `<dxfs count="${DXFS.length}">${DXFS.join('')}</dxfs></styleSheet>`;

// ------------------------------------------------------------------ cells
const lines = (text, width) => String(text || '').split('\n').reduce((n, l) => {
  // Counts the lines a wrapped cell needs, word by word, the way Excel breaks them.
  let used = 0; let c = 1;
  for (const w of l.split(' ')) { if (used && used + 1 + w.length > width) { c++; used = w.length; } else used += (used ? 1 : 0) + w.length; }
  return n + c;
}, 0);
const value = (v) => (v === '' || v === null || v === undefined ? '' : typeof v === 'number' ? `<v>${v}</v>` : `<v>${x(v)}</v>`);

/**
 * The workbook as bytes. rows come from exportRows();
 * opts: { asOf: 'YYYY-MM-DD', scope: words for the subtitle, logo: PNG bytes, people: full names of everyone who can be picked }.
 */
export async function tradeShowXlsx(rows, opts, JSZip) {
  const strings = []; const at = new Map();
  const cell = (ref, s, v, f, arr) => {
    if (f) return `<c r="${ref}" s="${s}"${typeof v === 'number' ? '' : ' t="str"'}><f${arr ? ` t="array" ref="${ref}"` : ''}>${x(f)}</f><v>${typeof v === 'number' ? v : x(v)}</v></c>`;
    if (typeof v === 'string' && v) { if (!at.has(v)) { at.set(v, strings.length); strings.push(v); } return `<c r="${ref}" s="${s}" t="s"><v>${at.get(v)}</v></c>`; }
    return `<c r="${ref}" s="${s}">${value(v)}</c>`;
  };
  // Heights without customHeight: Excel opens the rows this tall and still grows them when someone types more.
  const row = (n, ht, cells) => `<row r="${n}" ht="${ht}">${cells.join('')}</row>`;
  const fill = (n, s, from, to) => { const out = []; for (let i = from; i <= to; i++) out.push(cell(`${letter(i)}${n}`, s, '')); return out; };
  const n = counts(rows); const sub = `${opts.scope} · as of ${longDate(opts.asOf)}`;

  // Everyone on the People list gets a tick column. Column names must be plain and different from each other.
  const all = [...new Set([...(opts.people || []), ...rows.flatMap((r) => r.who)])].sort((a, b) => a.localeCompare(b));
  const short = shortNames(all); const FIXED = ['Month', 'Starts', 'Ends', 'Show', 'City', 'Status', TEAM, 'Seats', 'Still needed', 'Booth', 'Notes', 'Board text', 'Days', 'Last day'].map((c) => c.toLowerCase());
  const used = new Set(FIXED); const col = {};
  for (const p of all) { const base = short[p].replace(/[[\]#'@"]/g, '').trim() || 'Person'; let c = base; for (let i = 2; used.has(c.toLowerCase()); i++) c = `${base} ${i}`; used.add(c.toLowerCase()); col[p] = c; }
  const ppl = all.map((p) => col[p]);

  // ---- the Shows table
  const COLS = [['Month', 11], ['Starts', 14], ['Ends', 14], ['Show', 44], ['City', 21], ['Status', 12], [TEAM, 9], ...ppl.map((p) => [p, Math.max(8, Math.min(16, p.length + 3))]), ['Seats', 8], ['Still needed', 17], ['Booth', 18], ['Notes', 50], ['Board text', 40], ['Days', 8], ['Last day', 12]];
  const at1 = (name) => letter(COLS.findIndex((c) => c[0] === name) + 1);
  const HDR = 4; const first = HDR + 1; const end = HDR + Math.max(rows.length, 1); const lastCol = letter(COLS.length); const seen = at1('Notes');
  const here = (c) => `${T}[[#This Row],[${c}]]`; const all1 = (c) => `${T}[${c}]`;
  const NAMED = ppl.length ? `COUNTIF(${T}[[#This Row],[${ppl[0]}]:[${ppl.at(-1)}]],"${TICK}")` : '0';
  const F = {
    Month: `IF(ISNUMBER(${here('Starts')}),DATE(YEAR(${here('Starts')}),MONTH(${here('Starts')}),1),"TBD")`,
    'Still needed': `IF(${here('Status')}<>"Going","",MID(IF(${here(TEAM)}="${TICK}","",IF(${NAMED}=0,", Names",IF(N(${here('Seats')})>${NAMED},", "&(${here('Seats')}-${NAMED})&IF(${here('Seats')}-${NAMED}=1," more name"," more names"),"")))&IF(ISNUMBER(${here('Starts')}),"",", Dates"),3,99))`,
    'Board text': `IF(ISNUMBER(${here('Starts')}),DAY(${here('Starts')})&IF(N(${here('Ends')})>${here('Starts')},IF(MONTH(${here('Ends')})=MONTH(${here('Starts')}),"–"&DAY(${here('Ends')})," – "&TEXT(${here('Ends')},"mmm d")),""),"TBD")&": "&${here('Show')}`,
    Days: `IF(ISNUMBER(${here('Starts')}),MAX(N(${here('Ends')}),${here('Starts')})-${here('Starts')}+1,0)`,
    'Last day': `IF(ISNUMBER(${here('Starts')}),MAX(N(${here('Ends')}),${here('Starts')}),0)`,
  };
  const boardText = (r) => `${dayText(r)}: ${r.name}`;
  const widthOf = (c) => COLS.find((q) => q[0] === c)[1];
  const data = (rows.length ? rows : [null]).map((r, i) => {
    const k = first + i;
    if (!r) return row(k, 24, COLS.map((c, j) => cell(`${letter(j + 1)}${k}`, S.text, '')));
    const tall = Math.max(lines(r.name, widthOf('Show') - 2), lines(r.city, widthOf('City') - 1), lines(r.notes, widthOf('Notes') + 4));
    const v = {
      Month: [S.month, r.month ? excelSerial(`${r.month}-01`) : 'TBD'], Starts: [S.date, r.start ? excelSerial(r.start) : 'TBD'], Ends: [S.date, r.end ? excelSerial(r.end) : ''],
      Show: [S.bold, r.name], City: [S.text, r.city], Status: [S.pick, r.attending], [TEAM]: [S.tick, r.everyone ? TICK : ''], Seats: [S.num, r.seats],
      'Still needed': [S.need, r.needed], Booth: [S.text, r.booth], Notes: [S.notes, r.notes], 'Board text': [S.notes, boardText(r)], Days: [S.num, daysOf(r)], 'Last day': [S.date, r.start ? excelSerial(r.end || r.start) : 0],
    };
    for (const p of all) v[col[p]] = [S.tick, r.who.includes(p) ? TICK : ''];
    // A show with only a month keeps that month until someone types its dates; every other month follows the start date.
    return row(k, 10 + 14.5 * tall, COLS.map(([c], j) => cell(`${letter(j + 1)}${k}`, v[c][0], v[c][1], c === 'Month' && !r.start && r.month ? F.Month.replace('"TBD"', `DATE(${+r.month.slice(0, 4)},${+r.month.slice(5)},1)`) : F[c] || '')));
  });
  const far = end + 300; const range = (a, b = a) => `${a}${first}:${b}${far}`; // rows added below keep the lists and colours
  const cf = (sq, rules) => `<conditionalFormatting sqref="${sq}">${rules}</conditionalFormatting>`;
  const rule = (id, pr, f) => `<cfRule type="expression" dxfId="${id}" priority="${pr}"><formula>${x(f)}</formula></cfRule>`;
  const pick = (sq, list, msg) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Pick from the list" error="${msg}" sqref="${sq}"><formula1>"${list.join(',')}"</formula1></dataValidation>`;
  const page = (title) => `<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.5" header="0.2" footer="0.25"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;8${title}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>`;
  const colsXml = (list) => `<cols>${list.map(([w, hide], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${hide ? ' hidden="1"' : ''}/>`).join('')}</cols>`;
  const view = (cx, top, on) => { const a = `${letter(cx + 1)}${top + 1}`; return `<sheetViews><sheetView showGridLines="0"${on ? ' tabSelected="1"' : ''} zoomScale="85" zoomScaleNormal="85" workbookViewId="0"><pane xSplit="${cx}" ySplit="${top}" topLeftCell="${a}" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="${a}" sqref="${a}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`; };
  const newMonth = `AND(ROW()>${first},$D${first}<>"",$A${first}<>$A${first - 1})`;
  const stat = at1('Status'); const team = at1(TEAM); const lastPick = letter(7 + ppl.length); const seenN = COLS.findIndex((c) => c[0] === 'Notes') + 1;
  const shows = `${HEAD}<worksheet ${NS}><sheetPr><tabColor rgb="FF00B8A1"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastCol}${end}"/>${view(4, HDR, false)}${colsXml(COLS.map(([c, w]) => [w, ['Board text', 'Days', 'Last day'].includes(c)]))}<sheetData>`
    + row(1, 36, [cell('A1', S.title, 'Shows'), ...fill(1, S.navy, 2, seenN)])
    + row(2, 22, [cell('A2', S.sub, 'Edit here. The Travel board follows by itself.'), ...fill(2, S.navy, 2, seenN)])
    + row(3, 24, [cell('A3', S.tip, `Pick ${TICK} under a name to send someone. New show: type in the first empty row. New person: insert a column between two names, then copy a row on the Travel board and type the same name. Changes stay in this file, not on the website.`)])
    + row(HDR, 32, COLS.map(([c], i) => cell(`${letter(i + 1)}${HDR}`, ['Status', 'Seats', TEAM, ...ppl].includes(c) ? S.headC : S.head, c)))
    + `${data.join('')}</sheetData>`
    + cf(range(stat), STATUS.map((q, i) => rule(i, i + 1, `$${stat}${first}="${q[1]}"`)).join(''))
    + cf(range(team, lastPick), rule(4, 4, `${team}${first}="${TICK}"`))
    + cf(`${range('A', stat)} ${range(at1('Seats'), seen)}`, rule(3, 5, `$${stat}${first}="Not going"`) + rule(5, 6, newMonth)) + cf(range(team, lastPick), rule(6, 7, newMonth))
    + `<dataValidations count="3">${pick(range(stat), STATUS.map((q) => q[1]), 'Going, Maybe or Not going.')}${pick(range(team, lastPick), [TICK], 'Pick the tick, or press Delete to clear it.')}${pick(range(at1('Booth')), BOOTH.map((b) => b[1]), 'Booth, Walking the floor or Not decided.')}</dataValidations>`
    + `${page('Shows')}<ignoredErrors><ignoredError sqref="A${first}:A${end}" calculatedColumn="1"/></ignoredErrors><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`;
  const table = `${HEAD}<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="${T}" displayName="${T}" ref="A${HDR}:${lastCol}${end}" totalsRowShown="0"><autoFilter ref="A${HDR}:${lastCol}${end}"/><tableColumns count="${COLS.length}">`
    + COLS.map(([c], i) => `<tableColumn id="${i + 1}" name="${x(c)}"${F[c] ? `><calculatedColumnFormula>${x(F[c])}</calculatedColumnFormula></tableColumn>` : '/>'}`).join('')
    + '</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>';

  // ---- the Travel board
  const going = rows.filter((r) => r.status === 'yes');
  const has = monthSpan(rows); const lastYear = (has.at(-1) || opts.asOf).slice(0, 4);
  // On to December, so a show added later in the year has a box to land in.
  const months = [...monthSpan([{ month: has[0] || opts.asOf.slice(0, 7) }, { month: `${lastYear}-12` }]), 'TBD']; const B0 = 5; const bEnd = B0 + months.length - 1; const BH = 7; const MW = 19;
  const serial = (g) => (g === 'TBD' ? 'TBD' : excelSerial(`${g}-01`)); const inMonth = (r, g) => (r.month || 'TBD') === g;
  const TM = all1('Month'); const TS = all1('Status');
  const join = (cond) => `_xlfn.TEXTJOIN(CHAR(10),TRUE,IF(${cond},${all1('Board text')},""))`;
  const pcol = (k) => `INDEX(${T}[],0,MATCH($A${k},${T}[#Headers],0))`;
  const boardRow = (k, name, list, st, cond, mine) => {
    const [sn, sc, sb] = st; const cells = [cell(`A${k}`, sn, name)];
    const days = list.reduce((t, r) => t + daysOf(r), 0); const go = list.filter((r) => r.status === 'yes' && r.start);
    const twice = mine ? go.filter((a) => go.some((b) => b !== a && b.start <= (a.end || a.start) && a.start <= (b.end || b.start))).length : 0;
    cells.push(cell(`B${k}`, sc, list.length, `SUMPRODUCT(${cond}*1)`), cell(`C${k}`, sc, days, `SUMPRODUCT(${cond}*${all1('Days')})`));
    cells.push(mine ? cell(`D${k}`, sc, twice, `SUMPRODUCT(${cond}*(COUNTIFS(${TS},"Going",${pcol(k)},"${TICK}",${all1('Starts')},"<="&${all1('Last day')},${all1('Last day')},">="&${all1('Starts')})>1))`) : cell(`D${k}`, sc, ''));
    let tall = 1;
    months.forEach((g, i) => { const c = letter(B0 + i); const v = list.filter((r) => inMonth(r, g)).map(boardText).join('\n'); tall = Math.max(tall, lines(v, MW - 1)); cells.push(cell(`${c}${k}`, sb, v, join(`${cond}*(${TM}=${c}$${BH})`), true)); });
    return row(k, Math.max(26, 10 + 13.2 * tall), cells);
  };
  const GO = `(${TS}="Going")`; const blankRow = (p) => !going.some((r) => r.who.includes(p));
  let k = BH; const board = []; const plain = [S.name, S.count, S.box];
  board.push(boardRow(++k, TEAM, going.filter((r) => r.everyone), [S.teamName, S.teamCount, S.teamBox], `${GO}*(${all1(TEAM)}="${TICK}")`));
  const p0 = k + 1;
  // Busiest people first; those with nothing yet come last but stay, ready for a tick.
  for (const p of all.slice().sort((a, b) => blankRow(a) - blankRow(b) || going.filter((r) => r.who.includes(b)).length - going.filter((r) => r.who.includes(a)).length || a.localeCompare(b))) { k++; board.push(boardRow(k, col[p], going.filter((r) => r.who.includes(p)), plain, `${GO}*(${pcol(k)}="${TICK}")`, true)); }
  const p1 = k;
  board.push(boardRow(++k, 'Going, nobody named yet', going.filter((r) => !r.everyone && !r.who.length), [S.maybeName, S.maybeCount, S.maybeBox], `${GO}*(LEFT(${all1('Still needed')},5)="Names")`));
  board.push(boardRow(++k, 'Maybe, still deciding', rows.filter((r) => r.status === 'maybe'), [S.maybeName, S.maybeCount, S.maybeBox], `(${TS}="Maybe")`));
  const boardEnd = k;
  // What still needs doing, straight from the "Still needed" column.
  const todo = going.filter((r) => r.needed); const room = Math.max(12, todo.length + 5); const list = [];
  k += 2; list.push(row(k, 26, [cell(`A${k}`, S.section, 'Still needed'), ...fill(k, S.rule, 2, bEnd)]));
  for (let i = 1; i <= room; i++) {
    k++; const r = todo[i - 1]; const idx = `SMALL(IF(${all1('Still needed')}<>"",ROW(${all1('Show')})-ROW(${T}[#Headers])),${i})`;
    const pull = (c) => `IFERROR(INDEX(${all1(c)},${idx}),"")`;
    list.push(row(k, 19, [cell(`A${k}`, style({ font: 6, ...L }), r ? r.needed : '', pull('Still needed'), true), cell(`B${k}`, style({ font: 4, ...L }), r ? r.name : '', pull('Show'), true),
      cell(`${letter(B0 + 2)}${k}`, style({ font: 5, ...L, fmt: 164 }), r ? (r.start ? excelSerial(r.start) : 'TBD') : '', pull('Starts'), true), cell(`${letter(B0 + 3)}${k}`, style({ font: 5, ...L }), r ? r.city : '', `IFERROR(INDEX(${all1('City')},${idx})&"","")`, true)]));
  }
  const soon = going.find((r) => r.start && r.start >= opts.asOf);
  const nextRow = `MATCH(1,${GO}*ISNUMBER(${all1('Starts')})*(IF(ISNUMBER(${all1('Starts')}),${all1('Starts')},0)=MIN(IF(${GO}*ISNUMBER(${all1('Starts')}),IF(${all1('Starts')}>=TODAY(),${all1('Starts')})))),0)`;
  const nextF = `IFERROR(TEXT(INDEX(${all1('Starts')},${nextRow}),"mmm d")&": "&INDEX(${all1('Show')},${nextRow}),"None with dates")`;
  const TIP = 'Fills itself in from the Shows sheet, so make changes there. The whole team also goes to the shows in the top row.';
  const outside = `SUMPRODUCT((${TS}<>"Not going")*ISNUMBER(${TM})*(COUNTIF($${letter(B0)}$${BH}:$${letter(bEnd)}$${BH},${TM})=0))`;
  const tile = (c, v, f) => cell(`${c}4`, S.big, v, f); const F1 = letter(B0 + 1);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const nextV = soon ? `${mon[+soon.start.slice(5, 7) - 1]} ${+soon.start.slice(8)}: ${soon.name}` : 'None with dates';
  const mix = (r, base, put) => { const out = []; for (let i = 1; i <= bEnd; i++) out.push(put[letter(i)] || cell(`${letter(i)}${r}`, base, '')); return row(r, r === 4 ? 34 : 20, out); };
  const E = letter(B0);
  const boardXml = `${HEAD}<worksheet ${NS}><sheetPr><tabColor rgb="FF0054A0"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${letter(bEnd)}${k}"/>${view(1, BH, true)}${colsXml([[25], [8], [8], [9], ...months.map(() => [MW])])}<sheetData>`
    + row(1, 38, [cell('A1', S.title, 'Travel board'), ...fill(1, S.navy, 2, bEnd)])
    + row(2, 24, [cell('A2', S.sub, sub), ...fill(2, S.navy, 2, bEnd)]) + row(3, 8, [])
    + mix(4, S.tint, { A: tile('A', n.yes, `COUNTIF(${TS},"Going")`), B: tile('B', n.maybe, `COUNTIF(${TS},"Maybe")`), [E]: tile(E, todo.length, `SUMPRODUCT((${all1('Still needed')}<>"")*1)`), [F1]: cell(`${F1}4`, S.next, nextV, nextF, true) })
    + mix(5, S.tint, { A: cell('A5', S.label, 'shows we are going to'), B: cell('B5', S.label, 'still a maybe'), [E]: cell(`${E}5`, S.label, 'still need something'), [F1]: cell(`${F1}5`, S.label, 'next show we are going to') })
    + row(6, 22, [cell('A6', S.tip, TIP, `IF(${outside}>0,${outside}&" show(s) on the Shows sheet fall in a month that has no column here. Copy a month column and change its heading.","${TIP}")`)])
    + row(BH, 26, [cell(`A${BH}`, S.head, 'Who'), cell(`B${BH}`, S.headC, 'Shows'), cell(`C${BH}`, S.headC, 'Days'), cell(`D${BH}`, S.headC, 'Clashes'), ...months.map((g, i) => cell(`${letter(B0 + i)}${BH}`, S.headM, g === 'TBD' ? 'TBD' : serial(g)))])
    + `${board.join('')}${list.join('')}</sheetData>`
    + (p1 >= p0 ? cf(`${letter(B0)}${p0}:${letter(bEnd)}${p1}`, rule(4, 1, `${letter(B0)}${p0}<>""`)) + cf(`D${p0}:D${p1}`, rule(7, 2, `$D${p0}>0`)) : '')
    + `${page('Travel board')}${opts.logo ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;

  const z = new JSZip(); const rels = (l) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([id, type, to]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${to}"/>`).join('')}</Relationships>`;
  const CT = 'application/vnd.openxmlformats-officedocument.';
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${[['workbook', 'spreadsheetml.sheet.main'], ['worksheets/sheet1', 'spreadsheetml.worksheet'], ['worksheets/sheet2', 'spreadsheetml.worksheet'], ['tables/table1', 'spreadsheetml.table'], ['styles', 'spreadsheetml.styles'], ['sharedStrings', 'spreadsheetml.sharedStrings'], ...(opts.logo ? [['drawings/drawing1', 'drawing']] : [])].map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="${CT}${t}+xml"/>`).join('')}</Types>`);
  z.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]));
  z.file('xl/workbook.xml', `${HEAD}<workbook ${NS}><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews><sheets><sheet name="Travel board" sheetId="1" r:id="rId1"/><sheet name="Shows" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="1">Shows!$${HDR}:$${HDR}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'styles', 'styles.xml'], ['rId4', 'sharedStrings', 'sharedStrings.xml']]));
  z.file('xl/worksheets/sheet1.xml', boardXml); z.file('xl/worksheets/sheet2.xml', shows); z.file('xl/tables/table1.xml', table); z.file('xl/styles.xml', stylesXml());
  z.file('xl/worksheets/_rels/sheet2.xml.rels', rels([['rId1', 'table', '../tables/table1.xml']]));
  z.file('xl/sharedStrings.xml', `${HEAD}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((t) => `<si><t xml:space="preserve">${x(t)}</t></si>`).join('')}</sst>`);
  if (opts.logo) {
    // The white logo on its navy band, over the last month (the picture is 420 x 127).
    z.file('xl/worksheets/_rels/sheet1.xml.rels', rels([['rId1', 'drawing', '../drawings/drawing1.xml']]));
    z.file('xl/media/logo.png', opts.logo);
    z.file('xl/drawings/_rels/drawing1.xml.rels', rels([['rId1', 'image', '../media/logo.png']]));
    z.file('xl/drawings/drawing1.xml', `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>${Math.max(bEnd - 2, 5)}</xdr:col><xdr:colOff>800000</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>110000</xdr:rowOff></xdr:from><xdr:ext cx="1850000" cy="559400"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Advanced Navigation America"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1850000" cy="559400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
  }
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
