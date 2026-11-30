// Business rules from the US Pricing and Bid Policy v1, the Quote Filing Guide,
// the Quote Desk Guide and the calculator. Everything a salesperson would
// otherwise have to know is decided here.
import { calculate, money, paymentDays, isService, warrantyFamily } from './pricing.js';
import { evidenceFor } from './evidence.js';
import { packOrder, quotePacking, boxesText } from './packaging.js';
import { zipState, validZip } from './zipstate.js';
import { stateName } from './model.js';

// BD Operations review mailbox (Sean, 30 Nov 2026 feedback item 12).
export const REVIEW_TO = 'usasales@adnav.us';
export const GATE4_QUICK = ['Dominic Day', 'Carlos Aguirre', 'Ted Evans', 'Mike Cohen'];
export const EARLIER_PRICE_GROUP = 'Mike Cohen, Dominic Day, Troy Spier and Chuck Matheny';

// Where the written policy and the workbook disagree, the site follows the
// rule below and says so in the review email. (Policy says leadership resolves
// conflicts; these are the documented interim choices.)
export const CONFLICTS = [
  { id: 'fee-base', topic: 'Fee base', rule: 'The calculator applies a fee to the price it selected (volume or special price when one applies). Policy section 3 says the fee goes on the full starting price. The site follows the calculator, and the review email flags any quote that has both a fee and a volume or special price.' },
  { id: 'earlier-price', topic: 'Earlier prices', rule: 'The workbook honors an earlier price quoted within 31 days of the quote date. Policy section 7 says October 2026 or later. The site honors it only when both are true. Otherwise it treats the earlier price as needing approval from Mike Cohen, Dominic Day, Troy Spier and Chuck Matheny.' },
  { id: 'accessory-volume', topic: 'Accessories with a volume price', rule: 'The price list has a lower volume price for BOR-VIB-PLATE-1 and SUBSEA-ANT-2, but policy says accessories and antennas are never discounted. The site always quotes these at full price.' },
  { id: 'approvers', topic: 'Special price approvers', rule: 'The calculator names Troy Spier, Mike Cohen, Ted Evans or Carlos. Policy section 11 also lists Chuck Matheny. The site accepts any of the five.' },
  { id: 'chimera-air', topic: 'Chimera Air tariff code', rule: 'The tariff code for Chimera Air is still open (9014.80.40.00 or 9014.20). Quotes with Chimera Air parts flag the code for the review.' },
];

export function isFullPath(q, calc) {
  const reasons = [];
  if (q.terms === 'customer') reasons.push('the customer sent its own terms');
  if (q.terms === 'customer' && (q.exceptions || []).some((e) => e.clause)) reasons.push('exceptions to customer terms');
  if (q.flowdowns && q.flowdowns.trim()) reasons.push('prime contract flowdowns');
  if (q.prototype || calc.lines.some((l) => l.family === 'prototype')) reasons.push('prototype or development units');
  if (calc.lines.some((l) => isService(l.part))) reasons.push('services in the quote');
  if (q.nonCatalog) reasons.push(q.nonCatalogReason || 'development, services, data deliverables, a new certification, a formal RFP, white paper or multi-year agreement');
  return reasons;
}

// Defense or commercial is always the salesperson's own choice: nothing is
// picked for them. What the request says is shown as evidence (evidence.js), and
// a Commercial quote is blocked while the request carries defense contract
// wording, until they pick Defense or write down why it does not apply.
export const DEAL_TYPES = {
  defense: 'The order is for a defense or government program, or comes under a government prime contract (our Defense lane: Fires, UAS, counter-UAS, Land, NGC2, Maritime). The quote carries the DPAS rating, FAR and DFARS flowdowns and duty-free entry where the request has them.',
  commercial: 'The order is for civil use with no government contract behind it (our Commercial lane: Mining, Energy, Rail, Marine, Aero, Comms). The quote carries no DPAS, FAR or DFARS wording.',
};
export function dealEvidence(q) { return evidenceFor(q, (p) => warrantyFamily(p) === 'prototype'); }
const uniq = (a) => [...new Set(a)];
/** The quote as it is issued: commercial quotes drop every defense-only item. */
export function effectiveQuote(q) {
  if (q.dealType !== 'commercial') return q;
  return { ...q, dutyFree: false, flowdowns: '', flowdownsOn: false, dpas: '' };
}

/** Everything the UI and the outputs need to know about what is done and what is not. */
export function evaluate(q0) {
  const q = effectiveQuote(q0);
  const calc = calculate(q);
  const blockers = [];   // must be fixed before review (C46 "Ready")
  const questions = [];  // things only a person can answer
  const approvals = [];  // human approvals that must be obtained
  const info = [];       // decided automatically, for the record

  const lineCount = calc.lines.length;
  if (!lineCount) blockers.push({ field: 'lines', text: 'Add at least one item.' });
  for (const l of calc.lines) if (!l.ok) blockers.push({ field: `line-${l.index}`, text: `${l.part}: ${l.check}` });
  // Template 1.1: "[Description from the datasheet, including what is in the kit]". A part number is never used in its place.
  for (const l of calc.lines) if (l.ok && !String(l.desc || '').trim()) blockers.push({ field: `line-${l.index}`, text: `Description for ${l.part}: type it from the datasheet` });
  // Policy section 2: the volume price counts units of the same item on one purchase order, so one part split over lines is flagged.
  { const seen = {}; for (const l of calc.lines) if (l.part) seen[l.part] = (seen[l.part] || 0) + 1;
    for (const [p, n] of Object.entries(seen)) if (n > 1) questions.push({ field: 'lines', text: `${p} is on ${n} lines. Put it on one line with the total quantity, so the volume price and packing count it once.` }); }
  for (const l of calc.lines) if (l.ok && /-EK$|-EK-/.test(l.part) && !String(((q.lines || [])[l.index] || {}).desc || '').trim()) questions.push({ field: `line-${l.index}`, text: `Description for ${l.part}: the template asks for what is in the kit. Add it from the datasheet (the quote now says "${l.desc}").` });
  // Answers with legal or pricing effect are never assumed. Each one is the
  // salesperson's own, and the documents are shown next to it as evidence.
  const evd = dealEvidence(q0);
  const hard = (kind) => evd.filter((e) => e.kind === kind && e.hard);
  const said = (kind) => evd.filter((e) => e.kind === kind);
  const labels = (list) => uniq(list.map((e) => `${e.label} "${e.found}"`)).slice(0, 4).join(', ');
  const answered = q0.answered || {};
  if (!q.dealType) blockers.push({ field: 'dealType', text: 'Choose Defense or Commercial. Nothing is picked for you.' });
  else if (q.dealType === 'commercial' && hard('defense').length && !String(q0.commercialReason || '').trim()) blockers.push({ field: 'dealType', text: `Commercial was chosen, but the request has defense contract wording: ${labels(hard('defense'))}. Choose Defense, or write down why this wording does not apply to this order.` });
  if (!q.terms) blockers.push({ field: 'terms', text: 'Which terms govern the quote: ours, terms already agreed, or theirs' });
  else if (q.terms === 'standard' && hard('terms').length && !String(q0.standardTermsReason || '').trim()) blockers.push({ field: 'terms', text: `Our standard terms were chosen, but the request refers to their own terms: ${labels(hard('terms'))}. Choose "Their own terms", or write down why they do not apply.` });
  if (!q.deliveryTerm) blockers.push({ field: 'deliveryTerm', text: 'Delivery term: FCA, CPT or DAP' });
  if (q.dealType === 'defense') {
    if (!answered.flowdownsOn) blockers.push({ field: 'flowdownsOn', text: 'Prime contract flowdowns: keep or remove' });
    if (!answered.dutyFree) blockers.push({ field: 'dutyFree', text: 'Duty-free entry under DFARS 252.225-7013: yes or no' });
  }
  for (const [k, kind, text] of [['acceptanceBlock', 'signature', 'Their documents mention a signed acceptance: keep or remove the signature block'], ['prototype', 'prototype', 'Prototype units are mentioned or quoted: keep or remove the prototype terms']]) {
    if (!answered[k] && said(kind).length) blockers.push({ field: k, text });
  }
  if (!q.customer) blockers.push({ field: 'customer', text: 'Customer legal name' });
  const shipPoc = String((q.shipContact && q.shipContact.name) || (q.contactSame !== false && q.contact && q.contact.name) || '').trim();
  if (!shipPoc) blockers.push({ field: 'shipContact', text: 'Shipping contact (the person receiving the goods)' });
  if (q.contactSame === false && !String((q.contact && q.contact.name) || '').trim()) blockers.push({ field: 'contact', text: 'Billing contact' });
  const email = String((q.contact && q.contact.email) || '').trim();
  if (email && !/^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(email)) blockers.push({ field: 'contact', text: `Contact email "${email}" does not look right` });
  else if (!email) questions.push({ field: 'contact', text: `${q.contactSame === false ? 'Billing contact' : 'Contact'} email. The quote is emailed to it; without it you fill in the To line yourself.` });
  const shipEmail = String((q.shipContact && q.shipContact.email) || '').trim();
  if (q.contactSame === false && shipEmail && !/^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(shipEmail)) blockers.push({ field: 'shipContact', text: `Ship-to contact email "${shipEmail}" does not look right` });
  if (!q.quoteDate) blockers.push({ field: 'quoteDate', text: 'Quote date' });
  if (!(q.accountManager && q.accountManager.name)) blockers.push({ field: 'ownerId', text: 'Who the quote is from (account manager, AE or SDR)' });
  if (!q.sfQuote) questions.push({ field: 'sfQuote', text: 'Salesforce quote number. Not needed to build or review the quote. Policy asks for one on every offer, so add it when it exists; the review email tells BD Operations it is still to come.' });
  if (q.deliveryTerm !== 'FCA') {
    if (!q.shipTo.city || !q.shipTo.state) blockers.push({ field: 'shipTo', text: 'Ship-to city and state' });
    if (!q.shipTo.zip) blockers.push({ field: 'shipTo', text: 'Ship-to ZIP code' });
    else if (!validZip(q.shipTo.zip)) blockers.push({ field: 'shipTo', text: `Ship-to ZIP code "${q.shipTo.zip}" should be 5 digits` });
    else if (q.shipTo.state && zipState(q.shipTo.zip) && zipState(q.shipTo.zip) !== q.shipTo.state) questions.push({ field: 'shipTo', text: `Ship-to ZIP ${q.shipTo.zip} is a ${stateName(zipState(q.shipTo.zip))} ZIP, but the state is ${stateName(q.shipTo.state)}. Check the ZIP and the state: tax and shipping depend on them.` });
    if (q.deliveryTerm && q.shipping.status !== 'confirmed') blockers.push({ field: 'shipping', text: q.shipping.pending ? 'Shipping charge: getting the FedEx price now' : q.shipping.missing ? `Shipping could not be worked out: ${q.shipping.missing}` : 'Shipping charge, Huntsville to customer' });
  }
  const days = paymentDays(q.paymentTerms);
  if (days > 45) approvals.push({ who: 'Troy Spier, Mike Cohen, Ted Evans, Carlos Aguirre or Chuck Matheny', what: `Payment terms of ${q.paymentTerms}`, field: 'paymentApprover', have: q.paymentApprover });
  if (days > 45 && !q.paymentApprover) blockers.push({ field: 'paymentApprover', text: `Who approved ${q.paymentTerms}?` });
  if (q.earlierPrice) {
    if (!q.earlierPriceDate) blockers.push({ field: 'earlierPriceDate', text: 'Date of the earlier price' });
    else {
      const age = calc.earlierPriceAgeDays;
      const octOK = q.earlierPriceDate >= '2026-10-01';
      if (age !== null && age <= 31 && octOK) info.push(`The earlier price is ${age} days old, so it can be honored once. Enter it as a special price; BD Operations approves it in the review.`);
      else approvals.push({ who: EARLIER_PRICE_GROUP, what: `Honoring an earlier price from ${q.earlierPriceDate} (${age} days old). Otherwise quote current pricing.` });
    }
  }
  const feeSet = calc.anyFee;
  if (feeSet && !q.feeSetBy) blockers.push({ field: 'feeSetBy', text: 'Who set the fee (Carlos or Ted)?' });
  for (const l of calc.lines) if (l.special !== null) approvals.push({ who: l.approver || 'Troy Spier, Mike Cohen, Ted Evans, Carlos Aguirre or Chuck Matheny', what: `Special price ${money(l.special)} for ${l.part} (list ${money(l.start)})`, have: l.approver });
  if (feeSet && (calc.volumeApplied || calc.specialApplied)) info.push('This quote has a fee and a volume or special price. The fee was applied to the selected price, as the calculator does. BD Operations confirms in the review.');
  const tx = q.tax || {};
  if (tx.status === 'calculated' && tx.azSingleItem) info.push(`Arizona single item rule applied: ${tx.azSingleItem.city} city tax of ${(tx.azSingleItem.cityRate * 100).toFixed(2)}% on the first ${money(tx.azSingleItem.over)} of each item and ${(tx.azSingleItem.overRate * 100).toFixed(2)}% on the rest (Arizona DOR remote seller rate table).`);
  if (tx.status === 'calculated' && tx.tnSingleArticle) info.push(`Tennessee single article rule applied: local tax only on the first ${money(tx.tnSingleArticle.localLimit)} of each item, plus the state's 2.75% single article tax on the part of each item between $1,600 and $3,200.`);
  if (tx.status === 'calculated' && Array.isArray(tx.akCaps) && tx.akCaps.some((l) => l.item != null || l.txn != null)) info.push(`Alaska tax caps applied (ARSSTC rate sheet): ${tx.akCaps.map((l) => `${l.name} ${(l.rate * 100).toFixed(2)}%${l.item != null ? ` on the first ${money(l.item)} of each item` : ''}${l.txn != null ? `${l.item != null ? ' and' : ''} on the first ${money(l.txn)} of the sale` : ''}`).join('; ')}.`);
  if (tx.status === 'calculated' && calc.taxRange) blockers.push({ field: 'tax', text: `Alaska tax caps: the tax is between ${money(calc.taxRange.low)} and ${money(calc.taxRange.high)} depending on how shipping and duties are spread over the items. Enter the amount the town confirms` });
  if (tx.status === 'calculated' && tx.shippingNeed) blockers.push({ field: 'shipTax', text: `Is shipping taxed in ${stateName(q.shipTo.state)}? ${tx.shippingNeed[0].toUpperCase()}${tx.shippingNeed.slice(1)} (${tx.shippingCite})` });
  if (tx.status === 'calculated' && !tx.noTax && tx.shippingCite && !tx.shippingNeed) info.push(`Shipping and sales tax in ${stateName(q.shipTo.state)}: ${tx.shippingRule} Rule: ${tx.shippingCite}.`);
  if (tx.status === 'calculated') info.push(`Sales tax ${money(calc.taxConfirmed)}: ${(tx.rate * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}% for ${tx.jurisdiction || 'the ship-to address'} (${tx.source}), on ${money(calc.taxBase)} of taxable charges.`);
  else if (tx.status === 'exempt') info.push(`No sales tax charged: ${q.customer || 'the customer'} is exempt${tx.note ? ' (' + tx.note + ')' : ''}. File the exemption certificate in the customer's SharePoint folder before shipment.`);
  else if (tx.status === 'excluded') info.push('Sales tax left off the quote by choice: no tax line; the quote says prices exclude any applicable sales or use tax, added at invoice where it applies (template wording).');
  else if (tx.status === 'not-collected') info.push(`No sales tax line: ${tx.note || 'Advanced Navigation Corp. does not collect sales tax in the ship-to state'}. The quote uses the standard tax wording.`);
  else if (tx.status === 'unresolved' && q.shipTo && q.shipTo.state) blockers.push({ field: 'tax', text: tx.pending ? 'Sales tax: still looking up the rate' : `Sales tax rate not confirmed: ${tx.note || 'enter it from the state lookup'}` });
  if ((Number(q.rates && q.rates.validityDays) || 30) > 30) approvals.push({ who: 'Finance', what: `Price validity of ${q.rates.validityDays} days (longer than the standard 30)` });
  if (q.terms === 'agreed' && !q.agreedTerms) blockers.push({ field: 'agreedTerms', text: 'Name, revision and date of the agreed terms (Leah Hess confirms)' });
  if (q.terms === 'customer') {
    // Template Option 3 placeholder "[customer terms, revision and date]": filled from their document, never made up.
    if (!String(q.customerTermsDoc || '').trim()) blockers.push({ field: 'customerTermsDoc', text: 'Their terms: name, revision and date, as written on their document' });
    // Filing Guide step 5: the terms check goes to BD Operations (usasales@adnav.us since 30 Nov 2026). The review email
    // asks for it, so it needs no separate step. Exceptions, when they come back,
    // go in the quote; a half-typed exception never does.
    const ex = (q.exceptions || []).filter((e) => e.clause || e.change || e.reason);
    if (ex.some((e) => !e.clause || !e.change || !e.reason)) blockers.push({ field: 'exceptions', text: 'Each exception needs the clause, the change we ask for and why (or remove it)' });
    info.push(ex.length ? `Quoted under ${q.customerTermsDoc || "the customer's terms"} with ${ex.length} numbered exception${ex.length > 1 ? 's' : ''}.` : `Quoted under ${q.customerTermsDoc || "the customer's terms"} without exceptions. The review email asks Leah Hess and Alli Martin for the terms check; add any exceptions they raise and the quote updates.`);
    if (ex.some((e) => e.legal)) approvals.push({ who: 'US counsel (Chris Lockwood), through BD Operations', what: 'Exceptions with legal effect' });
  }
  { const pk = quotePacking(calc.lines.filter((l) => l.entry), q.boxesManual); if (pk.manual) info.push(`Boxes set by hand: ${boxesText(pk.boxes)} (the packaging guide gives ${pk.auto.unknown.length ? 'no answer for ' + pk.auto.unknown.join(', ') : boxesText(pk.auto.boxes)}). The shipping charge uses the boxes set by hand.`); if (pk.manual && !pk.boxes.length && calc.lines.some((l) => l.entry)) blockers.push({ field: 'lines', text: 'Add at least one box, or go back to the packaging guide\'s boxes' }); if (pk.assumed.length) questions.push({ field: 'lines', text: `Packing for ${pk.assumed.map((x) => x.part).join(', ')} is not in the shipping guide (packed as ${[...new Set(pk.assumed.map((x) => x.packedAs))].join(', ')}). Check it before sending: the shipping charge depends on it.` }); }
  if (q.prototype && !q.prototypeProduct) blockers.push({ field: 'prototypeProduct', text: 'Which product is the prototype?' });
  if (q.prototype) approvals.push({ who: 'Australia (run price) and Carlos or Ted (any fee)', what: 'Prototype unit price' });
  if (calc.lines.some((l) => /^CHIMERA-AIR/.test(l.part))) info.push('Chimera Air tariff code is still open (9014.80.40.00 or 9014.20). The quote uses 9014.80.40.00; check it before sending.');
  if (days > 45 && !calc.costOfMoneyRateSet) info.push('The cost of money rate is not set yet (Finance), so no charge is added.');
  if (q.dutyFree) info.push('Duty-free entry under DFARS 252.225-7013 is applied. BD Operations confirms eligibility.');

  const fullReasons = isFullPath(q, calc);
  const path = fullReasons.length ? 'full' : 'quick';
  // Sean, 30 Nov 2026 (feedback item 8): one approval gate on the site. BD Operations
  // (usasales@adnav.us) approves every quote, with one of the Gate 4 approvers signing
  // off inside BD Operations. What BD Operations must check or get signed off is listed
  // for them in the review email and the 07 record, not as separate gates.
  if (path === 'quick') approvals.unshift({ who: GATE4_QUICK.join(', ').replace(/, ([^,]*)$/, ' or $1'), what: 'Gate 4 sign-off (quick-turn: Gates 1 to 3 waived)' });
  else approvals.unshift({ who: 'US President or delegate (Mike Cohen)', what: `Gates 3 and 4 (full bid path: ${fullReasons.join('; ')})` });
  if (calc.over1M) approvals.push({ who: 'US President', what: 'Gate 4 approval for a quote over about US$1 million (the US board also approves above a higher amount that is not set yet)' });
  const checks = approvals.splice(0);
  approvals.push({ who: `BD Operations (${REVIEW_TO}): ${GATE4_QUICK.join(', ').replace(/, ([^,]*)$/, ' or $1')}`, what: 'BD Operations approval before the quote goes to the customer', always: true });
  // Feedback item 7: any terms other than our standard terms are always reviewed, flagged at the top.
  if (q.terms && q.terms !== 'standard') info.unshift(`Not our standard terms (${q.terms === 'agreed' ? 'terms already agreed' : "the customer's own terms"}): BD Operations must review and approve this quote before it goes to the customer, without exception.`);

  const overrides = [];
  if (q.dealType === 'commercial' && hard('defense').length && String(q0.commercialReason || '').trim()) overrides.push(`Quoted as COMMERCIAL although the request has defense contract wording (${labels(hard('defense'))}). Reason given: ${q0.commercialReason.trim()}. BD Operations confirms in the review.`);
  if (q.terms === 'standard' && hard('terms').length && String(q0.standardTermsReason || '').trim()) overrides.push(`Quoted on OUR STANDARD TERMS although the request refers to their own terms (${labels(hard('terms'))}). Reason given: ${q0.standardTermsReason.trim()}. BD Operations confirms in the review.`);
  if (q.terms && q.terms !== 'standard') overrides.unshift(`NOT OUR STANDARD TERMS (${q.terms === 'agreed' ? 'terms already agreed: ' + (q.agreedTerms || 'named in the quote') : "the customer's own terms"}). This quote must be reviewed and approved by BD Operations before it goes to the customer, without exception.`);
  return { calc, blockers, questions, approvals, checks, info, path, fullReasons, evidence: evd, overrides, ready: blockers.length === 0 };
}

// Stable fingerprint of everything that changes the quote content.
// Approvals carry the hash they were given against, so any later edit voids them.
const HASH_SKIP = new Set(['approvals', 'id', 'createdAt', 'notes', 'updatedAt', 'step', 'issuedAt', 'submittedHash', 'importNotes', 'filing', 'taxExemptAsked', 'visited', 'done', 'answered', 'fromEmailAnswers', 'missionTag', 'termsAskedAt', 'evidence', 'deliveryTermSource', 'paymentTermsSource']);
export function contentHash(q) {
  // Only what changes the quote's content counts: bookkeeping (save time, the
  // step the user is on, lookups in progress, filing answers) never voids an approval.
  const rest = {};
  for (const [k, v] of Object.entries(q)) if (!k.startsWith('_') && !HASH_SKIP.has(k)) rest[k] = v;
  // When the rate was looked up is not content; the rate itself is.
  if (rest.tax && typeof rest.tax === 'object') { const { checked, pending, ...t } = rest.tax; rest.tax = t; }
  const s = JSON.stringify(rest, Object.keys(flatten(rest)).sort());
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
function flatten(o, p = '', out = {}) {
  if (o && typeof o === 'object') { for (const k of Object.keys(o)) { out[k] = 1; flatten(o[k], k, out); } }
  return out;
}
export function approvalStatus(q) {
  const h = contentHash(q);
  return (q.approvals || []).map((a) => ({ ...a, valid: a.hash === h }));
}
