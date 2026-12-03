// Shared data in the private GitHub data repository (3 Dec 2026): first run on an empty repository,
// saves, a save that collides with someone else's, and trade show changes on top.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let file = null; let sha = 0; let collide = false; const puts = [];
const srv = http.createServer(async (req, res) => {
  const send = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/repos/DetahMC/adnav-quote-desk-data') return send(200, { private: true });
  if (req.url.startsWith('/repos/DetahMC/adnav-quote-desk-data/contents/shared-settings.json')) {
    if (req.method === 'GET') return file ? send(200, { content: Buffer.from(file).toString('base64'), sha: String(sha) }) : send(404, { message: 'This repository is empty.' });
    let b = ''; for await (const c of req) b += c; b = JSON.parse(b);
    if (collide) { collide = false; file = JSON.stringify({ ...JSON.parse(file || '{}'), other: 'theirs' }); sha++; return send(409, { message: 'sha mismatch' }); }
    if (file && b.sha !== String(sha)) return send(409, { message: 'sha mismatch' });
    puts.push(b.message); file = Buffer.from(b.content, 'base64').toString('utf8'); sha++;
    return send(200, { content: { sha: String(sha) } });
  }
  send(404, { message: 'Not Found' });
});
await new Promise((r) => srv.listen(0, r));
process.env.GITHUB_TOKEN = 'test'; process.env.GITHUB_API_URL = `http://127.0.0.1:${srv.address().port}`;
process.env.CONFIG_FILE = '/nonexistent/x.json';
const store = await import('../server/config-store.js');
const ts = await import('../server/tradeshows.js');

test('empty data repository: starts empty, first save creates the file', async () => {
  assert.deepEqual(await store.loadConfig(true), {});
  assert.equal(store.storageStatus().backend, 'github');
  await store.saveSection('owners', [{ id: 'a', name: 'A' }], 'test');
  assert.equal(JSON.parse(file).owners[0].name, 'A');
});

test('a save that collides with another save keeps both', async () => {
  collide = true;
  await store.saveSection('company', { name: 'X' }, 'test');
  const d = JSON.parse(file);
  assert.equal(d.other, 'theirs'); assert.equal(d.company.name, 'X'); assert.equal(d.owners[0].name, 'A');
});

test('trade shows: seed until the first change, then saved changes', async () => {
  const g = await ts.getTradeShows();
  assert.equal(g.seeded, true); assert.equal(g.data.shows.length, 34);
  const sof = g.data.shows.find((s) => s.name === 'SOF Week');
  assert.deepEqual([sof.start, sof.end, sof.seats, sof.people], ['2027-05-03', '2027-05-06', 4, ['cj', 'bob']]);
  await ts.changeTradeShows({ op: 'patchShow', id: sof.id, patch: { status: 'no', bogus: 1, seats: '' } });
  const saved = JSON.parse(file).tradeshows;
  const s2 = saved.shows.find((s) => s.id === sof.id);
  assert.equal(s2.status, 'no'); assert.equal(s2.seats, null); assert.equal('bogus' in s2, false);
  const add = await ts.changeTradeShows({ op: 'addShow', show: { name: 'New Expo', start: '2027-07-01', status: 'yes' } });
  assert.ok(add.id);
  const p = await ts.changeTradeShows({ op: 'savePerson', person: { name: 'Pat', email: 'pat@example.com' } });
  await ts.changeTradeShows({ op: 'patchShow', id: add.id, patch: { people: [p.id] } });
  await ts.changeTradeShows({ op: 'deletePerson', id: p.id });
  const last = JSON.parse(file).tradeshows;
  assert.deepEqual(last.shows.find((s) => s.id === add.id).people, []);
  await assert.rejects(ts.changeTradeShows({ op: 'addShow', show: { name: ' ' } }), /show name/);
  const r = await ts.changeTradeShows({ op: 'restore', value: { shows: [], people: [] } });
  assert.equal(r.skipped, true); // never over a saved list
  assert.equal(JSON.parse(file).tradeshows.shows.length, 35);
  assert.match(puts.at(-2), /Trade shows/);
});

test.after(() => srv.close());
