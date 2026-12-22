// 4Leaf Admin window. Every request goes to the 4Leaf Admin program on this PC, which
// signs in to 4leafsoftware.com and signs Leafious requests with the owner key.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const date = s => s ? new Date(s).toLocaleDateString() : '';
  const nice = iso => iso ? new Date(iso).toLocaleString() : '';
  const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round((n || 0) / 1024) + ' KB';
  const money = v => { const n = Number(v); return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const main = $('main');

  class Need extends Error {}

  async function local(path, opts = {}) {
    const headers = Object.assign({ 'X-4Leaf': window.LOCAL_SECRET }, opts.json !== undefined ? { 'Content-Type': 'application/json' } : {}, opts.headers || {});
    let r;
    try { r = await fetch(path, { method: opts.method || (opts.json !== undefined || opts.body ? 'POST' : 'GET'), headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body }); }
    catch { throw new Error('4Leaf Admin stopped running in the background, so this window can\'t load anything. Close this window and open 4Leaf Admin again from its desktop icon.'); }
    if (opts.raw && r.ok) return r;
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && ['needlogin', 'needkey', 'needringside', 'needstatdrop'].includes(j.error)) throw new Need(j.error);
    if (!r.ok || j.ok === false) { const e = new Error(j.message || j.error || ('Error ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  const store = (path, opts) => local('/local/store' + path, opts);
  const leaf = (action, data) => local('/local/leafious/call', { json: { action, data: data || {} } });
  const open = url => local('/local/open', { json: { url } }).catch(() => {});

  // ---------- products (from the website's products.js, so new ones show up by themselves) ----------
  let PRODUCTS = [], CONFIG = {}, STATUS = null;
  async function readSiteFile(name, key) {
    const text = await (await local('/local/site/' + name, { raw: true })).text();
    const w = {}; new Function('window', text)(w); return w[key];
  }
  async function loadProducts() {
    const [pr, cf] = await Promise.allSettled([readSiteFile('products.js', 'PRODUCTS'), readSiteFile('config.js', 'SITE')]);
    PRODUCTS = (pr.status === 'fulfilled' && pr.value) || [];
    CONFIG = (cf.status === 'fulfilled' && cf.value) || {};
    if (!PRODUCTS.length) PRODUCTS = [{ id: 'leafious', name: 'Leafious', icon: '⚡' }, { id: 'gearleaf', name: 'Gearleaf', icon: '🔧' }];
  }
  function isLive(p) {
    if (STATUS && STATUS.products && STATUS.products[p.id]) return STATUS.products[p.id].live;
    if (p.liveSwitch) return !!CONFIG[p.liveSwitch];
    return p.status !== 'soon';
  }
  const pill = p => isLive(p) && p.status !== 'soon' ? '<span class="pill live">' + (p.status === 'beta' ? 'Beta' : 'Live') + '</span>' : '<span class="pill off">Soon</span>';

  // ---------- tabs ----------
  const OLD_TABS = { store: 'payments' }; // tabs renamed in 1.3.0
  let current = OLD_TABS[location.hash.slice(1)] || location.hash.slice(1) || 'home';
  let ARG = ''; // optional detail for the next page, e.g. which program to preselect
  function drawTabs() {
    const b = (id, icon, name, extra) => '<button data-tab="' + esc(id) + '"' + (id === current ? ' class="on"' : '') + '><span>' + icon + '</span><span>' + esc(name) + '</span>' + (extra || '') + '</button>';
    $('tabs').innerHTML = b('home', '🏠', 'Home') + b('customers', '🔎', 'Find a customer') +
      '<div class="group">Programs</div>' + PRODUCTS.map(p => b(p.id, esc(p.icon || '•'), p.name, pill(p))).join('') + (PRODUCTS.some(p => p.id === 'ringside') ? '' : b('ringside', '🥊', 'Ringside')) +
      '<div class="group">Business</div>' + b('payments', '💳', 'PayPal') + b('prices', '🏷️', 'Prices') + b('free', '🎁', 'Free access') + b('taxes', '🧾', 'Taxes') + b('activity', '📜', 'Activity log');
  }
  $('tabs').onclick = e => { const t = e.target.closest('[data-tab]'); if (t) go(t.dataset.tab); };
  function go(id, arg) { current = OLD_TABS[id] || id; ARG = arg || ''; location.hash = current; drawTabs(); render(); }
  // Any button with data-go="tab" (and optional data-arg) jumps to that tab.
  document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.dataset.go, g.dataset.arg); } });

  let STAMP = 0;
  function drawStamp() {
    if (!STAMP) { $('stamp').textContent = ''; return; }
    const mins = Math.floor((Date.now() - STAMP) / 60000);
    $('stamp').textContent = 'Data on screen: ' + (mins < 1 ? 'just loaded' : mins === 1 ? '1 minute old' : mins + ' minutes old');
    $('stamp').className = 'small ' + (mins >= 10 ? 'warn' : 'muted');
  }
  setInterval(drawStamp, 30000);

  async function render() {
    const id = current, view = VIEWS[id] || productView;
    main.innerHTML = '<p class="muted">Loading…</p>';
    TOUCHED = [];
    try {
      await view(id);
      if (id === current) { STAMP = Math.min(Date.now(), ...TOUCHED); drawStamp(); }
    }
    catch (e) {
      if (id !== current) return;
      if (e instanceof Need && e.message === 'needlogin') return storeLogin();
      if (e instanceof Need && e.message === 'needkey') return keyUnlock();
      if (e instanceof Need && e.message === 'needringside') return ringsideUnlock();
      if (e instanceof Need && e.message === 'needstatdrop') return statdropUnlock();
      main.innerHTML = '<div class="notice err">' + esc(e.message) + '</div><button class="btn ghost" id="retry">Try again</button>';
      $('retry').onclick = render;
    }
  }
  function msg(el, text, err) { el.hidden = !text; el.textContent = text || ''; el.className = 'notice' + (err ? ' err' : ''); }
  function busy(btn, out, fn) {
    btn.onclick = async () => {
      btn.disabled = true; msg(out, '');
      try { await fn(); } catch (e) { if (e instanceof Need) render(); else msg(out, e.message, true); } finally { btn.disabled = false; }
    };
  }

  // ---------- confirm and question boxes (instead of the browser's plain pop-ups) ----------
  // ask({ title, text, ok, danger, type, check }) resolves to { checked } when confirmed, or null.
  //   type: a word the owner must type to confirm (for things that can't be undone)
  //   check: a checkbox label, e.g. "Also cancel PayPal billing"
  function ask(o) {
    return new Promise(resolve => {
      const box = document.createElement('div');
      box.className = 'modal-back';
      box.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h2>' + esc(o.title) + '</h2>' + (o.text ? '<p>' + o.text + '</p>' : '') +
        (o.check ? '<label class="small" style="display:flex;gap:.5rem;align-items:flex-start;margin:.4rem 0"><input type="checkbox" id="mq-check"' + (o.checked ? ' checked' : '') + '><span>' + esc(o.check) + '</span></label>' : '') +
        (o.type ? '<label class="field"><span>Type <b class="mono">' + esc(o.type) + '</b> to confirm</span><input id="mq-type" autocomplete="off" spellcheck="false"></label>' : '') +
        (o.select ? '<label class="field">' + esc(o.label || '') + '<select id="mq-in">' + o.select.map(([v, n]) => '<option value="' + esc(v) + '"' + (String(v) === String(o.value == null ? '' : o.value) ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>' : '') +
        (o.input != null ? '<label class="field">' + esc(o.label || '') + '<input id="mq-in" value="' + esc(o.input) + '"' + (o.inputType ? ' type="' + esc(o.inputType) + '"' : '') + '></label>' : '') +
        '<div class="row" style="justify-content:flex-end;margin-top:.8rem"><button class="btn ghost" id="mq-no" type="button">Cancel</button><button class="btn' + (o.danger ? ' danger' : '') + '" id="mq-ok" type="button">' + esc(o.ok || 'OK') + '</button></div></div>';
      document.body.appendChild(box);
      const okBtn = box.querySelector('#mq-ok'), typed = box.querySelector('#mq-type'), inp = box.querySelector('#mq-in');
      const close = v => { box.remove(); document.removeEventListener('keydown', key); resolve(v); };
      const sync = () => { if (typed) okBtn.disabled = typed.value.trim().toLowerCase() !== String(o.type).toLowerCase(); };
      const key = e => { if (e.key === 'Escape') close(null); if (e.key === 'Enter' && !okBtn.disabled) okBtn.click(); };
      if (typed) { typed.oninput = sync; sync(); }
      box.querySelector('#mq-no').onclick = () => close(null);
      box.onclick = e => { if (e.target === box) close(null); };
      okBtn.onclick = () => close({ checked: !!(box.querySelector('#mq-check') || {}).checked, value: inp ? inp.value : undefined });
      document.addEventListener('keydown', key);
      (typed || inp || okBtn).focus();
    });
  }
  // askText asks for one value; resolves to the text, or null when cancelled.
  const askText = async (title, label, value, text) => { const r = await ask({ title, label, input: value == null ? '' : String(value), text, ok: 'Save' }); return r ? r.value : null; };
  const copy = async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };

  // ---------- one-time unlocks ----------
  function storeLogin() {
    main.innerHTML = '<h1>Sign in once</h1><div class="panel" style="max-width:520px"><p class="muted small">Type your 4Leaf owner password. It opens the store and Tax & Compliance. This app remembers it on this PC, locked to your Windows account, so you won\'t need it again.</p>' +
      '<label class="field">Owner password<input id="pw" type="password" autofocus></label><div id="m" hidden></div><button class="btn" id="go">Sign in</button></div>';
    const goBtn = $('go');
    $('pw').onkeydown = e => { if (e.key === 'Enter') goBtn.click(); };
    busy(goBtn, $('m'), async () => { await local('/local/store-login', { json: { password: $('pw').value } }); render(); });
  }
  function keyUnlock() {
    main.innerHTML = '<h1>Unlock Leafious once</h1><div class="panel" style="max-width:640px"><p class="muted small">Leafious settings are signed with your owner key, and it wasn\'t found on this PC. Pick your Leafious owner key file (in <b>Desktop\\4Leaf KEY BACKUP - move to USB</b>, named like owner-signing-key-….json). This app remembers it on this PC, locked to your Windows account, so you won\'t need to pick it again. It is never sent anywhere.</p>' +
      '<label class="field">Owner key file<input id="kf" type="file"></label><label class="field">…or paste the key<textarea id="kt" spellcheck="false"></textarea></label><div id="m" hidden></div><button class="btn" id="go">Unlock</button></div>';
    busy($('go'), $('m'), async () => {
      const text = $('kf').files[0] ? await $('kf').files[0].text() : $('kt').value;
      await local('/local/leafious/key', { json: { text } }); render();
    });
  }

  function ringsideUnlock() {
    main.innerHTML = '<h1>Unlock Ringside once</h1><div class="panel" style="max-width:600px"><p class="muted small">Ringside has its own master key, separate from the store (the Cloudflare secret RINGSIDE_ADMIN_PASSWORD). Click the button and this app reads it from ringside-secrets.txt on your Desktop. It remembers it on this PC, locked to your Windows account, so you won\'t need to do this again.</p>' +
      '<div id="m" hidden></div><button class="btn" id="go">Unlock Ringside</button>' +
      '<details style="margin-top:14px"><summary class="muted small">Or paste the key</summary><label class="field">Ringside master key<input id="rk" type="password" autocomplete="off"></label><button class="btn ghost" id="go2">Unlock with this key</button></details></div>';
    busy($('go'), $('m'), async () => { await local('/local/ringside/key', { json: { key: '' } }); render(); });
    busy($('go2'), $('m'), async () => { await local('/local/ringside/key', { json: { key: $('rk').value } }); render(); });
  }

  // ---------- shared pieces ----------
  // Answers are kept for a few minutes so switching tabs is instant. "Refresh" clears them.
  const CACHE = {};
  // TOUCHED collects when each answer used by the current page was fetched, so the sidebar
  // can say how old the numbers on screen are.
  let TOUCHED = [];
  function cached(key, fn, ms = 180000) {
    const c = CACHE[key];
    if (c && Date.now() - c.at < ms) { TOUCHED.push(c.at); return c.p; }
    const p = fn().catch(e => { delete CACHE[key]; throw e; });
    CACHE[key] = { at: Date.now(), p };
    TOUCHED.push(CACHE[key].at);
    return p;
  }
  const forget = (...keys) => keys.forEach(k => delete CACHE[k]);
  async function status() {
    const first = !STATUS;
    STATUS = await cached('status', () => store('/admin/status'), 600000);
    if (first) drawTabs();
    return STATUS;
  }
  const freeDownloads = () => cached('freedl', () => store('/admin/free-downloads'));
  const releases = () => cached('releases', () => store('/admin/releases'));
  const freeCodes = () => cached('freecodes', () => store('/admin/free-licenses'));
  function head(p) {
    const links = [];
    const page = p.storePage || (p.link && p.link.href) || null;
    if (page) links.push('<button class="btn ghost sm" data-open="' + esc(page.startsWith('http') ? page : 'https://4leafsoftware.com' + page) + '">Open its page</button>');
    if (p.patchNotes) links.push('<button class="btn ghost sm" data-open="https://4leafsoftware.com/patch-notes.html#' + esc(p.id) + '">Patch notes</button>');
    return '<div class="head"><span class="icon">' + esc(p.icon || '') + '</span><div><h1>' + esc(p.name) + ' ' + pill(p) + '</h1><div class="muted small">' +
      esc([p.category, (p.platforms || []).join(', ')].filter(Boolean).join(' · ')) + '</div></div><div class="row" style="margin-left:auto">' + links.join('') + '</div></div>';
  }
  main.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (o) { e.preventDefault(); open(o.dataset.open); } });

  function freeDownloadsPanel(rows, title) {
    return '<div class="panel"><h2>' + (title || 'Free downloads') + '</h2><p class="muted small">People who went through the free checkout and accepted the Terms and Privacy Policy before downloading. Newest first.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Program</th><th>Who</th><th>Country</th></tr></thead><tbody>' +
      (rows.map(x => '<tr><td>' + esc(date(x.agreed_at)) + '</td><td>' + esc(x.product_id) + ' <span class="muted small">' + esc(x.platform) + (x.version ? ' ' + esc(x.version) : '') + '</span></td><td>' +
        esc(x.name || '') + ' <span class="muted small">' + esc(x.email) + '</span></td><td>' + esc(x.country || '') + '</td></tr>').join('') || '<tr><td colspan="4" class="muted">None yet</td></tr>') +
      '</tbody></table></div></div>';
  }

  // ---------- Home: everything that needs you, on one page ----------
  const thisMonth = () => { const n = new Date(), y = n.getFullYear(), m = n.getMonth() + 1; return [y + '-' + pad2(m) + '-01', y + '-' + pad2(m) + '-' + pad2(new Date(y, m, 0).getDate())]; };
  const daysUntil = d => Math.ceil((new Date(d + 'T23:59:59').getTime() - Date.now()) / 864e5);
  const leafState = () => cached('leafstate', () => leaf('getState'));
  const leafSubs = () => cached('leafsubs', () => leaf('listSubscribers'));
  const leafDevs = () => cached('leafdevs', () => leaf('listDevices'));
  const rsOverview = () => cached('rsov', () => rs('overview', { match_status: 'active' }));
  const leafCfg = st => { try { const e = JSON.parse(st.config); return JSON.parse(new TextDecoder().decode(b64d(e.payload))); } catch { return {}; } };

  async function homeView() {
    document.title = '4Leaf Admin';
    main.innerHTML = '<h1>Home</h1><p class="muted">What needs you, and how things are going. Click any item to go there.</p>' +
      '<div id="h-safety"></div><div class="panel"><h2>Needs attention</h2><ul class="todo" id="h-todo"><li class="muted">Checking…</li></ul></div>' +
      '<div class="panel"><h2>This month</h2><div class="cards" id="h-cards"><p class="muted">Loading…</p></div></div>' +
      '<div class="panel"><h2>Quick actions</h2><div class="row">' +
      '<button class="btn ghost sm" data-go="free">🎁 Give free access</button><button class="btn ghost sm" data-go="customers">🔎 Find a customer</button>' +
      '<button class="btn ghost sm" data-go="prices">🏷️ Change a price</button><button class="btn ghost sm" data-go="taxes">🧾 Taxes</button><button class="btn ghost sm" data-go="activity">📜 What did I change?</button></div></div>';
    const todo = [], add = (level, text, goTo, arg) => todo.push({ level, text, goTo, arg });
    const [from, to] = thisMonth();
    const [safety, s, tax, ls, ldev, ro, lst] = await Promise.allSettled([
      local('/local/safety'), status(), cached('home-tax', () => store('/admin/tax/center?' + new URLSearchParams({ from, to, program: 'all' }))),
      leafState(), leafDevs(), rsOverview(), local('/local/state')]);
    const needLogin = [s, tax, ro].some(r => r.status === 'rejected' && r.reason instanceof Need && r.reason.message === 'needlogin');
    if (needLogin) return storeLogin();

    if (safety.status === 'fulfilled' && safety.value.found.length) {
      $('h-safety').innerHTML = '<div class="notice err"><b>⚠️ Keys or passwords are sitting on your Desktop.</b> Anyone using this PC, a cloud sync or a screen share can see them. Move them to a USB stick or a password manager, then delete them from the Desktop.<ul class="small">' +
        safety.value.found.map(f => '<li class="mono">' + esc(f.path) + (f.dir ? ' (folder)' : '') + '</li>').join('') + '</ul><span class="muted small">This only looks at file names. Nothing is opened or sent anywhere.</span></div>';
    }
    if (s.status === 'fulfilled') {
      const st = s.value;
      if (st.paypal !== 'connected') add('bad', 'The website store can\'t reach PayPal: ' + st.paypal, 'payments');
      else if (!st.webhook) add('bad', 'PayPal payment alerts aren\'t connected, so renewals and refunds won\'t reach the store.', 'payments');
      if (!st.downloads_storage) add('warn', 'Download storage isn\'t set up, so buyers can\'t download programs.', 'payments');
    } else add('bad', 'Couldn\'t load the store: ' + s.reason.message);
    if (tax.status === 'fulfilled') {
      const d = tax.value;
      const open = d.disputes.filter(x => !/RESOLVED|CLOSED/i.test(x.status || ''));
      if (open.length) add('bad', open.length + ' open PayPal dispute(s). Answer them in PayPal\'s Resolution Center.', 'taxes');
      const due = d.filings.filter(f => f.status !== 'done' && f.status !== 'not_needed' && f.due_date && daysUntil(f.due_date) <= 30)
        .sort((a, b) => a.due_date.localeCompare(b.due_date));
      for (const f of due) { const n = daysUntil(f.due_date); add(n < 0 ? 'bad' : 'warn', f.form + ' (' + f.period + ') ' + (n < 0 ? 'was due ' + -n + ' days ago' : n === 0 ? 'is due today' : 'is due in ' + n + ' days') + ', ' + date(f.due_date + 'T12:00:00'), 'taxes', 'forms'); }
      if (!d.filings.length) add('warn', 'Your tax deadlines aren\'t on the checklist yet. Add the usual ones in one click.', 'taxes', 'forms');
      const t = d.totals;
      $('h-cards').innerHTML = card('Money in', cts(t.gross_receipts), t.sales + ' payment' + (t.sales === 1 ? '' : 's')) + card('Kept after fees and refunds', '<b>' + cts(t.net_income) + '</b>', cts(t.merchant_fees) + ' PayPal fees') +
        card('Sales tax collected', cts(t.sales_tax), 'Owed to Illinois') +
        (s.status === 'fulfilled' ? card('Licenses sold (all time)', esc(s.value.licenses), esc(s.value.free_licenses || 0) + ' free codes given') + card('Free downloads (all time)', esc(s.value.free_downloads || 0), 'Terms accepted') : '') +
        (ldev.status === 'fulfilled' ? (() => { const dv = ldev.value.devices || [], on = dv.filter(x => x.last && Date.now() - new Date(x.last).getTime() < 20 * 60e3).length; return card('Leafious devices', dv.length, on + ' online now'); })() : '');
    } else { $('h-cards').innerHTML = '<p class="bad">' + esc(tax.reason.message) + '</p>'; }
    if (ls.status === 'fulfilled') {
      const cfg = leafCfg(ls.value), env = cfg.env === 'live' ? 'live' : 'sandbox', pp = (ls.value.paypal || {})[env] || {};
      if (cfg.mode && cfg.mode !== 'unlimited') {
        if (!pp.clientId) add('bad', 'Leafious asks people to pay, but no PayPal ' + env + ' keys are saved.', 'payments');
        else if (!pp.webhookId) add('warn', 'Leafious PayPal payment alerts (' + env + ') are off.', 'payments');
        if (env === 'sandbox') add('warn', 'Leafious is taking TEST money (Sandbox). Switch to Live on the PayPal page when you\'re ready.', 'payments');
      }
    } else if (ls.reason instanceof Need) add('warn', 'Leafious is locked on this PC. Unlock it once with your owner key file.', 'leafious');
    if (ro.status === 'rejected' && ro.reason instanceof Need && ro.reason.message === 'needringside') add('info', 'Ringside is locked on this PC. Open the Ringside tab and click Unlock once.', 'ringside');
    if (ro.status === 'fulfilled') {
      const o = ro.value;
      if (o.pending.length) add('warn', o.pending.length + ' Ringside agency application(s) waiting for you.', 'ringside');
      const disp = o.matches.filter(m => m.status === 'disputed').length;
      if (disp) add('warn', disp + ' disputed Ringside match(es) to settle.', 'ringside');
    }
    if (UPDATE && UPDATE.available) add('warn', '4Leaf Admin ' + UPDATE.latest.version + ' is out. Click "Update now" at the left.');
    if (lst.status === 'fulfilled' && !lst.value.statdrop) add('info', 'Statdrop master control isn\'t unlocked on this PC yet.', 'statdrop');
    const order = { bad: 0, warn: 1, info: 2 };
    todo.sort((a, b) => order[a.level] - order[b.level]);
    $('h-todo').innerHTML = todo.map(t => '<li class="' + t.level + '">' + (t.goTo ? '<a href="#" data-go="' + esc(t.goTo) + '" data-arg="' + esc(t.arg || '') + '">' + esc(t.text) + '</a>' : esc(t.text)) + '</li>').join('') ||
      '<li class="ok">All clear. Nothing needs you right now.</li>';
  }

  // ---------- Find a customer: one search across every program ----------
  async function customersView() {
    document.title = '4Leaf Admin · Find a customer';
    main.innerHTML = '<h1>Find a customer</h1><p class="muted">Type an email, a name or a license key. Searches the store (every program), Leafious, payments, free downloads and Terms agreements at once.</p>' +
      '<div class="panel"><div class="row"><input id="c-q" placeholder="name@example.com, Mike, GL-ABCDE…" style="flex:1;min-width:260px" value="' + esc(ARG) + '"><button class="btn" id="c-go">Search</button></div><div id="c-m" hidden></div></div><div id="c-out"></div>';
    const run = async () => {
      const q = $('c-q').value.trim();
      if (q.length < 3) throw new Error('Type at least 3 letters.');
      ARG = q;
      $('c-out').innerHTML = '<p class="muted">Searching…</p>';
      const lq = q.toLowerCase();
      const [st, lf] = await Promise.allSettled([store('/admin/customer?q=' + encodeURIComponent(q)), leafSubs()]);
      if (st.status === 'rejected' && st.reason instanceof Need) throw st.reason;
      const r = st.status === 'fulfilled' ? st.value : { licenses: [], payments: [], downloads: [], consents: [] };
      const lsubs = lf.status === 'fulfilled' ? (lf.value.subscribers || []).filter(x => [x.key, x.email, x.name, x.note, x.subscriptionId].some(v => v && String(v).toLowerCase().includes(lq))) : [];
      const keyRows = r.licenses.map(l => {
        const billing = l.subscription_id && /ACTIVE|SUSPENDED/i.test(l.subscription_status || '');
        return '<tr><td><b>' + esc(l.program_name) + '</b></td><td class="mono">' + esc(l.license_key) + '</td><td>' + esc(l.customer_name || '') + ' <span class="muted small">' + esc(l.customer_email) + '</span>' + (l.note ? '<br><span class="muted small">' + esc(l.note) + '</span>' : '') + '</td><td>' +
          (l.source === 'free' ? 'Free code' : 'Bought ' + esc(date(l.purchased_at))) + '</td><td>' + esc(l.status) + (l.subscription_id ? '<br><span class="muted small">Billing: ' + esc((l.subscription_status || '').toLowerCase()) + '</span>' : '') + '</td><td>' + esc(l.pcs) + '</td><td>' +
          (l.source === 'free' && l.status === 'active' ? '<button class="btn ghost sm" data-free-off="' + esc(l.license_key) + '">Turn off</button> ' : '') +
          (billing ? '<button class="btn ghost sm" data-cancel="' + esc(l.license_key) + '">Cancel billing</button>' : '') + '</td></tr>';
      }).concat(lsubs.map((x, i) => '<tr><td><b>Leafious</b></td><td class="mono">' + esc(x.key) + '</td><td>' + esc([x.name, x.email, x.note].filter(Boolean).join(' · ') || 'No name') + '</td><td>' + esc(x.plan || (x.subscriptionId ? 'Subscription' : 'Free key')) + '</td><td>' +
        (x.revoked ? '<span class="bad">turned off</span>' : esc(x.status || '')) + (x.activeUntil ? '<br><span class="muted small">until ' + esc(date(x.activeUntil)) + '</span>' : '') + '</td><td>' + esc((x.devices || []).length) + '</td><td>' + leafActionSelect(x, 'c-' + i) + '</td></tr>'));
      const tbl = (title, headers, rows, empty) => '<div class="panel"><h2>' + title + '</h2><div class="table-wrap"><table><thead><tr>' + headers.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="' + headers.length + '" class="muted">' + empty + '</td></tr>') + '</tbody></table></div></div>';
      $('c-out').innerHTML = (st.status === 'rejected' ? '<div class="notice err">Store search failed: ' + esc(st.reason.message) + '</div>' : '') + (lf.status === 'rejected' && !(lf.reason instanceof Need) ? '<div class="notice err">Leafious search failed: ' + esc(lf.reason.message) + '</div>' : '') +
        (lf.status === 'rejected' && lf.reason instanceof Need ? '<div class="notice">Leafious keys weren\'t searched because Leafious is locked on this PC. <a href="#" data-go="leafious">Unlock it</a>.</div>' : '') +
        tbl('Keys and licenses', ['Program', 'Key', 'Who', 'How they got it', 'Status', 'Devices', ''], keyRows, 'No keys match.') +
        tbl('Payments', ['Date', 'Program', 'Type', 'Total', 'Email', 'PayPal ID'], r.payments.map(x => '<tr><td>' + esc(date(x.date)) + '</td><td>' + esc(x.program_name) + ' <span class="muted small">' + esc(x.plan_type || '') + '</span></td><td>' + esc(x.kind) + '</td><td class="num">' + cts((x.kind === 'refund' ? -1 : 1) * x.gross_amount) + '</td><td>' + esc(x.customer_email || '') + '</td><td class="mono small">' + esc(x.paypal_transaction_id) + '</td></tr>'), 'No payments match.') +
        tbl('Free downloads', ['Date', 'Program', 'Who', 'Country'], r.downloads.map(x => '<tr><td>' + esc(date(x.agreed_at)) + '</td><td>' + esc(x.product_id) + ' <span class="muted small">' + esc(x.platform) + ' ' + esc(x.version || '') + '</span></td><td>' + esc(x.name || '') + ' <span class="muted small">' + esc(x.email) + '</span></td><td>' + esc(x.country || '') + '</td></tr>'), 'No free downloads match.') +
        tbl('Terms agreed at checkout', ['Date', 'Program', 'Plan', 'Email or key'], r.consents.map(x => '<tr><td>' + esc(nice(x.agreed_at)) + '</td><td>' + esc(x.product_id) + '</td><td>' + esc([x.plan, x.price].filter(Boolean).join(' $')) + '</td><td class="small">' + esc(x.email || x.license_key || x.subscription_id || '') + '</td></tr>'), 'None.');
      wireLeafActions($('c-out'), lsubs, () => { forget('leafsubs'); return run(); }, $('c-m'));
    };
    busy($('c-go'), $('c-m'), run);
    $('c-q').onkeydown = e => { if (e.key === 'Enter') $('c-go').click(); };
    $('c-out').addEventListener('click', async e => {
      const off = e.target.closest('[data-free-off]'), can = e.target.closest('[data-cancel]');
      try {
        if (off) {
          if (!await ask({ title: 'Turn off ' + off.dataset.freeOff + '?', text: 'The program stops accepting this code.', ok: 'Turn off', danger: true })) return;
          await store('/admin/free-licenses/revoke', { json: { license_key: off.dataset.freeOff } }); forget('freecodes'); msg($('c-m'), 'Code turned off.'); await run();
        }
        if (can) {
          if (!await ask({ title: 'Cancel PayPal billing?', text: 'PayPal stops charging for Updates &amp; Priority Support on <b class="mono">' + esc(can.dataset.cancel) + '</b>. Their license keeps working, and they keep updates until the paid time runs out.', ok: 'Cancel billing', danger: true })) return;
          const r = await store('/admin/licenses/cancel-billing', { json: { license_key: can.dataset.cancel } }); msg($('c-m'), 'Billing cancelled (PayPal says: ' + String(r.status || '').toLowerCase() + ').'); await run();
        }
      } catch (err) { if (err instanceof Need) render(); else msg($('c-m'), err.message, true); }
    });
    if (ARG) $('c-go').click(); else $('c-q').focus();
  }

  // ---------- PayPal: one page for every program ----------
  async function paymentsView() {
    document.title = '4Leaf Admin · PayPal';
    main.innerHTML = '<h1>PayPal</h1><p class="muted">One PayPal business account takes the money for every program. Set it up here once.</p><div id="m" hidden></div>' +
      '<div class="panel"><h2>1. Your PayPal app keys</h2><p class="muted small">Paste the Client ID and Secret of your PayPal app (developer.paypal.com → Apps &amp; Credentials, top switch on <b>Live</b> for real money). Saving checks them with PayPal and turns on payment alerts. ' +
      'Leafious and the website store (Gearleaf and the rest) both use these keys, unless Cloudflare has its own PAYPAL_CLIENT_ID set.</p>' +
      '<table class="kv"><tbody id="pp-status"><tr><td colspan="2" class="muted">Loading…</td></tr></tbody></table>' +
      '<div class="grid-2" style="margin-top:.8rem"><label class="field">Which<select id="p-env"><option value="live">Live (real money)</option><option value="sandbox">Sandbox (test money)</option></select></label><label class="field">Client ID<input id="p-id" autocomplete="off" spellcheck="false"></label></div>' +
      '<label class="field">Secret<input id="p-secret" type="password" autocomplete="off"></label><div id="p-m" hidden></div><button class="btn" id="p-save">Save PayPal keys</button></div>' +
      '<div class="panel"><h2>2. Real money or test money</h2><p class="muted small">Leafious can switch between Live and Sandbox here. The website store follows the PAYPAL_ENV setting on Cloudflare (now: <b id="store-env">…</b>).</p>' +
      '<div class="row"><label class="field inline">Leafious takes<select id="l-env"><option value="live">Live (real money)</option><option value="sandbox">Sandbox (test money)</option></select></label><button class="btn ghost sm" id="l-env-save">Save</button></div><div id="e-m" hidden></div></div>' +
      '<div class="panel"><h2>3. Payment alerts</h2><p class="muted small">Alerts let sales, renewals and refunds reach the store and the tax ledger on their own. Safe to click again.</p>' +
      '<div class="row"><button class="btn ghost sm" id="connect">Connect payment alerts (store)</button><button class="btn ghost sm" data-open="https://www.paypal.com/businessmanager">Open PayPal</button></div><div id="a-m" hidden></div></div>' +
      '<p class="muted small">Prices live on the <a href="#" data-go="prices">Prices</a> page.</p>';
    let state = null;
    const [s, ls] = await Promise.allSettled([status(), leafState()]);
    if (s.status === 'rejected' && s.reason instanceof Need) throw s.reason;
    const draw = () => {
      const rows = [];
      if (s.status === 'fulfilled') {
        const st = s.value;
        $('store-env').textContent = st.paypal_env === 'live' ? 'Live' : 'Sandbox';
        rows.push(['Website store', (st.paypal === 'connected' ? '<span class="ok">connected</span>' : '<span class="bad">' + esc(st.paypal) + '</span>') + ' (' + esc(st.paypal_env) + ') · alerts ' + (st.webhook ? '<span class="ok">on</span>' : '<span class="bad">off</span>') +
          ' · downloads ' + (st.downloads_storage ? '<span class="ok">ready</span>' : '<span class="bad">not set up</span>')]);
      } else rows.push(['Website store', '<span class="bad">' + esc(s.reason.message) + '</span>']);
      if (state) {
        const cfg = leafCfg(state), pl = state.paypal || {};
        for (const w of ['live', 'sandbox']) {
          const p = pl[w] || {}, n = Object.keys(p.planmap || {}).filter(k => !k.includes('@')).length;
          rows.push(['Leafious ' + (w === 'live' ? 'Live' : 'Sandbox'), !p.clientId ? '<span class="bad">no keys</span>' : '<span class="ok">keys saved</span> · alerts ' + (p.webhookId ? '<span class="ok">on</span>' : '<span class="bad">off</span>') + ' · prices sent: ' + (n ? '<span class="ok">' + n + '</span>' : '<span class="bad">none</span>') + (cfg.env === w ? ' · <b>in use</b>' : '')]);
        }
        $('l-env').value = cfg.env === 'live' ? 'live' : 'sandbox';
      } else rows.push(['Leafious', '<span class="warn">locked on this PC.</span> <a href="#" data-go="leafious">Unlock it</a> to see or change its PayPal keys.']);
      $('pp-status').innerHTML = rows.map(([a, b]) => '<tr><td>' + a + '</td><td>' + b + '</td></tr>').join('');
    };
    if (ls.status === 'fulfilled') state = ls.value;
    draw();
    const refresh = async () => { forget('leafstate', 'status'); STATUS = null; state = await leafState(); try { await status(); } catch { } draw(); };
    busy($('p-save'), $('p-m'), async () => {
      const env = $('p-env').value, clientId = $('p-id').value.trim(), secret = $('p-secret').value.trim();
      if (!clientId || !secret) throw new Error('Paste both the Client ID and the Secret.');
      await leaf('setPaypal', { env, clientId, secret });
      $('p-id').value = ''; $('p-secret').value = '';
      await refresh(); msg($('p-m'), 'PayPal ' + env + ' keys saved and checked with PayPal.' + (state && ((state.paypal || {})[env] || {}).planmap ? '' : ' Next: open Prices and click Save so Leafious\'s prices reach PayPal.'));
    });
    busy($('l-env-save'), $('e-m'), async () => {
      if (!state) throw new Error('Unlock Leafious first.');
      const env = $('l-env').value, cfg = leafCfg(state);
      if (cfg.env === env) return msg($('e-m'), 'Already set to ' + env + '.');
      if (cfg.mode && cfg.mode !== 'unlimited') {
        const pp = (state.paypal || {})[env] || {};
        if (!pp.clientId) throw new Error('Save the PayPal ' + env + ' keys first (step 1), or people won\'t be able to pay.');
        if (!(cfg.plans || []).every(p => { const m = (pp.planmap || {})[p.id]; return m && m.paypalPlanId && m.price === p.price && m.interval === p.interval; }))
          await leaf('syncPlans', { env, plans: cfg.plans || [] });
      }
      if (env === 'live' && !await ask({ title: 'Switch Leafious to real money?', text: 'From the next check-in, people who subscribe in Leafious pay real money through PayPal Live.', ok: 'Switch to Live' })) return;
      await publishLeafious({ ...cfg, env });
      await refresh(); msg($('e-m'), 'Leafious now takes ' + (env === 'live' ? 'real money (Live).' : 'test money (Sandbox).'));
    });
    busy($('connect'), $('a-m'), async () => { msg($('a-m'), 'Connecting…'); await store('/admin/connect-paypal', { json: {} }); forget('status'); STATUS = null; await status(); draw(); msg($('a-m'), 'PayPal payment alerts are connected.'); });
  }

  // Leafious settings are a signed file; this saves a new one (the app signs it with the owner key).
  async function publishLeafious(next) {
    const now = new Date();
    next = { ...next, v: next.v || 1, seq: Math.max(now.getTime(), (next.seq || 0) + 1), issued: now.toISOString() };
    await local('/local/leafious/publish', { body: JSON.stringify(next), headers: { 'Content-Type': 'application/json' } });
    forget('leafstate');
  }

  // ---------- Prices: every program, one Save each ----------
  async function pricesView() {
    document.title = '4Leaf Admin · Prices';
    main.innerHTML = '<h1>Prices</h1><p class="muted">Change a price and click Save. PayPal is updated in the same step. New buyers pay the new price; people who already pay keep theirs.</p><div id="pr-store"><p class="muted">Loading…</p></div><div id="pr-leaf"></div>' +
      '<p class="muted small">Putting a program on sale (or taking it off) is still a switch in the website\'s config.js. Ask Claude to "put Gearleaf on sale".</p>';
    const [s, ls] = await Promise.allSettled([status(), leafState()]);
    if (s.status === 'rejected') { if (s.reason instanceof Need) throw s.reason; $('pr-store').innerHTML = '<div class="notice err">' + esc(s.reason.message) + '</div>'; }
    else {
      const prods = Object.entries(s.value.products);
      $('pr-store').innerHTML = prods.map(([id, p]) => '<div class="panel"><h2>' + esc(p.name) + ' ' + (p.live ? '<span class="pill live">On sale</span>' : '<span class="pill off">Not on sale yet</span>') + '</h2>' +
        '<div class="grid-2"><label class="field">Lifetime license ($, one time)<input data-p="' + esc(id) + '" data-f="lifetime" inputmode="decimal" value="' + esc(p.lifetime_price) + '"></label>' +
        '<label class="field">Updates &amp; Priority Support ($ per ' + esc(String(p.updates_interval || 'YEAR').toLowerCase()) + ')<input data-p="' + esc(id) + '" data-f="updates" inputmode="decimal" value="' + esc(p.updates_price) + '"></label></div>' +
        '<div id="pm-' + esc(id) + '" hidden></div><div class="row"><button class="btn sm" data-save="' + esc(id) + '">Save ' + esc(p.name) + ' prices</button>' +
        (p.default_lifetime_price && (p.default_lifetime_price !== p.lifetime_price || p.default_updates_price !== p.updates_price) ? '<button class="link" data-reset="' + esc(id) + '">Back to the website default ($' + esc(p.default_lifetime_price) + ' + $' + esc(p.default_updates_price) + ')</button>' : '') + '</div></div>').join('');
      $('pr-store').querySelectorAll('[data-save]').forEach(b => busy(b, $('pm-' + b.dataset.save), async () => {
        const id = b.dataset.save, v = f => $('pr-store').querySelector('[data-p="' + id + '"][data-f="' + f + '"]').value.trim().replace(/^\$/, '');
        await store('/admin/prices', { json: { product_id: id, lifetime_price: v('lifetime'), updates_price: v('updates') } });
        forget('status'); STATUS = null; await pricesView(); msg($('pm-' + id), 'Saved. The website shows the new price within a minute.');
      }));
      $('pr-store').querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => {
        if (!await ask({ title: 'Use the website default price?', text: 'Removes the price you set here.', ok: 'Use default' })) return;
        try { await store('/admin/prices', { json: { product_id: b.dataset.reset, reset: true } }); forget('status'); STATUS = null; await pricesView(); } catch (e) { msg($('pm-' + b.dataset.reset), e.message, true); }
      });
    }
    if (ls.status === 'rejected') {
      $('pr-leaf').innerHTML = '<div class="panel"><h2>Leafious</h2><p class="muted">' + (ls.reason instanceof Need ? 'Leafious is locked on this PC. <a href="#" data-go="leafious">Unlock it</a> to change its prices.' : esc(ls.reason.message)) + '</p></div>';
      return;
    }
    const state = ls.value, cfg = leafCfg(state);
    $('pr-leaf').innerHTML = '<div class="panel"><h2>Leafious subscriptions</h2>' + (cfg.mode === 'unlimited' ? '<p class="muted small">Leafious is free for everyone right now (no paywall), so nobody pays these yet.</p>' : '') +
      (cfg.plans || []).map((p, i) => '<div class="grid-3"><label class="field">Name<input data-i="' + i + '" data-f="name" value="' + esc(p.name) + '"></label>' +
        '<label class="field">Price (' + esc(p.currency || 'USD') + ')<input data-i="' + i + '" data-f="price" inputmode="decimal" value="' + esc(p.price) + '"></label>' +
        '<label class="field">Every<select data-i="' + i + '" data-f="interval"><option value="month"' + (p.interval === 'month' ? ' selected' : '') + '>month</option><option value="year"' + (p.interval === 'year' ? ' selected' : '') + '>year</option></select></label></div>').join('') +
      '<div id="pl-m" hidden></div><button class="btn sm" id="pl-save">Save Leafious prices</button></div>';
    busy($('pl-save'), $('pl-m'), async () => {
      const plans = JSON.parse(JSON.stringify(cfg.plans || []));
      $('pr-leaf').querySelectorAll('[data-i]').forEach(el => { plans[+el.dataset.i][el.dataset.f] = el.value.trim().replace(/^\$/, ''); });
      for (const p of plans) if (!/^\d+(\.\d{1,2})?$/.test(p.price) || Number(p.price) <= 0) throw new Error('Check the prices: use numbers like 9.99');
      const next = plans.map(p => ({ ...p, price: Number(p.price).toFixed(2) }));
      const sent = [];
      for (const env of ['live', 'sandbox']) if (((state.paypal || {})[env] || {}).clientId) { msg($('pl-m'), 'Sending prices to PayPal (' + env + ')…'); await leaf('syncPlans', { env, plans: next }); sent.push(env); }
      msg($('pl-m'), 'Saving…');
      await publishLeafious({ ...cfg, plans: next });
      await pricesView();
      msg($('pl-m'), 'Saved' + (sent.length ? ' and sent to PayPal (' + sent.join(' and ') + ').' : '. No PayPal keys are saved yet, so add them on the PayPal page before anyone can pay.') + ' Apps pick it up at their next check-in.');
    });
  }

  // ---------- Free access: one form for every program ----------
  const freeCodes2 = () => freeCodes();
  async function freeView() {
    document.title = '4Leaf Admin · Free access';
    const progs = PRODUCTS.filter(p => p.id !== 'ringside' && p.id !== 'statdrop');
    const pre = ARG && progs.some(p => p.id === ARG) ? ARG : (progs[0] || {}).id;
    main.innerHTML = '<h1>Free access</h1><p class="muted">Give someone a working key for any program, at no charge. Send them the key yourself; they type it in where the program asks for a license key. Free keys aren\'t income, so they stay out of the tax ledger.</p>' +
      '<div class="panel"><h2>Give a key</h2><div class="grid-2"><label class="field">Program<select id="g-prog">' + progs.map(p => '<option value="' + esc(p.id) + '"' + (p.id === pre ? ' selected' : '') + '>' + esc(p.icon || '') + ' ' + esc(p.name) + '</option>').join('') + '</select></label>' +
      '<label class="field">Their email<input id="g-email" type="email" placeholder="name@example.com"></label><label class="field">Their name (optional)<input id="g-name"></label>' +
      '<label class="field" id="g-len-l">How long<select id="g-len"></select></label></div><label class="field">Note to yourself (optional)<input id="g-note" placeholder="Why you gave it, e.g. beta tester"></label>' +
      '<p class="muted small" id="g-help"></p><div id="g-m" hidden></div><button class="btn" id="g-go">Make key</button></div>' +
      '<div class="panel"><h2>Keys you\'ve given</h2><div id="g-list-m" hidden></div><div class="table-wrap"><table><thead><tr><th>Program</th><th>Key</th><th>Who</th><th>Lasts</th><th>Devices</th><th>Status</th><th></th></tr></thead><tbody id="g-list"><tr><td colspan="7" class="muted">Loading…</td></tr></tbody></table></div></div>' +
      '<div id="g-fd"></div>';
    const LEAF_LEN = [['7', '7 days'], ['30', '30 days'], ['90', '3 months'], ['365', '1 year'], ['36500', 'Forever']], STORE_LEN = [['none', 'Current version only (no updates)'], ['1y', 'Current version + 1 year of updates'], ['forever', 'Updates forever']];
    const setForm = () => {
      const leafy = $('g-prog').value === 'leafious';
      $('g-len').innerHTML = (leafy ? LEAF_LEN : STORE_LEN).map(([v, n]) => '<option value="' + v + '"' + (v === '30' || v === 'none' ? ' selected' : '') + '>' + n + '</option>').join('');
      $('g-len-l').firstChild.textContent = leafy ? 'How long' : 'Updates';
      $('g-help').textContent = leafy ? 'In Leafious they tap "Have a license key?". The email is just for your records.' : 'They can also sign in at 4leafsoftware.com/account with this email and the key to download it.';
    };
    $('g-prog').onchange = setForm; setForm();
    let lsubs = [];
    const fill = async () => {
      const [fc, lf] = await Promise.allSettled([freeCodes2(), leafSubs()]);
      if (fc.status === 'rejected' && fc.reason instanceof Need) throw fc.reason;
      const name = id => (PRODUCTS.find(p => p.id === id) || { name: id }).name;
      const until = x => new Date(x.updates_until).getUTCFullYear() > new Date().getUTCFullYear() + 50 ? 'Updates forever' : x.updates_until <= x.purchased_at ? 'No updates' : 'Updates until ' + esc(date(x.updates_until));
      lsubs = lf.status === 'fulfilled' ? (lf.value.subscribers || []).filter(x => !x.subscriptionId) : [];
      const rows = (fc.status === 'fulfilled' ? fc.value.licenses : []).map(x => ({ at: x.purchased_at, html: '<tr><td><b>' + esc(name(x.product_id)) + '</b></td><td class="mono">' + esc(x.license_key) + '</td><td>' + esc(x.customer_name || '') + ' <span class="muted small">' + esc(x.customer_email) + '</span>' +
        (x.note ? '<br><span class="muted small">' + esc(x.note) + '</span>' : '') + '</td><td>' + until(x) + '</td><td>' + esc(x.pcs) + '</td><td>' + esc(x.status) + '</td><td>' + (x.status === 'active' ? '<button class="btn ghost sm" data-revoke="' + esc(x.license_key) + '">Turn off</button>' : '') + '</td></tr>' }))
        .concat(lsubs.map((x, i) => ({ at: x.created || '', html: '<tr><td><b>Leafious</b></td><td class="mono">' + esc(x.key) + '</td><td>' + esc([x.name, x.email, x.note].filter(Boolean).join(' · ') || 'No name') + '</td><td>' + (x.activeUntil ? 'Until ' + esc(date(x.activeUntil)) : '') + '</td><td>' + esc((x.devices || []).length) + '</td><td>' +
          (x.revoked ? '<span class="bad">turned off</span>' : esc(x.status || '')) + '</td><td>' + leafActionSelect(x, 'g-' + i) + '</td></tr>' })));
      $('g-list').innerHTML = rows.map(r => r.html).join('') || '<tr><td colspan="7" class="muted">None yet.</td></tr>';
      if (lf.status === 'rejected') msg($('g-list-m'), lf.reason instanceof Need ? 'Leafious keys aren\'t listed because Leafious is locked on this PC.' : 'Leafious: ' + lf.reason.message, !(lf.reason instanceof Need));
      wireLeafActions($('g-list'), lsubs, async () => { forget('leafsubs'); await fill(); }, $('g-list-m'));
    };
    busy($('g-go'), $('g-m'), async () => {
      const prog = $('g-prog').value, email = $('g-email').value.trim(), nm = $('g-name').value.trim(), note = $('g-note').value.trim();
      let key;
      if (prog === 'leafious') {
        const r = await leaf('createFreeLicense', { days: +$('g-len').value, note: [nm, email, note].filter(Boolean).join(' · ') });
        key = r.lic && r.lic.key; forget('leafsubs');
      } else {
        if (!email) throw new Error('Type their email. They use it with the key to sign in at 4leafsoftware.com/account.');
        const r = await store('/admin/free-licenses', { json: { product_id: prog, email, name: nm, note, updates: $('g-len').value } });
        key = r.license_key; forget('freecodes');
      }
      $('g-email').value = $('g-name').value = $('g-note').value = '';
      const copied = await copy(key);
      $('g-m').innerHTML = 'Key ready' + (copied ? ' (copied)' : '') + ': <b class="mono">' + esc(key) + '</b>. Send it to them.'; $('g-m').className = 'notice'; $('g-m').hidden = false;
      await fill();
    });
    $('g-list').addEventListener('click', async e => {
      const k = e.target.dataset && e.target.dataset.revoke; if (!k) return;
      if (!await ask({ title: 'Turn off ' + k + '?', text: 'The program stops accepting this key.', ok: 'Turn off', danger: true })) return;
      try { await store('/admin/free-licenses/revoke', { json: { license_key: k } }); forget('freecodes'); await fill(); msg($('g-list-m'), 'Key turned off.'); } catch (err) { msg($('g-list-m'), err.message, true); }
    });
    await fill();
    freeDownloads().then(fd => { if (current === 'free') $('g-fd').innerHTML = freeDownloadsPanel(fd.downloads, 'Free downloads (all programs)'); }).catch(() => {});
  }

  // ---------- Activity log ----------
  async function activityView() {
    document.title = '4Leaf Admin · Activity log';
    const r = await local('/local/activity');
    main.innerHTML = '<h1>Activity log</h1><p class="muted">Every change made from this app on this PC, newest first. Passwords, keys and secrets are never written here.</p>' +
      '<div class="panel"><div class="row"><select id="a-area"><option value="">Everything</option>' + [...new Set(r.entries.map(x => x.area))].sort().map(a => '<option>' + esc(a) + '</option>').join('') + '</select>' +
      '<input id="a-q" placeholder="Search…" style="flex:1;min-width:200px"><label class="small row"><input type="checkbox" id="a-bad"> Only failed</label></div>' +
      '<div class="table-wrap"><table><thead><tr><th>When</th><th>Where</th><th>What</th><th>Details</th><th>Result</th></tr></thead><tbody id="a-rows"></tbody></table></div>' +
      '<p class="muted small">Saved in <span class="mono">' + esc(r.file) + '</span></p></div>';
    const NAMES = { 'free-licenses': 'gave a free key', 'free-licenses/revoke': 'turned off a free key', releases: 'uploaded a version', prices: 'changed a price', 'connect-paypal': 'connected payment alerts', 'licenses/cancel-billing': 'cancelled PayPal billing',
      'tax/settings': 'changed sales tax settings', 'tax/entry': 'added a ledger entry', 'tax/entry/delete': 'deleted a ledger entry', 'tax/filings': 'updated the filing checklist', 'tax/sync': 'checked with PayPal',
      createFreeLicense: 'gave a free key', revoke: 'turned off a key', restore: 'restored a key', deleteLicense: 'deleted a key', grantTime: 'gave free days', removeDevice: 'removed a device', setDeviceLimit: 'changed the device limit', setDeviceNote: 'labelled a device', setPaypal: 'saved PayPal keys', syncPlans: 'sent prices to PayPal' };
    const draw = () => {
      const area = $('a-area').value, q = $('a-q').value.trim().toLowerCase(), bad = $('a-bad').checked;
      const list = r.entries.filter(x => (!area || x.area === area) && (!bad || !x.ok) && (!q || JSON.stringify(x).toLowerCase().includes(q)));
      $('a-rows').innerHTML = list.slice(0, 500).map(x => '<tr><td class="small">' + esc(nice(x.at)) + '</td><td>' + esc(x.area) + '</td><td>' + esc(NAMES[x.action] || x.action.replace(/_/g, ' ')) + '</td><td class="small">' + esc(x.detail || '') + '</td><td>' +
        (x.ok ? '<span class="ok">done</span>' : '<span class="bad">failed</span> <span class="small">' + esc(x.error || '') + '</span>') + '</td></tr>').join('') || '<tr><td colspan="5" class="muted">Nothing yet. Changes you make from now on show up here.</td></tr>';
    };
    $('a-area').onchange = draw; $('a-q').oninput = draw; $('a-bad').onchange = draw; draw();
  }

  // ---------- LIVE Stats ----------
  const ls = (method, path) => local('/local/livestats/call', { json: { method, path } });
  async function livestatsView() {
    document.title = '4Leaf Admin · LIVE Stats';
    const st = await local('/local/state');
    const head = '<div class="head"><span class="icon">📈</span><div><h1>LIVE Stats</h1><div class="muted small">TikTok LIVE analytics for creators · recorder on Cloudflare</div></div>' +
      (st.livestats ? '<div class="row" style="margin-left:auto"><button class="btn ghost sm" data-open="' + esc(st.livestatsUrl + '/app/') + '">Open the LIVE Stats app</button></div>' : '') + '</div><div id="m" hidden></div>';
    if (!st.livestats) {
      main.innerHTML = head + '<div class="panel" style="max-width:640px"><h2>Connect LIVE Stats</h2><p class="muted small">Paste the web address of your LIVE Stats app (like https://tiktok-live-reporter.you.workers.dev) and its sign-in code (the ADMIN_TOKEN you set on Cloudflare). This app remembers them on this PC, locked to your Windows account.</p>' +
        '<label class="field">Web address<input id="ls-url" placeholder="https://….workers.dev"></label><label class="field">Sign-in code<input id="ls-tok" type="password" autocomplete="off"></label><div id="ls-m" hidden></div><button class="btn" id="ls-go">Connect</button></div>';
      busy($('ls-go'), $('ls-m'), async () => { await local('/local/livestats/setup', { json: { url: $('ls-url').value, token: $('ls-tok').value } }); render(); });
      return;
    }
    main.innerHTML = head + '<div class="panel"><h2>Health</h2><div id="ls-health" class="muted">Checking…</div></div>' +
      '<div class="panel"><h2>Run a job now</h2><p class="muted small">These normally run on their own schedule. Use them to check things or catch up after a problem.</p><div class="row">' +
      '<button class="btn ghost sm" data-job="watch">Check who is LIVE now</button><button class="btn ghost sm" data-job="report&dry=1">Preview reports (no notifications)</button>' +
      '<button class="btn ghost sm" data-job="report">Send report notifications now</button><button class="btn ghost sm" data-job="resend">Resend failed notifications</button><button class="btn ghost sm" data-job="cleanup">Delete data older than 180 days</button></div>' +
      '<div id="ls-job" hidden></div><pre id="ls-out" class="small" hidden></pre></div>' +
      '<div class="panel"><h2>Creators being tracked</h2><div id="ls-roster" class="muted">Loading…</div><p class="muted small">Add, pause or remove creators, see reports and share private links in the LIVE Stats app itself.</p></div>' +
      '<p><button class="link" id="ls-forget">Disconnect LIVE Stats from this app</button></p>';
    ls('GET', '/health').then(h => { $('ls-health').innerHTML = '<span class="ok">Up</span> <span class="small mono">' + esc(h.text != null ? h.text : JSON.stringify(h)).slice(0, 300) + '</span>'; })
      .catch(e => { $('ls-health').innerHTML = '<span class="bad">Not answering: ' + esc(e.message) + '</span>'; });
    ls('GET', '/admin/roster').then(r => {
      const list = Array.isArray(r) ? r : r.roster || r.creators || r.handles || [];
      $('ls-roster').innerHTML = list.length ? '<div class="row">' + list.map(c => '<span class="pill">' + esc(typeof c === 'string' ? '@' + c.replace(/^@/, '') : '@' + String(c.handle || c.unique_id || c.username || JSON.stringify(c)).replace(/^@/, '')) + (c && c.paused ? ' (paused)' : '') + '</span>').join('') + '</div>'
        : '<span class="muted">No creators yet.</span>';
    }).catch(e => { if (e instanceof Need) render(); else $('ls-roster').innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; });
    main.querySelectorAll('[data-job]').forEach(b => busy(b, $('ls-job'), async () => {
      const job = b.dataset.job;
      if (job === 'report' && !await ask({ title: 'Send report notifications now?', text: 'Every creator gets a push notification with their stats so far. Reports still save on the 15th and the last day of the month as usual.', ok: 'Send now' })) return;
      if (job === 'cleanup' && !await ask({ title: 'Delete old data now?', text: 'Raw LIVE data older than 180 days is deleted. Saved reports stay. This runs on its own anyway.', ok: 'Delete old data', danger: true })) return;
      msg($('ls-job'), 'Running…');
      const r = await ls('POST', '/admin/run?job=' + job);
      msg($('ls-job'), 'Done.'); $('ls-out').hidden = false; $('ls-out').textContent = JSON.stringify(r, null, 2).slice(0, 4000);
    }));
    $('ls-forget').onclick = async () => { if (!await ask({ title: 'Disconnect LIVE Stats?', text: 'This app forgets its address and sign-in code. LIVE Stats itself keeps running.', ok: 'Disconnect' })) return; await local('/local/forget', { json: { what: 'livestats' } }); render(); };
  }

  // ---------- Statdrop master control (1.4.0) ----------
  // Statdrop's API with the master key (saved encrypted on this PC). Managers, every team's
  // creators, and system health. Nothing here can wipe the database: the only thing that erases
  // data is removing one creator, behind typing their handle.
  const sd = (method, path, body) => local('/local/statdrop/call', { json: { method, path, body: body === undefined ? null : body } });
  const sdHandle = h => String(h || '').trim().replace(/^@+/, '');
  const sdTime = s => s ? new Date(s * 1000).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' CT' : '—';
  const sdAgo = (s, now) => { if (!s) return 'never'; const d = Math.max(0, (now || Date.now() / 1000) - s); return d < 90 ? Math.round(d) + ' sec ago' : d < 5400 ? Math.round(d / 60) + ' min ago' : d < 129600 ? Math.round(d / 3600) + ' hours ago' : Math.round(d / 86400) + ' days ago'; };
  const SD = { sub: 'creators', team: 'all', q: '' };
  const SD_STATUS = { live: ['live', 'LIVE now'], reconnecting: ['warnp', 'Reconnecting'], error: ['bad', 'Error'], idle: ['', 'Idle'] };

  function statdropUnlock(again) {
    main.innerHTML = '<div class="head"><span class="icon">📊</span><div><h1>Unlock Statdrop once</h1><div class="muted small">Your master control for Statdrop</div></div></div>' +
      '<div class="panel" style="max-width:600px"><p class="muted small">' + (again ? '<b class="warn">Statdrop stopped accepting the saved master key</b> (it was probably changed). ' : '') +
      'Paste your Statdrop master key (your Statdrop admin code). This app checks it with Statdrop, then remembers it on this PC, locked to your Windows account. It is never shown or written to the activity log.</p>' +
      '<label class="field">Statdrop master key<input id="sd-key" type="password" autocomplete="off" spellcheck="false"></label><div id="m" hidden></div><button class="btn" id="go">Unlock Statdrop</button></div>';
    const goBtn = $('go');
    $('sd-key').onkeydown = e => { if (e.key === 'Enter') goBtn.click(); };
    $('sd-key').focus();
    busy(goBtn, $('m'), async () => { await local('/local/statdrop/key', { json: { key: $('sd-key').value } }); render(); });
  }

  // A box that shows a sign-in link and key with Copy buttons.
  function sdCreds(box, title, r, note) {
    box.hidden = false; box.className = 'notice';
    box.innerHTML = '<b>' + esc(title) + '</b>' + (note ? '<div class="small">' + esc(note) + '</div>' : '') +
      (r.link || r.url ? '<div class="row" style="margin-top:.4rem"><span class="muted small" style="min-width:3.5rem">Link</span><code class="mono small" style="word-break:break-all;flex:1">' + esc(r.link || r.url) + '</code><button class="btn ghost sm" data-copy="' + esc(r.link || r.url) + '">Copy link</button></div>' : '') +
      (r.key ? '<div class="row" style="margin-top:.3rem"><span class="muted small" style="min-width:3.5rem">Key</span><code class="mono small" style="flex:1">' + esc(r.key) + '</code><button class="btn ghost sm" data-copy="' + esc(r.key) + '">Copy key</button></div>' : '');
    box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { b.textContent = await copy(b.dataset.copy) ? 'Copied' : 'Copy failed'; });
  }

  async function statdropView() {
    document.title = '4Leaf Admin · Statdrop';
    const subs = [['creators', 'All creators'], ['managers', 'Managers'], ['health', 'Health & alerts'], ['settings', 'Master key']];
    main.innerHTML = '<div class="head"><span class="icon">📊</span><div><h1>Statdrop</h1><div class="muted small">TikTok LIVE stats · your master control over every manager, team and creator</div></div>' +
      '<div class="row" style="margin-left:auto"><button class="btn ghost sm" data-open="https://live.4leafsoftware.com/app/">Open Statdrop</button></div></div>' +
      '<div class="subtabs">' + subs.map(([id, n]) => '<button data-sdsub="' + id + '"' + (id === SD.sub ? ' class="on"' : '') + '>' + esc(n) + '</button>').join('') + '</div>' +
      '<div id="m" hidden></div><div id="sd-body"><p class="muted">Loading…</p></div>';
    main.querySelectorAll('[data-sdsub]').forEach(b => b.onclick = () => { SD.sub = b.dataset.sdsub; statdropView().catch(e => { if (e instanceof Need) render(); else msg($('m'), e.message, true); }); });
    await ({ creators: sdCreators, managers: sdManagers, health: sdHealth, settings: sdSettings }[SD.sub] || sdCreators)($('sd-body'), $('m'));
  }

  // ----- Managers -----
  async function sdManagers(body, m) {
    const r = await sd('GET', '/managers'), list = r.managers || [];
    body.innerHTML = '<div class="panel"><h2>Add a manager</h2><p class="muted small">Each manager gets a private link. Send them the link: they open it on their phone and they\'re signed in. The key is the same sign-in, typed by hand on the Statdrop sign-in screen. A manager only sees and edits their own team.</p>' +
      '<div class="row"><input id="mg-name" placeholder="Their name, e.g. Alice" maxlength="60" style="min-width:240px"><button class="btn" id="mg-add">Add manager</button></div><div id="mg-m" hidden></div></div>' +
      '<div class="panel"><h2>Managers (' + list.length + ')</h2><div id="mg-out" hidden></div><div class="table-wrap"><table><thead><tr><th>Name</th><th>Sign-in</th><th class="num">Creators</th><th>Added</th><th></th></tr></thead><tbody>' +
      (list.map(x => '<tr><td><b>' + esc(x.name) + '</b></td><td>' + (x.active ? '<span class="ok">On</span>' : '<span class="warn">Turned off</span>') + '</td><td class="num"><a href="#" data-mg-team="' + esc(x.id) + '">' + esc(x.creatorCount || 0) + '</a></td><td class="small">' + esc(sdTime(x.createdAt)) + '</td><td>' +
        '<select data-mg="' + esc(x.id) + '"><option value="">Choose…</option><option value="link">Show their link and key</option><option value="rename">Rename</option>' +
        (x.active ? '<option value="off">Turn off sign-in</option>' : '<option value="on">Turn sign-in back on</option>') + '<option value="reset">Reset link (if it leaked)…</option><option value="delete">Delete manager…</option></select></td></tr>').join('') ||
        '<tr><td colspan="5" class="muted">No managers yet. Add one above.</td></tr>') + '</tbody></table></div></div>';
    const reload = () => sdManagers(body, m).catch(e => { if (e instanceof Need) render(); else msg(m, e.message, true); });
    busy($('mg-add'), $('mg-m'), async () => {
      const name = $('mg-name').value.trim(); if (!name) throw new Error('Type the manager\'s name.');
      const r = await sd('POST', '/managers', { name });
      await reload();
      sdCreds($('mg-out'), 'Manager ' + ((r.manager && r.manager.name) || name) + ' added. Send them the link.', r);
    });
    $('mg-name').onkeydown = e => { if (e.key === 'Enter') $('mg-add').click(); };
    body.querySelectorAll('[data-mg-team]').forEach(a => a.onclick = e => { e.preventDefault(); SD.team = a.dataset.mgTeam; SD.sub = 'creators'; render(); });
    body.querySelectorAll('[data-mg]').forEach(sel => sel.onchange = async () => {
      const id = sel.dataset.mg, v = sel.value, x = list.find(y => String(y.id) === id); sel.value = '';
      const out = $('mg-out');
      try {
        if (v === 'link') sdCreds(out, x.name + '\'s sign-in', await sd('GET', '/managers/' + id + '/link'));
        if (v === 'rename') { const n = await askText('Rename ' + x.name, 'New name', x.name); if (n && n.trim() && n.trim() !== x.name) { await sd('PATCH', '/managers/' + id, { name: n.trim() }); await reload(); msg($('mg-out'), 'Renamed to ' + n.trim() + '.'); } }
        if (v === 'off') { if (!await ask({ title: 'Turn off ' + x.name + '\'s sign-in?', text: 'They are signed out right away and can\'t sign in until you turn it back on. Their creators keep recording.', ok: 'Turn off', danger: true })) return; await sd('PATCH', '/managers/' + id, { active: false }); await reload(); msg($('mg-out'), x.name + ' can\'t sign in now.'); }
        if (v === 'on') { await sd('PATCH', '/managers/' + id, { active: true }); await reload(); msg($('mg-out'), x.name + ' can sign in again with their link.'); }
        if (v === 'reset') {
          if (!await ask({ title: 'Reset ' + x.name + '\'s link?', text: 'Are you sure? Their current link and key stop working immediately. You\'ll get a new link to send them.', ok: 'Reset link', danger: true })) return;
          const r = await sd('POST', '/managers/' + id + '/link'); sdCreds(out, 'New sign-in for ' + x.name + '. The old one no longer works.', r);
        }
        if (v === 'delete') {
          const others = list.filter(y => String(y.id) !== id);
          const where = await ask({ title: 'Delete manager ' + x.name + '?', text: 'Their ' + esc(x.creatorCount || 0) + ' creator(s) and all recorded stats are kept. Pick which team they move to:', ok: 'Next', label: 'Move their creators to',
            select: [['', 'Me (no team)']].concat(others.map(y => [String(y.id), y.name + '\'s team'])) });
          if (!where) return;
          const to = where.value, toName = to ? (others.find(y => String(y.id) === to) || {}).name + '\'s team' : 'you (no team)';
          if (!await ask({ title: 'Delete ' + x.name + '?', text: 'Their sign-in stops working. Their creators move to <b>' + esc(toName) + '</b>. No creators or stats are deleted.', ok: 'Delete manager', danger: true })) return;
          await sd('DELETE', '/managers/' + id + (to ? '?moveTo=' + encodeURIComponent(to) : '')); await reload(); msg($('mg-out'), x.name + ' deleted. Their creators moved to ' + toName + '.');
        }
      } catch (e) { if (e instanceof Need) render(); else msg(out, e.message, true); }
    });
  }

  // ----- All creators -----
  async function sdCreators(body, m) {
    const [cr, mg] = await Promise.all([sd('GET', '/creators'), sd('GET', '/managers')]);
    const creators = cr.creators || [], managers = mg.managers || [], now = cr.now || Date.now() / 1000;
    const teamOpts = sel => '<option value="none"' + (sel === 'none' ? ' selected' : '') + '>No team (mine)</option>' + managers.map(x => '<option value="' + esc(x.id) + '"' + (String(sel) === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '\'s team</option>').join('');
    const counts = { live: 0, error: 0, reconnecting: 0 }; creators.forEach(c => { const s = c.recorder && c.recorder.status; if (counts[s] != null) counts[s]++; });
    body.innerHTML = '<div class="panel"><h2>📣 Push stats now</h2><p class="muted small">Sends the "report so far" notification right now: each creator gets their stats for this period on their phone. The normal reports on the 15th and the last day of the month still go out as usual.</p>' +
      '<div class="row"><label class="field inline">Send to<select id="ps-who"><option value="all">Everyone (' + creators.length + ' creators)</option>' +
      '<option value="none">No team (mine)</option>' + managers.map(x => '<option value="' + esc(x.id) + '">' + esc(x.name) + '\'s team</option>').join('') + '</select></label><button class="btn" id="ps-go">Push stats now</button></div><div id="ps-m" hidden></div></div>' +
      '<div class="panel"><h2>Add a creator</h2><p class="muted small">Type their TikTok @handle (with or without the @). Statdrop starts recording their LIVEs automatically. They don\'t need to sign in.</p>' +
      '<div class="grid-3"><label class="field">@handle<input id="cr-h" placeholder="@name" autocomplete="off"></label><label class="field">Display name (optional)<input id="cr-dn"></label><label class="field">Team<select id="cr-team">' + teamOpts('none') + '</select></label></div>' +
      '<button class="btn" id="cr-add">Add creator</button><div id="cr-m" hidden></div></div>' +
      '<div class="panel"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Creators (' + creators.length + ')</h2><span class="small muted">' + counts.live + ' LIVE now · ' + counts.reconnecting + ' reconnecting · ' + (counts.error ? '<b class="bad">' + counts.error + ' with errors</b>' : '0 with errors') + '</span></div>' +
      '<div class="row" style="margin:.6rem 0"><label class="field inline">Team<select id="cr-f"><option value="all">Every team</option>' + teamOpts(SD.team) + '</select></label><input id="cr-q" placeholder="Search @handle or name" value="' + esc(SD.q) + '" style="flex:1;min-width:200px"></div>' +
      '<div id="cr-out" hidden></div><div class="table-wrap"><table><thead><tr><th>Creator</th><th>Team</th><th>Recording</th><th>Recorder</th><th class="num" title="Phones or computers that turned on Statdrop notifications for this creator. Opening the link alone doesn&#39;t count.">🔔 Alerts on</th><th></th></tr></thead><tbody id="cr-rows"></tbody></table></div></div>';
    const reload = () => sdCreators(body, m).catch(e => { if (e instanceof Need) render(); else msg(m, e.message, true); });
    const draw = () => {
      const q = SD.q.toLowerCase().replace(/^@/, '');
      const list = creators.filter(c => (SD.team === 'all' || (SD.team === 'none' ? c.managerId == null : String(c.managerId) === String(SD.team))) && (!q || [c.handle, c.displayName].some(v => v && String(v).toLowerCase().includes(q))));
      $('cr-rows').innerHTML = list.map(c => {
        const rec = c.recorder || {}, [cls, label] = SD_STATUS[rec.status] || ['', rec.status || '—'];
        return '<tr><td><b>@' + esc(c.handle) + '</b>' + (c.displayName ? '<div class="muted small">' + esc(c.displayName) + '</div>' : '') + '</td><td>' + (c.managerName ? esc(c.managerName) : '<span class="muted">No team</span>') + '</td>' +
          '<td>' + (c.active ? '<span class="ok">On</span>' : '<span class="warn">Paused</span>') + '</td>' +
          '<td><span class="pill ' + cls + '">' + esc(label) + '</span><div class="muted small">last event ' + esc(sdAgo(rec.last_event_at, now)) + '</div>' + (rec.last_error ? '<div class="bad small" title="' + esc(rec.last_error) + '">' + esc(String(rec.last_error).slice(0, 90)) + (rec.error_count ? ' (' + esc(rec.error_count) + '×)' : '') + '</div>' : '') + '</td>' +
          '<td class="num">' + esc(Array.isArray(c.devices) ? c.devices.length : c.devices || 0) + '</td><td class="row" style="flex-wrap:nowrap"><button class="btn ghost sm" data-push="' + esc(c.handle) + '">Push stats</button><select data-cr="' + esc(c.handle) + '"><option value="">Choose…</option><option value="stats">Show stats</option><option value="open">Open in Statdrop</option><option value="move">Move to another team…</option><option value="name">Change display name</option>' +
          (c.active ? '<option value="pause">Pause recording</option>' : '<option value="resume">Resume recording</option>') + '<option value="link">Copy their private link</option><option value="relink">Reset their private link…</option><option value="remove">Remove creator (deletes stats)…</option></select></td></tr>';
      }).join('') || '<tr><td colspan="6" class="muted">' + (creators.length ? 'No creators match.' : 'No creators yet. Add one above.') + '</td></tr>';
    };
    draw();
    const pushTo = async (list, out) => {
      let ok = 0; const bad = [];
      for (const c of list) {
        msg(out, 'Pushing stats… ' + (ok + bad.length + 1) + ' of ' + list.length);
        try { await sd('POST', '/creators/' + encodeURIComponent(c.handle) + '/notify'); ok++; } catch (e) { if (e instanceof Need) throw e; bad.push('@' + c.handle + ' (' + e.message + ')'); }
      }
      msg(out, 'Stats pushed to ' + ok + ' of ' + list.length + ' creator(s).' + (bad.length ? ' Not sent: ' + bad.join(', ') + '.' : ''), bad.length > 0 && ok === 0);
    };
    busy($('ps-go'), $('ps-m'), async () => {
      const who = $('ps-who').value, label = $('ps-who').selectedOptions[0].textContent;
      const list = creators.filter(c => who === 'all' || (who === 'none' ? c.managerId == null : String(c.managerId) === who));
      if (!list.length) throw new Error('Nobody to send to: that team has no creators.');
      if (!await ask({ title: 'Push stats to ' + list.length + ' creator(s)?', text: 'Every creator in <b>' + esc(label) + '</b> gets a notification with their stats so far this period.', ok: 'Push stats now' })) return;
      await pushTo(list, $('ps-m'));
    });
    $('cr-rows').addEventListener('click', async e => {
      const b = e.target.closest('[data-push]'); if (!b) return;
      const c = creators.find(x => x.handle === b.dataset.push);
      if (!await ask({ title: 'Push stats to @' + c.handle + '?', text: 'They get a notification with their stats so far this period.', ok: 'Push stats now' })) return;
      try { await pushTo([c], $('cr-out')); } catch (err) { if (err instanceof Need) render(); else msg($('cr-out'), err.message, true); }
    });
    $('cr-f').onchange = () => { SD.team = $('cr-f').value; draw(); };
    $('cr-q').oninput = () => { SD.q = $('cr-q').value.trim(); draw(); };
    busy($('cr-add'), $('cr-m'), async () => {
      const handle = sdHandle($('cr-h').value); if (!handle) throw new Error('Type their TikTok @handle.');
      const t = $('cr-team').value, payload = { handle };
      if ($('cr-dn').value.trim()) payload.displayName = $('cr-dn').value.trim();
      if (t !== 'none') payload.managerId = Number(t);
      const r = await sd('POST', '/creators', payload);
      await reload(); sdCreds($('cr-out'), '@' + (r.handle || handle) + ' added. Statdrop records their LIVEs from now on.', { link: r.link }, 'This is their private stats link, if you want to send it to them.');
    });
    $('cr-rows').addEventListener('change', async e => {
      const sel = e.target.closest('[data-cr]'); if (!sel) return;
      const h = sel.dataset.cr, v = sel.value, c = creators.find(x => x.handle === h), out = $('cr-out'), p = '/creators/' + encodeURIComponent(h); sel.value = '';
      try {
        if (v === 'open') open('https://live.4leafsoftware.com/app/#/c/' + encodeURIComponent(h));
        if (v === 'stats') await sdStats(h);
        if (v === 'move') {
          const r = await ask({ title: 'Move @' + h + ' to another team', text: 'Their stats move with them. The old team\'s manager stops seeing them.', ok: 'Move', label: 'Team', select: [['none', 'No team (mine)']].concat(managers.map(x => [String(x.id), x.name + '\'s team'])), value: c.managerId == null ? 'none' : String(c.managerId) });
          if (!r) return; await sd('PATCH', p, { managerId: r.value === 'none' ? null : Number(r.value) }); await reload(); msg($('cr-out'), '@' + h + ' moved.');
        }
        if (v === 'name') { const n = await askText('Display name for @' + h, 'Display name', c.displayName || ''); if (n != null) { await sd('PATCH', p, { displayName: n.trim() }); await reload(); msg($('cr-out'), 'Saved.'); } }
        if (v === 'pause') { await sd('POST', p + '/pause'); await reload(); msg($('cr-out'), 'Recording paused for @' + h + '. Their stats are kept. Choose Resume to start again.'); }
        if (v === 'resume') { await sd('POST', p + '/resume'); await reload(); msg($('cr-out'), 'Recording resumed for @' + h + '.'); }
        if (v === 'link') { const r = await sd('GET', p + '/link'); sdCreds(out, '@' + h + '\'s private stats link', { link: r.url || r.link }); }
        if (v === 'relink') {
          if (!await ask({ title: 'Reset @' + h + '\'s private link?', text: 'The old link stops working right away. Anyone you sent it to needs the new one.', ok: 'Reset link', danger: true })) return;
          const r = await sd('POST', p + '/link'); sdCreds(out, 'New private link for @' + h + '. The old one no longer works.', { link: r.url || r.link });
        }
        if (v === 'notify') {
          if (!await ask({ title: 'Send @' + h + ' their report so far?', text: 'Sends the "report so far" push notification to their devices now.', ok: 'Send' })) return;
          await sd('POST', p + '/notify'); msg($('cr-out'), 'Notification sent to @' + h + '.');
        }
        if (v === 'remove') {
          if (!await ask({ title: 'Remove @' + h + ' and delete their stats?', text: '<b class="bad">This permanently deletes every LIVE recorded for @' + esc(h) + '.</b> It can\'t be undone.<br><br>Only want recording to stop? Cancel and choose <b>Pause recording</b> instead: it keeps their stats.', ok: 'Remove and delete stats', danger: true, type: h })) return;
          await sd('DELETE', p); await reload(); msg($('cr-out'), '@' + h + ' removed.');
        }
      } catch (err) { if (err instanceof Need) render(); else msg(out, err.message, true); }
    });
  }

  // Shows a creator's report and past periods in a box (their exact layout comes from Statdrop).
  async function sdStats(h) {
    const [rep, hist] = await Promise.allSettled([sd('GET', '/creators/' + encodeURIComponent(h) + '/report'), sd('GET', '/creators/' + encodeURIComponent(h) + '/history')]);
    const label = k => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
    const val = (k, v) => /(^|_)(at|ts|start|end|from|to)$|At$|Start$|End$/.test(k) && typeof v === 'number' && v > 1e9 && v < 1e10 ? sdTime(v) : typeof v === 'number' ? v.toLocaleString('en-US') : String(v);
    const table = o => '<table class="kv"><tbody>' + Object.entries(o).filter(([, v]) => v == null || typeof v !== 'object').map(([k, v]) => '<tr><td>' + esc(label(k)) + '</td><td>' + esc(v == null ? '—' : val(k, v)) + '</td></tr>').join('') + '</tbody></table>';
    const nested = o => Object.entries(o).filter(([, v]) => v && typeof v === 'object').map(([k, v]) => '<details><summary class="small">' + esc(label(k)) + '</summary><pre class="small">' + esc(JSON.stringify(v, null, 2).slice(0, 6000)) + '</pre></details>').join('');
    const part = (title, r) => r.status === 'rejected' ? '<h3>' + title + '</h3><div class="notice err">' + esc(r.reason.message) + '</div>' :
      '<h3>' + title + '</h3>' + (Array.isArray(r.value) ? '<pre class="small">' + esc(JSON.stringify(r.value, null, 2).slice(0, 6000)) + '</pre>' : table(r.value) + nested(r.value));
    const box = document.createElement('div');
    box.className = 'modal-back';
    box.innerHTML = '<div class="modal" role="dialog" aria-modal="true" style="width:min(760px,94vw);max-height:88vh;overflow:auto"><h2>@' + esc(h) + ' stats</h2>' + part('This period', rep) + part('Past periods', hist) +
      '<div class="row" style="justify-content:flex-end;margin-top:.8rem"><button class="btn ghost" id="st-open" type="button">Open in Statdrop</button><button class="btn" id="st-close" type="button">Close</button></div></div>';
    document.body.appendChild(box);
    const close = () => { box.remove(); document.removeEventListener('keydown', key); };
    const key = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    box.onclick = e => { if (e.target === box) close(); };
    box.querySelector('#st-close').onclick = close;
    box.querySelector('#st-open').onclick = () => open('https://live.4leafsoftware.com/app/#/c/' + encodeURIComponent(h));
  }

  // ----- Health & alerts -----
  async function sdHealth(body) {
    const [st, al] = await Promise.all([sd('GET', '/status'), sd('GET', '/alerts')]);
    const now = st.now || Date.now() / 1000, w = st.watcher || {}, online = w.seenAt && now - w.seenAt < 360;
    const yes = b => b ? '<span class="ok">Yes</span>' : '<span class="bad">No</span>';
    const mb = n => n ? (n / 1048576).toFixed(1) + ' MB' : '—';
    const alerts = (al.alerts || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
    body.innerHTML = '<div class="panel"><h2>Recorder health</h2><div class="cards">' +
      card('Free listener', online ? '<span class="ok">Online</span>' : '<span class="bad">Offline</span>', 'Last seen ' + esc(sdAgo(w.seenAt, now))) +
      card('Watching', esc((w.watching != null ? w.watching : '—') + (w.capacity ? ' of ' + w.capacity : '')), w.overflow ? '<span class="warn">' + esc(w.overflow) + ' waiting (over capacity)</span>' : 'None waiting') +
      card('Last heartbeat', esc(sdAgo(st.lastHeartbeat, now)), esc(sdTime(st.lastHeartbeat))) +
      card('Database', esc(mb(st.dbSizeBytes)), esc((st.rows != null ? Number(st.rows).toLocaleString('en-US') : '—') + ' rows')) + '</div>' +
      '<table class="kv" style="margin-top:.6rem"><tbody><tr><td>Paid backup recorder (Euler) set up</td><td>' + yes(st.eulerConfigured) + '</td></tr><tr><td>Push notifications set up</td><td>' + yes(st.pushConfigured) + '</td></tr><tr><td>Checked</td><td>' + esc(sdTime(now)) + '</td></tr></tbody></table>' +
      '<div class="row" style="margin-top:.6rem"><button class="btn ghost sm" id="sd-refresh">Refresh</button><button class="btn ghost sm" id="sd-listener">Check the listener\'s own health page</button></div><div id="sd-l" hidden></div></div>' +
      '<div class="panel"><h2>Alerts (' + alerts.length + ')</h2><div class="table-wrap"><table><thead><tr><th>When</th><th>Level</th><th>What</th><th>Details</th></tr></thead><tbody>' +
      (alerts.map(a => '<tr><td class="small">' + esc(sdTime(a.ts)) + '</td><td><span class="pill ' + (/err|crit|bad/i.test(a.level) ? 'bad' : /warn/i.test(a.level) ? 'warnp' : '') + '">' + esc(a.level || 'info') + '</span></td><td><b>' + esc(a.title) + '</b></td><td class="small">' + esc(a.detail || '') + '</td></tr>').join('') || '<tr><td colspan="4" class="muted">No alerts. All good.</td></tr>') +
      '</tbody></table></div></div>';
    $('sd-refresh').onclick = () => { SD.sub = 'health'; render(); };
    busy($('sd-listener'), $('sd-l'), async () => {
      msg($('sd-l'), 'Asking the listener (it can take up to 30 seconds to wake up)…');
      const r = await local('/local/statdrop/listener');
      $('sd-l').className = 'notice'; $('sd-l').innerHTML = 'The listener answered ' + esc(r.status) + ':<pre class="small">' + esc(JSON.stringify(r.health, null, 2).slice(0, 3000)) + '</pre>';
    });
  }

  // ----- Master key -----
  async function sdSettings(body) {
    const me = await sd('GET', '/me');
    body.innerHTML = '<div class="panel" style="max-width:640px"><h2>Statdrop master key</h2><p class="muted small">Saved on this PC, encrypted for your Windows account. Statdrop says this key is: <b>' + esc(me.role || 'unknown') + '</b>. The key itself is never shown.</p>' +
      '<label class="field">New master key<input id="sd-new" type="password" autocomplete="off" spellcheck="false"></label><div id="sd-km" hidden></div>' +
      '<div class="row"><button class="btn" id="sd-change">Change master key</button><button class="link" id="sd-forget" type="button">Forget the key on this PC</button></div></div>';
    busy($('sd-change'), $('sd-km'), async () => {
      if (!$('sd-new').value.trim()) throw new Error('Paste the new master key first.');
      await local('/local/statdrop/key', { json: { key: $('sd-new').value } }); $('sd-new').value = ''; msg($('sd-km'), 'Saved. Statdrop accepted the new key.');
    });
    $('sd-forget').onclick = async () => { if (!await ask({ title: 'Forget the Statdrop master key?', text: 'This PC forgets it. You\'ll paste it again next time you open Statdrop here. Statdrop itself is not changed.', ok: 'Forget it' })) return; await local('/local/forget', { json: { what: 'statdrop' } }); render(); };
  }

  // ---------- Tax & Compliance ----------
  // One ledger for every program (tagged by program), Schedule C totals, quarters, state
  // nexus, Illinois sales tax, the 1099-K check against PayPal, filings and exports.
  const TX = { sub: 'overview', program: 'all', year: new Date().getFullYear(), period: 'year', from: '', to: '', q: '' };
  const cts = c => money((Number(c) || 0) / 100);
  const pad2 = n => String(n).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function txRange() {
    const y = TX.year, p = TX.period, last = m => new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (p === 'custom' && TX.from && TX.to) return [TX.from, TX.to];
    let m = p.match(/^q([1-4])$/);
    if (m) { const q = +m[1]; return [`${y}-${pad2(q * 3 - 2)}-01`, `${y}-${pad2(q * 3)}-${last(q * 3)}`]; }
    m = p.match(/^irs([1-4])$/);
    if (m) return [[`${y}-01-01`, `${y}-03-31`], [`${y}-04-01`, `${y}-05-31`], [`${y}-06-01`, `${y}-08-31`], [`${y}-09-01`, `${y}-12-31`]][+m[1] - 1];
    m = p.match(/^m(\d{1,2})$/);
    if (m) return [`${y}-${pad2(m[1])}-01`, `${y}-${pad2(m[1])}-${last(+m[1])}`];
    return [`${y}-01-01`, `${y}-12-31`];
  }
  const txQuery = extra => { const [from, to] = txRange(); return '?' + new URLSearchParams(Object.assign({ from, to, program: TX.program }, extra || {})).toString(); };
  async function download(path, name) {
    const res = await local('/local/store' + path, { raw: true });
    const cd = res.headers.get('Content-Disposition') || '', fn = (cd.match(/filename="([^"]+)"/) || [])[1] || name;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: fn });
    document.body.appendChild(a); a.click(); a.remove();
  }
  const card = (label, value, sub) => '<div class="card"><div class="muted small">' + label + '</div><div class="big">' + value + '</div>' + (sub ? '<div class="muted small">' + sub + '</div>' : '') + '</div>';
  const pillOf = st => ({ home: '<span class="pill live">Home state</span>', over: '<span class="pill bad">Over: register</span>', watch: '<span class="pill warn">Watch</span>', no_tax: '<span class="pill off">No sales tax</span>' }[st] || '<span class="pill off">Fine</span>');

  async function taxesView() {
    document.title = '4Leaf Admin · Taxes';
    const [from, to] = txRange();
    const d = await store('/admin/tax/center' + txQuery());
    const progName = id => (d.program_list.find(x => x.id === id) || { name: id }).name;
    const label = TX.program === 'all' ? 'All programs' : progName(TX.program);
    // Period: pick a kind (year, quarter, month, custom), then which one.
    if (ARG && SUBS_OF[ARG]) { TX.sub = ARG; ARG = ''; }
    const kind = TX.period === 'custom' ? 'custom' : TX.period[0] === 'q' ? 'q' : TX.period[0] === 'm' ? 'm' : 'year';
    const kindOpts = [['year', 'Whole year'], ['q', 'A quarter'], ['m', 'A month'], ['custom', 'Custom dates']];
    const whichOpts = kind === 'q' ? [1, 2, 3, 4].map(q => ['q' + q, 'Q' + q + ' (' + MONTHS[q * 3 - 3] + ' to ' + MONTHS[q * 3 - 1] + ')']) : kind === 'm' ? MONTHS.map((n, i) => ['m' + (i + 1), n]) : [];
    const subs = [['overview', 'Overview'], ['ledger', 'Ledger & exports'], ['forms', 'Filing & sales tax']];
    main.innerHTML = '<h1 class="no-print">Taxes</h1>' +
      '<div class="panel no-print filters"><div class="row">' +
      '<label class="field inline">Program<select id="tx-prog"><option value="all">All programs</option>' + d.program_list.map(p => '<option value="' + esc(p.id) + '"' + (p.id === TX.program ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></label>' +
      '<label class="field inline">Year<select id="tx-year">' + d.years.slice().reverse().map(y => '<option' + (y === TX.year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>' +
      '<label class="field inline">Show<select id="tx-kind">' + kindOpts.map(([v, n]) => '<option value="' + v + '"' + (v === kind ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>' +
      (whichOpts.length ? '<select id="tx-which">' + whichOpts.map(([v, n]) => '<option value="' + v + '"' + (v === TX.period ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>' : '') +
      '<span id="tx-custom"' + (TX.period === 'custom' ? '' : ' hidden') + '><label class="field inline">From<input type="date" id="tx-from" value="' + esc(TX.from || from) + '"></label><label class="field inline">To<input type="date" id="tx-to" value="' + esc(TX.to || to) + '"></label><button class="btn sm" id="tx-apply">Show</button></span>' +
      '</div><div class="muted small">Showing <b>' + esc(label) + '</b>, ' + esc(date(from + 'T12:00:00Z')) + ' to ' + esc(date(to + 'T12:00:00Z')) + ' (' + esc(d.range.timezone.replace('_', ' ')) + ' time).</div></div>' +
      '<div class="subtabs no-print">' + subs.map(([id, n]) => '<button data-sub="' + id + '"' + (id === TX.sub ? ' class="on"' : '') + '>' + esc(n) + '</button>').join('') + '</div>' +
      '<div id="m" class="no-print" hidden></div><div id="tx-body"></div>';
    const reload = () => taxesView().catch(e => msg($('m'), e.message, true));
    $('tx-prog').onchange = () => { TX.program = $('tx-prog').value; reload(); };
    $('tx-year').onchange = () => { TX.year = +$('tx-year').value; TX.from = TX.to = ''; reload(); };
    $('tx-kind').onchange = () => {
      const k = $('tx-kind').value, mo = new Date().getMonth();
      if (k === 'custom') { TX.period = 'custom'; $('tx-custom').hidden = false; return; }
      TX.period = k === 'q' ? 'q' + (Math.floor(mo / 3) + 1) : k === 'm' ? 'm' + (mo + 1) : 'year'; reload();
    };
    if ($('tx-which')) $('tx-which').onchange = () => { TX.period = $('tx-which').value; reload(); };
    if ($('tx-apply')) $('tx-apply').onclick = () => { TX.from = $('tx-from').value; TX.to = $('tx-to').value; if (TX.from && TX.to) { TX.year = +TX.from.slice(0, 4); reload(); } };
    main.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => { TX.sub = b.dataset.sub; reload(); });
    const body = $('tx-body'), m = $('m');
    // Each sub-tab is a few sections stacked; each section draws into its own box.
    for (const fn of SUBS_OF[TX.sub] || SUBS_OF.overview) {
      const part = document.createElement('div'); body.appendChild(part);
      await fn(d, part, m, reload, { from, to, label, progName });
    }
  }
  const SUBS_OF = { overview: [txOverview, txQuarters, txStates], ledger: [txLedger, txExports], forms: [txForms, txIllinois] };

  function txOverview(d, body, m, reload, ctx) {
    const t = d.totals, sc = d.schedule_c;
    const progRows = d.programs.slice().sort((a, b) => b.gross_receipts - a.gross_receipts).map(g => '<tr><td><b>' + esc(g.name) + '</b></td><td class="num">' + cts(g.gross_receipts) + '</td><td class="num">' + cts(g.refunds) +
      '</td><td class="num">' + cts(g.merchant_fees) + '</td><td class="num">' + cts(g.net_income) + '</td><td class="num">' + cts(g.sales_tax) + '</td><td class="num">' + g.sales + '</td><td class="no-print"><button class="link" data-prog-csv="' + esc(g.key) + '">CSV</button> · <button class="link" data-prog-show="' + esc(g.key) + '">Show only</button></td></tr>').join('');
    const maxM = Math.max(1, ...d.months.map(x => x.gross_receipts));
    const monthRows = d.months.map(x => '<tr><td>' + esc(MONTHS[+x.key.slice(5) - 1] + ' ' + x.key.slice(0, 4)) + '</td><td style="width:45%"><div class="bar"><i style="width:' + Math.round(100 * Math.max(0, x.gross_receipts) / maxM) + '%"></i></div></td><td class="num">' + cts(x.gross_receipts) + '</td><td class="num">' + cts(x.net_income) + '</td></tr>').join('');
    const freeCount = list => list.reduce((s, x) => s + x.n, 0);
    const openDisputes = d.disputes.filter(x => !/RESOLVED|CLOSED/i.test(x.status || ''));
    body.innerHTML = '<div class="panel"><div class="print-only"><b>4Leaf Software &amp; Development</b>, ' + esc(ctx.label) + ', ' + esc(ctx.from) + ' to ' + esc(ctx.to) + '</div><h2>Schedule C summary</h2>' +
      '<div class="cards">' + card('Gross receipts', cts(t.gross_receipts), esc(sc.gross)) + card('Refunds', cts(t.refunds), esc(sc.refunds)) + card('Net receipts', cts(t.net_receipts), esc(sc.net_receipts)) +
      card('Merchant fees', cts(t.merchant_fees), esc(sc.fees)) + card('Net income', '<b>' + cts(t.net_income) + '</b>', 'After refunds and PayPal fees') + card('Sales tax collected', cts(t.sales_tax), 'Owed to Illinois. Not income, not in gross') + '</div>' +
      '<p class="muted small">' + t.sales + ' payments, ' + t.refund_count + ' refunds. Total money collected including tax: ' + cts(t.collected) + '. Amounts come from PayPal\'s own fee breakdown for each payment. Only your store and program income is here; your other business costs go on the rest of Schedule C.</p>' +
      '<div class="row no-print"><button class="btn sm" id="print">Print / save as PDF</button><button class="btn ghost sm" id="csv-all">Download these transactions (CSV)</button></div></div>' +
      '<div class="panel"><h2>By program</h2><div class="table-wrap"><table><thead><tr><th>Program</th><th class="num">Gross receipts</th><th class="num">Refunds</th><th class="num">PayPal fees</th><th class="num">Net income</th><th class="num">Sales tax</th><th class="num">Payments</th><th class="no-print"></th></tr></thead><tbody>' +
      (progRows || '<tr><td colspan="8" class="muted">No payments in this period.</td></tr>') + '</tbody></table></div><p class="muted small">Every ledger entry is tagged with its program. "CSV" downloads just that program\'s paperwork for this period.</p></div>' +
      '<div class="panel"><h2>By month</h2><div class="table-wrap"><table><thead><tr><th>Month</th><th></th><th class="num">Gross receipts</th><th class="num">Net income</th></tr></thead><tbody>' + (monthRows || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>') + '</tbody></table></div></div>' +
      '<div class="panel"><h2>Not income (for your records)</h2><p class="muted small">Free codes: ' + freeCount(d.not_income.free_codes) + '. Free downloads: ' + freeCount(d.not_income.free_downloads) + '. Beta devices and free trials aren\'t sales, so they aren\'t in the totals above.</p>' +
      (openDisputes.length ? '<div class="notice err">' + openDisputes.length + ' open PayPal dispute(s): ' + openDisputes.map(x => esc(progName(x.product_id) || '?') + ' ' + cts(x.amount) + ' (' + esc(x.reason || '') + ')').join(', ') + '. Answer them in PayPal\'s Resolution Center.</div>' : '<p class="muted small">No open PayPal disputes.</p>') + '</div>';
    function progName(id) { return ctx.progName(id); }
    $('print').onclick = () => window.print();
    busy($('csv-all'), m, () => download('/admin/tax/export.csv' + txQuery({ kind: 'transactions' }), 'transactions.csv'));
    body.querySelectorAll('[data-prog-csv]').forEach(b => b.onclick = () => download('/admin/tax/export.csv' + txQuery({ kind: 'transactions', program: b.dataset.progCsv }), 'transactions.csv').catch(e => msg(m, e.message, true)));
    body.querySelectorAll('[data-prog-show]').forEach(b => b.onclick = () => { TX.program = b.dataset.progShow; reload(); });
  }

  async function txLedger(d, body, m, reload, ctx) {
    body.innerHTML = '<div class="panel"><div class="row"><h2 style="margin:0">Ledger</h2><input id="tx-q" placeholder="Search email, PayPal ID, state…" value="' + esc(TX.q) + '" style="max-width:300px;margin-left:auto"><button class="btn sm" id="tx-search">Search</button></div>' +
      '<p class="muted small">Every money movement for ' + esc(ctx.label.toLowerCase()) + ', newest first. Refunds show as minus.</p><div id="tx-rows"><p class="muted">Loading…</p></div></div>' +
      '<div class="panel"><h2>Add an entry by hand</h2><p class="muted small">Only for money that didn\'t go through PayPal on the website (for example a cash sale). PayPal payments are added automatically.</p>' +
      '<div class="grid-3"><label class="field">Date<input type="date" id="me-date"></label><label class="field">Program<select id="me-prog">' + d.program_list.map(p => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('') + '</select></label>' +
      '<label class="field">Type<select id="me-kind"><option value="sale">Sale</option><option value="refund">Refund</option></select></label>' +
      '<label class="field">Amount received ($, incl. any tax)<input id="me-gross" inputmode="decimal"></label><label class="field">Fee ($)<input id="me-fee" inputmode="decimal" value="0"></label><label class="field">Sales tax in that amount ($)<input id="me-tax" inputmode="decimal" value="0"></label>' +
      '<label class="field">Customer state<input id="me-state" placeholder="Illinois"></label><label class="field">Customer email<input id="me-email"></label><label class="field">Note<input id="me-note"></label></div>' +
      '<div id="me-m" hidden></div><button class="btn sm" id="me-add">Add to ledger</button></div><div id="receipt" class="receipt print-only"></div>';
    if (TX.program !== 'all') $('me-prog').value = TX.program;
    const load = async () => {
      const r = await store('/admin/tax/transactions' + txQuery({ q: TX.q }));
      $('tx-rows').innerHTML = '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Program</th><th>Type</th><th class="num">Total</th><th class="num">Tax</th><th class="num">Fee</th><th class="num">Net</th><th>Customer</th><th>PayPal ID</th><th class="no-print"></th></tr></thead><tbody>' +
        (r.rows.map(x => { const s = x.kind === 'refund' ? -1 : 1; return '<tr><td>' + esc(x.day) + '</td><td><b>' + esc(x.program_name) + '</b> <span class="muted small">' + esc(x.plan_type || '') + '</span></td><td>' + esc(x.kind) + (x.status !== 'completed' ? ' <span class="muted small">' + esc(x.status) + '</span>' : '') +
          '</td><td class="num">' + cts(s * x.gross_amount) + '</td><td class="num">' + cts(s * (x.sales_tax || 0)) + '</td><td class="num">' + cts(s * x.paypal_fee) + '</td><td class="num">' + cts(s * x.net_amount) + '</td><td>' + esc(x.customer_state || '') +
          ' <span class="muted small">' + esc(x.customer_email || '') + '</span></td><td class="small mono">' + esc(x.paypal_transaction_id) + '</td><td class="no-print"><button class="link" data-receipt="' + esc(x.paypal_transaction_id) + '">Receipt</button>' +
          (x.source === 'manual' ? ' · <button class="link" data-del="' + esc(x.paypal_transaction_id) + '">Delete</button>' : '') + '</td></tr>'; }).join('') || '<tr><td colspan="10" class="muted">Nothing in this period.</td></tr>') + '</tbody></table></div>';
    };
    await load();
    $('tx-search').onclick = () => { TX.q = $('tx-q').value.trim(); load().catch(e => msg(m, e.message, true)); };
    $('tx-q').onkeydown = e => { if (e.key === 'Enter') $('tx-search').click(); };
    busy($('me-add'), $('me-m'), async () => {
      await store('/admin/tax/entry', { json: { date: $('me-date').value, program: $('me-prog').value, kind: $('me-kind').value, gross: $('me-gross').value, fee: $('me-fee').value,
        sales_tax: $('me-tax').value, state: $('me-state').value, email: $('me-email').value, note: $('me-note').value } });
      msg($('me-m'), 'Added.'); await load();
    });
    body.onclick = async e => {
      const rc = e.target.closest('[data-receipt]'), del = e.target.closest('[data-del]');
      try {
        if (rc) {
          const r = await store('/admin/tax/receipt?id=' + encodeURIComponent(rc.dataset.receipt)), x = r.row, s = x.kind === 'refund' ? -1 : 1;
          $('receipt').innerHTML = '<h2>' + (x.kind === 'refund' ? 'Refund receipt' : 'Receipt') + '</h2><p><b>' + esc(r.seller.name) + '</b><br>' + esc(r.seller.location) + '<br>' + esc(r.seller.website) + '</p>' +
            '<table class="kv"><tbody><tr><td>Date</td><td>' + esc(x.day) + '</td></tr><tr><td>Customer</td><td>' + esc(x.customer_email || '') + '</td></tr><tr><td>Item</td><td>' + esc(x.program_name) + ' (' + esc(x.plan_type || '') + ')</td></tr>' +
            '<tr><td>Price</td><td>' + cts(s * (x.gross_amount - (x.sales_tax || 0))) + '</td></tr>' + (x.sales_tax ? '<tr><td>Illinois sales tax</td><td>' + cts(s * x.sales_tax) + '</td></tr>' : '') +
            '<tr><td><b>Total</b></td><td><b>' + cts(s * x.gross_amount) + '</b></td></tr><tr><td>Paid with</td><td>PayPal, transaction ' + esc(x.paypal_transaction_id) + '</td></tr></tbody></table>';
          document.body.classList.add('printing-receipt'); window.print(); document.body.classList.remove('printing-receipt');
        }
        if (del && await ask({ title: 'Delete this ledger entry?', text: 'Only entries you added by hand can be deleted.', ok: 'Delete', danger: true })) { await store('/admin/tax/entry/delete', { json: { id: del.dataset.del } }); await load(); }
      } catch (err) { msg(m, err.message, true); }
    };
  }

  function txQuarters(d, body, m, reload) {
    const done = (period, form) => d.filings.find(f => f.period === period && f.form === form && f.status === 'done');
    const row = (q, extra) => '<tr><td><b>' + esc(q.name) + '</b> <span class="muted small">' + esc(q.from) + ' to ' + esc(q.to) + '</span></td><td class="num">' + cts(q.gross_receipts) + '</td><td class="num">' + cts(q.refunds) + '</td><td class="num">' + cts(q.merchant_fees) + '</td><td class="num"><b>' + cts(q.net_income) + '</b></td>' + (extra || '') + '</tr>';
    const head = extra => '<thead><tr><th></th><th class="num">Gross receipts</th><th class="num">Refunds</th><th class="num">PayPal fees</th><th class="num">Net income</th>' + (extra || '') + '</tr></thead>';
    body.innerHTML = '<div class="panel"><h2>Calendar quarters, ' + d.range.year + '</h2><div class="table-wrap"><table>' + head() + '<tbody>' + d.quarters.map(q => row(q)).join('') + '</tbody></table></div></div>' +
      '<div class="panel"><h2>IRS estimated-tax periods, ' + d.range.year + '</h2><p class="muted small">The IRS splits the year differently from calendar quarters. Pay estimated tax (Form 1040-ES) on each period\'s profit by its due date. Your tax preparer can tell you how much to pay.</p><div class="table-wrap"><table>' +
      head('<th>Due</th><th class="no-print">Paid?</th>') + '<tbody>' + d.irs_periods.map((q, i) => { const key = d.range.year + '-P' + (i + 1), f = done(key, '1040-ES');
        return row(q, '<td>' + esc(q.due) + '</td><td class="no-print">' + (f ? '<span class="ok">Paid ' + esc(f.filed_at || '') + '</span> <button class="link" data-undo="' + key + '">undo</button>' : '<button class="btn ghost sm" data-paid="' + key + '" data-due="' + esc(q.due) + '">Mark paid</button>') + '</td>'); }).join('') + '</tbody></table></div></div>';
    body.onclick = async e => {
      const b = e.target.closest('[data-paid],[data-undo]'); if (!b) return;
      try { await store('/admin/tax/filings', { json: b.dataset.paid ? { period: b.dataset.paid, form: '1040-ES', due_date: b.dataset.due, status: 'done' } : { period: b.dataset.undo, form: '1040-ES', status: 'todo' } }); reload(); }
      catch (err) { msg(m, err.message, true); }
    };
  }

  function txStates(d, body) {
    const k = c => '$' + Math.round(c / 100).toLocaleString();
    const nexusRows = d.nexus.map(n => '<tr><td><b>' + esc(n.state) + '</b>' + (n.note ? '<div class="muted small">' + esc(n.note) + '</div>' : '') + '</td><td class="num">' + k(n.usd12) + '<div class="muted small">' + n.tx12 + ' sales</div></td><td class="num">' + k(n.usdCY) + '</td><td class="num">' + k(n.usdPY) + '</td><td>' +
      (n.threshold_usd ? '$' + n.threshold_usd.toLocaleString() + (n.threshold_tx ? (n.both ? ' and ' : ' or ') + n.threshold_tx + ' sales' : '') : (n.threshold_usd === 0 ? 'none' : '')) +
      '</td><td style="width:18%"><div class="bar' + (n.status === 'over' ? ' bad' : n.status === 'watch' ? ' warn' : '') + '"><i style="width:' + Math.min(100, Math.round(n.ratio * 100)) + '%"></i></div></td><td>' + pillOf(n.status) + '</td></tr>').join('');
    const st = d.states.slice().sort((a, b) => b.gross_receipts - a.gross_receipts).map(s => '<tr><td>' + esc(s.key) + '</td><td class="num">' + s.sales + '</td><td class="num">' + cts(s.gross_receipts) + '</td><td class="num">' + cts(s.sales_tax) + '</td></tr>').join('');
    const ct = d.countries.map(s => '<tr><td>' + esc(s.key) + '</td><td class="num">' + s.sales + '</td><td class="num">' + cts(s.gross_receipts) + '</td></tr>').join('');
    body.innerHTML = '<div class="panel"><h2>Sales tax nexus (all programs)</h2><p class="muted small">Once your sales into another state pass its limit, you have to register and collect that state\'s tax (if it taxes software). <b>Watch</b> starts at 70%. Illinois is your home state, so you collect there from the first sale. Limits as of Aug 2026; check a state\'s own site before registering.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>State</th><th class="num">Last 12 months</th><th class="num">This year</th><th class="num">Last year</th><th>Limit</th><th></th><th>Status</th></tr></thead><tbody>' + (nexusRows || '<tr><td colspan="7" class="muted">No sales with a state yet.</td></tr>') + '</tbody></table></div></div>' +
      '<div class="panel"><h2>Sales by state (this period)</h2><div class="table-wrap"><table><thead><tr><th>State</th><th class="num">Payments</th><th class="num">Gross receipts</th><th class="num">Sales tax</th></tr></thead><tbody>' + (st || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>') + '</tbody></table></div>' +
      (ct ? '<h3>Outside the US</h3><div class="table-wrap"><table><thead><tr><th>Country</th><th class="num">Payments</th><th class="num">Gross receipts</th></tr></thead><tbody>' + ct + '</tbody></table></div>' : '') + '</div>';
  }

  function txIllinois(d, body, m, reload) {
    const t = d.tax;
    const rows = d.illinois_months.map(x => '<tr><td>' + esc(MONTHS[+x.key.slice(5) - 1] + ' ' + x.key.slice(0, 4)) + '</td><td class="num">' + cts(x.gross_receipts) + '</td><td class="num">' + cts(x.refunds) + '</td><td class="num">' + cts(x.net_receipts) + '</td><td class="num"><b>' + cts(x.sales_tax) + '</b></td><td class="num">' + x.sales + '</td></tr>').join('');
    body.innerHTML = '<div class="panel"><h2>Illinois sales tax</h2>' +
      (t.enabled ? '<div class="notice"><b class="ok">Collecting</b> ' + esc(t.rate) + '% from Illinois buyers (Illinois Account ID ' + esc(t.account_id) + ').</div>' : '<div class="notice err"><b>Not collecting yet.</b> Turn this on once you\'re registered with the Illinois Department of Revenue (Form REG-1 on MyTax Illinois) and have your Illinois Account ID.</div>') +
      '<p class="muted small">Illinois taxes downloaded software. You sell from ' + esc(t.location) + ', so every Illinois buyer pays your local rate, which is ' + esc(t.default_rate) + '% (6.25% state, 1.75% Cook County, 0.50% Lansing, 1.25% transit). Buyers in other states pay nothing. The tax is added at checkout for Gearleaf and Leafious and is kept out of your gross receipts.</p>' +
      '<div class="grid-3"><label class="field">Collect Illinois sales tax<select id="il-on"><option value="0">Off</option><option value="1"' + (t.enabled ? ' selected' : '') + '>On</option></select></label>' +
      '<label class="field">Rate (%)<input id="il-rate" value="' + esc(t.rate) + '" inputmode="decimal"></label><label class="field">Illinois Account ID<input id="il-acct" value="' + esc(t.account_id) + '" placeholder="From MyTax Illinois"></label></div>' +
      '<div id="il-m" hidden></div><div class="row"><button class="btn sm" id="il-save">Save</button><button class="btn ghost sm" data-open="https://mytax.illinois.gov/">Open MyTax Illinois</button><button class="btn ghost sm" data-open="https://mytax.illinois.gov/_/#1">Check the rate (Tax Rate Finder)</button></div></div>' +
      '<div class="panel"><h2>For your Illinois return (Form ST-1), ' + d.range.year + '</h2><p class="muted small">Illinois sales only. Illinois tells you whether to file monthly, quarterly or yearly when you register. Add up the months your return covers.</p><div class="table-wrap"><table><thead><tr><th>Month</th><th class="num">Illinois receipts</th><th class="num">Refunds</th><th class="num">Taxable receipts</th><th class="num">Tax collected</th><th class="num">Sales</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="muted">No Illinois sales yet.</td></tr>') + '</tbody></table></div><button class="btn ghost sm" id="il-csv">Download Illinois months (CSV)</button></div>';
    busy($('il-save'), $('il-m'), async () => {
      await store('/admin/tax/settings', { json: { enabled: $('il-on').value === '1', rate: $('il-rate').value, account_id: $('il-acct').value } });
      msg($('il-m'), 'Saved. Checkout uses it within a minute.'); setTimeout(reload, 800);
    });
    busy($('il-csv'), m, () => download('/admin/tax/export.csv?' + new URLSearchParams({ kind: 'illinois', from: d.range.year + '-01-01', to: d.range.year + '-12-31', program: 'all' }), 'illinois.csv'));
  }

  function txForms(d, body, m, reload) {
    const k = d.form_1099k, y = d.range.year;
    const over = k.paypal_gross / 100 > k.threshold_usd && k.paypal_count > k.threshold_tx;
    const filings = d.filings.filter(f => f.form !== '1040-ES' || f.status !== 'done');
    const std = [['1040-ES', y + '-P1', y + '-04-15'], ['1040-ES', y + '-P2', y + '-06-15'], ['1040-ES', y + '-P3', y + '-09-15'], ['1040-ES', y + '-P4', (y + 1) + '-01-15'],
      ['Form 1040 with Schedule C and SE', y + '-annual', (y + 1) + '-04-15'], ['IL-1040', y + '-annual', (y + 1) + '-04-15']];
    body.innerHTML = '<div class="panel"><h2>1099-K check, ' + y + '</h2><p class="muted small">PayPal sends a 1099-K only when a year passes <b>both</b> $' + k.threshold_usd.toLocaleString() + ' and ' + k.threshold_tx + ' payments. The income counts either way. The 1099-K shows money before refunds and fees, for everything on your PayPal account.</p>' +
      '<table class="kv"><tbody><tr><td>PayPal says you received</td><td>' + cts(k.paypal_gross) + ' in ' + k.paypal_count + ' payments' + (k.paypal_first ? ' <span class="muted small">(' + esc(date(k.paypal_first)) + ' to ' + esc(date(k.paypal_last)) + ')</span>' : '') + '</td></tr>' +
      '<tr><td>Your ledger (all programs)</td><td>' + cts(k.ledger_gross) + ' in ' + k.ledger_count + ' payments</td></tr>' +
      '<tr><td>PayPal payments not in the ledger</td><td>' + (k.unmatched_count ? '<b>' + k.unmatched_count + '</b> (' + cts(k.unmatched_gross) + '). These are usually personal payments or money from outside the website. Check them in the CSV.' : 'none') + '</td></tr>' +
      '<tr><td>Will you get a 1099-K?</td><td>' + (over ? '<b>Likely yes</b>' : 'Not so far this year') + '</td></tr><tr><td>Last checked with PayPal</td><td>' + (k.synced_at ? esc(nice(k.synced_at)) : 'never') + '</td></tr></tbody></table>' +
      '<div id="sync-m" hidden></div><div class="row"><button class="btn sm" id="sync">Check with PayPal now (' + y + ')</button><button class="btn ghost sm" id="k-csv">Download the check (CSV)</button></div>' +
      '<p class="muted small">This also adds any payment the ledger missed, like Leafious payments from before this tab existed.</p></div>' +
      '<div class="panel"><h2>W-9 and 1099-NEC</h2><p class="muted small">You don\'t pay anyone through 4Leaf (no affiliates, creators or contractors), so there\'s nothing to file. If you start paying people, get a W-9 from each before paying, and file a 1099-NEC by January 31 for anyone paid over the yearly limit.</p></div>' +
      '<div class="panel"><h2>Customer receipts</h2><p class="muted small">PayPal emails every buyer a receipt. To print or save one yourself, go to <b>Ledger &amp; exports</b> and click <b>Receipt</b> next to the payment.</p></div>' +
      '<div class="panel"><h2>Filing checklist, ' + y + '</h2><div class="table-wrap"><table><thead><tr><th>Form</th><th>Period</th><th>Due</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>' +
      (filings.map(f => '<tr><td><b>' + esc(f.form) + '</b></td><td>' + esc(f.period) + '</td><td>' + esc(f.due_date || '') + '</td><td>' + (f.status === 'done' ? '<span class="ok">Done ' + esc(f.filed_at || '') + '</span>' : f.status === 'not_needed' ? 'Not needed' : 'To do') + '</td><td class="small">' + esc(f.note || '') + '</td><td>' +
        (f.status !== 'done' ? '<button class="link" data-f-done="' + esc(f.period) + '|' + esc(f.form) + '|' + esc(f.due_date || '') + '">Mark done</button> · ' : '') + '<button class="link" data-f-del="' + esc(f.period) + '|' + esc(f.form) + '">Remove</button></td></tr>').join('') || '<tr><td colspan="6" class="muted">Nothing yet. Add the usual deadlines below.</td></tr>') +
      '</tbody></table></div><div class="row"><button class="btn ghost sm" id="f-std">Add the usual ' + y + ' deadlines</button></div>' +
      '<div class="grid-3"><label class="field">Form<input id="f-form" placeholder="ST-1 (Illinois sales tax)"></label><label class="field">Period<input id="f-period" placeholder="' + y + '-12"></label><label class="field">Due date<input type="date" id="f-due"></label></div>' +
      '<label class="field">Note<input id="f-note"></label><div id="f-m" hidden></div><button class="btn sm" id="f-add">Add</button></div>';
    busy($('sync'), $('sync-m'), async () => {
      const now = new Date(), last = y < now.getFullYear() ? 12 : now.getMonth() + 1;
      let added = 0, rows = 0;
      for (let mo = 1; mo <= last; mo++) {
        if (y === 2026 && mo < 12) continue; // the store started in December 2026
        msg($('sync-m'), 'Checking ' + MONTHS[mo - 1] + ' ' + y + '…');
        const r = await store('/admin/tax/sync', { json: { month: y + '-' + pad2(mo) } });
        added += r.added; rows += r.rows;
      }
      msg($('sync-m'), 'Done. PayPal listed ' + rows + ' transactions; ' + added + ' missing payment(s) added to the ledger.');
      setTimeout(reload, 1500);
    });
    busy($('k-csv'), m, () => download('/admin/tax/export.csv?' + new URLSearchParams({ kind: '1099k', from: y + '-01-01', to: y + '-12-31' }), '1099k.csv'));
    busy($('f-std'), $('f-m'), async () => { for (const [form, period, due] of std) if (!d.filings.some(f => f.form === form && f.period === period)) await store('/admin/tax/filings', { json: { form, period, due_date: due } }); reload(); });
    busy($('f-add'), $('f-m'), async () => { await store('/admin/tax/filings', { json: { form: $('f-form').value, period: $('f-period').value, due_date: $('f-due').value, note: $('f-note').value } }); reload(); });
    body.querySelectorAll('[data-f-done]').forEach(b => b.onclick = async () => { const [period, form, due] = b.dataset.fDone.split('|'); try { await store('/admin/tax/filings', { json: { period, form, due_date: due, status: 'done' } }); reload(); } catch (e) { msg(m, e.message, true); } });
    body.querySelectorAll('[data-f-del]').forEach(b => b.onclick = async () => { const [period, form] = b.dataset.fDel.split('|'); try { await store('/admin/tax/filings', { json: { period, form, delete: true } }); reload(); } catch (e) { msg(m, e.message, true); } });
  }

  function txExports(d, body, m, reload, ctx) {
    const list = [['transactions', 'Every transaction', 'One line per payment or refund, tagged with its program.'], ['programs', 'Totals by program', 'Schedule C numbers for each program.'],
      ['months', 'Totals by month and program', ''], ['states', 'Totals by state', 'For sales tax and nexus records.'], ['illinois', 'Illinois sales by month', 'For your Illinois sales tax return (ST-1).']];
    body.innerHTML = '<div class="panel"><h2>Exports</h2><p class="muted small">Each file covers <b>' + esc(ctx.label) + '</b>, ' + esc(ctx.from) + ' to ' + esc(ctx.to) + '. Change the program or period at the top to get a different set. Files open in Excel or Google Sheets.</p>' +
      '<div class="table-wrap"><table><tbody>' + list.map(([k, n, h]) => '<tr><td><b>' + esc(n) + '</b><div class="muted small">' + esc(h) + '</div></td><td class="num"><button class="btn ghost sm" data-x="' + k + '">Download CSV</button></td></tr>').join('') +
      '<tr><td><b>1099-K check</b><div class="muted small">Everything PayPal saw on your account in ' + d.range.year + ', marked in or not in the ledger. Run "Check with PayPal" on Filing &amp; sales tax first.</div></td><td class="num"><button class="btn ghost sm" data-x="1099k">Download CSV</button></td></tr>' +
      '<tr><td><b>Schedule C summary (PDF)</b><div class="muted small">Opens the Overview and the print window. Choose "Save as PDF".</div></td><td class="num"><button class="btn sm" id="x-pdf">Save as PDF</button></td></tr></tbody></table></div></div>';
    body.querySelectorAll('[data-x]').forEach(b => busy(b, m, () => download('/admin/tax/export.csv' + txQuery({ kind: b.dataset.x }), b.dataset.x + '.csv')));
    $('x-pdf').onclick = async () => { TX.sub = 'overview'; await taxesView(); setTimeout(() => window.print(), 300); };
  }

  // ---------- a program's tab ----------
  async function productView(id) {
    document.title = '4Leaf Admin';
    const p = PRODUCTS.find(x => x.id === id) || PRODUCTS[0];
    if (!p) return;
    if (p.id !== id) { current = p.id; drawTabs(); }
    // Show the page right away and fill each part as its answer arrives.
    const isLeaf = p.id === 'leafious';
    main.innerHTML = head(p) + '<div id="m" hidden></div>' +
      '<div class="row" style="margin:-.3rem 0 1rem"><button class="btn ghost sm" data-go="free" data-arg="' + esc(p.id) + '">🎁 Give free access</button><button class="btn ghost sm" data-go="prices">🏷️ Prices</button><button class="btn ghost sm" data-go="customers">🔎 Find a customer</button></div>' +
      (isLeaf ? '<div id="leafious"><p class="muted">Loading Leafious…</p></div>' : '') +
      '<div id="storeinfo"></div>' + (isLeaf ? '' : codesPanels(p)) + '<div id="fd"><div class="panel"><h2>Free downloads</h2><p class="muted">Loading…</p></div></div>';
    const jobs = [];
    if (isLeaf) jobs.push(leafiousPanel($('leafious')));
    else jobs.push(wireCodes(p));
    jobs.push(status().then(s => { const sp = s.products && s.products[p.id]; if (sp && current === p.id) $('storeinfo').innerHTML = storeInfoPanel(p, sp); }));
    jobs.push(freeDownloads().then(fd => { if (current === p.id) $('fd').innerHTML = freeDownloadsPanel(fd.downloads.filter(x => x.product_id === p.id)); }));
    const results = await Promise.allSettled(jobs);
    const bad = results.find(r => r.status === 'rejected' && r.reason instanceof Need && r.reason.message === 'needlogin') || results.find(r => r.status === 'rejected');
    if (bad && current === p.id) { if (bad.reason instanceof Need) throw bad.reason; msg($('m'), bad.reason.message + ' (click Refresh to try again)', true); }
  }

  function storeInfoPanel(p, sp) {
    return '<div class="panel"><h2>Store</h2><table class="kv"><tbody>' +
      '<tr><td>On the website</td><td>' + (sp.live ? '<b class="ok">On sale</b> (people can buy it)' : '<span class="warn">Not on sale yet</span> (nobody can buy it yet)') + '</td></tr>' +
      '<tr><td>Price</td><td>$' + esc(sp.lifetime_price) + ' lifetime license + $' + esc(sp.updates_price) + '/' + esc(String(sp.updates_interval || 'year').toLowerCase()) + ' Updates &amp; Priority Support · <a href="#" data-go="prices">change</a></td></tr></tbody></table></div>';
  }

  function codesPanels(p) {
    return '<div class="panel"><h2>Upload a new version</h2><p class="muted small">Buyers can download a version if it was uploaded before they bought, or while their updates plan is active.</p>' +
      '<div class="grid-2"><label class="field">Version<input id="r-version" placeholder="1.5.2"></label><label class="field">Program file<input id="r-file" type="file" accept=".exe,.msi,.zip"></label></div>' +
      '<div id="r-m" hidden></div><button class="btn" id="upload">Upload</button><h3>Versions</h3><div class="table-wrap"><table><thead><tr><th>Version</th><th>File</th><th>Uploaded</th></tr></thead><tbody id="releases"></tbody></table></div></div>' +
      '<div class="panel"><h2>Free keys given for ' + esc(p.name) + '</h2><p class="muted small">Make new ones on <a href="#" data-go="free" data-arg="' + esc(p.id) + '">Free access</a>.</p><div class="table-wrap"><table><thead><tr><th>Key</th><th>Who</th><th>PCs</th><th>Status</th></tr></thead><tbody id="free"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div></div>';
  }
  async function wireCodes(p) {
    const fill = async () => {
      const [r, fl] = await Promise.all([releases(), freeCodes()]);
      if (current !== p.id) return;
      $('releases').innerHTML = r.releases.filter(x => x.product_id === p.id).map(x => '<tr><td class="mono">' + esc(x.version) + '</td><td>' + esc(x.file_name) + ' <span class="muted small">' + esc(size(x.size)) + '</span></td><td>' + esc(date(x.released_at)) + '</td></tr>').join('') || '<tr><td colspan="3" class="muted">None yet</td></tr>';
      $('free').innerHTML = fl.licenses.filter(x => x.product_id === p.id).map(x => '<tr><td class="mono">' + esc(x.license_key) + '</td><td>' + esc(x.customer_name || '') + ' <span class="muted small">' + esc(x.customer_email) + '</span>' +
        (x.note ? '<br><span class="muted small">' + esc(x.note) + '</span>' : '') + '</td><td>' + esc(x.pcs) + '</td><td>' + esc(x.status) + '</td></tr>').join('') || '<tr><td colspan="4" class="muted">None yet</td></tr>';
    };
    const refill = async () => { forget('releases', 'freecodes'); await fill(); };
    busy($('upload'), $('r-m'), async () => {
      const f = $('r-file').files[0], v = $('r-version').value.trim();
      if (!f || !v) throw new Error('Choose the program file and type its version number.');
      msg($('r-m'), 'Checking ' + f.name + '…');
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), x => x.toString(16).padStart(2, '0')).join('');
      msg($('r-m'), 'Uploading ' + f.name + '… keep this window open.');
      const q = new URLSearchParams({ product: p.id, version: v, filename: f.name, sha256: sha });
      await store('/admin/releases?' + q, { method: 'PUT', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      $('r-version').value = ''; $('r-file').value = '';
      await refill(); msg($('r-m'), 'Uploaded ' + f.name + '.');
    });
    await fill();
  }

  // ---------- Leafious key actions (shared by the Leafious tab, Find a customer and Free access) ----------
  // Leafious bills through the same PayPal account as the store, so the store cancels its
  // subscriptions by PayPal ID. Sandbox (test) subscriptions can't be cancelled that way.
  const cancelLeafBilling = async s => {
    if (s.env === 'sandbox') throw new Error('This is a test (Sandbox) subscription. Cancel it in the PayPal sandbox.');
    const r = await store('/admin/licenses/cancel-billing', { json: { subscription_id: s.subscriptionId } });
    return String(r.status || '').toLowerCase();
  };
  function leafActionSelect(s, i) {
    const devs = (s.devices || []).map(d => '<option value="dev:' + esc(d) + '">Remove device ' + esc(String(d).slice(0, 8).toUpperCase()) + '</option>').join('');
    return '<select data-lsub="' + esc(i) + '"><option value="">Choose…</option><option value="d7">Give 7 free days</option><option value="d30">Give 30 free days</option>' + devs +
      (s.revoked ? '<option value="restore">Restore access</option>' : '<option value="revoke">Turn off access</option>') +
      (s.subscriptionId ? '<option value="billing">Cancel PayPal billing…</option>' : '') + '<option value="delete">Delete key</option></select>';
  }
  function wireLeafActions(box, list, reload, out) {
    box.querySelectorAll('[data-lsub]').forEach(sel => sel.onchange = async () => {
      const idx = sel.dataset.lsub, s = list[+String(idx).replace(/^\D+-/, '')], v = sel.value; sel.value = '';
      if (!v || !s) return;
      const paid = s.subscriptionId && (s.status === 'active' || s.status === 'past_due');
      const billingNote = 'PayPal billing (subscription <span class="mono">' + esc(s.subscriptionId || '') + '</span>) is separate.';
      let action, data = { key: s.key }, done, cancelPP = false;
      if (v === 'd7' || v === 'd30') { action = 'grantTime'; data.days = v === 'd7' ? 7 : 30; done = data.days + ' free days added.'; }
      else if (v === 'revoke') {
        const r = await ask({ title: 'Turn off access for ' + s.key + '?', text: 'Leafious locks for them within 5 minutes.' + (paid ? ' ' + billingNote : ''), check: paid ? 'Also cancel their PayPal billing' : null, checked: true, ok: 'Turn off', danger: true });
        if (!r) return; action = 'revoke'; done = 'Access turned off.'; cancelPP = r.checked;
      }
      else if (v === 'restore') { action = 'restore'; done = 'Access restored.'; }
      else if (v === 'billing') {
        if (!await ask({ title: 'Cancel PayPal billing for ' + s.key + '?', text: 'PayPal stops charging them (subscription <span class="mono">' + esc(s.subscriptionId) + '</span>). Their key keeps working until the time they paid for runs out.', ok: 'Cancel billing', danger: true })) return;
        try { const st = await cancelLeafBilling(s); forget('leafsubs'); await reload(); msg(out, 'Billing cancelled (PayPal says: ' + st + ').'); } catch (err) { if (err instanceof Need) render(); else msg(out, err.message, true); }
        return;
      }
      else if (v === 'delete') {
        const r = await ask({ title: 'Delete key ' + s.key + ' forever?', text: 'It stops working on every device and can\'t be brought back.' + (paid ? ' ' + billingNote + ' <b>PayPal keeps charging them unless it\'s cancelled.</b>' : ''), type: 'delete', check: paid ? 'Also cancel their PayPal billing' : null, checked: true, ok: 'Delete key', danger: true });
        if (!r) return; action = 'deleteLicense'; done = 'Key deleted.'; cancelPP = r.checked;
      }
      else if (v.startsWith('dev:')) { action = 'removeDevice'; data.device = v.slice(4); done = 'Device removed. They can use the key on another device now.'; }
      try {
        if (cancelPP) { const st = await cancelLeafBilling(s); done += ' PayPal billing cancelled (' + st + ').'; } // first, so a failed cancel leaves the key alone
        await leaf(action, data);
        await reload(); msg(out, done);
      } catch (err) { if (err instanceof Need) render(); else msg(out, err.message, true); }
    });
  }

  // ---------- Leafious owner controls (signed with the owner key by the app) ----------
  const MODES = { unlimited: 'Free for everyone (no paywall)', trial: 'Free trial, then subscribe', subscribe: 'Must subscribe' };
  const localInput = iso => { if (!iso) return ''; const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

  async function leafiousPanel(box) {
    let state = await leafState(), cfg = {};
    box.innerHTML = '<div class="panel"><h2>Right now</h2><table class="kv"><tbody id="l-status"></tbody></table><p class="muted small">PayPal keys and Live/Sandbox are on the <a href="#" data-go="payments">PayPal</a> page. Prices are on <a href="#" data-go="prices">Prices</a>.</p></div>' +
      '<div class="panel"><h2>Settings</h2><div class="grid-2">' +
      '<label class="field">Who can use Leafious<select id="s-mode"><option value="unlimited">Free for everyone (no paywall)</option><option value="trial">Free trial, then subscribe</option><option value="subscribe">Must subscribe (no trial)</option></select></label>' +
      '<label class="field">Free trial length (days)<input id="s-days" type="number" min="1" max="60"></label>' +
      '<label class="field">Beta testers get free (months)<input id="s-bmonths" type="number" min="0" max="24"></label>' +
      '<label class="field">Beta cutoff: anyone who used Leafious before this time is a beta tester<input id="s-cutoff" type="datetime-local"></label></div>' +
      '<div style="margin-bottom:.6rem"><button class="btn ghost sm" id="s-now">Set cutoff to right now</button></div>' +
      '<label class="field">Subscribe screen title<input id="s-stitle"></label><label class="field">Subscribe screen message (optional)<input id="s-smsg"></label>' +
      '<label class="field">Banner shown to everyone in the app (optional)<input id="s-banner"></label><div id="s-m" hidden></div><button class="btn" id="s-save">Save settings</button>' +
      '<p class="muted small">Apps pick up saved settings the next time they check in.</p></div>' +
      '<div class="panel"><h2>Subscribers &amp; keys</h2><div id="u-m" hidden></div>' +
      '<div class="row" style="margin-bottom:.6rem"><button class="btn ghost sm" id="subs-load">Refresh</button><button class="btn ghost sm" id="limit"></button><button class="btn ghost sm" data-go="free" data-arg="leafious">🎁 Give someone free Leafious</button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Key</th><th>Who</th><th>Plan</th><th>Status</th><th>Active until</th><th>Devices</th><th></th></tr></thead><tbody id="subs"></tbody></table></div></div>' +
      '<div class="panel"><h2>Devices</h2><p class="muted small">Every PC and phone that has opened Leafious.</p><div id="d-m" hidden></div><div class="row" style="margin-bottom:.6rem"><button class="btn ghost sm" id="dev-load">Refresh</button><span class="muted small" id="dev-sum"></span></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Device</th><th>Type</th><th>Version</th><th>First seen</th><th>Last seen</th><th></th><th></th></tr></thead><tbody id="devs"></tbody></table></div></div>';

    function draw() {
      cfg = leafCfg(state);
      const pl = state.paypal || {}, beta = cfg.beta || {}, pp = pl[cfg.env === 'live' ? 'live' : 'sandbox'] || {};
      $('l-status').innerHTML = [
        ['Who can use it', esc(MODES[cfg.mode] || cfg.mode || 'not set') + (cfg.mode === 'trial' && cfg.trial ? ' (' + esc(cfg.trial.days) + ' days)' : '')],
        ['Payments', (cfg.env === 'live' ? '<span class="ok">Live (real money)</span>' : 'Sandbox (test money)') + ' · PayPal ' + (pp.clientId ? '<span class="ok">ready</span>' : '<span class="bad">no keys</span>')],
        ['Prices', (cfg.plans || []).map(p => esc(p.name) + ' $' + esc(p.price) + '/' + esc(p.interval)).join(' · ') || 'none'],
        ['Beta testers', beta.cutoff ? esc(beta.months) + ' months free for anyone who used it before ' + esc(nice(beta.cutoff)) : '<span class="bad">off (no cutoff set)</span>'],
        ['Devices that have used Leafious', esc(state.betaDevices)], ['Settings saved', esc(nice(cfg.issued))]
      ].map(([a, b]) => '<tr><td>' + a + '</td><td>' + b + '</td></tr>').join('');
      $('s-mode').value = cfg.mode || 'unlimited';
      $('s-days').value = (cfg.trial && cfg.trial.days) || 3;
      $('s-bmonths').value = beta.months != null ? beta.months : 3;
      $('s-cutoff').value = localInput(beta.cutoff);
      $('s-stitle').value = (cfg.subscribe && cfg.subscribe.title) || '';
      $('s-smsg').value = (cfg.subscribe && cfg.subscribe.message) || '';
      $('s-banner').value = cfg.banner || '';
    }
    const refresh = async () => { forget('leafstate'); state = await leafState(); draw(); };
    draw();

    $('s-now').onclick = () => { $('s-cutoff').value = localInput(new Date().toISOString()); };
    busy($('s-save'), $('s-m'), async () => {
      const mode = $('s-mode').value, env = cfg.env === 'live' ? 'live' : 'sandbox';
      const days = Math.max(1, Math.round(Number($('s-days').value) || 3));
      const months = Math.max(0, Math.round(Number($('s-bmonths').value) || 0));
      const cutoff = $('s-cutoff').value ? new Date($('s-cutoff').value).toISOString() : null;
      if (mode !== 'unlimited') {
        const pp = (state.paypal || {})[env] || {};
        if (!pp.clientId) throw new Error('Save the PayPal ' + env + ' keys first (PayPal page), or people won\'t be able to pay.');
        const ready = (cfg.plans || []).every(p => { const m = (pp.planmap || {})[p.id]; return m && m.paypalPlanId && m.price === p.price && m.interval === p.interval; });
        if (!ready) { msg($('s-m'), 'Sending prices to PayPal (' + env + ')…'); await leaf('syncPlans', { env, plans: cfg.plans || [] }); }
      }
      if (months > 0 && !cutoff) throw new Error('Set the beta cutoff (the "right now" button), or beta testers won\'t get their free months.');
      if (mode !== cfg.mode && mode !== 'unlimited' && !await ask({ title: 'Turn on the paywall?', text: 'From the next check-in, Leafious asks people to ' + (mode === 'trial' ? 'subscribe after a ' + days + '-day free trial' : 'subscribe before using it') + ' (' + (env === 'live' ? 'real money' : 'test money') + ').', ok: 'Turn it on' })) return;
      await publishLeafious({ ...cfg, mode, env,
        trial: { ...(cfg.trial || {}), kind: (cfg.trial && cfg.trial.kind) || 'days', days },
        beta: { ...(cfg.beta || {}), months, cutoff },
        subscribe: { ...(cfg.subscribe || {}), title: $('s-stitle').value.trim(), message: $('s-smsg').value.trim() },
        banner: $('s-banner').value.trim() });
      await refresh();
      msg($('s-m'), 'Settings saved. Apps pick them up the next time they check in.');
    });
    let subs = [];
    const TYPES = { windows: 'Windows', android: 'Android', ios: 'iPhone', unknown: 'Not reported yet' };
    function drawSubs() {
      const limit = (state.settings && state.settings.deviceLimit) || 3;
      $('limit').textContent = limit + ' devices per license (change)';
      $('subs').innerHTML = subs.map((s, i) => {
        const who = [s.name, s.email, s.note].filter(x => x && String(x).trim()).join(' · ');
        const st = s.revoked ? '<span class="bad">turned off</span>' : esc(s.status || '');
        return '<tr><td class="mono">' + esc(s.key) + (s.env === 'sandbox' && s.subscriptionId ? ' <span class="pill">TEST</span>' : '') + '</td><td>' + esc(who || 'No name') + '</td><td>' + esc(s.plan || (s.subscriptionId ? '' : 'Free key')) + '</td><td>' + st + '</td><td>' +
          esc(nice(s.activeUntil)) + '</td><td>' + esc((s.devices || []).length) + '</td><td>' + leafActionSelect(s, 'l-' + i) + '</td></tr>';
      }).join('') || '<tr><td colspan="7" class="muted">No subscribers yet.</td></tr>';
      wireLeafActions($('subs'), subs, loadSubs, $('u-m'));
    }
    const loadSubs = async () => { forget('leafsubs'); subs = (await leafSubs()).subscribers || []; drawSubs(); };
    busy($('subs-load'), $('u-m'), loadSubs);
    $('limit').onclick = async () => {
      const cur = (state.settings && state.settings.deviceLimit) || 3;
      const v = await askText('Device limit', 'How many PCs and phones can one subscription or key unlock?', cur);
      if (v == null) return;
      const n = parseInt(v, 10); if (!(n > 0)) return msg($('u-m'), 'Type a number like 3.', true);
      try { await leaf('setDeviceLimit', { limit: n }); await refresh(); drawSubs(); msg($('u-m'), 'Device limit saved.'); } catch (err) { msg($('u-m'), err.message, true); }
    };
    let devs = [];
    function drawDevs() {
      const now = Date.now(), within = (d, ms) => d.last && now - new Date(d.last).getTime() < ms;
      $('dev-sum').textContent = devs.length + ' devices · ' + devs.filter(d => within(d, 20 * 60e3)).length + ' online now · ' + devs.filter(d => within(d, 864e5)).length + ' today · ' + devs.filter(d => d.beta).length + ' beta testers';
      $('devs').innerHTML = devs.slice().sort((a, b) => String(b.last || '').localeCompare(String(a.last || ''))).map(d =>
        '<tr><td><span class="mono">' + esc(String(d.device).slice(0, 8).toUpperCase()) + '</span>' + (d.note ? ' ' + esc(d.note) : '') + '</td><td>' + esc(TYPES[d.platform || 'unknown'] || d.platform) + '</td><td>' + esc(d.version || 'older') + '</td><td>' +
        esc(date(d.first)) + '</td><td>' + esc(nice(d.last)) + '</td><td>' + (d.beta ? '<span class="pill off">Beta</span> ' : '') + (d.key ? '<span class="pill">' + (String(d.key).startsWith('LF-') ? 'Has key' : 'Licensed') + '</span>' : '') +
        '</td><td><button class="btn ghost sm" data-note="' + esc(d.device) + '">Label</button></td></tr>').join('') || '<tr><td colspan="7" class="muted">None yet.</td></tr>';
    }
    const loadDevs = async () => { forget('leafdevs'); devs = (await leafDevs()).devices || []; drawDevs(); };
    busy($('dev-load'), $('d-m'), loadDevs);
    $('devs').onclick = async e => {
      const id = e.target.dataset && e.target.dataset.note; if (!id) return;
      const d = devs.find(x => x.device === id);
      const note = await askText('Label device ' + id.slice(0, 8).toUpperCase(), 'Label (e.g. a tester\'s name)', (d && d.note) || '');
      if (note == null) return;
      try { await leaf('setDeviceNote', { device: id, note: note.trim() }); await loadDevs(); msg($('d-m'), 'Label saved.'); } catch (err) { msg($('d-m'), err.message, true); }
    };
    drawSubs();
    leafSubs().then(r => { subs = r.subscribers || []; drawSubs(); }).catch(e => msg($('u-m'), e.message, true));
    leafDevs().then(r => { devs = r.devices || []; drawDevs(); }).catch(e => msg($('d-m'), e.message, true));
  }

  // ---------- Ringside (master editor; agency admins keep using 4leafsoftware.com/ringside/admin with their codes) ----------
  const rs = (action, payload) => local('/local/ringside/call', { json: Object.assign({ action }, payload || {}) });
  const when = iso => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  async function ringsideView() {
    document.title = '4Leaf Admin';
    let filter = 'active';
    let [ov, cd] = await Promise.all([rs('overview', { match_status: filter }), rs('list_codes')]);
    main.innerHTML = '<div class="head"><span class="icon">🥊</span><div><h1>Ringside</h1><div class="muted small">TikTok LIVE battle board · your master controls</div></div>' +
      '<div class="row" style="margin-left:auto"><button class="btn ghost sm" data-open="https://4leafsoftware.com/ringside/">Open Ringside</button><button class="btn ghost sm" id="rs-reload">Refresh</button></div></div><div id="m" hidden></div>' +
      '<div class="panel"><h2>Admin access codes</h2><p class="muted small">After you approve an agency, make a code for its owner. They sign in at 4leafsoftware.com/ringside/admin and can only manage that one agency\'s roster (approve or remove members, new join code). Only you can make, turn off or remove codes, here.</p>' +
      '<div class="row"><select id="c-agency" style="min-width:220px"></select><input id="c-label" placeholder="Who is it for? e.g. Jess (owner)" maxlength="60" style="min-width:240px"><button class="btn" id="c-make">Make code</button></div><div id="c-new" hidden></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Agency</th><th>For</th><th>Code</th><th>Status</th><th>Last used</th><th></th></tr></thead><tbody id="codes"></tbody></table></div></div>' +
      '<div class="panel"><h2>Agency applications</h2><div id="pending"></div></div>' +
      '<div class="panel"><h2>Agencies</h2><div class="table-wrap"><table><thead><tr><th>Agency</th><th>Lead</th><th>Status</th><th>Join code</th><th></th></tr></thead><tbody id="agencies"></tbody></table></div></div>' +
      '<div class="panel"><div class="row" style="justify-content:space-between"><h2>Matches</h2><select id="mf"><option value="active">Active / disputed</option><option value="finished">Finished</option><option value="all">All</option></select></div><div id="matches"></div></div>' +
      '<div class="panel"><h2>Creator tools</h2><div class="grid-3">' +
      '<label class="field">@handle<input id="t-handle"></label><label class="field">New 4-digit PIN<input id="t-pin" maxlength="4"></label><label class="field">League<select id="t-league"><option>A</option><option>B</option><option>C</option><option>D</option></select></label></div>' +
      '<div class="row"><button class="btn ghost sm" id="t-pinbtn">Reset PIN</button><button class="btn ghost sm" id="t-leaguebtn">Set league</button><button class="btn ghost sm" id="t-del">Delete profile</button></div>' +
      '<p class="muted small">Delete profile frees a handle someone claimed by mistake. It deletes their matches too.</p></div>' +
      '<div class="panel"><h2>Score watcher</h2><div id="watcher"></div></div>';
    const say = (t, err) => msg($('m'), t, err);
    function draw() {
      const approved = ov.agencies.filter(a => a.status === 'approved');
      $('c-agency').innerHTML = approved.length ? approved.map(a => '<option value="' + esc(a.id) + '">' + esc(a.name) + ' [' + esc(a.tag) + ']</option>').join('') : '<option value="">Approve an agency first</option>';
      $('codes').innerHTML = cd.codes.map(c => '<tr><td>' + (c.rs_agencies ? esc(c.rs_agencies.name) + ' [' + esc(c.rs_agencies.tag) + ']' : '<span class="warn">none (old code, won\'t work)</span>') + '</td><td>' + esc(c.label || '—') + '</td><td class="mono">…' + esc(c.code_hint) + '</td><td>' + (c.active ? '<span class="ok">On</span>' : '<span class="warn">Off</span>') + '</td><td>' + esc(when(c.last_used_at)) +
        '</td><td><button class="btn ghost sm" data-rs="code-toggle" data-id="' + esc(c.id) + '" data-on="' + (c.active ? '0' : '1') + '">' + (c.active ? 'Turn off' : 'Turn on') + '</button> <button class="btn ghost sm" data-rs="code-delete" data-id="' + esc(c.id) + '">Remove</button></td></tr>').join('') ||
        '<tr><td colspan="6" class="muted">No codes yet.</td></tr>';
      $('pending').innerHTML = ov.pending.map(a => '<div class="panel" style="background:#071509"><b>' + esc(a.name) + '</b> <span class="pill">' + esc(a.tag) + '</span><div class="muted small">Lead @' + esc(a.lead_handle) + ' · applied ' + esc(when(a.created_at)) + '</div>' +
        (a.contact_link ? '<div class="small"><a href="#" data-open="' + esc(a.contact_link) + '">' + esc(a.contact_link) + '</a></div>' : '') + (a.notes ? '<p class="small">' + esc(a.notes) + '</p>' : '') +
        '<div class="row" style="margin-top:.5rem"><input placeholder="Note (optional)" data-note="' + esc(a.id) + '" style="min-width:260px"><button class="btn sm" data-rs="approve" data-id="' + esc(a.id) + '">Approve</button><button class="btn ghost sm" data-rs="reject" data-id="' + esc(a.id) + '">Reject</button></div></div>').join('') ||
        '<p class="muted">No pending applications.</p>';
      $('agencies').innerHTML = ov.agencies.map(a => '<tr><td>' + esc(a.name) + ' <span class="pill">' + esc(a.tag) + '</span></td><td>@' + esc(a.lead_handle) + (a.lead_profile_id ? '' : ' <span class="pill off">not signed up</span>') + '</td><td>' + esc(a.status) + '</td><td>' +
        (a.join_code ? '<span class="mono">' + esc(a.join_code) + '</span><br><span class="muted small">4leafsoftware.com/ringside?join=' + esc(a.join_code) + '</span>' : '—') + '</td><td>' +
        (a.status === 'approved' ? '<button class="btn ghost sm" data-rs="regen" data-id="' + esc(a.id) + '">New code</button> <button class="btn ghost sm" data-rs="set-lead" data-id="' + esc(a.id) + '">Change lead</button> <button class="btn ghost sm" data-rs="reject" data-id="' + esc(a.id) + '">Revoke</button>'
          : '<button class="btn ghost sm" data-rs="approve" data-id="' + esc(a.id) + '">Approve</button>') + '</td></tr>').join('') || '<tr><td colspan="5" class="muted">No reviewed agencies yet.</td></tr>';
      const opt = (v, cur, label) => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + esc(label || v) + '</option>';
      $('matches').innerHTML = ov.matches.map(m => '<details' + (m.status === 'disputed' ? ' open' : '') + ' style="border-bottom:1px solid var(--line);padding:.5rem 0"><summary>@' + esc(m.side_a_handle) + ' vs ' + (m.side_b_handle ? '@' + esc(m.side_b_handle) : '<i>open</i>') +
        ' · ' + esc(m.format) + ' · ' + esc(m.league) + '-League · <span class="pill' + (m.status === 'live' ? ' live' : m.status === 'disputed' || m.status === 'no_show' ? ' off' : '') + '">' + esc(m.status) + '</span> · ' + esc(when(m.start_at)) + '</summary>' +
        '<form data-match="' + esc(m.id) + '" style="margin-top:.6rem"><div class="grid-3">' +
        '<label class="field">Score A<input name="score_a" type="number" min="0" value="' + esc(m.score_a) + '"></label><label class="field">Score B<input name="score_b" type="number" min="0" value="' + esc(m.score_b) + '"></label><label class="field">Winner<select name="winner_side">' +
        opt('', m.winner_side || '', '—') + opt('a', m.winner_side, 'A @' + m.side_a_handle) + opt('b', m.winner_side, 'B @' + (m.side_b_handle || '')) + opt('draw', m.winner_side, 'Draw') + '</select></label>' +
        '<label class="field">Rounds A<input name="rounds_a" type="number" min="0" max="3" value="' + esc(m.rounds_a) + '"></label><label class="field">Rounds B<input name="rounds_b" type="number" min="0" max="3" value="' + esc(m.rounds_b) + '"></label><label class="field">Status<select name="status">' +
        ['open', 'locked', 'live', 'completed', 'no_show', 'disputed', 'expired', 'cancelled'].map(x => opt(x, m.status)).join('') + '</select></label>' +
        '<label class="field">MVP<input name="mvp_name" value="' + esc(m.mvp_name || '') + '"></label><label class="field">MVP coins<input name="mvp_score" type="number" min="0" value="' + esc(m.mvp_score == null ? '' : m.mvp_score) + '"></label><label class="field">MVP side<select name="mvp_side">' + opt('', m.mvp_side || '', '—') + opt('a', m.mvp_side, 'A') + opt('b', m.mvp_side, 'B') + '</select></label></div>' +
        '<div class="row small"><label><input type="checkbox" name="no_show_a"' + (m.no_show_a ? ' checked' : '') + '> No-show A</label><label><input type="checkbox" name="no_show_b"' + (m.no_show_b ? ' checked' : '') + '> No-show B</label></div>' +
        '<p class="muted small">Tracking: ' + esc(m.tracking_note || '—') + ' · seen live A ' + esc(when(m.a_seen_live_at)) + ', B ' + esc(when(m.b_seen_live_at)) + ' · source ' + esc(m.result_source || '—') + '</p>' +
        '<div class="row"><button class="btn sm">Save changes</button><button class="btn ghost sm" type="button" data-rs="clear-noshow" data-id="' + esc(m.id) + '">Clear no-show flags</button><button class="btn ghost sm" type="button" data-rs="delete-match" data-id="' + esc(m.id) + '">Delete match</button>' +
        '<button class="btn ghost sm" type="button" data-open="https://4leafsoftware.com/ringside/?match=' + esc(m.id) + '">Open</button></div></form></details>').join('') || '<p class="muted">No matches.</p>';
      $('mf').value = filter;
      const w = ov.watcher, on = w && Date.parse(w.expires_at) > Date.now();
      $('watcher').innerHTML = '<p>' + (on ? 'Running: <b>' + esc(w.holder) + '</b> until ' + esc(when(w.expires_at)) : 'Idle') + ' · last dispatch ' + esc(when(w && w.dispatched_at)) + '</p>' +
        '<button class="btn ghost sm" data-rs="release">Release lease</button> <span class="muted small">Use only if a watcher crashed and a new one won\'t start.</span>';
    }
    const reload = async () => { forget('rsov'); [ov, cd] = await Promise.all([rs('overview', { match_status: filter }), rs('list_codes')]).then(x => x); draw(); };
    draw();
    $('rs-reload').onclick = () => reload().catch(e => say(e.message, true));
    $('mf').onchange = () => { filter = $('mf').value; reload().catch(e => say(e.message, true)); };
    busy($('c-make'), $('m'), async () => {
      if (!$('c-agency').value) throw new Error('Approve an agency first, then make its code.');
      const r = await rs('create_code', { agency_id: $('c-agency').value, label: $('c-label').value });
      $('c-label').value = '';
      try { await navigator.clipboard.writeText(r.code); } catch {}
      $('c-new').innerHTML = 'New code (copied, shown only once): <b class="mono">' + esc(r.code) + '</b>. Send it to the agency owner.'; $('c-new').className = 'notice'; $('c-new').hidden = false;
      cd = await rs('list_codes'); draw();
    });
    const tool = (btn, action, build, sure) => busy($(btn), $('m'), async () => {
      const h = $('t-handle').value.trim(); if (!h) throw new Error('Type the @handle first.');
      if (sure && !await ask({ title: sure.replace('@', '@' + h.replace(/^@/, '')), text: 'This can\'t be undone.', type: h.replace(/^@/, ''), ok: 'Delete', danger: true })) return;
      const r = await rs(action, Object.assign({ handle: h }, build()));
      say(r.message || 'Done.'); await reload();
    });
    tool('t-pinbtn', 'reset_pin', () => ({ new_pin: $('t-pin').value.trim() }));
    tool('t-leaguebtn', 'set_league', () => ({ league: $('t-league').value }));
    tool('t-del', 'delete_profile', () => ({}), 'Delete @ and their matches?');
    main.onsubmit = async e => {
      const f = e.target; if (!f.dataset.match) return; e.preventDefault();
      const v = n => f.elements[n].value;
      try {
        await rs('edit_match', { match_id: f.dataset.match, score_a: v('score_a'), score_b: v('score_b'), rounds_a: v('rounds_a'), rounds_b: v('rounds_b'), winner_side: v('winner_side'), status: v('status'),
          no_show_a: f.elements.no_show_a.checked, no_show_b: f.elements.no_show_b.checked, mvp_name: v('mvp_name'), mvp_score: v('mvp_score'), mvp_side: v('mvp_side') });
        say('Match saved.'); await reload();
      } catch (err) { say(err.message, true); }
    };
    main.onclick = async e => {
      const b = e.target.closest('[data-rs]'); if (!b) return;
      const id = b.dataset.id, note = () => { const n = main.querySelector('[data-note="' + id + '"]'); return n ? n.value : ''; };
      try {
        switch (b.dataset.rs) {
          case 'approve': { const r = await rs('approve_agency', { id, note: note() }); say(r.message + ' Join code: ' + r.join_code); break; }
          case 'reject': if (!await ask({ title: 'Reject or revoke this agency?', text: 'Its members are removed from it.', ok: 'Reject', danger: true })) return; await rs('reject_agency', { id, note: note() }); say('Done.'); break;
          case 'regen': await rs('regenerate_agency_code', { id }); say('New join code made.'); break;
          case 'set-lead': { const h = await askText('Change the agency lead', 'New lead @handle (must have a Ringside profile)', ''); if (!h || !h.trim()) return; await rs('set_agency_lead', { id, handle: h }); say('Lead updated.'); break; }
          case 'clear-noshow': await rs('clear_no_show', { match_id: id }); say('No-show flags cleared.'); break;
          case 'delete-match': if (!await ask({ title: 'Delete this match?', text: 'This can\'t be undone.', type: 'delete', ok: 'Delete match', danger: true })) return; await rs('delete_match', { match_id: id }); say('Match deleted.'); break;
          case 'release': await rs('release_watcher'); say('Lease released.'); break;
          case 'code-toggle': await rs('set_code_active', { id, active: b.dataset.on === '1' }); say(b.dataset.on === '1' ? 'Code turned on.' : 'Code turned off. That person is signed out.'); break;
          case 'code-delete': if (!await ask({ title: 'Remove this code?', text: 'Whoever uses it is signed out for good.', ok: 'Remove', danger: true })) return; await rs('delete_code', { id }); say('Code removed.'); break;
          default: return;
        }
        await reload();
      } catch (err) { if (err instanceof Need) render(); else say(err.message, true); }
    };
  }

  const VIEWS = { home: homeView, customers: customersView, payments: paymentsView, prices: pricesView, free: freeView, activity: activityView, livestats: livestatsView, taxes: taxesView, ringside: ringsideView, statdrop: statdropView };

  $('refresh').onclick = () => { for (const k of Object.keys(CACHE)) delete CACHE[k]; STATUS = null; render(); };
  // Coming back to the window after a while: reload the page's data so it isn't stale.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 10 * 60e3 && !document.querySelector('.modal-back') && !main.querySelector('input:focus,textarea:focus')) $('refresh').click();
  });
  $('lock').onclick = async () => {
    if (!await ask({ title: 'Forget saved sign-ins?', text: 'This PC forgets the owner password, the Leafious key, the Ringside master key and the LIVE Stats sign-in code. You\'ll be asked for them again next time.', ok: 'Forget them' })) return;
    await local('/local/forget', { json: { what: 'all' } }); render();
  };
  setInterval(() => local('/local/ping').catch(() => {}), 20000);
  // Check in as soon as the window is looked at again, too.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) local('/local/ping').catch(() => {}); });

  // ---------- automatic updates ----------
  // Asks the 4Leaf store (owner sign-in only) for a newer 4Leaf Admin at start and every 3 hours;
  // one click installs it. New versions are uploaded privately with "Publish an update".
  let UPDATE = null;
  async function checkForUpdate(force) {
    try { UPDATE = await local('/local/update/check' + (force ? '?force=1' : '')); } catch { return null; }
    const box = $('upd');
    if (UPDATE.available) {
      box.innerHTML = '<b>⬆️ Version ' + esc(UPDATE.latest.version) + ' is ready</b><button class="btn sm" id="upd-go" type="button">Update now</button> <button class="link" id="upd-what" type="button">What\'s new</button>';
      box.hidden = false;
      $('upd-go').onclick = installUpdate; $('upd-what').onclick = installUpdate;
    } else box.hidden = true;
    return UPDATE;
  }
  async function installUpdate() {
    const u = UPDATE && UPDATE.latest; if (!u) return;
    const notes = esc(u.notes || 'No notes for this version.').replace(/\n/g, '<br>');
    if (!await ask({ title: 'Update to version ' + u.version + '?', text: '<span class="small">' + notes + '</span><br><br>The app downloads it (' + esc(size(u.size)) + '), checks it, then closes and reopens by itself. Anything you were typing on this page is lost.', ok: 'Update now' })) return;
    const box = $('upd'); box.innerHTML = '<b>Downloading version ' + esc(u.version) + '…</b>Keep this window open.';
    try {
      await local('/local/update/install', { json: {} });
      box.innerHTML = '<b>Updated.</b>Reopening…';
      main.innerHTML = '<div class="notice">4Leaf Admin ' + esc(u.version) + ' is installed and opening in a new window. You can close this one.</div>';
      setTimeout(() => window.close(), 2500);
    } catch (e) { box.innerHTML = '<b class="bad">Update failed</b><span class="small">' + esc(e.message) + '</span> <button class="link" id="upd-retry" type="button">Try again</button>'; $('upd-retry').onclick = installUpdate; }
  }
  // Upload a new 4Leaf Admin exe to the store privately (product 'admin-app'). Only this app,
  // signed in with the owner password, can see or download it.
  function publishUpdate() {
    const box = document.createElement('div');
    box.className = 'modal-back';
    box.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h2>Publish an update</h2><p class="small">Uploads a new 4Leaf Admin privately to your store. Your other PCs with this app see it within a few hours (or with Check for updates). Nobody else can see or download it.</p>' +
      '<label class="field">Version<input id="pu-v" placeholder="1.3.2" autocomplete="off" style="max-width:10rem"></label><label class="field">Program file (the new 4Leaf Admin .exe)<input id="pu-f" type="file" accept=".exe"></label>' +
      '<label class="field">What\'s new<textarea id="pu-n" rows="4" placeholder="One change per line"></textarea></label><div id="pu-m" hidden></div>' +
      '<div class="row" style="justify-content:flex-end;margin-top:.8rem"><button class="btn ghost" id="pu-no" type="button">Close</button><button class="btn" id="pu-go" type="button">Publish</button></div></div>';
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector('#pu-no').onclick = close;
    $('pu-v').focus();
    busy($('pu-go'), $('pu-m'), async () => {
      const f = $('pu-f').files[0], v = $('pu-v').value.trim(), notes = $('pu-n').value.trim();
      if (!/^\d+(\.\d+){1,3}$/.test(v)) throw new Error('Type the version number, like 1.3.2.');
      if (!f) throw new Error('Choose the new 4Leaf Admin .exe file.');
      if (!/\.exe$/i.test(f.name)) throw new Error('Choose the .exe file.');
      msg($('pu-m'), 'Checking ' + f.name + '…');
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), x => x.toString(16).padStart(2, '0')).join('');
      msg($('pu-m'), 'Uploading ' + f.name + ' (' + size(f.size) + ')… keep this window open.');
      const q = new URLSearchParams({ product: 'admin-app', version: v, filename: f.name, sha256: sha, notes });
      await store('/admin/releases?' + q, { method: 'PUT', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      forget('releases');
      msg($('pu-m'), 'Published version ' + v + '. You can close this box.');
      $('pu-go').hidden = true;
    });
  }
  setInterval(() => checkForUpdate(false), 3 * 3600e3);
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== current) go(h); });

  (async () => {
    const st = await local('/local/state').catch(() => ({}));
    $('ver').innerHTML = 'Version ' + esc(st.version || '') + ' · <button class="link" id="upd-check" type="button">Check for updates</button> · <button class="link" id="upd-pub" type="button">Publish an update</button>';
    $('upd-pub').onclick = publishUpdate;
    $('upd-check').onclick = async () => {
      $('upd-check').textContent = 'Checking…';
      const u = await checkForUpdate(true);
      $('upd-check').textContent = !u ? 'Couldn\'t check' : u.available ? 'Update available' : u.error ? 'Couldn\'t check' : 'Up to date';
      setTimeout(() => { $('upd-check').textContent = 'Check for updates'; }, 5000);
    };
    checkForUpdate(false);
    await loadProducts();
    drawTabs(); render();
  })();
})();
