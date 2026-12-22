// Trade shows as an Excel file people can work in (Sean, 22 Dec 2026: useful and informative, nothing decorative).
// One sheet, one ordinary table, one row per show in date order. Real dates, filter buttons, a pick list for the
// status, and everything else is plain text to type over. The only colour is red, for a show we are going to that
// still needs people. Written as plain sheet XML with JSZip (already on the site), so no spreadsheet library loads.
import { STATUS, counts, longDate, yearsOf } from './tradeshow-model.js';
import { excelSerial } from './xlsx.js';

const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'; const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const COLS = [['Start', 14], ['End', 14], ['Show', 50], ['City', 22], ['Status', 12], ["Who's going", 36], ['Notes', 54]];

const S = { none: 0, title: 1, sub: 2, head: 3, date: 4, text: 5, show: 6 };
const line = (n, c, w = 'thin') => `<${n} style="${w}"><color rgb="${c}"/></${n}>`;
const top = (fmt, font, wrap) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"${wrap ? ' wrapText="1"' : ''}/></xf>`;
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="mmm\\ d\\,\\ yyyy"/></numFmts>`
  + `<fonts count="4">${['<sz val="11"/>', '<b/><sz val="16"/>', '<b/><sz val="11"/>', '<sz val="11"/><color rgb="FF555555"/>'].map((f) => `<font>${f}<name val="Calibri"/><family val="2"/></font>`).join('')}</fonts>`
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + `<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((n) => line(n, 'FFD0D0D0')).join('')}<diagonal/></border><border>${['left', 'right', 'top'].map((n) => line(n, 'FFD0D0D0')).join('')}${line('bottom', 'FF111111', 'medium')}<diagonal/></border></borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + `<xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>${top(164, 0)}${top(0, 0, true)}${top(0, 2, true)}</cellXfs>`
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="2"><dxf><font><color rgb="FFB00020"/></font></dxf><dxf><font><color rgb="FF8A8A8A"/></font></dxf></dxfs></styleSheet>';

/** How many lines a wrapped cell needs, word by word, the way Excel breaks them. */
const linesIn = (text, width) => {
  let used = 0; let n = 1;
  for (const w of String(text || '').split(' ')) { if (used && used + 1 + w.length > width) { n++; used = w.length; } else used += (used ? 1 : 0) + w.length; }
  return n;
};

/** The workbook as bytes. rows come from exportRows(); opts: { asOf: 'YYYY-MM-DD', scope: what the page was showing }. */
export async function tradeShowXlsx(rows, opts, JSZip) {
  const text = (ref, s, v) => (v ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`);
  const date = (ref, iso, other) => (iso ? `<c r="${ref}" s="${S.date}"><v>${excelSerial(iso)}</v></c>` : text(ref, S.date, other));
  const HDR = 4; const first = HDR + 1; const end = HDR + Math.max(rows.length, 1); const far = end + 300; // rows added below keep the list and the red
  const years = yearsOf(rows); const n = counts(rows);
  // The counts are a formula, so they stay right when someone changes a status in the file.
  const before = `${opts.scope}, as of ${longDate(opts.asOf)}. `; const num = (l) => `COUNTIF(E${first}:E${far},"${l}")`;
  const sum = `"${before.replace(/"/g, '""')}"&${num('Going')}&" going, "&${num('Maybe')}&" maybe, "&${num('Not going')}&" not going."`;
  const body = (rows.length ? rows : [null]).map((r, i) => {
    const k = first + i; if (!r) return `<row r="${k}">${COLS.map((c, j) => text(`${'ABCDEFG'[j]}${k}`, j < 2 ? S.date : S.text, '')).join('')}</row>`;
    const tall = Math.max(linesIn(r.name, 44), linesIn(r.city, 20), linesIn(r.who, 34), linesIn(r.notes, 52));
    const soon = r.month ? `${r.dates.slice(0, 3)} ${r.month.slice(0, 4)}, TBD` : 'TBD';
    // No customHeight: Excel opens the row this tall and still grows it when someone types more.
    return `<row r="${k}" ht="${tall * 15 + 4}">${date(`A${k}`, r.start, soon)}${date(`B${k}`, r.end, '')}${text(`C${k}`, S.show, r.name)}${text(`D${k}`, S.text, r.city)}${text(`E${k}`, S.text, r.attending)}${text(`F${k}`, S.text, r.who)}${text(`G${k}`, S.text, r.notes)}</row>`;
  }).join('');
  const cf = (sq, id, pr, f) => `<conditionalFormatting sqref="${sq}"><cfRule type="expression" dxfId="${id}" priority="${pr}"><formula>${x(f)}</formula></cfRule></conditionalFormatting>`;
  const sheet = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:G${end}"/>`
    + `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="${HDR}" topLeftCell="A${first}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${first}" sqref="A${first}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols>${COLS.map(([, w], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + `<row r="1" ht="24" customHeight="1">${text('A1', S.title, `Trade shows${years ? ` ${years}` : ''}`)}</row><row r="2"><c r="A2" s="${S.sub}" t="str"><f>${x(sum)}</f><v>${x(`${before}${n.yes} going, ${n.maybe} maybe, ${n.no} not going.`)}</v></c></row>`
    + `<row r="${HDR}" ht="20" customHeight="1">${COLS.map(([c], i) => text(`${'ABCDEFG'[i]}${HDR}`, S.head, c)).join('')}</row>${body}</sheetData>`
    + cf(`F${first}:F${far}`, 0, 1, `AND($E${first}="Going",OR($F${first}="",$F${first}="No one yet",ISNUMBER(SEARCH("needed",$F${first}))))`) + cf(`A${first}:G${far}`, 1, 2, `$E${first}="Not going"`)
    + `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Pick from the list" error="Going, Maybe or Not going." sqref="E${first}:E${far}"><formula1>"${STATUS.map((q) => q[1]).join(',')}"</formula1></dataValidation></dataValidations>`
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.25" footer="0.25"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>'
    + '<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>';
  const table = `${HEAD}<table xmlns="${MAIN}" id="1" name="TradeShows" displayName="TradeShows" ref="A${HDR}:G${end}" totalsRowShown="0"><autoFilter ref="A${HDR}:G${end}"/><tableColumns count="${COLS.length}">${COLS.map(([c], i) => `<tableColumn id="${i + 1}" name="${x(c)}"/>`).join('')}</tableColumns></table>`;

  const z = new JSZip(); const rels = (l) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${to}"/>`).join('')}</Relationships>`;
  z.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[['workbook', 'sheet.main'], ['worksheets/sheet1', 'worksheet'], ['tables/table1', 'table'], ['styles', 'styles']].map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="${CT}${t}+xml"/>`).join('')}</Types>`);
  z.file('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  z.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Trade shows" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'Trade shows'!$${HDR}:$${HDR}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', rels([['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml']]));
  z.file('xl/worksheets/sheet1.xml', sheet); z.file('xl/worksheets/_rels/sheet1.xml.rels', rels([['table', '../tables/table1.xml']])); z.file('xl/tables/table1.xml', table); z.file('xl/styles.xml', STYLES);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
