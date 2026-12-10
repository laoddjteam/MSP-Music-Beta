// 事件总线：所有订阅独立 try/catch，一个插件的异常不能打断宿主事件流

export const EVENTS = Object.freeze({
  TRACK_CHANGE: 'track:change',
  PLAY_STATE: 'play:state',
  SCAN_PROGRESS: 'library:scan-progress',
  LYRIC_LINE: 'lyric:line',
  THEME_CHANGE: 'theme:change',
  VIEW_CHANGE: 'view:change',
});

class Bus {
  constructor() {
    this.listeners = new Map();
    this.history = [];
  }

  on(type, fn) {
    if (typeof fn !== 'function') return () => {};
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.off(type, fn);
  }

  once(type, fn) {
    const off = this.on(type, (payload) => { off(); fn(payload); });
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
      try { fn(payload); }
      catch (e) { console.error(`[bus] ${type} 订阅者异常:`, e); }
    }
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size || 0;
  }
}

export const bus = new Bus();

if (typeof window !== 'undefined') {
  window.MSPBus = bus;
  window.MSPEvents = EVENTS;
}
