// Ringside public API
//
// GET  /api/ringside?view=board|match|leaderboards|agencies|profile
// POST /api/ringside  { action: "...", ... }   (Authorization: Bearer <session token> where needed)
//
// Reads use SUPABASE_ANON_KEY (bound by RLS). Writes use SUPABASE_SERVICE_ROLE_KEY
// only after the caller's session token or PIN has been checked here.

import {
  LEAGUES, FORMATS, SCOPES,
  json, fail, errorResponse, readJson, normHandle, optHandle, cleanText, cleanUrl,
  hashPin, randomToken, randomCode, sha256, timingSafeEqual,
  supabase, eq, sessionProfile, profileAgency, mapAcceptError, leaguesCompatible,
} from './_lib.js';

const MAX_PIN_FAILS = 5;
const PIN_LOCK_MINUTES = 15;
const MAX_OPEN_PER_CREATOR = 10;

const MATCH_COLS = [
  'id', 'status', 'start_at', 'timezone', 'format', 'gloves', 'scope', 'league', 'notes',
  'side_a_profile_id', 'side_a_handle', 'side_a_league', 'side_a_agency_id', 'side_a_partner_handle',
  'side_b_profile_id', 'side_b_handle', 'side_b_league', 'side_b_agency_id', 'side_b_partner_handle',
  'accepted_at', 'score_a', 'score_b', 'rounds_a', 'rounds_b', 'a_seen_live_at', 'b_seen_live_at',
  'no_show_a', 'no_show_b', 'last_tracked_at', 'tracking_note', 'winner_side', 'mvp_name',
  'mvp_score', 'mvp_side', 'result_source', 'completed_at', 'created_at',
].join(',');

// ======================================================================= GET
export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const view = url.searchParams.get('view') || 'board';
    const db = supabase(env); // anon
    if (view === 'board') return json({ ok: true, ...(await boardData(db)) });
    if (view === 'match') {
      const id = url.searchParams.get('id') || '';
      if (!/^[0-9a-f-]{36}$/i.test(id)) fail(400, 'BAD_ID', 'Bad match id.');
      const [m] = await db.select('rs_matches', `id=${eq(id)}&select=${MATCH_COLS}`);
      if (!m) fail(404, 'NOT_FOUND', 'Match not found.');
      const rounds = await db.select('rs_match_rounds',
        `match_id=${eq(id)}&select=battle_id,round_no,score_a,score_b,ended,winner_side,mvp_name,mvp_score,mvp_side&order=round_no.asc`);
      const agencies = await agencyMap(db, [m.side_a_agency_id, m.side_b_agency_id]);
      return json({ ok: true, match: decorate(m, agencies), rounds });
    }
    if (view === 'leaderboards') {
      const [solo, agencies] = await Promise.all([
        db.select('rs_solo_leaderboard', 'select=*&order=wins.desc,total_coins.desc&limit=100'),
        db.select('rs_agency_standings', 'select=*&order=wins.desc,total_coins.desc&limit=100'),
      ]);
      return json({ ok: true, solo, agencies });
    }
    if (view === 'agencies') {
      const agencies = await db.select('rs_agencies',
        'status=eq.approved&select=id,name,tag,lead_handle,contact_link,created_at&order=name.asc');
      const members = await db.select('rs_agency_members',
        'status=eq.approved&select=agency_id,role,rs_profiles(handle,league)');
      for (const a of agencies) {
        a.members = members.filter((m) => m.agency_id === a.id && m.rs_profiles)
          .map((m) => ({ handle: m.rs_profiles.handle, league: m.rs_profiles.league, role: m.role }));
      }
      return json({ ok: true, agencies });
    }
    if (view === 'profile') {
      const handle = normHandle(url.searchParams.get('handle'));
      const [p] = await db.select('rs_profiles', `handle=${eq(handle)}&select=handle,display_name,league`);
      return json({ ok: true, exists: !!p, profile: p || null });
    }
    fail(400, 'BAD_VIEW', 'Unknown view.');
  } catch (err) {
    return errorResponse(err);
  }
}

async function agencyMap(db, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const rows = await db.select('rs_agencies', `id=in.(${uniq.join(',')})&select=id,name,tag`);
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

function decorate(m, agencies) {
  return {
    ...m,
    side_a_agency: agencies[m.side_a_agency_id] || null,
    side_b_agency: agencies[m.side_b_agency_id] || null,
  };
}

async function boardData(db) {
  const now = Date.now();
  const since = new Date(now - 48 * 3600_000).toISOString();
  const [open, card, recent] = await Promise.all([
    db.select('rs_matches', `status=eq.open&start_at=gte.${encodeURIComponent(new Date(now - 10 * 60_000).toISOString())}&select=${MATCH_COLS}&order=start_at.asc&limit=200`),
    db.select('rs_matches', `status=in.(locked,live)&select=${MATCH_COLS}&order=start_at.asc&limit=200`),
    db.select('rs_matches', `status=in.(completed,no_show,disputed)&start_at=gte.${encodeURIComponent(since)}&select=${MATCH_COLS}&order=start_at.desc&limit=50`),
  ]);
  const all = [...open, ...card, ...recent];
  const agencies = await agencyMap(db, all.flatMap((m) => [m.side_a_agency_id, m.side_b_agency_id]));
  return {
    open: open.map((m) => decorate(m, agencies)),
    card: card.map((m) => decorate(m, agencies)),
    recent: recent.map((m) => decorate(m, agencies)),
    server_time: new Date(now).toISOString(),
  };
}

// ====================================================================== POST
export async function onRequestPost({ request, env }) {
  try {
    const body = await readJson(request);
    const handler = ACTIONS[body.action];
    if (!handler) fail(400, 'BAD_ACTION', 'Unknown action.');
    return json({ ok: true, ...(await handler({ body, env, request })) });
  } catch (err) {
    return errorResponse(err);
  }
}

function checkPin(pin) {
  const p = String(pin ?? '');
  if (!/^\d{4}$/.test(p)) fail(400, 'BAD_PIN', 'Your PIN must be exactly 4 digits.');
  return p;
}

async function newSession(db, profileId, request) {
  const token = randomToken(32);
  await db.insert('rs_sessions', {
    token_hash: await sha256(token),
    profile_id: profileId,
    user_agent: cleanText(request.headers.get('user-agent'), 200),
  }, { returning: false });
  return token;
}

async function lookupDisplayName(request, handle) {
  // Reuse our own avatar endpoint (and its cache) to get the TikTok nickname.
  try {
    const u = new URL(request.url);
    const res = await fetch(`${u.origin}/api/ringside/avatar?handle=${encodeURIComponent(handle)}&format=json`);
    if (res.ok) {
      const d = await res.json();
      return cleanText(d.nickname || handle, 60);
    }
  } catch { /* ignore */ }
  return handle;
}

async function linkLeadIfAgencyWaiting(db, profile) {
  // If an approved agency names this handle as lead and has no lead profile yet, attach it.
  const agencies = await db.select('rs_agencies',
    `status=eq.approved&lead_handle=${eq(profile.handle)}&lead_profile_id=is.null&select=id`);
  for (const a of agencies) {
    const existing = await db.select('rs_agency_members', `profile_id=${eq(profile.id)}&status=eq.approved&select=agency_id`);
    if (existing.length) break;
    await db.insert('rs_agency_members', {
      agency_id: a.id, profile_id: profile.id, role: 'lead', status: 'approved', approved_at: new Date().toISOString(),
    }, { returning: false, upsert: true, onConflict: 'agency_id,profile_id' });
    await db.update('rs_agencies', `id=${eq(a.id)}`, { lead_profile_id: profile.id });
  }
}

async function meData(db, profile) {
  const agency = await profileAgency(db, profile.id);
  let lead = null;
  if (agency && agency.role === 'lead') {
    const [a] = await db.select('rs_agencies', `id=${eq(agency.id)}&select=id,name,tag,join_code`);
    const members = await db.select('rs_agency_members',
      `agency_id=${eq(agency.id)}&select=profile_id,role,status,requested_at,rs_profiles(handle,display_name,league)&order=requested_at.asc`);
    lead = { ...a, members };
  }
  const pendingJoin = await db.select('rs_agency_members',
    `profile_id=${eq(profile.id)}&status=eq.pending&select=agency_id,rs_agencies(name,tag)`);
  const matches = await db.select('rs_matches',
    `or=(side_a_profile_id.eq.${profile.id},side_b_profile_id.eq.${profile.id})&status=in.(open,locked,live)&select=id,status,start_at,format,side_a_handle,side_b_handle&order=start_at.asc`);
  return { profile, agency, lead, pending_join: pendingJoin, my_matches: matches };
}

const ACTIONS = {
  // ------------------------------------------------------------ onboarding
  async register({ body, env, request }) {
    const handle = normHandle(body.handle);
    const league = String(body.league || '').toUpperCase();
    if (!LEAGUES.includes(league)) fail(400, 'BAD_LEAGUE', 'Pick your league: A, B, C or D.');
    const pin = checkPin(body.pin);
    const db = supabase(env, { service: true });

    const existing = await db.select('rs_profiles', `handle=${eq(handle)}&select=id`);
    if (existing.length) fail(409, 'HANDLE_TAKEN', `@${handle} is already registered. Sign in with its PIN.`);

    const { hash, salt } = await hashPin(pin);
    const display = cleanText(body.display_name, 60) || await lookupDisplayName(request, handle);
    let profile;
    try {
      [profile] = await db.insert('rs_profiles', {
        handle, league, display_name: display,
        avatar_url: `/api/ringside/avatar?handle=${encodeURIComponent(handle)}`,
        pin_hash: hash, pin_salt: salt,
      });
    } catch (e) {
      if (e.status === 409) fail(409, 'HANDLE_TAKEN', `@${handle} is already registered. Sign in with its PIN.`);
      throw e;
    }
    const pub = pick(profile);
    await linkLeadIfAgencyWaiting(db, pub);
    const token = await newSession(db, profile.id, request);
    return { token, ...(await meData(db, pub)) };
  },

  async login({ body, env, request }) {
    const handle = normHandle(body.handle);
    const pin = checkPin(body.pin);
    const db = supabase(env, { service: true });
    const [p] = await db.select('rs_profiles', `handle=${eq(handle)}&select=*`);
    if (!p) fail(404, 'NO_PROFILE', `No Ringside profile for @${handle} yet.`);
    if (p.locked_until && Date.parse(p.locked_until) > Date.now()) {
      fail(429, 'LOCKED', `Too many wrong PINs. Try again after ${new Date(p.locked_until).toISOString().slice(11, 16)} UTC.`);
    }
    const { hash } = await hashPin(pin, p.pin_salt);
    if (!timingSafeEqual(hash, p.pin_hash)) {
      const fails = (p.failed_pin_attempts || 0) + 1;
      const patch = { failed_pin_attempts: fails };
      if (fails >= MAX_PIN_FAILS) {
        patch.failed_pin_attempts = 0;
        patch.locked_until = new Date(Date.now() + PIN_LOCK_MINUTES * 60_000).toISOString();
      }
      await db.update('rs_profiles', `id=${eq(p.id)}`, patch);
      fail(401, 'WRONG_PIN', fails >= MAX_PIN_FAILS
        ? `Wrong PIN. Locked for ${PIN_LOCK_MINUTES} minutes.`
        : `Wrong PIN. ${MAX_PIN_FAILS - fails} tries left.`);
    }
    if (p.failed_pin_attempts || p.locked_until) {
      await db.update('rs_profiles', `id=${eq(p.id)}`, { failed_pin_attempts: 0, locked_until: null });
    }
    const pub = pick(p);
    await linkLeadIfAgencyWaiting(db, pub);
    const token = await newSession(db, p.id, request);
    return { token, ...(await meData(db, pub)) };
  },

  async me({ env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    return meData(db, profile);
  },

  async logout({ env, request }) {
    const { db, tokenHash } = await sessionProfile(env, request);
    await db.remove('rs_sessions', `token_hash=${eq(tokenHash)}`);
    return {};
  },

  async update_profile({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const patch = {};
    if (body.league !== undefined) {
      const league = String(body.league).toUpperCase();
      if (!LEAGUES.includes(league)) fail(400, 'BAD_LEAGUE', 'Pick A, B, C or D.');
      patch.league = league;
    }
    if (body.refresh_name) patch.display_name = await lookupDisplayName(request, profile.handle);
    if (!Object.keys(patch).length) return meData(db, profile);
    const [p] = await db.update('rs_profiles', `id=${eq(profile.id)}`, patch);
    return meData(db, pick(p));
  },

  // ------------------------------------------------------------ challenges
  async post_challenge({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const start = Date.parse(body.start_at);
    if (!Number.isFinite(start)) fail(400, 'BAD_TIME', 'Pick a date and time.');
    if (start < Date.now() - 5 * 60_000) fail(400, 'PAST_TIME', 'That time is in the past.');
    if (start > Date.now() + 60 * 86400_000) fail(400, 'FAR_TIME', 'Pick a time within the next 60 days.');
    const format = String(body.format || '');
    if (!FORMATS.includes(format)) fail(400, 'BAD_FORMAT', 'Pick 1v1, 2v2 or Best of 3.');
    const scope = String(body.scope || 'public');
    if (!SCOPES.includes(scope)) fail(400, 'BAD_SCOPE', 'Pick who can accept.');
    const timezone = cleanText(body.timezone, 64) || 'UTC';
    const partner = optHandle(body.partner_handle);
    if (format === '2v2' && !partner) fail(400, 'PARTNER_REQUIRED', "2v2 needs your partner's @handle.");

    const agency = await profileAgency(db, profile.id);
    if (scope !== 'public' && !agency) {
      fail(403, 'NEEDS_AGENCY', 'Agency-only challenges need you to be on a verified agency roster.');
    }
    const openCount = await db.select('rs_matches',
      `side_a_profile_id=${eq(profile.id)}&status=eq.open&select=id`);
    if (openCount.length >= MAX_OPEN_PER_CREATOR) {
      fail(429, 'TOO_MANY_OPEN', `You already have ${MAX_OPEN_PER_CREATOR} open challenges.`);
    }

    const [m] = await db.insert('rs_matches', {
      status: 'open',
      start_at: new Date(start).toISOString(),
      timezone,
      format,
      gloves: body.gloves !== false && body.gloves !== 'false',
      scope,
      league: profile.league,
      notes: cleanText(body.notes, 280),
      side_a_profile_id: profile.id,
      side_a_handle: profile.handle,
      side_a_league: profile.league,
      side_a_agency_id: agency ? agency.id : null,
      side_a_partner_handle: format === '2v2' ? partner : null,
    });
    return { match: m };
  },

  async accept({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const id = String(body.match_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) fail(400, 'BAD_ID', 'Bad match id.');
    // Fast, friendly pre-check; the SQL function re-checks atomically.
    const [m] = await db.select('rs_matches', `id=${eq(id)}&select=league,status`);
    if (!m) fail(404, 'MATCH_NOT_FOUND', 'That challenge no longer exists.');
    if (!leaguesCompatible(m.league, profile.league)) {
      fail(403, 'LEAGUE_LOCKED', 'Your league is not eligible for this challenge.');
    }
    try {
      const match = await db.rpc('rs_accept_match', {
        p_match_id: id, p_profile_id: profile.id, p_partner_handle: optHandle(body.partner_handle),
      });
      return { match };
    } catch (err) {
      throw mapAcceptError(err);
    }
  },

  async cancel({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const id = String(body.match_id || '');
    const rows = await db.update('rs_matches',
      `id=${eq(id)}&side_a_profile_id=${eq(profile.id)}&status=eq.open`, { status: 'cancelled' });
    if (!rows.length) fail(409, 'CANNOT_CANCEL', 'Only your own open (not yet accepted) challenges can be cancelled.');
    return {};
  },

  // ------------------------------------------------------------ agencies
  async apply_agency({ body, env }) {
    const name = cleanText(body.name, 60);
    if (name.length < 2) fail(400, 'BAD_NAME', 'Enter the agency name.');
    const tag = cleanText(body.tag, 6).toUpperCase();
    if (!/^[A-Z0-9]{2,6}$/.test(tag)) fail(400, 'BAD_TAG', 'Short tag must be 2 to 6 letters or numbers.');
    const lead = normHandle(body.lead_handle);
    const db = supabase(env, { service: true });

    const pending = await db.select('rs_agencies', `lead_handle=${eq(lead)}&status=eq.pending&select=id`);
    if (pending.length >= 2) fail(429, 'TOO_MANY', 'There is already a pending application for that lead.');
    const clash = await db.select('rs_agencies', `tag=${eq(tag)}&status=in.(pending,approved)&select=id`);
    if (clash.length) fail(409, 'TAG_TAKEN', `The tag ${tag} is already taken.`);

    await db.insert('rs_agencies', {
      name, tag, lead_handle: lead,
      contact_link: cleanUrl(body.contact_link),
      notes: cleanText(body.notes, 1000),
      status: 'pending',
    }, { returning: false });
    return { message: 'Application received. An admin will review it soon.' };
  },

  async join_agency({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const code = cleanText(body.code, 16).toUpperCase();
    const [a] = await db.select('rs_agencies', `join_code=${eq(code)}&status=eq.approved&select=id,name,tag`);
    if (!a) fail(404, 'BAD_CODE', 'That join code is not valid.');
    const current = await profileAgency(db, profile.id);
    if (current) fail(409, 'IN_AGENCY', `You're already on the ${current.tag} roster. Leave it first.`);
    await db.insert('rs_agency_members', {
      agency_id: a.id, profile_id: profile.id, role: 'member', status: 'pending',
    }, { returning: false, upsert: true, onConflict: 'agency_id,profile_id' });
    return { agency: a, ...(await meData(db, profile)) };
  },

  async review_member({ body, env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const agency = await profileAgency(db, profile.id);
    if (!agency || agency.role !== 'lead') fail(403, 'NOT_LEAD', 'Only the agency lead can manage the roster.');
    const target = String(body.profile_id || '');
    if (target === profile.id) fail(400, 'SELF', "You can't change your own lead membership here.");
    if (body.decision === 'approve') {
      const other = await db.select('rs_agency_members', `profile_id=${eq(target)}&status=eq.approved&select=agency_id`);
      if (other.length) fail(409, 'IN_AGENCY', 'That creator is already on another roster.');
      const rows = await db.update('rs_agency_members',
        `agency_id=${eq(agency.id)}&profile_id=${eq(target)}`, { status: 'approved', approved_at: new Date().toISOString() });
      if (!rows.length) fail(404, 'NOT_FOUND', 'Request not found.');
    } else {
      await db.remove('rs_agency_members', `agency_id=${eq(agency.id)}&profile_id=${eq(target)}&role=eq.member`);
    }
    return meData(db, profile);
  },

  async regenerate_code({ env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    const agency = await profileAgency(db, profile.id);
    if (!agency || agency.role !== 'lead') fail(403, 'NOT_LEAD', 'Only the agency lead can do that.');
    await db.update('rs_agencies', `id=${eq(agency.id)}`, { join_code: randomCode(8) });
    return meData(db, profile);
  },

  async leave_agency({ env, request }) {
    const { profile, db } = await sessionProfile(env, request);
    await db.remove('rs_agency_members', `profile_id=${eq(profile.id)}&role=eq.member`);
    return meData(db, profile);
  },
};

function pick(p) {
  return {
    id: p.id, handle: p.handle, display_name: p.display_name, avatar_url: p.avatar_url,
    league: p.league, created_at: p.created_at,
  };
}
