# US Quote Desk

Internal web app for Advanced Navigation Corp. A salesperson drops in a Salesforce quote PDF, or types the same details, and is walked through seven steps: Customer, Products, Delivery and tax, Questions, Review, File and approve, Send. The app produces everything needed to issue the quote under the US Pricing and Bid Policy v1:

- the customer quotation on the US Bid Template (Word, plus PDF when the server has LibreOffice), with every red instruction resolved from the salesperson's answers
- the filled US Quote Price Calculator (Excel). It recalculates on open and its figures match the app.
- email drafts (.eml, attachments included): the review request to sales@adnav.us, and after approval the customer email with the PDF and the bank letter (Attachment A)
- the Gate 4 record and the nine numbered SharePoint folders in one ZIP, with filing steps for a new customer, an existing customer or a revised request (`START HERE.html`), plus the folder 07 copies of what was sent

Worked out automatically:

- **Sales tax** in every state from the ship-to address (`server/tax.js`): US Census geocoder (checks the address and the ZIP), California CDTFA and Washington DOR address lookups, Pennsylvania, Florida and New York City local rates, OpenTaxRate, the Streamlined Sales Tax ZIP tables, then the state rate. Only street, city, state and ZIP are sent. Whether the company collects tax, whether duties and shipping are taxed, and customer exemptions are separate settings and questions. If no rate can be found, the quote uses the standard "tax added at invoice" wording; it never assumes zero. OpenTaxRate allows about 10 lookups a minute per server without a key; the desk queues lookups, waits out a busy answer and re-checks by itself. An `OPENTAXRATE_KEY` from opentaxrate.com raises that limit.
- **FedEx shipping** (`server/freight.js`) from the packaging guide: every price-list part has its boxes (the guide's groups, plus family rules for parts the guide does not name, listed in Settings), dimensional weight, zone from Huntsville 35824, residential, delivery area, fuel and declared value (DAP) surcharges, Ground and 2Day. Without company FedEx keys it uses the published FedEx list rates and says so; with production keys it uses the account rate. Boxes over the FedEx standard limits are not guessed: the app asks for a FedEx quote.
- **Lead time** from the Salesforce Item Lead Time report, pricing rules, gates and approvals (`web/core/rules.js`).

Quotes save automatically in each user's browser (quotes in localStorage, uploaded files in IndexedDB). Shared settings (account owners, tax setup, packing, remembered customers) are kept on the server. Nothing is sent to Salesforce, SharePoint or Outlook. The app only produces files.

## Run it

Node 22.9 or later.

```bash
npm start            # http://localhost:8080
```

`web/` is a static site, so you can also host it anywhere (SharePoint, S3, Netlify, IIS). Without the server, PDF falls back to the browser's print-to-PDF, and the salesperson enters the freight figure instead of using the FedEx button.

### Host it on Render (free)

1. Open **[Deploy to Render](https://render.com/deploy?repo=https://github.com/DetahMC/adnav-us-quote-desk)**, sign in with GitHub and give Render access to this repository. (Or: Render dashboard > **New > Blueprint** > this repository.) Render reads `render.yaml`.
2. Fill in:
   - `SITE_PASSWORD`: the team password for the whole site (required on a public host: the site contains the price list and the bank letter). The browser asks for any user name plus this password.
   - `ADMIN_PASSWORD` (optional): a second password needed to change Settings.
   - `GITHUB_TOKEN` (recommended): a fine-grained GitHub token with **Contents: read and write** on this repository only. Settings are then saved as small commits to `config/shared-settings.json`, so they survive restarts. Render ignores that folder, so a save does not redeploy the site. Without the token, settings live on the host's disk, which the free plan wipes on every restart; Settings > Backup then lets you download and restore them.
   - FedEx keys: leave empty to use the published list rates.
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

Without keys the app quotes FedEx published list rates (2026 rate tables in `server/data/fedex-data.json`; the weekly fuel surcharge is read from fedex.com, and admins can add weeks in Settings). To quote the company's account rates instead:

1. In the FedEx Developer Portal, create a project with the **Rate API** and link the company FedEx account.
2. On the project's **Production key** tab, pick the company account (the Rate API needs no FedEx certification). Test (sandbox) keys only return FedEx sample prices, so the app ignores them for quotes.
3. Set `FEDEX_CLIENT_ID`, `FEDEX_CLIENT_SECRET` and `FEDEX_ACCOUNT_NUMBER` on the host (Render > the service > Environment), and remove `FEDEX_ENV`. Locally, use a `.env` file (never committed).
4. Settings > Shipping and packing > **Test the FedEx connection** says whether the keys are test keys, refused, missing the account number, or live.

The server calls the Rate API only. It never creates shipments or labels.

## Settings

Admins change these in the app (**Settings** in the top bar), and every user sees the change:

| Tab | What it holds |
| --- | --- |
| Account owners | Name, title, email, phone; default owner; deactivate people who leave |
| Sales tax | Every state or only registered states; whether duties are taxable; states where shipping is taxed |
| Shipping and packing | Fuel surcharge weeks; how parts outside the packaging guide ship |
| Company and rates | Second contact, SAM.gov UEI, cost of money, duty and Section 301 rates |
| Backup | Download and restore settings; download and restore this browser's quotes |

`web/data/settings.json` holds the starting values. Data files:

- `web/data/pricelist.json`: FY2027 September price list
- `web/data/packaging.json`: shipping guide boxes and weights
- `web/data/leadtimes.json`: Salesforce Item Lead Time report
- `server/data/sst-data.json`: Streamlined Sales Tax rate tables; `server/data/fedex-data.json`: FedEx zones and list rates

## Tests

```bash
npm test                                   # quote engine, Word/Excel/ZIP/email output, packing, lead times
npm run backtest                           # every price-list part x 5 scenarios, recalculated by the real Excel calculator (LibreOffice); must say 0 mismatches
npm run e2e -- http://localhost:8080/ out/e2e   # all seven steps in Chromium with the real Q-030347 PDF; must end with ERRORS []
```

## Where the rules live

| Rule | Code |
| --- | --- |
| Pricing, duties, cost of money, rounding (calculator replica) | `web/core/pricing.js` |
| Gates, approvals, quick vs full path, policy conflicts | `web/core/rules.js` |
| Bid template filling | `web/core/docx.js` |
| Calculator filling | `web/core/xlsx.js` |
| Salesforce PDF import | `web/core/salesforce.js` |
| Emails, ZIP, filing instructions | `web/core/emails.js`, `web/core/package.js` |
| Sales tax lookup and shipping rates | `server/tax.js`, `server/freight.js`, `web/core/tax.js` |
| Guided steps and Settings screens | `web/app.js`, `web/styles.css` |

Where the policy, the calculator and the training disagree, the app follows the stricter reading and says so in the review email (`CONFLICTS` in `rules.js`).
