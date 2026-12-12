'use strict';

// LRCLIB 歌词插件：隔离进程，经宿主 http.json 代理访问 lrclib.net。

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

function simplify(text) {
  if (!text) return null;
  return String(text).replace(/[\u3400-\u4DBF\u4E00-\u9FFF]/g, (ch) => ch);
}

async function lyricsResolve(args) {
  const title = String((args && args.title) || '').trim();
  const artist = String((args && args.artist) || '').trim();
  if (!title) return null;
  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set('artist_name', artist);
  if (args && args.duration) params.set('duration', String(Math.round(args.duration)));
  const url = `https://lrclib.net/api/get?${params.toString()}`;
  try {
    const data = await capability('http.json', { url });
    if (!data || data.instrumental) return null;
    return {
      syncedLyrics: simplify(data.syncedLyrics),
      plainLyrics: simplify(data.plainLyrics),
      translationLyrics: null,
      source: 'lrclib-plugin',
    };
  } catch {
    return null;
  }
}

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
  try {
    const value = msg.method === 'lyrics.resolve' ? await lyricsResolve(msg.args)
      : await capability(msg.method, msg.args || {});
    port.postMessage({ type: 'result', callId: msg.callId, value });
  } catch (e) {
    port.postMessage({ type: 'error', callId: msg.callId, error: e.message || String(e) });
  }
});

port.postMessage({ type: 'ready', id: process.env.MSP_PLUGIN_ID || '' });
