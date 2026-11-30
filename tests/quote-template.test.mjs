// Every scenario's finished quote, read line by line against the US Bid Template
// (AdNav_US_Bid_Template_v1_2026-11-24.docx) and the price calculator. Each check
// names the template instruction it follows. Sean, 30 Nov 2026: nothing that should
// be on the quote may be missing, and the site never writes its own quote wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { env } from './env.mjs';
import { newQuote } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { money } from '../web/core/pricing.js';

const src = fs.readFileSync(new URL('./scenarios.test.mjs', import.meta.url), 'utf8');
const { base, SCEN } = new Function('newQuote', src.slice(src.indexOf('const AM'), src.indexOf('const BAD')) + '; return { base, SCEN };')(newQuote);
const BLOCKED = new Set(['tax unresolved: blocks the quote']);
const EXTRA = {
  'tax left off the quote': { taxOnQuote: 'no', tax: { status: 'excluded' } },
  'budgetary off': { budgetary: false },
  'customer terms with exceptions and prototype': { terms: 'customer', customerTermsDoc: 'Acme Terms AT-9 Rev B', exceptions: [{ clause: '12.3 Liability', change: 'Cap at order value', reason: 'Standard practice' }], prototype: true, prototypeProduct: 'Chimera Air Release 2', nonCatalog: true, nonCatalogReason: 'Prototype units' },
  'FCA, duty-free': { deliveryTerm: 'FCA', dutyFree: true },
};
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const num = (s) => Number(String(s).replace(/[$,]/g, ''));
const row = (t, label) => { const m = t.match(new RegExp('^' + label + '[^\\n]*\\| (\\$[\\d,]+\\.\\d\\d)$', 'm')); return m ? num(m[1]) : null; };
const addDays = (iso, d) => { const x = new Date(iso + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };

for (const dealType of ['defense', 'commercial']) for (const [name, over] of Object.entries({ ...SCEN, ...EXTRA })) {
  test(`template rules (${dealType}): ${name}`, async () => {
    const q = { ...base(over), dealType };
    const out = await buildPackage(q, env);
    const t = out.quoteText; const c = out.ev.calc; const qe = { ...q, ...(dealType === 'commercial' ? { dutyFree: false, flowdowns: '', dpas: '' } : {}) };
    if (!out.ev.ready) { assert.ok(BLOCKED.has(name), `${name} is blocked: ${out.ev.blockers.map((b) => b.text).join("; ")}`); return; } // a blocked quote is not sent

    // "Fill in or confirm every red item, then delete all red text."
    assert.deepEqual(out.leftovers, [], 'red text left');
    assert.doesNotMatch(t, /\[[^\]]*\]/, 'a [placeholder] is left');
    // Header table.
    assert.match(t, /^Advanced Navigation Corp\.\n301 James Record Road SW, Suite 250, Huntsville, Alabama 35824, United States\n/);
    assert.match(t, /Currency: \| United States Dollars \(USD\)/);
    assert.match(t, new RegExp(`Valid Until: \\| ${addDays(q.quoteDate, Number(q.rates.validityDays) || 30)} \\(${Number(q.rates.validityDays) || 30} days from submission`));
    assert.match(t, new RegExp(`Prepared For: \\| ${q.customer.replace(/[.]/g, '\\.')}`));
    assert.match(t, /Contracting Entity: \| Advanced Navigation Corp\./);
    if (q.sfQuote || q.customerRef) assert.match(t, new RegExp(`Reference: \\| [^|]*${(q.customerRef || q.sfQuote).replace(/[-]/g, '\\-')}`));
    if (dealType === 'defense') assert.match(t, new RegExp(`DPAS Rating: \\| ${q.dpas || 'Not stated in the request'}`));
    assert.equal(/Program:/.test(t), !!q.program, 'Program row only with a program');
    // Price calculator "Copy into the bid template" box: C51 Delivery Basis, C52 Payment Terms.
    const dest = { TX: 'Texas', FL: 'Florida' }[q.shipTo.state] ? `${q.shipTo.city}, ${{ TX: 'Texas', FL: 'Florida' }[q.shipTo.state]}` : null;
    if (dest) assert.match(t, new RegExp(`Delivery Basis: \\| ${qe.deliveryTerm === 'FCA' ? 'FCA \\(Incoterms 2020\\), Advanced Navigation Corp\\., Huntsville, Alabama' : `${qe.deliveryTerm} \\(Incoterms 2020\\), ${esc(dest)}`}`));
    if (/^Net \d+$/.test(q.paymentTerms || 'Net 30')) assert.match(t, new RegExp(`Payment Terms: \\| ${q.paymentTerms || 'Net 30'} days from invoice`));
    assert.match(t, /Attachment A - AdNav [^\n]*Bank Letter JPMorgan\.pdf\nPlease note Advanced Navigation Corp\.'s updated payment and banking information in Attachment A\./);
    assert.match(t, /\nAttachment A - AdNav [^\n]*Bank Letter JPMorgan\s*$/, 'bank letter page');
    // Opening paragraph: as written; "Under FCA, delete the shipping sentence."
    assert.match(t, /Advanced Navigation Corp\., our United States company in Huntsville, Alabama, is a wholly owned subsidiary of Advanced Navigation Pty Ltd\. It now supplies and supports Advanced Navigation products for United States customers, and this quotation is issued by it\. Please note the Huntsville address and Commercial and Government Entity code above, which will also appear on our invoices\. The unit prices in this quotation are taken from our current price list\. Import duties and tariffs are shown as a separate line/);
    assert.equal(/Shipping from our Huntsville facility to /.test(t), qe.deliveryTerm !== 'FCA');

    // 1.1 price table: every line with the calculator's figures, and the sums add up.
    for (const l of c.lines) assert.match(t, new RegExp(`^${esc(l.part)} \\| ${esc(l.desc)} \\| ${l.qty} \\| ${esc(money(l.unit))} \\| ${esc(money(l.ext))}$`, 'm'), l.part);
    assert.equal(row(t, 'Equipment Subtotal'), c.subtotal);
    const duties = row(t, 'Duties and Tariffs'); const tax = row(t, 'Sales or Use Tax'); const ship = row(t, 'Shipping, '); const com = row(t, 'Cost of Money'); const total = row(t, 'Total \\(USD\\)');
    if (qe.dutyFree) assert.match(t, /Duties and Tariffs \([^|]*\| Not charged: duty-free entry under DFARS 252\.225-7013$/m, 'calculator C54 wording');
    else assert.equal(duties, Math.round(c.subtotal * c.dutyRate * 100) / 100, 'duties = 14.3% of the equipment subtotal');
    assert.equal(ship === null, qe.deliveryTerm === 'FCA', 'shipping row: deleted under FCA only');
    if (ship !== null) assert.match(t, new RegExp(`Shipping, ${qe.deliveryTerm}, from Advanced Navigation Corp\\. Huntsville to `));
    assert.equal(com !== null, c.costOfMoney > 0, 'cost of money row only with terms longer than Net 45 and a rate');
    assert.equal(Math.round(((c.subtotal) + (duties || 0) + (tax || 0) + (ship || 0) + (com || 0)) * 100) / 100, total, 'the rows add up to the total');
    assert.equal(total, c.total);
    // Tax: the row, or the template's tax wording, never both and never neither.
    const taxWording = /Sales and use tax: prices exclude any applicable state or local sales or use tax\. Tax will be added at invoice where it applies unless the customer provides a valid exemption certificate\./.test(t);
    assert.notEqual(tax !== null, taxWording, 'tax row or tax wording');
    assert.equal(/Any sales or use tax is shown as a separate line\./.test(t), tax !== null);
    // Duties paragraph and the DFARS duty-free paragraph.
    assert.equal(/Duties and tariffs are priced in at 14\.3% of the equipment subtotal/.test(t), !qe.dutyFree);
    assert.equal(/Duty-free entry under DFARS 252\.225-7013: the duties and tariffs shown above can be eliminated/.test(t), dealType === 'defense');
    if (dealType === 'defense' && !qe.dutyFree) assert.match(t, new RegExp(`the total reduces to ${esc(money(c.totalDutyFree))}\\.`));
    if (qe.dutyFree) assert.doesNotMatch(t, /charged on the Duties and Tariffs line|are paid by|total reduces to/);
    // 1.2 budgetary: "delete if not used".
    assert.equal(/1\.2 Budgetary quantity pricing\nBUDGETARY PRICING FOR PLANNING PURPOSES ONLY\./.test(t), !!q.budgetary);
    assert.equal(/Section 1\.2 is budgetary pricing for planning only\./.test(t), !!q.budgetary);

    // 2. Quotation details.
    assert.match(t, /CAGE code \| Advanced Navigation Corp\., Commercial and Government Entity \(CAGE\) code 8SY24\./);
    assert.match(t, /Warranty \| [^\n]*Remedy at our discretion: repair, resupply, or a full or partial refund\./);
    assert.equal(/Prototype units: no warranty\./.test(t), !!q.prototype);
    assert.doesNotMatch(t, /Lead time|weeks after receipt/i, 'no lead times on quotes (Sean)');
    assert.match(t, /Country of origin \| [^\n]*: Australia\. Designed and manufactured by our parent company, Advanced Navigation Pty Ltd\./);
    assert.match(t, /Parts traceability \| Manufactured by our parent company/);
    assert.equal(/Commercial Item Determination \| The products quoted are commercial products under FAR 2\.101/.test(t), dealType === 'defense');
    assert.match(t, /Pricing \| Unit prices in Section 1\.1 are based on our current price list\./);
    assert.match(t, /Condition \| All items are new and unused\. No item is refurbished, rebuilt or modified\./);

    // Sections are numbered 1, 2, 3... with no gaps, and every "Section N" points at the right one.
    const heads = [...t.matchAll(/^(\d)\. ([^\n]+)$/gm)].map((m) => [Number(m[1]), m[2]]);
    heads.forEach(([n], i) => assert.equal(n, i + 1, 'section numbering: ' + heads.map((h) => h.join('. ')).join(' / ')));
    const secNo = (re) => (heads.find(([, h]) => re.test(h)) || [null])[0];
    const proto = secNo(/^Special terms for prototype units$/); const exc = secNo(/^Exceptions to customer terms$/);
    assert.equal(proto !== null, !!q.prototype);
    for (const m of t.matchAll(/Section (\d) applies (?:to prototype units|to them)/g)) assert.equal(Number(m[1]), proto, 'prototype section reference');
    const exList = (q.exceptions || []).filter((e) => e.clause && e.change && e.reason);
    assert.equal(exc !== null, q.terms === 'customer' && exList.length > 0, 'Section 4 exceptions: only with Option 3 and exceptions');
    for (const m of t.matchAll(/with the exceptions in Section (\d)/g)) assert.equal(Number(m[1]), exc, 'exceptions section reference');
    assert.equal(secNo(/^Prime contract flowdowns$/) !== null, dealType === 'defense');
    assert.ok(secNo(/^Contacts$/), 'contacts section');

    // 3. Terms: exactly one governing terms paragraph and one delivery basis paragraph.
    assert.equal(t.match(/^Governing terms\./gm).length, 1);
    const gov = { standard: /^Governing terms\. This quotation and any order placed against it are governed by Advanced Navigation's standard terms and conditions/m, agreed: /^Governing terms\. This quotation and any order placed against it are governed by [^\n]+, as agreed between /m, customer: /^Governing terms\. This quotation is offered under [^\n]+?(?: with the exceptions in Section \d)?\. Where those terms do not address a matter, Advanced Navigation's standard terms and conditions apply\.$/m }[q.terms];
    assert.match(t, gov);
    assert.equal(t.match(/^Delivery basis\./gm).length, 1);
    assert.match(t, new RegExp(`^Delivery basis\\. ${{ FCA: 'FCA \\(Free Carrier', CPT: 'CPT \\(Carriage Paid To', DAP: 'DAP \\(Delivered at Place' }[qe.deliveryTerm]}`, 'm'));
    assert.match(t, /^Import\. Advanced Navigation Corp\. is the importer of record and pays United States import duties, tariffs and customs fees at entry\./m);
    assert.match(t, new RegExp(`^Acceptance\\. Items are deemed accepted unless ${q.customer.replace(/[.]/g, '\\.')} provides written notice`, 'm'));
    assert.match(t, /^Payment terms\. /m);
    // Contacts: the account manager's name and email.
    assert.ok(t.includes(q.accountManager.name) && t.includes(q.accountManager.email), 'contact block');
    assert.equal(/Accepted for and on behalf of/.test(t), !!q.acceptanceBlock);
    // Policy §9: no internal approval language goes to a customer.
    assert.doesNotMatch(t, /Troy|Beth Barrett|Leah Hess|Alli Martin|Carlos|Mike Cohen|Ted Evans|Dominic|BD Operations|approv/i);
    // Sean, 30 Nov 2026: no site-written wording in place of a template phrase.
    assert.doesNotMatch(t, /without exceptions|supplied with the request|Under the duty-free entry noted|To be (completed|confirmed)/);
  });
}
