// Builds every output for a quote and the ZIP that mirrors SharePoint.
// Works in the browser and in Node: the caller passes JSZip, DOMParser,
// XMLSerializer, the two template files and (optionally) a PDF converter.
import { evaluate, contentHash, effectiveQuote, REVIEW_TO } from './rules.js';
import { quoteRef, deriveNames } from './model.js';
import { fillTemplate, documentText } from './docx.js';
import { buildCalculatorXlsx } from './xlsx.js';
import { buildEml, reviewEmail, customerEmail, termsCheckEmail } from './emails.js';
import { quotePacking } from './packaging.js';
import { money, longDate } from './pricing.js';

export const NUMBERED_FOLDERS = [
  '01 Gate 1 Quad Chart',
  '02 Gate 2 Screening and Pwin',
  '03 Customer Request (Gate 3 trigger)',
  '04 Gate 3 Capture Plan',
  '05 Compliance Matrix and Exceptions',
  '06 Proposal or Quote',
  '07 Gate 4 Record and Submission',
  '08 Purchase Order and Terms Review',
  '09 Correspondence',
];
export const SHAREPOINT_HOME = 'https://adnavcorp.sharepoint.us/sites/USBDOperations';

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  eml: 'message/rfc822',
};
// Characters SharePoint or Office refuse in names (& is allowed, so legal names like AT&T stay as written).
export const safe = (s) => String(s || '').replace(/[\\/:*?"<>|#%~{}]+/g, '-').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
const tag = (s) => safe(s).replace(/[\s-]+/g, '');

export function fileNames(q) {
  const cust = tag(q.customerFolder || q.customer) || 'Customer';
  const ref = tag(q.customerRef || q.sfQuote || q.deskRef) || 'Quote';
  const base = `AdNav_${cust}_${ref}`;
  return {
    quoteDocx: `${base}_Quote.docx`,
    quotePdf: `${base}_Quote.pdf`,
    calc: `BACKGROUND_${base}_PriceCalc.xlsx`,
    salesforce: `BACKGROUND_${base}_Salesforce_${tag(q.sfQuote) || 'quote'}.pdf`,
    gate4: `${base}_Gate4_Record.txt`,
    bankLetter: `Attachment A - AdNav ${safe(q.customerFolder || q.customer) || 'Customer'} ${safe(quoteRef(q))} Bank Letter JPMorgan.pdf`,
    sentEmail: `${base}_Sent_to_customer.eml`,
    terms: `${base}_Terms_Check_Request.eml`,
    overview: `${base}_Gate3_Opportunity_Overview.txt`,
    matrix: `${base}_Compliance_Matrix.csv`,
  };
}

export function sharepointPath(q) {
  return ['US BD Operations', 'Bids (deal files)', safe(q.customerFolder || q.customer), safe(q.division || q.customer), safe(q.requestFolder)].join(' > ');
}

export function gate4Record(q, ev, version, names) {
  const c = ev.calc;
  const lines = [
    `GATE 4 RECORD: ${q.customer}, ${q.request || quoteRef(q)}`,
    `Quote number: ${quoteRef(q)}${q.sfQuote ? '' : ' (no Salesforce quote yet)'}    Quote date: ${longDate(q.quoteDate)}    Valid until: ${longDate(c.validUntil)}`,
    `Total: ${money(c.total)}    Package version: ${version}`,
    '',
  ];
  if (ev.path === 'quick') {
    lines.push('Path: quick-turn.');
    lines.push(`Gates 1 to 3 waived. Reason: catalog commercial product priced from the US Quote Price Calculator on ${q.terms === 'agreed' ? 'terms already agreed with the customer' : 'our standard terms'}, with no development, services, data deliverable or new certification (US Pricing and Bid Policy, section 16).`);
  } else {
    lines.push(`Path: full bid, because of: ${ev.fullReasons.join('; ')}.`);
    lines.push('Gates 3 and 4: the US President or delegate makes the GO or NO GO decision and signs off price, technical content and compliance. Gate records go in folders 01, 02 and 04.');
  }
  lines.push('');
  lines.push('Approval required (fill in when received; attach or save the approving email in this folder):');
  const recs = (q.approvals || []).filter((a) => a.hash === version);
  ev.approvals.forEach((a, i) => {
    const r = recs.find((x) => x.key === approvalKey(a, i));
    lines.push(r ? `  [x] ${a.what}. Approved by ${r.by || '(name not recorded)'} on ${longDate(r.date)}${r.evidence ? ' (' + r.evidence + ')' : ''}.` : `  [ ] ${a.what}. Approver: ${a.who}. Approved by: ____________  Date: ________`);
  });
  if ((ev.checks || []).length) { lines.push('  Within that approval, BD Operations gets or confirms:'); for (const c of ev.checks) lines.push(`    - ${c.what}: ${c.who}${c.have ? ' (named: ' + c.have + ')' : ''}`); }
  lines.push('');
  lines.push(recs.length >= ev.approvals.length ? 'All approvals above were recorded in the US Quote Desk against this exact version. Save the approving emails in this folder.' : 'This record is not evidence of approval until every line above is completed. Save the approving emails in this folder.');
  lines.push(`Any change to the quote after approval creates a new package version and needs approval again. This record is for version ${version}.`);
  lines.push('');
  lines.push(`Files: ${names.quoteDocx}, ${names.calc}. After sending, save the exact PDF sent, its attachments and the sent email here.`);
  return lines.join('\n');
}

/** Stable key for an approval line, so a recorded approval matches its line. */
export function approvalKey(a, i) { return i === 0 ? 'bdops' : i === 1 ? 'gate4' : 'x:' + a.what.slice(0, 48); }
export function isApproved(q, ev, version) {
  const recs = (q.approvals || []).filter((a) => a.hash === version);
  return ev.approvals.every((a, i) => recs.some((r) => r.key === approvalKey(a, i)));
}

export function filingInstructions(q, ev, names, version, extra) {
  const custF = safe(q.customerFolder || q.customer);
  const divF = safe(q.division || q.customer);
  const reqF = safe(q.requestFolder);
  const f = q.filing || {};
  const steps = [];
  steps.push(`Open ${SHAREPOINT_HOME} and click Bids (deal files) in the left menu.`);
  if (f.revision) {
    steps.push(`Open ${custF} > ${divF} > ${reqF}. This request is already filed, so you only add the new files.`);
    steps.push(`In 06 Proposal or Quote, rename the earlier quote files (the .docx, .pdf and price calculator) by putting "NOT CURRENT - " at the front of each name. Do not delete them.`);
    steps.push('Upload each file below into the numbered folder shown. Everything is also in the ZIP under the same folder names.');
  } else if (f.newCustomer) {
    steps.push(`${custF} has no folder in Bids yet. Drag the folder "SharePoint/${custF}" from the ZIP into Bids (deal files). It already holds the division "${divF}", the request "${reqF}", all nine numbered folders and every file in place. Filing is then done.`);
  } else {
    steps.push(`Open the customer folder "${custF}".`);
    steps.push(`If the division folder "${divF}" is there, open it and drag "SharePoint/${custF}/${divF}/${reqF}" from the ZIP into it. If there is no "${divF}" folder yet, drag "SharePoint/${custF}/${divF}" into "${custF}" instead.`);
    steps.push(`If the customer folder is not named exactly "${custF}" in SharePoint, use the existing folder and tell BD Operations the name you used.`);
  }
  steps.push('Never open, rename or type in a _TEMPLATE folder or file.');
  const files = [
    ['06 Proposal or Quote', names.quoteDocx, 'The quote (Word)'],
    ['06 Proposal or Quote', names.calc, 'Filled price calculator (internal, never sent)'],
  ];
  if (extra.pdf) files.push(['06 Proposal or Quote', names.quotePdf, 'The quote (PDF)']);
  if (extra.salesforce) files.push(['06 Proposal or Quote', names.salesforce, 'Salesforce quote (internal record, never sent to the customer)']);
  for (const d of extra.customerDocs || []) files.push(['03 Customer Request (Gate 3 trigger)', safe(d.name), 'Received from the customer']);
  for (const d of extra.correspondence || []) files.push(['09 Correspondence', safe(d.name), 'Email kept for the record']);
  files.push(['07 Gate 4 Record and Submission', names.gate4, ev.path === 'quick' ? 'Gate 4 record with the quick-turn waiver of Gates 1 to 3' : 'Gate record for the full bid']);
  if (q.terms === 'customer') files.push(['05 Compliance Matrix and Exceptions', names.terms, 'Terms check request for Leah Hess and Alli Martin (save their reply here too)']);
  if (ev.path === 'full') {
    files.push(['04 Gate 3 Capture Plan', names.overview, 'Opportunity overview and GO or NO GO, started for you: complete it with the opportunity owner']);
    files.push(['05 Compliance Matrix and Exceptions', names.matrix, 'Requirements compliance matrix, started for you from the request']);
  }
  if (extra.sent) {
    files.push(['07 Gate 4 Record and Submission', names.quotePdf, 'Copy of the quote exactly as sent']);
    if (extra.bankLetter) files.push(['07 Gate 4 Record and Submission', names.bankLetter, 'Attachment A as sent']);
    files.push(['07 Gate 4 Record and Submission', names.sentEmail, 'The email to the customer (save the sent copy from Outlook here too)']);
  }
  if (q.tax && q.tax.status === 'exempt') steps.push(`Save ${q.customer}'s sales tax exemption certificate in the customer folder "${custF}" if it is not there already.`);
  return { path: sharepointPath(q), steps, files, version };
}

/** The terms check request as an Outlook draft, with the customer's documents attached. */
export function termsCheckEml(q, attachments = {}, ctx = {}) {
  const e = termsCheckEmail(q, { ...ctx, customerDocs: attachments.customerDocs || [] });
  return buildEml({ ...e, attachments: (attachments.customerDocs || []).map((d) => ({ name: d.name, bytes: d.bytes, mime: d.mime || 'application/octet-stream' })) });
}

/** Policy section 17 item 1, started from what the desk knows. The judgement lines are left for the opportunity owner. */
export function opportunityOverview(q, ev) {
  const c = ev.calc;
  return [
    `GATE 3 OPPORTUNITY OVERVIEW: ${q.customer}, ${q.request || quoteRef(q)}`,
    `Quote ${quoteRef(q)}    Quote date ${longDate(q.quoteDate)}    Value ${money(c.total)}${q.responseDue ? `    Answer due ${longDate(q.responseDue)}` : ''}`,
    '',
    `Customer: ${q.customer}${q.division && q.division !== q.customer ? ', ' + q.division : ''}. Contact: ${[q.contact.name, q.contact.title, q.contact.email].filter(Boolean).join(', ')}.`,
    `Requirement: ${c.lines.map((l) => `${l.qty} x ${l.part}`).join('; ')}. Delivery ${q.deliveryTerm}, ${paymentLabel(q.paymentTerms)}.`,
    `Why this is a full bid: ${ev.fullReasons.join('; ')}.`,
    '',
    'Fit (how our product meets the requirement): ',
    'Competition: ',
    'Chance of winning (%): ',
    '  Bands: below 30% low probability; 30 to 50% conditional pursuit; 50 to 70% competitive position; above 70% strong position.',
    'Recommendation (GO or NO GO): ',
    '',
    'Decision (US President or delegate, Mike Cohen): GO / NO GO    By: ____________    Date: ________',
    '',
    'Prepared with the US Quote Desk. Complete the blank lines with the opportunity owner, then save in 04 Gate 3 Capture Plan.',
  ].join('\n');
}
const paymentLabel = (t) => (t === 'Prepay' ? 'payment in advance' : t || 'Net 30');

/** Policy section 17 item 2: requirements compliance matrix, one row per requirement the desk can see. */
export function complianceMatrix(q, ev) {
  const rows = [['Requirement or clause', 'Source', 'Our response (Comply, Exception or Clarification)', 'Notes']];
  for (const l of ev.calc.lines) rows.push([`Supply ${l.qty} x ${l.part}${l.desc ? ' (' + l.desc + ')' : ''}`, q.request || 'Request', 'Comply', `${money(l.unit)} each`]);
  rows.push([`Delivery: ${q.deliveryTerm}`, 'Request', 'Comply', '']);
  rows.push([`Payment: ${paymentLabel(q.paymentTerms)}`, 'Request', 'Comply', '']);
  if (q.leadTime) rows.push(['Lead time', 'Request', 'Comply', q.leadTime]);
  if (q.dpas) rows.push([`DPAS rating ${q.dpas}`, 'Request', 'Comply', '']);
  const clauses = [...new Set(String(q.flowdowns || '').match(/(?:FAR|DFARS)?\s*(?:52\.\d{3}-\d{1,4}|252\.\d{3}-\d{4})/g) || [])].map((x) => x.trim());
  for (const cl of clauses) rows.push([cl, 'Flowdowns', '', /252\.225-7013/.test(cl) ? 'Duty-free entry' : '']);
  if (q.terms === 'customer') {
    rows.push([q.customerTermsDoc || 'Customer terms', 'Customer terms', (q.exceptions || []).some((e) => e.clause) ? 'Exceptions below' : 'Comply', 'Terms check by Leah Hess and Alli Martin']);
    for (const e of q.exceptions || []) if (e.clause) rows.push([e.clause, q.customerTermsDoc || 'Customer terms', 'Exception', `${e.change}. ${e.reason}`]);
  }
  if (q.prototype) rows.push([`Prototype units: ${q.prototypeProduct}`, 'Quote', 'Clarification', 'Sold on the prototype terms in the quote']);
  if (q.nonCatalog) rows.push([q.nonCatalogReason || 'Non-routine scope', 'Request', '', '']);
  const cell = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function startHereHtml(q, ev, filing, emails) {
  const c = ev.calc;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Start here: ${escH(q.customer)} ${escH(quoteRef(q))}</title>
<style>body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#13202b;max-width:820px;margin:32px auto;padding:0 16px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-top:1px solid #d6e0e6;padding-top:16px}.sub{color:#4b5b66}code{background:#eef3f6;padding:1px 5px;border-radius:4px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e3e9ed;padding:6px 8px;text-align:left;vertical-align:top}.warn{background:#fff6e0;border-left:4px solid #e0a100;padding:8px 12px}.ok{background:#e8f6ee;border-left:4px solid #2e8b57;padding:8px 12px}</style></head><body>
<h1>${escH(q.customer)}: ${escH(q.request || quoteRef(q))}</h1>
<div class="sub">${q.sfQuote ? 'Salesforce quote ' + escH(q.sfQuote) : 'Quote ' + escH(quoteRef(q))} &middot; ${escH(longDate(q.quoteDate))} &middot; Total ${money(c.total)} &middot; Package ${escH(filing.version)}</div>
${ev.ready ? '<p class="ok">All calculator checks pass. This package is ready for BD Operations review.</p>' : `<div class="warn"><b>Before the review goes out:</b><ul>${ev.blockers.map((b) => `<li>${escH(b.text)}</li>`).join('')}</ul></div>`}
<h2>1. Send for approval</h2>
<p>Open <code>Emails/${escH(emails[0])}</code>. It opens in Outlook as a new message to ${REVIEW_TO} with the quote and calculator attached. Check it and press Send.</p>
${emails.slice(1).filter((e) => !/customer/i.test(e)).map((e) => `<p>Also send <code>Emails/${escH(e)}</code>.</p>`).join('')}
<h2>2. File it in SharePoint</h2>
<p>Destination: <b>${escH(filing.path)}</b></p>
<ol>${filing.steps.map((s) => `<li>${escH(s)}</li>`).join('')}</ol>
<table><tr><th>Folder</th><th>File</th><th>What it is</th></tr>${filing.files.map(([f, n, w]) => `<tr><td>${escH(f)}</td><td>${escH(n)}</td><td>${escH(w)}</td></tr>`).join('')}</table>
<h2>3. After approval</h2>
<ol><li>Save the approval email in 07 and fill in the Gate 4 record.</li><li>Export the approved Word quote to PDF (File &gt; Save as &gt; PDF). The bank letter is already in it as Attachment A.</li><li>Open <code>Emails/${escH(emails.find((e) => /customer/i.test(e)) || '')}</code>, attach the PDF and send it to the customer.</li><li>Save the PDF, its attachments and the sent email in 07 Gate 4 Record and Submission.</li><li>Match the Salesforce quote prices by hand to the Word quote.</li></ol>
<h2>Approval this quote needs</h2><ul>${ev.approvals.map((a) => `<li>${escH(a.what)}: ${escH(a.who)}</li>`).join('')}</ul>${(ev.checks || []).length ? `<p>BD Operations also gets or confirms:</p><ul>${ev.checks.map((a) => `<li>${escH(a.what)}: ${escH(a.who)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}

/**
 * env: { JSZip, DOMParser, XMLSerializer, bidTemplate: Uint8Array, calcTemplate: Uint8Array,
 *        toPdf?: async (docxBytes) => Uint8Array }
 * attachments: { salesforcePdf?: {name, bytes}, customerDocs?: [{name, bytes}] }
 */
export async function buildPackage(q, env, attachments = {}) {
  const version = contentHash(q);
  // Folder and request names are always filled, even if the caller skipped them.
  q = effectiveQuote(deriveNames({ ...q }));
  const ev = evaluate(q);
  const names = fileNames(q);
  const { JSZip, DOMParser, XMLSerializer } = env;

  // Word quote
  const dz = await JSZip.loadAsync(env.bidTemplate);
  const doc = new DOMParser().parseFromString(await dz.file('word/document.xml').async('string'), 'application/xml');
  const hdr = new DOMParser().parseFromString(await dz.file('word/header1.xml').async('string'), 'application/xml');
  const { leftovers } = fillTemplate(doc, hdr, q, ev, { bankLetterName: names.bankLetter });
  // No red or green proofing squiggles when the quote is opened in Word: product
  // names, part numbers and CAGE codes are not dictionary words.
  const sx = dz.file('word/settings.xml');
  if (sx) {
    let st = await sx.async('string');
    if (!/<w:hideSpellingErrors\/>/.test(st)) st = st.replace(/(<w:settings\b[^>]*>)/, '$1<w:hideSpellingErrors/><w:hideGrammaticalErrors/>');
    dz.file('word/settings.xml', st);
  }
  dz.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  dz.file('word/header1.xml', new XMLSerializer().serializeToString(hdr));
  // Word recalculates page numbers in the footer on open.
  const quoteDocx = await dz.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const quoteText = documentText(doc);

  const calcXlsx = await buildCalculatorXlsx(env.calcTemplate, q, ev, env);

  let quotePdf = null, pdfError = null;
  if (env.toPdf) { try { quotePdf = await env.toPdf(quoteDocx); } catch (e) { pdfError = String(e.message || e); } }

  const pack = quotePacking(ev.calc.lines.filter((l) => l.entry), q.boxesManual);
  const sfShort = quoteRef(q);
  const ctx = { version, sharepointPath: sharepointPath(q), customerDocs: attachments.customerDocs || [], directory: env.directory || {} };
  const emails = [];
  const att = (name, bytes, mime) => ({ name, bytes, mime });
  const rv = reviewEmail(q, ev, ctx);
  const reviewAtt = [att(names.quoteDocx, quoteDocx, MIME.docx), att(names.calc, calcXlsx, MIME.xlsx)];
  if (quotePdf) reviewAtt.push(att(names.quotePdf, quotePdf, MIME.pdf));
  for (const d of attachments.customerDocs || []) reviewAtt.push(att(d.name, d.bytes, d.mime || 'application/octet-stream'));
  emails.push({ file: `1 Review request to ${REVIEW_TO} - ${sfShort}.eml`, ...rv, attachments: reviewAtt });
  const approved = isApproved(q, ev, version);
  const custAtt = [];
  if (quotePdf) custAtt.push(att(names.quotePdf, quotePdf, MIME.pdf));
  if (env.bankLetter) custAtt.push(att(names.bankLetter, env.bankLetter, MIME.pdf));
  const custMail = { file: `2 Quote to customer - ${approved ? 'approved, ready to send' : 'send after approval'} - ${sfShort}.eml`, ...customerEmail(q, ev, ctx), attachments: custAtt };
  emails.push(custMail);
  const emlFiles = emails.map((e) => ({ name: e.file, bytes: buildEml(e) }));

  const gate4 = gate4Record(q, ev, version, names);
  const filing = filingInstructions(q, ev, names, version, { pdf: !!quotePdf, salesforce: !!attachments.salesforcePdf, customerDocs: attachments.customerDocs, correspondence: attachments.correspondence, sent: approved && !!quotePdf, bankLetter: !!env.bankLetter });

  // ZIP
  const z = new JSZip();
  const custF = safe(q.customerFolder || q.customer) || 'Customer';
  const divF = safe(q.division || q.customer) || 'Division';
  const reqF = safe(q.requestFolder) || safe(quoteRef(q)) || 'Request';
  const root = z.folder('SharePoint').folder(custF).folder(divF).folder(reqF);
  const f = Object.fromEntries(NUMBERED_FOLDERS.map((n) => [n.slice(0, 2), root.folder(n)]));
  f['06'].file(names.quoteDocx, quoteDocx);
  f['06'].file(names.calc, calcXlsx);
  if (quotePdf) f['06'].file(names.quotePdf, quotePdf);
  if (attachments.salesforcePdf) f['06'].file(names.salesforce, attachments.salesforcePdf.bytes);
  for (const d of attachments.customerDocs || []) f['03'].file(safe(d.name), d.bytes);
  for (const d of attachments.correspondence || []) f['09'].file(safe(d.name), d.bytes);
  f['07'].file(names.gate4, gate4.replace(/\n/g, '\r\n'));
  if (approved && quotePdf) {
    // Copies of exactly what goes to the customer (filing guide step 8).
    f['07'].file(names.quotePdf, quotePdf);
    if (env.bankLetter) f['07'].file(names.bankLetter, env.bankLetter);
    f['07'].file(names.sentEmail, emlFiles[1].bytes);
  }
  if (q.terms === 'customer') f['05'].file(names.terms, termsCheckEml(q, attachments, ctx));
  if (ev.path === 'full') {
    f['04'].file(names.overview, opportunityOverview(q, ev).replace(/\n/g, '\r\n'));
    f['05'].file(names.matrix, complianceMatrix(q, ev));
  }
  const em = z.folder('Emails');
  for (const e of emlFiles) em.file(e.name, e.bytes);
  z.file('START HERE.html', startHereHtml(q, ev, filing, emlFiles.map((e) => e.name)));
  const zipBytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const zipName = `${safe(q.customer)} ${safe(quoteRef(q))} quote package.zip`;

  return { ev, version, names, quoteDocx, quoteText, calcXlsx, quotePdf, pdfError, emails, emlFiles, gate4, filing, pack, zipBytes, zipName, leftovers, approved };
}
