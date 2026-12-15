// Shared helpers for Ringside Pages Functions.
// This module exports no onRequest* handlers, so Pages does not route it.

export const LEAGUES = ['A', 'B', 'C', 'D'];
export const FORMATS = ['1v1', '2v2', 'bo3'];
export const SCOPES = ['public', 'inter_agency', 'my_agency'];
export const HANDLE_RE = /^[A-Za-z0-9._]{2,24}$/;

// ---------------------------------------------------------------- responses
export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

export function fail(status, code, message) {
  throw new HttpError(status, code, message);
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return json({ ok: false, error: err.code, message: err.message }, err.status);
  }
  console.error('ringside error', err && err.stack ? err.stack : err);
  return json({ ok: false, error: 'SERVER_ERROR', message: 'Something went wrong. Try again.' }, 500);
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    fail(400, 'BAD_JSON', 'Request body must be JSON.');
  }
}

export function requireEnv(env, ...names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) fail(500, 'MISSING_ENV', `Server is missing env vars: ${missing.join(', ')}`);
}

// ---------------------------------------------------------------- input
export function normHandle(raw) {
  const h = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
  if (!HANDLE_RE.test(h)) fail(400, 'BAD_HANDLE', 'Enter a valid TikTok @handle (letters, numbers, . and _).');
  return h;
}

export function optHandle(raw) {
  const h = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
  if (!h) return null;
  if (!HANDLE_RE.test(h)) fail(400, 'BAD_HANDLE', `"${raw}" is not a valid TikTok @handle.`);
  return h;
}

export function cleanText(raw, max = 500) {
  return String(raw ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

export function cleanUrl(raw) {
  const s = cleanText(raw, 300);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol)) return '';
    return u.toString();
  } catch {
    fail(400, 'BAD_LINK', 'That contact link does not look like a URL.');
  }
}

// A <-> A, B <-> B, C/D <-> C/D. Mirrors rs_leagues_compatible() in SQL.
export function leaguesCompatible(posterLeague, acceptorLeague) {
  if (posterLeague === 'A' || posterLeague === 'B') return acceptorLeague === posterLeague;
  if (posterLeague === 'C' || posterLeague === 'D') return acceptorLeague === 'C' || acceptorLeague === 'D';
  return false;
}

// ---------------------------------------------------------------- crypto
const enc = new TextEncoder();

export function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function randomCode(len = 8) {
  // No 0/O/1/I to keep join codes easy to read aloud.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export async function sha256(text) {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function hashPin(pin, saltB64) {
  const salt = saltB64 || randomToken(16);
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 },
    key,
    256,
  );
  return { hash: b64url(bits), salt };
}

export function timingSafeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

// ---------------------------------------------------------------- supabase REST
// Thin PostgREST client so the Functions need no npm dependencies.
export function supabase(env, { service = false } = {}) {
  requireEnv(env, 'SUPABASE_URL', service ? 'SUPABASE_SERVICE_ROLE_KEY' : 'SUPABASE_ANON_KEY');
  const base = String(env.SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1';
  const key = service ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY;

  async function call(method, path, { body, prefer, headers = {} } = {}) {
    const res = await fetch(`${base}/${path}`, {
      method,
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        ...(prefer ? { prefer } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const msg = (data && (data.message || data.hint)) || `Supabase ${res.status}`;
      const err = new Error(msg);
      err.supabase = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  return {
    select: (table, query = '') => call('GET', `${table}${query ? `?${query}` : ''}`),
    insert: (table, rows, { returning = true, upsert = false, onConflict } = {}) =>
      call('POST', `${table}${onConflict ? `?on_conflict=${onConflict}` : ''}`, {
        body: rows,
        prefer: [returning ? 'return=representation' : 'return=minimal',
          upsert ? 'resolution=merge-duplicates' : ''].filter(Boolean).join(','),
      }),
    update: (table, query, patch) =>
      call('PATCH', `${table}?${query}`, { body: patch, prefer: 'return=representation' }),
    remove: (table, query) => call('DELETE', `${table}?${query}`, { prefer: 'return=representation' }),
    rpc: (fn, args) => call('POST', `rpc/${fn}`, { body: args }),
  };
}

export const enc_ = encodeURIComponent;
export const eq = (v) => `eq.${encodeURIComponent(v)}`;

// Map a Postgres RAISE from rs_accept_match() to a friendly API error.
const ACCEPT_ERRORS = {
  MATCH_NOT_FOUND: [404, 'That challenge no longer exists.'],
  MATCH_NOT_OPEN: [409, 'Someone already accepted this challenge.'],
  MATCH_STARTED: [409, 'This challenge has already started.'],
  CANNOT_ACCEPT_OWN: [400, "You can't accept your own challenge."],
  PROFILE_NOT_FOUND: [404, 'Profile not found.'],
  LEAGUE_LOCKED: [403, 'Your league is not eligible for this challenge.'],
  SCOPE_MY_AGENCY: [403, "This challenge is only open to the poster's agency."],
  SCOPE_INTER_AGENCY: [403, 'This challenge is only open to creators in a different verified agency.'],
  PARTNER_REQUIRED: [400, '2v2 needs your partner\'s @handle.'],
};
export function mapAcceptError(err) {
  const code = Object.keys(ACCEPT_ERRORS).find((k) => String(err.message || '').includes(k));
  if (!code) return err;
  const [status, message] = ACCEPT_ERRORS[code];
  return new HttpError(status, code, message);
}

// ---------------------------------------------------------------- sessions
export async function sessionProfile(env, request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) fail(401, 'NO_SESSION', 'Sign in on this phone first.');
  const db = supabase(env, { service: true });
  const tokenHash = await sha256(token);
  const rows = await db.select('rs_sessions', `token_hash=${eq(tokenHash)}&select=profile_id,last_used_at`);
  if (!rows.length) fail(401, 'BAD_SESSION', 'Your session expired. Enter your PIN to sign back in.');
  const [profile] = await db.select('rs_profiles',
    `id=${eq(rows[0].profile_id)}&select=id,handle,display_name,avatar_url,league,created_at`);
  if (!profile) fail(401, 'BAD_SESSION', 'Profile not found.');
  // Touch at most once an hour to keep writes low on the free tier.
  if (Date.now() - Date.parse(rows[0].last_used_at) > 3600_000) {
    await db.update('rs_sessions', `token_hash=${eq(tokenHash)}`, { last_used_at: new Date().toISOString() });
  }
  return { profile, db, tokenHash };
}

export async function profileAgency(db, profileId) {
  const rows = await db.select('rs_agency_members',
    `profile_id=${eq(profileId)}&status=eq.approved&select=agency_id,role,rs_agencies(id,name,tag,status)`);
  const r = rows.find((x) => x.rs_agencies && x.rs_agencies.status === 'approved');
  return r ? { id: r.rs_agencies.id, name: r.rs_agencies.name, tag: r.rs_agencies.tag, role: r.role } : null;
}
