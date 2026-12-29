// Veil — Ultra-light fluid trail renderer + grid pattern surface
// One full-screen canvas; particles simulate a faint liquid sheet:
//  - slow ambient refraction waves (specular shimmer) even at rest — barely visible
//  - touch drags inject droplets with velocity; they decay, merge and show
//    soft surface tension via neighbor-cohesion highlights
//  - grid mode: renders the 3x3 dot grid, tracks dots crossed by the gesture,
//    draws the connecting line and highlights visited dots in order
//  - unlock: ripple dissolve; wrong stroke: silent fade
// All params scale with settings.effectIntensity; trail opacity from settings.trailOpacity.
// rAF loop stops when nothing is animating (idle) and on visibilitychange.

import { gridPositions, dotSequence } from './pattern.js';

export class FluidTrail {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    this.dpr = 1;
    this.running = false;
    this.raf = 0;
    this.droplets = [];
    this.time = 0;
    this.last = 0;
    this.enabled = opts.enabled !== false;
    this.onStroke = opts.onStroke || null;      // (pts, dots) => void, called on pointer end
    this.onUnlockFXDone = opts.onUnlockFXDone || null;
    this.mode = 'locked';                        // 'locked' | 'setup'
    this.lastPoint = null;
    this.strokePoints = [];
    this.idleFrames = 0;
    this.unlockFx = null;   // {x,y,t}
    this.failFx = null;     // {t}
    this.intensity = 0.7;
    this.trailOpacity = 0.12;
    this.reduced = false;
    this.grid = null;            // array of {x,y,idx,r} (CSS px)
    this.visited = [];           // ordered dot indices crossed this stroke
    this._resize = this._resize.bind(this);
    this._frame = this._frame.bind(this);
    this._pointerDown = this._pointerDown.bind(this);
    this._pointerMove = this._pointerMove.bind(this);
    this._pointerUp = this._pointerUp.bind(this);
    this._visibility = () => { if (document.hidden) this.stop(); };
    window.addEventListener('resize', this._resize);
    document.addEventListener('visibilitychange', this._visibility);
    canvas.addEventListener('pointerdown', this._pointerDown, { passive: false });
    canvas.addEventListener('pointermove', this._pointerMove, { passive: false });
    canvas.addEventListener('pointerup', this._pointerUp, { passive: false });
    canvas.addEventListener('pointercancel', this._pointerUp, { passive: false });
    this._resize();
  }

  setSettings(s) {
    this.trailOpacity = Math.max(0, Math.min(1, s.trailOpacity / 100));
    this.intensity = Math.max(0.05, s.effectIntensity / 100);
    this.reduced = !!s.reducedMotion;
    this.canvas.style.touchAction = 'none';
  }

  setMode(m) { this.mode = m; }

  // install / refresh the grid to match the canvas size
  setGrid() {
    const w = this.w, h = this.h;
    if (!w || !h) return;
    this.grid = gridPositions(w, h);
    this._rebuildGridCache();
  }

  _rebuildGridCache() {
    if (!this.grid) return;
    // precompute fill colors once per grid build
    this.grid.forEach(d => { d._glow = null; });
  }

  _resize() {
    const c = this.canvas;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || window.innerWidth;
    const h = c.clientHeight || window.innerHeight;
    c.width = Math.round(w * this.dpr);
    c.height = Math.round(h * this.dpr);
    this.w = w; this.h = h;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.setGrid();
    this._start();
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._resize);
    document.removeEventListener('visibilitychange', this._visibility);
    this.canvas.removeEventListener('pointerdown', this._pointerDown);
    this.canvas.removeEventListener('pointermove', this._pointerMove);
    this.canvas.removeEventListener('pointerup', this._pointerUp);
    this.canvas.removeEventListener('pointercancel', this._pointerUp);
  }

  // ---------- pointer ----------
  _pointerDown(e) {
    e.preventDefault();
    this.canvas.setPointerCapture && this.canvas.setPointerCapture(e.pointerId);
    this.lastPoint = { x: e.clientX, y: e.clientY, t: performance.now() };
    this.strokePoints = [{ ...this.lastPoint }];
    this.visited = [];
    this._inject(6, this.lastPoint);
    this._checkDots(e.clientX, e.clientY);
  }
  _pointerMove(e) {
    if (!this.lastPoint) return;
    e.preventDefault();
    const p = { x: e.clientX, y: e.clientY, t: performance.now() };
    const dx = p.x - this.lastPoint.x, dy = p.y - this.lastPoint.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 2.2) return;
    const speed = Math.min(3, dist / 18);
    const count = Math.round(2 + speed * 5 * this.intensity);
    this._inject(count, p, dx, dy, speed);
    this.strokePoints.push(p);
    if (this.strokePoints.length > 512) this.strokePoints.splice(0, this.strokePoints.length - 512);
    this.lastPoint = p;
    this._checkDots(e.clientX, e.clientY);
    this._start();
  }
  _pointerUp(e) {
    if (!this.lastPoint) return;
    const pts = this.strokePoints.slice();
    const dots = this.grid ? dotSequence(pts, this.grid) : [];
    this.lastPoint = null;
    this.strokePoints = [];
    this.visited = [];
    if (pts.length > 3 && this.onStroke) this.onStroke(pts, dots);
    this._start();
  }

  // incrementally detect dots crossed since the last anchor (live line + highlight)
  _checkDots(x, y) {
    if (!this.grid || !this.lastPoint) return;
    const ax = this.lastPoint.x, ay = this.lastPoint.y;
    for (const d of this.grid) {
      if (this.visited.includes(d.idx)) continue;
      // distance from dot to segment from last anchor to current point
      const dx = x - ax, dy = y - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 ? ((d.x - ax) * dx + (d.y - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx, cy = ay + t * dy;
      if (Math.hypot(d.x - cx, d.y - cy) <= d.r) {
        this.visited.push(d.idx);
      }
    }
  }

  _inject(count, at, dirx = 0, diry = 0, speed = 0) {
    if (this.reduced) count = Math.ceil(count / 3);
    for (let i = 0; i < count; i++) {
      const spread = 5 + speed * 6;
      const x = at.x + (Math.random() - 0.5) * spread * 2;
      const y = at.y + (Math.random() - 0.5) * spread * 2;
      this.droplets.push({
        x, y,
        vx: dirx * 0.12 * (0.4 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.4,
        vy: diry * 0.12 * (0.4 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.4,
        r: 2.5 + Math.random() * 7 + speed * 3,
        life: 1,
        decay: 0.006 + Math.random() * 0.012 + speed * 0.004,
        seed: Math.random() * 1000
      });
    }
    if (this.droplets.length > 480) this.droplets.splice(0, this.droplets.length - 480);
  }

  // ---------- fx triggers ----------
  rippleDissolve(x, y) { this.unlockFx = { x, y: y === undefined ? this.h * 0.5 : y, t: 0 }; this._start(); }
  silentFade() { this.failFx = { t: 0 }; this._start(); }
  clearGrid() { this.visited = []; this.strokePoints = []; this.lastPoint = null; }

  // ---------- loop ----------
  _start() {
    if (!this.enabled || this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this._frame);
  }
  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (!document.hidden) { this._renderIdleOnce(); }
  }
  _renderIdleOnce() { this._draw(performance.now(), true); }

  _frame(now) {
    if (!this.running) return;
    const dt = Math.min(34, now - this.last);
    this.last = now;
    this._draw(now, false, dt);
    const ambientOn = !this.reduced && this.intensity > 0.15;
    const busy = this.droplets.length > 0 || this.unlockFx || this.failFx || ambientOn || this.visited.length > 0;
    if (!busy) { this.running = false; return; }
    this.raf = requestAnimationFrame(this._frame);
  }

  _draw(now, still, dt = 16) {
    const { ctx, w, h } = this;
    this.time = now / 1000;
    ctx.clearRect(0, 0, w, h);
    const base = this.trailOpacity * (this.mode === 'setup' ? 2.2 : 1);

    // ambient refractive sheet — two slow interference waves, nearly invisible
    if (!still && !this.reduced && this.intensity > 0.15) {
      const amp = 0.028 * this.intensity;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 2; i++) {
        const ph = this.time * (0.22 + i * 0.13) + i * 2.1;
        const gx = w * (0.5 + 0.38 * Math.sin(ph * 0.9 + i));
        const gy = h * (0.42 + 0.4 * Math.cos(ph * 0.7 + i * 1.7));
        const rad = Math.min(w, h) * (0.55 + 0.2 * Math.sin(ph * 1.3));
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
        const tint = i === 0 ? '92,242,255' : '167,139,250';
        g.addColorStop(0, `rgba(${tint},${(amp * base * 6).toFixed(4)})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // ---- grid: dots + connecting line (the actual unlock surface) ----
    if (this.grid) {
      const setup = this.mode === 'setup';
      const dotAlpha = setup ? 0.5 : 0.34;
      // connecting line through visited dots
      if (this.visited.length > 1) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = setup ? 'rgba(92,242,255,0.6)' : 'rgba(92,242,255,0.5)';
        ctx.lineWidth = 3.2;
        ctx.shadowColor = 'rgba(92,242,255,0.5)'; ctx.shadowBlur = 12;
        ctx.beginPath();
        const first = this.grid[this.visited[0]];
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < this.visited.length; i++) {
          const d = this.grid[this.visited[i]];
          ctx.lineTo(d.x, d.y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalCompositeOperation = 'source-over';
      }
      // dots
      for (const d of this.grid) {
        const on = this.visited.includes(d.idx);
        const rad = d.r * (on ? 1.0 : 0.62);
        const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, rad * 1.6);
        if (on) {
          g.addColorStop(0, 'rgba(92,242,255,0.95)');
          g.addColorStop(0.5, 'rgba(92,242,255,0.35)');
          g.addColorStop(1, 'rgba(92,242,255,0)');
        } else {
          g.addColorStop(0, `rgba(242,242,245,${dotAlpha})`);
          g.addColorStop(0.5, `rgba(180,180,190,${dotAlpha * 0.4})`);
          g.addColorStop(1, 'rgba(180,180,190,0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(d.x, d.y, rad * 1.6, 0, 6.2832); ctx.fill();
        // crisp core
        ctx.fillStyle = on ? 'rgba(255,255,255,0.9)' : `rgba(242,242,245,${dotAlpha * 1.4})`;
        ctx.beginPath(); ctx.arc(d.x, d.y, on ? rad * 0.42 : rad * 0.3, 0, 6.2832); ctx.fill();
      }
    }

    // droplets — liquid sheet with surface tension highlight
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      if (!still) {
        d.x += d.vx; d.y += d.vy;
        d.vx *= 0.965; d.vy *= 0.965;             // velocity decay
        d.vx += Math.sin(this.time * 2 + d.seed) * 0.012; // gentle wobble (tension)
        d.vy += Math.cos(this.time * 1.7 + d.seed) * 0.012;
        d.life -= d.decay * (dt / 16.7);
      }
      if (d.life <= 0) { this.droplets.splice(i, 1); continue; }
      const a = d.life * d.life * base;
      const r = d.r * (0.7 + 0.3 * d.life);
      const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, r);
      g.addColorStop(0, `rgba(190,244,255,${(a * 0.5).toFixed(4)})`);
      g.addColorStop(0.55, `rgba(92,242,255,${(a * 0.16).toFixed(4)})`);
      g.addColorStop(1, 'rgba(92,242,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 6.2832); ctx.fill();
      if (d.life > 0.4) {
        ctx.fillStyle = `rgba(240,252,255,${(a * 0.42).toFixed(4)})`;
        ctx.beginPath(); ctx.arc(d.x - r * 0.22, d.y - r * 0.26, r * 0.16, 0, 6.2832); ctx.fill();
      }
    }

    // setup mode live stroke preview: stronger flowing line through the gesture
    if (this.mode === 'setup' && this.lastPoint && this.strokePoints.length > 1) {
      const pts = this.strokePoints;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = `rgba(92,242,255,${(0.34 * base * 2).toFixed(3)})`;
      ctx.lineWidth = 3.4;
      ctx.shadowColor = 'rgba(92,242,255,0.5)'; ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // unlock ripple dissolve
    if (this.unlockFx) {
      const f = this.unlockFx;
      if (!still) f.t += dt / 900;
      const T = 0.85;
      if (f.t >= T) {
        this.unlockFx = null;
        if (this.onUnlockFXDone) this.onUnlockFXDone();
      } else {
        const p = f.t / T;
        const ease = 1 - Math.pow(1 - p, 3);
        const rad = 30 + ease * Math.max(w, h) * 0.85;
        const alpha = (1 - p) * 0.5 * (0.4 + this.intensity);
        const g = ctx.createRadialGradient(f.x, f.y, Math.max(0, rad - 70), f.x, f.y, rad);
        g.addColorStop(0, 'rgba(92,242,255,0)');
        g.addColorStop(0.72, `rgba(92,242,255,${(alpha * 0.5).toFixed(4)})`);
        g.addColorStop(0.92, `rgba(167,139,250,${(alpha * 0.8).toFixed(4)})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    }

    // silent fail: everything gently dims (the droplets decay handles it) +
    // a barely-there violet sigh
    if (this.failFx) {
      const f = this.failFx;
      if (!still) f.t += dt / 600;
      if (f.t >= 1) this.failFx = null;
      else {
        ctx.fillStyle = `rgba(167,139,250,${(0.05 * (1 - f.t)).toFixed(4)})`;
        ctx.fillRect(0, 0, w, h);
      }
    }

    ctx.globalCompositeOperation = 'source-over';
  }
}
