// Writes the Word quote and price calculator for every scenario in
// tests/scenarios.test.mjs, so outputs.sh can render and inspect them.
import fs from 'node:fs';
import { env } from '../env.mjs';
import { newQuote } from '../../web/core/model.js';
import { buildPackage } from '../../web/core/package.js';
const src = fs.readFileSync(new URL('../scenarios.test.mjs', import.meta.url), 'utf8');
const { base, SCEN } = new Function('newQuote', src.slice(src.indexOf('const AM'), src.indexOf('const BAD')) + '; return { base, SCEN };')(newQuote);
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const expected = {};
for (const dealType of ['defense', 'commercial']) for (const [name, over] of Object.entries(SCEN)) {
  const p = await buildPackage({ ...base(over), dealType }, env);
  const n = dealType + '_' + name.replace(/[^a-z0-9]+/gi, '_');
  fs.writeFileSync(`${out}/${n}.docx`, p.quoteDocx);
  fs.writeFileSync(`${out}/${n}.xlsx`, p.calcXlsx);
  const c = p.ev.calc;
  expected[n + '.xlsx'] = { ready: p.ev.ready, total: c.total, zeroTax: !(c.tax > 0) && (base(over).tax || {}).status !== 'exempt' };
}
fs.writeFileSync(`${out}/expected.json`, JSON.stringify(expected, null, 1));
console.log(Object.keys(SCEN).length * 2, 'scenarios written');
