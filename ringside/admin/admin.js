// Ringside agency page. An access code (made by the owner in the 4Leaf Admin app)
// belongs to one agency and can only manage that agency's roster. The code stays
// in localStorage, so a device signs in once until the owner turns the code off.
const CODE_KEY = 'ringside.admin.code';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

sessionStorage.removeItem('ringside.admin.master'); // old owner sign-in, no longer on the web
let code = localStorage.getItem(CODE_KEY) || '';

async function admin(action, payload = {}) {
  const res = await fetch('/api/ringside/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ringside-admin-code': code },
    body: JSON.stringify({ action, ...payload }),
  });
  const d = await res.json().catch(() => ({ ok: false, message: 'Network error' }));
  if (!d.ok) {
    if (['BAD_CODE', 'CODE_OFF', 'NO_AGENCY'].includes(d.error)) lock();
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
  code = '';
  localStorage.removeItem(CODE_KEY);
  $('#adminApp').classList.add('rs-hidden');
  $('#lockBtn').classList.add('rs-hidden');
  $('#loginForm').classList.remove('rs-hidden');
  $('#agencyTitle').textContent = "Manage your agency's roster";
}

async function load() {
  const d = await admin('agency_overview');
  const a = d.agency;
  $('#agencyTitle').textContent = `${a.name} [${a.tag}] · lead @${a.lead_handle}`;
  const link = a.join_code ? `${location.origin}/ringside?join=${a.join_code}` : '';
  $('#joinBox').innerHTML = a.join_code
    ? `<p>Creators join with this code: <code>${esc(a.join_code)}</code></p><p class="rs-hint">${esc(link)}</p>
       <div class="rs-row"><button class="rs-btn small" data-act="copy" data-text="${esc(link)}">Copy join link</button>
       <button class="rs-btn small" data-act="newcode">Make a new join code</button></div>`
    : '<p class="rs-hint">No join code yet.</p><button class="rs-btn small" data-act="newcode">Make a join code</button>';

  const name = (m) => { const p = m.rs_profiles || {}; return `@${esc(p.handle)}${p.display_name ? ' · ' + esc(p.display_name) : ''} <span class="rs-badge">${esc(p.league)}-League</span>`; };
  const pending = d.members.filter((m) => m.status === 'pending');
  const roster = d.members.filter((m) => m.status === 'approved');
  $('#pendingList').innerHTML = pending.length ? pending.map((m) => `
    <article class="rs-card"><div class="rs-card-foot"><div>${name(m)}<div class="rs-hint">asked ${esc(when(m.requested_at))}</div></div>
      <div class="rs-row"><button class="rs-btn small primary" data-act="approve" data-id="${m.profile_id}">Approve</button>
      <button class="rs-btn small danger" data-act="decline" data-id="${m.profile_id}">Decline</button></div></div></article>`).join('')
    : '<div class="rs-empty">Nobody is waiting.</div>';
  $('#rosterList').innerHTML = roster.length ? `<div class="rs-card" style="overflow-x:auto"><table>
    <tr><th>Creator</th><th>Role</th><th>Joined</th><th></th></tr>
    ${roster.map((m) => `<tr><td>${name(m)}</td><td>${m.role === 'lead' ? '<span class="rs-badge agency">Lead</span>' : 'Member'}</td><td>${esc(when(m.approved_at))}</td>
      <td>${m.role === 'lead' ? '' : `<button class="rs-btn small danger" data-act="remove" data-id="${m.profile_id}">Remove</button>`}</td></tr>`).join('')}
  </table></div>` : '<div class="rs-empty">No one on the roster yet.</div>';
  $('#matchList').innerHTML = d.matches.length ? `<div class="rs-card" style="overflow-x:auto"><table>
    <tr><th>Match</th><th>Status</th><th>Score</th><th>When</th></tr>
    ${d.matches.map((m) => `<tr><td><a href="/ringside/?match=${m.id}" target="_blank">@${esc(m.side_a_handle)} vs ${m.side_b_handle ? '@' + esc(m.side_b_handle) : 'open'}</a> <span class="rs-hint">${esc(m.format)} · ${esc(m.league)}</span></td>
      <td>${esc(m.status)}</td><td>${esc(m.score_a)} – ${esc(m.score_b)}</td><td>${esc(when(m.start_at))}</td></tr>`).join('')}
  </table></div>` : '<div class="rs-empty">No matches yet.</div>';
}

// Two-tap confirm without blocking dialogs.
function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1';
  const label = btn.textContent;
  btn.textContent = 'Tap again to confirm';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 3000);
  return false;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  try {
    let r;
    switch (b.dataset.act) {
      case 'copy': await navigator.clipboard.writeText(b.dataset.text).catch(() => {}); toast('Copied'); return;
      case 'approve': r = await admin('agency_review_member', { profile_id: id, decision: 'approve' }); break;
      case 'decline': r = await admin('agency_review_member', { profile_id: id, decision: 'decline' }); break;
      case 'remove': if (!confirmInline(b)) return; r = await admin('agency_remove_member', { profile_id: id }); break;
      case 'newcode': if (!confirmInline(b)) return; r = await admin('agency_new_join_code'); break;
      default: return;
    }
    toast(r.message || 'Done');
    await load();
  } catch (ex) { toast(ex.message); }
});

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  code = e.target.code.value.trim();
  try {
    await admin('login');
    localStorage.setItem(CODE_KEY, code);
    unlock();
  } catch (ex) {
    $('#loginErr').textContent = ex.message;
  }
});

$('#reloadBtn').addEventListener('click', () => load().catch((ex) => toast(ex.message)));
$('#lockBtn').addEventListener('click', lock);

function unlock() {
  $('#loginForm').classList.add('rs-hidden');
  $('#adminApp').classList.remove('rs-hidden');
  $('#lockBtn').classList.remove('rs-hidden');
  load().catch((ex) => toast(ex.message));
}

if (code) admin('login').then(unlock).catch(() => {});
