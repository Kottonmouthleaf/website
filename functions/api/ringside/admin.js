// POST /api/ringside/admin   { action: "...", ... }
//
// Ringside's own admin API. It has nothing to do with the store's admin and
// never reads the store's ADMIN_PASSWORD.
//
// Ways in:
//   X-Ringside-Master-Key: <RINGSIDE_ADMIN_PASSWORD>   only the owner's 4Leaf Admin app sends this
//   X-Ringside-Admin-Code: <access code>               an agency owner's code, made in that app
//
// The /ringside/admin web page only signs in with access codes; it has no
// owner option. A code keeps working (and the person stays signed in) until
// the owner turns it off or removes it. Only the owner (4Leaf Admin app) can manage codes.
// Each code belongs to ONE agency and can only see and manage that agency's
// roster (AGENCY_ACTIONS). Everything else is owner-only.

import {
  LEAGUES, json, fail, errorResponse, readJson, normHandle, cleanText,
  hashPin, randomCode, sha256, timingSafeEqual, supabase, eq,
} from './_lib.js';

const AGENCY_ACTIONS = new Set(['login', 'agency_overview', 'agency_review_member', 'agency_remove_member', 'agency_new_join_code']);

export async function onRequestPost({ request, env }) {
  try {
    const db = supabase(env, { service: true });
    const who = await authenticate(request, env, db);
    const body = await readJson(request);
    const handler = ACTIONS[body.action];
    if (!handler) fail(400, 'BAD_ACTION', 'Unknown admin action.');
    if (who.kind !== 'master' && !AGENCY_ACTIONS.has(body.action)) {
      fail(403, 'OWNER_ONLY', 'Your access code can only manage your own agency.');
    }
    const result = await handler({ body, db, who });
    if (!['overview', 'login', 'list_codes', 'agency_overview'].includes(body.action)) {
      await db.insert('rs_admin_log', {
        action: body.action,
        target: String(body.id || body.match_id || body.handle || ''),
        detail: { ...redact(body), by: who.label },
      }, { returning: false }).catch(() => {});
    }
    return json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

async function slow() {
  await new Promise((r) => setTimeout(r, 800)); // slow down guessing
}

async function authenticate(request, env, db) {
  const master = request.headers.get('x-ringside-master-key') || '';
  if (master) {
    if (!env.RINGSIDE_ADMIN_PASSWORD) fail(500, 'MISSING_ENV', 'Set RINGSIDE_ADMIN_PASSWORD in Cloudflare.');
    if (timingSafeEqual(master, env.RINGSIDE_ADMIN_PASSWORD)) return { kind: 'master', label: 'owner' };
    await slow();
    fail(401, 'BAD_MASTER_KEY', 'Wrong Ringside master key.');
  }
  if (request.headers.get('x-4leaf-owner-password')) {
    // Older 4Leaf Admin app (1.3.1 and before). 403, not 401, so it doesn't forget the store sign-in.
    fail(403, 'UPDATE_APP', 'Update 4Leaf Admin to 1.3.2: Ringside now uses its own master key.');
  }
  const code = normCode(request.headers.get('x-ringside-admin-code'));
  if (code) {
    const [row] = await db.select('rs_admin_codes', `code_hash=${eq(await sha256(code))}&select=id,label,active,last_used_at,agency_id`);
    if (row && row.active && !row.agency_id) {
      fail(403, 'NO_AGENCY', 'This access code is not linked to an agency. Ask the owner for a new one.');
    }
    if (row && row.active) {
      if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3600_000) {
        await db.update('rs_admin_codes', `id=${eq(row.id)}`, { last_used_at: new Date().toISOString() });
      }
      return { kind: 'code', label: row.label || `code ${row.id.slice(0, 8)}`, codeId: row.id, agencyId: row.agency_id };
    }
    await slow();
    fail(401, row ? 'CODE_OFF' : 'BAD_CODE', row ? 'This access code has been turned off.' : 'That access code is not valid.');
  }
  fail(401, 'BAD_CODE', 'Enter your Ringside access code.');
}

function normCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function redact(body) {
  const { pin, new_pin, ...rest } = body; // eslint-disable-line no-unused-vars
  return rest;
}

function myAgency(who) {
  if (!who.agencyId && who.kind !== 'master') fail(403, 'NO_AGENCY', 'This access code is not linked to an agency.');
  if (who.kind === 'master') fail(400, 'OWNER', 'These actions are for agency access codes.');
  return who.agencyId;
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
  async login({ who, db }) {
    if (who.kind !== 'code') return { role: who.kind, label: who.label };
    const [a] = await db.select('rs_agencies', `id=${eq(who.agencyId)}&select=name,tag,status`);
    return { role: 'agency', label: who.label, agency: a || null };
  },

  // ---------------------------------------------------------- one agency (access codes)
  async agency_overview({ who, db }) {
    const agencyId = myAgency(who);
    const [agency] = await db.select('rs_agencies', `id=${eq(agencyId)}&select=id,name,tag,lead_handle,status,join_code,contact_link`);
    if (!agency) fail(404, 'NOT_FOUND', 'Your agency was not found.');
    const members = await db.select('rs_agency_members',
      `agency_id=${eq(agencyId)}&select=profile_id,role,status,requested_at,approved_at,rs_profiles(handle,display_name,league)&order=requested_at.asc`);
    const matches = await db.select('rs_matches',
      `or=(side_a_agency_id.eq.${agencyId},side_b_agency_id.eq.${agencyId})&select=id,side_a_handle,side_b_handle,format,league,status,start_at,score_a,score_b,winner_side&order=start_at.desc&limit=50`);
    return { agency, members, matches };
  },

  async agency_review_member({ body, db, who }) {
    const agencyId = myAgency(who);
    const target = id(body.profile_id);
    if (body.decision === 'approve') {
      const other = await db.select('rs_agency_members', `profile_id=${eq(target)}&status=eq.approved&select=agency_id`);
      if (other.length) fail(409, 'IN_AGENCY', 'That creator is already on another roster.');
      const rows = await db.update('rs_agency_members', `agency_id=${eq(agencyId)}&profile_id=${eq(target)}&status=eq.pending`,
        { status: 'approved', approved_at: new Date().toISOString() });
      if (!rows.length) fail(404, 'NOT_FOUND', 'Request not found.');
      return { message: 'Approved.' };
    }
    await db.remove('rs_agency_members', `agency_id=${eq(agencyId)}&profile_id=${eq(target)}&status=eq.pending`);
    return { message: 'Request declined.' };
  },

  async agency_remove_member({ body, db, who }) {
    const agencyId = myAgency(who);
    const rows = await db.remove('rs_agency_members', `agency_id=${eq(agencyId)}&profile_id=${eq(id(body.profile_id))}&role=eq.member`);
    if (!rows.length) fail(404, 'NOT_FOUND', 'Member not found (the lead can only be changed by the owner).');
    return { message: 'Removed from your roster.' };
  },

  async agency_new_join_code({ db, who }) {
    const [a] = await db.update('rs_agencies', `id=${eq(myAgency(who))}`, { join_code: randomCode(8) });
    return { agency: a, message: 'New join code made. The old one stops working.' };
  },

  // ---------------------------------------------------------- access codes (master key only)
  async create_code({ body, db }) {
    const agencyId = id(body.agency_id);
    const [ag] = await db.select('rs_agencies', `id=${eq(agencyId)}&status=eq.approved&select=id,name`);
    if (!ag) fail(400, 'BAD_AGENCY', 'Pick an approved agency for this code.');
    const raw = randomCode(12);
    const code = `RS-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
    const [row] = await db.insert('rs_admin_codes', {
      label: cleanText(body.label, 60),
      code_hash: await sha256(normCode(code)),
      code_hint: raw.slice(-4),
      agency_id: agencyId,
    });
    // The full code is only ever shown here. Only its hash is stored.
    return { code, id: row.id, label: row.label, created_at: row.created_at };
  },

  async list_codes({ db }) {
    const codes = await db.select('rs_admin_codes',
      'select=id,label,code_hint,active,created_at,last_used_at,disabled_at,agency_id,rs_agencies(name,tag)&order=created_at.desc');
    return { codes };
  },

  async set_code_active({ body, db }) {
    const active = !!body.active;
    const [row] = await db.update('rs_admin_codes', `id=${eq(id(body.id))}`, {
      active, disabled_at: active ? null : new Date().toISOString(),
    });
    if (!row) fail(404, 'NOT_FOUND', 'Code not found.');
    return { code: { id: row.id, label: row.label, active: row.active } };
  },

  async delete_code({ body, db }) {
    const rows = await db.remove('rs_admin_codes', `id=${eq(id(body.id))}`);
    if (!rows.length) fail(404, 'NOT_FOUND', 'Code not found.');
    return {};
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
