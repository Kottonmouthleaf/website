// 4leafsoftware.com/codex shows The Enigma Codex.
// The book itself lives in its own GitHub repo (index.html). This passes it through,
// so updates there show here within a minute and visitors stay on this site.
// If the GitHub account is ever renamed, change this one address.
const SOURCE = 'https://kottonmouthleaf.github.io/index.html/';

export async function onRequestGet() {
  try {
    const r = await fetch(SOURCE, { cf: { cacheTtl: 60, cacheEverything: true } });
    if (r.ok) {
      return new Response(r.body, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
      });
    }
  } catch (_) {}
  return new Response('The Codex can\'t be reached right now. Please try again in a few minutes.', {
    status: 502,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
