// Business rules from the US Pricing and Bid Policy v2 (2 December 2026), the
// US Quote Filing Guide v2, the US Bid Template v2, the US Budgetary Estimate
// Template v1 and the US Bid Training Deck v9. Everything a salesperson would
// otherwise have to know is decided here.
import { calculate, money, paymentDays, isService, warrantyFamily, REQUEST_APPROVAL, isPendingName, FINANCE_APPROVERS } from './pricing.js';
import { evidenceFor } from './evidence.js';
import { packOrder, quotePacking, boxesText } from './packaging.js';
import { zipStates, zipStateMismatch, zipStatesText, validZip } from './zipstate.js';
import { stateName, partyName } from './model.js';
import { dutyFreeClauses, customerFlowdowns } from './dutyfree.js';
import { cleanCountry } from './salesforce.js';
export { dutyFreeClauses, customerFlowdowns };

// Policy v2 section 9: every review request goes to usasales@adnav.us.
export const REVIEW_TO = 'usasales@adnav.us';
// Policy v2 section 16: Gate 4 sign-off on the quick-turn path.
export const GATE4_QUICK = ['Dominic Day', 'Carlos Aguirre', 'Ted Evans', 'Mike Cohen'];
// Policy v2 section 7: older quotes that arrive as purchase orders.
export const EARLIER_PRICE_GROUP = 'Mike Cohen, Dominic Day, Troy Spier and Chuck Matheny';
// Policy v2 sections 2 and 11: any discount, special price or earlier price honored.
export const DISCOUNT_APPROVER = 'Mike Cohen';
// Policy v2 section 3: who sets a fee and its percentage.
export const FEE_SETTERS = ['Mike Cohen', 'Carlos Aguirre', 'Ted Evans', 'Troy Spier (delegated by Mike Cohen and Chuck Matheny)'];
// Policy v2 section 10: a cost of money charge only at their direction.
export const COST_OF_MONEY_BY = ['Troy Spier', 'Mike Cohen'];
// Policy v2 section 5 and Bid Template v2 Section 3: the five delivery terms.
export const DELIVERY = {
  FCA: { short: 'FCA Huntsville', line: 'FCA', standard: true },
  CPT: { short: 'CPT', line: 'CPT', standard: true },
  FOBO: { short: 'FOB Origin', line: 'FOB Origin', standard: true, needsDoc: true },
  DAP: { short: 'DAP', line: 'DAP', destination: true, needsDoc: true },
  FOBD: { short: 'FOB Destination', line: 'FOB Destination', destination: true, needsDoc: true },
};
export const isDestinationTerm = (t) => !!(DELIVERY[t] && DELIVERY[t].destination);
export const isEstimate = (q) => q.docType === 'estimate';

// Where the source documents disagree, the Desk follows the rule below and says
// so in the review email: Policy v2 governs approvals and terms, the templates govern wording.
export const CONFLICTS = [
  { id: 'lead-time', topic: 'Lead times', rule: 'Bid Template v2 has a Lead time row and the Budgetary Estimate Template an Estimated lead time row. The templates are the source, so the Desk keeps the row when the salesperson turns lead time on and fills it, and removes it when lead time is off.' },
  { id: 'net-terms', topic: 'Net terms and cost of money', rule: 'Bid Template v2 and Calculator v12 say terms longer than Net 45 need Troy Spier, Mike Cohen, Ted Evans or Carlos with a cost of money line. Policy v2 sections 10 and 11 say Finance approves net terms of any length, and cost of money applies only when Troy Spier or Mike Cohen direct it. The Desk follows the policy.' },
  { id: 'customer-terms', topic: 'Customer terms and flowdowns', rule: 'Policy v2 section 16 puts customer terms that need exceptions, and flowdown attachments, on the full path. Training Deck v9 slide 17 and Bid Template v2 Option 3 have the Desk build the base quote while BD Operations runs the terms check. The Desk builds it and the quote does not go out until the terms check is back.' },
  { id: 'validity', topic: 'Validity beyond 30 days', rule: 'Calculator v12 (Rates tab) says longer validity needs Finance approval. Policy v2 section 7 says the price must allow for the cost of holding it, with the method still pending from Leadership. The Desk follows the policy and sends it to Leadership through BD Operations.' },
  { id: 'fee-setter', topic: 'Who sets a fee', rule: 'Calculator v12 lists Mike Cohen, Carlos Aguirre or Ted Evans. Policy v2 section 3 also allows Troy Spier when Mike Cohen and Chuck Matheny delegate it. The Desk follows the policy and lists Troy as delegated.' },
  { id: 'warranty-gap', topic: 'Warranty for other products', rule: 'Bid Template v2 has warranty sentences for Boreas, Certus, Spatial, GNSS Compass and Orientus only. Subsonus, Hydrus, ADU and BD992 get no warranty sentence; the review email flags it so BD Operations can add one.' },
  { id: 'compass-kit', topic: 'GNSS Compass kit packing', rule: 'Shipping Guide (Kits & Systems, wording fixed by Sean on 4 Dec 2026): the GNSS Compass Evaluation Kit ships in 1 Compass Box with everything that comes with the kit inside it. Extra Compass cables ordered on top of a kit get their own box under the Large cables rule, the same as Compass cables on their own.' },
];

/** Reasons this request is not built in the Quote Desk (Policy v2 sections 16 and 17). */
export function isFullPath(q, calc) {
  const reasons = [];
  if (calc.lines.some((l) => isService(l.part))) reasons.push('services in the request');
  if (q.nonCatalog) reasons.push(q.nonCatalogReason || 'development, services, a data deliverable, a new certification, a formal RFP, a white paper or a multi-year agreement');
  return reasons;
}
/** Customer documents BD Operations must check before the quote goes out (Policy v2 section 16, Filing Guide v2 step 5). */
export function needsTermsCheck(q) {
  const r = [];
  if (q.terms === 'customer') r.push('the customer sent its own terms');
  if (q.dealType !== 'commercial' && q.flowdowns && q.flowdowns.trim() && q.flowdownsOn !== false) r.push('prime contract flowdowns');
  return r;
}

// Defense or commercial is always the salesperson's own choice: nothing is
// picked for them. What the request says is shown as evidence (evidence.js), and
// a Commercial quote is blocked while the request carries defense contract
// wording, until they pick Defense or write down why it does not apply.
export const DEAL_TYPES = {
  defense: 'A defense or government program, or a government prime contract. Carries the DPAS rating and any flowdowns.',
  commercial: 'Civil use, no government contract. No DPAS, FAR or DFARS wording.',
};
export function dealEvidence(q) { return evidenceFor(q, (p) => warrantyFamily(p) === 'prototype'); }
const uniq = (a) => [...new Set(a)];
/** The document as it is issued: commercial quotes drop every defense-only item; an estimate answers no customer terms. */
export function effectiveQuote(q) {
  let out = q;
  if (q.dealType === 'commercial') out = { ...out, flowdowns: '', flowdownsOn: false, dpas: '' };
  if (q.docType === 'estimate') out = { ...out, terms: 'standard', exceptions: [], prototype: false, flowdowns: '', flowdownsOn: false, costOfMoneyBy: '' };
  else out = { ...out, extraQtys: [] };
  return out;
}

/** Everything the UI and the outputs need to know about what is done and what is not. */
export function evaluate(q0) {
  const q = effectiveQuote(q0);
  const calc = calculate(q);
  const est = isEstimate(q);
  const doc = est ? 'estimate' : 'quote';
  const blockers = [];   // must be fixed before review ("Ready for BD Operations review?")
  const questions = [];  // things only a person can answer
  const approvals = [];  // human approvals that must be obtained
  const info = [];       // decided automatically, for the record

  if (!q.docType) blockers.push({ field: 'docType', text: 'Quotation (a firm offer) or budgetary estimate (a planning number, not an offer). Nothing is picked for you.' });
  const country = q.shipTo ? cleanCountry(q.shipTo) : ''; // a misread phone line is never a country
  if (country && !/^(united states|usa?|u\.s\.a?\.?|us of america)$/i.test(country)) blockers.push({ field: 'shipTo', text: `The ship-to country is ${country}. Customers outside the United States are not quoted under this policy: send the request to ${REVIEW_TO} before you do anything else.` });
  const lineCount = calc.lines.length;
  if (!lineCount) blockers.push({ field: 'lines', text: 'Add at least one item.' });
  for (const l of calc.lines) if (!l.ok) blockers.push({ field: `line-${l.index}`, text: `${l.part}: ${l.check}` });
  // Answers with legal or pricing effect are never assumed. Each one is the
  // salesperson's own, and the documents are shown next to it as evidence.
  const evd = dealEvidence(q0);
  const hard = (kind) => evd.filter((e) => e.kind === kind && e.hard);
  const said = (kind) => evd.filter((e) => e.kind === kind);
  const labels = (list) => uniq(list.map((e) => `${e.label} "${e.found}"`)).slice(0, 4).join(', ');
  const answered = q0.answered || {};
  if (!q.dealType) blockers.push({ field: 'dealType', text: 'Choose Defense or Commercial. Nothing is picked for you.' });
  else if (q.dealType === 'commercial' && hard('defense').length && !String(q0.commercialReason || '').trim()) blockers.push({ field: 'dealType', text: `Commercial was chosen, but the request has defense contract wording: ${labels(hard('defense'))}. Choose Defense, or write down why this wording does not apply to this order.` });
  if (!est) {
    if (!q.terms) blockers.push({ field: 'terms', text: 'Which terms govern the quote: ours, terms already agreed, or theirs' });
    else if (q.terms === 'standard' && hard('terms').length && !String(q0.standardTermsReason || '').trim()) blockers.push({ field: 'terms', text: `Our standard terms were chosen, but the request refers to their own terms: ${labels(hard('terms'))}. Choose "Their own terms", or write down why they do not apply.` });
  }
  if (!q.deliveryTerm) blockers.push({ field: 'deliveryTerm', text: est ? 'Delivery the estimate assumes: FCA Huntsville or CPT' : 'Delivery term: FCA Huntsville or CPT (standard), FOB Origin, DAP or FOB Destination' });
  else if (est && !['FCA', 'CPT'].includes(q.deliveryTerm)) blockers.push({ field: 'deliveryTerm', text: 'A budgetary estimate assumes FCA Huntsville or CPT only (Budgetary Estimate Template v1).' });
  else if (DELIVERY[q.deliveryTerm] && DELIVERY[q.deliveryTerm].needsDoc && !String(q.deliveryDoc || '').trim()) blockers.push({ field: 'deliveryDoc', text: `${DELIVERY[q.deliveryTerm].short} is used only when the customer's order or contract requires it: name that document` });
  if (!est && q.dealType === 'defense') {
    // Sean, 2 Dec: removed by default; kept only when the salesperson keeps them.
    if (q.flowdownsOn === true && !customerFlowdowns(q.flowdowns)) blockers.push({ field: 'flowdowns', text: `Prime contract flowdowns kept: list the clauses from their request (Section 6 shows exactly what you type)${q.flowdownsNamed ? '. Their request names flowdowns without listing them' : ''}` });
  }
  if (!est && !answered.prototype && said('prototype').length) blockers.push({ field: 'prototype', text: 'Prototype units are mentioned or quoted: keep or remove the prototype terms' });
  if (q.leadTimeOn && !String(q.leadTimeText || '').trim()) blockers.push({ field: 'leadTimeText', text: `Lead time: type the weeks after receipt of order for each product (from Chuck Matheny or Elizabeth Gomez), or leave the lead time line out` });
  if (est) for (const [i, x] of (q.extraQtys || []).entries()) {
    if (!(Number(x.qty) > 0 && Number.isInteger(Number(x.qty)))) blockers.push({ field: 'extraQtys', text: `Extra quantity ${i + 1}: a whole number above zero` });
    else if (q.deliveryTerm !== 'FCA' && !(x.shipping && x.shipping.status === 'confirmed')) blockers.push({ field: 'extraQtys', text: `Extra quantity ${x.qty}: ${x.shipping && x.shipping.pending ? 'getting the FedEx price now' : 'shipping charge for that quantity'}` });
  }
  { const gaps = calc.lines.filter((l) => l.family === 'other').map((l) => l.part); if (gaps.length) questions.push({ field: 'lines', text: `No warranty line in the templates or Policy v2 for ${[...new Set(gaps)].join(', ')}. The ${doc} states none for them, and the review email asks BD Operations to add one.` }); }
  if (!est && said('budgetary').length && !answered.docType) questions.push({ field: 'docType', text: 'The request mentions budgetary or planning pricing. A budgetary estimate is its own document; never put budgetary pricing in a quotation.' });
  // Each of Ship to and Bill to needs a company, a contact, or both (Sean, 3 Dec 2026).
  if (!partyName(q, 'ship')) blockers.push({ field: 'shipTo', text: 'Ship to: a company or a contact (or both)' });
  if (!partyName(q, 'bill')) blockers.push({ field: 'billTo', text: 'Bill to: a company or a contact (or both)' });
  const email = String((q.contact && q.contact.email) || '').trim();
  if (email && !/^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(email)) blockers.push({ field: 'contact', text: `Contact email "${email}" does not look right` });
  else if (!email) questions.push({ field: 'contact', text: `${q.contactSame === false ? 'Billing contact' : 'Contact'} email. The ${doc} is emailed to it; without it you fill in the To line yourself.` });
  const shipEmail = String((q.shipContact && q.shipContact.email) || '').trim();
  if (q.contactSame === false && shipEmail && !/^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(shipEmail)) blockers.push({ field: 'shipContact', text: `Ship-to contact email "${shipEmail}" does not look right` });
  if (!q.quoteDate) blockers.push({ field: 'quoteDate', text: `${est ? 'Estimate' : 'Quote'} date` });
  if (!(q.accountManager && q.accountManager.name)) blockers.push({ field: 'ownerId', text: `Who the ${doc} is from (account manager, AE or SDR)` });
  if (!q.sfQuote) questions.push({ field: 'sfQuote', text: `Salesforce quote number. Not needed to build or review the ${doc}. Policy v2 asks for one on every offer, in the Reference field, so add it when it exists; the review email tells BD Operations it is still to come.` });
  if (q.deliveryTerm !== 'FCA') {
    if (!q.shipTo.city || !q.shipTo.state) blockers.push({ field: 'shipTo', text: 'Ship-to city and state' });
    if (!q.shipTo.zip) blockers.push({ field: 'shipTo', text: 'Ship-to ZIP code' });
    else if (!validZip(q.shipTo.zip)) blockers.push({ field: 'shipTo', text: `Ship-to ZIP code "${q.shipTo.zip}" should be 5 digits` });
    else if (zipStateMismatch(q.shipTo.zip, q.shipTo.state)) questions.push({ field: 'shipTo', text: `Ship-to ZIP ${q.shipTo.zip} is ${zipStatesText(zipStates(q.shipTo.zip))}, but the state is ${stateName(q.shipTo.state)}. Check the ZIP and the state: tax and shipping depend on them.` });
    if (q.deliveryTerm && isDestinationTerm(q.deliveryTerm) && !(q.shipping && q.shipping.beth)) blockers.push({ field: 'shipping', text: `${DELIVERY[q.deliveryTerm].short}: enter Beth Barrett's freight figure, including transit insurance for the full value (Policy v2 section 5)` });
    else if (q.deliveryTerm && q.shipping.status !== 'confirmed') blockers.push({ field: 'shipping', text: q.shipping.pending ? 'Shipping charge: getting the FedEx price now' : q.shipping.missing ? `Shipping could not be worked out: ${q.shipping.missing}` : 'Shipping charge, Huntsville to customer' });
  }
  if (q.deliveryTerm && isDestinationTerm(q.deliveryTerm)) approvals.push({ who: 'BD Operations and Beth Barrett', what: `${DELIVERY[q.deliveryTerm].short} delivery term, outside the standard terms (required by ${q.deliveryDoc || 'the customer document named in the review email'})` });
  const isNet = /^Net \d+/.test(q.paymentTerms || '');
  const days = paymentDays(q.paymentTerms);
  if (isNet) {
    approvals.push({ who: 'Finance', what: `Net terms (${q.paymentTerms})`, field: 'paymentApprover', have: q.paymentApprover });
    if (!String(q.paymentApprover || '').trim()) blockers.push({ field: 'paymentApprover', text: `${q.paymentTerms}: prepayment is the default. Net terms go on the ${doc} only when Finance has approved them: name the person in Finance who did, or change to prepayment` });
  }
  if (isNet && days > 45) {
    if (q.costOfMoneyBy && !calc.costOfMoneyRateSet) blockers.push({ field: 'costOfMoneyRate', text: `Cost of money rate ${q.costOfMoneyBy} gave` });
    else if (!q.costOfMoneyBy) info.push(`No cost of money charge on ${q.paymentTerms}: it applies only when Troy Spier or Mike Cohen direct it (Policy v2 section 10).`);
    else approvals.push({ who: q.costOfMoneyBy, what: `Cost of money charge of ${money(calc.costOfMoney)} at ${(calc.rates.costOfMoneyRate * 100).toFixed(2)}% a year`, have: q.costOfMoneyBy });
  }
  const feeSet = calc.anyFee;
  if (feeSet && !q.feeSetBy) blockers.push({ field: 'feeSetBy', text: `Who set the fee (${FEE_SETTERS.slice(0, 3).join(', ')}, or Troy Spier if delegated)?` });
  if (feeSet) approvals.push({ who: q.feeSetBy || FEE_SETTERS.slice(0, 3).join(', '), what: `Fee set on this ${doc}, other than the standard fee (inside the unit price, never shown)`, have: q.feeSetBy });
  const held = (l) => (l.earlierDate ? `, an earlier price they hold from ${l.earlierDate}` : '');
  for (const l of calc.lines) if (l.special !== null) approvals.push({ who: `${DISCOUNT_APPROVER}, through BD Operations`, what: `Special price ${money(l.special)} for ${l.part}${held(l)} (today's unit price ${money(l.start)})`, have: l.approver });
  // Asked for, not approved yet (Policy v2 section 2): BD Operations takes it to Mike Cohen. The review copy carries the
  // asked price marked PENDING APPROVAL; it reaches the customer only after the Approved press (Sean, 8 Dec 2026).
  for (const l of calc.lines) if (l.requested !== null) approvals.push({ who: `${DISCOUNT_APPROVER}, through BD Operations`, what: `Special price ${money(l.requested)} asked for ${l.part}${held(l)} (today's unit price ${money(l.start)}). The review copy of the ${doc} shows it, marked pending approval` });
  const tx = q.tax || {};
  { const df = [...new Set([...(q.dutyFreeClauses || []), ...dutyFreeClauses(q.flowdowns)])];
    if (df.length && q.dealType !== 'commercial') info.push(`Their request names a duty-free entry clause (${df.join(', ')}). We no longer use duty-free entry, and the clause changes nothing: the customer is not the importer and the unit price stays the same (Policy v2 section 4). It is left off the ${doc}, which never mentions duties, tariffs or fees.`); }
  if (tx.status === 'calculated' && tx.azSingleItem) info.push(`Arizona single item rule applied: ${tx.azSingleItem.city} city tax of ${(tx.azSingleItem.cityRate * 100).toFixed(2)}% on the first ${money(tx.azSingleItem.over)} of each item and ${(tx.azSingleItem.overRate * 100).toFixed(2)}% on the rest (Arizona DOR remote seller rate table).`);
  if (tx.status === 'calculated' && tx.tnSingleArticle) info.push(`Tennessee single article rule applied: local tax only on the first ${money(tx.tnSingleArticle.localLimit)} of each item, plus the state's 2.75% single article tax on the part of each item between $1,600 and $3,200.`);
  if (tx.status === 'calculated' && Array.isArray(tx.akCaps) && tx.akCaps.some((l) => l.item != null || l.txn != null)) info.push(`Alaska tax caps applied (ARSSTC rate sheet): ${tx.akCaps.map((l) => `${l.name} ${(l.rate * 100).toFixed(2)}%${l.item != null ? ` on the first ${money(l.item)} of each item` : ''}${l.txn != null ? `${l.item != null ? ' and' : ''} on the first ${money(l.txn)} of the sale` : ''}`).join('; ')}.`);
  if (tx.status === 'calculated' && calc.taxRange) blockers.push({ field: 'tax', text: `Alaska tax caps: the tax is between ${money(calc.taxRange.low)} and ${money(calc.taxRange.high)} depending on how shipping is spread over the items. Enter the amount the town confirms` });
  if (tx.status === 'calculated' && tx.shippingNeed) blockers.push({ field: 'shipTax', text: `Is shipping taxed in ${stateName(q.shipTo.state)}? ${tx.shippingNeed[0].toUpperCase()}${tx.shippingNeed.slice(1)} (${tx.shippingCite})` });
  if (tx.status === 'calculated' && !tx.noTax && tx.shippingCite && !tx.shippingNeed) info.push(`Shipping and sales tax in ${stateName(q.shipTo.state)}: ${tx.shippingRule} Rule: ${tx.shippingCite}. Troy Spier confirms whether shipping is taxable in that state (Policy v2 section 5).`);
  if (tx.status === 'calculated') info.push(`Sales tax ${money(calc.taxConfirmed)}: ${(tx.rate * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}% for ${tx.jurisdiction || 'the ship-to address'} (${tx.source}), on ${money(calc.taxBase)} of taxable charges.`);
  else if (tx.status === 'exempt') info.push(`No sales tax line: ${q.customer || 'the customer'} sent its exemption certificate${tx.note ? ' (' + tx.note + ')' : ''}. File it in folder 03 and send a copy to Elizabeth Gomez and Troy Spier (Policy v2 section 6).`);
  else if (tx.status === 'not-collected') info.push(`No sales tax line: ${tx.note || 'Advanced Navigation Corp. does not collect sales tax in the ship-to state'}.`);
  else if (tx.status === 'unresolved' && q.shipTo && q.shipTo.state) blockers.push({ field: 'tax', text: tx.pending ? 'Sales tax: still looking up the rate' : `Sales tax rate not found${tx.note ? ' (' + tx.note + ')' : ''}: ask Finance for the rate for the ship-to ZIP code and enter it (Policy v2 section 6)` });
  if (!est && (Number(q.rates && q.rates.validityDays) || 30) > 30) approvals.push({ who: 'Leadership, through BD Operations', what: `Price validity of ${q.rates.validityDays} days (longer than the standard 30). The price must allow for the cost of holding it that long, and the method is still pending from Leadership (Policy v2 section 7)` });
  if (!est && q.terms === 'agreed' && !q.agreedTerms) blockers.push({ field: 'agreedTerms', text: 'Name, revision and date of the agreed terms (Leah Hess confirms)' });
  if (!est && q.terms === 'customer') {
    // Template Option 3 placeholder "[customer terms, revision and date]": filled from their document, never made up.
    if (!String(q.customerTermsDoc || '').trim()) blockers.push({ field: 'customerTermsDoc', text: 'Their terms: name, revision and date, as written on their document' });
    const ex = (q.exceptions || []).filter((e) => e.clause || e.change || e.reason);
    if (ex.some((e) => !e.clause || !e.change || !e.reason)) blockers.push({ field: 'exceptions', text: 'Each exception needs the clause, the change we ask for and why (or remove it)' });
    info.push(ex.length ? `Quoted under ${q.customerTermsDoc || "the customer's terms"} with ${ex.length} numbered exception${ex.length > 1 ? 's' : ''}.` : `Quoted under ${q.customerTermsDoc || "the customer's terms"} without exceptions so far. Add any exceptions the terms check raises and the quote updates.`);
    if (ex.some((e) => e.legal)) approvals.push({ who: 'US counsel (Chris Lockwood), through BD Operations', what: 'Exceptions with legal effect' });
  }
  const termsCheck = est ? [] : needsTermsCheck(q);
  if (termsCheck.length) approvals.push({ who: 'Leah Hess and Alli Martin, through BD Operations', what: `Terms check before the quote goes out (${termsCheck.join('; ')}). Their result goes in folder 05` });
  if (est && (q0.terms === 'customer' || String(q0.customerTermsDoc || '').trim())) info.push('An estimate does not accept or answer customer terms. The review email asks Leah Hess and Alli Martin to start the terms check before the customer asks for a quotation.');
  { const pk = quotePacking(calc.lines.filter((l) => l.entry), q.boxesManual); if (pk.manual) info.push(`Boxes set by hand: ${boxesText(pk.boxes)} (the packaging guide gives ${pk.auto.unknown.length ? 'no answer for ' + pk.auto.unknown.join(', ') : boxesText(pk.auto.boxes)}). The shipping charge uses the boxes set by hand.`); if (pk.manual && !pk.boxes.length && calc.lines.some((l) => l.entry)) blockers.push({ field: 'lines', text: 'Add at least one box, or go back to the packaging guide\'s boxes' }); if (pk.assumed.length) questions.push({ field: 'lines', text: `Shipping boxes for ${pk.assumed.map((x) => x.part).join(', ')}: the shipping guide does not list ${pk.assumed.length > 1 ? 'them' : 'it'}, so ${pk.assumed.length > 1 ? 'they are' : 'it is'} boxed like ${[...new Set(pk.assumed.map((x) => x.packedAs.toLowerCase()))].join(', ')}. Check the boxes on the Products step; the shipping charge depends on them.` }); }
  if (q.prototype && !q.prototypeProduct) blockers.push({ field: 'prototypeProduct', text: 'Which product is the prototype?' });
  if (q.prototype || calc.lines.some((l) => l.family === 'prototype')) approvals.push({ who: 'Australia (the approved price for the run)', what: 'Prototype unit price. If it is not in the price calculator, ask usasales@adnav.us for it before quoting' });
  if (['calculated', 'not-collected', 'confirmed'].includes(tx.status) && !(calc.taxConfirmed > 0) && calc.lines.length) info.push('No sales tax on this ' + doc + ' (0%). Calculator v12 has no way to mark that, so its "Ready for BD Operations review?" line still asks for a sales tax rate; the Desk\'s own checks are complete.');
  for (const l of calc.lines) if (l.note) questions.push({ field: `line-${l.index}`, text: `${l.part}: ${l.note} (Calculator v12 Price List note)` });

  const fullReasons = isFullPath(q, calc);
  const path = fullReasons.length ? 'full' : 'quick';
  if (path === 'full') blockers.unshift({ field: q.nonCatalog ? 'nonCatalog' : 'lines', text: `Not a quick-turn ${doc} (${fullReasons.join('; ')}). These are not built in the Quote Desk: send the customer's request to ${REVIEW_TO} today, and BD Operations runs it with you (Policy v2 section 16).` });
  // One approval gate on the site: BD Operations (usasales@adnav.us) approves every
  // quotation and estimate in writing, with a Gate 4 sign-off inside it. What BD
  // Operations must check or get signed off is listed for them in the review email
  // and the 07 record, not as separate gates.
  approvals.unshift({ who: GATE4_QUICK.join(', ').replace(/, ([^,]*)$/, ' or $1'), what: 'Gate 4 sign-off (quick-turn: Gates 1 to 3 waived)' });
  if (calc.over1M) approvals.push({ who: 'US President', what: 'Gate 4 approval for a bid above about US$1 million' });
  const checks = approvals.splice(0);
  approvals.push({ who: `BD Operations (${REVIEW_TO})`, what: `BD Operations approval in writing before the ${est ? 'estimate' : 'quotation'} goes to the customer`, always: true });
  if (!est && q.terms && q.terms !== 'standard') info.unshift(`Not our standard terms (${q.terms === 'agreed' ? 'terms already agreed' : "the customer's own terms"}): BD Operations must review and approve this quote before it goes to the customer, without exception.`);

  const overrides = [];
  if (q.dealType === 'commercial' && hard('defense').length && String(q0.commercialReason || '').trim()) overrides.push(`Quoted as COMMERCIAL although the request has defense contract wording (${labels(hard('defense'))}). Reason given: ${q0.commercialReason.trim()}. BD Operations confirms in the review.`);
  if (!est && q.terms === 'standard' && hard('terms').length && String(q0.standardTermsReason || '').trim()) overrides.push(`Quoted on OUR STANDARD TERMS although the request refers to their own terms (${labels(hard('terms'))}). Reason given: ${q0.standardTermsReason.trim()}. BD Operations confirms in the review.`);
  if (termsCheck.length) overrides.unshift(`TERMS CHECK NEEDED (${termsCheck.join('; ')}). Leah Hess and Alli Martin check the customer's documents before the quote goes out.`);
  if (!est && q.terms && q.terms !== 'standard') overrides.unshift(`NOT OUR STANDARD TERMS (${q.terms === 'agreed' ? 'terms already agreed: ' + (q.agreedTerms || 'named in the quote') : "the customer's own terms"}). This quote must be reviewed and approved by BD Operations before it goes to the customer, without exception.`);
  if (q.deliveryTerm && isDestinationTerm(q.deliveryTerm)) overrides.push(`${DELIVERY[q.deliveryTerm].short} DELIVERY, outside the standard terms. Required by: ${q.deliveryDoc || 'not named'}. The freight figure is Beth Barrett's and includes transit insurance; BD Operations and Beth Barrett review the term.`);
  return { calc, blockers, questions, approvals, checks, info, path, fullReasons, termsCheck, evidence: evd, overrides, ready: blockers.length === 0 };
}

// Stable fingerprint of everything that changes the quote content.
// Approvals carry the hash they were given against, so any later edit voids them.
const HASH_SKIP = new Set(['approvals', 'finalized', 'id', 'createdAt', 'notes', 'updatedAt', 'step', 'issuedAt', 'issuedHash', 'filed', 'submittedHash', 'importNotes', 'filing', 'taxExemptAsked', 'visited', 'done', 'answered', 'fromEmailAnswers', 'missionTag', 'termsAskedAt', 'evidence', 'deliveryTermSource', 'paymentTermsSource']);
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
// ---- Approvals asked for in the review email (Sean, 8 Dec 2026)
// One email asks BD Operations for its approval and, through it, Mike Cohen for a special price and Finance for net
// terms. The review copy carries what was asked, marked PENDING APPROVAL (internal only). When the approval comes
// back, one "Approved" press makes it final: the asked prices become approved special prices (or the price the approver
// gave), the net terms get their Finance approver, and BD Operations' approval is recorded on the final version.
const lineHasPending = (l) => String(l.part || '').trim() !== '' && l.approver === REQUEST_APPROVAL && String(l.specialPrice ?? '').trim() !== '' && !isNaN(Number(l.specialPrice));
const termsPending = (q) => /^Net \d+/.test(q.paymentTerms || '') && isPendingName(q.paymentApprover);
export function hasPending(q) { return (q.lines || []).some(lineHasPending) || termsPending(q); }
export function pendingItems(q) {
  const out = [];
  const calc = calculate(effectiveQuote(q));
  for (const l of calc.lines) if (l.requested !== null) out.push({ kind: 'price', index: l.index, part: l.part, price: l.requested, start: l.start });
  if (termsPending(q)) out.push({ kind: 'terms', terms: q.paymentTerms });
  return out;
}
/**
 * The Approved press. prices: { [line index]: price the approver gave } (missing = as asked; empty, or not below
 * today's price = declined, so today's price stands). Returns a new quote with the approval recorded on the final
 * version and q.finalized = { from, to }: the review copy's hash and the final one's, so the filing and the review
 * sent for the review copy carry over (it is the same request, not a new version).
 */
export function approvePending(q, { by, date, prices = {}, financeBy = FINANCE_APPROVERS[0] } = {}) {
  const from = contentHash(q);
  const n = JSON.parse(JSON.stringify(q));
  const calc = calculate(effectiveQuote(q));
  const filled = (n.lines || []).filter((l) => String(l.part || '').trim() !== '');
  const items = [];
  for (const cl of calc.lines) {
    if (cl.requested === null) continue;
    const l = filled[cl.index];
    const given = Object.prototype.hasOwnProperty.call(prices, cl.index) ? prices[cl.index] : cl.requested;
    const p = given === '' || given === null || isNaN(Number(given)) ? null : Math.round(Number(given) * 100) / 100;
    if (p === null || (cl.start !== null && p >= cl.start)) { l.specialPrice = ''; l.approver = ''; items.push({ part: cl.part, asked: cl.requested, result: 'declined' }); }
    else { l.specialPrice = p; l.approver = 'Mike Cohen'; items.push({ part: cl.part, asked: cl.requested, result: p }); }
  }
  if (termsPending(q)) { n.paymentApprover = financeBy; items.push({ terms: q.paymentTerms, result: financeBy }); }
  const to = contentHash(n);
  n.finalized = { from, to, date, items };
  n.approvals = [...(q.approvals || []).filter((a) => a.key !== 'bdops'), { key: 'bdops', by, date, hash: to }];
  return n;
}
export function approvalStatus(q) {
  const h = contentHash(q);
  return (q.approvals || []).map((a) => ({ ...a, valid: a.hash === h }));
}
