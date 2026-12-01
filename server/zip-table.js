// Leadership's ZIP code sales tax table: one TAXRATES_ZIP5_<ST><YYYYMM>.csv per state (50 states,
// DC and Puerto Rico), the rates leadership uses to set sales tax. It is the starting rate for
// every quote. tools/tax-tables/zip_table.mjs builds server/data/zip-table.json.gz from the files
// and checks every ZIP against the states' own data (see that file):
//   ok        the state's data has the same single rate for the whole ZIP
//   rule      the state's law sets one rate for every address (statewide rate, or no sales tax)
//   fixed     the state's data has one rate for the whole ZIP and it differs: that rate is used
//   split     the ZIP covers places with different rates: only the street address can decide
//   unchecked no state data covers the ZIP: the table's rate is used as it is
// The street-address lookups in server/tax.js still run first; where they answer, the state's own
// rate for the building wins and any difference from the table is shown.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'zip-table.json.gz');
let DATA = null;
const data = () => (DATA ||= JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8')));
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export const zipTableLabel = () => data().label;      // "December 2026"
export const zipTableMonth = () => data().month;      // "202612"
export const zipTableName = () => `Leadership's ZIP code tax table, ${data().label}`;

/**
 * Returns null when the ZIP is not in the table, else
 * {zip, state, rate, region, parts, status, use, rates, why, src, url, file, label}
 *   rate = the table's combined rate; use = the rate to charge when no street-address source answers
 *   (null for a split ZIP); rates = every rate the state's data has in a split ZIP.
 */
export function zipTable(state, zip) {
  const d = data(); const z = String(zip || '').slice(0, 5);
  const row = d.zips[String(state || '').toUpperCase() + z];
  if (!row) return null;
  const [rate, region, sRate, cRate, ciRate, spRate, status, info] = row;
  const file = d.files.find((f) => f.slice(14, 16) === state) || '';
  const parts = [
    { kind: 'state', name: 'State', rate: sRate }, { kind: 'county', name: 'County', rate: cRate },
    { kind: 'city', name: 'City', rate: ciRate }, { kind: 'district', name: 'Special districts', rate: spRate },
  ].filter((p) => p.rate > 0 || p.kind === 'state');
  return {
    zip: z, state, rate, region: titleCase(region), parts, status,
    use: status === 'split' ? null : status === 'fixed' ? info.rate : rate,
    rates: info?.rates || null, why: info?.why || '', src: info?.src || '', url: info?.url || '',
    file, label: d.label, month: d.month,
  };
}
