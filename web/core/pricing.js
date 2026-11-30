// Pricing engine. Mirrors the "Quote Calculator" sheet of
// AdNav_US_Quote_Price_Calculator_v1_2026-11-24.xlsx cell for cell, so the
// website, the Word quote, the filled workbook and the emails always agree.
// Cell references in comments point at the workbook formula being reproduced.

export const APPROVERS_PRICE = ['Troy Spier', 'Mike Cohen', 'Ted Evans', 'Carlos Aguirre', 'Chuck Matheny'];
export const APPROVERS_TERMS = ['Troy Spier', 'Mike Cohen', 'Ted Evans', 'Carlos Aguirre', 'Chuck Matheny'];
export const FEE_SETTERS = ['Carlos Aguirre', 'Ted Evans'];

export const DEFAULT_RATES = {
  dutyRegular: 0.018,     // Rates!B4  HTS 9014.80.40.00
  duty301: 0.125,         // Rates!B5  Section 301, from 24 July 2026
  validityDays: 30,       // Rates!B8
  costOfMoneyRate: null,  // Rates!B9  not set yet (Finance)
};

export const PAYMENT_TERMS = [
  { value: 'Net 30', label: 'Net 30 (preferred)', days: 30, xl: 'Net 30 (preferred)' },
  { value: 'Net 45', label: 'Net 45 (customer asked)', days: 45, xl: 'Net 45 (customer asks)' },
  { value: 'Net 60', label: 'Net 60 (needs approval)', days: 60, xl: 'Net 60 (needs approval)' },
  { value: 'Net 90', label: 'Net 90 (needs approval)', days: 90, xl: 'Net 90 (needs approval)' },
  { value: 'Prepay', label: 'Prepayment before shipment', days: 0, xl: 'Prepay' },
];

export const DELIVERY_TERMS = {
  FCA: { xl: 'FCA Huntsville (customer carrier or Huntsville customer)' },
  CPT: { xl: 'CPT to destination (we pay freight: default)' },
  DAP: { xl: 'DAP at named place (we pay freight and carry risk)' },
};

// Excel's ROUND(x, 2): half away from zero on the 15-significant-digit value
// Excel stores, so 2452.075 rounds to 2452.08 exactly as the workbook does.
const round2 = (n) => {
  const s = Math.sign(n) || 1;
  const v = Number((Math.abs(n) * 100).toPrecision(15));
  return (s * Math.round(v)) / 100;
};
export { round2 };

// Excel: IFERROR(VALUE(MID($C$13,5,2)),30). "Prepay" falls back to 30.
export function paymentDays(term) {
  const m = /^Net (\d{2})/.exec(term || '');
  return m ? Number(m[1]) : 30;
}

let PRICE_INDEX = null;
export function loadPriceList(rows) {
  // rows: [part, listName, highest, volume, note]
  PRICE_INDEX = new Map();
  for (const [part, list, highest, volume, note] of rows) {
    PRICE_INDEX.set(part.toUpperCase(), { part, list, highest, volume, note });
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
export function allParts() { return PRICE_INDEX ? [...PRICE_INDEX.values()] : []; }

// Policy 2: accessories, cables, antennas and warranties never get the volume
// price. The workbook relies on the salesperson marking column F; we decide it
// from the part number so nobody has to know the rule. A part is a "product"
// when it is a navigation unit, kit or system; everything else (cables,
// antennas, cases, mounts, spares, warranties) is an accessory.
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
  const defaultFee = num(q.feeDefault); // percent, e.g. 5 = 5%
  const lines = (q.lines || []).filter((l) => String(l.part || '').trim() !== '').map((l, i) => {
    const part = String(l.part).trim().toUpperCase();
    const entry = priceEntry(part);
    const qty = num(l.qty);
    const accessory = l.accessory === true || l.accessory === false ? l.accessory : isAccessory(part);
    const start = entry ? entry.highest : 'Not on list'; // D21
    // E21: volume price only at 100+ units, not accessories
    const vol = (!entry || (qty ?? 0) < 100 || accessory) ? null : entry.volume;
    const special = num(l.specialPrice); // G21
    const lineFee = num(l.fee); // I21
    const feePct = lineFee !== null ? lineFee : (defaultFee ?? 0);
    let unit = null; // J21
    if (entry) {
      const base = special !== null ? special : (vol !== null ? vol : start);
      unit = round2(base * (1 + feePct / 100));
    }
    const ext = (entry && qty !== null && unit !== null) ? round2(qty * unit) : null; // K21
    // L21 check
    let check;
    if (!entry) check = 'Not on the price list: ask Carlos';
    else if (qty === null) check = 'Enter quantity';
    else if (qty <= 0 || !Number.isInteger(qty)) check = 'Quantity must be a whole number above zero';
    else if (special !== null && !l.approver) check = 'Special price: needs approval from Troy Spier, Mike Cohen, Ted Evans or Carlos';
    else if (special !== null && special > start) check = 'Special price is above the starting price: check';
    else if (vol !== null) check = 'OK: volume price applied (100+ units)';
    else check = 'OK';
    return {
      index: i, part, desc: l.desc || productName(part), qty, accessory, entry, start, vol, special,
      approver: l.approver || '', feePct, lineFeeSet: lineFee !== null, unit, ext, check,
      ok: check.startsWith('OK'), family: warrantyFamily(part), sfUnit: num(l.sfUnit), sfDisc: num(l.sfDisc),
    };
  });

  const subtotal = round2(lines.reduce((s, l) => s + (l.ext || 0), 0)); // K37
  const duties = q.dutyFree ? 0 : round2(subtotal * dutyRate); // K38
  const isFCA = q.deliveryTerm === 'FCA';
  const shippingEntered = num(q.shipping && q.shipping.amount); // K40
  const shippingQuoted = isFCA ? 0 : (shippingEntered ?? 0); // K41
  // K39 sales tax: an amount a person entered, or the rate found for the
  // ship-to address applied to the taxable charges. null = not on the quote
  // (the standard tax wording is used instead).
  const t = q.tax || {};
  let taxConfirmed = null; let taxBase = null;
  // The part of the shipping line the state taxes (all, none, or what is charged above our cost).
  const shipTaxed = isFCA ? 0 : Math.min(shippingQuoted, num(t.shippingTaxedAmount) ?? (t.shippingTaxable ? shippingQuoted : 0));
  if (t.status === 'confirmed') taxConfirmed = num(t.amount);
  else if (t.status === 'calculated' && typeof t.rate === 'number') {
    const other = (t.dutiesTaxable === false ? 0 : duties) + shipTaxed;
    taxBase = round2(subtotal + other);
    const s = Number(t.floridaSurtax) || 0; // Florida county surtax applies to the first $5,000 of each item only
    const capped = s ? lines.reduce((a, l) => a + Math.min(l.ext || 0, 5000 * (l.qty || 0)), 0) + other : 0;
    taxConfirmed = round2(taxBase * (t.rate - s) + capped * s);
    // Tennessee: local tax only on the first $1,600 (county limit) of each single item, plus the
    // state single article tax of 2.75% on the part between $1,600 and $3,200 (TN DOR).
    // Duties are part of each item's price here; shipping is taxed at the full rate.
    const tn = t.tnSingleArticle;
    if (tn && typeof tn.localLimit === 'number') {
      const local = t.rate - tn.stateRate; const dutyShare = t.dutiesTaxable === false ? 0 : (q.dutyFree ? 0 : dutyRate);
      let itemTax = 0;
      for (const l of lines) {
        const qty = l.qty || 0; if (!qty || !l.ext) continue;
        const p = (l.ext / qty) * (1 + dutyShare);
        itemTax += qty * (tn.stateRate * p + local * Math.min(p, tn.localLimit) + tn.singleArticleRate * Math.min(Math.max(p - tn.singleArticleFrom, 0), tn.singleArticleTo - tn.singleArticleFrom));
      }
      const ship = shipTaxed;
      const dutyNotInItems = (t.dutiesTaxable === false || q.dutyFree) ? 0 : duties - lines.reduce((a, l) => a + (l.ext || 0) * dutyShare, 0);
      taxConfirmed = round2(itemTax + (ship + Math.max(0, dutyNotInItems)) * t.rate);
    }
  }
  // Arizona cities that tax only part of a single expensive item at the full city rate (ADOR remote
  // seller rate table, "Retail Sales-Single Item ... Over $X"): city rate on the first $X of each item,
  // the reduced rate above it. Shipping and duties not in the item price are taxed at the full rate.
  const az = t.status === 'calculated' && typeof t.rate === 'number' ? t.azSingleItem : null;
  if (az && typeof az.over === 'number') {
    const dutyShare = t.dutiesTaxable === false ? 0 : (q.dutyFree ? 0 : dutyRate);
    let itemTax = 0;
    for (const l of lines) {
      const qty = l.qty || 0; if (!qty || !l.ext) continue;
      const p = (l.ext / qty) * (1 + dutyShare);
      itemTax += qty * ((t.rate - az.cityRate) * p + az.cityRate * Math.min(p, az.over) + az.overRate * Math.max(p - az.over, 0));
    }
    const ship = shipTaxed;
    const dutyNotInItems = (t.dutiesTaxable === false || q.dutyFree) ? 0 : duties - lines.reduce((a, l) => a + (l.ext || 0) * dutyShare, 0);
    taxConfirmed = round2(itemTax + (ship + Math.max(0, dutyNotInItems)) * t.rate);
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
    const extras = (t.dutiesTaxable === false || q.dutyFree ? 0 : duties) + shipTaxed;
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
  const costOfMoney = days > 45 ? round2((subtotal + duties + tax + shippingQuoted) * (comRate || 0) * (days - 30) / 365) : 0; // K42
  const total = round2(subtotal + duties + tax + shippingQuoted + costOfMoney); // K43
  // K44, exactly as the calculator: the total without the duties line. When duty-free
  // entry applies, duties are already 0 and this equals the total.
  const totalDutyFree = round2(subtotal + tax + shippingQuoted + costOfMoney); // K44

  const anyFee = (defaultFee || 0) > 0 || lines.some((l) => l.lineFeeSet && l.feePct > 0);
  const volumeApplied = lines.some((l) => l.vol !== null && l.special === null);
  const specialApplied = lines.some((l) => l.special !== null);

  return {
    rates, dutyRate, lines, subtotal, duties, tax, taxConfirmed, taxBase, taxRange, shippingEntered, shippingQuoted,
    paymentDays: days, costOfMoney, costOfMoneyRateSet: !!comRate, total, totalDutyFree,
    anyFee, volumeApplied, specialApplied, over1M: total > 1000000,
    validUntil: q.quoteDate ? addDays(q.quoteDate, rates.validityDays) : '',
    earlierPriceAgeDays: (q.earlierPrice && q.earlierPriceDate && q.quoteDate) ? diffDays(q.quoteDate, q.earlierPriceDate) : null,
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
