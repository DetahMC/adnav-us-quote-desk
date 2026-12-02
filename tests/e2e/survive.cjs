// Saved account owners survive the free host forgetting its settings on every deploy, even when a
// browser that never saw the list (or an automated check) uses the site first. Runs its own server.
//   node tests/e2e/survive.cjs
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const PORT = 8093; const base = `http://localhost:${PORT}/`;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qd-survive-')), 'settings.json');
const start = () => new Promise((ok) => { const p = spawn('node', ['server/server.js'], { env: { ...process.env, PORT, CONFIG_FILE: file, GITHUB_TOKEN: '' }, stdio: 'ignore' }); setTimeout(() => ok(p), 1500); });
const deploy = async (p) => { p.kill(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(file, { force: true }); return start(); }; // a deploy: new server, empty disk
const owners = async () => (await (await fetch(base + 'api/config')).json()).data.owners || [];
(async () => {
  const errors = []; let srv = await start(); const b = await chromium.launch();
  // Sean's browser saves the list in Settings.
  const sean = await b.newContext(); const sp = await sean.newPage(); await sp.goto(base + '#/settings/owners'); await sp.waitForSelector('[data-action="set-owner-add"]');
  await sp.click('[data-action="set-owner-add"]'); await sp.fill('[data-owner="2"][data-k="name"]', 'Ana Rivera'); await sp.click('[data-action="set-owners-save"]'); await sp.waitForTimeout(800);
  console.log('SAVED', (await owners()).map((o) => o.name));
  srv = await deploy(srv); console.log('DEPLOY 1', (await owners()).map((o) => o.name));
  // A new browser uses the site first and saves its own details (what the live checks did on 2 Dec).
  const other = await b.newContext(); const op = await other.newPage(); await op.goto(base);
  await op.evaluate(async () => fetch('api/owner/sean-suri/contact', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'new@example.com', base: [{ id: 'sean-suri', name: 'Sean Suri' }, { id: 'steven-price', name: 'Steven Price' }] }) }));
  await op.goto(base + '#/settings/owners'); await op.waitForTimeout(1000);
  console.log('AFTER NEW BROWSER', (await owners()).map((o) => o.name));
  // Sean comes back: his browser puts Ana back without losing the new email.
  await sp.goto(base + '#/'); await sp.reload(); await sp.waitForTimeout(1500);
  let list = await owners(); console.log('AFTER SEAN RETURNS', JSON.stringify(list.map((o) => [o.name, o.email])));
  if (!list.some((o) => o.name === 'Ana Rivera')) errors.push('Ana lost after deploy 1');
  if (list.find((o) => o.id === 'sean-suri')?.email !== 'new@example.com') errors.push('newer email lost');
  await op.reload(); await op.waitForTimeout(1500); // the other browser now sees, and remembers, the full list
  srv = await deploy(srv); await op.reload(); await op.waitForTimeout(1500); // second deploy: only the other browser comes back
  list = await owners(); console.log('DEPLOY 2 + OTHER BROWSER', list.map((o) => o.name));
  if (!list.some((o) => o.name === 'Ana Rivera')) errors.push('Ana lost after deploy 2');
  // An automated check (test header) cannot change the real list.
  await fetch(base + 'api/config/owners', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Quote-Desk-Test': '1' }, body: JSON.stringify({ value: [] }) });
  if (!(await owners()).some((o) => o.name === 'Ana Rivera')) errors.push('a test write changed the real list');
  console.log('ERRORS', errors); await b.close(); srv.kill();
})();
