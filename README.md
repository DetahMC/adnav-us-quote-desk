# US Quote Desk

Internal web app for Advanced Navigation Corp. A salesperson drops in a Salesforce quote PDF, or types the same details. The app produces everything needed to issue the quote under the US Pricing and Bid Policy v1:

- the customer quotation on the US Bid Template (Word, plus PDF when the server has LibreOffice), with every red instruction resolved
- the filled US Quote Price Calculator (Excel). It recalculates on open and its figures match the app.
- email drafts (.eml, attachments included): the review request to sales@adnav.us and the customer email to send after approval
- the Gate 4 record, terms notes and the nine numbered SharePoint folders, all in one ZIP, with step-by-step filing instructions (`START HERE.html`)

Quotes save automatically in the browser (quotes in localStorage, uploaded files in IndexedDB). Nothing is sent to Salesforce, SharePoint or Outlook. The app only produces files.

## Run it

Node 22.9 or later.

```bash
npm start            # http://localhost:8080
```

`web/` is a static site, so you can also host it anywhere (SharePoint, S3, Netlify, IIS). Without the server, PDF falls back to the browser's print-to-PDF, and the salesperson enters the freight figure instead of using the FedEx button.

### Host it on Render (free)

1. Sign in at [render.com](https://render.com) with GitHub and give Render access to this repository.
2. Click **New > Blueprint** and pick this repository. Render reads `render.yaml`.
3. Enter a `SITE_PASSWORD` (the team password). Fill in the FedEx keys, or leave them empty.
4. Click **Apply**. The first build takes about 5 minutes. The site is then at `https://us-quote-desk.onrender.com` (or similar).

The free plan sleeps after 15 minutes without visitors, and the first visit after that takes about a minute. PDF conversion takes about 12 seconds on the free plan. Every push to `main` redeploys.

Always set `SITE_PASSWORD` on a public host: the site contains the price list and the bank letter. The browser asks for any user name plus that password.

### Docker (includes LibreOffice for PDF)

```bash
docker build -t us-quote-desk .
docker run -p 8080:8080 --env-file .env us-quote-desk
```

`GET /api/health` reports which server features are on.

## FedEx rates (optional)

The server calls the FedEx Rate API only. It never creates shipments or labels. The API returns the account's rates for the boxes from the packaging guide, shipped from Huntsville.

1. In the FedEx Developer Portal, create a project with the **Rate API** and link the company FedEx account.
2. Request production keys. Test (sandbox) keys only return FedEx sample prices.
3. Copy `.env.example` to `.env` (never commit it) and fill in `FEDEX_CLIENT_ID`, `FEDEX_CLIENT_SECRET` and `FEDEX_ACCOUNT_NUMBER`. For test keys, set `FEDEX_ENV=sandbox`.

The "Get FedEx rate" button appears once the server reports FedEx as configured.

## Settings

Edit `web/data/settings.json` (one copy for every salesperson):

| Setting | What it is |
| --- | --- |
| `rates.dutyRegular`, `rates.duty301` | Duty (1.8%) and Section 301 (12.5%) rates |
| `rates.costOfMoneyRate` | Annual rate for terms over Net 45. Leave `null` until Finance sets it; the quote then flags it. |
| `tax.registeredStates` | States where we collect sales tax. Leave `null` until known. |
| `shipping.originZip` | Ship-from ZIP |

Data files:

- `web/data/pricelist.json`: FY2027 September price list (202 parts)
- `web/data/packaging.json`: shipping guide boxes and weights
- `web/data/leadtimes.json`: Salesforce Item Lead Time report. The app suggests a lead time from it.
- `web/data/tax-rates.json`: sales tax rates. Load them with `node tools/import-tax-rates.mjs` (see the comments in that file for the free sources).

## Tests

```bash
npm test                                          # quote engine, Word/Excel/ZIP/email output, lead times
NODE_PATH=$(npm root -g) node tests/e2e/browser.cjs   # end-to-end in Chromium with the real Q-030347 PDF
python3 tests/verify/compare.py                   # cross-check against LibreOffice recalculation (see make-workbooks.mjs)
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

Where the policy, the calculator and the training disagree, the app follows the stricter reading and says so in the review email (`CONFLICTS` in `rules.js`).
