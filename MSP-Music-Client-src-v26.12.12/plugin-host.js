'use strict';

// 最小插件宿主（PoC）：扫描 plugins/ → 校验 manifest → 隔离进程加载 → plugin:call 调用。
// 契约见 docs/Plugin-System-and-Renderer-Refactor.md §4。
// 红线：插件拿不到 ipcRenderer / accounts.json / 裸 spawn；http.json 只走白名单 https 域名且不返回 cookie。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const electron = require('electron');
const { ipcMain, utilityProcess, dialog } = electron || {};

const API_VERSION = 1;
const ACTIVATE_TIMEOUT = 5000;
const MAX_CRASHES = 3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
let axios = null;
try { axios = require('axios'); } catch { /* 使用内置 fetch */ }

function perms(p) { return (p.manifest && p.manifest.permissions) || p.permissions || []; }
const METHOD_PERMISSIONS = {
  'http.json': (p) => perms(p).some((x) => x.startsWith('http:proxy:')),
  'lyrics.resolve': (p) => perms(p).includes('lyrics:provide'),
  'sources.search': (p) => perms(p).includes('sources:provide'),
  'sources.resolveStream': (p) => perms(p).includes('sources:provide'),
  'bilibili.popular': (p) => perms(p).includes('sources:provide'),
  'bilibili.videoUrl': (p) => perms(p).includes('sources:provide'),
};

function validateManifest(raw, dir) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, errors: ['manifest 不是对象'] };
  const idOk = typeof raw.id === 'string' && raw.id.length >= 3 && raw.id
    .split('.').length >= 2 && raw.id.split('.').every((s) => /^[a-z0-9][a-z0-9-]*$/.test(s));
  if (!idOk) errors.push('id 必须是反向域名');
  if (typeof raw.name !== 'string' || !raw.name) errors.push('name 必填');
  if (typeof raw.version !== 'string' || !/^\d+\.\d+\.\d+/.test(raw.version)) errors.push('version 必须是 semver');
  if (raw.apiVersion !== API_VERSION) errors.push(`apiVersion 必须为 ${API_VERSION}`);
  if (!['declarative', 'isolated', 'ui'].includes(raw.runtime)) errors.push('runtime 非法');
  if (!Array.isArray(raw.permissions)) errors.push('permissions 必须是数组');

  if (raw.runtime === 'isolated') {
    if (typeof raw.main !== 'string' || !raw.main) errors.push('isolated 插件必须声明 main');
    else {
      const resolved = path.resolve(dir, raw.main);
      if (!resolved.startsWith(path.resolve(dir) + path.sep)) errors.push('main 必须位于插件目录内');
      else if (!fs.existsSync(resolved)) errors.push(`main 文件不存在: ${raw.main}`);
    }
  }
  if (raw.runtime === 'ui' && (!raw.ui || typeof raw.ui !== 'string')) errors.push('ui 插件必须声明 ui');

  const allowed = new Set([
    'lyrics:provide', 'meta:provide', 'sources:provide', 'player:observe',
    'player:control', 'library:read', 'library:write', 'fs:userData', 'fs:music',
    'ui:view', 'ui:slot', 'ui:settings', 'net:server', 'net:proxy',
  ]);
  for (const perm of raw.permissions || []) {
    if (typeof perm !== 'string') { errors.push('权限必须是字符串'); continue; }
    if (!allowed.has(perm) && !perm.startsWith('http:proxy:')) errors.push(`未知权限: ${perm}`);
    if (perm.startsWith('http:proxy:')) {
      const host = perm.slice('http:proxy:'.length);
      if (!/^[a-z0-9.-]+$/i.test(host)) errors.push(`非法的域名权限: ${perm}`);
    }
  }
  return { ok: errors.length === 0, errors, manifest: raw };
}

function allowedHosts(plugin) {
  return (plugin.manifest.permissions || [])
    .filter((x) => x.startsWith('http:proxy:'))
    .map((x) => x.slice('http:proxy:'.length).toLowerCase());
}

async function httpJson(plugin, args) {
  const url = new URL(String((args && args.url) || ''));
  if (url.protocol !== 'https:') throw new Error('仅允许 https 请求');
  const host = url.hostname.toLowerCase();
  if (!allowedHosts(plugin).includes(host)) throw new Error(`域名未授权: ${host}`);
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Accept: 'application/json, text/plain, */*' };
  if (axios) {
    const resp = await axios.get(url.toString(), { headers, timeout: 12000, validateStatus: () => true });
    if (resp.status !== 200) throw new Error(`上游 HTTP ${resp.status}`);
    if (typeof resp.data === 'object') return resp.data;
    try { return JSON.parse(resp.data); }
    catch { throw new Error('上游返回的不是 JSON'); }
  }
  const resp = await fetch(url.toString(), { method: 'GET', headers, signal: AbortSignal.timeout(12000) });
  if (!resp.ok) throw new Error(`上游 HTTP ${resp.status}`);
  const text = await resp.text();
  try { return JSON.parse(text); }
  catch { throw new Error('上游返回的不是 JSON'); }
}

class PluginHost {
  constructor() {
    this.plugins = new Map();
    this.loaded = false;
    this.registryPath = '';
    this.startedAt = 0;
  }

  init({ pluginsDir, userDataDir }) {
    if (this.loaded) return;
    this.loaded = true;
    this.pluginsDir = pluginsDir;
    this.startedAt = Date.now();
    this.registryPath = path.join(userDataDir, 'plugins-state.json');
    try {
      const saved = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
      this.saved = saved || {};
    } catch { this.saved = {}; }
    this.scan();
    if (ipcMain && !ipcMain.listenerCount('plugin:call')) this.registerIpc();
  }

  scan() {
    this.plugins.clear();
    if (!fs.existsSync(this.pluginsDir)) return [];
    for (const name of fs.readdirSync(this.pluginsDir)) {
      const dir = path.join(this.pluginsDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const manifestPath = path.join(dir, 'plugin.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const result = validateManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), dir);
        if (!result.ok) {
          console.warn(`[plugin-host] ${name} manifest 校验失败:`, result.errors.join('; '));
          continue;
        }
        const state = this.saved[name] || {};
        this.plugins.set(result.manifest.id, {
          id: result.manifest.id,
          manifest: result.manifest,
          dir,
          status: state.disabled ? 'disabled' : 'registered',
          crashes: state.crashes || 0,
          child: null,
          pending: new Map(),
          callSeq: 0,
        });
      } catch (e) {
        console.warn(`[plugin-host] 读取 ${name} 失败:`, e.message);
      }
    }
    return [...this.plugins.keys()];
  }

  list() {
    return [...this.plugins.values()].map((p) => ({
      id: p.id, name: p.manifest.name, version: p.manifest.version,
      runtime: p.manifest.runtime, status: p.status, crashes: p.crashes,
      permissions: p.manifest.permissions,
    }));
  }

  get(id) { return this.plugins.get(id) || null; }

  persist() {
    const out = {};
    for (const [id, p] of this.plugins) out[id] = { disabled: p.status === 'disabled', crashes: p.crashes };
    try {
      fs.mkdirSync(path.dirname(this.registryPath), { recursive: true });
      fs.writeFileSync(this.registryPath, JSON.stringify(out, null, 2));
    } catch (e) { console.warn('[plugin-host] 状态写入失败:', e.message); }
  }

  setEnabled(id, enabled) {
    const p = this.plugins.get(id);
    if (!p) throw new Error(`未知插件: ${id}`);
    if (!enabled) {
      this.stop(p);
      p.status = 'disabled';
    } else {
      p.status = 'registered';
      p.crashes = 0;
    }
    this.persist();
    return this.list();
  }

  /** 首次启用或权限升级时弹窗确认，结果写入 granted 数组 */
  async confirmPermissions(id, { browserWindow = null } = {}) {
    const p = this.plugins.get(id);
    if (!p) throw new Error(`未知插件: ${id}`);
    const requested = p.manifest.permissions || [];
    const state = this.saved[id] || {};
    const granted = state.granted || [];
    const pending = requested.filter((x) => !granted.includes(x));
    if (!pending.length) return { ok: true, granted };

    const labels = {
      'lyrics:provide': '提供歌词',
      'meta:provide': '补全元数据',
      'sources:provide': '注册音源',
      'player:observe': '读取播放状态',
      'player:control': '控制播放',
      'library:read': '读取曲库索引',
      'library:write': '写入收藏/历史',
      'fs:userData': '插件私有目录读写',
      'fs:music': '读取本地音乐文件',
      'ui:view': '注册页面',
      'ui:slot': '挂载界面插槽',
    };
    const text = pending.map((x) => {
      if (x.startsWith('http:proxy:')) return `✓ 访问 ${x.slice('http:proxy:'.length)}`;
      return `✓ ${labels[x] || x}`;
    }).join('\n');
    const detail = `${p.manifest.name} v${p.manifest.version}\n\n将获得以下权限：\n${text}\n\n你可以在设置页随时撤销。`;
    let answer = 1; // 无窗口时默认拒绝（fail-closed）
    if (browserWindow && dialog) {
      const res = await dialog.showMessageBox(browserWindow, {
        type: 'question',
        buttons: ['取消', '启用'],
        defaultId: 0, cancelId: 0,
        title: `启用插件 ${p.manifest.name}`,
        message: '确认插件权限',
        detail,
      });
      answer = res.response;
    }
    if (answer !== 1) return { ok: false, granted };
    const nextGranted = [...granted, ...pending];
    this.saved[id] = { ...state, granted: nextGranted };
    this.persist();
    return { ok: true, granted: nextGranted };
  }

  async installMspx(file, options = {}) {
    const pkg = require('./plugin-package');
    // 未签名包需用户显式确认，开发调试才常用
    if (!options.allowUnsigned && options.confirmUnsigned !== false) {
      const buf = fs.readFileSync(file);
      const entries = pkg.readZipEntries(buf);
      if (!entries.has('signature.txt') && dialog) {
        const r = await dialog.showMessageBox({
          type: 'warning',
          buttons: ['取消', '仍然安装'], defaultId: 0, cancelId: 0,
          title: '未签名插件',
          message: '这个插件没有签名，无法验证来源。',
          detail: '继续安装意味着你信任该插件的来源。插件运行在隔离进程中，不能读取账号 Cookie。',
        });
        if (r.response !== 1) throw new Error('用户取消安装未签名插件');
        options = { ...options, allowUnsigned: true };
      }
    }
    const result = pkg.installMspx(file, this.pluginsDir, options);
    this.saved = {};
    try { this.saved = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) || {}; } catch { /* ignore */ }
    this.scan();
    return result;
  }

  stop(p) {
    if (p.child && !p.child.killed) {
      try { p.child.kill(); } catch { /* ignore */ }
    }
    p.child = null;
    for (const item of p.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('插件进程已停止'));
    }
    p.pending.clear();
  }

  async activate(id) {
    const p = this.plugins.get(id);
    if (!p) throw new Error(`未知插件: ${id}`);
    if (p.status === 'disabled') throw new Error(`插件已禁用: ${id}`);
    if (p.child) return p;
    if (p.manifest.runtime === 'declarative') {
      p.status = 'active';
      return p;
    }
    if (!utilityProcess || typeof utilityProcess.fork !== 'function') {
      throw new Error('当前环境不支持隔离插件进程');
    }
    const entry = path.join(p.dir, p.manifest.main);
    const child = utilityProcess.fork(entry, [], {
      env: { ...process.env, MSP_PLUGIN_ID: p.id, MSP_PLUGIN_DIR: p.dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    p.child = child;
    p.status = 'activating';

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`插件 ${id} 激活超时（${ACTIVATE_TIMEOUT}ms）`));
      }, ACTIVATE_TIMEOUT);
      const onMessage = (msg) => {
        if (msg && msg.type === 'ready') { cleanup(); resolve(); }
        else if (msg) this.onPluginMessage(p, msg);
      };
      const onExit = (code) => {
        cleanup();
        reject(new Error(`插件 ${id} 启动即退出（code=${code}）`));
      };
      const cleanup = () => {
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('exit', onExit);
      };
      child.on('message', onMessage);
      child.once('exit', onExit);
    }).catch((e) => {
      this.stop(p);
      p.status = 'error';
      p.crashes += 1;
      if (p.crashes >= MAX_CRASHES) { p.status = 'disabled'; this.persist(); }
      throw e;
    });

    child.on('message', (msg) => this.onPluginMessage(p, msg));
    child.once('exit', (code) => {
      const crashed = p.status === 'active' && code !== 0;
      this.stop(p);
      if (p.status !== 'disabled') {
        p.status = crashed ? 'error' : 'registered';
        if (crashed) {
          p.crashes += 1;
          console.warn(`[plugin-host] ${p.id} 崩溃 ${p.crashes}/${MAX_CRASHES}`);
          if (p.crashes >= MAX_CRASHES) p.status = 'disabled';
          this.persist();
        }
      }
    });
    p.status = 'active';
    return p;
  }

  onPluginMessage(p, msg) {
    if (msg.type === 'capability') {
      this.handleCapability(p, msg).then((value) => {
        p.child?.postMessage({ type: 'capabilityResult', callId: msg.callId, ok: true, value });
      }).catch((e) => {
        p.child?.postMessage({ type: 'capabilityResult', callId: msg.callId, ok: false, error: e.message });
      });
      return;
    }
    if (msg.type === 'result' || msg.type === 'error') {
      const item = p.pending.get(msg.callId);
      if (!item) return;
      p.pending.delete(msg.callId);
      clearTimeout(item.timer);
      if (msg.type === 'error') item.reject(new Error(msg.error || '插件调用失败'));
      else item.resolve(msg.value);
    }
  }

  async handleCapability(p, msg) {
    const fn = METHOD_PERMISSIONS[msg.method];
    if (!fn || !fn(p)) throw new Error(`插件 ${p.id} 缺少权限: ${msg.method}`);
    if (msg.method === 'http.json') return httpJson(p, msg.args);
    throw new Error(`未知能力: ${msg.method}`);
  }

  async call(id, method, args) {
    const p = await this.activate(id);
    if (!METHOD_PERMISSIONS[method]) throw new Error(`未知方法 ${method}`);
    const check = METHOD_PERMISSIONS[method];
    if (!check(p)) throw new Error(`插件 ${p.id} 缺少权限 ${method}`);

    if (p.manifest.runtime === 'declarative') {
      throw new Error(`声明式插件不支持调用 ${method}`);
    }
    const callId = `${p.id}:${Date.now()}:${++p.callSeq}:${crypto.randomBytes(3).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        p.pending.delete(callId);
        reject(new Error(`插件 ${p.id} 调用 ${method} 超时`));
      }, 15000);
      p.pending.set(callId, { resolve, reject, timer });
      p.child.postMessage({ type: 'invoke', callId, method, args: args || {} });
    });
  }

  registerIpc() {
    ipcMain.handle('plugin:list', () => this.list());
    ipcMain.handle('plugin:confirm-permissions', (_e, id) => this.confirmPermissions(id));
    ipcMain.handle('plugin:install', (_e, file) => this.installMspx(file));
    ipcMain.handle('plugin:set-enabled', (_e, id, enabled) => this.setEnabled(id, !!enabled));
    ipcMain.handle('plugin:call', async (_e, id, method, args) => {
      try {
        const value = await this.call(id, method, args);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    });
  }
}

const host = new PluginHost();

module.exports = { host, PluginHost, validateManifest, API_VERSION, METHOD_PERMISSIONS };
