// Veil — main entry: boot, router, app lifecycle
import { $, isNative, settings, Haptic, toast, nativeCall, closeOverlays } from './utils.js';
import { secureGet, plainGet } from './crypto.js';
import { buildLockScreen, buildOnboarding, lockNow } from './screens.js';
import { buildVaultScreen, buildPickerScreen, buildSettingsScreen } from './vault.js';
import { loadStores } from './vaultStore.js';

const app = document.getElementById('app');
const built = {};
const state = { template: null, unlocking: false, settings: null, locked: true };
app._appState = state;

// ---------- router ----------
function activate(id) {
  closeOverlays();
  app.querySelectorAll('.screen').forEach(s => {
    if (s.id !== id) s.classList.remove('active');
  });
  const scr = app.querySelector('#' + id);
  if (!scr) return;
  scr.classList.add('active');
  if (!state.settings.reducedMotion) {
    scr.classList.remove('entering');
    void scr.offsetWidth;
    scr.classList.add('entering');
  }
}

app._showLock = () => {
  state.locked = true;
  nativeCall('setLocked', '1');
  history.replaceState(null, '', '#locked');
  lockNow(app);
};
app._showVault = async () => {
  // optional biometric gate after the pattern unlock
  if (state.settings.bioGate) {
    const { biometricGate } = await import('./native.js');
    const ok = await biometricGate('Unlock Veil Manager', 'Pattern accepted — verify it\u2019s you');
    if (!ok) { app._showLock(); return; }
  }
  state.locked = false;
  nativeCall('setLocked', '0');
  await loadStores();
  if (!built.vault) built.vault = buildVaultScreen(app);
  if (built.picker) { const p = $('#screen-picker'); if (p) p.classList.remove('active'); }
  if (built.settings) { const s = $('#screen-settings'); if (s) s.classList.remove('active'); }
  activate('screen-vault');
};
app._showOnboarding = () => {
  state.locked = true;
  if (!built.onboarding) built.onboarding = buildOnboarding(app);
  activate('screen-onboarding');
};
app._showPicker = () => {
  if (!built.picker) built.picker = buildPickerScreen(app);
  activate('screen-picker');
};
app._showSettings = () => {
  if (!built.settings) built.settings = buildSettingsScreen(app);
  else built.settings._renderRefresh && built.settings._renderRefresh();
  activate('screen-settings');
};

// ---------- back resistance ----------
// While locked, Back never leaves the lock layer. On other screens, Back
// routes back toward the vault, and from the vault it re-locks (a lock is
// safer than exiting). The OS may still force-close via Recents — Android
// does not allow blocking that, and Veil makes no claim that it can.
window.addEventListener('popstate', (e) => {
  if (state.locked) { history.pushState(null, '', '#locked'); return; }
  const vaultActive = $('#screen-vault') && $('#screen-vault').classList.contains('active');
  const pickerActive = $('#screen-picker') && $('#screen-picker').classList.contains('active');
  const settingsActive = $('#screen-settings') && $('#screen-settings').classList.contains('active');
  if (pickerActive || settingsActive) { history.pushState(null, '', '#v'); app._showVault(); }
  else if (vaultActive) { history.pushState(null, '', '#v'); app._showLock(); }
  else { history.pushState(null, '', '#v'); app._showLock(); }
});

// ---------- panic shake ----------
let lastShake = 0, lastAcc = { x: 0, y: 0, z: 0, t: 0 };
function onDevicemotion(e) {
  if (!state.settings.panicShake) return;
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  const now = performance.now();
  const dt = now - lastAcc.t;
  if (dt < 90) return;
  const delta = Math.abs(a.x - lastAcc.x) + Math.abs(a.y - lastAcc.y) + Math.abs(a.z - lastAcc.z);
  lastAcc = { x: a.x, y: a.y, z: a.z, t: now };
  if (delta > 34) {
    if (now - lastShake < 1200) return;
    lastShake = now;
    panicLock();
  }
}
function panicLock() {
  if (state.locked) return;
  Haptic.panic();
  app._showLock();
  toast('Locked — panic shake', 'ok', 1400);
}
window.veilPanic = panicLock;

// native sensor fallback (Kotlin dispatches shake through VeilNative.onShake)
window.veilNativeOnShake = () => panicLock();
// Kotlin resume hook — re-lock if the app was backgrounded
window.veilNativeOnResume = () => {
  if (state.settings.relockBg !== false && !state.locked) {
    Haptic.panic();
    app._showLock();
  }
};
window.veilNativeOnPause = () => {
  if (!document.hidden) {
    // user left via home/recents; drop into locked state
    if (state.settings.relockBg !== false && !state.locked) app._showLock();
  }
};

// ---------- boot ----------
async function boot() {
  // settings
  let st = settings();
  try {
    const raw = await plainGet('settings');
    if (raw) st = { ...st, ...JSON.parse(raw) };
  } catch (e) {}
  state.settings = st;
  window.veilSettings = st;
  document.documentElement.classList.toggle('reduced-motion', !!st.reducedMotion);
  try { nativeCall('settingsSync', JSON.stringify(st)); } catch (e) {}

  // native shake: prefer bridge events; else devicemotion
  const native = isNative();
  if (!native) window.addEventListener('devicemotion', onDevicemotion);

  // lock layer always exists
  built.lock = buildLockScreen(app);
  built.lock._fluid.setSettings(state.settings);

  // seed initial history entry for back resistance
  history.replaceState(null, '', '#locked');
  history.pushState(null, '', '#v');

  // decide entry screen
  const setupDone = await plainGet('setup.done');
  const template = setupDone ? await secureGet('veil.pattern') : null;
  if (setupDone && template && template.points) {
    state.template = template;
    state.locked = true;
    app._showLock();
    built.lock._fluid.setMode('locked');
  } else {
    app._showOnboarding();
    state.locked = true;
  }

  // web preview nicety: stop ambient loop when tab hidden
  document.addEventListener('visibilitychange', () => {
    const scr = $('#screen-lock');
    if (scr && scr._fluid) {
      if (document.hidden) scr._fluid.stop();
      else scr._fluid._start();
    }
  });
}

boot();
