// GET /api/ringside/avatar?handle=someone            -> image bytes (same-origin, canvas-safe)
// GET /api/ringside/avatar?handle=someone&format=json -> { handle, nickname, avatar, found }
//
// Ringside's flyers draw creator photos onto a <canvas>. TikTok's CDN does not
// send CORS headers, so drawing those images directly taints the canvas and
// toBlob() fails on iOS/Android. Proxying through this same-origin endpoint
// avoids that. If TikTok blocks the lookup, we return a generated initials
// avatar (SVG) so flyers still render.
//
// Best-effort: this reads TikTok's public profile page, which is not an
// official API and can change or rate-limit without notice.

import { HANDLE_RE, json } from './_lib.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PROFILE_TTL = 6 * 3600; // seconds
const IMAGE_TTL = 6 * 3600;

export async function onRequestGet(context) {
  const { request, waitUntil } = context;
  const url = new URL(request.url);
  const handle = String(url.searchParams.get('handle') || '').trim().replace(/^@+/, '').toLowerCase();
  const format = url.searchParams.get('format') === 'json' ? 'json' : 'image';

  if (!HANDLE_RE.test(handle)) {
    return format === 'json'
      ? json({ ok: false, error: 'BAD_HANDLE' }, 400)
      : svgAvatar('?');
  }

  const cache = caches.default;
  const cacheKey = new Request(`https://ringside-cache.invalid/avatar/${format}/${handle}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const profile = await lookupProfile(handle);
  let res;

  if (format === 'json') {
    res = json(
      {
        ok: true,
        handle,
        found: profile.found,
        nickname: profile.nickname || handle,
        avatar: `/api/ringside/avatar?handle=${encodeURIComponent(handle)}`,
      },
      200,
      { 'cache-control': `public, max-age=${PROFILE_TTL}` },
    );
  } else if (profile.avatarUrl) {
    try {
      const img = await fetch(profile.avatarUrl, {
        headers: { 'user-agent': UA, referer: 'https://www.tiktok.com/' },
        cf: { cacheTtl: IMAGE_TTL, cacheEverything: true },
      });
      const type = img.headers.get('content-type') || '';
      if (img.ok && type.startsWith('image/')) {
        res = new Response(img.body, {
          headers: {
            'content-type': type,
            'cache-control': `public, max-age=${IMAGE_TTL}`,
            'access-control-allow-origin': '*',
            'cross-origin-resource-policy': 'cross-origin',
          },
        });
      }
    } catch {
      /* fall through to initials */
    }
  }

  if (!res) res = svgAvatar(profile.nickname || handle);
  // Only cache good results for the full TTL; fallbacks for 10 minutes.
  const toCache = res.clone();
  if (!profile.found) {
    const h = new Headers(toCache.headers);
    h.set('cache-control', 'public, max-age=600');
    waitUntil(cache.put(cacheKey, new Response(toCache.body, { status: toCache.status, headers: h })));
  } else {
    waitUntil(cache.put(cacheKey, toCache));
  }
  return res;
}

async function lookupProfile(handle) {
  try {
    const page = await fetch(`https://www.tiktok.com/@${encodeURIComponent(handle)}`, {
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
    });
    if (!page.ok) return { found: false };
    const html = await page.text();

    // Preferred: the JSON blob TikTok embeds for hydration.
    const m = html.match(
      /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/,
    );
    if (m) {
      try {
        const data = JSON.parse(m[1]);
        const user = data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo?.user;
        if (user && (user.avatarLarger || user.avatarMedium)) {
          return {
            found: true,
            nickname: user.nickname || handle,
            avatarUrl: user.avatarLarger || user.avatarMedium || user.avatarThumb,
          };
        }
      } catch {
        /* try regex below */
      }
    }

    // Fallback: loose regex on any embedded JSON.
    const av = html.match(/"avatarLarger":"([^"]+)"/) || html.match(/"avatarMedium":"([^"]+)"/);
    const nn = html.match(/"nickname":"([^"]*)"/);
    if (av) {
      return {
        found: true,
        nickname: nn ? decodeJsonString(nn[1]) : handle,
        avatarUrl: decodeJsonString(av[1]),
      };
    }
    // Last resort: og:image
    const og = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/);
    if (og) return { found: true, nickname: handle, avatarUrl: og[1].replace(/&amp;/g, '&') };
  } catch {
    /* network error or blocked */
  }
  return { found: false };
}

function decodeJsonString(s) {
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    return s.replace(/\\u002F/g, '/');
  }
}

function svgAvatar(name) {
  const clean = String(name || '?').replace(/^@/, '');
  const initials = (clean.match(/[A-Za-z0-9]/g) || ['?']).slice(0, 2).join('').toUpperCase();
  let hash = 0;
  for (const ch of clean) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${hue},65%,42%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},70%,22%)"/>
</linearGradient></defs>
<rect width="512" height="512" fill="url(#g)"/>
<text x="256" y="256" dy=".35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif"
 font-size="200" font-weight="700" fill="#ffffff">${initials}</text></svg>`;
  return new Response(svg, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=600',
      'access-control-allow-origin': '*',
    },
  });
}
