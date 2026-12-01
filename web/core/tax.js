// Sales tax on a quote, from the rate the server found for the ship-to
// address and the company tax setup in Settings. Three separate questions:
//   1. What is the rate at the delivery address? (server/tax.js)
//   2. Does Advanced Navigation Corp. collect in that state? (Settings > Sales tax)
//   3. Is this customer exempt for this purchase? (asked once per customer)
// A rate that is not confirmed for the street address blocks the quote until
// the salesperson enters it from the state's own lookup (Sean, 30 Nov).
import { stateName } from './model.js';
import { shippingTaxBase } from './shipping-tax.js';

export function collects(cfg, state) {
  const t = (cfg && cfg.tax) || {};
  if (t.collect === 'list') return (t.states || []).includes(state);
  return true;
}
// Shipping: each state's own rule, with its citation (web/core/shipping-tax.js). Needs q.shipping
// worked out first. shippingNeed = a question still open, which blocks the quote (rules.js).
function shippingPart(q, st) {
  const b = shippingTaxBase(q, st);
  return { shippingTaxedAmount: b.need ? 0 : b.amount, shippingTaxable: !b.need && b.amount > 0, shippingNeed: b.need || '', shippingRule: b.summary || '', shippingCite: b.cite || '', shippingUrl: b.url || '', shippingText: b.text || '' };
}

/** q._taxLookup = {key, result, error, pending}. Returns the q.tax object. */
export function deriveTax(q, cfg) {
  const m = q.taxManual;
  const has = (v) => v !== '' && v !== null && v !== undefined;
  if (m && m.on && has(m.amount) && String(m.source || '').trim()) return { status: 'confirmed', amount: m.amount, source: m.source };
  if (q.taxOnQuote === 'no') return { status: 'excluded', note: 'left off the quote: the quote says prices exclude sales or use tax, added at invoice where it applies' };
  if (q.taxExempt === 'yes') return { status: 'exempt', note: q.taxExemptNote || 'exemption certificate' };
  const st = q.shipTo && q.shipTo.state;
  if (!st) return { status: 'unresolved', note: 'no ship-to state yet' };
  if (!collects(cfg, st)) return { status: 'not-collected', note: `Advanced Navigation Corp. does not collect sales tax in ${stateName(st)} (company tax setup)` };
  const dutiesTaxable = !(cfg && cfg.tax && cfg.tax.dutiesTaxable === false);
  // A combined rate typed in by the salesperson counts only with the official lookup it came from.
  if (m && m.on && has(m.rate) && Number(m.rate) >= 0 && Number(m.rate) < 20) {
    if (!String(m.source || '').trim()) return { status: 'unresolved', note: 'say which official state lookup the rate you typed came from' };
    return { status: 'calculated', rate: Number(m.rate) / 100, jurisdiction: stateName(st), source: `rate entered by hand from ${m.source}`, precision: 'address', manual: true, dutiesTaxable, ...shippingPart(q, st), parts: [] };
  }
  const lk = q._taxLookup || {};
  if (lk.pending && !lk.result) return { status: 'unresolved', note: 'looking up the rate', pending: true };
  const r = lk.result;
  if (!r) return { status: 'unresolved', note: lk.error || 'the rate has not been looked up yet' };
  if (!r.ok) return { status: 'unresolved', note: r.error || 'the rate lookup failed' };
  // Nothing short of a confirmed rate for the street address goes on a quote.
  if (r.confirmed === false || typeof r.rate !== 'number') return { status: 'unresolved', note: r.reason || 'the rate could not be confirmed', officialLookup: r.officialLookup || '', candidates: r.candidates || [], suggestion: r.suggestion || '', suggested: r.suggested || null, zipTable: r.zipTable || null };
  return {
    status: 'calculated', rate: r.rate, jurisdiction: r.jurisdiction, source: r.source, precision: r.precision, checked: r.checked, zipTable: r.zipTable || null,
    parts: r.parts || [], floridaSurtax: r.floridaSurtax || 0, tnSingleArticle: r.tnSingleArticle || null, azSingleItem: r.azSingleItem || null, akCaps: r.akCaps || null, noTax: !!r.noTax,
    dutiesTaxable,
    ...(r.noTax ? { shippingTaxedAmount: 0, shippingTaxable: false } : shippingPart(q, st)),
  };
}
