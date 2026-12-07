// Reads the text of an Outlook .msg file (a Compound File Binary, [MS-CFB], holding MAPI properties,
// [MS-OXMSG]) so a customer email saved from Outlook can be checked for terms and defense wording.
// Returns the sender, recipients, subject and plain-text body, or null when the file is not a .msg.

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END = 0xfffffffe, FREE = 0xffffffff;

function readCfb(bytes) {
  if (bytes.length < 512 || SIG.some((b, i) => bytes[i] !== b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o) => dv.getUint32(o, true);
  const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true);
  const nFat = u32(44), dirStart = u32(48), cutoff = u32(56), miniFatStart = u32(60);
  let difat = u32(68);
  const sector = (n) => (n + 1) * ss;
  const fatSectors = [];
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) fatSectors.push(u32(76 + i * 4));
  for (let guard = 0; fatSectors.length < nFat && difat !== END && difat !== FREE && guard < 10000; guard++) {
    const o = sector(difat);
    for (let i = 0; i < ss / 4 - 1 && fatSectors.length < nFat; i++) fatSectors.push(u32(o + i * 4));
    difat = u32(o + ss - 4);
  }
  const fat = [];
  for (const s of fatSectors) { const o = sector(s); for (let i = 0; i < ss / 4 && o + i * 4 + 4 <= bytes.length; i++) fat.push(u32(o + i * 4)); }
  const chain = (start, table) => { const out = []; for (let s = start; s !== END && s !== FREE && s < table.length && out.length <= table.length; s = table[s]) out.push(s); return out; };
  const big = (start, size) => {
    const parts = chain(start, fat).map((s) => bytes.subarray(sector(s), sector(s) + ss));
    const all = new Uint8Array(parts.length * ss); parts.forEach((p, i) => all.set(p, i * ss));
    return size == null ? all : all.subarray(0, size);
  };
  const dirBytes = big(dirStart);
  const dirs = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const d = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
    const nameLen = d.getUint16(64, true);
    let name = ''; for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(d.getUint16(i, true));
    dirs.push({ name, type: d.getUint8(66), left: d.getUint32(68, true), right: d.getUint32(72, true), child: d.getUint32(76, true), start: d.getUint32(116, true), size: d.getUint32(120, true) });
  }
  const root = dirs[0]; if (!root) return null;
  const miniStream = big(root.start, root.size);
  const miniFat = []; if (miniFatStart !== END && miniFatStart !== FREE) { const m = big(miniFatStart); const mv = new DataView(m.buffer, m.byteOffset, m.byteLength); for (let i = 0; i + 4 <= m.length; i += 4) miniFat.push(mv.getUint32(i, true)); }
  const read = (e) => {
    if (e.size < cutoff) {
      const out = new Uint8Array(e.size); let at = 0;
      for (const s of chain(e.start, miniFat)) { const piece = miniStream.subarray(s * mss, s * mss + mss); out.set(piece.subarray(0, Math.min(piece.length, e.size - at)), at); at += piece.length; if (at >= e.size) break; }
      return out;
    }
    return big(e.start, e.size);
  };
  // The streams directly under the root hold the message's own properties (attachments sit in sub-storages).
  const top = {}; const seen = new Set();
  const walk = (i) => { if (i === FREE || i >= dirs.length || seen.has(i)) return; seen.add(i); const e = dirs[i]; if (e.type === 2) top[e.name] = e; walk(e.left); walk(e.right); };
  walk(root.child);
  return { get: (name) => (top[name] ? read(top[name]) : null) };
}

export function msgText(bytes) {
  let cfb; try { cfb = readCfb(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); } catch { return null; }
  if (!cfb) return null;
  const prop = (tag) => {
    const w = cfb.get(`__substg1.0_${tag}001F`); if (w) return new TextDecoder('utf-16le').decode(w).replace(/\0+$/, '');
    const a = cfb.get(`__substg1.0_${tag}001E`); if (a) return new TextDecoder('windows-1252').decode(a).replace(/\0+$/, '');
    return '';
  };
  const from = [prop('0C1A'), prop('5D01') || prop('0C1F')].filter(Boolean);
  const head = [from.length ? `From: ${from[0]}${from[1] ? ` <${from[1]}>` : ''}` : '', prop('0E04') ? `To: ${prop('0E04')}` : '', prop('0E03') ? `Cc: ${prop('0E03')}` : '', prop('0037') ? `Subject: ${prop('0037')}` : ''].filter(Boolean);
  let body = prop('1000');
  if (!body) { const html = cfb.get('__substg1.0_10130102'); if (html) body = new TextDecoder().decode(html).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }
  const text = [...head, '', body].join('\n').trim();
  return body ? text : null; // no plain or HTML body (an RTF-only message): the salesperson reads it
}
