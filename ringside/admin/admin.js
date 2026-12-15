// Ringside admin panel.
// Access codes stay in localStorage, so a device signs in once and stays signed
// in until the owner turns that code off. The master key is kept for this tab only.
const CODE_KEY = 'ringside.admin.code';
const MASTER_KEY = 'ringside.admin.master';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

let cred = sessionStorage.getItem(MASTER_KEY)
  ? { kind: 'master', value: sessionStorage.getItem(MASTER_KEY) }
  : localStorage.getItem(CODE_KEY) ? { kind: 'code', value: localStorage.getItem(CODE_KEY) } : null;
let role = null;
let data = null;

async function admin(action, payload = {}) {
  const res = await fetch('/api/ringside/admin', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cred?.kind === 'master' ? { 'x-ringside-admin-key': cred.value } : { 'x-ringside-admin-code': cred?.value || '' }),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const d = await res.json().catch(() => ({ ok: false, message: 'Network error' }));
  if (!d.ok) {
    if (['BAD_PASSWORD', 'BAD_CODE', 'CODE_OFF'].includes(d.error)) lock();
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
  cred = null;
  role = null;
  sessionStorage.removeItem(MASTER_KEY);
  localStorage.removeItem(CODE_KEY);
  $('#adminApp').classList.add('rs-hidden');
  $('#lockBtn').classList.add('rs-hidden');
  $('#loginForm').classList.remove('rs-hidden');
}

async function load() {
  data = await admin('overview', { match_status: $('#matchFilter').value });
  render();
  if (role === 'master') await loadCodes();
}

async function loadCodes() {
  const { codes } = await admin('list_codes');
  $('#codeList').innerHTML = codes.length ? `<table>
    <tr><th>For</th><th>Code</th><th>Status</th><th>Last used</th><th></th></tr>
    ${codes.map((c) => `<tr><td>${esc(c.label || '—')}</td><td><code>…${esc(c.code_hint)}</code></td>
      <td>${c.active ? '<span class="rs-badge agency">On</span>' : '<span class="rs-badge warn">Off</span>'}</td>
      <td>${esc(when(c.last_used_at))}</td>
      <td><button class="rs-btn small" data-act="code-toggle" data-id="${c.id}" data-on="${c.active ? '0' : '1'}">${c.active ? 'Turn off' : 'Turn on'}</button>
        <button class="rs-btn small danger" data-act="code-delete" data-id="${c.id}">Remove</button></td></tr>`).join('')}
  </table>` : '<p class="rs-hint">No codes yet.</p>';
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
      case 'code-toggle':
        await admin('set_code_active', { id, active: b.dataset.on === '1' });
        toast(b.dataset.on === '1' ? 'Code turned on' : 'Code turned off. That device is signed out.');
        await loadCodes();
        return;
      case 'code-delete':
        if (!confirmInline(b)) return;
        await admin('delete_code', { id }); toast('Code removed'); await loadCodes();
        return;
      case 'copy-code': await navigator.clipboard.writeText(b.dataset.code).catch(() => {}); toast('Copied'); return;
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
  const f = e.target;
  cred = f.master.value ? { kind: 'master', value: f.master.value } : { kind: 'code', value: f.code.value.trim() };
  try {
    const r = await admin('login');
    if (cred.kind === 'master') sessionStorage.setItem(MASTER_KEY, cred.value);
    else localStorage.setItem(CODE_KEY, cred.value);
    unlock(r.role);
  } catch (ex) {
    $('#loginErr').textContent = ex.message;
  }
});
// Typing a master key makes the code field optional.
$('#loginForm').master.addEventListener('input', (e) => { $('#loginForm').code.required = !e.target.value; });

$('#codeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await admin('create_code', { label: e.target.label.value });
    $('#newCode').classList.remove('rs-hidden');
    $('#newCode').innerHTML = `<p class="rs-hint">Copy it now. It won't be shown again.</p>
      <div class="rs-code">${esc(r.code)}</div>
      <button class="rs-btn small primary" style="margin-top:8px" data-act="copy-code" data-code="${esc(r.code)}">Copy</button>`;
    e.target.reset();
    await loadCodes();
  } catch (ex) { toast(ex.message); }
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
$('#lockBtn').textContent = 'Sign out';

function unlock(r) {
  role = r || cred?.kind;
  $('#codesSection').classList.toggle('rs-hidden', role !== 'master');
  $('#loginForm').classList.add('rs-hidden');
  $('#adminApp').classList.remove('rs-hidden');
  $('#lockBtn').classList.remove('rs-hidden');
  load().catch((ex) => toast(ex.message));
}

if (cred) {
  admin('login').then((r) => unlock(r.role)).catch(() => {});
}
