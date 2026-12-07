// Saved quotes on the site (7 Dec 2026): kept in the private data repository, read back after a restart,
// newer copy wins, deletes stay deleted, files round-trip, and test requests never touch the real copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const files = new Map(); // path -> {text, sha}
let commits = 0; let collideOnce = false;
const sha = (t) => crypto.createHash('sha1').update(t + Math.random()).digest('hex');
const srv = http.createServer(async (req, res) => {
  const send = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const base = '/repos/DetahMC/adnav-quote-desk-data';
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  if (p === base) return send(200, { default_branch: 'main' });
  if (p.startsWith(base + '/git/trees/')) return files.size ? send(200, { tree: [...files].map(([path, f]) => ({ path, type: 'blob', sha: f.sha })) }) : send(409, { message: 'Git Repository is empty.' });
  if (p.startsWith(base + '/git/blobs/')) { const s = p.split('/').pop(); const f = [...files.values()].find((x) => x.sha === s); return f ? send(200, { content: Buffer.from(f.text).toString('base64') }) : send(404, {}); }
  if (p.startsWith(base + '/contents/')) {
    const path = decodeURIComponent(p.slice((base + '/contents/').length)); const f = files.get(path);
    if (req.method === 'GET') return f ? send(200, { sha: f.sha }) : send(404, {});
    let b = ''; for await (const c of req) b += c; b = JSON.parse(b);
    if (collideOnce) { collideOnce = false; if (f) f.sha = sha('x'); return send(409, { message: 'sha mismatch' }); }
    if (f && b.sha !== f.sha) return send(409, { message: 'sha mismatch' });
    if (!f && b.sha) return send(422, { message: 'sha given for a new file' });
    commits++;
    if (req.method === 'DELETE') { files.delete(path); return send(200, {}); }
    const n = { text: Buffer.from(b.content, 'base64').toString('utf8'), sha: sha(path) }; files.set(path, n);
    return send(200, { content: { sha: n.sha } });
  }
  send(404, { message: 'Not Found' });
});
await new Promise((r) => srv.listen(0, r));
process.env.GITHUB_TOKEN = 'test'; process.env.GITHUB_API_URL = `http://127.0.0.1:${srv.address().port}`;
const qs = await import('../server/quotes-store.js');

const q = (id, at, extra = {}) => ({ id, updatedAt: at, customer: 'Example Co', lines: [], ...extra });

test('saves to the data repository and reads it back after a restart', async () => {
  await qs.saveQuote(q('q_aaaa1', '2026-12-07T10:00:00Z', { ownerId: 'seller-1' }));
  await qs.saveQuote(q('q_bbbb2', '2026-12-07T11:00:00Z'));
  await qs.flush();
  assert.ok(files.has('quotes/q_aaaa1.json') && files.has('quotes/q_bbbb2.json'));
  qs._reset();
  const list = await qs.listQuotes();
  assert.deepEqual(list.map((x) => x.id).sort(), ['q_aaaa1', 'q_bbbb2']);
  assert.equal(list.find((x) => x.id === 'q_aaaa1').ownerId, 'seller-1');
});

test('the newer copy wins; an older copy from another browser is ignored', async () => {
  await qs.saveQuote(q('q_aaaa1', '2026-12-07T12:00:00Z', { customer: 'Newer' }));
  const kept = await qs.saveQuote(q('q_aaaa1', '2026-12-07T09:00:00Z', { customer: 'Older' }));
  assert.equal(kept.customer, 'Newer');
  await qs.flush();
  assert.equal(JSON.parse(files.get('quotes/q_aaaa1.json').text).customer, 'Newer');
});

test('a burst of saves is one commit', async () => {
  const before = commits;
  for (let i = 0; i < 5; i++) await qs.saveQuote(q('q_bbbb2', `2026-12-07T13:00:0${i}Z`, { customer: 'v' + i }));
  await qs.flush();
  assert.equal(commits - before, 1);
  assert.equal(JSON.parse(files.get('quotes/q_bbbb2.json').text).customer, 'v4');
});

test('a write that collides is retried with the current version', async () => {
  collideOnce = true;
  await qs.saveQuote(q('q_bbbb2', '2026-12-07T14:00:00Z', { customer: 'after collision' }));
  await qs.flush();
  assert.equal(JSON.parse(files.get('quotes/q_bbbb2.json').text).customer, 'after collision');
});

test('files round-trip and survive a restart; deleting a quote leaves a tombstone and removes its files', async () => {
  const b64 = Buffer.from('%PDF-1.4 test').toString('base64');
  await qs.saveFile('q_aaaa1', 'doc:1733:customer email', { name: 'Customer email.txt', mime: 'text/plain', b64 });
  await qs.flush();
  qs._reset();
  assert.deepEqual(await qs.listFiles('q_aaaa1'), ['doc:1733:customer email']);
  assert.equal((await qs.getFile('q_aaaa1', 'doc:1733:customer email')).b64, b64);
  await qs.deleteQuote('q_aaaa1'); await qs.flush();
  const t = JSON.parse(files.get('quotes/q_aaaa1.json').text);
  assert.equal(t.deleted, true);
  assert.deepEqual(await qs.listFiles('q_aaaa1'), []);
  assert.ok(![...files.keys()].some((k) => k.startsWith('quote-files/q_aaaa1/')));
  // A browser that still has the old copy cannot bring it back.
  const back = await qs.saveQuote(q('q_aaaa1', '2026-12-07T23:00:00Z'));
  assert.equal(back.deleted, true);
});

test('test requests get a throwaway copy', async () => {
  const before = commits;
  await qs.saveQuote(q('q_test9', '2026-12-07T15:00:00Z'), true);
  await qs.saveFile('q_test9', 'salesforce', { name: 'x.pdf', mime: 'application/pdf', b64: 'AA==' }, true);
  await qs.flush();
  assert.equal(commits, before);
  assert.ok((await qs.listQuotes(true)).some((x) => x.id === 'q_test9'));
  assert.ok(!(await qs.listQuotes()).some((x) => x.id === 'q_test9'));
  assert.equal((await qs.getFile('q_test9', 'salesforce', true)).name, 'x.pdf');
  srv.close();
});
