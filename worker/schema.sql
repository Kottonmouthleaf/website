-- 4Leaf store database (Cloudflare D1). Safe to run more than once.
-- Money columns are whole cents (1999 = $19.99) so totals add up to the penny.

CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_key TEXT NOT NULL UNIQUE,          -- GL-XXXXX-XXXXX-XXXXX-CCCCC (Gearleaf)
  product_id TEXT NOT NULL,                  -- 'gearleaf', 'leafious', ...
  customer_email TEXT NOT NULL,
  customer_name TEXT,
  customer_state TEXT,
  status TEXT NOT NULL DEFAULT 'active',     -- active | pending | refunded | revoked
  purchased_at TEXT NOT NULL,
  updates_until TEXT NOT NULL,               -- may download every version released up to this time
  max_activations INTEGER NOT NULL DEFAULT 2,
  paypal_order_id TEXT,
  paypal_capture_id TEXT UNIQUE,
  subscription_id TEXT,
  subscription_status TEXT,
  source TEXT,                               -- NULL/'paypal' = bought, 'free' = code given away by the owner
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS licenses_email ON licenses(customer_email);
CREATE INDEX IF NOT EXISTS licenses_sub ON licenses(subscription_id);

CREATE TABLE IF NOT EXISTS activations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_id INTEGER NOT NULL,
  machine_id TEXT NOT NULL,
  machine_name TEXT,
  app_version TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  UNIQUE (license_id, machine_id)
);

-- One row per money movement: a sale, a subscription payment or a refund.
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,                        -- PayPal's time, UTC ISO-8601
  paypal_transaction_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                        -- sale | renewal | refund
  product_id TEXT NOT NULL,
  plan_type TEXT NOT NULL,                   -- lifetime | updates
  customer_email TEXT,
  customer_state TEXT,
  gross_amount INTEGER NOT NULL,             -- cents
  paypal_fee INTEGER NOT NULL,               -- cents (on a refund: fee PayPal gave back)
  net_amount INTEGER NOT NULL,               -- cents
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL,                      -- completed | pending | refunded | partially_refunded | reversed
  license_id INTEGER,
  related_transaction_id TEXT,               -- refund -> the sale it refunds
  raw TEXT
);
CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date);

CREATE TABLE IF NOT EXISTS releases (
  product_id TEXT NOT NULL,
  version TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  size INTEGER,
  released_at TEXT NOT NULL,
  notes TEXT,
  sha256 TEXT,                               -- hex, checked by the program after download
  PRIMARY KEY (product_id, version)
);

CREATE TABLE IF NOT EXISTS pending_orders (
  order_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_name TEXT,
  customer_state TEXT,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Free / beta downloads: who accepted the Terms and Privacy Policy before downloading.
CREATE TABLE IF NOT EXISTS free_downloads ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, platform TEXT NOT NULL, version TEXT, email TEXT NOT NULL, name TEXT, terms_version TEXT, agreed_at TEXT NOT NULL, country TEXT );

CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL);

-- Proof that a subscriber agreed to the Terms, Privacy Policy and automatic renewal (keep 3+ years).
CREATE TABLE IF NOT EXISTS consents ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, plan TEXT, price TEXT, currency TEXT, billing_interval TEXT, subscription_id TEXT, license_key TEXT, device TEXT, email TEXT, terms_version TEXT, disclosure TEXT, agreed_at TEXT NOT NULL, country TEXT );

-- Tax & Compliance (Dec 2026) ------------------------------------------------
-- Ledger columns added by the server's migration list: transactions.source (store | leafious |
-- backfill | manual), subscription_id, customer_country, sales_tax (cents, included in gross),
-- refunded_amount, reconciled_at, note. product_id is the program tag on every row.

-- Everything PayPal says happened on the account (Transaction Search), for the 1099-K check.
CREATE TABLE IF NOT EXISTS paypal_activity ( transaction_id TEXT PRIMARY KEY, date TEXT NOT NULL, event_code TEXT, gross INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, currency TEXT, status TEXT, reference_id TEXT, payer_email TEXT, item TEXT, matched INTEGER NOT NULL DEFAULT 0 );
CREATE INDEX IF NOT EXISTS paypal_activity_date ON paypal_activity(date);

-- The owner's filing checklist (estimated payments, Illinois returns, Schedule C ...).
CREATE TABLE IF NOT EXISTS tax_filings ( id INTEGER PRIMARY KEY AUTOINCREMENT, period TEXT NOT NULL, form TEXT NOT NULL, due_date TEXT, status TEXT NOT NULL DEFAULT 'todo', filed_at TEXT, amount INTEGER, note TEXT, UNIQUE (period, form) );

-- PayPal disputes and chargebacks (money on hold until they close).
CREATE TABLE IF NOT EXISTS disputes ( id TEXT PRIMARY KEY, created TEXT, updated TEXT, status TEXT, reason TEXT, amount INTEGER, currency TEXT, transaction_id TEXT, product_id TEXT, outcome TEXT );
