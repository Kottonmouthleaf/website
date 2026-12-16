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
    const r = await fetch(path, { method: opts.method || (opts.json !== undefined || opts.body ? 'POST' : 'GET'), headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body });
    if (opts.raw && r.ok) return r;
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && ['needlogin', 'needkey', 'needringside'].includes(j.error)) throw new Need(j.error);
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
  let current = location.hash.slice(1) || 'leafious';
  function drawTabs() {
    const b = (id, icon, name, extra) => '<button data-tab="' + esc(id) + '"' + (id === current ? ' class="on"' : '') + '><span>' + icon + '</span><span>' + esc(name) + '</span>' + (extra || '') + '</button>';
    $('tabs').innerHTML = '<div class="group">Programs</div>' + PRODUCTS.map(p => b(p.id, esc(p.icon || '•'), p.name, pill(p))).join('') + (PRODUCTS.some(p => p.id === 'ringside') ? '' : b('ringside', '🥊', 'Ringside')) +
      '<div class="group">Business</div>' + b('store', '🛒', 'Store & PayPal') + b('taxes', '🧾', 'Taxes & sales');
  }
  $('tabs').onclick = e => { const t = e.target.closest('[data-tab]'); if (t) go(t.dataset.tab); };
  function go(id) { current = id; location.hash = id; drawTabs(); render(); }

  async function render() {
    const id = current, view = VIEWS[id] || productView;
    main.innerHTML = '<p class="muted">Loading…</p>';
    try { await view(id); }
    catch (e) {
      if (id !== current) return;
      if (e instanceof Need && e.message === 'needlogin') return storeLogin();
      if (e instanceof Need && e.message === 'needkey') return keyUnlock();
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

  // ---------- one-time unlocks ----------
  function storeLogin() {
    main.innerHTML = '<h1>Sign in once</h1><div class="panel" style="max-width:520px"><p class="muted small">Type your 4Leaf owner password. It opens everything in this app: the store, taxes and Ringside. This app remembers it on this PC, locked to your Windows account, so you won\'t need it again.</p>' +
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

  // ---------- shared pieces ----------
  // Answers are kept for a few minutes so switching tabs is instant. "Refresh" clears them.
  const CACHE = {};
  function cached(key, fn, ms = 180000) {
    const c = CACHE[key];
    if (c && Date.now() - c.at < ms) return c.p;
    const p = fn().catch(e => { delete CACHE[key]; throw e; });
    CACHE[key] = { at: Date.now(), p };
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

  // ---------- Store & PayPal ----------
  async function storeView() {
    const [s, fd] = await Promise.all([status(), freeDownloads()]);
    const row = (k, v) => '<tr><td>' + esc(k) + '</td><td>' + v + '</td></tr>';
    main.innerHTML = '<h1>Store &amp; PayPal</h1><p class="muted">The 4leafsoftware.com store: PayPal, downloads and free checkouts for every program.</p><div id="m" hidden></div>' +
      '<div class="panel"><h2>Store status</h2><table class="kv"><tbody>' +
      row('PayPal', (s.paypal === 'connected' ? '<span class="ok">connected</span>' : '<span class="bad">' + esc(s.paypal) + '</span>') + ' (' + esc(s.paypal_env) + ')') +
      row('PayPal payment alerts', s.webhook ? '<span class="ok">connected</span>' : '<span class="bad">not connected yet</span>') +
      row('Download storage', s.downloads_storage ? '<span class="ok">ready</span>' : '<span class="bad">not set up yet</span>') +
      row('Licenses sold', esc(s.licenses)) + row('Free codes given', esc(s.free_licenses || 0)) + row('Free downloads (Terms accepted)', esc(s.free_downloads || 0)) +
      Object.entries(s.products).map(([id, p]) => row(p.name, (p.live ? '<b class="ok">LIVE</b>' : 'Coming soon (switched off)') + ' · $' + esc(p.lifetime_price) + ' + $' + esc(p.updates_price) + '/yr updates')).join('') +
      '</tbody></table><div class="row" style="margin-top:.8rem"><button class="btn ghost sm" id="connect">Connect PayPal payment alerts</button><button class="btn ghost sm" data-open="https://www.paypal.com/businessmanager">Open PayPal</button></div>' +
      '<p class="muted small">Connecting alerts lets sales, renewals and refunds reach the store automatically. Safe to click again.</p></div>' +
      freeDownloadsPanel(fd.downloads, 'Free downloads (all programs)');
    busy($('connect'), $('m'), async () => { msg($('m'), 'Connecting…'); await store('/admin/connect-paypal', { json: {} }); await storeView(); msg($('m'), 'PayPal payment alerts are connected.'); });
  }

  // ---------- Taxes & sales ----------
  async function taxesView() {
    let year = new Date().getFullYear();
    const show = async () => {
      const d = await store('/admin/taxes?year=' + encodeURIComponent(year));
      const prods = Object.values(d.products);
      const cols = prods.map(p => '<th class="num">' + esc(p.name) + '</th>').join('') + '<th class="num">Store total</th>';
      const line = (label, key) => '<tr' + (key === 'net' ? ' class="total"' : '') + '><td>' + label + '</td>' + prods.map(p => '<td class="num">' + money(p[key]) + '</td>').join('') + '<td class="num">' + money(d.total[key]) + '</td></tr>';
      const count = (label, key) => '<tr><td class="muted small">' + label + '</td>' + prods.map(p => '<td class="num muted small">' + esc(p[key]) + '</td>').join('') + '<td class="num muted small">' + esc(d.total[key]) + '</td></tr>';
      main.innerHTML = '<h1 class="no-print">Taxes &amp; sales</h1><div class="row no-print" style="margin-bottom:1rem"><label class="field" style="flex-direction:row;align-items:center;margin:0">Tax year&nbsp;<select id="year">' +
        d.years.slice().reverse().map(y => '<option' + (y === d.year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>' +
        '<button class="btn sm" id="print">Print / save Schedule C summary as PDF</button><button class="btn ghost sm" id="csv">Download all transactions (CSV)</button></div><div id="m" class="no-print" hidden></div>' +
        '<div class="panel"><div style="display:none" class="print-only"><b>4Leaf Software &amp; Development</b></div><h2>Schedule C summary, ' + esc(d.year) + '</h2>' +
        '<p class="muted small">Online store sales through PayPal, from 4leafsoftware.com records. Dates follow ' + esc(d.timezone.replace('_', ' ')) + ' time. Amounts are from PayPal\'s own fee breakdown for each payment.</p>' +
        '<div class="table-wrap"><table><thead><tr><th></th>' + cols + '</tr></thead><tbody>' +
        line('Part I, Line 1: Gross receipts', 'gross_receipts') + line('Part I, Line 2: Returns &amp; refunds', 'refunds') + line('Part II, Line 10: Commissions &amp; fees (PayPal)', 'paypal_fees') +
        line('Store net', 'net') + count('Payments', 'sales') + count('Refunds', 'refund_count') + '</tbody></table></div>' +
        '<p class="muted small">Line 10 is PayPal\'s processing fees, minus any fees PayPal gave back on refunds. "Store net" is store income after refunds and PayPal fees only; your other business expenses go on the rest of Schedule C. ' +
        'Leafious subscriptions aren\'t in this ledger: use your PayPal statement for those. This is a record-keeping report, not tax advice. Check it against your PayPal annual statement and give it to your tax preparer.</p></div>';
      document.title = '4Leaf Schedule C summary ' + d.year;
      $('year').onchange = () => { year = $('year').value; show().catch(e => msg($('m'), e.message, true)); };
      $('print').onclick = () => window.print();
      busy($('csv'), $('m'), async () => {
        const res = await local('/local/store/admin/transactions.csv?year=' + encodeURIComponent(year), { raw: true });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: '4leaf-transactions-' + year + '.csv' });
        document.body.appendChild(a); a.click(); a.remove();
      });
    };
    await show();
  }

  // ---------- a program's tab ----------
  async function productView(id) {
    document.title = '4Leaf Admin';
    const p = PRODUCTS.find(x => x.id === id) || PRODUCTS[0];
    if (!p) return;
    if (p.id !== id) { current = p.id; drawTabs(); }
    // Show the page right away and fill each part as its answer arrives.
    const isLeaf = p.id === 'leafious';
    main.innerHTML = head(p) + '<div id="m" hidden></div>' + (isLeaf ? '<div id="leafious"><p class="muted">Loading Leafious…</p></div>' : '') +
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
      '<tr><td>On the website</td><td>' + (sp.live ? '<b class="ok">LIVE</b> (people can buy it)' : '<span class="warn">Coming soon</span> (switched off, nobody can buy it yet)') + '</td></tr>' +
      '<tr><td>Price</td><td>$' + esc(sp.lifetime_price) + ' lifetime license + $' + esc(sp.updates_price) + '/year Updates &amp; Priority Support</td></tr></tbody></table>' +
      '<p class="muted small">Switching it live and changing prices are website changes: ask Claude ("flip ' + esc(p.name) + ' live", "make it $…").</p></div>';
  }

  function codesPanels(p) {
    return '<div class="panel"><h2>Give a code</h2><p class="muted small">Makes a working license key for ' + esc(p.name) + ' at no charge, even before it launches. Send the code to the person yourself. When ' + esc(p.name) + ' asks for a license key, they type it in. They can also sign in at 4leafsoftware.com/account with their email and the code. Free codes don\'t show up in the tax ledger.</p>' +
      '<div class="grid-2"><label class="field">Their email<input id="f-email" type="email" placeholder="name@example.com"></label><label class="field">Their name (optional)<input id="f-name"></label>' +
      '<label class="field">Updates<select id="f-updates"><option value="none">Current version only (no updates)</option><option value="1y">1 year of updates</option><option value="forever">Updates forever</option></select></label>' +
      '<label class="field">Note to yourself (optional)<input id="f-note" placeholder="Why you gave it, e.g. beta tester"></label></div>' +
      '<div id="f-m" hidden></div><button class="btn" id="give">Make code</button><h3>Codes given</h3><div class="table-wrap"><table><thead><tr><th>Code</th><th>Who</th><th>Updates until</th><th>PCs</th><th>Status</th><th></th></tr></thead><tbody id="free"><tr><td colspan="6" class="muted">Loading…</td></tr></tbody></table></div></div>' +
      '<div class="panel"><h2>Upload a new version</h2><p class="muted small">Buyers can download a version if it was uploaded before they bought, or while their updates plan is active.</p>' +
      '<div class="grid-2"><label class="field">Version<input id="r-version" placeholder="1.5.2"></label><label class="field">Program file<input id="r-file" type="file" accept=".exe,.msi,.zip"></label></div>' +
      '<div id="r-m" hidden></div><button class="btn" id="upload">Upload</button><h3>Versions</h3><div class="table-wrap"><table><thead><tr><th>Version</th><th>File</th><th>Uploaded</th></tr></thead><tbody id="releases"></tbody></table></div></div>';
  }
  async function wireCodes(p) {
    const fill = async () => {
      const [r, fl] = await Promise.all([releases(), freeCodes()]);
      if (current !== p.id) return;
      $('releases').innerHTML = r.releases.filter(x => x.product_id === p.id).map(x => '<tr><td class="mono">' + esc(x.version) + '</td><td>' + esc(x.file_name) + ' <span class="muted small">' + esc(size(x.size)) + '</span></td><td>' + esc(date(x.released_at)) + '</td></tr>').join('') || '<tr><td colspan="3" class="muted">None yet</td></tr>';
      const until = x => new Date(x.updates_until).getUTCFullYear() > new Date().getUTCFullYear() + 50 ? 'Forever' : x.updates_until <= x.purchased_at ? 'No updates' : esc(date(x.updates_until));
      $('free').innerHTML = fl.licenses.filter(x => x.product_id === p.id).map(x => '<tr><td class="mono">' + esc(x.license_key) + '</td><td>' + esc(x.customer_name || '') + ' <span class="muted small">' + esc(x.customer_email) + '</span>' +
        (x.note ? '<br><span class="muted small">' + esc(x.note) + '</span>' : '') + '</td><td>' + until(x) + '</td><td>' + esc(x.pcs) + '</td><td>' + esc(x.status) + '</td><td>' +
        (x.status === 'active' ? '<button class="btn ghost sm" data-revoke="' + esc(x.license_key) + '">Turn off</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="6" class="muted">None yet</td></tr>';
    };
    const refill = async () => { forget('releases', 'freecodes'); await fill(); };
    busy($('give'), $('f-m'), async () => {
      const r = await store('/admin/free-licenses', { json: { product_id: p.id, email: $('f-email').value, name: $('f-name').value, note: $('f-note').value, updates: $('f-updates').value } });
      $('f-email').value = $('f-name').value = $('f-note').value = '';
      await refill();
      $('f-m').innerHTML = 'Free code for ' + esc(r.email) + ': <b class="mono">' + esc(r.license_key) + '</b>'; $('f-m').className = 'notice'; $('f-m').hidden = false;
    });
    $('free').onclick = async e => {
      const k = e.target.dataset && e.target.dataset.revoke;
      if (!k || !confirm('Turn off ' + k + '? ' + p.name + ' will stop accepting it.')) return;
      try { await store('/admin/free-licenses/revoke', { json: { license_key: k } }); await refill(); } catch (err) { msg($('f-m'), err.message, true); }
    };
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

  // ---------- Leafious owner controls (signed with the owner key by the app) ----------
  const MODES = { unlimited: 'Free for everyone (no paywall)', trial: 'Free trial, then subscribe', subscribe: 'Must subscribe' };
  const localInput = iso => { if (!iso) return ''; const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

  async function leafiousPanel(box) {
    let state = await leaf('getState'), cfg = {};
    box.innerHTML = '<div class="panel"><h2>Right now</h2><table class="kv"><tbody id="l-status"></tbody></table></div>' +
      '<div class="panel"><h2>1. PayPal keys</h2><p class="muted small">Paste the Client ID and Secret of your PayPal app (developer.paypal.com → Apps &amp; Credentials, top switch on <b>Live</b> for real money). Saving checks them with PayPal first and sets up payment alerts.</p>' +
      '<div class="grid-2"><label class="field">Which<select id="p-env"><option value="live">Live (real money)</option><option value="sandbox">Sandbox (test money)</option></select></label><label class="field">Client ID<input id="p-id" autocomplete="off" spellcheck="false"></label></div>' +
      '<label class="field">Secret<input id="p-secret" type="password" autocomplete="off"></label><div id="p-m" hidden></div><button class="btn" id="p-save">Save PayPal keys</button></div>' +
      '<div class="panel"><h2>2. Prices</h2><p class="muted small">Change a price, click Save settings (below), then Send prices to PayPal. People who already pay keep their old price.</p><div id="plans"></div>' +
      '<div id="y-m" hidden></div><div class="row"><button class="btn ghost sm" id="sync-live">Send prices to PayPal (Live)</button><button class="btn ghost sm" id="sync-sandbox">Send prices to PayPal (Sandbox)</button></div></div>' +
      '<div class="panel"><h2>3. Settings</h2><div class="grid-2">' +
      '<label class="field">Who can use Leafious<select id="s-mode"><option value="unlimited">Free for everyone (no paywall)</option><option value="trial">Free trial, then subscribe</option><option value="subscribe">Must subscribe (no trial)</option></select></label>' +
      '<label class="field">Free trial length (days)<input id="s-days" type="number" min="1" max="60"></label>' +
      '<label class="field">Payments<select id="s-env"><option value="live">Live (real money)</option><option value="sandbox">Sandbox (test money)</option></select></label>' +
      '<label class="field">Beta testers get free (months)<input id="s-bmonths" type="number" min="0" max="24"></label></div>' +
      '<label class="field">Beta cutoff: anyone who used Leafious before this time is a beta tester<input id="s-cutoff" type="datetime-local"></label>' +
      '<div style="margin-bottom:.6rem"><button class="btn ghost sm" id="s-now">Set cutoff to right now</button></div>' +
      '<label class="field">Subscribe screen title<input id="s-stitle"></label><label class="field">Subscribe screen message (optional)<input id="s-smsg"></label>' +
      '<label class="field">Banner shown to everyone in the app (optional)<input id="s-banner"></label><div id="s-m" hidden></div><button class="btn" id="s-save">Save settings</button>' +
      '<p class="muted small">Apps pick up saved settings the next time they check in.</p></div>' +
      '<div class="panel"><h2>Subscribers &amp; keys</h2><div id="u-m" hidden></div>' +
      '<div class="row" style="margin-bottom:.6rem"><button class="btn ghost sm" id="subs-load">Refresh</button><button class="btn ghost sm" id="limit"></button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Key</th><th>Who</th><th>Plan</th><th>Status</th><th>Active until</th><th>Devices</th><th></th></tr></thead><tbody id="subs"></tbody></table></div>' +
      '<h3>Give someone free Leafious</h3><p class="muted small">Makes a license key to send them. They type it in Leafious under "Have a license key?". No PayPal needed.</p>' +
      '<div class="grid-2"><label class="field">Who is it for? (just for you)<input id="fk-who" placeholder="e.g. Mike from Discord"></label>' +
      '<label class="field">How long<select id="fk-days"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">3 months</option><option value="365">1 year</option><option value="36500">Forever</option></select></label></div>' +
      '<div id="fk-m" hidden></div><button class="btn" id="fk-go">Make key</button></div>' +
      '<div class="panel"><h2>Devices</h2><p class="muted small">Every PC and phone that has opened Leafious.</p><div id="d-m" hidden></div><div class="row" style="margin-bottom:.6rem"><button class="btn ghost sm" id="dev-load">Refresh</button><span class="muted small" id="dev-sum"></span></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Device</th><th>Type</th><th>Version</th><th>First seen</th><th>Last seen</th><th></th><th></th></tr></thead><tbody id="devs"></tbody></table></div></div>';

    function draw() {
      try { const e = JSON.parse(state.config); cfg = JSON.parse(new TextDecoder().decode(b64d(e.payload))); } catch { cfg = {}; }
      const pl = state.paypal || {}, beta = cfg.beta || {};
      const ppLine = w => { const p = pl[w] || {}; if (!p.clientId) return '<span class="bad">no keys</span>';
        const n = Object.keys(p.planmap || {}).filter(k => !k.includes('@')).length;
        return '<span class="ok">keys saved</span> · alerts ' + (p.webhookId ? '<span class="ok">on</span>' : '<span class="bad">off</span>') + ' · prices sent: ' + (n ? '<span class="ok">' + n + '</span>' : '<span class="bad">none</span>'); };
      $('l-status').innerHTML = [
        ['Who can use it', esc(MODES[cfg.mode] || cfg.mode || 'not set') + (cfg.mode === 'trial' && cfg.trial ? ' (' + esc(cfg.trial.days) + ' days)' : '')],
        ['Payments', cfg.env === 'live' ? '<span class="ok">Live (real money)</span>' : 'Sandbox (test money)'],
        ['PayPal Live', ppLine('live')], ['PayPal Sandbox', ppLine('sandbox')],
        ['Prices', (cfg.plans || []).map(p => esc(p.name) + ' $' + esc(p.price) + '/' + esc(p.interval)).join(' · ') || 'none'],
        ['Beta testers', beta.cutoff ? esc(beta.months) + ' months free for anyone who used it before ' + esc(nice(beta.cutoff)) : '<span class="bad">off (no cutoff set)</span>'],
        ['Devices that have used Leafious', esc(state.betaDevices)], ['Settings saved', esc(nice(cfg.issued))]
      ].map(([a, b]) => '<tr><td>' + a + '</td><td>' + b + '</td></tr>').join('');
      $('plans').innerHTML = (cfg.plans || []).map((p, i) =>
        '<div class="grid-3"><label class="field">Name<input data-i="' + i + '" data-f="name" value="' + esc(p.name) + '"></label>' +
        '<label class="field">Price (' + esc(p.currency || 'USD') + ')<input data-i="' + i + '" data-f="price" value="' + esc(p.price) + '"></label>' +
        '<label class="field">Every<select data-i="' + i + '" data-f="interval"><option value="month"' + (p.interval === 'month' ? ' selected' : '') + '>month</option><option value="year"' + (p.interval === 'year' ? ' selected' : '') + '>year</option></select></label></div>').join('');
      $('s-mode').value = cfg.mode || 'unlimited';
      $('s-days').value = (cfg.trial && cfg.trial.days) || 3;
      $('s-env').value = cfg.env === 'live' ? 'live' : 'sandbox';
      $('s-bmonths').value = beta.months != null ? beta.months : 3;
      $('s-cutoff').value = localInput(beta.cutoff);
      $('s-stitle').value = (cfg.subscribe && cfg.subscribe.title) || '';
      $('s-smsg').value = (cfg.subscribe && cfg.subscribe.message) || '';
      $('s-banner').value = cfg.banner || '';
    }
    const refresh = async () => { state = await leaf('getState'); draw(); };
    draw();

    $('s-now').onclick = () => { $('s-cutoff').value = localInput(new Date().toISOString()); };
    busy($('p-save'), $('p-m'), async () => {
      const env = $('p-env').value, clientId = $('p-id').value.trim(), secret = $('p-secret').value.trim();
      if (!clientId || !secret) throw new Error('Paste both the Client ID and the Secret.');
      await leaf('setPaypal', { env, clientId, secret });
      $('p-id').value = ''; $('p-secret').value = '';
      await refresh(); msg($('p-m'), 'PayPal ' + env + ' keys saved and checked with PayPal. Next: Send prices to PayPal (' + env + ').');
    });
    for (const env of ['live', 'sandbox']) busy($('sync-' + env), $('y-m'), async () => {
      const r = await leaf('syncPlans', { env, plans: cfg.plans || [] });
      await refresh(); msg($('y-m'), 'Prices sent to PayPal (' + env + '): ' + Object.keys(r.planmap || {}).filter(k => !k.includes('@')).length + ' plans ready.');
    });
    function plansFromForm() {
      const plans = JSON.parse(JSON.stringify(cfg.plans || []));
      document.querySelectorAll('#plans [data-i]').forEach(el => { plans[+el.dataset.i][el.dataset.f] = el.value.trim(); });
      for (const p of plans) if (!/^\d+(\.\d{1,2})?$/.test(p.price) || Number(p.price) <= 0) throw new Error('Check the prices: use numbers like 9.99');
      return plans.map(p => ({ ...p, price: Number(p.price).toFixed(2) }));
    }
    busy($('s-save'), $('s-m'), async () => {
      const mode = $('s-mode').value, env = $('s-env').value;
      const days = Math.max(1, Math.round(Number($('s-days').value) || 3));
      const months = Math.max(0, Math.round(Number($('s-bmonths').value) || 0));
      const cutoff = $('s-cutoff').value ? new Date($('s-cutoff').value).toISOString() : null;
      const plans = plansFromForm();
      const priceChanged = JSON.stringify(plans) !== JSON.stringify(cfg.plans);
      if (mode !== 'unlimited') {
        const pp = (state.paypal || {})[env] || {};
        const ready = pp.clientId && plans.every(p => { const m = (pp.planmap || {})[p.id]; return m && m.paypalPlanId && m.price === p.price && m.interval === p.interval; });
        if (!pp.clientId) throw new Error('Save the PayPal ' + env + ' keys first (step 1), or people won\'t be able to pay.');
        if (!ready && !priceChanged) throw new Error('Send prices to PayPal (' + env + ') first (step 2), or people won\'t be able to pay.');
      }
      if (months > 0 && !cutoff) throw new Error('Set the beta cutoff (the "right now" button), or beta testers won\'t get their free months.');
      const now = new Date();
      const next = { ...cfg, v: cfg.v || 1, seq: Math.max(now.getTime(), (cfg.seq || 0) + 1), issued: now.toISOString(), mode, env, plans,
        trial: { ...(cfg.trial || {}), kind: (cfg.trial && cfg.trial.kind) || 'days', days },
        beta: { ...(cfg.beta || {}), months, cutoff },
        subscribe: { ...(cfg.subscribe || {}), title: $('s-stitle').value.trim(), message: $('s-smsg').value.trim() },
        banner: $('s-banner').value.trim() };
      await local('/local/leafious/publish', { body: JSON.stringify(next), headers: { 'Content-Type': 'application/json' } });
      await refresh();
      msg($('s-m'), 'Settings saved. Apps pick them up the next time they check in.' + (priceChanged ? ' Prices changed: now click Send prices to PayPal.' : ''));
    });
    let subs = [];
    const TYPES = { windows: 'Windows', android: 'Android', ios: 'iPhone', unknown: 'Not reported yet' };
    function drawSubs() {
      const limit = (state.settings && state.settings.deviceLimit) || 3;
      $('limit').textContent = limit + ' devices per license (change)';
      $('subs').innerHTML = subs.map((s, i) => {
        const who = [s.name, s.email, s.note].filter(x => x && String(x).trim()).join(' · ');
        const st = s.revoked ? '<span class="bad">turned off</span>' : esc(s.status || '');
        const devs = (s.devices || []).map(d => '<option value="dev:' + esc(d) + '">Remove device ' + esc(String(d).slice(0, 8).toUpperCase()) + '</option>').join('');
        return '<tr><td class="mono">' + esc(s.key) + (s.env === 'sandbox' && s.subscriptionId ? ' <span class="pill">TEST</span>' : '') + '</td><td>' + esc(who || 'No name') + '</td><td>' + esc(s.plan || '') + '</td><td>' + st + '</td><td>' +
          esc(nice(s.activeUntil)) + '</td><td>' + esc((s.devices || []).length) + '</td><td><select data-sub="' + i + '"><option value="">Do…</option><option value="d7">Give 7 free days</option><option value="d30">Give 30 free days</option>' + devs +
          (s.revoked ? '<option value="restore">Restore access</option>' : '<option value="revoke">Turn off access</option>') + '<option value="delete">Delete key</option></select></td></tr>';
      }).join('') || '<tr><td colspan="7" class="muted">No subscribers yet.</td></tr>';
    }
    const loadSubs = async () => { subs = (await leaf('listSubscribers')).subscribers || []; drawSubs(); };
    busy($('subs-load'), $('u-m'), loadSubs);
    $('subs').onchange = async e => {
      const sel = e.target; if (!sel.dataset || sel.dataset.sub == null) return;
      const s = subs[+sel.dataset.sub], v = sel.value; sel.value = '';
      if (!v) return;
      const paid = s.subscriptionId && (s.status === 'active' || s.status === 'past_due');
      let action, data = { key: s.key }, done;
      if (v === 'd7' || v === 'd30') { action = 'grantTime'; data.days = v === 'd7' ? 7 : 30; done = data.days + ' free days added.'; }
      else if (v === 'revoke') { if (!confirm('Turn off access for ' + s.key + '? Leafious locks for them within 5 minutes. PayPal billing is NOT cancelled: do that in PayPal if needed.')) return; action = 'revoke'; done = 'Access turned off.'; }
      else if (v === 'restore') { action = 'restore'; done = 'Access restored.'; }
      else if (v === 'delete') { if (!confirm('Delete key ' + s.key + ' forever? It stops working on every device.' + (paid ? '\n\nThis is a paid subscription: PayPal will KEEP charging them. Cancel it in PayPal first.' : ''))) return; action = 'deleteLicense'; done = 'Key deleted.'; }
      else if (v.startsWith('dev:')) { action = 'removeDevice'; data.device = v.slice(4); done = 'Device removed. They can use the key on another device now.'; }
      try { await leaf(action, data); await loadSubs(); msg($('u-m'), done); } catch (err) { msg($('u-m'), err.message, true); }
    };
    $('limit').onclick = async () => {
      const cur = (state.settings && state.settings.deviceLimit) || 3;
      const v = prompt('How many PCs/phones can one subscription or key unlock?', cur);
      if (v == null) return;
      const n = parseInt(v, 10); if (!(n > 0)) return msg($('u-m'), 'Type a number like 3.', true);
      try { await leaf('setDeviceLimit', { limit: n }); await refresh(); drawSubs(); msg($('u-m'), 'Device limit saved.'); } catch (err) { msg($('u-m'), err.message, true); }
    };
    busy($('fk-go'), $('fk-m'), async () => {
      const r = await leaf('createFreeLicense', { days: +$('fk-days').value, note: $('fk-who').value.trim() });
      const key = r.lic && r.lic.key;
      $('fk-who').value = '';
      try { await navigator.clipboard.writeText(key); } catch {}
      await loadSubs();
      $('fk-m').innerHTML = 'Key ready (copied): <b class="mono">' + esc(key) + '</b>. Send it to them.'; $('fk-m').className = 'notice'; $('fk-m').hidden = false;
    });
    let devs = [];
    function drawDevs() {
      const now = Date.now(), within = (d, ms) => d.last && now - new Date(d.last).getTime() < ms;
      $('dev-sum').textContent = devs.length + ' devices · ' + devs.filter(d => within(d, 20 * 60e3)).length + ' online now · ' + devs.filter(d => within(d, 864e5)).length + ' today · ' + devs.filter(d => d.beta).length + ' beta testers';
      $('devs').innerHTML = devs.slice().sort((a, b) => String(b.last || '').localeCompare(String(a.last || ''))).map(d =>
        '<tr><td><span class="mono">' + esc(String(d.device).slice(0, 8).toUpperCase()) + '</span>' + (d.note ? ' ' + esc(d.note) : '') + '</td><td>' + esc(TYPES[d.platform || 'unknown'] || d.platform) + '</td><td>' + esc(d.version || 'older') + '</td><td>' +
        esc(date(d.first)) + '</td><td>' + esc(nice(d.last)) + '</td><td>' + (d.beta ? '<span class="pill off">Beta</span> ' : '') + (d.key ? '<span class="pill">' + (String(d.key).startsWith('LF-') ? 'Has key' : 'Licensed') + '</span>' : '') +
        '</td><td><button class="btn ghost sm" data-note="' + esc(d.device) + '">Label</button></td></tr>').join('') || '<tr><td colspan="7" class="muted">None yet.</td></tr>';
    }
    const loadDevs = async () => { devs = (await leaf('listDevices')).devices || []; drawDevs(); };
    busy($('dev-load'), $('d-m'), loadDevs);
    $('devs').onclick = async e => {
      const id = e.target.dataset && e.target.dataset.note; if (!id) return;
      const d = devs.find(x => x.device === id);
      const note = prompt('Label for device ' + id.slice(0, 8).toUpperCase() + ' (e.g. a tester\'s name):', (d && d.note) || '');
      if (note == null) return;
      try { await leaf('setDeviceNote', { device: id, note: note.trim() }); await loadDevs(); msg($('d-m'), 'Label saved.'); } catch (err) { msg($('d-m'), err.message, true); }
    };
    drawSubs();
    loadSubs().catch(e => msg($('u-m'), e.message, true));
    loadDevs().catch(e => msg($('d-m'), e.message, true));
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
    const reload = async () => { [ov, cd] = await Promise.all([rs('overview', { match_status: filter }), rs('list_codes')]).then(x => x); draw(); };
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
      if (sure && !confirm(sure.replace('@', '@' + h.replace(/^@/, '')))) return;
      const r = await rs(action, Object.assign({ handle: h }, build()));
      say(r.message || 'Done.'); await reload();
    });
    tool('t-pinbtn', 'reset_pin', () => ({ new_pin: $('t-pin').value.trim() }));
    tool('t-leaguebtn', 'set_league', () => ({ league: $('t-league').value }));
    tool('t-del', 'delete_profile', () => ({}), 'Delete @ and their matches? This can\'t be undone.');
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
          case 'reject': if (!confirm('Reject / revoke this agency? Its members are removed from it.')) return; await rs('reject_agency', { id, note: note() }); say('Done.'); break;
          case 'regen': await rs('regenerate_agency_code', { id }); say('New join code made.'); break;
          case 'set-lead': { const h = prompt('New lead @handle (must have a Ringside profile):'); if (!h) return; await rs('set_agency_lead', { id, handle: h }); say('Lead updated.'); break; }
          case 'clear-noshow': await rs('clear_no_show', { match_id: id }); say('No-show flags cleared.'); break;
          case 'delete-match': if (!confirm('Delete this match? This can\'t be undone.')) return; await rs('delete_match', { match_id: id }); say('Match deleted.'); break;
          case 'release': await rs('release_watcher'); say('Lease released.'); break;
          case 'code-toggle': await rs('set_code_active', { id, active: b.dataset.on === '1' }); say(b.dataset.on === '1' ? 'Code turned on.' : 'Code turned off. That person is signed out.'); break;
          case 'code-delete': if (!confirm('Remove this code? Whoever uses it is signed out for good.')) return; await rs('delete_code', { id }); say('Code removed.'); break;
          default: return;
        }
        await reload();
      } catch (err) { if (err instanceof Need) render(); else say(err.message, true); }
    };
  }

  const VIEWS = { store: storeView, taxes: taxesView, ringside: ringsideView };

  $('refresh').onclick = () => { for (const k of Object.keys(CACHE)) delete CACHE[k]; STATUS = null; render(); };
  $('lock').onclick = async () => {
    if (!confirm('Forget the saved owner password and Leafious key on this PC? You\'ll be asked for them again next time.')) return;
    await local('/local/forget', { json: { what: 'all' } }); render();
  };
  setInterval(() => local('/local/ping').catch(() => {}), 20000);
  window.addEventListener('pagehide', () => { fetch('/local/bye', { method: 'POST', keepalive: true, headers: { 'X-4Leaf': window.LOCAL_SECRET } }).catch(() => {}); });
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== current) go(h); });

  (async () => {
    const st = await local('/local/state').catch(() => ({}));
    $('ver').textContent = 'Version ' + (st.version || '');
    await loadProducts();
    drawTabs(); render();
  })();
})();
