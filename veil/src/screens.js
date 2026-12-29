// Veil — lock screen + first-time onboarding screens
import { FluidTrail } from './fluid.js';
import { buildPattern, matchPattern, MIN_DOTS } from './pattern.js';
import { settings, Haptic, toast, nativeCall } from './utils.js';
import { secureSet, plainSet, plainGet } from './crypto.js';

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ================= LOCK =================
export function buildLockScreen(app) {
  const scr = el(`
    <section id="screen-lock" class="screen active">
      <canvas id="lockCanvas"></canvas>
    </section>`);
  app.appendChild(scr);
  const canvas = scr.querySelector('#lockCanvas');
  const fluid = new FluidTrail(canvas);
  fluid.setSettings(settings());
  fluid.setMode('locked');
  scr._fluid = fluid;

  fluid.onStroke = async (pts, dots) => {
    const S = app._appState;
    if (!S.template || S.unlocking) {
      if (dots && dots.length) fluid.silentFade();
      else if (pts.length > 6) fluid.silentFade();
      return;
    }
    // EXACT grid match — a different pattern can never pass.
    if (matchPattern(dots, S.template)) {
      S.unlocking = true;
      Haptic.unlock();
      const p = pts[Math.floor(pts.length * 0.6)];
      fluid.rippleDissolve(p.x, p.y);
    } else {
      // wrong pattern: silent fade, no hints, no shake
      Haptic.silentFail();
      fluid.silentFade();
    }
  };
  fluid.onUnlockFXDone = () => {
    const S = app._appState;
    S.unlocking = false;
    app._showVault();
  };
  return scr;
}

export function lockNow(app) {
  const S = app._appState;
  // drop any leftover overlays so a mid-dialog interruption can't block the lock layer
  app.querySelectorAll('.dialog-scrim, .menu-scrim').forEach(s => s.remove());
  const lockScr = app.querySelector('#screen-lock');
  if (lockScr && lockScr._fluid) {
    lockScr._fluid.setSettings(S.settings);
    lockScr._fluid.setMode('locked');
    lockScr._fluid.droplets.length = 0;
    lockScr._fluid.unlockFx = null;
    lockScr._fluid.failFx = null;
  }
  // deactivate all other screens
  app.querySelectorAll('.screen').forEach(s => s.classList.remove('active', 'entering'));
  lockScr.classList.add('active');
  lockScr._fluid._start();
  nativeLockState(true);
}

function nativeLockState(locked) {
  try { nativeCall('setLocked', locked ? '1' : '0'); } catch (e) {}
}

// ================= ONBOARDING =================
export function buildOnboarding(app) {
  const scr = el(`
    <section id="screen-onboarding" class="screen">
      <div class="ob-head">
        <div class="ob-kicker">Veil Setup</div>
        <div class="ob-title">Set your secret pattern.</div>
        <div class="ob-desc">Connect the dots in a sequence of at least ${MIN_DOTS}. Veil locks to that exact sequence — position and size don\u2019t matter, but the order does. It becomes the only key to your vault.</div>
      </div>
      <div class="ob-stage">
        <canvas id="obCanvas"></canvas>
        <div class="ob-hint" id="obHint">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M4 15c2.5-6 5-9 8-9s4.5 2.5 4 5-3 4.5-6.5 4.5S5 14 4 18c-.4 1.6.8 2.4 2 2 3.4-1.2 9.6-1.4 14-4"/></svg>
          <span>Connect at least ${MIN_DOTS} dots to make your pattern</span>
        </div>
      </div>
      <div class="ob-state" id="obState"><div class="dot"></div><span id="obStateText">Awaiting your gesture…</span></div>
      <div class="ob-actions">
        <button class="btn" id="obRedo">Clear &amp; Redo</button>
        <button class="btn primary" id="obDone" disabled>Enter stealth mode</button>
      </div>
    </section>`);
  app.appendChild(scr);

  const canvas = scr.querySelector('#obCanvas');
  const fluid = new FluidTrail(canvas);
  fluid.setSettings(settings());
  fluid.setMode('setup');
  scr._fluid = fluid;

  const stateEl = scr.querySelector('#obState');
  const stateText = scr.querySelector('#obStateText');
  const hint = scr.querySelector('#obHint');
  const doneBtn = scr.querySelector('#obDone');
  const redoBtn = scr.querySelector('#obRedo');

  const ob = { first: null, phase: 'record' }; // record -> confirm
  scr._ob = ob;

  const setState = (txt, kind) => {
    stateText.textContent = txt;
    stateEl.className = 'ob-state' + (kind ? ' ' + kind : '');
  };

  fluid.onStroke = async (pts, dots) => {
    const S = app._appState;
    if (!dots || dots.length < MIN_DOTS) {
      setState(`Connect at least ${MIN_DOTS} dots`, 'err');
      return;
    }
    if (ob.phase === 'record') {
      const t = buildPattern(dots);
      if (!t) { setState(`Connect at least ${MIN_DOTS} distinct dots`, 'err'); return; }
      ob.first = t;
      ob.phase = 'confirm';
      setState('Captured. Now draw the same sequence to confirm.', 'ok');
      Haptic.tick();
      doneBtn.disabled = false;
    } else {
      // EXACT match — wrong sequence is rejected outright.
      if (matchPattern(dots, ob.first)) {
        setState('Confirmed — pattern encrypted. Entering stealth mode…', 'ok');
        Haptic.unlock();
        const p = pts[Math.floor(pts.length * 0.6)];
        fluid.rippleDissolve(p.x, p.y);
        fluid.onUnlockFXDone = async () => {
          await secureSet('veil.pattern', ob.first);
          await plainSet('setup.done', '1');
          await plainSet('setup.at', String(Date.now()));
          app._appState.template = ob.first;
          toast('Veil is now sealed. Draw your pattern to open.', 'ok');
          app._showLock();
        };
      } else {
        setState('Sequence didn\u2019t match — draw it again exactly, or Clear & Redo', 'err');
        Haptic.silentFail();
        fluid.silentFade();
      }
    }
  };

  redoBtn.addEventListener('click', () => {
    ob.first = null;
    ob.phase = 'record';
    doneBtn.disabled = true;
    setState('Awaiting your gesture…', '');
    hint.classList.remove('gone');
    fluid.droplets.length = 0;
    fluid.clearGrid();
    fluid.silentFade();
    Haptic.tick();
  });

  // fade hint after first touch
  canvas.addEventListener('pointerdown', () => hint.classList.add('gone'), { once: true });

  return scr;
}

// ================= pattern change flow (settings) =================
// Requires biometric gate before re-record; builds a fresh pattern recorder dialog.
export async function openPatternRecorder(app) {
  const { dialog } = await import('./utils.js');
  let settledOk = false;
  const d = dialog(
    `<h3>Re-record pattern</h3>
     <p>Connect the dots to make a new pattern (at least ${MIN_DOTS}). Then draw the same sequence once more to confirm.</p>
     <div class="ob-stage" style="min-height:200px;margin-top:14px">
       <canvas id="rcCanvas"></canvas>
       <div class="ob-hint" id="rcHint"><span>Connect at least ${MIN_DOTS} dots</span></div>
     </div>
     <div class="ob-state" id="rcState" style="margin:12px 0 0"><div class="dot"></div><span id="rcStateText">Awaiting your gesture…</span></div>
     <div class="dlg-actions">
       <button class="btn ghost" id="rcCancel">Cancel</button>
       <button class="btn primary" id="rcSave" disabled>Save pattern</button>
     </div>`,
    (el, c) => {
      const canvas = el.querySelector('#rcCanvas');
      const fluid = new FluidTrail(canvas);
      fluid.setSettings(settings());
      fluid.setMode('setup');
      const stateText = el.querySelector('#rcStateText');
      const stateEl = el.querySelector('#rcState');
      const hint = el.querySelector('#rcHint');
      const saveBtn = el.querySelector('#rcSave');
      const ob = { first: null, phase: 'record' };
      const setState = (txt, kind) => { stateText.textContent = txt; stateEl.className = 'ob-state' + (kind ? ' ' + kind : ''); };
      canvas.addEventListener('pointerdown', () => hint.classList.add('gone'), { once: true });
      fluid.onStroke = (pts, dots) => {
        if (!dots || dots.length < MIN_DOTS) { setState(`Connect at least ${MIN_DOTS} dots`, 'err'); return; }
        if (ob.phase === 'record') {
          ob.first = buildPattern(dots);
          if (!ob.first) { setState('Use distinct dots', 'err'); return; }
          ob.phase = 'confirm';
          setState('Captured — draw the same sequence to confirm.', 'ok');
          Haptic.tick();
          saveBtn.disabled = true;
        } else {
          if (matchPattern(dots, ob.first)) {
            setState('Confirmed.', 'ok');
            Haptic.unlock();
            saveBtn.disabled = false;
          } else {
            setState('Sequence didn\u2019t match — draw it again exactly.', 'err');
            Haptic.silentFail();
            fluid.silentFade();
          }
        }
      };
      el.querySelector('#rcCancel').addEventListener('click', () => c.close());
      saveBtn.addEventListener('click', async () => {
        await secureSet('veil.pattern', ob.first);
        app._appState.template = ob.first;
        settledOk = true;
        c.close();
        toast('New pattern sealed in', 'ok');
        Haptic.restore();
      });
      c._origClose = c.close;
      c.close = () => { fluid.destroy(); c._origClose(); };
    }
  );
  return settledOk;
}

export async function wipePattern(app) {
  await plainSet('setup.done', '');
  const { secureSet } = await import('./crypto.js');
  await secureSet('veil.pattern', null);
  app._appState.template = null;
}
