# 4Leaf Admin (owner app for Windows)

One window that controls every 4Leaf program: a tab per program (built from the
website's `products.js`, so new products show up by themselves), plus Home, Find a customer,
LIVE Stats, PayPal, Prices, Free access, Taxes and the Activity log.

New in 1.4.3:
- Fixed: after the window sat minimized or covered for a while, Statdrop, Ringside and every
  other tab said "Failed to fetch" and Try again did nothing until the app was restarted.
  Edge slowed the page's 20-second check-ins, and the program behind the window quit after
  2 minutes without one. Now it quits only when its own window closes, and the window is
  started with Edge's background throttling turned off. If the program ever does stop, the
  page says to reopen the app instead of "Failed to fetch".

New in 1.3.0:
- **Home**: what needs you (PayPal problems, tax deadlines, disputes, Ringside applications,
  keys or passwords left on the Desktop) and this month's numbers.
- **Find a customer**: one search over store licenses, Leafious keys, payments, free downloads
  and Terms records (`GET /api/admin/customer`).
- **PayPal**: one page for the PayPal keys (Leafious and the store share them), Live/Sandbox and alerts.
- **Prices**: every program's prices with one Save. Store prices are saved in the store's settings
  table (`POST /api/admin/prices`, overriding `worker/src/products.js`); Leafious prices are
  published and sent to PayPal in the same step.
- **Free access**: one form for every program (Leafious keys or store codes).
- **Activity log**: every change made from the app, kept in `%APPDATA%\4Leaf Admin\activity.log`
  (no secrets are written).
- **LIVE Stats** tab: connects with the LIVE Stats address and its ADMIN_TOKEN (saved with DPAPI).
- Cancel PayPal billing in one click (`POST /api/admin/licenses/cancel-billing`): store licenses by
  key, Leafious subscriptions by their PayPal ID (Leafious bills through the same PayPal account).
- Confirm boxes instead of browser pop-ups (type-to-confirm for deletes), a "data on screen is
  N minutes old" line, and Taxes cut to three sub-tabs with a simpler period picker.

- **Leafious tab**: everything the old /admin/leafious page did (PayPal keys, prices,
  trial/beta settings, subscribers), signed with the owner key.
- **Gearleaf tab** (and any product sold in the store, `worker/src/products.js`): store
  status, upload new versions, free codes.
- **Every tab**: that program's free downloads (Terms/Privacy accepted).
- **Store & PayPal**: PayPal status, payment alerts, all free downloads.
- **Tax & Compliance**: one ledger for every program (each entry tagged with its program).
  Filters by program, year, quarter, IRS estimate period, month or custom dates. Sub-tabs:
  Overview (Schedule C totals, by program, by month), Ledger (search, receipts, hand entries),
  Quarters (calendar + IRS periods, mark estimated payments paid), States (sales-tax nexus),
  Illinois sales tax (on/off switch, rate, Account ID, ST-1 helper), Forms & records
  (1099-K check against PayPal Transaction Search, W-9/1099-NEC, filing checklist), Exports (CSV + PDF).
  Server side: `/api/admin/tax/*` in `worker/src/index.js`; rules in `worker/src/tax-rules.js`.

The owner password and the Leafious owner key are asked for once, then remembered in
`%APPDATA%\4Leaf Admin\settings.json`, encrypted with Windows DPAPI (only this Windows
user on this PC can read them). "Forget saved password & key" in the app clears them.
Nothing secret is in this folder or the website.

How it runs: the exe serves the `ui/` page on 127.0.0.1 only and opens it in its own
Edge app window. It talks to `https://4leafsoftware.com/api/admin/*` (store) and
`/api/leafious/admin` (Leafious), the same server routes the old web pages used.

Updates (1.3.1+): private, through the store. Nothing is published publicly. To ship a new version:
raise `appVersion` in main.go, run `./build.sh`, then in the app click "Publish an update" (bottom of
the sidebar) and pick the new exe. It is uploaded to the store's R2 file storage as product
`admin-app` (needs R2 set up). The app asks `/api/admin/app-update` with the owner sign-in at start
and every 3 hours, shows "Update now" in the sidebar, downloads from `/api/admin/app-update/download`,
checks the SHA-256, swaps the file and restarts. Both routes need the owner admin token.

Build: `./build.sh` (Go 1.22+, no other dependencies). Test the key reader: `go run . --selftest`.
