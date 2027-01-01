// /files/<product>/<version tag>/<file name>: one specific download: an older version from Patch
// Notes, or the newest one of a product with a "release" in products.js.
// The file is passed through from the product's public release page, so visitors stay on
// this site. Only the products listed here, and only installer files, can be fetched.
const REPOS = {
  leafious: 'Kottonmouthleaf/leafious-updates',
  streetfolk: 'Kottonmouthleaf/streetfolk-updates',
};
const TYPES = { exe: 'application/octet-stream', apk: 'application/vnd.android.package-archive' };

const text = (body, status) => new Response(body, {
  status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, params }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text('Not allowed.', 405);
  const { product, tag, name } = params;
  const repo = Object.hasOwn(REPOS, product) ? REPOS[product] : null;
  const type = (/^[\w-][\w.-]*\.(exe|apk)$/.exec(name) || [])[1];
  if (!repo || !type || !/^(mobile-)?v\d+(\.\d+){1,3}$/.test(tag)) return text('That download doesn\'t exist.', 404);
  let r;
  try {
    r = await fetch(`https://github.com/${repo}/releases/download/${tag}/${name}`, { method: request.method, redirect: 'follow' });
  } catch (_) {}
  if (!r || !r.ok) {
    return r && r.status === 404 ? text('That download doesn\'t exist.', 404)
      : text('Download not available right now. Please try again in a few minutes.', 502);
  }
  const h = new Headers({
    'Content-Type': TYPES[type], 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store',
  });
  const size = r.headers.get('content-length');
  if (size) h.set('Content-Length', size);
  return new Response(r.body, { headers: h });
}
