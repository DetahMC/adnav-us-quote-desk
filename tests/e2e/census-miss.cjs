// Sean, 4 Dec 2026: 5600 West Sand Lake Road, Orlando, FL 32819 (offered by the address suggestions) showed "The
// Census Bureau could not find this street address" as a warning. The Census street list misses it; the ZIP has one
// rate, so the note must be calm on the Customer and Delivery steps and tax is the ZIP rate. Usage:
//   node tests/e2e/census-miss.cjs [base-url] [output-folder]
const { chromium } = require('playwright'); const settleTax = require('./tax-helper.cjs'); const fs = require('fs');
(async () => {
  const base = process.argv[2] || 'http://localhost:8091/'; const out = process.argv[3] || 'out/e2e-census'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
  await page.route('**/api/**', (r) => r.continue({ headers: { ...r.request().headers(), 'x-quote-desk-test': '1' } }));
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const txt = async () => (await page.$eval('#step', (e) => e.innerText)).replace(/\s+/g, ' ');
  await page.goto(base); await page.click('[data-action="new-email"]');
  await page.fill('#intake-text', 'From: Robin Hale <robin.hale@odc.example>\nSubject: Quote\n\nHi, please quote 2 x BOREAS-D50-MX5-EK.\n\nBilling/Shipping\n\nOrbital Dynamics Corporation\n5600 West Sand Lake Road\nOrlando, FL 32819\n\nThanks,\nRobin Hale\n');
  await page.click('[data-action="intake-read"]'); await page.waitForTimeout(400); await page.click('[data-action="intake-start"]'); await page.waitForSelector('#stepper'); await page.waitForTimeout(12000);
  const chk = await page.$eval('#addr-check', (e) => e.innerHTML).catch(() => ''); const chkT = chk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  console.log('CUSTOMER STEP', chkT); if (/note warn|note bad/.test(chk)) errors.push('Customer step warns: ' + chkT); if (!/Address found|Nothing to fix/.test(chkT)) errors.push('no Address found or calm note on the Customer step');
  await page.screenshot({ path: `${out}/customer.png`, fullPage: true });
  await page.selectOption('[data-path="ownerId"]', { index: 1 }); await page.waitForTimeout(800);
  await page.click('.deals [data-action="doc"][data-v="quotation"]'); await page.waitForTimeout(300);
  await page.click('.deals [data-action="deal"][data-v="commercial"]'); await page.waitForTimeout(300);
  await page.goto(page.url().replace(/\/[a-z0-9]+$/, '/delivery')); await page.waitForTimeout(2500);
  if (!(await page.$('label.choice.on input[data-path="deliveryTerm"]'))) await page.click('label.choice:has(input[data-path="deliveryTerm"][value="CPT"])');
  await page.waitForTimeout(12000); await settleTax(page, errors);
  const d = await txt(); console.log('DELIVERY', d.match(/Sales tax.{0,300}/)?.[0]);
  if (/note warn/.test(await page.$eval('#step', (e) => e.innerHTML)) && /Census/.test(d)) errors.push('Census warning on the Delivery step');
  if (!/6\.5/.test(d)) errors.push('tax is not 6.5%');
  console.log('ERRORS', errors); await b.close();
})();
