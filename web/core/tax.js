// Sales and use tax. Separates three questions the old site mixed up:
//   1. What is the geographic rate at the ship-to ZIP? (estimate, from rate tables)
//   2. Do we collect in that state? (Finance's registration list, central setting)
//   3. What goes on the quote? (confirmed amount, exempt, not collected, or the
//      standard tax wording while unresolved). Missing tax is never shown as $0.
let RATES = null; // { asOf, source, states: {TX: {state, minCombined, maxCombined, common}}, zips: {"78701": {combined, state, county, city, special, region}} }
export function loadTaxRates(data) { RATES = data; return RATES; }
export function taxRatesInfo() { return RATES ? { asOf: RATES.asOf, source: RATES.source, zipCount: Object.keys(RATES.zips || {}).length, stateCount: Object.keys(RATES.states || {}).length } : null; }

export function lookupRate(zip, state) {
  if (!RATES) return null;
  const z = RATES.zips && RATES.zips[String(zip || '').slice(0, 5)];
  if (z) return { kind: 'zip', ...z, source: RATES.zipSource || RATES.source, asOf: RATES.asOf };
  const s = RATES.states && RATES.states[state];
  if (s) return { kind: 'state', combined: s.common ?? s.state, state: s.state, min: s.minCombined, max: s.maxCombined, source: RATES.stateSource || RATES.source, asOf: RATES.asOf };
  return null;
}

/** Automatic tax status for a quote. Never overrides a confirmed amount or an exemption a person entered. */
export function autoTax(q, settings) {
  const t = q.tax || {};
  if (t.status === 'confirmed' || t.status === 'exempt') return t;
  const st = q.shipTo.state;
  const reg = settings && settings.tax && settings.tax.registeredStates;
  const rate = lookupRate(q.shipTo.zip, st);
  const est = rate ? { rate: rate.combined, source: rate.kind === 'zip' ? `${rate.source}, ${rate.region || 'ZIP ' + q.shipTo.zip}, as of ${rate.asOf}` : `${rate.source} state rate for ${st} (local rates vary ${rate.min}% to ${rate.max}%), as of ${rate.asOf}` } : { rate: null, source: '' };
  if (Array.isArray(reg) && st && !reg.includes(st)) {
    return { status: 'not-collected', amount: '', note: `Advanced Navigation Corp. is not registered to collect sales tax in ${st} (Finance list)`, ...est, auto: true };
  }
  return { status: 'unresolved', amount: '', note: Array.isArray(reg) ? `Registered in ${st}: tax applies unless the customer is exempt` : 'Finance has not confirmed where we collect', ...est, auto: true };
}
