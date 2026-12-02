'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.wma', '.ape', '.aiff', '.aif']);

function trackIdOf(p) {
  return crypto.createHash('md5').update(String(p)).digest('hex').slice(0, 16);
}

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
  return out;
}

function scan(mediaDir) {
  const files = walk(mediaDir);
  // 读取已有元数据：已刮削的曲目不再被文件名覆盖（否则每次启动都把 title 重置）
  const existing = new Map();
  try {
    for (const t of (db.allTracks ? db.allTracks() : [])) existing.set(t.track_key, t);
  } catch {}
  const rows = files.map((p) => {
    let size = 0, mtime = 0;
    try { const st = fs.statSync(p); size = st.size; mtime = st.mtimeMs; } catch {}
    const ext = path.extname(p).toLowerCase();
    const name = path.basename(p, ext);
    const track_key = trackIdOf(p);
    const old = existing.get(track_key);
    return {
      track_key, path: p, folder: path.dirname(p), name, ext,
      // 已刮削（artist/album 有值或 title 不等于文件名）保留；否则用文件名初始化
      title: old && old.artist ? old.title : name.replace(/[_]+/g, ' ').trim(),
      artist: old && old.artist ? old.artist : '',
      album: old && old.artist ? old.album : '',
      duration: old && old.artist ? (old.duration || 0) : 0,
      size, mtime,
    };
  });
  db.upsertTracks(rows);
  return rows.length;
}

function sidecar(track, exts) {
  if (!track || !track.path) return '';
  const base = track.path.slice(0, track.path.length - path.extname(track.path).length);
  for (const ext of exts) {
    const p = base + ext;
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function coverFile(track) { return sidecar(track, ['.jpg', '.jpeg', '.png', '.webp']); }
function lrcFile(track) { return sidecar(track, ['.lrc']); }

module.exports = { scan, trackIdOf, coverFile, lrcFile, AUDIO_EXT };
