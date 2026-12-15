// Ringside admin panel. The password is kept in sessionStorage only (cleared when the tab closes).
const KEY = 'ringside.admin.pw';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

let pw = sessionStorage.getItem(KEY) || '';
let data = null;

async function admin(action, payload = {}) {
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-password': pw },
    body: JSON.stringify({ action, ...payload }),
  });
  const d = await res.json().catch(() => ({ ok: false, message: 'Network error' }));
  if (!d.ok) {
    if (d.error === 'BAD_PASSWORD') lock();
    throw new Error(d.message || 'Failed');
  }
  return d;
}

function toast(msg) {
  document.querySelector('.rs-toast')?.remove();
  const t = document.createElement('div');
  t.className = 'rs-toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

function lock() {
  pw = '';
  sessionStorage.removeItem(KEY);
  $('#adminApp').classList.add('rs-hidden');
  $('#lockBtn').classList.add('rs-hidden');
  $('#loginForm').classList.remove('rs-hidden');
}

async function load() {
  data = await admin('overview', { match_status: $('#matchFilter').value });
  render();
}

function render() {
  // pending agencies
  $('#pendingList').innerHTML = data.pending.length ? data.pending.map((a) => `
    <article class="rs-card">
      <div class="rs-card-foot"><div><b>${esc(a.name)}</b> <span class="rs-badge agency">${esc(a.tag)}</span>
        <div class="rs-hint">Lead @${esc(a.lead_handle)} · applied ${esc(when(a.created_at))}</div></div></div>
      ${a.contact_link ? `<p><a href="${esc(a.contact_link)}" target="_blank" rel="noopener nofollow">${esc(a.contact_link)}</a></p>` : ''}
      ${a.notes ? `<p class="rs-notes">${esc(a.notes)}</p>` : ''}
      <div class="rs-row" style="margin-top:10px">
        <input class="rs-input" placeholder="Note (optional)" data-note="${a.id}" style="max-width:320px">
        <button class="rs-btn small primary" data-act="approve" data-id="${a.id}">Approve</button>
        <button class="rs-btn small danger" data-act="reject" data-id="${a.id}">Reject</button>
      </div>
    </article>`).join('') : '<div class="rs-empty">No pending applications.</div>';

  // matches
  $('#matchList').innerHTML = data.matches.length ? data.matches.map((m) => `
    <details ${m.status === 'disputed' ? 'open' : ''}>
      <summary>@${esc(m.side_a_handle)} vs ${m.side_b_handle ? '@' + esc(m.side_b_handle) : '<i>open</i>'}
        · ${esc(m.format)} · ${esc(m.league)}-League · <span class="rs-badge ${m.status === 'live' ? 'live' : m.status === 'disputed' || m.status === 'no_show' ? 'warn' : ''}">${esc(m.status)}</span>
        · ${esc(when(m.start_at))}</summary>
      <form data-match="${m.id}" style="margin-top:10px">
        <div class="rs-row">
          <label>Score A <input class="rs-input num" name="score_a" type="number" min="0" value="${m.score_a}"></label>
          <label>Score B <input class="rs-input num" name="score_b" type="number" min="0" value="${m.score_b}"></label>
          <label>Rounds A <input class="rs-input num" name="rounds_a" type="number" min="0" max="3" value="${m.rounds_a}" style="width:70px"></label>
          <label>Rounds B <input class="rs-input num" name="rounds_b" type="number" min="0" max="3" value="${m.rounds_b}" style="width:70px"></label>
        </div>
        <div class="rs-row" style="margin-top:8px">
          <label>Winner <select class="rs-select" name="winner_side" style="width:auto">
            <option value="">—</option>
            <option value="a" ${m.winner_side === 'a' ? 'selected' : ''}>A @${esc(m.side_a_handle)}</option>
            <option value="b" ${m.winner_side === 'b' ? 'selected' : ''}>B @${esc(m.side_b_handle || '')}</option>
            <option value="draw" ${m.winner_side === 'draw' ? 'selected' : ''}>Draw</option></select></label>
          <label>Status <select class="rs-select" name="status" style="width:auto">
            ${['open', 'locked', 'live', 'completed', 'no_show', 'disputed', 'expired', 'cancelled'].map((s) => `<option ${m.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label><input type="checkbox" name="no_show_a" ${m.no_show_a ? 'checked' : ''}> No-show A</label>
          <label><input type="checkbox" name="no_show_b" ${m.no_show_b ? 'checked' : ''}> No-show B</label>
        </div>
        <div class="rs-row" style="margin-top:8px">
          <label>MVP <input class="rs-input" name="mvp_name" value="${esc(m.mvp_name || '')}" style="max-width:180px"></label>
          <label>MVP coins <input class="rs-input num" name="mvp_score" type="number" min="0" value="${m.mvp_score ?? ''}"></label>
          <label>MVP side <select class="rs-select" name="mvp_side" style="width:auto"><option value="">—</option>
            <option value="a" ${m.mvp_side === 'a' ? 'selected' : ''}>A</option><option value="b" ${m.mvp_side === 'b' ? 'selected' : ''}>B</option></select></label>
        </div>
        <p class="rs-hint">Tracking: ${esc(m.tracking_note || '—')} · seen live A ${esc(when(m.a_seen_live_at))}, B ${esc(when(m.b_seen_live_at))} · source ${esc(m.result_source || '—')}</p>
        <div class="rs-row">
          <button class="rs-btn small primary">Save override</button>
          <button class="rs-btn small" type="button" data-act="clear-noshow" data-id="${m.id}">Clear no-show flags</button>
          <button class="rs-btn small danger" type="button" data-act="delete-match" data-id="${m.id}">Delete match</button>
          <a class="rs-btn small ghost" href="/ringside/?match=${m.id}" target="_blank">Open</a>
        </div>
      </form>
    </details>`).join('') : '<div class="rs-empty">No matches.</div>';

  // agencies
  $('#agencyTable').innerHTML = data.agencies.length ? `<div class="rs-card" style="overflow-x:auto"><table>
    <tr><th>Agency</th><th>Lead</th><th>Status</th><th>Join code</th><th></th></tr>
    ${data.agencies.map((a) => `<tr><td>${esc(a.name)} <span class="rs-badge agency">${esc(a.tag)}</span></td>
      <td>@${esc(a.lead_handle)}${a.lead_profile_id ? '' : ' <span class="rs-badge warn">not signed up</span>'}</td>
      <td>${esc(a.status)}</td>
      <td>${a.join_code ? `<code>${esc(a.join_code)}</code><br><small>${esc(location.origin)}/ringside?join=${esc(a.join_code)}</small>` : '—'}</td>
      <td>${a.status === 'approved' ? `<button class="rs-btn small" data-act="regen" data-id="${a.id}">New code</button>
        <button class="rs-btn small" data-act="set-lead" data-id="${a.id}">Change lead</button>
        <button class="rs-btn small danger" data-act="reject" data-id="${a.id}">Revoke</button>`
        : `<button class="rs-btn small" data-act="approve" data-id="${a.id}">Approve</button>`}</td></tr>`).join('')}
  </table></div>` : '<div class="rs-empty">No reviewed agencies yet.</div>';

  // watcher
  const w = data.watcher;
  const active = w && Date.parse(w.expires_at) > Date.now();
  $('#watcherBox').innerHTML = `<p>${active ? `Running: <b>${esc(w.holder)}</b> until ${esc(when(w.expires_at))}` : 'Idle'}
    · last dispatch ${esc(when(w?.dispatched_at))}</p>
    <button class="rs-btn small" data-act="release">Release lease</button>
    <span class="rs-hint">Use only if a watcher crashed and a new one won't start.</span>`;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  try {
    switch (b.dataset.act) {
      case 'approve': {
        const note = document.querySelector(`[data-note="${id}"]`)?.value || '';
        const r = await admin('approve_agency', { id, note });
        toast(`${r.message} Join code: ${r.join_code}`);
        break;
      }
      case 'reject': {
        if (!confirmInline(b)) return;
        const note = document.querySelector(`[data-note="${id}"]`)?.value || '';
        await admin('reject_agency', { id, note });
        toast('Rejected');
        break;
      }
      case 'regen': await admin('regenerate_agency_code', { id }); toast('New join code'); break;
      case 'set-lead': {
        const handle = prompt('New lead @handle (must have a Ringside profile):'); // eslint-disable-line no-alert
        if (!handle) return;
        await admin('set_agency_lead', { id, handle });
        toast('Lead updated');
        break;
      }
      case 'clear-noshow': await admin('clear_no_show', { match_id: id }); toast('No-show flags cleared'); break;
      case 'delete-match':
        if (!confirmInline(b)) return;
        await admin('delete_match', { match_id: id }); toast('Match deleted'); break;
      case 'release': await admin('release_watcher'); toast('Lease released'); break;
      default: return;
    }
    await load();
  } catch (ex) {
    toast(ex.message);
  }
});

// Two-tap confirm without blocking dialogs.
function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1';
  const label = btn.textContent;
  btn.textContent = 'Tap again to confirm';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 3000);
  return false;
}

document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (!f.dataset.match) return;
  e.preventDefault();
  const v = (n) => f.elements[n].value;
  try {
    await admin('edit_match', {
      match_id: f.dataset.match,
      score_a: v('score_a'), score_b: v('score_b'), rounds_a: v('rounds_a'), rounds_b: v('rounds_b'),
      winner_side: v('winner_side'), status: v('status'),
      no_show_a: f.elements.no_show_a.checked, no_show_b: f.elements.no_show_b.checked,
      mvp_name: v('mvp_name'), mvp_score: v('mvp_score'), mvp_side: v('mvp_side'),
    });
    toast('Saved');
    await load();
  } catch (ex) { toast(ex.message); }
});

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  pw = e.target.pw.value;
  try {
    await admin('login');
    sessionStorage.setItem(KEY, pw);
    unlock();
  } catch (ex) {
    $('#loginErr').textContent = ex.message;
  }
});

const toolForm = (id, action, build, okMsg) => $(id).addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await admin(action, build(e.target));
    toast(r.message || okMsg);
    e.target.reset();
  } catch (ex) { toast(ex.message); }
});
toolForm('#pinForm', 'reset_pin', (f) => ({ handle: f.handle.value, new_pin: f.pin.value }), 'PIN reset');
toolForm('#leagueForm', 'set_league', (f) => ({ handle: f.handle.value, league: f.league.value }), 'League set');
$('#deleteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button');
  if (!confirmInline(btn)) return;
  try {
    const r = await admin('delete_profile', { handle: e.target.handle.value });
    toast(r.message); e.target.reset(); await load();
  } catch (ex) { toast(ex.message); }
});

$('#matchFilter').addEventListener('change', load);
$('#reloadBtn').addEventListener('click', load);
$('#lockBtn').addEventListener('click', lock);

function unlock() {
  $('#loginForm').classList.add('rs-hidden');
  $('#adminApp').classList.remove('rs-hidden');
  $('#lockBtn').classList.remove('rs-hidden');
  load().catch((ex) => toast(ex.message));
}

if (pw) unlock();
