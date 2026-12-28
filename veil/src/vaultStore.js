// Veil — encrypted vault data layer (apps in veil + notes/links/images)
import { secureGet, secureSet } from './crypto.js';

let apps = null;
let items = null;
let loaded = false;

export async function loadStores() {
  if (loaded) return;
  apps = (await secureGet('vault.apps')) || [];
  items = (await secureGet('vault.items')) || [];
  loaded = true;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---- apps ----
export function getApps() { return apps || []; }
export function getApp(pkg) { return (apps || []).find(a => a.pkg === pkg) || null; }
export async function saveApps() { await secureSet('vault.apps', apps); }

export async function addApp(pkg, name, hiddenMethod = 'unknown') {
  await loadStores();
  if (apps.some(a => a.pkg === pkg)) return false;
  apps.push({ pkg, name, hidden: false, hideMethod: hiddenMethod, addedAt: Date.now() });
  await saveApps();
  return true;
}
export async function updateApp(pkg, patch) {
  await loadStores();
  const a = apps.find(x => x.pkg === pkg);
  if (!a) return false;
  Object.assign(a, patch);
  await saveApps();
  return true;
}
export async function removeApp(pkg) {
  await loadStores();
  const i = apps.findIndex(x => x.pkg === pkg);
  if (i < 0) return null;
  const [removed] = apps.splice(i, 1);
  await saveApps();
  return removed;
}

// ---- items (notes / links / images) ----
export function getItems(type = null) {
  const list = items || [];
  const filtered = type ? list.filter(i => i.type === type) : list;
  return [...filtered].sort((a, b) => (b.pinned - a.pinned) || (b.createdAt - a.createdAt));
}
export async function saveItems() { await secureSet('vault.items', items); }
export async function addItem(item) {
  await loadStores();
  const full = { id: uid(), pinned: false, createdAt: Date.now(), ...item };
  items.push(full);
  await saveItems();
  return full;
}
export async function updateItem(id, patch) {
  await loadStores();
  const it = items.find(x => x.id === id);
  if (!it) return false;
  Object.assign(it, patch);
  await saveItems();
  return true;
}
export async function removeItem(id) {
  await loadStores();
  const i = items.findIndex(x => x.id === id);
  if (i < 0) return null;
  const [removed] = items.splice(i, 1);
  await saveItems();
  return removed;
}
