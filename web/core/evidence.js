// What the customer's documents actually say. The Quote Desk never decides a
// legal or pricing question from this: it shows each finding, word for word and
// with where it was found, next to the question the salesperson answers.
//
// hard: true means the finding conflicts with some answers. For example, a
// Commercial quote is blocked while the request carries a DPAS rating or FAR or
// DFARS clauses, until the salesperson picks Defense or writes down why the
// wording does not apply (that reason goes to BD Operations in the review email).

const RULES = [
  // Defense or government contract wording. Any of these blocks a Commercial quote.
  { kind: 'defense', hard: true, label: 'DPAS rating', re: /\bDPAS\b|\bD[OX][- ][A-C]\d{1,2}\b|\brated order\b/gi },
  { kind: 'defense', hard: true, label: 'DFARS clause', re: /(?<![\d.])252\.\d{3}-\d{4}\b/g },
  { kind: 'defense', hard: true, label: 'FAR clause', re: /(?<![\d.])52\.\d{3}-\d{1,4}\b/g },
  { kind: 'defense', hard: true, label: 'FAR or DFARS named', re: /\bDFARS?\b|\bFAR (?:clauses?|part|subpart)\b/g },
  { kind: 'defense', hard: true, label: 'Flowdowns', re: /\bflow[- ]?downs?\b|\bflowed down\b/gi },
  { kind: 'defense', hard: true, label: 'Government prime contract', re: /\bprime contract\b|\bgovernment contract\b|\bDD[- ]?254\b|\bU\.?S\.? Government\b(?! Entity)/gi },
  { kind: 'defense', hard: true, label: 'Government contract number', re: /\b(?:W\d[A-Z0-9]{4}|N\d{5}|FA\d{4}|HQ\d{4}|SP\d{4}|H9\d{4})-?\d{2}-?[A-HP]-?\d{4}\b/g },
  // Defense hints. Shown, never blocking: defense companies also buy for civil work.
  { kind: 'defense', hard: false, label: 'Export control or defense security', re: /\bITAR\b|\bCMMC\b|\bNIST (?:SP )?800-171\b|\bCUI\b|\bSPRS\b|\bNDAA\b|\bMIL-(?:STD|PRF|DTL)\b/g },
  { kind: 'defense', hard: false, label: 'Defense customer or program', re: /\b(?:leidos|l3harris|l3 ?harris|lockheed(?: martin)?|raytheon|rtx|northrop(?: grumman)?|general dynamics|bae systems|anduril|huntington ingalls|saic|v2x|vectrus|kratos|aerovironment|shield ai|general atomics|sierra nevada|elbit|caci|booz allen|mantech|army|navy|air force|marine corps|space force|department of defense|DoD|darpa|devcom|navair|navsea|afrl|socom|missile|munitions?|warfighter)\b/gi },
  // Governing terms.
  { kind: 'terms', hard: true, label: 'Their own terms sent or referred to', re: /\b(?:our|attached|enclosed|the attached|see)\s+(?:standard\s+|general\s+|purchase order\s+|PO\s+)?(?:terms(?:\s+and|\s*&)\s+conditions|T\s*&\s*Cs?|T's\s*&\s*C's|general provisions)\b|\bLGL-\d+/gi },
  { kind: 'terms', hard: false, label: 'Terms mentioned', re: /\bterms(?:\s+and|\s*&)\s+conditions\b|\bT\s*&\s*Cs?\b|\bpurchase order terms\b|\bgeneral provisions\b/gi },
  // Optional sections and pricing answers.
  { kind: 'signature', hard: false, label: 'Signed acceptance asked for', re: /\bsign(?:ed)?\s+and\s+return\b|\bcountersign\w*\b|\bacceptance\s+block\b|\bsignature\s+block\b|\bsign\s+the\s+attached\b|\bsigned acceptance\b/gi },
  { kind: 'budgetary', hard: false, label: 'Budgetary estimate or planning pricing asked for', re: /\bbudgetary\b|\brough order of magnitude\b|\bROM (?:price|pricing|quote|estimate)\b|\bfor planning purposes\b|\bballpark\b|\bbudget (?:pricing|prices?|quotes?|numbers?|figures?|estimates?)\b|\bnumbers for planning\b|\bnothing firm\b/gi },
  { kind: 'prototype', hard: false, label: 'Prototype or development units', re: /\bprototypes?\b|\bengineering (?:units?|samples?)\b|\bdevelopment units?\b/gi },
  { kind: 'taxExempt', hard: false, label: 'Sales tax exemption', re: /\btax[- ]exempt\w*\b|\bresale certificate\b|\bexemption certificate\b|\bexempt from (?:sales )?tax\b/gi },
  { kind: 'delivery', hard: false, label: 'Delivered to their site (DAP)', value: 'DAP', re: /\bDAP\b|\bdeliver(?:ed)? (?:duty paid|at place)\b/gi },
  { kind: 'delivery', hard: false, label: 'FOB Destination', value: 'FOBD', re: /\bFOB\s+destination\b/gi },
  { kind: 'delivery', hard: false, label: 'FOB Origin', value: 'FOBO', re: /\bFOB\s+(?:origin|shipping point|huntsville)\b/gi },
  { kind: 'delivery', hard: false, label: 'They collect with their own carrier', value: 'FCA', re: /\bFCA\b|\bour (?:fedex|ups|dhl) account\b|\bour (?:own )?carrier\b|\bthird[- ]party billing\b/gi },
  { kind: 'delivery', hard: false, label: 'We ship, they carry the risk', value: 'CPT', re: /\bCPT\b|\bcarriage paid to\b/gi },
];

/**
 * Scan one source. pages: a string, or an array of strings (one per PDF page).
 * Returns [{kind, hard, label, found, snippet, where, value?}], at most three per label.
 */
export function scanText(pages, source) {
  const list = Array.isArray(pages) ? pages : [pages];
  const out = [];
  const count = {};
  list.forEach((page, pi) => {
    const lines = String(page || '').split(/\r?\n/);
    lines.forEach((line, li) => {
      if (!line.trim()) return;
      for (const r of RULES) {
        r.re.lastIndex = 0;
        let m;
        while ((m = r.re.exec(line))) {
          // The Salesforce quote form's own "Terms and Conditions:" heading, and its line saying our standard
          // terms apply, are not the customer's terms.
          if (r.kind === 'terms' && !r.hard && (/^\s*terms\s*(?:and|&)\s*conditions\s*:?\s*$/i.test(line) || /\bAdvanced Navigation['’]?s? Standard Terms\b/i.test(line))) continue;
          const key = r.kind + '|' + r.label;
          if ((count[key] || 0) >= 3) break;
          if (out.some((e) => e.kind === r.kind && e.label === r.label && e.found.toLowerCase() === m[0].toLowerCase())) continue;
          count[key] = (count[key] || 0) + 1;
          const at = list.length > 1 ? `page ${pi + 1}` : `line ${li + 1}`;
          out.push({ kind: r.kind, hard: r.hard, label: r.label, found: m[0], snippet: snippet(line, m.index, m[0].length), line: line.trim().slice(0, 400), where: `${source}, ${at}`, ...(r.value ? { value: r.value } : {}) });
        }
      }
    });
  });
  // A finding already counted as hard is not repeated as a soft hint.
  return out.filter((e) => e.hard || !out.some((h) => h.hard && h.kind === e.kind && h.found.toLowerCase() === e.found.toLowerCase()));
}
function snippet(line, at, len) {
  const s = Math.max(0, at - 70), e = Math.min(line.length, at + len + 70);
  return { before: (s > 0 ? '…' : '') + line.slice(s, at).replace(/^\s+/, ''), match: line.slice(at, at + len), after: line.slice(at + len, e).replace(/\s+$/, '') + (e < line.length ? '…' : '') };
}

/** File names count too: a file called "Terms and Conditions.pdf" is evidence on its own. */
export function scanFileName(name) {
  const out = [];
  if (/terms|t\s*&\s*c|conditions|\bLGL-\d+|general provisions/i.test(name)) out.push({ kind: 'terms', hard: true, label: 'Their terms in the documents', found: name, snippet: { before: '', match: name, after: '' }, where: 'File added to the quote' });
  if (/flow[- ]?down|DFARS|\bFAR\b|DD[- ]?254/i.test(name)) out.push({ kind: 'defense', hard: true, label: 'Flowdowns in the documents', found: name, snippet: { before: '', match: name, after: '' }, where: 'File added to the quote' });
  return out;
}

/** Everything found for a quote: its documents plus what was typed into it. */
export function evidenceFor(q, isPrototypePart = () => false) {
  const out = [];
  for (const [, list] of Object.entries(q.evidence || {})) for (const e of list || []) out.push(e);
  const field = (kind, hard, label, value, where) => { if (value) out.push({ kind, hard, label, found: value, snippet: { before: '', match: value, after: '' }, where }); };
  field('defense', true, 'DPAS rating', String(q.dpas || '').trim(), 'DPAS rating box on this quote');
  if (q.flowdownsOn) field('defense', true, 'Flowdowns', String(q.flowdowns || '').trim(), 'Flowdowns box on this quote');
  const nameHit = /\b(?:leidos|l3harris|l3 ?harris|lockheed(?: martin)?|raytheon|rtx|northrop(?: grumman)?|general dynamics|bae systems|anduril|huntington ingalls|saic|v2x|vectrus|kratos|aerovironment|shield ai|general atomics|sierra nevada|elbit|caci|booz allen|mantech|army|navy|air force|marine corps|space force|department of defense|DoD|darpa|devcom|navair|navsea|afrl|socom)\b/i;
  for (const [k, where] of [['customer', 'Customer name on this quote'], ['program', 'Program on this quote']]) {
    const m = nameHit.exec(String(q[k] || ''));
    if (m) out.push({ kind: 'defense', hard: false, label: 'Defense customer or program', found: m[0], snippet: snippetOf(String(q[k]), m.index, m[0].length), where });
  }
  for (const l of q.lines || []) if (l.part && isPrototypePart(l.part)) field('prototype', false, 'Prototype part on the quote', l.part, 'Items on this quote');
  return dedupe(out);
}
function snippetOf(s, at, len) { return { before: s.slice(0, at), match: s.slice(at, at + len), after: s.slice(at + len) }; }
function dedupe(list) {
  const seen = new Set();
  return list.filter((e) => { const k = `${e.kind}|${e.label}|${String(e.found).toLowerCase()}|${e.where}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
export const evidenceText = (e) => `${e.label}: "${e.found}" (${e.where})`;
