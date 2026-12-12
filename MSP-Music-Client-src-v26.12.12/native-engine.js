/**
 * ─── native-engine.js ───
 * Rust 自研音频引擎（msp-audio-engine.exe）的 Node 适配层。
 * 对外接口与 mpv-engine.js 完全一致（EventEmitter 单例），main.js 可无缝切换。
 *
 * IPC：子进程 stdin 写 JSON-lines 请求，stdout 读 JSON-lines 响应/事件。
 * 二进制位于 bin/engine/msp-audio-engine.exe（打包后 resources/bin/engine）。
 */

const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');

class NativeEngine extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.ready = false;
    this.lastError = null;
    this.softvol = true;
    this.buf = '';
    this.props = {};
    this._pending = new Map();
    this._reqId = 0;
    this.currentFile = null;
    this.device = null;
    this.replaygain = 'no';
    this.rgPreamp = 0;
    this.rgClip = true;
    this.bufferProfile = 'balanced';
    this.lowPower = false;
    this._progress = { time: 0, duration: 0, paused: false };
    this._audioParams = null;
    this._outParams = null;
    this._codec = null;
    this._eofTimer = null;
  }

  findEngine() {
    const name = 'msp-audio-engine.exe';
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'engine', name) : null,
      path.join(__dirname, 'bin', 'engine', name),
    ].filter(Boolean);
    for (const p of candidates) {
      try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
    }
    return null;
  }

  available() { return !!this.findEngine(); }

  async start(opts = {}) {
    if (this.ready) return true;
    if (typeof opts.softvol === 'boolean') this.softvol = opts.softvol;
    this.lastError = null;
    const exe = this.findEngine();
    if (!exe) {
      this.lastError = '未找到 Rust 音频引擎（bin/engine/msp-audio-engine.exe）';
      return false;
    }
    this.proc = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (d) => this._onData(d));
    this.proc.stderr.on('data', (d) => {
      const s = String(d).trim();
      if (s) this.emit('log', s);
    });
    this.proc.on('error', (e) => {
      this.lastError = '引擎启动失败: ' + e.message;
      this.emit('log', this.lastError);
    });
    this.proc.on('exit', (code) => {
      const wasReady = this.ready;
      this.ready = false;
      this._pending.forEach(({ reject }) => reject && reject(new Error('引擎退出')));
      this._pending.clear();
      if (wasReady) this.emit('exit');
      if (code && code !== 0) this.emit('file-error', '音频引擎异常退出（code ' + code + '）');
    });
    try {
      // 等待引擎 IPC 就绪：ping 探测（最多 5 秒）
      let ok = false;
      for (let i = 0; i < 25; i++) {
        try {
          const r = await this._request('ping', {}, 400);
          // _request 返回 msg.data（{pong:true}），envelope 的 ok 在外层——两者都接受
          if (r && (r.ok || r.pong)) { ok = true; break; }
        } catch { /* 继续重试 */ }
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!ok) throw new Error('引擎 IPC 未就绪');
      // 初始参数
      if (this.device) await this._request('useDevice', { device: this.device });
      await this._request('setBufferProfile', { profile: this.bufferProfile });
      await this._request('setLowPower', { on: this.lowPower });
      await this._request('setReplayGain', { mode: this.replaygain, preamp: this.rgPreamp, clip: this.rgClip });
      this.ready = true;
      this.emit('ready');
      return true;
    } catch (e) {
      this.lastError = '引擎初始化失败: ' + e.message;
      await this.quit();
      return false;
    }
  }

  _onData(chunk) {
    this.buf += chunk.toString('utf8');
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (typeof msg.log === 'string') { this.emit('log', msg.log); continue; }
      if (msg.ev) {
        switch (msg.ev) {
          case 'progress':
            this._progress = { time: msg.time || 0, duration: msg.duration || 0, paused: !!msg.paused };
            this.props['playback-time'] = this._progress.time;
            this.props['duration'] = this._progress.duration;
            this.props['pause'] = this._progress.paused;
            this.emit('progress', { ...this._progress });
            break;
          case 'params':
            this._audioParams = msg.audioParams || null;
            this._outParams = msg.outParams || null;
            this._codec = msg.codec || null;
            this.props['audio-params'] = this._audioParams;
            this.props['audio-out-params'] = this._outParams;
            this.props['audio-codec'] = this._codec;
            this.emit('params', { audioParams: this._audioParams, outParams: this._outParams, codec: this._codec });
            break;
          case 'start-file':
            if (this._eofTimer) { clearTimeout(this._eofTimer); this._eofTimer = null; }
            this.emit('start-file');
            break;
          case 'loaded':
            this.emit('loaded', msg.path);
            break;
          case 'file-error':
            this.emit('file-error', msg.message || '解码失败');
            break;
          case 'end-of-stream':
            clearTimeout(this._eofTimer);
            this._eofTimer = setTimeout(() => { this._eofTimer = null; this.emit('ended'); }, 300);
            break;
          case 'engine-shutdown':
            this.ready = false;
            break;
          default:
            break;
        }
        continue;
      }
      if (msg.id && this._pending.has(msg.id)) {
        const p = this._pending.get(msg.id);
        this._pending.delete(msg.id);
        if (p.timer) clearTimeout(p.timer);
        if (msg.ok === false) p.reject ? p.reject(new Error(msg.error || '引擎错误')) : p.resolve({ error: msg.error });
        else p.resolve(msg.data);
      }
    }
  }

  /** 向引擎发请求，返回 Promise<data>；超时自动 reject */
  _request(cmd, args = {}, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable) {
        reject(new Error('引擎未运行'));
        return;
      }
      const id = ++this._reqId;
      const timer = timeoutMs > 0 ? setTimeout(() => {
        this._pending.delete(id);
        reject(new Error('引擎请求超时: ' + cmd));
      }, timeoutMs) : null;
      this._pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
      } catch (e) {
        this._pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(e);
      }
    });
  }

  async load(filePath, { exclusive = true, start, end } = {}) {
    const ok = await this.start();
    if (!ok || !this.ready) throw new Error(this.lastError || '引擎不可用');
    const args = { path: filePath, exclusive: !!exclusive };
    if (Number.isFinite(start)) args.start = start;
    if (Number.isFinite(end)) args.end = end;
    if (this.device) args.device = this.device;
    await this._request('load', args);
    this.currentFile = filePath;
    await this._request('setPaused', { paused: false });
  }

  /** M1 gapless 未实装：返回 false 让上层走整轨加载 */
  async append() { return false; }

  async useDevice(deviceId) {
    const d = deviceId && deviceId !== 'auto' ? deviceId : null;
    if (d === this.device) return;
    this.device = d;
    if (this.ready) await this._request('useDevice', { device: d || 'auto' });
  }

  async setReplayGain({ mode, preamp, clip } = {}) {
    if (typeof mode === 'string') this.replaygain = ['track', 'album', 'no'].includes(mode) ? mode : 'no';
    if (Number.isFinite(+preamp)) this.rgPreamp = Math.max(-15, Math.min(15, +preamp));
    if (typeof clip === 'boolean') this.rgClip = clip;
    if (!this.ready) return { needRestart: false };
    await this._request('setReplayGain', { mode: this.replaygain, preamp: this.rgPreamp, clip: this.rgClip });
    return { needRestart: true };
  }

  async setBufferProfile(profile) {
    if (!['low', 'balanced', 'stable'].includes(profile)) return { needRestart: false };
    if (this.bufferProfile === profile) return { needRestart: false };
    this.bufferProfile = profile;
    if (this.ready) await this._request('setBufferProfile', { profile });
    return { needRestart: true };
  }

  async setLowPower(on) {
    const v = !!on;
    if (this.lowPower === v) return { needRestart: false };
    this.lowPower = v;
    if (this.ready) await this._request('setLowPower', { on: v });
    return { needRestart: true };
  }

  listDevices() {
    const exe = this.findEngine();
    if (!exe) return [{ id: 'auto', name: '自动选择（系统默认设备）' }];
    try {
      const r = spawnSync(exe, ['--list-devices'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.trim().startsWith('['));
      const devs = line ? JSON.parse(line) : [];
      if (!devs.some((d) => d.id === 'auto')) devs.unshift({ id: 'auto', name: '自动选择（系统默认设备）' });
      return devs;
    } catch {
      return [{ id: 'auto', name: '自动选择（系统默认设备）' }];
    }
  }

  async setPaused(p) {
    if (!this.ready) return;
    await this._request('setPaused', { paused: !!p });
  }

  /** seek 使用文件绝对秒（与 mpv-engine 一致） */
  async seek(t) {
    if (!this.ready) return;
    await this._request('seek', { t: Number(t) || 0 });
  }

  async stop() {
    clearTimeout(this._eofTimer);
    this._eofTimer = null;
    this.currentFile = null;
    if (this.ready) await this._request('stop');
    this._progress = { time: 0, duration: 0, paused: false };
  }

  async setVolume(v) {
    if (!this.ready) return;
    await this._request('setVolume', { v: Math.max(0, Math.min(130, Number(v) || 0)) });
  }

  async setMuted(m) {
    if (!this.ready) return;
    await this._request('setMuted', { m: !!m });
  }

  /**
   * DSP：M1 只返回链摘要（与 mpv 的 af 字符串语义对齐），实际处理 M2 实装。
   * 全关时返回空串 = 纯直通。
   */
  async setDsp(cfg) {
    if (this.ready) {
      try { await this._request('setDsp', { cfg: cfg || {} }); } catch { /* 不影响 UI */ }
    }
    // 复刻 mpv-engine 的链描述（前端仅用于显示，不参与声音）
    const c = cfg || {};
    const parts = [];
    if (c.eqOn && Array.isArray(c.gains) && (c.gains.some((g) => Number(g) !== 0) || Number(c.preamp) !== 0)) {
      parts.push('EQ');
    }
    if ((c.srcRate && c.srcRate !== 'off') || (c.dither && c.dither !== 'off')) parts.push('SRC');
    if (c.crossfeedOn) parts.push('crossfeed');
    if (c.mono || c.swap || c.invL || c.invR || Number(c.pan) || Number(c.width) !== 100) parts.push('matrix');
    if (c.compOn) parts.push('comp');
    if (c.limOn) parts.push('limiter');
    if (Number(c.delayL) || Number(c.delayR)) parts.push('delay');
    if (c.irPath) parts.push('FIR');
    const af = parts.join(' → ');
    this.emit('log', 'DSP: ' + (af || '直通（无滤波）'));
    return af;
  }

  async quit() {
    clearTimeout(this._eofTimer);
    this._eofTimer = null;
    if (this.proc && this.proc.stdin && this.proc.stdin.writable) {
      try { await this._request('quit', {}, 1500); } catch { /* ignore */ }
    }
    if (this.proc) {
      try { this.proc.stdin.end(); } catch { /* ignore */ }
      try { this.proc.kill(); } catch { /* ignore */ }
      this.proc = null;
    }
    this.ready = false;
    this._pending.forEach(({ reject }) => reject && reject(new Error('引擎退出')));
    this._pending.clear();
  }

  status() {
    return {
      available: this.available(),
      ready: this.ready,
      softvol: this.softvol,
      error: this.lastError,
      props: this.props,
    };
  }
}

module.exports = new NativeEngine();
