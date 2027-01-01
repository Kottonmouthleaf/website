// Shared by the Software and product pages. Everything shown comes from products.js,
// and every download button follows the switches in config.js.
window.SITEUI = (function () {
  const S = window.SITE || {};
  // A product with a liveSwitch that is off in config.js shows as "Coming soon".
  const PRODUCTS = (window.PRODUCTS || []).map(p =>
    p.liveSwitch && !S[p.liveSwitch] ? Object.assign({}, p, { status: 'soon', link: null, downloads: null }) : p);
  const NAMES = { windows: 'Windows', android: 'Android', ios: 'iOS' };
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const page = p => '/product/?p=' + encodeURIComponent(p.id);
  const ext = href => /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : '';
  const shotStyle = p => 'background-image:url(\'' + esc(p.shot.src) + '\');background-position:' + (p.shot.pos || '50% 50%') + ';background-size:' + (p.shot.size || 'cover');

  // Download / beta buttons, one per platform, for products that use config.js switches.
  // Every download goes through the free checkout (/get/), where people accept
  // the Terms and Privacy Policy. It then serves the newest version.
  function downloadButtons(p) {
    const L = S[p.downloads] || {};
    const keys = Object.keys(NAMES).filter(k => !p.release || p.release[k]);
    const on = k => L[k] && (k !== 'ios' || S.iosLink);
    const anyLive = keys.some(on), allLive = keys.every(on);
    const caption = p.trial && anyLive ? p.trial.text
      : p.release && anyLive ? 'Free to download' : allLive ? '' : anyLive ? 'Free beta. Pick your platform:' : 'Invite-only beta. Apply for your platform:';
    const btns = keys.map(k => {
      const name = NAMES[k];
      if (on(k)) return '<a class="btn btn-primary" href="/get/?p=' + esc(p.id) + '&amp;platform=' + k + '">Download for ' + name + '</a>';
      // A product that's already out (it has a trial) shows a platform that isn't ready yet as "coming soon".
      if ((p.trial && anyLive) || !S.betaEmail) return '<span class="btn btn-disabled">' + name + ' coming soon</span>';
      const href = 'mailto:' + S.betaEmail +
        '?subject=' + encodeURIComponent(p.name + ' beta request (' + name + ')') +
        '&body=' + encodeURIComponent("Hi! I'd like to join the " + p.name + ' ' + name + ' beta.\n\nName:\nUsername:\nDevice (' + name + '):\nWhy I\'d like to test ' + p.name + ':\n');
      return '<a class="btn btn-ghost" href="' + esc(href) + '">Apply for the ' + name + ' beta</a>';
    }).join('');
    return (caption ? '<p class="beta-caption">' + esc(caption) + '</p>' : '') + '<div class="platform-btns">' + btns + '</div>' + (p.note ? '<p class="beta-note">' + esc(p.note) + '</p>' : '');
  }

  // The full set of buttons on a product's own page.
  function actions(p) {
    if (p.status === 'soon') return '<span class="soon">Coming soon' + (p.platforms ? ' to ' + esc(p.platforms.join(' and ').replace('Web', 'the web')) : '') + '</span>';
    if (p.downloads) return downloadButtons(p);
    return p.link ? '<a class="btn btn-primary btn-lg" href="' + esc(p.link.href) + '"' + ext(p.link.href) + '>' + esc(p.link.text.replace(/\s*→$/, '')) + '</a>' : '';
  }

  // One cover on the Software page. Every product gets the same size spot.
  function tile(p) {
    const out = p.status !== 'soon', href = out && p.link ? p.link.href : page(p);
    return '<article class="tile">' + (p.stage && out ? '<span class="stage">' + esc(p.stage) + '</span>' : '') + '<a class="cover" href="' + page(p) + '" tabindex="-1" aria-hidden="true">' +
      (p.cover ? '<img src="' + esc(p.cover) + '" alt="" width="720" height="900" />' : '<span>' + esc(p.name) + '</span>') + '</a>' +
      '<h2><a href="' + page(p) + '">' + esc(p.name) + '</a></h2><p>' + esc(p.tagline || p.summary) + '</p>' +
      (out ? '<a class="btn btn-primary" href="' + esc(href) + '"' + ext(href) + ' aria-label="' + (p.link ? 'Open ' : 'Download ') + esc(p.name) + '">' + (p.link ? 'Open' : 'Download') + '</a>'
           : '<span class="soon">Coming soon</span>') + '</article>';
  }
  return { PRODUCTS, S, esc, page, shotStyle, actions, tile };
})();
