// The quote is blocked until the sales tax rate is confirmed. Do what a salesperson would:
// take the Census-corrected address if one is offered, otherwise enter the rate from the
// state's own lookup with its source.
module.exports = async function settleTax(page, errors, manual) {
  const text = () => page.$eval('#step', (e) => e.innerText.replace(/\s+/g, ' '));
  if (!/cannot go out until the sales tax rate is confirmed/.test(await text())) { console.log('TAX', (await text()).match(/Sales tax.{0,200}/)?.[0]); return; }
  if (manual?.useSuggested && await page.$('[data-action="use-street"]')) {
    console.log('TAX use', await page.$eval('[data-action="use-street"]', (e) => e.innerText));
    await page.click('[data-action="use-street"]'); await page.waitForTimeout(12000);
    if (!/cannot go out until the sales tax rate is confirmed/.test(await text())) { console.log('TAX', (await text()).match(/Sales tax.{0,200}/)?.[0]); return; }
  }
  if (!manual) { errors.push('sales tax not confirmed: ' + (await text()).match(/cannot go out.{0,300}/)?.[0]); return; }
  console.log('TAX blocked, entering by hand:', (await text()).match(/No official source.{0,160}|The US Census.{0,160}/)?.[0]);
  await page.click('[data-action="tax-manual"]'); await page.waitForTimeout(400);
  await page.fill('[data-path="taxManual.rate"]', manual.rate); await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(400);
  await page.fill('[data-path="taxManual.source"]', manual.source); await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(400);
  if (/cannot go out until the sales tax rate is confirmed/.test(await text())) errors.push('manual rate with a source still blocked');
};
