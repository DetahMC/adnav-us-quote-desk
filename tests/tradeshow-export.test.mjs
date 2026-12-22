// Trade shows downloads (21 Dec 2026): the Excel workbook and the PDF say what the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { exportRows, dateText, yearsOf } from '../web/core/tradeshow-model.js';
import { tradeShowXlsx } from '../web/core/tradeshow-xlsx.js';
import { tradeShowPdf } from '../web/core/tradeshow-pdf.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip'); const { jsPDF } = require('jspdf'); const { DOMParser } = require('@xmldom/xmldom'); const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const NAMES = { a: 'Ann Lee', b: 'Bo Diaz' };
const show = (o) => ({ id: o.name, name: '', start: '', end: '', month: '', city: '', status: 'yes', people: [], everyone: false, seats: null, booth: '', notes: '', pending: false, ...o });
const SHOWS = [
  show({ name: 'No date yet', status: 'maybe', pending: true }),
  show({ name: 'Expo <A> & "B"', start: '2027-02-02', end: '2027-02-04', city: 'Tampa, FL', people: ['a', 'gone'], seats: 3, booth: 'floor', notes: 'One.\n\nTwo.' }),
  show({ name: 'Early Feb', start: '2027-02-01', end: '2027-02-02', people: ['a'] }),
  show({ name: 'Month only', month: '2027-02', people: ['b'], seats: 1 }),
  show({ name: 'Team show', start: '2026-12-29', end: '2027-01-02', everyone: true, seats: 9 }),
  show({ name: 'Empty', start: '2027-05-01' }),
  show({ name: 'Skipped', start: '2027-06-01', status: 'no', people: ['b'] }),
];
const rows = exportRows(SHOWS, (id) => NAMES[id] || '');
const row = (n) => rows.find((r) => r.name === n);
const opts = { asOf: '2026-12-21', scope: 'All 7 upcoming shows' };

test('rows: date order, plain words, and a gap written where its answer will go', () => {
  assert.deepEqual(rows.map((r) => r.name), ['Team show', 'Early Feb', 'Expo <A> & "B"', 'Month only', 'Empty', 'Skipped', 'No date yet']);
  assert.equal(dateText(SHOWS[4]), 'Dec 29 – Jan 2'); assert.equal(row('Month only').dates, 'Feb, dates TBD');
  assert.deepEqual(rows.map((r) => [r.who, r.gap]), [['Entire team', false], ['Ann Lee', false], ['Ann Lee (2 more needed)', true], ['Bo Diaz', false], ['No one yet', true], ['Bo Diaz', false], ['', false]]); // a deleted person does not count
  assert.equal(row('Expo <A> & "B"').notes, 'Walking the floor. One. Two.'); assert.equal(row('No date yet').notes, 'Details pending.');
  assert.equal(yearsOf(rows), '2026–2027'); assert.equal(yearsOf([row('Early Feb')]), '2027'); assert.equal(yearsOf([]), '');
});

test('Excel: one well-formed table with real dates, a pick list and live counts', async () => {
  for (const list of [rows, []]) {
    const z = await JSZip.loadAsync(await tradeShowXlsx(list, opts, JSZip));
    for (const n of Object.keys(z.files).filter((f) => /\.(xml|rels)$/.test(f))) {
      const errs = []; new DOMParser({ errorHandler: (l, m) => errs.push(m) }).parseFromString(await z.file(n).async('string'), 'text/xml'); assert.deepEqual(errs, [], n);
    }
    const sheet = await z.file('xl/worksheets/sheet1.xml').async('string'); const table = await z.file('xl/tables/table1.xml').async('string');
    const at = (ref) => (new RegExp(`<c r="${ref}"[^>]*>(?:<is><t[^>]*>|<f>[^<]*</f>|)(?:<v>)?([^<]*)`).exec(sheet) || [])[1];
    assert.deepEqual([...table.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m, i) => [m[1], at(`${'ABCDEFG'[i]}4`)]), ['Start', 'End', 'Show', 'City', 'Status', "Who's going", 'Notes'].map((c) => [c, c]));
    assert.ok(table.includes(`ref="A4:G${4 + Math.max(list.length, 1)}"`)); assert.match(sheet, /"Going,Maybe,Not going"/);
    assert.match(at('A2'), list.length ? /5 going, 1 maybe, 1 not going/ : /0 going/);
    if (!list.length) continue;
    assert.equal(at('A5'), '46385'); assert.equal(at('B5'), '46389'); // 29 Dec 2026 to 2 Jan 2027, dates Excel can sort
    assert.equal(at('A8'), 'Feb 2027, TBD'); assert.equal(at('A11'), 'TBD'); assert.equal(at('C7'), 'Expo &lt;A&gt; &amp; &quot;B&quot;'); assert.equal(at('F9'), 'No one yet');
  }
});

test('PDF: Going, Maybe, Not going; nothing is lost when a list runs on', async () => {
  const read = async (list) => {
    const doc = await pdfjs.getDocument({ data: tradeShowPdf(list, opts, jsPDF), verbosity: 0 }).promise; const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ').replace(/\s+/g, ' '));
    return pages;
  };
  const [p, ...more] = await read(rows); assert.equal(more.length, 0);
  for (const r of rows) assert.ok(p.includes(r.name), r.name);
  assert.ok(p.indexOf('Going (5)') < p.indexOf('Maybe (1)') && p.indexOf('Maybe (1)') < p.indexOf('Not going (1)'));
  assert.match(p, /Dec 29 – Jan 2, 2027/); // the year is said when the shows run over a new year
  const many = exportRows(Array.from({ length: 90 }, (_, i) => show({ name: `Show ${i}x`, start: `2027-0${1 + (i % 9)}-10`, people: ['a'] })), () => 'Łukasz Nuñez');
  const long = await read(many); assert.ok(long.length > 2); assert.match(long[1], /^Going, continued/);
  for (const r of many) assert.ok(long.join(' ').includes(r.name), r.name);
  assert.match(long[0], /Lukasz Nuñez/); assert.equal((await read([])).length, 1);
});
