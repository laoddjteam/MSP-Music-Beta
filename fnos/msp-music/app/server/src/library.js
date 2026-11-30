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
  const rows = files.map((p) => {
    let size = 0, mtime = 0;
    try { const st = fs.statSync(p); size = st.size; mtime = st.mtimeMs; } catch {}
    const ext = path.extname(p).toLowerCase();
    const name = path.basename(p, ext);
    return {
      track_key: trackIdOf(p), path: p, folder: path.dirname(p), name, ext,
      title: name.replace(/[_]+/g, ' ').trim(), artist: '', album: '',
      duration: 0, size, mtime,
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
