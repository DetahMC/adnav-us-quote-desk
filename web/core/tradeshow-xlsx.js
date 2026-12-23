// Trade shows as an Excel workbook in the website's own look (Sean's pick, 22 Dec 2026). Two sheets:
//   "Trade shows"     the one place to edit: an ordinary table by date, with real dates, filters and a status list
//   "Who goes where"  a dot under each person, worked out by formula from the first sheet
// Colour always means something: green going, amber maybe, grey not going, red still needs people.
// Written as plain sheet XML with JSZip (already on the site), so there is no spreadsheet library to load.
import { STATUS, TEAM, counts, goes, longDate, travelers, yearsOf } from './tradeshow-model.js';
import { excelSerial } from './xlsx.js';

const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'; const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const T = 'TradeShows'; const DOT = '●'; const NOBODY = 'No one yet'; const NODATE = 'No dates yet';
const letter = (n) => (n > 26 ? String.fromCharCode(64 + Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

// ------------------------------------------------------------------ styles
const FONTS = ['<sz val="11"/><color rgb="FF0E1A2A"/>', '<b/><sz val="20"/><color rgb="FFFFFFFF"/>', '<sz val="11"/><color rgb="FFB9C6D8"/>', '<b/><sz val="11"/><color rgb="FF0054A0"/>', '<b/><sz val="11"/><color rgb="FF0E1A2A"/>', '<sz val="10"/><color rgb="FF5B6575"/>', '<b/><sz val="11"/><color rgb="FFB42318"/>', '<b/><sz val="14"/><color rgb="FF0054A0"/>'];
const F = { text: 0, title: 1, onNavy: 2, blue: 3, bold: 4, quiet: 5, red: 6, dot: 7 };
const FILLS = ['', '', 'FF101C2E', 'FF00B8A1', 'FFEEF4FA'];
const edge = (n, c, w = 'thin') => `<${n} style="${w}"><color rgb="${c}"/></${n}>`;
const BORDERS = ['<left/><right/><top/><bottom/><diagonal/>', `<left/><right/><top/>${edge('bottom', 'FFE3E7EC')}<diagonal/>`, `${edge('left', 'FFE3E7EC')}${edge('right', 'FFE3E7EC')}<top/>${edge('bottom', 'FFE3E7EC')}<diagonal/>`, `<left/><right/><top/>${edge('bottom', 'FF101C2E', 'medium')}<diagonal/>`];
const XF = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']; const known = {};
/** Style number for a look, added the first time it is used. */
function look({ font = F.text, fill = 0, border = 1, fmt = 0, h = 'left', v = 'center', wrap = false }) {
  const k = [font, fill, border, fmt, h, v, wrap].join();
  known[k] ??= XF.push(`<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="${v}"${h === 'left' ? ' indent="1"' : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`) - 1;
  return known[k];
}
const S = {
  navy: look({ fill: 2, border: 0 }), title: look({ font: F.title, fill: 2, border: 0, v: 'bottom' }), sub: look({ font: F.onNavy, fill: 2, border: 0 }), teal: look({ fill: 3, border: 0 }), tip: look({ font: F.quiet, border: 0 }),
  head: look({ font: F.blue, fill: 4, border: 3, wrap: true }), headC: look({ font: F.blue, fill: 4, border: 3, h: 'center', wrap: true }),
  month: look({ font: F.blue, fmt: 165 }), date: look({ font: F.bold, fmt: 164 }), show: look({ font: F.bold, wrap: true }), text: look({ wrap: true }), status: look({ font: F.bold, h: 'center' }), need: look({ font: F.red, h: 'center', fmt: 166 }), notes: look({ font: F.quiet, wrap: true }),
  dot: look({ font: F.dot, border: 2, h: 'center' }), total: look({ font: F.bold, border: 0, h: 'center' }), totalL: look({ font: F.bold, border: 0 }),
};
const dxf = (color, fill, extra = '') => `<dxf>${color ? `<font><color rgb="${color}"/></font>` : ''}${fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor rgb="${fill}"/></patternFill></fill>` : ''}${extra}</dxf>`;
const D = { yes: 0, maybe: 1, no: 2, off: 3, red: 4, same: 5, month: 6, team: 7 };
const DXFS = [dxf('FF00705F', 'FFE3F5F1'), dxf('FF8A5A00', 'FFFDF1D8'), dxf('FF5B6575', 'FFEDF0F4'), dxf('FF8A929E'), dxf('FFB42318'), dxf('FFFFFFFF'), dxf('', '', `<border>${edge('top', 'FF0054A0')}</border>`), dxf('FFFFFFFF', 'FF0054A0')];
const stylesXml = () => `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="3"><numFmt numFmtId="164" formatCode="mmm\\ d\\,\\ yyyy"/><numFmt numFmtId="165" formatCode="mmmm\\ yyyy"/><numFmt numFmtId="166" formatCode="0\\ &quot;more&quot;"/></numFmts>`
  + `<fonts count="${FONTS.length}">${FONTS.map((f) => `<font>${f}<name val="Calibri"/><family val="2"/></font>`).join('')}</fonts>`
  + `<fills count="${FILLS.length}">${FILLS.map((c, i) => `<fill><patternFill patternType="${['none', 'gray125'][i] || 'solid'}">${c ? `<fgColor rgb="${c}"/><bgColor indexed="64"/>` : ''}</patternFill></fill>`).join('')}</fills>`
  + `<borders count="${BORDERS.length}">${BORDERS.map((b) => `<border>${b}</border>`).join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${XF.length}">${XF.join('')}</cellXfs>`
  + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${DXFS.length}">${DXFS.join('')}</dxfs></styleSheet>`;

// ------------------------------------------------------------------ cells
/** How many lines a wrapped cell needs, word by word, the way Excel breaks them. */
const linesIn = (t, width) => { let used = 0; let n = 1; for (const w of String(t || '').split(' ')) { if (used && used + 1 + w.length > width) { n++; used = w.length; } else used += (used ? 1 : 0) + w.length; } return n; };
const cell = (ref, s, v, f) => {
  const num = typeof v === 'number';
  if (f) return `<c r="${ref}" s="${s}"${num ? '' : ' t="str"'}><f>${x(f)}</f><v>${num ? v : x(v)}</v></c>`;
  return v === '' || v == null ? `<c r="${ref}" s="${s}"/>` : num ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
};
const cf = (sq, rules) => `<conditionalFormatting sqref="${sq}">${rules.map(([id, pr, f]) => `<cfRule type="expression" dxfId="${id}" priority="${pr}"><formula>${x(f)}</formula></cfRule>`).join('')}</conditionalFormatting>`;

/**
 * The workbook as bytes. rows come from exportRows();
 * opts: { asOf: 'YYYY-MM-DD', scope: what the page was showing, logo: PNG bytes, people: everyone who can be sent }.
 */
export async function tradeShowXlsx(rows, opts, JSZip) {
  const HDR = 5; const first = HDR + 1; const years = yearsOf(rows); const n = counts(rows);
  const row = (k, ht, cells, fixed) => `<row r="${k}" ht="${ht}"${fixed ? ' customHeight="1"' : ''}>${cells.join('')}</row>`;
  // Both sheets open with the website's navy band and teal line. The logo sits at the right end of it.
  const band = (cols, title, sub, f) => { const rest = (s) => Array.from({ length: cols - 1 }, (_, i) => cell(`${letter(i + 2)}#`, s, '')); const put = (k, ht, a, s) => row(k, ht, [a, ...rest(s)].map((c) => c.replace('#', k)), true); return put(1, 34, cell('A1', S.title, title), S.navy) + put(2, 24, cell('A2', S.sub, sub, f), S.navy) + put(3, 3, cell('A3', S.teal, ''), S.teal); };
  const view = (cx, on) => { const a = `${letter(cx + 1)}${first}`; return `<sheetViews><sheetView showGridLines="0"${on ? ' tabSelected="1"' : ''} workbookViewId="0"><pane xSplit="${cx}" ySplit="${HDR}" topLeftCell="${a}" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="${a}" sqref="${a}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`; };
  const colsXml = (w) => `<cols>${w.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c}" customWidth="1"/>`).join('')}</cols>`;
  const page = '<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.5" header="0.2" footer="0.25"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>';
  const sheet = (color, dim, body, tail) => `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><tabColor rgb="${color}"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${dim}"/>${body}${page}${opts.logo ? '<drawing r:id="rId1"/>' : ''}${tail || ''}</worksheet>`;
  const statusRules = (col, p) => STATUS.map(([k, label], i) => [D[k], p + i, `$${col}${first}="${label}"`]);

  // ---- Trade shows: the table to edit
  const COLS = [['Month', 18], ['Start', 15], ['End', 15], ['Show', 50], ['City', 23], ['Status', 12], ['Who is going', 38], ['Still need', 12], ['Notes', 50]];
  const end = HDR + Math.max(rows.length, 1); const far = end + 300; // rows added below keep the list and the colours
  const month = (r) => (r.month ? excelSerial(`${r.month}-01`) : NODATE);
  // A show with only a month keeps that month until someone types its start date.
  const monthF = (r) => `IF(ISNUMBER(${T}[[#This Row],[Start]]),DATE(YEAR(${T}[[#This Row],[Start]]),MONTH(${T}[[#This Row],[Start]]),1),${r?.month && !r.start ? `DATE(${+r.month.slice(0, 4)},${+r.month.slice(5)},1)` : `"${NODATE}"`})`;
  const body = (rows.length ? rows : [null]).map((r, i) => {
    const k = first + i; if (!r) return row(k, 24, [cell(`A${k}`, S.month, NODATE, monthF()), ...'BCDEFGHI'.split('').map((c) => cell(`${c}${k}`, c < 'D' ? S.date : S.text, ''))]);
    const who = [r.everyone ? TEAM : '', ...r.people].filter(Boolean).join(', ') || (r.nobody ? NOBODY : '');
    const tall = Math.max(linesIn(r.name, 52), linesIn(who, 35), linesIn(r.notes, 56));
    // No customHeight: Excel opens the row this tall and still grows it when someone types more.
    return row(k, 9 + 15 * tall, [cell(`A${k}`, S.month, month(r), monthF(r)), cell(`B${k}`, S.date, r.start ? excelSerial(r.start) : 'TBD'), cell(`C${k}`, S.date, r.end ? excelSerial(r.end) : ''), cell(`D${k}`, S.show, r.name), cell(`E${k}`, S.text, r.city), cell(`F${k}`, S.status, r.attending), cell(`G${k}`, S.text, who), cell(`H${k}`, S.need, r.more || ''), cell(`I${k}`, S.notes, r.notes)]);
  }).join('');
  const before = `${opts.scope}, as of ${longDate(opts.asOf)}. `; const tally = `${n.yes} going, ${n.maybe} maybe, ${n.no} not going`;
  const num = (l) => `COUNTIF(${T}[Status],"${l}")`; const tallyF = `${num('Going')}&" going, "&${num('Maybe')}&" maybe, "&${num('Not going')}&" not going"`;
  const newMonth = `AND(ROW()>${first},$A${first}<>"",$A${first}<>$A${first - 1})`; const same = `AND(ROW()>${first},$A${first}=$A${first - 1})`;
  const shows = sheet('FF00B8A1', `A1:I${end}`, `${view(4, true)}${colsXml(COLS.map((c) => c[1]))}<sheetData>${band(COLS.length, `Trade shows${years ? ` ${years}` : ''}`, before + tally, `"${before.replace(/"/g, '""')}"&${tallyF}`)}`
    + row(4, 22, [cell('A4', S.tip, 'Type over anything. For a new show, type in the first empty row. The Who goes where sheet updates by itself. Changes stay in this file, not on the website.')], true)
    + `${row(HDR, 26, COLS.map(([c], i) => cell(`${letter(i + 1)}${HDR}`, ['Status', 'Still need'].includes(c) ? S.headC : S.head, c)), true)}${body}</sheetData>`
    + cf(`F${first}:F${far}`, statusRules('F', 1)) + cf(`G${first}:G${far}`, [[D.red, 4, `AND($F${first}="Going",OR($G${first}="",$G${first}="${NOBODY}"))`]])
    + cf(`A${first}:A${far}`, [[D.same, 5, same]]) + cf(`B${first}:I${far}`, [[D.off, 6, `$F${first}="Not going"`]]) + cf(`A${first}:I${far}`, [[D.month, 7, newMonth]])
    + `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Pick from the list" error="Going, Maybe or Not going." sqref="F${first}:F${far}"><formula1>"${STATUS.map((q) => q[1]).join(',')}"</formula1></dataValidation></dataValidations>`,
  `<tableParts count="1"><tablePart r:id="rId${opts.logo ? 2 : 1}"/></tableParts>`);
  const table = `${HEAD}<table xmlns="${MAIN}" id="1" name="${T}" displayName="${T}" ref="A${HDR}:I${end}" totalsRowShown="0"><autoFilter ref="A${HDR}:I${end}"/><tableColumns count="${COLS.length}">${COLS.map(([c], i) => `<tableColumn id="${i + 1}" name="${x(c)}"${i ? '/>' : `><calculatedColumnFormula>${x(monthF())}</calculatedColumnFormula></tableColumn>`}`).join('')}</tableColumns></table>`;

  // ---- Who goes where: row 1 of this grid is row 1 of the table, and so on, with room for shows added later
  const people = travelers(rows, opts.people || []); const P0 = 6; const wide = P0 + people.length; const last = letter(wide); const lastP = letter(wide - 1); const gridEnd = end + 25;
  const at = (c) => `INDEX(${T}[${c}],ROW()-${HDR})`; const pull = (c) => `IFERROR(IF(${at(c)}="","",${at(c)}),"")`; const names = `", "&${at("Who is going")}&", "`;
  const grid = Array.from({ length: gridEnd - HDR }, (_, i) => {
    const k = first + i; const r = rows[i];
    return row(k, 24, [cell(`A${k}`, S.month, r ? month(r) : rows.length || i ? '' : NODATE, pull('Month')), cell(`B${k}`, S.date, r ? (r.start ? excelSerial(r.start) : 'TBD') : '', pull('Start')), cell(`C${k}`, S.show, r ? r.name : '', pull('Show')), cell(`D${k}`, S.text, r ? r.city : '', pull('City')), cell(`E${k}`, S.status, r ? r.attending : '', pull('Status')),
      ...people.map((p, j) => { const c = letter(P0 + j); return cell(`${c}${k}`, S.dot, r && (r.everyone || r.people.includes(p)) ? DOT : '', `IFERROR(IF(OR(ISNUMBER(SEARCH(", "&${c}$${HDR}&",",${names})),ISNUMBER(SEARCH("${TEAM}",${names}))),"${DOT}",""),"")`); }),
      cell(`${last}${k}`, S.need, r ? (r.nobody ? NOBODY : r.more || '') : '', `IF($E${k}<>"Going","",IFERROR(IF(OR(${at("Who is going")}="",${at("Who is going")}="${NOBODY}"),"${NOBODY}",IF(N(${at('Still need')})>0,${at('Still need')},"")),""))`)]);
  }).join('');
  const span = people.length ? `F${first}:${lastP}${gridEnd}` : '';
  const who = sheet('FF0054A0', `A1:${last}${gridEnd}`, `${view(3, false)}${colsXml([18, 15, 48, 23, 12, ...people.map(() => 10), 13])}<sheetData>${band(wide, 'Who goes where', tally, tallyF)}`
    + row(4, 24, [cell('A4', S.totalL, `Shows per person, counting the ${TEAM.toLowerCase()} ones`), ...people.map((p, j) => { const c = letter(P0 + j); return cell(`${c}4`, S.total, rows.filter((r) => goes(r, p)).length, `COUNTIFS($E${first}:$E${gridEnd},"Going",${c}${first}:${c}${gridEnd},"${DOT}")`); })], true)
    + `${row(HDR, 34, ['Month', 'Start', 'Show', 'City', 'Status', ...people, 'Still need'].map((c, i) => cell(`${letter(i + 1)}${HDR}`, i > 3 ? S.headC : S.head, c)), true)}${grid}</sheetData>`
    + cf(`E${first}:E${gridEnd}`, statusRules('E', 1)) + (span ? cf(span, [[D.team, 4, `AND($E${first}="Going",ISNUMBER(SEARCH("${TEAM}",INDEX('Trade shows'!$G:$G,ROW()))))`], [D.maybe, 5, `$E${first}="Maybe"`], [D.no, 6, `$E${first}="Not going"`]]) : '')
    + cf(`A${first}:A${gridEnd}`, [[D.same, 7, same]]) + cf(`B${first}:D${gridEnd}`, [[D.off, 8, `$E${first}="Not going"`]]) + cf(`A${first}:${last}${gridEnd}`, [[D.month, 9, newMonth]]));

  // ---- the file
  const z = new JSZip(); const rels = (l) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${to}"/>`).join('')}</Relationships>`;
  const CT = 'application/vnd.openxmlformats-officedocument.'; const parts = [['workbook', 'spreadsheetml.sheet.main'], ['worksheets/sheet1', 'spreadsheetml.worksheet'], ['worksheets/sheet2', 'spreadsheetml.worksheet'], ['tables/table1', 'spreadsheetml.table'], ['styles', 'spreadsheetml.styles'], ...(opts.logo ? [['drawings/drawing1', 'drawing'], ['drawings/drawing2', 'drawing']] : [])];
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${parts.map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="${CT}${t}+xml"/>`).join('')}</Types>`);
  z.file('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  z.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Trade shows" sheetId="1" r:id="rId1"/><sheet name="Who goes where" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="1">'Who goes where'!$A$1:$${last}$${end}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'Trade shows'!$${HDR}:$${HDR}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="1">'Who goes where'!$${HDR}:$${HDR}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', rels([['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml'], ['styles', 'styles.xml']]));
  z.file('xl/worksheets/sheet1.xml', shows); z.file('xl/worksheets/sheet2.xml', who); z.file('xl/tables/table1.xml', table); z.file('xl/styles.xml', stylesXml());
  z.file('xl/worksheets/_rels/sheet1.xml.rels', rels([...(opts.logo ? [['drawing', '../drawings/drawing1.xml']] : []), ['table', '../tables/table1.xml']]));
  if (opts.logo) {
    z.file('xl/media/logo.png', opts.logo); z.file('xl/worksheets/_rels/sheet2.xml.rels', rels([['drawing', '../drawings/drawing2.xml']]));
    // The logo has the band's own navy behind it (the picture is 420 x 127).
    [[8, 1400000], [Math.max(3, wide - 3), 0]].forEach(([c, off], i) => {
      z.file(`xl/drawings/_rels/drawing${i + 1}.xml.rels`, rels([['image', '../media/logo.png']]));
      z.file(`xl/drawings/drawing${i + 1}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>${c}</xdr:col><xdr:colOff>${off}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>90000</xdr:rowOff></xdr:from><xdr:ext cx="1850000" cy="559400"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Advanced Navigation America"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1850000" cy="559400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
    });
  }
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
