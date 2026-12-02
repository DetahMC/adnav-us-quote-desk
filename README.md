# US Quote Desk

Internal web app for Advanced Navigation Corp. A salesperson pastes the customer's request email, drops in a Salesforce quote PDF, or types the details, picks who the quote is from (account manager, AE or SDR; there is no default), and is walked through seven steps: Customer (starting with defense or commercial, guessed from the request; commercial quotes never carry DPAS, FAR or DFARS wording), Products, Delivery and tax, Wording (every optional part of the quote as a plain keep or remove switch), Review, File and approve, Send. The app produces everything needed to issue the quote under the US Pricing and Bid Policy v1:

- the customer quotation on the US Bid Template (Word, plus PDF when the server has LibreOffice), with every red instruction resolved from the salesperson's answers
- the filled US Quote Price Calculator (Excel). It recalculates on open and its figures match the app.
- email drafts (.eml, attachments included): the review request to sales@adnav.us, and after approval the customer email with the PDF and the bank letter (Attachment A)
- the Gate 4 record and the nine numbered SharePoint folders in one ZIP, with filing steps for a new customer, an existing customer or a revised request (`START HERE.html`), plus the folder 07 copies of what was sent

Worked out automatically:

- **The customer's email** (`web/core/intake.js`): customer, contact and signature phone, ship-to and bill-to, price-list parts and quantities (with "did you mean" for unknown parts), their RFQ number, the answer-by date, DAP or FCA hints, FAR/DFARS flowdowns, DFARS 252.225-7013 duty-free entry, their own terms, a signed-acceptance request and tax-exemption mentions. A Salesforce quote number is not needed: the customer's reference (or a desk number) is used until one exists, and the review email says so.

- **Address suggestions** while typing a Ship to or Bill to street (`server/address.js`), like a maps search box: arrow keys and Enter, or a click, fill street, city, state and ZIP. Suggestions come from Google Places when `GOOGLE_MAPS_API_KEY` is set (ZIP fetched once when a suggestion is picked), otherwise from Geoverio Address Autocomplete (the same `GEOVERIO_API_KEY` as the tax cross-check, free tier 10,000 requests a month), then Geoapify if `GEOAPIFY_API_KEY` is set, then Photon (OpenStreetMap, no key) when the others are busy, unset or know nothing on that street. Places in the quote's state and in the salesperson's own state (from their internet address, via the free GeoJS lookup) come first. With Google on, a place name with no house number ("Leidos Long Beach") is searched too. Each one is checked with the US Census Bureau geocoder, the same match the sales tax lookup uses, and only the house number and street that were typed are ever offered.
- **Sales tax** in every state from the ship-to address (`server/tax.js`): US Census geocoder (checks the address and the ZIP), California CDTFA and Washington DOR address lookups, Pennsylvania, Florida and New York City local rates, OpenTaxRate, the Streamlined Sales Tax ZIP tables, then the state rate. Only street, city, state and ZIP are sent. Whether the company collects tax, whether duties and shipping are taxed, and customer exemptions are separate settings and questions. If no rate can be found, the quote uses the standard "tax added at invoice" wording; it never assumes zero. OpenTaxRate allows about 10 lookups a minute per server without a key; the desk queues lookups, waits out a busy answer and re-checks by itself. An `OPENTAXRATE_KEY` from opentaxrate.com raises that limit.
- **FedEx shipping** (`server/freight.js`) from the packaging guide: every price-list part has its boxes (the guide's groups, plus family rules for parts the guide does not name, listed in Settings), dimensional weight, zone from Huntsville 35824, residential, delivery area, fuel and declared value (DAP) surcharges, Ground and 2Day. Without company FedEx keys it uses the published FedEx list rates and says so; with production keys it uses the account rate. Boxes over the FedEx standard limits are not guessed: the app asks for a FedEx quote.
- **Lead times are never put on a quote**, because they change. Pricing rules, gates and approvals live in `web/core/rules.js`.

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

**Updates are automatic:** every change pushed to `main` on GitHub rebuilds and replaces the live site within about 5 minutes, with nothing to click. Settings shows the site version (the commit) that is running.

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
npm test                                   # quote engine, Word/Excel/ZIP/email output, packing, lead times
npm run backtest                           # every price-list part x 5 scenarios, recalculated by the real Excel calculator (LibreOffice); must say 0 mismatches
npm run outputs                            # renders every scenario quote to pages and fails on any red pixel; checks every calculator reads "Ready"
npm run e2e -- http://localhost:8080/ out/e2e   # all seven steps in Chromium with the real Q-030347 PDF; must end with ERRORS []
node tests/e2e/email.cjs http://localhost:8080/ out/e2e-email 390   # the pasted-email path, no Salesforce number, at phone width
```

## Where the rules live

| Rule | Code |
| --- | --- |
| Pricing, duties, cost of money, rounding (calculator replica) | `web/core/pricing.js` |
| Gates, approvals, quick vs full path, policy conflicts | `web/core/rules.js` |
| Bid template filling | `web/core/docx.js` |
| Calculator filling | `web/core/xlsx.js` |
| Salesforce PDF import | `web/core/salesforce.js` |
| Customer email import | `web/core/intake.js` |
| Emails, ZIP, filing instructions | `web/core/emails.js`, `web/core/package.js` |
| Sales tax lookup and shipping rates | `server/tax.js`, `server/freight.js`, `web/core/tax.js` |
| Guided steps and Settings screens | `web/app.js`, `web/styles.css` |

Where the policy, the calculator and the training disagree, the app follows the stricter reading and says so in the review email (`CONFLICTS` in `rules.js`).
