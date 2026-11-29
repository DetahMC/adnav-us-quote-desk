// Builds every output for a quote and the ZIP that mirrors SharePoint.
// Works in the browser and in Node: the caller passes JSZip, DOMParser,
// XMLSerializer, the two template files and (optionally) a PDF converter.
import { evaluate, contentHash } from './rules.js';
import { fillTemplate, documentText } from './docx.js';
import { buildCalculatorXlsx } from './xlsx.js';
import { buildEml, reviewEmail, freightEmail, taxEmail, customerEmail } from './emails.js';
import { packOrder } from './packaging.js';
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
export const safe = (s) => String(s || '').replace(/[\\/:*?"<>|#%~&{}]+/g, '-').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
const tag = (s) => safe(s).replace(/[\s-]+/g, '');

export function fileNames(q) {
  const cust = tag(q.customerFolder || q.customer) || 'Customer';
  const ref = tag(q.customerRef || q.sfQuote) || 'Quote';
  const base = `AdNav_${cust}_${ref}`;
  return {
    quoteDocx: `${base}_Quote.docx`,
    quotePdf: `${base}_Quote.pdf`,
    calc: `BACKGROUND_${base}_PriceCalc.xlsx`,
    salesforce: `BACKGROUND_${base}_Salesforce_${tag(q.sfQuote) || 'quote'}.pdf`,
    gate4: `${base}_Gate4_Record.txt`,
    terms: `${base}_Terms_Check_Request.txt`,
  };
}

export function sharepointPath(q) {
  return ['US BD Operations', 'Bids (deal files)', safe(q.customerFolder || q.customer), safe(q.division || q.customer), safe(q.requestFolder)].join(' > ');
}

export function gate4Record(q, ev, version, names) {
  const c = ev.calc;
  const lines = [
    `GATE 4 RECORD: ${q.customer}, ${q.request || q.sfQuote}`,
    `Salesforce quote: ${q.sfQuote}    Quote date: ${longDate(q.quoteDate)}    Valid until: ${longDate(c.validUntil)}`,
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
  lines.push('Approvals required (fill in when received; attach or save the approving email in this folder):');
  for (const a of ev.approvals) lines.push(`  [ ] ${a.what}. Approver: ${a.who}. Approved by: ____________  Date: ________`);
  lines.push('');
  lines.push('This record was prepared before approval. It is not evidence of approval until the lines above are completed.');
  lines.push(`Any change to the quote after approval creates a new package version and needs approval again. This record is for version ${version}.`);
  lines.push('');
  lines.push(`Files: ${names.quoteDocx}, ${names.calc}. After sending, save the exact PDF sent, its attachments and the sent email here.`);
  return lines.join('\n');
}

export function filingInstructions(q, ev, names, version, extra) {
  const custF = safe(q.customerFolder || q.customer);
  const divF = safe(q.division || q.customer);
  const reqF = safe(q.requestFolder);
  const steps = [];
  steps.push(`Open ${SHAREPOINT_HOME} and click Bids (deal files) in the left menu.`);
  steps.push(`Look for the customer folder "${custF}". If it exists, open it. If it does not, click "Upload > Folder" and upload the folder "SharePoint/${custF}" from this ZIP. That creates the customer, division and request folders with all nine numbered folders and every file already in place, and you are done with filing.`);
  steps.push(`If "${custF}" exists, look for the division "${divF}" inside it. If it is missing, upload "SharePoint/${custF}/${divF}" from this ZIP into "${custF}".`);
  steps.push(`If the division exists, upload "SharePoint/${custF}/${divF}/${reqF}" into it. If a request folder with that name already exists, upload the files folder by folder instead: put each file in the numbered folder of the same name. Delete only the blank calculator and bid template copies in 06. If an earlier draft of this quote is already there, do not delete it: rename it with "NOT CURRENT " at the front of its name before this quote goes out.`);
  steps.push('Do not open or change any _TEMPLATE folder or file.');
  const files = [
    ['06 Proposal or Quote', names.quoteDocx, 'Draft quote for BD Operations review'],
    ['06 Proposal or Quote', names.calc, 'Filled US Quote Price Calculator (internal)'],
  ];
  if (extra.pdf) files.push(['06 Proposal or Quote', names.quotePdf, 'PDF of the draft quote']);
  if (extra.salesforce) files.push(['06 Proposal or Quote', names.salesforce, 'Salesforce quote (internal record, never sent to the customer)']);
  for (const d of extra.customerDocs || []) files.push(['03 Customer Request (Gate 3 trigger)', d.name, 'Received from the customer']);
  files.push(['07 Gate 4 Record and Submission', names.gate4, ev.path === 'quick' ? 'Gate 4 record with the quick-turn waiver' : 'Gate record for the full bid']);
  if (q.terms === 'customer') files.push(['05 Compliance Matrix and Exceptions', names.terms, 'Terms check request for Leah Hess and Alli Martin']);
  return { path: sharepointPath(q), steps, files, version };
}

const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function startHereHtml(q, ev, filing, emails) {
  const c = ev.calc;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Start here: ${escH(q.customer)} ${escH(q.sfQuote)}</title>
<style>body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#13202b;max-width:820px;margin:32px auto;padding:0 16px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-top:1px solid #d6e0e6;padding-top:16px}.sub{color:#4b5b66}code{background:#eef3f6;padding:1px 5px;border-radius:4px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e3e9ed;padding:6px 8px;text-align:left;vertical-align:top}.warn{background:#fff6e0;border-left:4px solid #e0a100;padding:8px 12px}.ok{background:#e8f6ee;border-left:4px solid #2e8b57;padding:8px 12px}</style></head><body>
<h1>${escH(q.customer)}: ${escH(q.request || q.sfQuote)}</h1>
<div class="sub">Salesforce quote ${escH(q.sfQuote)} &middot; ${escH(longDate(q.quoteDate))} &middot; Total ${money(c.total)} &middot; Package ${escH(filing.version)}</div>
${ev.ready ? '<p class="ok">All calculator checks pass. This package is ready for BD Operations review.</p>' : `<div class="warn"><b>Before the review goes out:</b><ul>${ev.blockers.map((b) => `<li>${escH(b.text)}</li>`).join('')}</ul></div>`}
<h2>1. Send for approval</h2>
<p>Open <code>Emails/${escH(emails[0])}</code>. It opens in Outlook as a new message to sales@adnav.us with the quote and calculator attached. Check it and press Send.</p>
${emails.slice(1).filter((e) => !/customer/i.test(e)).map((e) => `<p>Also send <code>Emails/${escH(e)}</code>.</p>`).join('')}
<h2>2. File it in SharePoint</h2>
<p>Destination: <b>${escH(filing.path)}</b></p>
<ol>${filing.steps.map((s) => `<li>${escH(s)}</li>`).join('')}</ol>
<table><tr><th>Folder</th><th>File</th><th>What it is</th></tr>${filing.files.map(([f, n, w]) => `<tr><td>${escH(f)}</td><td>${escH(n)}</td><td>${escH(w)}</td></tr>`).join('')}</table>
<h2>3. After approval</h2>
<ol><li>Save the approval email in 07 and fill in the Gate 4 record.</li><li>Export the approved Word quote to PDF (File &gt; Save as &gt; PDF). The bank letter is already in it as Attachment A.</li><li>Open <code>Emails/${escH(emails.find((e) => /customer/i.test(e)) || '')}</code>, attach the PDF and send it to the customer.</li><li>Save the PDF, its attachments and the sent email in 07 Gate 4 Record and Submission.</li><li>Match the Salesforce quote prices by hand to the Word quote.</li></ol>
<h2>Approvals this quote needs</h2><ul>${ev.approvals.map((a) => `<li>${escH(a.what)}: ${escH(a.who)}</li>`).join('')}</ul>
</body></html>`;
}

/**
 * env: { JSZip, DOMParser, XMLSerializer, bidTemplate: Uint8Array, calcTemplate: Uint8Array,
 *        toPdf?: async (docxBytes) => Uint8Array, directory: {beth, troy} }
 * attachments: { salesforcePdf?: {name, bytes}, customerDocs?: [{name, bytes}] }
 */
export async function buildPackage(q, env, attachments = {}) {
  const ev = evaluate(q);
  const version = contentHash(q);
  const names = fileNames(q);
  const { JSZip, DOMParser, XMLSerializer } = env;

  // Word quote
  const dz = await JSZip.loadAsync(env.bidTemplate);
  const doc = new DOMParser().parseFromString(await dz.file('word/document.xml').async('string'), 'application/xml');
  const hdr = new DOMParser().parseFromString(await dz.file('word/header1.xml').async('string'), 'application/xml');
  const { leftovers } = fillTemplate(doc, hdr, q, ev);
  dz.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  dz.file('word/header1.xml', new XMLSerializer().serializeToString(hdr));
  // Word recalculates page numbers in the footer on open.
  const quoteDocx = await dz.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const quoteText = documentText(doc);

  const calcXlsx = await buildCalculatorXlsx(env.calcTemplate, q, ev, env);

  let quotePdf = null, pdfError = null;
  if (env.toPdf) { try { quotePdf = await env.toPdf(quoteDocx); } catch (e) { pdfError = String(e.message || e); } }

  const pack = packOrder(ev.calc.lines);
  const sfShort = q.sfQuote || 'quote';
  const ctx = { version, sharepointPath: sharepointPath(q), customerDocs: attachments.customerDocs || [], directory: env.directory || {} };
  const emails = [];
  const att = (name, bytes, mime) => ({ name, bytes, mime });
  const rv = reviewEmail(q, ev, ctx);
  const reviewAtt = [att(names.quoteDocx, quoteDocx, MIME.docx), att(names.calc, calcXlsx, MIME.xlsx)];
  if (quotePdf) reviewAtt.push(att(names.quotePdf, quotePdf, MIME.pdf));
  for (const d of attachments.customerDocs || []) reviewAtt.push(att(d.name, d.bytes, d.mime || 'application/octet-stream'));
  emails.push({ file: `1 Review request to sales@adnav.us - ${sfShort}.eml`, ...rv, attachments: reviewAtt });
  if (q.deliveryTerm !== 'FCA' && q.shipping.status !== 'confirmed') emails.push({ file: `2 Freight request to Beth Barrett - ${sfShort}.eml`, ...freightEmail(q, ev, pack, ctx), attachments: [] });
  if (q.tax.status === 'unresolved') emails.push({ file: `3 Tax check to Troy Spier - ${sfShort}.eml`, ...taxEmail(q, ev, ctx), attachments: [] });
  emails.push({ file: `4 Quote to customer - send after approval - ${sfShort}.eml`, ...customerEmail(q, ev, ctx), attachments: quotePdf ? [att(names.quotePdf, quotePdf, MIME.pdf)] : [] });
  const emlFiles = emails.map((e) => ({ name: e.file, bytes: buildEml(e) }));

  const gate4 = gate4Record(q, ev, version, names);
  const filing = filingInstructions(q, ev, names, version, { pdf: !!quotePdf, salesforce: !!attachments.salesforcePdf, customerDocs: attachments.customerDocs });

  // ZIP
  const z = new JSZip();
  const custF = safe(q.customerFolder || q.customer) || 'Customer';
  const divF = safe(q.division || q.customer) || 'Division';
  const reqF = safe(q.requestFolder) || safe(q.sfQuote) || 'Request';
  const root = z.folder('SharePoint').folder(custF).folder(divF).folder(reqF);
  const f = Object.fromEntries(NUMBERED_FOLDERS.map((n) => [n.slice(0, 2), root.folder(n)]));
  f['06'].file(names.quoteDocx, quoteDocx);
  f['06'].file(names.calc, calcXlsx);
  if (quotePdf) f['06'].file(names.quotePdf, quotePdf);
  if (attachments.salesforcePdf) f['06'].file(names.salesforce, attachments.salesforcePdf.bytes);
  for (const d of attachments.customerDocs || []) f['03'].file(safe(d.name), d.bytes);
  f['07'].file(names.gate4, gate4.replace(/\n/g, '\r\n'));
  if (q.terms === 'customer') f['05'].file(names.terms, `Terms check request: ${q.customerTermsDoc}\r\nSend to sales@adnav.us for Leah Hess and Alli Martin. Record their result here.\r\n`);
  const em = z.folder('Emails');
  for (const e of emlFiles) em.file(e.name, e.bytes);
  z.file('START HERE.html', startHereHtml(q, ev, filing, emlFiles.map((e) => e.name)));
  const zipBytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const zipName = `${safe(q.customer)} ${safe(q.sfQuote || q.request)} quote package.zip`;

  return { ev, version, names, quoteDocx, quoteText, calcXlsx, quotePdf, pdfError, emails, emlFiles, gate4, filing, pack, zipBytes, zipName, leftovers };
}
