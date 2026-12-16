# 4Leaf Admin (owner app for Windows)

One window that controls every 4Leaf program: a tab per program (built from the
website's `products.js`, so new products show up by themselves), plus **Store & PayPal**
and **Tax & Compliance**.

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

Build: `./build.sh` (Go 1.22+, no other dependencies). Test the key reader: `go run . --selftest`.
