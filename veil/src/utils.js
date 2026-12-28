// Veil — DOM helpers, native bridge, haptics, toasts, springs
import { nativeCall as _nativeCall, isNative as _isNative } from './native.js';
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const isNative = () => _isNative;

export function settings() {
  return window.veilSettings || { trailOpacity: 12, tolerance: 0.36, haptics: true, effectIntensity: 70, reducedMotion: false, panicShake: true, relockBg: true };
}

// ---- native bridge (positional shim: nativeCall('method', arg0, arg1) —
//      translated to named plugin params below) ----
const PARAM = {
  haptic: ['kind'], setLocked: ['locked'], settingsSync: ['json'],
  getIcon: ['pkg'], launchApp: ['pkg'], openUrl: ['url'], uninstallApp: ['pkg'],
  appInfo: ['pkg'], hideApp: ['pkg'], restoreApp: ['pkg'],
  biometricGate: ['title', 'subtitle'], shareImage: ['data', 'name'],
  getInstalledApps: [], getMode: [], provisionWorkProfile: [], openVaultProfile: [],
};
export function nativeCall(method, ...args) {
  const names = PARAM[method];
  if (!names) return Promise.resolve(null);
  const opts = {};
  names.forEach((n, i) => { opts[n] = args[i]; });
  return _nativeCall(method, opts);
}

// Haptic presets — each maps to a distinct Kotlin-level composition
export const Haptic = {
  unlock:      () => nativeCall('haptic', 'unlock'),
  silentFail:  () => nativeCall('haptic', 'silentFail'),
  menuPop:     () => nativeCall('haptic', 'menuPop'),
  restore:     () => nativeCall('haptic', 'restore'),
  panic:       () => nativeCall('haptic', 'panic'),
  tick:        () => nativeCall('haptic', 'tick'),
};

// ---- spring animation helper (critically damped-ish, JS-driven) ----
// returns a controller with .cancel(); used where CSS springs can't reach.
export function springTo(duration, onFrame) {
  let raf = 0, cancelled = false;
  const t0 = performance.now();
  function frame(now) {
    if (cancelled) return;
    const t = Math.min(1, (now - t0) / duration);
    // damped spring overshoot curve (approximates spring(mass, stiffness, damping))
    const x = t - 1;
    const v = 1 + x * x * (-3.2 + x * 1.9); // overshoots to ~1.06 then settles
    onFrame(t, v);
    if (t < 1) raf = requestAnimationFrame(frame);
    else onFrame(1, 1);
  }
  raf = requestAnimationFrame(frame);
  return { cancel() { cancelled = true; cancelAnimationFrame(raf); } };
}

// ---- toast ----
export function toast(msg, kind = 'ok', ms = 2200) {
  const host = $('#toastHost');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const icon = kind === 'warn'
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6L9 17l-5-5"/></svg>';
  el.innerHTML = icon + `<span></span>`;
  el.lastElementChild.textContent = msg;
  host.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, ms);
}

// ---- undo chip ----
export function undoChip(label, onUndo, ms = 4200) {
  const host = $('#toastHost');
  if (!host) return () => {};
  const el = document.createElement('div');
  el.className = 'undo-chip';
  const span = document.createElement('span'); span.textContent = label;
  const btn = document.createElement('button'); btn.textContent = 'Undo';
  el.append(span, btn);
  host.appendChild(el);
  let done = false;
  const fire = () => { if (done) return; done = true; el.remove(); onUndo(); };
  btn.addEventListener('click', fire);
  const kill = setTimeout(() => { if (!done) { done = true; el.remove(); } }, ms);
  return () => { if (!done) { done = true; clearTimeout(kill); el.remove(); } };
}

// ---- dialog helper: returns controller with .close() ----
export function dialog(html, onMount) {
  const scrim = document.createElement('div');
  scrim.className = 'dialog-scrim';
  scrim.innerHTML = `<div class="dialog">${html}</div>`;
  $('#app').appendChild(scrim);
  // show synchronously on the next frame, with a guaranteed fallback so a
  // throttled rAF can never leave a transparent overlay blocking the app
  const show = () => scrim.classList.add('show');
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(show);
  setTimeout(show, 120);
  const ctrl = {
    el: scrim,
    close() {
      scrim.classList.remove('show');
      setTimeout(() => scrim.remove(), 260);
    }
  };
  scrim.addEventListener('click', (e) => { if (e.target === scrim) ctrl.close(); });
  if (onMount) onMount(scrim, ctrl);
  return ctrl;
}

// remove any leftover overlay (dialog/menu) — called on every screen change
export function closeOverlays() {
  $$('.dialog-scrim, .menu-scrim').forEach(s => s.remove());
}

// ---- confirm dialog ----
export function confirmDialog({ title, body, okText = 'Confirm', danger = false, code = null }) {
  return new Promise((resolve) => {
    let settled = false;
    const d = dialog(
      `<h3></h3><p></p>${code ? `<div class="dlg-code"></div>` : ''}
       <div class="dlg-actions">
         <button class="btn ghost" data-x="no">Cancel</button>
         <button class="btn ${danger ? 'danger' : 'primary'}" data-x="ok"></button>
       </div>`,
      (el, c) => {
        el.querySelector('h3').textContent = title;
        el.querySelector('p').textContent = body || '';
        if (code) el.querySelector('.dlg-code').textContent = code;
        const ok = el.querySelector('[data-x=ok]'); ok.textContent = okText;
        el.querySelector('[data-x=no]').addEventListener('click', () => { settled = true; c.close(); resolve(false); });
        ok.addEventListener('click', () => { settled = true; c.close(); resolve(true); });
        c._origClose = c.close;
        c.close = () => { if (!settled) { settled = true; resolve(false); } c._origClose(); };
      }
    );
  });
}

// ---- input dialog ----
export function inputDialog({ title, body, placeholder = '', value = '', multiline = false, okText = 'Save' }) {
  return new Promise((resolve) => {
    const field = multiline ? 'textarea' : 'input';
    let settled = false;
    const d = dialog(
      `<h3></h3><p></p>
       <${field} class="dlg-input" placeholder=""></${field}>
       <div class="dlg-actions">
         <button class="btn ghost" data-x="no">Cancel</button>
         <button class="btn primary" data-x="ok"></button>
       </div>`,
      (el, c) => {
        el.querySelector('h3').textContent = title;
        el.querySelector('p').textContent = body || '';
        const inp = el.querySelector('.dlg-input');
        inp.placeholder = placeholder; inp.value = value;
        const ok = el.querySelector('[data-x=ok]'); ok.textContent = okText;
        const finish = (val) => { settled = true; c.close(); resolve(val); };
        ok.addEventListener('click', () => finish(inp.value.trim()));
        el.querySelector('[data-x=no]').addEventListener('click', () => finish(null));
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline) finish(inp.value.trim()); });
        setTimeout(() => inp.focus(), 380);
        c._origClose = c.close;
        c.close = () => { if (!settled) resolve(null); c._origClose(); };
      }
    );
  });
}
