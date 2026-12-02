// Policy v2 section 4 (Dominic Day, 2 December 2026): we no longer use duty-free
// entry. A duty-free entry clause in the customer's terms changes nothing (the
// customer is not the importer), and the customer never reads about duties,
// tariffs, duty-free entry or fees, so such a clause is left off the document.
export const DUTY_FREE_CLAUSE = /(?:\b(?:DFARS|DFAR)\s+)?(?<![\d.])252\.225-7013\b|(?:\bFAR\s+)?(?<![\d.])52\.225-8\b/gi;
export function dutyFreeClauses(text) { return [...new Set(String(text || '').match(DUTY_FREE_CLAUSE) || [])]; }
export function customerFlowdowns(text) {
  const t = String(text || '').trim();
  if (!dutyFreeClauses(t).length) return t;
  const out = t.replace(new RegExp(`(?:${DUTY_FREE_CLAUSE.source})\\s+and\\s+`, 'gi'), '').replace(new RegExp(`(?:,\\s*)?(?:${DUTY_FREE_CLAUSE.source})(?:\\s*\\([^)]*\\))?`, 'gi'), '')
    .replace(/:\s*,\s*/g, ': ').replace(/\s+,/g, ',').replace(/,\s*\./g, '.').replace(/\s+and\s*\./g, '.').replace(/\s{2,}/g, ' ').trim();
  return /^Flowdowns noted:\s*\.?$/i.test(out) ? '' : out;
}
