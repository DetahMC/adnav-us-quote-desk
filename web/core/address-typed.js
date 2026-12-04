// Addresses the map services do not know (Sean, 4 Dec 2026: "L6-1581 Roberts Road, Kennedy Space Center,
// Florida, 32815"). The salesperson can always use the address exactly as typed.
import { US_STATES } from './salesforce.js';

const NAME_TO_CODE = Object.fromEntries(Object.entries(US_STATES).map(([k, v]) => [v.toUpperCase(), k]));
const stateCode = (s) => { const t = String(s || '').trim().replace(/\.$/, '').toUpperCase(); return US_STATES[t] ? t : NAME_TO_CODE[t] || ''; };

/**
 * A whole address typed into the street box: "L6-1581 Roberts Road, Kennedy Space Center, FL 32815"
 * (or "..., Florida, 32815"). Returns {street, city, state, zip} or null.
 */
export function parseTypedAddress(line) {
  const t = String(line || '').trim().replace(/\s+/g, ' ').replace(/,?\s*(USA|United States)$/i, '');
  const m = /^(.+?),\s*([^,]+?),\s*([A-Za-z. ]+?)[,\s]+(\d{5})(?:-\d{4})?$/.exec(t);
  if (!m) return null;
  const state = stateCode(m[3]);
  if (!state || !/\d/.test(m[1])) return null;
  return { street: m[1].trim(), city: m[2].trim(), state, zip: m[4] };
}

/**
 * True when the building number is not a plain street number: "L6-1581" at Kennedy Space Center,
 * "Bldg 4", "Building 1500". The US Census Bureau's street list has no such numbers, so a miss there
 * is expected and the ZIP code rate is used for sales tax.
 */
export function buildingStyleNumber(street) {
  const first = String((Array.isArray(street) ? street.find((x) => String(x || '').trim()) : street) || '').trim();
  return /^[A-Za-z]+\d*-?\d+\b/.test(first) && !/^\d/.test(first) || /^(bldg\.?|building|hangar)\s*\S*\d/i.test(first);
}
