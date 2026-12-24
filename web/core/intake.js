import { nearParts, makerPart, RENAMED } from './pricing.js';
import { dutyFreeClauses, customerFlowdowns } from './dutyfree.js';
// Reads a customer's request email (pasted text or a saved .eml file) and pulls
// out what a quote needs: who is asking, where it ships, which price-list parts
// and how many, their reference number and when they need an answer.
// Everything found is shown to the salesperson to confirm; nothing is guessed
// silently. Parts are only taken when they match the price list exactly.

const US = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
  MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
const NAME_TO_CODE = Object.fromEntries(Object.entries(US).map(([k, v]) => [v.toUpperCase(), k]));
const OUR_DOMAINS = /@(adnav\.us|advancednavigation\.com(\.au)?|adnav\.com)$/i;
const FREE_MAIL = /@(gmail|yahoo|hotmail|outlook|live|aol|icloud|me|proton(mail)?)\./i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Minimal .eml reader: headers plus the text/plain body (or HTML stripped to text). */
export function readEml(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n');
  const split = text.indexOf('\n\n');
  // Real headers only: every line of the block is "Name: value" or a folded continuation. A pasted thread whose
  // first paragraph holds a "From:" line is a body, not headers.
  const block = text.slice(0, split);
  if (split < 0 || !/^[A-Za-z-]+:/.test(block) || !block.split('\n').every((l) => /^[A-Za-z-]+:/.test(l) || /^[ \t]+\S/.test(l))) return { headers: {}, body: text };
  const headers = parseHeaders(text.slice(0, split));
  const body = mimeText(headers, text.slice(split + 2));
  return { headers, body };
}
/**
 * Splits a pasted Outlook thread at its "From:" header lines (each followed by a Sent:, To: or Date: line).
 * Returns [{text, ours}] newest first, or null when the text holds no message of ours to drop.
 * The part above the first "From:" is the newest message, written by whoever pasted or forwarded it.
 */
function splitThread(body) {
  const re = /^[ \t]*From:[ \t]*(.+)\n(?:[ \t]*\n)?[ \t]*(?:Sent|To|Date):/gim;
  const starts = [...body.matchAll(re)].map((m) => ({ at: m.index, ours: /(adnav\.us|advancednavigation\.com|adnav\.com)\b/i.test(m[1]) }));
  if (!starts.some((x) => x.ours) || !starts.length) return null;
  const out = [];
  // The message on top has no From: line. A salesperson who copies the whole thread from their own reply
  // (Sean, 4 Dec 2026) has our signature there: our address or website and no outside address.
  const top = starts[0].at > 0 ? body.slice(0, starts[0].at) : '';
  const topOurs = /@(adnav\.us|advancednavigation\.com)\b|www\.advancednavigation\.com/i.test(top) && !/[A-Za-z0-9._%+-]+@(?!adnav\.us|advancednavigation\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i.test(top);
  if (top.trim()) out.push({ text: top, ours: topOurs });
  starts.forEach((x, i) => out.push({ text: body.slice(x.at, i + 1 < starts.length ? starts[i + 1].at : body.length), ours: x.ours }));
  return out;
}
function parseHeaders(block) {
  const out = {};
  for (const line of block.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line); if (m) out[m[1].toLowerCase()] = decodeWords(m[2]);
  }
  return out;
}
function decodeWords(s) {
  return s.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, cs, enc, data) => {
    try {
      if (enc.toUpperCase() === 'B') return new TextDecoder(cs).decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
      return qp(data.replace(/_/g, ' '));
    } catch { return data; }
  });
}
function qp(s) { return s.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
function mimeText(headers, body) {
  const ct = headers['content-type'] || 'text/plain';
  const b = /boundary="?([^";]+)"?/i.exec(ct);
  if (/multipart\//i.test(ct) && b) {
    const parts = body.split('--' + b[1]).slice(1, -1).map((p) => { const i = p.indexOf('\n\n'); const h = parseHeaders(p.slice(0, i).trim()); return { h, body: p.slice(i + 2) }; });
    const plain = parts.find((p) => /text\/plain/i.test(p.h['content-type'] || '')) || parts.find((p) => /multipart\//i.test(p.h['content-type'] || ''));
    const html = parts.find((p) => /text\/html/i.test(p.h['content-type'] || ''));
    const pick = plain || html; if (!pick) return '';
    return mimeText(pick.h, pick.body);
  }
  let out = body;
  const te = (headers['content-transfer-encoding'] || '').toLowerCase();
  if (te === 'base64') { try { out = new TextDecoder(/charset="?([^";]+)/i.exec(ct)?.[1] || 'utf-8').decode(Uint8Array.from(atob(out.replace(/\s+/g, '')), (c) => c.charCodeAt(0))); } catch { /* keep */ } }
  else if (te === 'quoted-printable') out = qp(out);
  if (/text\/html/i.test(ct)) out = htmlToText(out);
  return out;
}
export function htmlToText(h) {
  return String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n');
}

function parseDate(s, ref) {
  const now = ref ? new Date(ref + 'T12:00:00') : new Date();
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s); if (m) return iso(m[1], +m[2], +m[3]);
  m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(s);
  if (m) { let y = m[3] ? +m[3] : now.getFullYear(); if (y < 100) y += 2000; if (+m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return iso(y, +m[1], +m[2]); }
  m = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, 'i').exec(s);
  if (m) { const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1; let y = m[3] ? +m[3] : now.getFullYear(); if (!m[3] && iso(y, mo, +m[2]) < iso(now.getFullYear(), now.getMonth() + 1, now.getDate())) y += 1; return iso(y, mo, +m[2]); }
  m = new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS.join('|')})[a-z]*\\.?(?:\\s+(\\d{4}))?`, 'i').exec(s);
  if (m) { const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; const y = m[3] ? +m[3] : now.getFullYear(); return iso(y, mo, +m[1]); }
  return '';
}

/** Finds "street / City, ST 12345" blocks. Prefers one labelled ship-to or delivery. */
// "Rivers, Jamie K. [US-US]" (Outlook's Last, First Middle [tag]) reads as "Jamie Rivers".
export function personName(raw) {
  let n = String(raw || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^['"]|['"]$/g, '');
  const m = /^([^,]+),\s*(.+)$/.exec(n);
  if (m && !/\b(inc|llc|corp|ltd)\b/i.test(m[2])) n = `${m[2]} ${m[1]}`;
  return n.split(' ').filter((w, i, a) => !(i > 0 && i < a.length - 1 && /^[A-Z]\.?$/.test(w))).join(' ');
}
// Header lines of quoted messages (From, Sent, To, Cc, Subject) never name what is being ordered: a subject
// such as "Certus Mini N Quotation" is not a request for a CERTUS-MINI-N. Blanked, keeping every position.
// Numbers written as words ("three kits") become digits, padded so every position stays the same.
const NUM_WORDS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, ELEVEN: 11, TWELVE: 12, FIFTEEN: 15, TWENTY: 20 };
function upperOf(text) {
  return text.toUpperCase().replace(/^[ \t]*(?:FROM|SENT|TO|CC|BCC|SUBJECT|DATE):.*$/gm, (l) => ' '.repeat(l.length))
    .replace(/\b(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|FIFTEEN|TWENTY)\b(?=\s+(?:\(\d+\)\s+)?[A-Z])/g, (w) => String(NUM_WORDS[w]).padEnd(w.length, ' '));
}
// GNSS Compass by its name: "Ethernet GNSS Compass", "GNSS Compass Serial Kits", "the ethernet version of the
// GNSS compass". Serial is GC2-SER, Ethernet (PoE) is GC2-POE; with "kit" it is the evaluation kit GC2-EK-*.
const COMPASS = 'GNSS[ \\t-]+COMPASS(?:[ \\t]+2)?';
const VARIANT = { POE: '(?:ETHERNET|POE)', SER: '(?:SERIAL|RS-?232|RS-?422)' };
const KITW = '(?:EVAL(?:UATION)?\\s+KITS?|KITS?)';
function compassPatterns(P) {
  const m = /^GC2-(EK-)?(POE|SER)$/.exec(P); if (!m) return [];
  const V = VARIANT[m[2]]; const of = '(?:\\s+(?:VERSIONS?|MODELS?|TYPES?)\\s+OF(?:\\s+THE)?)?';
  return m[1] ? [`${V}${of}\\s+${COMPASS}\\s+${KITW}`, `${COMPASS}\\s+${V}\\s+${KITW}`] : [`${V}${of}\\s+${COMPASS}`, `${COMPASS}\\s+${V}`];
}
const KIT_WORDS = { EK: '(?:EVAL(?:UATION)?\\s+KITS?|EKS?|KITS?)', DK: '(?:DEV(?:ELOPMENT)?\\s+KITS?|DKS?)' };
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function findHits(U, M, byLen) {
  const hits = [];
  for (const p of byLen) {
    const P = p.toUpperCase(); const toks = P.split('-');
    const pats = [{ re: rx(P), byName: false }];
    const family = /^(CERTUS|BOREAS|MOTUS|SPATIAL|ORIENTUS|SUBSONUS|HYDRUS|CHIMERA|KOMPASS|GC2?)$/.test(toks[0]); // product names only, never generic words like SUPPORT ONSITE
    if (family && toks.length > 1) pats.push({ re: toks.map(rx).join('[ \\t-]?') + 'S?', byName: true });
    const kit = KIT_WORDS[toks[toks.length - 1]];
    if (family && kit && toks.length > 1) pats.push({ re: toks.slice(0, -1).map(rx).join('[ \\t-]?') + '\\s+' + kit, byName: true });
    for (const re of compassPatterns(P)) pats.push({ re, byName: true });
    for (const { re, byName } of pats) {
      const g = new RegExp(re, 'g'); let m;
      while ((m = g.exec(U))) {
        const idx = m.index; const len = m[0].length; if (!len) { g.lastIndex++; continue; }
        const before = U[idx - 1] || ' '; const after = U[idx + len] || ' ';
        if (/[A-Z0-9-]/.test(before) || /[A-Z0-9]/.test(after) || (after === '-' && /[A-Z0-9]/.test(U[idx + len + 1] || ''))) continue;
        hits.push({ part: p, idx, len, byName: byName && m[0] !== P, text: M.slice(idx, idx + len) });
      }
    }
  }
  return hits;
}
// A government contractor's signature: "Contractor (DCS Corp)". The company is the name in the brackets (Sean, 24 Dec 2026).
const employerName = (s) => { const m = /^(?:support\s+)?contractor\s*\(([^()]+)\)$/i.exec(s); return m ? m[1].trim() : s; };
// The same company, whichever way its legal ending is written: "DCS Corp" and "DCS Corporation".
const coreName = (s) => String(s || '').toLowerCase().replace(/[.,]/g, '').replace(/(?:\s+(?:incorporated|inc|corporation|corp|company|co|llc|ltd|limited))+$/, '').replace(/\s+/g, ' ').trim();
const sameCompany = (a, b) => coreName(a) !== '' && coreName(a) === coreName(b);
function findAddresses(lines) {
  const out = [];
  const cityRe = /^(.*?[A-Za-z][A-Za-z .'-]*?),?\s+([A-Z]{2}|[A-Za-z ]{4,20}?)[,.]?\s+(\d{5})(?:-\d{4})?\b/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/\s+/g, ' ');
    let m = cityRe.exec(line);
    // "123 Main St, Springfield, IL 62701" on one line
    let street = [];
    if (!m) continue;
    let st = m[2].trim().toUpperCase();
    if (!US[st]) st = NAME_TO_CODE[st] || '';
    if (!st) continue;
    let city = m[1].trim();
    const parts = city.split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length > 1) { city = parts.pop(); street = parts.filter((p) => /\d/.test(p) || /suite|ste|bldg|building|floor/i.test(p)); }
    if (/^\d+\s/.test(city)) { const w = city.split(' '); city = w.pop(); street = [w.join(' ')]; }
    // Lines above: street, then company.
    let j = i - 1; const above = [];
    while (j >= 0 && above.length < 3 && lines[j].trim() && !/:$/.test(lines[j].trim())) { above.unshift(lines[j].trim()); j--; }
    if (!street.length) { const s = above.filter((x) => /^\d+[A-Za-z]?\s|suite|ste\.?\s|bldg|building|p\.?o\.? box/i.test(x)); street = s; }
    const attnRe = /^(?:attn|atten|attention|c\/o)\b\s*[:.]?\s*/i;
    const company = above.find((x) => !street.includes(x) && !/^\d/.test(x) && !/@|phone|tel/i.test(x) && !attnRe.test(x)) || '';
    const attn = (above.find((x) => attnRe.test(x)) || '').replace(attnRe, '').trim();
    // A heading above the block, even across a blank line: "Billing/Shipping", "Ship to:", "Bill to".
    let k = j; while (k >= 0 && !lines[k].trim() && j - k < 2) k--;
    const head = k >= 0 && k !== j && lines[k].trim().length <= 40 && !/[?]$/.test(lines[k].trim()) ? lines[k] : '';
    const label = [head, lines[j] || '', ...above, line].join(' ');
    out.push({ street, city, state: st, zip: m[3], ...(attn ? { attn } : {}), company: company.replace(/^(ship|deliver)(\s*to)?\s*:\s*/i, ''), shipTo: /ship|deliver|destination/i.test(label), billTo: /bill|invoice|accounts payable/i.test(label) });
  }
  return out;
}

/**
 * text: the email body (and headers when pasted whole).
 * parts: list of price-list part numbers.
 * Returns {fields, found: [what was found, for the confirm screen], missing: [...]}
 */
export function parseRequestEmail(raw, parts, { today } = {}) {
  const eml = readEml(raw);
  const headers = eml.headers;
  let body = eml.body || '';
  // A forwarded or pasted email often still carries From:/Subject: lines in the body.
  const hdr = (k) => headers[k] || ((new RegExp(`^${k}:\\s*(.+)$`, 'im').exec(body) || [])[1] || '').trim();
  // A pasted Outlook thread (newest message first, each under its own "From:" line): keep every message
  // from the customer and drop our own replies, so a newer ask under one of our replies is still read
  // (Sean, 4 Dec 2026: "Please send a quote for qty 3 of CERTUS-MINI-N-EK" sat below his own reply).
  // Otherwise stop at the quoted older thread, as before.
  const thread = splitThread(body);
  let main; let segStarts = [0]; let keepAt = [0];
  if (thread) {
    const keep = thread.filter((m) => !m.ours);
    main = ''; segStarts = [];
    for (const m of keep) { segStarts.push(main.length); main += m.text + '\n'; }
    keepAt = keep.map((m) => thread.indexOf(m));
  } else {
    const cut = body.search(/^(-{2,}\s*Original Message|On .{5,80} wrote:$|From: .*(adnav|advancednavigation))/im);
    main = cut > 40 ? body.slice(0, cut) : body;
  }
  const segOf = (idx) => { let k = 0; for (let i = 0; i < segStarts.length; i++) if (segStarts[i] <= idx) k = i; return k; };
  const lines = main.split('\n');
  const f = { contact: { name: '', title: '', email: '', phone: '' }, lines: [], shipTo: null, billTo: null };
  const found = [];

  // Contact: the sender, unless that is us (a forward), then the first outside address.
  const from = hdr('from');
  const emails = [...new Set((from + '\n' + main).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])].filter((e) => !OUR_DOMAINS.test(e));
  f.contact.email = emails[0] || '';
  // In a forward, the customer's own From: line sits in the body.
  const fromLines = [from, ...(main.match(/^From:\s*.+$/gim) || []).map((x) => x.replace(/^From:\s*/i, ''))];
  const custFrom = fromLines.find((x) => { const e = (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(x) || [])[0]; return e && !OUR_DOMAINS.test(e); }) || '';
  const fromName = /^"?([^"<@]+?)"?\s*</.exec(custFrom);
  if (fromName) f.contact.name = personName(fromName[1]);
  const custEmail = (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(custFrom) || [])[0];
  if (custEmail) f.contact.email = custEmail;
  // "From: robin.t.hale@odc.example <robin.t.hale@odc.example>" carries no name: our replies' To: line often does
  // ("To: Hale, Robin T (US) <robin.t.hale@odc.example>"); failing that, the address itself.
  if (custEmail && (!f.contact.name || /@/.test(f.contact.name))) {
    const shown = [...body.matchAll(new RegExp(`(?:^|[:;]\\s*)([^<>\\n:;@]{3,60}?)\\s*<${custEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}>`, 'gim'))].map((m) => m[1].trim()).find((x) => /[A-Za-z]{2}/.test(x));
    const local = custEmail.split('@')[0].split(/[._-]+/).filter((w) => /^[a-z]{2,}$/i.test(w));
    f.contact.name = shown ? personName(shown) : local.length >= 2 ? [local[0], local[local.length - 1]].map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ') : '';
  }
  // Signature: the lines after a sign-off.
  const sig = /^(thanks|thank you|regards|best regards|best|sincerely|cheers|respectfully|v\/r|very respectfully)[,!.]?\s*$/im.exec(main);
  if (sig) {
    const after = main.slice(sig.index + sig[0].length).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8);
    if (!f.contact.name && after[0] && /^[A-Z][a-zA-Z.'-]+(\s+[A-Z][a-zA-Z.'-]+){1,3}$/.test(after[0])) f.contact.name = after[0];
    const t = after.slice(1, 4).find((x) => /manager|buyer|engineer|director|specialist|purchas|procure|analyst|officer|lead|scientist|administrator|coordinator|president|owner|contracts|supply/i.test(x) && !/@|\d{3}/.test(x));
    // Only the contact's own signature gives their title (in a thread the first sign-off can be a colleague's).
    const sigName = String(after[0] || '').toLowerCase(); const first = String(f.contact.name || '').split(/\s+/)[0].toLowerCase();
    if (t && (!first || !sigName || sigName.startsWith(first) || first.startsWith(sigName))) f.contact.title = t.replace(/\s*[|,].*$/, '');
    const comp = after.slice(1, 6).find((x) => !/\b(manager|engineer|director|specialist|buyer|analyst|officer|lead|scientist|administrator|coordinator|president|account)\b/i.test(x) && /\b(inc|corp|corporation|llc|ltd|company|co\.|technologies|systems|labs?|laboratory|university|group|aerospace|defense|industries)\b/i.test(x) && !/@/.test(x));
    if (comp) f.customer = employerName(comp.replace(/\s*[|].*$/, '').trim());
  }
  // Phone: the last one in the email (the signature), never a FAR/DFARS clause or a part number.
  const phones = [...main.matchAll(/(?:\+?1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b(?:\s*(?:x|ext\.?)\s*(\d+))?/g)].filter((m) => {
    const before = main.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(FAR|DFARS|DFAR|clause|CFR)\s*$/i.test(before)) return false;
    if (/^\d{3}\.\d{3}-\d{4}$/.test(m[0].trim())) return false; // 252.225-7013 is a clause, not a phone
    if (/[A-Z0-9]-$/i.test(before)) return false; // part of a part number
    return true;
  });
  const phone = phones.find((m) => /\b(?:tel|phone|ph|mobile|cell|direct|office|[tmcod])\s*[:.]?\s*$/i.test(main.slice(Math.max(0, m.index - 10), m.index))) || phones[phones.length - 1];
  if (phone) f.contact.phone = `(${phone[1]}) ${phone[2]}-${phone[3]}${phone[4] ? ' x' + phone[4] : ''}`;
  if (!f.customer && f.contact.email && !FREE_MAIL.test(f.contact.email)) {
    const dom = f.contact.email.split('@')[1].split('.').slice(-2)[0];
    f.customerGuess = dom.length <= 4 ? dom.toUpperCase() : dom[0].toUpperCase() + dom.slice(1);
  }

  // Addresses.
  const addrs = findAddresses(lines);
  f.shipTo = addrs.find((a) => a.shipTo) || addrs.find((a) => !a.billTo) || addrs[0] || null;
  f.billTo = addrs.find((a) => a.billTo && a !== f.shipTo) || null;
  // The address block spells the same company out in full ("DCS Corporation" for a signature's "DCS Corp"): that is
  // the name on the quote, so the heading, folders and files match the Bill to.
  const full = [f.billTo, f.shipTo].map((a) => (a && a.company) || '').find((c) => sameCompany(c, f.customer));
  if (full) f.customer = full;

  // Parts: exact price-list part numbers, with the quantity written nearest to them.
  // Header lines of quoted messages (From, Sent, To, Cc, Subject) never name what is being ordered: a subject
  // such as "Certus Mini N Quotation" is not a request for a CERTUS-MINI-N. Blanked, keeping every position.
  const upper = upperOf(main);
  // An item's old calculator name (TW3990XF-G) still finds it, under the name the company uses now.
  const oldNames = Object.keys(RENAMED).filter((o) => parts.includes(RENAMED[o]));
  const byLen = [...parts, ...oldNames].sort((a, b) => b.length - a.length);
  const qtyAt = (idx, len, U = upper) => {
    const lineStart = U.lastIndexOf('\n', idx) + 1; const lineEnd = (U.indexOf('\n', idx) + 1 || U.length + 1) - 1;
    const pre = U.slice(lineStart, idx).replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''); const post = U.slice(idx + len, lineEnd);
    let m = /(?:QTY|QUANTITY)\s*[:=]?\s*\(?(\d{1,6})\)?/.exec(post) || /(?:QTY|QUANTITY)\s*[:=]?\s*\(?(\d{1,6})\)?\s*(?:X|OF|EA|PCS|UNITS?)?\s*$/.exec(pre);
    if (!m) m = /(?:^|[\s(])(\d{1,6})\s*(?:X|EA\.?|EACH|PCS|PIECES|UNITS?\s+OF(?:\s+THE)?|UNITS?|OF)?\s*[-:)]?\s*$/.exec(pre);
    if (!m) m = /^\s*(?:[,:-]|\bX\b)?\s*(?:QTY\s*)?\(?(\d{1,6})\)?\s*(?:EA|EACH|PCS|PIECES|UNITS?|X)\b/.exec(post) || /^\s*[-:,]?\s*\(?(?:QTY\s*)?(\d{1,6})\)?\s*$/.exec(post);
    return m ? Number(m[1]) : null;
  };
  // Every way a part can be written: its exact number, the same words with spaces ("Certus Evo"
  // for CERTUS-EVO), and kits in words ("Certus Evo evaluation kit" for CERTUS-EVO-EK). The longest
  // match wins, so "Certus Evo" is never read as the older CERTUS (2 Dec 2026 usability review).
  const hits = findHits(upper, main, byLen);
  hits.sort((a, b) => b.len - a.len || a.idx - b.idx);
  const taken = [];
  for (const h of hits) {
    if (taken.some(([s, e]) => h.idx < e && h.idx + h.len > s)) continue;
    taken.push([h.idx, h.idx + h.len]);
    const qty = qtyAt(h.idx, h.len);
    f.lines.push({ part: RENAMED[h.part] && parts.includes(RENAMED[h.part]) ? RENAMED[h.part] : h.part, qty: qty || 1, qtyFound: !!qty, at: h.idx, from: h.byName ? h.text.trim() : '' });
  }
  // "6 of the evaluation kits" with no product named: the kit of the one product they asked about.
  const named = [...new Set(f.lines.map((l) => l.part))];
  for (const m of upper.matchAll(/\b(\d{1,4})\s+(?:X\s+)?(?:OF\s+(?:THE|THOSE|THESE)\s+|MORE\s+)?(EVAL(?:UATION)?\s+KITS?|DEV(?:ELOPMENT)?\s+KITS?)\b/g)) {
    const s = m.index; const e = s + m[0].length;
    if (taken.some(([a, b]) => s < b && e > a)) continue;
    const kit = /^DEV/.test(m[2]) ? 'DK' : 'EK';
    const bases = named.filter((p) => !/-(EK|DK)$/.test(p) && parts.includes(`${p}-${kit}`));
    if (bases.length !== 1) continue;
    taken.push([s, e]);
    f.lines.push({ part: `${bases[0]}-${kit}`, qty: Number(m[1]), qtyFound: true, at: s, from: main.slice(s, e).trim() });
  }
  // Things they asked for with a quantity that matched no part: never claim everything was found.
  f.unmatched = [];
  for (const m of upper.matchAll(/\b(\d{1,4})\s+(?:X\s+)?(?:OF\s+(?:THE|THOSE|THESE)\s+|MORE\s+)?((?:[A-Z][A-Z0-9-]*\s+){0,3}?(?:UNITS?|KITS?|CABLES?|SENSORS?|SYSTEMS?|RECEIVERS?|ANTENNAS?|MODULES?|BOARDS?))\b/g)) {
    const s = m.index; const e = s + m[0].length;
    if (taken.some(([a, b]) => s < b && e > a)) continue;
    if (/\b(?:DAYS?|WEEKS?|MONTHS?|YEARS?)\b/.test(m[0])) continue;
    f.unmatched.push({ text: main.slice(s, e).trim(), at: s });
  }
  // In a thread, an unmatched ask older than the newest message that named a part is history, not a new item.
  { const newest = f.lines.length ? Math.min(...f.lines.map((l) => segOf(l.at))) : Infinity; f.unmatched = f.unmatched.filter((u) => segOf(u.at) <= newest).map((u) => u.text); }
  f.lines.sort((a, b) => a.at - b.at);
  // The same part twice with a quantity is two lines only if quantities differ (a price break question); otherwise one.
  const merged = [];
  // In a thread the newest message that names a part decides its quantity; older asks for it are history.
  for (const l of f.lines) { const prev = merged.find((x) => x.part === l.part); if (prev && (!l.qtyFound || prev.qty === l.qty || segOf(prev.at) < segOf(l.at))) continue; if (prev && !prev.qtyFound && l.qtyFound) { merged.splice(merged.indexOf(prev), 1); } merged.push(l); }
  // A pasted thread also holds what was asked and quoted before, our own replies included ("the requested quote
  // for three GNSS Compass Serial Kits"). When the customer's newest ask names a product without a quantity
  // ("change this quote over to the ethernet version of the GNSS compass"), the quantity, and the kit, come from
  // the newest earlier mention of that product family. When the customer names no product at all, the newest
  // earlier mention is used. Either way the evidence is shown, for the salesperson to confirm.
  if (thread) {
    const history = [];
    thread.forEach((m, i) => {
      const U = upperOf(m.text); const hs = findHits(U, m.text, byLen).sort((a, b) => b.len - a.len || a.idx - b.idx); const tk = [];
      for (const h of hs) { if (tk.some(([a, b]) => h.idx < b && h.idx + h.len > a)) continue; tk.push([h.idx, h.idx + h.len]); const q = qtyAt(h.idx, h.len, U); history.push({ part: h.part, qty: q, seg: i, at: h.idx, text: h.text.trim(), ours: m.ours }); }
    });
    const fam = (p) => p.split('-')[0];
    const clip = (t, n = 90) => (t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n)) + '…');
    const kitOf = (p) => [`${p}-EK`, p.replace(/^([A-Z0-9]+)-/, '$1-EK-')].find((k) => k !== p && parts.includes(k));
    const isKit = (p) => /(^|-)EK(-|$)/.test(p);
    const sentence = (h) => { const t = thread[h.seg].text; const s0 = Math.max(t.lastIndexOf('.', h.at), t.lastIndexOf('\n', h.at)) + 1; const e = t.slice(h.at).search(/[.\n]/); return t.slice(s0, e < 0 ? undefined : h.at + e).replace(/^[\s•*-]+/, '').trim(); };
    for (const l of merged) {
      if (l.qtyFound) continue;
      const seg = keepAt[segOf(l.at)];
      const h = history.filter((x) => x.qty && fam(x.part) === fam(l.part) && x.seg > seg).sort((a, b) => a.seg - b.seg || a.at - b.at)[0];
      if (!h) continue;
      const was = l.from || l.part;
      if (isKit(h.part) && !isKit(l.part) && kitOf(l.part)) l.part = kitOf(l.part);
      l.qty = h.qty; l.qtyFound = true; l.confirm = true;
      l.from = `"${was}", newest ask; quantity${isKit(l.part) ? ' and kit' : ''} from an earlier message: "${sentence(h)}"`;
    }
    if (!merged.length) {
      // The customer's newest quantity-only ask ("Could you bump the quote up to 2 units?") sets the quantity.
      let ask = null;
      thread.forEach((m, i) => { if (m.ours || ask) return; const a = /\b(?:bump|increase|change|update|make|raise|reduce|lower|drop|move|revise)\b[^.?!\n]{0,40}?\bto\s+(\d{1,4})\s*-?\s*(?:units?|kits?|pcs|pieces|ea|each)?\b/i.exec(m.text); if (a) ask = { qty: Number(a[1]), text: m.text.slice(Math.max(m.text.lastIndexOf('\n', a.index) + 1, 0), (m.text.indexOf('\n', a.index) + 1 || m.text.length + 1) - 1).trim() }; });
      const newest = history.filter((x) => x.qty).sort((a, b) => a.seg - b.seg || a.at - b.at)[0];
      if (newest) for (const h of history.filter((x) => x.seg === newest.seg && x.qty)) {
        const words = (thread.filter((m) => !m.ours).map((m) => m.text.replace(/^[ \t]*(?:From|Sent|To|Cc|Bcc|Subject|Date):.*$/gim, '')).join('\n').match(new RegExp(`[^.?!\\n]*\\b${fam(h.part)}\\b[^.?!\\n]*`, 'i')) || [])[0];
        const ev = [ask ? `their newest ask: "${ask.text}"` : '', words ? `they asked for: "${clip(words.trim())}"` : '', `product from an earlier message${h.ours ? ' of ours' : ''}: "${sentence(h)}"`].filter(Boolean).join('; ');
        merged.push({ part: h.part, qty: ask ? ask.qty : h.qty, qtyFound: true, confirm: true, from: ev, fallback: true });
      }
    }
    // What those lines already explain ("2 units", "2 Boreas-50 D-Series units") is not listed again as unmatched.
    const fb = merged.filter((l) => l.fallback);
    if (fb.length) f.unmatched = f.unmatched.filter((u) => !/^\d+\s*-?\s*(?:units?|kits?|pcs|pieces)$/i.test(u) && !fb.some((l) => new RegExp(`\\b${fam(l.part)}`, 'i').test(u)));
  }
  // "2 Boreas-50 D-Series units": a series, not a part number. Name the parts it can be.
  f.unmatched = f.unmatched.map((u) => {
    const m = /\b([A-Z]+)[\s-]?(\d{2})\s+([A-Z])[\s-]?SERIES\b/i.exec(u); if (!m) return u;
    const pre = `${m[1]}-${m[3]}${m[2]}`.toUpperCase(); const c = parts.filter((p) => p.startsWith(pre) && !/-(EK|DK)$/.test(p));
    return c.length ? `${u} (one of ${c.join(', ')}, or its -EK kit)` : u;
  });
  f.lines = merged.map(({ part, qty, qtyFound, from, confirm }) => ({ part, qty, qtyFound, ...(from ? { from } : {}), ...(confirm ? { confirm } : {}) }));
  // Things that look like part numbers but are not on the price list.
  const unknown = [...new Set((main.match(/\b(?:[A-Z][A-Z0-9]{2,}|33-\d{3,}[A-Z]{0,3})(?:-[A-Z0-9]{1,}){1,5}\b/g) || []))].filter((t) => !parts.some((p) => p.toUpperCase() === t) && !taken.some(([s, e]) => upper.indexOf(t) >= s && upper.indexOf(t) < e) && !/^(RFQ|RFP|PO|Q|ITAR|EAR|FOB|DAP|CPT|FCA|NET|DFARS|FAR|ISO|AS\d|MIL|ECCN|CAGE)/.test(t));
  f.unknownParts = unknown.slice(0, 8).map((t) => ({ text: t, qty: qtyAt(upper.indexOf(t), t.length), ...(makerPart(t) ? { maker: makerPart(t) } : {}), near: makerPart(t) ? [makerPart(t)] : nearParts(t, parts, 3) }));

  // Their reference, the subject, and the reply-by date.
  const subject = hdr('subject').replace(/^(re|fw|fwd):\s*/gi, '');
  f.subject = subject;
  for (const m of (subject + '\n' + main).matchAll(/\b(?:RFQ|RFP|RFI|request for quot(?:e|ation)|quote request|solicitation|PR|req(?:uisition)?)\s*(?:no\.?|number|#|num)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/gi)) {
    if (/\d/.test(m[1])) { f.customerRef = m[1].toUpperCase(); break; }
  }
  const due = /(?:by|before|due|closes|closing|no later than|deadline|need(?:ed)? (?:it |a quote |pricing |this )?by|respond by|response due)\s*[:]?\s*([^\n.;]{3,40})/i.exec(main);
  if (due) { const d = parseDate(due[1], today); if (d) f.responseDue = d; }
  const sent = hdr('date'); if (sent) { const d = new Date(sent); if (!isNaN(d)) f.requestDate = d.toISOString().slice(0, 10); }
  if (/\bFOB\s+destination\b/i.test(main)) f.deliveryTerm = 'FOBD';
  else if (/\b(DAP|deliver(?:ed)? duty paid)\b/i.test(main)) f.deliveryTerm = 'DAP';
  else if (/\bFOB\s+(?:origin|shipping point|huntsville)\b/i.test(main)) f.deliveryTerm = 'FOBO';
  else if (/\b(FCA|our (?:fedex|ups) account|our carrier|collect)\b/i.test(main)) f.deliveryTerm = 'FCA';
  if (/\b(tax[- ]exempt|resale certificate|exemption certificate)\b/i.test(main)) f.taxExemptHint = true;
  if (/\bbudgetary\b|\bballpark\b|\bbudget (?:pricing|prices?|quotes?|numbers?|figures?|estimates?)\b|\bfor (?:budget(?:ing)?|planning)(?: purposes)?\b|\bnothing firm\b/i.test(main)) f.budgetary = true;
  // Contract paperwork named in the email, so the Questions step is answered for the salesperson.
  const clauses = [...new Set([...main.matchAll(/\b(52\.\d{3}-\d{1,4}|252\.\d{3}-\d{4})\b/g)].map((m) => m[1]))];
  if (clauses.length) {
    // Section 6 lists the clauses themselves (Bid Template v2): no words of our own around them.
    const all = `${clauses.map((c) => (c.startsWith('252.') ? 'DFARS ' : 'FAR ') + c).join(', ')}.`;
    f.dutyFreeClauses = dutyFreeClauses(all); // left off: we no longer use duty-free entry (Policy v2 section 4)
    f.flowdowns = customerFlowdowns(all);
  } else if (/\b(flow[- ]?downs?|FAR clauses?|DFARS clauses?)\b/i.test(main)) f.flowdownsNamed = true; // named but not listed: the salesperson lists them
  if (/\b(?:our|attached|enclosed|the attached)\s+(?:standard\s+|purchase order\s+|PO\s+)?(?:terms(?:\s+and|\s*&)\s+conditions|T\s*&\s*Cs?|T's\s*&\s*C's)\b/i.test(main)) f.customerTerms = true;
  if (/\b(sign(?:ed)?\s+and\s+return|countersign|acceptance\s+block|signature\s+block|sign\s+the\s+attached)\b/i.test(main)) f.acceptanceBlock = true;
  const dpas = /\bDPAS\b[^\n]{0,20}?\b(DO|DX)[- ]?([A-Z]\d{1,2})\b/i.exec(main); if (dpas) f.dpas = `${dpas[1].toUpperCase()}-${dpas[2].toUpperCase()}`;

  const company = f.customer || (f.shipTo && f.shipTo.company) || f.customerGuess || '';
  if (company) found.push(['Customer', company]);
  if (f.contact.name || f.contact.email) found.push(['Contact', [f.contact.name, f.contact.title, f.contact.email, f.contact.phone].filter(Boolean).join(', ')]);
  if (f.shipTo) found.push(['Ships to', [f.shipTo.company, ...f.shipTo.street, `${f.shipTo.city}, ${f.shipTo.state} ${f.shipTo.zip}`].filter(Boolean).join(', ')]);
  if (f.shipTo && f.shipTo.billTo && !f.billTo) {
    const said = (main.split('\n').find((x) => /bill/i.test(x) && /ship/i.test(x)) || '').trim();
    found.push(['Bills to', `Same as ships to${said ? ` ("${said.slice(0, 90)}")` : ''}`]);
  }
  for (const l of f.lines) found.push([l.confirm ? 'Item (please confirm)' : 'Item', `${l.qty} × ${l.part}${l.from ? (l.confirm ? ` (${l.from})` : ` (read from "${l.from}")`) : ''}${l.qtyFound ? '' : ' (quantity not stated, set to 1)'}`]);
  for (const u of f.unmatched) found.push(['Not matched to a part', `"${u}": add it on the Products step`]);
  if (f.customerRef) found.push(['Their reference', f.customerRef]);
  if (f.responseDue) found.push(['Answer needed by', f.responseDue]);
  if (f.flowdowns) found.push(['Contract clauses', f.flowdowns]);
  if (f.customerTerms) found.push(['Their terms', 'They refer to their own terms and conditions. Leah and Alli check them in the review.']);
  if (f.acceptanceBlock) found.push(['Signature', "They want a signed acceptance: the quotation's signature block covers it."]);
  if (f.taxExemptHint) found.push(['Sales tax', 'They mention a tax exemption. Tax stays on until their exemption certificate is in (file it in 03).']);
  if (f.budgetary) found.push(['Budgetary', 'They asked for budgetary pricing: a budgetary estimate may fit better than a quotation.']);
  if (f.dpas) found.push(['DPAS rating', f.dpas]);
  if (f.deliveryTerm) found.push(['Delivery', ({ DAP: 'Delivered to their site (DAP)', FOBD: 'FOB Destination', FOBO: 'FOB Origin', FCA: 'They collect (FCA)' })[f.deliveryTerm]]);
  const missing = [];
  if (!company && !f.contact.name) missing.push('the customer name');
  if (!f.contact.email && !f.contact.name) missing.push('the contact');
  if (!f.shipTo) missing.push('the delivery address');
  for (const u of f.unknownParts) if (u.maker) found.push(["Maker's part number", `${u.text} is listed in Calculator v12 as ${u.maker}`]); else found.push(['Not in Calculator v12 (cannot be quoted; may be end of life)', `${u.text}${u.near.length ? ' (did they mean ' + u.near.join(' or ') + '?)' : ''}`]);
  if (!f.lines.length) missing.push('price-list part numbers');
  return { fields: { ...f, customer: company }, found, missing, text: main.trim() };
}
