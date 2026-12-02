// Is the shipping line taxed? Each state's own rule for a charge the seller bills separately
// for shipping by common carrier (FedEx) from Huntsville straight to the customer, with the
// state's own source. Read from each state's statute, regulation or tax department page on
// 30 Nov 2026. States with no sales tax (DE, MT, NH, OR) are not listed: nothing to tax.
//
// rule:
//   taxable           shipping is part of the taxed price even when it is a separate line
//   exempt            a separate shipping line by common carrier is not taxed
//   exempt-to-cost    not taxed up to what the shipment costs us; anything charged above our
//                     FedEx cost is taxed (the quote charges FedEx's published rate, our account pays less)
//   if-optional       not taxed only if the customer could have collected it or used its own carrier
//                     (our quote wording does not offer that, so CPT and DAP shipping are taxed)
//   if-title-first    not taxed only if the sale happens before the goods travel: CPT (we hand the
//                     goods to FedEx in Huntsville, our part of delivery is done there), not DAP
//                     (our part of delivery ends at the customer's door)
// A rule can carry several of these (California: title-first and to-cost; Illinois: optional and to-cost).

const T = (cite, url, text) => ({ rule: ['taxable'], cite, url, text });
const E = (cite, url, text) => ({ rule: ['exempt'], cite, url, text });

export const SHIPPING_TAX = {
  AK: T('Alaska Remote Seller Sales Tax Code (ARSSTC Uniform Code, amended July 2024), Section 280, "Sales price" item D', 'https://arsstc.org/wp-content/uploads/2024/09/Uniform-Code_2024-revisions_final_070824.pdf', 'Sales price includes delivery charges (local sales tax in member Alaska cities and boroughs).'),
  AL: E('Ala. Admin. Code r. 810-6-1-.178', 'https://www.revenue.alabama.gov/faqs/are-freight-charges-taxable', 'Delivery by common carrier is not taxed if billed as a separate item and paid by the purchaser.'),
  AR: T('Ark. Gross Receipts Tax Rule GR-18(A)', 'https://www.law.cornell.edu/regulations/arkansas/006-05-08-Ark-Code-R-SS-18', 'Delivery charges are part of gross receipts unless the carrier bills the purchaser directly.'),
  AZ: E('Ariz. Admin. Code R15-5-133(A); Model City Tax Code sec. 465(c)', 'https://www.law.cornell.edu/regulations/arizona/Ariz-Admin-Code-SS-R15-5-133', 'A separately stated charge for delivery from the retailer to the purchaser is not taxable (state and city).'),
  CA: { rule: ['if-title-first', 'exempt-to-cost'], cite: 'Cal. Code Regs. tit. 18, sec. 1628(a), (b)', url: 'https://www.cdtfa.ca.gov/lawguides/vol1/sutr/1628.html', text: 'A separately stated charge for shipping by common carrier directly to the purchaser is not taxed when the sale occurs before the shipment, and only up to the retailer\'s own cost of the shipment.' },
  CO: { rule: ['if-optional'], cite: 'Colorado Sales Tax Guide (May 2026), Part 3; Special Rule 18', url: 'https://tax.colorado.gov/sites/default/files/documents/Sales_Tax_Guide_May_2026.pdf', text: 'Delivery is excluded only if it is separately stated and the purchaser had the option not to buy it.' },
  CT: T('Conn. Gen. Stat. sec. 12-407(a)(9)(A)(iii); DRS Ruling 2018-1', 'https://portal.ct.gov/drs/publications/rulings/2018/ruling-2018-1-sales-and-use-taxes-resale-of-meals-delivery-charges', 'Gross receipts include any charge by the retailer for shipping or delivery.'),
  DC: { rule: ['if-title-first'], cite: 'D.C. Code sec. 47-2001 ("sales price" exclusion (E)); D.C. Code sec. 28:2-401', url: 'https://code.dccouncil.gov/us/dc/council/code/sections/47-2001', text: 'Separately stated transportation is excluded if the transportation occurs after the sale.' },
  FL: { rule: ['if-optional'], cite: 'Fla. Admin. Code r. 12A-1.045; Florida DOR FAQ 1277', url: 'https://floridarevenue.com/faq/Pages/FAQDetails.aspx?FAQID=1277', text: 'Delivery is not taxed only when separately stated and the purchaser could avoid it (for example by picking up or using its own carrier).' },
  GA: T('O.C.G.A. sec. 48-8-2(34)', 'https://dor.georgia.gov/taxes/sales-use-tax/what-subject-sales-and-use-tax', 'A separate charge for delivery of a taxable item is taxable.'),
  HI: T('HRS chapter 237; GET Memorandum No. 1', 'https://files.hawaii.gov/tax/legal/memorandums/gemem-01.pdf', 'General excise tax is on gross proceeds; freight collected from the buyer is not deductible.'),
  IA: E('Iowa Code sec. 423.3(70); Iowa Admin. Code r. 701-219.14', 'https://www.legis.iowa.gov/docs/iac/rule/07-24-2024.701.219.14.pdf', 'Delivery charges are exempt when separately itemized.'),
  ID: E('Idaho Code sec. 63-3613(b)(7)', 'https://legislature.idaho.gov/statutesrules/idstat/title63/t63ch36/sect63-3613/', 'Separately stated delivery charges for transportation to the consumer are not part of the sales price.'),
  IL: { rule: ['if-optional', 'exempt-to-cost'], cite: '86 Ill. Adm. Code 130.415(b)', url: 'https://www.ilga.gov/ftp/JCAR/AdminCode/086/086001300D04150R.html', text: 'Delivery is not taxed only if the purchaser could avoid it (pick-up option), and is taxed to the extent it exceeds the seller\'s actual cost.' },
  IN: T('Ind. Code sec. 6-2.5-1-5; Sales Tax Information Bulletin 92 (July 2025)', 'https://www.in.gov/dor/files/sib92.pdf', 'Delivery charges are gross retail income whether or not separately stated (only separately stated US postage at cost is excluded).'),
  KS: E('K.S.A. 79-3602 as amended 1 July 2023; KDOR Notice 23-02', 'https://ksrevenue.gov/faqs-taxsales.html', 'Separately stated delivery charges are not part of the sales price.'),
  KY: T('KRS 139.010 ("sales price" includes delivery charges)', 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=58185', 'Sales price includes delivery charges.'),
  LA: T('La. R.S. 47:301 as amended (2025 sales tax reform); LDR FAQ', 'https://revenue.louisiana.gov/tax-education-and-faqs/faqs/sales-tax-reform/are-delivery-and-freight-charges-taxable/', 'Shipping, delivery and freight charges paid to the seller are part of the sales price.'),
  MA: { rule: ['exempt-to-cost'], cite: 'Mass. DOR Directive 04-5', url: 'https://www.mass.gov/directive/directive-04-5-transportation-charges', text: 'A separately stated transportation charge is excluded if it reasonably reflects the vendor\'s actual cost.' },
  MD: E('COMAR 03.06.01.08 D(4)', 'https://dsd.maryland.gov/regulations/Pages/03.06.01.08.aspx', 'A separately stated charge for delivery directly to the buyer is not part of the taxable price.'),
  ME: E('36 M.R.S. sec. 1752(14)(B)(7); Instructional Bulletin 39, sec. 6(B)', 'https://www.maine.gov/revenue/sites/maine.gov.revenue/files/inline-files/IB39%20Sale%20Price%20Upon%20Which%20Tax%20is%20Based%202026_03_11.pdf', 'Transportation is excluded if shipped directly to the purchaser by common carrier and separately stated.'),
  MI: { rule: ['exempt-to-cost'], cite: 'MCL 205.51 as amended 2023; Treasury, Delivery and Installation Charges', url: 'https://www.michigan.gov/taxes/business-taxes/sales-use-tax/delivery-and-installation-charges', text: 'Separately stated delivery charges are exempt when they match the seller\'s records of the delivery cost.' },
  MN: T('Minn. Stat. sec. 297A.61, subd. 7(a)(4)', 'https://www.revisor.mn.gov/statutes/cite/297A.61', 'Sales price includes delivery charges.'),
  MO: { rule: ['if-optional'], cite: '12 CSR 10-103.600(3)(A)', url: 'https://www.sos.mo.gov/adrules/csr/current/12csr/12c10-103.pdf', text: 'Shipping is not taxed if separately stated and the purchaser is not required to pay it as part of the sale.' },
  MS: T('Miss. Admin. Code 35.IV.2.03, para. 100', 'https://www.sos.ms.gov/adminsearch/ACCode/00000159c.pdf', 'Delivery charges are gross proceeds even when separately stated.'),
  NC: T('N.C.G.S. sec. 105-164.3 ("sales price" includes delivery charges)', 'https://www.ncleg.net/EnactedLegislation/Statutes/HTML/BySection/Chapter_105/GS_105-164.3.html', 'Sales price includes delivery charges.'),
  ND: T('ND Tax Commissioner guideline, Freight, Delivery and Other Transportation Charges', 'https://www.tax.nd.gov/sites/www/files/documents/guidelines/business/sales-use/freight-delivery-other-transportation-charges.pdf', 'Freight and delivery charges are always part of the selling price.'),
  NE: T('Neb. Rev. Stat. sec. 77-2701.35; Reg. 1-079', 'https://revenue.nebraska.gov/about/frequently-asked-questions/nebraska-sales-and-use-tax-faqs', 'Delivery and shipping charges are taxable when the item is taxable.'),
  NJ: T('N.J.S.A. 54:32B-2(oo); Publication S&U-5', 'https://nj.gov/treasury/taxation/pdf/pubs/sales/su5.pdf', 'Sales price includes delivery charges.'),
  NM: T('3.2.1.7 NMAC (D)', 'https://srca.nm.gov/parts/title03/03.002.0001.html', 'Transportation paid by the seller to the carrier is part of the sales price.'),
  NV: E('NRS 360B.425, 360B.480; Nevada Tax bulletin SUT 15-0002', 'https://tax.nv.gov/sut_15-0002_shipping_delivery_and_handling', 'Separately stated transportation, shipping or postage is not taxable (handling is).'),
  NY: T('Tax Bulletin ST-838', 'https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/shipping_and_delivery_charges.htm', 'Shipping or delivery of a taxable product is taxable.'),
  OH: T('Ohio Adm. Code 5703-9-52(A)(1)', 'https://codes.ohio.gov/ohio-administrative-code/rule-5703-9-52', 'Charges for delivery are part of the price.'),
  OK: E('Okla. Admin. Code 710:65-19-70(b)', 'https://www.law.cornell.edu/regulations/oklahoma/OAC-710-65-19-70', 'A separately stated charge for transporting the item from vendor to consumer is not taxable.'),
  PA: T('61 Pa. Code sec. 54.1(a)', 'https://www.law.cornell.edu/regulations/pennsylvania/61-Pa-Code-SS-54-1', 'Separately stated delivery charges by the vendor on a taxable sale are taxable.'),
  RI: T('280-RICR-20-70-15.5(A)', 'https://rules.sos.ri.gov/Regulations/Part/280-20-70-15', 'Delivery charges are part of the sales price.'),
  SC: T('S.C. Code sec. 12-36-90; SC Revenue Ruling 19-9', 'https://dor.sc.gov/resources-site/lawandpolicy/Advisory%20Opinions/RR19-9.pdf', 'Delivery charges are part of gross proceeds on a taxable sale.'),
  SD: T('SDCL 10-45-1.13; SD DOR tax fact, Shipping and Transportation (Jan 2026)', 'https://dor.sd.gov/media/4ivpeo1d/shipping.pdf', 'Delivery and handling of taxable products is taxable.'),
  TN: T('Tenn. Code sec. 67-6-102; TN Sales and Use Tax Manual (Aug 2026), Delivery Charges', 'https://www.tn.gov/content/dam/tn/revenue/documents/tax_manuals/august-2026/sales-use-tax-manual.pdf', 'Delivery charges are part of the sales price regardless of shipping terms or separate statement.'),
  TX: T('34 Tex. Admin. Code sec. 3.303(a)', 'https://law.cornell.edu/regulations/texas/34-Tex-Admin-Code-SS-3-303', 'Delivery charges on a taxable item are taxable even if separately stated.'),
  UT: E('Utah Code sec. 59-12-102; Publication 25', 'https://tax.utah.gov/pubs/pub-25/', 'Sales price does not include delivery charges if stated separately.'),
  VA: E('23VAC10-210-6000(A)', 'https://law.lis.virginia.gov/admincode/title23/agency10/chapter210/section6000/', 'Separately stated transportation charges are not taxable.'),
  VT: T('32 V.S.A. sec. 9701; Vermont Department of Taxes FAQ', 'https://tax.vermont.gov/business-and-corp/sales-and-use-tax/faqs', 'Delivery and freight on a taxable item are taxable.'),
  WA: T('WAC 458-20-110; WA DOR, Delivery charges', 'https://dor.wa.gov/forms-publications/publications-subject/tax-topics/delivery-charges', 'Delivery charges are part of the selling price whether or not billed separately.'),
  WI: T('Wis. Stat. sec. 77.51(15b); Publication 201, Part 6.A', 'https://www.revenue.wi.gov/DOR%20Publications/pb201.pdf', 'Delivery charges billed to the purchaser are part of the sales price.'),
  WV: T('W. Va. Code sec. 11-15B-2(b); WV taxability matrix', 'https://tax.wv.gov/Documents/SST/TaxabilityMatrix.2014.08.01.pdf', 'Transportation and shipping charges are part of the sales price.'),
  WY: T('W.S. 39-15-101(a)(viii)(A)(IV)', 'https://wyoleg.gov/statutes/compress/title39.pdf', 'Sales price includes delivery charges.'),
};

const money = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * How much of the shipping line is taxed for this quote.
 * Returns {amount, summary, cite, url, need?} where need is a question still to be answered,
 * in which case the tax cannot be worked out yet.
 */
export function shippingTaxBase(q, state) {
  const shipping = q.deliveryTerm === 'FCA' ? 0 : Number((q.shipping && q.shipping.amount) || 0);
  const s = SHIPPING_TAX[state];
  if (!shipping) return { amount: 0, summary: q.deliveryTerm === 'FCA' ? 'No shipping line (the customer collects).' : 'No shipping charge yet.' };
  if (!s) return { amount: 0, need: `the shipping rule for ${state} is not in the table` };
  const base = { cite: s.cite, url: s.url, text: s.text };
  const r = s.rule;
  if (r.includes('taxable')) return { ...base, amount: shipping, summary: 'Shipping is taxed.' };
  if (r.includes('if-title-first')) {
    if (!q.deliveryTerm) return { ...base, need: 'choose the delivery term: it decides whether shipping is taxed here' };
    if (q.deliveryTerm === 'DAP' || q.deliveryTerm === 'FOBD') return { ...base, amount: shipping, summary: `Shipping is taxed: under ${q.deliveryTerm === 'FOBD' ? 'FOB Destination' : 'DAP'} our delivery ends at the customer, so the sale happens after the goods travel.` };
  }
  // The quote's own wording makes our FedEx shipping part of the deal (any term but FCA); it does not
  // offer collection instead, so the customer cannot avoid the charge and the state taxes it.
  if (r.includes('if-optional') && q.deliveryTerm && q.deliveryTerm !== 'FCA') return { ...base, amount: shipping, summary: 'Shipping is taxed: the quote does not let the customer collect instead, so the charge cannot be avoided.' };
  if (r.includes('if-optional') && !q.deliveryTerm) return { ...base, need: 'choose the delivery term: it decides whether shipping is taxed here' };
  if (r.includes('exempt-to-cost')) {
    const cost = Number(q.shipping && q.shipping.cost);
    if (!(cost >= 0) || !(q.shipping && q.shipping.cost !== '' && q.shipping.cost != null)) return { ...base, need: 'our own FedEx cost for this shipment is needed (connect the FedEx account, or enter what the shipment costs us)' };
    const over = Math.max(0, Math.round((shipping - cost) * 100) / 100);
    return { ...base, amount: over, summary: over ? `Shipping is taxed only on the ${money(over)} charged above our FedEx cost of ${money(cost)}.` : 'Shipping is not taxed (charged at our cost).' };
  }
  return { ...base, amount: 0, summary: 'Shipping is not taxed (separate line, shipped by FedEx straight to the customer).' };
}
