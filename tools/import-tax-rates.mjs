// Builds web/data/tax-rates.json from free rate tables:
//   --states  Kintsugi "US state sales tax rates" CSV (CC BY 4.0, https://trykintsugi.com/data)
//   --zips    one or more Avalara ZIP rate table CSVs (free monthly download,
//             https://www.avalara.com/taxrates/en/download-tax-tables.html)
// Usage: node tools/import-tax-rates.mjs --states us_state_rates.csv --zips TAXRATES_ZIP5_TX202612.csv ...
import fs from 'fs';
const args = process.argv.slice(2);
const pick = (flag) => { const out = []; let on = false; for (const a of args) { if (a.startsWith('--')) on = a === flag; else if (on) out.push(a); } return out; };
function csv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows.filter((r) => r.length > 1);
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] || '').trim()])));
}
const outPath = new URL('../web/data/tax-rates.json', import.meta.url);
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath)) : { states: {}, zips: {} };
for (const f of pick('--states')) {
  for (const r of csv(fs.readFileSync(f, 'utf8'))) {
    out.states[r.code] = { state: Number(r.state_rate_pct), minCombined: Number(r.min_combined_rate_pct), maxCombined: Number(r.max_combined_rate_pct), common: Number(r.most_common_combined_rate_pct) / 100 };
    out.asOf = r.as_of || out.asOf;
  }
  out.stateSource = 'Kintsugi state rate data (CC BY 4.0)';
}
for (const f of pick('--zips')) {
  for (const r of csv(fs.readFileSync(f, 'utf8'))) {
    const zip = (r.ZipCode || '').padStart(5, '0');
    if (!zip.trim()) continue;
    out.zips[zip] = { combined: Number(r.EstimatedCombinedRate), state: Number(r.StateRate), county: Number(r.EstimatedCountyRate), city: Number(r.EstimatedCityRate), special: Number(r.EstimatedSpecialRate), region: r.TaxRegionName, st: r.State };
  }
  out.zipSource = 'Avalara free ZIP rate tables';
  const m = /(\d{6})/.exec(f); if (m) out.asOf = `${m[1].slice(0, 4)}-${m[1].slice(4)}`;
}
out.source = [out.zipSource, out.stateSource].filter(Boolean).join(' and ');
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`States: ${Object.keys(out.states).length}, ZIP codes: ${Object.keys(out.zips).length}`);
