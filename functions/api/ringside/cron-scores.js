// POST /api/ringside/cron-scores      Authorization: Bearer <CRON_SECRET>
//
// The automated score keeper. Nobody needs the page open.
//
//   { action: "tick" }        Run every minute (Supabase pg_cron) or every 5 (GitHub cron).
//                             - expires stale open challenges
//                             - moves locked matches to "live" at start time
//                             - best-effort "is this creator live?" checks
//                             - flags no-shows 15 min after start
//                             - finalises battles whose end event was missed
//                             - starts the GitHub Actions watcher when a battle is due
//   { action: "targets" }     Watcher asks which matches/handles to listen to.
//   { action: "report", ... } Watcher posts live presence and PK battle scores.
//   { action: "heartbeat" | "release", holder }   Watcher lease.
//
// Why two parts: Pages Functions are short-lived and can't hold TikTok's
// LIVE websocket open for a whole battle. The websocket listener runs in
// GitHub Actions (scripts/ringside-watcher) and reports here.

import {
  json, fail, errorResponse, readJson, requireEnv, timingSafeEqual, supabase, eq,
} from './_lib.js';

const NO_SHOW_MINUTES = 15;
const OPEN_EXPIRE_MINUTES = 30;
const WATCH_BEFORE_MINUTES = 5;
const WATCH_AFTER_MINUTES = 120;
const STALE_ROUND_MINUTES = 12;     // battle with no update for this long is finalised from its last snapshot
const GIVE_UP_MINUTES = 180;        // live match with no result after this -> disputed (admin review)
const LIVE_CHECK_EVERY_MS = 2 * 60_000;
const MAX_LIVE_CHECKS_PER_TICK = 12;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function onRequestPost({ request, env, waitUntil }) {
  try {
    requireEnv(env, 'CRON_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
    const auth = request.headers.get('authorization') || '';
    if (!timingSafeEqual(auth, `Bearer ${env.CRON_SECRET}`)) fail(401, 'UNAUTHORIZED', 'Bad cron secret.');
    const body = await readJson(request);
    const db = supabase(env, { service: true });
    const action = body.action || 'tick';
    if (action === 'tick') return json({ ok: true, ...(await tick(db, env, waitUntil)) });
    if (action === 'targets') return json({ ok: true, targets: await targets(db) });
    if (action === 'report') return json({ ok: true, ...(await report(db, body)) });
    if (action === 'heartbeat') return json({ ok: true, ...(await lease(db, body.holder, 3)) });
    if (action === 'release') return json({ ok: true, ...(await releaseLease(db, body.holder)) });
    fail(400, 'BAD_ACTION', 'Unknown action.');
  } catch (err) {
    return errorResponse(err);
  }
}

const iso = (ms) => new Date(ms).toISOString();
const enc = encodeURIComponent;

// ===================================================================== tick
async function tick(db, env) {
  const now = Date.now();
  const log = [];

  // 1. Open challenges nobody accepted -> expired
  const expired = await db.update('rs_matches',
    `status=eq.open&start_at=lt.${enc(iso(now - OPEN_EXPIRE_MINUTES * 60_000))}`, { status: 'expired' });
  if (expired.length) log.push(`expired ${expired.length} open challenge(s)`);

  // 2. Locked matches whose start time arrived -> live
  const started = await db.update('rs_matches',
    `status=eq.locked&start_at=lte.${enc(iso(now))}`, { status: 'live', tracking_note: 'Waiting for both creators to go LIVE.' });
  if (started.length) log.push(`${started.length} match(es) now live`);

  // 3. Work through live matches
  const live = await db.select('rs_matches',
    `status=eq.live&select=*&order=start_at.asc&limit=100`);
  let checks = 0;
  for (const m of live) {
    const start = Date.parse(m.start_at);
    const mins = (now - start) / 60_000;

    // 3a. Best-effort live checks until both are seen or the no-show window closes.
    const needA = !m.a_seen_live_at, needB = !m.b_seen_live_at && m.side_b_handle;
    const lastCheck = m.last_live_check_at ? Date.parse(m.last_live_check_at) : 0;
    if ((needA || needB) && mins <= NO_SHOW_MINUTES + 1 && now - lastCheck >= LIVE_CHECK_EVERY_MS
        && checks < MAX_LIVE_CHECKS_PER_TICK) {
      const patch = { last_live_check_at: iso(now) };
      if (needA) {
        checks++;
        const s = await isLive(m.side_a_handle);
        if (s === true) patch.a_seen_live_at = iso(now);
        if (s === false) patch.a_offline_checks = (m.a_offline_checks || 0) + 1;
      }
      if (needB) {
        checks++;
        const s = await isLive(m.side_b_handle);
        if (s === true) patch.b_seen_live_at = iso(now);
        if (s === false) patch.b_offline_checks = (m.b_offline_checks || 0) + 1;
      }
      await db.update('rs_matches', `id=${eq(m.id)}`, patch);
      Object.assign(m, patch);
    }

    // 3b. No-show: 15 minutes after start, a side never seen live.
    if (mins >= NO_SHOW_MINUTES && (!m.a_seen_live_at || !m.b_seen_live_at)) {
      const rounds = await db.select('rs_match_rounds', `match_id=${eq(m.id)}&select=battle_id&limit=1`);
      if (!rounds.length) {
        const aMissing = !m.a_seen_live_at, bMissing = !m.b_seen_live_at;
        // Only flag a side we positively confirmed offline; if TikTok blocked
        // every check we can't tell, so hand it to the admin instead.
        const aConfirmed = aMissing && m.a_offline_checks > 0;
        const bConfirmed = bMissing && m.b_offline_checks > 0;
        if ((aMissing && !aConfirmed) || (bMissing && !bConfirmed)) {
          if (mins >= NO_SHOW_MINUTES + 5) {
            await db.update('rs_matches', `id=${eq(m.id)}`, {
              status: 'disputed',
              tracking_note: 'Could not verify LIVE status from TikTok. Admin review needed.',
            });
            log.push(`match ${m.id} -> disputed (unverifiable presence)`);
          }
        } else {
          await db.update('rs_matches', `id=${eq(m.id)}`, {
            status: 'no_show',
            no_show_a: aConfirmed,
            no_show_b: bConfirmed,
            winner_side: aConfirmed && !bConfirmed ? 'b' : bConfirmed && !aConfirmed ? 'a' : null,
            result_source: 'auto',
            completed_at: iso(now),
            tracking_note: `No-show: ${[aConfirmed && '@' + m.side_a_handle, bConfirmed && '@' + m.side_b_handle].filter(Boolean).join(' and ')} not LIVE within ${NO_SHOW_MINUTES} min.`,
          });
          log.push(`match ${m.id} -> no_show`);
          continue;
        }
      }
    }

    // 3c. Finalise battles whose end event the watcher missed.
    const openRounds = await db.select('rs_match_rounds',
      `match_id=${eq(m.id)}&ended=is.false&updated_at=lt.${enc(iso(now - STALE_ROUND_MINUTES * 60_000))}&select=*`);
    for (const r of openRounds) {
      await db.update('rs_match_rounds', `match_id=${eq(m.id)}&battle_id=${eq(r.battle_id)}`, {
        ended: true, winner_side: winnerOf(r.score_a, r.score_b),
      });
      await recompute(db, m.id, 'snapshot');
      log.push(`match ${m.id} round ${r.round_no} finalised from snapshot`);
    }

    // 3d. Give up after 3 hours.
    if (mins >= GIVE_UP_MINUTES) {
      await db.update('rs_matches', `id=${eq(m.id)}&status=eq.live`, {
        status: 'disputed', tracking_note: 'No final result detected within 3 hours. Admin review needed.',
      });
    }
  }

  // 4. Start the GitHub watcher if a battle is due and none is running.
  const due = await targets(db);
  let dispatched = false;
  if (due.length) dispatched = await maybeDispatchWatcher(db, env);

  return { log, due: due.length, dispatched, targets: due };
}

// ================================================================== targets
async function targets(db) {
  const now = Date.now();
  const rows = await db.select('rs_matches',
    `status=in.(locked,live)` +
    `&start_at=lte.${enc(iso(now + WATCH_BEFORE_MINUTES * 60_000))}` +
    `&start_at=gte.${enc(iso(now - WATCH_AFTER_MINUTES * 60_000))}` +
    `&select=id,format,start_at,status,side_a_handle,side_b_handle,side_a_partner_handle,side_b_partner_handle&order=start_at.asc&limit=20`);
  return rows.filter((m) => m.side_b_handle).map((m) => ({
    match_id: m.id,
    format: m.format,
    start_at: m.start_at,
    a: m.side_a_handle,
    b: m.side_b_handle,
    a_partner: m.side_a_partner_handle,
    b_partner: m.side_b_partner_handle,
  }));
}

// =================================================================== report
// body: {
//   match_id,
//   presence: { a: true|false|null, b: true|false|null },
//   battle:   { battle_id, score_a, score_b, ended, mvp: { name, score, side } } | null,
//   note
// }
async function report(db, body) {
  const matchId = String(body.match_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(matchId)) fail(400, 'BAD_ID', 'Bad match id.');
  const [m] = await db.select('rs_matches', `id=${eq(matchId)}&select=*`);
  if (!m) fail(404, 'NOT_FOUND', 'Match not found.');
  if (!['locked', 'live'].includes(m.status)) return { ignored: `match is ${m.status}` };

  const now = iso(Date.now());
  const patch = { last_tracked_at: now };
  if (m.status === 'locked' && Date.parse(m.start_at) <= Date.now() + 60_000) patch.status = 'live';
  const p = body.presence || {};
  if (p.a === true && !m.a_seen_live_at) patch.a_seen_live_at = now;
  if (p.b === true && !m.b_seen_live_at) patch.b_seen_live_at = now;
  if (p.a === false && Date.parse(m.start_at) <= Date.now()) patch.a_offline_checks = (m.a_offline_checks || 0) + 1;
  if (p.b === false && Date.parse(m.start_at) <= Date.now()) patch.b_offline_checks = (m.b_offline_checks || 0) + 1;
  if (body.note) patch.tracking_note = String(body.note).slice(0, 300);
  await db.update('rs_matches', `id=${eq(matchId)}`, patch);

  const b = body.battle;
  if (b && b.battle_id) {
    const battleId = String(b.battle_id).slice(0, 40);
    const existing = await db.select('rs_match_rounds', `match_id=${eq(matchId)}&select=battle_id,round_no,ended`);
    const mine = existing.find((r) => r.battle_id === battleId);
    if (mine && mine.ended) return { ignored: 'round already final' };
    // A battle only counts once both creators were seen in it.
    const sa = Math.max(0, Math.round(Number(b.score_a) || 0));
    const sb = Math.max(0, Math.round(Number(b.score_b) || 0));
    const mvp = b.mvp && b.mvp.name ? {
      mvp_name: String(b.mvp.name).slice(0, 60),
      mvp_score: Math.max(0, Math.round(Number(b.mvp.score) || 0)),
      mvp_side: b.mvp.side === 'b' ? 'b' : 'a',
    } : {};
    const row = {
      match_id: matchId,
      battle_id: battleId,
      round_no: mine ? mine.round_no : existing.length + 1,
      score_a: sa,
      score_b: sb,
      ended: !!b.ended,
      winner_side: b.ended ? winnerOf(sa, sb) : null,
      ...mvp,
    };
    if (!mine && m.format !== 'bo3' && existing.some((r) => r.ended)) {
      return { ignored: 'single battle already decided' };
    }
    if (!mine && existing.length >= 3) return { ignored: 'already 3 rounds' };
    await db.insert('rs_match_rounds', row, { returning: false, upsert: true, onConflict: 'match_id,battle_id' });
    // Both creators are on screen in a PK, so a battle proves presence.
    await db.update('rs_matches', `id=${eq(matchId)}`, {
      status: 'live',
      a_seen_live_at: m.a_seen_live_at || patch.a_seen_live_at || now,
      b_seen_live_at: m.b_seen_live_at || patch.b_seen_live_at || now,
      tracking_note: b.ended ? 'Battle ended.' : 'Battle in progress.',
    });
    const result = await recompute(db, matchId, 'auto');
    return { recorded: true, ...result };
  }
  return { recorded: false };
}

function winnerOf(a, b) {
  return a > b ? 'a' : b > a ? 'b' : 'draw';
}

// Recalculate match totals/result from its rounds.
async function recompute(db, matchId, source) {
  const [m] = await db.select('rs_matches', `id=${eq(matchId)}&select=*`);
  const rounds = await db.select('rs_match_rounds', `match_id=${eq(matchId)}&select=*&order=round_no.asc`);
  const ended = rounds.filter((r) => r.ended);
  const current = rounds.find((r) => !r.ended);
  const patch = {};

  let best = null;
  for (const r of rounds) if (r.mvp_name && (!best || (r.mvp_score || 0) > (best.mvp_score || 0))) best = r;
  if (best) Object.assign(patch, { mvp_name: best.mvp_name, mvp_score: best.mvp_score, mvp_side: best.mvp_side });

  if (m.format === 'bo3') {
    const wa = ended.filter((r) => r.winner_side === 'a').length;
    const wb = ended.filter((r) => r.winner_side === 'b').length;
    patch.rounds_a = wa;
    patch.rounds_b = wb;
    patch.score_a = rounds.reduce((s, r) => s + Number(r.score_a), 0);
    patch.score_b = rounds.reduce((s, r) => s + Number(r.score_b), 0);
    if (wa >= 2 || wb >= 2 || (ended.length >= 3 && !current)) {
      Object.assign(patch, {
        status: 'completed', winner_side: wa > wb ? 'a' : wb > wa ? 'b' : 'draw',
        result_source: source, completed_at: new Date().toISOString(),
      });
    }
  } else {
    const decided = ended[0];
    const r = decided || current;
    if (r) { patch.score_a = Number(r.score_a); patch.score_b = Number(r.score_b); }
    if (decided) {
      Object.assign(patch, {
        status: 'completed', winner_side: decided.winner_side,
        rounds_a: decided.winner_side === 'a' ? 1 : 0, rounds_b: decided.winner_side === 'b' ? 1 : 0,
        result_source: source, completed_at: new Date().toISOString(),
      });
    }
  }
  if (patch.status === 'completed') patch.tracking_note = source === 'snapshot'
    ? 'Final from last live snapshot (end event missed).'
    : 'Final result captured automatically.';
  await db.update('rs_matches', `id=${eq(matchId)}&status=in.(locked,live)`, patch);
  return { status: patch.status || m.status, score_a: patch.score_a, score_b: patch.score_b };
}

// =================================================================== lease
async function lease(db, holder, minutes) {
  const h = String(holder || '').slice(0, 80);
  if (!h) fail(400, 'NO_HOLDER', 'holder required');
  const [row] = await db.select('rs_watcher_lease', 'id=eq.1&select=*');
  const now = Date.now();
  if (row && row.holder && row.holder !== h && row.holder !== 'dispatch' && Date.parse(row.expires_at) > now) {
    return { granted: false, holder: row.holder, expires_at: row.expires_at };
  }
  const expires = iso(now + minutes * 60_000);
  await db.update('rs_watcher_lease', 'id=eq.1', { holder: h, expires_at: expires });
  return { granted: true, expires_at: expires };
}

async function releaseLease(db, holder) {
  await db.update('rs_watcher_lease', `id=eq.1&holder=${eq(String(holder || ''))}`, {
    holder: null, expires_at: iso(0),
  });
  return {};
}

async function maybeDispatchWatcher(db, env) {
  if (!env.GH_DISPATCH_TOKEN || !env.GH_REPO) return false;
  const [row] = await db.select('rs_watcher_lease', 'id=eq.1&select=*');
  if (row && Date.parse(row.expires_at) > Date.now()) return false; // one already running or queued
  // Claim first so parallel ticks don't double-dispatch. A queued job gets 6 min to start.
  const claimed = await db.update('rs_watcher_lease',
    `id=eq.1&expires_at=lt.${enc(iso(Date.now()))}`,
    { holder: 'dispatch', expires_at: iso(Date.now() + 6 * 60_000), dispatched_at: iso(Date.now()) });
  if (!claimed.length) return false;
  const res = await fetch(
    `https://api.github.com/repos/${env.GH_REPO}/actions/workflows/${env.GH_WORKFLOW || 'ringside-scores.yml'}/dispatches`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'ringside-cron',
      },
      body: JSON.stringify({ ref: env.GH_REF || 'main' }),
    },
  );
  if (!res.ok) {
    console.error('watcher dispatch failed', res.status, await res.text());
    await db.update('rs_watcher_lease', 'id=eq.1&holder=eq.dispatch', { holder: null, expires_at: iso(0) });
    return false;
  }
  return true;
}

// ============================================================ live check
// Returns true (live), false (confirmed not live) or null (couldn't tell,
// e.g. TikTok served a captcha to Cloudflare's IP).
async function isLive(handle) {
  try {
    const res = await fetch(`https://www.tiktok.com/@${encodeURIComponent(handle)}/live`, {
      headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<script id="SIGI_STATE" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) return null;
    const state = JSON.parse(m[1]);
    const status = state?.LiveRoom?.liveRoomUserInfo?.liveRoom?.status
      ?? state?.LiveRoom?.liveRoomUserInfo?.user?.status;
    if (status === undefined || status === null) return null;
    return Number(status) !== 4; // 2 = live, 4 = ended/offline
  } catch {
    return null;
  }
}
