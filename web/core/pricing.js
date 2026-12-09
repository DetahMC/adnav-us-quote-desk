// Pricing engine, built to the US Pricing and Bid Policy v2 (2 December 2026):
// one unit price per item, the same at every quantity, with the import costs and
// any fee inside it; then shipping and sales or use tax on their own lines. No
// discounts, no duties line.
//
// The figures follow the US Quote Price Calculator v12 (3 December 2026) cell for
// cell: unit price on the quote = one-unit list price + duty and tariff on the
// transfer price, plus a fee only when one is set; a special price is final.
// Cell references in comments point at the v12 workbook.

export const APPROVERS_PRICE = ['Mike Cohen']; // Policy v2 sections 2 and 11: any discount or special price
// "Approved by" when Mike Cohen has not approved the special price yet: BD Operations asks him through the review email.
// Sean, 8 Dec 2026: the review copy of the quote carries the asked-for price, marked PENDING APPROVAL (internal only),
// so BD Operations approves the quote that goes out; one "Approved" press on the File and approve step makes it final.
export const REQUEST_APPROVAL = 'Not yet';
// Net terms asked for in the same review email, not yet approved by Finance (paymentApprover holds this).
export const FINANCE_PENDING = 'Not yet: ask Finance';
// Sean, 8 Dec 2026: net terms Finance approved before for this customer's account, already used on earlier orders.
// Policy v2 section 10 makes the approval the customer's ("unless Finance has approved net terms for it"), so it is not asked again.
export const FINANCE_ON_ACCOUNT = 'Already approved';
export const isPendingName = (v) => /^not yet/i.test(String(v || '').trim());
export const FINANCE_APPROVERS = ['Troy Spier', 'Elizabeth Gomez']; // Policy v2 section 18: Finance
export const FEE_SETTERS = ['Mike Cohen', 'Carlos Aguirre', 'Ted Evans', 'Troy Spier (delegated by Mike Cohen and Chuck Matheny)'];

export const DEFAULT_RATES = {
  dutyRegular: 0.018,     // Rates!B4  HTS 9014.80.40.00
  duty301: 0.125,         // Rates!B5  Section 301, from 24 July 2026
  validityDays: 30,       // Rates!B8
  costOfMoneyRate: null,  // Rates!B9  not set yet (Troy Spier or Mike Cohen)
  standardFee: 0,         // Rates!B10 switched off (2 Dec 2026); if set, applies where the list price equals Price List column J (empty in v12, so no part)
};

// Policy v2 section 10: prepayment is the default; net terms need Finance approval.
export const PAYMENT_TERMS = [
  { value: 'Prepay', label: 'Prepayment (the default)', days: 0, xl: 'Prepayment (default)' },
  { value: 'Net 30', label: 'Net 30 (Finance approved)', days: 30, xl: 'Net 30 (needs approval)' },
  { value: 'Net 45', label: 'Net 45 (Finance approved)', days: 45, xl: 'Net 45 (needs approval)' },
  { value: 'Net 60', label: 'Net 60 (Finance approved)', days: 60, xl: 'Net 60 (needs approval)' },
  { value: 'Net 90', label: 'Net 90 (Finance approved)', days: 90, xl: 'Net 90 (needs approval)' },
];

// Calculator v12 delivery term list (C12).
export const DELIVERY_TERMS = {
  FCA: { xl: 'FCA Huntsville (customer uses its own carrier)' },
  CPT: { xl: 'CPT customer destination (we arrange freight)' },
  FOBO: { xl: 'FOB Origin Huntsville (customer contract requires it)' },
  DAP: { xl: 'DAP customer site (outside standard terms)' },
  FOBD: { xl: 'FOB Destination (outside standard terms)' },
};

// Excel's ROUND(x, 2): half away from zero on the 15-significant-digit value
// Excel stores, so 2452.075 rounds to 2452.08 exactly as the workbook does.
const round2 = (n) => {
  const s = Math.sign(n) || 1;
  const v = Number((Math.abs(n) * 100).toPrecision(15));
  return (s * Math.round(v)) / 100;
};
export { round2 };

// Days of credit: 0 for prepayment.
export function paymentDays(term) {
  const m = /^Net (\d{2})/.exec(term || '');
  return m ? Number(m[1]) : 0;
}

let PRICE_INDEX = null;
// Items the company has renamed since Calculator v12 was written. The new name is the one quotes print and the
// one the part list offers; the old calculator name still finds the item, and the calculator copy (Quote Calculator
// column B, which looks the price up) keeps the calculator's own name.
// TW3990XF-G: purchasing (Jenny Tran-Cruz, 23 Jul 2026) renamed it to its vendor part number 33-3990XF-01-10
// "to avoid confusion"; Sean, 9 Dec 2026: quotes show 33-3990XF-01-10.
export const RENAMED = { 'TW3990XF-G': '33-3990XF-01-10' };
export function loadPriceList(rows) {
  // rows: [part, listName, one-unit list price, transfer price, note, column J (lowest unit price in Troy Spier's sheet; empty in v12), standard unit price on the quote]
  // (Calculator v12 Price List A, B, C, D, I, J, H). A transfer price that is not a number ("Not confirmed") leaves the part unpriced, as in the workbook. Column H is the quotable unit price; tests check the Desk gives it for every part.
  PRICE_INDEX = new Map();
  for (const [part, list, highest, transfer, note, full, quoted] of rows) {
    const now = RENAMED[part.toUpperCase()];
    const e = { part: now || part, calcPart: part, list, highest, transfer, note, full: full ?? null, quoted: quoted ?? null };
    PRICE_INDEX.set(part.toUpperCase(), e); if (now) PRICE_INDEX.set(now.toUpperCase(), e);
  }
  return PRICE_INDEX;
}
export function priceEntry(part) {
  if (!PRICE_INDEX || !part) return null;
  return PRICE_INDEX.get(String(part).trim().toUpperCase()) || null;
}
// A plain product name from the part number, for quotes that did not come from
// Salesforce (which supplies its own descriptions). Names only, never specifications:
// variant codes (MX5, X20P, BLK...) are kept as written. Unknown parts give ''.
const FAMILIES = [['CERTUS-MINI', 'Certus Mini'], ['CERTUS-EVO', 'Certus Evo'], ['CERTUS', 'Certus'], ['BOREAS', 'Boreas'], ['MOTUS2', 'Motus'], ['MOTUS', 'Motus'], ['GC2', 'GNSS Compass'], ['HYDRUS', 'Hydrus'], ['SUBSONUS', 'Subsonus'], ['CHIMERA', 'Chimera'], ['ADU2', 'Air Data Unit']];
const SUFFIX = { EK: 'evaluation kit' }; // the price list files every -EK part under "Evaluation kits"
const ACRONYMS = new Set(['OEM', 'POE', 'BLK', 'SER', 'NLM', 'RUG', 'TAG', 'DK', 'IK', 'PCK', 'HD']);
const word = (t) => (/^[A-Z]{4,}$/.test(t) && !ACRONYMS.has(t) ? t[0] + t.slice(1).toLowerCase() : t);
const SERVICES = { 'SUPPORT-ONSITE': 'On-site support', 'SUPPORT-OFFSITE': 'Off-site support', 'SUPPORT-TRAVEL': 'Support travel', 'REPAIR-LABOUR': 'Repair labour', 'CERT-OF-ORIGIN': 'Certificate of origin' };
export function productName(part) {
  const p = String(part || '').trim().toUpperCase();
  if (!p || !PRICE_INDEX || !PRICE_INDEX.has(p)) return '';
  if (SERVICES[p]) return SERVICES[p];
  const w = /^WARRANTY-(\d)YR-(.+)$/.exec(p);
  if (w) { const fam = FAMILIES.find(([k]) => w[2].startsWith(k)); return `${w[1]}-year warranty, ${fam ? fam[1] + w[2].slice(fam[0].length).replace(/\b([A-Z])-([A-Z])\b/g, '$1/$2').replace(/^-/, ' ').replace(/(\D)-|-(\D)/g, '$1 $2').replace(/^ */, ' ').trimEnd() : w[2]}`.replace(/ ,/, ','); }
  const fam = FAMILIES.find(([k]) => p === k || p.startsWith(k + '-'));
  if (!fam) return '';
  const rest = p.slice(fam[0].length).split('-').filter(Boolean);
  const extras = []; const codes = [];
  for (const t of rest) { if (t in SUFFIX) { if (SUFFIX[t]) extras.push(SUFFIX[t]); } else codes.push(t); }
  return [[fam[1], ...codes.map(word)].join(' '), ...extras].join(', ');
}
/** The price-list spelling of a typed part number ("certus mini d" -> "CERTUS-MINI-D"), or the text unchanged. */
export function normalizePart(text) {
  const t = String(text || '').trim().toUpperCase();
  if (!t || !PRICE_INDEX) return text;
  for (const c of [t, t.replace(/[\s_]+/g, '-').replace(/-+/g, '-'), t.replace(/\s+/g, '')]) { const e = PRICE_INDEX.get(c); if (e) return e.part; }
  return text;
}
/** Price-list parts close to a part number that is not on the list (a longer or shorter version, or one with an extra word). */
export function nearParts(text, parts = allParts().map((x) => x.part), max = 4) {
  const t = String(text || '').trim().toUpperCase();
  if (!t) return [];
  const tt = t.split('-').filter(Boolean);
  const inOrder = (a, b) => { let i = 0; for (const x of b) if (x === a[i]) i++; return i === a.length; };
  return parts.filter((p) => {
    const P = p.toUpperCase();
    return P.startsWith(t + '-') || t.startsWith(P + '-') || (t.length > 5 && P.replace(/-/g, '') === t.replace(/-/g, '')) || (tt.length > 1 && inOrder(tt, P.split('-')) && P.split('-').length - tt.length <= 1);
  }).slice(0, max);
}
/**
 * The Calculator v12 part that a maker's own part number stands for, or null.
 * Some calculator parts carry the maker's model in their name: TW3990XF-G is the Calian (Tallysman)
 * TW3990XF antenna, whose Calian ordering codes read 33-3990XF-00-10-5000, 33-3990XF-14-01 and so on.
 * A typed number matches when one of its pieces is that model (3990XF), and only one calculator part
 * carries it. The result is a suggestion: the maker's other versions (connector, cable) may differ, so
 * the Desk asks the salesperson to check the version before using it. Models made only of digits (8825, 5521) are too easily another maker's number, so they
 * count only in Calian's own 33-<model>-... ordering format. Nothing else is guessed.
 */
export function makerPart(text) {
  const t = String(text || '').trim().toUpperCase();
  if (!t || !PRICE_INDEX || PRICE_INDEX.has(t)) return null;
  const models = new Map();
  for (const { part, calcPart } of allParts()) {
    const m = /^[A-Z]{2,4}(\d{3,}[A-Z]{0,3})$/.exec(calcPart.toUpperCase().split(/[-_]/)[0]);
    if (m && m[1].length >= 4) models.set(m[1], models.has(m[1]) ? null : part); // null: two parts share it
  }
  const bits = t.split(/[\s\-_/.]+/).filter(Boolean);
  const calian = /^33$/.test(bits[0] || '') && bits.length >= 3;
  const hits = new Set();
  bits.forEach((b, i) => {
    const core = b.replace(/^[A-Z]{1,4}(?=\d)/, '');
    const part = models.get(core);
    if (part && (/[A-Z]/.test(core) || (calian && i === 1))) hits.add(part);
  });
  return hits.size === 1 ? [...hits][0] : null;
}
export function allParts() { return PRICE_INDEX ? [...new Set(PRICE_INDEX.values())] : []; }

// Products (navigation units, kits, systems) and accessories (cables, antennas,
// cases, mounts, spares, warranties), from the part number. Used for the warranty
// sentence and for packing; it has no effect on price (Policy v2: no volume price).
const PRODUCT_RE = /^(BOREAS-|CERTUS(-|$)|MOTUS2-|GC2-|CHIMERA-|SUBSONUS-(EK|H|V|SURFACE-KIT|TAG|TAG-EK|TAG-PCK)$|HYDRUS-300-|ADU2-|POC-|BD992-)/;
const SERVICE_RE = /^(SUPPORT-|REPAIR-)/;
const NOT_PRODUCT_RE = /(CABLE|CASE|-DB$|-ANT|WARRANTY)/;
export function isAccessory(part) {
  const p = String(part || '').trim().toUpperCase();
  if (SERVICE_RE.test(p)) return false;
  return !(PRODUCT_RE.test(p) && !NOT_PRODUCT_RE.test(p));
}
export function isService(part) { return SERVICE_RE.test(String(part || '').trim().toUpperCase()); }

export function warrantyFamily(part) {
  const p = String(part || '').toUpperCase();
  if (/^WARRANTY-/.test(p)) return 'warranty';
  if (/^POC-/.test(p)) return 'prototype';
  if (isAccessory(p)) return 'accessory';
  if (/^BOREAS/.test(p)) return 'boreas';
  if (/^CERTUS/.test(p)) return 'certus';
  if (/^MOTUS/.test(p)) return 'motus';
  if (/^GC2?-/.test(p)) return 'compass';
  if (/^CHIMERA/.test(p)) return 'chimera';
  if (/^(SUBSONUS|HYDRUS|ADU2|BD992)/.test(p)) return 'other';
  if (/^(SUPPORT|REPAIR)/.test(p)) return 'service';
  return 'other';
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * q: quote state (see web/core/model.js). Returns every figure the workbook
 * computes plus the check messages, so all outputs read from one object.
 */
export function calculate(q) {
  const rates = { ...DEFAULT_RATES, ...(q.rates || {}) };
  const dutyRate = round6(rates.dutyRegular + rates.duty301); // Rates!B6
  const defaultFee = num(q.feeDefault); // percent, e.g. 5 = 5% (C21)
  const lines = (q.lines || []).filter((l) => String(l.part || '').trim() !== '').map((l, i) => {
    // The part number exactly as Calculator v12 spells it (M1.6x4MM-SH-SS keeps its small x), whatever was typed.
    const entry = priceEntry(l.part);
    const part = entry ? entry.part : String(l.part).trim().toUpperCase();
    const calcPart = entry ? entry.calcPart : part; // Calculator v12's own name, for the calculator copy
    const qty = num(l.qty);
    const transfer = entry ? num(entry.transfer) : null;
    const listPrice = entry ? entry.highest : null; // D25: one-unit list price
    // E25: duty and tariff per unit, on the transfer price (Price List column E). Internal, never shown.
    const dutyUnit = transfer !== null ? round2(transfer * dutyRate) : 0;
    // F25: unit price before fee = list price + duty and tariff.
    const before = !entry ? 'Not on list' : dutyUnit === 0 ? 'No transfer price' : round2(listPrice + dutyUnit);
    // Price List column G: the standard fee (0% in v12) where column J is a number equal to the list price. Column J is empty in v12.
    const stdFee = entry && transfer !== null && num(entry.full) !== null && round2(listPrice - num(entry.full)) === 0 ? (rates.standardFee || 0) * 100 : 0;
    const lineFee = num(l.fee);
    const priced = typeof before === 'number';
    const standardUnit = priced ? round2(before * (1 + Math.max(stdFee, defaultFee ?? 0) / 100)) : null;
    // A special price (Policy v2 section 2, Calculator v12 "How to use"): any price below today's unit price, including an
    // earlier price the customer holds, is a discount that only Mike Cohen approves. Approved: it is the final unit price.
    // Asked for but not approved yet: the review copy carries the asked price, marked pending approval, and the
    // review email asks BD Operations to take it to him. The customer never gets it before the approval is recorded.
    const typed = num(l.specialPrice);
    const requested = typed !== null && l.approver === REQUEST_APPROVAL ? typed : null;
    const special = requested === null ? typed : null;
    const approver = requested === null ? l.approver : '';
    // J25: fee applied (percent).
    const feePct = !priced ? null : special !== null || requested !== null ? 0 : lineFee !== null ? lineFee : Math.max(stdFee, defaultFee ?? 0);
    const unit = !priced ? null : special !== null ? round2(special) : requested !== null ? round2(requested) : round2(before * (1 + feePct / 100)); // K25
    const ext = (unit !== null && qty !== null) ? round2(qty * unit) : null; // L25
    // M25 check, plus the Desk's own stricter rules (whole quantities; Mike Cohen only).
    let check;
    if (!entry) check = 'Not on the price list: ask Carlos';
    else if (!priced) check = 'No transfer price for this part: ask Troy Spier';
    else if (qty === null) check = 'Enter quantity';
    else if (qty <= 0 || !Number.isInteger(qty)) check = 'Quantity must be a whole number above zero';
    else if (special !== null && approver !== 'Mike Cohen') check = "Special price: only Mike Cohen approves it. Choose him under Approved by if he has, or Not yet so the review email asks BD Operations to take it to him";
    else if (special !== null && special > standardUnit) check = 'Special price is above the standard unit price: check';
    else if (special === null && lineFee !== null && lineFee < stdFee && !q.feeSetBy) check = 'Fee is below the standard fee for this part: Mike Cohen, Carlos Aguirre or Ted Evans must be named in Fee set by';
    else if (special === null && lineFee !== null && lineFee < stdFee) check = `OK. Fee below the standard fee, set by ${q.feeSetBy}`;
    else if (entry.note) check = 'OK. See the note for this part on the Price List tab';
    else if (special === null && lineFee === null && stdFee > 0 && feePct === stdFee) check = 'OK. Standard fee applied';
    else if (requested !== null && requested > standardUnit) check = 'Special price is above the standard unit price: check';
    else if (requested !== null) check = `OK. Special price $${requested.toFixed(2)} pending approval by Mike Cohen`;
    else check = 'OK';
    return {
      index: i, part, calcPart, desc: l.desc || productName(part), qty, entry, listPrice, transfer, dutyUnit, before, stdFee, start: standardUnit, special,
      approver: approver || '', requested, earlierDate: typed !== null && l.earlierDate ? l.earlierDate : '', feePct, lineFeeSet: lineFee !== null, unit, ext, check, note: entry ? entry.note || '' : '',
      ok: check.startsWith('OK'), family: warrantyFamily(part), sfUnit: num(l.sfUnit), sfDisc: num(l.sfDisc),
    };
  });

  const subtotal = round2(lines.reduce((s, l) => s + (l.ext || 0), 0)); // L41 equipment subtotal
  const duties = 0; // Policy v2 section 4: inside the unit price, never a line
  const dutiesInside = round2(lines.reduce((a, l) => a + (l.qty || 0) * (l.dutyUnit || 0), 0)); // L47: internal only
  const isFCA = q.deliveryTerm === 'FCA';
  const shippingEntered = num(q.shipping && q.shipping.amount); // L42
  const shippingQuoted = isFCA ? 0 : (shippingEntered ?? 0); // L43
  // L44 sales tax: an amount a person entered, or the rate found for the
  // ship-to address applied to the taxable charges. null = not on the quote
  // (the standard tax wording is used instead).
  const t = q.tax || {};
  let taxConfirmed = null; let taxBase = null;
  // The part of the shipping line the state taxes (all, none, or what is charged above our cost).
  const shipTaxed = isFCA ? 0 : Math.min(shippingQuoted, num(t.shippingTaxedAmount) ?? (t.shippingTaxable ? shippingQuoted : 0));
  if (t.status === 'confirmed') taxConfirmed = num(t.amount);
  else if (t.status === 'calculated' && typeof t.rate === 'number') {
    const other = shipTaxed;
    taxBase = round2(subtotal + other);
    const s = Number(t.floridaSurtax) || 0; // Florida county surtax applies to the first $5,000 of each item only
    const capped = s ? lines.reduce((a, l) => a + Math.min(l.ext || 0, 5000 * (l.qty || 0)), 0) + other : 0;
    taxConfirmed = round2(taxBase * (t.rate - s) + capped * s);
    // Tennessee: local tax only on the first $1,600 (county limit) of each single item, plus the
    // state single article tax of 2.75% on the part between $1,600 and $3,200 (TN DOR).
    // Duties are part of each item's price here; shipping is taxed at the full rate.
    const tn = t.tnSingleArticle;
    if (tn && typeof tn.localLimit === 'number') {
      const local = t.rate - tn.stateRate; const dutyShare = 0;
      let itemTax = 0;
      for (const l of lines) {
        const qty = l.qty || 0; if (!qty || !l.ext) continue;
        const p = (l.ext / qty) * (1 + dutyShare);
        itemTax += qty * (tn.stateRate * p + local * Math.min(p, tn.localLimit) + tn.singleArticleRate * Math.min(Math.max(p - tn.singleArticleFrom, 0), tn.singleArticleTo - tn.singleArticleFrom));
      }
      const ship = shipTaxed;
      taxConfirmed = round2(itemTax + ship * t.rate);
    }
  }
  // Arizona cities that tax only part of a single expensive item at the full city rate (ADOR remote
  // seller rate table, "Retail Sales-Single Item ... Over $X"): city rate on the first $X of each item,
  // the reduced rate above it. Shipping and duties not in the item price are taxed at the full rate.
  const az = t.status === 'calculated' && typeof t.rate === 'number' ? t.azSingleItem : null;
  if (az && typeof az.over === 'number') {
    const dutyShare = 0;
    let itemTax = 0;
    for (const l of lines) {
      const qty = l.qty || 0; if (!qty || !l.ext) continue;
      const p = (l.ext / qty) * (1 + dutyShare);
      itemTax += qty * ((t.rate - az.cityRate) * p + az.cityRate * Math.min(p, az.over) + az.overRate * Math.max(p - az.over, 0));
    }
    const ship = shipTaxed;
    taxConfirmed = round2(itemTax + ship * t.rate);
  }
  // Alaska tax caps (ARSSTC rate sheet): each town or borough taxes only the first part of each
  // item's price and/or of the whole sale. Duties and shipping are part of the price; where an
  // item cap applies, how they are spread over the items can change the tax, so both ends are
  // worked out and the quote blocks if they differ (taxRange).
  let taxRange = null;
  const ak = t.status === 'calculated' && Array.isArray(t.akCaps) ? t.akCaps : null;
  if (ak) {
    const units = []; for (const l of lines) { const qty = l.qty || 0; if (!qty || !l.ext) continue; for (let k = 0; k < qty; k++) units.push(l.ext / qty); }
    const itemsTotal = units.reduce((a, p) => a + p, 0);
    const extras = shipTaxed;
    let lo = 0; let hi = 0;
    for (const L of ak) {
      let baseLo; let baseHi;
      if (L.item != null) {
        const capped = units.reduce((a, p) => a + Math.min(p, L.item), 0);
        const room = units.map((p) => Math.max(0, L.item - p));
        baseHi = capped + Math.min(extras, room.reduce((a, r) => a + r, 0));
        baseLo = capped + Math.min(extras, room.length ? Math.min(...room) : 0);
      } else { baseLo = baseHi = itemsTotal + extras; }
      if (L.txn != null) { baseLo = Math.min(baseLo, L.txn); baseHi = Math.min(baseHi, L.txn); }
      lo += L.rate * baseLo; hi += L.rate * baseHi;
    }
    lo = round2(lo); hi = round2(hi);
    taxBase = round2(itemsTotal + extras);
    if (lo === hi) taxConfirmed = lo; else { taxConfirmed = null; taxRange = { low: lo, high: hi }; }
  }
  const tax = taxConfirmed ?? 0; // 0 when the standard tax wording is used
  const days = paymentDays(q.paymentTerms);
  const comRate = num(rates.costOfMoneyRate);
  // Policy v2 section 10: only when Troy Spier or Mike Cohen direct it, at the rate they give (L45).
  const costOfMoney = days > 45 && q.costOfMoneyBy ? round2((subtotal + tax + shippingQuoted) * (comRate || 0) * (days - 30) / 365) : 0;
  const total = round2(subtotal + tax + shippingQuoted + costOfMoney);

  const anyFee = (defaultFee || 0) > 0 || lines.some((l) => l.lineFeeSet); // C49: a fee somebody set (not the standard fee)
  const specialApplied = lines.some((l) => l.special !== null);

  return {
    rates, dutyRate, lines, subtotal, duties, dutiesInside, tax, taxConfirmed, taxBase, taxRange, shippingEntered, shippingQuoted,
    paymentDays: days, costOfMoney, costOfMoneyRateSet: !!comRate, total,
    anyFee, standardFeeLines: lines.filter((l) => l.special === null && l.lineFeeSet === false && l.stdFee > 0 && l.feePct === l.stdFee).length, specialApplied, over1M: total > 1000000,
    validUntil: q.quoteDate ? addDays(q.quoteDate, rates.validityDays) : '',
  };
}

function round6(n) { return Math.round(n * 1e6) / 1e6; }

// Dates are ISO yyyy-mm-dd strings in local terms; arithmetic is done in UTC.
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Number(n));
  return d.toISOString().slice(0, 10);
}
export function diffDays(a, b) {
  return Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000);
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function longDate(iso) { // template format "d mmmm yyyy"
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export function money(n) {
  if (n === null || n === undefined) return '';
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function pct(n, dp = 1) { return (Math.round(n * 1000 * 10 ** (dp - 1)) / (10 ** (dp - 1)) / 10).toFixed(dp) + '%'; }
