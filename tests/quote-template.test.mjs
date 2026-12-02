// Every scenario's finished quote, read line by line against the US Bid Template
// (AdNav_US_Bid_Template_v2_2026-12-02.docx) and the Budgetary
// Estimate Template (AdNav_US_Budgetary_Estimate_Template_v1_2026-12-02.docx) and the price calculator. Each check
// names the template instruction it follows. Sean, 30 Nov 2026: nothing that should
// be on the quote may be missing, and the site never writes its own quote wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { env } from './env.mjs';
import { newQuote } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { money } from '../web/core/pricing.js';
import { deliveryHeader } from '../web/core/docx.js';

const src = fs.readFileSync(new URL('./scenarios.test.mjs', import.meta.url), 'utf8');
const { base, SCEN, BLOCK } = new Function('newQuote', src.slice(src.indexOf('const AM'), src.indexOf('const BAD')) + '; return { base, SCEN, BLOCK };')(newQuote);
const EXTRA = {
  'customer terms with exceptions and prototype': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }], prototype: true, prototypeProduct: 'Chimera Air Release 2', answered: { flowdownsOn: true, prototype: true } },
  'FCA, tax exempt, Net 30': { deliveryTerm: 'FCA', taxExempt: 'yes', tax: { status: 'exempt', note: 'certificate' }, paymentTerms: 'Net 30', paymentApprover: 'Troy Spier' },
};
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const num = (s) => Number(String(s).replace(/[$,]/g, ''));
const row = (t, label) => { const m = t.match(new RegExp('^(?:Estimated )?' + label + '[^\\n]*\\| (\\$[\\d,]+\\.\\d\\d)$', 'm')); return m ? num(m[1]) : null; };
const addDays = (iso, d) => { const x = new Date(iso + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const DELIVERY_PARA = { FCA: /^Delivery basis\. FCA \(Free Carrier, Incoterms 2020\), Advanced Navigation Corp\., 301 James Record Road SW/m, CPT: /^Delivery basis\. CPT \(Carriage Paid To, Incoterms 2020\), /m, FOBO: /^Delivery basis\. FOB Origin, Huntsville, Alabama\. /m, DAP: /^Delivery basis\. DAP \(Delivered at Place, Incoterms 2020\), /m, FOBD: /^Delivery basis\. FOB Destination, /m };

for (const dealType of ['defense', 'commercial']) for (const [name, over] of Object.entries({ ...SCEN, ...EXTRA })) {
  if (BLOCK[name]) continue; // a blocked quote is not built for the customer
  test(`template rules (${dealType}): ${name}`, async () => {
    const q = { ...base(over), dealType };
    const out = await buildPackage(q, env);
    const t = out.quoteText; const c = out.ev.calc; const est = q.docType === 'estimate';
    assert.ok(out.ev.ready, out.ev.blockers.map((b) => b.text).join('; '));

    // "Fill in or confirm every red item, then delete all red text."
    assert.deepEqual(out.leftovers, [], 'red text left');
    assert.doesNotMatch(t, /\[[^\]]*\]/, 'a [placeholder] is left');
    // Header table.
    assert.match(t, /^Advanced Navigation Corp\.\n301 James Record Road SW, Suite 250, Huntsville, Alabama 35824, United States\n/);
    assert.match(t, /Currency: \| United States Dollars \(USD\)/);
    if (est) {
      assert.match(t, /^BUDGETARY ESTIMATE ONLY\. This document is not a quotation and is not an offer\./m);
      assert.match(t, /Status: \| Budgetary estimate only\. Not an offer\./);
      assert.doesNotMatch(t, /Valid Until:/);
    } else assert.match(t, new RegExp(`Valid Until: \\| ${addDays(q.quoteDate, Number(q.rates.validityDays) || 30)} \\(${Number(q.rates.validityDays) || 30} days from submission`));
    assert.match(t, new RegExp(`Prepared For: \\| ${esc(q.customer)}`));
    assert.match(t, /Contracting Entity: \| Advanced Navigation Corp\./);
    const ref = t.match(/^Reference: \| ([^|]*) \|/m)[1];
    assert.doesNotMatch(ref, /^ ?\/|\/ ?$/, 'no dangling slash in Reference');
    if (q.customerRef) assert.ok(ref.includes(q.customerRef));
    if (q.sfQuote) assert.ok(ref.includes(q.sfQuote));
    assert.equal(/DPAS Rating: \|/.test(t), dealType === 'defense', 'DPAS row on defense documents only');
    if (dealType === 'defense') assert.match(t, new RegExp(`DPAS Rating: \\| ${q.dpas || 'Not stated in the request'}`));
    assert.equal(/Program: \|/.test(t), !!q.program, 'Program row only with a program');
    assert.match(t, new RegExp(`${est ? 'Assumed ' : ''}Delivery Basis: \\| ${esc(deliveryHeader(q))}`));
    assert.match(t, new RegExp(`${est ? 'Assumed ' : ''}Payment Terms: \\| ${/^Net (\d+)/.test(q.paymentTerms) ? esc(q.paymentTerms) + ' days from invoice' : 'Prepayment'}`));
    // Attachment A (bank letter) on quotations only.
    assert.equal(/Please note Advanced Navigation Corp\.'s updated payment and banking information in Attachment A\./.test(t), !est);
    // Opening paragraph, as written.
    assert.match(t, new RegExp(`Advanced Navigation Corp\\., our United States company in Huntsville, Alabama, is a wholly owned subsidiary of Advanced Navigation Pty Ltd\\. It now supplies and supports Advanced Navigation products for United States customers, and this ${est ? 'budgetary estimate' : 'quotation'} is issued by it\\.`));

    // 1.1 price table: every line with the calculator's figures, and the sums add up.
    for (const l of c.lines) assert.match(t, new RegExp(`^${esc(l.part)} \\| ${esc(l.desc)} \\| ${l.qty} \\| ${esc(money(l.unit))} \\| ${esc(money(l.ext))}$`, 'm'), l.part);
    assert.equal(row(t, 'Equipment Subtotal'), c.subtotal);
    const tax = row(t, 'Sales or Use Tax'); const ship = row(t, 'Shipping, '); const com = row(t, 'Cost of Money'); const total = row(t, 'Total \\(USD\\)');
    assert.equal(ship === null, q.deliveryTerm === 'FCA', 'shipping row: deleted under FCA only');
    if (ship !== null) assert.match(t, new RegExp(`Shipping, ${esc({ CPT: 'CPT', FOBO: 'FOB Origin', DAP: 'DAP', FOBD: 'FOB Destination' }[q.deliveryTerm])}, from Advanced Navigation Corp\\. Huntsville to `));
    assert.equal(com !== null, c.costOfMoney > 0, 'cost of money row only when directed');
    assert.equal(Math.round((c.subtotal + (tax || 0) + (ship || 0) + (com || 0)) * 100) / 100, total, 'the rows add up to the total');
    assert.equal(total, c.total);
    assert.equal(tax !== null, !!(c.taxConfirmed > 0) && q.tax.status !== 'exempt', 'tax row when tax is charged');
    if (q.tax.status === 'exempt' && !est) assert.match(t, /^Sales and use tax: not charged\. An exemption certificate is on file\.$/m);
    // No duties line anywhere: Policy v2 puts duties inside the unit price.
    assert.doesNotMatch(t, /Duties and Tariffs/);

    // 2. Details.
    assert.match(t, /CAGE code \| Advanced Navigation Corp\., Commercial and Government Entity \(CAGE\) code 8SY24\./);
    if (c.lines.some((l) => l.family === 'other')) assert.doesNotMatch(t, /SUBSONUS[^\n]*one year/);
    else assert.match(t, /Warranty \| [^\n]*Remedy at our discretion: repair, resupply, or a full or partial refund\./);
    assert.equal(/Prototype units: no warranty\./.test(t), !!q.prototype && !est);
    assert.equal(/^(Estimated )?[Ll]ead time \|/m.test(t), !!q.leadTimeOn, 'lead time row follows the toggle');
    assert.match(t, /Country of origin \| [^\n]*: Australia\. Designed and manufactured by our parent company, Advanced Navigation Pty Ltd\./);
    assert.equal(/Commercial Item Determination \|/.test(t), dealType === 'defense');
    assert.match(t, /Condition \| All items are new and unused\. No item is refurbished, rebuilt or modified\./);

    // Sections are numbered 1, 2, 3... with no gaps, and every "Section N" points at the right one.
    const heads = [...t.matchAll(/^(\d)\. ([^\n]+)$/gm)].map((m) => [Number(m[1]), m[2]]);
    heads.forEach(([n], i) => assert.equal(n, i + 1, 'section numbering: ' + heads.map((h) => h.join('. ')).join(' / ')));
    const secNo = (re) => (heads.find(([, h]) => re.test(h)) || [null])[0];
    assert.ok(secNo(/^Contacts$/), 'contacts section');
    if (est) {
      assert.ok(secNo(/^Basis of this estimate$/));
      assert.match(t, new RegExp(`^Assumptions\\. This estimate assumes delivery ${q.deliveryTerm === 'FCA' ? 'FCA' : 'CPT'}`, 'm'));
      assert.doesNotMatch(t, /Accepted for and on behalf of|Governing terms\./);
      return;
    }
    const proto = secNo(/^Special terms for prototype units$/); const exc = secNo(/^Exceptions to customer terms$/);
    assert.equal(proto !== null, !!q.prototype);
    for (const m of t.matchAll(/Section (\d) applies to them/g)) assert.equal(Number(m[1]), proto, 'prototype section reference');
    const exList = (q.exceptions || []).filter((e) => e.clause && e.change && e.reason);
    assert.equal(exc !== null, q.terms === 'customer' && exList.length > 0, 'exceptions section only with their terms and exceptions');
    for (const m of t.matchAll(/with the exceptions in Section (\d)/g)) assert.equal(Number(m[1]), exc, 'exceptions section reference');
    assert.equal(secNo(/^Prime contract flowdowns$/) !== null, dealType === 'defense');

    // 3. Terms: exactly one governing terms paragraph and one delivery basis paragraph.
    assert.equal(t.match(/^Governing terms\./gm).length, 1);
    assert.match(t, { standard: /^Governing terms\. This quotation and any order placed against it are governed by Advanced Navigation's standard terms and conditions/m, agreed: /^Governing terms\. This quotation and any order placed against it are governed by [^\n]*MSA-2025-14/m, customer: /^Governing terms\. This quotation is offered under Acme Terms AT-9 Rev B/m }[q.terms]);
    assert.equal(t.match(/^Delivery basis\./gm).length, 1);
    assert.match(t, DELIVERY_PARA[q.deliveryTerm]);
    assert.match(t, new RegExp(`^Acceptance\\. Items are deemed accepted unless ${esc(q.customer)} provides written notice`, 'm'));
    assert.match(t, /^Payment terms\. /m);
    assert.ok(t.includes(q.accountManager.name) && t.includes(q.accountManager.email), 'contact block');
    assert.doesNotMatch(t, /Accepted for and on behalf of/, 'signature block removed by default (Sean, 2 Dec)');
    // Policy v2 section 9: no internal approval language goes to a customer.
    assert.doesNotMatch(t, /Troy|Beth Barrett|Leah Hess|Alli Martin|Carlos|Mike Cohen|Ted Evans|Dominic|BD Operations|approv|Finance/i);
  });
}
