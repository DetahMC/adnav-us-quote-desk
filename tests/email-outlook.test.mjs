// Sean, 5 Dec 2026: the review email must format well in real Outlook. Outlook for Windows draws email with
// Word, which ignores much of CSS (caniemail.com, "Outlook Windows"). This checks the email only uses what
// Word draws: real text in tables with inline styles, no images, and none of the properties Word drops.
import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from './env.mjs';
import { parseSalesforceItems } from '../web/core/salesforce.js';
import { fromSalesforce } from '../web/core/model.js';
import { buildPackage } from '../web/core/package.js';
import { pdfItems } from './pdfitems.mjs';

const parsed = parseSalesforceItems(await pdfItems(new URL('./fixtures/Q-030347.pdf', import.meta.url).pathname));
test('Review email HTML uses only what Outlook for Windows (Word) draws', async () => {
  const q = fromSalesforce(parsed.fields, 'Q-030347.pdf', { accountManager: { name: 'Max Van Lancker' } });
  Object.assign(q, { quoteDate: '2026-11-25', shipping: { status: 'confirmed', amount: 125, source: 'Our own figure' }, docType: 'quotation', dealType: 'defense', terms: 'standard', residential: 'no', taxExempt: 'no', answered: { flowdownsOn: true }, responseDue: '2026-12-10' });
  const { html } = (await buildPackage(q, env)).emails[0];
  // Real text, not a picture.
  assert.doesNotMatch(html, /<img|data:image|cid:|background-image|url\(/i);
  assert.match(html, /\$\d[\d,]*\.\d\d/);
  // Elements Word handles badly or not at all.
  assert.doesNotMatch(html, /<(div|ul|ol|li|style|link|script|svg|canvas|video|form|input|button)\b/i);
  assert.doesNotMatch(html, /\sclass=/i, 'no CSS classes: Outlook strips them without a <style> block');
  // CSS Word ignores (caniemail: unsupported in Outlook Windows).
  for (const prop of ['max-width', 'min-width', 'display', 'flex', 'grid', 'position', 'float', 'border-radius', 'box-shadow', 'opacity', 'transform', 'gap', 'rem', 'vw', 'vh', 'calc(']) {
    assert.ok(!new RegExp(`style="[^"]*(?:^|[;"\\s])${prop.replace('(', '\\(')}`, 'i').test(html), `uses ${prop}, which Outlook for Windows ignores`);
  }
  // Padding and backgrounds only on table cells; every table has a fixed width attribute.
  for (const m of html.matchAll(/<(p|span|b|table|tr)\b[^>]*style="([^"]*)"/gi)) assert.doesNotMatch(m[2], /padding|background/i, `${m[1]} has padding or a background`);
  for (const m of html.matchAll(/<table\b[^>]*>/gi)) assert.match(m[0], /width="\d+"/, 'table without a width attribute');
  for (const m of html.matchAll(/<t[dh]\b[^>]*background-color:([^;"]+)/gi)) assert.ok(new RegExp(`bgcolor="${m[1].trim()}"`, 'i').test(html), 'background without a bgcolor fallback');
  // Every flagged item is in the box as plain lines.
  assert.match(html, /&bull;&nbsp; /);
});
