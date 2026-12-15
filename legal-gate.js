// Before any program download on 4leafsoftware.com, the visitor must tick
// "I agree" for both the Terms of Service and the Privacy Policy.
// Add this file to any page with download links:  <script src="/legal-gate.js?v=1"></script>
// It catches clicks on download links (/download/..., /api/download, GitHub release
// files, .exe/.msi/.apk/.aab/.ipa/.zip files, or any link with data-gate) and asks every time.
(function () {
  if (window.__legalGate) return; window.__legalGate = true;
  const IS_DOWNLOAD = /(^|\/\/[^/]+)\/(download\/|api\/download)|\/releases\/download\/|\.(exe|msi|apk|aab|ipa|zip)([?#]|$)/i;

  const css = `
  .lg-back { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,.65); display: grid; place-items: center; padding: 16px; }
  .lg-box { width: min(460px, 100%); background: #071a0f; border: 1px solid rgba(57,255,136,.35); border-radius: 14px; padding: 24px; color: #e6fff0; font-family: Inter, system-ui, sans-serif; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  .lg-box h2 { font-size: 1.2rem; font-weight: 700; margin: 0 0 6px; }
  .lg-box p { color: #9cc7ad; font-size: .92rem; margin: 0 0 16px; }
  .lg-row { display: flex; gap: 10px; align-items: flex-start; font-size: .95rem; color: #cfe9da; margin: 10px 0; cursor: pointer; }
  .lg-row input { width: 18px; height: 18px; margin-top: 2px; accent-color: #39ff88; flex: none; cursor: pointer; }
  .lg-row a { color: #39ff88; }
  .lg-btns { display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px; flex-wrap: wrap; }
  .lg-btns button { font: 600 .92rem Inter, system-ui, sans-serif; padding: 10px 18px; border-radius: 10px; cursor: pointer; border: 1px solid rgba(57,255,136,.35); background: transparent; color: #cfe9da; }
  .lg-btns .lg-go { background: #39ff88; color: #03100a; border-color: #39ff88; }
  .lg-btns .lg-go:disabled { opacity: .4; cursor: not-allowed; }`;

  function ask(link) {
    if (!document.getElementById('lg-style')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'lg-style', textContent: css }));
    const back = document.createElement('div');
    back.className = 'lg-back';
    back.innerHTML = '<div class="lg-box" role="dialog" aria-modal="true" aria-labelledby="lg-title">' +
      '<h2 id="lg-title">Before you download</h2>' +
      '<p>Please read and accept both to continue.</p>' +
      '<label class="lg-row"><input type="checkbox" class="lg-terms" /><span>I have read and agree to the <a href="/terms/" target="_blank" rel="noopener">Terms of Service</a>.</span></label>' +
      '<label class="lg-row"><input type="checkbox" class="lg-privacy" /><span>I have read and agree to the <a href="/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>' +
      '<div class="lg-btns"><button type="button" class="lg-cancel">Cancel</button><button type="button" class="lg-go" disabled>Download</button></div></div>';
    document.body.appendChild(back);
    const boxes = back.querySelectorAll('input'), go = back.querySelector('.lg-go');
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    boxes.forEach(b => b.addEventListener('change', () => { go.disabled = ![...boxes].every(x => x.checked); }));
    back.querySelector('.lg-cancel').onclick = close;
    back.addEventListener('click', e => { if (e.target === back) close(); });
    go.onclick = () => {
      if (![...boxes].every(x => x.checked)) return;
      close();
      if (link.target === '_blank') window.open(link.href, '_blank', 'noopener'); else window.location.href = link.href;
    };
    boxes[0].focus();
  }

  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('data-no-gate')) return;
    const href = a.getAttribute('href');
    if (!a.hasAttribute('data-gate') && !IS_DOWNLOAD.test(href)) return;
    e.preventDefault(); e.stopPropagation();
    ask(a);
  }, true);
})();
