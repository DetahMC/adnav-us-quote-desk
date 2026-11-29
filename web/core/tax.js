// Sales tax on a quote, from the rate the server found for the ship-to
// address and the company tax setup in Settings. Three separate questions:
//   1. What is the rate at the delivery address? (server/tax.js)
//   2. Does Advanced Navigation Corp. collect in that state? (Settings > Sales tax)
//   3. Is this customer exempt for this purchase? (asked once per customer)
// A rate that could not be resolved below state level is never put on the
// quote as an amount: the standard tax wording is used instead.
import { stateName } from './model.js';

export function collects(cfg, state) {
  const t = (cfg && cfg.tax) || {};
  if (t.collect === 'list') return (t.states || []).includes(state);
  return true;
}
export function shippingTaxable(cfg, state) { return ((cfg && cfg.tax && cfg.tax.shippingTaxable) || []).includes(state); }

/** q._taxLookup = {key, result, error, pending}. Returns the q.tax object. */
export function deriveTax(q, cfg) {
  const m = q.taxManual;
  const has = (v) => v !== '' && v !== null && v !== undefined;
  if (m && m.on && has(m.amount)) return { status: 'confirmed', amount: m.amount, source: m.source || 'entered by hand' };
  if (q.taxExempt === 'yes') return { status: 'exempt', note: q.taxExemptNote || 'exemption certificate' };
  const st = q.shipTo && q.shipTo.state;
  if (!st) return { status: 'unresolved', note: 'no ship-to state yet' };
  if (!collects(cfg, st)) return { status: 'not-collected', note: `Advanced Navigation Corp. does not collect sales tax in ${stateName(st)} (company tax setup)` };
  const dutiesTaxable = !(cfg && cfg.tax && cfg.tax.dutiesTaxable === false);
  // A combined rate typed in by the salesperson (from the state's own lookup) is used like a looked-up rate.
  if (m && m.on && has(m.rate) && Number(m.rate) >= 0 && Number(m.rate) < 20) return { status: 'calculated', rate: Number(m.rate) / 100, jurisdiction: m.source ? '' : stateName(st), source: `rate entered by hand${m.source ? ': ' + m.source : ''}`, precision: 'address', manual: true, parts: [], dutiesTaxable, shippingTaxable: shippingTaxable(cfg, st) };
  const lk = q._taxLookup || {};
  if (lk.pending && !lk.result) return { status: 'unresolved', note: 'looking up the rate', pending: true };
  const r = lk.result;
  if (!r) return { status: 'unresolved', note: lk.error || 'the rate has not been looked up yet' };
  if (!r.ok) return { status: 'unresolved', note: r.error || 'the rate lookup failed' };
  if (r.precision === 'state' && r.retryAfter && (lk.retries || 0) < 4) return { status: 'unresolved', note: 'finishing the street-level lookup', pending: true };
  if (r.precision === 'state') return { status: 'unresolved', rate: r.rate, note: `only the ${stateName(st)} state rate is known; local rates could not be looked up` };
  return {
    status: 'calculated', rate: r.rate, jurisdiction: r.jurisdiction, source: r.source, precision: r.precision, checked: r.checked,
    parts: r.parts || [], floridaSurtax: r.floridaSurtax || 0, noTax: !!r.noTax,
    dutiesTaxable,
    // The state's rule for a separately stated carrier charge, from the address lookup when it gives one.
    shippingTaxable: typeof r.shipping?.taxable === 'boolean' ? r.shipping.taxable : shippingTaxable(cfg, st),
    shippingRule: typeof r.shipping?.taxable === 'boolean' ? [r.shipping.summary, r.shipping.citation].filter(Boolean).join(' ') : '',
  };
}
