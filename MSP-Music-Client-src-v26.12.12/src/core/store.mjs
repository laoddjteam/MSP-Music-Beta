// 统一状态层：收口 localStorage，做版本迁移；旧裸键保留一个版本以便回滚
// 兼容 API：getItem/setItem/removeItem 与 localStorage 同语义，供旧代码零成本接入
//  typed API：get/set/subscribe 使用规范化键名，供插件与宿主新代码使用

const SCHEMA_VERSION = 2;
const PREFIX = 'msp.';

const LEGACY = {
  'hermes-favorites': 'favorites',
  'hermes-recent': 'recent',
  'hermes-music-dirs': 'musicDirs',
  'hermes-fav-online': 'favoritesOnline',
  'hermes-theme': 'theme',
  'msp-bg-image': 'background',
  'msp-bg-dim': 'backgroundDim',
  'msp-close-action': 'closePref',
  'msp-close-pref': 'closePrefLegacy',
  'msp-dock-collapsed': 'dockCollapsed',
  'msp-lg-enabled': 'lyricsGrouped',
  'msp-lg-level': 'lyricsGroupLevel',
  'msp-player-layout': 'playerLayout',
  'msp-shuffle-scope': 'shuffleScope',
  'msp-sidebar-collapsed': 'sidebarCollapsed',
  'msp_bp_cfg': 'bufferProfile',
  'msp-positions': 'positions',
  'msp-play-events': 'playEvents',
  'msp-stream-rec': 'streamRecords',
  'msp-wp-blur': 'wallpaperBlur',
  'msp-wp-veil': 'wallpaperVeil',
  'msp-wp-veil-color': 'wallpaperVeilColor',
  'msp-color-cfg': 'colorConfig',
  'msp-onboarded': 'onboarded',
  'msp-fs-anim-speed': 'fullscreenAnimSpeed',
  // msp_lan_peer_tokens 随局域网互通删除，不迁移
};

const RAW_TO_KEY = new Map(Object.entries(LEGACY));
const KEY_TO_RAW = new Map(Object.entries(LEGACY).map(([raw, key]) => [key, raw]));

const DEFAULTS = { appMode: 'local', serverProfile: null, servers: [] };
const listeners = new Map();
let state = { ...DEFAULTS };
let ready = false;

function ls() {
  try { return window.localStorage; } catch { return null; }
}

function decode(raw) {
  try { return JSON.parse(raw); } catch { return raw; }
}

function encode(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function toStringValue(value) {
  if (value == null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function canonicalOf(rawKey) {
  return RAW_TO_KEY.get(String(rawKey)) || String(rawKey);
}

function loadAll() {
  const storage = ls();
  const out = {};
  if (!storage) return out;
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name || !name.startsWith(PREFIX) || name === `${PREFIX}__v`) continue;
    out[name.slice(PREFIX.length)] = decode(storage.getItem(name));
  }
  return out;
}

function migrate() {
  const storage = ls();
  if (!storage) return;
  const v = Number(storage.getItem(`${PREFIX}__v`) || 0);
  if (v >= SCHEMA_VERSION) return;
  if (v < 1) {
    for (const [raw, key] of Object.entries(LEGACY)) {
      const value = storage.getItem(raw);
      if (value === null) continue;
      if (storage.getItem(PREFIX + key) === null) {
        storage.setItem(PREFIX + key, JSON.stringify(decode(value)));
      }
      // 旧键不删：保留一个版本，回滚时旧版客户端仍能读取
    }
  }
  // v1 → v2：补默认键，不动已有值
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (storage.getItem(PREFIX + key) === null) storage.setItem(PREFIX + key, JSON.stringify(value));
  }
  storage.setItem(`${PREFIX}__v`, String(SCHEMA_VERSION));
}

function emit(key, value) {
  const set = listeners.get(key);
  if (!set) return;
  for (const fn of [...set]) {
    try { fn(value); }
    catch (e) { console.error(`[store] ${key} 订阅者异常:`, e); }
  }
}

export const store = {
  init() {
    if (ready) return state;
    migrate();
    state = { ...DEFAULTS, ...loadAll() };
    ready = true;
    return state;
  },

  get(key) {
    if (!ready) this.init();
    return state[key];
  },

  set(key, value) {
    if (!ready) this.init();
    if (Object.is(state[key], value)) return;
    state[key] = value;
    const storage = ls();
    if (storage) {
      storage.setItem(PREFIX + key, JSON.stringify(value));
      const raw = KEY_TO_RAW.get(key);
      if (raw && storage.getItem(raw) !== null) storage.setItem(raw, toStringValue(value));
    }
    emit(key, value);
  },

  subscribe(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key)?.delete(fn);
  },

  // ── 兼容 localStorage 的旧接口 ──
  getItem(rawKey) {
    if (!ready) this.init();
    const storage = ls();
    if (!storage) return null;
    const raw = String(rawKey);
    const legacy = storage.getItem(raw);
    if (legacy !== null) return legacy;
    const value = state[canonicalOf(raw)];
    return value === undefined ? null : toStringValue(value);
  },

  setItem(rawKey, value) {
    if (!ready) this.init();
    const storage = ls();
    const raw = String(rawKey);
    const text = value == null ? '' : String(value);
    if (storage) storage.setItem(raw, text);
    const key = canonicalOf(raw);
    state[key] = decode(text);
    const namespaced = PREFIX + key;
    if (storage) storage.setItem(namespaced, JSON.stringify(state[key]));
    emit(key, state[key]);
  },

  removeItem(rawKey) {
    if (!ready) this.init();
    const storage = ls();
    const raw = String(rawKey);
    if (storage) {
      storage.removeItem(raw);
      storage.removeItem(PREFIX + canonicalOf(raw));
    }
    delete state[canonicalOf(raw)];
    emit(canonicalOf(raw), undefined);
  },

  get schemaVersion() { return SCHEMA_VERSION; },
  get mappedKeys() { return { ...LEGACY }; },
};

store.init();

if (typeof window !== 'undefined') window.MSPStore = store;
