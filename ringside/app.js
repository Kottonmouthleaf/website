// Ringside frontend (vanilla JS, no build step)
import { saveFlyers } from './flyer.js';

const API = '/api/ringside';
const SESSION_KEY = 'ringside.session.v1';
const SITE = 'https://4leafsoftware.com/ringside';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const avatar = (h) => `/api/ringside/avatar?handle=${encodeURIComponent(h)}`;
const fmtNum = (n) => Number(n || 0).toLocaleString();

const FORMAT_LABEL = { '1v1': '1v1', '2v2': '2v2', bo3: 'Best of 3' };
const SCOPE_LABEL = { public: 'Public / Anyone', inter_agency: 'Inter-Agency Only', my_agency: 'My Agency Only' };

const state = {
  session: loadSession(),   // { token, handle }
  me: null,                 // { profile, agency, lead, pending_join, my_matches }
  board: { open: [], card: [], recent: [] },
  tab: 'challenges',
  leagueFilter: 'mine',
  lb: 'solo',
  lbData: null,
  focusMatch: new URLSearchParams(location.search).get('match'),
  joinCode: new URLSearchParams(location.search).get('join'),
};

// ------------------------------------------------------------------ utils
function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
function saveSession(s) {
  state.session = s;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}

async function api(action, payload = {}, { auth = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth && state.session?.token) headers.authorization = `Bearer ${state.session.token}`;
  const res = await fetch(API, { method: 'POST', headers, body: JSON.stringify({ action, ...payload }) });
  const data = await res.json().catch(() => ({ ok: false, message: 'Network error' }));
  if (!data.ok) {
    if (data.error === 'BAD_SESSION' || data.error === 'NO_SESSION') {
      const handle = state.session?.handle;
      saveSession(null); state.me = null; renderMeChip();
      if (handle) openOnboarding({ handle, mode: 'login' });
    }
    const err = new Error(data.message || 'Something went wrong');
    err.code = data.error;
    throw err;
  }
  return data;
}
async function get(view, params = {}) {
  const q = new URLSearchParams({ view, ...params });
  const res = await fetch(`${API}?${q}`);
  const data = await res.json().catch(() => ({ ok: false }));
  if (!data.ok) throw new Error(data.message || 'Could not load');
  return data;
}

function toast(msg, ms = 2600) {
  $('.rs-toast')?.remove();
  const t = document.createElement('div');
  t.className = 'rs-toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function fmtWhen(iso, tz = userTz, opts = {}) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: tz, timeZoneName: 'short', ...opts,
  }).format(new Date(iso));
}
function relTime(iso) {
  const diff = Date.parse(iso) - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86400_000) return rtf.format(Math.round(diff / 3600_000), 'hour');
  return rtf.format(Math.round(diff / 86400_000), 'day');
}
// Wall-clock "YYYY-MM-DDTHH:mm" in timezone tz -> UTC ISO string.
function zonedToUtc(local, tz) {
  const [d, t] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  const off = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  };
  let utc = guess - off(guess);
  utc = guess - off(utc);
  return new Date(utc).toISOString();
}
function timezones() {
  const common = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Phoenix',
    'America/Anchorage', 'Pacific/Honolulu', 'America/Toronto', 'America/Mexico_City', 'America/Sao_Paulo',
    'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Africa/Lagos', 'Asia/Dubai', 'Asia/Kolkata',
    'Asia/Manila', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'UTC'];
  let all = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* old browser */ }
  return [...new Set([userTz, ...common, ...all])];
}

function leaguesCompatible(poster, acceptor) {
  if (poster === 'A' || poster === 'B') return acceptor === poster;
  return (poster === 'C' || poster === 'D') && (acceptor === 'C' || acceptor === 'D');
}
const leagueLockLabel = (l) => (l === 'A' ? 'A-League Only' : l === 'B' ? 'B-League Only' : 'C/D-League Only');

// Is the signed-in creator allowed to accept this open challenge?
function eligibility(m) {
  const me = state.me?.profile;
  if (!me) return { ok: false, label: 'Sign in to accept', signin: true };
  if (m.side_a_profile_id === me.id) return { ok: false, own: true, label: 'Your challenge' };
  if (!leaguesCompatible(m.league, me.league)) return { ok: false, label: leagueLockLabel(m.league) };
  const myAgency = state.me.agency?.id || null;
  if (m.scope === 'my_agency' && (!myAgency || myAgency !== m.side_a_agency_id)) {
    return { ok: false, label: `${m.side_a_agency?.tag || 'Agency'} Members Only` };
  }
  if (m.scope === 'inter_agency' && (!myAgency || myAgency === m.side_a_agency_id)) {
    return { ok: false, label: 'Inter-Agency Only' };
  }
  return { ok: true, label: 'Accept Battle' };
}

// ------------------------------------------------------------------ rendering bits
function badges({ league, agency }) {
  return `${league ? `<span class="rs-badge league-${esc(league)}">${esc(league)}-League</span>` : ''}${
    agency ? `<span class="rs-badge agency" title="${esc(agency.name || '')}">${esc(agency.tag)}</span>` : ''}`;
}
function creatorRow(handle, league, agency, extra = '') {
  return `<div class="rs-creator">
    <img class="rs-avatar" src="${avatar(handle)}" alt="" loading="lazy">
    <div class="who"><span class="handle">@${esc(handle)}</span><div class="sub">${badges({ league, agency })}${extra}</div></div>
  </div>`;
}
function rulesLine(m) {
  return [FORMAT_LABEL[m.format], m.gloves ? 'Gloves Allowed' : 'No Gloves', SCOPE_LABEL[m.scope]];
}
function metaChips(m) {
  return `<div class="rs-meta">${rulesLine(m).map((r) => `<span class="rs-badge">${esc(r)}</span>`).join('')}</div>`;
}
function whenBlock(m) {
  const local = fmtWhen(m.start_at);
  const posterTz = m.timezone && m.timezone !== userTz ? fmtWhen(m.start_at, m.timezone) : '';
  return `<div class="rs-when">${esc(local)}<small>${esc(relTime(m.start_at))}${posterTz ? ` · ${esc(posterTz)} for the poster` : ''}</small></div>`;
}

function openCard(m) {
  const el = eligibility(m);
  let action;
  if (el.own) {
    action = `<button class="rs-btn danger small" data-act="cancel" data-id="${m.id}">Cancel</button>`;
  } else if (el.ok) {
    action = `<button class="rs-btn primary" data-act="accept" data-id="${m.id}">Accept Battle</button>`;
  } else if (el.signin) {
    action = `<button class="rs-btn" data-act="signin">Sign in to accept</button>`;
  } else {
    action = `<span class="rs-badge lock">🔒 ${esc(el.label)}</span>`;
  }
  const partner = m.side_a_partner_handle ? `<span class="rs-badge">+ @${esc(m.side_a_partner_handle)}</span>` : '';
  return `<article class="rs-card ${state.focusMatch === m.id ? 'highlight' : ''}" id="m-${m.id}">
    ${creatorRow(m.side_a_handle, m.side_a_league, m.side_a_agency, partner)}
    ${metaChips(m)}
    ${m.notes ? `<p class="rs-notes">${esc(m.notes)}</p>` : ''}
    <div class="rs-card-foot" style="margin-top:10px">${whenBlock(m)}${action}</div>
  </article>`;
}

function statusBadge(m) {
  if (m.status === 'live') return '<span class="rs-badge live">● LIVE</span>';
  if (m.status === 'locked') return '<span class="rs-badge">Locked In</span>';
  if (m.status === 'completed') return '<span class="rs-badge agency">Final</span>';
  if (m.status === 'no_show') return '<span class="rs-badge warn">No-Show</span>';
  if (m.status === 'disputed') return '<span class="rs-badge warn">Under Review</span>';
  return `<span class="rs-badge">${esc(m.status)}</span>`;
}

function tugBar(m) {
  const a = Number(m.score_a || 0), b = Number(m.score_b || 0);
  const total = a + b;
  const pa = total ? Math.max(4, Math.min(96, (a / total) * 100)) : 50;
  const showBar = ['live', 'completed', 'disputed'].includes(m.status) || total > 0;
  if (!showBar) return '';
  const rounds = m.format === 'bo3' ? `<div class="note">Rounds ${m.rounds_a}–${m.rounds_b}</div>` : '';
  const note = m.status === 'live' && m.tracking_note ? `<div class="note">${esc(m.tracking_note)}</div>` : '';
  const mvp = m.mvp_name ? `<div class="rs-mvp">👑 MVP gifter: ${esc(m.mvp_name)}${m.mvp_score ? ` (${fmtNum(m.mvp_score)})` : ''} for @${esc(m.mvp_side === 'b' ? m.side_b_handle : m.side_a_handle)}</div>` : '';
  return `<div class="rs-tug" aria-label="Score ${a} to ${b}">
    <div class="bar"><div class="a" style="width:${pa}%"></div><div class="b" style="width:${100 - pa}%"></div></div>
    <div class="nums"><span class="a">${fmtNum(a)}</span><span class="b">${fmtNum(b)}</span></div>
    ${rounds}${note}${mvp}
  </div>`;
}

function vsSide(m, side) {
  const h = m[`side_${side}_handle`];
  const winner = m.winner_side === side;
  const noShow = m[`no_show_${side}`];
  const partner = m[`side_${side}_partner_handle`];
  return `<div class="side ${side} ${winner ? 'winner' : ''}">
    <img class="rs-avatar lg" src="${avatar(h)}" alt="" loading="lazy">
    <span class="handle">@${esc(h)}</span>
    ${partner ? `<span class="rs-hint">+ @${esc(partner)}</span>` : ''}
    <div class="sub">${badges({ league: m[`side_${side}_league`], agency: m[`side_${side}_agency`] })}</div>
    ${winner ? '<span class="rs-crown">🏆 WINNER</span>' : ''}
    ${noShow ? '<span class="rs-badge warn">No-show</span>' : ''}
  </div>`;
}

function fightCard(m) {
  const done = ['completed', 'no_show', 'disputed'].includes(m.status);
  return `<article class="rs-card ${state.focusMatch === m.id ? 'highlight' : ''}" id="m-${m.id}">
    <div class="rs-card-foot">${statusBadge(m)}<span class="rs-hint">${esc(fmtWhen(m.start_at))}</span></div>
    <div class="rs-vs">${vsSide(m, 'a')}<div class="mid">VS</div>${vsSide(m, 'b')}</div>
    ${metaChips(m)}
    ${tugBar(m)}
    <div class="rs-actions">
      <a class="rs-btn small" href="https://www.tiktok.com/@${encodeURIComponent(m.side_a_handle)}/live" target="_blank" rel="noopener">📺 Watch @${esc(m.side_a_handle)}</a>
      <a class="rs-btn small" href="https://www.tiktok.com/@${encodeURIComponent(m.side_b_handle)}/live" target="_blank" rel="noopener">📺 Watch @${esc(m.side_b_handle)}</a>
      ${done ? '' : `<button class="rs-btn primary small" data-act="flyer" data-id="${m.id}">🖼️ Save VS Flyer</button>`}
      <button class="rs-btn small ${done ? 'full' : ''}" data-act="blurb" data-id="${m.id}">📋 Copy Match Blurb</button>
    </div>
  </article>`;
}

// ------------------------------------------------------------------ tabs
function setTab(tab) {
  state.tab = tab;
  $$('.rs-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $$('[data-panel]').forEach((p) => p.classList.toggle('rs-hidden', p.dataset.panel !== tab));
  if (tab === 'leaders') loadLeaders();
  if (tab === 'agencies') loadAgencies();
  if (tab === 'me') renderMe();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function renderBoard() {
  const { open, card, recent } = state.board;
  const f = state.leagueFilter;
  const myLeague = state.me?.profile?.league;
  const list = open.filter((m) => {
    if (f === 'all') return true;
    if (f === 'mine') return !myLeague || eligibility(m).ok || eligibility(m).own;
    if (f === 'CD') return m.league === 'C' || m.league === 'D';
    return m.league === f;
  });
  $('#openList').innerHTML = list.length ? list.map(openCard).join('')
    : `<div class="rs-empty">No open challenges${f === 'mine' && myLeague ? ' you can accept' : ''} right now.<br>Post one and let the ring come to you.</div>`;
  $('#cardList').innerHTML = card.length ? card.map(fightCard).join('') : '<div class="rs-empty">No fights locked in yet.</div>';
  $('#recentList').innerHTML = recent.length ? recent.map(fightCard).join('') : '<div class="rs-empty">No results in the last 48 hours.</div>';
  $('#liveDot').classList.toggle('rs-hidden', !card.some((m) => m.status === 'live'));
}

async function loadBoard() {
  try {
    state.board = await get('board');
    renderBoard();
  } catch (e) {
    $('#openList').innerHTML = `<div class="rs-empty">Couldn't load the board. ${esc(e.message)}</div>`;
  }
}

async function loadLeaders() {
  const el = $('#lbList');
  if (!state.lbData) el.innerHTML = '<div class="rs-skeleton"></div>';
  try {
    state.lbData = await get('leaderboards');
  } catch (e) {
    el.innerHTML = `<div class="rs-empty">${esc(e.message)}</div>`;
    return;
  }
  renderLeaders();
}
function relClass(p) { return p >= 90 ? 'good' : p >= 70 ? 'mid' : 'bad'; }
function renderLeaders() {
  const el = $('#lbList');
  const d = state.lbData;
  if (!d) return;
  if (state.lb === 'solo') {
    el.innerHTML = d.solo.length ? d.solo.map((r, i) => `<div class="rs-lb-row">
        <span class="rs-rank">${i + 1}</span>
        ${creatorRow(r.handle, r.league, r.agency_tag ? { tag: r.agency_tag } : null)}
        <div class="rs-stat"><b>${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ''}</b>W–L</div>
        <div class="rs-extra">
          <span>🪙 ${fmtNum(r.total_coins)} coins</span>
          <span class="rs-rel ${relClass(r.reliability_pct)}">✅ ${r.reliability_pct}% reliable${r.no_shows ? ` (${r.no_shows} no-show${r.no_shows > 1 ? 's' : ''})` : ''}</span>
          ${r.top_mvp_name ? `<span>👑 Top MVP: ${esc(r.top_mvp_name)} (${fmtNum(r.top_mvp_score)})</span>` : ''}
        </div>
      </div>`).join('') : '<div class="rs-empty">No finished battles yet. Leaderboards fill in automatically.</div>';
  } else {
    el.innerHTML = d.agencies.length ? d.agencies.map((r, i) => `<div class="rs-lb-row">
        <span class="rs-rank">${i + 1}</span>
        <div><b>${esc(r.name)}</b> <span class="rs-badge agency">${esc(r.tag)}</span><div class="rs-hint">${r.members} member${r.members === 1 ? '' : 's'}</div></div>
        <div class="rs-stat"><b>${r.wins}</b>wins</div>
        <div class="rs-extra">
          <span>🪙 ${fmtNum(r.total_coins)} coins generated</span>
          <span class="rs-rel ${relClass(r.reliability_pct)}">✅ ${r.reliability_pct}% reliable</span>
          <span>${r.wins}–${r.losses} combined</span>
        </div>
      </div>`).join('') : '<div class="rs-empty">No verified agencies with finished battles yet.</div>';
  }
}

async function loadAgencies() {
  const el = $('#agencyList');
  el.innerHTML = '<div class="rs-skeleton"></div>';
  try {
    const { agencies } = await get('agencies');
    el.innerHTML = agencies.length ? agencies.map((a) => `<article class="rs-card">
      <div class="rs-card-foot"><div><b>${esc(a.name)}</b> <span class="rs-badge agency">${esc(a.tag)}</span>
        <div class="rs-hint">Lead @${esc(a.lead_handle)}</div></div>
        ${a.contact_link ? `<a class="rs-btn small ghost" href="${esc(a.contact_link)}" target="_blank" rel="noopener nofollow">Contact</a>` : ''}</div>
      <div class="rs-meta">${a.members.map((m) => `<span class="rs-badge league-${esc(m.league)}">@${esc(m.handle)}${m.role === 'lead' ? ' ★' : ''}</span>`).join('') || '<span class="rs-hint">No members yet</span>'}</div>
    </article>`).join('') : '<div class="rs-empty">No verified agencies yet. Be the first to register.</div>';
  } catch (e) {
    el.innerHTML = `<div class="rs-empty">${esc(e.message)}</div>`;
  }
}

// ------------------------------------------------------------------ me
function renderMeChip() {
  const chip = $('#meChip');
  const join = $('#joinBtn');
  const p = state.me?.profile;
  if (p) {
    chip.innerHTML = `<img src="${avatar(p.handle)}" alt=""> @${esc(p.handle)} <span class="rs-badge league-${p.league}">${p.league}</span>`;
    chip.classList.remove('rs-hidden');
    join.classList.add('rs-hidden');
  } else {
    chip.classList.add('rs-hidden');
    join.classList.remove('rs-hidden');
    join.textContent = state.session?.handle ? `Sign in @${state.session.handle}` : 'Join Ringside';
  }
}

function renderMe() {
  const el = $('#mePanel');
  const me = state.me;
  if (!me) {
    el.innerHTML = `<div class="rs-empty">You're browsing as a guest.<br><br>
      <button class="rs-btn primary" data-act="signin">Join or sign in</button></div>`;
    return;
  }
  const p = me.profile;
  const lead = me.lead;
  const pending = lead ? lead.members.filter((x) => x.status === 'pending') : [];
  const roster = lead ? lead.members.filter((x) => x.status === 'approved') : [];
  const invite = lead ? `${SITE}?join=${encodeURIComponent(lead.join_code)}` : '';
  el.innerHTML = `
    <article class="rs-card">
      <div class="rs-creator"><img class="rs-avatar lg" src="${avatar(p.handle)}" alt="">
        <div class="who"><span class="handle" style="font-size:20px">@${esc(p.handle)}</span>
        <span class="rs-hint">${esc(p.display_name)}</span>
        <div class="sub">${badges({ league: p.league, agency: me.agency })}</div></div></div>
      <div class="rs-field" style="margin-top:14px"><span>My current TikTok LIVE league</span>
        <div class="rs-league-pick" id="meLeague">${['A', 'B', 'C', 'D'].map((l) => `<button class="rs-chip" data-league="${l}" aria-pressed="${p.league === l}">${l}</button>`).join('')}</div>
      </div>
      <div class="rs-row"><button class="rs-btn small" data-act="refresh-name">Refresh TikTok name</button>
      <button class="rs-btn small danger" data-act="logout">Sign out of this phone</button></div>
    </article>

    <div class="rs-section-title"><h2>My Matches</h2></div>
    <div class="rs-list">${me.my_matches.length ? me.my_matches.map((m) => `<a class="rs-card rs-card-foot" style="text-decoration:none;color:inherit" href="?match=${m.id}" data-act="goto" data-id="${m.id}">
      <span>@${esc(m.side_a_handle)} vs ${m.side_b_handle ? '@' + esc(m.side_b_handle) : '<i>open</i>'} · ${esc(FORMAT_LABEL[m.format])}</span>
      <span class="rs-hint">${esc(fmtWhen(m.start_at))}</span></a>`).join('') : '<div class="rs-empty">No upcoming matches.</div>'}</div>

    <div class="rs-section-title"><h2>My Agency</h2></div>
    ${me.agency ? `<article class="rs-card"><b>${esc(me.agency.name)}</b> <span class="rs-badge agency">${esc(me.agency.tag)}</span>
        <span class="rs-hint"> · ${me.agency.role === 'lead' ? 'Lead manager' : 'Member'}</span>
        ${me.agency.role !== 'lead' ? '<div style="margin-top:10px"><button class="rs-btn small danger" data-act="leave">Leave agency</button></div>' : ''}</article>`
      : me.pending_join.length ? `<div class="rs-card">Waiting for <b>${esc(me.pending_join[0].rs_agencies?.name)}</b> to approve your request.</div>`
      : '<div class="rs-empty">Not on a roster. Use a join code from your agency lead, or register your own agency.</div>'}

    ${lead ? `<div class="rs-section-title"><h2>Agency Lead Panel</h2></div>
    <article class="rs-card">
      <div class="rs-field"><span>Join code</span><div class="rs-code">${esc(lead.join_code)}</div></div>
      <div class="rs-grid2"><button class="rs-btn small primary" data-act="copy" data-text="${esc(invite)}">Copy invite link</button>
        <button class="rs-btn small" data-act="regen">New code</button></div>
      <div class="rs-section-title"><h2 style="font-size:16px">Requests (${pending.length})</h2></div>
      ${pending.length ? `<table class="rs-table-mini">${pending.map((x) => `<tr><td>@${esc(x.rs_profiles?.handle)} <span class="rs-badge league-${esc(x.rs_profiles?.league)}">${esc(x.rs_profiles?.league)}</span></td>
        <td style="text-align:right"><button class="rs-btn small primary" data-act="approve-member" data-id="${x.profile_id}">Approve</button>
        <button class="rs-btn small danger" data-act="reject-member" data-id="${x.profile_id}">Decline</button></td></tr>`).join('')}</table>` : '<p class="rs-hint">No pending requests.</p>'}
      <div class="rs-section-title"><h2 style="font-size:16px">Roster (${roster.length})</h2></div>
      <table class="rs-table-mini">${roster.map((x) => `<tr><td>@${esc(x.rs_profiles?.handle)} ${x.role === 'lead' ? '★' : ''}</td>
        <td style="text-align:right">${x.role === 'lead' ? '' : `<button class="rs-btn small danger" data-act="reject-member" data-id="${x.profile_id}">Remove</button>`}</td></tr>`).join('')}</table>
    </article>` : ''}
  `;
}

async function refreshMe() {
  if (!state.session?.token) { state.me = null; renderMeChip(); return; }
  try {
    state.me = await api('me');
  } catch {
    /* handled in api() */
  }
  renderMeChip();
}

// ------------------------------------------------------------------ sheets
function sheet(html, { onClose } = {}) {
  closeSheet();
  const bd = document.createElement('div');
  bd.className = 'rs-sheet-backdrop';
  bd.innerHTML = `<div class="rs-sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  bd.addEventListener('click', (e) => { if (e.target === bd) { closeSheet(); onClose && onClose(); } });
  document.body.appendChild(bd);
  document.body.style.overflow = 'hidden';
  return bd.firstElementChild;
}
function closeSheet() {
  $('.rs-sheet-backdrop')?.remove();
  document.body.style.overflow = '';
}
function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = '<span class="rs-spinner"></span>'; btn.disabled = true; }
  else { btn.innerHTML = label || btn.dataset.label; btn.disabled = false; }
}

// --- onboarding: @handle -> league -> PIN
function openOnboarding({ handle = '', mode = 'auto' } = {}) {
  const s = sheet(`
    <h3 id="obTitle">Step into the ring</h3>
    <p class="lede">No email, no password. Your phone remembers you.</p>
    <div class="rs-steps"><i class="on"></i><i></i><i></i></div>
    <form id="obForm" autocomplete="off">
      <label class="rs-field"><span>1. Your TikTok @handle</span>
        <div class="rs-prefix"><b>@</b><input class="rs-input" name="handle" required autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="text" maxlength="25" value="${esc(handle)}" placeholder="yourhandle"></div>
      </label>
      <div class="rs-preview rs-hidden" id="obPreview"></div>
      <div class="rs-field" id="obLeagueField"><span>2. Current TikTok LIVE League</span>
        <div class="rs-league-pick" id="obLeague">${['A', 'B', 'C', 'D'].map((l) => `<button type="button" class="rs-chip" data-league="${l}" aria-pressed="false">${l}</button>`).join('')}</div>
      </div>
      <label class="rs-field"><span id="obPinLabel">3. Create a 4-digit PIN</span>
        <input class="rs-input rs-pin" name="pin" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="one-time-code" required placeholder="••••">
        <span class="rs-hint" id="obPinHint">Protects your profile and match actions. You'll only need it on a new phone.</span>
      </label>
      <p class="rs-error" id="obErr"></p>
      <button class="rs-btn primary block" id="obGo" type="submit">Enter Ringside</button>
      <button class="rs-btn ghost block" type="button" id="obSkip" style="margin-top:8px">Just browsing</button>
    </form>`);

  const form = $('#obForm', s);
  let league = null;
  let exists = mode === 'login';
  const steps = $$('.rs-steps i', s);
  const setMode = () => {
    $('#obLeagueField', s).classList.toggle('rs-hidden', exists);
    $('#obTitle', s).textContent = exists ? 'Welcome back' : 'Step into the ring';
    $('#obPinLabel', s).textContent = exists ? 'Enter your 4-digit PIN' : '3. Create a 4-digit PIN';
    $('#obPinHint', s).textContent = exists ? 'Signing in on this phone.' : "Protects your profile and match actions. You'll only need it on a new phone.";
    $('#obGo', s).textContent = exists ? 'Sign in' : 'Enter Ringside';
  };
  setMode();

  let lookupTimer;
  const lookup = async () => {
    const h = form.handle.value.trim().replace(/^@+/, '').toLowerCase();
    form.handle.value = h;
    const prev = $('#obPreview', s);
    if (!/^[a-z0-9._]{2,24}$/.test(h)) { prev.classList.add('rs-hidden'); return; }
    steps[0].classList.add('on');
    prev.classList.remove('rs-hidden');
    prev.innerHTML = `<span class="rs-spinner"></span><span class="rs-hint">Finding @${esc(h)} on TikTok…</span>`;
    try {
      const [info, prof] = await Promise.all([
        fetch(`/api/ringside/avatar?handle=${encodeURIComponent(h)}&format=json`).then((r) => r.json()),
        get('profile', { handle: h }),
      ]);
      exists = prof.exists;
      setMode();
      prev.innerHTML = `<img class="rs-avatar" src="${avatar(h)}" alt=""><div><b>${esc(info.nickname || h)}</b><div class="rs-hint">@${esc(h)}${info.found ? '' : ' · photo not found, we\'ll use initials'}${exists ? ' · already on Ringside' : ''}</div></div>`;
    } catch {
      prev.innerHTML = `<img class="rs-avatar" src="${avatar(h)}" alt=""><div><b>@${esc(h)}</b></div>`;
    }
  };
  form.handle.addEventListener('input', () => { clearTimeout(lookupTimer); lookupTimer = setTimeout(lookup, 550); });
  if (handle) lookup();

  $('#obLeague', s).addEventListener('click', (e) => {
    const b = e.target.closest('[data-league]');
    if (!b) return;
    league = b.dataset.league;
    $$('#obLeague .rs-chip', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    steps[1].classList.add('on');
  });
  form.pin.addEventListener('input', () => {
    form.pin.value = form.pin.value.replace(/\D/g, '').slice(0, 4);
    steps[2].classList.toggle('on', form.pin.value.length === 4);
  });
  $('#obSkip', s).addEventListener('click', () => { closeSheet(); localStorage.setItem('ringside.browsing', '1'); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#obErr', s);
    err.textContent = '';
    const h = form.handle.value.trim().replace(/^@+/, '').toLowerCase();
    if (!exists && !league) { err.textContent = 'Pick your league.'; return; }
    if (!/^\d{4}$/.test(form.pin.value)) { err.textContent = 'PIN must be 4 digits.'; return; }
    const btn = $('#obGo', s);
    busy(btn, true);
    try {
      const data = exists
        ? await api('login', { handle: h, pin: form.pin.value }, { auth: false })
        : await api('register', { handle: h, league, pin: form.pin.value }, { auth: false });
      saveSession({ token: data.token, handle: data.profile.handle });
      state.me = data;
      renderMeChip();
      renderBoard();
      if (state.tab === 'me') renderMe();
      closeSheet();
      toast(exists ? `Welcome back, @${data.profile.handle}` : `You're in, @${data.profile.handle} 🥊`);
      if (state.joinCode) openJoinCode(state.joinCode);
    } catch (ex) {
      if (ex.code === 'HANDLE_TAKEN') { exists = true; setMode(); }
      err.textContent = ex.message;
      busy(btn, false);
    }
  });
  setTimeout(() => (handle ? form.pin : form.handle).focus(), 250);
}

function requireSignIn() {
  if (state.me) return true;
  openOnboarding({ handle: state.session?.handle || '', mode: state.session?.handle ? 'login' : 'auto' });
  return false;
}

// --- post challenge (3 taps: when, format, scope)
function openPostChallenge() {
  if (!requireSignIn()) return;
  const me = state.me;
  const d = new Date(Date.now() + 2 * 3600_000);
  d.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  const localDefault = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  const hasAgency = !!me.agency;
  const s = sheet(`
    <h3>Post Open Challenge</h3>
    <p class="lede">${badges({ league: me.profile.league })} Only eligible leagues can accept: <b>${esc(leagueLockLabel(me.profile.league))}</b>.</p>
    <form id="pcForm">
      <div class="rs-field"><span>1. Date &amp; time</span>
        <input class="rs-input" type="datetime-local" name="when" value="${localDefault}" required>
        <select class="rs-select" name="tz">${timezones().map((z) => `<option ${z === userTz ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
      </div>
      <div class="rs-field"><span>2. Battle format</span>
        <div class="rs-chips" id="pcFormat">
          <button type="button" class="rs-chip" data-v="1v1" aria-pressed="true">1v1</button>
          <button type="button" class="rs-chip" data-v="2v2" aria-pressed="false">2v2</button>
          <button type="button" class="rs-chip" data-v="bo3" aria-pressed="false">Best of 3</button>
        </div>
        <div class="rs-chips" id="pcGloves" style="margin-top:8px">
          <button type="button" class="rs-chip" data-v="true" aria-pressed="true">🥊 Gloves Allowed</button>
          <button type="button" class="rs-chip" data-v="false" aria-pressed="false">No Gloves</button>
        </div>
        <label class="rs-prefix rs-hidden" id="pcPartner" style="margin-top:8px"><b>@</b><input class="rs-input" name="partner" placeholder="your 2v2 partner" autocapitalize="none"></label>
      </div>
      <div class="rs-field"><span>3. Who can accept</span>
        <div class="rs-chips" id="pcScope">
          <button type="button" class="rs-chip" data-v="public" aria-pressed="true">Public / Anyone</button>
          <button type="button" class="rs-chip" data-v="inter_agency" aria-pressed="false" ${hasAgency ? '' : 'disabled title="Join a verified agency first"'}>Inter-Agency Only</button>
          <button type="button" class="rs-chip" data-v="my_agency" aria-pressed="false" ${hasAgency ? '' : 'disabled title="Join a verified agency first"'}>My Agency Only</button>
        </div>
        ${hasAgency ? '' : '<span class="rs-hint">Agency-only scopes unlock once you\'re on a verified roster.</span>'}
      </div>
      <label class="rs-field"><span>Notes (optional)</span><textarea class="rs-textarea" name="notes" maxlength="280" placeholder="e.g. 5-min PK, no snipes in last 10s"></textarea></label>
      <p class="rs-error" id="pcErr"></p>
      <button class="rs-btn primary block" id="pcGo" type="submit">Post Challenge</button>
    </form>`);
  const pick = (groupId) => {
    const g = $(groupId, s);
    g.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b || b.disabled) return;
      $$('.rs-chip', g).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (groupId === '#pcFormat') $('#pcPartner', s).classList.toggle('rs-hidden', b.dataset.v !== '2v2');
    });
    return () => $('[aria-pressed="true"]', g).dataset.v;
  };
  const fmt = pick('#pcFormat'), gloves = pick('#pcGloves'), scope = pick('#pcScope');
  $('#pcForm', s).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('#pcGo', s);
    busy(btn, true);
    try {
      const { match } = await api('post_challenge', {
        start_at: zonedToUtc(f.when.value, f.tz.value),
        timezone: f.tz.value,
        format: fmt(),
        gloves: gloves() === 'true',
        scope: scope(),
        partner_handle: f.partner.value,
        notes: f.notes.value,
      });
      closeSheet();
      refreshMe();
      toast('Challenge posted 🥊');
      state.focusMatch = match.id;
      await loadBoard();
      document.getElementById(`m-${match.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (ex) {
      $('#pcErr', s).textContent = ex.message;
      busy(btn, false);
    }
  });
}

function openAccept(m) {
  if (!requireSignIn()) return;
  if (m.format !== '2v2') return doAccept(m.id, null);
  const s = sheet(`<h3>Accept 2v2</h3><p class="lede">Who's your partner?</p>
    <form id="acForm"><label class="rs-prefix rs-field"><b>@</b><input class="rs-input" name="partner" required autocapitalize="none"></label>
    <p class="rs-error" id="acErr"></p><button class="rs-btn primary block" id="acGo">Lock It In</button></form>`);
  $('#acForm', s).addEventListener('submit', async (e) => {
    e.preventDefault();
    await doAccept(m.id, e.target.partner.value, $('#acGo', s), $('#acErr', s));
  });
}
async function doAccept(id, partner, btn, errEl) {
  busy(btn, true);
  try {
    await api('accept', { match_id: id, partner_handle: partner });
    refreshMe();
    closeSheet();
    toast('Match locked in! Moved to the Fight Card 🔥');
    state.focusMatch = id;
    await loadBoard();
    setTab('card');
    document.getElementById(`m-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (ex) {
    if (errEl) { errEl.textContent = ex.message; busy(btn, false); } else toast(ex.message, 4000);
    loadBoard();
  }
}

function openApplyAgency() {
  const s = sheet(`<h3>Apply to Register an Agency / Crew</h3>
    <p class="lede">An admin reviews every application. Once approved, the lead gets a join code to invite creators.</p>
    <form id="agForm">
      <label class="rs-field"><span>Agency name</span><input class="rs-input" name="name" required maxlength="60"></label>
      <label class="rs-field"><span>Short tag (2–6 letters/numbers)</span><input class="rs-input" name="tag" required maxlength="6" style="text-transform:uppercase" placeholder="4LF"></label>
      <label class="rs-field"><span>Lead manager / creator @handle</span><div class="rs-prefix"><b>@</b><input class="rs-input" name="lead" required autocapitalize="none" value="${esc(state.me?.profile?.handle || '')}"></div></label>
      <label class="rs-field"><span>TikTok or contact link</span><input class="rs-input" name="contact" inputmode="url" placeholder="https://www.tiktok.com/@youragency"></label>
      <label class="rs-field"><span>Notes for the admin</span><textarea class="rs-textarea" name="notes" maxlength="1000" placeholder="Roster size, backstage agency, etc."></textarea></label>
      <p class="rs-error" id="agErr"></p>
      <button class="rs-btn primary block" id="agGo">Submit Application</button>
    </form>`);
  $('#agForm', s).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('#agGo', s);
    busy(btn, true);
    try {
      const r = await api('apply_agency', {
        name: f.name.value, tag: f.tag.value, lead_handle: f.lead.value, contact_link: f.contact.value, notes: f.notes.value,
      }, { auth: false });
      closeSheet();
      toast(r.message, 4000);
    } catch (ex) {
      $('#agErr', s).textContent = ex.message;
      busy(btn, false);
    }
  });
}

function openJoinCode(prefill = '') {
  if (!requireSignIn()) { state.joinCode = prefill || state.joinCode; return; }
  const s = sheet(`<h3>Join an Agency</h3><p class="lede">Enter the code from your agency lead. They'll approve you onto the roster.</p>
    <form id="jcForm"><input class="rs-input rs-code" name="code" required maxlength="12" value="${esc(prefill)}" autocapitalize="characters">
    <p class="rs-error" id="jcErr"></p><button class="rs-btn primary block" id="jcGo">Request to Join</button></form>`);
  $('#jcForm', s).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#jcGo', s);
    busy(btn, true);
    try {
      const r = await api('join_agency', { code: e.target.code.value });
      state.me = r;
      state.joinCode = null;
      closeSheet();
      toast(`Request sent to ${r.agency.name}`);
      if (state.tab === 'me') renderMe();
    } catch (ex) {
      $('#jcErr', s).textContent = ex.message;
      busy(btn, false);
    }
  });
}

// ------------------------------------------------------------------ flyers & blurbs
function findMatch(id) {
  const { open, card, recent } = state.board;
  return [...open, ...card, ...recent].find((m) => m.id === id);
}
function flyerFormat(m) {
  const tz = m.timezone || userTz;
  return {
    when: fmtWhen(m.start_at, tz),
    rules: [FORMAT_LABEL[m.format], m.gloves ? 'Gloves Allowed' : 'No Gloves'],
  };
}
function blurb(m) {
  const tag = (s) => (m[`side_${s}_agency`] ? ` [${m[`side_${s}_agency`].tag}]` : '');
  const partner = (s) => (m[`side_${s}_partner_handle`] ? ` + @${m[`side_${s}_partner_handle`]}` : '');
  return [
    '🥊 RINGSIDE FIGHT CARD 🥊',
    `@${m.side_a_handle}${partner('a')}${tag('a')}  VS  @${m.side_b_handle}${partner('b')}${tag('b')}`,
    `🏆 ${m.league}-League · ${FORMAT_LABEL[m.format]} · ${m.gloves ? 'Gloves Allowed' : 'No Gloves'}`,
    `🗓️ ${fmtWhen(m.start_at, m.timezone || userTz)}`,
    `📺 Watch: tiktok.com/@${m.side_a_handle}/live`,
    `🔗 ${SITE}?match=${m.id}`,
  ].join('\n');
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

// ------------------------------------------------------------------ events
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('.rs-tabs button');
  if (tabBtn) return setTab(tabBtn.dataset.tab);

  const lf = e.target.closest('#leagueFilter [data-league]');
  if (lf) {
    state.leagueFilter = lf.dataset.league;
    $$('#leagueFilter .rs-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === lf)));
    return renderBoard();
  }
  const lbt = e.target.closest('#lbToggle [data-lb]');
  if (lbt) {
    state.lb = lbt.dataset.lb;
    $$('#lbToggle .rs-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === lbt)));
    return renderLeaders();
  }
  const ml = e.target.closest('#meLeague [data-league]');
  if (ml) {
    try {
      state.me = await api('update_profile', { league: ml.dataset.league });
      renderMeChip(); renderMe(); renderBoard();
      toast(`League updated to ${ml.dataset.league}`);
    } catch (ex) { toast(ex.message); }
    return;
  }

  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  switch (btn.dataset.act) {
    case 'signin': return openOnboarding({ handle: state.session?.handle || '' });
    case 'accept': { const m = findMatch(id); if (m) openAccept(m); return; }
    case 'cancel':
      busy(btn, true);
      try { await api('cancel', { match_id: id }); toast('Challenge cancelled'); await loadBoard(); }
      catch (ex) { toast(ex.message); busy(btn, false); }
      return;
    case 'flyer': {
      const m = findMatch(id);
      if (!m) return;
      busy(btn, true);
      try {
        const r = await saveFlyers(m, flyerFormat(m));
        if (r !== 'cancelled') toast(r === 'shared' ? 'Flyers ready to share' : 'Saved story + square flyers');
      } catch (ex) { toast(`Couldn't make the flyer: ${ex.message}`); }
      busy(btn, false);
      return;
    }
    case 'blurb': {
      const m = findMatch(id);
      if (!m) return;
      await copyText(blurb(m));
      return toast('Match blurb copied 📋');
    }
    case 'copy': await copyText(btn.dataset.text); return toast('Copied');
    case 'goto':
      e.preventDefault();
      state.focusMatch = id;
      setTab(state.board.open.some((m) => m.id === id) ? 'challenges' : 'card');
      renderBoard();
      document.getElementById(`m-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    case 'logout':
      try { await api('logout'); } catch { /* ignore */ }
      saveSession(null); state.me = null; renderMeChip(); renderMe(); renderBoard();
      return toast('Signed out of this phone');
    case 'refresh-name':
      try { state.me = await api('update_profile', { refresh_name: true }); renderMe(); toast('Updated from TikTok'); }
      catch (ex) { toast(ex.message); }
      return;
    case 'leave':
      try { state.me = await api('leave_agency'); renderMe(); renderMeChip(); toast('Left the agency'); }
      catch (ex) { toast(ex.message); }
      return;
    case 'regen':
      try { state.me = await api('regenerate_code'); renderMe(); toast('New join code created. Old one stops working.'); }
      catch (ex) { toast(ex.message); }
      return;
    case 'approve-member':
    case 'reject-member':
      busy(btn, true);
      try {
        state.me = await api('review_member', { profile_id: id, decision: btn.dataset.act === 'approve-member' ? 'approve' : 'reject' });
        renderMe();
      } catch (ex) { toast(ex.message); busy(btn, false); }
      return;
    default:
  }
});

$('#postBtn').addEventListener('click', openPostChallenge);
$('#joinBtn').addEventListener('click', () => openOnboarding({ handle: state.session?.handle || '', mode: state.session?.handle ? 'login' : 'auto' }));
$('#meChip').addEventListener('click', () => setTab('me'));
$('#applyBtn').addEventListener('click', openApplyAgency);
$('#joinCodeBtn').addEventListener('click', () => openJoinCode(state.joinCode || ''));

// ------------------------------------------------------------------ polling
let pollTimer;
function schedulePoll() {
  clearTimeout(pollTimer);
  const live = state.board.card.some((m) => m.status === 'live');
  pollTimer = setTimeout(async () => {
    if (!document.hidden) await loadBoard();
    schedulePoll();
  }, live ? 10_000 : 30_000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadBoard(); refreshMe(); } });

// ------------------------------------------------------------------ boot
(async function boot() {
  renderMeChip();
  await Promise.all([refreshMe(), loadBoard()]);
  renderBoard();
  schedulePoll();

  if (state.focusMatch) {
    let m = findMatch(state.focusMatch);
    if (!m) {
      try { const r = await get('match', { id: state.focusMatch }); m = r.match; state.board.recent.unshift(m); renderBoard(); }
      catch { toast('That match link is no longer available'); }
    }
    if (m) {
      setTab(m.status === 'open' ? 'challenges' : 'card');
      setTimeout(() => document.getElementById(`m-${m.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
    }
  }
  if (state.joinCode) {
    setTab('agencies');
    openJoinCode(state.joinCode);
  } else if (!state.session && !localStorage.getItem('ringside.browsing')) {
    openOnboarding();
  }
}());
