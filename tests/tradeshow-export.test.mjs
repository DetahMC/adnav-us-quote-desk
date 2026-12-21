// Trade shows downloads (21 Dec 2026): the Excel workbook and the PDF say what the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { exportRows, byPerson, clashes, dateText, attention, dayText, daysOf, shortNames } from '../web/core/tradeshow-model.js';
import { tradeShowXlsx } from '../web/core/tradeshow-xlsx.js';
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

const xl = async (list, o = {}) => JSZip.loadAsync(await tradeShowXlsx(list, { ...opts, people: Object.values(NAMES), ...o }, JSZip));
const part = (z, n) => z.file(`xl/${n}.xml`).async('string');

test('attention: what to do next, soonest first', () => {
  assert.deepEqual(attention(rows).map((a) => [a.title, a.text]), [
    ['Ann Lee is double-booked', 'Early Feb (Feb 1–2) and Expo <A> & "B" (Feb 2–4)'],
    ['Expo <A> & "B"', 'Feb 2–4 · Name 2 more (1 of 3 so far)'],
    ['Month only', 'Confirm the dates (expected February 2027)'],
    ['Empty', 'May 1 · Name who is going'],
  ]);
  assert.equal(dayText(row('Team show')), '29 – Jan 2'); assert.equal(daysOf(row('Team show')), 5); assert.equal(daysOf(row('Month only')), 0);
  assert.deepEqual(shortNames(['Ann Lee', 'Ann Ray', 'CJ']), { 'Ann Lee': 'Ann Lee', 'Ann Ray': 'Ann Ray', CJ: 'CJ' });
});

test('Excel: well-formed parts, real dates, a tick column per person, pick lists', async () => {
  const z = await xl(rows);
  for (const n of Object.keys(z.files).filter((f) => /\.(xml|rels)$/.test(f))) {
    const errs = []; new DOMParser({ errorHandler: (l, m) => errs.push(m) }).parseFromString(await z.file(n).async('string'), 'text/xml'); assert.deepEqual(errs, [], n);
  }
  const sheet = await part(z, 'worksheets/sheet2'); const table = await part(z, 'tables/table1');
  const cols = [...table.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(cols.slice(0, 13), ['Month', 'Starts', 'Ends', 'Show', 'City', 'Status', 'Entire team', 'Ann', 'Bo', 'Seats', 'Still needed', 'Booth', 'Notes']);
  assert.match(table, /ref="A4:P11"/);
  assert.match(sheet, /<c r="B5" s="\d+"><v>46385<\/v>/); // 29 Dec 2026 as a date Excel can sort
  assert.match(sheet, /<c r="A8" s="\d+"><f>[^<]*DATE\(2027,2,1\)\)<\/f><v>46419<\/v>/); // February 2027, typed as a month only
  assert.match(sheet, /"Going,Maybe,Not going"/); assert.match(sheet, /"Booth,Walking the floor,Not decided"/);
});

test('Excel: the board shows each person in the right month, and leaves out shows we are not going to', async () => {
  const board = await part(await xl(rows), 'worksheets/sheet1');
  const at = (ref) => (new RegExp(`<c r="${ref}"[^>]*>(?:<f[^>]*>[^<]*</f>)?<v>([^<]*)</v>`).exec(board) || [])[1] || '';
  assert.equal(at('E8'), '29 – Jan 2: Team show'); // December 2026, the whole team
  assert.equal(at('G9'), '1–2: Early Feb\n2–4: Expo &lt;A&gt; &amp; &quot;B&quot;'); assert.equal(at('D9'), '2'); // Ann, and her clash
  assert.equal(at('G10'), 'TBD: Month only');
  assert.doesNotMatch(board, /Skipped/);
});

test('Excel: awkward names, an empty list and no logo still make a valid table', async () => {
  const cols = async (people) => [...(await part(await xl([], { people, logo: null }), 'tables/table1')).matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m) => m[1]);
  const c = await cols(['Show', 'Ann Lee', 'Ann Ray', '[#]', "D'Arcy X"]);
  assert.equal(new Set(c.map((n) => n.toLowerCase())).size, c.length); assert.ok(c.includes('Show 2')); assert.ok(c.includes('DArcy'));
  assert.equal((await xl([], { logo: null })).file('xl/drawings/drawing1.xml'), null);
});

test('PDF: the year, the people and the details; long lists run on to more pages', async () => {
  const fonts = { medium: file('vendor/fonts/Urbanist-Medium.ttf').toString('base64'), bold: file('vendor/fonts/Urbanist-Bold.ttf').toString('base64') };
  const read = async (list) => {
    const doc = await pdfjs.getDocument({ data: tradeShowPdf(list, { ...opts, fonts }, jsPDF), verbosity: 0 }).promise; const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ').replace(/\s+/g, ' '));
    return pages;
  };
  const p = await read(rows); assert.equal(p.length, 3);
  for (const r of rows) { assert.ok(p[0].includes(r.name), `planner: ${r.name}`); assert.ok(p[2].includes(r.name), `details: ${r.name}`); }
  assert.match(p[0], /No dates yet/); assert.match(p[1], /Needs attention/); assert.match(p[1], /Ann Lee is double-booked/);
  const many = exportRows(Array.from({ length: 90 }, (_, i) => show({ name: `Show ${i}x`, start: `2027-0${1 + (i % 9)}-10`, people: ['a'] })), (id) => NAMES[id]);
  const long = await read(many); const all = (t) => long.filter((q) => q.startsWith(t)).join(' ');
  for (const r of many) for (const t of ['Trade show planner', 'All shows']) assert.ok(all(t).includes(r.name), `${t}: ${r.name}`);
  assert.ok((await read([])).length >= 1);
});
