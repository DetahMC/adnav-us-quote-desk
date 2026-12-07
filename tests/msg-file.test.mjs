// Outlook .msg emails added on the Customer step are read for terms and defense wording (Sean, 7 Dec 2026).
// The test writes .msg files to the Compound File Binary spec ([MS-CFB] version 3, [MS-OXMSG] property streams).
import test from 'node:test';
import assert from 'node:assert/strict';
import { msgText } from '../web/core/msg.js';
import { scanText } from '../web/core/evidence.js';

const SS = 512, MSS = 64, CUTOFF = 4096, END = 0xfffffffe, FREE = 0xffffffff, FATSECT = 0xfffffffd;
// entries: [{ name, type: 2 stream | 1 storage, data?, children? }], entry 0 is the root (type 5).
function writeCfb(entries) {
  const mini = [], big = [];
  for (const e of entries.slice(1)) if (e.type === 2) (e.data.length < CUTOFF ? mini : big).push(e);
  // Mini stream: 64-byte sectors.
  const miniFat = []; const miniParts = [];
  for (const e of mini) {
    const n = Math.max(1, Math.ceil(e.data.length / MSS)); e.start = miniFat.length;
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1);
    const pad = new Uint8Array(n * MSS); pad.set(e.data); miniParts.push(pad);
  }
  const miniStream = Buffer.concat(miniParts);
  const secs = (len) => Math.ceil(len / SS);
  const dirSecs = secs(entries.length * 128), mfSecs = secs(miniFat.length * 4), msSecs = secs(miniStream.length);
  const bigSecs = big.reduce((a, e) => a + secs(e.data.length), 0);
  let nFat = 1; while (nFat * (SS / 4) < nFat + dirSecs + mfSecs + msSecs + bigSecs) nFat++;
  const fat = []; const run = (n) => { const s = fat.length; for (let i = 0; i < n; i++) fat.push(i === n - 1 ? END : fat.length + 1); return n ? s : END; };
  for (let i = 0; i < nFat; i++) fat.push(FATSECT);
  const dirStart = run(dirSecs), mfStart = run(mfSecs), msStart = run(msSecs);
  for (const e of big) e.start = run(secs(e.data.length));
  entries[0].start = msStart; entries[0].size = miniStream.length;
  while (fat.length < nFat * SS / 4) fat.push(FREE);
  const out = Buffer.alloc(SS * (1 + fat.filter((x) => x !== FREE).length));
  const sec = (n) => SS * (n + 1);
  // Header.
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(out, 0);
  out.writeUInt16LE(0x3e, 24); out.writeUInt16LE(3, 26); out.writeUInt16LE(0xfffe, 28); out.writeUInt16LE(9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(nFat, 44); out.writeUInt32LE(dirStart, 48); out.writeUInt32LE(CUTOFF, 56);
  out.writeUInt32LE(mfSecs ? mfStart : END, 60); out.writeUInt32LE(mfSecs, 64); out.writeUInt32LE(END, 68); out.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) out.writeUInt32LE(i < nFat ? i : FREE, 76 + i * 4);
  fat.forEach((v, i) => out.writeUInt32LE(v, sec(0) + i * 4));
  // Directory: each storage's children hang off it as a right-leaning chain (a valid, if unbalanced, tree).
  for (const e of entries) { e.left = FREE; e.right = FREE; e.child = FREE; }
  for (const e of entries) if (e.children && e.children.length) { e.child = e.children[0]; e.children.forEach((c, i) => { entries[c].right = e.children[i + 1] ?? FREE; }); }
  entries.forEach((e, i) => {
    const o = sec(dirStart) + i * 128; const nm = Buffer.from(e.name + '\0', 'utf16le'); nm.copy(out, o);
    out.writeUInt16LE(nm.length, o + 64); out.writeUInt8(e.type, o + 66); out.writeUInt8(1, o + 67);
    out.writeUInt32LE(e.left, o + 68); out.writeUInt32LE(e.right, o + 72); out.writeUInt32LE(e.child, o + 76);
    out.writeUInt32LE(e.type === 1 ? 0 : e.start ?? END, o + 116); out.writeUInt32LE(e.type === 5 ? e.size : e.type === 2 ? e.data.length : 0, o + 120);
  });
  for (let i = entries.length; i < dirSecs * 4; i++) { const o = sec(dirStart) + i * 128; out.writeUInt32LE(FREE, o + 68); out.writeUInt32LE(FREE, o + 72); out.writeUInt32LE(FREE, o + 76); }
  const putChain = (start, data) => { let s = start; for (let o = 0; o < data.length; o += SS) { Buffer.from(data.subarray(o, o + SS)).copy(out, sec(s)); s = fat[s]; } };
  const mfBuf = Buffer.alloc(mfSecs * SS, 0xff); miniFat.forEach((v, i) => mfBuf.writeUInt32LE(v, i * 4));
  if (mfSecs) putChain(mfStart, mfBuf); if (msSecs) putChain(msStart, miniStream);
  for (const e of big) putChain(e.start, e.data);
  return new Uint8Array(out);
}
const w = (s) => Buffer.from(s + '\0', 'utf16le');
function makeMsg(props, { attachmentBody } = {}) {
  const entries = [{ name: 'Root Entry', type: 5, children: [] }];
  for (const [tag, v] of Object.entries(props)) { entries[0].children.push(entries.length); entries.push({ name: `__substg1.0_${tag}`, type: 2, data: typeof v === 'string' ? w(v) : v }); }
  if (attachmentBody) { const d = entries.length; entries[0].children.push(d); entries.push({ name: '__attach_version1.0_#00000000', type: 1, children: [d + 1] }); entries.push({ name: '__substg1.0_1000001F', type: 2, data: w(attachmentBody) }); }
  return writeCfb(entries);
}
const head = { '0037001F': 'RFQ 4471 - Certus Evo spares', '0C1A001F': 'Debora Bourgeois', '5D01001F': 'debora.bourgeois@example.com', '0E04001F': 'Sales Person' };

test('A short Outlook email: sender, subject and body are read, an attachment\'s text is not', () => {
  const t = msgText(makeMsg({ ...head, '1000001F': 'Please quote 2 x CERTUS-EVO-BASE. FAR and DFARS flowdowns apply.\r\nThanks, Debora' }, { attachmentBody: 'ATTACHMENT TEXT' }));
  assert.match(t, /^From: Debora Bourgeois <debora\.bourgeois@example\.com>/);
  assert.match(t, /Subject: RFQ 4471 - Certus Evo spares/);
  assert.match(t, /FAR and DFARS flowdowns apply/);
  assert.doesNotMatch(t, /ATTACHMENT TEXT/);
  assert.ok(scanText(t, 'RFQ 4471.msg').length > 0, 'defense wording in the email is found');
});

test('A long Outlook email (body outside the mini stream) is read whole', () => {
  const body = 'Please quote the attached list.\r\n' + 'Line item detail. '.repeat(600) + '\r\nOur terms and conditions LGL-50.F1 apply.';
  const t = msgText(makeMsg({ ...head, '1000001F': body }));
  assert.ok(t.includes('LGL-50.F1 apply'), 'end of a long body');
  assert.ok(t.length > 10000);
});

test('An 8-bit (ANSI) Outlook email and an HTML-only one are read too', () => {
  const ansi = msgText(makeMsg({ '0037001E': Buffer.from('RFQ ansi\0', 'latin1'), '1000001E': Buffer.from('Body in ANSI, caf\xe9\0', 'latin1') }));
  assert.match(ansi, /Subject: RFQ ansi/); assert.match(ansi, /Body in ANSI, café/);
  const html = msgText(makeMsg({ ...head, '10130102': Buffer.from('<html><style>p{}</style><p>Ship to Groton&amp;co</p><div>by Friday</div></html>') }));
  assert.match(html, /Ship to Groton&co\nby Friday/);
});

test('Not a .msg, or one with no readable body: null, so the Desk says to read it yourself', () => {
  assert.equal(msgText(new TextEncoder().encode('Subject: hi\r\n\r\nplain eml')), null);
  assert.equal(msgText(makeMsg({ ...head, '10090102': Buffer.from('compressed rtf') })), null);
});
