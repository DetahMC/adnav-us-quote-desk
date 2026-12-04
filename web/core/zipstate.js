// Which state (or states) a ZIP code is in. The data (zipstate-data.js) is built by
// tools/zipstate/build.mjs from leadership's ZIP tax table, the US Census 2020 ZIP areas and GeoNames
// postal codes, so every ZIP is answered from real ZIP lists, not hand-typed prefix ranges.
// A ZIP that crosses a state line belongs to every state it touches, and a ZIP is only flagged when
// the typed state is none of them.
import { PREFIX, EXCEPT } from './zipstate-data.js';
import { US_STATES } from './salesforce.js';

const BY_PREFIX = new Map(PREFIX.split(' ').map((e) => [e.slice(0, 3), e.slice(3)]));
const BY_ZIP = new Map(EXCEPT.split(' ').filter(Boolean).map((e) => { const [z, s] = e.split(':'); return [z, s.split(',')]; }));
const zip5 = (zip) => { const m = /^(\d{5})(?:-?\d{4})?$/.exec(String(zip || '').trim()); return m ? m[1] : ''; };

/** Every state the ZIP is in (more than one for a ZIP that crosses a state line); [] when unknown or malformed. */
export function zipStates(zip) {
  const z = zip5(zip);
  if (!z) return [];
  if (BY_ZIP.has(z)) return BY_ZIP.get(z);
  const st = BY_PREFIX.get(z.slice(0, 3));
  return st ? [st] : [];
}
/** The ZIP's state (the first, for a ZIP in more than one), or '' when unknown or malformed. */
export const zipState = (zip) => zipStates(zip)[0] || '';
/** True when the ZIP is known and the state is not one it is in. */
export const zipStateMismatch = (zip, state) => { const s = zipStates(zip); return !!(state && s.length && !s.includes(String(state).toUpperCase())); };
export const validZip = (zip) => /^\d{5}(?:-\d{4})?$/.test(String(zip || '').trim());
/** "a Connecticut ZIP", or for a ZIP that crosses a state line "in Montana, South Dakota and Wyoming". */
export function zipStatesText(states) {
  const n = states.map((s) => US_STATES[s] || s);
  if (n.length <= 1) return `a${/^[AEIOU]/.test(n[0] || '') ? 'n' : ''} ${n[0] || ''} ZIP`;
  return `a ZIP in ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
