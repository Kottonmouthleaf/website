// 4Leaf store API: PayPal checkout, license keys, downloads and the sales ledger.
// Runs at 4leafsoftware.com/api/* as a Cloudflare Pages Function (see /functions/api).
import { PRODUCTS } from './products.js';
import { SCHEMA } from './schema.js';
import { HOME, PROGRAM_NAMES, NEXUS, NEXUS_NOTES, WATCH_AT, FORM_1099K, IRS_PERIODS, SCHEDULE_C } from './tax-rules.js';

const SITE = 'https://4leafsoftware.com';
const BRAND = '4Leaf Software & Development';

export default {
  async fetch(req, env, ctx) {
    try {
      if (!schemaReady) {
        await env.DB.batch(SCHEMA.map(q => env.DB.prepare(q)));
        for (const q of MIGRATIONS) { try { await env.DB.prepare(q).run(); } catch { /* already done */ } }
        schemaReady = true;
      }
      return await route(req, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e && e.stack || e);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  }
};

let schemaReady = false;
// Changes to tables that already exist. Each one fails harmlessly once it's done.
const MIGRATIONS = ['ALTER TABLE releases ADD COLUMN sha256 TEXT', 'ALTER TABLE licenses ADD COLUMN source TEXT', 'ALTER TABLE licenses ADD COLUMN note TEXT',
  // Tax & Compliance (Dec 2026): every ledger row says where it came from and what tax was in it.
  'ALTER TABLE transactions ADD COLUMN source TEXT', 'ALTER TABLE transactions ADD COLUMN subscription_id TEXT',
  'ALTER TABLE transactions ADD COLUMN customer_country TEXT', 'ALTER TABLE transactions ADD COLUMN sales_tax INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE transactions ADD COLUMN refunded_amount INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE transactions ADD COLUMN reconciled_at TEXT',
  'ALTER TABLE transactions ADD COLUMN note TEXT', 'CREATE INDEX IF NOT EXISTS transactions_product ON transactions(product_id, date)',
  'ALTER TABLE pending_orders ADD COLUMN sales_tax INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE pending_orders ADD COLUMN customer_country TEXT', 'ALTER TABLE licenses ADD COLUMN customer_country TEXT',
  'ALTER TABLE consents ADD COLUMN customer_state TEXT'];
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

async function route(req, env, ctx) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });

  // Leafious owner panel (/admin/leafious). Passes the owner-signed request on to the
  // Leafious server unchanged; that server checks the owner signature, not this one.
  if (p === '/api/leafious/admin' && m === 'POST') return leafiousAdmin(req);

  // Public store
  if (p === '/api/store/config' && m === 'GET') return storeConfig(env);
  if (p === '/api/checkout/create-order' && m === 'POST') return createOrder(req, env);
  if (p === '/api/checkout/capture' && m === 'POST') return captureOrder(req, env);
  if (p === '/api/subscription/create' && m === 'POST') return createSubscription(req, env);
  if (p === '/api/subscription/confirm' && m === 'POST') return confirmSubscription(req, env);
  if (p === '/api/paypal/webhook' && m === 'POST') return paypalWebhook(req, env);
  if (p === '/api/free/claim' && m === 'POST') return freeClaim(req, env);
  if (p === '/api/consent' && m === 'POST') return saveConsent(req, env);

  // Programs call these. Gearleaf's "License server URL" is https://4leafsoftware.com/api/gearleaf/v1
  const app = p.match(/^\/api\/([a-z0-9-]+)\/v1\/(activate|check)$/);
  if (app && m === 'POST') return appLicense(req, env, app[1], app[2]);
  // Opening the base address in a browser shows that the server is up.
  const gate = p.match(/^\/api\/([a-z0-9-]+)\/v1\/access$/);
  if (gate && m === 'POST' && Object.hasOwn(PRODUCTS, gate[1]) && PRODUCTS[gate[1]].ownerSwitch) return appAccess(req, env, gate[1]);
  const appBase = p.match(/^\/api\/([a-z0-9-]+)\/v1(\/(activate|check))?\/?$/);
  if (appBase && m === 'GET' && PRODUCTS[appBase[1]]) {
    const base = url.origin + '/api/' + appBase[1] + '/v1';
    return json({ ok: true, service: '4Leaf license server', product_id: appBase[1], license_server_url: base,
      endpoints: { activate: 'POST ' + base + '/activate', check: 'POST ' + base + '/check' } });
  }
  if (p === '/api/license/verify' && m === 'POST') return licenseVerify(req, env);
  if (p === '/api/license/public-key' && m === 'GET') return json({ alg: 'Ed25519', public_key: (await signingKeys(env)).publicB64 });

  // Customer account
  if (p === '/api/account/login' && m === 'POST') return accountLogin(req, env);
  if (p === '/api/account' && m === 'GET') return accountInfo(req, env);
  if (p === '/api/account/reset-activation' && m === 'POST') return resetActivation(req, env);
  if (p === '/api/account/cancel-subscription' && m === 'POST') return cancelSubscription(req, env);
  if (p === '/api/download' && m === 'GET') return download(url, env);

  // Owner only
  if (p === '/api/admin/login' && m === 'POST') return adminLogin(req, env);
  if (p.startsWith('/api/admin/')) {
    await requireAdmin(req, env);
    if (p === '/api/admin/status' && m === 'GET') return adminStatus(env);
    if (p === '/api/admin/connect-paypal' && m === 'POST') return connectPaypal(env);
    if (p === '/api/admin/taxes' && m === 'GET') return taxSummary(url, env);
    if (p === '/api/admin/transactions.csv' && m === 'GET') return transactionsCsv(url, env);
    if (p === '/api/admin/releases' && m === 'GET') return listReleases(env);
    if (p === '/api/admin/free-licenses' && m === 'GET') return listFreeLicenses(env);
    if (p === '/api/admin/free-downloads' && m === 'GET') return listFreeDownloads(env);
    if (p === '/api/admin/free-licenses' && m === 'POST') return giveFreeLicense(req, env);
    if (p === '/api/admin/free-licenses/revoke' && m === 'POST') return revokeFreeLicense(req, env);
    if (p === '/api/admin/releases' && m === 'PUT') return uploadRelease(req, url, env);
    if (p === '/api/admin/prices' && m === 'POST') return savePrices(req, env);
    if (p === '/api/admin/access' && m === 'POST') return saveAccess(req, env);
    if (p === '/api/admin/app-update' && m === 'GET') return appUpdates(env);
    if (p === '/api/admin/app-update/download' && m === 'GET') return appUpdateDownload(url, env);
    if (p === '/api/admin/customer' && m === 'GET') return findCustomer(url, env);
    if (p === '/api/admin/licenses/cancel-billing' && m === 'POST') return adminCancelBilling(req, env);
    // Tax & Compliance
    if (p === '/api/admin/tax/center' && m === 'GET') return taxCenter(url, env);
    if (p === '/api/admin/tax/transactions' && m === 'GET') return taxTransactions(url, env);
    if (p === '/api/admin/tax/export.csv' && m === 'GET') return taxExport(url, env);
    if (p === '/api/admin/tax/receipt' && m === 'GET') return receipt(url, env);
    if (p === '/api/admin/tax/settings' && m === 'GET') return json(await taxSettings(env));
    if (p === '/api/admin/tax/settings' && m === 'POST') return saveTaxSettings(req, env);
    if (p === '/api/admin/tax/sync' && m === 'POST') return paypalSync(req, env);
    if (p === '/api/admin/tax/entry' && m === 'POST') return manualEntry(req, env);
    if (p === '/api/admin/tax/entry/delete' && m === 'POST') return deleteManualEntry(req, env);
    if (p === '/api/admin/tax/filings' && m === 'POST') return saveFiling(req, env);
  }
  fail(404, 'Not found');
}

// ---------- helpers ----------
function corsHeaders(req) {
  const o = req.headers.get('Origin') || '';
  const ok = /^https:\/\/(www\.)?4leafsoftware\.com$/.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o);
  return ok ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Vary': 'Origin' } : {};
}
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
}
async function body(req) { try { return await req.json(); } catch { fail(400, 'Bad request'); } }
const now = () => new Date().toISOString();
const cents = v => Math.round(parseFloat(v || '0') * 100);
const dollars = c => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2);
const product = id => PRODUCTS[id] || fail(400, 'Unknown product');
// Prices set in 4Leaf Admin (settings row 'price:<id>') win over products.js, so the owner
// can change a price without a website change. products.js stays the default.
async function priced(env, id) {
  const prod = product(id);
  let o = null;
  try { o = JSON.parse(await setting(env, 'price:' + id) || 'null'); } catch { o = null; }
  return o ? { ...prod, lifetimePrice: o.lifetime || prod.lifetimePrice, updatesPrice: o.updates || prod.updatesPrice } : prod;
}
// Codes, versions and license checks work for EVERY program (the owner can hand out codes
// before a program launches). Programs not sold in the store get plain keys like LC-XXXX-XXXX-XXXX.
// Selling and prices still only use PRODUCTS above.
const codeProduct = id => PRODUCTS[id] || (/^[a-z][a-z0-9-]{1,29}$/.test(String(id || ''))
  ? { name: id.charAt(0).toUpperCase() + id.slice(1), keyPrefix: id.replace(/-/g, '').slice(0, 2).toUpperCase(), maxActivations: 2 }
  : fail(400, 'Unknown product'));
const cleanEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length < 200;
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));

async function setting(env, key) {
  const r = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return r ? r.value : null;
}
async function setSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();
}

// Is a product switched on? Reads the same switch the website uses (config.js),
// so "flip Gearleaf live" is one change in one place.
let liveCache = { at: 0, text: '' };
async function isLive(env, id) {
  const prod = product(id);
  if (prod.ownerSwitch) return (await access(env, id)).mode === 'paid';
  if (env.FORCE_LIVE && env.FORCE_LIVE.split(',').includes(id)) return true;
  if (Date.now() - liveCache.at > 60000) {
    try {
      const u = SITE + '/config.js?t=' + Date.now();
      const r = env.ASSETS ? await env.ASSETS.fetch(new Request(u)) : await fetch(u, { cf: { cacheTtl: 0 } });
      if (r.ok) liveCache = { at: Date.now(), text: await r.text() };
    } catch { /* keep old value */ }
  }
  return new RegExp(prod.liveFlag + '\\s*:\\s*true\\b').test(liveCache.text);
}

// ---------- free or paid (products with ownerSwitch) ----------
// One settings row per product, written only by the owner in 4Leaf Admin. Free is the default.
// Paid: the website sells it and every copy, downloaded before or after, needs a key. Free: every copy just runs.
async function access(env, id) {
  let a = null;
  try { a = JSON.parse(await setting(env, 'access:' + id) || 'null'); } catch { a = null; }
  return { mode: a && a.mode === 'paid' ? 'paid' : 'free', message: (a && a.message) || '', since: (a && a.since) || null };
}

async function saveAccess(req, env) {
  const b = await body(req);
  const id = String(b.product_id || '');
  if (!product(id).ownerSwitch) fail(400, 'This program has no free/paid switch.');
  if (b.mode !== 'free' && b.mode !== 'paid') fail(400, 'Choose free or paid.');
  const old = await access(env, id);
  if (b.mode === 'paid') {
    if (!(Number((await priced(env, id)).lifetimePrice) > 0)) fail(400, 'Set a price first.');
    // Never lock people out while they have no way to buy.
    try { await paypalToken(env); } catch { fail(400, 'PayPal isn\'t connected, so nobody could buy it. Check the PayPal page first.'); }
    if (ppEnv(env) === 'live' && !await setting(env, 'webhook:live')) fail(400, 'PayPal payment alerts are off. Turn them on from the PayPal page first.');
  }
  await setSetting(env, 'access:' + id, JSON.stringify({ mode: b.mode, message: String(b.message || '').trim().slice(0, 200), since: old.mode === b.mode && old.since ? old.since : now() }));
  return json({ ok: true, ...await access(env, id) });
}

// The game: POST { install_id, nonce, app_version, license_key?, machine? } at every start.
// The answer is signed, so the game can keep it for a while and nobody can write their own.
async function appAccess(req, env, id) {
  const b = await body(req);
  const install = String(b.install_id || '').slice(0, 128);
  if (!install) fail(400, 'install_id is required');
  const a = await access(env, id);
  const out = { product_id: id, install_id: install, nonce: String(b.nonce || '').slice(0, 64), mode: a.mode, allowed: a.mode === 'free', status: a.mode, price: '', message: '', issued_at: now() };
  if (a.mode === 'paid') {
    out.price = (await priced(env, id)).lifetimePrice;
    out.message = a.message;
    if (String(b.license_key || '').trim()) {
      const r = await (await appLicense({ json: async () => b }, env, id, 'check')).json();
      out.status = r.status; out.allowed = r.status === 'active';
      if (!out.allowed) out.message = r.message || '';
    }
  }
  const payload = JSON.stringify(out);
  const { privateKey } = await signingKeys(env);
  return json({ payload, signature: b64(await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, new TextEncoder().encode(payload))) });
}

// ---------- PayPal ----------
// Uses the PayPal Business keys already saved for Leafious (KV "paypal:live"),
// unless PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET are set on this worker.
const ppEnv = env => (env.PAYPAL_ENV === 'sandbox' ? 'sandbox' : 'live');
const ppBase = env => ppEnv(env) === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';

async function paypalCreds(env) {
  if (env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET) return { id: env.PAYPAL_CLIENT_ID, secret: env.PAYPAL_CLIENT_SECRET };
  if (!env.LEAFIOUS) fail(503, 'PayPal is not connected yet.');
  const raw = await env.LEAFIOUS.get('paypal:' + ppEnv(env));
  if (!raw) fail(503, 'PayPal is not connected yet.');
  let o; try { o = JSON.parse(raw); } catch { fail(503, 'PayPal keys could not be read.'); }
  const pick = re => { for (const k of Object.keys(o)) if (re.test(k) && typeof o[k] === 'string') return o[k]; };
  const id = pick(/^client[_-]?id$/i) || pick(/^id$/i) || pick(/client/i);
  const secret = pick(/^(client[_-]?)?secret$/i) || pick(/secret/i);
  // Names only (never values), so a failed sign-in can be explained.
  const fields = Object.keys(o).map(k => k + ':' + typeof o[k] + (typeof o[k] === 'string' ? '(' + o[k].length + ')' : '')).join(', ');
  if (!id || !secret) fail(503, 'PayPal keys could not be read. Saved fields: ' + fields);
  return { id: id.trim(), secret: secret.trim(), fields };
}

let tokenCache = { token: '', exp: 0, env: '' };
async function paypalToken(env) {
  if (tokenCache.token && tokenCache.exp > Date.now() + 60000 && tokenCache.env === ppEnv(env)) return tokenCache.token;
  const c = await paypalCreds(env);
  const r = await fetch(ppBase(env) + '/v1/oauth2/token', {
    method: 'POST', body: 'grant_type=client_credentials',
    headers: { Authorization: 'Basic ' + btoa(c.id + ':' + c.secret), 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    fail(503, `Could not sign in to PayPal (${ppEnv(env)}): ${e.error || r.status}${e.error_description ? ' – ' + e.error_description : ''}. Saved fields: ${c.fields || 'worker secrets'}`);
  }
  const j = await r.json();
  tokenCache = { token: j.access_token, exp: Date.now() + j.expires_in * 1000, env: ppEnv(env) };
  return j.access_token;
}

async function pp(env, method, path, data, extraHeaders = {}) {
  const r = await fetch(ppBase(env) + path, {
    method, body: data ? JSON.stringify(data) : undefined,
    headers: { Authorization: 'Bearer ' + await paypalToken(env), 'Content-Type': 'application/json', Prefer: 'return=representation', ...extraHeaders }
  });
  const text = await r.text();
  let j = {}; try { j = text ? JSON.parse(text) : {}; } catch { }
  if (!r.ok) { console.error('PayPal', method, path, r.status, text.slice(0, 500)); const e = new HttpError(502, 'PayPal said no: ' + (j.details?.[0]?.description || j.message || r.status)); e.paypal = j; throw e; }
  return j;
}

// ---------- store ----------
async function storeConfig(env) {
  const products = {};
  for (const id of Object.keys(PRODUCTS)) {
    const p = await priced(env, id);
    const live = await isLive(env, id);
    // A product with the free/paid switch costs nothing while it's free, so /get/ stays its $0 checkout.
    products[id] = { name: p.name, live, lifetime_price: p.ownerSwitch && !live ? '0.00' : p.lifetimePrice,
      updates_price: p.updatesPrice || null, updates_interval: p.updatesInterval || null, max_activations: p.maxActivations };
  }
  let clientId = null;
  try { clientId = (await paypalCreds(env)).id; } catch { }
  const t = await taxSettings(env);
  return json({ paypal_client_id: clientId, paypal_env: ppEnv(env), products,
    sales_tax: t.enabled ? { state: t.state, rate: t.rate } : null });
}

async function createOrder(req, env) {
  const b = await body(req);
  const prod = await priced(env, b.product_id);
  if (!await isLive(env, b.product_id)) fail(403, prod.name + ' is not on sale yet.');
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Please enter a valid email address.');
  const state = String(b.state || '').slice(0, 40);
  if (!state) fail(400, 'Please choose your state.');
  // Illinois buyers pay Illinois sales tax (when it's switched on in 4Leaf Admin).
  const price = cents(prod.lifetimePrice);
  const rate = await taxRateFor(env, state);
  const tax = rate ? taxOn(price, rate) : 0;
  const usd = c => ({ currency_code: 'USD', value: dollars(c) });
  const order = await pp(env, 'POST', '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: b.product_id,
      custom_id: b.product_id + '|lifetime',
      description: prod.name + ' Lifetime License',
      amount: { ...usd(price + tax), breakdown: { item_total: usd(price), ...(tax ? { tax_total: usd(tax) } : {}) } },
      items: [{ name: prod.name + ' Lifetime License', quantity: '1', category: 'DIGITAL_GOODS',
        unit_amount: usd(price), ...(tax ? { tax: usd(tax) } : {}) }]
    }],
    application_context: { brand_name: BRAND, shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW' }
  });
  const country = usCountry(state) || req.headers.get('CF-IPCountry') || null;
  await env.DB.prepare('INSERT OR REPLACE INTO pending_orders (order_id, product_id, customer_email, customer_name, customer_state, amount, created_at, sales_tax, customer_country) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(order.id, b.product_id, email, String(b.name || '').slice(0, 100) || null, state, price + tax, now(), tax, country).run();
  return json({ id: order.id, sales_tax: tax ? dollars(tax) : null, total: dollars(price + tax) });
}

async function captureOrder(req, env) {
  const b = await body(req);
  const orderId = String(b.order_id || '');
  const pend = await env.DB.prepare('SELECT * FROM pending_orders WHERE order_id = ?').bind(orderId).first();
  if (!pend) fail(404, 'Order not found.');
  const prod = product(pend.product_id);

  // Already handled (double click, or the webhook got here first)?
  let lic = await env.DB.prepare('SELECT * FROM licenses WHERE paypal_order_id = ?').bind(orderId).first();
  if (!lic) {
    let order;
    try {
      order = await pp(env, 'POST', '/v2/checkout/orders/' + encodeURIComponent(orderId) + '/capture', {}, { 'PayPal-Request-Id': 'cap-' + orderId });
    } catch (e) {
      const issue = e.paypal?.details?.[0]?.issue;
      if (issue === 'ORDER_ALREADY_CAPTURED') order = await pp(env, 'GET', '/v2/checkout/orders/' + encodeURIComponent(orderId));
      else if (issue === 'INSTRUMENT_DECLINED') return json({ error: 'declined', restart: true }, 402);
      else throw e;
    }
    const cap = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (!cap) fail(402, 'The payment did not go through.');
    if (cap.amount?.currency_code !== 'USD' || cents(cap.amount.value) !== pend.amount) fail(402, 'Payment amount did not match.');
    if (!['COMPLETED', 'PENDING'].includes(cap.status)) fail(402, 'The payment did not go through.');
    lic = await issueLicense(env, pend, order, cap);
  }
  if (lic.status !== 'active' && lic.status !== 'pending') fail(402, 'This order was refunded.');
  const token = await signToken(env, { t: 'acct', email: lic.customer_email }, 7 * 86400);
  return json({ license_key: lic.license_key, status: lic.status, product_id: lic.product_id, email: lic.customer_email, account_token: token });
}

async function issueLicense(env, pend, order, cap) {
  const prod = product(pend.product_id);
  const existing = await env.DB.prepare('SELECT * FROM licenses WHERE paypal_capture_id = ?').bind(cap.id).first();
  if (existing) return existing;
  const when = cap.create_time || now();
  const until = prod.ownerSwitch ? '2126-01-01T00:00:00.000Z' : when; // every update included
  const status = cap.status === 'COMPLETED' ? 'active' : 'pending';
  let key;
  for (let i = 0; i < 5; i++) {
    key = await newKey(prod);
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO licenses (license_key, product_id, customer_email, customer_name, customer_state, status,
      purchased_at, updates_until, max_activations, paypal_order_id, paypal_capture_id, customer_country) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(key, pend.product_id, pend.customer_email, pend.customer_name, pend.customer_state, status, when, until,
        prod.maxActivations, order.id, cap.id, pend.customer_country || null).run();
    if (r.meta.changes) break;
    if (await env.DB.prepare('SELECT 1 FROM licenses WHERE paypal_capture_id = ?').bind(cap.id).first()) break;
  }
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE paypal_capture_id = ?').bind(cap.id).first();
  await recordCapture(env, cap, lic, 'sale', 'lifetime', pend.sales_tax || 0);
  return lic;
}

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I

// Same rule the program uses to spot typos offline (Gearleaf: LicenseService.GenerateKey).
async function newKey(prod) {
  const pick = bytes => Array.from(bytes, b => KEY_ALPHABET[b % 32]).join('');
  if (prod.keySalt) {
    const body = pick(crypto.getRandomValues(new Uint8Array(15)));
    return `${prod.keyPrefix}-${body.slice(0, 5)}-${body.slice(5, 10)}-${body.slice(10)}-${await keyChecksum(prod, body)}`;
  }
  const s = pick(crypto.getRandomValues(new Uint8Array(12)));
  return `${prod.keyPrefix}-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
async function keyChecksum(prod, body) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prod.keySalt + body)));
  return Array.from(h.slice(0, 5), b => KEY_ALPHABET[b % 32]).join('');
}

// Puts one PayPal capture in the ledger, using PayPal's own fee breakdown.
async function recordCapture(env, cap, lic, kind, planType, salesTax) {
  const bd = cap.seller_receivable_breakdown;
  const gross = cents(bd?.gross_amount?.value ?? cap.amount?.value);
  const fee = cents(bd?.paypal_fee?.value ?? '0');
  const net = bd?.net_amount ? cents(bd.net_amount.value) : gross - fee;
  await recordLedger(env, { date: cap.create_time || now(), id: cap.id, kind, product_id: lic.product_id, plan_type: planType,
    email: lic.customer_email, state: lic.customer_state, country: lic.customer_country || usCountry(lic.customer_state),
    gross, fee, net, currency: cap.amount?.currency_code || 'USD', status: cap.status === 'COMPLETED' ? 'completed' : 'pending',
    license_id: lic.id, source: 'store', sales_tax: salesTax || 0, raw: { breakdown: bd || null, status: cap.status } });
}

// ---------- the ledger ----------
// ONE function writes every money movement for EVERY program, so each row has the same fields.
// product_id is the program tag: filter on it to pull one program's paperwork.
// gross includes any sales tax collected; sales_tax says how much of gross was tax.
const usCountry = st => !st ? null : /outside/i.test(st) ? null : 'US';
async function recordLedger(env, t) {
  await env.DB.prepare(`INSERT INTO transactions (date, paypal_transaction_id, kind, product_id, plan_type, customer_email, customer_state,
      customer_country, gross_amount, paypal_fee, net_amount, currency, status, license_id, related_transaction_id, raw, source,
      subscription_id, sales_tax, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(paypal_transaction_id) DO UPDATE SET status = excluded.status, gross_amount = excluded.gross_amount,
      paypal_fee = excluded.paypal_fee, net_amount = excluded.net_amount, date = excluded.date, raw = excluded.raw,
      sales_tax = CASE WHEN excluded.sales_tax > 0 THEN excluded.sales_tax ELSE transactions.sales_tax END,
      customer_state = COALESCE(transactions.customer_state, excluded.customer_state),
      customer_country = COALESCE(transactions.customer_country, excluded.customer_country),
      subscription_id = COALESCE(transactions.subscription_id, excluded.subscription_id),
      source = COALESCE(transactions.source, excluded.source)`)
    .bind(new Date(t.date || now()).toISOString(), t.id, t.kind, t.product_id, t.plan_type, t.email || null, t.state || null, t.country || null,
      t.gross, t.fee || 0, t.net ?? (t.gross - (t.fee || 0)), t.currency || 'USD', t.status || 'completed', t.license_id || null,
      t.related || null, t.raw ? JSON.stringify(t.raw) : null, t.source || null, t.subscription_id || null, t.sales_tax || 0, t.note || null).run();
}
// Refunds give back the same share of sales tax as of the price.
const taxShare = (sale, gross) => sale.gross_amount ? Math.round((sale.sales_tax || 0) * gross / sale.gross_amount) : 0;
async function updateRefundTotals(env, sale) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(gross_amount),0) AS g FROM transactions WHERE kind = 'refund' AND related_transaction_id = ?").bind(sale.paypal_transaction_id).first();
  await env.DB.prepare('UPDATE transactions SET refunded_amount = ? WHERE id = ?').bind(r.g, sale.id).run();
  return r.g;
}

// ---------- Update & Priority Support subscription ----------
async function planId(env, id) {
  const prod = await priced(env, id);
  const key = `plan:${ppEnv(env)}:${id}:${prod.updatesInterval}:${prod.updatesPrice}`;
  let plan = await setting(env, key);
  if (plan) return plan;
  let ppProduct = await setting(env, `ppproduct:${ppEnv(env)}:${id}`);
  if (!ppProduct) {
    const p = await pp(env, 'POST', '/v1/catalogs/products', { name: prod.name + ' Updates & Priority Support', type: 'SERVICE', category: 'SOFTWARE' });
    ppProduct = p.id;
    await setSetting(env, `ppproduct:${ppEnv(env)}:${id}`, ppProduct);
  }
  const pl = await pp(env, 'POST', '/v1/billing/plans', {
    product_id: ppProduct,
    name: prod.name + ' Updates & Priority Support',
    description: 'New versions of ' + prod.name + ' and priority support. Your license keeps working if you cancel.',
    status: 'ACTIVE',
    billing_cycles: [{ frequency: { interval_unit: prod.updatesInterval, interval_count: 1 }, tenure_type: 'REGULAR', sequence: 1,
      total_cycles: 0, pricing_scheme: { fixed_price: { value: prod.updatesPrice, currency_code: 'USD' } } }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 1 }
  });
  await setSetting(env, key, pl.id);
  return pl.id;
}

async function createSubscription(req, env) {
  const b = await body(req);
  const lic = await licenseFor(env, b);
  if (product(lic.product_id).ownerSwitch) fail(400, 'Updates are already included.');
  if (!await isLive(env, lic.product_id)) fail(403, 'Not on sale yet.');
  if (lic.status !== 'active') fail(400, 'This license is not active.');
  if (lic.subscription_id && lic.subscription_status === 'ACTIVE') fail(400, 'Updates are already active on this license.');
  const rate = await taxRateFor(env, lic.customer_state);
  const sub = await pp(env, 'POST', '/v1/billing/subscriptions', {
    plan_id: await planId(env, lic.product_id),
    ...(rate ? { plan: { taxes: { percentage: String(rate), inclusive: false } } } : {}),
    custom_id: lic.license_key,
    subscriber: { email_address: lic.customer_email },
    application_context: { brand_name: BRAND, shipping_preference: 'NO_SHIPPING', user_action: 'SUBSCRIBE_NOW' }
  });
  return json({ id: sub.id });
}

async function confirmSubscription(req, env) {
  const b = await body(req);
  const lic = await licenseFor(env, b);
  const sub = await pp(env, 'GET', '/v1/billing/subscriptions/' + encodeURIComponent(String(b.subscription_id || '')));
  if (sub.custom_id !== lic.license_key) fail(400, 'That subscription belongs to another license.');
  await applySubscription(env, lic, sub);
  return json({ ok: true, status: sub.status });
}

// Paid-through date = PayPal's next billing time. Cancelling keeps what was paid for.
async function applySubscription(env, lic, sub) {
  const next = sub.billing_info?.next_billing_time;
  const until = next && next > lic.updates_until ? next : lic.updates_until;
  await env.DB.prepare('UPDATE licenses SET subscription_id = ?, subscription_status = ?, updates_until = ? WHERE id = ?')
    .bind(sub.id, sub.status, until, lic.id).run();
}

// The account page and the store pass either an account token or the key + email.
async function licenseFor(env, b) {
  const key = String(b.license_key || '').trim().toUpperCase();
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(key).first();
  if (!lic) fail(404, 'License not found.');
  let email = cleanEmail(b.email);
  if (b.account_token) { const t = await readToken(env, b.account_token, 'acct'); if (t) email = t.email; }
  if (email !== lic.customer_email) fail(403, 'License not found.');
  return lic;
}

// ---------- PayPal webhook ----------
async function paypalWebhook(req, env) {
  const raw = await req.text();
  let ev; try { ev = JSON.parse(raw); } catch { fail(400, 'Bad request'); }
  const webhookId = await setting(env, 'webhook:' + ppEnv(env));
  if (!webhookId) fail(503, 'Webhook not set up');
  const h = n => req.headers.get(n);
  const v = await pp(env, 'POST', '/v1/notifications/verify-webhook-signature', {
    auth_algo: h('paypal-auth-algo'), cert_url: h('paypal-cert-url'), transmission_id: h('paypal-transmission-id'),
    transmission_sig: h('paypal-transmission-sig'), transmission_time: h('paypal-transmission-time'),
    webhook_id: webhookId, webhook_event: ev
  });
  if (v.verification_status !== 'SUCCESS') fail(400, 'Bad signature');

  const r = ev.resource || {};
  switch (ev.event_type) {
    case 'PAYMENT.CAPTURE.COMPLETED':
    case 'PAYMENT.CAPTURE.PENDING':
    case 'PAYMENT.CAPTURE.DENIED': {
      const orderId = r.supplementary_data?.related_ids?.order_id;
      let lic = await env.DB.prepare('SELECT * FROM licenses WHERE paypal_capture_id = ?').bind(r.id).first();
      if (!lic && orderId) {
        const pend = await env.DB.prepare('SELECT * FROM pending_orders WHERE order_id = ?').bind(orderId).first();
        if (!pend) break; // not one of ours (e.g. Leafious)
        if (ev.event_type === 'PAYMENT.CAPTURE.DENIED') break;
        if (r.amount?.currency_code !== 'USD' || cents(r.amount.value) !== pend.amount) break;
        lic = await issueLicense(env, pend, { id: orderId }, r);
      }
      if (!lic) break;
      if (ev.event_type === 'PAYMENT.CAPTURE.COMPLETED' && lic.status === 'pending')
        await env.DB.prepare("UPDATE licenses SET status = 'active' WHERE id = ?").bind(lic.id).run();
      if (ev.event_type === 'PAYMENT.CAPTURE.DENIED')
        await env.DB.prepare("UPDATE licenses SET status = 'revoked' WHERE id = ?").bind(lic.id).run();
      if (ev.event_type !== 'PAYMENT.CAPTURE.DENIED') await recordCapture(env, r, lic, 'sale', 'lifetime');
      else await env.DB.prepare("UPDATE transactions SET status = 'denied' WHERE paypal_transaction_id = ?").bind(r.id).run();
      break;
    }
    case 'PAYMENT.CAPTURE.REFUNDED':
    case 'PAYMENT.CAPTURE.REVERSED': {
      // resource is the refund; its "up" link points at the original capture.
      const capId = ev.event_type === 'PAYMENT.CAPTURE.REVERSED' ? r.id
        : (r.links || []).map(l => l.href).map(hr => (hr.match(/\/captures\/([^/?]+)/) || [])[1]).find(Boolean);
      const sale = capId && await env.DB.prepare('SELECT * FROM transactions WHERE paypal_transaction_id = ?').bind(capId).first();
      if (!sale) break;
      const bd = r.seller_payable_breakdown || {};
      const gross = cents(bd.gross_amount?.value ?? r.amount?.value);
      const fee = cents(bd.paypal_fee?.value ?? '0');
      const net = bd.net_amount ? cents(bd.net_amount.value) : gross - fee;
      const refundId = ev.event_type === 'PAYMENT.CAPTURE.REVERSED' ? 'REV-' + r.id : r.id;
      await insertRefund(env, sale, refundId, r.create_time || r.update_time || ev.create_time, gross, fee, net, ev.event_type === 'PAYMENT.CAPTURE.REVERSED' ? 'reversed' : 'completed', r);
      const fully = ev.event_type === 'PAYMENT.CAPTURE.REVERSED' || cents(bd.total_refunded_amount?.value ?? '0') >= sale.gross_amount;
      await env.DB.prepare('UPDATE transactions SET status = ? WHERE id = ?').bind(fully ? 'refunded' : 'partially_refunded', sale.id).run();
      if (fully && sale.plan_type === 'lifetime' && sale.license_id)
        await env.DB.prepare("UPDATE licenses SET status = 'refunded' WHERE id = ?").bind(sale.license_id).run();
      break;
    }
    case 'PAYMENT.SALE.COMPLETED': {
      // A subscription payment (first one and every renewal).
      if (!r.billing_agreement_id) break;
      const sub = await pp(env, 'GET', '/v1/billing/subscriptions/' + encodeURIComponent(r.billing_agreement_id));
      const pay = { id: r.id, date: r.create_time || ev.create_time, gross: cents(r.amount?.total), fee: cents(r.transaction_fee?.value ?? '0'),
        currency: r.amount?.currency || 'USD', status: r.state === 'completed' || !r.state ? 'completed' : String(r.state) };
      const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(sub.custom_id || '').first();
      if (!lic) { await recordSubscriptionPayment(env, sub, pay, 'store'); break; } // another program's plan (Leafious)
      const prior = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE license_id = ? AND plan_type = 'updates' AND kind != 'refund' AND paypal_transaction_id != ?").bind(lic.id, r.id).first();
      const price = PRODUCTS[lic.product_id] ? cents((await priced(env, lic.product_id)).updatesPrice) : 0;
      await recordLedger(env, { date: pay.date, id: r.id, kind: prior.n ? 'renewal' : 'sale', product_id: lic.product_id, plan_type: 'updates',
        email: lic.customer_email, state: lic.customer_state, country: lic.customer_country || usCountry(lic.customer_state), gross: pay.gross, fee: pay.fee,
        currency: pay.currency, status: pay.status, license_id: lic.id, subscription_id: sub.id, source: 'store',
        sales_tax: price && pay.gross > price ? pay.gross - price : 0, raw: { subscription_id: sub.id } });
      await applySubscription(env, lic, sub);
      break;
    }
    case 'PAYMENT.SALE.REFUNDED':
    case 'PAYMENT.SALE.REVERSED': {
      const sale = await env.DB.prepare('SELECT * FROM transactions WHERE paypal_transaction_id = ?').bind(r.sale_id || r.parent_payment || '').first();
      if (!sale) break;
      const gross = Math.abs(cents(r.amount?.total));
      const fee = Math.abs(cents(r.refund_from_transaction_fee?.value ?? '0'));
      const net = r.refund_from_received_amount ? Math.abs(cents(r.refund_from_received_amount.value)) : gross - fee;
      await insertRefund(env, sale, r.id, r.create_time || ev.create_time, gross, fee, net, ev.event_type === 'PAYMENT.SALE.REVERSED' ? 'reversed' : 'completed', r);
      const total = cents(r.total_refunded_amount?.value ?? '0') || await updateRefundTotals(env, sale);
      await env.DB.prepare('UPDATE transactions SET status = ? WHERE id = ?').bind(total >= sale.gross_amount ? 'refunded' : 'partially_refunded', sale.id).run();
      break;
    }
    case 'CUSTOMER.DISPUTE.CREATED':
    case 'CUSTOMER.DISPUTE.UPDATED':
    case 'CUSTOMER.DISPUTE.RESOLVED': {
      const txId = r.disputed_transactions?.[0]?.seller_transaction_id || null;
      const sale = txId && await env.DB.prepare('SELECT product_id FROM transactions WHERE paypal_transaction_id = ?').bind(txId).first();
      await env.DB.prepare(`INSERT INTO disputes (id, created, updated, status, reason, amount, currency, transaction_id, product_id, outcome) VALUES (?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, status = excluded.status, outcome = excluded.outcome,
          product_id = COALESCE(disputes.product_id, excluded.product_id)`)
        .bind(r.dispute_id || ev.id, r.create_time || ev.create_time, r.update_time || ev.create_time, r.status || null, r.reason || null,
          cents(r.dispute_amount?.value), r.dispute_amount?.currency_code || 'USD', txId, sale?.product_id || null, r.dispute_outcome?.outcome_code || null).run();
      break;
    }
    case 'BILLING.SUBSCRIPTION.ACTIVATED':
    case 'BILLING.SUBSCRIPTION.UPDATED':
    case 'BILLING.SUBSCRIPTION.CANCELLED':
    case 'BILLING.SUBSCRIPTION.SUSPENDED':
    case 'BILLING.SUBSCRIPTION.EXPIRED': {
      const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(r.custom_id || '').first();
      if (lic) await applySubscription(env, lic, r);
      break;
    }
  }
  return json({ ok: true });
}

async function insertRefund(env, sale, id, date, gross, fee, net, status, raw) {
  await recordLedger(env, { date: date || now(), id, kind: 'refund', product_id: sale.product_id, plan_type: sale.plan_type,
    email: sale.customer_email, state: sale.customer_state, country: sale.customer_country, gross, fee, net, currency: sale.currency,
    status, license_id: sale.license_id, related: sale.paypal_transaction_id, source: sale.source, subscription_id: sale.subscription_id,
    sales_tax: taxShare(sale, gross), raw: { breakdown: raw.seller_payable_breakdown || null } });
  await updateRefundTotals(env, sale);
}

// ---------- license check for programs ----------
async function signingKeys(env) {
  let priv = await setting(env, 'sign:private'), pub = await setting(env, 'sign:public');
  if (!priv) {
    const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    priv = b64(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
    pub = b64(await crypto.subtle.exportKey('raw', kp.publicKey));
    await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?), (?, ?)').bind('sign:private', priv, 'sign:public', pub).run();
    priv = await setting(env, 'sign:private'); pub = await setting(env, 'sign:public');
  }
  return { privateKey: await crypto.subtle.importKey('pkcs8', unb64(priv), { name: 'Ed25519' }, false, ['sign']), publicB64: pub };
}

async function licenseVerify(req, env) {
  const b = await body(req);
  const productId = String(b.product_id || '');
  codeProduct(productId);
  const key = String(b.license_key || '').trim().toUpperCase();
  const machine = String(b.machine_id || '').slice(0, 128);
  if (!machine) fail(400, 'machine_id is required');
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ? AND product_id = ?').bind(key, productId).first();
  let result;
  if (!lic) result = { valid: false, reason: 'not_found' };
  else if (lic.status !== 'active') result = { valid: false, reason: lic.status };
  else {
    const t = now();
    const act = await env.DB.prepare('SELECT id FROM activations WHERE license_id = ? AND machine_id = ?').bind(lic.id, machine).first();
    if (act) {
      await env.DB.prepare('UPDATE activations SET last_seen = ?, app_version = ?, machine_name = COALESCE(?, machine_name) WHERE id = ?')
        .bind(t, b.app_version || null, b.machine_name || null, act.id).run();
      result = { valid: true };
    } else {
      const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM activations WHERE license_id = ?').bind(lic.id).first()).n;
      if (n >= lic.max_activations) result = { valid: false, reason: 'activation_limit', max_activations: lic.max_activations };
      else {
        await env.DB.prepare('INSERT INTO activations (license_id, machine_id, machine_name, app_version, first_seen, last_seen) VALUES (?,?,?,?,?,?)')
          .bind(lic.id, machine, String(b.machine_name || '').slice(0, 100) || null, b.app_version || null, t, t).run();
        result = { valid: true };
      }
    }
    if (result.valid) {
      const latest = await env.DB.prepare('SELECT version, released_at FROM releases WHERE product_id = ? ORDER BY released_at DESC LIMIT 1').bind(productId).first();
      Object.assign(result, { updates_until: lic.updates_until, subscription_active: lic.subscription_status === 'ACTIVE',
        latest_version: latest?.version || null, latest_allowed: !!latest && latest.released_at <= lic.updates_until });
    }
  }
  // Signed so the program can trust it offline. Public key: /api/license/public-key
  const payload = JSON.stringify({ ...result, product_id: productId, license_key: key, machine_id: machine, issued_at: now() });
  const { privateKey } = await signingKeys(env);
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, new TextEncoder().encode(payload));
  return json({ ...JSON.parse(payload), payload, signature: b64(sig) });
}

// Protocol built into the programs (Gearleaf 1.5): POST {server}/activate or /check with
// { license_key, install_id, machine?, app_version }. The reply's fields are read by name, and
// a non-200 reply still counts as long as it has "status". The program never locks anyone out.
async function appLicense(req, env, productId, action) {
  const prod = /^[a-z][a-z0-9-]{1,29}$/.test(productId) ? codeProduct(productId) : null;
  if (!prod) return json({ status: 'invalid', message: 'Unknown product.' }, 404);
  const b = await body(req);
  const key = String(b.license_key || '').trim().toUpperCase();
  const install = String(b.install_id || '').slice(0, 128);
  const reply = (status, code, extra = {}) => json({ license_id: null, status, update_eligible: false, cloud_backup_enabled: false,
    latest_version: null, download_url: null, sha256: null, message: null, ...extra }, code);
  if (!install) return reply('invalid', 400, { message: 'Missing install id.' });
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ? AND product_id = ?').bind(key, productId).first();
  if (!lic) return reply('invalid', 404, { message: "That license key wasn't found. Check it at 4leafsoftware.com/account." });
  if (lic.status === 'pending') return reply('pending', 200, { license_id: String(lic.id), message: 'Your payment is still clearing with PayPal.' });
  if (lic.status !== 'active') return reply(lic.status, 403, { license_id: String(lic.id), message: 'This license is no longer active. Contact 4Leaf if you think this is a mistake.' });

  const t = now();
  const act = await env.DB.prepare('SELECT id FROM activations WHERE license_id = ? AND machine_id = ?').bind(lic.id, install).first();
  if (act) {
    await env.DB.prepare('UPDATE activations SET last_seen = ?, app_version = ?, machine_name = COALESCE(?, machine_name) WHERE id = ?')
      .bind(t, String(b.app_version || '').slice(0, 40) || null, String(b.machine || '').slice(0, 100) || null, act.id).run();
  } else {
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM activations WHERE license_id = ?').bind(lic.id).first()).n;
    if (n >= lic.max_activations)
      return reply('activation_limit', 409, { license_id: String(lic.id), message: `This license is already on ${lic.max_activations} PCs. Remove one at 4leafsoftware.com/account, then try again.` });
    await env.DB.prepare('INSERT INTO activations (license_id, machine_id, machine_name, app_version, first_seen, last_seen) VALUES (?,?,?,?,?,?)')
      .bind(lic.id, install, String(b.machine || '').slice(0, 100) || null, String(b.app_version || '').slice(0, 40) || null, t, t).run();
  }
  // Newest version this license may have: uploaded before its updates ran out.
  const rel = await env.DB.prepare('SELECT * FROM releases WHERE product_id = ? AND released_at <= ? ORDER BY released_at DESC LIMIT 1').bind(productId, lic.updates_until).first();
  const eligible = lic.updates_until > t;
  return reply('active', 200, {
    license_id: String(lic.id), update_eligible: eligible, cloud_backup_enabled: true,
    latest_version: rel ? rel.version : null, sha256: rel && rel.sha256 ? rel.sha256 : null,
    download_url: rel ? SITE + '/api/download?token=' + await signToken(env, { t: 'dl', l: lic.id, p: productId, v: rel.version }, 2 * 86400) : null,
    message: action === 'activate' ? (lic.source === 'free' ? 'License activated. Enjoy ' + prod.name + '!' : 'License activated. Thank you for buying ' + prod.name + '!') : null
  });
}

// ---------- tokens (account, admin, download) ----------
async function hmacKey(env) {
  let s = await setting(env, 'session_secret');
  if (!s) {
    await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind('session_secret', b64(crypto.getRandomValues(new Uint8Array(32)))).run();
    s = await setting(env, 'session_secret');
  }
  return crypto.subtle.importKey('raw', unb64(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signToken(env, data, seconds) {
  const body = b64url(new TextEncoder().encode(JSON.stringify({ ...data, exp: Math.floor(Date.now() / 1000) + seconds })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body));
  return body + '.' + b64url(sig);
}
async function readToken(env, token, type) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(env), unb64url(sig), new TextEncoder().encode(body)); } catch { }
  if (!ok) return null;
  const d = JSON.parse(new TextDecoder().decode(unb64url(body)));
  if (d.t !== type || d.exp < Date.now() / 1000) return null;
  return d;
}
const bearer = req => (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');

async function tooManyAttempts(env, req) {
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  const since = Date.now() - 15 * 60000;
  await env.DB.prepare('DELETE FROM login_attempts WHERE at < ?').bind(since).run();
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?').bind(ip).first()).n;
  if (n >= 10) fail(429, 'Too many tries. Wait 15 minutes and try again.');
  return () => env.DB.prepare('INSERT INTO login_attempts (ip, at) VALUES (?, ?)').bind(ip, Date.now()).run();
}

// ---------- customer account ----------
async function accountLogin(req, env) {
  const b = await body(req);
  const note = await tooManyAttempts(env, req);
  const email = cleanEmail(b.email);
  const key = String(b.license_key || '').trim().toUpperCase();
  const lic = await env.DB.prepare('SELECT id FROM licenses WHERE license_key = ? AND customer_email = ?').bind(key, email).first();
  if (!lic) { await note(); fail(401, 'That email and license key don\'t match.'); }
  return json({ account_token: await signToken(env, { t: 'acct', email }, 7 * 86400) });
}

async function account(req, env) {
  const t = await readToken(env, bearer(req), 'acct');
  if (!t) fail(401, 'Please sign in again.');
  return t.email;
}

async function accountInfo(req, env) {
  const email = await account(req, env);
  const lics = (await env.DB.prepare('SELECT * FROM licenses WHERE customer_email = ? ORDER BY purchased_at DESC').bind(email).all()).results;
  const out = [];
  for (const l of lics) {
    const acts = (await env.DB.prepare('SELECT id, machine_name, app_version, first_seen, last_seen FROM activations WHERE license_id = ? ORDER BY first_seen').bind(l.id).all()).results;
    const rel = l.status === 'active' ? (await env.DB.prepare('SELECT version, file_name, size, released_at, notes FROM releases WHERE product_id = ? AND released_at <= ? ORDER BY released_at DESC').bind(l.product_id, l.updates_until).all()).results : [];
    const newer = (await env.DB.prepare('SELECT COUNT(*) AS n FROM releases WHERE product_id = ? AND released_at > ?').bind(l.product_id, l.updates_until).first()).n;
    const downloads = [];
    for (const r of rel) downloads.push({ ...r, url: '/api/download?token=' + await signToken(env, { t: 'dl', l: l.id, p: l.product_id, v: r.version }, 3600) });
    const pr = PRODUCTS[l.product_id] ? await priced(env, l.product_id) : null;
    out.push({ license_key: l.license_key, product_id: l.product_id, product_name: PRODUCTS[l.product_id]?.name || l.product_id,
      status: l.status, purchased_at: l.purchased_at, updates_until: l.updates_until, max_activations: l.max_activations,
      subscription_id: l.subscription_id, subscription_status: l.subscription_status, activations: acts, downloads, newer_versions: newer,
      updates_price: pr?.updatesPrice, updates_interval: pr?.updatesInterval, get_page: PRODUCTS[l.product_id]?.ownerSwitch ? '/product/?p=' + l.product_id : null });
  }
  return json({ email, licenses: out });
}

async function resetActivation(req, env) {
  const email = await account(req, env);
  const b = await body(req);
  const r = await env.DB.prepare('DELETE FROM activations WHERE id = ? AND license_id IN (SELECT id FROM licenses WHERE customer_email = ?)').bind(b.activation_id, email).run();
  if (!r.meta.changes) fail(404, 'Not found.');
  return json({ ok: true });
}

async function cancelSubscription(req, env) {
  const email = await account(req, env);
  const b = await body(req);
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ? AND customer_email = ?').bind(String(b.license_key || ''), email).first();
  if (!lic || !lic.subscription_id) fail(404, 'No subscription on this license.');
  await pp(env, 'POST', '/v1/billing/subscriptions/' + encodeURIComponent(lic.subscription_id) + '/cancel', { reason: 'Cancelled by customer on 4leafsoftware.com/account' });
  const sub = await pp(env, 'GET', '/v1/billing/subscriptions/' + encodeURIComponent(lic.subscription_id));
  await applySubscription(env, lic, sub);
  return json({ ok: true, status: sub.status });
}

async function download(url, env) {
  const t = await readToken(env, url.searchParams.get('token'), 'dl');
  if (!t) return new Response('This download link has expired. Go back to 4leafsoftware.com/account and click Download again.', { status: 403 });
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?').bind(t.l).first();
  const rel = await env.DB.prepare('SELECT * FROM releases WHERE product_id = ? AND version = ?').bind(t.p, t.v).first();
  if (!lic || lic.status !== 'active' || !rel || rel.released_at > lic.updates_until) return new Response('Not available.', { status: 403 });
  if (!env.FILES) return new Response('Downloads are not set up yet.', { status: 503 });
  const obj = await env.FILES.get(rel.file_key);
  if (!obj) return new Response('File missing.', { status: 404 });
  return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(obj.size),
    'Content-Disposition': 'attachment; filename="' + rel.file_name.replace(/"/g, '') + '"', 'Cache-Control': 'private, no-store' } });
}

// ---------- owner ----------
async function adminLogin(req, env) {
  const b = await body(req);
  const note = await tooManyAttempts(env, req);
  if (!env.ADMIN_PASSWORD) fail(503, 'The owner password has not been set on Cloudflare yet.');
  const enc = new TextEncoder();
  const [a, c] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(String(b.password || ''))), crypto.subtle.digest('SHA-256', enc.encode(env.ADMIN_PASSWORD))]);
  const x = new Uint8Array(a), y = new Uint8Array(c);
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  if (diff) { await note(); fail(401, 'Wrong password.'); }
  return json({ admin_token: await signToken(env, { t: 'admin' }, 12 * 3600) });
}
async function requireAdmin(req, env) {
  const tok = bearer(req) || new URL(req.url).searchParams.get('token');
  if (!await readToken(env, tok, 'admin')) fail(401, 'Please sign in again.');
}

async function adminStatus(env) {
  let paypal = 'not connected';
  try { await paypalToken(env); paypal = 'connected'; } catch (e) { paypal = e.message; }
  let sandbox = 'not checked';
  try { await paypalToken({ ...env, PAYPAL_ENV: 'sandbox' }); sandbox = 'sandbox keys work'; } catch (e) { sandbox = e.message; }
  const products = {};
  for (const id of Object.keys(PRODUCTS)) { const p = await priced(env, id); products[id] = { name: p.name, live: await isLive(env, id), lifetime_price: p.lifetimePrice, updates_price: p.updatesPrice,
    updates_interval: p.updatesInterval, default_lifetime_price: PRODUCTS[id].lifetimePrice, default_updates_price: PRODUCTS[id].updatesPrice,
    ...(p.ownerSwitch ? { access: await access(env, id) } : {}) }; }
  return json({ paypal, paypal_sandbox: sandbox, paypal_env: ppEnv(env), webhook: !!await setting(env, 'webhook:' + ppEnv(env)), downloads_storage: !!env.FILES, products,
    licenses: (await env.DB.prepare("SELECT COUNT(*) AS n FROM licenses WHERE COALESCE(source,'paypal') <> 'free'").first()).n,
    free_licenses: (await env.DB.prepare("SELECT COUNT(*) AS n FROM licenses WHERE source = 'free' AND status = 'active'").first()).n,
    free_downloads: (await env.DB.prepare('SELECT COUNT(*) AS n FROM free_downloads').first()).n });
}

async function leafiousAdmin(req) {
  const r = await fetch('https://api.4leafsoftware.com/v1/admin', {
    method: 'POST', body: await req.text(),
    headers: { 'Content-Type': 'application/json', 'X-Signature': req.headers.get('X-Signature') || '' }
  });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// ---------- free checkout ($0) ----------
// Every free or beta download on the site goes through /get/, where the person gives an
// email and ticks both the Terms and Privacy boxes. This records that, then the page
// starts the download. Nothing is charged and nothing goes to PayPal or the tax ledger.
async function freeClaim(req, env) {
  const b = await body(req);
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Enter a valid email address.');
  if (b.agree_terms !== true || b.agree_privacy !== true) fail(400, 'Please agree to the Terms of Service and the Privacy Policy.');
  const productId = String(b.product_id || '').toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(productId)) fail(400, 'Unknown product');
  const platform = String(b.platform || '').toLowerCase();
  if (!['windows', 'android', 'ios', 'web'].includes(platform)) fail(400, 'Unknown platform');
  const name = String(b.name || '').trim().slice(0, 100) || null;
  const version = String(b.version || '').trim().slice(0, 60) || null;
  await env.DB.prepare('INSERT INTO free_downloads (product_id, platform, version, email, name, terms_version, agreed_at, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(productId, platform, version, email, name, String(b.terms_version || '').slice(0, 40) || null, now(), req.headers.get('CF-IPCountry') || null).run();
  return json({ ok: true });
}
// Proof that a subscriber agreed to the Terms, the Privacy Policy and the automatic renewal
// (California and other states require keeping it for at least 3 years). Saved by the
// subscribe pages right after PayPal approves; it never blocks a purchase.
async function saveConsent(req, env) {
  const b = await body(req);
  if (b.agree_terms !== true || b.agree_privacy !== true || b.agree_renewal !== true) fail(400, 'Missing agreement');
  const productId = String(b.product_id || '').toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(productId)) fail(400, 'Unknown product');
  const t = (v, n) => (v == null || v === '') ? null : String(v).slice(0, n);
  await env.DB.prepare('INSERT INTO consents (product_id, plan, price, currency, billing_interval, subscription_id, license_key, device, email, terms_version, disclosure, agreed_at, country, customer_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(productId, t(b.plan, 40), t(b.price, 20), t(b.currency, 8), t(b.interval, 20), t(b.subscription_id, 80), t(b.license_key, 60), t(b.device, 80),
      b.email ? cleanEmail(b.email).slice(0, 200) : null, t(b.terms_version, 40), t(b.disclosure, 1500), now(), req.headers.get('CF-IPCountry') || null, t(b.state, 40)).run();
  // The webhook may have recorded the first payment before this arrived: fill in where they live.
  if (b.subscription_id && b.state) await env.DB.prepare("UPDATE transactions SET customer_state = ?, customer_country = COALESCE(customer_country, ?) WHERE subscription_id = ? AND customer_state IS NULL")
    .bind(t(b.state, 40), usCountry(b.state) || req.headers.get('CF-IPCountry') || null, t(b.subscription_id, 80)).run();
  return json({ ok: true });
}
async function listFreeDownloads(env) {
  const r = await env.DB.prepare('SELECT product_id, platform, version, email, name, agreed_at, country FROM free_downloads ORDER BY id DESC LIMIT 200').all();
  return json({ downloads: r.results || [] });
}

async function connectPaypal(env) {
  const url = SITE + '/api/paypal/webhook';
  const events = ['PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED',
    'PAYMENT.SALE.COMPLETED', 'PAYMENT.SALE.REFUNDED', 'PAYMENT.SALE.REVERSED', 'BILLING.SUBSCRIPTION.ACTIVATED', 'BILLING.SUBSCRIPTION.UPDATED',
    'BILLING.SUBSCRIPTION.CANCELLED', 'BILLING.SUBSCRIPTION.SUSPENDED', 'BILLING.SUBSCRIPTION.EXPIRED',
    'CUSTOMER.DISPUTE.CREATED', 'CUSTOMER.DISPUTE.UPDATED', 'CUSTOMER.DISPUTE.RESOLVED'];
  const list = await pp(env, 'GET', '/v1/notifications/webhooks');
  let hook = (list.webhooks || []).find(w => w.url === url);
  if (!hook) hook = await pp(env, 'POST', '/v1/notifications/webhooks', { url, event_types: events.map(name => ({ name })) });
  else if (events.some(e => !(hook.event_types || []).some(t => t.name === e)))
    await pp(env, 'PATCH', '/v1/notifications/webhooks/' + encodeURIComponent(hook.id), [{ op: 'replace', path: '/event_types', value: events.map(name => ({ name })) }]);
  await setSetting(env, 'webhook:' + ppEnv(env), hook.id);
  for (const id of Object.keys(PRODUCTS)) if (PRODUCTS[id].updatesPrice) await planId(env, id);
  return json({ ok: true });
}

// Tax year runs on the owner's clock (TAX_TIMEZONE), like PayPal statements.
function yearOf(iso, tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric' }).format(new Date(iso)));
}
async function yearRows(url, env) {
  const year = Number(url.searchParams.get('year')) || new Date().getUTCFullYear();
  const tz = env.TAX_TIMEZONE || 'America/Chicago';
  const rows = (await env.DB.prepare("SELECT * FROM transactions WHERE date >= ? AND date < ? AND status NOT IN ('pending','denied') ORDER BY date")
    .bind(`${year - 1}-12-30`, `${year + 1}-01-02`).all()).results.filter(r => yearOf(r.date, tz) === year);
  return { year, tz, rows };
}

async function taxSummary(url, env) {
  const { year, tz, rows } = await yearRows(url, env);
  const blank = () => ({ gross_receipts: 0, refunds: 0, paypal_fees: 0, net: 0, sales: 0, refund_count: 0 });
  const total = blank(), per = {};
  for (const r of rows) {
    const g = per[r.product_id] ||= blank();
    for (const t of [total, g]) {
      if (r.kind === 'refund') { t.refunds += r.gross_amount; t.paypal_fees -= r.paypal_fee; t.refund_count++; }
      else { t.gross_receipts += r.gross_amount; t.paypal_fees += r.paypal_fee; t.sales++; }
    }
  }
  const fin = t => ({ ...t, net: t.gross_receipts - t.refunds - t.paypal_fees });
  const fmt = t => Object.fromEntries(Object.entries(fin(t)).map(([k, v]) => [k, /count|sales/.test(k) ? v : dollars(v)]));
  const years = (await env.DB.prepare("SELECT DISTINCT substr(date,1,4) AS y FROM transactions ORDER BY y").all()).results.map(r => Number(r.y));
  return json({ year, timezone: tz, total: fmt(total),
    products: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { name: PRODUCTS[k]?.name || k, ...fmt(v) }])),
    years: [...new Set([...years, new Date().getUTCFullYear()])].sort() });
}

async function transactionsCsv(url, env) {
  const { year, rows } = await yearRows(url, env);
  const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['date', 'paypal_transaction_id', 'type', 'product_id', 'plan_type', 'customer_email', 'customer_state', 'gross_amount', 'paypal_fee', 'net_amount', 'currency', 'status', 'refund_of'];
  const sign = r => r.kind === 'refund' ? -1 : 1;
  const lines = rows.map(r => [r.date, r.paypal_transaction_id, r.kind, r.product_id, r.plan_type, r.customer_email, r.customer_state,
    dollars(sign(r) * r.gross_amount), dollars(sign(r) * r.paypal_fee), dollars(sign(r) * r.net_amount), r.currency, r.status, r.related_transaction_id].map(q).join(','));
  return new Response([head.join(','), ...lines].join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="4leaf-transactions-${year}.csv"`, 'Cache-Control': 'no-store' } });
}

// Free codes the owner gives away. No money moves, so nothing goes in the tax ledger.
async function giveFreeLicense(req, env) {
  const b = await body(req);
  const prod = codeProduct(String(b.product_id || ''));
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Enter the email address of the person getting the code.');
  const t = now();
  const until = new Date();
  if (b.updates === 'forever') until.setUTCFullYear(until.getUTCFullYear() + 100);
  else if (b.updates === '1y') until.setUTCFullYear(until.getUTCFullYear() + 1);
  const updatesUntil = b.updates === 'forever' || b.updates === '1y' ? until.toISOString() : t;
  for (let i = 0; i < 5; i++) {
    const key = await newKey(prod);
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO licenses (license_key, product_id, customer_email, customer_name, status,
      purchased_at, updates_until, max_activations, source, note) VALUES (?,?,?,?,'active',?,?,?,'free',?)`)
      .bind(key, String(b.product_id), email, String(b.name || '').trim().slice(0, 100) || null, t, updatesUntil, prod.maxActivations,
        String(b.note || '').trim().slice(0, 200) || null).run();
    if (r.meta.changes) return json({ ok: true, license_key: key, email, updates_until: updatesUntil });
  }
  fail(500, 'Could not make a code. Please try again.');
}

async function listFreeLicenses(env) {
  return json({ licenses: (await env.DB.prepare(`SELECT l.license_key, l.product_id, l.customer_email, l.customer_name, l.note, l.status,
    l.purchased_at, l.updates_until, (SELECT COUNT(*) FROM activations a WHERE a.license_id = l.id) AS pcs
    FROM licenses l WHERE l.source = 'free' ORDER BY l.purchased_at DESC LIMIT 200`).all()).results });
}

async function revokeFreeLicense(req, env) {
  const b = await body(req);
  const key = String(b.license_key || '').trim().toUpperCase();
  const r = await env.DB.prepare("UPDATE licenses SET status = 'revoked' WHERE license_key = ? AND source = 'free'").bind(key).run();
  if (!r.meta.changes) fail(404, 'Free code not found.');
  return json({ ok: true });
}

// Owner changes a store price in 4Leaf Admin. New buyers pay it; PayPal gets a new
// updates plan automatically (planId keys plans by price). Existing subscribers keep theirs.
async function savePrices(req, env) {
  const b = await body(req);
  const id = String(b.product_id || ''); product(id);
  const ok = v => /^\d{1,5}(\.\d{1,2})?$/.test(String(v || '')) && Number(v) > 0;
  const own = product(id).ownerSwitch;
  if (own && (b.reset || !ok(b.lifetime_price)) && await isLive(env, id)) fail(400, 'It is on sale right now, so it needs a price. Switch it to free first.');
  if (b.reset) { await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind('price:' + id).run(); return json({ ok: true }); }
  if (own) {
    if (!ok(b.lifetime_price)) fail(400, 'Check the price: use a number like 19.99');
    await setSetting(env, 'price:' + id, JSON.stringify({ lifetime: Number(b.lifetime_price).toFixed(2), at: now() }));
    return json({ ok: true });
  }
  if (!ok(b.lifetime_price) || !ok(b.updates_price)) fail(400, 'Check the prices: use numbers like 299 or 99.00');
  await setSetting(env, 'price:' + id, JSON.stringify({ lifetime: Number(b.lifetime_price).toFixed(2), updates: Number(b.updates_price).toFixed(2), at: now() }));
  return json({ ok: true });
}

// One search box for everything the store knows about a person: licenses (paid and free),
// PayPal payments, free downloads and Terms/consent records.
async function findCustomer(url, env) {
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  if (q.length < 3) fail(400, 'Type at least 3 letters of an email, name or key.');
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const all = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
  const licenses = await all(`SELECT l.id, l.license_key, l.product_id, l.customer_email, l.customer_name, l.customer_state, l.status, l.purchased_at, l.updates_until,
      l.subscription_id, l.subscription_status, COALESCE(l.source,'paypal') AS source, l.note,
      (SELECT COUNT(*) FROM activations a WHERE a.license_id = l.id) AS pcs
    FROM licenses l WHERE lower(l.customer_email) LIKE ?1 OR lower(COALESCE(l.customer_name,'')) LIKE ?1 OR lower(l.license_key) LIKE ?1 ORDER BY l.purchased_at DESC LIMIT 50`, like);
  const payments = await all(`SELECT date, kind, product_id, plan_type, customer_email, gross_amount, sales_tax, paypal_transaction_id, status
    FROM transactions WHERE lower(COALESCE(customer_email,'')) LIKE ?1 OR lower(paypal_transaction_id) LIKE ?1 ORDER BY date DESC LIMIT 100`, like);
  const downloads = await all(`SELECT agreed_at, product_id, platform, version, email, name, country FROM free_downloads
    WHERE lower(email) LIKE ?1 OR lower(COALESCE(name,'')) LIKE ?1 ORDER BY agreed_at DESC LIMIT 50`, like);
  const consents = await all(`SELECT agreed_at, product_id, plan, price, license_key, subscription_id, email FROM consents
    WHERE lower(COALESCE(email,'')) LIKE ?1 OR lower(COALESCE(license_key,'')) LIKE ?1 ORDER BY agreed_at DESC LIMIT 50`, like);
  return json({ q, licenses: licenses.map(l => ({ ...l, program_name: programName(l.product_id) })),
    payments: payments.map(x => ({ ...x, program_name: programName(x.product_id) })), downloads, consents });
}

// Owner stops a store license's PayPal billing (Updates & Priority Support) from 4Leaf Admin.
// Also cancels a Leafious subscription by its PayPal ID: Leafious bills through the same PayPal
// account (see paypalCreds), so the store can cancel it even though Leafious keeps its own records.
async function adminCancelBilling(req, env) {
  const b = await body(req);
  let lic = null, subId = String(b.subscription_id || '').trim();
  if (!subId) {
    lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(String(b.license_key || '').trim().toUpperCase()).first();
    if (!lic || !lic.subscription_id) fail(404, 'That key has no PayPal billing.');
    subId = lic.subscription_id;
  }
  if (!/^I-[A-Z0-9]{6,30}$/.test(subId)) fail(400, 'That doesn\'t look like a PayPal subscription ID (they start with I-).');
  try {
    await pp(env, 'POST', '/v1/billing/subscriptions/' + encodeURIComponent(subId) + '/cancel', { reason: 'Cancelled by 4Leaf Software' });
  } catch (e) {
    if (!/SUBSCRIPTION_STATUS_INVALID|not.*active/i.test(JSON.stringify(e.paypal || e.message))) throw e;
  }
  const sub = await pp(env, 'GET', '/v1/billing/subscriptions/' + encodeURIComponent(subId));
  if (lic) await applySubscription(env, lic, sub);
  return json({ ok: true, status: sub.status });
}

// 4Leaf Admin's own updates. Versions are uploaded like any program's (product 'admin-app')
// and kept in private storage: only a signed-in owner can see or download them.
async function appUpdates(env) {
  return json({ versions: (await env.DB.prepare("SELECT version, file_name, size, sha256, notes, released_at FROM releases WHERE product_id = 'admin-app' ORDER BY released_at DESC LIMIT 20").all()).results });
}
async function appUpdateDownload(url, env) {
  if (!env.FILES) fail(503, 'File storage (R2) is not set up yet.');
  const rel = await env.DB.prepare("SELECT * FROM releases WHERE product_id = 'admin-app' AND version = ?").bind(String(url.searchParams.get('version') || '')).first();
  if (!rel) fail(404, 'No such version.');
  const obj = await env.FILES.get(rel.file_key);
  if (!obj) fail(404, 'File missing.');
  return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(obj.size), 'Cache-Control': 'private, no-store' } });
}

async function listReleases(env) {
  return json({ releases: (await env.DB.prepare('SELECT product_id, version, file_name, size, released_at, notes FROM releases ORDER BY released_at DESC').all()).results });
}

async function uploadRelease(req, url, env) {
  if (!env.FILES) fail(503, 'File storage (R2) is not set up yet.');
  const id = url.searchParams.get('product'); codeProduct(id);
  const version = String(url.searchParams.get('version') || '').trim();
  const name = String(url.searchParams.get('filename') || '').replace(/[^\w.\- ]/g, '');
  const sha = String(url.searchParams.get('sha256') || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) fail(400, 'Missing file fingerprint (sha256).');
  if (!/^[\w.\-]{1,40}$/.test(version) || !name) fail(400, 'Version and file name are required.');
  const key = `${id}/${version}/${name}`;
  const len = Number(req.headers.get('content-length')) || 0;
  const data = len && typeof FixedLengthStream !== 'undefined' ? req.body.pipeThrough(new FixedLengthStream(len)) : await req.arrayBuffer();
  let obj;
  try { obj = await env.FILES.put(key, data, { sha256: sha, httpMetadata: { contentType: 'application/octet-stream' } }); }
  catch { fail(400, 'The upload was damaged on the way. Please try again.'); }
  await env.DB.prepare(`INSERT INTO releases (product_id, version, file_key, file_name, size, released_at, notes, sha256) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(product_id, version) DO UPDATE SET file_key = excluded.file_key, file_name = excluded.file_name, size = excluded.size, notes = excluded.notes, sha256 = excluded.sha256`)
    .bind(id, version, key, name, obj.size, now(), url.searchParams.get('notes') || null, sha).run();
  return json({ ok: true, size: obj.size });
}

// =====================================================================================
// Tax & Compliance (4Leaf Admin's "Tax & Compliance" tab). Every program's money is in the
// one `transactions` ledger, tagged by product_id. Money is in cents everywhere below.
// =====================================================================================

// ---------- Illinois sales tax (switched on from 4Leaf Admin) ----------
async function taxSettings(env) {
  let s = {}; try { s = JSON.parse(await setting(env, 'tax:home') || '{}'); } catch { }
  return { enabled: !!s.enabled, rate: s.rate || HOME.defaultRate, account_id: s.account_id || '', state: HOME.state,
    location: HOME.location, default_rate: HOME.defaultRate, updated_at: s.updated_at || null };
}
const isHomeState = st => String(st || '').trim().toLowerCase() === HOME.state.toLowerCase();
async function taxRateFor(env, state) { const t = await taxSettings(env); return t.enabled && isHomeState(state) ? t.rate : null; }
const taxOn = (amount, rate) => Math.round(amount * parseFloat(rate) / 100);

async function saveTaxSettings(req, env) {
  const b = await body(req);
  const rate = String(b.rate ?? HOME.defaultRate).trim();
  if (!/^\d{1,2}(\.\d{1,4})?$/.test(rate) || parseFloat(rate) <= 0 || parseFloat(rate) >= 20) fail(400, 'Enter the rate as a percent, like 9.75');
  const account = String(b.account_id || '').trim().slice(0, 40);
  if (b.enabled && !account) fail(400, 'Enter your Illinois Account ID first. You can only collect sales tax once you are registered.');
  await setSetting(env, 'tax:home', JSON.stringify({ enabled: !!b.enabled, rate, account_id: account, updated_at: now() }));
  return json(await taxSettings(env));
}

// ---------- subscriptions from other programs (Leafious) ----------
// The Leafious server runs its own subscriptions but saves no amounts. Its PayPal payment
// alerts also come here (same PayPal app), so the store records them in the ledger.
const LEAFIOUS_API = 'https://api.4leafsoftware.com';
async function planInfo(env, planIdValue) {
  const key = 'planinfo:' + ppEnv(env) + ':' + planIdValue;
  const c = await setting(env, key);
  if (c) return JSON.parse(c);
  let info = { program: null, plan_type: null, price: 0 };
  // Leafious plans, by their PayPal plan id.
  try {
    const lp = await (await fetch(LEAFIOUS_API + '/v1/plans' + (ppEnv(env) === 'sandbox' ? '?env=sandbox' : ''))).json();
    const m = (lp.plans || []).find(p => p.paypalPlanId === planIdValue);
    if (m) info = { program: 'leafious', plan_type: m.interval === 'year' ? 'yearly' : m.interval === 'month' ? 'monthly' : String(m.id || m.interval || ''), price: cents(m.price) };
  } catch { }
  if (!info.program) {
    const pl = await pp(env, 'GET', '/v1/billing/plans/' + encodeURIComponent(planIdValue));
    const cyc = (pl.billing_cycles || []).find(x => x.tenure_type === 'REGULAR') || {};
    const unit = cyc.frequency?.interval_unit;
    for (const id of Object.keys(PRODUCTS)) if (await setting(env, `ppproduct:${ppEnv(env)}:${id}`) === pl.product_id) info.program = id;
    if (!info.program) {
      let name = pl.name || '';
      try { name += ' ' + ((await pp(env, 'GET', '/v1/catalogs/products/' + encodeURIComponent(pl.product_id))).name || ''); } catch { }
      if (/leafious/i.test(name)) info.program = 'leafious';
    }
    info.plan_type = PRODUCTS[info.program] ? 'updates' : unit === 'YEAR' ? 'yearly' : unit === 'MONTH' ? 'monthly' : String(unit || '').toLowerCase();
    info.price = cents(cyc.pricing_scheme?.fixed_price?.value);
  }
  if (info.program) await setSetting(env, key, JSON.stringify(info));
  return info;
}
async function recordSubscriptionPayment(env, sub, pay, source) {
  const info = await planInfo(env, sub.plan_id);
  if (!info.program) return false;
  const loc = await env.DB.prepare('SELECT customer_state, country, email FROM consents WHERE subscription_id = ? ORDER BY id DESC LIMIT 1').bind(sub.id).first() || {};
  const prior = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE subscription_id = ? AND kind != 'refund' AND paypal_transaction_id != ? AND date < ?").bind(sub.id, pay.id, new Date(pay.date || now()).toISOString()).first();
  // A backfilled earlier payment turns the later "first" payment into a renewal.
  await env.DB.prepare("UPDATE transactions SET kind = 'renewal' WHERE subscription_id = ? AND kind = 'sale' AND date > ?").bind(sub.id, new Date(pay.date || now()).toISOString()).run();
  await recordLedger(env, { date: pay.date, id: pay.id, kind: prior.n ? 'renewal' : 'sale', product_id: info.program, plan_type: info.plan_type,
    email: cleanEmail(sub.subscriber?.email_address || loc.email) || null, state: loc.customer_state || null,
    country: usCountry(loc.customer_state) || loc.country || null, gross: pay.gross, fee: pay.fee, currency: pay.currency, status: pay.status,
    subscription_id: sub.id, source, sales_tax: info.price && pay.gross > info.price ? pay.gross - info.price : 0,
    raw: { subscription_id: sub.id, plan_id: sub.plan_id } });
  return true;
}

// ---------- reading the ledger ----------
const TZ = env => env.TAX_TIMEZONE || 'America/Chicago';
const dayFmt = {};
const localDay = (iso, tz) => (dayFmt[tz] ||= new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })).format(new Date(iso));
const shiftDay = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const validDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const programName = id => PRODUCTS[id]?.name || PROGRAM_NAMES[id] || (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'Unknown');

async function ledgerRows(env, from, to, program) {
  const tz = TZ(env);
  let q = "SELECT * FROM transactions WHERE date >= ? AND date < ? AND status NOT IN ('pending','denied')";
  const args = [shiftDay(from, -2), shiftDay(to, 2)];
  if (program && program !== 'all') { q += ' AND product_id = ?'; args.push(program); }
  const rows = (await env.DB.prepare(q + ' ORDER BY date').bind(...args).all()).results;
  return rows.filter(r => { const d = localDay(r.date, tz); r.day = d; return d >= from && d <= to; });
}
function rangeOf(url, env) {
  const y = Number(localDay(now(), TZ(env)).slice(0, 4));
  const from = validDay(url.searchParams.get('from')) ? url.searchParams.get('from') : `${y}-01-01`;
  const to = validDay(url.searchParams.get('to')) ? url.searchParams.get('to') : `${y}-12-31`;
  const program = (url.searchParams.get('program') || 'all').toLowerCase();
  return { from, to: to < from ? from : to, program: /^[a-z0-9-]{1,40}$/.test(program) ? program : 'all' };
}
const blank = () => ({ gross: 0, tax: 0, refunds: 0, refund_tax: 0, fees: 0, sales: 0, refund_count: 0 });
function add(t, r) {
  if (r.kind === 'refund') { t.refunds += r.gross_amount; t.refund_tax += r.sales_tax || 0; t.fees -= r.paypal_fee; t.refund_count++; }
  else { t.gross += r.gross_amount; t.tax += r.sales_tax || 0; t.fees += r.paypal_fee; t.sales++; }
}
// Schedule C view: gross receipts never include the sales tax (that money belongs to Illinois).
function fin(t) {
  const gross_receipts = t.gross - t.tax, refunds = t.refunds - t.refund_tax, net_receipts = gross_receipts - refunds;
  return { gross_receipts, refunds, net_receipts, merchant_fees: t.fees, net_income: net_receipts - t.fees,
    sales_tax: t.tax - t.refund_tax, collected: t.gross, sales: t.sales, refund_count: t.refund_count };
}
function groupBy(rows, keyOf) {
  const g = {};
  for (const r of rows) add(g[keyOf(r)] ||= blank(), r);
  return Object.entries(g).map(([k, v]) => ({ key: k, ...fin(v) }));
}

async function taxCenter(url, env) {
  const tz = TZ(env);
  const { from, to, program } = rangeOf(url, env);
  const y = Number(from.slice(0, 4));
  const today = localDay(now(), tz);
  const [rows, yearRowsP, nexusRows] = await Promise.all([
    ledgerRows(env, from, to, program),
    ledgerRows(env, `${y}-01-01`, `${y}-12-31`, program),
    ledgerRows(env, `${Number(today.slice(0, 4)) - 1}-01-01`, today, 'all')
  ]);
  const total = blank(); rows.forEach(r => add(total, r));
  const byProgram = groupBy(rows, r => r.product_id).map(x => ({ ...x, name: programName(x.key) }));
  const byMonth = groupBy(rows, r => r.day.slice(0, 7)).sort((a, b) => a.key < b.key ? -1 : 1);
  const byState = groupBy(rows, r => r.customer_state || (r.customer_country && r.customer_country !== 'US' ? 'Outside the US' : 'Unknown'));
  const byCountry = groupBy(rows.filter(r => r.customer_country && r.customer_country !== 'US'), r => r.customer_country);

  // Quarters and IRS estimated-tax periods for the year the range starts in.
  const inRange = (r, a, b) => r.day >= a && r.day <= b;
  const pad = n => String(n).padStart(2, '0');
  const sumOf = list => { const t = blank(); list.forEach(r => add(t, r)); return fin(t); };
  const quarters = [1, 2, 3, 4].map(q => {
    const a = `${y}-${pad(q * 3 - 2)}-01`, b = shiftDay(q === 4 ? `${y + 1}-01-01` : `${y}-${pad(q * 3 + 1)}-01`, -1);
    return { name: 'Q' + q, from: a, to: b, ...sumOf(yearRowsP.filter(r => inRange(r, a, b))) };
  });
  const irs = IRS_PERIODS.map(p => {
    const a = `${y}-${pad(p.from[0])}-${pad(p.from[1])}`, b = `${y}-${pad(p.to[0])}-${pad(p.to[1])}`;
    return { name: p.name, from: a, to: b, due: `${y + p.due[2]}-${pad(p.due[0])}-${pad(p.due[1])}`, ...sumOf(yearRowsP.filter(r => inRange(r, a, b))) };
  });

  // Sales tax nexus: all programs together, as states count them.
  const start12 = shiftDay(today, -365), cy = today.slice(0, 4), py = String(Number(cy) - 1);
  const ns = {};
  for (const r of nexusRows) {
    const st = r.customer_state; if (!st || /outside/i.test(st)) continue;
    const n = ns[st] ||= { usd12: 0, tx12: 0, usdCY: 0, txCY: 0, usdPY: 0, txPY: 0 };
    const amt = (r.kind === 'refund' ? -1 : 1) * (r.gross_amount - (r.sales_tax || 0)), cnt = r.kind === 'refund' ? 0 : 1;
    if (r.day >= start12) { n.usd12 += amt; n.tx12 += cnt; }
    if (r.day.startsWith(cy)) { n.usdCY += amt; n.txCY += cnt; }
    if (r.day.startsWith(py)) { n.usdPY += amt; n.txPY += cnt; }
  }
  const nexus = Object.entries(ns).map(([state, n]) => {
    const t = NEXUS[state] || null;
    let ratio = 0, status = 'fine';
    if (t && t.usd) {
      const best = Math.max(n.usd12, n.usdCY, n.usdPY) / 100, bestTx = Math.max(n.tx12, n.txCY, n.txPY);
      const rUsd = best / t.usd, rTx = t.tx ? bestTx / t.tx : 0;
      ratio = t.both ? Math.min(rUsd, rTx) : Math.max(rUsd, rTx);
      status = ratio >= 1 ? 'over' : ratio >= WATCH_AT ? 'watch' : 'fine';
    }
    if (isHomeState(state)) status = 'home';
    if (t && t.usd === 0) status = 'no_tax';
    return { state, ...n, threshold_usd: t ? t.usd : null, threshold_tx: t ? t.tx : null, both: t ? t.both : false, ratio, status, note: NEXUS_NOTES[state] || '' };
  }).sort((a, b) => (b.status === 'home') - (a.status === 'home') || b.ratio - a.ratio || b.usd12 - a.usd12);

  // Illinois sales tax return helper (ST-1): Illinois sales by month for the year.
  const ilMonths = groupBy(yearRowsP.filter(r => isHomeState(r.customer_state)), r => r.day.slice(0, 7)).sort((a, b) => a.key < b.key ? -1 : 1);

  // Not income, but counted so totals can be explained.
  const pf = program === 'all' ? '' : ' AND product_id = ?';
  const pa = program === 'all' ? [] : [program];
  const freeCodes = (await env.DB.prepare(`SELECT product_id, COUNT(*) AS n FROM licenses WHERE source = 'free' AND substr(created_at,1,10) BETWEEN ? AND ?${pf} GROUP BY product_id`).bind(from, to, ...pa).all()).results;
  const freeDl = (await env.DB.prepare(`SELECT product_id, COUNT(*) AS n FROM free_downloads WHERE substr(agreed_at,1,10) BETWEEN ? AND ?${pf} GROUP BY product_id`).bind(from, to, ...pa).all()).results;
  const disputes = (await env.DB.prepare(`SELECT * FROM disputes WHERE 1=1${pf} ORDER BY created DESC LIMIT 50`).bind(...pa).all()).results;

  // 1099-K check: what PayPal saw on the whole account that year vs. the ledger.
  const ya = `${y}-01-01`, yb = `${y + 1}-01-01`;
  const pa1 = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(gross),0) AS g, MIN(date) AS a, MAX(date) AS b FROM paypal_activity WHERE event_code LIKE 'T00%' AND gross > 0 AND status = 'S' AND date >= ? AND date < ?").bind(ya, yb).first();
  const unmatched = (await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(gross),0) AS g FROM paypal_activity WHERE event_code LIKE 'T00%' AND gross > 0 AND status = 'S' AND matched = 0 AND date >= ? AND date < ?").bind(ya, yb).first());
  const allYear = await ledgerRows(env, `${y}-01-01`, `${y}-12-31`, 'all');
  const ledgerSales = allYear.filter(r => r.kind !== 'refund');
  const synced = await setting(env, 'paypal-sync:last');

  const programs = (await env.DB.prepare('SELECT DISTINCT product_id FROM transactions').all()).results.map(r => r.product_id);
  const years = (await env.DB.prepare('SELECT DISTINCT substr(date,1,4) AS y FROM transactions ORDER BY y').all()).results.map(r => Number(r.y));
  const filings = (await env.DB.prepare("SELECT * FROM tax_filings WHERE period LIKE ? ORDER BY due_date, id").bind(y + '%').all()).results;
  return json({
    range: { from, to, program, timezone: tz, year: y }, schedule_c: SCHEDULE_C, tax: await taxSettings(env),
    totals: fin(total), programs: byProgram, months: byMonth, states: byState, countries: byCountry,
    quarters, irs_periods: irs, nexus, illinois_months: ilMonths,
    not_income: { free_codes: freeCodes, free_downloads: freeDl }, disputes,
    form_1099k: { threshold_usd: FORM_1099K.usd, threshold_tx: FORM_1099K.tx, paypal_gross: pa1.g, paypal_count: pa1.n,
      paypal_first: pa1.a, paypal_last: pa1.b, unmatched_count: unmatched.n, unmatched_gross: unmatched.g,
      ledger_gross: ledgerSales.reduce((s, r) => s + r.gross_amount, 0), ledger_count: ledgerSales.length, synced_at: synced },
    program_list: [...new Set([...programs, ...Object.keys(PRODUCTS), 'leafious'])].sort().map(id => ({ id, name: programName(id) })),
    years: [...new Set([...years, y, Number(today.slice(0, 4))])].sort(), filings
  });
}

async function taxTransactions(url, env) {
  const { from, to, program } = rangeOf(url, env);
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  let rows = await ledgerRows(env, from, to, program);
  if (q) rows = rows.filter(r => [r.customer_email, r.paypal_transaction_id, r.subscription_id, r.customer_state, r.product_id].some(v => String(v || '').toLowerCase().includes(q)));
  rows = rows.reverse().slice(0, Math.min(Number(url.searchParams.get('limit')) || 500, 2000));
  return json({ rows: rows.map(({ raw, ...r }) => ({ ...r, program_name: programName(r.product_id) })) });
}

// ---------- exports ----------
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csvOut = (name, head, lines) => new Response([head, ...lines].map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n', {
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'no-store' } });
const finCols = ['gross_receipts', 'refunds', 'net_receipts', 'merchant_fees', 'net_income', 'sales_tax', 'sales', 'refund_count'];
const finVals = f => finCols.map(k => /sales$|count/.test(k) ? f[k] : dollars(f[k]));

async function taxExport(url, env) {
  const kind = url.searchParams.get('kind') || 'transactions';
  const { from, to, program } = rangeOf(url, env);
  const base = `4leaf-${kind}-${program === 'all' ? 'all-programs' : program}-${from}_to_${to}`;
  if (kind === '1099k') {
    const y = from.slice(0, 4);
    const rows = (await env.DB.prepare('SELECT * FROM paypal_activity WHERE date >= ? AND date < ? ORDER BY date').bind(`${y}-01-01`, `${Number(y) + 1}-01-01`).all()).results;
    return csvOut(`4leaf-1099k-check-${y}`, ['date', 'paypal_transaction_id', 'paypal_code', 'gross', 'fee', 'currency', 'status', 'counts_toward_1099k', 'in_ledger', 'reference', 'payer_email', 'item'],
      rows.map(r => [r.date, r.transaction_id, r.event_code, dollars(r.gross), dollars(r.fee), r.currency, r.status,
        /^T00/.test(r.event_code || '') && r.gross > 0 && r.status === 'S' ? 'yes' : 'no', r.matched ? 'yes' : 'no', r.reference_id, r.payer_email, r.item]));
  }
  const rows = await ledgerRows(env, from, to, program);
  if (kind === 'transactions') {
    const sign = r => r.kind === 'refund' ? -1 : 1;
    return csvOut(base, ['program', 'program_name', 'date', 'type', 'plan', 'total_collected', 'sales_tax', 'gross_receipt', 'paypal_fee', 'net',
      'currency', 'status', 'customer_email', 'customer_state', 'customer_country', 'paypal_transaction_id', 'refund_of', 'subscription_id', 'source', 'note'],
      rows.map(r => { const s = sign(r), tax = r.sales_tax || 0; return [r.product_id, programName(r.product_id), r.day, r.kind, r.plan_type,
        dollars(s * r.gross_amount), dollars(s * tax), dollars(s * (r.gross_amount - tax)), dollars(s * r.paypal_fee), dollars(s * r.net_amount),
        r.currency, r.status, r.customer_email, r.customer_state, r.customer_country, r.paypal_transaction_id, r.related_transaction_id,
        r.subscription_id, r.source, r.note]; }));
  }
  if (kind === 'programs') return csvOut(base, ['program', 'program_name', ...finCols], groupBy(rows, r => r.product_id).map(g => [g.key, programName(g.key), ...finVals(g)]));
  if (kind === 'months') return csvOut(base, ['month', 'program', ...finCols], groupBy(rows, r => r.day.slice(0, 7) + '|' + r.product_id).sort((a, b) => a.key < b.key ? -1 : 1).map(g => [...g.key.split('|'), ...finVals(g)]));
  if (kind === 'states') return csvOut(base, ['state', 'country', ...finCols], groupBy(rows, r => (r.customer_state || 'Unknown') + '|' + (r.customer_country || '')).map(g => [...g.key.split('|'), ...finVals(g)]));
  if (kind === 'illinois') return csvOut(base, ['month', 'illinois_gross_receipts', 'illinois_refunds', 'taxable_receipts', 'sales_tax_collected', 'sales'],
    groupBy(rows.filter(r => isHomeState(r.customer_state)), r => r.day.slice(0, 7)).sort((a, b) => a.key < b.key ? -1 : 1)
      .map(g => [g.key, dollars(g.gross_receipts), dollars(g.refunds), dollars(g.net_receipts), dollars(g.sales_tax), g.sales]));
  fail(400, 'Unknown export');
}

// ---------- PayPal check (Transaction Search) + backfill ----------
// One month at a time (PayPal allows 31 days per request). Needs "Transaction Search"
// ticked on the 4Leaf Store app in the PayPal developer dashboard.
async function paypalSync(req, env) {
  const b = await body(req);
  const month = String(b.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, 'Pick a month like 2026-12');
  const start = new Date(month + '-01T00:00:00Z');
  const end = new Date(Math.min(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) - 1000, Date.now() - 60000));
  if (end <= start) return json({ ok: true, month, rows: 0, added: 0 });
  const fmt = d => d.toISOString().replace(/\.\d{3}Z$/, '-0000');
  let page = 1, pages = 1, seen = 0, added = 0;
  const items = [];
  do {
    let r;
    try {
      r = await pp(env, 'GET', `/v1/reporting/transactions?start_date=${encodeURIComponent(fmt(start))}&end_date=${encodeURIComponent(fmt(end))}&fields=transaction_info,payer_info,cart_info&page_size=500&page=${page}`);
    } catch (e) {
      if (e.paypal && (e.paypal.name === 'NOT_AUTHORIZED' || /permission|authoriz/i.test(e.paypal.message || '')))
        fail(409, 'PayPal Transaction Search is not turned on yet. In the PayPal developer dashboard open the "4Leaf Store" app, tick "Transaction search" under Features, and save. It can take a few hours to start working.');
      throw e;
    }
    pages = r.total_pages || 1;
    for (const d of r.transaction_details || []) items.push(d);
    page++;
  } while (page <= pages && page <= 10);

  for (const d of items) {
    const t = d.transaction_info || {};
    if (!t.transaction_id) continue;
    seen++;
    const row = { id: t.transaction_id, date: t.transaction_initiation_date || t.transaction_updated_date, code: t.transaction_event_code || '',
      gross: cents(t.transaction_amount?.value), fee: cents(t.fee_amount?.value), cur: t.transaction_amount?.currency_code || 'USD',
      status: t.transaction_status || '', ref: t.paypal_reference_id || null, refType: t.paypal_reference_id_type || '' };
    // Backfill: payments and refunds the ledger missed (Leafious before Dec 2026 fix).
    const have = await env.DB.prepare('SELECT 1 FROM transactions WHERE paypal_transaction_id = ?').bind(row.id).first();
    if (!have && row.status === 'S' && row.gross > 0 && row.ref && /^I-/.test(row.ref)) {
      try {
        const sub = await pp(env, 'GET', '/v1/billing/subscriptions/' + encodeURIComponent(row.ref));
        const pay = { id: row.id, date: row.date, gross: row.gross, fee: Math.abs(row.fee), currency: row.cur, status: 'completed' };
        const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(sub.custom_id || '').first();
        if (!lic && await recordSubscriptionPayment(env, sub, pay, 'backfill')) added++;
      } catch (e) { console.error('backfill', row.id, e.message); }
    } else if (!have && row.status === 'S' && row.gross < 0 && /^T11/.test(row.code) && row.ref) {
      const sale = await env.DB.prepare('SELECT * FROM transactions WHERE paypal_transaction_id = ?').bind(row.ref).first();
      if (sale) {
        const g = Math.abs(row.gross), f = Math.abs(row.fee);
        await insertRefund(env, sale, row.id, row.date, g, f, g - f, 'completed', {});
        await env.DB.prepare('UPDATE transactions SET status = ? WHERE id = ?').bind((await updateRefundTotals(env, sale)) >= sale.gross_amount ? 'refunded' : 'partially_refunded', sale.id).run();
        added++;
      }
    }
    const matched = await env.DB.prepare('SELECT 1 FROM transactions WHERE paypal_transaction_id = ?').bind(row.id).first();
    if (matched) await env.DB.prepare('UPDATE transactions SET reconciled_at = ? WHERE paypal_transaction_id = ?').bind(now(), row.id).run();
    const item = (d.cart_info?.item_details || []).map(i => i.item_name).filter(Boolean).join('; ').slice(0, 200) || null;
    await env.DB.prepare(`INSERT INTO paypal_activity (transaction_id, date, event_code, gross, fee, currency, status, reference_id, payer_email, item, matched)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(transaction_id) DO UPDATE SET status = excluded.status, gross = excluded.gross, fee = excluded.fee, matched = excluded.matched`)
      .bind(row.id, row.date, row.code, row.gross, row.fee, row.cur, row.status, row.ref, d.payer_info?.email_address || null, item, matched ? 1 : 0).run();
  }
  await setSetting(env, 'paypal-sync:last', now());
  return json({ ok: true, month, rows: seen, added });
}

// ---------- owner entries, filings, receipts ----------
async function manualEntry(req, env) {
  const b = await body(req);
  if (!validDay(b.date)) fail(400, 'Pick a date.');
  const program = String(b.program || '').toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(program)) fail(400, 'Pick a program.');
  const kind = b.kind === 'refund' ? 'refund' : 'sale';
  const gross = cents(b.gross), fee = cents(b.fee || 0), tax = cents(b.sales_tax || 0);
  if (!(gross > 0)) fail(400, 'Enter the amount.');
  const id = 'MAN-' + b.date.replace(/-/g, '') + '-' + b64url(crypto.getRandomValues(new Uint8Array(6)));
  await recordLedger(env, { date: b.date + 'T18:00:00Z', id, kind, product_id: program, plan_type: String(b.plan || 'other').slice(0, 30),
    email: b.email ? cleanEmail(b.email) : null, state: String(b.state || '').slice(0, 40) || null, country: String(b.country || '').slice(0, 2).toUpperCase() || usCountry(b.state),
    gross, fee, net: gross - fee, status: 'completed', source: 'manual', sales_tax: tax, note: String(b.note || '').slice(0, 300) || null });
  return json({ ok: true, id });
}
async function deleteManualEntry(req, env) {
  const b = await body(req);
  const r = await env.DB.prepare("DELETE FROM transactions WHERE paypal_transaction_id = ? AND source = 'manual'").bind(String(b.id || '')).run();
  if (!r.meta.changes) fail(404, 'Only entries you added by hand can be deleted.');
  return json({ ok: true });
}
async function saveFiling(req, env) {
  const b = await body(req);
  const period = String(b.period || '').slice(0, 20), form = String(b.form || '').slice(0, 60);
  if (!/^\d{4}/.test(period) || !form) fail(400, 'Missing period or form.');
  if (b.delete) { await env.DB.prepare('DELETE FROM tax_filings WHERE period = ? AND form = ?').bind(period, form).run(); return json({ ok: true }); }
  const status = ['todo', 'done', 'not_needed'].includes(b.status) ? b.status : 'todo';
  await env.DB.prepare(`INSERT INTO tax_filings (period, form, due_date, status, filed_at, amount, note) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(period, form) DO UPDATE SET due_date = excluded.due_date, status = excluded.status, filed_at = excluded.filed_at, amount = excluded.amount, note = excluded.note`)
    .bind(period, form, validDay(b.due_date) ? b.due_date : null, status, status === 'done' ? (validDay(b.filed_at) ? b.filed_at : localDay(now(), TZ(env))) : null,
      b.amount ? cents(b.amount) : null, String(b.note || '').slice(0, 300) || null).run();
  return json({ ok: true });
}
async function receipt(url, env) {
  const r = await env.DB.prepare('SELECT * FROM transactions WHERE paypal_transaction_id = ?').bind(String(url.searchParams.get('id') || '')).first();
  if (!r) fail(404, 'Not found.');
  const { raw, ...row } = r;
  return json({ seller: { name: BRAND, location: HOME.location, website: SITE.replace('https://', '') }, row: { ...row, day: localDay(r.date, TZ(env)), program_name: programName(r.product_id) } });
}
