(() => {
  // src/core/bus.mjs
  var EVENTS = Object.freeze({
    TRACK_CHANGE: "track:change",
    PLAY_STATE: "play:state",
    SCAN_PROGRESS: "library:scan-progress",
    LYRIC_LINE: "lyric:line",
    THEME_CHANGE: "theme:change",
    VIEW_CHANGE: "view:change"
  });
  var Bus = class {
    constructor() {
      this.listeners = /* @__PURE__ */ new Map();
      this.history = [];
    }
    on(type, fn) {
      if (typeof fn !== "function") return () => {
      };
      if (!this.listeners.has(type)) this.listeners.set(type, /* @__PURE__ */ new Set());
      this.listeners.get(type).add(fn);
      return () => this.off(type, fn);
    }
    once(type, fn) {
      const off = this.on(type, (payload) => {
        off();
        fn(payload);
      });
      return off;
    }
    off(type, fn) {
      const set = this.listeners.get(type);
      if (set) set.delete(fn);
    }
    emit(type, payload) {
      this.history.push({ type, payload, at: Date.now() });
      if (this.history.length > 100) this.history.shift();
      const set = this.listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(payload);
        } catch (e) {
          console.error(`[bus] ${type} \u8BA2\u9605\u8005\u5F02\u5E38:`, e);
        }
      }
    }
    listenerCount(type) {
      return this.listeners.get(type)?.size || 0;
    }
  };
  var bus = new Bus();
  if (typeof window !== "undefined") {
    window.MSPBus = bus;
    window.MSPEvents = EVENTS;
  }

  // src/core/store.mjs
  var SCHEMA_VERSION = 2;
  var PREFIX = "msp.";
  var LEGACY = {
    "hermes-favorites": "favorites",
    "hermes-recent": "recent",
    "hermes-music-dirs": "musicDirs",
    "hermes-fav-online": "favoritesOnline",
    "hermes-theme": "theme",
    "msp-bg-image": "background",
    "msp-bg-dim": "backgroundDim",
    "msp-close-action": "closePref",
    "msp-close-pref": "closePrefLegacy",
    "msp-dock-collapsed": "dockCollapsed",
    "msp-lg-enabled": "lyricsGrouped",
    "msp-lg-level": "lyricsGroupLevel",
    "msp-player-layout": "playerLayout",
    "msp-shuffle-scope": "shuffleScope",
    "msp-sidebar-collapsed": "sidebarCollapsed",
    "msp_bp_cfg": "bufferProfile",
    "msp-positions": "positions",
    "msp-play-events": "playEvents",
    "msp-stream-rec": "streamRecords",
    "msp-wp-blur": "wallpaperBlur",
    "msp-wp-veil": "wallpaperVeil",
    "msp-wp-veil-color": "wallpaperVeilColor",
    "msp-color-cfg": "colorConfig",
    "msp-onboarded": "onboarded",
    "msp-fs-anim-speed": "fullscreenAnimSpeed"
    // msp_lan_peer_tokens 随局域网互通删除，不迁移
  };
  var RAW_TO_KEY = new Map(Object.entries(LEGACY));
  var KEY_TO_RAW = new Map(Object.entries(LEGACY).map(([raw, key]) => [key, raw]));
  var DEFAULTS = { appMode: "local", serverProfile: null, servers: [] };
  var listeners = /* @__PURE__ */ new Map();
  var state = { ...DEFAULTS };
  var ready = false;
  function ls() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }
  function decode(raw) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  function toStringValue(value) {
    if (value == null) return null;
    return typeof value === "string" ? value : JSON.stringify(value);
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
      }
    }
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (storage.getItem(PREFIX + key) === null) storage.setItem(PREFIX + key, JSON.stringify(value));
    }
    storage.setItem(`${PREFIX}__v`, String(SCHEMA_VERSION));
  }
  function emit(key, value) {
    const set = listeners.get(key);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(value);
      } catch (e) {
        console.error(`[store] ${key} \u8BA2\u9605\u8005\u5F02\u5E38:`, e);
      }
    }
  }
  var store = {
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
      if (!listeners.has(key)) listeners.set(key, /* @__PURE__ */ new Set());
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
      return value === void 0 ? null : toStringValue(value);
    },
    setItem(rawKey, value) {
      if (!ready) this.init();
      const storage = ls();
      const raw = String(rawKey);
      const text = value == null ? "" : String(value);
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
      emit(canonicalOf(raw), void 0);
    },
    get schemaVersion() {
      return SCHEMA_VERSION;
    },
    get mappedKeys() {
      return { ...LEGACY };
    }
  };
  store.init();
  if (typeof window !== "undefined") window.MSPStore = store;

  // src/core/player.mjs
  var Player = class {
    constructor() {
      this.impl = null;
    }
    bind(impl) {
      this.impl = impl;
      return this;
    }
    #invoke(name, ...args) {
      const fn = this.impl && this.impl[name];
      if (typeof fn !== "function") return void 0;
      return fn(...args);
    }
    play() {
      return this.#invoke("play");
    }
    pause() {
      return this.#invoke("pause");
    }
    toggle() {
      return this.#invoke("toggle");
    }
    next() {
      return this.#invoke("next");
    }
    prev() {
      return this.#invoke("prev");
    }
    seek(rel) {
      return this.#invoke("seek", rel);
    }
    getState() {
      return this.#invoke("getState") || { playing: false, track: null };
    }
    emitTrack(track) {
      bus.emit(EVENTS.TRACK_CHANGE, track);
    }
    emitState(playing, extra = {}) {
      bus.emit(EVENTS.PLAY_STATE, { playing: !!playing, ...extra });
    }
  };
  var player = new Player();
  if (typeof window !== "undefined") window.MSPPlayer = player;

  // src/core/view-registry.mjs
  var ViewRegistry = class {
    constructor() {
      this.views = /* @__PURE__ */ new Map();
      this.current = null;
    }
    register(id, def) {
      if (!id || typeof id !== "string") throw new Error("[views] \u7F3A\u5C11\u89C6\u56FE id");
      if (this.views.has(id)) throw new Error(`[views] \u89C6\u56FE\u91CD\u590D\u6CE8\u518C: ${id}`);
      this.views.set(id, {
        id,
        el: def.el || null,
        nav: def.nav || null,
        mount: def.mount || null,
        activate: def.activate || null,
        deactivate: def.deactivate || null,
        unmount: def.unmount || null,
        mounted: false
      });
      return () => this.views.delete(id);
    }
    show(id, opts = {}) {
      if (!this.views.has(id)) throw new Error(`[views] \u672A\u6CE8\u518C\u89C6\u56FE: ${id}`);
      const next = this.views.get(id);
      const previous = this.current ? this.views.get(this.current) : null;
      if (previous && previous !== next) {
        try {
          previous.deactivate?.();
        } catch (e) {
          console.error(`[views] ${previous.id} deactivate \u5931\u8D25`, e);
        }
      }
      if (!next.mounted) {
        try {
          next.mount?.();
        } catch (e) {
          console.error(`[views] ${id} mount \u5931\u8D25`, e);
        }
        next.mounted = true;
      }
      for (const view of this.views.values()) {
        if (view.el && view !== next) view.el.style.display = "none";
      }
      if (next.el) next.el.style.display = opts.display || "flex";
      this.current = id;
      try {
        next.activate?.();
      } catch (e) {
        console.error(`[views] ${id} activate \u5931\u8D25`, e);
      }
      bus.emit(EVENTS.VIEW_CHANGE, { id, previous: previous?.id || null, nav: next.nav });
      return next;
    }
    unmount(id) {
      const view = this.views.get(id);
      if (!view || !view.mounted) return;
      try {
        view.unmount?.();
      } catch (e) {
        console.error(`[views] ${id} unmount \u5931\u8D25`, e);
      }
      view.mounted = false;
      if (this.current === id) this.current = null;
    }
    list() {
      return [...this.views.keys()];
    }
    get(id) {
      return this.views.get(id) || null;
    }
  };
  var views = new ViewRegistry();

  // src/core/host.mjs
  var Host = class {
    constructor() {
      this.slots = /* @__PURE__ */ new Map();
      this.commands = /* @__PURE__ */ new Map();
      this.plugins = /* @__PURE__ */ new Map();
      this.locked = false;
    }
    registerView(id, def) {
      if (this.locked) throw new Error("[host] \u5BBF\u4E3B\u5DF2\u542F\u52A8\uFF0C\u7981\u6B62\u518D\u6CE8\u518C\u5185\u7F6E\u89C6\u56FE");
      return views.register(id, def);
    }
    registerSlot(name, element) {
      if (!element) throw new Error(`[host] \u63D2\u69FD ${name} \u7684\u8282\u70B9\u4E0D\u5B58\u5728`);
      if (!element.shadowRoot) element.attachShadow({ mode: "open" });
      this.slots.set(name, element);
      return element.shadowRoot;
    }
    listSlots() {
      return [...this.slots.keys()];
    }
    /** 插件 UI：必须是 sandbox iframe，或挂载到已注册的 Shadow DOM 插槽 */
    mountPluginUi(name, node) {
      const slot = this.slots.get(name);
      if (!slot || !slot.shadowRoot) throw new Error(`[host] \u672A\u6CE8\u518C\u7684\u63D2\u69FD: ${name}`);
      const isFrame = node instanceof HTMLIFrameElement;
      const isShadowHost = node && node.shadowRoot;
      if (!isFrame && !isShadowHost) {
        throw new Error("[host] \u63D2\u4EF6 UI \u5FC5\u987B\u4F7F\u7528 sandbox iframe \u6216 Shadow DOM");
      }
      if (isFrame) node.setAttribute("sandbox", "allow-scripts");
      slot.shadowRoot.appendChild(node);
      return node;
    }
    createSandboxFrame(html) {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("srcdoc", String(html || ""));
      frame.style.cssText = "width:100%;height:100%;border:0;background:transparent";
      return frame;
    }
    registerCommand(name, fn) {
      if (typeof fn !== "function") throw new Error("[host] \u547D\u4EE4\u5FC5\u987B\u662F\u51FD\u6570");
      this.commands.set(name, fn);
      return () => this.commands.delete(name);
    }
    execute(name, ...args) {
      const fn = this.commands.get(name);
      if (!fn) throw new Error(`[host] \u672A\u77E5\u547D\u4EE4: ${name}`);
      return fn(...args);
    }
    registerPlugin(meta) {
      if (!meta || !meta.id) throw new Error("[host] \u63D2\u4EF6\u7F3A\u5C11 id");
      this.plugins.set(meta.id, { ...meta, enabled: true });
      bus.emit("plugin:registered", { id: meta.id });
    }
    lock() {
      this.locked = true;
    }
  };
  var host = new Host();
  if (typeof window !== "undefined") {
    window.MSPHost = Object.freeze({
      registerView: host.registerView.bind(host),
      registerSlot: host.registerSlot.bind(host),
      registerCommand: host.registerCommand.bind(host),
      execute: host.execute.bind(host),
      registerPlugin: host.registerPlugin.bind(host),
      createSandboxFrame: host.createSandboxFrame.bind(host),
      mountPluginUi: host.mountPluginUi.bind(host),
      listSlots: host.listSlots.bind(host),
      bus,
      store
    });
  }

  // src/core/dom-ids.mjs
  var DOM_IDS = Object.freeze({
    viewport: "app",
    sidebarNav: "sidebar-nav",
    playerBar: "player-bar",
    homeView: "home-view",
    playlistView: "playlist-view",
    albumView: "album-view",
    searchView: "search-view",
    settingsView: "settings-view",
    audioView: "audio-view",
    tuneView: "tune-view",
    biliView: "bili-view",
    playerView: "player-view",
    favoritesView: "favorites-view",
    onboarding: "ws-root"
  });
  var $ = (id) => document.getElementById(id);
  function assertDom(ids = Object.values(DOM_IDS)) {
    const missing = ids.filter((id) => !$(id));
    if (missing.length) console.warn("[dom] \u7F3A\u5931\u8282\u70B9:", missing.join(", "));
    return missing;
  }

  // src/lib/time.mjs
  function formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return "0:00";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  }
  function formatDuration(seconds) {
    if (!seconds || isNaN(seconds)) return "--:--";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  // src/lib/lrc.mjs
  var TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\](.*)/;
  function parseLRC(lrcText) {
    if (!lrcText) return [];
    const result = [];
    for (const line of String(lrcText).split("\n")) {
      const match = line.match(TIME_TAG);
      if (!match) continue;
      const minutes = parseInt(match[1], 10);
      const seconds = parseFloat(match[2]);
      const text = match[3].trim();
      if (text) result.push({ time: minutes * 60 + seconds, text });
    }
    return result.sort((a, b) => a.time - b.time);
  }
  function parseLRCMap(lrcText) {
    const map = /* @__PURE__ */ new Map();
    if (!lrcText) return map;
    for (const line of String(lrcText).split("\n")) {
      const match = line.match(TIME_TAG);
      if (match && match[3].trim()) {
        const time = Math.round((parseInt(match[1], 10) * 60 + parseFloat(match[2])) * 100) / 100;
        map.set(time, match[3].trim());
      }
    }
    return map;
  }
  function mergeLyricsTranslation(synced, translation) {
    let lines = parseLRC(synced);
    let shift = 0;
    const offMatch = synced && String(synced).match(/\[offset:\s*([+-]?\d+(?:\.\d+)?)\s*\]/i);
    if (offMatch && lines.length) {
      shift = -parseFloat(offMatch[1]) / 1e3;
      lines.forEach((l) => {
        l.time = Math.max(0, l.time + shift);
      });
    }
    if (!translation) return lines;
    let tmap = parseLRCMap(translation);
    if (shift !== 0 && tmap.size) {
      const shifted = /* @__PURE__ */ new Map();
      tmap.forEach((text, t) => shifted.set(Math.round(Math.max(0, t + shift) * 100) / 100, text));
      tmap = shifted;
    }
    if (tmap.size === 0) return lines;
    const times = [...tmap.keys()];
    return lines.map((l) => {
      let tr = tmap.get(l.time);
      if (tr === void 0) {
        let bestTime = null;
        let bestDiff = 1.01;
        for (const t of times) {
          const diff = Math.abs(t - l.time);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestTime = t;
          }
        }
        if (bestTime !== null && bestDiff <= 1) tr = tmap.get(bestTime);
      }
      return tr ? { ...l, translation: tr } : l;
    });
  }
  function stripLrcTags(lrcText) {
    if (!lrcText) return [];
    return String(lrcText).split("\n").map((l) => l.replace(/\[[^\]]*\]/g, "").trim()).filter((l) => l);
  }

  // src/lib/match.mjs
  function scoreMvResults(list, title) {
    const tl = String(title || "").toLowerCase().slice(0, 4);
    return (list || []).map((v) => {
      const t = String(v.title || "").toLowerCase();
      let score = 0;
      if (/官方|official|mv|超清|4k|1080/.test(t)) score += 10;
      if (/翻唱|cover|live|现场|剪辑|混剪|reaction|鬼畜|搞笑|二创/.test(t)) score -= 15;
      if (tl && t.includes(tl)) score += 5;
      score += Math.min((Number(v.play) || 0) / 1e4, 5);
      return Object.assign({}, v, { _score: score });
    }).sort((a, b) => b._score - a._score);
  }

  // src/renderer/main.js
  (async function injectAppVersion() {
    try {
      const v = window.electronAPI && window.electronAPI.appVersion ? await window.electronAPI.appVersion() : "";
      if (!v) return;
      document.querySelectorAll("[data-app-version]").forEach((el) => {
        el.textContent = "v" + v;
      });
    } catch (e) {
    }
  })();
  (function() {
    try {
      if (store.getItem("msp-player-layout") !== "bottom") {
        document.documentElement.classList.add("pre-dock");
        document.body.classList.add("player-dock");
      }
      var lg = store.getItem("msp-lg-enabled");
      if (lg === null || lg === "1") document.body.classList.add("liquid-glass");
      if (store.getItem("msp-sidebar-collapsed") === "1") document.body.classList.add("sidebar-collapsed");
    } catch (e) {
    }
  })();
  (function() {
    "use strict";
    const $2 = (id) => document.getElementById(id);
    const audio = $2("audio-element");
    const playlistBig = $2("playlist-big");
    const playlistCountBig = $2("playlist-count-big");
    const playBtn = $2("play-btn");
    const playIcon = $2("play-icon");
    const prevBtn = $2("prev-btn");
    const nextBtn = $2("next-btn");
    const shuffleBtn = $2("shuffle-btn");
    const modeBtn = $2("mode-btn");
    const muteBtn = $2("mute-btn");
    const volumeSlider = $2("volume-slider");
    const volumeIcon = $2("volume-icon");
    const progressBarBg = $2("progress-bar-bg");
    const progressBarFill = $2("progress-bar-fill");
    const currentTimeEl = $2("current-time");
    const totalTimeEl = $2("total-time");
    const playerPlaceholder = $2("player-placeholder");
    const playerContent = $2("player-content");
    const coverImage = $2("cover-image");
    const coverPlaceholder = $2("cover-placeholder");
    const songTitle = $2("song-title");
    const songArtist = $2("song-artist");
    const songAlbum = $2("song-album");
    const barCoverImg = $2("bar-cover-img");
    const barSongTitle = $2("bar-song-title");
    const barSongArtist = $2("bar-song-artist");
    const playerBar = $2("player-bar");
    const fsBtn = $2("fs-btn");
    const fsLyrics = $2("fullscreen-lyrics");
    const fsCoverImg = $2("fs-cover-img");
    const fsCoverPlaceholder = $2("fs-cover-placeholder");
    const fsLyricsContainer = $2("fs-lyrics-container");
    const fsNoLyrics = $2("fs-no-lyrics");
    const fsBgImg = $2("fs-bg-img");
    const fsBgVideo = $2("fs-bg-video");
    const fsBgEl = $2("fs-bg");
    const appBgVideo = $2("app-bg-video");
    const fsSongTitle = $2("fs-song-title");
    const fsSongArtist = $2("fs-song-artist");
    const fsPlayBtn = $2("fs-play-btn");
    const fsPlayIcon = $2("fs-play-icon");
    const fsPrevBtn = $2("fs-prev-btn");
    const fsNextBtn = $2("fs-next-btn");
    const fsMvBtn = $2("fs-mv-btn");
    const fsMvVideo = $2("fs-mv-video");
    const fsMvBar = $2("fs-mv-bar");
    const fsMvBarFav = $2("fs-mv-bar-fav");
    const fsMvBarPrev = $2("fs-mv-bar-prev");
    const fsMvBarPlay = $2("fs-mv-bar-play");
    const fsMvBarPlayIcon = $2("fs-mv-bar-play-icon");
    const fsMvBarNext = $2("fs-mv-bar-next");
    const fsMvBarMute = $2("fs-mv-bar-mute");
    const fsMvBarVolumeIcon = $2("fs-mv-bar-volume-icon");
    const fsMvBarVolume = $2("fs-mv-bar-volume");
    const fsMvBarCloseMv = $2("fs-mv-bar-close-mv");
    const fsMvBarPick = $2("fs-mv-bar-pick");
    const fsMvPicker = $2("fs-mv-picker");
    const fsMvPickerScrim = $2("fs-mv-picker-scrim");
    const fsMvPickerList = $2("fs-mv-picker-list");
    const fsMvPickerRetry = $2("fs-mv-picker-retry");
    const fsMvPickerClose = $2("fs-mv-picker-close");
    const fsMvPickerInput = $2("fs-mv-picker-input");
    const fsMvBarCur = $2("fs-mv-bar-cur");
    const fsMvBarTotal = $2("fs-mv-bar-total");
    const fsMvBarProgress = $2("fs-mv-bar-progress");
    const fsMvBarFill = $2("fs-mv-bar-fill");
    const fsProgressBarBg = $2("fs-progress-bar-bg");
    const fsProgressBarFill = $2("fs-progress-bar-fill");
    const fsCurrentTimeEl = $2("fs-current-time");
    const fsTotalTimeEl = $2("fs-total-time");
    const fsMuteBtn = $2("fs-mute-btn");
    const fsVolumeIcon = $2("fs-volume-icon");
    const fsVolumeSlider = $2("fs-volume-slider");
    const loadingOverlay = $2("loading-overlay");
    let playlistData = [];
    let currentIndex = -1;
    let currentOnlineMeta = null;
    let onlineQueue = null;
    let onlinePlaySeq = 0;
    let activeOfficialSource = null;
    let officialTime = 0;
    let officialDuration = 0;
    let officialPoll = null;
    let isPlaying = false;
    let playMode = "list";
    let isMuted = false;
    let lyricsData = [];
    let isFullscreen = false;
    let customBgUrl = "";
    let pendingMetaRequests = 0;
    let metaTotal = 0;
    let metaDone = 0;
    let removeSongInfoListener = null;
    let musicDirs = [];
    let fmDir = null;
    const EQ_FREQS = [31, 62, 125, 250, 500, 1e3, 2e3, 4e3, 8e3, 16e3];
    const BP_DEFAULTS = {
      enabled: false,
      exclusive: true,
      softvol: true,
      eqOn: false,
      gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      preamp: 0,
      // EQ 前置增益 dB（-12..12）
      pan: 0,
      // 声道平衡（-100 左 .. 100 右）
      width: 100,
      // 立体声宽度百分比（0=单声，100=原样，200=最宽）
      reverbOn: false,
      // 混响开关（仅 Web Audio 通路）
      reverb: 25,
      // 混响强度 0..100
      irPath: "",
      // ── 声道工具 ──
      mono: false,
      // 立体声转单声道
      swap: false,
      // 左右声道交换
      invL: false,
      // 左声道反相
      invR: false,
      // 右声道反相
      // ── Crossfeed 交叉馈送（耳机听感）──
      crossfeedOn: false,
      cfStrength: 20,
      // 强度百分比（→ 0.01..1）
      cfRange: 50,
      // 作用范围百分比（→ 0..1）
      // ── 动态控制 ──
      compOn: false,
      compThresh: -18,
      // 压缩阈值 dB
      compRatio: 3,
      // 压缩比
      compAttack: 20,
      // 启动 ms
      compRelease: 250,
      // 释放 ms
      compMakeup: 0,
      // 补偿增益 dB
      limOn: false,
      limCeiling: -1,
      // 限幅上限 dB
      // ── 左右声道延迟校正（ms）──
      delayL: 0,
      delayR: 0,
      // ── 引擎输出：设备 / 重采样 / 抖动 ──
      device: "auto",
      srcRate: "off",
      // off | 44100 | 48000 | 88200 | 96000 | 176400 | 192000
      dither: "off",
      // off | rectangular | triangular | triangular_hp | lipshitz | shibata
      // ── 音量归一化（ReplayGain）──
      rgMode: "off",
      // off | track | album
      rgPreamp: 0,
      // 前置增益 dB（-15..15）
      rgClip: true,
      // 防削波
      // ── 缓冲与性能 ──
      bufferProfile: "balanced",
      // low | balanced | stable
      lowPower: false,
      // 低负载模式：降低缓存、关闭 Gapless 预载
      // ── 硬件系统音量（常规通路）──
      hwVolOn: false
    };
    let bpCfg = loadBpCfg();
    let engineActive = false;
    let engineTime = 0;
    let engineDuration = 0;
    let enginePaused = false;
    let removeEngineEventListener = null;
    let engineProgressRaf = 0;
    let engineOutInfo = null;
    let engineInInfo = null;
    let engineCodec = null;
    function loadBpCfg() {
      try {
        const raw = store.getItem("msp_bp_cfg");
        if (!raw) return { ...BP_DEFAULTS };
        const parsed = JSON.parse(raw);
        return {
          ...BP_DEFAULTS,
          ...parsed,
          gains: Array.isArray(parsed.gains) && parsed.gains.length === 10 ? parsed.gains.map(Number) : [...BP_DEFAULTS.gains],
          preamp: Number.isFinite(+parsed.preamp) ? +parsed.preamp : 0,
          pan: Number.isFinite(+parsed.pan) ? +parsed.pan : 0,
          width: Number.isFinite(+parsed.width) ? +parsed.width : 100,
          reverb: Number.isFinite(+parsed.reverb) ? +parsed.reverb : 25,
          cfStrength: Number.isFinite(+parsed.cfStrength) ? +parsed.cfStrength : 20,
          cfRange: Number.isFinite(+parsed.cfRange) ? +parsed.cfRange : 50,
          compThresh: Number.isFinite(+parsed.compThresh) ? +parsed.compThresh : -18,
          compRatio: Number.isFinite(+parsed.compRatio) ? +parsed.compRatio : 3,
          compAttack: Number.isFinite(+parsed.compAttack) ? +parsed.compAttack : 20,
          compRelease: Number.isFinite(+parsed.compRelease) ? +parsed.compRelease : 250,
          compMakeup: Number.isFinite(+parsed.compMakeup) ? +parsed.compMakeup : 0,
          limCeiling: Number.isFinite(+parsed.limCeiling) ? +parsed.limCeiling : -1,
          delayL: Number.isFinite(+parsed.delayL) ? +parsed.delayL : 0,
          delayR: Number.isFinite(+parsed.delayR) ? +parsed.delayR : 0,
          rgPreamp: Number.isFinite(+parsed.rgPreamp) ? +parsed.rgPreamp : 0
        };
      } catch {
        return { ...BP_DEFAULTS };
      }
    }
    function saveBpCfg() {
      try {
        store.setItem("msp_bp_cfg", JSON.stringify(bpCfg));
      } catch {
      }
    }
    let webEqCtx = null;
    let webEqSrc = null;
    let webEqFilters = [];
    let webPreamp = null;
    let webWidthPos = null;
    let webWidthNeg = null;
    let webPanner = null;
    let webDry = null;
    let webWet = null;
    let webConv = null;
    let webIrReady = false;
    let webEqOk = false;
    let webCfLP_L = null, webCfLP_R = null;
    let webCfMixL = null, webCfMixR = null;
    let webMLL = null, webMLR = null, webMRL = null, webMRR = null;
    let webDlyL = null, webDlyR = null;
    let webBus = null, webComp = null, webMakeup = null, webLim = null;
    let webMeterL = null, webMeterR = null;
    const dbToLin = (db) => Math.pow(10, (Number(db) || 0) / 20);
    function makeReverbIR(ctx, seconds, decay) {
      const rate = ctx.sampleRate;
      const len = Math.max(1, Math.floor(rate * seconds));
      const off = new OfflineAudioContext(2, len, rate);
      const buf = off.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        }
      }
      const src = off.createBufferSource();
      src.buffer = buf;
      src.connect(off.destination);
      src.start();
      return off.startRendering();
    }
    function ensureWebEq() {
      if (webEqOk) {
        if (webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
        });
        return true;
      }
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return false;
        webEqCtx = new Ctx();
        webEqSrc = webEqCtx.createMediaElementSource(audio);
        let node = webEqSrc;
        webEqFilters = EQ_FREQS.map((f) => {
          const flt = webEqCtx.createBiquadFilter();
          flt.type = "peaking";
          flt.frequency.value = f;
          flt.Q.value = 1;
          flt.gain.value = 0;
          node.connect(flt);
          node = flt;
          return flt;
        });
        webPreamp = webEqCtx.createGain();
        webPreamp.gain.value = 1;
        node.connect(webPreamp);
        node = webPreamp;
        const split = webEqCtx.createChannelSplitter(2);
        const merge = webEqCtx.createChannelMerger(2);
        node.connect(split);
        const midL = webEqCtx.createGain();
        midL.gain.value = 0.5;
        const midR = webEqCtx.createGain();
        midR.gain.value = 0.5;
        const sideL = webEqCtx.createGain();
        sideL.gain.value = 0.5;
        const sideR = webEqCtx.createGain();
        sideR.gain.value = -0.5;
        split.connect(midL, 0);
        split.connect(midR, 1);
        split.connect(sideL, 0);
        split.connect(sideR, 1);
        webWidthPos = webEqCtx.createGain();
        webWidthPos.gain.value = 1;
        webWidthNeg = webEqCtx.createGain();
        webWidthNeg.gain.value = -1;
        sideL.connect(webWidthPos);
        sideR.connect(webWidthPos);
        sideL.connect(webWidthNeg);
        sideR.connect(webWidthNeg);
        midL.connect(merge, 0, 0);
        midR.connect(merge, 0, 0);
        webWidthPos.connect(merge, 0, 0);
        midL.connect(merge, 0, 1);
        midR.connect(merge, 0, 1);
        webWidthNeg.connect(merge, 0, 1);
        const cfSplit = webEqCtx.createChannelSplitter(2);
        merge.connect(cfSplit);
        webCfLP_L = webEqCtx.createBiquadFilter();
        webCfLP_L.type = "lowpass";
        webCfLP_L.frequency.value = 700;
        webCfLP_R = webEqCtx.createBiquadFilter();
        webCfLP_R.type = "lowpass";
        webCfLP_R.frequency.value = 700;
        webCfMixL = webEqCtx.createGain();
        webCfMixL.gain.value = 0;
        webCfMixR = webEqCtx.createGain();
        webCfMixR.gain.value = 0;
        cfSplit.connect(webCfLP_R, 1);
        webCfLP_R.connect(webCfMixL);
        cfSplit.connect(webCfLP_L, 0);
        webCfLP_L.connect(webCfMixR);
        webMLL = webEqCtx.createGain();
        webMLR = webEqCtx.createGain();
        webMRL = webEqCtx.createGain();
        webMRR = webEqCtx.createGain();
        const sumL = webEqCtx.createGain();
        const sumR = webEqCtx.createGain();
        cfSplit.connect(webMLL, 0);
        cfSplit.connect(webMRL, 0);
        cfSplit.connect(webMLR, 1);
        cfSplit.connect(webMRR, 1);
        webCfMixL.connect(sumL);
        webCfMixR.connect(sumR);
        webMLL.connect(sumL);
        webMLR.connect(sumL);
        webMRL.connect(sumR);
        webMRR.connect(sumR);
        webDlyL = webEqCtx.createDelay(0.25);
        webDlyR = webEqCtx.createDelay(0.25);
        const dlyMerge = webEqCtx.createChannelMerger(2);
        sumL.connect(webDlyL);
        sumR.connect(webDlyR);
        webDlyL.connect(dlyMerge, 0, 0);
        webDlyR.connect(dlyMerge, 0, 1);
        webPanner = webEqCtx.createStereoPanner ? webEqCtx.createStereoPanner() : null;
        if (webPanner) {
          dlyMerge.connect(webPanner);
          node = webPanner;
        } else {
          node = dlyMerge;
        }
        webDry = webEqCtx.createGain();
        webWet = webEqCtx.createGain();
        webConv = webEqCtx.createConvolver();
        node.connect(webDry);
        node.connect(webConv);
        webConv.connect(webWet);
        webBus = webEqCtx.createGain();
        webDry.connect(webBus);
        webWet.connect(webBus);
        webWet.gain.value = 0;
        webComp = webEqCtx.createDynamicsCompressor ? webEqCtx.createDynamicsCompressor() : null;
        webMakeup = webEqCtx.createGain();
        webLim = webEqCtx.createDynamicsCompressor ? webEqCtx.createDynamicsCompressor() : null;
        let tail = webBus;
        if (webComp) {
          webBus.connect(webComp);
          tail = webComp;
        }
        tail.connect(webMakeup);
        tail = webMakeup;
        if (webLim) {
          webMakeup.connect(webLim);
          tail = webLim;
        }
        const spSplit = webEqCtx.createChannelSplitter(2);
        const spMerge = webEqCtx.createChannelMerger(2);
        tail.connect(spSplit);
        webMeterL = webEqCtx.createAnalyser();
        webMeterL.fftSize = 2048;
        webMeterL.smoothingTimeConstant = 0.8;
        webMeterR = webEqCtx.createAnalyser();
        webMeterR.fftSize = 2048;
        webMeterR.smoothingTimeConstant = 0.8;
        spSplit.connect(webMeterL, 0);
        spSplit.connect(webMeterR, 1);
        webMeterL.connect(spMerge, 0, 0);
        webMeterR.connect(spMerge, 0, 1);
        spMerge.connect(webEqCtx.destination);
        makeReverbIR(webEqCtx, 2.2, 2.6).then((ir) => {
          if (!webConv) return;
          webConv.buffer = ir;
          webIrReady = true;
          applyWebEqLive();
        }).catch((err) => console.warn("[web-eq] \u6DF7\u54CD IR \u751F\u6210\u5931\u8D25:", err));
        webEqOk = true;
        if (webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
        });
        return true;
      } catch (err) {
        console.warn("[web-eq] \u521D\u59CB\u5316\u5931\u8D25:", err);
        webEqOk = false;
        return false;
      }
    }
    function applyWebEqLive() {
      if (!webEqOk) return;
      if (webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
      });
      const eqOn = bpCfg.eqOn;
      webEqFilters.forEach((flt, i) => {
        flt.gain.value = eqOn ? Number(bpCfg.gains[i]) || 0 : 0;
      });
      webPreamp.gain.value = dbToLin(eqOn ? bpCfg.preamp : 0);
      const w = Math.max(0, Math.min(2, (Number(bpCfg.width) || 100) / 100));
      webWidthPos.gain.value = w;
      webWidthNeg.gain.value = -w;
      let a = (1 + w) / 2, b = (1 - w) / 2;
      if (bpCfg.mono) a = b = 0.5;
      let cLL = a, cLR = b, cRL = b, cRR = a;
      if (bpCfg.swap) {
        const t1 = cLL, t2 = cLR;
        cLL = cRL;
        cLR = cRR;
        cRL = t1;
        cRR = t2;
      }
      const pan = Math.max(-1, Math.min(1, (Number(bpCfg.pan) || 0) / 100));
      const gl = pan >= 0 ? 1 - pan : 1;
      const gr = pan <= 0 ? 1 + pan : 1;
      cLL *= gl;
      cLR *= gl;
      cRL *= gr;
      cRR *= gr;
      if (bpCfg.invL) {
        cLL = -cLL;
        cLR = -cLR;
      }
      if (bpCfg.invR) {
        cRL = -cRL;
        cRR = -cRR;
      }
      webMLL.gain.value = cLL;
      webMLR.gain.value = cLR;
      webMRL.gain.value = cRL;
      webMRR.gain.value = cRR;
      if (webPanner) webPanner.pan.value = 0;
      if (bpCfg.crossfeedOn) {
        const s = Math.max(0, Math.min(1, (Number(bpCfg.cfStrength) || 0) / 100));
        const r = Math.max(0, Math.min(1, (Number(bpCfg.cfRange) || 50) / 100));
        const g = 0.2 + s * 0.5;
        const cutoff = 2e3 - r * 1700;
        webCfLP_L.frequency.value = cutoff;
        webCfLP_R.frequency.value = cutoff;
        webCfMixL.gain.value = g;
        webCfMixR.gain.value = g;
      } else {
        webCfMixL.gain.value = 0;
        webCfMixR.gain.value = 0;
      }
      if (webDlyL) webDlyL.delayTime.value = Math.max(0, Math.min(200, Number(bpCfg.delayL) || 0)) / 1e3;
      if (webDlyR) webDlyR.delayTime.value = Math.max(0, Math.min(200, Number(bpCfg.delayR) || 0)) / 1e3;
      const v = bpCfg.reverbOn ? Math.max(0, Math.min(1, (Number(bpCfg.reverb) || 0) / 100)) : 0;
      webWet.gain.value = webIrReady ? Math.sin(v * Math.PI / 2) : 0;
      webDry.gain.value = Math.cos(v * Math.PI / 2);
      if (webComp) {
        const on = !!bpCfg.compOn;
        webComp.threshold.value = on ? Math.max(-60, Math.min(0, Number(bpCfg.compThresh) || -18)) : 0;
        webComp.knee.value = 3;
        webComp.ratio.value = on ? Math.max(1, Math.min(20, Number(bpCfg.compRatio) || 3)) : 1;
        webComp.attack.value = on ? Math.max(0, Math.min(1, (Number(bpCfg.compAttack) || 20) / 1e3)) : 3e-3;
        webComp.release.value = on ? Math.max(0, Math.min(1, (Number(bpCfg.compRelease) || 250) / 1e3)) : 0.25;
      }
      if (webMakeup) webMakeup.gain.value = dbToLin(bpCfg.compOn ? bpCfg.compMakeup : 0);
      if (webLim) {
        if (bpCfg.limOn) {
          webLim.threshold.value = Math.max(-30, Math.min(0, Number(bpCfg.limCeiling) || -1));
          webLim.knee.value = 0;
          webLim.ratio.value = 20;
          webLim.attack.value = 2e-3;
          webLim.release.value = 0.05;
        } else {
          webLim.threshold.value = 0;
          webLim.knee.value = 0;
          webLim.ratio.value = 1;
          webLim.attack.value = 2e-3;
          webLim.release.value = 0.05;
        }
      }
    }
    function webDspWanted() {
      return !!(bpCfg.eqOn || bpCfg.pan !== 0 || bpCfg.width !== 100 || bpCfg.reverbOn || bpCfg.mono || bpCfg.swap || bpCfg.invL || bpCfg.invR || bpCfg.crossfeedOn || bpCfg.compOn || bpCfg.limOn || Number(bpCfg.delayL) > 0 || Number(bpCfg.delayR) > 0);
    }
    function prepareHtml5Playback() {
      if (webDspWanted()) ensureWebEq();
      applyWebEqLive();
    }
    function toAudioStream(directUrl) {
      return "audiostream://play?url=" + encodeURIComponent(directUrl);
    }
    function activeDspEffects() {
      const fx = [];
      if (bpCfg.eqOn) fx.push("10 \u6BB5 EQ");
      if (bpCfg.pan !== 0) fx.push("\u58F0\u9053\u5E73\u8861");
      if (bpCfg.width !== 100) fx.push("\u7ACB\u4F53\u58F0\u5BBD\u5EA6");
      if (bpCfg.mono) fx.push("\u5355\u58F0\u9053");
      if (bpCfg.swap) fx.push("\u5DE6\u53F3\u4EA4\u6362");
      if (bpCfg.invL || bpCfg.invR) fx.push("\u76F8\u4F4D\u53CD\u8F6C");
      if (bpCfg.crossfeedOn) fx.push("Crossfeed");
      if (bpCfg.compOn) fx.push("\u538B\u7F29\u5668");
      if (bpCfg.limOn) fx.push("\u9650\u5E45\u5668");
      if (Number(bpCfg.delayL) > 0 || Number(bpCfg.delayR) > 0) fx.push("\u5EF6\u8FDF\u6821\u6B63");
      if (bpCfg.reverbOn) fx.push("\u6DF7\u54CD");
      if (bpCfg.irPath) fx.push("FIR \u5377\u79EF");
      if (bpCfg.srcRate && bpCfg.srcRate !== "off") fx.push("\u5F3A\u5236 SRC");
      if (bpCfg.dither && bpCfg.dither !== "off") fx.push("\u6296\u52A8");
      if (bpCfg.rgMode && bpCfg.rgMode !== "off") fx.push("\u54CD\u5EA6\u5F52\u4E00\u5316");
      return fx;
    }
    function updateEqPathHint() {
      const el = $2("bp-eq-path-hint");
      if (!el) return;
      const fx = activeDspEffects();
      if (!fx.length) {
        el.textContent = "\u6240\u6709\u8C03\u97F3\u6548\u679C\u5747\u5DF2\u5173\u95ED\uFF0C\u58F0\u97F3\u76F4\u901A";
        el.style.color = "var(--text-muted)";
        return;
      }
      const tag = "\u5F53\u524D\u6548\u679C\uFF1A" + fx.join(" \xB7 ");
      if (engineActive) {
        el.textContent = tag + " \uFF5C \u4F5C\u7528\u4E8E Bit-perfect \u5F15\u64CE\uFF08mpv \u72EC\u5360\u8F93\u51FA\uFF09" + (bpCfg.reverbOn ? "\uFF1B\u6DF7\u54CD\u4EC5\u5E38\u89C4\u901A\u8DEF\u751F\u6548" : "");
        el.style.color = "#16a34a";
      } else if (webEqOk) {
        el.textContent = tag + " \uFF5C \u4F5C\u7528\u4E8E\u5E38\u89C4\u64AD\u653E\u901A\u8DEF\uFF08\u5728\u7EBF\u6B4C\u66F2 / \u975E\u5F15\u64CE\u672C\u5730\uFF09";
        el.style.color = "#2563eb";
      } else {
        el.textContent = tag + " \uFF5C \u5DF2\u5F00\u542F\uFF0C\u64AD\u653E\u6B4C\u66F2\u540E\u5373\u65F6\u751F\u6548";
        el.style.color = "var(--text-muted)";
      }
    }
    function engineDspPayload() {
      return {
        eqOn: bpCfg.eqOn,
        gains: bpCfg.gains,
        preamp: bpCfg.preamp,
        pan: bpCfg.pan,
        width: bpCfg.width,
        mono: bpCfg.mono,
        swap: bpCfg.swap,
        invL: bpCfg.invL,
        invR: bpCfg.invR,
        crossfeedOn: bpCfg.crossfeedOn,
        cfStrength: bpCfg.cfStrength,
        cfRange: bpCfg.cfRange,
        compOn: bpCfg.compOn,
        compThresh: bpCfg.compThresh,
        compRatio: bpCfg.compRatio,
        compAttack: bpCfg.compAttack,
        compRelease: bpCfg.compRelease,
        compMakeup: bpCfg.compMakeup,
        limOn: bpCfg.limOn,
        limCeiling: bpCfg.limCeiling,
        delayL: bpCfg.delayL,
        delayR: bpCfg.delayR,
        srcRate: bpCfg.srcRate,
        dither: bpCfg.dither,
        reverbOn: false,
        // 混响仅 Web Audio 通路
        irPath: bpCfg.irPath
      };
    }
    function playTime() {
      if (activeOfficialSource) return officialTime;
      const cue = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const off = cue && cue.cue ? cueStartOf(cue) : 0;
      if (engineActive) return Math.max(0, engineTime - off);
      if (audio.currentTime) {
        return cue && cue.cue ? Math.max(0, audio.currentTime - off) : audio.currentTime;
      }
      return 0;
    }
    function playDuration() {
      if (activeOfficialSource) return officialDuration;
      const cue = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const total = engineActive ? engineDuration || 0 : audio.duration || 0;
      if (cue && cue.cue) {
        const off = cueStartOf(cue);
        const en = cueEndOf(cue);
        return en != null ? Math.max(0, en - off) : Math.max(0, total - off);
      }
      return total;
    }
    function songKey(it) {
      return it ? it.cueId || it.path : "";
    }
    function cueStartOf(it) {
      return it && it.cue && Number.isFinite(it.cueStart) ? it.cueStart : 0;
    }
    function cueEndOf(it) {
      return it && it.cue && Number.isFinite(it.cueEnd) ? it.cueEnd : null;
    }
    const POS_KEY = "msp-positions";
    let resumePositions = {};
    try {
      resumePositions = JSON.parse(store.getItem(POS_KEY) || "{}") || {};
    } catch {
      resumePositions = {};
    }
    let lastPosSaveTs = 0;
    function persistPositions() {
      try {
        store.setItem(POS_KEY, JSON.stringify(resumePositions));
      } catch {
      }
    }
    function saveCurrentPosition(rel, dur) {
      if (currentIndex < 0) return;
      const k = songKey(playlistData[currentIndex]);
      if (!k || !Number.isFinite(rel)) return;
      const d = dur || playDuration();
      if (rel < 8 || d && rel > d - 8) {
        if (resumePositions[k]) {
          delete resumePositions[k];
        }
        return;
      }
      resumePositions[k] = { t: Math.round(rel * 10) / 10, d: d || 0 };
    }
    function getSavedPosition(key, dur) {
      const p = resumePositions[key];
      if (!p || !Number.isFinite(p.t)) return null;
      const d = dur || p.d || 0;
      if (p.t < 8 || d && p.t > d - 8) return null;
      return p.t;
    }
    function playbackTick() {
      tickPlayEvent();
      const now = Date.now();
      if (now - lastPosSaveTs > 5e3) {
        lastPosSaveTs = now;
        saveCurrentPosition(playTime(), playDuration());
      }
      syncMediaSessionPosition();
      if (abA != null && abB != null) {
        const t = playTime();
        if (t >= abB) seekRelative(abA);
      }
      if (!engineActive && currentIndex >= 0) {
        const it = playlistData[currentIndex];
        if (it && it.cue) {
          const en = cueEndOf(it);
          if (en != null && audio.currentTime >= en) {
            if (playMode === "single") seekRelative(0);
            else playNext();
          }
        }
      }
    }
    let enginePreloaded = null;
    let shuffleScope = "all";
    try {
      shuffleScope = store.getItem("msp-shuffle-scope") || "all";
    } catch {
      shuffleScope = "all";
    }
    function shufflePool() {
      if (currentIndex < 0 || shuffleScope === "all") return playlistData.map((_, i) => i);
      const cur = playlistData[currentIndex];
      if (!cur) return playlistData.map((_, i) => i);
      const same = (x) => {
        const a = cur.meta, b = x.meta;
        if (shuffleScope === "album") {
          const ka2 = a ? a.album || "" : cur.cue ? cur.cueAlbum : "";
          const kb2 = b ? b.album || "" : x.cue ? x.cueAlbum : "";
          return ka2 && kb2 && ka2 === kb2;
        }
        const ka = a ? a.artist || "" : cur.cue ? cur.cueArtist : "";
        const kb = b ? b.artist || "" : x.cue ? x.cueArtist : "";
        return ka && kb && ka === kb;
      };
      const pool = playlistData.map((it, i) => same(it) ? i : -1).filter((i) => i >= 0);
      return pool.length >= 2 ? pool : playlistData.map((_, i) => i);
    }
    function peekNextIndex() {
      if (playlistData.length === 0) return -1;
      if (playMode === "shuffle") {
        const pool = shufflePool();
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick === currentIndex && pool.length > 1) {
          pick = pool[(pool.indexOf(currentIndex) + 1) % pool.length];
        }
        return pick;
      }
      return (currentIndex + 1) % playlistData.length;
    }
    function peekPrevIndex() {
      if (playlistData.length === 0) return -1;
      if (playMode === "shuffle") {
        const pool = shufflePool();
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick === currentIndex && pool.length > 1) {
          pick = pool[(pool.indexOf(currentIndex) - 1 + pool.length) % pool.length];
        }
        return pick;
      }
      return (currentIndex - 1 + playlistData.length) % playlistData.length;
    }
    let abA = null, abB = null;
    function resetAb() {
      abA = null;
      abB = null;
      updateAbUI();
    }
    function cycleAbPoint() {
      const t = playTime();
      if (abA == null) {
        abA = t;
        abB = null;
      } else if (abB == null) {
        if (t <= abA + 1) {
          resetAb();
          return;
        }
        abB = t;
      } else resetAb();
      updateAbUI();
    }
    function updateAbUI() {
      const label = abA == null ? "AB \u590D\u8BFB" : abB == null ? `A ${formatTime(abA)} \xB7 \u70B9\u6309\u8BBE B` : `\u21BA ${formatTime(abA)}\u2013${formatTime(abB)}`;
      const on = abA != null;
      [$2("ab-btn"), $2("fs-ab-btn")].forEach((btn) => {
        if (!btn) return;
        btn.classList.toggle("active", on);
        btn.title = label;
        const cap = btn.querySelector(".ab-cap");
        if (cap) cap.textContent = label;
      });
    }
    async function stopEngine() {
      if (!engineActive) return;
      saveCurrentPosition(playTime(), playDuration());
      persistPositions();
      enginePreloaded = null;
      engineActive = false;
      engineTime = 0;
      engineDuration = 0;
      updateEqPathHint();
      if (spOpen) renderSignalPanel();
      try {
        await electronAPI.engineStop();
      } catch {
      }
    }
    async function preloadNextIntoEngine() {
      enginePreloaded = null;
      if (bpCfg.lowPower) return;
      if (!engineActive || playMode === "single") return;
      const ni = peekNextIndex();
      if (ni < 0 || ni === currentIndex) return;
      const nx = playlistData[ni];
      if (!nx || !nx.path) return;
      try {
        const ok = await electronAPI.engineAppend({
          path: nx.path,
          start: nx.cue ? cueStartOf(nx) : void 0,
          end: nx.cue ? cueEndOf(nx) ?? void 0 : void 0
        });
        if (ok && ok.ok) enginePreloaded = { idx: ni };
      } catch {
      }
    }
    async function startEnginePlayback(item, opts = {}) {
      try {
        const st = await electronAPI.engineStatus();
        if (!st || !st.available) return false;
        audio.pause();
        enginePreloaded = null;
        const res = await electronAPI.enginePlay({
          path: item.path,
          exclusive: bpCfg.exclusive,
          softvol: bpCfg.softvol,
          device: bpCfg.device,
          start: item.cue ? cueStartOf(item) : void 0,
          end: item.cue ? cueEndOf(item) ?? void 0 : void 0
        });
        if (!res || !res.ok) {
          console.warn("[engine] \u64AD\u653E\u5931\u8D25:", res && res.error);
          return false;
        }
        engineActive = true;
        engineTime = item.cue ? cueStartOf(item) : 0;
        engineDuration = 0;
        enginePaused = false;
        isPlaying = true;
        updatePlayBtn();
        if (isMuted && electronAPI.engineMute) electronAPI.engineMute(true).catch(() => {
        });
        else if (bpCfg.softvol) electronAPI.engineVolume(parseFloat(volumeSlider.value) * 100).catch(() => {
        });
        if (Number.isFinite(opts.resumeRel) && opts.resumeRel > 0) {
          try {
            await electronAPI.engineSeek(cueStartOf(item) + opts.resumeRel);
          } catch {
          }
        }
        electronAPI.engineSetDsp(engineDspPayload()).then((res2) => {
          if (res2 && res2.ok === false) console.warn("[engine] DSP \u5E94\u7528\u5931\u8D25:", res2.error);
        }).catch((err) => console.warn("[engine] DSP \u8C03\u7528\u5F02\u5E38:", err));
        electronAPI.engineSetReplayGain({
          mode: bpCfg.rgMode || "off",
          preamp: bpCfg.rgPreamp || 0,
          clip: bpCfg.rgClip !== false
        }).catch((err) => console.warn("[engine] ReplayGain \u5E94\u7528\u5F02\u5E38:", err));
        updateEqPathHint();
        preloadNextIntoEngine();
        return true;
      } catch (err) {
        console.warn("[engine] \u5F02\u5E38:", err);
        return false;
      }
    }
    function setupEngineEvents() {
      if (removeEngineEventListener) removeEngineEventListener();
      removeEngineEventListener = electronAPI.onEngineEvent((data) => {
        if (!data || !data.type) return;
        switch (data.type) {
          case "progress": {
            engineTime = data.time || 0;
            engineDuration = data.duration || 0;
            enginePaused = !!data.paused;
            if (engineActive) {
              isPlaying = !enginePaused;
              if (!engineProgressRaf) {
                engineProgressRaf = requestAnimationFrame(() => {
                  engineProgressRaf = 0;
                  updatePlayBtn();
                  updateProgress();
                  updateLyricsHighlight();
                });
              }
              if (!enginePaused) playbackTick();
            }
            break;
          }
          case "track-change": {
            if (!engineActive || !enginePreloaded) break;
            const idx = enginePreloaded.idx;
            enginePreloaded = null;
            advanceLocalTrack(idx);
            break;
          }
          case "params": {
            engineOutInfo = data.outParams || null;
            engineInInfo = data.audioParams || null;
            engineCodec = data.codec || null;
            renderEngineOutputInfo();
            if (spOpen) renderSignalPanel();
            break;
          }
          case "ended": {
            if (!engineActive) break;
            enginePreloaded = null;
            engineActive = false;
            engineTime = 0;
            engineDuration = 0;
            if (spOpen) renderSignalPanel();
            if (playMode === "single" && currentIndex >= 0) {
              playSong(currentIndex);
            } else {
              playNext();
            }
            break;
          }
          case "file-error": {
            if (!engineActive) break;
            engineActive = false;
            alert("\u89E3\u7801\u5931\u8D25\uFF1A" + (data.message || "\u672A\u77E5\u9519\u8BEF"));
            break;
          }
          case "engine-exit": {
            if (engineActive) {
              engineActive = false;
              engineTime = 0;
              engineDuration = 0;
              isPlaying = false;
              updatePlayBtn();
              updateEqPathHint();
              if (spOpen) renderSignalPanel();
            }
            break;
          }
        }
      });
    }
    try {
      const savedDirs = JSON.parse(store.getItem("hermes-music-dirs") || "[]");
      if (Array.isArray(savedDirs)) musicDirs = savedDirs.filter((d) => typeof d === "string");
    } catch (err) {
      musicDirs = [];
    }
    function saveMusicDirs() {
      try {
        store.setItem("hermes-music-dirs", JSON.stringify(musicDirs));
      } catch (err) {
      }
    }
    let currentFilter = null;
    let allowBulkScrape = true;
    const scrapeIndicator = $2("scrape-indicator");
    const scrapeRingFg = $2("scrape-ring-fg");
    const scrapePopover = $2("scrape-popover");
    const scrapePopFill = $2("scrape-pop-fill");
    const scrapePopText = $2("scrape-pop-text");
    const scrapePopStatus = $2("scrape-pop-status");
    const scrapePopCount = $2("scrape-pop-count");
    const RING_C = 2 * Math.PI * 12.5;
    scrapeRingFg.style.strokeDasharray = RING_C;
    scrapeRingFg.style.strokeDashoffset = RING_C;
    let metaProgressHideTimer = null;
    function updateMetaProgress() {
      if (metaTotal === 0) {
        scrapeIndicator.classList.remove("show", "done");
        scrapePopover.classList.remove("show", "done");
        scrapeRingFg.style.strokeDashoffset = RING_C;
        return;
      }
      const frac = Math.min(1, metaDone / metaTotal);
      const pct = Math.round(frac * 100);
      scrapeRingFg.style.strokeDashoffset = RING_C * (1 - frac);
      scrapePopFill.style.width = `${pct}%`;
      scrapePopCount.textContent = `${metaDone}/${metaTotal} \xB7 ${pct}%`;
      scrapeIndicator.classList.add("show");
      if (metaDone >= metaTotal) {
        scrapeIndicator.classList.add("done");
        scrapePopover.classList.add("done");
        scrapePopStatus.textContent = "\u5DF2\u5B8C\u6210";
        scrapePopText.textContent = "\u5C01\u9762\u4E0E\u6B4C\u8BCD\u5DF2\u8865\u5168";
        scrapeRingFg.style.strokeDashoffset = 0;
        clearTimeout(metaProgressHideTimer);
        metaProgressHideTimer = setTimeout(() => {
          metaTotal = 0;
          metaDone = 0;
          scrapeIndicator.classList.remove("show", "done");
          scrapePopover.classList.remove("show", "done");
        }, 1800);
      } else {
        scrapeIndicator.classList.remove("done");
        scrapePopover.classList.remove("done");
        scrapePopStatus.textContent = "\u8FDB\u884C\u4E2D";
        scrapePopText.textContent = "\u6B63\u5728\u8865\u5168\u5C01\u9762\u4E0E\u6B4C\u8BCD\u2026";
      }
    }
    scrapeIndicator.addEventListener("click", (e) => {
      e.stopPropagation();
      scrapePopover.classList.toggle("show");
    });
    $2("scrape-pop-close").addEventListener("click", () => scrapePopover.classList.remove("show"));
    document.addEventListener("click", (e) => {
      if (!scrapePopover.contains(e.target) && !scrapeIndicator.contains(e.target)) {
        scrapePopover.classList.remove("show");
      }
    });
    function showLoading(show) {
      loadingOverlay.classList.toggle("show", show);
    }
    function shuffleArray(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }
    function setCover(url) {
      if (url) {
        coverImage.src = url;
        coverImage.classList.add("show");
        coverPlaceholder.classList.add("hide");
        barCoverImg.src = url;
        fsCoverImg.src = url;
        fsCoverImg.style.display = "block";
        fsCoverPlaceholder.style.display = "none";
        if (!customBgUrl) {
          fsBgImg.style.display = "block";
          fsBgImg.src = url;
        }
      } else {
        coverImage.classList.remove("show");
        coverPlaceholder.classList.remove("hide");
        barCoverImg.removeAttribute("src");
        fsCoverImg.style.display = "none";
        fsCoverPlaceholder.style.display = "flex";
        if (!customBgUrl) {
          fsBgImg.style.display = "block";
          fsBgImg.removeAttribute("src");
        }
      }
    }
    function buildSongRow(item, realIdx) {
      const div = document.createElement("div");
      div.className = "pl-item" + (realIdx === currentIndex ? " active" : "");
      if (item._loading) div.style.opacity = "0.6";
      const num = document.createElement("span");
      num.className = "pl-num";
      num.textContent = realIdx + 1;
      const cover = document.createElement("div");
      cover.className = "pl-cover";
      if (item.meta && item.meta.coverUrl) {
        const img = document.createElement("img");
        img.src = item.meta.coverUrl;
        cover.appendChild(img);
      }
      const info = document.createElement("div");
      info.className = "pl-info";
      const title = document.createElement("div");
      title.className = "pl-title";
      title.textContent = item._loading ? "\u52A0\u8F7D\u4E2D\u2026" : item.meta ? item.meta.title : item.cue ? item.cueTitle || item.name : item.name;
      const artist = document.createElement("div");
      artist.className = "pl-artist";
      artist.textContent = item._loading ? "" : item.meta ? item.meta.artist : item.cue ? item.cueArtist || "\u2014" : "\u2014";
      info.appendChild(title);
      info.appendChild(artist);
      const dur = document.createElement("span");
      dur.className = "pl-dur";
      const cueDurSec = item.cue ? Math.max(0, (item.cueEnd || 0) - (item.cueStart || 0)) : 0;
      dur.textContent = item._loading ? "\u2026" : item.meta && item.meta.duration ? formatDuration(item.meta.duration) : cueDurSec ? formatDuration(cueDurSec) : "--:--";
      const favKey = songKey(item);
      const favBtn = document.createElement("button");
      favBtn.className = "row-fav-btn" + (isFavorite(favKey) ? " active" : "");
      favBtn.dataset.key = favKey;
      favBtn.title = isFavorite(favKey) ? "\u53D6\u6D88\u6536\u85CF" : "\u6536\u85CF";
      favBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
      favBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleFavorite(favKey);
      });
      div.appendChild(num);
      div.appendChild(cover);
      div.appendChild(info);
      div.appendChild(dur);
      div.appendChild(favBtn);
      div.addEventListener("click", () => playSong(realIdx));
      return div;
    }
    const VIRT_ROW_HEIGHT = 60;
    const VIRT_BUFFER = 6;
    let virtualItems = [];
    let virtualRealIndices = [];
    let virtualTotal = 0;
    let renderedRows = /* @__PURE__ */ new Map();
    let virtStart = -1, virtEnd = -1;
    let lastRenderedFilter = "__none__";
    let virtPlaceholder = null;
    let virtContainer = null;
    let virtScrollEl = null;
    let virtRafPending = false;
    const requestedMetaPaths = /* @__PURE__ */ new Set();
    function ensureVirtualDom() {
      if (virtPlaceholder && virtPlaceholder.parentNode === playlistBig) return;
      playlistBig.innerHTML = "";
      virtPlaceholder = document.createElement("div");
      virtPlaceholder.className = "virt-placeholder";
      virtContainer = document.createElement("div");
      virtContainer.className = "virt-container";
      playlistBig.appendChild(virtPlaceholder);
      playlistBig.appendChild(virtContainer);
      renderedRows.clear();
      virtStart = virtEnd = -1;
      if (!virtScrollEl) {
        virtScrollEl = playlistBig.parentElement;
        virtScrollEl.addEventListener("scroll", onVirtualScroll, { passive: true });
      }
    }
    function onVirtualScroll() {
      if (virtRafPending) return;
      virtRafPending = true;
      requestAnimationFrame(() => {
        virtRafPending = false;
        renderVirtualRows();
      });
    }
    function computeVisibleRange() {
      if (!virtScrollEl || virtualTotal === 0) return [0, 0];
      const scrollRect = virtScrollEl.getBoundingClientRect();
      const bigTop = playlistBig.getBoundingClientRect().top - scrollRect.top;
      const viewportH = scrollRect.height;
      const visibleStart = bigTop > 0 ? 0 : -bigTop;
      const visibleEnd = visibleStart + (viewportH - Math.max(0, bigTop));
      let startIndex = Math.floor(visibleStart / VIRT_ROW_HEIGHT) - VIRT_BUFFER;
      let endIndex = Math.ceil(visibleEnd / VIRT_ROW_HEIGHT) + VIRT_BUFFER;
      startIndex = Math.max(0, startIndex);
      endIndex = Math.min(virtualTotal, Math.max(startIndex + 1, endIndex));
      return [startIndex, endIndex];
    }
    function renderVirtualRows() {
      if (virtualTotal === 0 || !virtContainer) return;
      const [start, end] = computeVisibleRange();
      if (start === virtStart && end === virtEnd) return;
      for (const [idx, node] of renderedRows) {
        if (idx < start || idx >= end) {
          node.remove();
          renderedRows.delete(idx);
        }
      }
      for (let i = start; i < end; i++) {
        if (renderedRows.has(i)) continue;
        const realIdx = virtualRealIndices[i];
        const item = virtualItems[i];
        if (!item) continue;
        const row = buildSongRow(item, realIdx);
        renderedRows.set(i, row);
        virtContainer.appendChild(row);
        ensureMetaForItem(item);
      }
      virtContainer.style.transform = `translateY(${start * VIRT_ROW_HEIGHT}px)`;
      virtStart = start;
      virtEnd = end;
    }
    function ensureMetaForItem(item) {
      if (!item || item.cue) return;
      if (item.meta && item.meta.quick !== true) return;
      if (item._loading) return;
      if (requestedMetaPaths.has(item.path)) return;
      requestedMetaPaths.add(item.path);
      item._loading = true;
      window.electronAPI.requestSongInfo(item.path);
    }
    function renderPlaylist(filter) {
      const f = filter || null;
      const items = f ? playlistData.filter(f) : playlistData;
      virtualItems = items;
      if (f) {
        const idxMap = new Map(playlistData.map((it, i) => [it, i]));
        virtualRealIndices = items.map((it) => idxMap.get(it));
      } else {
        virtualRealIndices = items.map((_, i) => i);
      }
      virtualTotal = items.length;
      playlistCountBig.textContent = `${playlistData.length} \u9996\u6B4C\u66F2`;
      if (items.length === 0) {
        virtualTotal = 0;
        renderedRows.clear();
        virtStart = virtEnd = -1;
        playlistBig.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><p>' + (f ? "\u6CA1\u6709\u5339\u914D\u7684\u6B4C\u66F2" : "\u6682\u65E0\u6B4C\u66F2") + "</p></div>";
        virtPlaceholder = null;
        virtContainer = null;
        lastRenderedFilter = f;
        return;
      }
      ensureVirtualDom();
      virtPlaceholder.style.height = `${virtualTotal * VIRT_ROW_HEIGHT}px`;
      if (f !== lastRenderedFilter && virtScrollEl) {
        virtScrollEl.scrollTop = 0;
      }
      renderedRows.forEach((node) => node.remove());
      renderedRows.clear();
      virtStart = virtEnd = -1;
      renderVirtualRows();
      lastRenderedFilter = f;
    }
    function updatePlaylistItem(index) {
      refreshVirtualRowByRealIdx(index);
    }
    function refreshVirtualRowByRealIdx(realIdx) {
      if (realIdx < 0 || !virtContainer) return;
      for (const [vIdx, node] of renderedRows) {
        if (virtualRealIndices[vIdx] === realIdx) {
          const item = virtualItems[vIdx];
          if (!item) continue;
          const fresh = buildSongRow(item, realIdx);
          node.replaceWith(fresh);
          renderedRows.set(vIdx, fresh);
        }
      }
    }
    let homePicks = null;
    function getHomePicks() {
      const want = Math.min(12, Math.max(6, Math.ceil(playlistData.length * 0.3)));
      const _d = /* @__PURE__ */ new Date();
      const todayStr = `${_d.getFullYear()}-${_d.getMonth() + 1}-${_d.getDate()}`;
      const stale = !homePicks || homePicks._want !== want || homePicks._date !== todayStr || homePicks.some((it) => !playlistData.includes(it));
      if (!stale) return homePicks;
      const picked = /* @__PURE__ */ new Set();
      const picks = [];
      const take = (item) => {
        if (!item || picked.has(item) || picks.length >= want) return;
        picked.add(item);
        picks.push(item);
      };
      const recentValid = recentHistory.filter((i) => i > 0 && i < playlistData.length).map((i) => playlistData[i]);
      recentValid.slice(1, 4).forEach(take);
      const byArtist = /* @__PURE__ */ new Map();
      playlistData.forEach((it) => {
        const a = it.meta && it.meta.artist || "\u672A\u77E5\u6B4C\u624B";
        if (!byArtist.has(a)) byArtist.set(a, []);
        byArtist.get(a).push(it);
      });
      const groups = shuffleArray([...byArtist.values()]).map((g) => shuffleArray(g));
      for (let round = 0; round < 3 && picks.length < want; round++) {
        for (const g of groups) {
          if (picks.length >= want) break;
          take(g[round]);
        }
      }
      if (picks.length < want) {
        shuffleArray([...playlistData]).forEach(take);
      }
      picks._want = want;
      picks._date = todayStr;
      homePicks = picks;
      return homePicks;
    }
    let recentHistory = [];
    const RECENT_MAX = 50;
    function pushRecent(index) {
      recentHistory = recentHistory.filter((i) => i !== index);
      recentHistory.unshift(index);
      if (recentHistory.length > RECENT_MAX) recentHistory.length = RECENT_MAX;
      saveRecentPaths();
    }
    function saveRecentPaths() {
      try {
        const keys = recentHistory.filter((i) => i >= 0 && i < playlistData.length).map((i) => songKey(playlistData[i]));
        store.setItem("hermes-recent", JSON.stringify(keys));
      } catch (e) {
      }
    }
    function restoreRecentFromPaths() {
      try {
        const keys = JSON.parse(store.getItem("hermes-recent") || "[]");
        if (!Array.isArray(keys)) return;
        const restored = [];
        for (const k of keys) {
          const idx = playlistData.findIndex((it) => songKey(it) === k || it.path === k);
          if (idx >= 0) restored.push(idx);
        }
        recentHistory = restored;
      } catch (e) {
        recentHistory = [];
      }
    }
    const PLAY_EVENTS_KEY = "msp-play-events";
    const PLAY_EVENTS_MAX = 5e3;
    let playEvents = [];
    try {
      const rawEv = JSON.parse(store.getItem(PLAY_EVENTS_KEY) || "[]");
      if (Array.isArray(rawEv)) playEvents = rawEv;
    } catch (e) {
      playEvents = [];
    }
    let currentPlayEvent = null;
    let lastEventTickTs = 0;
    function savePlayEvents() {
      try {
        if (playEvents.length > PLAY_EVENTS_MAX) playEvents = playEvents.slice(-PLAY_EVENTS_MAX);
        store.setItem(PLAY_EVENTS_KEY, JSON.stringify(playEvents));
      } catch (e) {
      }
    }
    function startPlayEvent({ key, title, artist, album, duration, src, fmt, br, cv }) {
      finalizePlayEvent();
      currentPlayEvent = {
        k: key || "",
        t: title || "\u672A\u77E5\u6B4C\u66F2",
        a: artist || "\u672A\u77E5\u827A\u672F\u5BB6",
        al: album || "",
        ts: Date.now(),
        dur: Math.round(duration || 0),
        played: 0,
        src: src || "local",
        fmt: fmt || "",
        br: br || 0,
        cv: cv || ""
      };
      lastEventTickTs = Date.now();
    }
    function tickPlayEvent() {
      const now = Date.now();
      if (currentPlayEvent && isPlaying) {
        const dt = (now - lastEventTickTs) / 1e3;
        if (dt > 0 && dt < 5) currentPlayEvent.played += dt;
      }
      lastEventTickTs = now;
    }
    function finalizePlayEvent() {
      tickPlayEvent();
      if (!currentPlayEvent) return;
      const ev = currentPlayEvent;
      currentPlayEvent = null;
      ev.played = Math.round(ev.played);
      if (ev.dur > 0) ev.played = Math.min(ev.played, ev.dur);
      if (ev.played < 3) return;
      playEvents.push(ev);
      savePlayEvents();
      refreshEchoCard();
    }
    function isCompletedEvent(ev) {
      return ev.dur > 0 && ev.played >= Math.min(ev.dur * 0.85, ev.dur - 15);
    }
    function dayStartTs(t) {
      const d = new Date(t);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    function weekStartTs(t) {
      const d = new Date(dayStartTs(t));
      d.setDate(d.getDate() - (d.getDay() + 6) % 7);
      return d.getTime();
    }
    function dayKey(t) {
      const d = new Date(t);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
    const SLOT_NAMES = ["\u6DF1\u591C", "\u4E0A\u5348", "\u767D\u5929", "\u591C\u665A"];
    function slotOf(t) {
      const h = new Date(t).getHours();
      return h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3;
    }
    function statsEventStream() {
      if (currentPlayEvent && currentPlayEvent.played >= 3) {
        const e = currentPlayEvent;
        const played = e.dur > 0 ? Math.min(Math.round(e.played), e.dur) : Math.round(e.played);
        return playEvents.concat([{
          k: e.k,
          t: e.t,
          a: e.a,
          al: e.al,
          ts: e.ts,
          dur: e.dur,
          played,
          src: e.src,
          fmt: e.fmt,
          br: e.br,
          cv: e.cv
        }]);
      }
      return playEvents;
    }
    function computePlayStats(source) {
      const now = Date.now();
      const wkStart = weekStartTs(now);
      const dayStart = dayStartTs(now);
      const nowD = new Date(now);
      const monthStart = new Date(nowD.getFullYear(), nowD.getMonth(), 1).getTime();
      const s = {
        total: 0,
        completed: 0,
        rated: 0,
        early: 0,
        totalPlayedSec: 0,
        weekCount: 0,
        weekPlayedSec: 0,
        todayCount: 0,
        monthCount: 0,
        slots: [0, 0, 0, 0],
        byDay: /* @__PURE__ */ new Map(),
        bySong: /* @__PURE__ */ new Map(),
        byArtist: /* @__PURE__ */ new Map()
      };
      for (const ev of source || playEvents) {
        s.total++;
        if (ev.ts >= wkStart) {
          s.weekCount++;
          s.weekPlayedSec += ev.played;
        }
        if (ev.ts >= dayStart) s.todayCount++;
        if (ev.ts >= monthStart) s.monthCount++;
        s.totalPlayedSec += ev.played;
        s.slots[slotOf(ev.ts)]++;
        if (ev.dur > 0) {
          s.rated++;
          if (isCompletedEvent(ev)) s.completed++;
          else if (ev.played < ev.dur * 0.3) s.early++;
        }
        const dk = dayKey(ev.ts);
        s.byDay.set(dk, (s.byDay.get(dk) || 0) + 1);
        const g = s.bySong.get(ev.k) || { k: ev.k, t: ev.t, a: ev.a, al: ev.al, count: 0, played: 0, lastTs: 0, prevTs: 0, src: ev.src, fmt: ev.fmt, br: ev.br, cv: ev.cv, dur: ev.dur, completed: 0, nightCount: 0 };
        g.count++;
        g.played += ev.played;
        if (ev.ts >= g.lastTs) {
          g.prevTs = g.lastTs;
          g.lastTs = ev.ts;
          g.t = ev.t;
          g.a = ev.a;
          g.al = ev.al;
          g.cv = ev.cv || g.cv;
          g.dur = ev.dur || g.dur;
          g.src = ev.src || g.src;
        }
        if (isCompletedEvent(ev)) g.completed++;
        if (slotOf(ev.ts) === 0) g.nightCount++;
        s.bySong.set(ev.k, g);
        const ak = ev.a || "\u672A\u77E5\u827A\u672F\u5BB6";
        const ag = s.byArtist.get(ak) || { name: ak, count: 0, played: 0 };
        ag.count++;
        ag.played += ev.played;
        s.byArtist.set(ak, ag);
      }
      return s;
    }
    let favorites = /* @__PURE__ */ new Set();
    try {
      favorites = new Set(JSON.parse(store.getItem("hermes-favorites") || "[]"));
    } catch (e) {
      favorites = /* @__PURE__ */ new Set();
    }
    function saveFavorites() {
      store.setItem("hermes-favorites", JSON.stringify([...favorites]));
    }
    function isFavorite(key) {
      return key ? favorites.has(key) : false;
    }
    function toggleFavorite(key) {
      if (!key) return;
      if (favorites.has(key)) favorites.delete(key);
      else favorites.add(key);
      saveFavorites();
      updateFavUI(key);
      if (favoritesView.style.display === "flex") renderFavorites();
    }
    function updateFavUI(key) {
      document.querySelectorAll(".row-fav-btn[data-key]").forEach((btn) => {
        if (btn.dataset.key === key) btn.classList.toggle("active", favorites.has(key));
      });
      const fc = $2("favorites-count");
      if (fc) fc.textContent = `${favorites.size} \u9996\u6B4C\u66F2`;
      updateCurrentFavUI();
    }
    function updateCurrentFavUI() {
      const barFav = $2("bar-fav-btn");
      const mvFav = $2("fs-mv-bar-fav");
      let on = false, visible = false;
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        visible = true;
        on = isFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        visible = true;
        on = isOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
      if (barFav) {
        barFav.classList.toggle("active", on);
        barFav.style.display = visible ? "flex" : "none";
      }
      if (mvFav) {
        mvFav.classList.toggle("active", on);
        mvFav.style.display = visible ? "flex" : "none";
      }
    }
    function buildRecCard(item) {
      const realIdx = playlistData.indexOf(item);
      const meta = item.meta;
      const title = meta ? meta.title : item.name;
      const artist = meta ? meta.artist : "\u672A\u77E5\u6B4C\u624B";
      const cover = meta && meta.coverUrl ? `<img src="${meta.coverUrl}" alt="">` : `<img src="default_cover.png" alt="" class="default-cover">`;
      const card = document.createElement("div");
      card.className = "rec-card";
      card.dataset.path = item.path;
      card.innerHTML = `
        <div class="rec-card-cover">${cover}
          <span class="rec-card-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        </div>
        <div class="rec-card-title">${escapeHtml(title)}</div>
        <div class="rec-card-artist">${escapeHtml(artist)}</div>`;
      card.addEventListener("click", () => playSong(realIdx));
      return card;
    }
    function buildOnlineRecCard(song, queueSongs) {
      const cover = song.cover ? `<img src="${song.cover}" alt="">` : `<img src="default_cover.png" alt="" class="default-cover">`;
      const card = document.createElement("div");
      card.className = "rec-card";
      card.innerHTML = `
        <div class="rec-card-cover">${cover}
          <span class="src-badge src-netease">\u7F51\u6613\u4E91</span>
          <span class="rec-card-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        </div>
        <div class="rec-card-title">${escapeHtml(song.name)}</div>
        <div class="rec-card-artist">${escapeHtml(song.artist || "\u672A\u77E5\u6B4C\u624B")}</div>`;
      card.addEventListener("click", () => {
        if (Array.isArray(queueSongs) && queueSongs.length) {
          playOnlineFromQueue("netease", queueSongs, Math.max(0, queueSongs.indexOf(song)));
        } else {
          playNeteaseSong(song);
        }
      });
      return card;
    }
    function coverUrlOf(it) {
      return it && it.meta && it.meta.coverUrl ? it.meta.coverUrl : "";
    }
    function firstCoverUrlOf(list) {
      for (const it of list) {
        const u = coverUrlOf(it);
        if (isRealCover(u)) return u;
      }
      return "";
    }
    function fillCoverSlot(slot, url) {
      if (!slot || !url) return;
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      let old = null;
      for (const child of slot.children) {
        const tag = child.tagName;
        if (tag === "IMG" && child.classList.contains("default-cover") || tag === "svg") {
          old = child;
          break;
        }
      }
      if (old) {
        slot.replaceChild(img, old);
        return;
      }
      if (!slot.querySelector(":scope > img")) slot.insertBefore(img, slot.firstChild);
    }
    function quickCoverList(id) {
      switch (id) {
        case "quick-recommend":
          return getHomePicks();
        case "quick-shuffle": {
          const d = getDailyPick();
          return d ? [d].concat(playlistData) : playlistData;
        }
        case "quick-favorites":
          return playlistData.filter((it) => favorites.has(songKey(it)));
        case "quick-albums": {
          const g = groupAlbums();
          return g.length ? g[0].items.map((x) => x.item) : [];
        }
        case "quick-playlist":
          return playlistData;
        case "quick-recent":
          return recentHistory.filter((i) => i >= 0 && i < playlistData.length).map((i) => playlistData[i]);
        default:
          return null;
      }
    }
    function refreshVisibleCovers() {
      const heroCover = document.querySelector("#home-content .hero-cover");
      if (heroCover) {
        const daily = getDailyPick();
        if (daily) {
          fillCoverSlot(heroCover, coverUrlOf(daily));
          if (daily.meta) {
            const ht = document.querySelector("#home-content .hero-title");
            const ha = document.querySelector("#home-content .hero-artist");
            if (ht) ht.textContent = daily.meta.title || daily.name;
            if (ha) ha.textContent = `${daily.meta.artist || "\u672A\u77E5\u6B4C\u624B"} \xB7 ${getGreeting().tip}`;
          }
        }
      }
      document.querySelectorAll("#home-content .home-quick").forEach((btn) => {
        const list = quickCoverList(btn.id);
        if (list) fillCoverSlot(btn.querySelector(".hq-cover"), firstCoverUrlOf(list));
      });
      document.querySelectorAll(".rec-card[data-path]").forEach((card) => {
        const it = playlistData.find((x) => x.path === card.dataset.path);
        if (!it || !it.meta) return;
        fillCoverSlot(card.querySelector(".rec-card-cover"), coverUrlOf(it));
        const t = card.querySelector(".rec-card-title");
        const a = card.querySelector(".rec-card-artist");
        if (t) t.textContent = it.meta.title || it.name;
        if (a) a.textContent = it.meta.artist || "\u672A\u77E5\u6B4C\u624B";
      });
    }
    function getGreeting() {
      const h = (/* @__PURE__ */ new Date()).getHours();
      if (h >= 5 && h < 11) {
        return {
          text: "\u65E9\u4E0A\u597D",
          tip: "\u65B0\u7684\u4E00\u5929\u5F00\u59CB\u4E86\uFF0C\u6765\u9996\u6B4C\u6E05\u9192\u4E00\u4E0B\u5427",
          icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'
        };
      }
      if (h >= 11 && h < 14) {
        return {
          text: "\u4E2D\u5348\u597D",
          tip: "\u5348\u4F11\u65F6\u5149\uFF0C\u542C\u9996\u6B4C\u653E\u677E\u4E00\u4E0B\u5427",
          icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2"/>'
        };
      }
      if (h >= 14 && h < 18) {
        return {
          text: "\u4E0B\u5348\u597D",
          tip: "\u4E0B\u5348\u8336\u65F6\u95F4\uFF0C\u8BA9\u97F3\u4E50\u966A\u4F60\u5145\u5145\u7535",
          icon: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>'
        };
      }
      if (h >= 18 && h < 23) {
        return {
          text: "\u665A\u4E0A\u597D",
          tip: "\u591C\u5E55\u964D\u4E34\uFF0C\u7528\u97F3\u4E50\u7292\u52B3\u4E00\u4E0B\u81EA\u5DF1\u5427",
          icon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'
        };
      }
      return {
        text: "\u591C\u6DF1\u4E86",
        tip: "\u591C\u6DF1\u4EBA\u9759\uFF0C\u8BA9\u8F7B\u67D4\u7684\u97F3\u4E50\u4F34\u4F60\u5165\u7720\u5427",
        icon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/><circle cx="17" cy="7" r="0.5" fill="currentColor"/>'
      };
    }
    let dailyPickCache = { date: "", index: -1 };
    function getDailyPick() {
      if (playlistData.length === 0) return null;
      const today = /* @__PURE__ */ new Date();
      const dateStr = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
      if (dailyPickCache.date === dateStr && dailyPickCache.index >= 0 && dailyPickCache.index < playlistData.length) {
        return playlistData[dailyPickCache.index];
      }
      const seed = today.getFullYear() * 1e4 + (today.getMonth() + 1) * 100 + today.getDate();
      const index = seed % playlistData.length;
      dailyPickCache = { date: dateStr, index };
      return playlistData[index];
    }
    function buildHeatCells(weeks) {
      const stats = computePlayStats(statsEventStream());
      const start = weekStartTs(Date.now()) - (weeks - 1) * 7 * 864e5;
      let max = 0;
      const cells = [];
      for (let w = 0; w < weeks; w++) {
        for (let d = 0; d < 7; d++) {
          const ts = start + (w * 7 + d) * 864e5;
          const c = ts > Date.now() ? -1 : stats.byDay.get(dayKey(ts)) || 0;
          if (c > max) max = c;
          cells.push(c);
        }
      }
      return { cells, max, stats };
    }
    function heatLevel(c, max) {
      if (c <= 0) return 0;
      if (max <= 1) return 4;
      const r = c / max;
      return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
    }
    function fmtListenSec(sec) {
      if (sec < 3600) return { v: Math.round(sec / 60), u: "\u5206\u949F" };
      return { v: (sec / 3600).toFixed(1), u: "\u5C0F\u65F6" };
    }
    function fmtShortTs(ts) {
      const d = new Date(ts);
      const now = /* @__PURE__ */ new Date();
      const hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
      if (dayStartTs(ts) === dayStartTs(now.getTime())) return hm;
      return d.getMonth() + 1 + "\u6708" + d.getDate() + "\u65E5 " + hm;
    }
    function buildEchoCardHTML() {
      const { cells, max, stats } = buildHeatCells(6);
      const monthLabels = [];
      const start = weekStartTs(Date.now()) - 5 * 7 * 864e5;
      for (let w = 0; w < 6; w++) monthLabels.push(new Date(start + w * 7 * 864e5).getMonth() + 1 + "\u6708");
      const dur = fmtListenSec(stats.weekPlayedSec);
      const cellsHtml = cells.map((c) => c < 0 ? '<i style="visibility:hidden"></i>' : `<i class="${c > 0 ? "lv" + heatLevel(c, max) : ""}"></i>`).join("");
      return `
        <section class="echo-card" id="echo-card-sec">
          <div class="echo-card-head">
            <div class="echo-card-title"><span class="echo-dot"></span>\u672C\u5468\u56DE\u58F0</div>
            <button class="echo-history-btn" id="echo-history-btn" type="button">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              \u5386\u53F2
            </button>
          </div>
          ${stats.total === 0 ? '<div class="echo-empty">\u5F00\u59CB\u64AD\u653E\uFF0C\u751F\u6210\u4F60\u7684\u56DE\u58F0</div>' : `
          <div class="echo-card-body">
            <div class="echo-stats">
              <div class="echo-stat"><span class="es-label">\u672C\u5468\u64AD\u653E</span><span class="es-value">${stats.weekCount}</span><span class="es-unit">\u6B21</span></div>
              <div class="echo-stat"><span class="es-label">\u8046\u542C\u65F6\u957F</span><span class="es-value">${dur.v}</span><span class="es-unit">${dur.u}</span></div>
            </div>
            <div class="echo-week">
              <div class="echo-week-labels">${monthLabels.map((m) => `<span>${m}</span>`).join("")}</div>
              <div class="echo-heat">${cellsHtml}</div>
              <div class="echo-week-foot">
                <span>6 \u5468\u6D3B\u8DC3</span>
                <span class="echo-legend">\u5C11<i style="background:var(--accent-soft)"></i><i style="background:rgba(var(--accent-rgb),0.3)"></i><i style="background:rgba(var(--accent-rgb),0.55)"></i><i style="background:rgba(var(--accent-rgb),0.8)"></i><i style="background:var(--accent)"></i>\u591A</span>
              </div>
            </div>
          </div>`}
        </section>`;
    }
    let echoCardSig = "";
    function refreshEchoCard() {
      const hv = $2("home-view");
      if (!hv || hv.style.display === "none") return;
      const old = $2("echo-card-sec");
      if (!old) return;
      const { cells, max, stats } = buildHeatCells(6);
      const sig = [
        stats.total,
        stats.weekCount,
        stats.todayCount,
        Math.round(stats.weekPlayedSec / 5),
        cells.join(","),
        max
      ].join("|");
      if (sig === echoCardSig) return;
      echoCardSig = sig;
      const tmp = document.createElement("div");
      tmp.innerHTML = buildEchoCardHTML().trim();
      const neu = tmp.firstElementChild;
      old.replaceWith(neu);
      const btn = $2("echo-history-btn");
      if (btn) btn.addEventListener("click", showHistoryView);
    }
    setInterval(refreshEchoCard, 2e3);
    const historyView = $2("history-view");
    let historyFilter = { q: "", src: "all", time: "all", completedOnly: false };
    function eventCover(g) {
      const idx = playlistData.findIndex((it) => songKey(it) === g.k);
      if (idx >= 0 && playlistData[idx].meta && playlistData[idx].meta.coverUrl) return playlistData[idx].meta.coverUrl;
      return g.cv || "";
    }
    function filteredSongGroups() {
      const stats = computePlayStats();
      const now = Date.now();
      const bounds = { today: dayStartTs(now), week: weekStartTs(now), month: new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime() };
      const q = historyFilter.q.trim().toLowerCase();
      const map = /* @__PURE__ */ new Map();
      for (const ev of playEvents) {
        if (historyFilter.time !== "all" && ev.ts < bounds[historyFilter.time]) continue;
        if (historyFilter.src === "local" && ev.src !== "local") continue;
        if (historyFilter.src === "stream" && ev.src === "local") continue;
        if (historyFilter.completedOnly && !isCompletedEvent(ev)) continue;
        if (q && !(ev.t + " " + ev.a + " " + (ev.al || "")).toLowerCase().includes(q)) continue;
        const g0 = stats.bySong.get(ev.k) || { k: ev.k, t: ev.t, a: ev.a, al: ev.al, src: ev.src, cv: ev.cv };
        let g = map.get(ev.k);
        if (!g) {
          g = { ...g0, count: 0, played: 0, lastTs: 0, dur: ev.dur || g0.dur || 0 };
          map.set(ev.k, g);
        }
        g.count++;
        g.played += ev.played;
        g.lastTs = Math.max(g.lastTs, ev.ts);
      }
      const list = [...map.values()];
      list.sort((a, b) => b.count - a.count || b.lastTs - a.lastTs);
      return { list, stats };
    }
    const MUSIC_NOTE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
    function renderHistoryView() {
      const { list, stats } = filteredSongGroups();
      $2("history-count").textContent = playEvents.length ? `\u5171 ${playEvents.length} \u6B21\u64AD\u653E` : "";
      const recentRow = $2("history-recent-row");
      const latest = playEvents.slice(-5).reverse();
      recentRow.innerHTML = latest.length ? latest.map((ev) => {
        const g = stats.bySong.get(ev.k) || ev;
        const cov = eventCover(g);
        return `<div class="history-recent-card" data-key="${escapeHtml(ev.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="hrc-ph">${MUSIC_NOTE_SVG.replace("16", "22").replace("16", "22")}</div>`}
          <div class="hrc-t">${escapeHtml(ev.t)}</div>
          <div class="hrc-a">${escapeHtml(ev.a)}</div>
          <div class="hrc-ts">${fmtShortTs(ev.ts)}</div>
        </div>`;
      }).join("") : '<div class="echo-empty" style="padding:14px 0">\u6682\u65E0\u64AD\u653E\u8BB0\u5F55</div>';
      recentRow.querySelectorAll(".history-recent-card").forEach((el) => el.addEventListener("click", () => playByKey(el.dataset.key)));
      const listEl = $2("history-list");
      listEl.innerHTML = list.length ? list.map((g) => {
        const cov = eventCover(g);
        const durTip = g.dur > 0 ? `${formatTime(g.played)} / ${formatTime(g.dur)}` : formatTime(g.played);
        return `<div class="history-row" data-key="${escapeHtml(g.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="hr-ph">${MUSIC_NOTE_SVG}</div>`}
          <div style="min-width:0"><div class="hr-t">${escapeHtml(g.t)}</div><div class="hr-a">${escapeHtml(g.a)}${g.al ? " \xB7 " + escapeHtml(g.al) : ""}</div></div>
          <span class="hr-ts">${fmtShortTs(g.lastTs)}</span>
          <span class="hr-dur">${durTip}</span>
          <span class="hr-count">\u64AD\u653E${g.count}\u6B21</span>
        </div>`;
      }).join("") : '<div class="echo-empty" style="padding:30px 0">\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u64AD\u653E\u8BB0\u5F55</div>';
      listEl.querySelectorAll(".history-row").forEach((el) => el.addEventListener("click", () => playByKey(el.dataset.key)));
      renderMemoryPanel(stats);
    }
    function playByKey(key) {
      const idx = playlistData.findIndex((it) => songKey(it) === key);
      if (idx >= 0) {
        playSong(idx);
        return;
      }
      alert("\u8BE5\u66F2\u76EE\u4E0D\u5728\u672C\u5730\u66F2\u5E93\uFF0C\u8BF7\u4ECE\u641C\u7D22\u64AD\u653E");
    }
    function renderMemoryPanel(stats) {
      const el = $2("memory-panel");
      if (stats.total === 0) {
        el.innerHTML = `<div class="memory-head"><span class="memory-title">MSP \u8BB0\u5FC6</span></div><div class="echo-empty" style="padding:16px 0">\u6682\u65E0\u6570\u636E</div>`;
        return;
      }
      const compRate = stats.rated ? Math.round(stats.completed / stats.rated * 100) : 0;
      const earlyRate = stats.rated ? Math.round(stats.early / stats.rated * 100) : 0;
      const slotMax = Math.max(...stats.slots, 1);
      const topSlot = SLOT_NAMES[stats.slots.indexOf(Math.max(...stats.slots))];
      const songs = [...stats.bySong.values()];
      const now = Date.now();
      const night = songs.filter((g) => g.nightCount > 0).sort((a, b) => b.nightCount - a.nightCount)[0];
      const retro = songs.filter((g) => g.prevTs > 0 && now - g.lastTs < 7 * 864e5 && g.lastTs - g.prevTs > 30 * 864e5).sort((a, b) => b.lastTs - a.lastTs)[0];
      const forgotten = songs.filter((g) => g.count >= 3 && now - g.lastTs > 30 * 864e5).sort((a, b) => b.count - a.count)[0];
      const itemHtml = (label, g, sub) => {
        if (!g) return "";
        const cov = eventCover(g);
        return `<div class="memory-item" data-key="${escapeHtml(g.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="mi-ph">${MUSIC_NOTE_SVG}</div>`}
          <div style="min-width:0"><div class="mi-label">${label}</div><div class="mi-t">${escapeHtml(g.t)}</div><div class="mi-sub">${escapeHtml(sub)}</div></div>
        </div>`;
      };
      el.innerHTML = `
        <div class="memory-head"><span class="memory-title">MSP \u8BB0\u5FC6</span><span class="memory-updated">\u66F4\u65B0\u4E8E ${fmtShortTs(now)}</span></div>
        <div class="memory-grid">
          <div class="memory-cell"><span class="mc-label">\u5DF2\u5206\u6790\u4E8B\u4EF6</span><div class="mc-value">${stats.total}</div></div>
          <div class="memory-cell"><span class="mc-label">\u5B8C\u64AD\u7387</span><div class="mc-value">${compRate}%</div></div>
          <div class="memory-cell"><span class="mc-label">\u65E9\u9000\u7387</span><div class="mc-value">${earlyRate}%</div></div>
          <div class="memory-cell"><span class="mc-label">\u9AD8\u9891\u65F6\u6BB5</span><div class="mc-value">${topSlot}</div></div>
        </div>
        <div class="memory-slots">
          ${SLOT_NAMES.map((n, i) => `<div class="memory-slot"><span>${n}</span><div class="bar"><i style="width:${Math.round(stats.slots[i] / slotMax * 100)}%"></i></div><span>${stats.slots[i]}</span></div>`).join("")}
        </div>
        ${itemHtml("\u6DF1\u591C\u5E38\u542C", night, night ? `\u6DF1\u591C\u64AD\u653E ${night.nightCount} \u6B21` : "")}
        ${itemHtml("\u6700\u8FD1\u56DE\u6EAF", retro, retro ? `\u4E0A\u6B21 ${fmtShortTs(retro.prevTs)} \u64AD\u653E` : "")}
        ${itemHtml("\u88AB\u9057\u5FD8\u7684\u795E\u66F2", forgotten, forgotten ? `\u5171\u64AD\u653E ${forgotten.count} \u6B21` : "")}
      `;
      el.querySelectorAll(".memory-item").forEach((it) => it.addEventListener("click", () => playByKey(it.dataset.key)));
    }
    function renderStatsView() {
      const stats = computePlayStats(statsEventStream());
      const pane = $2("history-stats-pane");
      if (stats.total === 0) {
        pane.innerHTML = '<div class="echo-empty" style="padding:60px 0">\u6682\u65E0\u7EDF\u8BA1\u6570\u636E\uFF0C\u5F00\u59CB\u64AD\u653E\u540E\u81EA\u52A8\u751F\u6210</div>';
        return;
      }
      const compRate = stats.rated ? Math.round(stats.completed / stats.rated * 100) : 0;
      const dur = fmtListenSec(stats.totalPlayedSec);
      const songs = [...stats.bySong.values()];
      const artists = [...stats.byArtist.values()];
      const topSong = songs.sort((a, b) => b.count - a.count)[0];
      const topArtist = artists.sort((a, b) => b.count - a.count)[0];
      const brBuckets = [["Hi-Res", 921], ["\u65E0\u635F", 700], ["\u9AD8\u54C1\u8D28", 256], ["\u6807\u51C6", 0]];
      const brCount = { "Hi-Res": 0, "\u65E0\u635F": 0, "\u9AD8\u54C1\u8D28": 0, "\u6807\u51C6": 0, "\u6D41\u5A92\u4F53": 0 };
      for (const ev of playEvents) {
        if (ev.src !== "local") {
          brCount["\u6D41\u5A92\u4F53"]++;
          continue;
        }
        const b = brBuckets.find((x) => (ev.br || 0) >= x[1]);
        brCount[b ? b[0] : "\u6807\u51C6"]++;
      }
      const brMax = Math.max(...Object.values(brCount), 1);
      const fmtCount = {};
      for (const ev of playEvents) {
        const f = ev.fmt || "\u672A\u77E5";
        fmtCount[f] = (fmtCount[f] || 0) + 1;
      }
      const fmtEntries = Object.entries(fmtCount).sort((a, b) => b[1] - a[1]).slice(0, 5);
      const fmtMax = Math.max(...fmtEntries.map((x) => x[1]), 1);
      const { cells, max } = buildHeatCells(53);
      const ywWeeks = [];
      for (let w = 0; w < 53; w++) {
        ywWeeks.push(`<div class="yw-week">${cells.slice(w * 7, w * 7 + 7).map((c) => c < 0 ? '<i style="visibility:hidden"></i>' : `<i class="${c > 0 ? "lv" + heatLevel(c, max) : ""}"></i>`).join("")}</div>`);
      }
      const ywStart = weekStartTs(Date.now()) - 52 * 7 * 864e5;
      const ywMonths = [];
      let lastM = -1;
      for (let w = 0; w < 53; w++) {
        const m = new Date(ywStart + w * 7 * 864e5).getMonth();
        if (m !== lastM) {
          ywMonths.push(m + 1 + "\u6708");
          lastM = m;
        }
      }
      const dayEntries = [...stats.byDay.entries()];
      const hottest = [...dayEntries].sort((a, b) => b[1] - a[1])[0];
      const activeDays = dayEntries.length;
      const avg = activeDays ? (stats.total / activeDays).toFixed(1) : 0;
      let longest = 0, cur = 0, prev = 0;
      for (const [dk] of dayEntries.sort((a, b) => a[0] < b[0] ? -1 : 1)) {
        const t = new Date(dk).getTime();
        cur = prev && Math.round((t - prev) / 864e5) === 1 ? cur + 1 : 1;
        if (cur > longest) longest = cur;
        prev = t;
      }
      pane.innerHTML = `
        <div class="stats-total-row">
          <div class="stats-total"><div class="st-value">${stats.total}</div><div class="st-label">\u603B\u64AD\u653E\u6B21\u6570</div></div>
          <div class="stats-total"><div class="st-value">${stats.completed}</div><div class="st-label">\u5B8C\u64AD\u6B21\u6570</div></div>
          <div class="stats-total"><div class="st-value">${dur.v}</div><div class="st-label">\u603B\u8046\u542C\u65F6\u957F\uFF08${dur.u}\uFF09</div></div>
          <div class="stats-total"><div class="st-value">${compRate}%</div><div class="st-label">\u5B8C\u64AD\u7387\uFF08${stats.completed}/${stats.rated}\uFF09</div></div>
        </div>
        <div class="stats-quad">
          <div class="sq"><div class="sq-label">\u6700\u5E38\u542C\u66F2\u76EE</div>${topSong ? `<div class="sq-main">${escapeHtml(topSong.t)}</div><div class="sq-sub">${escapeHtml(topSong.a)} \xB7 \u64AD\u653E ${topSong.count} \u6B21</div>` : '<div class="sq-empty">\u6682\u65E0\u66F2\u76EE\u7EDF\u8BA1</div>'}</div>
          <div class="sq"><div class="sq-label">\u6700\u5E38\u542C\u827A\u4EBA</div>${topArtist ? `<div class="sq-main">${escapeHtml(topArtist.name)}</div><div class="sq-sub">\u64AD\u653E ${topArtist.count} \u6B21</div>` : '<div class="sq-empty">\u6682\u65E0\u827A\u4EBA\u7EDF\u8BA1</div>'}</div>
          <div class="sq"><div class="sq-label">\u97F3\u8D28\u4F7F\u7528</div>${Object.entries(brCount).filter((x) => x[1] > 0).map((x) => `<div class="sq-bar"><span style="width:44px">${x[0]}</span><div class="bar"><i style="width:${Math.round(x[1] / brMax * 100)}%"></i></div><span>${x[1]}</span></div>`).join("") || '<div class="sq-empty">\u6682\u65E0\u6570\u636E</div>'}</div>
          <div class="sq"><div class="sq-label">\u683C\u5F0F\u5206\u5E03</div>${fmtEntries.map((x) => `<div class="sq-bar"><span style="width:44px">${escapeHtml(x[0])}</span><div class="bar"><i style="width:${Math.round(x[1] / fmtMax * 100)}%"></i></div><span>${x[1]}</span></div>`).join("") || '<div class="sq-empty">\u6682\u65E0\u6570\u636E</div>'}</div>
        </div>
        <div class="yearwall-wrap">
          <div class="yearwall-head"><span class="yearwall-title">\u8FD1\u4E00\u5E74\u64AD\u653E\u5899</span><span class="yearwall-sub">\u7D2F\u8BA1\u64AD\u653E ${stats.total} \u6B21</span></div>
          <div class="yearwall">${ywWeeks.join("")}</div>
          <div class="yearwall-months">${ywMonths.map((m) => `<span>${m}</span>`).join("")}</div>
          <div class="yearwall-side">
            <div class="yws"><div class="yws-label">\u6700\u70ED\u4E00\u5929</div><div class="yws-value">${hottest ? hottest[0].slice(5).replace("-", "\u6708") + "\u65E5" : "\u2014"}</div><div class="yws-label">${hottest ? hottest[1] + " \u6B21\u64AD\u653E" : ""}</div></div>
            <div class="yws"><div class="yws-label">\u6700\u957F\u8FDE\u7EED</div><div class="yws-value">${longest} \u5929</div></div>
            <div class="yws"><div class="yws-label">\u6D3B\u8DC3\u5929\u6570</div><div class="yws-value">${activeDays} \u5929</div></div>
            <div class="yws"><div class="yws-label">\u6D3B\u8DC3\u65E5\u5747</div><div class="yws-value">${avg} \u6B21</div></div>
          </div>
        </div>`;
    }
    function showHistoryView() {
      finalizePlayEvent();
      allViews.forEach((v) => v.style.display = "none");
      historyView.style.display = "flex";
      setActiveNav(null);
      $2("history-tab-list").classList.add("active");
      $2("history-tab-stats").classList.remove("active");
      $2("history-list-pane").style.display = "";
      $2("history-stats-pane").style.display = "none";
      renderHistoryView();
      requestAnimationFrame(() => positionEchoTabIndicator(false));
    }
    function renderHome() {
      const homeContent = $2("home-content");
      if (playlistData.length === 0) {
        homePicks = null;
        homeContent.innerHTML = `
          <div class="home-empty">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
            </svg>
            <p>\u9009\u62E9\u97F3\u4E50\u6587\u4EF6\u5939\uFF0C\u53D1\u73B0\u4F60\u7684\u97F3\u4E50</p>
          </div>`;
        return;
      }
      const picks = getHomePicks();
      const albumCount = groupAlbums().length;
      const recentValid = recentHistory.filter((i) => i >= 0 && i < playlistData.length);
      const favCount = favorites.size;
      const greeting = getGreeting();
      const daily = getDailyPick();
      const dailyIdx = daily ? playlistData.indexOf(daily) : -1;
      const resumeIdx = recentValid.length > 0 ? recentValid[0] : -1;
      const resumeItem = resumeIdx >= 0 ? playlistData[resumeIdx] : null;
      const noteSvg = '<img src="default_cover.png" alt="" class="default-cover">';
      const coverImgOf = (it) => {
        const u = coverUrlOf(it);
        return u ? `<img src="${u}" alt="">` : null;
      };
      const firstCoverOf = (list) => {
        const u = firstCoverUrlOf(list);
        return u ? `<img src="${u}" alt="">` : null;
      };
      const ICONS = {
        note: noteSvg,
        shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
        heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
        disc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>',
        list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1.5"/><circle cx="3.5" cy="12" r="1.5"/><circle cx="3.5" cy="18" r="1.5"/></svg>',
        clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'
      };
      let heroHTML;
      if (daily) {
        const dailyTitle = daily.meta && daily.meta.title || daily.name;
        const dailyArtist = daily.meta && daily.meta.artist || "\u672A\u77E5\u6B4C\u624B";
        heroHTML = `
        <section class="home-hero">
          <div class="hero-deco hero-deco-1"></div>
          <div class="hero-deco hero-deco-2"></div>
          <div class="hero-info">
            <div class="hero-eyebrow"><span class="hero-dot"></span>${greeting.text} \xB7 \u6BCF\u65E5\u63A8\u8350</div>
            <h2 class="hero-title">${escapeHtml(dailyTitle)}</h2>
            <div class="hero-artist">${escapeHtml(dailyArtist)} \xB7 ${escapeHtml(greeting.tip)}</div>
            <div class="hero-actions">
              <button class="hero-play-btn" id="hero-play-daily" type="button">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>\u64AD\u653E\u4ECA\u65E5\u63A8\u8350
              </button>
              ${resumeItem && resumeIdx !== dailyIdx ? `
              <button class="hero-ghost-btn" id="hero-resume" type="button">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>\u7EE7\u7EED\u64AD\u653E \xB7 ${escapeHtml(resumeItem.meta && resumeItem.meta.title ? resumeItem.meta.title : resumeItem.name)}</span>
              </button>` : ""}
            </div>
          </div>
          <div class="hero-cover">${coverImgOf(daily) || noteSvg}</div>
        </section>`;
      } else {
        heroHTML = `
        <section class="home-hero">
          <div class="hero-deco hero-deco-1"></div>
          <div class="hero-deco hero-deco-2"></div>
          <div class="hero-info">
            <div class="hero-eyebrow"><span class="hero-dot"></span>${greeting.text}</div>
            <h2 class="hero-title">\u6B22\u8FCE\u56DE\u6765</h2>
            <div class="hero-artist">\u66F2\u5E93\u5171 ${playlistData.length} \u9996\u6B4C\u66F2 \xB7 ${escapeHtml(greeting.tip)}</div>
            <div class="hero-actions">
              <button class="hero-play-btn" id="hero-shuffle" type="button">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>\u968F\u673A\u64AD\u653E\u5168\u90E8
              </button>
            </div>
          </div>
          <div class="hero-cover">${noteSvg}</div>
        </section>`;
      }
      const favItems = playlistData.filter((it) => favorites.has(songKey(it)));
      const albumGroups = groupAlbums();
      const albumFirstItems = albumGroups.length ? albumGroups[0].items.map((x) => x.item) : [];
      const quickDefs = [
        { id: "quick-recommend", name: "\u4E3A\u4F60\u63A8\u8350", sub: `${picks.length} \u9996\u7CBE\u9009\u597D\u6B4C`, cover: firstCoverOf(picks), icon: ICONS.note },
        { id: "quick-shuffle", name: "\u968F\u673A\u64AD\u653E", sub: `${playlistData.length} \u9996\u6B4C\u66F2\u968F\u5FC3\u542C`, cover: firstCoverOf([daily]) || firstCoverOf(playlistData), icon: ICONS.shuffle },
        { id: "quick-favorites", name: "\u6211\u7684\u6536\u85CF", sub: favCount ? `${favCount} \u9996\u5FC3\u7231\u6B4C\u66F2` : "\u6536\u85CF\u559C\u6B22\u7684\u97F3\u4E50", cover: firstCoverOf(favItems), icon: ICONS.heart },
        { id: "quick-albums", name: "\u4E13\u8F91", sub: `${albumCount} \u5F20\u4E13\u8F91`, cover: firstCoverOf(albumFirstItems), icon: ICONS.disc },
        { id: "quick-playlist", name: "\u64AD\u653E\u5217\u8868", sub: `${playlistData.length} \u9996\u6B4C\u66F2`, cover: firstCoverOf(playlistData), icon: ICONS.list },
        { id: "quick-recent", name: "\u6700\u8FD1\u64AD\u653E", sub: recentValid.length ? `${recentValid.length} \u9996\u64AD\u653E\u8BB0\u5F55` : "\u8FD8\u6CA1\u6709\u64AD\u653E\u8BB0\u5F55", cover: firstCoverOf(recentValid.map((i) => playlistData[i])), icon: ICONS.clock }
      ];
      const quickHTML = `
        <div class="home-quick-grid">
          ${quickDefs.map((d, i) => `
          <button class="home-quick" id="${d.id}" style="animation-delay:${i * 40}ms" type="button">
            <span class="hq-cover">${d.cover || d.icon}</span>
            <span class="hq-meta"><span class="hq-name">${d.name}</span><span class="hq-sub">${d.sub}</span></span>
          </button>`).join("")}
        </div>`;
      const streamRecOn = store.getItem(STREAM_REC_KEY) === "1";
      const railHTML = `
        ${recentValid.length ? `
        <section class="home-rail-section">
          <div class="rail-head">
            <h3>\u6700\u8FD1\u64AD\u653E</h3>
            <button class="rail-more" id="rail-more-recent" type="button">\u67E5\u770B\u5168\u90E8</button>
          </div>
          <div class="home-rail" id="rail-recent"></div>
        </section>` : ""}
        <section class="home-rail-section">
          <div class="rail-head">
            <h3>\u4E3A\u4F60\u63A8\u8350</h3>
            <button class="rail-more" id="rail-more-recommend" type="button">\u67E5\u770B\u5168\u90E8</button>
          </div>
          <div class="home-rail" id="rail-pick"></div>
        </section>`;
      homeContent.innerHTML = heroHTML + quickHTML + buildEchoCardHTML() + railHTML;
      const bindTile = (id, action) => {
        const tile = $2(id);
        if (!tile) return;
        const MAX_TILT = 12;
        const setTilt = (e) => {
          const r = tile.getBoundingClientRect();
          const cx = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
          const cy = Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)));
          const px = cx - 0.5;
          const py = cy - 0.5;
          tile.style.setProperty("--tile-rx", (-py * 2 * MAX_TILT).toFixed(2) + "deg");
          tile.style.setProperty("--tile-ry", (px * 2 * MAX_TILT).toFixed(2) + "deg");
        };
        const resetTilt = () => {
          tile.style.setProperty("--tile-rx", "0deg");
          tile.style.setProperty("--tile-ry", "0deg");
        };
        const launch = () => {
          if (tile.dataset.launching) return;
          tile.dataset.launching = "1";
          tile.classList.add("tile-launching");
          setTimeout(() => {
            tile.classList.remove("tile-launching");
            delete tile.dataset.launching;
            resetTilt();
            action();
          }, 330);
        };
        let pressed = false;
        let suppressClick = false;
        const insideAt = (e) => {
          const r = tile.getBoundingClientRect();
          return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        };
        tile.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          pressed = true;
          try {
            tile.setPointerCapture(e.pointerId);
          } catch (err) {
          }
          setTilt(e);
        });
        tile.addEventListener("pointermove", (e) => {
          if (!pressed || tile.dataset.launching) return;
          setTilt(e);
        });
        tile.addEventListener("pointercancel", () => {
          pressed = false;
          resetTilt();
        });
        tile.addEventListener("pointerup", (e) => {
          if (e.button !== 0 || !pressed) return;
          pressed = false;
          try {
            tile.releasePointerCapture(e.pointerId);
          } catch (err) {
          }
          suppressClick = true;
          setTimeout(() => {
            suppressClick = false;
          }, 0);
          if (insideAt(e)) launch();
          else resetTilt();
        });
        tile.addEventListener("click", () => {
          if (suppressClick) return;
          launch();
        });
      };
      bindTile("quick-recommend", showRecommendView);
      bindTile("quick-favorites", showFavoritesView);
      bindTile("quick-albums", showAlbumView);
      bindTile("quick-playlist", showPlaylistView);
      bindTile("quick-recent", showRecentView);
      $2("quick-shuffle").addEventListener("click", shufflePlayAll);
      const echoHistoryBtn = $2("echo-history-btn");
      if (echoHistoryBtn) echoHistoryBtn.addEventListener("click", showHistoryView);
      const heroDailyBtn = $2("hero-play-daily");
      if (heroDailyBtn && dailyIdx >= 0) heroDailyBtn.addEventListener("click", () => playSong(dailyIdx));
      const heroResumeBtn = $2("hero-resume");
      if (heroResumeBtn && resumeIdx >= 0) heroResumeBtn.addEventListener("click", () => playSong(resumeIdx));
      const heroShuffleBtn = $2("hero-shuffle");
      if (heroShuffleBtn) heroShuffleBtn.addEventListener("click", shufflePlayAll);
      const railMoreRecent = $2("rail-more-recent");
      if (railMoreRecent) railMoreRecent.addEventListener("click", showRecentView);
      $2("rail-more-recommend").addEventListener("click", showRecommendView);
      const railRecent = $2("rail-recent");
      if (railRecent) recentValid.slice(0, 10).forEach((idx) => railRecent.appendChild(buildRecCard(playlistData[idx])));
      const railPick = $2("rail-pick");
      picks.slice(0, 10).forEach((it) => railPick.appendChild(buildRecCard(it)));
      if (streamRecOn) mergeStreamIntoRail();
    }
    async function mergeStreamIntoRail() {
      const rail = $2("rail-pick");
      if (!rail) return;
      try {
        const res = await electronAPI.neteaseRecommend();
        if (!$2("rail-pick")) return;
        const online = res && res.songs && !res.needLogin ? res.songs : [];
        if (!online.length) return;
        const local = getHomePicks().slice(0, 10);
        const merged = interleaveLists(local, online.slice(0, 10));
        rail.innerHTML = "";
        merged.forEach((entry) => {
          rail.appendChild(entry.online ? buildOnlineRecCard(entry.data, online) : buildRecCard(entry.data));
        });
        const coverUrl = firstCoverUrlOfMerged(merged);
        if (coverUrl) setQuickCover("quick-recommend", coverUrl);
        const sub = document.querySelector("#quick-recommend .hq-sub");
        if (sub) sub.textContent = `${local.length + merged.filter((e) => e.online).length} \u9996\u7CBE\u9009\u597D\u6B4C`;
        if (online.length && Math.random() < 0.5) {
          const pick = online[Math.floor(Math.random() * online.length)];
          updateHeroDaily(pick, online);
        }
      } catch (e) {
      }
    }
    function interleaveLists(local, online) {
      const result = local.map((data) => ({ online: false, data }));
      online.forEach((data, i) => {
        const base = Math.round((i + 1) * (local.length + 1) / (online.length + 1)) - 1;
        result.splice(Math.min(result.length, base + i), 0, { online: true, data });
      });
      return result;
    }
    function isRealCover(url) {
      if (!url) return false;
      return !/default_cover\.png(\?.*)?$/i.test(String(url).split("#")[0]);
    }
    function updateHeroDaily(onlineSong, onlineSongs) {
      const titleEl = document.querySelector(".hero-title");
      const artistEl = document.querySelector(".hero-artist");
      const coverEl = document.querySelector(".hero-cover");
      const eyebrowEl = document.querySelector(".hero-eyebrow");
      const btn = $2("hero-play-daily");
      if (!titleEl || !btn) return;
      titleEl.textContent = onlineSong.name;
      if (artistEl) {
        const tail = artistEl.textContent.match(/·\s*(.+)$/) ? artistEl.textContent.replace(/^[^·]+/, "") : "";
        artistEl.textContent = (onlineSong.artist || "\u672A\u77E5\u6B4C\u624B") + tail;
      }
      if (coverEl && isRealCover(onlineSong.cover)) {
        coverEl.innerHTML = `<img src="${onlineSong.cover}" alt="">`;
      }
      if (eyebrowEl) {
        eyebrowEl.innerHTML = `<span class="hero-dot"></span>${eyebrowEl.textContent.replace(/·\s*每日推荐\s*$/, "")} \xB7 \u6BCF\u65E5\u63A8\u8350 \xB7 \u6765\u81EA\u7F51\u6613\u4E91`;
      }
      const fresh = btn.cloneNode(true);
      btn.replaceWith(fresh);
      const list = Array.isArray(onlineSongs) && onlineSongs.length ? onlineSongs : [onlineSong];
      fresh.addEventListener("click", () => {
        const idx = Math.max(0, list.indexOf(onlineSong));
        playOnlineFromQueue("netease", list, idx);
      });
    }
    function firstCoverUrlOfMerged(merged) {
      for (const entry of merged) {
        const u = entry.online ? entry.data.cover : coverUrlOf(entry.data);
        if (isRealCover(u)) return u;
      }
      return "";
    }
    function setQuickCover(quickId, url) {
      const slot = document.querySelector(`#${quickId} .hq-cover`);
      if (!slot) return;
      const existing = slot.querySelector("img");
      if (existing && existing.getAttribute("src") === url) return;
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      if (existing) slot.replaceChild(img, existing);
      else slot.innerHTML = "";
      slot.appendChild(img);
    }
    function showRecommendView() {
      allViews.forEach((v) => v.style.display = "none");
      recommendView.style.display = "flex";
      setActiveNav(null);
      const picks = getHomePicks();
      const countEl = $2("recommend-count");
      const grid = $2("recommend-grid");
      countEl.textContent = `${picks.length} \u9996\u6B4C\u66F2`;
      grid.innerHTML = "";
      picks.forEach((item) => grid.appendChild(buildRecCard(item)));
      if (store.getItem(STREAM_REC_KEY) === "1") {
        (async () => {
          try {
            const res = await electronAPI.neteaseRecommend();
            if (getComputedStyle(recommendView).display === "none") return;
            const online = res && res.songs && !res.needLogin ? res.songs : [];
            if (!online.length) return;
            const merged = interleaveLists(picks, online);
            grid.innerHTML = "";
            merged.forEach((entry) => {
              grid.appendChild(entry.online ? buildOnlineRecCard(entry.data, online) : buildRecCard(entry.data));
            });
            countEl.textContent = `${merged.length} \u9996\u6B4C\u66F2`;
          } catch (e) {
          }
        })();
      }
    }
    function showRecentView() {
      allViews.forEach((v) => v.style.display = "none");
      recentView.style.display = "flex";
      setActiveNav(null);
      const valid = recentHistory.filter((i) => i >= 0 && i < playlistData.length);
      $2("recent-count").textContent = `${valid.length} \u9996\u6B4C\u66F2`;
      const list = $2("recent-list");
      list.innerHTML = "";
      if (valid.length === 0) {
        list.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><p>\u8FD8\u6CA1\u6709\u64AD\u653E\u8BB0\u5F55</p></div>';
        return;
      }
      valid.forEach((idx) => list.appendChild(buildSongRow(playlistData[idx], idx)));
    }
    function showFavoritesView() {
      allViews.forEach((v) => v.style.display = "none");
      favoritesView.style.display = "flex";
      setActiveNav("favorites");
      renderFavorites();
    }
    function getOnlineFavorites() {
      try {
        return JSON.parse(store.getItem("hermes-fav-online") || "{}");
      } catch {
        return {};
      }
    }
    function saveOnlineFavorites(data) {
      try {
        store.setItem("hermes-fav-online", JSON.stringify(data));
      } catch {
      }
    }
    function onlineSongId(song, platform) {
      return platform === "qq" ? song.songmid : platform === "kugou" ? song.hash : song.id;
    }
    function isOnlineFavorite(song, platform) {
      if (!song) return false;
      const data = getOnlineFavorites();
      const list = data[platform] && Array.isArray(data[platform].songs) ? data[platform].songs : [];
      return list.some((s) => onlineSongId(s, platform) === onlineSongId(song, platform));
    }
    async function toggleOnlineFavorite(song, platform) {
      if (!song) return;
      const data = getOnlineFavorites();
      if (!data[platform] || !Array.isArray(data[platform].songs)) data[platform] = { ts: Date.now(), songs: [] };
      const exists = isOnlineFavorite(song, platform);
      if (exists) {
        data[platform].songs = data[platform].songs.filter((s) => onlineSongId(s, platform) !== onlineSongId(song, platform));
      } else {
        const entry = {
          ...platform === "qq" ? { songmid: song.songmid, songid: song.songid } : { id: song.id },
          ...platform === "kugou" ? { hash: song.hash, albumId: song.albumId, albumAudioId: song.albumAudioId } : {},
          ...platform === "spotify" ? { uri: song.uri } : {},
          name: song.name,
          artist: song.artist || "",
          album: song.album || "",
          cover: song.cover || "",
          duration: song.duration || 0
        };
        data[platform].songs.unshift(entry);
      }
      data[platform].ts = Date.now();
      saveOnlineFavorites(data);
      if (favoritesView.style.display === "flex") renderFavorites();
      updateCurrentFavUI();
      if (platform !== "netease" && platform !== "qq") return;
      const platformName = platform === "netease" ? "\u7F51\u6613\u4E91" : "QQ \u97F3\u4E50";
      try {
        const res = platform === "netease" ? await electronAPI.neteaseLikeSong(song.id, !exists) : await electronAPI.qqLikeSong(song.songmid, song.songid, !exists);
        if (res && res.needLogin) {
          showToast(`\u672A\u767B\u5F55${platformName}\uFF0C\u4EC5\u4FDD\u5B58\u5728\u672C\u5730\u6536\u85CF`, 3e3);
        } else if (res && !res.ok) {
          showToast(`${platformName}\u4E91\u7AEF\u540C\u6B65\u5931\u8D25\uFF1A${res.message || "\u672A\u77E5\u9519\u8BEF"}`, 3e3);
        } else {
          showToast(exists ? `\u5DF2\u4ECE${platformName}\u300C\u6211\u559C\u6B22\u300D\u79FB\u9664` : `\u5DF2\u540C\u6B65\u5230${platformName}\u300C\u6211\u559C\u6B22\u300D`);
        }
      } catch (e) {
        showToast(`${platformName}\u4E91\u7AEF\u540C\u6B65\u5931\u8D25\uFF1A${e.message}`, 3e3);
      }
    }
    function renderOnlineFavRow(song, platform) {
      const row = document.createElement("div");
      row.className = "fav-online-row";
      row.dataset.platform = platform;
      const coverHtml = song.cover ? `<img class="fav-online-cover" src="${song.cover}" onerror="this.style.display='none'" />` : `<div class="fav-online-cover" style="display:flex;align-items:center;justify-content:center;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>`;
      const platformLabel = { netease: "\u7F51\u6613\u4E91", qq: "QQ \u97F3\u4E50", kugou: "\u9177\u72D7\u97F3\u4E50", youtube: "YouTube", spotify: "Spotify" }[platform];
      const platformClass = platform;
      row.innerHTML = `
        ${coverHtml}
        <div class="fav-online-info">
          <div class="fav-online-name">${escapeHtml(song.name)}</div>
          <div class="fav-online-artist">${escapeHtml(song.artist || "\u2014")}${song.album ? " \xB7 " + escapeHtml(song.album) : ""}</div>
        </div>
        <span class="fav-online-platform ${platformClass}">${platformLabel}</span>
        <button class="fav-online-remove" title="\u79FB\u9664">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      `;
      row.addEventListener("click", (e) => {
        if (e.target.closest(".fav-online-remove")) return;
        const data = getOnlineFavorites();
        const songs = data[platform] && Array.isArray(data[platform].songs) ? data[platform].songs : [song];
        const idx = Math.max(0, songs.findIndex((s) => onlineSongId(s, platform) === onlineSongId(song, platform)));
        playOnlineFromQueue(platform, songs, idx);
      });
      row.querySelector(".fav-online-remove").addEventListener("click", (e) => {
        e.stopPropagation();
        removeOnlineFavorite(song, platform);
      });
      return row;
    }
    function removeOnlineFavorite(song, platform) {
      const data = getOnlineFavorites();
      if (!data[platform] || !data[platform].songs) return;
      data[platform].songs = data[platform].songs.filter((s) => onlineSongId(s, platform) !== onlineSongId(song, platform));
      saveOnlineFavorites(data);
      renderFavorites();
      updateCurrentFavUI();
    }
    async function syncOnlineFavorites(platform) {
      const btn = platform === "netease" ? $2("sync-netease-btn") : $2("sync-qq-btn");
      const status = $2("sync-status");
      const origText = btn.textContent.trim();
      btn.disabled = true;
      btn.style.opacity = "0.6";
      status.textContent = `\u6B63\u5728\u540C\u6B65${platform === "netease" ? "\u7F51\u6613\u4E91" : "QQ \u97F3\u4E50"}\u6536\u85CF\u2026`;
      try {
        const api = platform === "netease" ? electronAPI.neteaseSyncFavorites : electronAPI.qqSyncFavorites;
        const result = await api();
        if (result.needLogin) {
          status.textContent = `\u672A\u767B\u5F55\uFF0C\u8BF7\u5148\u5728\u8BBE\u7F6E\u4E2D\u767B\u5F55`;
          status.style.color = "var(--text-muted)";
        } else if (!result.ok) {
          status.textContent = result.message || "\u540C\u6B65\u5931\u8D25";
          status.style.color = "#ef4444";
        } else {
          const data = getOnlineFavorites();
          data[platform] = { ts: Date.now(), songs: result.songs || [] };
          saveOnlineFavorites(data);
          const debugInfo = result.debug ? ` (${result.debug})` : "";
          status.textContent = `\u5DF2\u540C\u6B65 ${result.songs.length} \u9996${debugInfo}`;
          status.style.color = "var(--text-muted)";
          renderFavorites();
          updateCurrentFavUI();
        }
      } catch (e) {
        status.textContent = `\u540C\u6B65\u51FA\u9519: ${e.message}`;
        status.style.color = "#ef4444";
      } finally {
        btn.disabled = false;
        btn.style.opacity = "";
        setTimeout(() => {
          status.textContent = "";
          status.style.color = "";
        }, 5e3);
      }
    }
    function renderFavorites() {
      const localItems = playlistData.filter((it) => favorites.has(songKey(it)));
      const onlineData = getOnlineFavorites();
      const neteaseSongs = onlineData.netease && onlineData.netease.songs || [];
      const qqSongs = onlineData.qq && onlineData.qq.songs || [];
      const kugouSongs = onlineData.kugou && onlineData.kugou.songs || [];
      const youtubeSongs = onlineData.youtube && onlineData.youtube.songs || [];
      const spotifySongs = onlineData.spotify && onlineData.spotify.songs || [];
      const onlineCount = neteaseSongs.length + qqSongs.length + kugouSongs.length + youtubeSongs.length + spotifySongs.length;
      const totalCount = localItems.length + onlineCount;
      favoritesCount.textContent = `${totalCount} \u9996\u6B4C\u66F2`;
      favoritesList.innerHTML = "";
      const onlineSection = $2("fav-online-section");
      const onlineList = $2("fav-online-list");
      const localTitle = $2("fav-local-title");
      if (onlineCount > 0) {
        onlineSection.style.display = "block";
        localTitle.style.display = "block";
        onlineList.innerHTML = "";
        neteaseSongs.forEach((s) => onlineList.appendChild(renderOnlineFavRow(s, "netease")));
        qqSongs.forEach((s) => onlineList.appendChild(renderOnlineFavRow(s, "qq")));
        kugouSongs.forEach((s) => onlineList.appendChild(renderOnlineFavRow(s, "kugou")));
        youtubeSongs.forEach((s) => onlineList.appendChild(renderOnlineFavRow(s, "youtube")));
        spotifySongs.forEach((s) => onlineList.appendChild(renderOnlineFavRow(s, "spotify")));
      } else {
        onlineSection.style.display = "none";
        localTitle.style.display = "none";
      }
      if (localItems.length === 0 && onlineCount === 0) {
        favoritesEmpty.style.display = "flex";
        return;
      }
      favoritesEmpty.style.display = "none";
      localItems.forEach((it) => {
        const idx = playlistData.indexOf(it);
        favoritesList.appendChild(buildSongRow(it, idx));
      });
    }
    function shufflePlayAll() {
      if (playlistData.length === 0) return;
      playMode = "shuffle";
      updateModeBtn();
      playSong(Math.floor(Math.random() * playlistData.length));
    }
    function escapeHtml(s) {
      const div = document.createElement("div");
      div.textContent = s;
      return div.innerHTML;
    }
    let currentAlbumKey = null;
    function groupAlbums() {
      const map = /* @__PURE__ */ new Map();
      playlistData.forEach((item, idx) => {
        const album = item.meta && item.meta.album || (item.cue ? item.cueAlbum || "\u672A\u77E5\u4E13\u8F91" : "\u672A\u77E5\u4E13\u8F91");
        const artist = item.meta && item.meta.artist || (item.cue ? item.cueArtist || "\u672A\u77E5\u6B4C\u624B" : "\u672A\u77E5\u6B4C\u624B");
        const key = `${album}__${artist}`;
        if (!map.has(key)) map.set(key, { key, album, artist, items: [] });
        map.get(key).items.push({ item, idx });
      });
      const groups = [...map.values()];
      groups.sort((a, b) => {
        if (a.album === "\u672A\u77E5\u4E13\u8F91" && b.album !== "\u672A\u77E5\u4E13\u8F91") return 1;
        if (b.album === "\u672A\u77E5\u4E13\u8F91" && a.album !== "\u672A\u77E5\u4E13\u8F91") return -1;
        return a.album.localeCompare(b.album, "zh-CN");
      });
      return groups;
    }
    function renderAlbumGrid() {
      currentAlbumKey = null;
      $2("album-grid-wrap").style.display = "block";
      $2("album-detail").style.display = "none";
      const grid = $2("album-grid");
      const groups = groupAlbums();
      $2("album-count").textContent = `${groups.length} \u5F20\u4E13\u8F91`;
      if (groups.length === 0) {
        grid.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg><p>\u6682\u65E0\u4E13\u8F91</p></div>';
        return;
      }
      grid.innerHTML = "";
      groups.forEach((g) => {
        const coverItem = g.items.find((x) => x.item.meta && x.item.meta.coverUrl);
        const cover = coverItem ? `<img src="${coverItem.item.meta.coverUrl}" alt="">` : `<img src="default_cover.png" alt="" class="default-cover">`;
        const card = document.createElement("div");
        card.className = "album-card";
        card.innerHTML = `
          <div class="album-card-cover">
            ${cover}
            <div class="album-play-hint">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            </div>
          </div>
          <div class="album-card-title">${escapeHtml(g.album)}</div>
          <div class="album-card-artist">${escapeHtml(g.artist)} \xB7 ${g.items.length} \u9996</div>`;
        card.addEventListener("click", () => showAlbumDetail(g.key));
        grid.appendChild(card);
      });
    }
    function showAlbumDetail(key) {
      const groups = groupAlbums();
      const g = groups.find((x) => x.key === key);
      if (!g) {
        renderAlbumGrid();
        return;
      }
      currentAlbumKey = key;
      $2("album-grid-wrap").style.display = "none";
      const detail = $2("album-detail");
      detail.style.display = "block";
      $2("album-detail-title").textContent = g.album;
      $2("album-detail-count").textContent = `${g.artist} \xB7 ${g.items.length} \u9996\u6B4C\u66F2`;
      const list = $2("album-detail-list");
      list.innerHTML = "";
      g.items.forEach(({ item, idx }) => {
        list.appendChild(buildSongRow(item, idx));
      });
    }
    const homeSearchInput = $2("home-search-input");
    const homeSuggestions = $2("home-suggestions");
    const searchPageInput = $2("search-page-input");
    const searchPageSuggestions = $2("search-page-suggestions");
    let currentSearchQuery = "";
    let allSearchResults = [];
    let officialSearchErrors = {};
    let currentSearchPage = 1;
    const SEARCH_PAGE_SIZE = 40;
    let currentPlatformFilter = "all";
    function searchSongs(q) {
      const query = (q || "").trim().toLowerCase();
      if (!query) return [];
      return playlistData.filter((item) => {
        const title = (item.meta && item.meta.title || item.name).toLowerCase();
        const artist = (item.meta && item.meta.artist || "").toLowerCase();
        const album = (item.meta && item.meta.album || "").toLowerCase();
        return title.includes(query) || artist.includes(query) || album.includes(query);
      });
    }
    function fillSuggestions(container, q) {
      const matches = searchSongs(q);
      if (matches.length === 0) {
        container.innerHTML = '<div class="suggest-empty">\u6CA1\u6709\u5339\u914D\u7684\u6B4C\u66F2\uFF0C\u56DE\u8F66\u67E5\u770B\u7ED3\u679C</div>';
      } else {
        container.innerHTML = matches.slice(0, 6).map((item) => {
          const realIdx = playlistData.indexOf(item);
          const title = item.meta && item.meta.title || item.name;
          const artist = item.meta && item.meta.artist || "\u672A\u77E5\u6B4C\u624B";
          const cover = item.meta && item.meta.coverUrl ? `<img src="${item.meta.coverUrl}" alt="">` : `<img src="default_cover.png" alt="" class="default-cover">`;
          return `<div class="suggest-item" data-idx="${realIdx}">
            <div class="s-cover">${cover}</div>
            <div class="s-info">
              <div class="s-title">${escapeHtml(title)}</div>
              <div class="s-artist">${escapeHtml(artist)}</div>
            </div>
          </div>`;
        }).join("");
      }
      container.classList.add("show");
    }
    function setupSearchBox(inputEl, suggestEl, barSelector) {
      inputEl.addEventListener("input", () => {
        const q = inputEl.value.trim();
        if (!q) {
          suggestEl.classList.remove("show");
          return;
        }
        fillSuggestions(suggestEl, q);
      });
      inputEl.addEventListener("focus", () => {
        const q = inputEl.value.trim();
        if (q) fillSuggestions(suggestEl, q);
      });
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          const q = inputEl.value.trim();
          if (q) {
            suggestEl.classList.remove("show");
            inputEl.blur();
            showSearchResults(q);
          }
        } else if (e.key === "Escape") {
          suggestEl.classList.remove("show");
          inputEl.blur();
        }
      });
      suggestEl.addEventListener("mousedown", (e) => {
        const itemEl = e.target.closest(".suggest-item");
        if (!itemEl) return;
        e.preventDefault();
        const idx = parseInt(itemEl.dataset.idx, 10);
        suggestEl.classList.remove("show");
        if (!isNaN(idx)) playSong(idx);
      });
      document.addEventListener("mousedown", (e) => {
        if (suggestEl.classList.contains("show") && !e.target.closest(barSelector)) {
          suggestEl.classList.remove("show");
        }
      });
    }
    async function isServerMode() {
      const api = window.electronAPI || {};
      if (!api.serverGetProfile || !api.serverRequest) return false;
      try {
        return (await api.serverGetProfile() || {}).mode === "server";
      } catch {
        return false;
      }
    }
    async function remoteSearch(provider, query) {
      const api = window.electronAPI || {};
      if (!await isServerMode()) {
        if (provider === "netease") return electronAPI.neteaseSearch(query);
        if (provider === "qq") return electronAPI.qqSearch(query);
        if (provider === "kugou") return electronAPI.kugouSearch(query);
        return [];
      }
      const r = await api.serverRequest({
        path: `/api/v1/providers/${provider}/search?q=${encodeURIComponent(query)}&limit=30`
      });
      return r.status === 200 && r.data && Array.isArray(r.data.tracks) ? r.data.tracks : [];
    }
    async function remoteResolve(provider, id, extra = {}) {
      const r = await window.electronAPI.serverRequest({
        path: `/api/v1/providers/${provider}/resolve`,
        method: "POST",
        body: { id, ...extra }
      });
      return r.status === 200 ? r.data : null;
    }
    async function remoteLyrics(provider, id) {
      const r = await window.electronAPI.serverRequest({
        path: `/api/v1/providers/${provider}/lyrics?id=${encodeURIComponent(id)}`
      });
      return r.status === 200 ? r.data : null;
    }
    function showSearchResults(q) {
      const query = (q || "").trim();
      if (!query) return;
      currentSearchQuery = query;
      currentSearchPage = 1;
      const activeBtn = document.querySelector("#search-platform-buttons .pf-btn.active");
      currentPlatformFilter = activeBtn ? activeBtn.dataset.source : "all";
      allSearchResults = [];
      officialSearchErrors = {};
      const localMatches = searchSongs(query);
      views.show("search");
      homeSearchInput.value = query;
      searchPageInput.value = query;
      searchTitle.textContent = `\u641C\u7D22\u201C${query}\u201D`;
      searchResultsList.innerHTML = "";
      const buildSearchRow = (item, opts) => {
        const row = buildSongRow(item, opts.realIdx);
        const num = row.querySelector(".pl-num");
        if (num) num.remove();
        const badge = document.createElement("span");
        badge.className = "src-badge src-" + opts.source;
        badge.textContent = {
          local: "\u672C\u5730",
          netease: "\u7F51\u6613\u4E91",
          qq: "QQ",
          kugou: "\u9177\u72D7",
          youtube: "YouTube",
          spotify: "Spotify"
        }[opts.source];
        const info = row.querySelector(".pl-info");
        if (info) {
          const title = info.querySelector(".pl-title");
          if (title) title.insertBefore(badge, title.firstChild);
        }
        if (opts.source !== "local") {
          row.style.cursor = "pointer";
          row.addEventListener("click", () => {
            if (opts.source === "netease") playNeteaseSong(opts.song);
            else if (opts.source === "qq") playQqSong(opts.song);
            else if (opts.source === "kugou") playKugouSong(opts.song);
            else playOfficialSong(opts.source, opts.song);
          });
          const s = opts.song;
          const isNeteaseVip = opts.source === "netease" && (s.fee === 1 || s.fee === 8);
          const isQqVip = opts.source === "qq" && s.vip;
          const isKugouVip = opts.source === "kugou" && s.vip;
          const isKugouPaid = opts.source === "kugou" && s.paid;
          if (isNeteaseVip || isQqVip || isKugouVip || isKugouPaid) {
            const vip = document.createElement("span");
            vip.style.cssText = "display:inline-block;margin-left:6px;padding:1px 5px;font-size:10px;border-radius:3px;font-weight:600;vertical-align:middle;";
            if (opts.source === "netease" && s.fee === 8) {
              vip.textContent = "\u4E13\u8F91";
              vip.style.background = "linear-gradient(135deg,#f7b500,#ff6b00)";
              vip.style.color = "#fff";
            } else if (isKugouPaid) {
              vip.textContent = "\u4ED8\u8D39";
              vip.style.background = "linear-gradient(135deg,#f7b500,#ff6b00)";
              vip.style.color = "#fff";
            } else {
              vip.textContent = "VIP";
              vip.style.background = "linear-gradient(135deg,#c6a06b,#8b6914)";
              vip.style.color = "#fff";
            }
            const title = info.querySelector(".pl-title");
            if (title) title.appendChild(vip);
          }
        }
        return row;
      };
      function renderSearchResults() {
        const filtered = currentPlatformFilter === "all" ? allSearchResults : allSearchResults.filter((r) => r.source === currentPlatformFilter);
        const totalPages = Math.max(1, Math.ceil(filtered.length / SEARCH_PAGE_SIZE));
        if (currentSearchPage > totalPages) currentSearchPage = totalPages;
        const start = (currentSearchPage - 1) * SEARCH_PAGE_SIZE;
        const pageItems = filtered.slice(start, start + SEARCH_PAGE_SIZE);
        searchResultsList.innerHTML = "";
        const groups = { local: [], netease: [], qq: [], kugou: [], youtube: [], spotify: [] };
        pageItems.forEach((r) => groups[r.source].push(r));
        const sourceLabels = {
          local: "\u672C\u5730\u6B4C\u66F2",
          netease: "\u7F51\u6613\u4E91\u97F3\u4E50",
          qq: "QQ\u97F3\u4E50",
          kugou: "\u9177\u72D7\u97F3\u4E50",
          youtube: "YouTube \u97F3\u4E50\u89C6\u9891",
          spotify: "Spotify"
        };
        for (const src of ["local", "netease", "qq", "kugou", "youtube", "spotify"]) {
          if (groups[src].length === 0) continue;
          const header = document.createElement("div");
          header.className = "search-section-label";
          header.textContent = `${sourceLabels[src]} (${groups[src].length})`;
          searchResultsList.appendChild(header);
          groups[src].forEach((r) => {
            searchResultsList.appendChild(buildSearchRow(r.item, { source: r.source, realIdx: r.realIdx, song: r.song }));
          });
        }
        if (pageItems.length === 0) {
          const msg = officialSearchErrors[currentPlatformFilter] || "\u65E0\u641C\u7D22\u7ED3\u679C";
          searchResultsList.innerHTML = "";
          const empty = document.createElement("div");
          empty.style.cssText = "padding:40px;text-align:center;color:var(--text-muted);";
          empty.textContent = msg;
          searchResultsList.appendChild(empty);
        }
        const pagination = $2("search-pagination");
        if (filtered.length > SEARCH_PAGE_SIZE) {
          pagination.style.display = "flex";
          $2("search-page-info").textContent = `\u7B2C ${currentSearchPage} / ${totalPages} \u9875\uFF08\u5171 ${filtered.length} \u6761\uFF09`;
          $2("search-prev-page").disabled = currentSearchPage <= 1;
          $2("search-next-page").disabled = currentSearchPage >= totalPages;
        } else {
          pagination.style.display = "none";
        }
        const counts = { local: 0, netease: 0, qq: 0, kugou: 0, youtube: 0, spotify: 0 };
        allSearchResults.forEach((r) => counts[r.source]++);
        searchCount.textContent = Object.entries(counts).map(([src, count]) => `${{ local: "\u672C\u5730", netease: "\u7F51\u6613\u4E91", qq: "QQ", kugou: "\u9177\u72D7", youtube: "YouTube", spotify: "Spotify" }[src]} ${count}`).join(" \xB7 ");
      }
      localMatches.forEach((item) => {
        allSearchResults.push({ source: "local", item, realIdx: playlistData.indexOf(item), song: null });
      });
      window._renderSearchPage = renderSearchResults;
      renderSearchResults();
      (async () => {
        try {
          const neSongs = await remoteSearch("netease", query);
          neSongs.forEach((s) => {
            allSearchResults.push({
              source: "netease",
              item: { path: "netease:" + s.id, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover } },
              realIdx: -1,
              song: s
            });
          });
          renderSearchResults();
        } catch (e) {
        }
      })();
      (async () => {
        try {
          const qqSongs = await remoteSearch("qq", query);
          if (currentSearchQuery !== query) return;
          qqSongs.forEach((s) => {
            allSearchResults.push({
              source: "qq",
              item: { path: "qq:" + s.songmid, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover } },
              realIdx: -1,
              song: s
            });
          });
          renderSearchResults();
        } catch (e) {
        }
      })();
      (async () => {
        try {
          const kugouSongs = await remoteSearch("kugou", query);
          if (currentSearchQuery !== query) return;
          kugouSongs.forEach((s) => {
            allSearchResults.push({
              source: "kugou",
              item: { path: "kugou:" + s.hash, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover, duration: s.duration } },
              realIdx: -1,
              song: s
            });
          });
          renderSearchResults();
        } catch (e) {
        }
      })();
      for (const source of ["youtube", "spotify"]) {
        (async () => {
          try {
            const songs = await (source === "youtube" ? electronAPI.youtubeSearch(query) : electronAPI.spotifySearch(query));
            if (currentSearchQuery !== query) return;
            songs.forEach((s) => allSearchResults.push({
              source,
              item: {
                path: source + ":" + s.id,
                name: s.name,
                meta: {
                  title: s.name,
                  artist: s.artist,
                  album: s.album,
                  coverUrl: s.cover,
                  duration: s.duration
                }
              },
              realIdx: -1,
              song: s
            }));
          } catch (e) {
            if (currentSearchQuery !== query) return;
            officialSearchErrors[source] = String(e.message || e).replace(/^Error(?::| invoking remote method[^:]*:)\s*/, "");
          }
          renderSearchResults();
        })();
      }
    }
    const platformBtns = document.querySelectorAll("#search-platform-buttons .pf-btn");
    platformBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        platformBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentPlatformFilter = btn.dataset.source;
        currentSearchPage = 1;
        if (window._renderSearchPage) window._renderSearchPage();
      });
    });
    if ($2("search-pagination")) {
      $2("search-prev-page").addEventListener("click", () => {
        if (currentSearchPage > 1) {
          currentSearchPage--;
          if (window._renderSearchPage) window._renderSearchPage();
        }
      });
      $2("search-next-page").addEventListener("click", () => {
        const filtered = currentPlatformFilter === "all" ? allSearchResults : allSearchResults.filter((r) => r.source === currentPlatformFilter);
        const totalPages = Math.max(1, Math.ceil(filtered.length / SEARCH_PAGE_SIZE));
        if (currentSearchPage < totalPages) {
          currentSearchPage++;
          if (window._renderSearchPage) window._renderSearchPage();
        }
      });
    }
    setupSearchBox(homeSearchInput, homeSuggestions, "#home-search-bar");
    setupSearchBox(searchPageInput, searchPageSuggestions, "#search-page-bar");
    function requestMetaForFile(filePath, index) {
      if (index < 0 || index >= playlistData.length) return;
      if (playlistData[index].meta) return;
      playlistData[index]._loading = true;
      pendingMetaRequests++;
      metaTotal++;
      updateMetaProgress();
      refreshVirtualRowByRealIdx(index);
      window.electronAPI.requestSongInfo(filePath);
    }
    function requestMetaForAll() {
      if (!allowBulkScrape) return;
      playlistData.forEach((item, idx) => {
        if (item.cue) return;
        if (!item.meta && !item._loading) {
          requestMetaForFile(item.path, idx);
        }
      });
    }
    async function loadPreviewAll() {
      try {
        previewFolderPath.textContent = musicDirs.length === 0 ? "\u5C1A\u672A\u6DFB\u52A0\u97F3\u4E50\u6587\u4EF6\u5939" : musicDirs.length === 1 ? musicDirs[0] : `\u5DF2\u6DFB\u52A0 ${musicDirs.length} \u4E2A\u6587\u4EF6\u5939`;
        showLoading(true);
        if (musicDirs.length === 0) {
          previewList.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 40px 0;">\u8BF7\u5148\u5728\u300C\u97F3\u4E50\u6587\u4EF6\u5939\u7BA1\u7406\u300D\u4E2D\u6DFB\u52A0\u6587\u4EF6\u5939</div>';
          previewMore.textContent = "";
          return;
        }
        const results = await Promise.all(musicDirs.map((d) => window.electronAPI.previewFolder(d)));
        const files = [];
        results.forEach((result, i) => {
          if (result.error) return;
          result.files.forEach((f) => {
            files.push({ ...f, folder: musicDirs.length > 1 ? path_basename(musicDirs[i]) : null });
          });
        });
        const total = results.reduce((sum, r) => sum + (r.total || 0), 0);
        if (files.length === 0) {
          previewList.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 40px 0;">\u6587\u4EF6\u5939\u5185\u6CA1\u6709\u97F3\u9891\u6587\u4EF6</div>';
          previewMore.textContent = "";
          return;
        }
        previewList.innerHTML = "";
        files.forEach((file, idx) => {
          const row = document.createElement("div");
          row.style.cssText = "display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 6px; cursor: pointer; transition: background 0.1s;";
          row.addEventListener("mouseover", () => {
            row.style.background = "var(--surface-2)";
          });
          row.addEventListener("mouseout", () => {
            row.style.background = "transparent";
          });
          const num = document.createElement("span");
          num.style.cssText = "width: 20px; font-size: 12px; color: var(--text-muted); text-align: right; flex-shrink: 0;";
          num.textContent = idx + 1;
          const info = document.createElement("div");
          info.style.cssText = "flex: 1; min-width: 0;";
          const name = document.createElement("div");
          name.style.cssText = "font-size: 13px; font-weight: 500; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
          name.textContent = file.name;
          info.appendChild(name);
          if (file.folder) {
            const folderTag = document.createElement("div");
            folderTag.style.cssText = "font-size: 11px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
            folderTag.textContent = file.folder;
            info.appendChild(folderTag);
          }
          const ext = document.createElement("span");
          ext.style.cssText = "font-size: 11px; color: var(--text-muted); flex-shrink: 0;";
          ext.textContent = file.ext;
          row.appendChild(num);
          row.appendChild(info);
          row.appendChild(ext);
          row.addEventListener("click", () => playSongFromPreview(file.path));
          previewList.appendChild(row);
        });
        previewMore.textContent = `\u5171 ${total} \u9996\u6B4C\u66F2`;
      } catch (err) {
        console.error("\u9884\u89C8\u52A0\u8F7D\u5931\u8D25:", err);
        previewList.innerHTML = `
          <div style="text-align: center; color: #ef4444; padding: 40px 0;">
            <div>\u9884\u89C8\u52A0\u8F7D\u5931\u8D25</div>
          </div>
        `;
      } finally {
        showLoading(false);
      }
    }
    function path_basename(p) {
      if (!p) return "";
      const norm = p.replace(/[\\/]+$/, "");
      const i = Math.max(norm.lastIndexOf("\\"), norm.lastIndexOf("/"));
      return i >= 0 ? norm.slice(i + 1) : norm;
    }
    function playSongFromPreview(filePath) {
      const index = playlistData.findIndex((item) => songKey(item) === filePath || item.path === filePath);
      if (index >= 0) {
        playSong(index);
        showPlayerView();
      }
    }
    function updatePlayerBarVisibility() {
      playerBar.classList.toggle("visible", currentIndex >= 0);
    }
    function applyLocalItemUI(index, { switchView = false } = {}) {
      const item = playlistData[index];
      if (!item) return;
      const meta = item.meta;
      currentIndex = index;
      currentOnlineMeta = null;
      onlineQueue = null;
      updatePlayerBarVisibility();
      pushRecent(index);
      if (switchView) {
        showPlayerView();
        playerPlaceholder.style.display = "none";
        playerContent.classList.add("show");
      }
      renderPlaylist(currentFilter);
      setCover(meta ? meta.coverUrl : null);
      const title = meta ? meta.title : item.cue ? item.cueTitle || item.name : item.name;
      const artist = meta ? meta.artist : item.cue ? item.cueArtist || "\u2014" : "\u2014";
      const album = meta ? meta.album : item.cue ? item.cueAlbum || "\u2014" : "\u2014";
      songTitle.textContent = title;
      songArtist.textContent = artist;
      songAlbum.textContent = album;
      barSongTitle.textContent = title;
      barSongArtist.textContent = artist;
      fsSongTitle.textContent = title;
      fsSongArtist.textContent = artist;
      updateMediaSessionMeta({ title, artist, album, cover: meta ? meta.coverUrl : null });
      player.emitTrack({ title, artist, album, source: "local" });
      startPlayEvent({
        key: songKey(item),
        title,
        artist,
        album,
        duration: meta && meta.duration ? meta.duration : 0,
        src: "local",
        fmt: meta && meta.format || (item.path ? item.path.split(".").pop().toUpperCase() : ""),
        br: meta && meta.bitrate || 0,
        cv: meta && meta.coverUrl || ""
      });
      updateFavUI(songKey(item));
      if (meta && meta.lyrics && meta.lyrics.syncedLyrics) {
        lyricsData = mergeLyricsTranslation(meta.lyrics.syncedLyrics, meta.lyrics.translationLyrics);
        renderFullscreenLyrics();
      } else if (meta && meta.lyrics && meta.lyrics.plainLyrics) {
        lyricsData = [];
        renderFullscreenLyricsPlain(meta.lyrics.plainLyrics, meta.lyrics.translationLyrics);
      } else {
        lyricsData = [];
        renderFullscreenLyricsEmpty();
      }
      if (!item.cue && !meta && !item._loading) {
        requestMetaForFile(item.path, index);
      }
    }
    function advanceLocalTrack(index) {
      if (index < 0 || index >= playlistData.length) return;
      resetAb();
      engineTime = cueStartOf(playlistData[index]);
      applyLocalItemUI(index, { switchView: false });
      preloadNextIntoEngine();
    }
    async function playSong(index) {
      if (index < 0 || index >= playlistData.length) return;
      ++onlinePlaySeq;
      await stopOfficialPlayback();
      if (fsMvVideo.classList.contains("show") && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains("show")) {
        fsMvVideo.classList.remove("show");
        hideMvBar();
        fsLyrics.classList.remove("mv-mode");
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = "";
      } else if (fsMvVideo.getAttribute("src")) {
        destroyMvPlayback();
        closeMvPicker();
      }
      if (currentIndex >= 0 && currentIndex !== index) {
        saveCurrentPosition(playTime(), playDuration());
        persistPositions();
      }
      currentIndex = index;
      resetAb();
      const item = playlistData[index];
      const meta = item.meta;
      const cueDur = item.cue ? (cueEndOf(item) ?? 0) - cueStartOf(item) || 0 : 0;
      const resumeRel = getSavedPosition(songKey(item), cueDur);
      await stopEngine();
      audio.pause();
      const engineOk = bpCfg.enabled && item.path && await startEnginePlayback(item, { resumeRel });
      if (!engineOk) {
        engineActive = false;
        prepareHtml5Playback();
        audio.removeAttribute("crossorigin");
        if (meta && meta.fileUrl) {
          audio.src = meta.fileUrl;
        } else {
          audio.src = `file:///${encodeURI(item.path.replace(/\\/g, "/"))}`;
        }
        const cueOff = item.cue ? cueStartOf(item) : 0;
        const seekTo = cueOff + (resumeRel || 0);
        if (seekTo > 0) {
          const doSeek = () => {
            try {
              audio.currentTime = seekTo;
            } catch {
            }
          };
          if (audio.readyState >= 1) doSeek();
          audio.addEventListener("loadedmetadata", doSeek, { once: true });
        }
        audio.load();
        audio.play().then(() => {
          isPlaying = true;
          updatePlayBtn();
        }).catch((err) => {
          console.warn("\u64AD\u653E\u5931\u8D25:", err);
          isPlaying = false;
          updatePlayBtn();
        });
      }
      applyLocalItemUI(index, { switchView: true });
    }
    let youtubePlayer = null;
    let youtubeApiPromise = null;
    function ensureYoutubeApi() {
      if (window.YT?.Player) return Promise.resolve();
      if (!youtubeApiPromise) youtubeApiPromise = new Promise((resolve, reject) => {
        window.onYouTubeIframeAPIReady = resolve;
        const script = document.createElement("script");
        script.src = "https://www.youtube.com/iframe_api";
        script.onerror = () => reject(new Error("YouTube \u64AD\u653E\u5668\u52A0\u8F7D\u5931\u8D25"));
        document.head.appendChild(script);
      });
      return youtubeApiPromise;
    }
    async function stopOfficialPlayback() {
      const previous = activeOfficialSource;
      activeOfficialSource = null;
      if (officialPoll) {
        clearInterval(officialPoll);
        officialPoll = null;
      }
      if (youtubePlayer) {
        youtubePlayer.destroy();
        youtubePlayer = null;
      }
      $2("youtube-player-host").replaceChildren();
      $2("youtube-player-host").classList.remove("active");
      playerContent.classList.remove("youtube-active");
      if (previous === "spotify") await electronAPI.spotifyControl("pause").catch(() => {
      });
    }
    async function playOfficialSong(source, song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopEngine();
      await stopOfficialPlayback();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) onlineQueue = { platform: source, songs: [song], index: 0, history: [0] };
      currentOnlineMeta = { name: song.name, source, song };
      activeOfficialSource = source;
      officialTime = 0;
      officialDuration = song.duration || 0;
      isPlaying = false;
      updatePlayBtn();
      showPlayerView();
      playerBar.classList.add("visible");
      playerPlaceholder.style.display = "none";
      playerContent.classList.add("show");
      setCover(song.cover || null);
      songTitle.textContent = barSongTitle.textContent = fsSongTitle.textContent = song.name;
      songArtist.textContent = barSongArtist.textContent = fsSongArtist.textContent = song.artist || "\u2014";
      songAlbum.textContent = song.album || "\u2014";
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover });
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      updateCurrentFavUI();
      if (source === "youtube") {
        const host2 = $2("youtube-player-host");
        const slot = document.createElement("div");
        host2.replaceChildren(slot);
        host2.classList.add("active");
        playerContent.classList.add("youtube-active");
        try {
          await ensureYoutubeApi();
          if (token !== onlinePlaySeq) return;
          youtubePlayer = new YT.Player(slot, {
            width: "480",
            height: "270",
            videoId: song.id,
            playerVars: { autoplay: 1, playsinline: 1 },
            events: {
              onReady: (e) => {
                e.target.setVolume(Math.round(Number(volumeSlider.value) * 100));
                e.target.playVideo();
              },
              onStateChange: (e) => {
                if (activeOfficialSource !== "youtube") return;
                if (e.data === YT.PlayerState.ENDED) {
                  if (playMode === "single") e.target.seekTo(0, true);
                  else playNext();
                } else if (e.data === YT.PlayerState.PLAYING || e.data === YT.PlayerState.PAUSED) {
                  isPlaying = e.data === YT.PlayerState.PLAYING;
                  updatePlayBtn();
                }
              },
              onError: (e) => {
                barSongTitle.textContent = song.name + "\uFF08YouTube \u65E0\u6CD5\u5D4C\u5165\u64AD\u653E\uFF09";
                console.warn("YouTube \u64AD\u653E\u5931\u8D25:", e.data);
              }
            }
          });
          officialPoll = setInterval(() => {
            if (activeOfficialSource !== "youtube" || !youtubePlayer?.getCurrentTime) return;
            officialTime = youtubePlayer.getCurrentTime() || 0;
            officialDuration = youtubePlayer.getDuration() || 0;
            updateProgress();
          }, 1e3);
        } catch (e) {
          barSongTitle.textContent = song.name + "\uFF08\u64AD\u653E\u5668\u52A0\u8F7D\u5931\u8D25\uFF09";
          console.warn(e);
        }
      } else {
        try {
          await electronAPI.spotifyControl("play", song.uri);
          if (token !== onlinePlaySeq) return;
          isPlaying = true;
          updatePlayBtn();
          officialPoll = setInterval(async () => {
            if (activeOfficialSource !== "spotify") return;
            try {
              const state2 = await electronAPI.spotifyControl("state");
              if (!state2 || state2.item?.id !== song.id) return;
              officialTime = (state2.progress_ms || 0) / 1e3;
              officialDuration = (state2.item.duration_ms || 0) / 1e3;
              isPlaying = !!state2.is_playing;
              updatePlayBtn();
              updateProgress();
            } catch (e) {
              console.warn("Spotify \u72B6\u6001\u83B7\u53D6\u5931\u8D25:", e);
            }
          }, 2500);
        } catch (e) {
          barSongTitle.textContent = song.name + "\uFF08\u8BF7\u5148\u6253\u5F00 Spotify \u64AD\u653E\u8BBE\u5907\uFF09";
          console.warn("Spotify \u64AD\u653E\u5931\u8D25:", e);
        }
      }
    }
    async function playNeteaseSong(song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopOfficialPlayback();
      await stopEngine();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      if (fsMvVideo.classList.contains("show") && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains("show")) {
        fsMvVideo.classList.remove("show");
        hideMvBar();
        fsLyrics.classList.remove("mv-mode");
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = "";
      } else if (fsMvVideo.getAttribute("src")) {
        destroyMvPlayback();
        closeMvPicker();
      }
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) {
        onlineQueue = { platform: "netease", songs: [song], index: 0, history: [0] };
      }
      currentOnlineMeta = { name: song.name, source: "netease", song };
      showPlayerView();
      playerBar.classList.add("visible");
      playerPlaceholder.style.display = "none";
      playerContent.classList.add("show");
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || "\u2014";
      songAlbum.textContent = song.album || "\u2014";
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || "\u2014";
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || "\u2014";
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      startPlayEvent({
        key: "netease:" + song.id,
        title: song.name,
        artist: song.artist || "",
        album: song.album || "",
        duration: song.duration || 0,
        src: "netease",
        fmt: "\u6D41\u5A92\u4F53",
        br: 0,
        cv: song.cover || ""
      });
      updateCurrentFavUI();
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      (song._viaServer ? remoteLyrics("netease", song.id) : electronAPI.neteaseLyric(song.id)).then((lyr) => {
        if (token !== onlinePlaySeq) return;
        if (!lyr) return;
        if (lyr.syncedLyrics) {
          lyricsData = mergeLyricsTranslation(lyr.syncedLyrics, lyr.translationLyrics);
          renderFullscreenLyrics();
        } else if (lyr.plainLyrics) {
          lyricsData = [];
          renderFullscreenLyricsPlain(lyr.plainLyrics, lyr.translationLyrics);
        }
      }).catch(() => {
      });
      renderPlaylist(currentFilter);
      const res = await (song._viaServer ? remoteResolve("netease", song.id) : electronAPI.neteaseSongUrl(song.id));
      if (token !== onlinePlaySeq) return;
      if (!res || !res.url) {
        barSongTitle.textContent = song.name + "\uFF08\u65E0\u6CD5\u64AD\u653E\uFF0C\u53EF\u80FD\u9700\u8981\u767B\u5F55\uFF09";
        return;
      }
      prepareHtml5Playback();
      audio.crossOrigin = "anonymous";
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return;
        isPlaying = true;
        updatePlayBtn();
      }).catch((err) => {
        if (token !== onlinePlaySeq) return;
        console.warn("\u7F51\u6613\u4E91\u64AD\u653E\u5931\u8D25:", err);
        isPlaying = false;
        updatePlayBtn();
      });
    }
    async function playQqSong(song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopOfficialPlayback();
      await stopEngine();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      if (fsMvVideo.classList.contains("show") && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains("show")) {
        fsMvVideo.classList.remove("show");
        hideMvBar();
        fsLyrics.classList.remove("mv-mode");
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = "";
      } else if (fsMvVideo.getAttribute("src")) {
        destroyMvPlayback();
        closeMvPicker();
      }
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) {
        onlineQueue = { platform: "qq", songs: [song], index: 0, history: [0] };
      }
      currentOnlineMeta = { name: song.name, source: "qq", song };
      showPlayerView();
      playerBar.classList.add("visible");
      playerPlaceholder.style.display = "none";
      playerContent.classList.add("show");
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || "\u2014";
      songAlbum.textContent = song.album || "\u2014";
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || "\u2014";
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || "\u2014";
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      startPlayEvent({
        key: "qq:" + song.songmid,
        title: song.name,
        artist: song.artist || "",
        album: song.album || "",
        duration: song.duration || 0,
        src: "qq",
        fmt: "\u6D41\u5A92\u4F53",
        br: 0,
        cv: song.cover || ""
      });
      updateCurrentFavUI();
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      (song._viaServer ? remoteLyrics("qq", song.songmid || song.id) : electronAPI.qqLyric(song.songmid)).then((lr) => {
        if (token !== onlinePlaySeq) return;
        if (lr && lr.lyric) {
          lyricsData = mergeLyricsTranslation(lr.lyric, lr.trans);
          renderFullscreenLyrics();
        }
      }).catch(() => {
      });
      const res = await (song._viaServer ? remoteResolve("qq", song.songmid || song.id) : electronAPI.qqSongUrl(song.songmid));
      if (token !== onlinePlaySeq) return;
      if (!res || !res.url) {
        barSongTitle.textContent = song.name + "\uFF08\u65E0\u6CD5\u64AD\u653E\uFF0CVIP \u6B4C\u66F2\u6216\u9700\u767B\u5F55\uFF09";
        return;
      }
      prepareHtml5Playback();
      audio.crossOrigin = "anonymous";
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return;
        isPlaying = true;
        updatePlayBtn();
      }).catch((err) => {
        if (token !== onlinePlaySeq) return;
        console.warn("QQ\u97F3\u4E50\u64AD\u653E\u5931\u8D25:", err);
        isPlaying = false;
        updatePlayBtn();
      });
    }
    async function playKugouSong(song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopOfficialPlayback();
      await stopEngine();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      if (fsMvVideo.classList.contains("show") && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains("show")) {
        fsMvVideo.classList.remove("show");
        hideMvBar();
        fsLyrics.classList.remove("mv-mode");
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = "";
      } else if (fsMvVideo.getAttribute("src")) {
        destroyMvPlayback();
        closeMvPicker();
      }
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) onlineQueue = { platform: "kugou", songs: [song], index: 0, history: [0] };
      currentOnlineMeta = { name: song.name, source: "kugou", song };
      showPlayerView();
      playerBar.classList.add("visible");
      playerPlaceholder.style.display = "none";
      playerContent.classList.add("show");
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || "\u2014";
      songAlbum.textContent = song.album || "\u2014";
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || "\u2014";
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || "\u2014";
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      startPlayEvent({
        key: "kugou:" + song.hash,
        title: song.name,
        artist: song.artist || "",
        album: song.album || "",
        duration: song.duration || 0,
        src: "kugou",
        fmt: "\u6D41\u5A92\u4F53",
        br: 0,
        cv: song.cover || ""
      });
      updateCurrentFavUI();
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      const res = await (song._viaServer ? remoteResolve("kugou", song.hash || song.id, { albumId: song.albumId }) : electronAPI.kugouSongUrl(song.hash, song.albumId));
      if (token !== onlinePlaySeq) return;
      if (!res || !res.url) {
        const reason = song.paid ? "\u9177\u72D7\u6570\u5B57\u4E13\u8F91/\u4ED8\u8D39\u5355\u66F2\uFF0C\u9700\u5728\u9177\u72D7\u8D2D\u4E70\u540E\u64AD\u653E\uFF08VIP \u4F1A\u5458\u4E0D\u5305\u542B\uFF09" : res && res.message || "\u65E0\u6CD5\u64AD\u653E\uFF0CVIP \u6B4C\u66F2\u6216\u9700\u767B\u5F55";
        barSongTitle.textContent = song.name + "\uFF08" + reason + "\uFF09";
        return;
      }
      prepareHtml5Playback();
      audio.crossOrigin = "anonymous";
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return;
        isPlaying = true;
        updatePlayBtn();
      }).catch((err) => {
        if (token !== onlinePlaySeq) return;
        console.warn("\u9177\u72D7\u97F3\u4E50\u64AD\u653E\u5931\u8D25:", err);
        isPlaying = false;
        updatePlayBtn();
      });
    }
    function togglePlay() {
      if (activeOfficialSource === "youtube") {
        if (!youtubePlayer) return;
        if (isPlaying) youtubePlayer.pauseVideo();
        else youtubePlayer.playVideo();
        return;
      }
      if (activeOfficialSource === "spotify") {
        electronAPI.spotifyControl(isPlaying ? "pause" : "resume").then(() => {
          isPlaying = !isPlaying;
          updatePlayBtn();
        }).catch((e) => console.warn("Spotify \u63A7\u5236\u5931\u8D25:", e));
        return;
      }
      if (webEqCtx && webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
      });
      if (currentIndex < 0) {
        if (!audio.src) return;
        if (audio.paused) {
          audio.play().then(() => {
            isPlaying = true;
            updatePlayBtn();
          }).catch(() => {
          });
        } else {
          audio.pause();
          isPlaying = false;
          updatePlayBtn();
        }
        return;
      }
      if (playlistData.length === 0) return;
      if (engineActive) {
        if (isPlaying) {
          saveCurrentPosition(playTime(), playDuration());
          persistPositions();
        }
        electronAPI.enginePause(isPlaying).catch(() => {
        });
        isPlaying = !isPlaying;
        updatePlayBtn();
        return;
      }
      if (audio.paused) {
        audio.play().then(() => {
          isPlaying = true;
          updatePlayBtn();
        }).catch(() => {
        });
      } else {
        audio.pause();
        isPlaying = false;
        updatePlayBtn();
      }
    }
    function playNext() {
      if (currentIndex < 0 && onlineQueue) {
        playOnlineStep(1);
        return;
      }
      if (playlistData.length === 0) return;
      playSong(peekNextIndex());
    }
    function playPrev() {
      if (currentIndex < 0 && onlineQueue) {
        playOnlineStep(-1);
        return;
      }
      if (playlistData.length === 0) return;
      playSong(peekPrevIndex());
    }
    function playOnlineFromQueue(platform, songs, index) {
      if (!songs || !songs.length) return;
      onlineQueue = { platform, songs, index, history: [index] };
      dispatchOnlineSong();
    }
    function dispatchOnlineSong() {
      if (!onlineQueue) return;
      const { platform, songs, index } = onlineQueue;
      const song = songs[index];
      if (!song) return;
      if (platform === "netease") playNeteaseSong(song, { fromQueue: true });
      else if (platform === "qq") playQqSong(song, { fromQueue: true });
      else if (platform === "kugou") playKugouSong(song, { fromQueue: true });
      else playOfficialSong(platform, song, { fromQueue: true });
    }
    function playOnlineStep(delta) {
      const q = onlineQueue;
      if (!q || !q.songs.length) return;
      if (delta > 0) {
        let target;
        if (playMode === "shuffle" && q.songs.length > 1) {
          do {
            target = Math.floor(Math.random() * q.songs.length);
          } while (target === q.index);
        } else {
          target = (q.index + 1) % q.songs.length;
        }
        q.index = target;
        q.history.push(target);
      } else {
        if (q.history.length >= 2) {
          q.history.pop();
          q.index = q.history[q.history.length - 1];
        } else {
          q.index = (q.index - 1 + q.songs.length) % q.songs.length;
          q.history = [q.index];
        }
      }
      dispatchOnlineSong();
    }
    function abortCurrentAudioStream() {
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
      }
    }
    function updatePlayBtn() {
      if (mediaSession) {
        try {
          mediaSession.playbackState = isPlaying ? "playing" : "paused";
        } catch {
        }
      }
      if (isPlaying) {
        playIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        fsPlayIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        playBtn.title = "\u6682\u505C";
        fsPlayBtn.title = "\u6682\u505C";
      } else {
        playIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        fsPlayIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        playBtn.title = "\u64AD\u653E";
        fsPlayBtn.title = "\u64AD\u653E";
      }
      updateMvBarPlayBtn();
      player.emitState(isPlaying, { source: activeOfficialSource || "local" });
    }
    function updateModeBtn() {
      const paths = {
        list: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
        single: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
        shuffle: '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>'
      };
      modeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[playMode] || paths.list}</svg>`;
      modeBtn.title = playMode === "list" ? "\u5217\u8868\u5FAA\u73AF" : playMode === "single" ? "\u5355\u66F2\u5FAA\u73AF" : "\u968F\u673A\u64AD\u653E";
      shuffleBtn.classList.toggle("active", playMode === "shuffle");
      updateShuffleScopeUI();
    }
    const SCOPE_META = {
      all: { badge: "", title: "\u5168\u90E8\u6B4C\u66F2" },
      album: { badge: "A", title: "\u540C\u4E13\u8F91" },
      artist: { badge: "R", title: "\u540C\u827A\u672F\u5BB6" }
    };
    function updateShuffleScopeUI() {
      const meta = SCOPE_META[shuffleScope] || SCOPE_META.all;
      const badge = $2("shuffle-scope-badge");
      if (badge) {
        badge.textContent = meta.badge;
        shuffleBtn.classList.toggle("scoped", !!meta.badge && playMode === "shuffle");
      }
      shuffleBtn.title = playMode === "shuffle" ? `\u968F\u673A\u64AD\u653E\uFF08\u5F53\u524D\u8303\u56F4\uFF1A${meta.title}\uFF1B\u53F3\u952E\u5207\u6362\uFF09` : "\u968F\u673A\u64AD\u653E\uFF08\u53F3\u952E\u5207\u6362\u968F\u673A\u8303\u56F4\uFF1A\u5168\u90E8/\u4E13\u8F91/\u827A\u672F\u5BB6\uFF09";
      try {
        store.setItem("msp-shuffle-scope", shuffleScope);
      } catch {
      }
      if (engineActive) preloadNextIntoEngine();
    }
    function cycleShuffleScope() {
      shuffleScope = shuffleScope === "all" ? "album" : shuffleScope === "album" ? "artist" : "all";
      updateShuffleScopeUI();
    }
    function volumeIconPaths(vol, muted) {
      const m = muted === void 0 ? isMuted || audio.volume === 0 : !!muted;
      const v = vol === void 0 ? audio.volume : vol;
      if (m || v === 0) {
        return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>';
      } else if (v < 0.5) {
        return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>';
      }
      return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>';
    }
    function updateVolume() {
      audio.volume = parseFloat(volumeSlider.value);
      if (activeOfficialSource === "youtube" && youtubePlayer?.setVolume)
        youtubePlayer.setVolume(Math.round(Number(volumeSlider.value) * 100));
      if (activeOfficialSource === "spotify")
        electronAPI.spotifyControl("volume", isMuted ? 0 : Number(volumeSlider.value)).catch(() => {
        });
      const paths = volumeIconPaths();
      volumeIcon.innerHTML = paths;
      fsVolumeIcon.innerHTML = paths;
      muteBtn.classList.toggle("active", isMuted);
      fsMuteBtn.classList.toggle("active", isMuted);
      muteBtn.title = isMuted ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
      fsMuteBtn.title = isMuted ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
      updateMvBarVolume();
    }
    function toggleMute() {
      isMuted = !isMuted;
      audio.muted = isMuted;
      if (activeOfficialSource === "youtube" && youtubePlayer) {
        if (isMuted) youtubePlayer.mute();
        else youtubePlayer.unMute();
      }
      updateVolume();
      if (engineActive && electronAPI.engineMute) electronAPI.engineMute(isMuted).catch(() => {
      });
    }
    function onVolumeInput(sourceEl) {
      const val = parseFloat(sourceEl.value);
      const wasMuted = isMuted;
      volumeSlider.value = val;
      fsVolumeSlider.value = val;
      fsMvBarVolume.value = val;
      if (isMuted && val > 0) {
        isMuted = false;
        audio.muted = false;
      }
      updateVolume();
      if (!engineActive) return;
      if (bpCfg.softvol) {
        electronAPI.engineVolume(val * 100).catch(() => {
        });
      }
      if (wasMuted !== isMuted && electronAPI.engineMute) {
        electronAPI.engineMute(isMuted).catch(() => {
        });
      }
    }
    let mvVideoMode = false;
    function updateMvBarPlayBtn() {
      if (!fsMvBarPlayIcon) return;
      const playing = mvVideoMode ? !fsMvVideo.paused : isPlaying;
      if (playing) {
        fsMvBarPlayIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        fsMvBarPlay.title = "\u6682\u505C";
      } else {
        fsMvBarPlayIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        fsMvBarPlay.title = "\u64AD\u653E";
      }
    }
    function updateMvBarVolume() {
      if (!fsMvBarVolume) return;
      if (mvVideoMode) {
        updateMvBarVideoVolume();
        return;
      }
      fsMvBarVolume.value = volumeSlider.value;
      fsMvBarVolumeIcon.innerHTML = volumeIconPaths();
      fsMvBarMute.classList.toggle("active", isMuted);
      fsMvBarMute.title = isMuted ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
    }
    function updateMvBarFav() {
      updateCurrentFavUI();
    }
    function showMvBar() {
      if (!fsMvBar) return;
      fsMvBar.classList.add("mv-animating");
      fsMvBar.classList.add("show");
      updateMvBarPlayBtn();
      updateMvBarVolume();
      updateMvBarFav();
      clearTimeout(showMvBar._t);
      showMvBar._t = setTimeout(() => fsMvBar.classList.remove("mv-animating"), Math.round(920 / fsAnimSpeed));
    }
    function hideMvBar() {
      if (!fsMvBar) return;
      fsMvBar.classList.add("mv-animating");
      fsMvBar.classList.remove("show");
      clearTimeout(hideMvBar._t);
      hideMvBar._t = setTimeout(() => fsMvBar.classList.remove("mv-animating"), Math.round(600 / fsAnimSpeed));
    }
    let mvPickerCache = null;
    let mvPickerSearchSeq = 0;
    let mvPickingBvid = null;
    let mvPickerKeyword = "";
    const mvFailedMap = /* @__PURE__ */ Object.create(null);
    const MV_SEARCH_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    const MV_PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const MV_CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    const MV_WARN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    function closeMvPicker() {
      if (!fsMvPicker) return;
      fsMvPicker.classList.remove("show");
      fsMvPickerScrim.classList.remove("show");
    }
    function fmtBiliPlay(n) {
      n = Number(n);
      if (!Number.isFinite(n) || n <= 0) return "";
      if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + "\u4EBF\u64AD\u653E";
      if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "\u4E07\u64AD\u653E";
      return n + " \u64AD\u653E";
    }
    function openMvPicker(opts = {}) {
      if (!fsMvPicker) return;
      fsMvPicker.classList.add("show");
      fsMvPickerScrim.classList.add("show");
      const key = currentSongMvKey();
      if (!opts.forceRefresh && mvPickerCache && mvPickerCache.key === key) {
        if (fsMvPickerInput) fsMvPickerInput.value = mvPickerCache.keyword || "";
        renderMvPickerResults(mvPickerCache.results, { keyword: mvPickerCache.keyword, ...opts });
      } else {
        doMvPickerSearch(opts);
      }
    }
    async function doMvPickerSearch(opts = {}) {
      const seq = ++mvPickerSearchSeq;
      for (const k in mvFailedMap) delete mvFailedMap[k];
      mvPickingBvid = null;
      const title = (fsSongTitle.textContent || "").trim();
      const artist = (fsSongArtist.textContent || "").trim();
      if (!title || title === "\u2014") {
        if (fsMvPickerInput) fsMvPickerInput.value = "";
        renderMvPickerMessage("\u8BF7\u5148\u64AD\u653E\u4E00\u9996\u6B4C\u66F2");
        return;
      }
      const keyword = `${title} ${artist} MV`;
      mvPickerKeyword = keyword;
      if (fsMvPickerInput) fsMvPickerInput.value = keyword;
      renderMvPickerLoading();
      try {
        const results = await searchMvCandidates(title, artist);
        if (seq !== mvPickerSearchSeq) return;
        mvPickerCache = { key: `${title}|${artist}`, results, keyword };
        renderMvPickerResults(results, { keyword, ...opts });
      } catch (e) {
        if (seq !== mvPickerSearchSeq) return;
        renderMvPickerResults([], { keyword, error: "\u641C\u7D22\u5931\u8D25\uFF1A" + (e.message || e) });
      }
    }
    async function doMvPickerCustomSearch(keyword) {
      const kw = (keyword || "").trim();
      if (!kw) return;
      const seq = ++mvPickerSearchSeq;
      for (const k in mvFailedMap) delete mvFailedMap[k];
      mvPickingBvid = null;
      mvPickerKeyword = kw;
      if (fsMvPickerInput) fsMvPickerInput.value = kw;
      renderMvPickerLoading();
      try {
        const results = await electronAPI.bilibiliSearch(kw);
        if (seq !== mvPickerSearchSeq) return;
        const list = Array.isArray(results) ? results : [];
        mvPickerCache = { key: currentSongMvKey(), results: list, keyword: kw };
        renderMvPickerResults(list, { keyword: kw });
      } catch (e) {
        if (seq !== mvPickerSearchSeq) return;
        renderMvPickerResults([], { keyword: kw, error: "\u641C\u7D22\u5931\u8D25\uFF1A" + (e.message || e) });
      }
    }
    function setMvRowPicking(bvid, on) {
      if (on) mvPickingBvid = bvid;
      else if (mvPickingBvid === bvid) mvPickingBvid = null;
      refreshMvRowState(bvid);
    }
    function setMvRowFailed(bvid, reason) {
      mvFailedMap[bvid] = reason || "\u52A0\u8F7D\u5931\u8D25";
      refreshMvRowState(bvid);
    }
    function mvRowStateHtml(bvid) {
      if (mvPickingBvid === bvid) return '<div class="mv-pick-spin"></div>';
      const isCur = !!(currentMvVid && currentMvVid.bvid === bvid);
      if (!isCur && mvFailedMap[bvid]) return MV_WARN_SVG;
      if (isCur) return MV_CHECK_SVG;
      return MV_PLAY_SVG;
    }
    function refreshMvRowState(bvid) {
      if (!fsMvPickerList) return;
      fsMvPickerList.querySelectorAll(".mv-pick-row").forEach((row) => {
        if (row.dataset.bvid !== bvid) return;
        const isCur = !!(currentMvVid && currentMvVid.bvid === bvid);
        const picking = mvPickingBvid === bvid;
        const failed = !picking && !isCur && !!mvFailedMap[bvid];
        row.classList.toggle("picking", picking);
        row.classList.toggle("current", isCur);
        row.classList.toggle("failed", failed);
        row.title = failed ? mvFailedMap[bvid] || "" : "";
        const st = row.querySelector(".mv-pick-state");
        if (st) st.innerHTML = mvRowStateHtml(bvid);
      });
    }
    function renderMvPickerLoading() {
      fsMvPickerList.innerHTML = '<div class="mv-pick-msg"><div class="mv-pick-spin"></div><div>\u6B63\u5728\u641C\u7D22 B\u7AD9 MV\u2026</div></div>';
    }
    function renderMvPickerMessage(text) {
      fsMvPickerList.innerHTML = "";
      const msg = document.createElement("div");
      msg.className = "mv-pick-msg";
      const t = document.createElement("div");
      t.textContent = text;
      msg.appendChild(t);
      fsMvPickerList.appendChild(msg);
    }
    function buildMvPickerSearchbar(keyword, hint, isError, focusAndSelect) {
      const wrap = document.createDocumentFragment();
      const bar = document.createElement("div");
      bar.className = "mv-pick-searchbar" + (isError ? " error" : "");
      bar.insertAdjacentHTML("afterbegin", MV_SEARCH_ICON_SVG);
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = "\u8F93\u5165\u5173\u952E\u8BCD\u641C\u7D22 B\u7AD9 MV\uFF0C\u56DE\u8F66\u641C\u7D22";
      input.value = keyword || "";
      input.spellcheck = false;
      bar.appendChild(input);
      const submit = () => {
        const kw = input.value.trim();
        if (!kw) {
          bar.classList.add("error");
          setTimeout(() => bar.classList.remove("error"), 900);
          input.focus();
          return;
        }
        doMvPickerCustomSearch(kw);
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          submit();
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          closeMvPicker();
        }
      });
      wrap.appendChild(bar);
      if (hint) {
        const h = document.createElement("div");
        h.className = "mv-pick-hint";
        h.textContent = hint;
        wrap.appendChild(h);
      }
      if (focusAndSelect !== false) {
        requestAnimationFrame(() => {
          try {
            input.focus();
            input.select();
          } catch (e) {
          }
        });
      }
      return wrap;
    }
    function renderMvPickerResults(results, opts = {}) {
      fsMvPickerList.innerHTML = "";
      const kw = opts.keyword || mvPickerKeyword || "";
      if (!results || !results.length) {
        const hint = opts.error ? opts.error : opts.notice || "\u6CA1\u6709\u627E\u5230\u7B26\u5408\u6761\u4EF6\u7684 MV\uFF0C\u6362\u4E2A\u5173\u952E\u8BCD\u8BD5\u8BD5\uFF0C\u6216\u70B9\u53F3\u4E0A\u89D2\u6309\u6B4C\u66F2\u91CD\u65B0\u641C\u7D22";
        fsMvPickerList.appendChild(buildMvPickerSearchbar(kw, hint, !!opts.error, true));
        return;
      }
      if (opts.error || opts.notice) {
        const n = document.createElement("div");
        n.className = "mv-pick-notice" + (opts.error ? " error" : "");
        n.textContent = opts.error || opts.notice;
        fsMvPickerList.appendChild(n);
      }
      results.forEach((v, idx) => fsMvPickerList.appendChild(buildMvPickRow(v, idx)));
    }
    function buildMvPickRow(v, idx) {
      const row = document.createElement("div");
      row.className = "mv-pick-row";
      row.dataset.bvid = v.bvid;
      const cover = document.createElement("img");
      cover.className = "mv-pick-cover";
      cover.alt = "";
      if (v.cover) cover.src = v.cover;
      cover.addEventListener("error", () => {
        cover.style.visibility = "hidden";
      });
      cover.addEventListener("load", () => {
        cover.style.visibility = "";
      });
      row.appendChild(cover);
      const info = document.createElement("div");
      info.className = "mv-pick-info";
      const name = document.createElement("div");
      name.className = "mv-pick-name";
      name.textContent = v.title || v.bvid;
      info.appendChild(name);
      const meta = document.createElement("div");
      meta.className = "mv-pick-meta";
      const metaParts = [];
      if (v.author) metaParts.push(v.author);
      if (v.duration) metaParts.push(v.duration);
      const plays = fmtBiliPlay(v.play);
      if (plays) metaParts.push(plays);
      metaParts.forEach((p, i) => {
        if (i) {
          const dot = document.createElement("span");
          dot.className = "mv-pick-dot";
          dot.textContent = "\xB7";
          meta.appendChild(dot);
        }
        const s = document.createElement("span");
        s.textContent = p;
        meta.appendChild(s);
      });
      info.appendChild(meta);
      row.appendChild(info);
      const isOfficial = /官方|official|mv|超清|4k|1080/i.test(v.title || "");
      const isDerivative = /翻唱|cover|live|现场|剪辑|混剪|reaction|鬼畜|搞笑|二创/i.test(v.title || "");
      const tagWrap = document.createElement("div");
      tagWrap.className = "mv-pick-tags";
      const addTag = (text, accent) => {
        const tg = document.createElement("span");
        tg.className = "mv-pick-tag" + (accent ? " accent" : "");
        tg.textContent = text;
        tagWrap.appendChild(tg);
      };
      if (idx === 0) addTag("\u63A8\u8350", true);
      else if (isOfficial) addTag("\u5B98\u65B9", false);
      if (isDerivative) addTag("\u4E8C\u521B", false);
      if (tagWrap.children.length) row.appendChild(tagWrap);
      const state2 = document.createElement("div");
      state2.className = "mv-pick-state";
      state2.innerHTML = mvRowStateHtml(v.bvid);
      row.appendChild(state2);
      row.addEventListener("click", () => {
        if (mvPickingBvid) return;
        if (currentMvVid && currentMvVid.bvid === v.bvid && fsMvVideo.classList.contains("show") && fsMvVideo.readyState > 0) {
          closeMvPicker();
          return;
        }
        for (const k in mvFailedMap) delete mvFailedMap[k];
        loadAndPlayMv(v).catch((e) => console.warn("MV \u6362\u6E90\u5931\u8D25", e));
      });
      return row;
    }
    const biliGrid = $2("bili-grid");
    const biliSectionTitle = $2("bili-section-title");
    const biliSearchInput = $2("bili-search-input");
    const biliBackRec = $2("bili-back-rec");
    const biliRefreshBtn = $2("bili-refresh-btn");
    const fsVideoChipTitle = $2("fs-video-chip-title");
    const fsVideoChipAuthor = $2("fs-video-chip-author");
    const fsVideoMsg = $2("fs-video-msg");
    const fsVideoMsgText = $2("fs-video-msg-text");
    const fsVideoMsgBack = $2("fs-video-msg-back");
    const vstatViewNum = $2("vstat-view-num");
    const vstatLikeNum = $2("vstat-like-num");
    const vstatCoinNum = $2("vstat-coin-num");
    function fmtBiliNum(n) {
      n = Number(n);
      if (!Number.isFinite(n) || n < 0) return "\u2013";
      if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + "\u4EBF";
      if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "\u4E07";
      return String(n);
    }
    function updateVideoStats(stat, fallbackPlay) {
      const s = stat || {};
      vstatViewNum.textContent = fmtBiliNum(s.view != null ? s.view : fallbackPlay);
      vstatLikeNum.textContent = fmtBiliNum(s.like);
      vstatCoinNum.textContent = fmtBiliNum(s.coin);
    }
    function resetVideoStats() {
      vstatViewNum.textContent = "\u2013";
      vstatLikeNum.textContent = "\u2013";
      vstatCoinNum.textContent = "\u2013";
    }
    let biliViewInited = false;
    let biliPopularCache = null;
    let biliSearchSeq = 0;
    let biliRenderedBvids = [];
    const biliVideoQueue = { items: [], index: -1 };
    const biliAvatarWrap = $2("bili-avatar-wrap");
    const biliAvatarImg = $2("bili-avatar");
    const biliAvatarLevel = $2("bili-avatar-level");
    const biliUserPanel = $2("bili-user-panel");
    const biliUserName = $2("bili-user-name");
    const biliUserAvatarLg = $2("bili-user-avatar-lg");
    const biliLevelIcon = $2("bili-level-icon");
    const biliLevelProbe = $2("bili-level-probe");
    biliLevelProbe.addEventListener("load", () => biliLevelIcon.classList.remove("level-fallback"));
    biliLevelProbe.addEventListener("error", () => biliLevelIcon.classList.add("level-fallback"));
    if (biliLevelProbe.complete && biliLevelProbe.naturalWidth > 0) {
      biliLevelIcon.classList.remove("level-fallback");
    }
    const biliExpProgress = $2("bili-exp-progress");
    const biliExpText = $2("bili-exp-text");
    const biliCoinNum = $2("bili-coin-num");
    const biliCreativeStats = $2("bili-creative-stats");
    const biliStatPlay = $2("bili-stat-play");
    const biliStatLike = $2("bili-stat-like");
    const biliStatCoin = $2("bili-stat-coin");
    const biliPanelLoginBtn = $2("bili-panel-login");
    let biliUserPanelOpen = false;
    let biliUserInfoCache = null;
    let biliUserInfoCacheTime = 0;
    const BILI_USER_CACHE_TTL = 6e4;
    function setBiliLevelBadge(lv) {
      const n = Math.min(9, Math.max(0, Number(lv) || 0));
      biliLevelIcon.dataset.lv = "Lv" + n;
      biliLevelIcon.style.backgroundPosition = `-21px -${10 + 36 * n}px`;
    }
    function renderBiliUserPanel(info) {
      if (!info || !info.isLogin) {
        biliUserName.textContent = "\u672A\u767B\u5F55";
        biliUserAvatarLg.src = "";
        setBiliLevelBadge(0);
        biliExpProgress.style.width = "0%";
        biliExpText.textContent = "0/0";
        biliCoinNum.textContent = "0";
        biliCreativeStats.style.display = "none";
        biliPanelLoginBtn.style.display = "inline-block";
        return;
      }
      biliUserName.textContent = info.uname || "\u2014";
      biliUserAvatarLg.src = info.face || "";
      setBiliLevelBadge(info.level);
      const cur = info.currentExp || 0;
      const next = info.nextExp || 0;
      const pct = next > 0 ? Math.min(100, cur / next * 100) : 0;
      biliExpProgress.style.width = pct + "%";
      biliExpText.textContent = `${cur}/${next}`;
      biliCoinNum.textContent = String(info.money || 0);
      biliPanelLoginBtn.style.display = "none";
    }
    function updateBiliAvatarUI(info) {
      if (!info || !info.isLogin) {
        biliAvatarWrap.style.display = "none";
        return;
      }
      biliAvatarWrap.style.display = "block";
      biliAvatarImg.src = info.face || "";
      biliAvatarLevel.textContent = `Lv${info.level || 0}`;
    }
    async function loadBiliUserInfo(force) {
      const now = Date.now();
      if (!force && biliUserInfoCache && now - biliUserInfoCacheTime < BILI_USER_CACHE_TTL) {
        renderBiliUserPanel(biliUserInfoCache);
        updateBiliAvatarUI(biliUserInfoCache);
        return biliUserInfoCache;
      }
      try {
        const info = await electronAPI.bilibiliMyInfo();
        if (info && info.isLogin) {
          biliUserInfoCache = info;
          biliUserInfoCacheTime = now;
          renderBiliUserPanel(info);
          updateBiliAvatarUI(info);
          return info;
        } else {
          biliUserInfoCache = null;
          renderBiliUserPanel({ isLogin: false });
          updateBiliAvatarUI({ isLogin: false });
          return null;
        }
      } catch (e) {
        console.warn("[bili-user] \u52A0\u8F7D\u7528\u6237\u4FE1\u606F\u5931\u8D25:", e);
        renderBiliUserPanel({ isLogin: false });
        updateBiliAvatarUI({ isLogin: false });
        return null;
      }
    }
    async function loadBiliCreativeStats() {
      try {
        const stats = await electronAPI.bilibiliCreativeStats();
        if (stats) {
          biliStatPlay.textContent = fmtBiliNum(stats.viewCount || 0);
          biliStatLike.textContent = fmtBiliNum(stats.likeCount || 0);
          biliStatCoin.textContent = stats.coinCount == null ? "\u2014" : fmtBiliNum(stats.coinCount);
          biliCreativeStats.style.display = "grid";
        } else {
          biliCreativeStats.style.display = "none";
        }
      } catch (e) {
        biliCreativeStats.style.display = "none";
      }
    }
    function openBiliUserPanel() {
      if (biliUserPanelOpen) return;
      biliUserPanelOpen = true;
      biliUserPanel.style.display = "block";
      loadBiliUserInfo(false);
      loadBiliCreativeStats();
    }
    function closeBiliUserPanel() {
      if (!biliUserPanelOpen) return;
      biliUserPanelOpen = false;
      biliUserPanel.style.display = "none";
    }
    biliAvatarWrap.addEventListener("click", (e) => {
      e.stopPropagation();
      if (biliUserPanelOpen) closeBiliUserPanel();
      else openBiliUserPanel();
    });
    biliUserPanel.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => closeBiliUserPanel());
    biliPanelLoginBtn.addEventListener("click", () => {
      closeBiliUserPanel();
      const accountBtn = document.querySelector('[data-nav="audio"]');
      if (accountBtn) accountBtn.click();
    });
    $2("bili-coin-row").addEventListener("click", async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin) return;
      showCoinLogView();
    });
    $2("bili-link-favorite").addEventListener("click", async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin || !info.mid) return;
      showFavView();
    });
    $2("bili-link-creative").addEventListener("click", async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin || !info.mid) return;
      showCreativeView();
    });
    async function refreshBiliAvatarOnEnter() {
      try {
        const st = await electronAPI.bilibiliStatus();
        if (st.loggedIn) {
          loadBiliUserInfo(false);
        } else {
          updateBiliAvatarUI({ isLogin: false });
        }
      } catch (e) {
        updateBiliAvatarUI({ isLogin: false });
      }
    }
    const appToast = $2("app-toast");
    let toastTimer = 0;
    function showToast(msg, ms = 2e3) {
      appToast.textContent = msg;
      appToast.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => appToast.classList.remove("show"), ms);
    }
    const bcView = $2("bili-creative-view");
    const clView = $2("bili-coinlog-view");
    const fvView = $2("bili-fav-view");
    function secToHMS(s) {
      s = Math.max(0, Math.floor(Number(s) || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor(s % 3600 / 60);
      const x = s % 60;
      const ss = String(x).padStart(2, "0");
      if (h) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
      return `${m}:${ss}`;
    }
    function tsDate(ts) {
      if (!ts) return "";
      const d = new Date(ts * 1e3);
      const p = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    function buildPager(el, { page, total, pageSize, onChange }) {
      el.innerHTML = "";
      const totalPages = Math.max(1, Math.ceil((total || 0) / pageSize));
      const prev = document.createElement("button");
      prev.type = "button";
      prev.textContent = "\u4E0A\u4E00\u9875";
      prev.disabled = page <= 1;
      const info = document.createElement("span");
      info.className = "bili-pager-info";
      info.textContent = `${page} / ${totalPages}`;
      const next = document.createElement("button");
      next.type = "button";
      next.textContent = "\u4E0B\u4E00\u9875";
      next.disabled = page >= totalPages;
      prev.addEventListener("click", () => onChange(page - 1));
      next.addEventListener("click", () => onChange(page + 1));
      el.append(prev, info, next);
    }
    function moduleMessage(el, html) {
      el.innerHTML = `<div class="bili-module-empty">${html}</div>`;
    }
    const bcTodayRow = $2("bc-today-row");
    const bcTotalRow = $2("bc-total-row");
    const bcToolsEl = $2("bc-tools");
    const bcWorksList = $2("bc-works-list");
    const bcWorksCount = $2("bc-works-count");
    const bcPagerEl = $2("bc-pager");
    let bcPn = 1;
    let bcWorksItems = [];
    const BC_KPI = [
      { key: "view", label: "\u64AD\u653E\u91CF", color: "#23ade5", svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' },
      { key: "like", label: "\u70B9\u8D5E", color: "#fb7299", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>' },
      { key: "coin", label: "\u6295\u5E01", color: "#f5a623", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.2 9.6c0-1 1.2-1.7 2.8-1.7s2.8.7 2.8 1.7-1.3 1.6-2.8 1.6-2.8.6-2.8 1.6 1.2 1.7 2.8 1.7 2.8-.7 2.8-1.7"/></svg>' },
      { key: "fan", label: "\u7C89\u4E1D", color: "#10b981", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>' }
    ];
    function bcKpiCard(def, val) {
      const shown = val == null ? "\u2014" : fmtBiliNum(val);
      return `<div class="bc-kpi-card">
        <div class="bc-kpi-icon" style="background:${def.color}">${def.svg}</div>
        <div><div class="bc-kpi-num">${shown}</div><div class="bc-kpi-label">${def.label}</div></div>
      </div>`;
    }
    async function renderBcKpi() {
      bcTodayRow.innerHTML = "";
      bcTotalRow.innerHTML = "";
      const stats = await electronAPI.bilibiliCreativeStats();
      if (!stats) {
        moduleMessage(bcTodayRow, "\u7EDF\u8BA1\u6570\u636E\u52A0\u8F7D\u5931\u8D25");
        moduleMessage(bcTotalRow, "\u7EDF\u8BA1\u6570\u636E\u52A0\u8F7D\u5931\u8D25");
        return;
      }
      const t = stats.today || {};
      bcTodayRow.innerHTML = BC_KPI.map((d) => bcKpiCard(d, t[d.key])).join("");
      bcTotalRow.innerHTML = BC_KPI.map((d) => bcKpiCard(d, stats[d.key + "Count"])).join("");
    }
    const BC_TOOLS = [
      { label: "\u89C6\u9891\u6295\u7A3F", tip: "\u89C6\u9891\u6295\u7A3F\u8BF7\u5728B\u7AD9\u7F51\u9875\u7AEF\u521B\u4F5C\u4E2D\u5FC3\u5B8C\u6210", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>' },
      { label: "\u4E13\u680F\u6295\u7A3F", tip: "\u4E13\u680F\u6295\u7A3F\u8BF7\u5728B\u7AD9\u7F51\u9875\u7AEF\u521B\u4F5C\u4E2D\u5FC3\u5B8C\u6210", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>' },
      { label: "\u97F3\u9891\u6295\u7A3F", tip: "\u97F3\u9891\u6295\u7A3F\u8BF7\u5728B\u7AD9\u7F51\u9875\u7AEF\u521B\u4F5C\u4E2D\u5FC3\u5B8C\u6210", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>' },
      { label: "\u7D20\u6750\u7BA1\u7406", tip: "\u7D20\u6750\u7BA1\u7406\u8BF7\u5728B\u7AD9\u7F51\u9875\u7AEF\u521B\u4F5C\u4E2D\u5FC3\u5B8C\u6210", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>' },
      { label: "\u4E92\u52A8\u7BA1\u7406", tip: "\u4E92\u52A8\u7BA1\u7406\u8BF7\u5728B\u7AD9\u7F51\u9875\u7AEF\u521B\u4F5C\u4E2D\u5FC3\u5B8C\u6210", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
      { label: "\u6570\u636E\u4E2D\u5FC3", tip: "\u6570\u636E\u4E2D\u5FC3\u5373\u672C\u9875\u7684\u6570\u636E\u770B\u677F", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>' }
    ];
    function renderBcTools() {
      bcToolsEl.innerHTML = BC_TOOLS.map((t, i) => `<div class="bc-tool-item" data-i="${i}">${t.svg}<span>${t.label}</span></div>`).join("");
    }
    bcToolsEl.addEventListener("click", (e) => {
      const item = e.target.closest(".bc-tool-item");
      if (!item) return;
      const t = BC_TOOLS[Number(item.dataset.i)];
      if (t.label === "\u6570\u636E\u4E2D\u5FC3") {
        bcView.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      showToast(t.tip);
    });
    const BC_WSTAT = [
      { key: "view", svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' },
      { key: "danmaku", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
      { key: "reply", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>' },
      { key: "like", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>' },
      { key: "coin", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.2 9.6c0-1 1.2-1.7 2.8-1.7s2.8.7 2.8 1.7-1.3 1.6-2.8 1.6-2.8.6-2.8 1.6 1.2 1.7 2.8 1.7 2.8-.7 2.8-1.7"/></svg>' },
      { key: "favorite", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>' },
      { key: "share", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>' }
    ];
    async function renderBcWorks(pn) {
      bcPn = pn;
      bcWorksList.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>\u6B63\u5728\u52A0\u8F7D\u4F5C\u54C1\u2026</div>';
      const r = await electronAPI.bilibiliCreativeWorks(pn, 10);
      if (!r) {
        moduleMessage(bcWorksList, "\u4F5C\u54C1\u5217\u8868\u52A0\u8F7D\u5931\u8D25");
        bcPagerEl.innerHTML = "";
        bcWorksCount.textContent = "";
        return;
      }
      bcWorksItems = r.items || [];
      bcWorksCount.textContent = `\u5171 ${r.page.count} \u4E2A\u4F5C\u54C1`;
      if (!bcWorksItems.length) {
        moduleMessage(bcWorksList, "\u8FD8\u6CA1\u6709\u5DF2\u53D1\u5E03\u7684\u4F5C\u54C1");
        bcPagerEl.innerHTML = "";
        return;
      }
      bcWorksList.innerHTML = bcWorksItems.map((w) => {
        const stats = BC_WSTAT.map((d) => `<span title="${d.key}">${d.svg}${fmtBiliNum(w.stat[d.key])}</span>`).join("");
        return `<div class="bc-work-row" data-bvid="${w.bvid}">
          <img class="bc-work-cover" src="${escapeHtml(w.cover)}" alt="" loading="lazy">
          <div class="bc-work-main">
            <div class="bc-work-title">${escapeHtml(w.title)}<span class="bc-work-state">${escapeHtml(w.state)}</span></div>
            <div class="bc-work-stats">${stats}</div>
          </div>
          <div class="bc-work-date">${tsDate(w.ptime)}</div>
        </div>`;
      }).join("");
      buildPager(bcPagerEl, { page: r.page.pn, total: r.page.count, pageSize: r.page.ps, onChange: renderBcWorks });
    }
    bcWorksList.addEventListener("click", (e) => {
      const row = e.target.closest(".bc-work-row");
      if (!row) return;
      const w = bcWorksItems.find((x) => x.bvid === row.dataset.bvid);
      if (!w) return;
      const playable = bcWorkToPlayable(w);
      playBiliVideo(playable, {
        items: bcWorksItems.map(bcWorkToPlayable),
        index: bcWorksItems.indexOf(w)
      }).catch((err) => console.warn("\u64AD\u653E\u4F5C\u54C1\u5931\u8D25", err));
    });
    function bcWorkToPlayable(w) {
      return {
        aid: w.aid,
        bvid: w.bvid,
        title: w.title,
        cover: w.cover,
        author: "\uFF08\u6211\u7684\u4F5C\u54C1\uFF09",
        duration: secToHMS(w.duration)
      };
    }
    function showCreativeView() {
      allViews.forEach((v) => v.style.display = "none");
      bcView.style.display = "flex";
      setActiveNav("bili");
      renderBcKpi();
      if (!bcToolsEl.children.length) renderBcTools();
      renderBcWorks(1);
    }
    const clBalance = $2("cl-balance");
    const clIncomeCount = $2("cl-income-count");
    const clExpenseCount = $2("cl-expense-count");
    const clList = $2("cl-list");
    const clPagerEl = $2("cl-pager");
    let clPn = 1;
    let clFilter = "all";
    let clRows = [];
    const CL_PAGE_SIZE = 20;
    function renderClRows() {
      const rows = clRows.filter((r) => clFilter === "all" ? true : clFilter === "in" ? r.delta > 0 : r.delta < 0);
      if (!rows.length) {
        moduleMessage(clList, "\u5F53\u524D\u7B5B\u9009\u4E0B\u6CA1\u6709\u8BB0\u5F55");
        return;
      }
      clList.innerHTML = rows.map((r) => {
        const plus = r.delta >= 0;
        return `<div class="cl-row">
          <div class="cl-row-main">
            <span class="cl-row-time">${escapeHtml(r.time)}</span>
            <span class="cl-row-reason">${escapeHtml(r.reason)}</span>
            <span class="cl-row-delta ${plus ? "plus" : "minus"}">${plus ? "+" : ""}${r.delta}</span>
          </div>
          <div class="cl-row-detail">
            \u6D41\u6C34\u65F6\u95F4\uFF1A${escapeHtml(r.time)}<br>
            \u53D8\u52A8\u539F\u56E0\uFF1A${escapeHtml(r.reason)}<br>
            \u53D8\u52A8\u6570\u91CF\uFF1A${plus ? "+" : ""}${r.delta} \u679A\u786C\u5E01\uFF08${plus ? "\u6536\u5165" : "\u652F\u51FA"}\uFF09
          </div>
        </div>`;
      }).join("");
    }
    async function renderCoinLog(pn) {
      clPn = pn;
      clList.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>\u6B63\u5728\u52A0\u8F7D\u6D41\u6C34\u2026</div>';
      clBalance.textContent = biliUserInfoCache && biliUserInfoCache.money != null ? String(biliUserInfoCache.money) : "\u2014";
      const r = await electronAPI.bilibiliCoinLog(pn, CL_PAGE_SIZE);
      if (!r) {
        moduleMessage(clList, "\u6D41\u6C34\u52A0\u8F7D\u5931\u8D25");
        clPagerEl.innerHTML = "";
        return;
      }
      clRows = r.list || [];
      clIncomeCount.textContent = clRows.filter((x) => x.delta > 0).length;
      clExpenseCount.textContent = clRows.filter((x) => x.delta < 0).length;
      renderClRows();
      buildPager(clPagerEl, { page: pn, total: r.count, pageSize: CL_PAGE_SIZE, onChange: renderCoinLog });
    }
    clList.addEventListener("click", (e) => {
      const row = e.target.closest(".cl-row");
      if (row) row.classList.toggle("expanded");
    });
    document.querySelectorAll(".cl-tabs .history-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".cl-tabs .history-chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        clFilter = btn.dataset.f;
        renderClRows();
      });
    });
    function showCoinLogView() {
      allViews.forEach((v) => v.style.display = "none");
      clView.style.display = "flex";
      setActiveNav("bili");
      renderCoinLog(1);
    }
    const fvFolderSelect = $2("fv-folder-select");
    const fvSortSelect = $2("fv-sort-select");
    const fvGrid = $2("fv-grid");
    const fvPagerEl = $2("fv-pager");
    const fvCount = $2("fv-count");
    let fvFolders = [];
    let fvFolderId = null;
    let fvPn = 1;
    let fvOrder = "mtime";
    let fvItems = [];
    const FV_PAGE_SIZE = 12;
    async function initFvFolders() {
      fvFolders = await electronAPI.bilibiliFavorites() || [];
      fvFolderSelect.innerHTML = fvFolders.map((f) => `<option value="${f.id}">${escapeHtml(f.title)}\uFF08${f.count}\uFF09</option>`).join("");
      if (!fvFolderId || !fvFolders.some((f) => f.id === fvFolderId)) {
        fvFolderId = fvFolders[0] ? fvFolders[0].id : null;
      }
      fvFolderSelect.value = fvFolderId;
    }
    function favToPlayable(v) {
      return {
        aid: v.aid,
        bvid: v.bvid,
        title: v.title,
        cover: v.cover,
        author: v.upName,
        duration: secToHMS(v.duration)
      };
    }
    function buildFavCard(v, idx) {
      const card = document.createElement("div");
      card.className = "bili-card";
      const cover = document.createElement("div");
      cover.className = "bili-card-cover";
      const img = document.createElement("img");
      img.loading = "lazy";
      img.alt = "";
      if (v.cover) img.src = v.cover;
      img.addEventListener("error", () => {
        img.style.visibility = "hidden";
      });
      cover.appendChild(img);
      const rm = document.createElement("div");
      rm.className = "bili-card-remove";
      rm.title = "\u53D6\u6D88\u6536\u85CF";
      rm.dataset.aid = v.aid;
      rm.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
      cover.appendChild(rm);
      const play = document.createElement("div");
      play.className = "bili-card-play";
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
      cover.appendChild(play);
      const badges = document.createElement("div");
      badges.className = "bili-card-badges";
      const pb = document.createElement("span");
      pb.className = "bili-card-badge";
      pb.textContent = fmtBiliNum(v.play);
      badges.appendChild(pb);
      if (v.duration) {
        const db2 = document.createElement("span");
        db2.className = "bili-card-badge";
        db2.textContent = secToHMS(v.duration);
        badges.appendChild(db2);
      }
      cover.appendChild(badges);
      card.appendChild(cover);
      const title = document.createElement("div");
      title.className = "bili-card-title";
      title.textContent = v.title || v.bvid;
      card.appendChild(title);
      const meta = document.createElement("div");
      meta.className = "bili-card-meta fv-card-meta";
      meta.innerHTML = `<span>UP \xB7 ${escapeHtml(v.upName || "")}</span><span class="fv-fav-time">\u6536\u85CF\u4E8E ${tsDate(v.favTime)}</span>`;
      card.appendChild(meta);
      rm.addEventListener("click", async (e) => {
        e.stopPropagation();
        rm.style.pointerEvents = "none";
        const ok = await electronAPI.bilibiliFavRemove(v.aid, fvFolderId);
        if (ok) {
          showToast("\u5DF2\u53D6\u6D88\u6536\u85CF");
          renderFavGrid(fvPn);
        } else {
          rm.style.pointerEvents = "";
          showToast("\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
        }
      });
      card.addEventListener("click", () => {
        playBiliVideo(favToPlayable(v), {
          items: fvItems.map(favToPlayable),
          index: idx
        }).catch((err) => console.warn("\u64AD\u653E\u6536\u85CF\u89C6\u9891\u5931\u8D25", err));
      });
      return card;
    }
    async function renderFavGrid(pn) {
      fvPn = pn;
      fvGrid.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>\u6B63\u5728\u52A0\u8F7D\u2026</div>';
      const r = await electronAPI.bilibiliFavList(fvFolderId, pn, FV_PAGE_SIZE, fvOrder);
      if (!r) {
        moduleMessage(fvGrid, "\u6536\u85CF\u5185\u5BB9\u52A0\u8F7D\u5931\u8D25");
        fvPagerEl.innerHTML = "";
        fvCount.textContent = "";
        return;
      }
      fvItems = r.items || [];
      fvCount.textContent = r.total != null ? `\u5171 ${r.total} \u4E2A\u89C6\u9891` : "";
      fvGrid.innerHTML = "";
      if (!fvItems.length) {
        moduleMessage(fvGrid, "\u8BE5\u6536\u85CF\u5939\u8FD8\u6CA1\u6709\u5185\u5BB9\uFF0C\u53BB bilibili \u4E3B\u9875\u53D1\u73B0\u559C\u6B22\u7684\u89C6\u9891\u5427");
        fvPagerEl.innerHTML = "";
        return;
      }
      fvItems.forEach((v, i) => fvGrid.appendChild(buildFavCard(v, i)));
      buildPager(fvPagerEl, { page: pn, total: r.total, pageSize: FV_PAGE_SIZE, onChange: renderFavGrid });
    }
    fvFolderSelect.addEventListener("change", () => {
      fvFolderId = Number(fvFolderSelect.value);
      renderFavGrid(1);
    });
    fvSortSelect.addEventListener("change", () => {
      fvOrder = fvSortSelect.value;
      renderFavGrid(1);
    });
    async function showFavView() {
      allViews.forEach((v) => v.style.display = "none");
      fvView.style.display = "flex";
      setActiveNav("bili");
      await initFvFolders();
      if (fvFolderId) renderFavGrid(1);
      else moduleMessage(fvGrid, "\u6CA1\u6709\u53EF\u7528\u7684\u6536\u85CF\u5939");
    }
    let biliDefaultFavId = null;
    async function ensureDefaultFavId() {
      if (biliDefaultFavId) return biliDefaultFavId;
      const folders = await electronAPI.bilibiliFavorites() || [];
      const def = folders.find((f) => /默认/.test(f.title)) || folders[0];
      biliDefaultFavId = def ? def.id : null;
      return biliDefaultFavId;
    }
    const FAV_HEART_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
    function attachCardFavButton(cover, v) {
      if (!v.aid) return;
      const btn = document.createElement("div");
      btn.className = "bili-card-fav";
      btn.title = "\u6536\u85CF";
      btn.innerHTML = FAV_HEART_SVG;
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const fid = await ensureDefaultFavId();
        if (!fid) {
          showToast("\u672A\u627E\u5230\u6536\u85CF\u5939");
          return;
        }
        btn.style.pointerEvents = "none";
        try {
          if (btn.classList.contains("faved")) {
            const ok = await electronAPI.bilibiliFavRemove(v.aid, fid);
            if (ok) {
              btn.classList.remove("faved");
              btn.title = "\u6536\u85CF";
              showToast("\u5DF2\u53D6\u6D88\u6536\u85CF");
            } else showToast("\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
          } else {
            const ok = await electronAPI.bilibiliFavAdd(v.aid, fid);
            if (ok) {
              btn.classList.add("faved");
              btn.title = "\u5DF2\u6536\u85CF\uFF08\u70B9\u51FB\u53D6\u6D88\uFF09";
              showToast("\u5DF2\u52A0\u5165\u9ED8\u8BA4\u6536\u85CF\u5939");
            } else showToast("\u6536\u85CF\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
          }
        } finally {
          btn.style.pointerEvents = "";
        }
      });
      cover.appendChild(btn);
    }
    $2("bc-back-btn").addEventListener("click", () => showBiliView());
    $2("cl-back-btn").addEventListener("click", () => showBiliView());
    $2("fv-back-btn").addEventListener("click", () => showBiliView());
    function showVideoError(msg, isError) {
      if (!fsVideoMsg) return;
      fsVideoMsgText.textContent = msg || "";
      fsVideoMsg.classList.toggle("error", !!isError);
      fsVideoMsg.classList.add("show");
    }
    function hideVideoError() {
      if (fsVideoMsg) fsVideoMsg.classList.remove("show", "error");
    }
    function enterFsLayer() {
      if (isFullscreen) return;
      isFullscreen = true;
      fsLyrics.classList.remove("fs-leaving");
      fsLyrics.classList.add("show");
      fsBtn.classList.add("exit");
      fsBtn.title = "\u9000\u51FA\u5168\u5C4F";
      resetLyricScroll();
      updateLyricsHighlight();
      if (customBgUrl && isVideoBgUrl(customBgUrl) && fsBgVideo) {
        const p = fsBgVideo.play();
        if (p && p.catch) p.catch(() => {
        });
      }
      if (appBgVideo && !appBgVideo.paused) appBgVideo.pause();
    }
    function leaveFsLayer() {
      if (!isFullscreen) return;
      isFullscreen = false;
      fsBtn.classList.remove("exit");
      fsBtn.title = "\u5168\u5C4F";
      fsLyrics.classList.add("fs-leaving");
      if (appBgVideo && appBgVideo.paused) {
        const p = appBgVideo.play();
        if (p && p.catch) p.catch(() => {
        });
      }
      if (fsBgVideo && !fsBgVideo.paused) fsBgVideo.pause();
      clearTimeout(leaveFsLayer._t);
      leaveFsLayer._t = setTimeout(() => {
        fsLyrics.classList.remove("show", "fs-leaving");
      }, Math.round(620 / fsAnimSpeed));
    }
    function updateVideoChip(vid) {
      if (!vid) return;
      fsVideoChipTitle.textContent = vid.title || vid.bvid || "";
      fsVideoChipAuthor.textContent = vid.author || "";
    }
    async function playBiliVideo(vid, queue) {
      if (queue && Array.isArray(queue.items)) {
        biliVideoQueue.items = queue.items;
        biliVideoQueue.index = queue.index;
      }
      if (isPlaying) {
        try {
          togglePlay();
        } catch (e) {
        }
      }
      enterFsLayer();
      mvVideoMode = true;
      mvHiddenByExit = false;
      currentVideoBvid = vid.bvid || null;
      commentForBvid = null;
      fsLyrics.classList.add("video-mode");
      fsLyrics.classList.toggle("danmaku-on", danmakuOn);
      updateVideoChip(vid);
      if (fsMvBarCloseMv) fsMvBarCloseMv.title = "\u9000\u51FA\u89C6\u9891";
      if (fsMvBarPrev) fsMvBarPrev.title = "\u4E0A\u4E00\u4E2A\u89C6\u9891";
      if (fsMvBarNext) fsMvBarNext.title = "\u4E0B\u4E00\u4E2A\u89C6\u9891";
      showVideoError("\u6B63\u5728\u52A0\u8F7D\u89C6\u9891\u2026", false);
      const token = ++mvLoadSeq;
      await loadAndPlayMv(vid, { token, withAudio: true });
    }
    function biliStep(delta) {
      if (!mvVideoMode) return false;
      const q = biliVideoQueue;
      if (!q.items.length) return false;
      const i = q.index + delta;
      if (i < 0 || i >= q.items.length) return false;
      q.index = i;
      const v = q.items[i];
      currentVideoBvid = v.bvid || null;
      commentForBvid = null;
      if (fsCommentPanel.classList.contains("show")) loadComments();
      updateVideoChip(v);
      showVideoError("\u6B63\u5728\u52A0\u8F7D\u89C6\u9891\u2026", false);
      loadAndPlayMv(v, { withAudio: true }).catch((e) => console.warn("\u89C6\u9891\u5207\u96C6\u5931\u8D25", e));
      return true;
    }
    function exitVideoMode() {
      if (!mvVideoMode) return;
      mvVideoMode = false;
      clearDanmaku();
      closeCommentPanel();
      currentVideoBvid = null;
      commentForBvid = null;
      fsMvBar.classList.remove("user-hidden");
      fsLyrics.classList.remove("danmaku-on");
      resetVideoStats();
      destroyMvPlayback();
      mvLoading = false;
      fsMvBtn.classList.remove("mv-loading");
      fsMvBtn.style.color = "";
      fsLyrics.classList.remove("video-mode", "mv-mode");
      fsMvVideo.classList.remove("show");
      hideMvBar();
      hideVideoError();
      closeMvPicker();
      fsMvVideo.muted = true;
      if (fsMvBarCloseMv) fsMvBarCloseMv.title = "\u5173\u95ED MV";
      if (fsMvBarPrev) fsMvBarPrev.title = "\u4E0A\u4E00\u9996";
      if (fsMvBarNext) fsMvBarNext.title = "\u4E0B\u4E00\u9996";
      updateMvBarPlayBtn();
      leaveFsLayer();
    }
    function toggleMvVideoPlay() {
      if (fsMvVideo.paused) fsMvVideo.play().catch(() => {
      });
      else fsMvVideo.pause();
    }
    function toggleMvVideoMute() {
      fsMvVideo.muted = !fsMvVideo.muted;
      if (fsMvVideo.muted) fsMvBarVolume.value = 0;
      else {
        fsMvVideo.volume = 0.8;
        fsMvBarVolume.value = 0.8;
      }
      updateMvBarVideoVolume();
    }
    function updateMvBarVideoVolume() {
      if (!fsMvBarVolume) return;
      const v = fsMvVideo.muted ? 0 : fsMvVideo.volume;
      fsMvBarVolume.value = v;
      fsMvBarVolumeIcon.innerHTML = volumeIconPaths(v);
      fsMvBarMute.classList.toggle("active", fsMvVideo.muted || v === 0);
      fsMvBarMute.title = fsMvVideo.muted || v === 0 ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
    }
    function seekMvVideoOnBar(clientX) {
      const dur = fsMvVideo.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const rect = fsMvBarProgress.getBoundingClientRect();
      let pct = (clientX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct));
      fsMvVideo.currentTime = pct * dur;
      fsMvBarFill.style.width = pct * 100 + "%";
      fsMvBarCur.textContent = formatTime(pct * dur);
    }
    function onMvVideoTimeUpdate() {
      if (!mvVideoMode) return;
      const dur = fsMvVideo.duration;
      const cur = fsMvVideo.currentTime || 0;
      if (Number.isFinite(dur) && dur > 0) {
        fsMvBarFill.style.width = cur / dur * 100 + "%";
        fsMvBarCur.textContent = formatTime(cur);
        fsMvBarTotal.textContent = formatTime(dur);
      }
    }
    let _mvVideoEventsBound = false;
    function bindMvVideoEvents() {
      if (_mvVideoEventsBound) return;
      _mvVideoEventsBound = true;
      ["play", "pause", "waiting", "playing"].forEach((ev) => fsMvVideo.addEventListener(ev, () => {
        if (mvVideoMode) updateMvBarPlayBtn();
      }));
      fsMvVideo.addEventListener("timeupdate", onMvVideoTimeUpdate);
      fsMvVideo.addEventListener("volumechange", () => {
        if (mvVideoMode) updateMvBarVideoVolume();
      });
      fsMvVideo.addEventListener("ended", () => {
        if (mvVideoMode && !biliStep(1)) updateMvBarPlayBtn();
      });
      if (fsVideoMsgBack) fsVideoMsgBack.addEventListener("click", exitVideoMode);
    }
    function initBiliView() {
      if (!biliViewInited) {
        biliViewInited = true;
        bindMvVideoEvents();
        biliSearchInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            doBiliSearch(biliSearchInput.value);
          }
        });
        biliBackRec.addEventListener("click", () => showBiliRecommended(true));
        biliRefreshBtn.addEventListener("click", () => showBiliRecommended(true));
      }
      if (!biliPopularCache) showBiliRecommended(false);
      refreshBiliAvatarOnEnter();
    }
    function biliStateEl(html) {
      biliGrid.innerHTML = "";
      const d = document.createElement("div");
      d.className = "bili-state";
      d.innerHTML = html;
      biliGrid.appendChild(d);
      return d;
    }
    async function showBiliRecommended(force) {
      biliSectionTitle.textContent = "\u6BCF\u65E5\u70ED\u95E8\u63A8\u8350";
      biliBackRec.style.display = "none";
      if (biliPopularCache && !force) {
        renderBiliGrid(biliPopularCache, "rec");
        return;
      }
      biliStateEl('<div class="mv-pick-spin"></div><div>\u6B63\u5728\u52A0\u8F7D bilibili \u63A8\u8350\u2026</div>');
      biliRefreshBtn.classList.add("spinning");
      try {
        const list = await electronAPI.bilibiliPopular(force ? { exclude: biliRenderedBvids.slice() } : {});
        biliPopularCache = Array.isArray(list) ? list : [];
        if (!biliPopularCache.length) {
          const d = biliStateEl("<div>\u6682\u65F6\u6CA1\u6709\u83B7\u53D6\u5230\u63A8\u8350\u5185\u5BB9</div>");
          const btn = document.createElement("button");
          btn.className = "bili-retry";
          btn.type = "button";
          btn.textContent = "\u91CD\u65B0\u52A0\u8F7D";
          btn.addEventListener("click", () => showBiliRecommended(true));
          d.appendChild(btn);
          return;
        }
        renderBiliGrid(biliPopularCache, "rec");
      } catch (e) {
        const d = biliStateEl("<div>\u52A0\u8F7D\u5931\u8D25\uFF1A" + (e.message || e) + "</div>");
        const btn = document.createElement("button");
        btn.className = "bili-retry";
        btn.type = "button";
        btn.textContent = "\u91CD\u65B0\u52A0\u8F7D";
        btn.addEventListener("click", () => showBiliRecommended(true));
        d.appendChild(btn);
      } finally {
        biliRefreshBtn.classList.remove("spinning");
      }
    }
    async function doBiliSearch(keyword) {
      const kw = (keyword || "").trim();
      if (!kw) return;
      const seq = ++biliSearchSeq;
      biliSectionTitle.textContent = "\u641C\u7D22\uFF1A" + kw;
      biliBackRec.style.display = "";
      biliStateEl('<div class="mv-pick-spin"></div><div>\u6B63\u5728\u641C\u7D22\u2026</div>');
      try {
        const list = await electronAPI.bilibiliSearch(kw);
        if (seq !== biliSearchSeq) return;
        const items = Array.isArray(list) ? list : [];
        if (!items.length) {
          biliStateEl("<div>\u6CA1\u6709\u627E\u5230\u4E0E\u300C" + escapeHtml(kw) + "\u300D\u76F8\u5173\u7684\u89C6\u9891</div>");
          return;
        }
        renderBiliGrid(items, "search");
      } catch (e) {
        if (seq !== biliSearchSeq) return;
        biliStateEl("<div>\u641C\u7D22\u5931\u8D25\uFF1A" + escapeHtml(e.message || String(e)) + "</div>");
      }
    }
    function escapeHtml(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    }
    function renderBiliGrid(items, source) {
      biliGrid.innerHTML = "";
      biliRenderedBvids = items.map((v) => v && v.bvid || null).filter(Boolean);
      items.forEach((v, idx) => biliGrid.appendChild(buildBiliCard(v, idx, items)));
    }
    function buildBiliCard(v, idx, items) {
      const card = document.createElement("div");
      card.className = "bili-card";
      const cover = document.createElement("div");
      cover.className = "bili-card-cover";
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      if (v.cover) img.src = v.cover;
      img.addEventListener("error", () => {
        img.style.visibility = "hidden";
      });
      cover.appendChild(img);
      const play = document.createElement("div");
      play.className = "bili-card-play";
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
      cover.appendChild(play);
      const badges = document.createElement("div");
      badges.className = "bili-card-badges";
      const plays = fmtBiliPlay(v.play);
      if (plays) {
        const b = document.createElement("span");
        b.className = "bili-card-badge";
        b.textContent = plays.replace("\u64AD\u653E", "");
        badges.appendChild(b);
      }
      if (v.duration) {
        const b = document.createElement("span");
        b.className = "bili-card-badge";
        b.textContent = v.duration;
        badges.appendChild(b);
      }
      cover.appendChild(badges);
      attachCardFavButton(cover, v);
      card.appendChild(cover);
      const title = document.createElement("div");
      title.className = "bili-card-title";
      title.textContent = v.title || v.bvid;
      card.appendChild(title);
      const meta = document.createElement("div");
      meta.className = "bili-card-meta";
      meta.textContent = v.author ? "UP \xB7 " + v.author : "";
      card.appendChild(meta);
      card.addEventListener("click", () => {
        playBiliVideo(v, { items, index: idx }).catch((e) => console.warn("\u64AD\u653E\u89C6\u9891\u5931\u8D25", e));
      });
      return card;
    }
    const fsDanmakuLayer = $2("fs-danmaku-layer");
    let danmakuList = [];
    let danmakuIdx = 0;
    let danmakuActive = [];
    let danmakuOn = true;
    let danmakuRaf = 0;
    let danmakuLastTs = 0;
    let dmLanes = [];
    const DM_SCROLL_MS = 8500;
    const DM_STATIC_MS = 5e3;
    const DM_LANE_H = 34;
    const DM_TOP_OFFSET = 64;
    function clearDanmaku() {
      for (const d of danmakuActive) d.el.remove();
      danmakuActive = [];
      danmakuList = [];
      danmakuIdx = 0;
      dmLanes = [];
      if (danmakuRaf) {
        cancelAnimationFrame(danmakuRaf);
        danmakuRaf = 0;
      }
    }
    function resetDanmakuCursor() {
      const t = fsMvVideo.currentTime || 0;
      danmakuIdx = 0;
      while (danmakuIdx < danmakuList.length && danmakuList[danmakuIdx].time < t) danmakuIdx++;
      for (const d of danmakuActive) d.el.remove();
      danmakuActive = [];
      dmLanes = [];
    }
    async function loadDanmakuForCid(cid, token) {
      clearDanmaku();
      if (!cid || !danmakuOn) return;
      try {
        const list = await electronAPI.bilibiliDanmaku(cid);
        if (token !== void 0 && token !== mvLoadSeq) return;
        if (!mvVideoMode) return;
        danmakuList = Array.isArray(list) ? list : [];
        resetDanmakuCursor();
        startDanmakuLoop();
      } catch (e) {
      }
    }
    function pickDmLane(W) {
      const H = fsDanmakuLayer.clientHeight || 0;
      const laneCount = Math.max(2, Math.floor((H - DM_TOP_OFFSET - 140) / DM_LANE_H));
      for (let i = 0; i < laneCount; i++) {
        const st = dmLanes[i];
        if (!st || st.x + st.w < W - 60) return i;
      }
      return -1;
    }
    function spawnDanmaku(dm) {
      const layer = fsDanmakuLayer;
      const W = layer.clientWidth;
      if (!W) return;
      const el = document.createElement("div");
      el.className = "dm-item";
      el.textContent = dm.text;
      el.style.color = dm.color || "#fff";
      el.style.fontSize = (dm.size >= 25 ? 19 : 15) + "px";
      const lane = pickDmLane(W);
      if (lane < 0) return;
      if (dm.mode === 5 || dm.mode === 4) {
        el.style.transform = "translateX(-50%)";
        el.style.left = "50%";
        el.style.top = dm.mode === 5 ? DM_TOP_OFFSET + lane * DM_LANE_H + "px" : "";
        if (dm.mode === 4) el.style.bottom = 150 + lane * DM_LANE_H + "px";
        layer.appendChild(el);
        danmakuActive.push({ el, mode: dm.mode, expire: performance.now() + DM_STATIC_MS });
      } else {
        el.style.top = DM_TOP_OFFSET + lane * DM_LANE_H + "px";
        layer.appendChild(el);
        const w = el.offsetWidth || 120;
        const d = { el, mode: 1, x: W, w, speed: (W + w) / (DM_SCROLL_MS / 1e3) };
        danmakuActive.push(d);
        dmLanes[lane] = d;
        el.style.transform = `translate3d(${W}px,0,0)`;
      }
    }
    function danmakuStep(ts) {
      danmakuRaf = 0;
      if (!mvVideoMode || !danmakuOn) return;
      const paused = fsMvVideo.paused;
      const dt = danmakuLastTs && !paused ? Math.min(0.1, (ts - danmakuLastTs) / 1e3) : 0;
      danmakuLastTs = ts;
      const now = fsMvVideo.currentTime || 0;
      while (danmakuIdx < danmakuList.length && danmakuList[danmakuIdx].time <= now) {
        const dm = danmakuList[danmakuIdx++];
        if (dm.time > now - 1.5 && dm.text) spawnDanmaku(dm);
      }
      for (let i = danmakuActive.length - 1; i >= 0; i--) {
        const d = danmakuActive[i];
        if (d.mode === 1) {
          d.x -= d.speed * dt;
          d.el.style.transform = `translate3d(${d.x}px,0,0)`;
          if (d.x + d.w < -20) {
            d.el.remove();
            danmakuActive.splice(i, 1);
          }
        } else if (ts >= d.expire) {
          d.el.remove();
          danmakuActive.splice(i, 1);
        }
      }
      danmakuRaf = requestAnimationFrame(danmakuStep);
    }
    function startDanmakuLoop() {
      danmakuLastTs = 0;
      if (!danmakuRaf) danmakuRaf = requestAnimationFrame(danmakuStep);
    }
    const fsCommentPanel = $2("fs-comment-panel");
    const fsCommentList = $2("fs-comment-list");
    const fsCommentClose = $2("fs-comment-close");
    const fsMvBarComment = $2("fs-mv-bar-comment");
    const fsMvBarDanmaku = $2("fs-mv-bar-danmaku");
    const fsMvBarHide = $2("fs-mv-bar-hide");
    let currentVideoBvid = null;
    let commentForBvid = null;
    let commentLoading = false;
    function closeCommentPanel() {
      fsCommentPanel.classList.remove("show");
    }
    function renderComments(list) {
      fsCommentList.innerHTML = "";
      if (!list.length) {
        fsCommentList.innerHTML = '<div class="cmt-state">\u6682\u65E0\u8BC4\u8BBA</div>';
        return;
      }
      for (const c of list) {
        const item = document.createElement("div");
        item.className = "cmt-item";
        const av = document.createElement("img");
        av.className = "cmt-avatar";
        av.loading = "lazy";
        if (c.avatar) av.src = c.avatar;
        av.addEventListener("error", () => {
          av.style.visibility = "hidden";
        });
        const body = document.createElement("div");
        body.className = "cmt-body";
        const author = document.createElement("div");
        author.className = "cmt-author";
        author.textContent = c.author;
        const text = document.createElement("div");
        text.className = "cmt-text";
        text.textContent = c.message;
        const meta = document.createElement("div");
        meta.className = "cmt-meta";
        meta.textContent = (c.time ? c.time + "  " : "") + (c.like ? "\u{1F44D} " + fmtBiliPlay(c.like).replace("\u64AD\u653E", "") : "");
        body.appendChild(author);
        body.appendChild(text);
        body.appendChild(meta);
        item.appendChild(av);
        item.appendChild(body);
        fsCommentList.appendChild(item);
      }
    }
    async function loadComments() {
      const bvid = currentVideoBvid;
      if (!bvid || commentLoading) return;
      if (commentForBvid === bvid) return;
      commentLoading = true;
      fsCommentList.innerHTML = '<div class="cmt-state"><div class="mv-pick-spin" style="margin:0 auto 12px;"></div>\u6B63\u5728\u52A0\u8F7D\u8BC4\u8BBA\u2026</div>';
      try {
        const list = await electronAPI.bilibiliComments(bvid);
        if (currentVideoBvid !== bvid) return;
        commentForBvid = bvid;
        renderComments(Array.isArray(list) ? list : []);
      } catch (e) {
        if (currentVideoBvid !== bvid) return;
        fsCommentList.innerHTML = "";
        const d = document.createElement("div");
        d.className = "cmt-state";
        d.textContent = "\u8BC4\u8BBA\u52A0\u8F7D\u5931\u8D25\uFF1A" + (e.message || e);
        const btn = document.createElement("button");
        btn.className = "cmt-retry";
        btn.type = "button";
        btn.textContent = "\u91CD\u8BD5";
        btn.addEventListener("click", () => {
          commentForBvid = null;
          loadComments();
        });
        d.appendChild(btn);
        fsCommentList.appendChild(d);
      } finally {
        commentLoading = false;
      }
    }
    if (fsMvBarComment) fsMvBarComment.addEventListener("click", () => {
      fsCommentPanel.classList.toggle("show");
      if (fsCommentPanel.classList.contains("show")) loadComments();
    });
    if (fsCommentClose) fsCommentClose.addEventListener("click", closeCommentPanel);
    if (fsMvBarDanmaku) {
      fsMvBarDanmaku.classList.add("active");
      fsMvBarDanmaku.addEventListener("click", () => {
        danmakuOn = !danmakuOn;
        fsLyrics.classList.toggle("danmaku-on", danmakuOn);
        fsMvBarDanmaku.classList.toggle("active", danmakuOn);
        fsMvBarDanmaku.title = danmakuOn ? "\u5173\u95ED\u5F39\u5E55" : "\u6253\u5F00\u5F39\u5E55";
        if (danmakuOn && mvVideoMode && danmakuList.length) {
          resetDanmakuCursor();
          startDanmakuLoop();
        } else if (!danmakuOn) {
          for (const d of danmakuActive) d.el.remove();
          danmakuActive = [];
        }
      });
    }
    if (fsMvBarHide) fsMvBarHide.addEventListener("click", () => {
      fsMvBar.classList.add("user-hidden");
    });
    fsLyrics.addEventListener("mousemove", () => {
      if (fsMvBar.classList.contains("user-hidden")) fsMvBar.classList.remove("user-hidden");
    });
    fsMvVideo.addEventListener("seeked", () => {
      if (mvVideoMode && danmakuOn) resetDanmakuCursor();
    });
    function updateProgress() {
      const dur = playDuration();
      if (!dur) return;
      const cur = playTime();
      const pct = cur / dur * 100;
      progressBarFill.style.width = `${pct}%`;
      currentTimeEl.textContent = formatTime(cur);
      totalTimeEl.textContent = formatTime(dur);
      fsProgressBarFill.style.width = `${pct}%`;
      fsCurrentTimeEl.textContent = formatTime(cur);
      fsTotalTimeEl.textContent = formatTime(dur);
      if (fsMvBarFill && !mvVideoMode) {
        fsMvBarFill.style.width = `${pct}%`;
        fsMvBarCur.textContent = formatTime(cur);
        fsMvBarTotal.textContent = formatTime(dur);
      }
    }
    function seekOn(barEl, clientX) {
      const dur = playDuration();
      if (!dur) return;
      const rect = barEl.getBoundingClientRect();
      let pct = (clientX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct));
      seekRelative(pct * dur);
    }
    function seekRelative(rel) {
      if (activeOfficialSource === "youtube" && youtubePlayer?.seekTo) {
        youtubePlayer.seekTo(Math.max(0, rel), true);
        officialTime = rel;
        updateProgress();
        return;
      }
      if (activeOfficialSource === "spotify") {
        electronAPI.spotifyControl("seek", rel).catch((e) => console.warn("Spotify \u5B9A\u4F4D\u5931\u8D25:", e));
        officialTime = rel;
        updateProgress();
        return;
      }
      const it = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const off = it && it.cue ? cueStartOf(it) : 0;
      const abs = off + Math.max(0, rel);
      if (engineActive) {
        electronAPI.engineSeek(abs).catch(() => {
        });
        engineTime = abs;
        updateProgress();
      } else if (Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(audio.duration, abs);
      }
      if (fsMvVideo.classList.contains("show")) mvAlignToSong();
      syncMediaSessionPosition(true);
    }
    const morphPlayer = $2("morph-player");
    const mpCard = $2("mp-card");
    const mpCover = $2("mp-cover");
    const mpCoverImg = $2("mp-cover-img");
    const mpMini = $2("mp-mini");
    const mpFull = $2("mp-full");
    const mLerp = (a, b, t) => a + (b - a) * t;
    const mClamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const mClamp01 = (v) => mClamp(v, 0, 1);
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);
    function mParseColor(str) {
      if (!str) return { r: 255, g: 255, b: 255, a: 1 };
      const probe = document.createElement("div");
      probe.style.color = "#000";
      probe.style.color = str;
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      const m = rgb.match(/[\d.]+/g);
      if (!m) return { r: 0, g: 0, b: 0, a: 1 };
      return { r: +m[0], g: +m[1], b: +m[2], a: m[3] === void 0 ? 1 : +m[3] };
    }
    function mMixColor(c1, c2, t) {
      const a = mClamp(mLerp(c1.a, c2.a, t), 0, 1);
      return `rgba(${Math.round(mLerp(c1.r * c1.a, c2.r * c2.a, t) / Math.max(a, 1e-3))},${Math.round(mLerp(c1.g * c1.a, c2.g * c2.a, t) / Math.max(a, 1e-3))},${Math.round(mLerp(c1.b * c1.a, c2.b * c2.a, t) / Math.max(a, 1e-3))},${a})`;
    }
    function mSpeedScale() {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fs-scale"));
      return Number.isFinite(v) && v > 0 ? v : 1;
    }
    const mReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const morph = {
      p: 0,
      shown: false,
      endpoints: null,
      _raf: 0,
      _t0: 0,
      _dur: 0,
      _from: 0,
      _to: 0,
      _ease: easeOutCubic,
      /** 测量迷你/全屏两端矩形与颜色 */
      measure() {
        const bar = $2("player-bar").getBoundingClientRect();
        const bc = $2("bar-cover").getBoundingClientRect();
        const w = window.innerWidth, h = window.innerHeight;
        const fullSize = Math.max(200, Math.min(w - 48, h * 0.42, 360));
        const bgVar = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#f6f7f9";
        this.endpoints = {
          miniCard: { x: bar.left, y: bar.top, w: bar.width, h: bar.height },
          fullCard: { x: 0, y: 0, w, h },
          miniCover: { x: bc.left, y: bc.top, s: bc.width, r: 10 },
          fullCover: { x: (w - fullSize) / 2, y: 56, s: fullSize, r: 32 },
          miniCardColor: mParseColor(getComputedStyle($2("player-bar")).backgroundColor),
          fullCardColor: mParseColor(bgVar)
        };
        const contentTop = 56 + fullSize + 24;
        $2("mp-titleblock").style.top = contentTop + "px";
        $2("mp-seekwrap").style.top = contentTop + 56 + "px";
        $2("mp-mainctrl").style.top = contentTop + 104 + "px";
      },
      /** 按 p 渲染全部绑定属性 */
      render() {
        const p = this.p, e = this.endpoints;
        const x = mLerp(e.miniCard.x, e.fullCard.x, p);
        const y = mLerp(e.miniCard.y, e.fullCard.y, p);
        const cw = mLerp(e.miniCard.w, e.fullCard.w, p);
        const ch = mLerp(e.miniCard.h, e.fullCard.h, p);
        mpCard.style.transform = `translate(${x}px,${y}px)`;
        mpCard.style.width = cw + "px";
        mpCard.style.height = ch + "px";
        mpCard.style.background = mMixColor(e.miniCardColor, e.fullCardColor, p);
        const cx = mLerp(e.miniCover.x, e.fullCover.x, p);
        const cy = mLerp(e.miniCover.y, e.fullCover.y, p);
        const cs = mLerp(e.miniCover.s, e.fullCover.s, p);
        const cr = mLerp(e.miniCover.r, e.fullCover.r, easeOutCubic(p));
        mpCover.style.transform = `translate(${cx}px,${cy}px)`;
        mpCover.style.width = cs + "px";
        mpCover.style.height = cs + "px";
        mpCover.style.borderRadius = cr + "px";
        mpMini.style.opacity = mClamp01(1 - p / 0.45);
        const fullOp = mClamp01((p - 0.4) / 0.35);
        mpFull.style.opacity = fullOp;
        mpFull.style.pointerEvents = p > 0.6 ? "auto" : "none";
      },
      _frame(now) {
        const t = mClamp01((now - this._t0) / Math.max(1, this._dur));
        this.p = mLerp(this._from, this._to, this._ease(t));
        this.render();
        if (t < 1) {
          this._raf = requestAnimationFrame((n) => this._frame(n));
        } else {
          this._raf = 0;
          if (this._to === 0) this._onClosed();
        }
      },
      _stopAnim() {
        if (this._raf) {
          cancelAnimationFrame(this._raf);
          this._raf = 0;
        }
      },
      _runTo(target, baseDur, easeFn) {
        this._stopAnim();
        this._from = this.p;
        this._to = target;
        this._dur = mReduced ? 160 : baseDur * mSpeedScale();
        this._ease = mReduced ? (t) => t : easeFn;
        this._t0 = performance.now();
        this._raf = requestAnimationFrame((n) => this._frame(n));
      },
      /** 打开：迷你 → 全屏 */
      open() {
        if (this.shown || currentIndex < 0) return;
        this.measure();
        this.p = 0;
        this.shown = true;
        morphPlayer.classList.add("live");
        $2("player-bar").style.visibility = "hidden";
        syncMorphState(true);
        this.render();
        this._runTo(1, 320, easeOutQuint);
      },
      /** 关闭：全屏 → 迷你 */
      close() {
        if (!this.shown) return;
        this._runTo(0, 220, easeOutCubic);
      },
      _onClosed() {
        this.shown = false;
        this.p = 0;
        morphPlayer.classList.remove("live");
        $2("player-bar").style.visibility = "";
        this.render();
      }
    };
    let surfaceDrag = null;
    mpFull.addEventListener("pointerdown", (e) => {
      if (!morph.shown) return;
      if (e.target.closest("button")) return;
      const travel = Math.max(240, window.innerHeight - morph.endpoints.miniCard.h - 40);
      surfaceDrag = { id: e.pointerId, startY: e.clientY, startP: morph.p, lastY: e.clientY, lastT: performance.now(), vy: 0, travel, moved: false };
      morph._stopAnim();
    });
    window.addEventListener("pointermove", (e) => {
      const d = surfaceDrag;
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.startY;
      if (Math.abs(dy) > 3) d.moved = true;
      const now = performance.now();
      const dt = now - d.lastT;
      if (dt > 0) d.vy = 0.7 * d.vy + 0.3 * ((e.clientY - d.lastY) / dt) * 1e3;
      d.lastY = e.clientY;
      d.lastT = now;
      morph.p = mClamp01(d.startP + dy / d.travel);
      morph.render();
    });
    window.addEventListener("pointerup", (e) => {
      const d = surfaceDrag;
      if (!d || e.pointerId !== d.id) return;
      surfaceDrag = null;
      if (morph.p < 0.75 || d.vy > 600) morph.close();
      else morph._runTo(1, 180, easeOutCubic);
    });
    function fmtMorphTime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return "0:00";
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return m + ":" + (s < 10 ? "0" : "") + s;
    }
    function syncMorphState(force) {
      if (!morph.shown && !force) return;
      $2("mp-mini-title").textContent = $2("bar-song-title").textContent;
      $2("mp-mini-artist").textContent = $2("bar-song-artist").textContent;
      $2("mp-title").textContent = $2("bar-song-title").textContent;
      $2("mp-artist").textContent = $2("bar-song-artist").textContent;
      const rawSrc = $2("bar-cover-img").getAttribute("src");
      const want = rawSrc && !rawSrc.endsWith("#") ? rawSrc : "default_cover.png";
      if (mpCoverImg.getAttribute("src") !== want) mpCoverImg.src = want;
      const favOn = $2("bar-fav-btn").classList.contains("active");
      $2("mp-fav").classList.toggle("on", favOn);
      const tri = '<path d="M8 5v14l11-7z"/>';
      const pause = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
      const iconHtml = isPlaying ? pause : tri;
      ["mp-mini-play-icon", "mp-play-main-icon"].forEach((id) => {
        if ($2(id).innerHTML.trim() !== iconHtml) $2(id).innerHTML = iconHtml;
      });
      $2("mp-shuffle").classList.toggle("on", playMode === "shuffle");
      $2("mp-mode").classList.toggle("on", playMode !== "list");
      const track = $2("mp-seektrack");
      if (!track.classList.contains("dragging")) {
        const t = playTime(), dur = playDuration();
        const frac = dur > 0 ? mClamp01(t / dur) : 0;
        $2("mp-seekfill").style.width = frac * 100 + "%";
        $2("mp-seekknob").style.left = frac * 100 + "%";
        $2("mp-cur").textContent = fmtMorphTime(t);
        $2("mp-total").textContent = fmtMorphTime(dur);
      }
    }
    setInterval(syncMorphState, 200);
    const dockMiniEl = $2("dock-mini");
    const dmCoverEl = $2("dm-cover");
    const dmTitleEl = $2("dm-title");
    const dmArtistEl = $2("dm-artist");
    const dmPlayIconEl = $2("dm-play-icon");
    const dmCurEl = $2("dm-cur"), dmTotalEl = $2("dm-total");
    const dmFillEl = $2("dm-fill");
    const dmBgEl = $2("dm-bg");
    const dockQueueEl = $2("dock-queue");
    const homeDateEl = $2("home-date");
    let dockCollapsed = store.getItem("msp-dock-collapsed") === "1";
    function applyDockState() {
      document.body.classList.toggle("dock-collapsed", dockCollapsed);
      try {
        store.setItem("msp-dock-collapsed", dockCollapsed ? "1" : "0");
      } catch (e) {
      }
    }
    function setDockCollapsed(v) {
      dockCollapsed = v;
      applyDockState();
    }
    applyDockState();
    $2("dock-collapse-btn").addEventListener("click", () => setDockCollapsed(true));
    $2("dm-expand").addEventListener("click", () => setDockCollapsed(false));
    $2("dock-lyrics-btn").addEventListener("click", () => toggleFullscreen());
    $2("dm-prev").addEventListener("click", () => $2("prev-btn").click());
    $2("dm-next").addEventListener("click", () => $2("next-btn").click());
    $2("dm-play").addEventListener("click", () => $2("play-btn").click());
    dmCoverEl.addEventListener("click", () => setDockCollapsed(false));
    $2("dm-info").addEventListener("click", () => setDockCollapsed(false));
    let dmSeekDragging = false;
    function dmSeekFromX(clientX) {
      const dur = playDuration();
      if (!dur) return;
      const r = dmBgEl.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      seekRelative(frac * dur);
    }
    dmBgEl.addEventListener("pointerdown", (e) => {
      dmSeekDragging = true;
      try {
        dmBgEl.setPointerCapture(e.pointerId);
      } catch (err) {
      }
      dmSeekFromX(e.clientX);
    });
    dmBgEl.addEventListener("pointermove", (e) => {
      if (dmSeekDragging) dmSeekFromX(e.clientX);
    });
    dmBgEl.addEventListener("pointerup", () => {
      dmSeekDragging = false;
    });
    dmBgEl.addEventListener("pointercancel", () => {
      dmSeekDragging = false;
    });
    function syncDockMini() {
      const hasSong = playerBar.classList.contains("visible");
      const collapsed = document.body.classList.contains("dock-collapsed");
      dockMiniEl.classList.toggle("on", collapsed && hasSong && document.body.classList.contains("player-dock"));
      if (!dockMiniEl.classList.contains("on")) return;
      dmTitleEl.textContent = $2("bar-song-title").textContent || "\u672A\u5728\u64AD\u653E";
      dmArtistEl.textContent = $2("bar-song-artist").textContent || "\u2014";
      const raw = $2("bar-cover-img").getAttribute("src");
      const want = raw && !raw.endsWith("#") ? raw : "default_cover.png";
      if (dmCoverEl.getAttribute("src") !== want) dmCoverEl.src = want;
      const iconHtml = isPlaying ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
      if (dmPlayIconEl.innerHTML.trim() !== iconHtml) dmPlayIconEl.innerHTML = iconHtml;
      const t = playTime(), dur = playDuration();
      dmCurEl.textContent = fmtMorphTime(t);
      dmTotalEl.textContent = fmtMorphTime(dur);
      const frac = dur > 0 ? Math.max(0, Math.min(1, t / dur)) : 0;
      dmFillEl.style.width = frac * 100 + "%";
    }
    let dqSig = "";
    function renderDockQueue() {
      const sig = playlistData.length + ":" + currentIndex;
      if (sig === dqSig) return;
      dqSig = sig;
      if (!playlistData.length) {
        dockQueueEl.innerHTML = '<div class="dq-empty">\u64AD\u653E\u961F\u5217\u4E3A\u7A7A</div>';
        return;
      }
      let html = "";
      for (let i = 0; i < playlistData.length; i++) {
        const it = playlistData[i];
        const isCur = i === currentIndex;
        const nameStyle = isCur ? "color:var(--accent);" : "";
        html += `<button class="dqrow" data-idx="${i}">
          <img src="${it.cover || "default_cover.png"}" onerror="this.src='default_cover.png'">
          <div style="flex:1;min-width:0;">
            <div class="dq-name" style="${nameStyle}">${escapeHtml(it.title || it.name || "\u672A\u77E5")}</div>
            <div class="dq-artist">${escapeHtml(it.artist || "\u2014")}</div>
          </div>
        </button>`;
      }
      dockQueueEl.innerHTML = html;
      dockQueueEl.querySelectorAll(".dqrow").forEach((btn) => {
        btn.addEventListener("click", () => playSong(+btn.dataset.idx));
      });
      const curBtn = dockQueueEl.querySelector('.dqrow[data-idx="' + currentIndex + '"]');
      if (curBtn) curBtn.scrollIntoView({ block: "nearest" });
    }
    setInterval(() => {
      syncDockMini();
      renderDockQueue();
    }, 200);
    if (homeDateEl) {
      const week = ["\u661F\u671F\u65E5", "\u661F\u671F\u4E00", "\u661F\u671F\u4E8C", "\u661F\u671F\u4E09", "\u661F\u671F\u56DB", "\u661F\u671F\u4E94", "\u661F\u671F\u516D"];
      const d = /* @__PURE__ */ new Date();
      homeDateEl.textContent = d.getFullYear() + "\u5E74" + (d.getMonth() + 1) + "\u6708" + d.getDate() + "\u65E5 \xB7 " + week[d.getDay()];
    }
    const mpSeekTrack = $2("mp-seektrack");
    let seekDrag = null;
    function seekFracFromX(clientX) {
      const r = mpSeekTrack.getBoundingClientRect();
      return mClamp01((clientX - r.left) / r.width);
    }
    mpSeekTrack.addEventListener("pointerdown", (e) => {
      if (!morph.shown) return;
      e.stopPropagation();
      seekDrag = { id: e.pointerId };
      mpSeekTrack.setPointerCapture(e.pointerId);
      mpSeekTrack.classList.add("dragging");
      const frac = seekFracFromX(e.clientX);
      $2("mp-seekfill").style.width = frac * 100 + "%";
      $2("mp-seekknob").style.left = frac * 100 + "%";
      $2("mp-cur").textContent = fmtMorphTime(frac * playDuration());
    });
    mpSeekTrack.addEventListener("pointermove", (e) => {
      if (!seekDrag || e.pointerId !== seekDrag.id) return;
      const frac = seekFracFromX(e.clientX);
      $2("mp-seekfill").style.width = frac * 100 + "%";
      $2("mp-seekknob").style.left = frac * 100 + "%";
      $2("mp-cur").textContent = fmtMorphTime(frac * playDuration());
    });
    function endSeek(e) {
      if (!seekDrag || e.pointerId !== seekDrag.id) return;
      const frac = seekFracFromX(e.clientX);
      seekDrag = null;
      mpSeekTrack.classList.remove("dragging");
      seekRelative(frac * playDuration());
    }
    mpSeekTrack.addEventListener("pointerup", endSeek);
    mpSeekTrack.addEventListener("pointercancel", endSeek);
    $2("mp-chevron").addEventListener("click", () => morph.close());
    $2("mp-mini-play").addEventListener("click", () => $2("play-btn").click());
    $2("mp-mini-next").addEventListener("click", () => $2("next-btn").click());
    $2("mp-play-main").addEventListener("click", () => $2("play-btn").click());
    $2("mp-prev").addEventListener("click", () => $2("prev-btn").click());
    $2("mp-next").addEventListener("click", () => $2("next-btn").click());
    $2("mp-shuffle").addEventListener("click", () => $2("shuffle-btn").click());
    $2("mp-mode").addEventListener("click", () => $2("mode-btn").click());
    $2("mp-fav").addEventListener("click", () => $2("bar-fav-btn").click());
    $2("mp-tool-lyrics").addEventListener("click", () => {
      morph.close();
      if (!isFullscreen) toggleFullscreen();
    });
    const mpSheetEl = $2("mp-sheet");
    function openMpSheet(title, bodyHtml) {
      $2("mp-sheet-title").textContent = title;
      $2("mp-sheet-body").innerHTML = bodyHtml;
      mpSheetEl.classList.remove("closing");
      mpSheetEl.classList.add("show");
    }
    function closeMpSheet() {
      if (!mpSheetEl.classList.contains("show")) return;
      mpSheetEl.classList.add("closing");
      setTimeout(() => {
        mpSheetEl.classList.remove("show", "closing");
      }, 170);
    }
    $2("mp-sheet-dim").addEventListener("click", closeMpSheet);
    $2("mp-tool-queue").addEventListener("click", () => {
      let html = "";
      for (let i = currentIndex + 1; i < playlistData.length && i < currentIndex + 101; i++) {
        const it = playlistData[i];
        const cover = it.cover || "default_cover.png";
        const artist = it.artist || "\u2014";
        html += `<button class="mp-qrow" data-idx="${i}">
          <img class="mp-qrow-cover" src="${cover}" onerror="this.src='default_cover.png'">
          <div style="flex:1;min-width:0;">
            <div class="mp-qrow-name">${escapeHtml(it.title || it.name || "\u672A\u77E5")}</div>
            <div class="mp-qrow-artist">${escapeHtml(artist)}</div>
          </div>
        </button>`;
      }
      if (!html) html = '<div style="padding:20px;text-align:center;color:var(--m-text-2);font-size:13px;">\u961F\u5217\u4E2D\u6CA1\u6709\u66F4\u591A\u6B4C\u66F2</div>';
      openMpSheet("\u63A5\u4E0B\u6765\u64AD\u653E", html);
      mpSheetEl.querySelectorAll(".mp-qrow").forEach((btn) => {
        btn.addEventListener("click", () => {
          closeMpSheet();
          playSong(+btn.dataset.idx);
        });
      });
    });
    $2("mp-tool-more").addEventListener("click", () => {
      const modeText = playMode === "list" ? "\u5217\u8868\u5FAA\u73AF" : playMode === "single" ? "\u5355\u66F2\u5FAA\u73AF" : "\u968F\u673A\u64AD\u653E";
      const html = `
        <button class="mp-sheet-item" data-act="fav">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          ${$2("bar-fav-btn").classList.contains("active") ? "\u53D6\u6D88\u6536\u85CF" : "\u6536\u85CF"}
        </button>
        <button class="mp-sheet-item" data-act="mode">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
          \u64AD\u653E\u6A21\u5F0F<span class="msi-sub">${modeText}</span>
        </button>
        <button class="mp-sheet-item" data-act="sp">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12h3l2-7 4 14 3-9 2 4h6"/></svg>
          \u4FE1\u53F7\u8DEF\u5F84
        </button>
        <button class="mp-sheet-item" data-act="lyrics">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/></svg>
          \u5168\u5C4F\u6B4C\u8BCD
        </button>`;
      openMpSheet("\u66F4\u591A", html);
      mpSheetEl.querySelectorAll(".mp-sheet-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const act = btn.dataset.act;
          closeMpSheet();
          if (act === "fav") $2("bar-fav-btn").click();
          else if (act === "mode") $2("mode-btn").click();
          else if (act === "sp") $2("sp-btn").click();
          else if (act === "lyrics") {
            morph.close();
            if (!isFullscreen) toggleFullscreen();
          }
        });
      });
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (mpSheetEl.classList.contains("show")) closeMpSheet();
        else if (morph.shown) morph.close();
      }
    });
    mpCoverImg.addEventListener("error", () => {
      if (mpCoverImg.getAttribute("src") !== "default_cover.png") {
        mpCoverImg.src = "default_cover.png";
      } else {
        mpCoverImg.removeAttribute("src");
      }
    });
    [$2("bar-cover"), $2("bar-song-info")].forEach((el) => {
      el.style.cursor = "pointer";
      el.addEventListener("click", () => morph.open());
    });
    function renderFullscreenLyrics() {
      resetLyricScroll();
      currentActiveLyricIdx = -1;
      if (lyricsData.length === 0) {
        renderFullscreenLyricsEmpty();
        return;
      }
      fsNoLyrics.style.display = "none";
      fsLyricsContainer.innerHTML = '<div id="fs-no-lyrics"></div>';
      lyricsData.forEach((line, idx) => {
        const div = document.createElement("div");
        div.className = "fs-lyric-line";
        div.dataset.index = idx;
        div.textContent = line.text;
        if (line.translation) {
          const tl = document.createElement("span");
          tl.className = "lyric-translation";
          tl.textContent = line.translation;
          div.appendChild(tl);
        }
        fsLyricsContainer.appendChild(div);
      });
    }
    function renderFullscreenLyricsPlain(plainText, translationText) {
      if (!plainText) {
        renderFullscreenLyricsEmpty();
        return;
      }
      fsNoLyrics.style.display = "none";
      fsLyricsContainer.innerHTML = '<div id="fs-no-lyrics"></div>';
      const lines = plainText.split("\n").filter((l) => l.trim());
      const translations = translationText ? stripLrcTags(translationText) : [];
      lines.forEach((line, i) => {
        const div = document.createElement("div");
        div.className = "fs-lyric-line";
        div.textContent = line;
        if (translations[i]) {
          const tl = document.createElement("span");
          tl.className = "lyric-translation";
          tl.textContent = translations[i];
          div.appendChild(tl);
        }
        fsLyricsContainer.appendChild(div);
      });
    }
    function renderFullscreenLyricsEmpty() {
      fsNoLyrics.style.display = "block";
      fsNoLyrics.textContent = "\u6682\u65E0\u6B4C\u8BCD";
      fsLyricsContainer.innerHTML = "";
      fsLyricsContainer.appendChild(fsNoLyrics);
      const plLines = document.querySelectorAll(".pl-lyric-line");
      plLines.forEach((l) => {
        l.textContent = "";
      });
      currentActiveLyricIdx = -1;
    }
    const lyricScrollState = { userScrolling: false, resumeTimer: null };
    let currentActiveLyricIdx = -1;
    function pauseLyricAutoScroll() {
      if (!isFullscreen) return;
      lyricScrollState.userScrolling = true;
      clearTimeout(lyricScrollState.resumeTimer);
      lyricScrollState.resumeTimer = setTimeout(() => {
        lyricScrollState.userScrolling = false;
        followActiveLyric();
      }, 2500);
    }
    function resetLyricScroll() {
      lyricScrollState.userScrolling = false;
      clearTimeout(lyricScrollState.resumeTimer);
      currentActiveLyricIdx = -2;
    }
    function followActiveLyric() {
      if (!isFullscreen || lyricsData.length === 0) return;
      if (lyricScrollState.userScrolling) return;
      if (currentActiveLyricIdx < 0) return;
      const lines = fsLyricsContainer.querySelectorAll(".fs-lyric-line");
      const activeLine = lines[currentActiveLyricIdx];
      if (activeLine) activeLine.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    function updateLyricsHighlight() {
      if (lyricsData.length === 0) return;
      const currentTime = playTime();
      let activeIdx = -1;
      for (let i = lyricsData.length - 1; i >= 0; i--) {
        if (currentTime >= lyricsData[i].time) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx === currentActiveLyricIdx) return;
      currentActiveLyricIdx = activeIdx;
      bus.emit(EVENTS.LYRIC_LINE, {
        index: activeIdx,
        text: activeIdx >= 0 ? lyricsData[activeIdx].text || "" : "",
        time: activeIdx >= 0 ? lyricsData[activeIdx].time : 0
      });
      const plPrev = document.querySelector(".pl-lyric-prev");
      const plActive = document.querySelector(".pl-lyric-active");
      const plNext = document.querySelector(".pl-lyric-next");
      if (plPrev && plActive && plNext) {
        plPrev.textContent = activeIdx > 0 ? lyricsData[activeIdx - 1].text || "" : "";
        plActive.textContent = activeIdx >= 0 ? lyricsData[activeIdx].text || "" : "";
        plNext.textContent = activeIdx >= 0 && activeIdx < lyricsData.length - 1 ? lyricsData[activeIdx + 1].text || "" : "";
      }
      if (!isFullscreen) return;
      const lines = fsLyricsContainer.querySelectorAll(".fs-lyric-line");
      lines.forEach((line, idx) => {
        line.classList.remove("active", "past");
        if (idx < activeIdx) line.classList.add("past");
        else if (idx === activeIdx) line.classList.add("active");
      });
      followActiveLyric();
    }
    function toggleFullscreen() {
      clearTimeout(toggleFullscreen._t);
      if (!isFullscreen) {
        isFullscreen = true;
        fsLyrics.classList.remove("fs-leaving");
        fsLyrics.classList.add("show");
        fsBtn.classList.add("exit");
        fsBtn.title = "\u9000\u51FA\u5168\u5C4F";
        resetLyricScroll();
        updateLyricsHighlight();
        if (customBgUrl && isVideoBgUrl(customBgUrl) && fsBgVideo) {
          const p = fsBgVideo.play();
          if (p && p.catch) p.catch(() => {
          });
        }
        if (appBgVideo && !appBgVideo.paused) appBgVideo.pause();
        if (mvHiddenByExit && currentMvKey && fsMvVideo.src && fsMvVideo.readyState > 0 && !mvStreamBroken) {
          fsMvVideo.classList.add("show");
          fsLyrics.classList.add("mv-mode");
          fsMvBtn.style.color = "#ff4757";
          showMvBar();
          mvAlignToSong();
          if (isPlaying) fsMvVideo.play().catch(() => {
          });
          startMvSync();
          mvHiddenByExit = false;
        } else if (mvHiddenByExit) {
          mvHiddenByExit = false;
        }
      } else {
        if (mvVideoMode) {
          exitVideoMode();
          return;
        }
        isFullscreen = false;
        fsBtn.classList.remove("exit");
        fsBtn.title = "\u5168\u5C4F";
        fsLyrics.classList.add("fs-leaving");
        if (appBgVideo && appBgVideo.paused) {
          const p = appBgVideo.play();
          if (p && p.catch) p.catch(() => {
          });
        }
        if (fsBgVideo && !fsBgVideo.paused) fsBgVideo.pause();
        closeMvPicker();
        if (fsMvVideo.classList.contains("show")) {
          if (currentMvKey) {
            mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
          }
          fsMvVideo.classList.remove("show");
          hideMvBar();
          stopMvSync();
          fsMvVideo.pause();
          mvHiddenByExit = true;
        }
        toggleFullscreen._t = setTimeout(() => {
          fsLyrics.classList.remove("show", "fs-leaving");
        }, Math.round(620 / fsAnimSpeed));
      }
    }
    let mvLoading = false;
    let mvOsFullscreen = false;
    const mvProgressMap = {};
    let currentMvKey = null;
    let currentMvUrlRes = null;
    let mvHiddenByExit = false;
    let mvLoadSeq = 0;
    let mvFetchAbort = null;
    let mvDashUrl = null;
    let currentMvVid = null;
    let mvFatalNotifiedFor = 0;
    let mvStreamBroken = false;
    let mvSyncTimer = null;
    function mvMaxSeekable() {
      const buf = fsMvVideo.buffered;
      if (buf && buf.length) {
        try {
          return buf.end(buf.length - 1);
        } catch {
        }
      }
      return Infinity;
    }
    function mvAlignToSong() {
      const t = playTime();
      if (!Number.isFinite(t) || fsMvVideo.readyState === 0) return;
      const target = Math.max(0, Math.min(t, mvMaxSeekable()));
      if (Math.abs(fsMvVideo.currentTime - target) > 0.05) fsMvVideo.currentTime = target;
    }
    function startMvSync() {
      stopMvSync();
      mvSyncTimer = setInterval(() => {
        if (!fsMvVideo.classList.contains("show")) {
          stopMvSync();
          return;
        }
        const t = playTime();
        if (!Number.isFinite(t)) return;
        if (!isPlaying) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          return;
        }
        if (Number.isFinite(fsMvVideo.duration) && fsMvVideo.duration > 0 && t >= fsMvVideo.duration - 0.1) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          if (fsMvVideo.playbackRate !== 1) fsMvVideo.playbackRate = 1;
          return;
        }
        const maxBuf = mvMaxSeekable();
        if (t > maxBuf + 0.5) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          return;
        }
        if (fsMvVideo.paused && fsMvVideo.readyState > 2) fsMvVideo.play().catch(() => {
        });
        if (fsMvVideo.seeking || fsMvVideo.readyState === 0) return;
        const diff = t - fsMvVideo.currentTime;
        const adiff = Math.abs(diff);
        if (adiff > 0.6) {
          fsMvVideo.currentTime = Math.max(0, Math.min(t, maxBuf));
          if (fsMvVideo.playbackRate !== 1) fsMvVideo.playbackRate = 1;
        } else if (adiff > 0.15) {
          fsMvVideo.playbackRate = diff > 0 ? 1.06 : 0.94;
        } else if (fsMvVideo.playbackRate !== 1) {
          fsMvVideo.playbackRate = 1;
        }
      }, 250);
    }
    function stopMvSync() {
      if (mvSyncTimer) {
        clearInterval(mvSyncTimer);
        mvSyncTimer = null;
      }
      fsMvVideo.playbackRate = 1;
    }
    async function toggleMV() {
      if (mvVideoMode) {
        exitVideoMode();
        return;
      }
      if (fsMvVideo.classList.contains("show")) {
        if (currentMvKey) {
          mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
        }
        fsMvVideo.classList.remove("show");
        hideMvBar();
        closeMvPicker();
        fsLyrics.classList.remove("mv-mode");
        stopMvSync();
        fsMvVideo.pause();
        fsMvBtn.style.color = "";
        mvHiddenByExit = false;
        if (mvOsFullscreen) {
          electronAPI.toggleFullscreen();
          mvOsFullscreen = false;
          const fsb = $2("fs-top-fullscreen");
          const svg = fsb.querySelector("svg");
          svg.innerHTML = '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
          fsb.title = "MV \u5168\u5C4F";
        }
        return;
      }
      if (mvLoading) return;
      const title = (fsSongTitle.textContent || "").trim();
      const artist = (fsSongArtist.textContent || "").trim();
      if (!title || title === "\u2014") {
        alert("\u8BF7\u5148\u64AD\u653E\u4E00\u9996\u6B4C\u66F2");
        return;
      }
      const mvKey = `${title}|${artist}`;
      if (currentMvKey === mvKey && currentMvUrlRes && fsMvVideo.src && fsMvVideo.readyState > 0 && !mvStreamBroken) {
        fsMvVideo.classList.add("show");
        fsLyrics.classList.add("mv-mode");
        fsMvBtn.style.color = "#ff4757";
        showMvBar();
        mvAlignToSong();
        if (isPlaying) fsMvVideo.play().catch(() => {
        });
        startMvSync();
        mvHiddenByExit = false;
        return;
      }
      mvLoading = true;
      fsMvBtn.classList.add("mv-loading");
      const token = ++mvLoadSeq;
      try {
        const results = await searchMvCandidates(title, artist);
        if (token !== mvLoadSeq) return;
        mvPickerCache = { key: mvKey, results };
        if (!results.length) {
          openMvPicker({ notice: "\u672A\u5728 B\u7AD9 \u627E\u5230\u76F8\u5173 MV\uFF0C\u53EF\u70B9\u53F3\u4E0A\u89D2\u91CD\u65B0\u641C\u7D22" });
          return;
        }
        await loadAndPlayMv(results[0], token);
      } catch (e) {
        if (token !== mvLoadSeq) return;
        console.error("MV \u52A0\u8F7D\u5931\u8D25", e);
        openMvPicker({ notice: "MV \u52A0\u8F7D\u5931\u8D25\uFF1A" + (e.message || e) });
      } finally {
        if (token === mvLoadSeq) {
          mvLoading = false;
          fsMvBtn.classList.remove("mv-loading");
          if (!fsMvVideo.classList.contains("show")) fsMvBtn.style.color = "";
        }
      }
    }
    function currentSongMvKey() {
      return `${(fsSongTitle.textContent || "").trim()}|${(fsSongArtist.textContent || "").trim()}`;
    }
    async function searchMvCandidates(title, artist) {
      const [a, b] = await Promise.all([
        electronAPI.bilibiliSearch(`${title} ${artist} \u5B98\u65B9MV`).catch(() => []),
        electronAPI.bilibiliSearch(`${title} ${artist} MV`).catch(() => [])
      ]);
      const map = /* @__PURE__ */ new Map();
      for (const v of [...a || [], ...b || []]) {
        if (v && v.bvid && !map.has(v.bvid)) map.set(v.bvid, v);
      }
      return scoreMvResults(Array.from(map.values()), title);
    }
    function teardownMvStream() {
      if (mvFetchAbort) {
        try {
          mvFetchAbort.abort();
        } catch (e) {
        }
        mvFetchAbort = null;
      }
      if (_dashMediaSource) {
        const ms = _dashMediaSource;
        _dashMediaSource = null;
        try {
          if (ms.readyState === "open") ms.endOfStream();
        } catch (e) {
        }
        try {
          ms.close();
        } catch (e) {
        }
      }
      if (mvDashUrl) {
        try {
          URL.revokeObjectURL(mvDashUrl);
        } catch (e) {
        }
        mvDashUrl = null;
      }
      try {
        fsMvVideo.pause();
      } catch (e) {
      }
      fsMvVideo.removeAttribute("src");
      fsMvVideo.load();
    }
    function destroyMvPlayback() {
      mvLoadSeq++;
      teardownMvStream();
    }
    function onMvFatal(msg) {
      mvStreamBroken = true;
      if (!fsLyrics.classList.contains("show")) return;
      if (mvFatalNotifiedFor === mvLoadSeq) return;
      mvFatalNotifiedFor = mvLoadSeq;
      console.warn("MV \u81F4\u547D\u9519\u8BEF:", msg);
      if (mvVideoMode) showVideoError(msg, true);
      else openMvPicker({ error: msg + "\uFF0C\u53EF\u6362\u4E00\u4E2A MV \u6765\u6E90" });
    }
    function bindMvReady(token, withAudio) {
      const onMeta = () => {
        if (token !== mvLoadSeq) {
          fsMvVideo.removeEventListener("loadedmetadata", onMeta);
          return;
        }
        fsMvVideo.removeEventListener("loadedmetadata", onMeta);
        if (!withAudio) mvAlignToSong();
      };
      const onCp = () => {
        if (token !== mvLoadSeq) {
          fsMvVideo.removeEventListener("canplay", onCp);
          return;
        }
        fsMvVideo.removeEventListener("canplay", onCp);
        mvFatalNotifiedFor = 0;
        mvStreamBroken = false;
        hideVideoError();
        if (!withAudio) mvAlignToSong();
      };
      const onErr = () => {
        fsMvVideo.removeEventListener("loadedmetadata", onMeta);
        fsMvVideo.removeEventListener("canplay", onCp);
        fsMvVideo.removeEventListener("error", onErr);
        if (token !== mvLoadSeq) return;
        const ve = fsMvVideo.error;
        onMvFatal(ve ? "\u89C6\u9891\u6D41\u9519\u8BEF\uFF08code " + ve.code + "\uFF09" : "\u89C6\u9891\u6D41\u9519\u8BEF");
      };
      fsMvVideo.addEventListener("loadedmetadata", onMeta);
      fsMvVideo.addEventListener("canplay", onCp);
      fsMvVideo.addEventListener("error", onErr);
    }
    async function loadAndPlayMv(vid, opts) {
      let token, withAudio = false;
      if (opts && typeof opts === "object") {
        token = opts.token;
        withAudio = !!opts.withAudio;
      } else token = opts;
      if (token == null) token = ++mvLoadSeq;
      if (token !== mvLoadSeq) return false;
      mvLoading = true;
      fsMvBtn.classList.add("mv-loading");
      teardownMvStream();
      stopMvSync();
      if (withAudio) showVideoError("\u6B63\u5728\u52A0\u8F7D\u89C6\u9891\u2026", false);
      else hideVideoError();
      setMvRowPicking(vid.bvid, true);
      try {
        const urlRes = await electronAPI.bilibiliVideoUrl(vid.bvid);
        if (token !== mvLoadSeq) return false;
        if (!urlRes || !urlRes.url) throw new Error("\u65E0\u6CD5\u83B7\u53D6\u89C6\u9891\u64AD\u653E\u5730\u5740");
        currentMvVid = vid;
        mvFatalNotifiedFor = 0;
        mvStreamBroken = false;
        if (withAudio) {
          currentMvKey = null;
          currentMvUrlRes = null;
          fsMvVideo.muted = false;
          fsMvVideo.volume = Math.max(0, Math.min(1, parseFloat(fsMvBarVolume && fsMvBarVolume.value) || 0.8));
          updateMvBarVideoVolume();
          updateVideoStats(urlRes.stat, vid.play);
        } else {
          currentMvKey = currentSongMvKey();
          currentMvUrlRes = urlRes;
          fsMvVideo.muted = true;
        }
        fsMvVideo.classList.add("show");
        fsLyrics.classList.add("mv-mode");
        if (!withAudio) fsMvBtn.style.color = "#ff4757";
        showMvBar();
        if (urlRes.dash) {
          if (withAudio) {
            await playDashMv(urlRes, token, true);
          } else {
            await playDashMv(urlRes, token, false);
          }
        } else {
          bindMvReady(token, withAudio);
          fsMvVideo.src = "bilistream://play?url=" + encodeURIComponent(urlRes.url);
        }
        if (withAudio) {
          fsMvVideo.play().catch((e) => console.warn("\u89C6\u9891\u64AD\u653E\u5931\u8D25", e));
          updateMvBarPlayBtn();
          if (urlRes.cid) loadDanmakuForCid(urlRes.cid, token);
        } else {
          if (isPlaying) fsMvVideo.play().catch((e) => console.warn("MV \u64AD\u653E\u5931\u8D25", e));
          startMvSync();
        }
        closeMvPicker();
        return true;
      } catch (e) {
        if (token !== mvLoadSeq) return false;
        if (String(e && e.message) === "AbortError") return false;
        console.error("MV \u52A0\u8F7D\u5931\u8D25", e);
        if (withAudio) {
          showVideoError("\u89C6\u9891\u52A0\u8F7D\u5931\u8D25\uFF1A" + (e.message || e), true);
        } else {
          setMvRowFailed(vid.bvid, "\u52A0\u8F7D\u5931\u8D25\uFF1A" + (e.message || e));
          onMvFatal("\u8BE5 MV \u52A0\u8F7D\u5931\u8D25\uFF08" + (e.message || e) + "\uFF09");
        }
        return false;
      } finally {
        if (token === mvLoadSeq) {
          mvLoading = false;
          fsMvBtn.classList.remove("mv-loading");
          setMvRowPicking(vid.bvid, false);
        }
      }
    }
    let _dashMediaSource = null;
    function readChunkWithTimeout(reader, signal) {
      let t;
      return Promise.race([
        reader.read(),
        new Promise((_, rej) => {
          t = setTimeout(() => rej(new Error("\u7F51\u7EDC\u8D85\u65F6\uFF0830\u79D2\u65E0\u6570\u636E\uFF09")), 3e4);
        }),
        new Promise((_, rej) => {
          if (signal.aborted) return rej(new Error("AbortError"));
          signal.addEventListener("abort", () => rej(new Error("AbortError")), { once: true });
        })
      ]).finally(() => clearTimeout(t));
    }
    async function pumpStreamIntoBuffer(resp, ms, buf, token, signal) {
      const reader = resp.body.getReader();
      const waitUpdateEnd = () => new Promise((resolve, reject) => {
        if (!buf.updating) return resolve();
        const cleanup = () => {
          buf.removeEventListener("updateend", onEnd);
          buf.removeEventListener("error", onErr);
          signal.removeEventListener("abort", onAbort);
          clearTimeout(t);
        };
        const t = setTimeout(() => {
          cleanup();
          reject(new Error("SourceBuffer \u66F4\u65B0\u8D85\u65F6"));
        }, 3e4);
        const onEnd = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error("SourceBuffer \u9519\u8BEF"));
        };
        const onAbort = () => {
          cleanup();
          reject(new Error("AbortError"));
        };
        buf.addEventListener("updateend", onEnd);
        buf.addEventListener("error", onErr);
        signal.addEventListener("abort", onAbort);
      });
      const mergeChunks = (chunks, bytes) => {
        const data = new Uint8Array(bytes);
        let off = 0;
        for (const c of chunks) {
          data.set(c, off);
          off += c.byteLength;
        }
        return data;
      };
      const appendData = async (data) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (token !== mvLoadSeq || signal.aborted) throw new Error("AbortError");
          if (ms.readyState !== "open") throw new Error("MediaSource \u5DF2\u5173\u95ED");
          await waitUpdateEnd();
          try {
            buf.appendBuffer(data);
            await waitUpdateEnd();
            return;
          } catch (e) {
            if ((e.name === "QuotaExceededError" || e.code === 22) && attempt < 2) {
              const removeEnd = Math.max(0, fsMvVideo.currentTime - 30);
              if (removeEnd > 5 && ms.readyState === "open") {
                await waitUpdateEnd();
                buf.remove(0, removeEnd);
                await waitUpdateEnd();
                continue;
              }
            }
            throw e;
          }
        }
      };
      let pending = [], pendingBytes = 0;
      try {
        while (true) {
          const { done, value } = await readChunkWithTimeout(reader, signal);
          if (token !== mvLoadSeq) throw new Error("AbortError");
          if (done) break;
          pending.push(value);
          pendingBytes += value.byteLength;
          if (pendingBytes >= 2 * 1024 * 1024) {
            const batch = mergeChunks(pending, pendingBytes);
            pending = [];
            pendingBytes = 0;
            await appendData(batch);
          }
        }
        if (pendingBytes) await appendData(mergeChunks(pending, pendingBytes));
      } finally {
        try {
          reader.cancel();
        } catch (e) {
        }
      }
    }
    async function playDashMv(urlRes, token, withAudio) {
      const ac = new AbortController();
      mvFetchAbort = ac;
      const ms = new MediaSource();
      _dashMediaSource = ms;
      if (mvDashUrl) {
        try {
          URL.revokeObjectURL(mvDashUrl);
        } catch (e) {
        }
      }
      const objUrl = URL.createObjectURL(ms);
      mvDashUrl = objUrl;
      bindMvReady(token, !!withAudio);
      fsMvVideo.src = objUrl;
      await new Promise((resolve, reject) => {
        const onOpen = () => {
          ms.removeEventListener("sourceopen", onOpen);
          clearTimeout(t);
          resolve();
        };
        const onErr = () => {
          ms.removeEventListener("sourceopen", onOpen);
          clearTimeout(t);
          reject(new Error("MediaSource sourceopen \u5931\u8D25"));
        };
        const t = setTimeout(() => {
          ms.removeEventListener("sourceopen", onOpen);
          reject(new Error("MediaSource \u6253\u5F00\u8D85\u65F6"));
        }, 8e3);
        ms.addEventListener("sourceopen", onOpen);
        ms.addEventListener("sourceerror", onErr);
      });
      if (token !== mvLoadSeq || ac.signal.aborted) throw new Error("AbortError");
      if (ms.readyState !== "open") throw new Error("MediaSource \u672A\u5C31\u7EEA");
      const vMime = `video/mp4; codecs="${urlRes.videoCodec || "avc1.4d401f"}"`;
      if (!MediaSource.isTypeSupported(vMime)) throw new Error("\u4E0D\u652F\u6301\u89C6\u9891\u7F16\u7801: " + vMime);
      const vBuf = ms.addSourceBuffer(vMime);
      vBuf.mode = "segments";
      let aBuf = null;
      if (withAudio && urlRes.audioUrl) {
        const aMime = `audio/mp4; codecs="${urlRes.audioCodec || "mp4a.40.2"}"`;
        if (MediaSource.isTypeSupported(aMime)) {
          aBuf = ms.addSourceBuffer(aMime);
          aBuf.mode = "segments";
        }
      }
      const resp = await fetch("bilistream://play?url=" + encodeURIComponent(urlRes.url), { signal: ac.signal });
      if (token !== mvLoadSeq || ac.signal.aborted) throw new Error("AbortError");
      if (!resp.ok) throw new Error("\u89C6\u9891\u6D41\u8BF7\u6C42\u5931\u8D25\uFF08HTTP " + resp.status + "\uFF09");
      if (!resp.body) throw new Error("\u6D4F\u89C8\u5668\u4E0D\u652F\u6301\u6D41\u5F0F\u54CD\u5E94");
      let aResp = null;
      if (aBuf) {
        aResp = await fetch("bilistream://play?url=" + encodeURIComponent(urlRes.audioUrl), { signal: ac.signal });
        if (token !== mvLoadSeq || ac.signal.aborted) throw new Error("AbortError");
        if (!aResp.ok || !aResp.body) {
          aBuf = null;
        }
      }
      const videoPump = pumpStreamIntoBuffer(resp, ms, vBuf, token, ac.signal);
      const audioPump = aBuf ? pumpStreamIntoBuffer(aResp, ms, aBuf, token, ac.signal) : Promise.resolve();
      Promise.all([videoPump, audioPump]).then(() => {
        if (token !== mvLoadSeq || ac.signal.aborted) return;
        if (ms.readyState === "open") {
          try {
            ms.endOfStream();
          } catch (e) {
          }
        }
      }).catch((e) => {
        if (token !== mvLoadSeq || ac.signal.aborted) return;
        if (String(e.message) === "AbortError") return;
        console.warn("MV \u6D41\u5F0F\u52A0\u8F7D\u4E2D\u65AD:", e);
        onMvFatal("\u89C6\u9891\u7F13\u51B2\u4E2D\u65AD\uFF08" + (e.message || "\u7F51\u7EDC\u5F02\u5E38") + "\uFF09");
      });
    }
    async function handleAddFolder() {
      showLoading(true);
      try {
        const result = await window.electronAPI.selectFolder();
        if (result.canceled || !result.dirPath) {
          showLoading(false);
          return;
        }
        if (musicDirs.includes(result.dirPath)) {
          dirsShowMsg("\u8BE5\u6587\u4EF6\u5939\u5DF2\u5728\u5217\u8868\u4E2D");
          showLoading(false);
          return;
        }
        musicDirs.push(result.dirPath);
        saveMusicDirs();
        renderDirsList();
        dirsShowMsg("");
        if (currentIndex === -1 || playlistData.length === 0) {
          showHomeView();
        }
        await refreshLibrary();
      } catch (err) {
        console.error("\u6DFB\u52A0\u6587\u4EF6\u5939\u5931\u8D25:", err);
      } finally {
        showLoading(false);
      }
    }
    async function removeMusicFolder(dirPath) {
      musicDirs = musicDirs.filter((d) => d !== dirPath);
      saveMusicDirs();
      renderDirsList();
      dirsShowMsg("");
      fmDir = musicDirs.includes(fmDir) ? fmDir : musicDirs[0] || null;
      await refreshLibrary();
    }
    function renderDirsList() {
      refreshLibBtn.style.display = musicDirs.length > 0 ? "flex" : "none";
      dirsList.innerHTML = "";
      if (musicDirs.length === 0) {
        dirsList.innerHTML = '<div class="fm-empty">\u5C1A\u672A\u6DFB\u52A0\u6587\u4EF6\u5939\uFF0C\u70B9\u51FB\u4E0B\u65B9\u300C\u6DFB\u52A0\u6587\u4EF6\u5939\u300D\u5F00\u59CB</div>';
        return;
      }
      musicDirs.forEach((dir) => {
        const row = document.createElement("div");
        row.className = "fm-row";
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const name = document.createElement("span");
        name.className = "fm-name";
        name.textContent = dir;
        name.title = dir;
        row.appendChild(name);
        const delBtn = document.createElement("button");
        delBtn.className = "fm-act danger";
        delBtn.textContent = "\u79FB\u9664";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (delBtn.textContent === "\u786E\u8BA4\u79FB\u9664") {
            removeMusicFolder(dir);
          } else {
            delBtn.textContent = "\u786E\u8BA4\u79FB\u9664";
            setTimeout(() => {
              if (document.body.contains(delBtn)) delBtn.textContent = "\u79FB\u9664";
            }, 2500);
          }
        });
        row.appendChild(delBtn);
        dirsList.appendChild(row);
      });
    }
    let dirsMsgTimer = null;
    function dirsShowMsg(text) {
      if (!dirsMsg) return;
      dirsMsg.textContent = text || "";
      clearTimeout(dirsMsgTimer);
      if (text) dirsMsgTimer = setTimeout(() => {
        dirsMsg.textContent = "";
      }, 4e3);
    }
    async function refreshLibrary() {
      if (musicDirs.length === 0) return;
      refreshLibBtn.disabled = true;
      showLoading(true);
      try {
        const results = await Promise.all(musicDirs.map((d) => window.electronAPI.scanFolder(d)));
        const allFiles = [];
        const seen = /* @__PURE__ */ new Set();
        results.forEach((result) => {
          if (result.error) {
            console.warn("\u626B\u63CF\u6587\u4EF6\u5939\u5931\u8D25:", result.error);
            return;
          }
          result.files.forEach((f) => {
            const k = songKey(f);
            if (!seen.has(k)) {
              seen.add(k);
              allFiles.push(f);
            }
          });
        });
        const existingKeys = new Set(playlistData.map((i) => songKey(i)));
        let added = 0;
        allFiles.forEach((f) => {
          if (!existingKeys.has(songKey(f))) {
            playlistData.push({
              path: f.path,
              name: f.name,
              ext: f.ext,
              meta: null,
              _loading: false,
              cue: !!f.cue,
              cueId: f.cueId,
              cueNo: f.cueNo,
              cueStart: f.cueStart,
              cueEnd: f.cueEnd,
              cueTitle: f.cueTitle,
              cueArtist: f.cueArtist,
              cueAlbum: f.cueAlbum
            });
            added++;
          }
        });
        const validKeys = new Set(allFiles.map((f) => songKey(f)));
        const oldList = playlistData;
        const kept = oldList.filter((i) => validKeys.has(songKey(i)));
        const removed = oldList.length - kept.length;
        if (removed > 0) {
          const idxMap = /* @__PURE__ */ new Map();
          kept.forEach((it, ni) => idxMap.set(oldList.indexOf(it), ni));
          recentHistory = recentHistory.map((oi) => idxMap.has(oi) ? idxMap.get(oi) : -1).filter((i) => i >= 0);
          const curKey = currentIndex >= 0 ? songKey(oldList[currentIndex]) : null;
          playlistData = kept;
          if (curKey) {
            const ni = playlistData.findIndex((i) => songKey(i) === curKey);
            if (ni >= 0) {
              currentIndex = ni;
            } else {
              audio.pause();
              currentIndex = -1;
              isPlaying = false;
              updatePlayBtn();
              updatePlayerBarVisibility();
              playerPlaceholder.style.display = "block";
              playerContent.classList.remove("show");
              barSongTitle.textContent = "\u672A\u9009\u62E9\u6B4C\u66F2";
              barSongArtist.textContent = "\u2014";
              setCover(null);
            }
          } else {
            currentIndex = -1;
          }
        }
        if (recentHistory.length === 0) restoreRecentFromPaths();
        renderPlaylist(currentFilter);
        if (homeView.style.display !== "none") renderHome();
        if (albumView.style.display !== "none") {
          if (currentAlbumKey) showAlbumDetail(currentAlbumKey);
          else renderAlbumGrid();
        }
        updateMetaProgress();
        requestMetaForAll();
        updateSettingsSummaries();
        console.log(`[\u5237\u65B0\u97F3\u4E50\u5E93] \u65B0\u589E ${added} \u9996\uFF0C\u5171 ${playlistData.length} \u9996`);
      } catch (err) {
        console.error("\u5237\u65B0\u97F3\u4E50\u5E93\u5931\u8D25:", err);
      } finally {
        refreshLibBtn.disabled = false;
        showLoading(false);
      }
    }
    const homeView = $2("home-view");
    const playlistView = $2("playlist-view");
    const playerView = $2("player-view");
    const settingsView = $2("settings-view");
    const settingsTabs = document.querySelectorAll(".settings-tab");
    const searchView = $2("search-view");
    const albumView = $2("album-view");
    const recommendView = $2("recommend-view");
    const recentView = $2("recent-view");
    const favoritesView = $2("favorites-view");
    const biliView = $2("bili-view");
    const audioView = $2("audio-view");
    const tuneView = $2("tune-view");
    const pluginsView = $2("plugins-view");
    const favoritesList = $2("favorites-list");
    const favoritesEmpty = $2("favorites-empty");
    const favoritesCount = $2("favorites-count");
    const favoritesBackBtn = $2("favorites-back-btn");
    const navFavorites = $2("nav-favorites");
    const barFavBtn = $2("bar-fav-btn");
    const searchResultsList = $2("search-results-list");
    const searchTitle = $2("search-title");
    const searchCount = $2("search-count");
    const searchBackBtn = $2("search-back-btn");
    const refreshLibBtn = $2("refresh-lib-btn");
    const allViews = [homeView, playlistView, playerView, settingsView, searchView, albumView, recommendView, recentView, favoritesView, biliView, audioView, tuneView, pluginsView, historyView, bcView, clView, fvView];
    const isAndroid = /Android/i.test(navigator.userAgent);
    if (isAndroid) document.body.classList.add("is-android");
    (function setupTitlebar() {
      const winMinBtn = $2("win-min-btn");
      const winMaxBtn = $2("win-max-btn");
      const winCloseBtn = $2("win-close-btn");
      if (isAndroid) {
        winMinBtn.style.display = "none";
        winMaxBtn.style.display = "none";
        winCloseBtn.style.display = "none";
        return;
      }
      const iconMax = winMaxBtn.querySelector(".icon-max");
      const iconRestore = winMaxBtn.querySelector(".icon-restore");
      winMinBtn.addEventListener("click", () => window.electronAPI.winMinimize());
      winMaxBtn.addEventListener("click", () => window.electronAPI.winToggleMaximize());
      winCloseBtn.addEventListener("click", () => requestAppClose());
      function setMaximized(isMax) {
        iconMax.style.display = isMax ? "none" : "block";
        iconRestore.style.display = isMax ? "block" : "none";
        winMaxBtn.title = isMax ? "\u5411\u4E0B\u8FD8\u539F" : "\u6700\u5927\u5316";
      }
      window.electronAPI.onWinMaximizeChange(setMaximized);
      window.electronAPI.winIsMaximized().then(setMaximized);
    })();
    const CLOSE_ACTION_KEY = "msp-close-action";
    const closeModal = $2("close-modal");
    const closeRemember = $2("close-remember");
    const closeActBtns = { ask: $2("close-act-ask"), tray: $2("close-act-tray"), quit: $2("close-act-quit") };
    function getCloseAction() {
      let act = null;
      try {
        act = store.getItem(CLOSE_ACTION_KEY);
      } catch (e) {
      }
      if (act === "ask" || act === "tray" || act === "quit") return act;
      let legacy = null;
      try {
        legacy = store.getItem("msp-close-pref");
      } catch (e) {
      }
      return legacy === "tray" ? "tray" : null;
    }
    function applyCloseAction(act) {
      if (act !== "ask" && act !== "tray" && act !== "quit") act = "ask";
      try {
        store.setItem(CLOSE_ACTION_KEY, act);
      } catch (e) {
      }
      Object.keys(closeActBtns).forEach((k) => {
        if (closeActBtns[k]) closeActBtns[k].classList.toggle("active", k === act);
      });
      if (window.electronAPI.winSetTrayPref) window.electronAPI.winSetTrayPref(act === "tray");
    }
    function openCloseModal() {
      closeModal.classList.add("show");
    }
    function hideCloseModal() {
      closeModal.classList.remove("show");
    }
    function requestAppClose() {
      const act = getCloseAction() || "ask";
      if (act === "tray") window.electronAPI.winHideToTray();
      else if (act === "quit") window.electronAPI.winQuitApp();
      else openCloseModal();
    }
    $2("close-min-btn").addEventListener("click", () => {
      if (closeRemember.checked) applyCloseAction("tray");
      hideCloseModal();
      window.electronAPI.winHideToTray();
    });
    $2("close-quit-btn").addEventListener("click", () => {
      hideCloseModal();
      window.electronAPI.winQuitApp();
    });
    closeModal.addEventListener("click", (e) => {
      if (e.target === closeModal) hideCloseModal();
    });
    window.electronAPI.onCloseRequested(() => requestAppClose());
    Object.keys(closeActBtns).forEach((act) => {
      if (closeActBtns[act]) closeActBtns[act].addEventListener("click", () => applyCloseAction(act));
    });
    const localCloseAct = getCloseAction();
    if (localCloseAct) {
      applyCloseAction(localCloseAct);
    } else if (window.electronAPI.winGetTrayPref) {
      window.electronAPI.winGetTrayPref().then((min) => applyCloseAction(min ? "tray" : "ask")).catch(() => applyCloseAction("ask"));
    } else {
      applyCloseAction("ask");
    }
    const navHome = $2("nav-home");
    const navPlaylist = $2("nav-playlist");
    const navAlbum = $2("nav-album");
    const navAudio = $2("nav-audio");
    const navTune = $2("nav-tune");
    const navBili = $2("nav-bili");
    const settingsBtn = $2("settings-btn");
    const navBtns = { home: navHome, playlist: navPlaylist, album: navAlbum, favorites: navFavorites, bili: navBili, audio: navAudio, tune: navTune, plugins: $2("nav-plugins"), settings: settingsBtn };
    const navIndicator = $2("nav-indicator");
    const sidebarNav = $2("sidebar-nav");
    const SB_NAV_KEYS = ["home", "bili", "playlist", "album", "favorites", "audio", "tune", "plugins"];
    let sbIndicatorInit = false;
    let sbActiveKey = null;
    function positionNavIndicator(key) {
      if (!navIndicator || !sidebarNav) return;
      sbActiveKey = key;
      const btn = SB_NAV_KEYS.includes(key) ? navBtns[key] : null;
      if (!btn) {
        navIndicator.style.opacity = "0";
        return;
      }
      const cs = getComputedStyle(sidebarNav);
      const pl = parseFloat(cs.paddingLeft) || 0;
      const pr = parseFloat(cs.paddingRight) || 0;
      const place = () => {
        if (document.body.classList.contains("player-dock")) {
          navIndicator.style.transform = `translate3d(0, ${btn.offsetTop + (btn.offsetHeight - 20) / 2}px, 0)`;
        } else {
          navIndicator.style.height = btn.offsetHeight + "px";
          navIndicator.style.left = pl + "px";
          navIndicator.style.width = Math.max(0, sidebarNav.clientWidth - pl - pr) + "px";
          navIndicator.style.transform = `translate3d(0, ${btn.offsetTop}px, 0)`;
        }
        navIndicator.style.opacity = "1";
      };
      if (!sbIndicatorInit) {
        const prev = navIndicator.style.transition;
        navIndicator.style.transition = "none";
        place();
        void navIndicator.offsetHeight;
        navIndicator.style.transition = prev;
        sbIndicatorInit = true;
      } else {
        place();
      }
    }
    function setActiveNav(key) {
      Object.entries(navBtns).forEach(([k, btn]) => {
        if (btn) btn.classList.toggle("active", k === key);
      });
      positionNavIndicator(key);
      bus.emit(EVENTS.VIEW_CHANGE, { nav: key || null, source: "navigation" });
    }
    const sbCollapseBtn = $2("sb-collapse");
    const SIDEBAR_COLLAPSE_KEY = "msp-sidebar-collapsed";
    function applySidebarCollapsed(v) {
      document.body.classList.toggle("sidebar-collapsed", !!v);
      if (sbCollapseBtn) sbCollapseBtn.title = v ? "\u5C55\u5F00\u4FA7\u680F" : "\u6536\u8D77\u4FA7\u680F";
    }
    let sbCollapsed = false;
    try {
      sbCollapsed = store.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
    } catch (e) {
    }
    applySidebarCollapsed(sbCollapsed);
    if (sbCollapseBtn) {
      sbCollapseBtn.addEventListener("click", () => {
        const v = !document.body.classList.contains("sidebar-collapsed");
        applySidebarCollapsed(v);
        try {
          store.setItem(SIDEBAR_COLLAPSE_KEY, v ? "1" : "0");
        } catch (e) {
        }
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        positionNavIndicator(sbActiveKey);
      });
    }
    let sbIndicatorNoTrans = false;
    let sbIndicatorRestoreTimer = 0;
    function setIndicatorTransitionFrozen(frozen) {
      if (!navIndicator) return;
      if (frozen) {
        if (!sbIndicatorNoTrans) {
          navIndicator.style.transition = "none";
          sbIndicatorNoTrans = true;
        }
      } else {
        if (sbIndicatorNoTrans) {
          navIndicator.style.transition = "";
          sbIndicatorNoTrans = false;
        }
      }
    }
    function scheduleIndicatorTransitionRestore() {
      clearTimeout(sbIndicatorRestoreTimer);
      sbIndicatorRestoreTimer = setTimeout(() => setIndicatorTransitionFrozen(false), 260);
    }
    if (typeof ResizeObserver !== "undefined" && sidebarNav) {
      let sbRoRaf = 0;
      const sbRo = new ResizeObserver(() => {
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        cancelAnimationFrame(sbRoRaf);
        sbRoRaf = requestAnimationFrame(() => {
          if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
        });
      });
      sbRo.observe(sidebarNav);
    } else {
      let sbRaf = 0;
      window.addEventListener("resize", () => {
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        cancelAnimationFrame(sbRaf);
        sbRaf = requestAnimationFrame(() => {
          if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
        });
      });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
      }).catch(() => {
      });
    }
    const VIEW_DEFS = {
      home: { el: homeView, nav: "home", activate: () => {
        setActiveNav("home");
        renderHome();
      } },
      playlist: { el: playlistView, nav: "playlist", activate: () => {
        setActiveNav("playlist");
        renderPlaylist(currentFilter);
      } },
      album: { el: albumView, nav: "album", activate: () => {
        setActiveNav("album");
        renderAlbumGrid();
      } },
      player: { el: playerView, activate: () => setActiveNav(null) },
      search: { el: searchView, activate: () => setActiveNav(null) },
      settings: { el: settingsView, nav: "settings", activate: () => {
        setActiveNav("settings");
        updateSettingsSummaries();
        const vol = Math.round(parseFloat(volumeSlider.value) * 100);
        settingsDefaultVolume.value = volumeSlider.value;
        settingsVolumeLabel.textContent = vol + "%";
        showSettingsSub("dirs");
      } },
      audio: { el: audioView, nav: "audio", activate: () => {
        setActiveNav("audio");
        initAudioSettings();
      } },
      tune: { el: tuneView, nav: "tune", activate: () => {
        setActiveNav("tune");
        initTuneView();
      } },
      plugins: { el: pluginsView, nav: "plugins", activate: () => {
        setActiveNav("plugins");
        refreshSidePlugins();
      } },
      bili: { el: biliView, nav: "bili", activate: () => {
        setActiveNav("bili");
        initBiliView();
      } },
      recommend: { el: recommendView },
      recent: { el: recentView },
      favorites: { el: favoritesView, nav: "favorites" },
      history: { el: historyView },
      "bili-creative": { el: bcView },
      "bili-coinlog": { el: clView },
      "bili-fav": { el: fvView }
    };
    for (const [id, def] of Object.entries(VIEW_DEFS)) host.registerView(id, def);
    function showHomeView() {
      views.show("home");
    }
    function showPlaylistView() {
      views.show("playlist");
    }
    function showAlbumView() {
      views.show("album");
    }
    function showPlayerView() {
      if (document.body.classList.contains("player-dock")) {
        showHomeView();
        return;
      }
      views.show("player");
    }
    function showSettingsView() {
      views.show("settings");
    }
    function showAudioView() {
      views.show("audio");
    }
    function showTuneView() {
      views.show("tune");
    }
    function showPluginsView() {
      views.show("plugins");
    }
    async function refreshSidePlugins() {
      const box = $2("side-plugin-list");
      const note = $2("plugin-active-note");
      if (!box) return;
      box.textContent = "";
      const api = window.electronAPI || {};
      if (!api.pluginList) {
        box.textContent = "\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u63D2\u4EF6";
        return;
      }
      try {
        const list = await api.pluginList();
        const active = list.filter((p) => p.status !== "disabled");
        if (note) note.textContent = active.length ? `\u5DF2\u542F\u7528 ${active.length} \u4E2A\u63D2\u4EF6\uFF0C\u6B63\u5728\u53C2\u4E0E\u97F3\u6E90 / \u6B4C\u8BCD\u5904\u7406\u3002` : "\u5F53\u524D\u6CA1\u6709\u542F\u7528\u63D2\u4EF6\uFF0C\u529F\u80FD\u7531\u5185\u7F6E\u5B9E\u73B0\u63D0\u4F9B\u3002";
        if (!list.length) {
          box.textContent = "\u672A\u53D1\u73B0\u63D2\u4EF6";
          return;
        }
        list.forEach((p) => {
          const row = document.createElement("div");
          row.style.cssText = "display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2);";
          const info = document.createElement("div");
          info.style.cssText = "flex:1;min-width:0;";
          const title = document.createElement("div");
          title.style.cssText = "font-size:14px;font-weight:600;color:var(--text);";
          title.textContent = `${p.name}  v${p.version}`;
          const desc = document.createElement("div");
          desc.style.cssText = "font-size:12px;color:var(--text-3);margin-top:4px;line-height:1.6;";
          const caps = p.permissions.map((x) => x.startsWith("http:proxy:") ? `\u8BBF\u95EE ${x.slice(11)}` : x).join(" \xB7 ");
          desc.textContent = `ID: ${p.id}\u3000|\u3000\u80FD\u529B: ${caps || "\u65E0"}\u3000|\u3000\u72B6\u6001: ${p.status}`;
          const activeTag = document.createElement("div");
          activeTag.style.cssText = "font-size:11.5px;color:var(--accent);margin-top:4px;";
          activeTag.textContent = p.id === "com.msp.bilibili" ? "\u6B63\u5728\u4E3A B\u7AD9\u641C\u7D22/\u70ED\u95E8/\u64AD\u653E\u5730\u5740\u63D0\u4F9B\u670D\u52A1" : p.id === "com.msp.lrclib" ? "\u6B63\u5728\u4E3A\u7F3A\u5931\u6B4C\u8BCD\u7684\u6B4C\u66F2\u63D0\u4F9B LRCLIB \u6B4C\u8BCD" : "";
          info.appendChild(title);
          info.appendChild(desc);
          if (activeTag.textContent) info.appendChild(activeTag);
          const btn = document.createElement("button");
          btn.className = "fm-btn";
          btn.textContent = p.status === "disabled" ? "\u542F\u7528" : "\u7981\u7528";
          btn.addEventListener("click", async () => {
            if (p.status !== "disabled") await api.pluginSetEnabled(p.id, false);
            else {
              const c = api.pluginConfirmPermissions ? await api.pluginConfirmPermissions(p.id) : { ok: true };
              if (!c.ok) return;
              await api.pluginSetEnabled(p.id, true);
            }
            refreshSidePlugins();
          });
          row.appendChild(info);
          row.appendChild(btn);
          box.appendChild(row);
        });
      } catch (e) {
        box.textContent = "\u63D2\u4EF6\u5217\u8868\u8BFB\u53D6\u5931\u8D25: " + e.message;
      }
    }
    const sideInstallBtn = $2("side-plugin-install");
    if (sideInstallBtn) {
      const fileInput = $2("side-plugin-file");
      sideInstallBtn.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const api = window.electronAPI || {};
        if (!api.pluginInstall) return;
        const r = await api.pluginInstall(file.path);
        if (r && r.id) refreshSidePlugins();
        fileInput.value = "";
      });
    }
    function showBiliView() {
      views.show("bili");
    }
    let bpEqBuilt = false;
    const EQ_PRESETS = {
      flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      pop: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2],
      rock: [5, 4, 3, 1, -1, -1, 0, 2, 4, 5],
      classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
      jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
      electronic: [5, 4, 2, 0, -2, 2, 1, 2, 4, 5],
      bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
      vocal: [-2, -1, 0, 2, 3, 3, 2, 0, -1, -2],
      treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6]
    };
    function buildEqSliders() {
      if (bpEqBuilt) return;
      bpEqBuilt = true;
      const wrap = $2("bp-eq-sliders");
      wrap.innerHTML = "";
      EQ_FREQS.forEach((f, i) => {
        const col = document.createElement("div");
        col.className = "bp-eq-col";
        const val = document.createElement("div");
        val.className = "eq-val";
        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = "-12";
        slider.max = "12";
        slider.step = "0.5";
        slider.value = bpCfg.gains[i] || 0;
        slider.dataset.idx = i;
        const freq = document.createElement("div");
        freq.className = "eq-freq";
        freq.textContent = f >= 1e3 ? f / 1e3 + "k" : f;
        slider.addEventListener("input", () => {
          const g = parseFloat(slider.value);
          bpCfg.gains[i] = g;
          val.textContent = (g > 0 ? "+" : "") + g + " dB";
          if (bpCfg.eqOn && !engineActive) applyWebEqLive();
        });
        slider.addEventListener("change", () => {
          saveBpCfg();
          applyDspLive();
        });
        col.appendChild(val);
        col.appendChild(slider);
        col.appendChild(freq);
        wrap.appendChild(col);
      });
      syncEqLabels();
    }
    function syncEqLabels() {
      const wrap = $2("bp-eq-sliders");
      EQ_FREQS.forEach((f, i) => {
        const col = wrap.children[i];
        if (!col) return;
        col.querySelector("input").value = bpCfg.gains[i] || 0;
        const g = bpCfg.gains[i] || 0;
        col.querySelector(".eq-val").textContent = (g > 0 ? "+" : "") + g + " dB";
      });
    }
    function applyDspLive() {
      if (engineActive) {
        electronAPI.engineSetDsp(engineDspPayload()).then((res) => {
          if (res && res.ok === false) console.warn("[engine] DSP \u5E94\u7528\u5931\u8D25:", res.error);
        }).catch((err) => console.warn("[engine] DSP \u8C03\u7528\u5F02\u5E38:", err));
      } else {
        if (webDspWanted()) ensureWebEq();
        applyWebEqLive();
      }
      updateEqPathHint();
    }
    async function applyReplayGain() {
      if (!electronAPI.engineSetReplayGain) return;
      const r = await electronAPI.engineSetReplayGain({
        mode: bpCfg.rgMode || "off",
        preamp: bpCfg.rgPreamp || 0,
        clip: bpCfg.rgClip !== false
      }).catch(() => null);
      if (r && r.needRestart && engineActive) await restartCurrentPlayback();
    }
    async function restartCurrentPlayback() {
      if (currentIndex < 0 || currentIndex >= playlistData.length) return;
      const item = playlistData[currentIndex];
      if (!item.path) return;
      const wasPlaying = isPlaying;
      const resumeRel = playTime();
      if (bpCfg.enabled && item.path) {
        const ok = await startEnginePlayback(item, { resumeRel });
        if (ok) return;
      }
      await stopEngine();
      const meta = item.meta;
      prepareHtml5Playback();
      audio.removeAttribute("crossorigin");
      audio.src = meta && meta.fileUrl ? meta.fileUrl : `file:///${encodeURI(item.path.replace(/\\/g, "/"))}`;
      const seekTo = cueStartOf(item) + (Number.isFinite(resumeRel) ? resumeRel : 0);
      if (seekTo > 0) {
        const doSeek = () => {
          try {
            audio.currentTime = seekTo;
          } catch {
          }
        };
        if (audio.readyState >= 1) doSeek();
        audio.addEventListener("loadedmetadata", doSeek, { once: true });
      }
      audio.load();
      if (wasPlaying) audio.play().catch(() => {
      });
    }
    async function renderEngineStatus() {
      const el = $2("bp-engine-status");
      try {
        const st = await electronAPI.engineStatus();
        if (st && st.available) {
          el.textContent = st.ready ? "\u25CF \u5F15\u64CE\u5C31\u7EEA\uFF08mpv / FFmpeg \u89E3\u7801\u6838\u5FC3\uFF09" : "\u25CF \u5F15\u64CE\u53EF\u7528\uFF0C\u7B49\u5F85\u64AD\u653E";
          el.style.color = "#16a34a";
          if (st.error) el.title = st.error;
        } else {
          el.textContent = "\u25CF \u672A\u68C0\u6D4B\u5230 mpv \u5F15\u64CE\uFF08bin/mpv/mpv.exe\uFF09\uFF0C\u5C06\u4F7F\u7528\u5E38\u89C4\u8F93\u51FA";
          el.style.color = "#ef4444";
        }
      } catch {
        el.textContent = "\u25CF \u5F15\u64CE\u72B6\u6001\u672A\u77E5";
        el.style.color = "#ef4444";
      }
    }
    function renderEngineOutputInfo() {
      const el = $2("bp-out-info");
      if (!engineOutInfo || !engineActive) {
        el.style.display = "none";
        return;
      }
      const sr = engineOutInfo.samplerate;
      const ch = engineOutInfo["channel-count"];
      const fmt = engineOutInfo.format;
      if (!sr) {
        el.style.display = "none";
        return;
      }
      const srText = sr >= 1e3 ? (sr / 1e3).toFixed(sr % 1e3 ? 1 : 0) + " kHz" : sr + " Hz";
      const fmtText = fmt === "dop" ? "DSD (DoP)" : (fmt || "").replace(/^s/, "PCM ").replace(/^float/, "Float");
      el.textContent = `DAC \u8F93\u51FA\uFF1A${srText} \xB7 ${fmtText} \xB7 ${ch || "?"} \u58F0\u9053`;
      el.style.display = "block";
    }
    const signalPanel = $2("signal-panel");
    const spBtn = $2("sp-btn");
    let spOpen = false;
    let spCtxRate = null;
    function spSrText(sr) {
      if (!sr) return "\u2014";
      return sr >= 1e6 ? (sr / 1e6).toFixed(sr % 1e6 ? 2 : 0) + " MHz" : sr >= 1e3 ? (sr / 1e3).toFixed(sr % 1e3 ? 1 : 0) + " kHz" : sr + " Hz";
    }
    function spFmtText(fmt) {
      if (!fmt) return "\u2014";
      if (fmt === "dop") return "DoP";
      if (fmt.startsWith("dsd")) return fmt.toUpperCase();
      if (fmt.startsWith("float")) return (parseInt(fmt.slice(5), 10) || 32) + "bit Float";
      const bits = parseInt(fmt.slice(1), 10);
      return bits ? bits + "bit" : fmt;
    }
    function spCodecText() {
      if (engineCodec) return String(engineCodec).toUpperCase();
      const item = playlistData[currentIndex];
      if (item && item.path) return (item.path.split(".").pop() || "").toUpperCase();
      return "\u2014";
    }
    function spSourceSub() {
      if (currentOnlineMeta) return {
        netease: "\u7F51\u6613\u4E91\u5728\u7EBF",
        qq: "QQ \u5728\u7EBF",
        kugou: "\u9177\u72D7\u5728\u7EBF",
        youtube: "YouTube \u5D4C\u5165\u64AD\u653E\u5668",
        spotify: "Spotify Connect"
      }[currentOnlineMeta.source] || "\u5728\u7EBF";
      const item = playlistData[currentIndex];
      if (engineActive && item && item.path) return item.path.split(/[\\/]/).pop();
      if (item) return "\u672C\u5730";
      return "\u5728\u7EBF\u4E32\u6D41";
    }
    function spGetCtxRate() {
      if (spCtxRate) return spCtxRate;
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        spCtxRate = ctx.sampleRate;
        ctx.close();
      } catch {
        spCtxRate = null;
      }
      return spCtxRate;
    }
    function spCard(label, value, sub) {
      return `<div class="sp-card"><div class="sp-label">${label}</div><div class="sp-value">${value}</div><div class="sp-sub2">${sub || "&nbsp;"}</div></div>`;
    }
    function renderSignalPanel() {
      if (!spOpen) return;
      let statusHtml, cardsHtml = "", chainHtml = "", layers = 0;
      if (engineActive && engineOutInfo) {
        statusHtml = '<span class="sp-status on">\u72EC\u5360\u8F93\u51FA</span>';
        const inP = engineInInfo || {};
        const out = engineOutInfo;
        const proc = [];
        if (inP.samplerate && out.samplerate && inP.samplerate !== out.samplerate) {
          proc.push(`\u91CD\u91C7\u6837 ${spSrText(inP.samplerate)}\u2192${spSrText(out.samplerate)}`);
        }
        if (inP.format && out.format && inP.format !== out.format) {
          proc.push(`\u4F4D\u6DF1 ${spFmtText(inP.format)}\u2192${spFmtText(out.format)}`);
        }
        if (bpCfg.eqOn) proc.push("10 \u6BB5 EQ");
        if (bpCfg.pan !== 0) proc.push("\u58F0\u9053\u5E73\u8861");
        if (bpCfg.width !== 100) proc.push("\u7ACB\u4F53\u58F0\u5BBD\u5EA6");
        if (bpCfg.irPath) proc.push("FIR \u5377\u79EF");
        const dspOn = bpCfg.eqOn || bpCfg.irPath || bpCfg.pan !== 0 || bpCfg.width !== 100;
        cardsHtml = spCard("\u6765\u6E90", `${spCodecText()} ${spSrText(inP.samplerate)} ${inP["channel-count"] || "?"}ch`, spSourceSub()) + spCard("\u5904\u7406", proc.length ? proc.join(" \xB7 ") : "\u76F4\u901A\uFF08\u96F6\u5904\u7406\uFF09", dspOn ? "DSP \u5DF2\u542F\u7528" : "Bit-perfect") + spCard("\u8F93\u51FA", bpCfg.exclusive ? "WASAPI \u72EC\u5360" : "\u5171\u4EAB\u8F93\u51FA", `${spSrText(out.samplerate)} \xB7 ${spFmtText(out.format)} \xB7 ${out["channel-count"] || "?"}ch`) + spCard(
          "\u65F6\u949F",
          `${spSrText(inP.samplerate || out.samplerate)} \u2192 ${spSrText(out.samplerate)}`,
          inP.samplerate && inP.samplerate !== out.samplerate ? "\u91C7\u6837\u7387\u8F6C\u6362\u5DF2\u542F\u7528" : "\u539F\u751F\u91C7\u6837\u7387 \xB7 \u65E0\u8F6C\u6362"
        );
        const steps = [
          ["\u6570\u636E\u6E90", `${spCodecText()} \xB7 ${spSrText(inP.samplerate)}`],
          ["\u5904\u7406", proc.length ? proc.join(" \xB7 ") : "\u76F4\u901A"],
          ["\u8F93\u51FA", `${bpCfg.exclusive ? "\u72EC\u5360" : "\u5171\u4EAB"} ${spSrText(out.samplerate)} / ${spFmtText(out.format)}`]
        ];
        layers = steps.length;
        chainHtml = steps.map(([k, v]) => `<div class="sp-step"><span>${k}</span><span class="sp-step-val">${v}</span></div>`).join("");
      } else if (currentIndex >= 0 || currentOnlineMeta) {
        statusHtml = '<span class="sp-status off">\u6807\u51C6\u8F93\u51FA</span>';
        const ctxRate = spGetCtxRate();
        const codec = currentOnlineMeta ? "AAC" : spCodecText();
        const fx = [];
        if (bpCfg.eqOn) fx.push("10 \u6BB5 EQ");
        if (bpCfg.pan !== 0) fx.push("\u58F0\u9053\u5E73\u8861");
        if (bpCfg.width !== 100) fx.push("\u7ACB\u4F53\u58F0\u5BBD\u5EA6");
        if (bpCfg.reverbOn) fx.push("\u6DF7\u54CD");
        const procText = fx.length ? "Web Audio \xB7 " + fx.join(" \xB7 ") : "\u6D4F\u89C8\u5668\u89E3\u7801";
        cardsHtml = spCard("\u6765\u6E90", codec, spSourceSub()) + spCard("\u5904\u7406", procText, fx.length ? "\u8C03\u97F3\u53F0\u5DF2\u542F\u7528" : "\u7CFB\u7EDF\u6DF7\u97F3\u5668\u53C2\u4E0E") + spCard("\u8F93\u51FA", "\u7CFB\u7EDF\u6DF7\u97F3 \xB7 \u5171\u4EAB", ctxRate ? `\u8BBE\u5907\u8F93\u51FA ${spSrText(ctxRate)}` : "") + spCard("\u65F6\u949F", ctxRate ? spSrText(ctxRate) : "\u2014", "\u5171\u4EAB\u6DF7\u97F3\u6A21\u5F0F");
        const steps = [
          ["\u6570\u636E\u6E90", codec],
          ["\u5904\u7406", procText],
          ["\u8F93\u51FA", `\u7CFB\u7EDF\u6DF7\u97F3 ${ctxRate ? spSrText(ctxRate) : ""}`]
        ];
        layers = steps.length;
        chainHtml = steps.map(([k, v]) => `<div class="sp-step"><span>${k}</span><span class="sp-step-val">${v}</span></div>`).join("");
      } else {
        statusHtml = '<span class="sp-status off">\u672A\u64AD\u653E</span>';
        cardsHtml = spCard("\u72B6\u6001", "\u6682\u65E0\u64AD\u653E", "\u64AD\u653E\u6B4C\u66F2\u540E\u663E\u793A\u94FE\u8DEF");
      }
      const cur = playlistData[currentIndex];
      const curTitle = currentOnlineMeta ? currentOnlineMeta.name : cur ? cur.title || cur.name || "\u2014" : "";
      const subText = curTitle ? `${curTitle} / ${engineActive && engineOutInfo ? spSrText(engineOutInfo.samplerate) : ""}` : "";
      signalPanel.innerHTML = `
        <div class="sp-head">
          <span class="sp-title">\u4FE1\u53F7\u8DEF\u5F84</span>
          ${statusHtml}
          <button class="sp-close" id="sp-close" title="\u5173\u95ED">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="sp-sub"><span>${subText}</span>${layers ? `<span class="sp-layers">${layers} \u5C42\u94FE\u8DEF</span>` : ""}</div>
        <div class="sp-cards">${cardsHtml}</div>
        ${chainHtml ? `<div class="sp-chain">${chainHtml}</div>` : ""}
        <div class="sp-meter" id="sp-meter">
          <div class="sp-meter-head"><span>\u5B9E\u65F6\u7535\u5E73 / \u6CE2\u5F62</span><span class="sp-meter-note" id="sp-meter-note"></span></div>
          <div class="sp-meter-bars">
            <div class="sp-meter-row"><span class="sp-meter-lbl">L</span>
              <div class="sp-meter-track"><div class="sp-meter-fill" id="sp-vol-l"></div></div>
              <span class="sp-meter-db" id="sp-db-l">-\u221E</span></div>
            <div class="sp-meter-row"><span class="sp-meter-lbl">R</span>
              <div class="sp-meter-track"><div class="sp-meter-fill" id="sp-vol-r"></div></div>
              <span class="sp-meter-db" id="sp-db-r">-\u221E</span></div>
          </div>
          <canvas class="sp-scope" id="sp-scope"></canvas>
        </div>
        <div class="sp-tip">\u9762\u677F\u6570\u636E\u4EC5\u4F9B\u8BCA\u65AD\u53C2\u8003\uFF0C\u524A\u6CE2\u4E0E\u52A3\u5316\u6700\u7EC8\u8981\u7528\u8033\u6735\u786E\u8BA4\u3002</div>
        <div class="sp-foot"><button id="sp-open-audio">\u6253\u5F00\u97F3\u9891\u8F93\u51FA\u8BBE\u7F6E \u2192</button></div>
      `;
      $2("sp-close").onclick = closeSignalPanel;
      $2("sp-open-audio").onclick = () => {
        closeSignalPanel();
        showAudioView();
      };
      startSpMeter();
    }
    let spDrawRaf = 0;
    const spTimeBuf = new Uint8Array(2048);
    const spFloatL = new Float32Array(2048);
    const spFloatR = new Float32Array(2048);
    function spAccentStroke() {
      const c = getComputedStyle(document.body).getPropertyValue("--accent").trim();
      return c || "#3b82f6";
    }
    function spRms(arr) {
      let s = 0;
      for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
      return Math.sqrt(s / arr.length);
    }
    function spToDb(r) {
      return r <= 1e-6 ? -Infinity : 20 * Math.log10(r);
    }
    function spDrawMeter() {
      spDrawRaf = requestAnimationFrame(spDrawMeter);
      const scope = $2("sp-scope");
      const fillL = $2("sp-vol-l"), fillR = $2("sp-vol-r");
      const dbL = $2("sp-db-l"), dbR = $2("sp-db-r");
      const note = $2("sp-meter-note");
      if (!scope) {
        stopSpMeter();
        return;
      }
      const ctx = scope.getContext("2d");
      const dpr = window.devicePixelRatio || 1;
      const W = scope.width = Math.max(1, Math.floor(scope.clientWidth * dpr));
      const H = scope.height = Math.max(1, Math.floor(scope.clientHeight * dpr));
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(127,127,127,0.25)";
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.moveTo(0, H / 2);
      ctx.lineTo(W, H / 2);
      ctx.stroke();
      if (engineActive) {
        if (note) note.textContent = "\u72EC\u5360\u8F93\u51FA\uFF1A\u97F3\u9891\u4E0D\u7ECF\u6D4F\u89C8\u5668\uFF0C\u65E0\u5B9E\u65F6\u7535\u5E73";
        ctx.strokeStyle = "rgba(127,127,127,0.5)";
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.moveTo(0, H / 2);
        ctx.lineTo(W, H / 2);
        ctx.stroke();
        if (fillL) fillL.style.width = "0%";
        if (fillR) fillR.style.width = "0%";
        if (dbL) dbL.textContent = "-\u221E";
        if (dbR) dbR.textContent = "-\u221E";
        return;
      }
      if (!webMeterL || !webMeterR) {
        try {
          ensureWebEq();
        } catch (e) {
        }
      }
      if (!webMeterL || !webMeterR) {
        if (note) note.textContent = "\u5206\u6790\u94FE\u8DEF\u672A\u5C31\u7EEA";
        if (fillL) fillL.style.width = "0%";
        if (fillR) fillR.style.width = "0%";
        return;
      }
      if (note) note.textContent = "";
      webMeterL.getByteTimeDomainData(spTimeBuf);
      ctx.strokeStyle = spAccentStroke();
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      const slice = W / spTimeBuf.length;
      for (let i = 0; i < spTimeBuf.length; i++) {
        const v = spTimeBuf[i] / 128;
        const y = v * H / 2;
        const x = i * slice;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      webMeterL.getFloatTimeDomainData(spFloatL);
      webMeterR.getFloatTimeDomainData(spFloatR);
      const dbLv = spToDb(spRms(spFloatL));
      const dbRv = spToDb(spRms(spFloatR));
      const pctOf = (db) => Math.max(0, Math.min(100, (db + 60) / 60 * 100));
      if (fillL) fillL.style.width = pctOf(dbLv) + "%";
      if (fillR) fillR.style.width = pctOf(dbRv) + "%";
      if (dbL) dbL.textContent = isFinite(dbLv) ? dbLv.toFixed(1) : "-\u221E";
      if (dbR) dbR.textContent = isFinite(dbRv) ? dbRv.toFixed(1) : "-\u221E";
    }
    function startSpMeter() {
      stopSpMeter();
      spDrawRaf = requestAnimationFrame(spDrawMeter);
    }
    function stopSpMeter() {
      if (spDrawRaf) {
        cancelAnimationFrame(spDrawRaf);
        spDrawRaf = 0;
      }
    }
    function openSignalPanel() {
      spOpen = true;
      signalPanel.style.display = "block";
      spBtn.classList.add("on");
      renderSignalPanel();
      if (!engineActive) {
        try {
          ensureWebEq();
        } catch (e) {
        }
        if (webEqCtx && webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
        });
      }
    }
    function closeSignalPanel() {
      spOpen = false;
      stopSpMeter();
      signalPanel.style.display = "none";
      spBtn.classList.remove("on");
    }
    spBtn.addEventListener("click", () => {
      spOpen ? closeSignalPanel() : openSignalPanel();
    });
    document.addEventListener("click", (e) => {
      if (!spOpen) return;
      if (signalPanel.contains(e.target) || e.target === spBtn || spBtn.contains(e.target)) return;
      closeSignalPanel();
    });
    function initAudioSettings() {
      $2("bp-enabled").checked = bpCfg.enabled;
      $2("bp-exclusive").checked = bpCfg.exclusive;
      $2("bp-softvol").checked = bpCfg.softvol;
      refreshDeviceSelect();
      $2("bp-src").value = bpCfg.srcRate || "off";
      $2("bp-dither").value = bpCfg.dither || "off";
      $2("bp-rg-mode").value = bpCfg.rgMode || "off";
      $2("bp-rg-preamp").value = bpCfg.rgPreamp ?? 0;
      $2("bp-rg-preamp-val").textContent = dbText(bpCfg.rgPreamp || 0);
      $2("bp-rg-clip").checked = bpCfg.rgClip !== false;
      $2("bp-buffer").value = bpCfg.bufferProfile || "balanced";
      $2("bp-lowpower").checked = !!bpCfg.lowPower;
      syncHwVolUI(false);
      renderEngineStatus();
      renderEngineOutputInfo();
    }
    async function refreshDeviceSelect() {
      const sel = $2("bp-device");
      if (!sel || !electronAPI.engineDevices) return;
      try {
        const devs = await electronAPI.engineDevices();
        sel.innerHTML = "";
        (devs && devs.length ? devs : [{ id: "auto", name: "\u81EA\u52A8\u9009\u62E9\uFF08\u7CFB\u7EDF\u9ED8\u8BA4\u8BBE\u5907\uFF09" }]).forEach((d) => {
          const opt = document.createElement("option");
          opt.value = d.id;
          opt.textContent = d.name;
          sel.appendChild(opt);
        });
        sel.value = bpCfg.device || "auto";
      } catch {
        sel.innerHTML = '<option value="auto">\u81EA\u52A8\u9009\u62E9\uFF08\u7CFB\u7EDF\u9ED8\u8BA4\u8BBE\u5907\uFF09</option>';
      }
    }
    async function syncHwVolUI(startNow) {
      const on = !!bpCfg.hwVolOn;
      $2("bp-hwvol-on").checked = on;
      $2("bp-hwvol-panel").style.display = on ? "block" : "none";
      if (!on || !electronAPI.hwVolStart) return;
      try {
        const r = await electronAPI.hwVolStart();
        if (r && r.ok) {
          if (Number.isFinite(r.volume)) {
            const pct = Math.round(r.volume * 100);
            $2("bp-hwvol-slider").value = pct;
            $2("bp-hwvol-val").textContent = pct + "%";
          }
          $2("bp-hwvol-mute").textContent = r.muted ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
          $2("bp-hwvol-mute").classList.toggle("active", !!r.muted);
        }
      } catch {
      }
    }
    function panLabel(v) {
      if (!v) return "\u5C45\u4E2D";
      return v < 0 ? `\u5DE6 ${-v}%` : `\u53F3 ${v}%`;
    }
    const dbText = (g) => (g > 0 ? "+" : "") + g + " dB";
    function parseApoToGains(text) {
      const lines = String(text || "").split(/\r?\n/);
      const freqs = [31, 62, 125, 250, 500, 1e3, 2e3, 4e3, 8e3, 16e3];
      const gains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      let found = false;
      for (const line of lines) {
        const m = line.match(/Filter\s*\d*\s*:\s*ON\s+(?:PK|PEAK|Peaking)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+([-\d.]+)\s*dB/i);
        if (!m) continue;
        found = true;
        const fc = parseFloat(m[1]);
        const gain = parseFloat(m[2]);
        if (!Number.isFinite(fc) || !Number.isFinite(gain)) continue;
        let best = 0, bestDist = Infinity;
        for (let i = 0; i < freqs.length; i++) {
          const d = Math.abs(Math.log2(fc / freqs[i]));
          if (d < bestDist) {
            bestDist = d;
            best = i;
          }
        }
        gains[best] = Math.max(-12, Math.min(12, Math.round(gain * 2) / 2));
      }
      return found ? gains : null;
    }
    function syncTuneControls() {
      $2("bp-eq-on").checked = bpCfg.eqOn;
      $2("bp-eq-panel").style.display = bpCfg.eqOn ? "block" : "none";
      syncEqLabels();
      $2("bp-preamp").value = bpCfg.preamp;
      $2("bp-preamp-val").textContent = dbText(bpCfg.preamp || 0);
      $2("bp-pan").value = bpCfg.pan;
      $2("bp-pan-val").textContent = panLabel(bpCfg.pan);
      $2("bp-width").value = bpCfg.width;
      $2("bp-width-val").textContent = bpCfg.width + "%";
      $2("bp-mono").checked = !!bpCfg.mono;
      $2("bp-swap").checked = !!bpCfg.swap;
      $2("bp-inv-l").checked = !!bpCfg.invL;
      $2("bp-inv-r").checked = !!bpCfg.invR;
      $2("bp-crossfeed-on").checked = !!bpCfg.crossfeedOn;
      $2("bp-crossfeed-panel").style.display = bpCfg.crossfeedOn ? "block" : "none";
      $2("bp-cf-strength").value = bpCfg.cfStrength;
      $2("bp-cf-strength-val").textContent = bpCfg.cfStrength + "%";
      $2("bp-cf-range").value = bpCfg.cfRange;
      $2("bp-cf-range-val").textContent = bpCfg.cfRange + "%";
      $2("bp-comp-on").checked = !!bpCfg.compOn;
      $2("bp-comp-panel").style.display = bpCfg.compOn ? "block" : "none";
      $2("bp-comp-thresh").value = bpCfg.compThresh;
      $2("bp-comp-thresh-val").textContent = bpCfg.compThresh + " dB";
      $2("bp-comp-ratio").value = bpCfg.compRatio;
      $2("bp-comp-ratio-val").textContent = bpCfg.compRatio + " : 1";
      $2("bp-comp-attack").value = bpCfg.compAttack;
      $2("bp-comp-attack-val").textContent = bpCfg.compAttack + " ms";
      $2("bp-comp-release").value = bpCfg.compRelease;
      $2("bp-comp-release-val").textContent = bpCfg.compRelease + " ms";
      $2("bp-comp-makeup").value = bpCfg.compMakeup;
      $2("bp-comp-makeup-val").textContent = dbText(bpCfg.compMakeup || 0);
      $2("bp-lim-on").checked = !!bpCfg.limOn;
      $2("bp-lim-panel").style.display = bpCfg.limOn ? "block" : "none";
      $2("bp-lim-ceiling").value = bpCfg.limCeiling;
      $2("bp-lim-ceiling-val").textContent = (bpCfg.limCeiling || 0).toFixed(1) + " dB";
      $2("bp-delay-l").value = bpCfg.delayL;
      $2("bp-delay-l-val").textContent = bpCfg.delayL + " ms";
      $2("bp-delay-r").value = bpCfg.delayR;
      $2("bp-delay-r-val").textContent = bpCfg.delayR + " ms";
      $2("bp-reverb-on").checked = bpCfg.reverbOn;
      $2("bp-reverb-panel").style.display = bpCfg.reverbOn ? "block" : "none";
      $2("bp-reverb").value = bpCfg.reverb;
      $2("bp-reverb-val").textContent = bpCfg.reverb + "%";
      updateIrUI();
      updateEqPathHint();
    }
    function initTuneView() {
      buildEqSliders();
      syncTuneControls();
    }
    function updateIrUI() {
      const has = !!bpCfg.irPath;
      $2("bp-ir-clear").style.display = has ? "" : "none";
      const nameEl = $2("bp-ir-name");
      if (has) {
        nameEl.textContent = "\u5DF2\u52A0\u8F7D\uFF1A" + bpCfg.irPath.split(/[\\/]/).pop();
        nameEl.style.display = "block";
      } else {
        nameEl.style.display = "none";
      }
    }
    (function bindAudioSettings() {
      $2("bp-enabled").addEventListener("change", async (e) => {
        bpCfg.enabled = e.target.checked;
        saveBpCfg();
        await restartCurrentPlayback();
      });
      $2("bp-exclusive").addEventListener("change", async (e) => {
        bpCfg.exclusive = e.target.checked;
        saveBpCfg();
        if (engineActive) await restartCurrentPlayback();
      });
      $2("bp-softvol").addEventListener("change", async (e) => {
        bpCfg.softvol = e.target.checked;
        saveBpCfg();
        if (engineActive) await restartCurrentPlayback();
      });
      $2("bp-goto-tune").addEventListener("click", showTuneView);
      $2("bp-device").addEventListener("change", (e) => {
        bpCfg.device = e.target.value || "auto";
        saveBpCfg();
      });
      $2("bp-src").addEventListener("change", (e) => {
        bpCfg.srcRate = e.target.value;
        saveBpCfg();
        applyDspLive();
      });
      $2("bp-dither").addEventListener("change", (e) => {
        bpCfg.dither = e.target.value;
        saveBpCfg();
        applyDspLive();
      });
      $2("bp-rg-mode").addEventListener("change", async (e) => {
        bpCfg.rgMode = e.target.value;
        saveBpCfg();
        await applyReplayGain();
      });
      $2("bp-rg-preamp").addEventListener("input", (e) => {
        bpCfg.rgPreamp = parseFloat(e.target.value);
        $2("bp-rg-preamp-val").textContent = dbText(bpCfg.rgPreamp);
      });
      $2("bp-rg-preamp").addEventListener("change", async () => {
        saveBpCfg();
        await applyReplayGain();
      });
      $2("bp-rg-clip").addEventListener("change", async (e) => {
        bpCfg.rgClip = e.target.checked;
        saveBpCfg();
        await applyReplayGain();
      });
      $2("bp-buffer").addEventListener("change", async (e) => {
        bpCfg.bufferProfile = e.target.value;
        saveBpCfg();
        if (!electronAPI.engineSetBuffer) return;
        const r = await electronAPI.engineSetBuffer(bpCfg.bufferProfile).catch(() => null);
        if (r && r.needRestart && engineActive) await restartCurrentPlayback();
      });
      $2("bp-lowpower").addEventListener("change", async (e) => {
        bpCfg.lowPower = e.target.checked;
        saveBpCfg();
        if (!electronAPI.engineSetLowPower) return;
        const r = await electronAPI.engineSetLowPower(bpCfg.lowPower).catch(() => null);
        if (r && r.needRestart && engineActive) await restartCurrentPlayback();
      });
      $2("bp-hwvol-on").addEventListener("change", async (e) => {
        bpCfg.hwVolOn = e.target.checked;
        saveBpCfg();
        $2("bp-hwvol-panel").style.display = bpCfg.hwVolOn ? "block" : "none";
        if (bpCfg.hwVolOn) await syncHwVolUI(true);
      });
      $2("bp-hwvol-slider").addEventListener("input", (e) => {
        const pct = parseInt(e.target.value, 10);
        $2("bp-hwvol-val").textContent = pct + "%";
        if (electronAPI.hwVolSet) electronAPI.hwVolSet(pct / 100).catch(() => {
        });
      });
      $2("bp-hwvol-mute").addEventListener("click", async () => {
        if (!electronAPI.hwVolMute) return;
        const muted = $2("bp-hwvol-mute").textContent.trim() !== "\u53D6\u6D88\u9759\u97F3";
        await electronAPI.hwVolMute(muted).catch(() => {
        });
        $2("bp-hwvol-mute").textContent = muted ? "\u53D6\u6D88\u9759\u97F3" : "\u9759\u97F3";
        $2("bp-hwvol-mute").classList.toggle("active", muted);
      });
    })();
    (function bindTuneSettings() {
      $2("bp-eq-on").addEventListener("change", (e) => {
        bpCfg.eqOn = e.target.checked;
        saveBpCfg();
        $2("bp-eq-panel").style.display = bpCfg.eqOn ? "block" : "none";
        applyDspLive();
      });
      document.querySelectorAll("[data-eq-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = EQ_PRESETS[btn.dataset.eqPreset];
          if (!preset) return;
          bpCfg.gains = [...preset];
          saveBpCfg();
          syncEqLabels();
          applyDspLive();
        });
      });
      function bindLiveRange(id, key, fmt, live) {
        const el = $2(id);
        el.addEventListener("input", () => {
          bpCfg[key] = parseFloat(el.value);
          fmt();
          if (!engineActive) applyWebEqLive();
          if (live) live();
        });
        el.addEventListener("change", () => {
          saveBpCfg();
          applyDspLive();
        });
      }
      bindLiveRange("bp-preamp", "preamp", () => {
        $2("bp-preamp-val").textContent = dbText(bpCfg.preamp || 0);
      });
      bindLiveRange("bp-pan", "pan", () => {
        $2("bp-pan-val").textContent = panLabel(bpCfg.pan);
      });
      bindLiveRange("bp-width", "width", () => {
        $2("bp-width-val").textContent = bpCfg.width + "%";
      });
      bindLiveRange("bp-reverb", "reverb", () => {
        $2("bp-reverb-val").textContent = bpCfg.reverb + "%";
      });
      $2("bp-reverb-on").addEventListener("change", (e) => {
        bpCfg.reverbOn = e.target.checked;
        saveBpCfg();
        $2("bp-reverb-panel").style.display = bpCfg.reverbOn ? "block" : "none";
        applyDspLive();
      });
      function bindSwitch(id, key, panelId) {
        $2(id).addEventListener("change", (e) => {
          bpCfg[key] = e.target.checked;
          saveBpCfg();
          if (panelId) $2(panelId).style.display = bpCfg[key] ? "block" : "none";
          applyDspLive();
        });
      }
      bindSwitch("bp-mono", "mono");
      bindSwitch("bp-swap", "swap");
      bindSwitch("bp-inv-l", "invL");
      bindSwitch("bp-inv-r", "invR");
      bindSwitch("bp-crossfeed-on", "crossfeedOn", "bp-crossfeed-panel");
      bindSwitch("bp-comp-on", "compOn", "bp-comp-panel");
      bindSwitch("bp-lim-on", "limOn", "bp-lim-panel");
      bindLiveRange("bp-cf-strength", "cfStrength", () => {
        $2("bp-cf-strength-val").textContent = bpCfg.cfStrength + "%";
      });
      bindLiveRange("bp-cf-range", "cfRange", () => {
        $2("bp-cf-range-val").textContent = bpCfg.cfRange + "%";
      });
      bindLiveRange("bp-comp-thresh", "compThresh", () => {
        $2("bp-comp-thresh-val").textContent = bpCfg.compThresh + " dB";
      });
      bindLiveRange("bp-comp-ratio", "compRatio", () => {
        $2("bp-comp-ratio-val").textContent = bpCfg.compRatio + " : 1";
      });
      bindLiveRange("bp-comp-attack", "compAttack", () => {
        $2("bp-comp-attack-val").textContent = bpCfg.compAttack + " ms";
      });
      bindLiveRange("bp-comp-release", "compRelease", () => {
        $2("bp-comp-release-val").textContent = bpCfg.compRelease + " ms";
      });
      bindLiveRange("bp-comp-makeup", "compMakeup", () => {
        $2("bp-comp-makeup-val").textContent = dbText(bpCfg.compMakeup || 0);
      });
      bindLiveRange("bp-lim-ceiling", "limCeiling", () => {
        $2("bp-lim-ceiling-val").textContent = (bpCfg.limCeiling || 0).toFixed(1) + " dB";
      });
      bindLiveRange("bp-delay-l", "delayL", () => {
        $2("bp-delay-l-val").textContent = bpCfg.delayL + " ms";
      });
      bindLiveRange("bp-delay-r", "delayR", () => {
        $2("bp-delay-r-val").textContent = bpCfg.delayR + " ms";
      });
      $2("bp-tune-reset").addEventListener("click", () => {
        bpCfg.gains = BP_DEFAULTS.gains.slice();
        bpCfg.preamp = 0;
        bpCfg.pan = 0;
        bpCfg.width = 100;
        bpCfg.reverbOn = false;
        bpCfg.reverb = 25;
        bpCfg.mono = false;
        bpCfg.swap = false;
        bpCfg.invL = false;
        bpCfg.invR = false;
        bpCfg.crossfeedOn = false;
        bpCfg.cfStrength = 20;
        bpCfg.cfRange = 50;
        bpCfg.compOn = false;
        bpCfg.compThresh = -18;
        bpCfg.compRatio = 3;
        bpCfg.compAttack = 20;
        bpCfg.compRelease = 250;
        bpCfg.compMakeup = 0;
        bpCfg.limOn = false;
        bpCfg.limCeiling = -1;
        bpCfg.delayL = 0;
        bpCfg.delayR = 0;
        saveBpCfg();
        syncTuneControls();
        applyDspLive();
      });
      $2("bp-apo-import").addEventListener("click", async () => {
        try {
          const f = await electronAPI.pickApoFile();
          if (!f) return;
          if (f.error || !f.content) {
            alert("\u8BFB\u53D6 APO \u6587\u4EF6\u5931\u8D25\uFF1A" + (f.error || "\u5185\u5BB9\u4E3A\u7A7A"));
            return;
          }
          const gains = parseApoToGains(f.content);
          if (!gains) {
            alert("\u672A\u80FD\u5728\u6587\u4EF6\u4E2D\u627E\u5230\u53EF\u7528\u7684 PK/Peaking \u9891\u6BB5\u3002\n\u652F\u6301\u683C\u5F0F\u793A\u4F8B\uFF1AFilter: ON PK Fc 250 Hz Gain -3.0 dB Q 1.41");
            return;
          }
          bpCfg.gains = gains;
          bpCfg.eqOn = true;
          saveBpCfg();
          syncTuneControls();
          applyDspLive();
        } catch (err) {
          alert("\u5BFC\u5165 APO \u5931\u8D25\uFF1A" + err.message);
        }
      });
      $2("bp-ir-pick").addEventListener("click", async () => {
        try {
          const p = await electronAPI.pickIrFile();
          if (!p) return;
          bpCfg.irPath = p;
          saveBpCfg();
          updateIrUI();
          applyDspLive();
        } catch {
        }
      });
      $2("bp-ir-clear").addEventListener("click", () => {
        bpCfg.irPath = "";
        saveBpCfg();
        updateIrUI();
        applyDspLive();
      });
    })();
    async function refreshUpdateStatus() {
      const el = $2("update-status");
      if (!el) return;
      const api = window.electronAPI || {};
      if (!api.updateStatus) {
        el.textContent = "\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u66F4\u65B0\u72B6\u6001\u663E\u793A";
        return;
      }
      try {
        const s = await api.updateStatus();
        const label = { done: "\u5DF2\u5B89\u88C5", staged: "\u5F85\u66F4\u65B0", closing: "\u6B63\u5728\u51C6\u5907", swapping: "\u6B63\u5728\u66FF\u6362", verifying: "\u6B63\u5728\u6821\u9A8C", rolled_back: "\u5DF2\u56DE\u6EDA" }[s.phase] || s.phase;
        el.textContent = `\u5F53\u524D\u7248\u672C v${s.version || "?"} \xB7 \u72B6\u6001\uFF1A${label}${s.lastUpdate ? ` \xB7 \u4E0A\u6B21\u66F4\u65B0 ${s.lastUpdate.from} \u2192 ${s.lastUpdate.to}` : ""}`;
      } catch {
        el.textContent = "\u66F4\u65B0\u72B6\u6001\u8BFB\u53D6\u5931\u8D25";
      }
    }
    async function refreshPluginUI() {
      const box = $2("plugin-list");
      if (!box) return;
      box.textContent = "";
      const api = window.electronAPI || {};
      if (!api.pluginList) {
        box.textContent = "\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u63D2\u4EF6\u7BA1\u7406";
        return;
      }
      const list = await api.pluginList();
      if (!list.length) {
        box.textContent = "\u672A\u53D1\u73B0\u63D2\u4EF6";
        return;
      }
      list.forEach((p) => {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);";
        const info = document.createElement("div");
        info.style.cssText = "flex:1;min-width:0;";
        const title = document.createElement("div");
        title.style.cssText = "font-size:13px;font-weight:600;color:var(--text);";
        title.textContent = `${p.name} \xB7 v${p.version}`;
        const sub = document.createElement("div");
        sub.style.cssText = "font-size:11.5px;color:var(--text-3);margin-top:3px;";
        sub.textContent = `${p.id} \xB7 ${p.runtime} \xB7 ${p.status} \xB7 \u6743\u9650: ${p.permissions.join(", ") || "\u65E0"}`;
        info.appendChild(title);
        info.appendChild(sub);
        const btn = document.createElement("button");
        btn.className = "fm-btn";
        btn.textContent = p.status === "disabled" ? "\u542F\u7528" : "\u7981\u7528";
        btn.addEventListener("click", async () => {
          if (p.status !== "disabled") {
            await api.pluginSetEnabled(p.id, false);
          } else {
            const confirm = api.pluginConfirmPermissions ? await api.pluginConfirmPermissions(p.id) : { ok: true };
            if (!confirm.ok) return;
            await api.pluginSetEnabled(p.id, true);
          }
          refreshPluginUI();
        });
        row.appendChild(info);
        row.appendChild(btn);
        box.appendChild(row);
      });
    }
    const pluginInstallBtn = $2("plugin-install-btn");
    if (pluginInstallBtn) {
      const fileInput = $2("plugin-install-file");
      pluginInstallBtn.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const api = window.electronAPI || {};
        if (!api.pluginInstall) return;
        const result = await api.pluginInstall(file.path);
        if (result && result.id) refreshPluginUI();
        fileInput.value = "";
      });
    }
    const SETTINGS_SUB_PAGES = {
      dirs: { onOpen: () => {
        renderDirsList();
        syncFmDirSelect();
        if (fmDir) renderFileManager();
        else {
          fmContent.style.display = "none";
          fmShowMsg("\u8BF7\u5148\u6DFB\u52A0\u97F3\u4E50\u6587\u4EF6\u5939");
        }
      } },
      preview: { onOpen: () => loadPreviewAll() },
      playback: { onOpen: () => {
      } },
      theme: { onOpen: () => {
      } },
      accounts: { onOpen: () => refreshAccountsUI() },
      plugins: { onOpen: () => {
        refreshPluginUI();
        refreshUpdateStatus();
      } },
      about: { onOpen: () => {
      } },
      logs: { onOpen: () => initLogViewer() }
    };
    function showSettingsSub(key) {
      const page = SETTINGS_SUB_PAGES[key];
      if (!page) return;
      settingsTabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === key));
      document.querySelectorAll("#settings-view .sub-page").forEach((el) => {
        el.style.display = "none";
      });
      const target = $2("sub-" + key);
      if (target) target.style.display = "block";
      page.onOpen();
    }
    navHome.addEventListener("click", showHomeView);
    navPlaylist.addEventListener("click", showPlaylistView);
    navAlbum.addEventListener("click", showAlbumView);
    navFavorites.addEventListener("click", showFavoritesView);
    navBili.addEventListener("click", showBiliView);
    navAudio.addEventListener("click", showAudioView);
    navTune.addEventListener("click", showTuneView);
    $2("nav-plugins").addEventListener("click", showPluginsView);
    favoritesBackBtn.addEventListener("click", showHomeView);
    $2("sync-netease-btn").addEventListener("click", () => syncOnlineFavorites("netease"));
    $2("sync-qq-btn").addEventListener("click", () => syncOnlineFavorites("qq"));
    barFavBtn.addEventListener("click", () => {
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        toggleFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        toggleOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
    });
    settingsBtn.addEventListener("click", showSettingsView);
    $2("menu-dirs").addEventListener("click", () => showSettingsSub("dirs"));
    $2("menu-preview").addEventListener("click", () => showSettingsSub("preview"));
    $2("menu-playback").addEventListener("click", () => showSettingsSub("playback"));
    $2("menu-theme").addEventListener("click", () => showSettingsSub("theme"));
    $2("menu-plugins").addEventListener("click", () => showSettingsSub("plugins"));
    $2("menu-about").addEventListener("click", () => showSettingsSub("about"));
    $2("menu-logs").addEventListener("click", () => showSettingsSub("logs"));
    $2("menu-accounts").addEventListener("click", () => showSettingsSub("accounts"));
    searchBackBtn.addEventListener("click", showHomeView);
    $2("recommend-back-btn").addEventListener("click", showHomeView);
    $2("recent-back-btn").addEventListener("click", showHomeView);
    $2("history-back-btn").addEventListener("click", showHomeView);
    const echoTabsBox = document.querySelector(".history-tabs");
    const echoTabIndicator = echoTabsBox ? echoTabsBox.querySelector(".echo-tab-indicator") : null;
    function positionEchoTabIndicator(animate) {
      if (!echoTabsBox || !echoTabIndicator) return;
      const active = echoTabsBox.querySelector(".echo-tab.active");
      if (!active) return;
      const place = () => {
        echoTabIndicator.style.width = active.offsetWidth + "px";
        echoTabIndicator.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      };
      if (animate === false) {
        const prev = echoTabIndicator.style.transition;
        echoTabIndicator.style.transition = "none";
        place();
        void echoTabIndicator.offsetHeight;
        echoTabIndicator.style.transition = prev;
      } else {
        place();
      }
    }
    if (echoTabsBox && typeof ResizeObserver !== "undefined") {
      let echoRoRaf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(echoRoRaf);
        echoRoRaf = requestAnimationFrame(() => positionEchoTabIndicator(false));
      }).observe(echoTabsBox);
    }
    $2("history-tab-list").addEventListener("click", () => {
      $2("history-tab-list").classList.add("active");
      $2("history-tab-stats").classList.remove("active");
      $2("history-list-pane").style.display = "";
      $2("history-stats-pane").style.display = "none";
      renderHistoryView();
      positionEchoTabIndicator(true);
    });
    $2("history-tab-stats").addEventListener("click", () => {
      $2("history-tab-stats").classList.add("active");
      $2("history-tab-list").classList.remove("active");
      $2("history-list-pane").style.display = "none";
      $2("history-stats-pane").style.display = "";
      renderStatsView();
      positionEchoTabIndicator(true);
    });
    $2("history-search-input").addEventListener("input", (e) => {
      historyFilter.q = e.target.value;
      renderHistoryView();
    });
    $2("history-src-chips").addEventListener("click", (e) => {
      const btn = e.target.closest(".history-chip");
      if (!btn) return;
      $2("history-src-chips").querySelectorAll(".history-chip").forEach((c) => c.classList.toggle("active", c === btn));
      historyFilter.src = btn.dataset.src;
      renderHistoryView();
    });
    $2("history-time-chips").addEventListener("click", (e) => {
      const btn = e.target.closest(".history-chip");
      if (!btn) return;
      $2("history-time-chips").querySelectorAll(".history-chip").forEach((c) => c.classList.toggle("active", c === btn));
      historyFilter.time = btn.dataset.time;
      renderHistoryView();
    });
    $2("history-completed-chip").addEventListener("click", () => {
      historyFilter.completedOnly = !historyFilter.completedOnly;
      $2("history-completed-chip").classList.toggle("active", historyFilter.completedOnly);
      renderHistoryView();
    });
    $2("album-back-btn").addEventListener("click", renderAlbumGrid);
    refreshLibBtn.addEventListener("click", refreshLibrary);
    const dirsList = $2("dirs-list");
    const dirsMsg = $2("dirs-msg");
    $2("dirs-add-btn").addEventListener("click", handleAddFolder);
    const settingsDefaultVolume = $2("settings-default-volume");
    const settingsVolumeLabel = $2("settings-volume-label");
    settingsDefaultVolume.addEventListener("input", () => {
      const vol = Math.round(parseFloat(settingsDefaultVolume.value) * 100);
      settingsVolumeLabel.textContent = vol + "%";
      volumeSlider.value = settingsDefaultVolume.value;
      fsVolumeSlider.value = settingsDefaultVolume.value;
      updateVolume();
    });
    const FS_SPEED_KEY = "msp-fs-anim-speed";
    let fsAnimSpeed = 1;
    try {
      fsAnimSpeed = parseFloat(store.getItem(FS_SPEED_KEY));
      if (!Number.isFinite(fsAnimSpeed)) fsAnimSpeed = 1;
      fsAnimSpeed = Math.max(0.4, Math.min(2.5, fsAnimSpeed));
    } catch {
      fsAnimSpeed = 1;
    }
    function applyFsAnimSpeed() {
      document.documentElement.style.setProperty("--fs-scale", String(1 / fsAnimSpeed));
    }
    applyFsAnimSpeed();
    const fsAnimSlider = $2("fs-anim-speed");
    const fsAnimLabel = $2("fs-anim-speed-label");
    fsAnimSlider.value = String(fsAnimSpeed);
    fsAnimLabel.textContent = fsAnimSpeed.toFixed(2) + "\xD7";
    fsAnimSlider.addEventListener("input", () => {
      fsAnimSpeed = parseFloat(fsAnimSlider.value);
      fsAnimLabel.textContent = fsAnimSpeed.toFixed(2) + "\xD7";
    });
    fsAnimSlider.addEventListener("change", () => {
      fsAnimSpeed = Math.max(0.4, Math.min(2.5, parseFloat(fsAnimSlider.value) || 1));
      try {
        store.setItem(FS_SPEED_KEY, String(fsAnimSpeed));
      } catch {
      }
      applyFsAnimSpeed();
    });
    const mediaSession = "mediaSession" in navigator ? navigator.mediaSession : null;
    function setupMediaSession() {
      if (!mediaSession || mediaSession._mspBound) return;
      mediaSession._mspBound = true;
      try {
        mediaSession.setActionHandler("play", () => {
          if (!isPlaying) togglePlay();
        });
        mediaSession.setActionHandler("pause", () => {
          if (isPlaying) togglePlay();
        });
        mediaSession.setActionHandler("previoustrack", playPrev);
        mediaSession.setActionHandler("nexttrack", playNext);
        mediaSession.setActionHandler("stop", () => {
          if (isPlaying) togglePlay();
        });
        mediaSession.setActionHandler("seekto", (d) => {
          if (d && Number.isFinite(d.seekTime)) seekRelative(d.seekTime);
        });
        mediaSession.setActionHandler("seekbackward", (d) => {
          const off = d && Number.isFinite(d.seekOffset) ? d.seekOffset : 10;
          seekRelative(Math.max(0, playTime() - off));
        });
        mediaSession.setActionHandler("seekforward", (d) => {
          const off = d && Number.isFinite(d.seekOffset) ? d.seekOffset : 10;
          const dur = playDuration();
          seekRelative(dur ? Math.min(dur, playTime() + off) : playTime() + off);
        });
      } catch {
      }
    }
    function updateMediaSessionMeta({ title, artist, album, cover }) {
      if (!mediaSession) return;
      setupMediaSession();
      try {
        const artwork = cover ? [{ src: cover, sizes: "512x512" }] : [];
        mediaSession.metadata = new MediaMetadata({
          title: title || "\u672A\u77E5\u6B4C\u66F2",
          artist: artist && artist !== "\u2014" ? artist : "",
          album: album && album !== "\u2014" ? album : "",
          artwork
        });
        mediaSession.playbackState = isPlaying ? "playing" : "paused";
      } catch {
      }
      syncMediaSessionPosition(true);
    }
    let lastMsPosSync = 0;
    function syncMediaSessionPosition(force) {
      if (!mediaSession) return;
      const now = performance.now();
      if (!force && now - lastMsPosSync < 2e3) return;
      lastMsPosSync = now;
      try {
        const dur = playDuration() || 0;
        const pos = Math.max(0, Math.min(playTime(), dur || playTime()));
        mediaSession.setPositionState({
          duration: dur || Math.max(pos + 1, 1),
          playbackRate: 1,
          position: pos
        });
      } catch {
      }
    }
    setupMediaSession();
    const previewFolderPath = $2("preview-folder-path");
    const previewList = $2("preview-list");
    const previewMore = $2("preview-more");
    function updateSettingsSummaries() {
    }
    const fmContent = $2("fm-content");
    const fmFolders = $2("fm-folders");
    const fmFiles = $2("fm-files");
    const fmMsg = $2("fm-msg");
    const fmDirSelect = $2("fm-dir-select");
    let fmMsgTimer = null;
    function fmShowMsg(text) {
      fmMsg.textContent = text || "";
      clearTimeout(fmMsgTimer);
      if (text) fmMsgTimer = setTimeout(() => {
        fmMsg.textContent = "";
      }, 4e3);
    }
    function syncFmDirSelect() {
      fmDirSelect.innerHTML = "";
      musicDirs.forEach((dir) => {
        const opt = document.createElement("option");
        opt.value = dir;
        opt.textContent = dir;
        fmDirSelect.appendChild(opt);
      });
      if (musicDirs.length === 0) {
        fmDir = null;
        return;
      }
      if (!fmDir || !musicDirs.includes(fmDir)) fmDir = musicDirs[0];
      fmDirSelect.value = fmDir;
    }
    fmDirSelect.addEventListener("change", () => {
      fmDir = fmDirSelect.value || null;
      renderFileManager();
    });
    async function renderFileManager() {
      if (!fmDir) {
        fmContent.style.display = "none";
        fmShowMsg("\u8BF7\u5148\u5728\u4E0A\u65B9\u6DFB\u52A0\u97F3\u4E50\u6587\u4EF6\u5939");
        return;
      }
      fmShowMsg("");
      const result = await window.electronAPI.fsList(fmDir);
      if (result.error) {
        fmContent.style.display = "none";
        fmShowMsg(result.error);
        return;
      }
      fmContent.style.display = "block";
      renderFmFolders(result.folders);
      renderFmFiles(result.files);
    }
    async function afterFsChange() {
      await refreshLibrary();
      await renderFileManager();
      updateSettingsSummaries();
    }
    function buildFmActions(onRename, onDelete) {
      const wrap = document.createElement("span");
      wrap.className = "fm-actions";
      wrap.style.cssText = "display:flex; gap:4px; flex-shrink:0;";
      const renameBtn = document.createElement("button");
      renameBtn.className = "fm-act";
      renameBtn.textContent = "\u91CD\u547D\u540D";
      const delBtn = document.createElement("button");
      delBtn.className = "fm-act danger";
      delBtn.textContent = "\u5220\u9664";
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onRename();
      });
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onDelete();
      });
      wrap.appendChild(renameBtn);
      wrap.appendChild(delBtn);
      return wrap;
    }
    function startFmRename(row, nameEl, baseName, extSuffix, apply) {
      const actions = row.querySelector(".fm-actions");
      nameEl.style.display = "none";
      if (actions) actions.style.display = "none";
      const input = document.createElement("input");
      input.className = "fm-input";
      input.value = baseName;
      const ok = document.createElement("button");
      ok.className = "fm-act";
      ok.textContent = "\u786E\u5B9A";
      const cancel = document.createElement("button");
      cancel.className = "fm-act";
      cancel.textContent = "\u53D6\u6D88";
      row.appendChild(input);
      if (extSuffix) {
        const extTag = document.createElement("span");
        extTag.className = "fm-ext";
        extTag.textContent = extSuffix;
        row.appendChild(extTag);
      }
      row.appendChild(ok);
      row.appendChild(cancel);
      input.focus();
      input.select();
      const done = () => {
        input.remove();
        ok.remove();
        cancel.remove();
        row.querySelectorAll(".fm-ext").forEach((el) => el.remove());
        nameEl.style.display = "";
        if (actions) actions.style.display = "";
      };
      cancel.addEventListener("click", done);
      ok.addEventListener("click", async () => {
        const val = input.value.trim();
        if (!val || val === baseName) {
          done();
          return;
        }
        const err = await apply(val + extSuffix);
        if (err) {
          fmShowMsg(err);
          done();
          return;
        }
        done();
        await afterFsChange();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") ok.click();
        if (e.key === "Escape") done();
      });
    }
    function startFmDelete(row, apply) {
      const actions = row.querySelector(".fm-actions");
      if (actions) actions.style.display = "none";
      const confirmWrap = document.createElement("span");
      confirmWrap.style.cssText = "display:flex; gap:6px; flex-shrink:0; align-items:center;";
      const txt = document.createElement("span");
      txt.className = "fm-confirm-text";
      txt.textContent = "\u786E\u8BA4\u5220\u9664\uFF1F";
      const ok = document.createElement("button");
      ok.className = "fm-act danger";
      ok.textContent = "\u5220\u9664";
      const cancel = document.createElement("button");
      cancel.className = "fm-act";
      cancel.textContent = "\u53D6\u6D88";
      confirmWrap.appendChild(txt);
      confirmWrap.appendChild(ok);
      confirmWrap.appendChild(cancel);
      row.appendChild(confirmWrap);
      const done = () => {
        confirmWrap.remove();
        if (actions) actions.style.display = "";
      };
      cancel.addEventListener("click", done);
      ok.addEventListener("click", async () => {
        const err = await apply();
        done();
        if (err) {
          fmShowMsg(err);
          return;
        }
        await afterFsChange();
      });
    }
    function renderFmFolders(folders) {
      fmFolders.innerHTML = "";
      if (folders.length === 0) {
        fmFolders.innerHTML = '<div class="fm-empty">\u6682\u65E0\u5B50\u6587\u4EF6\u5939</div>';
        return;
      }
      folders.forEach((f) => {
        const row = document.createElement("div");
        row.className = "fm-row";
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const name = document.createElement("span");
        name.className = "fm-name is-folder";
        name.textContent = f.name;
        name.title = f.name;
        row.appendChild(name);
        row.appendChild(buildFmActions(
          () => startFmRename(row, name, f.name, "", async (newName) => {
            const r = await window.electronAPI.fsRename(f.path, newName);
            return r.error || "";
          }),
          () => startFmDelete(row, async () => {
            const r = await window.electronAPI.fsDelete(f.path);
            return r.error || "";
          })
        ));
        fmFolders.appendChild(row);
      });
    }
    function renderFmFiles(files) {
      fmFiles.innerHTML = "";
      const label = $2("fm-files-label");
      if (label) label.textContent = `\u97F3\u9891\u6587\u4EF6\uFF08${files.length}\uFF09`;
      if (files.length === 0) {
        fmFiles.innerHTML = '<div class="fm-empty">\u6682\u65E0\u97F3\u9891\u6587\u4EF6</div>';
        return;
      }
      files.forEach((f) => {
        const row = document.createElement("div");
        row.className = "fm-row";
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
        const name = document.createElement("span");
        name.className = "fm-name";
        name.textContent = f.relPath;
        name.title = f.relPath;
        const ext = document.createElement("span");
        ext.className = "fm-ext";
        ext.textContent = f.ext;
        row.appendChild(name);
        row.appendChild(ext);
        const base = f.name.slice(0, f.name.length - f.ext.length);
        row.appendChild(buildFmActions(
          () => startFmRename(row, name, base, f.ext, async (newFullName) => {
            const r = await window.electronAPI.fsRename(f.path, newFullName);
            return r.error || "";
          }),
          () => startFmDelete(row, async () => {
            const r = await window.electronAPI.fsDelete(f.path);
            return r.error || "";
          })
        ));
        fmFiles.appendChild(row);
      });
    }
    function addFmMkdirRow() {
      fmFolders.querySelectorAll(".fm-row.editing").forEach((el) => el.remove());
      const empty = fmFolders.querySelector(".fm-empty");
      if (empty) empty.remove();
      const row = document.createElement("div");
      row.className = "fm-row editing";
      const input = document.createElement("input");
      input.className = "fm-input";
      input.placeholder = "\u8F93\u5165\u65B0\u6587\u4EF6\u5939\u540D\u79F0";
      const ok = document.createElement("button");
      ok.className = "fm-act";
      ok.textContent = "\u521B\u5EFA";
      const cancel = document.createElement("button");
      cancel.className = "fm-act";
      cancel.textContent = "\u53D6\u6D88";
      row.appendChild(input);
      row.appendChild(ok);
      row.appendChild(cancel);
      fmFolders.prepend(row);
      input.focus();
      const done = () => row.remove();
      cancel.addEventListener("click", done);
      const submit = async () => {
        const val = input.value.trim();
        if (!val) {
          done();
          return;
        }
        const r = await window.electronAPI.fsMkdir(fmDir, val);
        if (r.error) {
          fmShowMsg(r.error);
          return;
        }
        done();
        await renderFileManager();
      };
      ok.addEventListener("click", submit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submit();
        if (e.key === "Escape") done();
      });
    }
    $2("fm-mkdir-btn").addEventListener("click", async () => {
      if (!fmDir) {
        fmShowMsg("\u8BF7\u5148\u6DFB\u52A0\u97F3\u4E50\u6587\u4EF6\u5939");
        return;
      }
      if (fmContent.style.display === "none") await renderFileManager();
      if (fmContent.style.display !== "none") addFmMkdirRow();
    });
    $2("fm-refresh-btn").addEventListener("click", renderFileManager);
    playBtn.addEventListener("click", togglePlay);
    prevBtn.addEventListener("click", playPrev);
    nextBtn.addEventListener("click", playNext);
    modeBtn.addEventListener("click", () => {
      const modes = ["list", "single", "shuffle"];
      const idx = modes.indexOf(playMode);
      playMode = modes[(idx + 1) % modes.length];
      updateModeBtn();
    });
    shuffleBtn.addEventListener("click", () => {
      if (shuffleLongPressed) {
        shuffleLongPressed = false;
        return;
      }
      playMode = playMode === "shuffle" ? "list" : "shuffle";
      updateModeBtn();
    });
    let shuffleLongPressed = false;
    shuffleBtn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      cycleShuffleScope();
    });
    let shufflePressTimer = null;
    shuffleBtn.addEventListener("mousedown", () => {
      shuffleLongPressed = false;
      shufflePressTimer = setTimeout(() => {
        cycleShuffleScope();
        shufflePressTimer = null;
        shuffleLongPressed = true;
      }, 500);
    });
    ["mouseup", "mouseleave"].forEach((ev) => shuffleBtn.addEventListener(ev, () => {
      if (shufflePressTimer) {
        clearTimeout(shufflePressTimer);
        shufflePressTimer = null;
      }
    }));
    $2("ab-btn").addEventListener("click", () => {
      if (currentIndex >= 0 || engineActive) cycleAbPoint();
    });
    $2("fs-ab-btn").addEventListener("click", () => {
      if (currentIndex >= 0 || engineActive) cycleAbPoint();
    });
    volumeSlider.addEventListener("input", () => onVolumeInput(volumeSlider));
    fsVolumeSlider.addEventListener("input", () => onVolumeInput(fsVolumeSlider));
    muteBtn.addEventListener("click", toggleMute);
    fsMuteBtn.addEventListener("click", toggleMute);
    let isDragging = false;
    let dragBar = null;
    function bindSeekBar(barEl) {
      barEl.addEventListener("mousedown", (e) => {
        isDragging = true;
        dragBar = barEl;
        seekOn(barEl, e.clientX);
      });
      barEl.addEventListener("click", (e) => seekOn(barEl, e.clientX));
    }
    bindSeekBar(progressBarBg);
    bindSeekBar(fsProgressBarBg);
    if (fsMvBarProgress) {
      fsMvBarProgress.addEventListener("mousedown", (e) => {
        isDragging = true;
        dragBar = fsMvBarProgress;
        if (mvVideoMode) seekMvVideoOnBar(e.clientX);
        else seekOn(fsMvBarProgress, e.clientX);
      });
      fsMvBarProgress.addEventListener("click", (e) => {
        if (mvVideoMode) seekMvVideoOnBar(e.clientX);
      });
    }
    if (fsMvBarPlay) fsMvBarPlay.addEventListener("click", () => {
      if (mvVideoMode) toggleMvVideoPlay();
      else togglePlay();
    });
    if (fsMvBarPrev) fsMvBarPrev.addEventListener("click", () => {
      if (mvVideoMode) biliStep(-1);
      else playPrev();
    });
    if (fsMvBarNext) fsMvBarNext.addEventListener("click", () => {
      if (mvVideoMode) biliStep(1);
      else playNext();
    });
    if (fsMvBarMute) fsMvBarMute.addEventListener("click", () => {
      if (mvVideoMode) toggleMvVideoMute();
      else toggleMute();
    });
    if (fsMvBarVolume) fsMvBarVolume.addEventListener("input", () => {
      if (mvVideoMode) {
        fsMvVideo.muted = false;
        fsMvVideo.volume = Number(fsMvBarVolume.value);
        updateMvBarVideoVolume();
      } else {
        onVolumeInput(fsMvBarVolume);
      }
    });
    if (fsMvBarCloseMv) fsMvBarCloseMv.addEventListener("click", () => {
      if (mvVideoMode) exitVideoMode();
      else toggleMV();
    });
    if (fsMvBarPick) fsMvBarPick.addEventListener("click", () => openMvPicker());
    if (fsMvPickerClose) fsMvPickerClose.addEventListener("click", closeMvPicker);
    if (fsMvPickerScrim) fsMvPickerScrim.addEventListener("click", closeMvPicker);
    if (fsMvPickerRetry) fsMvPickerRetry.addEventListener("click", () => doMvPickerSearch({ forceRefresh: true }));
    if (fsMvPickerInput) {
      fsMvPickerInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          doMvPickerCustomSearch(fsMvPickerInput.value);
        } else if (e.key === "Escape") {
          e.stopPropagation();
          closeMvPicker();
        }
      });
    }
    if (fsMvBarFav) fsMvBarFav.addEventListener("click", () => {
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        toggleFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        toggleOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
    });
    document.addEventListener("mousemove", (e) => {
      if (isDragging && dragBar) {
        if (mvVideoMode && dragBar === fsMvBarProgress) seekMvVideoOnBar(e.clientX);
        else seekOn(dragBar, e.clientX);
      }
    });
    document.addEventListener("mouseup", () => {
      isDragging = false;
      dragBar = null;
    });
    audio.addEventListener("play", () => {
      if (webEqCtx && webEqCtx.state === "suspended") webEqCtx.resume().catch(() => {
      });
      updateEqPathHint();
    });
    audio.addEventListener("timeupdate", () => {
      updateProgress();
      updateLyricsHighlight();
      if (!audio.paused) playbackTick();
    });
    audio.addEventListener("loadedmetadata", () => {
      totalTimeEl.textContent = formatTime(playDuration());
    });
    audio.addEventListener("pause", () => {
      if (!engineActive && currentIndex >= 0 && !audio.ended) {
        saveCurrentPosition(playTime(), playDuration());
        persistPositions();
      }
    });
    audio.addEventListener("ended", () => {
      if (currentIndex >= 0 && playlistData[currentIndex] && playlistData[currentIndex].cue) {
        const it = playlistData[currentIndex];
        const en = cueEndOf(it);
        if (en != null && (!Number.isFinite(audio.duration) || en < audio.duration)) return;
      }
      if (playMode === "single") {
        seekRelative(0);
        audio.play().then(() => {
          isPlaying = true;
          updatePlayBtn();
        }).catch(() => {
        });
      } else {
        playNext();
      }
    });
    window.addEventListener("beforeunload", () => {
      try {
        if (currentIndex >= 0) saveCurrentPosition(playTime(), playDuration());
        persistPositions();
        finalizePlayEvent();
      } catch {
      }
    });
    fsBtn.addEventListener("click", toggleFullscreen);
    const fsFullscreenBtn = $2("fs-top-fullscreen");
    const fsFullscreenSvg = fsFullscreenBtn.querySelector("svg");
    const FS_ENTER_ICON = '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
    const FS_EXIT_ICON = '<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/>';
    fsFullscreenBtn.addEventListener("click", () => {
      fsFullscreenBtn.classList.add("is-fullscreen");
      setTimeout(() => fsFullscreenBtn.classList.remove("is-fullscreen"), 300);
      electronAPI.toggleFullscreen();
      mvOsFullscreen = !mvOsFullscreen;
      fsFullscreenSvg.innerHTML = mvOsFullscreen ? FS_EXIT_ICON : FS_ENTER_ICON;
      fsFullscreenBtn.title = mvOsFullscreen ? "\u9000\u51FA\u5168\u5C4F" : "\u5168\u5C4F";
    });
    if (isAndroid) {
      $2("fs-top-close").style.display = "none";
    } else {
      $2("fs-top-close").addEventListener("click", () => requestAppClose());
    }
    fsPlayBtn.addEventListener("click", togglePlay);
    fsPrevBtn.addEventListener("click", playPrev);
    fsNextBtn.addEventListener("click", playNext);
    fsMvBtn.addEventListener("click", toggleMV);
    fsLyricsContainer.addEventListener("wheel", pauseLyricAutoScroll, { passive: true });
    fsLyricsContainer.addEventListener("touchstart", pauseLyricAutoScroll, { passive: true });
    fsLyricsContainer.addEventListener("mousedown", pauseLyricAutoScroll);
    fsLyricsContainer.addEventListener("scroll", () => {
      if (!lyricScrollState.userScrolling) return;
      clearTimeout(lyricScrollState.resumeTimer);
      lyricScrollState.resumeTimer = setTimeout(() => {
        lyricScrollState.userScrolling = false;
        followActiveLyric();
      }, 2500);
    }, { passive: true });
    document.addEventListener("keydown", (e) => {
      if ($2("onboarding") && $2("onboarding").classList.contains("show")) return;
      if ($2("ws-root") && !$2("ws-root").hidden) return;
      if (e.code === "Escape" && closeModal.classList.contains("show")) {
        hideCloseModal();
        return;
      }
      if (e.target.tagName === "INPUT") return;
      switch (e.code) {
        case "Space":
          if (e.target.tagName === "BUTTON") return;
          e.preventDefault();
          if (mvVideoMode) toggleMvVideoPlay();
          else togglePlay();
          break;
        case "ArrowRight":
          if (mvVideoMode) biliStep(1);
          else playNext();
          break;
        case "ArrowLeft":
          if (mvVideoMode) biliStep(-1);
          else playPrev();
          break;
        case "KeyF":
          toggleFullscreen();
          break;
        case "ArrowUp":
          if (mvVideoMode) {
            fsMvVideo.muted = false;
            fsMvVideo.volume = Math.min(1, fsMvVideo.volume + 0.05);
            updateMvBarVideoVolume();
          } else {
            volumeSlider.value = Math.min(1, parseFloat(volumeSlider.value) + 0.05);
            fsVolumeSlider.value = volumeSlider.value;
            updateVolume();
          }
          break;
        case "ArrowDown":
          if (mvVideoMode) {
            fsMvVideo.muted = false;
            fsMvVideo.volume = Math.max(0, fsMvVideo.volume - 0.05);
            updateMvBarVideoVolume();
          } else {
            volumeSlider.value = Math.max(0, parseFloat(volumeSlider.value) - 0.05);
            fsVolumeSlider.value = volumeSlider.value;
            updateVolume();
          }
          break;
        case "Escape":
          if (mvVideoMode) {
            exitVideoMode();
            break;
          }
          if (fsMvPicker && fsMvPicker.classList.contains("show")) {
            closeMvPicker();
            break;
          }
          if (isFullscreen) toggleFullscreen();
          else if (searchView.style.display !== "none") showHomeView();
          else if (settingsView.style.display !== "none") showHomeView();
          else if (recommendView.style.display !== "none") showHomeView();
          else if (recentView.style.display !== "none") showHomeView();
          else if (favoritesView.style.display !== "none") showHomeView();
          else if (biliView.style.display !== "none") showHomeView();
          break;
      }
    });
    setupEngineEvents();
    removeSongInfoListener = window.electronAPI.onSongInfoResult((data) => {
      if (data.success && data.info) {
        const idx = playlistData.findIndex((item) => !item.cue && item.path === data.info.filePath);
        pendingMetaRequests = Math.max(0, pendingMetaRequests - 1);
        if (idx >= 0) {
          playlistData[idx].meta = data.info;
          playlistData[idx]._loading = false;
          metaDone++;
          updateMetaProgress();
          updatePlaylistItem(idx);
          refreshVisibleCovers();
          if (homeView.style.display !== "none" && homeSuggestions.classList.contains("show")) {
            fillSuggestions(homeSuggestions, homeSearchInput.value.trim());
          }
          if (searchView.style.display !== "none") {
            if (currentSearchQuery) showSearchResults(currentSearchQuery);
            if (searchPageSuggestions.classList.contains("show")) {
              fillSuggestions(searchPageSuggestions, searchPageInput.value.trim());
            }
          }
          if (idx === currentIndex) {
            const meta = data.info;
            setCover(meta.coverUrl);
            songTitle.textContent = meta.title;
            songArtist.textContent = meta.artist;
            songAlbum.textContent = meta.album;
            barSongTitle.textContent = meta.title;
            barSongArtist.textContent = meta.artist;
            fsSongTitle.textContent = meta.title;
            fsSongArtist.textContent = meta.artist;
            updateMediaSessionMeta({ title: meta.title, artist: meta.artist, album: meta.album, cover: meta.coverUrl || null });
            if (meta.fileUrl && !engineActive) {
              audio.src = meta.fileUrl;
              audio.load();
              if (isPlaying) {
                audio.play().catch(() => {
                });
              }
            }
            if (meta.lyrics && meta.lyrics.syncedLyrics) {
              lyricsData = mergeLyricsTranslation(meta.lyrics.syncedLyrics, meta.lyrics.translationLyrics);
              renderFullscreenLyrics();
            } else if (meta.lyrics && meta.lyrics.plainLyrics) {
              lyricsData = [];
              renderFullscreenLyricsPlain(meta.lyrics.plainLyrics, meta.lyrics.translationLyrics);
            } else {
              lyricsData = [];
              renderFullscreenLyricsEmpty();
            }
          }
        }
      } else {
        pendingMetaRequests = Math.max(0, pendingMetaRequests - 1);
        metaDone++;
        updateMetaProgress();
        if (data.filePath) {
          const idx = playlistData.findIndex((item) => !item.cue && item.path === data.filePath);
          if (idx >= 0) {
            playlistData[idx]._loading = false;
            updatePlaylistItem(idx);
          }
        }
        console.warn("\u5143\u6570\u636E\u522E\u53D6\u5931\u8D25:", data.filePath, data.error);
      }
    });
    const largeLibModal = $2("large-library-modal");
    const largeLibDesc = $2("large-library-desc");
    const largeLibStartBtn = $2("large-lib-start-btn");
    const largeLibLaterBtn = $2("large-lib-later-btn");
    window.electronAPI.onLargeLibraryDetected((data) => {
      const count = data && typeof data.count === "number" ? data.count : playlistData.length;
      largeLibDesc.textContent = `\u60A8\u7684\u66F2\u5E93\u6709 ${count} \u9996\u6B4C\u66F2\u3002\u662F\u5426\u5F00\u59CB\u522E\u53D6\u5143\u6570\u636E\uFF08\u5C01\u9762\u3001\u6B4C\u8BCD\u7B49\uFF09\uFF1F`;
      allowBulkScrape = false;
      largeLibModal.classList.add("show");
    });
    largeLibStartBtn.addEventListener("click", () => {
      largeLibModal.classList.remove("show");
      allowBulkScrape = true;
      requestMetaForAll();
    });
    largeLibLaterBtn.addEventListener("click", () => {
      largeLibModal.classList.remove("show");
      allowBulkScrape = false;
    });
    const scanProgressEl = $2("scan-progress");
    const scanProgressText = $2("scan-progress-text");
    const scanProgressFill = $2("scan-progress-fill");
    const scanProgressCount = $2("scan-progress-count");
    window.electronAPI.onScanProgress((data) => {
      if (!data) return;
      bus.emit(EVENTS.SCAN_PROGRESS, { ...data });
      if (data.phase === "done" || data.done) {
        scanProgressEl.classList.remove("show");
        return;
      }
      const total = data.total || 0;
      const current = data.current || 0;
      const pct = typeof data.percent === "number" ? data.percent : total ? Math.min(100, Math.round(current / total * 100)) : 0;
      scanProgressText.textContent = data.text || "\u626B\u63CF\u66F2\u5E93\u4E2D\u2026";
      scanProgressFill.style.width = pct + "%";
      scanProgressCount.textContent = total ? `${current}/${total}` : "";
      scanProgressEl.classList.add("show");
    });
    const THEME_KEY = "hermes-theme";
    const themeLightBtn = $2("theme-light");
    const themeDarkBtn = $2("theme-dark");
    function applyTheme(theme) {
      document.body.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
      try {
        store.setItem(THEME_KEY, theme);
      } catch (err) {
      }
      bus.emit(EVENTS.THEME_CHANGE, { theme: theme === "dark" ? "dark" : "light" });
      themeLightBtn.classList.toggle("active", theme !== "dark");
      themeDarkBtn.classList.toggle("active", theme === "dark");
    }
    themeLightBtn.addEventListener("click", () => applyTheme("light"));
    themeDarkBtn.addEventListener("click", () => applyTheme("dark"));
    let savedTheme = "light";
    try {
      savedTheme = store.getItem(THEME_KEY) || "light";
    } catch (err) {
    }
    applyTheme(savedTheme);
    const BG_IMAGE_KEY = "msp-bg-image";
    const BG_DIM_KEY = "msp-bg-dim";
    const rootStyle = document.documentElement.style;
    function isVideoBgUrl(url) {
      return /\.(mp4|webm|ogv|m4v|mov)(\?|#|$)/i.test(url || "");
    }
    function applyBgImage(url) {
      customBgUrl = url || "";
      const video = $2("app-bg-video");
      const appBg = $2("app-bg");
      if (isVideoBgUrl(url)) {
        rootStyle.setProperty("--app-bg-image", "none");
        if (appBg) appBg.style.backgroundColor = "transparent";
        if (video) {
          if (video.getAttribute("src") !== url) video.setAttribute("src", url);
          video.style.display = "block";
          const p = video.play();
          if (p && p.catch) p.catch(() => {
          });
        }
      } else {
        if (video) {
          video.style.display = "none";
          video.pause();
          video.removeAttribute("src");
          video.load();
        }
        if (appBg) appBg.style.backgroundColor = "";
        rootStyle.setProperty("--app-bg-image", url ? `url("${url}")` : "none");
      }
      try {
        if (url) store.setItem(BG_IMAGE_KEY, url);
        else store.removeItem(BG_IMAGE_KEY);
      } catch (e) {
      }
      document.body.classList.toggle("bg-active", !!url);
      const preview = $2("bg-preview");
      if (preview) {
        const showImg = url && !isVideoBgUrl(url);
        preview.style.backgroundImage = showImg ? `url("${url}")` : "";
        const svg = preview.querySelector("svg");
        if (svg) svg.style.display = showImg ? "none" : "block";
      }
      const clearBtn = $2("bg-clear-btn");
      if (clearBtn) clearBtn.style.display = url ? "inline-flex" : "none";
      if (customBgUrl) {
        fsBgEl.classList.add("custom");
        if (isVideoBgUrl(customBgUrl)) {
          fsBgImg.style.display = "none";
          fsBgImg.removeAttribute("src");
          if (fsBgVideo) {
            fsBgVideo.style.display = "block";
            if (fsBgVideo.getAttribute("src") !== customBgUrl) fsBgVideo.setAttribute("src", customBgUrl);
            if (isFullscreen) {
              const p = fsBgVideo.play();
              if (p && p.catch) p.catch(() => {
              });
            } else {
              fsBgVideo.pause();
            }
          }
        } else {
          if (fsBgVideo) {
            fsBgVideo.style.display = "none";
            fsBgVideo.pause();
            fsBgVideo.removeAttribute("src");
            fsBgVideo.load();
          }
          fsBgImg.style.display = "block";
          fsBgImg.src = customBgUrl;
        }
      } else {
        fsBgEl.classList.remove("custom");
        if (fsBgVideo) {
          fsBgVideo.style.display = "none";
          fsBgVideo.pause();
          fsBgVideo.removeAttribute("src");
          fsBgVideo.load();
        }
        fsBgImg.style.display = "block";
        const cur = playlistData[currentIndex];
        if (cur && cur.meta && cur.meta.coverUrl) {
          fsBgImg.src = cur.meta.coverUrl;
        } else {
          fsBgImg.removeAttribute("src");
        }
      }
    }
    function applyBgDim(v) {
      v = Math.min(0.9, Math.max(0, Number(v) || 0));
      rootStyle.setProperty("--app-bg-dim", String(v));
      try {
        store.setItem(BG_DIM_KEY, String(v));
      } catch (e) {
      }
      const pct = Math.round(v * 100);
      const slider = $2("bg-dim-slider");
      const label = $2("bg-dim-label");
      if (slider) slider.value = String(pct);
      if (label) label.textContent = pct + "%";
    }
    const WP_BLUR_KEY = "msp-wp-blur";
    const WP_VEIL_KEY = "msp-wp-veil";
    const WP_VEIL_COLOR_KEY = "msp-wp-veil-color";
    function applyWpBlur(v) {
      v = Math.min(1, Math.max(0, Number(v) || 0));
      const px = Math.round(v * 40);
      rootStyle.setProperty("--wp-blur", px + "px");
      try {
        store.setItem(WP_BLUR_KEY, String(v));
      } catch (e) {
      }
      const slider = $2("wp-blur-slider");
      const label = $2("wp-blur-label");
      if (slider) slider.value = String(Math.round(v * 100));
      if (label) label.textContent = px + "px";
    }
    function applyWpVeil(v) {
      v = Math.min(1, Math.max(0, Number(v) || 0));
      rootStyle.setProperty("--wp-veil-alpha", String(v));
      try {
        store.setItem(WP_VEIL_KEY, String(v));
      } catch (e) {
      }
      const slider = $2("wp-veil-slider");
      const label = $2("wp-veil-label");
      if (slider) slider.value = String(Math.round(v * 100));
      if (label) label.textContent = Math.round(v * 100) + "%";
    }
    function applyWpVeilColor(color) {
      const black = color === "black";
      document.body.classList.toggle("veil-black", black);
      document.body.classList.toggle("veil-white", !black);
      try {
        store.setItem(WP_VEIL_COLOR_KEY, black ? "black" : "white");
      } catch (e) {
      }
      const whiteBtn = $2("wp-veil-white");
      const blackBtn = $2("wp-veil-black");
      if (whiteBtn) whiteBtn.classList.toggle("active", !black);
      if (blackBtn) blackBtn.classList.toggle("active", black);
    }
    const ALPHA_CONFIGS = [
      { key: "msp-alpha-titlebar", cssVar: "--titlebar-alpha", slider: "alpha-titlebar", label: "alpha-titlebar-label" },
      { key: "msp-alpha-sidebar", cssVar: "--sidebar-alpha", slider: "alpha-sidebar", label: "alpha-sidebar-label" },
      { key: "msp-alpha-playerbar", cssVar: "--playerbar-alpha", slider: "alpha-playerbar", label: "alpha-playerbar-label" }
    ];
    function refreshGlassClass() {
      const translucent = ALPHA_CONFIGS.some((cfg) => {
        const slider = $2(cfg.slider);
        return slider ? Number(slider.value) < 100 : false;
      });
      document.body.classList.toggle("glass", translucent);
    }
    function applyPanelAlpha(cfg, v) {
      v = Math.min(1, Math.max(0.3, Number(v) || 1));
      rootStyle.setProperty(cfg.cssVar, String(v));
      try {
        store.setItem(cfg.key, String(v));
      } catch (e) {
      }
      const pct = Math.round(v * 100);
      const slider = $2(cfg.slider);
      const label = $2(cfg.label);
      if (slider) slider.value = String(pct);
      if (label) label.textContent = pct + "%";
      refreshGlassClass();
    }
    (function initPersonalization() {
      let bgUrl = "";
      try {
        bgUrl = store.getItem(BG_IMAGE_KEY) || "";
      } catch (e) {
      }
      applyBgImage(bgUrl);
      let dim = NaN;
      try {
        dim = Number(store.getItem(BG_DIM_KEY));
      } catch (e) {
      }
      if (!isFinite(dim)) dim = 0;
      applyBgDim(dim);
      let wpBlur = NaN;
      try {
        const s = store.getItem(WP_BLUR_KEY);
        if (s !== null) wpBlur = Number(s);
      } catch (e) {
      }
      if (!isFinite(wpBlur)) wpBlur = 0.75;
      applyWpBlur(wpBlur);
      let wpVeil = NaN;
      try {
        const s = store.getItem(WP_VEIL_KEY);
        if (s !== null) wpVeil = Number(s);
      } catch (e) {
      }
      if (!isFinite(wpVeil)) wpVeil = 0.68;
      applyWpVeil(wpVeil);
      let wpVeilColor = "";
      try {
        wpVeilColor = store.getItem(WP_VEIL_COLOR_KEY) || "";
      } catch (e) {
      }
      if (wpVeilColor !== "white" && wpVeilColor !== "black") {
        wpVeilColor = document.body.getAttribute("data-theme") === "dark" ? "black" : "white";
      }
      applyWpVeilColor(wpVeilColor);
      const wpBlurSlider = $2("wp-blur-slider");
      if (wpBlurSlider) wpBlurSlider.addEventListener("input", () => applyWpBlur(Number(wpBlurSlider.value) / 100));
      const wpVeilSlider = $2("wp-veil-slider");
      if (wpVeilSlider) wpVeilSlider.addEventListener("input", () => applyWpVeil(Number(wpVeilSlider.value) / 100));
      const wpVeilWhiteBtn = $2("wp-veil-white");
      if (wpVeilWhiteBtn) wpVeilWhiteBtn.addEventListener("click", () => applyWpVeilColor("white"));
      const wpVeilBlackBtn = $2("wp-veil-black");
      if (wpVeilBlackBtn) wpVeilBlackBtn.addEventListener("click", () => applyWpVeilColor("black"));
      ALPHA_CONFIGS.forEach((cfg) => {
        let v = NaN;
        try {
          const s = store.getItem(cfg.key);
          if (s !== null) v = Number(s);
        } catch (e) {
        }
        if (!isFinite(v)) v = 1;
        applyPanelAlpha(cfg, v);
        const slider = $2(cfg.slider);
        if (slider) slider.addEventListener("input", () => applyPanelAlpha(cfg, Number(slider.value) / 100));
      });
      const dimSlider = $2("bg-dim-slider");
      if (dimSlider) dimSlider.addEventListener("input", () => applyBgDim(Number(dimSlider.value) / 100));
      const pickBtn = $2("bg-pick-btn");
      if (pickBtn) pickBtn.addEventListener("click", async () => {
        try {
          const res = await window.electronAPI.pickBgImage();
          if (!res || res.canceled || !res.url) return;
          applyBgImage(res.url);
          let dimNow = NaN;
          try {
            dimNow = Number(store.getItem(BG_DIM_KEY));
          } catch (e) {
          }
          if (!isFinite(dimNow) || dimNow <= 0) applyBgDim(0.45);
        } catch (err) {
          console.error("\u9009\u62E9\u80CC\u666F\u56FE\u7247\u5931\u8D25:", err);
        }
      });
      const clearBtn = $2("bg-clear-btn");
      if (clearBtn) clearBtn.addEventListener("click", () => applyBgImage(""));
      const BG_DROP_EXT = /\.(png|jpe?g|webp|gif|bmp|mp4|webm|ogv|m4v|mov)$/i;
      async function importBgFile(file) {
        if (!file || !BG_DROP_EXT.test(file.name)) return false;
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(file);
        });
        const res = await window.electronAPI.writeBgDataUrl(dataUrl);
        if (!res || !res.ok) return false;
        try {
          store.setItem(BG_IMAGE_KEY, res.url);
        } catch (e) {
        }
        applyBgImage(res.url);
        let dimNow = NaN;
        try {
          dimNow = Number(store.getItem(BG_DIM_KEY));
        } catch (e) {
        }
        if (!isFinite(dimNow) || dimNow <= 0) applyBgDim(0.45);
        return true;
      }
      const bgCard = $2("bg-card");
      if (bgCard) {
        let dragDepth = 0;
        bgCard.addEventListener("dragenter", (e) => {
          e.preventDefault();
          dragDepth++;
          bgCard.classList.add("drag-over");
        });
        bgCard.addEventListener("dragover", (e) => e.preventDefault());
        bgCard.addEventListener("dragleave", () => {
          dragDepth = Math.max(0, dragDepth - 1);
          if (dragDepth === 0) bgCard.classList.remove("drag-over");
        });
        bgCard.addEventListener("drop", async (e) => {
          e.preventDefault();
          dragDepth = 0;
          bgCard.classList.remove("drag-over");
          const files = e.dataTransfer && e.dataTransfer.files || [];
          for (const f of files) {
            try {
              await importBgFile(f);
            } catch (err) {
              console.error("\u62D6\u5165\u80CC\u666F\u5931\u8D25:", err);
            }
          }
        });
      }
      window.addEventListener("dragover", (e) => e.preventDefault());
      window.addEventListener("drop", (e) => e.preventDefault());
    })();
    const ONBOARDED_KEY = "msp-onboarded";
    const onboarding = $2("onboarding");
    const obTrack = $2("ob-track");
    const obDots = $2("ob-dots");
    const obBack = $2("ob-back");
    const obNext = $2("ob-next");
    const obSkip = $2("ob-skip");
    const OB_STEPS = 5;
    let obIndex = 0;
    function obRenderDots() {
      obDots.innerHTML = "";
      for (let i = 0; i < OB_STEPS; i++) {
        const d = document.createElement("span");
        d.className = "ob-dot" + (i === obIndex ? " active" : "");
        obDots.appendChild(d);
      }
    }
    function obGo(i) {
      obIndex = Math.max(0, Math.min(OB_STEPS - 1, i));
      obTrack.style.transform = `translateX(-${obIndex * 100}%)`;
      obRenderDots();
      obBack.style.display = obIndex === 0 ? "none" : "inline-flex";
      obSkip.style.display = obIndex === OB_STEPS - 1 ? "none" : "inline-block";
      const label = obNext.querySelector(".ob-next-label");
      if (label) {
        label.textContent = obIndex === 0 ? "\u5F00\u59CB\u8BBE\u7F6E" : obIndex === OB_STEPS - 1 ? "\u8FDB\u5165 MSP Music-Beta" : "\u4E0B\u4E00\u6B65";
      }
    }
    function renderObDirs() {
      const box = $2("ob-dirs");
      if (!box) return;
      box.innerHTML = "";
      musicDirs.forEach((dir) => {
        const row = document.createElement("div");
        row.className = "ob-dir-row";
        row.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const sp = document.createElement("span");
        sp.textContent = dir;
        sp.title = dir;
        row.appendChild(sp);
        box.appendChild(row);
      });
    }
    $2("ob-theme-light").addEventListener("click", () => {
      applyTheme("light");
      $2("ob-theme-light").classList.add("active");
      $2("ob-theme-dark").classList.remove("active");
    });
    $2("ob-theme-dark").addEventListener("click", () => {
      applyTheme("dark");
      $2("ob-theme-dark").classList.add("active");
      $2("ob-theme-light").classList.remove("active");
    });
    $2("ob-add-folder").addEventListener("click", async () => {
      try {
        const result = await window.electronAPI.selectFolder();
        if (result.canceled || !result.dirPath) return;
        if (!musicDirs.includes(result.dirPath)) {
          musicDirs.push(result.dirPath);
          saveMusicDirs();
        }
        renderObDirs();
      } catch (e) {
        console.error("\u5F15\u5BFC\u9875\u9009\u62E9\u6587\u4EF6\u5939\u5931\u8D25:", e);
      }
    });
    const obCloseBtns = { ask: $2("ob-close-ask"), tray: $2("ob-close-tray"), quit: $2("ob-close-quit") };
    function obSetClose(act) {
      applyCloseAction(act);
      Object.keys(obCloseBtns).forEach((k) => {
        if (obCloseBtns[k]) obCloseBtns[k].classList.toggle("active", k === act);
      });
    }
    Object.keys(obCloseBtns).forEach((k) => {
      if (obCloseBtns[k]) obCloseBtns[k].addEventListener("click", () => obSetClose(k));
    });
    function finishOnboarding() {
      try {
        store.setItem(ONBOARDED_KEY, "1");
      } catch (e) {
      }
      onboarding.classList.remove("show");
      showHomeView();
      if (musicDirs.length > 0) refreshLibrary();
    }
    obNext.addEventListener("click", () => {
      if (obIndex >= OB_STEPS - 1) finishOnboarding();
      else obGo(obIndex + 1);
    });
    obBack.addEventListener("click", () => obGo(obIndex - 1));
    obSkip.addEventListener("click", finishOnboarding);
    function startOnboarding() {
      let theme = null;
      try {
        theme = store.getItem(THEME_KEY);
      } catch (e) {
      }
      const isDark = theme === "dark";
      $2("ob-theme-dark").classList.toggle("active", isDark);
      $2("ob-theme-light").classList.toggle("active", !isDark);
      obSetClose(getCloseAction() || "tray");
      renderObDirs();
      obGo(0);
      onboarding.classList.add("show");
    }
    window.MSP_START_ONBOARDING = startOnboarding;
    if (!$2("ws-root")) {
      try {
        if (store.getItem(ONBOARDED_KEY) !== "1") startOnboarding();
      } catch (e) {
      }
    }
    const PLAYER_LAYOUT_KEY = "msp-player-layout";
    const layoutBottomBtn = $2("layout-bottom");
    const layoutDockBtn = $2("layout-dock");
    function applyPlayerLayout(mode) {
      const isDock = mode === "dock";
      document.body.classList.toggle("player-dock", isDock);
      try {
        store.setItem(PLAYER_LAYOUT_KEY, isDock ? "dock" : "bottom");
      } catch (e) {
      }
      if (layoutBottomBtn) layoutBottomBtn.classList.toggle("selected", !isDock);
      if (layoutDockBtn) layoutDockBtn.classList.toggle("selected", isDock);
      if (isDock && typeof applyDockState === "function") applyDockState();
      else document.body.classList.remove("dock-collapsed");
      setTimeout(() => {
        try {
          if (sbActiveKey && typeof positionNavIndicator === "function") positionNavIndicator(sbActiveKey);
        } catch (e) {
        }
      }, 260);
    }
    let playerLayout = "bottom";
    try {
      const rawLayout = store.getItem(PLAYER_LAYOUT_KEY);
      playerLayout = rawLayout === "bottom" || rawLayout === "dock" ? rawLayout : "bottom";
    } catch (e) {
    }
    if (layoutBottomBtn) layoutBottomBtn.addEventListener("click", () => applyPlayerLayout("bottom"));
    if (layoutDockBtn) layoutDockBtn.addEventListener("click", () => applyPlayerLayout("dock"));
    applyPlayerLayout(playerLayout);
    const COLOR_CFG_KEY = "msp-color-cfg";
    const COLOR_TARGETS = [
      { key: "lyric", container: "ce-lyric" },
      { key: "progress", container: "ce-progress" }
    ];
    const COLOR_PRESETS = [
      { id: "amber", name: "\u7425\u73C0\u94DC", c: ["#C07830", "#E8A04C"] },
      { id: "sunset", name: "\u65E5\u843D\u8D64\u971E", c: ["#FF6B6B", "#FFB347"] },
      { id: "neon", name: "\u7D2B\u971E\u9713\u5149", c: ["#A855F7", "#EC4899"] },
      { id: "ocean", name: "\u6DF1\u6D77\u78A7\u6CE2", c: ["#0EA5E9", "#14B8A6"] },
      { id: "aurora", name: "\u6781\u5149\u9752\u6D41", c: ["#34D399", "#22D3EE"] },
      { id: "lava", name: "\u7194\u5CA9\u70C8\u7130", c: ["#EF4444", "#F59E0B"] },
      { id: "lavender", name: "\u85B0\u8863\u8349\u68A6", c: ["#818CF8", "#C084FC"] },
      { id: "forest", name: "\u9752\u67E0\u68EE\u6797", c: ["#84CC16", "#10B981"] },
      { id: "sakura", name: "\u6A31\u82B1\u7EB7\u98DE", c: ["#F472B6", "#FDA4AF"] },
      { id: "rainbow", name: "\u5F69\u8679\u5149\u8C31", c: ["#FF5E5E", "#FBBF24", "#34D399", "#38BDF8", "#A855F7"] }
    ];
    const ANGLES = [
      { v: 90, name: "\u5411\u53F3", icon: 0 },
      { v: 0, name: "\u5411\u4E0A", icon: -90 },
      { v: 45, name: "\u53F3\u4E0A", icon: -45 },
      { v: 135, name: "\u53F3\u4E0B", icon: 45 }
    ];
    const DEFAULT_COLOR_ITEM = { mode: "solid", solid: "#C07830", g1: "#C07830", g2: "#E8A04C", angle: 90, preset: "amber" };
    let colorCfg = null;
    try {
      const rawColor = store.getItem(COLOR_CFG_KEY);
      if (rawColor) colorCfg = JSON.parse(rawColor);
    } catch (e) {
    }
    if (!colorCfg || typeof colorCfg !== "object") colorCfg = {};
    COLOR_TARGETS.forEach((t) => {
      colorCfg[t.key] = Object.assign({}, DEFAULT_COLOR_ITEM, colorCfg[t.key] || {});
    });
    function presetById(id) {
      return COLOR_PRESETS.find((p) => p.id === id) || COLOR_PRESETS[0];
    }
    function colorCssValue(item) {
      if (item.mode === "solid") return item.solid;
      if (item.mode === "gradient") {
        return `linear-gradient(${item.angle}deg, ${item.g1}, ${item.g2})`;
      }
      return `linear-gradient(${item.angle}deg, ${presetById(item.preset).c.join(", ")})`;
    }
    function knobCssValue(item) {
      if (item.mode === "solid") return item.solid;
      if (item.mode === "gradient") return item.g2;
      const c = presetById(item.preset).c;
      return c[c.length - 1];
    }
    function applyColorConfig() {
      rootStyle.setProperty("--progress-color", colorCssValue(colorCfg.progress));
      rootStyle.setProperty("--progress-knob", knobCssValue(colorCfg.progress));
      const lyricItem = colorCfg.lyric;
      if (lyricItem.mode === "solid") {
        document.body.classList.remove("lyric-gradient");
        rootStyle.setProperty("--fs-lyric-active", lyricItem.solid);
      } else {
        document.body.classList.add("lyric-gradient");
        rootStyle.setProperty("--lyric-gradient", colorCssValue(lyricItem));
      }
      try {
        store.setItem(COLOR_CFG_KEY, JSON.stringify(colorCfg));
      } catch (e) {
      }
    }
    function makeColorPick(label, value, onChange) {
      const wrap = document.createElement("label");
      wrap.className = "color-pick-item";
      wrap.appendChild(document.createTextNode(label));
      const input = document.createElement("input");
      input.type = "color";
      input.className = "color-well";
      input.value = value;
      input.addEventListener("input", () => onChange(input.value));
      wrap.appendChild(input);
      return wrap;
    }
    function renderColorEditor(targetKey) {
      const t = COLOR_TARGETS.find((x) => x.key === targetKey);
      const host2 = $2(t.container);
      if (!host2) return;
      const item = colorCfg[targetKey];
      host2.innerHTML = "";
      const seg = document.createElement("div");
      seg.className = "color-mode-seg";
      [["solid", "\u7EAF\u8272"], ["gradient", "\u6E10\u53D8"], ["preset", "\u8272\u56FE"]].forEach(([m, label]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "color-mode-btn" + (item.mode === m ? " active" : "");
        b.textContent = label;
        b.addEventListener("click", () => {
          item.mode = m;
          applyColorConfig();
          renderColorEditor(targetKey);
        });
        seg.appendChild(b);
      });
      host2.appendChild(seg);
      const row = document.createElement("div");
      row.className = "color-row2";
      if (item.mode === "solid") {
        row.appendChild(makeColorPick("\u989C\u8272", item.solid, (v) => {
          item.solid = v;
          applyColorConfig();
        }));
      } else {
        if (item.mode === "gradient") {
          row.appendChild(makeColorPick("\u8D77\u59CB", item.g1, (v) => {
            item.g1 = v;
            applyColorConfig();
          }));
          row.appendChild(makeColorPick("\u7ED3\u675F", item.g2, (v) => {
            item.g2 = v;
            applyColorConfig();
          }));
        }
        const angleWrap = document.createElement("div");
        angleWrap.className = "color-pick-item";
        angleWrap.appendChild(document.createTextNode("\u65B9\u5411"));
        const angSeg = document.createElement("div");
        angSeg.className = "angle-seg";
        ANGLES.forEach((a) => {
          const ab = document.createElement("button");
          ab.type = "button";
          ab.className = "angle-btn" + (item.angle === a.v ? " active" : "");
          ab.title = a.name;
          ab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${a.icon}deg)"><line x1="4" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg>`;
          ab.addEventListener("click", () => {
            item.angle = a.v;
            applyColorConfig();
            renderColorEditor(targetKey);
          });
          angSeg.appendChild(ab);
        });
        angleWrap.appendChild(angSeg);
        row.appendChild(angleWrap);
      }
      host2.appendChild(row);
      if (item.mode === "preset") {
        const grid = document.createElement("div");
        grid.className = "preset-grid";
        grid.style.marginTop = "16px";
        COLOR_PRESETS.forEach((p) => {
          const sw = document.createElement("button");
          sw.type = "button";
          sw.className = "preset-swatch" + (item.preset === p.id ? " selected" : "");
          sw.style.background = `linear-gradient(90deg, ${p.c.join(", ")})`;
          sw.innerHTML = `<span class="ps-tip">${p.name}</span>`;
          sw.addEventListener("click", () => {
            item.preset = p.id;
            applyColorConfig();
            renderColorEditor(targetKey);
          });
          grid.appendChild(sw);
        });
        host2.appendChild(grid);
      }
    }
    COLOR_TARGETS.forEach((t) => renderColorEditor(t.key));
    applyColorConfig();
    const LG_ENABLED_KEY = "msp-lg-enabled";
    const LG_LEVEL_KEY = "msp-lg-level";
    const lgSwitch = $2("lg-enabled");
    const lgSlider = $2("lg-level");
    const lgLabel = $2("lg-level-label");
    const lgLevelRow = $2("lg-level-row");
    function applyLiquidGlassLevel(v) {
      v = Math.min(1, Math.max(0.2, Number(v) || 0.6));
      rootStyle.setProperty("--lg-blur", (6 + v * 16).toFixed(1) + "px");
      rootStyle.setProperty("--lg-sat", (1.35 + v * 0.55).toFixed(2));
      rootStyle.setProperty("--lg-alpha", (0.5 + v * 0.38).toFixed(3));
      try {
        store.setItem(LG_LEVEL_KEY, String(v));
      } catch (e) {
      }
      const pct = Math.round(v * 100);
      if (lgSlider) lgSlider.value = String(pct);
      if (lgLabel) lgLabel.textContent = pct + "%";
    }
    function applyLiquidGlassEnabled(on) {
      document.body.classList.toggle("liquid-glass", !!on);
      try {
        store.setItem(LG_ENABLED_KEY, on ? "1" : "0");
      } catch (e) {
      }
      if (lgSwitch) lgSwitch.checked = !!on;
      if (lgSlider) lgSlider.disabled = !on;
      if (lgLevelRow) lgLevelRow.style.opacity = on ? "1" : "0.45";
    }
    let lgEnabled = true;
    let lgLevel = 0.6;
    try {
      const rawLg = store.getItem(LG_ENABLED_KEY);
      lgEnabled = rawLg === null ? true : rawLg === "1";
    } catch (e) {
    }
    try {
      const raw = store.getItem(LG_LEVEL_KEY);
      if (raw !== null) lgLevel = Number(raw);
    } catch (e) {
    }
    if (!isFinite(lgLevel)) lgLevel = 0.6;
    applyLiquidGlassLevel(lgLevel);
    applyLiquidGlassEnabled(lgEnabled);
    if (lgSwitch) lgSwitch.addEventListener("change", () => applyLiquidGlassEnabled(lgSwitch.checked));
    if (lgSlider) lgSlider.addEventListener("input", () => applyLiquidGlassLevel(Number(lgSlider.value) / 100));
    const CONFIG_EXPORT_KEYS = [
      "hermes-theme",
      "hermes-music-dirs",
      "hermes-recent",
      "hermes-favorites",
      "msp-close-action",
      "msp-bg-dim",
      "msp-wp-blur",
      "msp-wp-veil",
      "msp-wp-veil-color",
      "msp-alpha-titlebar",
      "msp-alpha-sidebar",
      "msp-alpha-playerbar",
      "msp-lg-enabled",
      "msp-lg-level",
      "msp-player-layout",
      "msp-color-cfg",
      "msp-stream-rec",
      "msp-accent-color"
    ];
    function showConfigMsg(text, ok) {
      const msg = $2("config-backup-msg");
      if (!msg) return;
      msg.style.display = "block";
      msg.style.color = ok ? "#10b981" : "#ef4444";
      msg.textContent = text;
    }
    async function exportConfig() {
      try {
        const data = {};
        CONFIG_EXPORT_KEYS.forEach((k) => {
          const v = store.getItem(k);
          if (v !== null) data[k] = v;
        });
        try {
          const bg = await window.electronAPI.readBgDataUrl();
          if (bg && bg.ok) data._bgDataUrl = bg.dataUrl;
        } catch (e) {
        }
        const payload = {
          format: "msp-config",
          app: "MSPMusic",
          version: 1,
          exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
          data
        };
        const res = await window.electronAPI.saveConfigFile(JSON.stringify(payload, null, 2));
        if (res && !res.canceled) showConfigMsg("\u914D\u7F6E\u5DF2\u5BFC\u51FA\uFF1A" + res.path, true);
      } catch (e) {
        console.error("\u5BFC\u51FA\u914D\u7F6E\u5931\u8D25:", e);
        showConfigMsg("\u5BFC\u51FA\u5931\u8D25\uFF1A" + e.message, false);
      }
    }
    async function importConfig() {
      try {
        const res = await window.electronAPI.openConfigFile();
        if (!res || res.canceled) return;
        if (res.error) {
          showConfigMsg("\u8BFB\u53D6\u5931\u8D25\uFF1A" + res.error, false);
          return;
        }
        let payload;
        try {
          payload = JSON.parse(res.content);
        } catch (e) {
          showConfigMsg("\u8FD9\u4E0D\u662F\u6709\u6548\u7684 MSP \u914D\u7F6E\u6587\u4EF6", false);
          return;
        }
        if (!payload || payload.format !== "msp-config" || !payload.data) {
          showConfigMsg("\u914D\u7F6E\u6587\u4EF6\u683C\u5F0F\u4E0D\u6B63\u786E", false);
          return;
        }
        const data = payload.data;
        CONFIG_EXPORT_KEYS.forEach((k) => {
          if (typeof data[k] === "string") {
            try {
              store.setItem(k, data[k]);
            } catch (e) {
            }
          }
        });
        if (data._bgDataUrl) {
          const r = await window.electronAPI.writeBgDataUrl(data._bgDataUrl);
          if (r && r.ok) {
            try {
              store.setItem("msp-bg-image", r.url);
            } catch (e) {
            }
            applyBgImage(r.url);
          }
        } else {
          try {
            store.removeItem("msp-bg-image");
          } catch (e) {
          }
          applyBgImage("");
        }
        if (data["hermes-theme"] === "dark" || data["hermes-theme"] === "light") applyTheme(data["hermes-theme"]);
        const dim = Number(data["msp-bg-dim"]);
        if (isFinite(dim)) applyBgDim(dim);
        ALPHA_CONFIGS.forEach((cfg) => {
          const v = Number(data[cfg.key]);
          if (isFinite(v)) applyPanelAlpha(cfg, v);
        });
        if (data[LG_ENABLED_KEY] === "1" || data[LG_ENABLED_KEY] === "0") {
          applyLiquidGlassEnabled(data[LG_ENABLED_KEY] === "1");
        }
        const lgV = Number(data[LG_LEVEL_KEY]);
        if (isFinite(lgV)) applyLiquidGlassLevel(lgV);
        if (data[PLAYER_LAYOUT_KEY] === "dock" || data[PLAYER_LAYOUT_KEY] === "bottom") {
          applyPlayerLayout(data[PLAYER_LAYOUT_KEY]);
        }
        if (data[STREAM_REC_KEY] === "1" || data[STREAM_REC_KEY] === "0") {
          applyStreamRecEnabled(data[STREAM_REC_KEY] === "1");
        }
        if (typeof data[COLOR_CFG_KEY] === "string") {
          try {
            const parsed = JSON.parse(data[COLOR_CFG_KEY]);
            if (parsed && typeof parsed === "object") {
              colorCfg = parsed;
              COLOR_TARGETS.forEach((t) => {
                colorCfg[t.key] = Object.assign({}, DEFAULT_COLOR_ITEM, colorCfg[t.key] || {});
              });
              applyColorConfig();
              COLOR_TARGETS.forEach((t) => renderColorEditor(t.key));
            }
          } catch (e) {
          }
        }
        if (typeof data[ACCENT_COLOR_KEY] === "string") {
          applyAccentOverride(data[ACCENT_COLOR_KEY] || null);
        }
        if (data["msp-close-action"] === "ask" || data["msp-close-action"] === "tray" || data["msp-close-action"] === "quit") {
          applyCloseAction(data["msp-close-action"]);
        }
        try {
          store.setItem(ONBOARDED_KEY, "1");
        } catch (e) {
        }
        const msg = $2("config-backup-msg");
        if (msg) {
          msg.style.display = "block";
          msg.style.color = "#10b981";
          msg.textContent = "\u5BFC\u5165\u6210\u529F\uFF01\u4E3B\u9898\u3001\u80CC\u666F\u3001\u900F\u660E\u5EA6\u5DF2\u7ACB\u5373\u751F\u6548\u3002";
          const rb = document.createElement("button");
          rb.className = "fm-btn";
          rb.type = "button";
          rb.textContent = "\u7ACB\u5373\u91CD\u542F\u4EE5\u52A0\u8F7D\u5168\u90E8\u8BBE\u7F6E";
          rb.style.marginLeft = "10px";
          rb.addEventListener("click", () => location.reload());
          msg.appendChild(document.createTextNode(" "));
          msg.appendChild(rb);
        }
      } catch (e) {
        console.error("\u5BFC\u5165\u914D\u7F6E\u5931\u8D25:", e);
        showConfigMsg("\u5BFC\u5165\u5931\u8D25\uFF1A" + e.message, false);
      }
    }
    $2("config-export-btn").addEventListener("click", exportConfig);
    $2("config-import-btn").addEventListener("click", importConfig);
    const ACCENT_COLOR_KEY = "msp-accent-color";
    const ACCENT_PRESETS = [
      { id: "amber", name: "\u9ED8\u8BA4\u7425\u73C0", c: "#C07830" },
      { id: "red", name: "\u70C8\u7130\u7EA2", c: "#EF4444" },
      { id: "orange", name: "\u6D3B\u529B\u6A59", c: "#F97316" },
      { id: "green", name: "\u9752\u7FE0\u7EFF", c: "#22C55E" },
      { id: "teal", name: "\u9752\u78A7", c: "#14B8A6" },
      { id: "blue", name: "\u6D77\u84DD", c: "#3B82F6" },
      { id: "purple", name: "\u5E7B\u7D2B", c: "#8B5CF6" },
      { id: "pink", name: "\u6A31\u82B1\u7C89", c: "#EC4899" }
    ];
    function hexToRgb(hex) {
      let s = String(hex || "").trim().replace(/^#/, "");
      if (s.length === 3) s = s.split("").map((c) => c + c).join("");
      if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
      return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
    }
    const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
    function mixRgb(c, t, target) {
      return { r: c.r + (target.r - c.r) * t, g: c.g + (target.g - c.g) * t, b: c.b + (target.b - c.b) * t };
    }
    function relLuminance(c) {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    }
    let accentOverride = null;
    try {
      accentOverride = store.getItem(ACCENT_COLOR_KEY);
    } catch (e) {
    }
    function applyAccentOverride(hex) {
      accentOverride = hex ? String(hex) : null;
      try {
        if (accentOverride) store.setItem(ACCENT_COLOR_KEY, accentOverride);
        else store.removeItem(ACCENT_COLOR_KEY);
      } catch (e) {
      }
      const accentStyle = document.body.style;
      const props = [
        "--accent",
        "--accent-rgb",
        "--accent-strong",
        "--accent-contrast",
        "--accent-soft",
        "--accent-soft-2",
        "--accent-ring"
      ];
      const rgb = accentOverride ? hexToRgb(accentOverride) : null;
      if (!rgb) {
        props.forEach((p) => {
          accentStyle.removeProperty(p);
          rootStyle.removeProperty(p);
        });
      } else {
        const isDark = document.body.getAttribute("data-theme") === "dark";
        const strong = isDark ? mixRgb(rgb, 0.18, { r: 255, g: 255, b: 255 }) : mixRgb(rgb, 0.24, { r: 0, g: 0, b: 0 });
        const contrast = relLuminance(rgb) > 0.3 ? "#1A1408" : "#ffffff";
        const aSoft = isDark ? 0.16 : 0.12, aSoft2 = isDark ? 0.26 : 0.2, aRing = isDark ? 0.22 : 0.16;
        accentStyle.setProperty("--accent", accentOverride);
        accentStyle.setProperty("--accent-rgb", `${rgb.r}, ${rgb.g}, ${rgb.b}`);
        accentStyle.setProperty("--accent-strong", `rgb(${clamp255(strong.r)}, ${clamp255(strong.g)}, ${clamp255(strong.b)})`);
        accentStyle.setProperty("--accent-contrast", contrast);
        accentStyle.setProperty("--accent-soft", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aSoft})`);
        accentStyle.setProperty("--accent-soft-2", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aSoft2})`);
        accentStyle.setProperty("--accent-ring", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aRing})`);
      }
      renderAccentEditor();
      try {
        document.dispatchEvent(new CustomEvent("msp-accent-change", { detail: { color: accentOverride } }));
      } catch (e) {
      }
    }
    function renderAccentEditor() {
      const host2 = $2("accent-editor");
      if (!host2) return;
      host2.innerHTML = "";
      const wellRow = document.createElement("div");
      wellRow.className = "accent-well-row";
      const wellLabel = document.createElement("label");
      wellLabel.className = "color-pick-item";
      wellLabel.textContent = "\u81EA\u5B9A\u4E49";
      const well = document.createElement("input");
      well.type = "color";
      well.className = "color-well";
      well.value = accentOverride || "#C07830";
      well.addEventListener("input", () => applyAccentOverride(well.value));
      wellLabel.appendChild(well);
      wellRow.appendChild(wellLabel);
      if (accentOverride) {
        const reset = document.createElement("button");
        reset.className = "fm-btn";
        reset.type = "button";
        reset.textContent = "\u6062\u590D\u9ED8\u8BA4";
        reset.addEventListener("click", () => applyAccentOverride(null));
        wellRow.appendChild(reset);
      }
      host2.appendChild(wellRow);
      const dotRow = document.createElement("div");
      dotRow.className = "accent-dot-row";
      ACCENT_PRESETS.forEach((p) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "accent-dot";
        dot.style.background = p.c;
        dot.title = p.name;
        const selected = accentOverride ? accentOverride.toLowerCase() === p.c.toLowerCase() : p.id === "amber";
        if (selected) dot.classList.add("selected");
        dot.addEventListener("click", () => applyAccentOverride(p.id === "amber" ? null : p.c));
        dotRow.appendChild(dot);
      });
      host2.appendChild(dotRow);
    }
    applyAccentOverride(accentOverride);
    try {
      new MutationObserver(() => {
        if (accentOverride) applyAccentOverride(accentOverride);
      }).observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
    } catch (e) {
    }
    let bilibiliQrTimer = null;
    const STREAM_REC_KEY = "msp-stream-rec";
    const streamRecSwitch = $2("stream-rec-enabled");
    function applyStreamRecEnabled(on) {
      try {
        store.setItem(STREAM_REC_KEY, on ? "1" : "0");
      } catch (e) {
      }
      if (streamRecSwitch) streamRecSwitch.checked = !!on;
    }
    if (streamRecSwitch) {
      streamRecSwitch.addEventListener("change", () => applyStreamRecEnabled(streamRecSwitch.checked));
      applyStreamRecEnabled(store.getItem(STREAM_REC_KEY) === "1");
    }
    async function refreshAccountsUI() {
      try {
        const st = await electronAPI.neteaseStatus();
        if (st.loggedIn) {
          $2("netease-login-box").style.display = "none";
          $2("netease-logged-box").style.display = "block";
          $2("netease-nickname").textContent = st.nickname || "\u5DF2\u767B\u5F55";
          $2("netease-phone-display").textContent = st.phone || "";
          applyStreamRecEnabled(store.getItem(STREAM_REC_KEY) === "1");
        } else {
          $2("netease-login-box").style.display = "block";
          $2("netease-logged-box").style.display = "none";
          applyStreamRecEnabled(false);
        }
      } catch (e) {
      }
      try {
        const st = await electronAPI.bilibiliStatus();
        if (st.loggedIn) {
          $2("bilibili-login-box").style.display = "none";
          $2("bilibili-logged-box").style.display = "block";
        } else {
          $2("bilibili-login-box").style.display = "block";
          $2("bilibili-logged-box").style.display = "none";
          $2("bilibili-qrcode-area").style.display = "none";
        }
      } catch (e) {
      }
      try {
        const st = await electronAPI.qqStatus();
        if (st.loggedIn) {
          $2("qq-login-area").style.display = "none";
          $2("qq-logged-in").style.display = "block";
          $2("qq-qrcode-wrap").style.display = "none";
        } else {
          $2("qq-login-area").style.display = "block";
          $2("qq-logged-in").style.display = "none";
        }
      } catch (e) {
      }
      try {
        const st = await electronAPI.kugouStatus();
        if (st.loggedIn) {
          $2("kugou-login-area").style.display = "none";
          $2("kugou-logged-in").style.display = "block";
          $2("kugou-nickname").textContent = st.nickname || "\u5DF2\u767B\u5F55";
          $2("kugou-user-id").textContent = st.userId ? `\u9177\u72D7 ID\uFF1A${st.userId}` : "\u53EF\u5728\u7EBF\u641C\u7D22\u64AD\u653E\u9177\u72D7\u97F3\u4E50\u66F2\u5E93";
        } else {
          $2("kugou-login-area").style.display = "block";
          $2("kugou-logged-in").style.display = "none";
        }
      } catch (e) {
      }
    }
    async function refreshOfficialConfig() {
      try {
        const cfg = await electronAPI.officialConfig();
        $2("youtube-api-key").value = cfg.youtubeKey;
        $2("spotify-client-id").value = cfg.spotifyClientId;
        $2("youtube-config-status").textContent = cfg.youtubeKey ? "\u5DF2\u914D\u7F6E" : "\u672A\u914D\u7F6E API \u5BC6\u94A5";
        $2("spotify-config-status").textContent = cfg.spotifyLoggedIn ? "\u5DF2\u767B\u5F55" : "\u672A\u767B\u5F55";
      } catch (e) {
        $2("spotify-config-status").textContent = e.message;
      }
    }
    async function saveOfficialConfig() {
      const cfg = await electronAPI.officialSaveConfig({
        youtubeKey: $2("youtube-api-key").value,
        spotifyClientId: $2("spotify-client-id").value
      });
      $2("youtube-config-status").textContent = cfg.youtubeKey ? "\u5DF2\u4FDD\u5B58" : "\u672A\u914D\u7F6E API \u5BC6\u94A5";
      $2("spotify-config-status").textContent = cfg.spotifyLoggedIn ? "\u5DF2\u767B\u5F55" : "\u5DF2\u4FDD\u5B58\uFF0C\u5F85\u767B\u5F55";
    }
    $2("youtube-save-key").addEventListener("click", () => saveOfficialConfig().catch((e) => {
      $2("youtube-config-status").textContent = e.message;
    }));
    $2("spotify-save-id").addEventListener("click", () => saveOfficialConfig().catch((e) => {
      $2("spotify-config-status").textContent = e.message;
    }));
    $2("spotify-login-btn").addEventListener("click", async () => {
      const status = $2("spotify-config-status");
      status.textContent = "\u8BF7\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210 Spotify \u6388\u6743";
      try {
        await saveOfficialConfig();
        await electronAPI.spotifyLogin();
        status.textContent = "\u5DF2\u767B\u5F55";
      } catch (e) {
        status.textContent = e.message;
      }
    });
    $2("spotify-logout-btn").addEventListener("click", async () => {
      await electronAPI.spotifyLogout();
      $2("spotify-config-status").textContent = "\u5DF2\u9000\u51FA";
    });
    refreshOfficialConfig();
    let neteaseCaptchaTimer = null;
    function setNeteaseMode(mode) {
      const pwdBtn = $2("netease-mode-pwd");
      const capBtn = $2("netease-mode-captcha");
      if (mode === "captcha") {
        pwdBtn.classList.remove("primary");
        capBtn.classList.add("primary");
        $2("netease-pwd-form").style.display = "none";
        $2("netease-captcha-form").style.display = "flex";
      } else {
        capBtn.classList.remove("primary");
        pwdBtn.classList.add("primary");
        $2("netease-captcha-form").style.display = "none";
        $2("netease-pwd-form").style.display = "flex";
      }
    }
    $2("netease-mode-pwd").addEventListener("click", () => setNeteaseMode("pwd"));
    $2("netease-mode-captcha").addEventListener("click", () => setNeteaseMode("captcha"));
    setNeteaseMode("pwd");
    $2("netease-login-btn").addEventListener("click", async () => {
      const phone = $2("netease-phone").value.trim();
      const password = $2("netease-password").value;
      const msg = $2("netease-login-msg");
      if (!phone || !password) {
        msg.textContent = "\u8BF7\u8F93\u5165\u624B\u673A\u53F7\u548C\u5BC6\u7801";
        msg.style.color = "#ef4444";
        return;
      }
      msg.textContent = "\u767B\u5F55\u4E2D\u2026";
      msg.style.color = "var(--text-muted)";
      const res = await electronAPI.neteaseLogin(phone, password, null);
      if (res.success) {
        msg.textContent = "";
        $2("netease-password").value = "";
        refreshAccountsUI();
      } else {
        msg.textContent = res.message || "\u767B\u5F55\u5931\u8D25";
        msg.style.color = "#ef4444";
      }
    });
    $2("netease-send-captcha-btn").addEventListener("click", async () => {
      const phone = $2("netease-phone2").value.trim();
      const msg = $2("netease-login-msg");
      const btn = $2("netease-send-captcha-btn");
      if (!phone) {
        msg.textContent = "\u8BF7\u8F93\u5165\u624B\u673A\u53F7";
        msg.style.color = "#ef4444";
        return;
      }
      btn.disabled = true;
      const res = await electronAPI.neteaseSendCaptcha(phone);
      if (res.success) {
        msg.textContent = "\u9A8C\u8BC1\u7801\u5DF2\u53D1\u9001";
        msg.style.color = "#10b981";
        let sec = 60;
        btn.textContent = `${sec}s \u540E\u91CD\u53D1`;
        neteaseCaptchaTimer = setInterval(() => {
          sec--;
          if (sec <= 0) {
            clearInterval(neteaseCaptchaTimer);
            neteaseCaptchaTimer = null;
            btn.textContent = "\u83B7\u53D6\u9A8C\u8BC1\u7801";
            btn.disabled = false;
          } else {
            btn.textContent = `${sec}s \u540E\u91CD\u53D1`;
          }
        }, 1e3);
      } else {
        msg.textContent = res.message || "\u53D1\u9001\u5931\u8D25";
        msg.style.color = "#ef4444";
        btn.disabled = false;
      }
    });
    $2("netease-login-captcha-btn").addEventListener("click", async () => {
      const phone = $2("netease-phone2").value.trim();
      const captcha = $2("netease-captcha").value.trim();
      const msg = $2("netease-login-msg");
      if (!phone || !captcha) {
        msg.textContent = "\u8BF7\u8F93\u5165\u624B\u673A\u53F7\u548C\u9A8C\u8BC1\u7801";
        msg.style.color = "#ef4444";
        return;
      }
      msg.textContent = "\u767B\u5F55\u4E2D\u2026";
      msg.style.color = "var(--text-muted)";
      const res = await electronAPI.neteaseLogin(phone, null, captcha);
      if (res.success) {
        msg.textContent = "";
        $2("netease-captcha").value = "";
        if (neteaseCaptchaTimer) {
          clearInterval(neteaseCaptchaTimer);
          neteaseCaptchaTimer = null;
        }
        $2("netease-send-captcha-btn").textContent = "\u83B7\u53D6\u9A8C\u8BC1\u7801";
        $2("netease-send-captcha-btn").disabled = false;
        refreshAccountsUI();
      } else {
        msg.textContent = res.message || "\u767B\u5F55\u5931\u8D25";
        msg.style.color = "#ef4444";
      }
    });
    $2("netease-logout-btn").addEventListener("click", async () => {
      await electronAPI.neteaseLogout();
      refreshAccountsUI();
    });
    $2("netease-web-login-btn").addEventListener("click", async () => {
      const msg = $2("netease-login-msg");
      msg.style.color = "var(--text-muted)";
      msg.textContent = "\u6B63\u5728\u6253\u5F00\u7F51\u6613\u4E91\u767B\u5F55\u7A97\u53E3\uFF0C\u8BF7\u5728\u7A97\u53E3\u5185\u5B8C\u6210\u767B\u5F55...";
      const ok = await electronAPI.neteaseWebLogin();
      if (ok) {
        msg.style.color = "#10b981";
        msg.textContent = "\u7F51\u6613\u4E91\u767B\u5F55\u6210\u529F\uFF01";
      } else {
        msg.style.color = "#ef4444";
        msg.textContent = "\u5DF2\u53D6\u6D88\u767B\u5F55";
      }
      refreshAccountsUI();
    });
    $2("bilibili-qrcode-btn").addEventListener("click", async () => {
      const area = $2("bilibili-qrcode-area");
      const imgBox = $2("bilibili-qrcode-img");
      const status = $2("bilibili-qrcode-status");
      const msg = $2("bilibili-login-msg");
      area.style.display = "block";
      imgBox.innerHTML = '<div style="color:var(--text-muted);font-size:13px;">\u751F\u6210\u4E2D\u2026</div>';
      status.textContent = "\u6B63\u5728\u751F\u6210\u4E8C\u7EF4\u7801";
      const qr = await electronAPI.bilibiliQrcode();
      if (!qr) {
        imgBox.innerHTML = '<div style="color:#ef4444;font-size:13px;">\u751F\u6210\u5931\u8D25</div>';
        return;
      }
      imgBox.innerHTML = `<img src="${qr.qrDataUrl}" style="width:100%;height:100%;object-fit:contain;" alt="B\u7AD9\u767B\u5F55\u4E8C\u7EF4\u7801">`;
      status.textContent = "\u8BF7\u4F7F\u7528 B\u7AD9 App \u626B\u7801\u767B\u5F55";
      if (bilibiliQrTimer) clearInterval(bilibiliQrTimer);
      bilibiliQrTimer = setInterval(async () => {
        const res = await electronAPI.bilibiliPollQrcode(qr.qrcodeKey);
        if (res.code === 0) {
          clearInterval(bilibiliQrTimer);
          bilibiliQrTimer = null;
          msg.textContent = "\u767B\u5F55\u6210\u529F";
          msg.style.color = "#10b981";
          area.style.display = "none";
          refreshAccountsUI();
        } else if (res.code === 86038) {
          clearInterval(bilibiliQrTimer);
          bilibiliQrTimer = null;
          status.textContent = "\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u83B7\u53D6";
        } else if (res.code === 86090) {
          status.textContent = "\u5DF2\u626B\u63CF\uFF0C\u8BF7\u5728\u624B\u673A\u4E0A\u786E\u8BA4";
        } else {
          status.textContent = "\u8BF7\u4F7F\u7528 B\u7AD9 App \u626B\u7801\u767B\u5F55";
        }
      }, 2500);
    });
    $2("bilibili-logout-btn").addEventListener("click", async () => {
      await electronAPI.bilibiliLogout();
      refreshAccountsUI();
    });
    $2("bilibili-sms-btn").addEventListener("click", async () => {
      const msg = $2("bilibili-login-msg");
      msg.style.color = "var(--text-muted)";
      msg.textContent = "\u6B63\u5728\u6253\u5F00 B\u7AD9 \u767B\u5F55\u7A97\u53E3\uFF0C\u8BF7\u5728\u7A97\u53E3\u5185\u5B8C\u6210\u624B\u673A\u53F7+\u9A8C\u8BC1\u7801\u767B\u5F55...";
      const ok = await electronAPI.bilibiliSmsLogin();
      if (ok) {
        msg.style.color = "#4caf50";
        msg.textContent = "B\u7AD9 \u767B\u5F55\u6210\u529F\uFF01";
      } else {
        msg.style.color = "#ff6b6b";
        msg.textContent = "\u5DF2\u53D6\u6D88\u767B\u5F55";
      }
      refreshAccountsUI();
    });
    let qqQrTimer = null;
    let qqQrsig = null;
    async function startQqQrLogin() {
      const wrap = $2("qq-qrcode-wrap");
      const img = $2("qq-qrcode-img");
      const status = $2("qq-qrcode-status");
      wrap.style.display = "block";
      img.src = "";
      status.textContent = "\u6B63\u5728\u751F\u6210\u4E8C\u7EF4\u7801\u2026";
      const qr = await electronAPI.qqQrcode();
      if (!qr) {
        status.textContent = "\u4E8C\u7EF4\u7801\u751F\u6210\u5931\u8D25";
        return;
      }
      qqQrsig = qr.qrsig;
      img.src = qr.img;
      status.textContent = "\u8BF7\u4F7F\u7528 QQ \u626B\u7801\u767B\u5F55";
      if (qqQrTimer) clearInterval(qqQrTimer);
      qqQrTimer = setInterval(async () => {
        const res = await electronAPI.qqPollQrcode(qqQrsig);
        if (res.code === 0 && res.cookie) {
          clearInterval(qqQrTimer);
          qqQrTimer = null;
          await electronAPI.qqLoginSave(res.cookie);
          status.textContent = "\u767B\u5F55\u6210\u529F";
          wrap.style.display = "none";
          refreshAccountsUI();
        } else if (res.code === 66) {
          status.textContent = "\u4E8C\u7EF4\u7801\u672A\u5931\u6548\uFF0C\u8BF7\u626B\u7801";
        } else if (res.code === 67) {
          status.textContent = "\u5DF2\u626B\u63CF\uFF0C\u8BF7\u5728\u624B\u673A\u4E0A\u786E\u8BA4";
        } else if (res.code === 54 || (res.msg || "").includes("\u8FC7\u671F")) {
          clearInterval(qqQrTimer);
          qqQrTimer = null;
          status.textContent = "\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F\uFF0C\u6B63\u5728\u81EA\u52A8\u5237\u65B0\u2026";
          setTimeout(startQqQrLogin, 800);
        }
      }, 2500);
    }
    $2("qq-login-btn").addEventListener("click", startQqQrLogin);
    $2("qq-logout-btn").addEventListener("click", async () => {
      if (qqQrTimer) {
        clearInterval(qqQrTimer);
        qqQrTimer = null;
      }
      await electronAPI.qqLogout();
      refreshAccountsUI();
    });
    $2("qq-sms-btn").addEventListener("click", async () => {
      const msg = $2("qq-sms-msg");
      msg.style.color = "var(--text-muted)";
      msg.textContent = "\u5DF2\u6253\u5F00 QQ \u97F3\u4E50\u9875\u9762\uFF0C\u8BF7\u5728\u9875\u9762\u53F3\u4E0A\u89D2\u70B9\u51FB\u300C\u767B\u5F55\u300D\uFF0C\u9009\u62E9\u624B\u673A\u53F7+\u9A8C\u8BC1\u7801\u65B9\u5F0F\u767B\u5F55\uFF0C\u767B\u5F55\u6210\u529F\u540E\u7A97\u53E3\u5C06\u81EA\u52A8\u5173\u95ED...";
      const ok = await electronAPI.qqSmsLogin();
      if (ok) {
        msg.style.color = "#10b981";
        msg.textContent = "QQ \u767B\u5F55\u6210\u529F\uFF01";
      } else {
        msg.style.color = "#ff6b6b";
        msg.textContent = "\u5DF2\u53D6\u6D88\u767B\u5F55";
      }
      refreshAccountsUI();
    });
    $2("kugou-login-btn").addEventListener("click", async () => {
      const btn = $2("kugou-login-btn");
      const msg = $2("kugou-login-msg");
      btn.disabled = true;
      msg.style.color = "var(--text-muted)";
      msg.textContent = "\u5DF2\u6253\u5F00\u9177\u72D7\u5B98\u65B9\u9875\u9762\uFF0C\u8BF7\u5728\u9875\u9762\u5185\u5B8C\u6210\u767B\u5F55\uFF0C\u6210\u529F\u540E\u7A97\u53E3\u5C06\u81EA\u52A8\u5173\u95ED...";
      try {
        const ok = await electronAPI.kugouLogin();
        msg.style.color = ok ? "#10b981" : "#ef4444";
        msg.textContent = ok ? "\u9177\u72D7\u97F3\u4E50\u767B\u5F55\u6210\u529F\uFF01" : "\u5DF2\u53D6\u6D88\u767B\u5F55";
      } catch (e) {
        msg.style.color = "#ef4444";
        msg.textContent = `\u767B\u5F55\u5931\u8D25\uFF1A${e.message || e}`;
      } finally {
        btn.disabled = false;
        refreshAccountsUI();
      }
    });
    $2("kugou-logout-btn").addEventListener("click", async () => {
      await electronAPI.kugouLogout();
      $2("kugou-login-msg").textContent = "\u652F\u6301\u5728\u5B98\u65B9\u9875\u9762\u4F7F\u7528\u626B\u7801\u3001\u77ED\u4FE1\u6216\u8D26\u53F7\u5BC6\u7801\u767B\u5F55\uFF0C\u5BC6\u7801\u4E0D\u4F1A\u7ECF\u8FC7 MSP Music\u3002";
      $2("kugou-login-msg").style.color = "var(--text-muted)";
      refreshAccountsUI();
    });
    const logViewer = $2("log-viewer");
    const logStatus = $2("log-status");
    const logAutoScroll = $2("log-autoscroll");
    const logFilterWarn = $2("log-filter-warn");
    const logFilterError = $2("log-filter-error");
    let logUnsubscribe = null;
    let logCount = 0;
    function appendLogEntry(entry) {
      const showWarn = logFilterWarn.checked;
      const showError = logFilterError.checked;
      if (entry.level === "warn" && !showWarn) return;
      if (entry.level === "error" && !showError) return;
      const line = document.createElement("div");
      line.className = "log-line log-" + entry.level;
      const time = document.createElement("span");
      time.className = "log-time";
      time.textContent = entry.time;
      const lvl = document.createElement("span");
      lvl.className = "log-level";
      lvl.textContent = entry.level === "error" ? "\u2717" : entry.level === "warn" ? "\u26A0" : "\u203A";
      const msg = document.createElement("span");
      msg.className = "log-msg";
      msg.textContent = entry.msg;
      line.appendChild(time);
      line.appendChild(lvl);
      line.appendChild(msg);
      logViewer.appendChild(line);
      logCount++;
      while (logViewer.children.length > 1500) logViewer.removeChild(logViewer.firstChild);
      logStatus.textContent = `${logCount} \u6761`;
      if (logAutoScroll.checked) {
        logViewer.scrollTop = logViewer.scrollHeight;
      }
    }
    async function initLogViewer() {
      if (logUnsubscribe) return;
      const existing = await window.electronAPI.logGetAll();
      if (Array.isArray(existing)) {
        existing.forEach(appendLogEntry);
      }
      logUnsubscribe = window.electronAPI.logSubscribe((entry) => {
        appendLogEntry(entry);
      });
    }
    $2("log-clear-btn").addEventListener("click", async () => {
      logViewer.innerHTML = "";
      logCount = 0;
      logStatus.textContent = "\u5DF2\u6E05\u7A7A";
      await window.electronAPI.logClear();
    });
    $2("log-copy-btn").addEventListener("click", () => {
      const lines = [];
      logViewer.querySelectorAll(".log-line").forEach((line) => {
        const time = line.querySelector(".log-time")?.textContent || "";
        const msg = line.querySelector(".log-msg")?.textContent || "";
        lines.push(`${time} ${msg}`);
      });
      const text = lines.join("\n");
      navigator.clipboard.writeText(text).then(() => {
        const btn = $2("log-copy-btn");
        const orig = btn.textContent;
        btn.textContent = "\u5DF2\u590D\u5236";
        setTimeout(() => {
          btn.textContent = orig;
        }, 1500);
      }).catch(() => {
      });
    });
    let _logRebuildTimer = null;
    function scheduleLogRebuild() {
      clearTimeout(_logRebuildTimer);
      _logRebuildTimer = setTimeout(async () => {
        logViewer.innerHTML = "";
        logCount = 0;
        const existing = await window.electronAPI.logGetAll();
        if (Array.isArray(existing)) existing.forEach(appendLogEntry);
      }, 200);
    }
    logFilterWarn.addEventListener("change", scheduleLogRebuild);
    logFilterError.addEventListener("change", scheduleLogRebuild);
    logViewer.addEventListener("wheel", () => {
      logAutoScroll.checked = false;
    }, { passive: true });
    logViewer.addEventListener("touchstart", () => {
      logAutoScroll.checked = false;
    }, { passive: true });
    window.addEventListener("beforeunload", () => {
      if (logUnsubscribe) logUnsubscribe();
    });
    document.querySelectorAll("#sub-about .about-link").forEach((btn) => {
      btn.addEventListener("click", () => {
        const url = btn.dataset.href;
        if (url && window.electronAPI && typeof window.electronAPI.openExternal === "function") {
          window.electronAPI.openExternal(url);
        }
      });
    });
    function ensureSlot(name, parent) {
      if (!parent) return;
      const el = document.createElement("div");
      el.dataset.mspSlot = name;
      el.style.cssText = "display:none";
      parent.appendChild(el);
      host.registerSlot(name, el);
    }
    ensureSlot("library-toolbar", $2("home-view"));
    ensureSlot("player-extra", $2("player-bar"));
    ensureSlot("settings-panel", $2("settings-view"));
    host.registerCommand("player.toggle", () => togglePlay());
    host.registerCommand("player.next", () => playNext());
    host.registerCommand("player.prev", () => playPrev());
    host.registerCommand("player.seek", (rel) => seekRelative(rel));
    host.registerCommand("library.scan", () => refreshLibrary());
    player.bind({
      play: () => {
        if (!isPlaying) togglePlay();
      },
      pause: () => {
        if (isPlaying) togglePlay();
      },
      toggle: () => togglePlay(),
      next: () => playNext(),
      prev: () => playPrev(),
      seek: (rel) => seekRelative(rel),
      getState: () => ({
        playing: !!isPlaying,
        track: currentOnlineMeta || (playlistData[currentIndex] ? {
          title: playlistData[currentIndex].name,
          path: playlistData[currentIndex].path
        } : null)
      })
    });
    assertDom();
    host.lock();
    updateModeBtn();
    updateVolume();
    renderPlaylist();
    updatePlayerBarVisibility();
    showHomeView();
    if (musicDirs.length > 0) {
      fmDir = musicDirs[0];
      renderDirsList();
      refreshLibrary();
    }
    window.addEventListener("beforeunload", () => {
      if (removeSongInfoListener) removeSongInfoListener();
    });
  })();
  (function() {
    "use strict";
    var api = window.electronAPI || {};
    var $2 = function(id) {
      return document.getElementById(id);
    };
    var root = $2("ws-root"), titleEl = $2("ws-title"), subEl = $2("ws-subtitle");
    var steps = { mode: $2("ws-step-mode"), login: $2("ws-step-login"), library: $2("ws-step-library") };
    var form = $2("ws-form"), errorEl = $2("ws-error");
    var addressEl = $2("ws-address"), accountEl = $2("ws-account"), passwordEl = $2("ws-password");
    var statusEl = $2("ws-status"), tracksEl = $2("ws-tracks"), audio = $2("ws-audio");
    var serverAddress = "";
    var ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    var ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 3l18 18"/><path d="M6.4 7.1A17.4 17.4 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6"/></svg>';
    function showStep(name) {
      Object.keys(steps).forEach(function(k) {
        if (steps[k]) steps[k].classList.toggle("is-active", k === name);
      });
    }
    function setHead(title, sub) {
      titleEl.textContent = title;
      subEl.textContent = sub;
    }
    function fail(msg) {
      root.classList.remove("has-error");
      void root.offsetWidth;
      root.classList.add("has-error");
      errorEl.textContent = msg || "\u8FDE\u63A5\u5931\u8D25";
      statusEl.textContent = msg || "\u8FDE\u63A5\u5931\u8D25";
      setTimeout(function() {
        root.classList.remove("has-error");
      }, 600);
    }
    function clearError() {
      errorEl.textContent = "";
      statusEl.textContent = "";
      root.classList.remove("has-error");
    }
    function syncFloat(input) {
      var field = input.closest(".ws-field");
      if (field) field.classList.toggle("has-value", input.value.length > 0);
    }
    [addressEl, accountEl, passwordEl].forEach(function(input) {
      input.addEventListener("input", function() {
        clearError();
        syncFloat(input);
      });
      syncFloat(input);
    });
    var peekEl = $2("ws-peek");
    peekEl.innerHTML = ICON_EYE;
    peekEl.addEventListener("click", function() {
      var show = passwordEl.type === "password";
      passwordEl.type = show ? "text" : "password";
      peekEl.innerHTML = show ? ICON_EYE_OFF : ICON_EYE;
      passwordEl.focus();
    });
    function maybeStartLegacyOnboarding() {
      try {
        if (window.MSP_START_ONBOARDING && store.getItem("msp-onboarded") !== "1") {
          window.MSP_START_ONBOARDING();
        }
      } catch (e) {
      }
    }
    function chooseLocal() {
      if (api.serverSetMode) api.serverSetMode("local");
      root.hidden = true;
      maybeStartLegacyOnboarding();
    }
    $2("ws-local").addEventListener("click", chooseLocal);
    $2("ws-server").addEventListener("click", function() {
      clearError();
      setHead("\u8FDE\u63A5\u670D\u52A1\u5668", "\u8F93\u5165\u4F60\u7684\u97F3\u4E50\u670D\u52A1\u5668\u5730\u5740\u4E0E\u8D26\u53F7\u3002");
      showStep("login");
      addressEl.focus();
    });
    $2("ws-back").addEventListener("click", function() {
      clearError();
      setHead("\u9009\u62E9\u4F7F\u7528\u65B9\u5F0F", "\u7B2C\u4E00\u6B21\u542F\u52A8\uFF0C\u51B3\u5B9A\u8FD9\u53F0\u8BBE\u5907\u600E\u4E48\u542C\u6B4C\u3002");
      showStep("mode");
    });
    $2("ws-enter-local").addEventListener("click", chooseLocal);
    $2("ws-logout").addEventListener("click", async function() {
      if (api.serverLogout) await api.serverLogout();
      audio.removeAttribute("src");
      tracksEl.textContent = "";
      setHead("\u9009\u62E9\u4F7F\u7528\u65B9\u5F0F", "\u7B2C\u4E00\u6B21\u542F\u52A8\uFF0C\u51B3\u5B9A\u8FD9\u53F0\u8BBE\u5907\u600E\u4E48\u542C\u6B4C\u3002");
      showStep("mode");
    });
    function renderTracks(tracks) {
      tracksEl.textContent = "";
      if (!tracks.length) {
        statusEl.textContent = "\u670D\u52A1\u5668\u66F2\u5E93\u4E3A\u7A7A\uFF0C\u8BF7\u5148\u5728\u670D\u52A1\u5668\u4E0A\u626B\u63CF\u97F3\u4E50\u76EE\u5F55\u3002";
        return;
      }
      statusEl.textContent = "\u5DF2\u8FDE\u63A5 \xB7 " + tracks.length + " \u9996\u6B4C\u66F2";
      tracks.forEach(function(t) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ws-track";
        var b = document.createElement("b");
        b.textContent = t.title || "\u672A\u547D\u540D";
        var s = document.createElement("span");
        s.textContent = [t.artist, t.album].filter(Boolean).join(" \xB7 ");
        btn.appendChild(b);
        btn.appendChild(s);
        btn.addEventListener("click", async function() {
          if (!api.serverRequest) return fail("\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u670D\u52A1\u5668\u8FDE\u63A5");
          var r = await api.serverRequest({ method: "POST", path: "/api/v1/stream/" + t.id + "/url" });
          if (r.status !== 200 || !r.data || !r.data.url) return fail(r.data && r.data.error && r.data.error.message || "\u65E0\u6CD5\u83B7\u53D6\u64AD\u653E\u5730\u5740");
          audio.src = serverAddress + r.data.url;
          audio.play().catch(function(e) {
            fail("\u64AD\u653E\u5931\u8D25\uFF1A" + e.message);
          });
        });
        tracksEl.appendChild(btn);
      });
    }
    async function loadLibrary() {
      setHead("\u670D\u52A1\u5668\u66F2\u5E93", "\u5728\u7EBF\u64AD\u653E\u4F60\u7684\u97F3\u4E50\u670D\u52A1\u5668\u91CC\u7684\u6B4C\u66F2\u3002");
      showStep("library");
      statusEl.textContent = "\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u5668\u66F2\u5E93\u2026";
      if (!api.serverRequest) return fail("\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u670D\u52A1\u5668\u8FDE\u63A5");
      var r = await api.serverRequest({ path: "/api/v1/library/tracks?limit=200" });
      if (r.status !== 200 || !r.data || !r.data.tracks) {
        return fail(r.data && r.data.error && r.data.error.message || "\u8BFB\u53D6\u66F2\u5E93\u5931\u8D25");
      }
      try {
        store.setItem("msp-onboarded", "1");
      } catch (e) {
      }
      renderTracks(r.data.tracks);
    }
    form.addEventListener("submit", async function(e) {
      e.preventDefault();
      clearError();
      var address = addressEl.value.trim(), account = accountEl.value.trim(), password = passwordEl.value;
      if (!address || !account || !password) return fail("\u8BF7\u586B\u5199\u5730\u5740\u3001\u8D26\u53F7\u4E0E\u5BC6\u7801");
      if (!api.serverLogin) return fail("\u5F53\u524D\u7248\u672C\u4E0D\u652F\u6301\u670D\u52A1\u5668\u8FDE\u63A5");
      var btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      var r = await api.serverLogin({ address, account, password, device: "desktop" });
      btn.disabled = false;
      if (!r.ok) return fail(r.error || "\u767B\u5F55\u5931\u8D25");
      serverAddress = r.profile.address;
      await loadLibrary();
    });
    async function init() {
      var profile = { mode: "local" };
      if (api.serverGetProfile) {
        try {
          profile = await api.serverGetProfile() || profile;
        } catch (e) {
        }
      }
      if (!profile.mode) {
        root.hidden = false;
        showStep("mode");
        return;
      }
      if (profile.mode === "local") {
        root.hidden = true;
        maybeStartLegacyOnboarding();
        return;
      }
      root.hidden = false;
      addressEl.value = profile.address || "";
      accountEl.value = profile.account || "";
      syncFloat(addressEl);
      syncFloat(accountEl);
      serverAddress = profile.address || "";
      var me = api.serverRequest ? await api.serverRequest({ path: "/api/v1/me" }) : { status: 0 };
      if (me.status === 200) await loadLibrary();
      else {
        setHead("\u8FDE\u63A5\u670D\u52A1\u5668", "\u4F1A\u8BDD\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u8F93\u5165\u8D26\u53F7\u5BC6\u7801\u3002");
        showStep("login");
      }
    }
    init();
  })();
})();
//# sourceMappingURL=renderer.js.map
