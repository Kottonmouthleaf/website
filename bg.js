// The green grid behind every page, with small lights running along its lines.
// It holds still for people who turned off motion on their device, and pauses in background tabs.
(function () {
  const hero = document.querySelector('.hero-home');
  let grid = document.querySelector('.grid-bg');
  if (!grid) { grid = document.createElement('div'); grid.className = 'grid-bg'; grid.setAttribute('aria-hidden', 'true'); (hero || document.body).prepend(grid); }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cv = grid.appendChild(document.createElement('canvas')), g = cv.getContext('2d');
  const CELL = 40, TAIL = 200, GREEN = '57,255,20';
  let w = 0, h = 0, lights = [], last = 0, raf = 0;
  const pick = n => Math.floor(Math.random() * n), DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  function spawn(anywhere) {
    const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL), d = pick(4);
    const x = anywhere || d % 2 ? pick(cols) : d ? cols : 0, y = anywhere || !(d % 2) ? pick(rows) : d === 1 ? 0 : rows;
    return { d, pts: [[x * CELL, y * CELL]], x: x * CELL, y: y * CELL, left: CELL, speed: 110 + Math.random() * 120 };
  }
  function size() {
    const r = Math.min(window.devicePixelRatio || 1, 2);
    w = grid.clientWidth; h = grid.clientHeight; cv.width = w * r; cv.height = h * r; g.setTransform(r, 0, 0, r, 0, 0);
    lights = Array.from({ length: Math.max(5, Math.min(16, Math.round(w * h / 95000))) }, () => spawn(true));
  }
  function step(l, dt) {
    let go = l.speed * dt;
    while (go > 0) {
      const m = Math.min(go, l.left), v = DIRS[l.d];
      l.x += v[0] * m; l.y += v[1] * m; l.left -= m; go -= m;
      if (l.left <= 0) { l.left = CELL; if (Math.random() < .22) { l.pts.unshift([l.x, l.y]); l.pts.length = Math.min(l.pts.length, 8); l.d = (l.d + (Math.random() < .5 ? 1 : 3)) % 4; } }
    }
    return l.x > -TAIL && l.y > -TAIL && l.x < w + TAIL && l.y < h + TAIL;
  }
  function draw(l) {
    let x = l.x, y = l.y, used = 0;
    g.lineWidth = 1.6;
    for (const p of l.pts) {
      const len = Math.hypot(p[0] - x, p[1] - y); if (!len) continue;
      const m = Math.min(len, TAIL - used), nx = x + (p[0] - x) * m / len, ny = y + (p[1] - y) * m / len;
      const s = g.createLinearGradient(x, y, nx, ny);
      s.addColorStop(0, 'rgba(' + GREEN + ',' + .75 * (1 - used / TAIL) + ')'); s.addColorStop(1, 'rgba(' + GREEN + ',' + .75 * (1 - (used + m) / TAIL) + ')');
      g.strokeStyle = s; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      used += m; x = nx; y = ny; if (used >= TAIL) break;
    }
    const o = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, 9);
    o.addColorStop(0, 'rgba(210,255,200,.95)'); o.addColorStop(.25, 'rgba(' + GREEN + ',.7)'); o.addColorStop(1, 'rgba(' + GREEN + ',0)');
    g.fillStyle = o; g.fillRect(l.x - 9, l.y - 9, 18, 18);
  }
  function frame(t) {
    const dt = Math.min((t - last) / 1000, .05); last = t;
    g.clearRect(0, 0, w, h);
    lights.forEach((l, i) => { if (!step(l, dt)) lights[i] = spawn(false); else draw(l); });
    raf = requestAnimationFrame(frame);
  }
  function run() {
    cancelAnimationFrame(raf);
    if (calm.matches || document.hidden) { if (calm.matches) g.clearRect(0, 0, w, h); return; }
    last = performance.now(); raf = requestAnimationFrame(frame);
  }
  size(); run();
  // Phones change height while scrolling; only start over when the width really changes.
  addEventListener('resize', () => { if (grid.clientWidth !== w || Math.abs(grid.clientHeight - h) > 160) size(); });
  document.addEventListener('visibilitychange', run); calm.addEventListener('change', run);
})();
