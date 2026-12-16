// 4Leaf store API: PayPal checkout, license keys, downloads and the sales ledger.
// Runs at 4leafsoftware.com/api/* as a Cloudflare Pages Function (see /functions/api).
import { PRODUCTS } from './products.js';
import { SCHEMA } from './schema.js';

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
const MIGRATIONS = ['ALTER TABLE releases ADD COLUMN sha256 TEXT', 'ALTER TABLE licenses ADD COLUMN source TEXT', 'ALTER TABLE licenses ADD COLUMN note TEXT'];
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
  for (const [id, p] of Object.entries(PRODUCTS)) {
    products[id] = { name: p.name, live: await isLive(env, id), lifetime_price: p.lifetimePrice,
      updates_price: p.updatesPrice, updates_interval: p.updatesInterval, max_activations: p.maxActivations };
  }
  let clientId = null;
  try { clientId = (await paypalCreds(env)).id; } catch { }
  return json({ paypal_client_id: clientId, paypal_env: ppEnv(env), products });
}

async function createOrder(req, env) {
  const b = await body(req);
  const prod = product(b.product_id);
  if (!await isLive(env, b.product_id)) fail(403, prod.name + ' is not on sale yet.');
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Please enter a valid email address.');
  const state = String(b.state || '').slice(0, 40);
  if (!state) fail(400, 'Please choose your state.');
  const order = await pp(env, 'POST', '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: b.product_id,
      custom_id: b.product_id + '|lifetime',
      description: prod.name + ' Lifetime License',
      amount: { currency_code: 'USD', value: prod.lifetimePrice,
        breakdown: { item_total: { currency_code: 'USD', value: prod.lifetimePrice } } },
      items: [{ name: prod.name + ' Lifetime License', quantity: '1', category: 'DIGITAL_GOODS',
        unit_amount: { currency_code: 'USD', value: prod.lifetimePrice } }]
    }],
    application_context: { brand_name: BRAND, shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW' }
  });
  await env.DB.prepare('INSERT OR REPLACE INTO pending_orders (order_id, product_id, customer_email, customer_name, customer_state, amount, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(order.id, b.product_id, email, String(b.name || '').slice(0, 100) || null, state, cents(prod.lifetimePrice), now()).run();
  return json({ id: order.id });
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
  const status = cap.status === 'COMPLETED' ? 'active' : 'pending';
  let key;
  for (let i = 0; i < 5; i++) {
    key = await newKey(prod);
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO licenses (license_key, product_id, customer_email, customer_name, customer_state, status,
      purchased_at, updates_until, max_activations, paypal_order_id, paypal_capture_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(key, pend.product_id, pend.customer_email, pend.customer_name, pend.customer_state, status, when, when,
        prod.maxActivations, order.id, cap.id).run();
    if (r.meta.changes) break;
    if (await env.DB.prepare('SELECT 1 FROM licenses WHERE paypal_capture_id = ?').bind(cap.id).first()) break;
  }
  const lic = await env.DB.prepare('SELECT * FROM licenses WHERE paypal_capture_id = ?').bind(cap.id).first();
  await recordCapture(env, cap, lic, 'sale', 'lifetime');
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
async function recordCapture(env, cap, lic, kind, planType) {
  const bd = cap.seller_receivable_breakdown;
  const gross = cents(bd?.gross_amount?.value ?? cap.amount?.value);
  const fee = cents(bd?.paypal_fee?.value ?? '0');
  const net = bd?.net_amount ? cents(bd.net_amount.value) : gross - fee;
  await env.DB.prepare(`INSERT INTO transactions (date, paypal_transaction_id, kind, product_id, plan_type, customer_email, customer_state,
      gross_amount, paypal_fee, net_amount, currency, status, license_id, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(paypal_transaction_id) DO UPDATE SET status = excluded.status, gross_amount = excluded.gross_amount,
      paypal_fee = excluded.paypal_fee, net_amount = excluded.net_amount, date = excluded.date, raw = excluded.raw`)
    .bind(cap.create_time || now(), cap.id, kind, lic.product_id, planType, lic.customer_email, lic.customer_state,
      gross, fee, net, cap.amount?.currency_code || 'USD', cap.status === 'COMPLETED' ? 'completed' : 'pending', lic.id,
      JSON.stringify({ breakdown: bd || null, status: cap.status })).run();
}

// ---------- Update & Priority Support subscription ----------
async function planId(env, id) {
  const prod = product(id);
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
  if (!await isLive(env, lic.product_id)) fail(403, 'Not on sale yet.');
  if (lic.status !== 'active') fail(400, 'This license is not active.');
  if (lic.subscription_id && lic.subscription_status === 'ACTIVE') fail(400, 'Updates are already active on this license.');
  const sub = await pp(env, 'POST', '/v1/billing/subscriptions', {
    plan_id: await planId(env, lic.product_id),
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
      const lic = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?').bind(sub.custom_id || '').first();
      if (!lic) break; // not one of ours
      const prior = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE license_id = ? AND plan_type = 'updates' AND kind != 'refund'").bind(lic.id).first();
      const gross = cents(r.amount?.total);
      const fee = cents(r.transaction_fee?.value ?? '0');
      await env.DB.prepare(`INSERT OR IGNORE INTO transactions (date, paypal_transaction_id, kind, product_id, plan_type, customer_email, customer_state,
          gross_amount, paypal_fee, net_amount, currency, status, license_id, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(r.create_time || ev.create_time, r.id, prior.n ? 'renewal' : 'sale', lic.product_id, 'updates', lic.customer_email, lic.customer_state,
          gross, fee, gross - fee, r.amount?.currency || 'USD', r.state === 'completed' ? 'completed' : String(r.state || 'completed'), lic.id,
          JSON.stringify({ subscription_id: sub.id })).run();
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
      await insertRefund(env, sale, r.id, r.create_time || ev.create_time, gross, fee, net, 'completed', r);
      const total = cents(r.total_refunded_amount?.value ?? '0');
      await env.DB.prepare('UPDATE transactions SET status = ? WHERE id = ?').bind(total >= sale.gross_amount || !total ? 'refunded' : 'partially_refunded', sale.id).run();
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
  await env.DB.prepare(`INSERT OR IGNORE INTO transactions (date, paypal_transaction_id, kind, product_id, plan_type, customer_email, customer_state,
      gross_amount, paypal_fee, net_amount, currency, status, license_id, related_transaction_id, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(date || now(), id, 'refund', sale.product_id, sale.plan_type, sale.customer_email, sale.customer_state,
      gross, fee, net, sale.currency, status, sale.license_id, sale.paypal_transaction_id, JSON.stringify({ breakdown: raw.seller_payable_breakdown || null })).run();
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
    out.push({ license_key: l.license_key, product_id: l.product_id, product_name: PRODUCTS[l.product_id]?.name || l.product_id,
      status: l.status, purchased_at: l.purchased_at, updates_until: l.updates_until, max_activations: l.max_activations,
      subscription_id: l.subscription_id, subscription_status: l.subscription_status, activations: acts, downloads, newer_versions: newer,
      updates_price: PRODUCTS[l.product_id]?.updatesPrice, updates_interval: PRODUCTS[l.product_id]?.updatesInterval });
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
  for (const id of Object.keys(PRODUCTS)) products[id] = { name: PRODUCTS[id].name, live: await isLive(env, id), lifetime_price: PRODUCTS[id].lifetimePrice, updates_price: PRODUCTS[id].updatesPrice };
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
  await env.DB.prepare('INSERT INTO consents (product_id, plan, price, currency, billing_interval, subscription_id, license_key, device, email, terms_version, disclosure, agreed_at, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(productId, t(b.plan, 40), t(b.price, 20), t(b.currency, 8), t(b.interval, 20), t(b.subscription_id, 80), t(b.license_key, 60), t(b.device, 80),
      b.email ? cleanEmail(b.email).slice(0, 200) : null, t(b.terms_version, 40), t(b.disclosure, 1500), now(), req.headers.get('CF-IPCountry') || null).run();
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
    'BILLING.SUBSCRIPTION.CANCELLED', 'BILLING.SUBSCRIPTION.SUSPENDED', 'BILLING.SUBSCRIPTION.EXPIRED'];
  const list = await pp(env, 'GET', '/v1/notifications/webhooks');
  let hook = (list.webhooks || []).find(w => w.url === url);
  if (!hook) hook = await pp(env, 'POST', '/v1/notifications/webhooks', { url, event_types: events.map(name => ({ name })) });
  await setSetting(env, 'webhook:' + ppEnv(env), hook.id);
  for (const id of Object.keys(PRODUCTS)) await planId(env, id);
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
