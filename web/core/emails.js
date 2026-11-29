// Email drafts as .eml files. "X-Unsent: 1" makes Outlook open them as a new,
// editable message with the attachments already in place, ready to send.
import { money, longDate, pct } from './pricing.js';
import { addressLines, destination } from './model.js';
import { paymentText, deliveryHeader } from './docx.js';
import { CONFLICTS } from './rules.js';

const CRLF = '\r\n';
function b64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}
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
export function taxStatusText(q, calc) {
  switch (q.tax.status) {
    case 'confirmed': return `Confirmed: ${money(calc.taxConfirmed)}${q.tax.source ? ' (' + q.tax.source + ')' : ''}, shown as its own line.`;
    case 'exempt': return `Exempt${q.tax.note ? ': ' + q.tax.note : ''}. The quote uses the standard tax wording. The exemption certificate must be on file before shipment.`;
    case 'not-collected': return `Not collected: ${q.tax.note || 'Advanced Navigation Corp. is not registered to collect in the ship-to state'}. The quote uses the standard tax wording.`;
    default: {
      const est = q.tax.rate ? ` Estimated rate for ZIP ${q.shipTo.zip}: ${pct(q.tax.rate, 2)} (${q.tax.source || 'rate table'}), which is about ${money(calc.subtotal * q.tax.rate)} on the equipment. This is an estimate only and is not on the quote.` : '';
      return `Not confirmed. The quote uses the standard tax wording ("Prices exclude any applicable state or local sales or use tax...") and has no tax line. Troy, please approve that wording or give the amount.${est}`;
    }
  }
}
export function shippingStatusText(q, calc) {
  if (q.deliveryTerm === 'FCA') return 'FCA Huntsville: the customer arranges freight, so there is no shipping line.';
  if (q.shipping.status === 'confirmed') return `${money(calc.shippingQuoted)} ${q.deliveryTerm}, ${q.shipping.source || 'freight figure'}${q.deliveryTerm === 'DAP' ? ', including transit insurance' : ''}.`;
  if (q.shipping.status === 'estimate') return `Estimate only: ${money(Number(q.shipping.amount))} (${q.shipping.source}). Not yet confirmed.`;
  return 'Outstanding: no freight figure yet.';
}

export function reviewEmail(q, ev, ctx) {
  const c = ev.calc;
  const subject = `Quote review: ${q.customer} | ${q.request || q.sfQuote} | ${q.sfQuote} | ${money(c.total)}`;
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
  const approvals = ev.approvals.map((a) => `${a.what}: ${a.who}${a.have ? ' (named: ' + a.have + ')' : ''}`);
  const path = ev.path === 'quick'
    ? `Quick-turn. Gates 1 to 3 are waived because this is a catalog commercial product priced from the price calculator on ${q.terms === 'agreed' ? 'terms already agreed with the customer' : 'our standard terms'}, with no development, services, data deliverable or new certification. Gate 4 sign-off still applies.`
    : `Full bid path, because of: ${ev.fullReasons.join('; ')}.`;
  const docs = (ctx.customerDocs || []).map((d) => d.name);
  const folder = ctx.sharepointPath;
  const text = [
    'Hello BD Operations,',
    '',
    `Please review the attached quote for ${q.customer}. The draft quote and the price calculator are attached.`,
    '',
    `1. Customer: ${q.customer}${q.division && q.division !== q.customer ? ', ' + q.division : ''}. Contact: ${[q.contact.name, q.contact.title, q.contact.email, q.contact.phone].filter(Boolean).join(', ') || 'not stated'}. Salesforce quote ${q.sfQuote || '(none yet)'}.`,
    `2. Request: ${q.request || 'not stated'}${q.customerRef ? ' (customer reference ' + q.customerRef + ')' : ''}. Answer needed by: ${q.responseDue ? longDate(q.responseDue) : 'not stated'}.`,
    `3. Customer documents: ${docs.length ? docs.join(', ') + ' (in folder 03)' : 'none received with the request; no customer terms, flowdowns or purchase order'}.`,
    `4. Items:\n${linesText(c)}\n   Ship to: ${addressLines(q.shipTo).join(', ')}. Delivery: ${deliveryHeader(q)}. Payment: ${paymentText(q.paymentTerms)}.`,
    `5. Files: draft quote and price calculator attached. SharePoint folder: ${folder}`,
    `6. Earlier or negotiated price: ${q.earlierPrice ? 'yes, dated ' + longDate(q.earlierPriceDate) : 'none'}.`,
    `7. Anything unusual: ${unusual.length ? unusual.join('. ') + '.' : 'nothing unusual'}`,
    '',
    'Pricing',
    `  Equipment subtotal: ${money(c.subtotal)}`,
    q.dutyFree ? '  Duties and tariffs: not charged (DFARS 252.225-7013)' : `  Duties and tariffs (${pct(c.dutyRate)}): ${money(c.duties)}${q.rates.rateConfirmedOn ? ' (rate confirmed ' + longDate(q.rates.rateConfirmedOn) + ')' : ' (rate not yet confirmed by Beth Barrett for this date)'}`,
    `  Sales or use tax: ${taxStatusText(q, c)}`,
    `  Shipping: ${shippingStatusText(q, c)}`,
    c.costOfMoney > 0 ? `  Cost of money: ${money(c.costOfMoney)}` : null,
    `  Total: ${money(c.total)}`,
    '',
    `Gate path: ${path}`,
    '',
    'Approvals needed:',
    ...approvals.map((a) => '  - ' + a),
    '',
    outstanding.length ? 'Still outstanding:\n' + outstanding.map((o) => '  - ' + o).join('\n') : 'Nothing outstanding: every calculator check passes.',
    '',
    ev.info.length ? 'Notes:\n' + ev.info.map((i) => '  - ' + i).join('\n') : null,
    '',
    `Prepared by ${q.preparedBy || (q.accountManager && q.accountManager.name) || ''} with the US Quote Desk. Package ${ctx.version}.`,
  ].filter((x) => x !== null).join('\n');
  return { to: 'sales@adnav.us', subject, text, html: textToHtml(text, c) };
}

function textToHtml(text, calc) {
  const parts = text.split('\n').map((l) => esc(l)).join('<br>');
  return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${parts}<br><br>${linesTable(calc)}</div>`;
}

export function freightEmail(q, ev, pack, ctx) {
  const c = ev.calc;
  const subject = `Freight figure needed: ${q.customer}, ${q.sfQuote || q.request}, ${q.deliveryTerm} to ${destination(q)} ${q.shipTo.zip}`;
  const boxes = pack.boxes.map((b) => `  ${b.count} x ${b.box} (${b.dims} cm, ${b.weight} kg each)`).join('\n') || '  Not known for these items; please size them.';
  const text = [
    'Hi Beth,',
    '',
    `Please send the freight figure from Huntsville for this quote${q.deliveryTerm === 'DAP' ? ', including transit insurance (DAP, we carry the risk to delivery)' : ' (CPT)'}, and confirm the duties and tariffs rate${c.lines.some((l) => /^CHIMERA-AIR/.test(l.part)) ? ' and the tariff code for Chimera Air' : ''} for ${longDate(q.quoteDate)}.`,
    '',
    `Ship to: ${addressLines(q.shipTo).join(', ')}`,
    `Items:\n${c.lines.map((l) => `  ${l.part} x ${l.qty}`).join('\n')}`,
    `Packaging from the shipping guide:\n${boxes}`,
    `Total estimated weight: ${pack.totalWeight} kg in ${pack.totalBoxes} box${pack.totalBoxes === 1 ? '' : 'es'}.`,
    pack.unknown.length ? `No packaging data for: ${pack.unknown.join(', ')}.` : null,
    `Declared value (equipment subtotal): ${money(c.subtotal)}.`,
    q.shipVia ? `Customer preference from Salesforce: ${q.shipVia}.` : null,
    '',
    'Thank you.',
  ].filter((x) => x !== null).join('\n');
  return { to: ctx.directory.beth || '', subject, text };
}

export function taxEmail(q, ev, ctx) {
  const c = ev.calc;
  const subject = `Sales tax check: ${q.customer}, ship to ${destination(q)} ${q.shipTo.zip}, ${q.sfQuote || q.request}`;
  const text = [
    'Hi Troy,',
    '',
    'Please confirm the sales or use tax for this quote, or approve the standard tax wording.',
    '',
    `Customer: ${q.customer}`,
    `Ship to: ${addressLines(q.shipTo).join(', ')}`,
    `Equipment subtotal: ${money(c.subtotal)}`,
    `Shipping: ${q.deliveryTerm === 'FCA' ? 'none (FCA Huntsville)' : (q.shipping.status === 'confirmed' ? money(c.shippingQuoted) : 'to come from Beth')}. Is shipping taxable in ${destination(q).split(', ').pop()}?`,
    q.tax.rate ? `Rate lookup for ZIP ${q.shipTo.zip}: ${pct(q.tax.rate, 2)} (${q.tax.source}); estimate ${money(c.subtotal * q.tax.rate)} on the equipment.` : null,
    '',
    'Thank you.',
  ].filter((x) => x !== null).join('\n');
  return { to: ctx.directory.troy || '', subject, text };
}

export function customerEmail(q, ev, ctx) {
  const subject = `Quotation ${q.sfQuote}${q.customerRef ? ' (' + q.customerRef + ')' : ''} from Advanced Navigation Corp.`;
  const am = q.accountManager || {};
  const text = [
    `Dear ${q.contact.name ? q.contact.name.split(' ')[0] : 'Customer'},`,
    '',
    `Thank you for your request. Please find attached our quotation ${q.sfQuote} for ${q.request || 'your request'}, valid until ${longDate(ev.calc.validUntil)}.`,
    '',
    "Please note that this quotation is issued by Advanced Navigation Corp., our United States company in Huntsville, Alabama. Purchase orders should be addressed to Advanced Navigation Corp., 301 James Record Road SW, Suite 250, Huntsville, Alabama 35824. Our banking details are in Attachment A.",
    '',
    'Please let me know if you have any questions.',
    '',
    'Kind regards,',
    [am.name, am.title, 'Advanced Navigation Corp.', am.email, am.phone].filter(Boolean).join('\n'),
  ].join('\n');
  return { to: q.contact.email || '', subject, text };
}

export function conflictNotes(q, ev) {
  return CONFLICTS.filter((x) => (x.id === 'fee-base' && ev.calc.anyFee) || (x.id === 'earlier-price' && q.earlierPrice) || (x.id === 'accessory-volume' && ev.calc.lines.some((l) => ['BOR-VIB-PLATE-1', 'SUBSEA-ANT-2'].includes(l.part))) || (x.id === 'chimera-air' && ev.calc.lines.some((l) => /^CHIMERA-AIR/.test(l.part))));
}
