// 播放命令门面：宿主与插件只通过它控制播放，不直接触碰 audio 元素

import { bus, EVENTS } from './bus.mjs';

class Player {
  constructor() {
    this.impl = null;
  }

  bind(impl) {
    this.impl = impl;
    return this;
  }

  #invoke(name, ...args) {
    const fn = this.impl && this.impl[name];
    if (typeof fn !== 'function') return undefined;
    return fn(...args);
  }

  play() { return this.#invoke('play'); }
  pause() { return this.#invoke('pause'); }
  toggle() { return this.#invoke('toggle'); }
  next() { return this.#invoke('next'); }
  prev() { return this.#invoke('prev'); }
  seek(rel) { return this.#invoke('seek', rel); }
  getState() { return this.#invoke('getState') || { playing: false, track: null }; }

  emitTrack(track) { bus.emit(EVENTS.TRACK_CHANGE, track); }
  emitState(playing, extra = {}) {
    bus.emit(EVENTS.PLAY_STATE, { playing: !!playing, ...extra });
  }
}

export const player = new Player();

if (typeof window !== 'undefined') window.MSPPlayer = player;
