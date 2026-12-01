// Email drafts as .eml files. "X-Unsent: 1" makes Outlook open them as a new,
// editable message with the attachments already in place, ready to send.
import { money, longDate, pct } from './pricing.js';
import { addressLines, destination, quoteRef } from './model.js';
import { paymentText, deliveryHeader } from './docx.js';
import { CONFLICTS, REVIEW_TO } from './rules.js';
import { evidenceText } from './evidence.js';

const CRLF = '\r\n';
function b64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}
// A name ending in a period ("Acme Inc.") followed by the sentence's own period.
const tidy = (s) => s.replace(/([A-Za-z])\.\.(?!\.)/g, '$1.');
function wrap76(s) { return s.replace(/.{1,76}/g, (m) => m + CRLF); }
function encWord(s) { // RFC 2047 for non-ASCII subjects and names
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(new TextEncoder().encode(s))}?=`;
}
function qp(s) { // quoted-printable body, UTF-8
  const bytes = new TextEncoder().encode(s.replace(/\r?\n/g, '\n'));
  let out = '', line = '';
  const push = (t) => { if (line.length + t.length > 75) { out += line + '=' + CRLF; line = ''; } line += t; };
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 10) { out += line + CRLF; line = ''; continue; }
    if ((b >= 33 && b <= 126 && b !== 61) || (b === 32 && bytes[i + 1] !== 10 && i + 1 < bytes.length)) push(String.fromCharCode(b));
    else push('=' + b.toString(16).toUpperCase().padStart(2, '0'));
  }
  return out + line;
}

/** attachments: [{name, mime, bytes}] */
/** "Contact: …", plus the ship-to contact when a different person receives the goods. */
function contactsText(q) {
  const one = (c) => [c.name, c.title, c.email, c.phone].filter(Boolean).join(', ');
  const sc = q.shipContact || {};
  const other = q.contactSame === false && sc.name && sc.name.trim() !== String(q.contact.name || '').trim();
  return other ? `Bill-to contact: ${one(q.contact) || 'not stated'}. Ship-to contact: ${one(sc)}.` : `Contact: ${one(q.contact) || 'not stated'}.`;
}

export function buildEml({ to = '', cc = '', subject, text, html, attachments = [] }) {
  const boundary = '----=_QD_' + Math.random().toString(36).slice(2);
  const alt = '----=_QDA_' + Math.random().toString(36).slice(2);
  const h = [];
  h.push('MIME-Version: 1.0');
  h.push('X-Unsent: 1');
  if (to) h.push(`To: ${to}`);
  if (cc) h.push(`Cc: ${cc}`);
  h.push(`Subject: ${encWord(subject)}`);
  h.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  let body = h.join(CRLF) + CRLF + CRLF;
  body += `--${boundary}${CRLF}Content-Type: multipart/alternative; boundary="${alt}"${CRLF}${CRLF}`;
  body += `--${alt}${CRLF}Content-Type: text/plain; charset="utf-8"${CRLF}Content-Transfer-Encoding: quoted-printable${CRLF}${CRLF}${qp(text)}${CRLF}`;
  if (html) body += `--${alt}${CRLF}Content-Type: text/html; charset="utf-8"${CRLF}Content-Transfer-Encoding: quoted-printable${CRLF}${CRLF}${qp(html)}${CRLF}`;
  body += `--${alt}--${CRLF}`;
  for (const a of attachments) {
    const fn = a.name.replace(/"/g, '');
    body += `--${boundary}${CRLF}Content-Type: ${a.mime}; name="${encWord(fn)}"${CRLF}Content-Transfer-Encoding: base64${CRLF}Content-Disposition: attachment; filename="${encWord(fn)}"${CRLF}${CRLF}`;
    body += wrap76(b64(a.bytes));
  }
  body += `--${boundary}--${CRLF}`;
  return new TextEncoder().encode(body);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function linesTable(calc) {
  const rows = calc.lines.map((l) => `<tr><td>${esc(l.part)}</td><td>${esc(l.desc)}</td><td style="text-align:right">${l.qty}</td><td style="text-align:right">${money(l.unit)}</td><td style="text-align:right">${money(l.ext)}</td></tr>`).join('');
  return `<table cellpadding="4" style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt" border="1"><tr style="background:#183b50;color:#fff"><th>Part</th><th>Description</th><th>Qty</th><th>Unit</th><th>Extended</th></tr>${rows}</table>`;
}
function linesText(calc) {
  return calc.lines.map((l) => `  ${l.part} x ${l.qty} @ ${money(l.unit)} = ${money(l.ext)}${l.desc ? ' (' + l.desc + ')' : ''}`).join('\n');
}
// Leadership's ZIP table, when the quote's rate differs from it.
function zipTableEmail(t) {
  const z = t.zipTable; if (!z || Math.abs(z.rate - t.rate) < 0.00005) return '';
  return `; leadership's ZIP tax table (${z.label}) has ${pct(z.rate, 3)} for ZIP ${z.zip}, and the state's own rate is used${z.why ? ': ' + z.why : ''}`;
}
export function taxStatusText(q, calc) {
  switch (q.tax.status) {
    case 'confirmed': return `Entered by hand: ${money(calc.taxConfirmed)}${q.tax.source ? ' (' + q.tax.source + ')' : ''}, shown as its own line.`;
    case 'calculated': return `${money(calc.taxConfirmed)}, shown as its own line: ${pct(q.tax.rate, 3)} for ${q.tax.jurisdiction || 'the ship-to address'} (${q.tax.source}${q.tax.precision === 'zip' ? ', ZIP-level rate' : ''}${zipTableEmail(q.tax)}) on ${money(calc.taxBase)} of taxable charges (equipment${q.tax.dutiesTaxable === false ? '' : ', duties'}${q.tax.shippingTaxable ? (q.tax.shippingTaxedAmount < (q.shipping && q.shipping.amount) ? `, ${money(q.tax.shippingTaxedAmount)} of shipping` : ', shipping') : ''}). ${q.tax.shippingRule || ''}${q.tax.shippingCite ? ` Rule: ${q.tax.shippingCite}.` : ''}`;
    case 'exempt': return `Exempt${q.tax.note ? ': ' + q.tax.note : ''}. No tax line; the quote uses the standard tax wording. The exemption certificate must be on file in the customer's SharePoint folder before shipment.`;
    case 'excluded': return 'Left off the quote by choice: no tax line; the quote uses the standard tax wording (prices exclude any applicable sales or use tax; tax added at invoice where it applies).';
    case 'not-collected': return `Not collected: ${q.tax.note || 'Advanced Navigation Corp. is not registered to collect in the ship-to state'}. The quote uses the standard tax wording.`;
    default: {
      const est = q.tax.rate ? ` Only the state rate is known (${pct(q.tax.rate, 3)}); local taxes could not be looked up, so no amount is shown.` : '';
      return `Not worked out${q.tax.note ? ' (' + q.tax.note + ')' : ''}. The quote uses the standard tax wording ("Prices exclude any applicable state or local sales or use tax...") and has no tax line.${est}`;
    }
  }
}
export function shippingStatusText(q, calc) {
  if (q.deliveryTerm === 'FCA') return 'FCA Huntsville: the customer arranges freight, so there is no shipping line.';
  if (q.shipping.status === 'confirmed') return `${money(calc.shippingQuoted)} ${q.deliveryTerm}, ${q.shipping.source || 'freight figure'}${q.deliveryTerm === 'DAP' && q.shipping.declaredValue ? ', including declared value cover' : ''}.${q.shipping.detail ? ' ' + q.shipping.detail : ''}`;
  if (q.shipping.status === 'estimate') return `Estimate only: ${money(Number(q.shipping.amount))} (${q.shipping.source}). Not yet confirmed.`;
  return 'Outstanding: no freight figure yet.';
}

function dealWording(ev) {
  const d = (ev.evidence || []).filter((e) => e.kind === 'defense');
  if (!d.length) return 'No defense contract wording or defense customer found in the request documents.';
  const hard = d.filter((e) => e.hard); const soft = d.filter((e) => !e.hard);
  return [hard.length ? `Defense contract wording in the request: ${hard.slice(0, 6).map(evidenceText).join('; ')}.` : 'No defense contract wording in the request.', soft.length ? `Defense hints: ${soft.slice(0, 4).map(evidenceText).join('; ')}.` : ''].filter(Boolean).join(' ');
}
export function reviewEmail(q, ev, ctx) {
  const c = ev.calc;
  const subject = `Quote review: ${q.customer} | ${q.request || quoteRef(q)} | ${q.sfQuote || quoteRef(q) + ' (no Salesforce quote yet)'} | ${money(c.total)}`;
  const unusual = [];
  if (c.specialApplied) unusual.push('Special price on ' + c.lines.filter((l) => l.special !== null).map((l) => `${l.part} (${money(l.special)}, approved by ${l.approver || 'not named'})`).join(', '));
  if (c.anyFee) unusual.push(`Fee applied (set by ${q.feeSetBy || 'not named'})`);
  if (c.paymentDays > 45) unusual.push(`Payment terms ${q.paymentTerms} (approved by ${q.paymentApprover || 'not named'})`);
  if (q.paymentTerms === 'Prepay') unusual.push('Prepayment before shipment');
  if (q.prototype) unusual.push(`Prototype units: ${q.prototypeProduct}`);
  if (q.responseDue) unusual.push(`Customer needs the answer by ${longDate(q.responseDue)}`);
  if (q.dutyFree) unusual.push('Duty-free entry under DFARS 252.225-7013 applied');
  if (c.over1M) unusual.push('Over US$1 million: needs Gate 4 approval from the US President');
  if (q.source === 'salesforce') {
    const diffs = c.lines.filter((l) => l.sfUnit !== null && l.unit !== null && Math.abs(l.sfUnit - l.unit) > 0.005);
    if (diffs.length) unusual.push('Salesforce prices differ from the policy price and must be corrected by hand in Salesforce: ' + diffs.map((l) => `${l.part} Salesforce ${money(l.sfUnit)}, quote ${money(l.unit)}`).join('; '));
    if (q.sfShipping && q.sfShipping.length) unusual.push(`The Salesforce shipping line (${q.sfShipping.map((s) => money(s.sfTotal)).join(', ')}) was priced from Australia and is not used`);
  }
  const outstanding = [...ev.blockers.map((b) => b.text), ...ev.questions.filter((x) => !x.soft).map((x) => x.text)];
  const approvals = (ev.checks || []).map((a) => `${a.what}: ${a.who}${a.have ? ' (named: ' + a.have + ')' : ''}`);
  const path = ev.path === 'quick'
    ? `Quick-turn. Gates 1 to 3 are waived because this is a catalog commercial product priced from the price calculator on ${q.terms === 'agreed' ? 'terms already agreed with the customer' : 'our standard terms'}, with no development, services, data deliverable or new certification. Gate 4 sign-off still applies.`
    : `Full bid path, because of: ${ev.fullReasons.join('; ')}.`;
  const docs = (ctx.customerDocs || []).map((d) => d.name);
  const folder = ctx.sharepointPath;
  let text = [
    'Hello BD Operations,',
    '',
    `Please review the attached quote for ${q.customer}. The draft quote and the price calculator are attached.`,
    '',
    ...((ev.overrides || []).length ? ['PLEASE CONFIRM FIRST:', ...ev.overrides.map((o) => '  - ' + o), ''] : []),
    `Deal type: ${q.dealType === 'commercial' ? 'Commercial' : 'Defense'}, chosen by ${(q.accountManager && q.accountManager.name) || 'the salesperson'}. ${dealWording(ev)}`,
    '',
    `1. ${q.dealType === 'commercial' ? 'Commercial' : q.dealType === 'defense' ? 'Defense' : ''} customer: ${q.customer}${q.division && q.division !== q.customer ? ', ' + q.division : ''}. ${contactsText(q)} ${q.sfQuote ? 'Salesforce quote ' + q.sfQuote + '.' : `No Salesforce quote yet (policy asks for one on every offer); the quote goes out as ${quoteRef(q)} until one is created.`}`,
    `2. Request: ${q.request || 'not stated'}${q.customerRef ? ' (customer reference ' + q.customerRef + ')' : ''}. Answer needed by: ${q.responseDue ? longDate(q.responseDue) : 'not stated'}.`,
    `3. Customer documents: ${[docs.length ? docs.join(', ') + ' (in folder 03)' : 'none attached', q.terms === 'customer' ? `their terms: ${q.customerTermsDoc || 'named in the request'} (please run the terms check, Leah Hess and Alli Martin: ${(q.exceptions || []).filter((e) => e.clause).length ? `${(q.exceptions || []).filter((e) => e.clause).length} exception(s) already in the quote` : 'quoted without exceptions so far'})` : q.terms === 'agreed' ? `agreed terms: ${q.agreedTerms}` : 'no customer terms', q.flowdowns ? `flowdowns: ${q.flowdowns.replace(/\.$/, '')}` : 'no flowdowns'].join('; ')}.`,
    `4. Items:\n${linesText(c)}\n  Ship to: ${addressLines(q.shipTo).join(', ')}. Delivery: ${deliveryHeader(q)}. Payment: ${paymentText(q.paymentTerms)}.`,
    `5. Files: draft quote and price calculator attached. SharePoint folder: ${folder}`,
    `6. Earlier or negotiated price: ${q.earlierPrice ? 'yes, dated ' + longDate(q.earlierPriceDate) : 'none'}.`,
    `7. Anything unusual: ${unusual.length ? unusual.join('. ') + '.' : 'nothing unusual'}`,
    '',
    'Pricing',
    `  Equipment subtotal: ${money(c.subtotal)}`,
    q.dutyFree ? '  Duties and tariffs: not charged (DFARS 252.225-7013)' : `  Duties and tariffs (${pct(c.dutyRate)}): ${money(c.duties)}`,
    `  Sales or use tax: ${taxStatusText(q, c)}`,
    `  Shipping: ${shippingStatusText(q, c)}`,
    c.costOfMoney > 0 ? `  Cost of money: ${money(c.costOfMoney)}` : null,
    `  Total: ${money(c.total)}`,
    '',
    `Gate path: ${path}`,
    '',
    'Please approve this quote by replying to this email. Within BD Operations, please also get or confirm:',
    ...approvals.map((a) => '  - ' + a),
    '',
    outstanding.length ? 'Still outstanding:\n' + outstanding.map((o) => '  - ' + o).join('\n') : 'Nothing outstanding: every calculator check passes.',
    '',
    ev.info.length ? 'Notes:\n' + ev.info.map((i) => '  - ' + i).join('\n') : null,
    '',
    `Prepared by ${q.preparedBy || (q.accountManager && q.accountManager.name) || ''} with the US Quote Desk. Package ${ctx.version}.`,
  ].filter((x) => x !== null).join('\n');
  text = tidy(text);
  return { to: REVIEW_TO, subject, text, html: textToHtml(text, c) };
}

function textToHtml(text, calc) {
  const parts = text.split('\n').map((l) => esc(l)).join('<br>');
  return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${parts}<br><br>${linesTable(calc)}</div>`;
}

export function customerEmail(q, ev, ctx) {
  const subject = `Quotation ${quoteRef(q)}${q.customerRef && q.customerRef !== quoteRef(q) ? ' (' + q.customerRef + ')' : ''} from Advanced Navigation Corp.`;
  const am = q.accountManager || {};
  const text = [
    `Dear ${q.contact.name ? q.contact.name.split(' ')[0] : 'Customer'},`,
    '',
    `Thank you for your request${q.customerRef ? ' ' + q.customerRef : ''}. Please find attached our quotation ${quoteRef(q)}, valid until ${longDate(ev.calc.validUntil)}.`,
    '',
    "Please note that this quotation is issued by Advanced Navigation Corp., our United States company in Huntsville, Alabama. Purchase orders should be addressed to Advanced Navigation Corp., 301 James Record Road SW, Suite 250, Huntsville, Alabama 35824. Our banking details are in Attachment A, also attached separately.",
    '',
    'Please let me know if you have any questions.',
    '',
    'Kind regards,',
    [am.name, am.title, 'Advanced Navigation Corp.', am.email, am.phone].filter(Boolean).join('\n'),
  ].join('\n');
  return { to: q.contact.email || '', subject, text: tidy(text) };
}

/** Filing Guide step 5: the terms check request, sent before the quote is finished. */
export function termsCheckEmail(q, ctx = {}) {
  const docs = (ctx.customerDocs || []).map((d) => d.name);
  const lines = (q.lines || []).filter((l) => l.part).map((l) => `  ${l.part} x ${l.qty}`).join('\n');
  const am = q.accountManager || {};
  const text = tidy([
    'Hello BD Operations,',
    '',
    `Please run a terms check (Leah Hess and Alli Martin) on ${q.customer}'s terms before this quote goes out: ${q.customerTermsDoc || 'their terms, attached'}.`,
    '',
    `1. ${q.dealType === 'commercial' ? 'Commercial' : q.dealType === 'defense' ? 'Defense' : ''} customer: ${q.customer}${q.division && q.division !== q.customer ? ', ' + q.division : ''}. ${contactsText(q)}${q.sfQuote ? ' Salesforce quote ' + q.sfQuote + '.' : ''}`,
    `2. Request: ${q.request || quoteRef(q)}${q.customerRef ? ' (their reference ' + q.customerRef + ')' : ''}. Answer needed by: ${q.responseDue ? longDate(q.responseDue) : 'not stated'}.`,
    `3. Their documents: ${docs.length ? docs.join(', ') + ' (attached, and in folder 03)' : 'attached'}.${q.flowdowns ? ' Flowdowns: ' + q.flowdowns.replace(/\.$/, '') + '.' : ''}`,
    `4. Items:\n${lines || '  (to follow)'}\n  Ship to: ${addressLines(q.shipTo).join(', ') || 'not stated'}. Delivery: ${deliveryHeader(q)}. Payment: ${paymentText(q.paymentTerms)}.`,
    `5. SharePoint request folder: ${ctx.sharepointPath || ''}`,
    '',
    'Please reply with either "no exceptions" or the exceptions to take, each with the clause, the change we ask for and the reason. Your result goes in 05 Compliance Matrix and Exceptions.',
    '',
    'Thank you,',
    [am.name, am.title, am.email, am.phone].filter(Boolean).join('\n'),
  ].join('\n'));
  return { to: REVIEW_TO, subject: `Terms check: ${q.customer} | ${q.customerTermsDoc || 'customer terms'} | ${quoteRef(q)}`, text };
}

export function conflictNotes(q, ev) {
  return CONFLICTS.filter((x) => (x.id === 'fee-base' && ev.calc.anyFee) || (x.id === 'earlier-price' && q.earlierPrice) || (x.id === 'accessory-volume' && ev.calc.lines.some((l) => ['BOR-VIB-PLATE-1', 'SUBSEA-ANT-2'].includes(l.part))) || (x.id === 'chimera-air' && ev.calc.lines.some((l) => /^CHIMERA-AIR/.test(l.part))));
}
