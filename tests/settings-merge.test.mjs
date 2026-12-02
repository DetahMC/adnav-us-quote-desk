// Saved settings must survive the free host forgetting them, and test runs must never touch them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('A check that sends the test header writes to a throwaway copy, never the real settings', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qd-')); process.env.CONFIG_FILE = path.join(dir, 's.json');
  delete process.env.GITHUB_TOKEN;
  const cs = await import(`../server/config-store.js?x=${Date.now()}`);
  await cs.saveSection('owners', [{ id: 'sean', name: 'Sean', email: 'real@x' }], 'admin');
  await cs.saveSection('owners', [{ id: 'sean', name: 'Sean', email: 'sales.person@example.com' }], 'test', '', true);
  assert.equal((await cs.loadConfig(true)).owners[0].email, 'real@x');
  assert.equal((await cs.loadConfig(false, true)).owners[0].email, 'sales.person@example.com');
  assert.equal(JSON.parse(await fs.readFile(process.env.CONFIG_FILE, 'utf8')).owners[0].email, 'real@x');
});

test('Restoring owners merges person by person: a browser that never saw the list cannot wipe it', async () => {
  const src = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const body = /function mergeOwners\(a, b, aNewer\) \{[\s\S]*?\n\}/.exec(src)[0];
  const mergeOwners = new Function(`${body}; return mergeOwners;`)();
  const kept = [{ id: 'sean', name: 'Sean', title: 'Director', email: 's@x' }, { id: 'ana', name: 'Ana', title: 'AE', email: 'a@x' }, { id: 'old', name: 'Old', active: false }];
  const fresh = [{ id: 'sean', name: 'Sean', title: '', email: 'new@x' }, { id: 'steven-price', name: 'Steven Price' }];
  const m = mergeOwners(fresh, kept, true);
  assert.deepEqual(m.map((o) => o.id), ['sean', 'steven-price', 'ana', 'old']);
  assert.equal(m[0].email, 'new@x'); assert.equal(m[0].title, 'Director'); // newer wins, blanks filled
  assert.equal(m[3].active, false); // someone taken out stays out
});
