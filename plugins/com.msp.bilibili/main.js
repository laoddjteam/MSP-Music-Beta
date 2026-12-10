'use strict';

// B 站视频源插件：运行在 utilityProcess 隔离进程中。
// 只能经 process.parentPort 调用宿主的 http.json 能力；拿不到 ipcRenderer、accounts.json 或 Cookie。

const port = process.parentPort;
let seq = 0;
const pending = new Map();

function capability(method, args) {
  return new Promise((resolve, reject) => {
    const callId = `cap:${++seq}`;
    const timer = setTimeout(() => {
      pending.delete(callId);
      reject(new Error('宿主能力调用超时'));
    }, 15000);
    pending.set(callId, { resolve, reject, timer });
    port.postMessage({ type: 'capability', callId, method, args });
  });
}

function httpJson(url) {
  return capability('http.json', { url });
}

function clean(str) {
  return String(str == null ? '' : str).replace(/<[^>]+>/g, '').trim();
}

function fixCover(url) {
  if (!url) return null;
  if (url.startsWith('//')) return 'https:' + url;
  return String(url).replace(/^http:/, 'https:');
}

function fmtDuration(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
}

async function search(args) {
  const keyword = String((args && args.keyword) || '').trim();
  const limit = Math.max(1, Math.min(Number((args && args.limit) || 15), 50));
  if (!keyword) return [];
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page_size=${limit}&page=1`;
  const data = await httpJson(url);
  const list = data && data.data && data.data.result;
  if (!Array.isArray(list)) return [];
  return list.slice(0, limit).map((v) => ({
    aid: v.aid || v.id,
    bvid: v.bvid,
    title: clean(v.title),
    author: v.author,
    cover: fixCover(v.pic),
    duration: v.duration,
    play: v.play,
  }));
}

async function popular(args) {
  const opts = args || {};
  const ps = Math.max(1, Math.min(Number(opts.ps || 20), 50));
  const pn = Math.max(1, Number(opts.pn || 1));
  const url = `https://api.bilibili.com/x/web-interface/popular?ps=${ps}&pn=${pn}`;
  const data = await httpJson(url);
  const list = data && data.data && data.data.list;
  if (!Array.isArray(list)) return [];
  return list.map((v) => ({
    aid: v.aid || v.id,
    bvid: v.bvid,
    title: clean(v.title),
    author: (v.owner && v.owner.name) || '',
    cover: fixCover(v.pic),
    duration: fmtDuration(v.duration),
    play: (v.stat && v.stat.view) || 0,
  }));
}

async function resolveStream(args) {
  const bvid = String((args && args.bvid) || '');
  if (!bvid) return null;
  const viewUrl = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`;
  const view = await httpJson(viewUrl);
  const info = view && view.data;
  const cid = info && info.cid;
  if (!cid) return null;
  const playUrl = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=0&fourk=0`;
  const play = await httpJson(playUrl);
  const durl = play && play.data && play.data.durl && play.data.durl[0];
  if (!durl || !durl.url) return null;
  return {
    url: fixCover(durl.url),
    cid,
    quality: play.data.quality,
    stat: info.stat || null,
  };
}

const METHODS = {
  'sources.search': search,
  'sources.resolveStream': resolveStream,
  'bilibili.popular': popular,
  'bilibili.search': search,
  'bilibili.videoUrl': resolveStream,
};

port.on('message', async (event) => {
  const msg = event && Object.prototype.hasOwnProperty.call(event, 'data') ? event.data : event;
  if (msg.type === 'capabilityResult') {
    const item = pending.get(msg.callId);
    if (!item) return;
    pending.delete(msg.callId);
    clearTimeout(item.timer);
    if (msg.ok) item.resolve(msg.value);
    else item.reject(new Error(msg.error || '宿主能力调用失败'));
    return;
  }
  if (msg.type !== 'invoke') return;
  const fn = METHODS[msg.method];
  try {
    if (!fn) throw new Error(`插件不支持方法: ${msg.method}`);
    const value = await fn(msg.args || {});
    port.postMessage({ type: 'result', callId: msg.callId, value });
  } catch (e) {
    port.postMessage({ type: 'error', callId: msg.callId, error: e.message || String(e) });
  }
});

port.postMessage({ type: 'ready', id: process.env.MSP_PLUGIN_ID || '' });
