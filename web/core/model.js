// The quote record. Salesforce uploads and manual entry both produce this
// shape, and every output (Word, Excel, emails, filing) reads only from it.
import { normalizeDelivery, normalizePayment, parseCityLine, cleanCountry, phoneInCountry } from './salesforce.js';
import { DEFAULT_RATES, longDate, productName } from './pricing.js';

export function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function newQuote(settings = {}) {
  return {
    id: 'q_' + Math.random().toString(36).slice(2, 10),
    createdAt: new Date().toISOString(),
    source: 'manual',            // 'salesforce' | 'manual'
    sourceFileName: '',
    deskRef: 'AN-' + todayISO().slice(2).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(), // our own quote number when there is no Salesforce quote
    sfQuote: '', sfIssued: '', sfPaymentRaw: '', sfShippingRaw: '', sfShipping: [], sfTax: null, sfSubtotal: null,
    customer: '',                // legal name on the quote ("Prepared For")
    customerFolder: '',          // SharePoint customer folder
    division: '',                // SharePoint division folder
    requestFolder: '',           // SharePoint request folder
    existingRequest: false,      // request folder already exists in SharePoint
    contact: { name: '', title: '', email: '', phone: '' },      // bill-to person: the quote is addressed and emailed to them
    shipContact: { name: '', title: '', email: '', phone: '' },  // person at the ship-to address (same as contact unless billed elsewhere)
    billTo: { company: '', street: [], city: '', state: '', zip: '', country: 'United States', phone: '' },
    shipTo: { company: '', street: [], city: '', state: '', zip: '', country: 'United States', phone: '' },
    customerRef: '',             // customer's own reference / RFQ number
    request: '',                 // request title shown on the quote
    requestDate: '',
    responseDue: '',
    program: '',
    dpas: '',
    quoteDate: todayISO(),
    preparedBy: settings.preparedBy || '',
    accountManager: settings.accountManager || { name: '', title: '', email: '', phone: '' },
    secondContact: settings.secondContact || { name: '', title: '', email: '' },
    dealType: '',                // 'defense' | 'commercial': always the salesperson's own choice
    commercialReason: '',        // why defense wording in the request does not apply (goes to BD Operations)
    docType: '',                 // 'quotation' | 'estimate': always the salesperson's own choice (Policy v2 section 7)
    deliveryTerm: '',            // 'FCA' | 'CPT' | 'FOBO' | 'DAP' | 'FOBD': from Salesforce, or chosen; never assumed
    deliveryTermSource: '',
    deliveryDoc: '',             // the customer document that requires FOB Origin, DAP or FOB Destination (Policy v2 section 5)
    shipVia: '',
    paymentTerms: 'Prepay',      // Policy v2 section 10: prepayment is the default
    paymentApprover: '',         // the person in Finance who approved net terms (any length)
    costOfMoneyBy: '',           // Troy Spier or Mike Cohen, only when they direct a cost of money charge
    feeDefault: '',
    feeSetBy: '',
    lines: [],
    boxesManual: null,           // [{box, count}] when the salesperson corrects the packaging guide's boxes
    shipping: { status: 'unresolved', amount: '', source: '', note: '' }, // 'confirmed' | 'estimate' | 'unresolved'
    tax: { status: 'unresolved', amount: '', source: '', note: '', rate: null }, // 'confirmed' | 'exempt' | 'not-collected' | 'wording' | 'unresolved'
    rates: { ...DEFAULT_RATES, ...(settings.rates || {}) },
    leadTimeOn: false,           // Lead time row in either template: include or leave out (Sean, 2 Dec 2026)
    leadTimeText: '',            // weeks after receipt of order, per product (from Chuck Matheny or Elizabeth Gomez)
    extraQtys: [],               // budgetary estimate only: more quantities the customer asked about, one table each [{qty, shipping}]
    terms: '',                   // 'standard' | 'agreed' | 'customer': always chosen, never assumed
    standardTermsReason: '',     // why their terms named in the request do not apply
    shipCost: '',                // what the shipment costs us, when the FedEx account rate is not available (CA, IL, MA, MI)
    taxExempt: 'no',             // 'yes' only when the customer has sent its exemption certificate (Policy v2 section 6)
    evidence: {},                // what their documents say, by source (evidence.js)
    answered: {},
    agreedTerms: '', agreedTermsDate: '',
    customerTermsDoc: '',
    exceptions: [],              // [{clause, change, reason}]
    flowdowns: '',               // '' = none
    prototype: false, prototypeProduct: '',
    nonCatalog: false,           // development, services, data deliverable, new certification, RFP...
    nonCatalogReason: '',
    approvals: [],               // [{gate, by, date, evidence, hash}]
    notes: '',
  };
}

export function fromSalesforce(fields, fileName, settings = {}) {
  const q = newQuote(settings);
  q.source = 'salesforce';
  q.sourceFileName = fileName || '';
  q.sfQuote = fields.sfQuote || '';
  q.sfIssued = fields.issued || '';
  q.sfPaymentRaw = fields.paymentTermsRaw || '';
  q.sfShippingRaw = [fields.shippingTermsRaw, fields.shippingVia].filter(Boolean).join(' via ');
  q.sfShipping = fields.sfShipping || [];
  q.sfTax = fields.sfTax ?? null;
  q.sfSubtotal = fields.sfSubtotal ?? null;
  q.customer = fields.customerName || '';
  q.contact.name = fields.contactName || '';
  const bill = fields.billTo || {};
  const ship = fields.shipTo || {};
  // The street is what follows the company line on each block (the contact and legal name lines come off).
  const after = (body, name) => { const b = (body || []).slice(); const i = b.indexOf(name); return i >= 0 ? b.slice(i + 1) : b.slice(1); };
  const billCo = fields.billCompany || q.customer; const shipCo = fields.shipCompany || q.customer;
  const billAt = Math.max((bill.body || []).indexOf(billCo), (bill.body || []).indexOf(shipCo));
  const billStreet = billAt >= 0 ? bill.body.slice(billAt + 1) : (bill.body || []).slice(1);
  q.billTo = { company: billCo, street: billStreet, city: bill.city || '', state: bill.state || '', zip: bill.zip || '', country: bill.country || 'United States', phone: bill.phone || '' };
  q.shipTo = { company: shipCo, street: after(ship.body, shipCo), city: ship.city || '', state: ship.state || '', zip: ship.zip || '', country: ship.country || 'United States', phone: ship.phone || '' };
  if (fields.shipContactName && fields.shipContactName !== q.contact.name) q.shipContact = { ...(q.shipContact || {}), name: fields.shipContactName, phone: ship.phone || '' };
  else if (fields.shipContactName && ship.phone) q.contact.phone = q.contact.phone || ship.phone;
  q.deliveryTerm = normalizeDelivery(fields.shippingTermsRaw) || '';
  q.deliveryTermSource = q.deliveryTerm ? `Salesforce quote: "${fields.shippingTermsRaw}"` : '';
  q.shipVia = fields.shippingVia || '';
  q.paymentTerms = normalizePayment(fields.paymentTermsRaw) || 'Prepay';
  q.paymentTermsSource = normalizePayment(fields.paymentTermsRaw) ? `Salesforce quote: "${fields.paymentTermsRaw}"` : '';
  q.lines = (fields.lines || []).map((l) => ({ part: l.part, desc: l.desc, qty: l.qty, specialPrice: '', approver: '', fee: '', accessory: null, sfUnit: l.sfUnit, sfDisc: l.sfDisc }));
  deriveNames(q);
  return q;
}

/** A quote started from the customer's own email (see intake.js). */
export function fromEmail(f, settings = {}) {
  const q = newQuote(settings);
  q.source = 'email';
  q.sourceFileName = f.subject || 'Customer email';
  q.customer = f.customer || '';
  q.contact = { name: f.contact?.name || '', title: f.contact?.title || '', email: f.contact?.email || '', phone: f.contact?.phone || '' };
  const addr = (a) => (a ? { company: a.company || q.customer, street: a.street || [], city: a.city || '', state: a.state || '', zip: a.zip || '', country: 'United States', phone: '' } : null);
  q.shipTo = addr(f.shipTo) || { ...q.shipTo, company: q.customer };
  q.billTo = addr(f.billTo) || { ...q.shipTo };
  q.customerRef = f.customerRef || '';
  q.requestDate = f.requestDate || '';
  q.responseDue = f.responseDue || '';
  q.dpas = f.dpas || '';
  // What the email says about delivery, terms, flowdowns, signature,
  // a budgetary estimate and tax exemption is shown as evidence next to each
  // question. None of it is answered for the salesperson.
  if (f.dutyFreeClauses && f.dutyFreeClauses.length) q.dutyFreeClauses = f.dutyFreeClauses;
  if (f.flowdowns) q.flowdowns = f.flowdowns;
  if (f.flowdownsNamed) q.flowdownsNamed = true; // wording ready if they keep the flowdowns section
  if (f.taxExemptHint) q.taxExemptHint = true;
  q.lines = [
    ...(f.lines || []).map((l) => ({ part: l.part, desc: '', qty: l.qty, specialPrice: '', approver: '', fee: '', accessory: null })),
    // Parts the customer named that are not on the price list come in flagged, so nobody misses them.
    ...(f.unknownParts || []).filter((u) => u.qty).map((u) => ({ part: u.text, desc: '', qty: u.qty, specialPrice: '', approver: '', fee: '', accessory: null, suggest: u.near })),
  ];
  if (!q.lines.length) q.lines = [{ part: '', desc: '', qty: 1, specialPrice: '', approver: '', fee: '', accessory: null }];
  deriveNames(q);
  return q;
}

/** Fill folder names and request title from what we know, without overwriting edits. */
/**
 * Ship to and Bill to each name a company, a contact, or both (Sean, 3 Dec 2026): bill to CACI,
 * attention Accounts Payable; ship to a company and a person, or just a person.
 * The bill-to contact is the shipping contact while "Billing contact is the shipping contact" is ticked.
 */
export function billContact(q) {
  const c = q.contact || {};
  return q.contactSame !== false && !String(c.name || '').trim() ? (q.shipContact || c) : c;
}
export function partyName(q, which) {
  const t = (v) => String(v || '').trim();
  if (which === 'ship') return t(q.shipTo && q.shipTo.company) || t(q.shipContact && q.shipContact.name);
  return t(q.billTo && q.billTo.company) || t(billContact(q).name);
}
/** The customer the quote is for (folder names, review email): the bill-to company, else the ship-to company, else the contact. */
export function customerName(q) {
  const t = (v) => String(v || '').trim();
  return t(q.billTo && q.billTo.company) || t(q.shipTo && q.shipTo.company) || partyName(q, 'bill') || partyName(q, 'ship');
}

export function deriveNames(q) {
  const city = q.shipTo.city || '';
  if (!q.customerFolder && q.customer) {
    const re = city ? new RegExp('\\s+' + city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') : null;
    q.customerFolder = re && re.test(q.customer) ? q.customer.replace(re, '').trim() : q.customer;
  }
  // Filing Guide step 3: the division or site folder sits inside the customer folder, e.g.
  // "L3Harris ForceX" > "L3Harris ForceX Nashville". Without a site in the name, use the ship-to city
  // so the path never repeats the customer folder.
  // A division that only repeats the customer folder (set before the ship-to city was known) is worked out again.
  // Always the customer folder name plus the ship-to city (Sean, 4 Dec 2026: "Applied Physical Science" >
  // "Applied Physical Science Corp" came from a customer name that differed from the folder name).
  if (q.customer && (!q.division || (city && q.division === (q.customerFolder || q.customer)))) {
    const town = city ? city.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : '';
    const folder = q.customerFolder || q.customer;
    q.division = town ? `${folder} ${town}` : folder;
  }
  if (!q.request) q.request = defaultRequestTitle(q);
  if (!q.requestFolder) q.requestFolder = defaultRequestFolder(q);
  return q;
}

/** The number the quote goes by: Salesforce quote, else the customer's reference, else the desk's own. */
export function quoteRef(q) { return q.sfQuote || q.customerRef || q.deskRef || 'Quote'; }

export function mainLine(q) {
  const ls = (q.lines || []).filter((l) => l.part);
  return ls[0] || null;
}
export function defaultRequestTitle(q) {
  const m = mainLine(q);
  const ref = q.customerRef || q.sfQuote;
  // Bid template: "Customer request number, title and date, for example RFQ 1234 of 1 December 2026".
  const when = q.requestDate ? ` of ${longDate(q.requestDate)}` : '';
  if (q.customerRef) return `${/^(RFQ|RFP|RFI|PO|Request)\b/i.test(q.customerRef) ? '' : 'Request '}${q.customerRef}${when}`;
  if (!m) return ref ? `Request ${ref}${when}` : '';
  return `${productName(m.part) || (m.desc || '').trim() || m.part} ${q.docType === 'estimate' ? 'pricing' : 'quote'} request${when}`;
}
export function defaultRequestFolder(q) {
  const m = mainLine(q);
  const ref = q.customerRef || q.sfQuote || q.deskRef || 'Quote';
  if (!m) return ref;
  const total = (q.lines || []).filter((l) => l.part === m.part).reduce((s, l) => s + Number(l.qty || 0), 0);
  const more = (q.lines || []).filter((l) => l.part).length > 1 ? ' and more' : '';
  return `${ref} ${productName(m.part) || m.part} ${total} ${total === 1 ? 'unit' : 'units'}${more}`.replace(/[\\/:*?"<>|#%]/g, '-');
}

/**
 * Quotes read before 1 Dec 2026 could hold the Salesforce "Phone: ..." line as the country, which
 * blocked them as foreign. Put the phone back in its box and the country right: a US state or ZIP
 * means United States. Returns true when anything changed.
 */
export function healAddresses(q) {
  let changed = false;
  for (const k of ['shipTo', 'billTo']) {
    const a = q && q[k];
    if (!a) continue;
    const phone = phoneInCountry(a);
    if (phone && !String(a.phone || '').trim()) { a.phone = phone; changed = true; }
    const c = cleanCountry(a);
    if (c !== (a.country || '')) { a.country = c; changed = true; }
  }
  return changed;
}

export function addressLines(a, { includeCompany = true } = {}) {
  const out = [];
  if (includeCompany && a.company) out.push(a.company);
  for (const s of a.street || []) if (s) out.push(s);
  const cityLine = [a.city, [stateName(a.state), a.zip].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  if (cityLine) out.push(cityLine);
  if (a.country) out.push(a.country);
  return out;
}
import { US_STATES } from './salesforce.js';
export function stateName(code) { return US_STATES[code] || code || ''; }
export function destination(q) { // "Long Beach, Mississippi"
  return [q.shipTo.city, stateName(q.shipTo.state)].filter(Boolean).join(', ');
}
export { parseCityLine };
