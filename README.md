# US Quote Desk

Internal web app for Advanced Navigation Corp. A salesperson pastes the customer's request email, drops in a Salesforce quote PDF, or types the details, picks who the quote is from (account manager, AE or SDR; there is no default), and is walked through seven steps: Customer (starting with defense or commercial, guessed from the request; commercial quotes never carry DPAS, FAR or DFARS wording), Products, Delivery and tax, Wording (every optional part of the quote as a plain keep or remove switch), Review, File and approve, Send. First the salesperson picks the document: a quotation (an offer, on the US Bid Template v2) or a budgetary estimate (not an offer, on the US Budgetary Estimate Template v1, with extra quantity tables when asked). The app produces everything needed to issue it under the US Pricing and Bid Policy v2 and the Quote Filing Guide v2 (2 December 2026):

- the customer quotation or estimate on its template (Word, plus PDF when the server has LibreOffice), with every red instruction resolved from the salesperson's answers
- the filled US Quote Price Calculator v12 (Excel). It recalculates on open, and every figure and its "Ready" line match the app.
- email drafts (.eml, attachments included): the review request to usasales@adnav.us, and after approval the customer email with the PDF and the bank letter (Attachment A)
- the Gate 4 record and the nine numbered SharePoint folders in one ZIP, with filing steps for a new customer, an existing customer or a revised request (`START HERE.html`), plus the folder 07 copies of what was sent

Worked out automatically:

- **The customer's email** (`web/core/intake.js`): customer, contact and signature phone, ship-to and bill-to, price-list parts and quantities (with "did you mean" for unknown parts), their RFQ number, the answer-by date, DAP or FCA hints, FAR/DFARS flowdowns, DFARS 252.225-7013 duty-free entry, their own terms, a signed-acceptance request and tax-exemption mentions. A Salesforce quote number is not needed: the customer's reference (or a desk number) is used until one exists, and the review email says so.

- **Address suggestions** while typing a Ship to or Bill to street (`server/address.js`), like a maps search box: arrow keys and Enter, or a click, fill street, city, state and ZIP. Suggestions come from Google Places when `GOOGLE_MAPS_API_KEY` is set (ZIP fetched once when a suggestion is picked), otherwise from Geoverio Address Autocomplete (the same `GEOVERIO_API_KEY` as the tax cross-check, free tier 10,000 requests a month), then Geoapify if `GEOAPIFY_API_KEY` is set, then Photon (OpenStreetMap, no key) when the others are busy, unset or know nothing on that street. Places in the quote's state and in the salesperson's own state (from their internet address, via the free GeoJS lookup) come first. With Google on, a place name with no house number ("Leidos Long Beach") is searched too. Each one is checked with the US Census Bureau geocoder, the same match the sales tax lookup uses, and only the house number and street that were typed are ever offered.
- **Sales tax** in every state from the ship-to address (`server/tax.js`): the law itself (no-tax and one-rate states), the states' own address lookups and tables (California CDTFA, Washington DOR, Florida, Pennsylvania, New York Pub 718, South Carolina, Virginia, Arizona, New Mexico, Illinois, Texas, Alabama, Missouri, Colorado, Alaska), the Streamlined Sales Tax rate and boundary files, Geoverio as a cross-check, and leadership's ZIP code tax table (`server/zip-table.js`), placed by the US Census geocoder. The full order is at the top of `server/tax.js`. Only street, city, state and ZIP are sent. Whether the company collects tax, whether duties and shipping are taxed, and customer exemptions are separate settings and questions. If no rate can be found, the quote uses the standard "tax added at invoice" wording; it never assumes zero.
- **FedEx shipping** (`server/freight.js`) from the packaging guide: every price-list part has its boxes (the guide's groups, plus family rules for parts the guide does not name, listed in Settings), dimensional weight, zone from Huntsville 35824, residential, delivery area, fuel and declared value (DAP) surcharges, Ground and 2Day. Without company FedEx keys it uses the published FedEx list rates and says so; with production keys it uses the account rate. Boxes over the FedEx standard limits are not guessed: the app asks for a FedEx quote.
- **Lead time** is a keep or remove switch on the Wording step, because both templates carry a lead-time line.
- **Delivery terms**: FCA, CPT, FOB Origin, DAP and FOB Destination, as the Bid Template v2 sets them out. DAP and FOB Destination need the freight figure from Beth Barrett; an estimate allows FCA or CPT only.
- **Packing** follows the Shipping and Packaging Guide re-sent on 2 December 2026: Compass cables always follow the Large cables rule. A GNSS Compass Evaluation Kit (not in the guide) packs as one Compass box and is flagged as assumed. Pricing rules, gates and approvals live in `web/core/rules.js`.

- **Trade shows downloads** (`web/tradeshows.js`): the Trade shows page downloads as Excel (`web/core/tradeshow-xlsx.js`: a table to edit, and a second sheet of who goes where worked out from it) or PDF (`web/core/tradeshow-pdf.js`: the shows by month, then who goes where on the last page). Both use the website's look, and colour always means something: green going, amber maybe, grey not going, red still needs people. Both are built in the browser and hold the shows the page is showing.

Quotes save automatically in each user's browser (quotes in localStorage, uploaded files in IndexedDB). Shared settings (account owners, tax setup, packing, remembered customers) are kept on the server. Nothing is sent to Salesforce, SharePoint or Outlook. The app only produces files.

## Run it

Node 22.9 or later.

```bash
npm start            # http://localhost:8080
```

`web/` is a static site, so you can also host it anywhere (SharePoint, S3, Netlify, IIS). Without the server, PDF falls back to the browser's print-to-PDF, and the salesperson enters the freight figure instead of using the FedEx button.

### Host it on Render (free)

1. Open **[Deploy to Render](https://render.com/deploy?repo=https://github.com/DetahMC/adnav-us-quote-desk)**, sign in with GitHub and give Render access to this repository. (Or: Render dashboard > **New > Blueprint** > this repository.) Render reads `render.yaml`.
2. Nothing to fill in. FedEx account rates and nationwide sales tax are built in. Optional extras (all can stay unset): `GITHUB_TOKEN` (a fine-grained token with **Contents: read and write** on this repository, so shared settings survive restarts of the free plan; without it, Settings > Backup covers that), `SITE_PASSWORD` (a team password on the whole site) and `ADMIN_PASSWORD` (a password for Settings).
3. Click **Apply**. The first build takes about 5 minutes. The site is then at `https://us-quote-desk.onrender.com` (or similar).

**Updates are automatic:** every change pushed to `main` on GitHub rebuilds and replaces the live site within about 5 minutes, with nothing to click. Settings shows the site version (the commit) that is running. If an update fails, Render keeps the previous version running, so a merge alone does not mean a change is live: compare `version` at `/api/health` with the latest commit on `main`. The next push to `main` tries again.

The free plan sleeps after 15 minutes without visitors, and the first visit after that takes about a minute. PDF conversion takes about 12 seconds on the free plan.

### Docker (includes LibreOffice for PDF)

```bash
docker build -t us-quote-desk .
docker run -p 8080:8080 --env-file .env us-quote-desk
```

`GET /api/health` reports which server features are on.

## FedEx account rates

The company's FedEx production keys and account number are built in (`server/data/fedex-credentials.json`), so every quote gets the company's account rate from the FedEx Rate API for its actual boxes. This repository is public, so anyone can read those keys. Keep the FedEx Developer Portal project limited to the Rate API so they cannot be used for anything else. To change them, edit that file or set `FEDEX_CLIENT_ID`, `FEDEX_CLIENT_SECRET` and `FEDEX_ACCOUNT_NUMBER` on the host (those win). Settings > Shipping and packing > **Test the FedEx connection** confirms it is live. If FedEx is unreachable, the quote falls back to FedEx's 2026 published list rates and says so.

The server calls the Rate API only. It never creates shipments or labels.

## Tests

```bash
npm test                                   # quote engine, Word/Excel/ZIP/email output, packing
npm run backtest                           # every price-list part x 6 scenarios, recalculated by Calculator v12's own formulas (LibreOffice); must say 0 mismatches
npm run outputs                            # renders every scenario quote to pages and fails on any red pixel; checks every calculator total equals the app's and reads "Ready"
npm run e2e -- http://localhost:8080/ out/e2e   # all seven steps in Chromium with the real Q-030347 PDF; must end with ERRORS []
node tests/e2e/email.cjs http://localhost:8080/ out/e2e-email 390   # the pasted-email path, no Salesforce number, at phone width
```

## Where the rules live

| Rule | Code |
| --- | --- |
| Pricing (Calculator v12 formulas: duty and tariff on the transfer price, standard fee), cost of money, rounding | `web/core/pricing.js` |
| Gates, approvals, quick vs full path, policy conflicts | `web/core/rules.js` |
| Bid template filling | `web/core/docx.js` |
| Calculator filling | `web/core/xlsx.js` |
| Salesforce PDF import | `web/core/salesforce.js` |
| Customer email import | `web/core/intake.js` |
| Emails, ZIP, filing instructions | `web/core/emails.js`, `web/core/package.js` |
| Sales tax lookup and shipping rates | `server/tax.js`, `server/freight.js`, `web/core/tax.js` |
| Guided steps and Settings screens | `web/app.js`, `web/styles.css` |

Where the policy, the calculator and the training disagree, the app follows the stricter reading. Those disagreements are listed in `CONFLICTS` in `rules.js`; the checks in `evaluate()` in the same file put the ones that affect a quote in the review email's notes or approvals.

## Pricing: US Quote Price Calculator v12 (3 December 2026)

Unit price on the quote = one-unit list price + duty and tariff (14.3%, Rates tab) on the transfer price + the fee (Price List column H). Transfer prices are the Confirmed prices in Troy Spier's intercompany sheet of 3 December 2026; a part with no confirmed price (WARRANTY-2YR-HYDRUS) cannot be priced. The standard fee is switched off (0%); if set, it applies where the list price equals Price List column J, which is empty in v12; a fee set by Mike Cohen, Carlos, Ted or Troy Spier replaces it on a line. A special price (Mike Cohen only) is the final unit price, with no fee. No volume price, no duties or fee line. Cost of money only when Troy Spier or Mike Cohen directs it on terms over Net 45. The Desk's unit price equals column H for every part (tests).

## The current pricing calculator and templates

Everything tied to the source documents sits in these places, so a new price list, new cost calculations or a new template can replace them as a whole instead of being layered on top:

| Piece | Files |
| --- | --- |
| Price list from Calculator v12 (part, list, one-unit list price, transfer price, note, column J, unit price H); rebuild with `python3 tools/pricelist.py <calculator.xlsx>` | `web/data/pricelist.json` |
| Price calculator logic (cell-for-cell copy of Calculator v12) | `web/core/pricing.js` |
| Calculator v12 workbook and the cells the site fills | `web/templates/price-calculator.xlsx`, `web/core/xlsx.js` |
| Bid Template v2, Budgetary Estimate Template v1, and how each red placeholder and instruction is filled | `web/templates/bid-template.docx`, `web/templates/estimate-template.docx`, `web/core/docx.js` |
| Policy rules: approvers, gates, payment terms, conflicts | `web/core/rules.js`, `web/core/pricing.js` (approver and payment lists) |
| Rates set in Settings (cost of money and so on) | `web/data/settings.json` |
| Tests that check against the source documents | `tests/quote-template.test.mjs`, `tests/scenarios.test.mjs`, `tests/sources.test.mjs`, `tests/verify/` (backtest against the calculator) |

Sales tax and FedEx rates do not depend on any of these. Packing (`web/data/packaging.json`) maps each price-list part to a box, so new part numbers need a box there too, and a few screen texts name the FY27 price list.

