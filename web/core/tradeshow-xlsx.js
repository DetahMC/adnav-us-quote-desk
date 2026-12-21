// Trade shows as an Excel workbook people can work in, not a dump of the page (Sean, 21 Dec 2026).
//   Sheet 1 "Trade shows": one Excel table with real dates, pick lists for Attending and Booth, filters on every
//     column, colours that follow the answer, and a "Still needed" column that works itself out.
//   Sheet 2 "Who is going where": every person's shows, by formula from sheet 1, so it follows any edit.
// Written as plain sheet XML with JSZip (already on the site), so there is no spreadsheet library to load.
import { TEAM, STATUS, BOOTH, byPerson, counts, longDate, MON } from './tradeshow-model.js';
import { excelSerial } from './xlsx.js';

const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const T = 'TradeShows';
const HDR = 5; // header row of the table on sheet 1

export const COLUMNS = [ // header, width
  ['Month', 11], ['Starts', 14], ['Ends', 14], ['Show', 43], ['City', 22], ['Attending', 13], ['Who is going', 30], ['Seats', 9], ['Still needed', 17], ['Booth', 19], ['Notes', 44],
];
const LAST = String.fromCharCode(64 + COLUMNS.length);
const here = (c) => `${T}[[#This Row],[${c}]]`;
const F_MONTH = `IF(ISNUMBER(${here('Starts')}),DATE(YEAR(${here('Starts')}),MONTH(${here('Starts')}),1),"TBD")`;
const W = here('Who is going');
const MORE = `${here('Seats')}-(LEN(${W})-LEN(SUBSTITUTE(${W},",",""))+1)`;
const F_NEEDED = `IF(${here('Attending')}<>"Going","",MID(IF(${W}="",", Names",IF(ISNUMBER(SEARCH("${TEAM}",${W})),"",IF(N(${here('Seats')})=0,"",IF(${MORE}>0,", "&(${MORE})&IF(${MORE}=1," more name"," more names"),""))))&IF(ISNUMBER(${here('Starts')}),"",", Dates"),3,99))`;

// ------------------------------------------------------------------ styles
const FONTS = [
  '<sz val="11"/><color rgb="FF0E1A2A"/>', // 0 normal
  '<b/><sz val="20"/><color rgb="FFFFFFFF"/>', // 1 title
  '<sz val="11"/><color rgb="FFC4D0E0"/>', // 2 on navy
  '<b/><sz val="11"/><color rgb="FFFFFFFF"/>', // 3 header
  '<b/><sz val="11"/><color rgb="FF0E1A2A"/>', // 4 bold
  '<sz val="10"/><color rgb="FF4D576B"/>', // 5 quiet
  '<b/><sz val="11"/><color rgb="FF8A5A00"/>', // 6 still needed
  '<b/><sz val="12"/><color rgb="FF0054A0"/>', // 7 counts
];
const FILLS = ['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>', ...['FF101C2E', 'FF0054A0', 'FFEEF4FA'].map((c) => `<patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill>`)];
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
const S = {
  title: style({ font: 1, fill: 2, h: 'left', indent: 1 }), sub: style({ font: 2, fill: 2, h: 'left', indent: 1, v: 'top' }), navy: style({ fill: 2 }),
  counts: style({ font: 7, fill: 4, h: 'left', indent: 1 }), tint: style({ fill: 4 }), tip: style({ font: 5, h: 'left', indent: 1 }),
  head: style({ font: 3, fill: 3, border: 1, h: 'left', indent: 1, wrap: true }), headC: style({ font: 3, fill: 3, border: 1, h: 'center', wrap: true }),
  month: style({ border: 1, fmt: 165, h: 'left', indent: 1, font: 5 }), date: style({ border: 1, fmt: 164, h: 'left', indent: 1 }),
  bold: style({ font: 4, border: 1, h: 'left', indent: 1, wrap: true }), text: style({ border: 1, h: 'left', indent: 1, wrap: true }), pick: style({ font: 4, border: 1, h: 'center' }),
  num: style({ border: 1, h: 'center' }), need: style({ font: 6, border: 1, h: 'left', indent: 1, wrap: true }), notes: style({ font: 5, border: 1, h: 'left', indent: 1, wrap: true }),
  name: style({ font: 4, border: 1, h: 'left', indent: 1, wrap: true }), big: style({ font: 7, border: 1, h: 'center', fmt: 166 }), list: style({ border: 1, h: 'left', indent: 1, wrap: true }),
};
const dxf = (font, fill, extra = '') => `<dxf>${font ? `<font>${font}</font>` : ''}${fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor rgb="${fill}"/></patternFill></fill>` : ''}${extra}</dxf>`;
const DXFS = [
  dxf('<b/><color rgb="FF00806F"/>', 'FFDDF3EE'), dxf('<b/><color rgb="FF8A5A00"/>', 'FFFBEFD2'), dxf('<b/><color rgb="FF4D576B"/>', 'FFE6EAF0'), // Going, Maybe, Not going
  dxf('<color rgb="FF8D97A5"/>', ''), // the rest of a Not going row
  dxf('', 'FFFBEFD2'), // nobody named yet
  dxf('', '', '<border><top style="thin"><color rgb="FF0054A0"/></top></border>'), // a new month starts
];
const stylesXml = () => `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="mmm\\ d\\,\\ yyyy"/><numFmt numFmtId="165" formatCode="mmm\\ yyyy"/><numFmt numFmtId="166" formatCode="0;;"/></numFmts>`
  + `<fonts count="${FONTS.length}">${FONTS.map((f) => `<font>${f}<name val="Arial"/><family val="2"/></font>`).join('')}</fonts><fills count="${FILLS.length}">${FILLS.map((f) => `<fill>${f}</fill>`).join('')}</fills>`
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFDDE2E8"/></bottom><diagonal/></border></borders>'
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

/** The workbook as bytes. rows come from exportRows(); opts: { asOf: 'YYYY-MM-DD', scope: words for the subtitle, logo: PNG bytes }. */
export async function tradeShowXlsx(rows, opts, JSZip) {
  const strings = []; const at = new Map();
  const cell = (ref, s, v, f, arr) => {
    if (f) return `<c r="${ref}" s="${s}"${typeof v === 'number' ? '' : ' t="str"'}><f${arr ? ` t="array" ref="${ref}"` : ''}>${x(f)}</f><v>${typeof v === 'number' ? v : x(v)}</v></c>`;
    if (typeof v === 'string' && v) { if (!at.has(v)) { at.set(v, strings.length); strings.push(v); } return `<c r="${ref}" s="${s}" t="s"><v>${at.get(v)}</v></c>`; }
    return `<c r="${ref}" s="${s}">${value(v)}</c>`;
  };
  // Heights without customHeight: Excel opens the rows this tall and still grows them when someone types more.
  const row = (n, ht, cells) => `<row r="${n}" ht="${ht}">${cells.join('')}</row>`;
  const fillTo = (n, s, last, from = 2) => { const out = []; for (let i = from; i <= last.charCodeAt(0) - 64; i++) out.push(cell(`${String.fromCharCode(64 + i)}${n}`, s, '')); return out; };
  const n = counts(rows);
  const first = HDR + 1; const end = HDR + Math.max(rows.length, 1); // a table needs one row, even an empty one
  const sub = `${opts.scope} · as of ${longDate(opts.asOf)}`;

  // ---- sheet 1
  const tally = `COUNTIF(${T}[Attending],"Going")&" going     "&COUNTIF(${T}[Attending],"Maybe")&" maybe     "&COUNTIF(${T}[Attending],"Not going")&" not going"`;
  const data = (rows.length ? rows : [null]).map((r, i) => {
    const k = first + i; const w = (c) => COLUMNS[c][1] - 2;
    if (!r) return row(k, 24, COLUMNS.map((c, j) => cell(`${String.fromCharCode(65 + j)}${k}`, S.text, '')));
    const tall = Math.max(lines(r.name, w(3) - 1), lines(r.city, w(4)), lines(r.whoText, w(6) + 2), lines(r.needed, w(8)), lines(r.notes, w(10) + 2));
    const month = r.month ? excelSerial(`${r.month}-01`) : 'TBD';
    return row(k, 10 + 14.5 * tall, [
      // A month typed on the page with no dates yet is kept as typed; every other month follows the start date.
      r.start || !r.month ? cell(`A${k}`, S.month, month, F_MONTH) : cell(`A${k}`, S.month, month),
      cell(`B${k}`, S.date, r.start ? excelSerial(r.start) : 'TBD'), cell(`C${k}`, S.date, r.end ? excelSerial(r.end) : ''),
      cell(`D${k}`, S.bold, r.name), cell(`E${k}`, S.text, r.city), cell(`F${k}`, S.pick, r.attending), cell(`G${k}`, S.text, r.whoText),
      cell(`H${k}`, S.num, r.seats), cell(`I${k}`, S.need, r.needed, F_NEEDED), cell(`J${k}`, S.text, r.booth), cell(`K${k}`, S.notes, r.notes),
    ]);
  });
  const far = end + 300; // rows added below keep the lists and colours
  const range = (c) => `${c}${first}:${c}${far}`;
  const cf = (sq, rules) => `<conditionalFormatting sqref="${sq}">${rules}</conditionalFormatting>`;
  const rule = (id, pr, f) => `<cfRule type="expression" dxfId="${id}" priority="${pr}"><formula>${x(f)}</formula></cfRule>`;
  const pick = (c, list, title) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${title}" error="Pick one from the list." sqref="${range(c)}"><formula1>"${list.join(',')}"</formula1></dataValidation>`;
  const page = (title) => `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;8${title}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>`;
  const cols = (list) => `<cols>${list.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
  const view = (top, sel, on) => `<sheetViews><sheetView showGridLines="0"${on ? ' tabSelected="1"' : ''} zoomScale="90" zoomScaleNormal="90" workbookViewId="0"><pane ySplit="${top}" topLeftCell="A${top + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${sel}" sqref="${sel}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`;
  const sheet1 = `${HEAD}<worksheet ${NS}><sheetPr><tabColor rgb="FF0054A0"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${LAST}${end}"/>${view(HDR, `A${first}`, true)}${cols(COLUMNS.map((c) => c[1]))}<sheetData>`
    + row(1, 34, [cell('A1', S.title, 'Trade shows'), ...fillTo(1, S.navy, LAST)])
    + row(2, 22, [cell('A2', S.sub, sub), ...fillTo(2, S.navy, LAST)])
    + row(3, 26, [cell('A3', S.counts, `${n.yes} going     ${n.maybe} maybe     ${n.no} not going`, tally), ...fillTo(3, S.tint, LAST)])
    + row(4, 22, [cell('A4', S.tip, 'Change any cell. To add a show, type in the first empty row under the table. Changes here stay in this file; the Quote Desk website is not updated.')])
    + row(HDR, 26, COLUMNS.map((c, i) => cell(`${String.fromCharCode(65 + i)}${HDR}`, ['Attending', 'Seats'].includes(c[0]) ? S.headC : S.head, c[0])))
    + data.join('') + '</sheetData>'
    + cf(range('F'), STATUS.map((s, i) => rule(i, i + 1, `$F${first}="${s[1]}"`)).join(''))
    + cf(range('G'), rule(4, 4, `AND($F${first}="Going",$G${first}="")`))
    + cf(`A${first}:${LAST}${far}`, rule(3, 5, `$F${first}="Not going"`) + rule(5, 6, `AND(ROW()>${first},$D${first}<>"",$A${first}<>$A${first - 1})`))
    + `<dataValidations count="2">${pick('F', STATUS.map((s) => s[1]), 'Attending')}${pick('J', BOOTH.map((b) => b[1]), 'Booth')}</dataValidations>`
    + page('Trade shows')
    + `<ignoredErrors><ignoredError sqref="A${first}:A${end}" calculatedColumn="1"/></ignoredErrors>`
    + `${opts.logo ? '<drawing r:id="rId2"/>' : ''}<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`;
  const table = `${HEAD}<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="${T}" displayName="${T}" ref="A${HDR}:${LAST}${end}" totalsRowShown="0"><autoFilter ref="A${HDR}:${LAST}${end}"/><tableColumns count="${COLUMNS.length}">`
    + COLUMNS.map(([c], i) => { const f = c === 'Month' ? F_MONTH : c === 'Still needed' ? F_NEEDED : ''; return `<tableColumn id="${i + 1}" name="${c}"${f ? `><calculatedColumnFormula>${x(f)}</calculatedColumnFormula></tableColumn>` : '/>'}`; }).join('')
    + '</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>';

  // ---- sheet 2: each person's shows, joined by formula from the table
  const people = byPerson(rows);
  const when = (r) => (r.start ? `${MON[+r.start.slice(5, 7) - 1]} ${+r.start.slice(8)}, ${r.start.slice(0, 4)}` : r.month ? `${MON[+r.month.slice(5) - 1]} ${r.month.slice(0, 4)}, dates TBD` : 'Dates TBD');
  const said = (p) => rows.filter((r) => p.going.includes(r) || p.maybe.includes(r)).map((r) => `${when(r)}: ${r.name}${r.status === 'maybe' ? ' (maybe)' : ''}`).join('\n');
  const named = (k) => `ISNUMBER(SEARCH(", "&$A${k}&",",", "&${T}[Who is going]&","))`;
  const fCount = (st, k) => `IF($A${k}="",0,SUMPRODUCT((${T}[Attending]="${st}")*${named(k)}))`;
  const fList = (k) => `IF($A${k}="","",_xlfn.TEXTJOIN(CHAR(10),TRUE,IF((${T}[Attending]<>"Not going")*${named(k)},IF(ISNUMBER(${T}[Starts]),TEXT(${T}[Starts],"mmm d, yyyy"),IF(ISNUMBER(${T}[Month]),TEXT(${T}[Month],"mmm yyyy")&", dates TBD","Dates TBD"))&": "&${T}[Show]&IF(${T}[Attending]="Maybe"," (maybe)",""),"")))`;
  const rows2 = people.map((p, i) => {
    const k = 5 + i; const text = said(p);
    return row(k, 12 + 14.5 * lines(text, 84), [cell(`A${k}`, S.name, p.name), cell(`B${k}`, S.big, p.going.length, fCount('Going', k)), cell(`C${k}`, S.big, p.maybe.length, fCount('Maybe', k)), cell(`D${k}`, S.list, text, fList(k), true)]);
  });
  const sheet2 = `${HEAD}<worksheet ${NS}><sheetPr><tabColor rgb="FF00B8A1"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:D${4 + people.length}"/>${view(4, 'A5', false)}${cols([28, 10, 10, 88])}<sheetData>`
    + row(1, 34, [cell('A1', S.title, 'Who is going where'), ...fillTo(1, S.navy, 'D')])
    + row(2, 22, [cell('A2', S.sub, sub), ...fillTo(2, S.navy, 'D')])
    + row(3, 22, [cell('A3', S.tip, 'Fills itself in from the Trade shows sheet. To add someone, copy a row down and type their name over it, spelled the same way.')])
    + row(4, 26, [cell('A4', S.head, 'Person'), cell('B4', S.headC, 'Going'), cell('C4', S.headC, 'Maybe'), cell('D4', S.head, 'Shows')])
    + `${rows2.join('')}</sheetData>${page('Who is going where')}</worksheet>`;

  const z = new JSZip(); const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${to}"/>`).join('')}</Relationships>`;
  const CT = 'application/vnd.openxmlformats-officedocument.';
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${[['workbook', 'spreadsheetml.sheet.main'], ['worksheets/sheet1', 'spreadsheetml.worksheet'], ['worksheets/sheet2', 'spreadsheetml.worksheet'], ['tables/table1', 'spreadsheetml.table'], ['styles', 'spreadsheetml.styles'], ['sharedStrings', 'spreadsheetml.sharedStrings'], ...(opts.logo ? [['drawings/drawing1', 'drawing']] : [])].map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="${CT}${t}+xml"/>`).join('')}</Types>`);
  z.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]));
  z.file('xl/workbook.xml', `${HEAD}<workbook ${NS}><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews><sheets><sheet name="Trade shows" sheetId="1" r:id="rId1"/><sheet name="Who is going where" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'Trade shows'!$${HDR}:$${HDR}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="1">'Who is going where'!$4:$4</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'styles', 'styles.xml'], ['rId4', 'sharedStrings', 'sharedStrings.xml']]));
  z.file('xl/worksheets/sheet1.xml', sheet1); z.file('xl/worksheets/sheet2.xml', sheet2); z.file('xl/tables/table1.xml', table); z.file('xl/styles.xml', stylesXml());
  z.file('xl/worksheets/_rels/sheet1.xml.rels', rels([['rId1', 'table', '../tables/table1.xml'], ...(opts.logo ? [['rId2', 'drawing', '../drawings/drawing1.xml']] : [])]));
  z.file('xl/sharedStrings.xml', `${HEAD}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((t) => `<si><t xml:space="preserve">${x(t)}</t></si>`).join('')}</sst>`);
  if (opts.logo) {
    // The white logo on its navy band, at the right end of the title rows (the picture is 420 x 127).
    z.file('xl/media/logo.png', opts.logo);
    z.file('xl/drawings/_rels/drawing1.xml.rels', rels([['rId1', 'image', '../media/logo.png']]));
    z.file('xl/drawings/drawing1.xml', `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>10</xdr:col><xdr:colOff>1400000</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>95250</xdr:rowOff></xdr:from><xdr:ext cx="1701000" cy="514350"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Advanced Navigation America"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1701000" cy="514350"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
  }
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
