// 视图注册表：以 Map 取代散落的对象字面量，统一 mount/activate/deactivate/unmount 生命周期

import { bus, EVENTS } from './bus.mjs';

export class ViewRegistry {
  constructor() {
    this.views = new Map();
    this.current = null;
  }

  register(id, def) {
    if (!id || typeof id !== 'string') throw new Error('[views] 缺少视图 id');
    if (this.views.has(id)) throw new Error(`[views] 视图重复注册: ${id}`);
    this.views.set(id, {
      id,
      el: def.el || null,
      nav: def.nav || null,
      mount: def.mount || null,
      activate: def.activate || null,
      deactivate: def.deactivate || null,
      unmount: def.unmount || null,
      mounted: false,
    });
    return () => this.views.delete(id);
  }

  show(id, opts = {}) {
    if (!this.views.has(id)) throw new Error(`[views] 未注册视图: ${id}`);
    const next = this.views.get(id);
    const previous = this.current ? this.views.get(this.current) : null;

    if (previous && previous !== next) {
      try { previous.deactivate?.(); } catch (e) { console.error(`[views] ${previous.id} deactivate 失败`, e); }
    }
    if (!next.mounted) {
      try { next.mount?.(); } catch (e) { console.error(`[views] ${id} mount 失败`, e); }
      next.mounted = true;
    }
    for (const view of this.views.values()) {
      if (view.el && view !== next) view.el.style.display = 'none';
    }
    if (next.el) next.el.style.display = opts.display || 'flex';
    this.current = id;
    try { next.activate?.(); } catch (e) { console.error(`[views] ${id} activate 失败`, e); }
    bus.emit(EVENTS.VIEW_CHANGE, { id, previous: previous?.id || null, nav: next.nav });
    return next;
  }

  unmount(id) {
    const view = this.views.get(id);
    if (!view || !view.mounted) return;
    try { view.unmount?.(); } catch (e) { console.error(`[views] ${id} unmount 失败`, e); }
    view.mounted = false;
    if (this.current === id) this.current = null;
  }

  list() { return [...this.views.keys()]; }
  get(id) { return this.views.get(id) || null; }
}

export const views = new ViewRegistry();
