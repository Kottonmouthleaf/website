// POST /api/admin   { action: "...", ... }
// Header: X-Admin-Password: <ADMIN_PASSWORD>
//
// Private admin API for /ringside/admin: agency approvals, score overrides,
// dispute settlement, no-show flags, PIN resets.

import {
  LEAGUES, json, fail, errorResponse, readJson, normHandle, cleanText,
  hashPin, randomCode, timingSafeEqual, supabase, eq, requireEnv,
} from './_lib/ringside.js';

export async function onRequestPost({ request, env }) {
  try {
    // Uses the site's ADMIN_PASSWORD. Set RINGSIDE_ADMIN_PASSWORD to give Ringside its own.
    const expected = env.RINGSIDE_ADMIN_PASSWORD || env.ADMIN_PASSWORD;
    if (!expected) requireEnv(env, 'ADMIN_PASSWORD');
    const given = request.headers.get('x-admin-password') || '';
    if (!given || !timingSafeEqual(given, expected)) {
      await new Promise((r) => setTimeout(r, 800)); // slow down guessing
      fail(401, 'BAD_PASSWORD', 'Wrong admin password.');
    }
    const body = await readJson(request);
    const handler = ACTIONS[body.action];
    if (!handler) fail(400, 'BAD_ACTION', 'Unknown admin action.');
    const db = supabase(env, { service: true });
    const result = await handler({ body, db });
    if (body.action !== 'overview' && body.action !== 'login') {
      await db.insert('rs_admin_log', {
        action: body.action,
        target: String(body.id || body.match_id || body.handle || ''),
        detail: redact(body),
      }, { returning: false }).catch(() => {});
    }
    return json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

function redact(body) {
  const { pin, new_pin, ...rest } = body; // eslint-disable-line no-unused-vars
  return rest;
}

const UUID = /^[0-9a-f-]{36}$/i;
function id(v) {
  if (!UUID.test(String(v || ''))) fail(400, 'BAD_ID', 'Bad id.');
  return String(v);
}
function int(v, name) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) fail(400, 'BAD_NUMBER', `${name} must be a positive number.`);
  return Math.round(n);
}

const ACTIONS = {
  async login() {
    return { message: 'ok' };
  },

  async overview({ body, db }) {
    const status = String(body.match_status || 'active');
    const statusFilter = {
      active: 'status=in.(open,locked,live,disputed)',
      finished: 'status=in.(completed,no_show,expired)',
      all: '',
    }[status] ?? 'status=in.(open,locked,live,disputed)';
    const [pending, agencies, matches, lease] = await Promise.all([
      db.select('rs_agencies', 'status=eq.pending&select=*&order=created_at.asc'),
      db.select('rs_agencies', 'status=in.(approved,rejected)&select=id,name,tag,lead_handle,lead_profile_id,status,join_code,contact_link,reviewed_at&order=reviewed_at.desc&limit=100'),
      db.select('rs_matches', `${statusFilter ? statusFilter + '&' : ''}select=*&order=start_at.desc&limit=150`),
      db.select('rs_watcher_lease', 'select=*'),
    ]);
    return { pending, agencies, matches, watcher: lease[0] || null, server_time: new Date().toISOString() };
  },

  // ---------------------------------------------------------- agencies
  async approve_agency({ body, db }) {
    const agencyId = id(body.id);
    const [a] = await db.select('rs_agencies', `id=${eq(agencyId)}&select=*`);
    if (!a) fail(404, 'NOT_FOUND', 'Agency not found.');
    const code = a.join_code || randomCode(8);
    const [lead] = await db.select('rs_profiles', `handle=${eq(a.lead_handle)}&select=id`);
    const [updated] = await db.update('rs_agencies', `id=${eq(agencyId)}`, {
      status: 'approved', join_code: code, reviewed_at: new Date().toISOString(),
      review_note: cleanText(body.note, 300), lead_profile_id: lead ? lead.id : null,
    });
    let leadLinked = false;
    if (lead) {
      const other = await db.select('rs_agency_members', `profile_id=${eq(lead.id)}&status=eq.approved&select=agency_id`);
      if (!other.length) {
        await db.insert('rs_agency_members', {
          agency_id: agencyId, profile_id: lead.id, role: 'lead', status: 'approved',
          approved_at: new Date().toISOString(),
        }, { returning: false, upsert: true, onConflict: 'agency_id,profile_id' });
        leadLinked = true;
      }
    }
    return {
      agency: updated,
      join_code: code,
      lead_linked: leadLinked,
      message: leadLinked
        ? `Approved. @${a.lead_handle} now sees the join code in their Ringside profile.`
        : `Approved. @${a.lead_handle} will be linked as lead when they sign up (or after leaving their current roster). Send them the join link.`,
    };
  },

  async reject_agency({ body, db }) {
    const [a] = await db.update('rs_agencies', `id=${eq(id(body.id))}`, {
      status: 'rejected', reviewed_at: new Date().toISOString(), review_note: cleanText(body.note, 300),
    });
    if (!a) fail(404, 'NOT_FOUND', 'Agency not found.');
    await db.remove('rs_agency_members', `agency_id=${eq(a.id)}`);
    return { agency: a };
  },

  async regenerate_agency_code({ body, db }) {
    const [a] = await db.update('rs_agencies', `id=${eq(id(body.id))}`, { join_code: randomCode(8) });
    return { agency: a };
  },

  async set_agency_lead({ body, db }) {
    const agencyId = id(body.id);
    const handle = normHandle(body.handle);
    const [p] = await db.select('rs_profiles', `handle=${eq(handle)}&select=id`);
    if (!p) fail(404, 'NO_PROFILE', `@${handle} has no Ringside profile yet.`);
    await db.update('rs_agency_members', `agency_id=${eq(agencyId)}&role=eq.lead`, { role: 'member' });
    await db.remove('rs_agency_members', `profile_id=${eq(p.id)}&agency_id=neq.${agencyId}`);
    await db.insert('rs_agency_members', {
      agency_id: agencyId, profile_id: p.id, role: 'lead', status: 'approved', approved_at: new Date().toISOString(),
    }, { returning: false, upsert: true, onConflict: 'agency_id,profile_id' });
    const [a] = await db.update('rs_agencies', `id=${eq(agencyId)}`, { lead_handle: handle, lead_profile_id: p.id });
    return { agency: a };
  },

  // ---------------------------------------------------------- matches
  async edit_match({ body, db }) {
    const matchId = id(body.match_id);
    const patch = {};
    if (body.score_a !== undefined) patch.score_a = int(body.score_a, 'Score A');
    if (body.score_b !== undefined) patch.score_b = int(body.score_b, 'Score B');
    if (body.rounds_a !== undefined) patch.rounds_a = int(body.rounds_a, 'Rounds A');
    if (body.rounds_b !== undefined) patch.rounds_b = int(body.rounds_b, 'Rounds B');
    if (body.winner_side !== undefined) {
      const w = body.winner_side || null;
      if (w && !['a', 'b', 'draw'].includes(w)) fail(400, 'BAD_WINNER', 'Winner must be a, b or draw.');
      patch.winner_side = w;
    }
    if (body.status !== undefined) {
      const allowed = ['open', 'locked', 'live', 'completed', 'no_show', 'disputed', 'expired', 'cancelled'];
      if (!allowed.includes(body.status)) fail(400, 'BAD_STATUS', 'Unknown status.');
      patch.status = body.status;
      if (['completed', 'no_show'].includes(body.status)) patch.completed_at = new Date().toISOString();
    }
    if (body.mvp_name !== undefined) patch.mvp_name = cleanText(body.mvp_name, 60) || null;
    if (body.mvp_score !== undefined) patch.mvp_score = body.mvp_score === '' || body.mvp_score === null ? null : int(body.mvp_score, 'MVP score');
    if (body.mvp_side !== undefined) patch.mvp_side = ['a', 'b'].includes(body.mvp_side) ? body.mvp_side : null;
    if (body.no_show_a !== undefined) patch.no_show_a = !!body.no_show_a;
    if (body.no_show_b !== undefined) patch.no_show_b = !!body.no_show_b;
    if (body.start_at !== undefined) {
      const t = Date.parse(body.start_at);
      if (!Number.isFinite(t)) fail(400, 'BAD_TIME', 'Bad start time.');
      patch.start_at = new Date(t).toISOString();
    }
    if (body.tracking_note !== undefined) patch.tracking_note = cleanText(body.tracking_note, 300);
    if (!Object.keys(patch).length) fail(400, 'NOTHING', 'Nothing to change.');
    patch.result_source = 'admin';
    const [m] = await db.update('rs_matches', `id=${eq(matchId)}`, patch);
    if (!m) fail(404, 'NOT_FOUND', 'Match not found.');
    return { match: m };
  },

  async clear_no_show({ body, db }) {
    const [m] = await db.update('rs_matches', `id=${eq(id(body.match_id))}`, {
      no_show_a: false, no_show_b: false,
      status: body.status && ['locked', 'live', 'completed', 'disputed'].includes(body.status) ? body.status : 'locked',
      result_source: 'admin',
    });
    return { match: m };
  },

  async delete_match({ body, db }) {
    await db.remove('rs_matches', `id=${eq(id(body.match_id))}`);
    return {};
  },

  // ---------------------------------------------------------- creators
  async reset_pin({ body, db }) {
    const handle = normHandle(body.handle);
    const pin = String(body.new_pin || '');
    if (!/^\d{4}$/.test(pin)) fail(400, 'BAD_PIN', 'New PIN must be 4 digits.');
    const { hash, salt } = await hashPin(pin);
    const [p] = await db.update('rs_profiles', `handle=${eq(handle)}`, {
      pin_hash: hash, pin_salt: salt, failed_pin_attempts: 0, locked_until: null,
    });
    if (!p) fail(404, 'NO_PROFILE', 'Profile not found.');
    await db.remove('rs_sessions', `profile_id=${eq(p.id)}`); // sign out every phone
    return { message: `PIN reset for @${handle}. All their devices were signed out.` };
  },

  async set_league({ body, db }) {
    const handle = normHandle(body.handle);
    const league = String(body.league || '').toUpperCase();
    if (!LEAGUES.includes(league)) fail(400, 'BAD_LEAGUE', 'League must be A, B, C or D.');
    const [p] = await db.update('rs_profiles', `handle=${eq(handle)}`, { league });
    if (!p) fail(404, 'NO_PROFILE', 'Profile not found.');
    return { message: `@${handle} is now League ${league}.` };
  },

  async delete_profile({ body, db }) {
    const handle = normHandle(body.handle);
    const rows = await db.remove('rs_profiles', `handle=${eq(handle)}`);
    if (!rows.length) fail(404, 'NO_PROFILE', 'Profile not found.');
    return { message: `@${handle} deleted. Their handle can be registered again.` };
  },

  async release_watcher({ db }) {
    await db.update('rs_watcher_lease', 'id=eq.1', { holder: null, expires_at: new Date(0).toISOString() });
    return {};
  },
};
