'use strict';

// 音源注册表：内置四个源 + 插件注册的源，统一 search / resolveStream / lyrics 契约。
// 内置实现留在 main.js；注册表只保存适配器函数，避免大搬家引发回归。

const builtin = new Map();
const external = new Map();
const listeners = new Set();

const KINDS = new Set(['music', 'video']);

function normalize(def) {
  if (!def || typeof def.id !== 'string' || !def.id) throw new Error('provider 缺少 id');
  if (typeof def.title !== 'string' || !def.title) throw new Error('provider 缺少 title');
  const kind = def.kind || 'music';
  if (!KINDS.has(kind)) throw new Error(`未知 provider 类型: ${kind}`);
  return {
    id: def.id,
    title: def.title,
    kind,
    pluginId: def.pluginId || null,
    search: typeof def.search === 'function' ? def.search : null,
    resolveStream: typeof def.resolveStream === 'function' ? def.resolveStream : null,
    lyrics: typeof def.lyrics === 'function' ? def.lyrics : null,
  };
}

function registerBuiltin(def) {
  const p = normalize(def);
  builtin.set(p.id, p);
  notify();
  return p;
}

function registerPlugin(def) {
  const p = normalize(def);
  if (builtin.has(p.id)) throw new Error(`provider id 与内置冲突: ${p.id}`);
  external.set(p.id, p);
  notify();
  return p;
}

function unregisterPlugin(pluginId) {
  let removed = 0;
  for (const [id, p] of external) {
    if (p.pluginId === pluginId) { external.delete(id); removed++; }
  }
  if (removed) notify();
  return removed;
}

function get(id) { return external.get(id) || builtin.get(id) || null; }

function list() {
  return [...builtin.values(), ...external.values()].map((p) => ({
    id: p.id, title: p.title, kind: p.kind,
    pluginId: p.pluginId,
    capabilities: ['search', 'resolveStream', 'lyrics'].filter((k) => p[k]),
  }));
}

function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { for (const fn of listeners) { try { fn(list()); } catch { /* 忽略 */ } } }

async function call(id, method, args) {
  const p = get(id);
  if (!p) throw new Error(`未注册的 provider: ${id}`);
  if (typeof p[method] !== 'function') throw new Error(`provider ${id} 不支持 ${method}`);
  return p[method](args || {});
}

module.exports = {
  registerBuiltin, registerPlugin, unregisterPlugin,
  get, list, call, onChange,
};
