// Veil — Veil Manager (vault), app picker, settings
import { el } from './screens.js';
import { $ } from './utils.js';
import {
  getApps, getApp, addApp, updateApp, removeApp,
  getItems, addItem, updateItem, removeItem, loadStores
} from './vaultStore.js';
import { nativeCall, Haptic, toast, undoChip, dialog, confirmDialog, inputDialog, isNative, settings } from './utils.js';
import { hideApp as nativeHideApp, getInstalledApps, getIcon as fetchIconNative, getMode, provisionWorkProfile, openVaultProfile } from './native.js';
import { openPatternRecorder, wipePattern } from './screens.js';
import { biometricGate } from './native.js';

// ---------- icons ----------
const iconCache = new Map();
function monogramIcon(name) {
  const ch = (name || '?').trim().charAt(0).toUpperCase();
  const hues = [186, 262, 340, 150, 30];
  let h = 0; for (const c of (name || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = hues[h % hues.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="22" fill="#191920"/><rect x="1" y="1" width="94" height="94" rx="21" fill="none" stroke="#26262E"/><text x="48" y="61" font-family="monospace" font-size="34" font-weight="600" fill="hsl(${hue} 70% 62%)" text-anchor="middle">${ch}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
function resolveIcon(pkg, name) {
  if (iconCache.has(pkg)) return iconCache.get(pkg);
  return monogramIcon(name);
}
async function fetchIcon(pkg) {
  if (iconCache.has(pkg)) return iconCache.get(pkg);
  const url = (await fetchIconNative(pkg)) || monogramIcon(pkg);
  iconCache.set(pkg, url);
  return url;
}

// ---------- long press helper ----------
function onLongPress(node, fn) {
  let timer = 0, start = null;
  node.addEventListener('pointerdown', (e) => {
    start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => { timer = 0; fn(e); }, 430);
  });
  const cancel = (e) => {
    if (!timer) return;
    if (start && e && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) { clearTimeout(timer); timer = 0; }
  };
  node.addEventListener('pointermove', cancel);
  node.addEventListener('pointerup', () => { if (timer) { clearTimeout(timer); timer = 0; } });
  node.addEventListener('pointercancel', () => { if (timer) { clearTimeout(timer); timer = 0; } });
  node.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------- action menu ----------
export function openActionMenu({ title, subtitle, iconHtml, actions }) {
  return new Promise((resolve) => {
    let settled = false;
    const scrim = el(`<div class="menu-scrim"><div class="action-menu">
      <div class="am-head"><div class="aicon">${iconHtml || ''}</div>
        <div><div class="aname"></div><div class="apkg"></div></div></div>
      <div class="am-list"></div></div></div>`);
    scrim.querySelector('.aname').textContent = title;
    scrim.querySelector('.apkg').textContent = subtitle || '';
    const list = scrim.querySelector('.am-list');
    actions.forEach(a => {
      const b = document.createElement('button');
      b.className = 'am-item' + (a.danger ? ' danger' : '');
      b.innerHTML = `${a.icon || ''}<span>${a.label}${a.sub ? `<span class="am-sub">${a.sub}</span>` : ''}</span>`;
      b.addEventListener('click', () => { settled = true; Haptic.menuPop(); close(a.id); });
      list.appendChild(b);
    });
    const close = (val) => { scrim.classList.remove('show'); setTimeout(() => scrim.remove(), 280); resolve(val); };
    scrim.addEventListener('click', (e) => { if (e.target === scrim && !settled) close(null); });
    $('#app').appendChild(scrim);
    requestAnimationFrame(() => requestAnimationFrame(() => scrim.classList.add('show')));
  });
}

const MICON = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
  restore: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M12 11v5"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 17v5M9 3h6l1 7 2.5 2.5a1 1 0 0 1-.7 1.7H6.2a1 1 0 0 1-.7-1.7L8 10z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/></svg>',
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M15 3h6v6M10 14L21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 4l14 8-14 8z"/></svg>',
};
const ICONS = {
  apps: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 13h6M9 17h4"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-4.5-4.5L7 20"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.51 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.51-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01a1.7 1.7 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51h.01a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10z"/></svg>',
};

// ================= VAULT MANAGER =================
export function buildVaultScreen(app) {
  const scr = el(`
    <section id="screen-vault" class="screen">
      <div class="topbar">
        <div style="width:34px;height:34px;border-radius:11px;border:1px solid var(--hairline);background:var(--surface);display:flex;align-items:center;justify-content:center;color:var(--ice)">${MICON.eye.replace('stroke-width="1.8"', 'stroke-width="1.6"')}</div>
        <div><div class="title">Veil</div><div class="sub">Manager</div></div>
        <div class="spacer"></div>
        <button class="icon-btn" id="vaultSettings" aria-label="Settings">${ICONS.gear}</button>
      </div>
      <div class="vault-body">
        <div class="mode-tabs" id="modeTabs">
          <button class="mode-tab active" data-mode="apps">APPS</button>
          <button class="mode-tab" data-mode="notes">NOTES</button>
          <button class="mode-tab" data-mode="links">LINKS</button>
          <button class="mode-tab" data-mode="images">IMAGES</button>
        </div>
        <div class="vault-search">${ICONS.search}<input id="vaultSearch" placeholder="Search vault…" /></div>
        <div class="status-banner shortcut" id="modeBanner">${MICON.shield}<div><div class="st-title" id="modeTitle">Checking mode…</div><div class="st-body" id="modeBody"></div></div></div>
        <div class="mode-pane active" id="pane-apps">
          <div class="app-grid scroll" id="appGrid" style="flex:1;min-height:0"></div>
        </div>
        <div class="mode-pane" id="pane-items">
          <div class="add-row" id="addRow"></div>
          <div class="items-wrap"><div class="items-list scroll" id="itemsList" style="flex:1;min-height:0"></div></div>
        </div>
      </div>
      <button class="fab" id="vaultFab">${ICONS.plus}</button>
    </section>`);
  app.appendChild(scr);

  const S = { mode: 'apps', query: '' };
  scr._state = S;

  // tabs
  scr.querySelector('#modeTabs').addEventListener('click', (e) => {
    const t = e.target.closest('.mode-tab');
    if (!t) return;
    Haptic.tick();
    S.mode = t.dataset.mode;
    scr.querySelectorAll('.mode-tab').forEach(x => x.classList.toggle('active', x === t));
    const itemsMode = S.mode !== 'apps';
    scr.querySelector('#pane-apps').classList.toggle('active', !itemsMode);
    scr.querySelector('#pane-items').classList.toggle('active', itemsMode);
    renderAddRow(scr);
    renderItems(scr);
    renderApps(scr);
  });

  scr.querySelector('#vaultSearch').addEventListener('input', (e) => {
    S.query = e.target.value.trim().toLowerCase();
    if (S.mode === 'apps') renderApps(scr); else renderItems(scr);
  });

  scr.querySelector('#vaultSettings').addEventListener('click', () => { Haptic.tick(); app._showSettings(); });
  scr.querySelector('#vaultFab').addEventListener('click', () => {
    if (S.mode === 'apps') app._showPicker();
    else quickAdd(scr, S.mode);
  });

  renderModeBanner(scr);
  renderApps(scr);
  renderAddRow(scr);
  renderItems(scr);
  return scr;
}

async function renderModeBanner(scr) {
  const m = await getMode();
  const banner = scr.querySelector('#modeBanner');
  const title = scr.querySelector('#modeTitle');
  const body = scr.querySelector('#modeBody');
  if (!isNative()) {
    banner.className = 'status-banner shortcut';
    title.textContent = 'Active Mode: Vault Shortcut Only';
    body.innerHTML = 'Preview/browser build — native hiding inactive.';
    return;
  }
  if (m.mode === 'device-owner') {
    banner.className = 'status-banner owner';
    title.textContent = 'Active Mode: Device Owner';
    body.textContent = 'Real hiding enabled — veiled apps are removed from launcher, app list and Settings while hidden.';
    banner.style.cursor = 'pointer';
    banner.onclick = () => showRealHidingHelp(m);
  } else if (m.mode === 'profile-owner') {
    banner.className = 'status-banner owner';
    title.textContent = 'Active Mode: Work Profile Vault';
    body.textContent = 'Apps you add here are cloned into the Veil work profile and truly hidden from the work launcher & Settings. Personal copies stay visible until you uninstall them — no app can hide another user\u2019s apps.';
    banner.style.cursor = 'pointer';
    banner.onclick = () => showRealHidingHelp(m);
  } else if (m.canProvision) {
    banner.className = 'status-banner shortcut';
    title.textContent = 'Active Mode: Vault Shortcut Only';
    body.innerHTML = 'True self-contained hiding is available on this device — <b>set up the Veil work profile</b> (no PC, no root). Tap to prepare it.';
    banner.style.cursor = 'pointer';
    banner.onclick = () => offerWorkProfileProvisioning();
  } else {
    banner.className = 'status-banner shortcut';
    title.textContent = 'Active Mode: Vault Shortcut Only';
    body.innerHTML = 'Unprivileged install — Android hides nothing from Settings. Veil still launches apps securely. ' +
      'Enable real hiding: <code>adb shell dpm set-device-owner com.veil.vault/.AdminReceiver</code>, or a Veil work profile (tap for steps).';
    banner.style.cursor = 'pointer';
    banner.onclick = () => showRealHidingHelp(m);
  }
}

async function offerWorkProfileProvisioning() {
  const ok = await confirmDialog({
    title: 'Set up the Veil work profile?',
    body: 'Android creates a managed work profile with Veil as its owner — no PC, no root, nothing leaves the device. After setup, open Veil inside the work section of your launcher and add apps there: those copies are genuinely hidden from the work launcher & Settings. Your existing work profile (if any) must not exist; personal copies of apps stay until you uninstall them.',
    okText: 'Continue'
  });
  if (!ok) return;
  const res = await provisionWorkProfile();
  if (res.status === 'ok' || res.status === 'already') toast(res.message || 'Profile setup started', 'ok', 4200);
  else toast(res.message || 'Provisioning unavailable on this device', 'warn', 4200);
}

export function showRealHidingHelp(m = null) {
  const provisions = !m || m.canProvision;
  const hasProfile = m && m.hasManagedProfile;
  dialog(
    `<h3>Enable real app hiding</h3>
     <p>Veil never fakes OS-level hiding. Three honest paths, strongest first:</p>
     <div class="lim-list">
       <div class="lim-row">${MICON.shield}<span><b>Device Owner (ADB, strongest):</b> true launcher, app-list and Settings hiding in your main profile.<br/><code>adb shell dpm set-device-owner com.veil.vault/.AdminReceiver</code> — run before adding a Google account.</span></div>
       <div class="lim-row">${MICON.shield}<span><b>Veil Work Profile (in-app, no PC/root):</b> Android provisions a managed profile owned by Veil; apps added inside it are cloned and truly hidden from the work launcher &amp; Settings.${provisions ? ' This device allows it — start from the status banner in the vault.' : ''}</span></div>
       <div class="lim-row">${MICON.info}<span><b>Vault Shortcut Only:</b> no OS hiding; Veil remains a private, locked launch pad. Always shown honestly in the banner.</span></div>
     </div>
     ${hasProfile ? `<div class="dlg-actions"><button class="btn" id="dh-open">${MICON.eye}<span>Open vault profile</span></button></div>` : ''}
     <div class="lim-list" style="margin-top:10px">
       <div class="lim-row">${MICON.info}<span>No app can block Home / Recents / Force-Stop — Android always permits those, and Veil claims otherwise never.</span></div>
     </div>
     <div class="dlg-actions"><button class="btn primary" data-x="ok">Got it</button></div>`,
    (el, c) => {
      el.querySelector('[data-x=ok]').addEventListener('click', () => c.close());
      const open = el.querySelector('#dh-open');
      if (open) open.addEventListener('click', async () => {
        c.close();
        await openVaultProfile();
        toast('Opening Veil inside the work profile…', 'ok');
      });
    }
  );
}

function renderApps(scr) {
  const grid = scr.querySelector('#appGrid');
  const S = scr._state;
  grid.innerHTML = '';
  let list = getApps();
  if (S.query) list = list.filter(a => a.name.toLowerCase().includes(S.query));
  if (!list.length) {
    const empty = el(`<div class="vault-empty" style="grid-column:1/-1;height:100%">
      ${ICONS.apps}
      <p>Your vault is empty.<br/>Tap <b>+</b> to veil your first app.</p>
      <span class="mono">Nothing to show · ${new Date().getFullYear()}</span>
    </div>`);
    grid.appendChild(empty);
    return;
  }
  list.forEach((a, i) => {
    const node = el(`<div class="vault-app" style="animation-delay:${Math.min(i * 28, 350)}ms">
      <div class="vicon"><img alt=""></div>
      <div class="vname"></div>
      ${a.hidden ? '<div class="vbadge">HID</div>' : '<div class="vbadge" style="background:var(--violet-dim);color:var(--violet);border-color:rgba(167,139,250,.3)">PAD</div>'}
    </div>`);
    node.querySelector('img').src = resolveIcon(a.pkg, a.name);
    node.querySelector('.vname').textContent = a.name;
    node.addEventListener('click', async () => {
      Haptic.tick();
      await nativeCall('launchApp', a.pkg);
    });
    onLongPress(node, () => appActionMenu(scr, a));
    grid.appendChild(node);
    fetchIcon(a.pkg).then(url => { const im = node.querySelector('img'); if (im && im.isConnected) im.src = url; });
  });
}

async function appActionMenu(scr, a) {
  const iconHtml = `<img src="${resolveIcon(a.pkg, a.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:12px">`;
  const id = await openActionMenu({
    title: a.name, subtitle: a.pkg, iconHtml,
    actions: [
      { id: 'launch', label: 'Launch', icon: MICON.play },
      { id: 'restore', label: 'Remove from Veil & Restore', sub: 'Back on your home screen', icon: MICON.restore },
      { id: 'info', label: 'App Info', icon: MICON.info },
      { id: 'uninstall', label: 'Uninstall', danger: true, icon: MICON.trash },
    ]
  });
  if (!id) return;
  if (id === 'launch') { await nativeCall('launchApp', a.pkg); return; }
  if (id === 'restore') {
    const ok = await confirmDialog({ title: `Restore ${a.name}?`, body: 'The app returns to your home screen, app list and Settings (where Android permits).', okText: 'Restore' });
    if (!ok) return;
    await nativeCall('restoreApp', a.pkg);
    const removed = await removeApp(a.pkg);
    scr._leaving = removed;
    renderApps(scr);
    Haptic.restore();
    undoChip(`${a.name} restored to launcher`, async () => {
      await addApp(removed.pkg, removed.name, removed.hideMethod);
      await updateApp(removed.pkg, removed);
      await nativeCall('hideApp', removed.pkg);
      renderApps(scr);
    });
    return;
  }
  if (id === 'info') { await nativeCall('appInfo', a.pkg); return; }
  if (id === 'uninstall') {
    const ok = await confirmDialog({ title: `Uninstall ${a.name}?`, body: 'Opens the Android uninstall dialog. The app is first restored to normal visibility.', okText: 'Uninstall', danger: true });
    if (!ok) return;
    await nativeCall('restoreApp', a.pkg);
    await removeApp(a.pkg);
    renderApps(scr);
    await nativeCall('uninstallApp', a.pkg);
  }
}

// ---------- items ----------
function renderAddRow(scr) {
  const S = scr._state;
  const row = scr.querySelector('#addRow');
  row.innerHTML = '';
  const defs = { notes: ['note', 'Note'], links: ['link', 'Link'], images: ['image', 'Image'] };
  const [icon, label] = defs[S.mode] || defs.notes;
  const chip = el(`<button class="add-chip">${ICONS.plus}<span>Quick-add ${label.toLowerCase()}</span></button>`);
  chip.addEventListener('click', () => quickAdd(scr, S.mode));
  row.appendChild(chip);
}

// tab modes are plural ('notes'/'links'/'images'), item types singular ('note'/'link'/'image')
const MODE_TO_TYPE = { notes: 'note', links: 'link', images: 'image' };

async function quickAdd(scr, type) {
  Haptic.tick();
  const t = MODE_TO_TYPE[type] || type;
  if (t === 'image') {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      try {
        const data = await compressImage(file);
        await addItem({ type: 'image', title: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Image', data });
        renderItems(scr);
        toast('Image sealed in vault', 'ok');
      } catch (e) { toast('Could not read image', 'warn'); }
    };
    inp.click();
    return;
  }
  const isNote = t === 'note';
  const res = isNote
    ? await inputDialog({ title: 'New note', body: 'Encrypted on-device only.', placeholder: 'Note text…', multiline: true, okText: 'Seal' })
    : await inputDialog({ title: 'New private link', body: 'Stored encrypted; opens in your browser.', placeholder: 'https://…', okText: 'Seal' });
  if (!res) return;
  if (isNote) {
    await addItem({ type: 'note', title: res.split('\n')[0].slice(0, 42) || 'Note', body: res });
  } else {
    const url = /^https?:\/\//i.test(res) ? res : 'https://' + res;
    let label = url;
    try { label = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
    await addItem({ type: 'link', title: label, url });
  }

  renderItems(scr);
  toast('Sealed', 'ok');
  Haptic.restore();
}

function compressImage(file, maxDim = 720, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => { img.src = reader.result; };
    reader.onerror = reject;
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function renderItems(scr) {
  const S = scr._state;
  const listEl = scr.querySelector('#itemsList');
  listEl.innerHTML = '';
  if (S.mode === 'apps') return;
  const itemType = MODE_TO_TYPE[S.mode] || S.mode;
  let list = getItems(itemType);
  if (S.query) list = list.filter(i =>
    (i.title || '').toLowerCase().includes(S.query) ||
    (i.body || i.url || '').toLowerCase().includes(S.query));
  if (!list.length) {
    const copy = { notes: 'No notes sealed yet.', links: 'No private links yet.', images: 'No images sealed yet.' };
    listEl.appendChild(el(`<div class="vault-empty">${ICONS[S.mode] || ICONS.note}<p>${copy[S.mode] || ''}<br/>Quick-add one above.</p><span class="mono">AES-256-GCM · on-device</span></div>`));
    return;
  }
  list.forEach((it, i) => {
    const isImg = it.type === 'image';
    const isLink = it.type === 'link';
    const node = el(`<div class="vault-item" style="animation-delay:${Math.min(i * 24, 280)}ms">
      <div class="swipe-del">${MICON.trash}</div>
      <div class="vi-icon">${ICONS[it.type] || ICONS.note}</div>
      <div class="vi-main">
        <div class="vi-title"></div>
        ${isLink ? '<div class="vi-sub"></div>' : isImg ? '' : '<div class="vi-body"></div>'}
      </div>
      <button class="vi-pin ${it.pinned ? 'pinned' : ''}">${MICON.pin}</button>
    </div>`);
    node.querySelector('.vi-title').textContent = it.title || (isLink ? it.url : 'Untitled');
    if (isLink) node.querySelector('.vi-sub').textContent = it.url;
    if (!isLink && !isImg && it.body) node.querySelector('.vi-body').textContent = it.body.slice(0, 160);
    if (isImg) {
      const icon = node.querySelector('.vi-icon');
      icon.innerHTML = `<img alt="">`;
      icon.querySelector('img').src = it.data;
    }
    // pin
    node.querySelector('.vi-pin').addEventListener('click', async (e) => {
      e.stopPropagation();
      await updateItem(it.id, { pinned: !it.pinned });
      Haptic.tick();
      renderItems(scr);
    });
    // tap
    node.addEventListener('click', () => {
      if (it._swiped) { it._swiped = false; node.style.transform = ''; return; }
      Haptic.tick();
      if (isLink) nativeCall('openUrl', it.url);
      else if (isImg) viewImage(it);
      else viewNote(it);
    });
    // swipe to delete
    attachSwipe(node, async () => {
      const removed = await removeItem(it.id);
      node.classList.add('removing');
      Haptic.silentFail();
      setTimeout(() => { renderItems(scr); }, 260);
      undoChip(`${it.type === 'image' ? 'Image' : it.type} deleted`, async () => {
        await addItem(removed);
        renderItems(scr);
        Haptic.restore();
      });
    });
    // long press menu
    onLongPress(node, async () => {
      const id = await openActionMenu({
        title: it.title || it.type, subtitle: it.type.toUpperCase(), iconHtml: ICONS[it.type] || ICONS.note,
        actions: [
          { id: 'pin', label: it.pinned ? 'Unpin' : 'Pin to top', icon: MICON.pin },
          { id: 'edit', label: 'Edit', icon: MICON.edit },
          { id: 'delete', label: 'Delete', danger: true, icon: MICON.trash },
        ]
      });
      if (id === 'pin') { await updateItem(it.id, { pinned: !it.pinned }); renderItems(scr); }
      if (id === 'delete') {
        const removed = await removeItem(it.id);
        node.classList.add('removing');
        setTimeout(() => renderItems(scr), 240);
        undoChip('Deleted', async () => { await addItem(removed); renderItems(scr); });
      }
      if (id === 'edit') {
        const val = it.type === 'note' ? it.body : it.type === 'link' ? it.url : null;
        if (val == null) { viewImage(it); return; }
        const res = await inputDialog({ title: 'Edit', placeholder: '', value: val, multiline: it.type === 'note' });
        if (res == null) return;
        if (it.type === 'note') await updateItem(it.id, { body: res, title: res.split('\n')[0].slice(0, 42) || 'Note' });
        else await updateItem(it.id, { url: res });
        renderItems(scr);
      }
    });
    listEl.appendChild(node);
  });
}

function attachSwipe(node, onDelete) {
  let startX = 0, startY = 0, dx = 0, active = false;
  node.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    startX = t.clientX; startY = t.clientY; dx = 0; active = true;
    node.classList.add('swiping');
  }, { passive: true });
  node.addEventListener('touchmove', (e) => {
    if (!active) return;
    const t = e.touches[0];
    const mx = t.clientX - startX, my = t.clientY - startY;
    if (Math.abs(my) > Math.abs(mx)) return;
    dx = Math.max(-10, mx);
    node.style.transform = `translateX(${dx}px)`;
    node.style.opacity = String(1 - Math.max(0, dx) / 220);
  }, { passive: true });
  node.addEventListener('touchend', () => {
    node.classList.remove('swiping');
    active = false;
    if (dx > 80) onDelete();
    else { node.style.transform = ''; node.style.opacity = ''; }
  }, { passive: true });
}

function viewNote(it) {
  dialog(
    `<h3 style="word-break:break-word"></h3><div class="lim-list"><div class="lim-row" style="white-space:pre-wrap;color:var(--text-dim);font-size:13px" id="vnBody"></div></div>
     <div class="dlg-actions"><button class="btn" data-x="edit">${MICON.edit}<span>Edit</span></button><button class="btn primary" data-x="ok">Close</button></div>`,
    (el, c) => {
      el.querySelector('h3').textContent = it.title || 'Note';
      el.querySelector('#vnBody').textContent = it.body || '';
      el.querySelector('[data-x=ok]').addEventListener('click', () => c.close());
      el.querySelector('[data-x=edit]').addEventListener('click', async () => {
        c.close();
        const res = await inputDialog({ title: 'Edit note', value: it.body, multiline: true });
        if (res == null) return;
        await updateItem(it.id, { body: res, title: res.split('\n')[0].slice(0, 42) || 'Note' });
        const scr = $('#screen-vault'); if (scr) renderItems(scr);
      });
    }
  );
}

function viewImage(it) {
  dialog(
    `<h3></h3><img style="width:100%;max-height:46vh;object-fit:contain;border-radius:14px;border:1px solid var(--hairline);margin-top:10px" alt="">
     <div class="dlg-actions"><button class="btn" data-x="share">${MICON.open}<span>Share</span></button><button class="btn primary" data-x="ok">Close</button></div>`,
    (el, c) => {
      el.querySelector('h3').textContent = it.title || 'Image';
      el.querySelector('img').src = it.data;
      el.querySelector('[data-x=ok]').addEventListener('click', () => c.close());
      el.querySelector('[data-x=share]').addEventListener('click', async () => {
        await nativeCall('shareImage', it.data, it.title || 'veil-image');
      });
    }
  );
}

// ================= APP PICKER =================
export function buildPickerScreen(app) {
  const scr = el(`
    <section id="screen-picker" class="screen">
      <div class="topbar">
        <button class="back-btn" id="pickBack">${ICONS.back}</button>
        <div><div class="title">Add apps</div><div class="sub" id="pickCount">scanning…</div></div>
      </div>
      <div class="vault-search">${ICONS.search}<input id="pickSearch" placeholder="Search installed apps…" /></div>
      <div class="pick-list scroll" id="pickList"></div>
    </section>`);
  app.appendChild(scr);
  scr.querySelector('#pickBack').addEventListener('click', () => app._showVault());
  scr.querySelector('#pickSearch').addEventListener('input', () => renderPicker(scr));
  scr._all = null;
  renderPicker(scr);
  return scr;
}

async function renderPicker(scr) {
  const listEl = scr.querySelector('#pickList');
  const q = (scr.querySelector('#pickSearch').value || '').trim().toLowerCase();
  if (!scr._all) {
    scr._all = await getInstalledApps();
  }
  const veiled = getApps();
  const veiledSet = new Set(veiled.map(a => a.pkg));
  let list = scr._all;
  if (q) list = list.filter(a => a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q));
  scr.querySelector('#pickCount').textContent = `${list.length} installed · ${veiled.length} veiled`;
  listEl.innerHTML = '';
  list.slice(0, 300).forEach((a, i) => {
    const added = veiledSet.has(a.pkg);
    const row = el(`<div class="pick-row ${added ? 'added' : ''}" style="animation-delay:${Math.min(i * 14, 260)}ms">
      <div class="picon"><img alt=""></div>
      <div class="pmain"><div class="pname"></div><div class="ppkg"></div></div>
      ${added ? '<span class="added-tag">veiled</span>' : ''}
      <div class="pcheck"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg></div>
    </div>`);
    row.querySelector('img').src = resolveIcon(a.pkg, a.name);
    row.querySelector('.pname').textContent = a.name;
    row.querySelector('.ppkg').textContent = a.pkg;
    row.addEventListener('click', async () => {
      const isAdded = veiledSet.has(a.pkg);
      if (isAdded) {
        // long-press equivalent quick action: open menu
        const app = { pkg: a.pkg, name: a.name };
        const id = await openActionMenu({
          title: a.name, subtitle: a.pkg, iconHtml: `<img src="${resolveIcon(a.pkg, a.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:12px">`,
          actions: [
            { id: 'restore', label: 'Remove from Veil & Restore', icon: MICON.restore },
            { id: 'info', label: 'App Info', icon: MICON.info },
            { id: 'uninstall', label: 'Uninstall', danger: true, icon: MICON.trash },
          ]
        });
        if (id === 'restore') {
          await nativeCall('restoreApp', a.pkg);
          await removeApp(a.pkg);
          Haptic.restore();
          renderPicker(scr);
          const vs = $('#screen-vault'); if (vs) renderApps(vs);
        }
        if (id === 'info') await nativeCall('appInfo', a.pkg);
        if (id === 'uninstall') {
          await nativeCall('restoreApp', a.pkg);
          await removeApp(a.pkg);
          renderPicker(scr);
          await nativeCall('uninstallApp', a.pkg);
        }
        return;
      }
      Haptic.tick();
      await addApp(a.pkg, a.name);
      const m = await nativeHideApp(a.pkg);
      if (m && m.ok) await updateApp(a.pkg, { hidden: true, hideMethod: m.method || 'owner' });
      else await updateApp(a.pkg, { hidden: false, hideMethod: m && m.method ? m.method : 'unsupported' });
      toast(`${a.name} veiled${m && m.ok ? '' : ' (shortcut only)'}`, m && m.ok ? 'ok' : 'warn');
      renderPicker(scr);
      const vs = $('#screen-vault'); if (vs) { renderApps(vs); renderModeBanner(vs); }
    });
    onLongPress(row, () => {
      if (!veiledSet.has(a.pkg)) {
        openActionMenu({
          title: a.name, subtitle: a.pkg, iconHtml: `<img src="${resolveIcon(a.pkg, a.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:12px">`,
          actions: [{ id: 'add', label: 'Add to Veil', icon: MICON.eye }]
        }).then(id => {
          if (id === 'add') {
            const evt = new Event('click'); row.dispatchEvent(evt);
          }
        });
      }
    });
    listEl.appendChild(row);
    fetchIcon(a.pkg).then(url => { const im = row.querySelector('img'); if (im && im.isConnected) im.src = url; });
  });
}

// ================= SETTINGS =================
export function buildSettingsScreen(app) {
  const scr = el(`
    <section id="screen-settings" class="screen">
      <div class="topbar">
        <button class="back-btn" id="setBack">${ICONS.back}</button>
        <div><div class="title">Settings</div><div class="sub">Tuning</div></div>
      </div>
      <div class="set-list scroll" id="setList"></div>
    </section>`);
  app.appendChild(scr);
  scr.querySelector('#setBack').addEventListener('click', () => app._showVault());
  renderSettings(scr, app);
  return scr;
}

function renderSettings(scr, app) {
  const S = scr._state || (scr._state = {});
  const host = scr.querySelector('#setList');
  host.innerHTML = '';
  const st = settings();

  const toggle = (id, on) => `<div class="toggle ${on ? 'on' : ''}" data-t="${id}"></div>`;
  const slider = (id, min, max, val, step) =>
    `<div class="slider-wrap"><input type="range" class="vslider" data-s="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="slider-val" data-v="${id}">${val}</span></div>`;

  const wrap = el(`<div>
    <div class="set-group-label">Gesture</div>
    <div class="set-group">
      <div class="set-row" data-act="rerecord">
        <div class="sr-main"><div class="sr-title">Re-record pattern</div><div class="sr-sub">Biometric / device credential required</div></div>
        <button class="btn small">Record</button>
      </div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Match tolerance</div><div class="sr-sub">Higher = looser shape matching</div></div>${slider('tolerance', 10, 60, Math.round(st.tolerance * 100), 1)}</div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Panic shake</div><div class="sr-sub">Shake to re-lock instantly</div></div>${toggle('panicShake', st.panicShake)}</div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Re-lock on background</div><div class="sr-sub">Instant lock on screen off / switch away</div></div>${toggle('relockBg', st.relockBg !== false)}</div>
    </div>

    <div class="set-group-label">Fluid</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-main"><div class="sr-title">Trail opacity</div><div class="sr-sub">Very light by default — stealth</div></div>${slider('trailOpacity', 2, 40, st.trailOpacity, 1)}</div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Effect intensity</div><div class="sr-sub">Ambient shimmer & droplet energy</div></div>${slider('effectIntensity', 10, 100, st.effectIntensity, 1)}</div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Reduced motion</div><div class="sr-sub">Calmer, cheaper rendering</div></div>${toggle('reducedMotion', st.reducedMotion)}</div>
    </div>

    <div class="set-group-label">Haptics</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-main"><div class="sr-title">Haptic feedback</div><div class="sr-sub">Distinct signals for unlock, fail, menus</div></div>${toggle('haptics', st.haptics)}</div>
      <div class="set-row" data-act="hapticTest"><div class="sr-main"><div class="sr-title">Preview unlock haptic</div><div class="sr-sub">Sharp snap with double tick</div></div><button class="btn small">Play</button></div>
    </div>

    <div class="set-group-label">Vault security</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-main"><div class="sr-title">Biometric gate on open</div><div class="sr-sub">Ask device biometrics after pattern unlock</div></div>${toggle('bioGate', !!st.bioGate)}</div>
      <div class="set-row" data-act="wipe"><div class="sr-main"><div class="sr-title danger" style="color:var(--rose)">Wipe vault data</div><div class="sr-sub">Erases pattern, apps & sealed items</div></div><button class="btn small danger">Wipe</button></div>
    </div>

    <div class="set-group-label">Hiding</div>
    <div class="set-group" id="hideGroup"><div class="set-row"><div class="sr-main"><div class="sr-title">Checking mode…</div></div></div></div>

    <div class="set-group-label">About</div>
    <div class="set-group">
      <div class="set-row" data-act="mode"><div class="sr-main"><div class="sr-title">Active mode</div><div class="sr-sub" id="aboutMode">checking…</div></div><button class="btn small">Details</button></div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Permissions</div><div class="sr-sub">QUERY_ALL_PACKAGES · VIBRATE · USE_BIOMETRIC — no INTERNET, no analytics</div></div></div>
      <div class="set-row"><div class="sr-main"><div class="sr-title">Veil 1.0.0</div><div class="sr-sub">com.veil.vault · package id fixed at build</div></div></div>
    </div>
    <div class="lim-list" style="margin:0 4px 26px">
      <div class="lim-row">${MICON.info}<span>Android still permits force-close from Recents or Settings — no app can block that.</span></div>
      <div class="lim-row">${MICON.info}<span>Real launcher/Settings hiding requires Device Owner, Work Profile or Shizuku.</span></div>
    </div>
  </div>`);
  host.appendChild(wrap);

  // sliders
  wrap.querySelectorAll('input[data-s]').forEach(inp => {
    const id = inp.dataset.s;
    const upd = () => {
      const v = Number(inp.value);
      inp.style.setProperty('--fill', ((v - inp.min) / (inp.max - inp.min) * 100) + '%');
      wrap.querySelector(`[data-v="${id}"]`).textContent = v + (id === 'tolerance' ? '%' : '');
    };
    upd();
    inp.addEventListener('input', () => {
      upd();
      const v = Number(inp.value);
      if (id === 'tolerance') st.tolerance = v / 100;
      else st[id] = v;
      window.veilSettings = st;
      persistSettings(st, app);
    });
  });

  // toggles
  wrap.querySelectorAll('.toggle').forEach(t => {
    t.addEventListener('click', async () => {
      const id = t.dataset.t;
      st[id] = !st[id];
      t.classList.toggle('on', st[id]);
      window.veilSettings = st;
      persistSettings(st, app);
      Haptic.tick();
      if (id === 'bioGate' && st.bioGate) {
        const ok = await biometricGate('Confirm biometrics', 'To enable gate on open');
        if (!ok) { st.bioGate = false; t.classList.remove('on'); persistSettings(st, app); toast('Biometrics unavailable', 'warn'); }
      }
    });
  });

  // actions
  wrap.querySelector('[data-act=rerecord]').addEventListener('click', async () => {
    const allowed = await biometricGate('Re-record pattern', 'Verify it\u2019s you first');
    if (!allowed) { toast('Verification failed', 'warn'); return; }
    openPatternRecorder(app);
  });
  wrap.querySelector('[data-act=hapticTest]').addEventListener('click', () => { Haptic.unlock(); toast('That\u2019s the unlock snap', 'ok'); });

  // Hiding group — populated from the honest native mode report
  const hideGroup = wrap.querySelector('#hideGroup');
  getMode().then(m => {
    hideGroup.innerHTML = '';
    const row = (title, sub, btnText) =>
      `<div class="set-row"><div class="sr-main"><div class="sr-title">${title}</div><div class="sr-sub">${sub}</div></div><button class="btn small">${btnText}</button></div>`;
    if (isNative() && m.mode === 'device-owner') {
      hideGroup.innerHTML = row('Device Owner', 'Real launcher / app-list / Settings hiding is active.', 'Details');
      hideGroup.querySelector('button').addEventListener('click', () => showRealHidingHelp(m));
    } else if (isNative() && m.mode === 'profile-owner') {
      hideGroup.innerHTML = row('Work Profile Vault', 'Apps added in the vault profile are truly hidden there. Personal copies stay until uninstalled.', 'Details');
      hideGroup.querySelector('button').addEventListener('click', () => showRealHidingHelp(m));
    } else if (isNative() && m.canProvision) {
      hideGroup.innerHTML = row('Enable true hiding — Work Profile', 'Self-provisioned managed profile. No PC, no root. Apps added inside are genuinely hidden.', 'Set up');
      hideGroup.querySelector('button').addEventListener('click', () => offerWorkProfileProvisioning());
    } else if (isNative() && m.hasManagedProfile) {
      hideGroup.innerHTML = row('Open vault profile', 'A Veil work profile exists. Open that instance to manage truly-hidden apps.', 'Open');
      hideGroup.querySelector('button').addEventListener('click', async () => {
        await openVaultProfile();
        toast('Opening Veil inside the work profile…', 'ok');
      });
    } else {
      hideGroup.innerHTML = row('Vault Shortcut Only', 'No OS-level hiding. Real hiding needs Device Owner (ADB) or a Veil work profile.', 'Steps');
      hideGroup.querySelector('button').addEventListener('click', () => showRealHidingHelp(m));
    }
  });
  wrap.querySelector('[data-act=mode]').addEventListener('click', () => showRealHidingHelp());
  wrap.querySelector('[data-act=wipe]').addEventListener('click', async () => {
    const allowed = await biometricGate('Wipe vault', 'Verify it\u2019s you first');
    if (!allowed) { toast('Verification failed', 'warn'); return; }
    const sure = await confirmDialog({ title: 'Wipe everything?', body: 'Pattern, veiled app list and all sealed items will be erased permanently.', okText: 'Wipe', danger: true });
    if (!sure) return;
    await wipePattern(app);
    await import('./vaultStore.js').then(async (m) => {
      // restore every hidden app best-effort
      for (const a of m.getApps()) await nativeCall('restoreApp', a.pkg);
      await secureSetRaw('vault.apps', []);
      await secureSetRaw('vault.items', []);
    });
    toast('Vault wiped — setup on next launch', 'ok');
    setTimeout(() => app._showOnboarding(), 600);
  });

  const aboutMode = wrap.querySelector('#aboutMode');
  getMode().then(m => {
    aboutMode.textContent = m && m.canHide ? m.label + ' — real hiding on' : 'Vault Shortcut Only (unprivileged)';
  });
}

async function persistSettings(st, app) {
  const { plainSet } = await import('./crypto.js');
  await plainSet('settings', JSON.stringify(st));
  try { nativeCall('settingsSync', JSON.stringify(st)); } catch (e) {}
  const lockScr = $('#screen-lock');
  if (lockScr && lockScr._fluid) lockScr._fluid.setSettings(st);
  document.documentElement.classList.toggle('reduced-motion', !!st.reducedMotion);
}

async function secureSetRaw(key, val) {
  const { secureSet } = await import('./crypto.js');
  await secureSet(key, val);
}
