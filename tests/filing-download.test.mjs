// The download on the File step must hold exactly the tree shown on screen, for every answer,
// also on a quote that was filed before and then changed (7 Dec 2026: a Commercial quote filed
// on 30 Nov, answered "No", downloaded only the four 06 files with no folders).
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { env, read } from './env.mjs';
import { pdfItems } from './pdfitems.mjs';
import { parseSalesforceItems } from '../web/core/salesforce.js';
import { fromSalesforce, deriveNames } from '../web/core/model.js';
import { buildPackage, filingWhere, folderNames, NUMBERED_FOLDERS } from '../web/core/package.js';
import { contentHash } from '../web/core/rules.js';

const parsed = parseSalesforceItems(await pdfItems(new URL('./fixtures/Q-030347.pdf', import.meta.url).pathname));
const base = (dealType) => {
  const q = fromSalesforce(parsed.fields, 'Q-030347.pdf', {});
  q.quoteDate = '2026-11-25';
  q.shipping = { status: 'confirmed', amount: 125, source: 'Our own figure' };
  Object.assign(q, { docType: 'quotation', dealType, terms: 'standard', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true } });
  return deriveNames(q); // the app keeps names derived on the quote it shows
};
const tops = async (bytes) => {
  const z = await JSZip.loadAsync(bytes);
  return Object.keys(z.files);
};

for (const dealType of ['commercial', 'defense']) {
  for (const filedBefore of [false, true]) {
    for (const where of ['newCustomer', 'site', 'revision']) {
      if (where === 'revision' && !filedBefore) continue;
      test(`${dealType}, ${filedBefore ? 'filed before then changed' : 'never filed'}, answer ${where}: download = tree on screen`, async () => {
        const q = base(dealType);
        if (filedBefore) {
          const old = { ...q, lines: q.lines.map((l) => ({ ...l, qty: l.qty + 1 })) };
          q.filed = { hash: contentHash(old), date: '2026-11-30', n: 1, folders: { cust: 'Old customer', div: 'Old customer Old town', req: 'Old request' }, where: 'newCustomer' };
        }
        if (where !== 'revision') q.filing = { where, at: contentHash(q) };
        // What the File step shows, worked out from the quote the app holds.
        const shown = filingWhere(q); const n = folderNames(q);
        assert.equal(shown, where);
        const out = await buildPackage(structuredClone(q), env, { salesforcePdf: { name: 'Q.pdf', bytes: read('tests/fixtures/Q-030347.pdf') } });
        const keys = await tops(out.dragZip);
        const req06 = NUMBERED_FOLDERS.find((x) => x.startsWith('06'));
        if (where === 'revision') {
          assert.ok(keys.every((k) => !k.includes('/') || k.startsWith(NUMBERED_FOLDERS.find((x) => x.startsWith('05')))), keys.join('\n'));
          return;
        }
        const prefix = where === 'newCustomer' ? `${n.cust}/${n.div}/${n.req}/` : `${n.div}/${n.req}/`;
        assert.equal(out.dragTop, where === 'newCustomer' ? n.cust : n.div);
        for (const f of NUMBERED_FOLDERS) assert.ok(keys.includes(`${prefix}${f}/`), `missing ${prefix}${f}/ in\n${keys.join('\n')}`);
        // SharePoint's drag-and-drop upload skips empty folders: every numbered folder holds at least one file.
        for (const f of NUMBERED_FOLDERS) assert.ok(keys.some((k) => k.startsWith(`${prefix}${f}/`) && !k.endsWith('/')), `${f} is empty, so SharePoint would skip it`);
        for (const k of keys.filter((k) => k.endsWith('/What goes here.txt'))) assert.equal(keys.filter((x) => x.startsWith(k.slice(0, k.lastIndexOf('/') + 1)) && !x.endsWith('/')).length, 1, 'the note only where nothing else is');
        assert.ok(keys.includes(`${prefix}${req06}/${out.names.quoteDocx}`), keys.join('\n'));
        assert.ok(keys.every((k) => k.startsWith(prefix) || prefix.startsWith(k)), keys.join('\n'));
        // The full package (All files) uses the same names.
        const all = await tops(out.zipBytes);
        assert.ok(all.includes(`${n.cust}/${n.div}/${n.req}/${req06}/${out.names.quoteDocx}`), all.join('\n'));
      });
    }
  }
}
