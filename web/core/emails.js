// Email drafts as .eml files. "X-Unsent: 1" makes Outlook open them as a new,
// editable message with the attachments already in place, ready to send.
import { money, longDate, pct, isPendingName, FINANCE_ON_ACCOUNT } from './pricing.js';
import { addressLines, destination, quoteRef, stateName } from './model.js';
import { paymentText, deliveryHeader, warrantyGaps } from './docx.js';
import { REVIEW_TO, DELIVERY, isDestinationTerm, isEstimate } from './rules.js';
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
/** A person by first name; a team such as "Accounts Payable" by its whole name. */
function greetName(name) {
  const n = String(name || '').trim();
  if (!n) return 'Customer';
  return /\b(accounts?|payables?|receivables?|purchasing|procurement|receiving|finance|contracts?|team|department|dept|office|buyers?|supply|shipping|sales)\b/i.test(n) ? n : n.split(/\s+/)[0];
}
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
    case 'calculated': return `${money(calc.taxConfirmed)}, shown as its own line: ${pct(q.tax.rate, 3)} for ${q.tax.jurisdiction || 'the ship-to address'} (${q.tax.source}${q.tax.precision === 'zip' ? ', ZIP-level rate' : ''}${zipTableEmail(q.tax)}) on ${money(calc.taxBase)} of taxable charges (equipment${q.tax.shippingTaxable ? (q.tax.shippingTaxedAmount < (q.shipping && q.shipping.amount) ? `, ${money(q.tax.shippingTaxedAmount)} of shipping` : ', shipping') : ''}). ${q.tax.shippingRule || ''}${q.tax.shippingCite ? ` Rule: ${q.tax.shippingCite}. Troy Spier confirms whether shipping is taxable in that state.` : ''}`;
    case 'exempt': return `None: the customer sent its exemption certificate${q.tax.note ? ' (' + q.tax.note + ')' : ''}. No tax line. The certificate goes in folder 03, with a copy to Elizabeth Gomez and Troy Spier.`;
    case 'not-collected': return `Not collected: ${q.tax.note || 'Advanced Navigation Corp. is not registered to collect in the ship-to state'}.`;
    default: return `Not worked out yet${q.tax.note ? ' (' + q.tax.note + ')' : ''}. Ask Finance for the rate for the ship-to ZIP code.`;
  }
}
export function shippingStatusText(q, calc) {
  if (q.deliveryTerm === 'FCA') return 'FCA Huntsville: the customer uses its own carrier, so there is no shipping line.';
  if (q.shipping.status === 'confirmed') return `${money(calc.shippingQuoted)} ${DELIVERY[q.deliveryTerm] ? DELIVERY[q.deliveryTerm].short : q.deliveryTerm}, ${q.shipping.beth ? "Beth Barrett's freight figure, including transit insurance" : q.shipping.source || 'freight figure'}.${q.shipping.detail ? ' ' + q.shipping.detail : ''}`;
  return 'Outstanding: no freight figure yet.';
}

// One entry per word found, with every place it was found.
function hints(list) {
  const by = new Map();
  for (const e of list) { const k = `${e.label}: "${e.found}"`; if (!by.has(k)) by.set(k, []); by.get(k).push(e.where); }
  return [...by].slice(0, 4).map(([k, w]) => `${k} (${[...new Set(w)].join('; ')})`).join('; ');
}
function dealWording(ev) {
  const d = (ev.evidence || []).filter((e) => e.kind === 'defense');
  if (!d.length) return 'No defense contract wording or defense customer found in the request documents.';
  const hard = d.filter((e) => e.hard); const soft = d.filter((e) => !e.hard);
  return [hard.length ? `Defense contract wording in the request: ${hard.slice(0, 6).map(evidenceText).join('; ')}.` : 'No defense contract wording in the request.', soft.length ? `Defense hints: ${hints(soft)}.` : ''].filter(Boolean).join(' ');
}
// Item 6 (Calculator v12 "How to use"): an earlier price the customer holds is entered as a special price with its date.
function heldText(c, noun) {
  const held = c.lines.filter((l) => l.earlierDate && (l.special !== null || l.requested !== null));
  return held.length ? held.map((l) => `${l.part}: ${money(l.special ?? l.requested)}, dated ${longDate(l.earlierDate)} (today ${money(l.start)}; ${l.special !== null ? 'approved by ' + (l.approver || 'not named') + ', on the ' + noun : 'please take it to Mike Cohen for approval. The review copy of the ' + noun + ' shows it, marked PENDING APPROVAL'})`).join('; ') : 'none';
}
export function reviewEmail(q, ev, ctx) {
  const c = ev.calc;
  const est = isEstimate(q);
  const Noun = est ? 'Budgetary estimate' : 'Quotation';
  const noun = est ? 'budgetary estimate' : 'quotation';
  const subject = `${Noun} review: ${q.customer}, ${q.sfQuote || quoteRef(q) + ' (no Salesforce quote yet)'}, ${money(c.total)}`;
  const unusual = [];
  if (c.lines.some((l) => l.requested !== null)) unusual.push('Special price asked for, not approved yet: ' + c.lines.filter((l) => l.requested !== null).map((l) => `${l.part} (${money(l.requested)}, today ${money(l.start)})`).join(', ') + `. Please take ${c.lines.filter((l) => l.requested !== null).length > 1 ? 'them' : 'it'} to Mike Cohen. The attached ${noun} shows the asked price${c.lines.filter((l) => l.requested !== null).length > 1 ? 's' : ''}, marked PENDING APPROVAL; it goes to the customer only once approved, at the price approved`);
  if (c.specialApplied) unusual.push('Special price on ' + c.lines.filter((l) => l.special !== null).map((l) => `${l.part} (${money(l.special)}, approved by ${l.approver || 'not named'})`).join(', '));
  if (c.anyFee) unusual.push(`Fee inside the unit price (set by ${q.feeSetBy || 'not named'})`);
  if (/^Net \d+/.test(q.paymentTerms || '')) unusual.push(isPendingName(q.paymentApprover) ? `Net payment terms asked for: ${q.paymentTerms}, not approved yet. Please get Finance's approval (Troy Spier). The attached ${noun} shows them, marked PENDING APPROVAL` : q.paymentApprover === FINANCE_ON_ACCOUNT ? `Net payment terms: ${q.paymentTerms}, already approved by Finance for this customer's account and used on earlier orders, so not asked again` : `Net payment terms: ${q.paymentTerms}, approved by ${q.paymentApprover || 'not named'} in Finance`);
  if (c.costOfMoney > 0) unusual.push(`Cost of money ${money(c.costOfMoney)}, directed by ${q.costOfMoneyBy}`);
  if (isDestinationTerm(q.deliveryTerm)) unusual.push(`${DELIVERY[q.deliveryTerm].short} delivery term, outside the standard terms, required by ${q.deliveryDoc || 'not named'}. Please review with Beth Barrett`);
  if (q.deliveryTerm === 'FOBO') unusual.push(`FOB Origin in place of CPT, required by ${q.deliveryDoc || 'not named'}`);
  if (q.prototype || c.lines.some((l) => l.family === 'prototype')) unusual.push(`Prototype units${q.prototypeProduct ? ': ' + q.prototypeProduct : ''}`);
  if (q.responseDue) unusual.push(`Customer needs the answer by ${longDate(q.responseDue)}`);
  if (c.over1M) unusual.push('Above about US$1 million: needs Gate 4 approval from the US President');
  const gaps = warrantyGaps(c);
  if (gaps.length) unusual.push(`No warranty line in the templates for ${gaps.join(', ')}: please add one`);
  // Sean, 5 Dec 2026: no notes that Salesforce prices or its shipping line differ. Updating Salesforce to the
  // quote's numbers is the normal last step (Policy v2 section 9), not something BD Operations has to review.
  const outstanding = [...ev.blockers.map((b) => b.text), ...ev.questions.filter((x) => !x.soft).map((x) => x.text)];
  const approvals = (ev.checks || []).map((a) => `${a.what}: ${a.who}${a.have ? ' (named: ' + a.have + ')' : ''}`);
  const docs = (ctx.customerDocs || []).map((d) => d.name);
  const termsLine = q.terms === 'customer' ? `their terms: ${q.customerTermsDoc || 'named in the request'}` : q.terms === 'agreed' ? `agreed terms: ${q.agreedTerms}` : 'no customer terms';
  const asked = c.lines.map((l) => `${l.qty} x ${l.part}`).join(', ') + ((ctx.scenarios || []).length ? `, also priced at ${(ctx.scenarios || []).map((x) => x.qty).join(', ')} of each` : '');
  // Sean, 4 Dec 2026: the review email was "a bunch of spam". Same content Filing Guide v2 step 8 asks for,
  // laid out to scan: a short summary, one list of what needs attention, the price table, then the details once.
  // Policy v2 section 9: the customer's original email goes with the review. The salesperson attaches it in
  // Outlook (the File and approve step says so); the email itself only names what the Desk attached.
  const att = `What the customer sent is attached: ${docs.join(', ')}.`;
  const attention = [
    ...(ev.overrides || []).map((o) => 'PLEASE CONFIRM FIRST: ' + o),
    ...unusual.map((u) => u.replace(/\.?$/, '.')),
    ...((ev.termsCheck || []).length ? ['Please run the terms check (Leah Hess and Alli Martin) before this goes out.'] : []),
    ...outstanding.map((o) => 'Still to finish: ' + o),
  ];
  const custLine = `Customer: ${q.customer}${q.division && q.division !== q.customer ? ', ' + q.division : ''}. ${contactsText(q)}`;
  const sfLine = q.sfQuote ? `Salesforce quote: ${q.sfQuote}` : `Salesforce quote: none yet (the ${noun} carries ${quoteRef(q)} until one exists)`;
  const askedLine = `Asked for: ${asked}.${q.request ? ' ' + q.request.replace(/\.$/, '') + '.' : ''}${q.customerRef ? ' Their reference ' + q.customerRef + '.' : ''} Answer needed by: ${q.responseDue ? longDate(q.responseDue) : 'not stated'}.`;
  const deal = `${q.dealType === 'commercial' ? 'Commercial' : 'Defense'}, ${deliveryHeader(q)}, ${paymentText(q.paymentTerms)}`;
  const shipLabel = q.deliveryTerm === 'FCA' ? null : `Shipping (${q.shipping.status === 'confirmed' ? (q.shipping.beth ? "Beth Barrett's figure" : 'FedEx Ground') : 'outstanding'})`;
  const taxLabel = c.taxConfirmed > 0 ? `Sales tax (${q.tax.rate ? pct(q.tax.rate, 3) + ', ' : ''}${q.tax.jurisdiction || stateName(q.shipTo.state) || 'ship-to'})` : 'Sales tax';
  const totals = [
    ['Equipment subtotal', money(c.subtotal)],
    ...(shipLabel ? [[shipLabel, money(c.shippingQuoted)]] : []),
    [taxLabel, c.taxConfirmed > 0 ? money(c.taxConfirmed) : q.tax.status === 'exempt' ? 'exempt' : money(c.tax || 0)],
    ...(c.costOfMoney > 0 ? [['Cost of money', money(c.costOfMoney)]] : []),
    ['Total', money(c.total)],
  ];
  const termsDocs = [docs.length ? docs.join(', ') + ' (attached, and in folder 03)' : 'none added', est && q.terms === 'customer' ? `their terms (an estimate does not answer them: please ask Leah Hess and Alli Martin to start the terms check before they ask for a quotation)` : termsLine, q.flowdowns && !est ? `flowdowns: ${q.flowdowns.replace(/\.$/, '')}` : 'no flowdowns'].join('; ');
  // The tax sentence already says everything the two tax notes repeat.
  const notes = ev.info.filter((i) => !/^Sales tax \$|^Shipping and sales tax in /.test(i));
  const details = [
    ['Ship to', addressLines(q.shipTo).join(', ')],
    ['Delivery', `${deliveryHeader(q)}. Payment: ${paymentText(q.paymentTerms)}.`],
    ['Their documents', termsDocs + '.'],
    ['Earlier or negotiated price', heldText(c, noun) + '.'],
    ['Deal type', `${q.dealType === 'commercial' ? 'Commercial' : 'Defense'}, chosen by ${(q.accountManager && q.accountManager.name) || 'the salesperson'}. ${dealWording(ev)}`],
    ['Sales or use tax', taxStatusText(q, c)],
    ['Shipping', shippingStatusText(q, c)],
    ['Unit prices', `from the US Quote Price Calculator v12 (attached), each with its duty and tariff (${pct(c.dutyRate)} on the transfer price, ${money(c.dutiesInside)} in all on this ${noun}) and any fee inside it. No duties or fee line.${c.standardFeeLines ? ` Standard ${pct(c.rates.standardFee, 0)} fee on ${c.standardFeeLines} line${c.standardFeeLines > 1 ? 's' : ''}.` : ''}`],
    ['Approvals', `quick-turn ${noun}, Gates 1 to 3 waived. Your approval by reply${approvals.length ? `, and please also get or confirm: ${approvals.join('; ')}` : ''}.`],
    ...(notes.length ? [['Notes', notes.join(' ')]] : []),
  ];
  const files = `draft ${noun} and price calculator attached${docs.length ? ', with what the customer sent' : ''}.`;
  const footer = `Prepared by ${q.preparedBy || (q.accountManager && q.accountManager.name) || ''} with the US Quote Desk. Package ${ctx.version}.`;
  let text = [
    'Hello BD Operations,',
    '',
    `Please review and approve this ${noun} by replying to this email.${docs.length ? ' ' + att : ''}`,
    '',
    `  ${custLine}`,
    `  ${sfLine}`,
    `  ${askedLine}`,
    `  Total: ${money(c.total)} (${deal})`,
    '',
    attention.length ? 'Needs your attention:' : 'Needs your attention: nothing unusual.',
    ...attention.map((x) => '  - ' + x),
    '',
    'Items:',
    linesText(c),
    ...totals.map(([k, v]) => `  ${k}: ${v}`),
    ...(ctx.scenarios || []).map((x) => `  At ${x.qty} of each: subtotal ${money(x.calc.subtotal)}, tax ${money(x.calc.tax)}, shipping ${money(x.calc.shippingQuoted)}, total ${money(x.calc.total)}`),
    '',
    'Details:',
    ...details.map(([k, v]) => `  ${k}: ${v}`),
    '',
    `Files: ${files}`,
    `SharePoint request folder: ${ctx.sharepointPath}`,
    '',
    footer,
  ].join('\n');
  text = tidy(text);
  // HTML for Outlook (Sean, 5 Dec: it must format well in Outlook). Outlook for Windows draws email with Word,
  // so: tables for every block, a fixed 720px width as an attribute (Word ignores max-width), colours as bgcolor
  // on cells, borders and padding on cells only, no lists, no divs, no images, no CSS classes.
  const F = 'font-family:Calibri,Arial,sans-serif;';
  const W = 720;
  const tbl = (inner, extra = '') => `<table role="presentation" width="${W}" cellpadding="0" cellspacing="0" border="0" style="width:${W}px;border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt"${extra}>${inner}</table>`;
  const td = (v, st = '', attrs = '') => `<td${attrs} style="${F}font-size:10.5pt;color:#13202b;padding:5px 10px;border-bottom:1px solid #e3e9ed;${st}">${v}</td>`;
  const num = 'text-align:right;white-space:nowrap;';
  const rows = c.lines.map((l) => `<tr>${td(`<b>${esc(l.part)}</b>${l.desc ? `<br><span style="color:#5b6b76">${esc(l.desc)}</span>` : ''}`)}${td(l.qty, num, ' align="right" width="60"')}${td(money(l.unit), num, ' align="right" width="110"')}${td(money(l.ext), num, ' align="right" width="110"')}</tr>`).join('');
  const tot = totals.map(([k, v], i) => { const last = i === totals.length - 1; return `<tr>${td(esc(k), `color:#4b5b66;${last ? 'font-weight:bold;color:#13202b;border-bottom:none;' : ''}`, ' colspan="3"')}${td(esc(v), num + (last ? 'font-weight:bold;border-bottom:none;' : ''), ' align="right"')}</tr>`; }).join('');
  const scen = (ctx.scenarios || []).map((x) => `<tr>${td(`At ${x.qty} of each`, 'color:#4b5b66', ' colspan="3"')}${td(money(x.calc.total), num, ' align="right"')}</tr>`).join('');
  const kv = (pairs) => tbl(pairs.map(([k, v]) => `<tr>${td(esc(k), 'color:#5b6b76;vertical-align:top', ' width="170" valign="top"')}${td(esc(v), 'vertical-align:top', ' valign="top"')}</tr>`).join(''));
  const h = (t) => `<p style="${F}font-size:11pt;font-weight:bold;color:#183b50;margin:18px 0 6px 0">${t}</p>`;
  // A coloured box: a bar cell on the left (Word draws a cell border-left unreliably on its own) and the content.
  const box = (bg, bar, inner) => tbl(`<tr><td width="4" bgcolor="${bar}" style="width:4px;background-color:${bar};font-size:1px;line-height:1px">&nbsp;</td><td bgcolor="${bg}" style="${F}background-color:${bg};padding:10px 14px;font-size:10.5pt;color:#13202b">${inner}</td></tr>`);
  const html = `<p style="${F}font-size:11pt;color:#13202b;margin:0 0 10px 0">Hello BD Operations,</p>
<p style="${F}font-size:11pt;color:#13202b;margin:0 0 14px 0">Please review and approve this ${noun} by replying to this email.${docs.length ? ' ' + esc(att) : ''}</p>
${box('#f3f6f8', '#183b50', `<span style="font-size:13pt;font-weight:bold">${esc(q.customer)}</span>&nbsp;&nbsp;<span style="color:#5b6b76">${esc(q.sfQuote || quoteRef(q))}</span><br>
<span style="font-size:15pt;font-weight:bold">${money(c.total)}</span>&nbsp;&nbsp;<span style="color:#4b5b66">${esc(deal)}</span><br>
<span style="color:#4b5b66">${esc(askedLine)}</span><br><span style="color:#4b5b66">${esc(contactsText(q))}${q.sfQuote ? '' : ' ' + esc(sfLine) + '.'}</span>`)}
${h('Needs your attention')}${attention.length ? box('#fff6e0', '#e0a100', attention.map((x) => `&bull;&nbsp; ${esc(x)}`).join('<br>')) : `<p style="${F}font-size:10.5pt;margin:0;color:#2e8b57">Nothing unusual.</p>`}
${h('Items')}${tbl(`<tr>${['Part', 'Qty', 'Unit', 'Total'].map((x, i) => `<th bgcolor="#183b50" align="${i ? 'right' : 'left'}" style="${F}background-color:#183b50;font-size:10pt;color:#ffffff;padding:6px 10px;text-align:${i ? 'right' : 'left'}">${x}</th>`).join('')}</tr>${rows}${tot}${scen}`)}
${h('Details')}${kv(details)}
<p style="${F}font-size:10.5pt;color:#13202b;margin:16px 0 4px 0"><b>Files:</b> ${esc(files)}<br><b>SharePoint:</b> ${esc(ctx.sharepointPath)}</p>
<p style="${F}font-size:9.5pt;color:#7a8a94;margin:16px 0 0 0">${esc(footer)}</p>`;
  return { to: REVIEW_TO, subject, text, html };
}

export function customerEmail(q, ev, ctx) {
  const est = isEstimate(q);
  const noun = est ? 'budgetary estimate' : 'quotation';
  const subject = `${est ? 'Budgetary estimate' : 'Quotation'} ${quoteRef(q)}${q.customerRef && q.customerRef !== quoteRef(q) ? ' (' + q.customerRef + ')' : ''} from Advanced Navigation Corp.`;
  const am = q.accountManager || {};
  const text = [
    `Dear ${greetName(q.contact.name)},`,
    '',
    est
      ? `Thank you for your request${q.customerRef ? ' ' + q.customerRef : ''}. Please find attached our budgetary estimate ${quoteRef(q)}.`
      : `Thank you for your request${q.customerRef ? ' ' + q.customerRef : ''}. Please find attached our quotation ${quoteRef(q)}, valid until ${longDate(ev.calc.validUntil)}.`,
    '',
    est
      ? `Please note that this ${noun} is issued by Advanced Navigation Corp., our United States company in Huntsville, Alabama.`
      : 'Please note that this quotation is issued by Advanced Navigation Corp., our United States company in Huntsville, Alabama. Purchase orders should be addressed to Advanced Navigation Corp., 301 James Record Road SW, Suite 250, Huntsville, Alabama 35824. Our banking details are in Attachment A, also attached separately.',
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
    `Please run a terms check (Leah Hess and Alli Martin) on ${q.customer}'s documents before the ${isEstimate(q) ? 'customer asks for a quotation' : 'quotation goes out'}: ${q.customerTermsDoc || 'their terms, attached'}.`,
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
