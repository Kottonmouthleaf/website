// Ringside LIVE watcher (runs in GitHub Actions, not in the browser).
//
// 1. Asks https://4leafsoftware.com/api/ringside/cron-scores which matches are due.
// 2. Connects to each match's TikTok LIVE room with tiktok-live-connector
//    (unofficial, reverse-engineered; signing goes through Euler Stream).
// 3. Reads linkMicBattle / linkMicArmies events, maps the two anchors to
//    side A / side B by @handle, and reports live scores, the end of each
//    battle and the top gifter (MVP) back to /api/ringside/cron-scores.
// 4. Exits when nothing is due for a few minutes or the time budget runs out.
//
// Env: RINGSIDE_BASE_URL, CRON_SECRET, optional EULER_API_KEY, WATCH_MINUTES.

import { TikTokLiveConnection, WebcastEvent, ControlEvent, SignConfig } from 'tiktok-live-connector';

const BASE = (process.env.RINGSIDE_BASE_URL || 'https://4leafsoftware.com').replace(/\/+$/, '');
const SECRET = process.env.CRON_SECRET;
const WATCH_MINUTES = Number(process.env.WATCH_MINUTES || 25);
const IDLE_EXIT_MINUTES = Number(process.env.IDLE_EXIT_MINUTES || 4);
const HOLDER = `gha-${process.env.GITHUB_RUN_ID || 'local'}-${process.env.GITHUB_RUN_ATTEMPT || '1'}`;
const REPORT_EVERY_MS = 10_000;
const PRESENCE_EVERY_MS = 60_000;

if (process.env.EULER_API_KEY) SignConfig.apiKey = process.env.EULER_API_KEY;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(action, payload = {}) {
  const res = await fetch(`${BASE}/api/ringside/cron-scores`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${SECRET}` },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(`${action} failed: ${res.status} ${data.message || ''}`);
  return data;
}

// ---------------------------------------------------------------- helpers
// Protobuf maps come through either as plain objects or as [{key, value}] arrays.
function entries(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.map((e) => [String(e.key), e.value]).filter(([, v]) => v);
  return Object.entries(x);
}
const num = (v) => Number(v || 0) || 0;
const norm = (h) => String(h || '').replace(/^@/, '').toLowerCase();

function isEndAction(action) {
  // LinkMicBattleBattleAction: FINISH = 5, CUT_SHORT = 6
  return action === 5 || action === 6 || action === 'FINISH' || String(action).includes('CUT_SHORT');
}
function isEndTrigger(reason) {
  // LinkMicArmiesTriggerReason: BATTLE_END = 2
  return reason === 2 || reason === 'BATTLE_END';
}

// ---------------------------------------------------------------- per-match state
export class MatchWatch {
  constructor(t) {
    this.t = t;
    this.sideOf = new Map(); // tiktok userId -> 'a' | 'b'
    this.battles = new Map(); // battleId -> { scores: Map(userId->score), gifters: Map, ended, verified, dirty }
    this.conn = null;
    this.connectedHandle = null;
    this.lastPresence = 0;
    this.lastReport = 0;
    this.closed = false;
  }

  handlesFor(side) {
    const t = this.t;
    return side === 'a' ? [t.a, t.a_partner].filter(Boolean).map(norm) : [t.b, t.b_partner].filter(Boolean).map(norm);
  }

  sideForHandle(h) {
    const n = norm(h);
    if (this.handlesFor('a').includes(n)) return 'a';
    if (this.handlesFor('b').includes(n)) return 'b';
    return null;
  }

  battle(id) {
    const key = String(id || 'unknown');
    if (!this.battles.has(key)) {
      this.battles.set(key, { scores: new Map(), gifters: new Map(), ended: false, verified: false, dirty: true });
    }
    return this.battles.get(key);
  }

  // Learn who is who from linkMicBattle's anchor list.
  learnAnchors(msg) {
    const list = msg.anchorsInfo || msg.anchorInfo;
    for (const [uid, info] of entries(list)) {
      const user = info?.user || info;
      const side = this.sideForHandle(user?.displayId || user?.uniqueId);
      if (side) this.sideOf.set(String(user?.userId || uid), side);
    }
  }

  verify(b) {
    const sides = new Set([...b.scores.keys()].map((uid) => this.sideOf.get(uid)).filter(Boolean));
    // Count the battle only when both sides of this match are in it, so a PK
    // against some other creator never gets recorded as this match.
    b.verified = sides.has('a') && sides.has('b');
  }

  onBattle(msg) {
    this.learnAnchors(msg);
    const b = this.battle(msg.battleId);
    for (const [uid, res] of entries(msg.battleResult)) {
      if (res) b.scores.set(String(res.userId || uid), num(res.score));
    }
    for (const [uid, armies] of entries(msg.armies)) this.applyArmies(b, uid, armies);
    if (isEndAction(msg.action)) b.ended = true;
    this.verify(b);
    b.dirty = true;
    log(`[${this.t.match_id.slice(0, 8)}] battle ${msg.battleId} action=${msg.action} verified=${b.verified}`);
  }

  onArmies(msg) {
    const b = this.battle(msg.battleId);
    for (const [uid, armies] of entries(msg.armies || msg.battleItems)) this.applyArmies(b, uid, armies);
    if (isEndTrigger(msg.triggerReason ?? msg.battleStatus)) b.ended = true;
    this.verify(b);
    b.dirty = true;
  }

  applyArmies(b, uid, armies) {
    if (!armies) return;
    const anchor = String(armies.anchorIdStr || uid);
    if (armies.hostscore !== undefined) b.scores.set(anchor, num(armies.hostscore));
    for (const g of armies.userArmies || []) {
      const name = g.nickname || g.userIdStr || g.userId;
      const prev = b.gifters.get(name);
      const score = num(g.score);
      if (!prev || score > prev.score) b.gifters.set(name, { score, anchor });
    }
  }

  summary(b) {
    let a = 0, bb = 0;
    for (const [uid, s] of b.scores) {
      const side = this.sideOf.get(uid);
      if (side === 'a') a += s;
      if (side === 'b') bb += s;
    }
    let mvp = null;
    for (const [name, g] of b.gifters) {
      const side = this.sideOf.get(g.anchor);
      if (side && (!mvp || g.score > mvp.score)) mvp = { name, score: g.score, side };
    }
    return { score_a: a, score_b: bb, mvp };
  }

  async flush(force = false) {
    const now = Date.now();
    for (const [id, b] of this.battles) {
      if (!b.verified || !b.dirty) continue;
      if (!force && !b.ended && now - this.lastReport < REPORT_EVERY_MS) continue;
      const s = this.summary(b);
      try {
        const r = await api('report', {
          match_id: this.t.match_id,
          battle: { battle_id: id, ...s, ended: b.ended },
        });
        b.dirty = false;
        this.lastReport = now;
        log(`[${this.t.match_id.slice(0, 8)}] report ${s.score_a}-${s.score_b} ended=${b.ended} -> ${r.status || r.ignored || ''}`);
        if (r.status === 'completed') this.closed = true;
      } catch (e) {
        log('report error', e.message);
      }
    }
  }

  async presence() {
    if (Date.now() - this.lastPresence < PRESENCE_EVERY_MS) return;
    this.lastPresence = Date.now();
    const out = {};
    for (const side of ['a', 'b']) {
      const h = this.handlesFor(side)[0];
      if (this.connectedHandle === h) { out[side] = true; continue; }
      try {
        const probe = new TikTokLiveConnection(h, { fetchRoomInfoOnConnect: false });
        out[side] = await probe.fetchIsLive();
      } catch {
        out[side] = null; // couldn't tell
      }
    }
    try {
      await api('report', { match_id: this.t.match_id, presence: out });
    } catch (e) {
      log('presence error', e.message);
    }
    return out;
  }

  async ensureConnected() {
    if (this.conn || this.closed) return;
    // Both creators share one PK screen, so one room is enough. Try A, then B.
    for (const h of [...this.handlesFor('a'), ...this.handlesFor('b')]) {
      const conn = new TikTokLiveConnection(h, { processInitialData: true, fetchRoomInfoOnConnect: true });
      try {
        const state = await conn.connect();
        this.conn = conn;
        this.connectedHandle = h;
        const ownerId = String(state?.roomInfo?.owner?.id_str || state?.roomInfo?.owner_user_id || '');
        if (ownerId) this.sideOf.set(ownerId, this.sideForHandle(h));
        conn.on(WebcastEvent.LINK_MIC_BATTLE, (m) => this.onBattle(m));
        conn.on(WebcastEvent.LINK_MIC_ARMIES, (m) => this.onArmies(m));
        conn.on(WebcastEvent.STREAM_END, () => { log(`@${h} stream ended`); this.drop(); });
        conn.on(ControlEvent.DISCONNECTED, () => this.drop());
        log(`[${this.t.match_id.slice(0, 8)}] connected to @${h} room ${state?.roomId}`);
        return;
      } catch (e) {
        log(`[${this.t.match_id.slice(0, 8)}] @${h} not connectable: ${e?.constructor?.name || ''} ${e.message?.slice(0, 120)}`);
        try { await conn.disconnect(); } catch { /* ignore */ }
      }
    }
  }

  drop() {
    const c = this.conn;
    this.conn = null;
    this.connectedHandle = null;
    if (c) c.disconnect().catch(() => {});
  }

  async close() {
    await this.flush(true);
    this.drop();
  }
}

// ---------------------------------------------------------------- main loop
async function main() {
  const lease = await api('heartbeat', { holder: HOLDER });
  if (!lease.granted) {
    log(`another watcher holds the lease (${lease.holder}); exiting`);
    return;
  }
  const deadline = Date.now() + WATCH_MINUTES * 60_000;
  const watches = new Map();
  let idleSince = null;

  while (Date.now() < deadline) {
    try {
      await api('heartbeat', { holder: HOLDER });
      const { targets } = await api('targets');
      const ids = new Set(targets.map((t) => t.match_id));

      for (const t of targets) if (!watches.has(t.match_id)) watches.set(t.match_id, new MatchWatch(t));
      for (const [id, w] of watches) {
        if (!ids.has(id) || w.closed) { await w.close(); watches.delete(id); }
      }

      if (!watches.size) {
        idleSince = idleSince || Date.now();
        if (Date.now() - idleSince > IDLE_EXIT_MINUTES * 60_000) { log('nothing due; exiting'); break; }
      } else {
        idleSince = null;
      }

      for (const w of watches.values()) {
        const started = Date.parse(w.t.start_at) <= Date.now() + 2 * 60_000;
        if (!started) continue;
        await w.presence();
        await w.ensureConnected();
        await w.flush();
      }
    } catch (e) {
      log('loop error', e.message);
    }
    await sleep(5_000);
  }

  for (const w of watches.values()) await w.close();
  await api('release', { holder: HOLDER }).catch(() => {});
  log('watcher done');
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  if (!SECRET) {
    console.error('CRON_SECRET is not set');
    process.exit(1);
  }
  main().then(() => process.exit(0)).catch(async (e) => {
    console.error(e);
    await api('release', { holder: HOLDER }).catch(() => {});
    process.exit(1);
  });
}
