/**
 * lan-server.js — 局域网互通服务（Electron 主进程内运行）
 *
 * 职责：
 * 1. HTTP 服务：向同 WiFi 设备（手机端/其他电脑）共享本机曲库
 *    - POST /api/pair        配对（6 位配对码 → token）
 *    - GET  /api/info        设备信息（免鉴权，用于发现校验）
 *    - GET  /api/tracks      曲库列表（需 token）
 *    - GET  /api/cover/:id   内嵌封面（需 token，经 hooks.readCover 按需读取）
 *    - GET  /api/lrc/:id     侧车歌词（需 token，经 hooks.readLrc）
 *    - GET  /api/stream/:id  音频流（需 token，支持 Range 拖动）
 *      鉴权方式：请求头 X-MSP-Token 或查询参数 ?t=
 * 2. UDP 发现：开启共享后周期性广播本机信息，同时监听其他设备的广播
 *    报文为 JSON：{ app:'mspmusic-lan', v:1, kind, name, port, count, id }
 *
 * 仅使用 Node 内置模块，不引入额外依赖。
 */

const http = require('http');
const dgram = require('dgram');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

// ───────────────────────── 常量 ─────────────────────────

/** HTTP 首选端口，被占用时顺延重试 */
const HTTP_PORT_BASE = 18753;
const HTTP_PORT_TRIES = 20;

/** UDP 发现端口（收发同端口） */
const DISCOVERY_PORT = 45337;
/** 广播间隔（ms） */
const BEACON_INTERVAL = 3000;
/** 对端离线判定（ms），超时未收到广播则从列表移除 */
const PEER_TTL = 10000;

/** 本实例唯一标识（用于忽略自己的广播） */
const INSTANCE_ID = crypto.randomBytes(8).toString('hex');

/** 常见音频扩展名 → MIME */
const MIME_BY_EXT = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wma': 'audio/x-ms-wma',
  '.ape': 'audio/x-ape',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
};

// ───────────────────────── 模块状态 ─────────────────────────

let httpServer = null;       // http.Server | null
let udpSocket = null;        // dgram.Socket | null
let beaconTimer = null;      // 广播定时器
let running = false;

let serverName = os.hostname() || 'MSPMusic 电脑';
let httpPort = 0;
let pin = '';                // 6 位配对码
let hooks = {};              // { readCover(filePath), readLrc(filePath) }
let pairedFile = '';         // 已配对设备持久化路径
let paired = [];             // [{ token, name, at }]
let library = [];            // 渲染端同步来的曲库（含 path）
let trackIndex = new Map();  // id → track

/** 发现的局域网对端：key=ip:port → { ip, port, name, count, kind, id, lastSeen } */
const peers = new Map();

// ───────────────────────── 工具函数 ─────────────────────────

/** 生成 6 位数字配对码 */
function genPin() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/** 曲目 id：路径摘要，曲库反复同步时保持稳定 */
function trackIdOf(p) {
  return crypto.createHash('md5').update(String(p)).digest('hex').slice(0, 16);
}

/** 本机局域网 IPv4 列表 */
function lanIPs() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) out.push(it.address);
    }
  }
  return out;
}

/** 优选私网地址（192.168/10./172.16-31），供状态展示置顶 */
function preferredIP(ips) {
  return ips.find((ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) || ips[0] || '';
}

function loadPaired() {
  paired = [];
  if (!pairedFile) return;
  try {
    const data = JSON.parse(fs.readFileSync(pairedFile, 'utf-8'));
    if (Array.isArray(data)) {
      paired = data.filter((d) => d && typeof d.token === 'string');
    }
  } catch (e) { /* 文件不存在或损坏：视为无配对设备 */ }
}

function savePaired() {
  if (!pairedFile) return;
  try {
    fs.writeFileSync(pairedFile, JSON.stringify(paired, null, 2), 'utf-8');
  } catch (e) {
    console.warn('[LAN] 配对表写入失败:', e.message);
  }
}

function isValidToken(token) {
  return !!token && paired.some((d) => d.token === token);
}

// ───────────────────────── UDP 发现 ─────────────────────────

function beaconPayload() {
  return JSON.stringify({
    app: 'mspmusic-lan',
    v: 1,
    id: INSTANCE_ID,
    kind: 'desktop',
    name: serverName,
    port: httpPort,
    count: library.length,
  });
}

function sendBeacon() {
  if (!udpSocket || !running) return;
  const msg = Buffer.from(beaconPayload());
  // 广播到 255.255.255.255 及各自网段广播地址，提升复杂网络下的可达性
  const targets = new Set(['255.255.255.255']);
  for (const ip of lanIPs()) {
    const parts = ip.split('.').map(Number);
    if (parts.length === 4) targets.add(parts.slice(0, 3).join('.') + '.255');
  }
  for (const addr of targets) {
    try { udpSocket.send(msg, 0, msg.length, DISCOVERY_PORT, addr); } catch (e) { /* 忽略单点失败 */ }
  }
}

function startDiscovery() {
  try {
    udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udpSocket.on('error', (e) => console.warn('[LAN] UDP 错误:', e.message));
    udpSocket.on('message', (msg, rinfo) => {
      let data;
      try { data = JSON.parse(msg.toString()); } catch (e) { return; }
      if (!data || data.app !== 'mspmusic-lan') return;
      if (data.id === INSTANCE_ID) return;                 // 忽略自己
      if (!data.port || !data.name) return;
      const key = rinfo.address + ':' + data.port;
      peers.set(key, {
        ip: rinfo.address,
        port: data.port,
        name: String(data.name).slice(0, 60),
        count: data.count | 0,
        kind: data.kind === 'mobile' ? 'mobile' : 'desktop',
        lastSeen: Date.now(),
      });
    });
    udpSocket.bind(DISCOVERY_PORT, () => {
      try { udpSocket.setBroadcast(true); } catch (e) { /* 部分平台不支持 */ }
      sendBeacon();
      beaconTimer = setInterval(() => {
        sendBeacon();
        // 清理超时对端
        const now = Date.now();
        for (const [k, p] of peers) {
          if (now - p.lastSeen > PEER_TTL) peers.delete(k);
        }
      }, BEACON_INTERVAL);
      if (beaconTimer.unref) beaconTimer.unref();
    });
  } catch (e) {
    console.warn('[LAN] UDP 发现启动失败:', e.message);
    udpSocket = null;
  }
}

function stopDiscovery() {
  if (beaconTimer) { clearInterval(beaconTimer); beaconTimer = null; }
  if (udpSocket) {
    try { udpSocket.close(); } catch (e) { /* 已关闭 */ }
    udpSocket = null;
  }
  peers.clear();
}

// ───────────────────────── HTTP 服务 ─────────────────────────

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

/** 从请求中取 token：优先 X-MSP-Token 头，其次 ?t= 查询参数 */
function tokenOf(req, urlObj) {
  return req.headers['x-msp-token'] || urlObj.searchParams.get('t') || '';
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}

/** 音频流响应，支持 Range 拖动 */
function serveStream(req, res, track) {
  const filePath = track.path;
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) {
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
    res.end('not found');
    return;
  }
  const total = stat.size;
  const mime = MIME_BY_EXT[(track.ext || '').toLowerCase()] || 'application/octet-stream';
  const baseHeaders = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
  };
  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m && (m[1] !== '' || m[2] !== '')) {
    let start = m[1] === '' ? Math.max(0, total - parseInt(m[2], 10)) : parseInt(m[1], 10);
    let end = m[2] === '' ? total - 1 : Math.min(total - 1, parseInt(m[2], 10));
    if (m[1] === '') { end = total - 1; }                      // 后缀范围 bytes=-N
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': 'bytes */' + total });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': end - start + 1,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...baseHeaders, 'Content-Length': total });
    fs.createReadStream(filePath).pipe(res);
  }
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-MSP-Token',
    });
    res.end();
    return;
  }

  // 配对：校验 pin，签发 token
  if (pathname === '/api/pair' && req.method === 'POST') {
    const body = await readBody(req);
    let data = {};
    try { data = JSON.parse(body.toString() || '{}'); } catch (e) { /* 保持空对象 */ }
    if (String(data.pin || '') !== pin) {
      sendJson(res, 403, { error: 'pin mismatch' });
      return;
    }
    const token = crypto.randomBytes(24).toString('hex');
    paired.push({ token, name: String(data.device || '未知设备').slice(0, 60), at: Date.now() });
    savePaired();
    sendJson(res, 200, { token });
    return;
  }

  // 设备信息（免鉴权）
  if (pathname === '/api/info') {
    sendJson(res, 200, { name: serverName, kind: 'desktop', count: library.length, v: 1 });
    return;
  }

  // 以下接口均需 token
  if (!isValidToken(tokenOf(req, urlObj))) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }

  if (pathname === '/api/tracks') {
    sendJson(res, 200, {
      tracks: library.map((t) => ({
        id: trackIdOf(t.path),
        title: t.title || '',
        artist: t.artist || '',
        album: t.album || '',
        duration: t.duration || 0,
      })),
    });
    return;
  }

  const mStream = /^\/api\/stream\/([0-9a-f]{16})$/.exec(pathname);
  if (mStream) {
    const track = trackIndex.get(mStream[1]);
    if (!track) { sendJson(res, 404, { error: 'not found' }); return; }
    serveStream(req, res, track);
    return;
  }

  const mCover = /^\/api\/cover\/([0-9a-f]{16})$/.exec(pathname);
  if (mCover) {
    const track = trackIndex.get(mCover[1]);
    if (!track || !hooks.readCover) { sendJson(res, 404, { error: 'not found' }); return; }
    try {
      const cover = await hooks.readCover(track.path);
      if (!cover || !cover.dataBase64) { sendJson(res, 404, { error: 'no cover' }); return; }
      const buf = Buffer.from(cover.dataBase64, 'base64');
      res.writeHead(200, {
        'Content-Type': cover.format || 'image/jpeg',
        'Content-Length': buf.length,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(buf);
    } catch (e) {
      sendJson(res, 500, { error: e.message });
    }
    return;
  }

  const mLrc = /^\/api\/lrc\/([0-9a-f]{16})$/.exec(pathname);
  if (mLrc) {
    const track = trackIndex.get(mLrc[1]);
    if (!track || !hooks.readLrc) { sendJson(res, 404, { error: 'not found' }); return; }
    try {
      const lrc = await hooks.readLrc(track.path);
      if (!lrc) { sendJson(res, 404, { error: 'no lrc' }); return; }
      sendJson(res, 200, { lrc });
    } catch (e) {
      sendJson(res, 500, { error: e.message });
    }
    return;
  }

  sendJson(res, 404, { error: 'not found' });
}

// ───────────────────────── 对外 API ─────────────────────────

/**
 * 启动局域网服务
 * @param {{name?:string, pin?:string, pairedFile?:string, hooks?:object}} opts
 * @returns {Promise<{pin:string, port:number, ips:string[], preferredIP:string}>}
 */
async function start(opts = {}) {
  if (running) return statusPayload();
  if (opts.pairedFile) pairedFile = opts.pairedFile;
  hooks = opts.hooks || {};
  if (opts.name) serverName = String(opts.name).slice(0, 40);
  pin = opts.pin || genPin();
  loadPaired();

  httpServer = http.createServer((req, res) => {
    handleRequest(req, res).catch((e) => {
      try { sendJson(res, 500, { error: e.message }); } catch (e2) { /* 响应可能已发出 */ }
    });
  });

  // 端口占用时顺延重试
  httpPort = await new Promise((resolve, reject) => {
    let port = HTTP_PORT_BASE;
    const tryListen = () => {
      httpServer.once('error', onErr);
      httpServer.listen(port, '0.0.0.0', () => {
        httpServer.removeListener('error', onErr);
        resolve(port);
      });
    };
    const onErr = (e) => {
      if (e.code === 'EADDRINUSE' && port < HTTP_PORT_BASE + HTTP_PORT_TRIES) {
        port += 1;
        tryListen();
      } else {
        reject(e);
      }
    };
    tryListen();
  });

  running = true;
  startDiscovery();
  console.log(`[LAN] 共享服务已启动：端口 ${httpPort}，设备名「${serverName}」`);
  return statusPayload();
}

function stop() {
  if (!running) return;
  stopDiscovery();
  if (httpServer) {
    try { httpServer.close(); } catch (e) { /* 已关闭 */ }
    httpServer = null;
  }
  running = false;
  httpPort = 0;
  console.log('[LAN] 共享服务已停止');
}

function isRunning() {
  return running;
}

function setName(name) {
  serverName = String(name || '').slice(0, 40) || serverName;
  sendBeacon(); // 立即重新广播，让对端尽快看到新名称
}

/** 重新生成配对码（不影响已配对设备），返回新配对码 */
function regenPin() {
  pin = genPin();
  return pin;
}

/** 解除配对（id 为 token 前 8 位），返回是否移除成功 */
function unpair(id) {
  const before = paired.length;
  paired = paired.filter((d) => !d.token.startsWith(String(id)));
  if (paired.length !== before) {
    savePaired();
    return true;
  }
  return false;
}

/** 附近在线对端列表 */
function getPeers() {
  return [...peers.values()].map((p) => ({
    ip: p.ip,
    port: p.port,
    name: p.name,
    count: p.count,
    kind: p.kind,
  }));
}

/**
 * 状态快照（供设置页展示）
 * @param {{name?:string}} [cfg] 持久化配置（名称在未运行时取自配置）
 */
function getStatus(cfg = {}) {
  if (!running) {
    return {
      running: false,
      name: cfg.name || serverName,
      port: 0,
      ips: [],
      preferredIP: '',
      count: library.length,
      pin: '',
      clients: [],
    };
  }
  return statusPayload(cfg);
}

function statusPayload(cfg = {}) {
  const ips = lanIPs();
  return {
    running: true,
    name: serverName || cfg.name || '',
    port: httpPort,
    ips,
    preferredIP: preferredIP(ips),
    count: library.length,
    pin,
    // 已配对设备：id 取 token 前 8 位（与 unpair 对应）
    clients: paired.map((d) => ({ id: d.token.slice(0, 8), name: d.name })),
  };
}

/** 渲染端全量同步曲库 */
function setLibrary(tracks) {
  library = Array.isArray(tracks) ? tracks.filter((t) => t && t.path) : [];
  trackIndex = new Map(library.map((t) => [trackIdOf(t.path), t]));
  sendBeacon(); // 曲目数变化，广播刷新对端展示
}

module.exports = {
  start,
  stop,
  isRunning,
  setName,
  regenPin,
  unpair,
  getPeers,
  getStatus,
  setLibrary,
};
