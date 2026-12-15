// Shared helpers for the store, account and owner pages.
window.STORE = (function () {
  const API = '/api';
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}, opts.token ? { Authorization: 'Bearer ' + opts.token } : {}, opts.headers || {});
    let res;
    try {
      res = await fetch(API + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers,
        body: opts.body instanceof Blob ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined });
    } catch (e) { throw new Error('Could not reach the store. Check your connection and try again.'); }
    if (opts.raw) { if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Request failed'); return res; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Please try again.'); e.status = res.status; e.data = data; throw e; }
    return data;
  }
  const date = iso => iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const size = n => n ? (n / 1048576).toFixed(1) + ' MB' : '';
  const STATES = ['Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','District of Columbia','Florida','Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts','Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico','New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina','South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming','Puerto Rico','Outside the US'];
  let ppLoading;
  function loadPayPal(clientId, opts) {
    if (ppLoading) return ppLoading;
    ppLoading = new Promise((ok, bad) => {
      const s = document.createElement('script');
      const q = new URLSearchParams(Object.assign({ 'client-id': clientId, currency: 'USD', components: 'buttons' }, opts || {}));
      s.src = 'https://www.paypal.com/sdk/js?' + q;
      s.onload = () => ok(window.paypal); s.onerror = () => bad(new Error('PayPal could not load. Turn off ad blockers and refresh.'));
      document.head.appendChild(s);
    });
    return ppLoading;
  }
  const year = document.getElementById('year'); if (year) year.textContent = new Date().getFullYear();
  return { api, esc, date, size, STATES, loadPayPal };
})();
