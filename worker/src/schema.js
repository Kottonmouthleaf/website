// Generated from ../schema.sql. The server creates any missing tables on its first request.
export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS licenses ( id INTEGER PRIMARY KEY AUTOINCREMENT, license_key TEXT NOT NULL UNIQUE, product_id TEXT NOT NULL, customer_email TEXT NOT NULL, customer_name TEXT, customer_state TEXT, status TEXT NOT NULL DEFAULT 'active', purchased_at TEXT NOT NULL, updates_until TEXT NOT NULL, max_activations INTEGER NOT NULL DEFAULT 2, paypal_order_id TEXT, paypal_capture_id TEXT UNIQUE, subscription_id TEXT, subscription_status TEXT, source TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) )",
  'CREATE INDEX IF NOT EXISTS licenses_email ON licenses(customer_email)',
  'CREATE INDEX IF NOT EXISTS licenses_sub ON licenses(subscription_id)',
  'CREATE TABLE IF NOT EXISTS activations ( id INTEGER PRIMARY KEY AUTOINCREMENT, license_id INTEGER NOT NULL, machine_id TEXT NOT NULL, machine_name TEXT, app_version TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, UNIQUE (license_id, machine_id) )',
  "CREATE TABLE IF NOT EXISTS transactions ( id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, paypal_transaction_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, product_id TEXT NOT NULL, plan_type TEXT NOT NULL, customer_email TEXT, customer_state TEXT, gross_amount INTEGER NOT NULL, paypal_fee INTEGER NOT NULL, net_amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'USD', status TEXT NOT NULL, license_id INTEGER, related_transaction_id TEXT, raw TEXT )",
  'CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date)',
  'CREATE TABLE IF NOT EXISTS releases ( product_id TEXT NOT NULL, version TEXT NOT NULL, file_key TEXT NOT NULL, file_name TEXT NOT NULL, size INTEGER, released_at TEXT NOT NULL, notes TEXT, sha256 TEXT, PRIMARY KEY (product_id, version) )',
  'CREATE TABLE IF NOT EXISTS pending_orders ( order_id TEXT PRIMARY KEY, product_id TEXT NOT NULL, customer_email TEXT NOT NULL, customer_name TEXT, customer_state TEXT, amount INTEGER NOT NULL, created_at TEXT NOT NULL )',
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS consents ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, plan TEXT, price TEXT, currency TEXT, billing_interval TEXT, subscription_id TEXT, license_key TEXT, device TEXT, email TEXT, terms_version TEXT, disclosure TEXT, agreed_at TEXT NOT NULL, country TEXT )',
  'CREATE TABLE IF NOT EXISTS free_downloads ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, platform TEXT NOT NULL, version TEXT, email TEXT NOT NULL, name TEXT, terms_version TEXT, agreed_at TEXT NOT NULL, country TEXT )',
  'CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS paypal_activity ( transaction_id TEXT PRIMARY KEY, date TEXT NOT NULL, event_code TEXT, gross INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, currency TEXT, status TEXT, reference_id TEXT, payer_email TEXT, item TEXT, matched INTEGER NOT NULL DEFAULT 0 )',
  'CREATE INDEX IF NOT EXISTS paypal_activity_date ON paypal_activity(date)',
  "CREATE TABLE IF NOT EXISTS tax_filings ( id INTEGER PRIMARY KEY AUTOINCREMENT, period TEXT NOT NULL, form TEXT NOT NULL, due_date TEXT, status TEXT NOT NULL DEFAULT 'todo', filed_at TEXT, amount INTEGER, note TEXT, UNIQUE (period, form) )",
  'CREATE TABLE IF NOT EXISTS disputes ( id TEXT PRIMARY KEY, created TEXT, updated TEXT, status TEXT, reason TEXT, amount INTEGER, currency TEXT, transaction_id TEXT, product_id TEXT, outcome TEXT )'
];
