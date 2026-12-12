// 插件宿主边界：视图注册、插槽、命令表。插件 UI 只允许 Shadow DOM 或 sandbox iframe。

import { bus } from './bus.mjs';
import { store } from './store.mjs';
import { views } from './view-registry.mjs';

class Host {
  constructor() {
    this.slots = new Map();
    this.commands = new Map();
    this.plugins = new Map();
    this.locked = false;
  }

  registerView(id, def) {
    if (this.locked) throw new Error('[host] 宿主已启动，禁止再注册内置视图');
    return views.register(id, def);
  }

  registerSlot(name, element) {
    if (!element) throw new Error(`[host] 插槽 ${name} 的节点不存在`);
    if (!element.shadowRoot) element.attachShadow({ mode: 'open' });
    this.slots.set(name, element);
    return element.shadowRoot;
  }

  listSlots() { return [...this.slots.keys()]; }

  /** 插件 UI：必须是 sandbox iframe，或挂载到已注册的 Shadow DOM 插槽 */
  mountPluginUi(name, node) {
    const slot = this.slots.get(name);
    if (!slot || !slot.shadowRoot) throw new Error(`[host] 未注册的插槽: ${name}`);
    const isFrame = node instanceof HTMLIFrameElement;
    const isShadowHost = node && node.shadowRoot;
    if (!isFrame && !isShadowHost) {
      throw new Error('[host] 插件 UI 必须使用 sandbox iframe 或 Shadow DOM');
    }
    if (isFrame) node.setAttribute('sandbox', 'allow-scripts');
    slot.shadowRoot.appendChild(node);
    return node;
  }

  createSandboxFrame(html) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('srcdoc', String(html || ''));
    frame.style.cssText = 'width:100%;height:100%;border:0;background:transparent';
    return frame;
  }

  registerCommand(name, fn) {
    if (typeof fn !== 'function') throw new Error('[host] 命令必须是函数');
    this.commands.set(name, fn);
    return () => this.commands.delete(name);
  }

  execute(name, ...args) {
    const fn = this.commands.get(name);
    if (!fn) throw new Error(`[host] 未知命令: ${name}`);
    return fn(...args);
  }

  registerPlugin(meta) {
    if (!meta || !meta.id) throw new Error('[host] 插件缺少 id');
    this.plugins.set(meta.id, { ...meta, enabled: true });
    bus.emit('plugin:registered', { id: meta.id });
  }

  lock() { this.locked = true; }
}

export const host = new Host();

if (typeof window !== 'undefined') {
  window.MSPHost = Object.freeze({
    registerView: host.registerView.bind(host),
    registerSlot: host.registerSlot.bind(host),
    registerCommand: host.registerCommand.bind(host),
    execute: host.execute.bind(host),
    registerPlugin: host.registerPlugin.bind(host),
    createSandboxFrame: host.createSandboxFrame.bind(host),
    mountPluginUi: host.mountPluginUi.bind(host),
    listSlots: host.listSlots.bind(host),
    bus, store,
  });
}
