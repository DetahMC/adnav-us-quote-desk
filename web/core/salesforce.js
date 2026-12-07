// Reads a Salesforce quote PDF (the layout of Q-030347) into quote fields.
// Input: text items from pdf.js, [{page, x, y, str}] with y measured upward.
// Every field that is found is returned; anything not found is listed in
// `missing`, so the UI can say exactly what it could not read.

const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};
export { US_STATES };
const STATE_BY_NAME = Object.fromEntries(Object.entries(US_STATES).map(([k, v]) => [v.toLowerCase(), k]));
export function stateCode(s) {
  if (!s) return '';
  const t = s.trim();
  if (US_STATES[t.toUpperCase()]) return t.toUpperCase();
  return STATE_BY_NAME[t.toLowerCase()] || '';
}

// A country line is a name: letters only. A phone, fax, email or tax ID line, with or without its
// label ("Phone: +1-858-...", "+1 858 555 0100"), is never a country (a saved quote held
// "Phone: +1-858-735-2197" as its ship-to country and was blocked as foreign).
const US_NAME = /^(united states( of america)?|usa?|u\.s\.a?\.?|us of america|america)$/i;
const LABEL = /^\W*(Phone|Tel|Telephone|Ph|Mobile|Cell|Fax|Email|E-mail|Tax ID|EIN|VAT)\b/i;
export function looksLikeCountry(s) {
  const t = String(s || '').trim();
  return !!t && !/\d|@/.test(t) && !LABEL.test(t) && /^[\p{L} .,'()&-]+$/u.test(t);
}
/** The country to keep for an address. A country name stays; a box holding anything else (a phone, a tax ID) becomes United States when the state or ZIP is American, otherwise blank. */
export function cleanCountry(a) {
  const c = String((a && a.country) || '').replace(/[\u200b-\u200f\ufeff]/g, '').trim();
  const us = !!(a && (stateCode(a.state || '') || /^\d{5}(-?\d{4})?$/.test(String(a.zip || '').trim())));
  if (US_NAME.test(c)) return 'United States';
  if (looksLikeCountry(c)) return c; // a real country name stays: Germany and France have 5-digit postcodes too
  return us ? 'United States' : '';
}
/** A phone number held in the country box (older saved quotes), without its label, or ''. */
export function phoneInCountry(a) {
  const c = String((a && a.country) || '').trim();
  if (looksLikeCountry(c) || US_NAME.test(c)) return '';
  const m = /^\W*(?:Phone|Tel|Telephone|Ph|Mobile|Cell)\b[^:\d+]*:?\s*(.+)$/i.exec(c);
  if (m) return m[1].trim();
  return /^[+()\d][\d\s().+-]{6,}$/.test(c) ? c : '';
}

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
export function parseDate(s) {
  if (!s) return '';
  let m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -,]*(\d{4})$/.exec(s.trim());
  if (m) { const mo = MON[m[2].slice(0, 4).toLowerCase()] || MON[m[2].slice(0, 3).toLowerCase()]; if (mo) return iso(+m[3], mo, +m[1]); }
  m = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/.exec(s.trim());
  if (m) { const mo = MON[m[1].slice(0, 3).toLowerCase()]; if (mo) return iso(+m[3], mo, +m[2]); }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (m) return iso(+m[3], +m[1], +m[2]);
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (m) return s.trim();
  return '';
}
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const money = (s) => { const n = Number(String(s).replace(/[$,%\s]/g, '')); return Number.isFinite(n) ? n : null; };

// "Long Beach, Mississippi, 39532" / "Huntsville, AL 35824" / "Austin, TX, 78701-1234"
// Also: "Dayton OH 45431", "Dayton, OH 454311234", "Dayton, OH 45431 United States".
export function parseCityLine(line) {
  const t = String(line || '').trim().replace(/\s+(United States( of America)?|USA|US)$/i, '').replace(/\s+/g, ' ');
  let m = /^(.+?),\s*([A-Za-z .]+?),?\s+(\d{5})(?:-?\d{4})?$/.exec(t);
  if (m && stateCode(m[2])) return { city: m[1].trim(), state: stateCode(m[2]), zip: m[3] };
  // No comma after the city: try the last one to three words before the ZIP as the state.
  m = /^(.+?),?\s+(\d{5})(?:-?\d{4})?$/.exec(t);
  if (!m) return null;
  const words = m[1].replace(/,/g, ' ').trim().split(' ');
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const st = stateCode(words.slice(-k).join(' '));
    if (st) return { city: words.slice(0, -k).join(' '), state: st, zip: m[2] };
  }
  return null;
}

/** Group items into lines (same page, y within 2pt), top to bottom, left to right. */
function toLines(items) {
  const sorted = [...items].filter((i) => i.str && i.str.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && last.page === it.page && Math.abs(last.y - it.y) <= 2) last.items.push(it);
    else lines.push({ page: it.page, y: it.y, items: [it] });
  }
  for (const l of lines) { l.items.sort((a, b) => a.x - b.x); l.text = l.items.map((i) => i.str.trim()).join(' '); }
  return lines;
}

function addressBlock(rawLines) {
  const lines = rawLines.map((s) => s.trim()).filter(Boolean);
  const out = { lines, name: '', street: [], city: '', state: '', zip: '', country: '', phone: '', taxId: '' };
  let idx = lines.length - 1;
  // Salesforce can print "Phone: ..." or "Tax ID: ..." under the address (Q-030362). Read them off
  // first, or the country and ZIP below them are never found.
  for (; idx >= 0; idx--) {
    const t = lines[idx].replace(/^[^\p{L}+(\d]+/u, '');
    const m = /^(Phone|Tel|Telephone|Ph|Mobile|Cell|Fax|Email|E-mail|Tax ID|EIN|VAT)\b[^:\uff1a\d+(]*[:\uff1a]?\s*(.*)$/i.exec(t);
    const bare = !m && /^[+(]?\d[\d\s().+-]{6,}(\s*(x|ext\.?)\s*\d+)?$/i.test(t) && !parseCityLine(t) && !/^\d{5}(-?\d{4})?$/.test(t);
    if (!m && !bare) break;
    if (bare) { out.phone = out.phone || t; continue; }
    if (/^(Phone|Tel|Ph|Mobile|Cell)/i.test(m[1])) out.phone = m[2]; else if (/^(Tax ID|EIN)/i.test(m[1])) out.taxId = m[2];
  }
  if (idx >= 0 && US_NAME.test(lines[idx])) { out.country = 'United States'; idx--; }
  else if (idx >= 0 && !parseCityLine(lines[idx]) && looksLikeCountry(lines[idx])) { out.country = lines[idx]; idx--; }
  if (idx >= 0) {
    let c = parseCityLine(lines[idx]);
    // The ZIP printed on its own line under "City, State".
    if (!c && idx >= 1 && /^\d{5}(-?\d{4})?$/.test(lines[idx])) { c = parseCityLine(`${lines[idx - 1]} ${lines[idx]}`); if (c) idx--; }
    if (c) { Object.assign(out, c); idx--; }
  }
  out.body = lines.slice(0, idx + 1); // name lines + street lines
  out.country = cleanCountry(out); // a US state or ZIP means United States, whatever else was printed
  return out;
}

// Who is who in the two address blocks. Salesforce puts a person's name above the company on
// either block (Q-030347: the contact on Bill To; Q-030362: the contact on Ship To and the
// legal entity "Board of Regents of ..." on Bill To). The company is the first non-street line
// both blocks share; what sits above it on each block is that block's contact or legal name.
const ORG = /\b(Inc|LLC|L\.L\.C|Corp|Corporation|Company|Co|Ltd|LP|LLP|PLC|GmbH|University|Regents|Board|Department|Dept|Laboratory|Lab|Center|Centre|Institute|Agency|Command|Systems|Technologies|Solutions|Group|Engineering|Government|Federal|State of|County|City of)\b/i;
const isPerson = (s) => /^[A-Z][A-Za-z'.-]+( [A-Z][A-Za-z'.-]*){1,3}$/.test(s) && !ORG.test(s);
function parties(billBody, shipBody) {
  const street = (s) => /^\d/.test(s);
  // The company is the first shared line that is not a street or a person: the same contact can head both blocks (Q-030370).
  const shared = shipBody.filter((s) => !street(s) && billBody.includes(s));
  const common = shared.find((s) => !isPerson(s)) || shared[0];
  if (common) {
    const shipPre = shipBody.slice(0, shipBody.indexOf(common));
    const billPre = billBody.slice(0, billBody.indexOf(common));
    const shipPerson = shipPre.find(isPerson) || '';
    const billPerson = billPre.find(isPerson) || '';
    const billLegal = billPre.find((s) => !isPerson(s)) || '';
    return { customerName: common, contactName: billPerson || shipPerson, shipContactName: shipPerson || billPerson, billCompany: billLegal || common, shipCompany: common, billPre, shipPre };
  }
  // Nothing shared: a person first on a block is its contact, the next line its company.
  const pick = (b) => (b.length >= 2 && isPerson(b[0]) ? { person: b[0], company: b[1], pre: [b[0]] } : { person: '', company: b[0] || '', pre: [] });
  const s = pick(shipBody); const b = pick(billBody);
  return { customerName: s.company || b.company, contactName: b.person || s.person, shipContactName: s.person || b.person, billCompany: b.company || s.company, shipCompany: s.company || b.company, billPre: b.pre, shipPre: s.pre };
}

export function parseSalesforceItems(items) {
  const lines = toLines(items);
  const all = items.filter((i) => i.str && i.str.trim());
  const found = {};
  const missing = [];
  const warnings = [];

  const label = (re) => all.find((i) => re.test(i.str.trim()));
  // Value printed to the right of a label on the same line, before the next label column.
  const valueRight = (lab, maxX) => {
    if (!lab) return '';
    const same = all.filter((i) => i.page === lab.page && Math.abs(i.y - lab.y) <= 2 && i.x > lab.x + 5 && i.x < maxX)
      .sort((a, b) => a.x - b.x);
    return same.map((i) => i.str.trim()).join(' ').trim();
  };

  const isSF = all.some((i) => /^Quote #:?$/.test(i.str.trim())) || all.some((i) => /Quote \(USD\)/.test(i.str));
  if (!isSF) return { ok: false, error: 'This does not look like a Salesforce quote PDF (no "Quote #" field found).', fields: {}, missing: [], warnings: [] };

  const right = label(/^(Shipping Terms:|Shipping via:)$/);
  const rightColX = right ? right.x - 5 : 290;
  const get = (re, col) => { const l = label(re); return valueRight(l, col === 'left' ? rightColX : 1e9); };

  found.sfQuote = get(/^Quote #:$/, 'left');
  found.issued = parseDate(get(/^Issued:$/, 'left'));
  found.validUntil = parseDate(get(/^Valid Until:$/, 'left'));
  found.paymentTermsRaw = get(/^Payment Terms:$/, 'left');
  found.shippingTermsRaw = get(/^Shipping Terms:$/);
  found.shippingVia = get(/^Shipping via:$/);
  found.shippingNotes = get(/^Shipping Notes:$/);
  const cur = all.find((i) => /^Quote \((\w{3})\)$/.test(i.str.trim()));
  found.currency = cur ? /\((\w{3})\)/.exec(cur.str)[1] : '';

  // Bill To / Ship To blocks: between the "Bill To:" line and the "Quote (USD)" line.
  const billLab = label(/^Bill To:?$/);
  const shipLab = label(/^Ship To:?$/);
  const quoteHdr = cur || label(/^Quote #:$/);
  if (billLab && quoteHdr) {
    const splitX = shipLab ? shipLab.x - 5 : 290;
    const block = all.filter((i) => i.page === billLab.page && i.y <= billLab.y + 2 && i.y > quoteHdr.y + 2 && !/^(Bill To:?|Ship To:?)$/.test(i.str.trim()));
    const col = (fn) => toLines(block.filter(fn)).map((l) => l.text);
    const bill = col((i) => i.x < splitX);
    const ship = col((i) => i.x >= splitX);
    found.billTo = addressBlock(bill);
    found.shipTo = addressBlock(ship);
    Object.assign(found, parties(found.billTo.body, found.shipTo.body));
  }

  // Line items
  const items_ = [];
  let shippingLines = [];
  const hdrLines = lines.filter((l) => /\bQty\b/.test(l.text) && /\bCode\b/.test(l.text) && /Description/.test(l.text));
  for (const hdr of hdrLines) {
    const pos = (re) => { const i = hdr.items.find((x) => re.test(x.str.trim())); return i ? i.x : null; };
    const qtyX = pos(/^Qty$/), codeX = pos(/^Code$/), descX = pos(/^Description$/), unitX = pos(/^Unit Price$/), discX = pos(/^Disc\.?$/), totX = pos(/^Total Price$/);
    if ([qtyX, codeX, descX, unitX].some((v) => v === null)) continue;
    const b1 = unitX - 12; // description ends
    const b2 = discX !== null ? (unitX + discX) / 2 : unitX + 60;
    const b3 = totX !== null ? (discX !== null ? (discX + totX) / 2 : (unitX + totX) / 2) : 1e9;
    const after = lines.filter((l) => l.page === hdr.page && l.y < hdr.y - 1);
    for (const l of after) {
      if (/Subtotal|Plus Tax|Total Inc Tax|Terms and Conditions|Page \d/i.test(l.text)) break;
      const q = l.items.find((i) => i.x < codeX - 2 && /^\d+(\.\d+)?$/.test(i.str.trim()));
      const code = l.items.filter((i) => i.x >= codeX - 2 && i.x < descX - 2).map((i) => i.str.trim()).join('');
      const desc = l.items.filter((i) => i.x >= descX - 2 && i.x < b1).map((i) => i.str.trim()).join(' ');
      const unit = l.items.filter((i) => i.x >= b1 && i.x < b2).map((i) => i.str.trim()).join('');
      const disc = l.items.filter((i) => i.x >= b2 && i.x < b3).map((i) => i.str.trim()).join('');
      const tot = l.items.filter((i) => i.x >= b3).map((i) => i.str.trim()).join('');
      if (q && code) {
        const row = { qty: Number(q.str), part: code, desc, sfUnit: money(unit), sfDisc: money(disc), sfTotal: money(tot) };
        if (/^(SHIPPING|FREIGHT)/i.test(code)) shippingLines.push(row); else items_.push(row);
      } else if (!q && !code && desc && (items_.length || shippingLines.length)) {
        const target = items_[items_.length - 1];
        if (target) target.desc = (target.desc + ' ' + desc).trim();
      }
    }
  }
  found.lines = items_;
  found.sfShipping = shippingLines;
  const tline = (re) => { const l = lines.find((x) => re.test(x.text)); if (!l) return null; const n = l.items.filter((i) => /^[\d,]+\.\d{2}$/.test(i.str.trim())); return n.length ? money(n[n.length - 1].str) : null; };
  found.sfSubtotal = tline(/Subtotal Exc Tax/);
  found.sfTax = tline(/Plus Tax/);
  found.sfTotal = tline(/Total Inc Tax/);

  // Sanity: the parsed lines must add up to Salesforce's own subtotal.
  const sum = [...items_, ...shippingLines].reduce((s, r) => s + (r.sfTotal || 0), 0);
  // A misread subtotal (text recognition read 5,538.54 as 5,638.54) is not a missing line when the lines
  // plus tax give Salesforce's own total.
  if (found.sfSubtotal !== null && Math.abs(sum - found.sfSubtotal) > 0.01 && found.sfTotal !== null && Math.abs(sum + (found.sfTax || 0) - found.sfTotal) <= 0.01) found.sfSubtotal = Math.round(sum * 100) / 100;
  for (const r of items_) if (r.sfUnit !== null && r.sfTotal !== null && Math.abs(r.qty * r.sfUnit * (1 - (r.sfDisc || 0) / 100) - r.sfTotal) > 0.01) warnings.push(`${r.part}: ${r.qty} x ${r.sfUnit.toFixed(2)} does not give the line total ${r.sfTotal.toFixed(2)} read from the PDF. Check the quantity.`);
  if (found.sfSubtotal !== null && Math.abs(sum - found.sfSubtotal) > 0.01) {
    warnings.push(`The line totals read from the PDF add up to ${sum.toFixed(2)}, but Salesforce's subtotal says ${found.sfSubtotal.toFixed(2)}. Some lines may not have been read; check the items.`);
  }

  if (found.billCompany && found.billCompany !== found.customerName) warnings.push(`Salesforce's Bill To also names "${found.billCompany}" above ${found.customerName}. If that is the legal name on their purchase orders, type it in Bill To.`);
  for (const [k, name] of [['sfQuote', 'Quote number'], ['customerName', 'Customer name'], ['lines', 'Line items'], ['shipTo', 'Ship-to address']]) {
    const v = found[k];
    if (!v || (Array.isArray(v) && !v.length)) missing.push(name);
  }
  if (found.shipTo && !found.shipTo.zip) missing.push('Ship-to ZIP code');
  return { ok: missing.length === 0 || (found.lines && found.lines.length > 0), fields: found, missing, warnings };
}

// Map raw Salesforce values onto our option lists.
export function normalizePayment(raw) {
  const s = (raw || '').toLowerCase();
  const m = /net\s*(\d{2})/.exec(s);
  if (m) return `Net ${m[1]}`;
  if (/prepa|advance|cia|cash in advance/.test(s)) return 'Prepay';
  return '';
}
export function normalizeDelivery(raw) {
  const s = (raw || '').toUpperCase();
  if (/FCA|EXW|CUSTOMER ACCOUNT|COLLECT/.test(s)) return 'FCA';
  if (/FOB\s*DEST/.test(s)) return 'FOBD';
  if (/DAP|DDP/.test(s)) return 'DAP';
  if (/FOB\s*(ORIGIN|SHIPPING|HUNTSVILLE)/.test(s)) return 'FOBO';
  if (/CPT|CIP|PREPAID/.test(s)) return 'CPT';
  return '';
}
