// Veil — JS ⇄ Kotlin bridge (Capacitor plugin 'VeilNative') + browser mock
import { registerPlugin } from '@capacitor/core';

// IMPORTANT: call isNativePlatform() — the function exists on the web runtime too
const isNative = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
const Veil = isNative ? registerPlugin('VeilNative') : null;

// Browser-preview mock so the UI is fully explorable without a device.
const mock = {
  async haptic() {},
  async setLocked() {},
  async settingsSync() {},
  async getMode() { return { mode: 'none', label: 'Vault Shortcut Only', canHide: false, canProvision: false, hasManagedProfile: false }; },
  async provisionWorkProfile() { return { status: 'not-allowed', message: 'Provisioning is only available on a real device.' }; },
  async openVaultProfile() { return null; },
  async getInstalledApps() {
    const apps = [
      ['com.aurum.bank', 'Aurum Bank'], ['com.signalis.chat', 'Signalis'],
      ['com.ledgerly.finance', 'Ledgerly'], ['com.photosphere.gal', 'Photosphere'],
      ['com.keybox.auth', 'Keybox Authenticator'], ['com.driftmail.mail', 'Driftmail'],
      ['com.helthmed.records', 'MedVault Records'], ['com.pocketnotes.pn', 'PocketNotes'],
      ['com.vaultvpn.sec', 'ObsidianVPN'], ['com.torrentr.client', 'TorrentR'],
    ];
    return { apps: apps.map(([pkg, name]) => ({ pkg, name })) };
  },
  async getIcon() { return { icon: null }; },
  async launchApp() {},
  async openUrl() {},
  async uninstallApp() {},
  async appInfo() {},
  async hideApp() { return { ok: false, method: 'unsupported' }; },
  async restoreApp() { return { ok: false, method: 'unsupported' }; },
  async biometricGate() { return { ok: true, reason: 'mock' }; },
  async shareImage() {},
};

/**
 * The bridge invoker: nativeCall('method', {named params}) → Promise<result|null>.
 * On web it dispatches into the mock so the UI is fully explorable;
 * on device it calls the Kotlin plugin and normalizes failures to null.
 */
export function nativeCall(method, args = {}) {
  if (!isNative) {
    if (typeof mock[method] === 'function') {
      return Promise.resolve(mock[method](args)).then((v) => (v === undefined ? null : v));
    }
    return Promise.resolve(null);
  }
  if (!Veil || typeof Veil[method] !== 'function') return Promise.resolve(null);
  return Veil[method](args)
    .then((v) => (v === undefined ? null : v))
    .catch((e) => {
      console.warn('[VeilNative]', method, e && e.message);
      return null;
    });
}

// ---- named helpers with normalized return shapes ----
export async function getMode() {
  const r = await nativeCall('getMode');
  if (r && typeof r === 'object' && 'canHide' in r) return r;
  try { const p = typeof r === 'string' ? JSON.parse(r) : null; if (p) return p; } catch (e) {}
  return { mode: 'none', label: 'Vault Shortcut Only', canHide: false, canProvision: false, hasManagedProfile: false };
}

export async function provisionWorkProfile() {
  const r = await nativeCall('provisionWorkProfile');
  if (r && typeof r === 'object' && r.status) return r;
  return { status: 'failed', message: 'Provisioning did not start.' };
}

export async function openVaultProfile() {
  await nativeCall('openVaultProfile');
  return true;
}

export async function biometricGate(title, subtitle) {
  const r = await nativeCall('biometricGate', { title, subtitle });
  if (r && typeof r === 'object') return r.ok === true;
  if (r === '1' || r === 1 || r === true) return true;
  return false;
}

export async function hideApp(pkg) {
  const r = await nativeCall('hideApp', { pkg });
  if (r && typeof r === 'object' && 'ok' in r) return r;
  try { const p = typeof r === 'string' ? JSON.parse(r) : null; if (p) return p; } catch (e) {}
  return { ok: false, method: 'unsupported' };
}

export async function getInstalledApps() {
  const r = await nativeCall('getInstalledApps');
  if (r && Array.isArray(r.apps)) return r.apps;
  try {
    const p = typeof r === 'string' ? JSON.parse(r) : null;
    if (p && Array.isArray(p.apps)) return p.apps;
    if (Array.isArray(p)) return p;
  } catch (e) {}
  return [];
}

export async function getIcon(pkg) {
  const r = await nativeCall('getIcon', { pkg });
  if (r && typeof r === 'object' && typeof r.icon === 'string' && r.icon.startsWith('data:image')) return r.icon;
  if (typeof r === 'string' && r.startsWith('data:image')) return r;
  return null;
}

export { isNative };
