# 4Leaf store server

Runs at `4leafsoftware.com/api/*` as a Cloudflare Pages Function (`/functions/api/[[path]].js` loads `src/index.js`). Bindings are in `/wrangler.toml`. The pages (`/gearleaf/`, `/account/`, `/admin/`, `/admin/taxes/`) call it.

- **Selling switch:** `GEARLEAF_LIVE` in `/config.js`. The server reads the same switch, so nobody can buy while it's `false`.
- **Prices, activations per PC, new products:** `src/products.js`.
- **PayPal:** reuses the PayPal Business keys saved for Leafious (KV `paypal:live`). PayPal plans and the webhook are created by the "Connect PayPal payment alerts" button on `/admin/`.
- **Database:** D1 `fourleaf-store`, tables in `schema.sql`. Money is stored in cents.
- **Program files:** private R2 bucket `fourleaf-downloads`, uploaded from `/admin/`.
- **Owner password:** secret `ADMIN_PASSWORD` on the Cloudflare Pages project `4leafsoftware`.

## API for programs

`POST /api/license/verify` with JSON `{ product_id, license_key, machine_id, machine_name, app_version }`.
Returns `{ valid, reason?, updates_until, latest_version, latest_allowed, payload, signature }`.
`signature` is Ed25519 over `payload`; the public key is at `GET /api/license/public-key`, so a program can keep the signed answer and trust it offline.

## Gearleaf's built-in license check

Gearleaf 1.5 already has a license client. In Gearleaf's settings, **License server URL** must be
`https://4leafsoftware.com/api/gearleaf/v1` (the build's default is a placeholder). It calls:

- `POST /api/gearleaf/v1/activate` `{ license_key, install_id, machine, app_version }`
- `POST /api/gearleaf/v1/check` `{ license_key, install_id, app_version }`

and reads `{ license_id, status, update_eligible, cloud_backup_enabled, latest_version, download_url, sha256, message }`.
Keys are `GL-XXXXX-XXXXX-XXXXX-CCCCC`; the last group is the checksum Gearleaf checks offline (`keySalt` in `src/products.js`).
Each Gearleaf install (`install_id`) uses one of the license's PC slots.

## Free codes

On /admin, "Give a free code" makes a working license key at no charge (`POST /api/admin/free-licenses` with product_id, email, name, note, updates = none | 1y | forever). These licenses have `source = 'free'`, never touch the tax ledger, and can be turned off from the same page (`POST /api/admin/free-licenses/revoke`), which makes the program reject the key.
