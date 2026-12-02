'use strict';

// 服务端全自动刮削：从文件名解析查询词 → 在线源匹配 → 写回 SQLite + 封面/歌词侧车文件。
// 完全复用 provider-broker，不引入新依赖。

const fs = require('fs');
const path = require('path');
const db = require('./db');
const broker = require('./provider-broker');
const settings = require('./settings');

function parseName(name) {
  let s = String(name || '').replace(/[_]+/g, ' ').trim();
  s = s.replace(/\s*\(\s*(?:19|20)\d{2}\s*\)\s*$/, '')
       .replace(/\s*\[[^\]]*\]\s*$/, '')
       .replace(/\.(mp3|flac|wav|ogg|m4a|aac|wma|ape|aiff)$/i, '')
       .trim();
  const parts = s.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { artist: '', title: s };
}

// ── 匹配算法：从客户端 main.js 移植（归一化 + Dice 二元组相似度）──
function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\(\s*[^)]*(?:feat|ft|version|remix|live|cover|acoustic)[^)]*\)/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[[^\]]*(?:ver|live|remix)[^\]]*\]/g, '')
    .replace(/[\s~！!？?，,。.·\-—_:：;；'’"“”`()（）&/\\|]+/g, '');
}

function diceSimilarity(a, b) {
  a = normalizeText(a); b = normalizeText(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); grams.set(g, (grams.get(g) || 0) + 1); }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2), c = grams.get(g) || 0;
    if (c > 0) { hit++; grams.set(g, c - 1); }
  }
  return (2 * hit) / ((a.length - 1) + (b.length - 1));
}

// 返回结果 0~100（客户端 0~1 × 100），标题权重 0.6 + 歌手 0.4
function scoreMatch(track, row) {
  // broker 搜索结果字段是 name（不是 title）——兼容两种
  const rt = row.title || row.name || '';
  const t = diceSimilarity(track.title, rt);
  const a = track.artist ? diceSimilarity(track.artist, row.artist || '') : 0.5;
  let score = (t * 0.6 + a * 0.4) * 100;
  // 完全包含关系直接给高分（处理日文名/中文名互译等情况）
  const nt = normalizeText(track.title), nr = normalizeText(rt);
  if (nt && nr && (nt === nr || nt.includes(nr) || nr.includes(nt))) score = Math.max(score, 90);
  return score;
}

async function scrapeOne(track, cfg) {
  const q = parseName(track.name || track.title || path.basename(track.path || ''));
  const keyword = [q.artist, q.title].filter(Boolean).join(' ');
  if (!keyword) return { ok: false, reason: 'no_keyword' };

  const sources = String(cfg.sources || 'qq,netease').split(',').map((s) => s.trim()).filter(Boolean)
    .map((s) => ({ musicbrainz: 'netease', lrclib: 'netease' }[s] || s)); // 过滤不支持的源名
  let best = null;
  for (const provider of sources) {
    if (!broker.SUPPORTED.includes(provider)) continue;
    try {
      const rows = await broker.search(provider, keyword, 8);
      for (const row of rows) {
        const sc = scoreMatch(q, row);
        if (!best || sc > best.score) best = { row, score: sc, provider };
      }
      if (best && best.score >= 90) break; // 已足够匹配
    } catch { /* 单源失败继续 */ }
  }
  if (!best || best.score < 40) return { ok: false, reason: 'no_match' };

  const row = best.row;
  // 整理进专属文件夹：<目录>/<歌曲全名>/（音频+封面+歌词都放里面），track_key 不变
  const library = require('./library');
  track = library.organize(track);
  const update = {
    track_key: track.track_key,
    path: track.path, folder: track.folder, name: track.name, ext: track.ext,
    title: String(row.title || row.name || q.title).slice(0, 300),
    artist: String(row.artist || q.artist).slice(0, 300),
    album: String(row.album || '').slice(0, 300),
    duration: Number(row.duration || track.duration || 0),
    size: track.size || 0, mtime: track.mtime || 0,
  };
  db.upsertTracks([update]);

  // 侧车文件：封面与歌词写到音乐同目录
  let cover = false, lyric = false;
  const base = String(track.path || '').replace(/\.[^.]+$/, '');
  if (cfg.cover && row.cover) {
    try {
      const resp = await fetch(String(row.cover).replace(/^http:/, 'https:'), { signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < 5 * 1024 * 1024) { fs.writeFileSync(base + '.jpg', buf); cover = true; }
      }
    } catch { /* ignore */ }
  }
  if (cfg.lyrics) {
    // 本地歌词优先，永久保存在本地
    const local = require('./lyrics');
    lyric = local.apply(track);
    if (!lyric) {
      try {
        const lr = await broker.lyrics(best.provider, String(row.id || ''));
        const text = lr && (lr.syncedLyrics || lr.lyrics || lr.plainLyrics);
        if (text) { fs.writeFileSync(base + '.lrc', String(text), 'utf8'); lyric = true; }
      } catch { /* ignore */ }
    }
  }
  return { ok: true, provider: best.provider, score: best.score, cover, lyric, title: update.title, artist: update.artist };
}

function listUnscraped(limit = 100) {
  return db.listRawTracks(limit).filter((t) => !t.artist || !t.album || t.title === t.name);
}

async function run(options = {}) {
  const cfg = settings.scrape();
  if (!cfg.enabled) return { ok: false, reason: 'disabled' };
  const only = options.trackKey ? [db.getTrack(options.trackKey)].filter(Boolean) : listUnscraped(options.limit || 50);
  const concurrency = cfg.concurrency;
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < only.length) {
      const t = only[cursor++];
      try { results.push({ track: t.track_key, ...(await scrapeOne(t, cfg)) }); }
      catch (e) { results.push({ track: t.track_key, ok: false, error: e.message }); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, only.length) }, worker));
  return {
    ok: true,
    total: only.length,
    success: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results: results.slice(0, 50),
  };
}

module.exports = { parseName, scrapeOne, listUnscraped, run };
