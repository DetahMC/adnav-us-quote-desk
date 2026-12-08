// Builds every output for a quote and the ZIP that mirrors SharePoint.
// Works in the browser and in Node: the caller passes JSZip, DOMParser,
// XMLSerializer, the two template files and (optionally) a PDF converter.
import { evaluate, contentHash, effectiveQuote, REVIEW_TO, isEstimate, hasPending } from './rules.js';
import { calculate } from './pricing.js';
import { quoteRef, deriveNames, defaultRequestTitle } from './model.js';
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
// What goes in each numbered folder (Pricing and Bid Policy section 20).
export const FOLDER_USE = {
  '01': 'Gate 1 summary', '02': 'Screening and chance of winning', '03': 'Everything the customer sent',
  '04': 'Opportunity overview and the decision to bid', '05': 'Compliance matrix and the terms check',
  '06': 'Working drafts: the quotation or estimate and the price calculator', '07': 'Gate 4 sign-off and copies of everything sent',
  '08': 'The purchase order after award', '09': 'Other emails and notes',
};
// SharePoint's drag-and-drop upload skips empty folders (Sean, 7 Dec 2026: only the numbered folders with files
// arrived). Every numbered folder that would be empty gets this short note, so all nine always arrive.
export const FOLDER_NOTE = 'What goes here.txt';
const folderNote = (name) => `${name}\r\n\r\nWhat goes here: ${FOLDER_USE[name.slice(0, 2)]}.\r\nThis note keeps the folder in place when it is uploaded to SharePoint. Leave it here.\r\n`;
export const SHAREPOINT_HOME = 'https://adnavcorp.sharepoint.us/sites/USBDOperations';

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  eml: 'message/rfc822',
};
export const safe = (s) => String(s || '').replace(/[\\/:*?"<>|#%~&{}]+/g, '-').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
const tag = (s) => safe(s).replace(/[\s-]+/g, '');
// The quote's version as the salesperson's screen worked it out. buildPackage fills in names and drops answers
// that don't apply (a Commercial deal has no flowdowns), which changes the hash of its working copy; filing
// answers and filed versions are compared with the hash of the quote itself (7 Dec 2026: a Commercial quote filed
// on 30 Nov and answered "No" downloaded as a new version, the four 06 files without any folders).
const hashOf = (q) => q._hash || contentHash(q);
// After the Approved press (Sean, 8 Dec 2026) the final quote is the same request as the review copy that was filed and
// sent for review: a version stamp of the review copy counts for the final one too.
export const sameVersion = (q, v) => { if (!v) return false; const h = hashOf(q); return v === h || (!!q.finalized && q.finalized.to === h && q.finalized.from === v); };
// Windows can't unzip a path over 260 characters (error 0x80010135), and Explorer then hands
// SharePoint empty files. Folder and file names are capped so the deepest path stays short.
export const capName = (s, n = 26) => { const t = safe(s); if (t.length <= n) return t; const cut = t.slice(0, n); return (cut.lastIndexOf(' ') > n * 0.6 ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,.;:-]+$/, ''); };
const capFile = (name, n = 32) => { const t = safe(name); const m = t.match(/^(.*?)(\.[A-Za-z0-9]{1,5})?$/); return capName(m[1], n) + (m[2] || ''); };
// Filing Guide v2 worked example: customer "L3Harris ForceX" > division "L3Harris ForceX Nashville" > request.
// Shortening never makes the division repeat the customer folder: the site keeps its name.
export const folderNames = (q) => {
  // Once filed, the folders exist in SharePoint under the names they were filed with. A new version goes into
  // those same folders, even when the change alters a name (Sean, 4 Dec: 1 unit changed to 2 units).
  const f = q.filed && q.filed.folders;
  if (f && f.cust && f.req && (sameVersion(q, filedHash(q)) || filingWhere(q) === 'revision')) return { ...f };
  // Filing Guide v2 step 2: the customer folder is the customer's full legal name, never shortened (4 Dec 2026).
  // Path length is saved in the request folder, the file names and the ZIP name instead; pathCheck() warns if
  // a path would still be too long for Windows to unzip.
  // The site folder is built from that same customer folder plus the ship-to city, so the two can never
  // differ (Sean, 4 Dec 2026: "Applied Physical Sciences Corp" with a Pawcatuck ship-to came out as
  // "Applied Physical Sciences" > "Applied Physical Sciences Corp").
  const cust = safe(q.customerFolder || q.customer) || 'Customer';
  const town = q.shipTo && q.shipTo.city ? safe(String(q.shipTo.city).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())) : '';
  // Sean, 4 Dec 2026: the site folder is the customer folder plus the ship-to city, period. A stored or typed
  // division name is used only when there is no ship-to city.
  const div = town ? `${cust} ${town}` : safe(q.division || q.customer) || 'Division';
  return { cust, div, req: capName(q.requestFolder, 36) || capName(quoteRef(q), 36) || 'Request' };
};

export const zipNameOf = (q) => `${capName(quoteRef(q), 16)}.zip`;
// Windows' own unzip (Extract All) stops at 260 characters, counted from the drive: C:\Users\<name>\Downloads\
// <ZIP name>\ comes in front of every path inside the download. Above PATH_WARN the File step says so plainly
// and the salesperson can shorten the customer folder name or unzip into a short folder.
export const PATH_WARN = 255; // Windows' limit is 259 characters; the estimate already assumes a long user name
const DOWNLOADS = 'C:\\Users\\firstname.lastname\\Downloads\\';
export function pathCheck(q, approved = false) {
  q = deriveNames({ ...q, shipTo: { ...(q.shipTo || {}) }, _hash: hashOf(q) }); // the same names the download gets
  const n = folderNames(q);
  const names = fileNames(q);
  // Each numbered folder with the longest name it can hold (a customer file is cut to 32 characters plus its extension).
  const F = Object.fromEntries(NUMBERED_FOLDERS.map((x) => [x.slice(0, 2), x]));
  const doc = 'x'.repeat(32 + 5);
  // The copies of what went to the customer (quotation PDF, bank letter) are in 07 only once it is approved;
  // before that they are saved later with the separate, shallow "07" download on the Send step.
  const pairs = [['03', doc], ['09', doc], ['06', names.quoteDocx], ['06', names.calc], ['06', names.salesforce], ['07', names.gate4], ['05', names.terms]];
  if (approved) pairs.push(['07', names.pdf07], ['07', names.bank07]);
  const inside = [n.cust, n.div, n.req].join('/').length + Math.max(...pairs.map(([k, f]) => 1 + F[k].length + 1 + f.length));
  // A second download of the same ZIP is saved as "Q-030370 (1).zip" and unzips into "Q-030370 (1)".
  const total = DOWNLOADS.length + zipNameOf(q).replace(/\.zip$/, '').length + ' (1)'.length + 1 + inside;
  return { inside, total, long: total > PATH_WARN };
}

// Filing Guide v2 step 6: AdNav_<customer>_<request>_Quote.docx; an estimate is never called a quote.
export const docWord = (q) => (isEstimate(q) ? 'Estimate' : 'Quote');
export const docNoun = (q) => (isEstimate(q) ? 'budgetary estimate' : 'quotation');
// Where the download goes in Bids (deal files), from the one question on the File and approve step.
// 'newCustomer': no customer folder yet; 'site': the customer folder exists (the download is the site
// folder holding the request, so it works whether or not the site folder is there yet);
// 'revision': this request is already filed. ('newSite' from 4 Dec morning reads as 'site'.) Older quotes stored two yes/no answers.
// Once the files are in SharePoint, the Desk remembers that version (q.filed, or q.done.folders on quotes
// filed before 4 Dec evening). Any change after that is a new version of a filed request: no question asked.
// An answer picked on this version (f.at) wins; 'ask' means the salesperson said it is not a new version.
export const filedHash = (q) => (q.filed && q.filed.hash) || (q.done && q.done.folders) || '';
export function filingWhere(q) {
  const f = q.filing || {};
  const h = hashOf(q);
  const filed = filedHash(q);
  const fresh = !filed || sameVersion(q, filed) || sameVersion(q, f.at);
  if (f.where && fresh) return f.where === 'ask' ? '' : f.where;
  if (filed && !sameVersion(q, filed)) return 'revision';
  if (q.filed && q.filed.where) return q.filed.where;
  if (f.where) return f.where === 'ask' ? '' : f.where;
  if (f.revision) return 'revision';
  if (f.newCustomer === true) return 'newCustomer';
  if (f.newCustomer === false) return 'site';
  return '';
}
// A new version of a filed request (Sean, 4 Dec): the working files in 06 keep their names, so dragging
// them in replaces the old drafts (SharePoint keeps the old ones in its version history). What went to the
// customer is never replaced: the copies for 07, the Gate 4 record and a terms check get "_v2", "_v3"...
export const versionNo = (q) => (filingWhere(q) === 'revision' ? ((q.filed && q.filed.n) || 1) + 1 : (q.filed && q.filed.n) || 1);
export function fileNames(q) {
  const v = versionNo(q);
  const d = v > 1 ? `_v${v}` : '';
  const cust = tag(q.customerFolder || q.customer).slice(0, 16) || 'Customer';
  const ref = tag(q.customerRef || q.sfQuote || q.deskRef).slice(0, 14) || 'Request';
  const base = `AdNav_${cust}_${ref}`;
  // The review copy while a price or net terms wait for approval: its own names, so the final files never replace it
  // in 06 and it is marked NOT CURRENT there instead (Filing Guide v2, 06 naming habits).
  const p = hasPending(q) ? '_PENDING' : '';
  const bank = `Attachment A - AdNav ${capName(q.customerFolder || q.customer, 24) || 'Customer'} ${safe(quoteRef(q))} Bank Letter JPMorgan`;
  return {
    quoteDocx: `${base}_${docWord(q)}${p}.docx`,
    quotePdf: `${base}_${docWord(q)}${p}.pdf`,
    calc: `BACKGROUND_${base}_PriceCalc${p}.xlsx`,
    salesforce: `BACKGROUND_${base}_Salesforce.pdf`,
    gate4: `${base}_Gate4_Record${d}.txt`,
    bankLetter: `${bank}.pdf`,
    pdf07: `${base}_${docWord(q)}${d}.pdf`,
    bank07: `${bank}${d}.pdf`,
    sentEmail: `${base}_Sent_to_customer${d}.eml`,
    terms: `${base}_Terms_Check_Request${d}.eml`,
  };
}

export function sharepointPath(q) {
  const n = folderNames(q);
  return ['US BD Operations', 'Bids (deal files)', n.cust, n.div, n.req].join(' > ');
}

export function gate4Record(q, ev, version, names) {
  const c = ev.calc;
  const lines = [
    `GATE 4 RECORD: ${q.customer}, ${q.request || quoteRef(q)}`,
    isEstimate(q) ? `Reference: ${quoteRef(q)}${q.sfQuote ? '' : ' (no Salesforce quote yet)'}    Estimate date: ${longDate(q.quoteDate)}    Budgetary estimate only, not an offer` : `Quote number: ${quoteRef(q)}${q.sfQuote ? '' : ' (no Salesforce quote yet)'}    Quote date: ${longDate(q.quoteDate)}    Valid until: ${longDate(c.validUntil)}`,
    `Total: ${money(c.total)}    Package version: ${version}`,
    '',
  ];
  if (ev.path === 'quick') {
    lines.push(`Path: quick-turn ${docNoun(q)}.`);
    lines.push(`Gates 1 to 3 waived. Reason: ${isEstimate(q) ? 'budgetary estimate' : 'quotation'} for catalog commercial products priced from the US Quote Price Calculator on ${q.terms === 'agreed' ? 'terms already agreed with the customer' : q.terms === 'customer' ? "the customer's terms, after the terms check" : 'our standard terms'}, with no development, services, data deliverable or new certification (US Pricing and Bid Policy v2, section 16).`);
  } else {
    lines.push(`Not a quick-turn ${docNoun(q)}: ${ev.fullReasons.join('; ')}. Not built in the Quote Desk: BD Operations runs it with the opportunity owner (Policy v2 section 16).`);
  }
  lines.push('');
  lines.push('Approval required (fill in when received; attach or save the approving email in this folder):');
  const recs = (q.approvals || []).filter((a) => a.hash === version);
  ev.approvals.forEach((a, i) => {
    const r = recs.find((x) => x.key === approvalKey(a, i));
    lines.push(r ? `  [x] ${a.what}. Approved by ${r.by || '(name not recorded)'} on ${longDate(r.date)}${r.evidence ? ' (' + r.evidence + ')' : ''}.` : `  [ ] ${a.what}. Approver: ${a.who}. Approved by: ____________  Date: ________`);
  });
  const fin = q.finalized && q.finalized.to === version ? q.finalized : null;
  if (fin) {
    lines.push(`  Sent for review as version ${fin.from}, marked PENDING APPROVAL. Approved, and made final as this version:`);
    for (const it of fin.items || []) lines.push(it.terms ? `    - Net terms ${it.terms}: approved by ${it.result} (Finance)` : it.result === 'declined' ? `    - ${it.part}: special price ${money(it.asked)} not approved; today's price stands` : `    - ${it.part}: special price ${money(it.result)} approved by Mike Cohen${it.result !== it.asked ? ` (asked: ${money(it.asked)})` : ''}`);
  }
  if ((ev.checks || []).length) { lines.push('  Within that approval, BD Operations gets or confirms:'); for (const c of ev.checks) lines.push(`    - ${c.what}: ${c.who}${c.have ? ' (named: ' + c.have + ')' : ''}`); }
  lines.push('');
  lines.push(recs.length >= ev.approvals.length ? 'All approvals above were recorded in the US Quote Desk against this exact version. Save the approving emails in this folder.' : 'This record is not evidence of approval until every line above is completed. Save the approving emails in this folder.');
  lines.push(`Any change to the ${docNoun(q)} after approval creates a new package version and needs approval again. This record is for version ${version}.`);
  lines.push('');
  lines.push(`Files: ${names.quoteDocx}, ${names.calc}. After sending, save the exact PDF sent, its attachments, the sent email and the BD Operations approval email here, the same day (Policy v2 section 20).`);
  return lines.join('\n');
}

/** Stable key for an approval line, so a recorded approval matches its line. */
export function approvalKey(a, i) { return i === 0 ? 'bdops' : i === 1 ? 'gate4' : 'x:' + a.what.slice(0, 48); }
export function isApproved(q, ev, version) {
  const recs = (q.approvals || []).filter((a) => a.hash === version);
  return ev.approvals.every((a, i) => recs.some((r) => r.key === approvalKey(a, i)));
}

export function filingInstructions(q, ev, names, version, extra) {
  const { cust: custF, div: divF, req: reqF } = folderNames(q);
  const f = q.filing || {};
  const steps = [];
  steps.push(`Open ${SHAREPOINT_HOME} and click Bids (deal files) in the left menu.`);
  const where = filingWhere(q);
  if (where === 'revision') {
    steps.push(`Open ${custF} > ${divF} > ${reqF} > 06 Proposal or Quote. This request is already filed, so only the working files change.`);
    steps.push('Unzip the download and drag its files into 06 Proposal or Quote. When SharePoint says the file already exists, click Replace. SharePoint keeps the old draft in its version history.');
    if ((ev.termsCheck || []).length) steps.push(`Drag the download's "05 Compliance Matrix and Exceptions" folder into ${reqF}.`);
    steps.push('Folder 07 is never replaced: the Send step gives this version its own copies there.');
  } else if (where === 'newCustomer') {
    steps.push(`Unzip the download and drag the "${custF}" folder into Bids (deal files). It holds "${divF}", the request "${reqF}" and the nine numbered folders, already filled.`);
  } else {
    if (divF === custF) steps.push(`Open "${custF}" and drag in the "${reqF}" folder from inside the download.`);
    else steps.push(`Open "${custF}". If "${divF}" is there, open it and drag in the "${reqF}" folder from inside the download. If it is not there, drag in the whole "${divF}" folder.`);
  }
  if (where !== 'newCustomer') steps.push(`If the customer folder in SharePoint is not named exactly "${custF}", use the existing folder and tell BD Operations the name you used.`);
  steps.push('Never open, rename or type in a _TEMPLATE folder or file.');
  const files = [
    ['06 Proposal or Quote', names.quoteDocx, `The ${docNoun(q)} (Word)`],
    ['06 Proposal or Quote', names.calc, 'Filled price calculator (internal, never sent)'],
  ];
  if (extra.pdf) files.push(['06 Proposal or Quote', names.quotePdf, `The ${docNoun(q)} (PDF)`]);
  if (extra.salesforce) files.push(['06 Proposal or Quote', names.salesforce, 'Salesforce quote (internal record, never sent to the customer)']);
  for (const d of extra.customerDocs || []) files.push(['03 Customer Request (Gate 3 trigger)', capFile(d.name), 'Received from the customer']);
  for (const d of extra.correspondence || []) files.push(['09 Correspondence', capFile(d.name), 'Email kept for the record']);
  files.push(['07 Gate 4 Record and Submission', names.gate4, 'Gate 4 record with the quick-turn waiver of Gates 1 to 3 (save the BD Operations approval email here too)']);
  if ((ev.termsCheck || []).length) files.push(['05 Compliance Matrix and Exceptions', names.terms, 'Terms check request for Leah Hess and Alli Martin (save their result here too)']);
  if (extra.sent) {
    files.push(['07 Gate 4 Record and Submission', names.pdf07, `Copy of the ${docNoun(q)} exactly as sent`]);
    if (extra.bankLetter) files.push(['07 Gate 4 Record and Submission', names.bank07, 'Attachment A as sent']);
  }
  if (q.tax && q.tax.status === 'exempt') steps.push(`Save ${q.customer}'s sales tax exemption certificate in 03 Customer Request (Gate 3 trigger), and send a copy to Elizabeth Gomez and Troy Spier (Policy v2 section 6).`);
  return { path: sharepointPath(q), steps, files, version };
}

/** The terms check request as an Outlook draft, with the customer's documents attached. */
export function termsCheckEml(q, attachments = {}, ctx = {}) {
  const e = termsCheckEmail(q, { ...ctx, customerDocs: attachments.customerDocs || [] });
  return buildEml({ ...e, attachments: (attachments.customerDocs || []).map((d) => ({ name: d.name, bytes: d.bytes, mime: !d.mime || /^message\//i.test(d.mime) ? 'application/octet-stream' : d.mime })) });
}

const paymentLabel = (t) => (/^Net \d+/.test(t || '') ? t : 'prepayment');

const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Policy v2 section 15: Salesforce opportunity name "[TAG] customer or program, product and quantity".
export const MISSION_TAGS = { defense: ['FIRES', 'UAS', 'CUAS', 'LAND', 'NGC2', 'MARITIME'], commercial: ['MINING', 'ENERGY', 'RAIL', 'MARINE', 'AERO', 'COMM'] };
export function opportunityName(q, calc) {
  const m = calc.lines[0];
  const qty = m ? calc.lines.filter((l) => l.part === m.part).reduce((s, l) => s + (l.qty || 0), 0) : 0;
  return `[${q.missionTag || 'TAG'}] ${q.program || q.customer}${m ? `, ${m.desc || m.part} ${qty}` : ''}`;
}
export function startHereHtml(q, ev, filing, emails) {
  const c = ev.calc;
  const est = isEstimate(q);
  const noun = docNoun(q);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Start here: ${escH(q.customer)} ${escH(quoteRef(q))}</title>
<style>body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#13202b;max-width:820px;margin:32px auto;padding:0 16px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-top:1px solid #d6e0e6;padding-top:16px}.sub{color:#4b5b66}code{background:#eef3f6;padding:1px 5px;border-radius:4px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e3e9ed;padding:6px 8px;text-align:left;vertical-align:top}.warn{background:#fff6e0;border-left:4px solid #e0a100;padding:8px 12px}.ok{background:#e8f6ee;border-left:4px solid #2e8b57;padding:8px 12px}</style></head><body>
<h1>${escH(q.customer)}: ${escH(q.request || quoteRef(q))}</h1>
<div class="sub">${est ? 'Budgetary estimate' : 'Quotation'} &middot; ${q.sfQuote ? 'Salesforce quote ' + escH(q.sfQuote) : 'Reference ' + escH(quoteRef(q))} &middot; ${escH(longDate(q.quoteDate))} &middot; Total ${money(c.total)} &middot; Package ${escH(filing.version)}</div>
${ev.ready ? `<p class="ok">Nothing left on the "Still to finish" list. This package is ready for BD Operations review.</p>` : `<div class="warn"><b>Still to finish before the review goes out:</b><ul>${ev.blockers.map((b) => `<li>${escH(b.text)}</li>`).join('')}</ul></div>`}
<h2>1. Check it</h2>
<p>Read every line of the ${noun} and the price calculator. The Desk fills in the document; the person sending it is still responsible for what it says.</p>
<h2>2. File it in SharePoint</h2>
<p>Destination: <b>${escH(filing.path)}</b></p>
<ol>${filing.steps.map((s) => `<li>${escH(s)}</li>`).join('')}</ol>
<table><tr><th>Folder</th><th>File</th><th>What it is</th></tr>${filing.files.map(([f, n, w]) => `<tr><td>${escH(f)}</td><td>${escH(n)}</td><td>${escH(w)}</td></tr>`).join('')}</table>
<h2>3. Send it to BD Operations for review</h2>
<p>Open <code>Emails/${escH(emails[0])}</code>. It opens in Outlook as a new message to ${REVIEW_TO} with the package attached. ${filing.files.some(([f, n]) => f.startsWith('03') && /\.(eml|msg)$|^Customer email /i.test(n)) ? "The customer's email is already attached. Check it" : "<b>Attach the customer's original email</b> (add it on the Customer step and the Desk attaches it), check it"} and press Send. Nothing goes to the customer until BD Operations replies in writing that it is approved. If there is no answer within an hour, call.</p>
${emails.slice(1).filter((e) => !/customer/i.test(e)).map((e) => `<p>Also send <code>Emails/${escH(e)}</code>.</p>`).join('')}
<h2>4. After approval, the same day</h2>
<ol><li>Save the approval email in 07 and fill in the Gate 4 record.</li><li>Save the approved Word ${noun} as a PDF (File &gt; Save as &gt; PDF).${est ? ' A budgetary estimate goes without the bank letter.' : ' The bank letter is already in it as Attachment A.'}</li><li>Send the PDF${est ? '' : ' and the bank letter'} to the customer in your own email. A draft is in <code>Emails/${escH(emails.find((e) => /customer/i.test(e)) || '')}</code> if you want it.</li><li>Save the PDF, every attachment and the sent email in 07 Gate 4 Record and Submission. Not filed is a violation of the policy.</li></ol>
<h2>5. Update Salesforce by hand, the same day</h2>
<ol><li>Each line: set the quantity, and the unit price to the unit price on the ${noun}. If Salesforce applies a quantity price break, raise its price to the ${noun}'s unit price.</li><li>Shipping: add it as a line at ${q.deliveryTerm === 'FCA' ? '$0 (FCA, no shipping line)' : money(c.shippingQuoted)}.</li><li>Sales or use tax: leave it out of Salesforce.</li><li>Total: the Salesforce quote and the opportunity must both read ${money(Math.round((c.total - (c.tax || 0)) * 100) / 100)} (the total without tax).</li><li>Reference: the Salesforce quote number is the Reference on the ${noun}${q.sfQuote ? ` (${escH(q.sfQuote)})` : ': create one and reissue with it'}.</li><li>If the ${noun} is revised and sent again, update Salesforce again.</li></ol>
<h2>Approvals this ${noun} needs</h2><ul>${ev.approvals.map((a) => `<li>${escH(a.what)}: ${escH(a.who)}</li>`).join('')}</ul>${(ev.checks || []).length ? `<p>BD Operations also gets or confirms:</p><ul>${ev.checks.map((a) => `<li>${escH(a.what)}: ${escH(a.who)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}

/** Budgetary estimate: one table per extra quantity the customer asked about. */
export function estimateScenarios(q) {
  if (!isEstimate(q)) return [];
  const t = q.tax || {};
  const ship0 = Number((q.shipping && q.shipping.amount) || 0);
  const frac = ship0 > 0 && typeof t.shippingTaxedAmount === 'number' ? t.shippingTaxedAmount / ship0 : (t.shippingTaxable ? 1 : 0);
  return (q.extraQtys || []).filter((x) => Number(x.qty) > 0).map((x) => {
    const amount = q.deliveryTerm === 'FCA' ? '' : (x.shipping && x.shipping.amount) || '';
    const qq = { ...q, lines: (q.lines || []).map((l) => ({ ...l, qty: Number(x.qty) })), shipping: { ...q.shipping, ...(x.shipping || {}), amount }, tax: { ...t, shippingTaxedAmount: Math.round(Number(amount || 0) * frac * 100) / 100 } };
    return { qty: Number(x.qty), q: qq, calc: calculate(qq) };
  });
}

/**
 * env: { JSZip, DOMParser, XMLSerializer, bidTemplate: Uint8Array, estimateTemplate: Uint8Array, calcTemplate: Uint8Array,
 *        toPdf?: async (docxBytes) => Uint8Array }
 * attachments: { salesforcePdf?: {name, bytes}, customerDocs?: [{name, bytes}] }
 */
// The review copy's mark (Sean, 8 Dec 2026): a red PENDING APPROVAL watermark across every page, the way Word draws
// one, in the header. No word of the template changes, and the final quote, made by the Approved press, has none.
const PENDING_MARK = '<w:r><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/><v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/><v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/></v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype><v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:494pt;height:82pt;rotation:315;z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="#C00000" stroked="f"><v:fill opacity=".3"/><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="PENDING APPROVAL"/><w10:wrap anchorx="margin" anchory="margin"/></v:shape></w:pict></w:r>';
export function pendingWatermark(xml) {
  const m = xml.match(/<w:p(\s[^>]*)?\/>\s*<\/w:hdr>\s*$/);
  if (m) return xml.slice(0, m.index) + `<w:p${m[1] || ''}>${PENDING_MARK}</w:p></w:hdr>`;
  return xml.replace(/<\/w:hdr>\s*$/, `<w:p>${PENDING_MARK}</w:p></w:hdr>`);
}
export async function buildPackage(q, env, attachments = {}) {
  const version = contentHash(q);
  // Folder and request names are always filled, even if the caller skipped them.
  q = effectiveQuote(deriveNames({ ...q }));
  // A request title the Desk wrote for a quotation is rewritten for an estimate, which is never called a quote.
  if (isEstimate(q) && q.request && q.request === defaultRequestTitle({ ...q, docType: 'quotation' })) q = { ...q, request: defaultRequestTitle(q) };
  q = { ...q, _hash: version };
  const ev = evaluate(q);
  const names = fileNames(q);
  const { JSZip, DOMParser, XMLSerializer } = env;

  // Word document: Bid Template v2 for a quotation, Budgetary Estimate Template v1 for an estimate.
  const est = isEstimate(q);
  const dragZ = await JSZip.loadAsync(est ? env.estimateTemplate : env.bidTemplate);
  const doc = new DOMParser().parseFromString(await dragZ.file('word/document.xml').async('string'), 'application/xml');
  const hdr = new DOMParser().parseFromString(await dragZ.file('word/header1.xml').async('string'), 'application/xml');
  const scenarios = estimateScenarios(q);
  const { leftovers } = fillTemplate(doc, hdr, q, ev, { bankLetterName: names.bankLetter, scenarios });
  // No red or green proofing squiggles when the quote is opened in Word: product
  // names, part numbers and CAGE codes are not dictionary words.
  const sx = dragZ.file('word/settings.xml');
  if (sx) {
    let st = await sx.async('string');
    if (!/<w:hideSpellingErrors\/>/.test(st)) st = st.replace(/(<w:settings\b[^>]*>)/, '$1<w:hideSpellingErrors/><w:hideGrammaticalErrors/>');
    dragZ.file('word/settings.xml', st);
  }
  dragZ.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  dragZ.file('word/header1.xml', hasPending(q) ? pendingWatermark(new XMLSerializer().serializeToString(hdr)) : new XMLSerializer().serializeToString(hdr));
  // Word recalculates page numbers in the footer on open.
  const quoteDocx = await dragZ.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const quoteText = documentText(doc);

  const calcXlsx = await buildCalculatorXlsx(env.calcTemplate, q, ev, env);

  let quotePdf = null, pdfError = null;
  if (env.toPdf) { try { quotePdf = await env.toPdf(quoteDocx); } catch (e) { pdfError = String(e.message || e); } }

  const pack = quotePacking(ev.calc.lines.filter((l) => l.entry), q.boxesManual);
  const sfShort = quoteRef(q);
  const ctx = { version, sharepointPath: sharepointPath(q), customerDocs: attachments.customerDocs || [], directory: env.directory || {} };
  const emails = [];
  const att = (name, bytes, mime) => ({ name, bytes, mime });
  const rv = reviewEmail(q, ev, { ...ctx, scenarios });
  const reviewAtt = [att(names.quoteDocx, quoteDocx, MIME.docx), att(names.calc, calcXlsx, MIME.xlsx)];
  if (quotePdf) reviewAtt.push(att(names.quotePdf, quotePdf, MIME.pdf));
  // A message/rfc822 part may not be base64-encoded (RFC 2046 5.2.1), so a forwarded .eml goes as a plain file:
  // Outlook still opens it as an email from its name.
  const custMime = (d) => (!d.mime || /^message\//i.test(d.mime) ? 'application/octet-stream' : d.mime);
  for (const d of attachments.customerDocs || []) reviewAtt.push(att(d.name, d.bytes, custMime(d)));
  emails.push({ file: `1 Review request to ${REVIEW_TO} - ${sfShort}.eml`, ...rv, attachments: reviewAtt });
  // A budgetary estimate carries no bank letter (Policy v2 section 9, Filing Guide v2 step 9).
  const bankLetter = est ? null : env.bankLetter;
  const approved = isApproved(q, ev, version);
  const custAtt = [];
  if (quotePdf) custAtt.push(att(names.quotePdf, quotePdf, MIME.pdf));
  if (bankLetter) custAtt.push(att(names.bankLetter, bankLetter, MIME.pdf));
  const custMail = { file: `2 ${est ? 'Estimate' : 'Quotation'} to customer - ${approved ? 'approved, ready to send' : 'send after approval'} - ${sfShort}.eml`, ...customerEmail(q, ev, ctx), attachments: custAtt };
  emails.push(custMail);
  const emlFiles = emails.map((e) => ({ name: e.file, bytes: buildEml(e) }));

  const gate4 = gate4Record(q, ev, version, names);
  const filing = filingInstructions(q, ev, names, version, { pdf: !!quotePdf, salesforce: !!attachments.salesforcePdf, customerDocs: attachments.customerDocs, correspondence: attachments.correspondence, sent: approved && !!quotePdf, bankLetter: !!bankLetter });

  // ZIP: everything (the side panel's All files), and the one folder to drag into SharePoint.
  const z = new JSZip();
  const { cust: custF, div: divF, req: reqF } = folderNames(q);
  const fillRequest = (root, revision = false) => {
  const f = Object.fromEntries(NUMBERED_FOLDERS.map((n) => [n.slice(0, 2), root.folder(n)]));
  f['06'].file(names.quoteDocx, quoteDocx);
  f['06'].file(names.calc, calcXlsx);
  if (quotePdf) f['06'].file(names.quotePdf, quotePdf);
  if (attachments.salesforcePdf) f['06'].file(names.salesforce, attachments.salesforcePdf.bytes);
  // A new version: what the customer sent is already filed from the first version.
  if (!revision) for (const d of attachments.customerDocs || []) f['03'].file(capFile(d.name), d.bytes);
  if (!revision) for (const d of attachments.correspondence || []) f['09'].file(capFile(d.name), d.bytes);
  f['07'].file(names.gate4, gate4.replace(/\n/g, '\r\n'));
  if (approved && quotePdf) {
    // Copies of exactly what goes to the customer (filing guide step 8).
    f['07'].file(names.pdf07, quotePdf);
    if (bankLetter) f['07'].file(names.bank07, bankLetter);
  }
  if ((ev.termsCheck || []).length) f['05'].file(names.terms, termsCheckEml(q, attachments, ctx));
  for (const n of NUMBERED_FOLDERS) if (!root.file(new RegExp('^' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/')).length) f[n.slice(0, 2)].file(FOLDER_NOTE, folderNote(n));
  };
  fillRequest(z.folder(custF).folder(divF).folder(reqF));
  const where = filingWhere(q);
  const dragDir = new JSZip();
  if (where === 'revision') {
    // A new version (Sean, 4 Dec): the working files on their own, to drop into 06 and replace the old drafts.
    // 07 gets this version's own copies from the Send step; a new terms check keeps its 05 folder.
    dragDir.file(names.quoteDocx, quoteDocx);
    dragDir.file(names.calc, calcXlsx);
    if (quotePdf) dragDir.file(names.quotePdf, quotePdf);
    if (attachments.salesforcePdf) dragDir.file(names.salesforce, attachments.salesforcePdf.bytes);
    if ((ev.termsCheck || []).length) dragDir.folder(NUMBERED_FOLDERS.find((n) => n.startsWith('05'))).file(names.terms, termsCheckEml(q, attachments, ctx));
  } else fillRequest(where === 'newCustomer' ? dragDir.folder(custF).folder(divF).folder(reqF) : dragDir.folder(divF).folder(reqF));
  const dragZip = await dragDir.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const dragTop = where === 'newCustomer' ? custF : where === 'revision' ? reqF : divF;
  const em = z.folder('Emails');
  for (const e of emlFiles) em.file(e.name, e.bytes);
  z.file('START HERE.html', startHereHtml(q, ev, filing, emlFiles.map((e) => e.name)));
  const zipBytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const zipName = zipNameOf(q);

  return { ev, scenarios, version, names, quoteDocx, quoteText, calcXlsx, quotePdf, pdfError, emails, emlFiles, gate4, filing, pack, zipBytes, zipName, dragZip, dragTop, leftovers, approved };
}
