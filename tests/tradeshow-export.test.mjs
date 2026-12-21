// Trade shows downloads (21 Dec 2026): the Excel workbook and the PDF say what the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { exportRows, byPerson, clashes, dateText } from '../web/core/tradeshow-model.js';
import { tradeShowXlsx, COLUMNS } from '../web/core/tradeshow-xlsx.js';
import { tradeShowPdf } from '../web/core/tradeshow-pdf.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip'); const { jsPDF } = require('jspdf'); const { DOMParser } = require('@xmldom/xmldom'); const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const file = (p) => fs.readFileSync(new URL(`../web/${p}`, import.meta.url));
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
const opts = { asOf: '2026-12-21', scope: 'All 7 upcoming shows', logo: new Uint8Array(file('logo.png')) };

test('rows: date order, plain words, and what each show still needs', () => {
  assert.deepEqual(rows.map((r) => r.name), ['Team show', 'Early Feb', 'Expo <A> & "B"', 'Month only', 'Empty', 'Skipped', 'No date yet']);
  assert.equal(dateText(SHOWS[4]), 'Dec 29 – Jan 2');
  assert.equal(row('Expo <A> & "B"').needed, '2 more names'); // a deleted person does not count
  assert.equal(row('Month only').needed, 'Dates'); assert.equal(row('Empty').needed, 'Names'); assert.equal(row('Team show').needed, '');
  assert.equal(row('Expo <A> & "B"').notes, 'One. Two.'); assert.equal(row('No date yet').notes, 'Details pending.');
  assert.deepEqual(byPerson(rows).map((p) => [p.name, p.going.length]), [['Entire team', 1], ['Ann Lee', 2], ['Bo Diaz', 1]]);
  assert.deepEqual(clashes(rows).map((c) => [c.name, c.a.name, c.b.name]), [['Ann Lee', 'Early Feb', 'Expo <A> & "B"']]);
});

test('Excel: real dates, one table covering every show, pick lists, and well-formed parts', async () => {
  const z = await JSZip.loadAsync(await tradeShowXlsx(rows, opts, JSZip));
  for (const n of Object.keys(z.files).filter((f) => /\.(xml|rels)$/.test(f))) {
    const errs = []; new DOMParser({ errorHandler: (l, m) => errs.push(m) }).parseFromString(await z.file(n).async('string'), 'text/xml'); assert.deepEqual(errs, [], n);
  }
  const sheet = await z.file('xl/worksheets/sheet1.xml').async('string'); const table = await z.file('xl/tables/table1.xml').async('string');
  assert.match(table, /ref="A5:K12"/);
  assert.deepEqual([...table.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m) => m[1]), COLUMNS.map((c) => c[0]));
  assert.match(sheet, /<c r="B6" s="\d+"><v>46385<\/v>/); // 29 Dec 2026 as a date Excel can sort
  assert.match(sheet, /<c r="A9" s="\d+"><v>46419<\/v>/); // February 2027, typed as a month only
  assert.match(sheet, /"Going,Maybe,Not going"/); assert.match(sheet, /"Booth,Walking the floor,Not decided"/);
  assert.doesNotMatch(await z.file('xl/worksheets/sheet2.xml').async('string'), /Skipped/);
});

test('Excel: an empty list and a file with no logo still open as a table', async () => {
  const z = await JSZip.loadAsync(await tradeShowXlsx([], { ...opts, logo: null }, JSZip));
  assert.match(await z.file('xl/tables/table1.xml').async('string'), /ref="A5:K6"/);
  assert.equal(z.file('xl/drawings/drawing1.xml'), null);
});

test('PDF: every show, and the people and open items at the end; long lists run on to more pages', async () => {
  const fonts = { medium: file('vendor/fonts/Urbanist-Medium.ttf').toString('base64'), bold: file('vendor/fonts/Urbanist-Bold.ttf').toString('base64') };
  const read = async (list) => {
    const doc = await pdfjs.getDocument({ data: tradeShowPdf(list, { ...opts, fonts }, jsPDF), verbosity: 0 }).promise; const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ').replace(/\s+/g, ' '));
    return pages;
  };
  const p = await read(rows);
  for (const r of rows) assert.ok(p[0].includes(r.name), r.name);
  assert.match(p.at(-1), /Still to sort out/); assert.match(p.at(-1), /Ann Lee: Early Feb \(Feb 1–2, 2027\) and Expo/);
  const many = exportRows(Array.from({ length: 90 }, (_, i) => show({ name: `Show ${i}x`, start: `2027-0${1 + (i % 9)}-10`, people: ['a'] })), (id) => NAMES[id]);
  const long = await read(many); const shows = long.filter((t) => t.startsWith('Trade shows')).join(' ');
  for (const r of many) assert.ok(shows.includes(r.name), r.name);
  assert.ok(long.filter((t) => t.startsWith('People')).length > 1);
});

test('PDF: a few shows too many for the page are set tighter, not left alone on a page of their own', () => {
  const fonts = { medium: file('vendor/fonts/Urbanist-Medium.ttf').toString('base64'), bold: file('vendor/fonts/Urbanist-Bold.ttf').toString('base64') };
  const pagesFor = (n) => { const list = exportRows(Array.from({ length: n }, (_, i) => show({ name: `Show ${i}`, city: 'Tampa, FL', start: '2027-03-10', status: 'no' })), () => ''); return (Buffer.from(tradeShowPdf(list, { ...opts, fonts }, jsPDF)).toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length; };
  assert.deepEqual([12, 13, 14, 24].map(pagesFor), [1, 1, 1, 2]);
});
