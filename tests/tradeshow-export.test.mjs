// Trade shows downloads (21 Dec 2026): the Excel workbook and the PDF say what the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { exportRows, dateText, dayText, shortNames, travelers, yearsOf } from '../web/core/tradeshow-model.js';
import { tradeShowXlsx } from '../web/core/tradeshow-xlsx.js';
import { tradeShowPdf } from '../web/core/tradeshow-pdf.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip'); const { jsPDF } = require('jspdf'); const { DOMParser } = require('@xmldom/xmldom'); const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const NAMES = { a: 'Ann Lee', b: 'Bo Diaz' };
const letters = 'ABCDEFGHI';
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
const file = (p) => fs.readFileSync(new URL(`../web/${p}`, import.meta.url));
const opts = { asOf: '2026-12-21', scope: 'All 7 upcoming shows', logo: new Uint8Array(file('logo.png')) };

test('rows: date order, who is going, and what is missing', () => {
  assert.deepEqual(rows.map((r) => r.name), ['Team show', 'Early Feb', 'Expo <A> & "B"', 'Month only', 'Empty', 'Skipped', 'No date yet']);
  assert.equal(dateText(SHOWS[4]), 'Dec 29 – Jan 2'); assert.equal(dayText(row('Team show')), '29 – Jan 2'); assert.equal(dayText(row('Month only')), 'TBD');
  assert.equal(row('Expo <A> & "B"').more, 2); // a deleted person does not count
  assert.deepEqual(rows.filter((r) => r.nobody).map((r) => r.name), ['Empty']); assert.equal(row('Team show').more, 0);
  assert.equal(row('Expo <A> & "B"').notes, 'Walking the floor. One. Two.'); assert.equal(row('No date yet').notes, 'Details pending.');
  assert.deepEqual(travelers(rows, ['Cy Poe']), ['Ann Lee', 'Bo Diaz', 'Cy Poe']);
  assert.deepEqual(shortNames(['Ann Lee', 'Ann Ray', 'CJ']), { 'Ann Lee': 'Ann Lee', 'Ann Ray': 'Ann Ray', CJ: 'CJ' });
  assert.equal(yearsOf(rows), '2026–2027'); assert.equal(yearsOf([row('Early Feb')]), '2027'); assert.equal(yearsOf([]), '');
});

test('Excel: well-formed, a table to edit, and who goes where', async () => {
  for (const [list, o] of [[rows, opts], [[], { ...opts, logo: null }]]) {
    const z = await JSZip.loadAsync(await tradeShowXlsx(list, { ...o, people: Object.values(NAMES) }, JSZip));
    for (const n of Object.keys(z.files).filter((f) => /\.(xml|rels)$/.test(f))) {
      const errs = []; new DOMParser({ errorHandler: (l, m) => errs.push(m) }).parseFromString(await z.file(n).async('string'), 'text/xml'); assert.deepEqual(errs, [], n);
    }
    const [one, two, table] = await Promise.all(['worksheets/sheet1', 'worksheets/sheet2', 'tables/table1'].map((n) => z.file(`xl/${n}.xml`).async('string')));
    const at = (sheet, ref) => (new RegExp(`<c r="${ref}" s="\\d+"(?: t="\\w+")?>(?:<f>[^<]*</f>)?(?:<is><t[^>]*>|<v>)([^<]*)`).exec(sheet) || [])[1] || '';
    assert.deepEqual([...table.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m, i) => [m[1], at(one, `${letters[i]}5`)]), ['Month', 'Start', 'End', 'Show', 'City', 'Status', 'Who is going', 'Still need', 'Notes'].map((c) => [c, c]));
    assert.ok(table.includes(`ref="A5:I${5 + Math.max(list.length, 1)}"`)); assert.match(one, /"Going,Maybe,Not going"/);
    assert.equal(!!z.file('xl/media/logo.png'), !!o.logo);
    if (!list.length) continue;
    assert.match(at(one, 'A2'), /5 going, 1 maybe, 1 not going/);
    assert.deepEqual(['B6', 'C6', 'A9', 'B9', 'A12', 'G10', 'H8'].map((c) => at(one, c)), ['46385', '46389', '46419', 'TBD', 'No dates yet', 'No one yet', '2']); // 46385 is 29 Dec 2026, a date Excel can sort
    // Ann, then Bo: the team show counts for both, and a show we are not going to counts for nobody.
    assert.deepEqual(['F5', 'G5', 'F4', 'G4'].map((c) => at(two, c)), ['Ann Lee', 'Bo Diaz', '3', '2']);
    assert.deepEqual(['F6', 'G6', 'F7', 'G7', 'G9'].map((c) => at(two, c)), ['●', '●', '●', '', '●']); assert.equal(at(two, 'H10'), 'No one yet');
  }
});

test('PDF: the shows by month, then who goes where; nothing is lost when a list runs on', async () => {
  const fonts = { medium: file('vendor/fonts/Urbanist-Medium.ttf').toString('base64'), bold: file('vendor/fonts/Urbanist-Bold.ttf').toString('base64') };
  const read = async (list) => {
    const doc = await pdfjs.getDocument({ data: tradeShowPdf(list, { ...opts, fonts }, jsPDF), verbosity: 0 }).promise; const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ').replace(/\s+/g, ' '));
    return pages;
  };
  const p = await read(rows); assert.equal(p.length, 2);
  for (const r of rows) for (const page of p) assert.ok(page.includes(r.name), r.name);
  assert.match(p[0], /December 2026/); assert.match(p[0], /\+2 needed/); assert.match(p[0], /No one yet/); assert.match(p[1], /Who goes where/); assert.match(p[1], /2 more/);
  const crowd = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`p${i}`, `Person${i} Long`]));
  const many = exportRows(Array.from({ length: 90 }, (_, i) => show({ name: `Show ${i}x`, start: `2027-0${1 + (i % 9)}-10`, people: Object.keys(crowd).slice(0, 1 + (i % 16)) })), (id) => crowd[id]);
  const long = await read(many); const cut = long.findIndex((t) => t.includes('Who goes where')); assert.ok(cut > 2 && long.length > cut + 1);
  for (const r of many) for (const part of [long.slice(0, cut), long.slice(cut)]) assert.ok(part.join(' ').includes(r.name), r.name);
  assert.ok((await read([])).length >= 1);
});
