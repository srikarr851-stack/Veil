// Veil — local crypto (WebCrypto AES-256-GCM) over Capacitor Preferences storage
import { isNative } from './utils.js';

const PREFS_PLUGIN = 'CapacitorPreferences';
const ENC_PREFIX = 'enc:v1:';
let keyPromise = null;

// deterministic strong passphrase unique per install (random, persisted encrypted-at-rest by OS sandbox)
async function getSecretMaterial() {
  const stored = localStorage.getItem('veil.km');
  if (stored) return stored;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const s = btoa(String.fromCharCode(...bytes));
  localStorage.setItem('veil.km', s);
  return s;
}

async function getKey() {
  if (!keyPromise) {
    keyPromise = (async () => {
      const material = await getSecretMaterial();
      // stretch arbitrary material to an exact 256-bit AES key
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('veil-vault-kes:' + material));
      return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
    })();
  }
  return keyPromise;
}

function b64(buf) {
  const a = new Uint8Array(buf); let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) {
  const bin = atob(s); const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a;
}

export async function encryptJSON(obj) {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return ENC_PREFIX + b64(iv) + '.' + b64(ct);
}

export async function decryptJSON(payload) {
  if (!payload || !payload.startsWith(ENC_PREFIX)) return null;
  const [ivB, ctB] = payload.slice(ENC_PREFIX.length).split('.');
  try {
    const key = await getKey();
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivB) }, key, unb64(ctB));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) { return null; }
}

// ---- storage backends: native Preferences plugin, localStorage fallback ----
async function prefsGet(key) {
  if (isNative() && window.Capacitor?.Plugins?.Preferences) {
    try {
      const { value } = await window.Capacitor.Plugins.Preferences.get({ key });
      return value ?? null;
    } catch (e) { /* fall through */ }
  }
  try { return localStorage.getItem('vp:' + key); } catch (e) { return null; }
}
async function prefsSet(key, value) {
  if (isNative() && window.Capacitor?.Plugins?.Preferences) {
    try { await window.Capacitor.Plugins.Preferences.set({ key, value }); return; } catch (e) { /* fall through */ }
  }
  try { localStorage.setItem('vp:' + key, value); } catch (e) { /* ignore */ }
}

const memCache = new Map();

export async function secureSet(key, obj) {
  const enc = await encryptJSON(obj);
  memCache.set(key, obj);
  await prefsSet(key, enc);
}
export async function secureGet(key) {
  if (memCache.has(key)) return memCache.get(key);
  const enc = await prefsGet(key);
  if (!enc) return null;
  const dec = await decryptJSON(enc);
  memCache.set(key, dec);
  return dec;
}
export async function plainGet(key, fallback = null) {
  const v = await prefsGet(key);
  return v == null ? fallback : v;
}
export async function plainSet(key, value) { await prefsSet(key, value); }
export async function plainRemove(key) {
  memCache.delete(key);
  if (isNative() && window.Capacitor?.Plugins?.Preferences) {
    try { await window.Capacitor.Plugins.Preferences.remove({ key }); return; } catch (e) {}
  }
  try { localStorage.removeItem('vp:' + key); } catch (e) {}
}
