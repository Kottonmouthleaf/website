// VS fight flyers drawn with <canvas> in the browser.
// Creator photos load from the same-origin /api/ringside/avatar proxy, so the canvas
// stays untainted and toBlob() works on iOS Safari and Android Chrome.

const LEAGUE_COLORS = { A: '#ffc94d', B: '#d6deeb', C: '#8cc4ff', D: '#cfb1ff' };
const RED = '#ff3b5c';
const BLUE = '#3d8bff';
const FONT = '"Inter", "Segoe UI", Roboto, Arial, sans-serif';

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function fitText(ctx, text, maxWidth, size, weight = 800) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    s -= 2;
  } while (s > 18);
  return s;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pill(ctx, cx, cy, text, { bg, fg, size = 34, padX = 26 }) {
  ctx.font = `800 ${size}px ${FONT}`;
  const w = ctx.measureText(text).width + padX * 2;
  const h = size * 1.75;
  roundRect(ctx, cx - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 1);
  return w;
}

function drawAvatar(ctx, img, cx, cy, r, ring, label) {
  ctx.save();
  ctx.shadowColor = ring;
  ctx.shadowBlur = 60;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 12, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    const s = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const w = img.width * s, h = img.height * s;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = '#1b2b22';
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${r * 0.8}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((label || '?').slice(0, 2).toUpperCase(), cx, cy);
  }
  ctx.restore();
}

function background(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#2a0610');
  g.addColorStop(0.5, '#05110a');
  g.addColorStop(1, '#061433');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // diagonal split glow
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(W * 0.62, 0); ctx.lineTo(W * 0.38, H); ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = BLUE;
  ctx.beginPath();
  ctx.moveTo(W * 0.62, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(W * 0.38, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);

  // subtle diagonal lines
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 36) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke();
  }
  ctx.restore();
}

function vsMark(ctx, cx, cy, size) {
  ctx.save();
  ctx.font = `900 italic ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = size * 0.08;
  ctx.strokeStyle = '#000';
  ctx.strokeText('VS', cx, cy);
  const g = ctx.createLinearGradient(cx - size, cy, cx + size, cy);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#3ddc84');
  ctx.fillStyle = g;
  ctx.shadowColor = '#3ddc84';
  ctx.shadowBlur = 40;
  ctx.fillText('VS', cx, cy);
  ctx.restore();
}

function sideText(ctx, cx, y, maxW, side) {
  const handle = `@${side.handle}`;
  const s = fitText(ctx, handle, maxW, 56);
  ctx.font = `800 ${s}px ${FONT}`;
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0,0,0,.6)';
  ctx.shadowBlur = 12;
  ctx.fillText(handle, cx, y);
  ctx.shadowBlur = 0;
  if (side.partner) {
    ctx.font = `700 34px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(`+ @${side.partner}`, cx, y + 48);
    y += 48;
  }
  if (side.agency) pill(ctx, cx, y + 54, `✔ ${side.agency}`, { bg: 'rgba(61,220,132,.18)', fg: '#3ddc84', size: 28 });
}

/**
 * @param {object} m  match from the API
 * @param {'story'|'square'} kind
 * @param {object} fmt  { when, tz, rules: string[] }
 */
export async function drawFlyer(m, kind, fmt) {
  const W = 1080, H = kind === 'story' ? 1920 : 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const [imgA, imgB] = await Promise.all([
    loadImage(`/api/ringside/avatar?handle=${encodeURIComponent(m.side_a_handle)}`),
    loadImage(`/api/ringside/avatar?handle=${encodeURIComponent(m.side_b_handle)}`),
  ]);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;

  background(ctx, W, H);
  const league = m.league;
  const leagueColor = LEAGUE_COLORS[league] || '#fff';
  const a = { handle: m.side_a_handle, partner: m.side_a_partner_handle, agency: m.side_a_agency && m.side_a_agency.tag };
  const b = { handle: m.side_b_handle, partner: m.side_b_partner_handle, agency: m.side_b_agency && m.side_b_agency.tag };

  ctx.textAlign = 'center';
  if (kind === 'story') {
    // Title
    ctx.fillStyle = '#fff';
    ctx.font = `900 italic 120px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 20;
    ctx.fillText('FIGHT NIGHT', W / 2, 230);
    ctx.shadowBlur = 0;
    pill(ctx, W / 2, 320, `${league}-LEAGUE DIVISION`, { bg: leagueColor, fg: '#111', size: 36 });

    drawAvatar(ctx, imgA, W / 2, 600, 190, RED, a.handle);
    sideText(ctx, W / 2, 870, W - 160, a);
    vsMark(ctx, W / 2, 1040, 170);
    drawAvatar(ctx, imgB, W / 2, 1330, 190, BLUE, b.handle);
    sideText(ctx, W / 2, 1600, W - 160, b);

    // date + rules
    ctx.fillStyle = '#fff';
    ctx.font = `800 50px ${FONT}`;
    ctx.fillText(fmt.when, W / 2, 1790);
    ctx.font = `700 34px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(fmt.rules.join('  •  '), W / 2, 1840);
  } else {
    ctx.fillStyle = '#fff';
    ctx.font = `900 italic 84px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 20;
    ctx.fillText('FIGHT NIGHT', W / 2, 120);
    ctx.shadowBlur = 0;
    pill(ctx, W / 2, 185, `${league}-LEAGUE DIVISION`, { bg: leagueColor, fg: '#111', size: 28 });

    drawAvatar(ctx, imgA, 260, 470, 150, RED, a.handle);
    drawAvatar(ctx, imgB, 820, 470, 150, BLUE, b.handle);
    vsMark(ctx, W / 2, 470, 120);
    sideText(ctx, 270, 720, 460, a);
    sideText(ctx, 810, 720, 460, b);

    ctx.fillStyle = '#fff';
    ctx.font = `800 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(fmt.when, W / 2, 900);
    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(fmt.rules.join('  •  '), W / 2, 950);
  }

  // watermark
  ctx.font = `700 ${kind === 'story' ? 30 : 26}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,.6)';
  ctx.textAlign = 'center';
  ctx.fillText('4leafsoftware.com/ringside', W / 2, H - (kind === 'story' ? 28 : 26));

  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export image'))), 'image/png'));
}

/** Builds both posters and saves them (share sheet on phones, download elsewhere). */
export async function saveFlyers(m, fmt) {
  const base = `ringside-${m.side_a_handle}-vs-${m.side_b_handle}`.replace(/[^a-z0-9._-]/gi, '');
  const [story, square] = await Promise.all([drawFlyer(m, 'story', fmt), drawFlyer(m, 'square', fmt)]);
  const files = [
    new File([await canvasToBlob(story)], `${base}-story-1080x1920.png`, { type: 'image/png' }),
    new File([await canvasToBlob(square)], `${base}-square-1080x1080.png`, { type: 'image/png' }),
  ];

  const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  if (mobile && navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title: 'Ringside VS Flyer' });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // fall through to download
    }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    await new Promise((r) => setTimeout(r, 400)); // some browsers drop back-to-back downloads
  }
  return 'downloaded';
}
