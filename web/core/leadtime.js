// Lead time suggestion from the Salesforce Item Lead Time report
// (web/data/leadtimes.json, built from "lead timme.xlsx"). The report gives
// weeks per quantity band for the main units. Evaluation and development kits
// (-EK, -DK) use their unit's row. Accessories are not in the report and are
// assumed to ship with the unit. Any product that is missing or marked
// "Consult Ops" means no suggestion: the salesperson asks Chuck or Elizabeth.
import { isAccessory } from './pricing.js';

let DATA = { buckets: [], parts: {} };
export function loadLeadTimes(d) { if (d && d.parts) DATA = d; }
export const leadTimeSource = () => DATA.source || '';

function row(part) {
  const p = String(part || '').trim().toUpperCase();
  if (DATA.parts[p]) return { row: DATA.parts[p], via: p };
  const base = p.replace(/-(EK|DK)$/, '');
  if (base !== p && DATA.parts[base]) return { row: DATA.parts[base], via: base };
  return null;
}

/** lines: [{part, qty}] -> { weeks, text, perLine:[{part, qty, weeks, via}], ask:[part...] } */
export function suggestLeadTime(lines) {
  const perLine = []; const ask = [];
  for (const l of lines || []) {
    if (!l.part || isAccessory(l.part)) continue;
    const qty = Math.max(1, Number(l.qty) || 1);
    const r = row(l.part);
    const bi = DATA.buckets.findIndex(([lo, hi]) => qty >= lo && qty <= hi);
    const weeks = r && bi >= 0 ? r.row.weeks[bi] : null;
    if (weeks == null) { ask.push(l.part); continue; }
    perLine.push({ part: l.part, qty, weeks, via: r.via });
  }
  if (ask.length || !perLine.length) return { weeks: null, text: '', perLine, ask };
  const weeks = Math.max(...perLine.map((x) => x.weeks));
  return { weeks, text: `${weeks} ${weeks === 1 ? 'week' : 'weeks'} after receipt of order`, perLine, ask };
}
