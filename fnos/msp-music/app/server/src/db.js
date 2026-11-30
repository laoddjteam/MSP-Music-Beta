'use strict';

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  throw new Error(`[msp-server] 需要 Node.js 22.5+（内置 node:sqlite），当前为 ${process.version}。请升级 Node 后重试。`);
}

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  refresh_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS credentials (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  tag TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE TABLE IF NOT EXISTS tracks (
  track_key TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  folder TEXT,
  name TEXT,
  ext TEXT,
  title TEXT,
  artist TEXT,
  album TEXT,
  duration REAL,
  size INTEGER,
  mtime REAL,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL,
  track_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, track_key)
);
CREATE TABLE IF NOT EXISTS play_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  track_key TEXT NOT NULL,
  played_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  ip TEXT NOT NULL,
  ua TEXT NOT NULL,
  ok INTEGER NOT NULL
);
PRAGMA user_version = 1;
`;

function init(cfg) {
  if (db) return db;
  db = new DatabaseSync(cfg.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

function close() {
  if (db) { db.close(); db = null; }
}

function now() { return Math.floor(Date.now() / 1000); }

function ownerExists() {
  return !!db.prepare('SELECT id FROM users WHERE role = ? LIMIT 1').get('owner');
}

function createUser({ id, account, displayName, passHash, salt, role }) {
  db.prepare(`INSERT INTO users (id, account, display_name, pass_hash, salt, role, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, account, displayName || '', passHash, salt, role || 'member', now());
  return findUserByAccount(account);
}

function findUserByAccount(account) {
  return db.prepare('SELECT * FROM users WHERE account = ?').get(String(account || '')) || null;
}

function findUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(String(id || '')) || null;
}

function listUsers() {
  return db.prepare('SELECT id, account, display_name, role, created_at FROM users ORDER BY created_at').all();
}

function createSession(session) {
  db.prepare(`INSERT INTO sessions (id, user_id, device_id, refresh_hash, expires_at, revoked_at)
              VALUES (?, ?, ?, ?, ?, NULL)`)
    .run(session.id, session.userId, session.deviceId, session.refreshHash, session.expiresAt);
}

function getSession(id) {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(String(id || '')) || null;
}

function updateSessionRefresh(id, refreshHash, expiresAt) {
  return db.prepare('UPDATE sessions SET refresh_hash = ?, expires_at = ? WHERE id = ?')
    .run(refreshHash, expiresAt, id);
}

function revokeSession(id) {
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now(), id);
}

function revokeAllSessions(userId) {
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now(), userId);
}

function listDevices(userId) {
  return db.prepare(`SELECT device_id AS id, expires_at, revoked_at FROM sessions
                     WHERE user_id = ? ORDER BY expires_at DESC`).all(userId);
}

function putCredential(userId, provider, blob) {
  db.prepare(`INSERT INTO credentials (user_id, provider, ciphertext, iv, tag, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(user_id, provider) DO UPDATE SET
                ciphertext = excluded.ciphertext, iv = excluded.iv,
                tag = excluded.tag, updated_at = excluded.updated_at`)
    .run(userId, provider, blob.ciphertext, blob.iv, blob.tag, now());
}

function getCredential(userId, provider) {
  return db.prepare('SELECT * FROM credentials WHERE user_id = ? AND provider = ?')
    .get(userId, provider) || null;
}

function credentialStatus(userId, provider) {
  return !!db.prepare('SELECT 1 FROM credentials WHERE user_id = ? AND provider = ?').get(userId, provider);
}

function upsertTracks(rows) {
  const stmt = db.prepare(`INSERT INTO tracks
      (track_key, path, folder, name, ext, title, artist, album, duration, size, mtime, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(track_key) DO UPDATE SET
      path = excluded.path, folder = excluded.folder, name = excluded.name,
      ext = excluded.ext, title = excluded.title, artist = excluded.artist,
      album = excluded.album, duration = excluded.duration, size = excluded.size,
      mtime = excluded.mtime, updated_at = excluded.updated_at`);
  let count = 0;
  db.exec('BEGIN');
  try {
    for (const t of rows) {
      stmt.run(t.track_key, t.path, t.folder, t.name, t.ext, t.title, t.artist,
        t.album, t.duration || 0, t.size || 0, t.mtime || 0, now());
      count++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return count;
}

function trackCount() {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n);
}

function publicTrack(row) {
  if (!row) return null;
  return {
    id: row.track_key,
    title: row.title || row.name || '',
    artist: row.artist || '',
    album: row.album || '',
    duration: row.duration || 0,
    ext: row.ext || '',
    size: row.size || 0,
  };
}

function listTracks({ limit = 100, cursor = '', q = '' } = {}) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 100));
  const rows = q
    ? db.prepare(`SELECT * FROM tracks WHERE title LIKE ? OR artist LIKE ? OR album LIKE ?
                  ORDER BY track_key LIMIT ?`).all(`%${q}%`, `%${q}%`, `%${q}%`, lim)
    : db.prepare(`SELECT * FROM tracks ORDER BY track_key LIMIT ?`).all(lim);
  return { tracks: rows.map(publicTrack), nextCursor: rows.length === lim ? rows[rows.length - 1].track_key : '' };
}

function getTrack(id) {
  return db.prepare('SELECT * FROM tracks WHERE track_key = ?').get(String(id || '')) || null;
}

function addFavorite(userId, trackKey) {
  db.prepare(`INSERT OR IGNORE INTO favorites (user_id, track_key, created_at) VALUES (?, ?, ?)`)
    .run(userId, trackKey, now());
}

function removeFavorite(userId, trackKey) {
  db.prepare('DELETE FROM favorites WHERE user_id = ? AND track_key = ?').run(userId, trackKey);
}

function listFavorites(userId) {
  return db.prepare(`SELECT t.* FROM favorites f JOIN tracks t ON t.track_key = f.track_key
                     WHERE f.user_id = ? ORDER BY f.created_at DESC LIMIT 200`).all(userId).map(publicTrack);
}

function addHistory(userId, trackKey) {
  db.prepare('INSERT INTO play_history (user_id, track_key, played_at) VALUES (?, ?, ?)')
    .run(userId, trackKey, now());
}

function listHistory(userId) {
  return db.prepare(`SELECT t.* FROM play_history h JOIN tracks t ON t.track_key = h.track_key
                     WHERE h.user_id = ? ORDER BY h.played_at DESC LIMIT 200`).all(userId).map(publicTrack);
}

function writeAudit({ userId, action, ip, ua, ok }) {
  db.prepare('INSERT INTO audit (ts, user_id, action, ip, ua, ok) VALUES (?, ?, ?, ?, ?, ?)')
    .run(now(), userId || '', String(action).slice(0, 80), String(ip || '').slice(0, 64),
      String(ua || '').slice(0, 200), ok ? 1 : 0);
}

/** 只读查询（供 bin/audit.js 等运维工具使用；禁止外部传任意 SQL） */
function queryAudit(limit = 100) {
  return db.prepare('SELECT ts, user_id, action, ip, ua, ok FROM audit ORDER BY ts DESC LIMIT ?')
    .all(Math.max(1, Math.min(Number(limit) || 100, 1000)));
}

/** 管理后台概览：一次性汇总统计，避免多次往返 */
function overview() {
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  return {
    users: one('SELECT COUNT(*) AS n FROM users'),
    tracks: one('SELECT COUNT(*) AS n FROM tracks'),
    sessions: one('SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL AND expires_at > ?', now()),
    favorites: one('SELECT COUNT(*) AS n FROM favorites'),
    history: one('SELECT COUNT(*) AS n FROM play_history'),
    failedLogins24h: one("SELECT COUNT(*) AS n FROM audit WHERE action = 'login' AND ok = 0 AND ts > ?", now() - 86400),
    credentials: one('SELECT COUNT(*) AS n FROM credentials'),
  };
}

module.exports = {
  init, close, now, ownerExists, createUser, findUserByAccount, findUserById, listUsers, queryAudit, overview,
  createSession, getSession, updateSessionRefresh, revokeSession, revokeAllSessions, listDevices,
  putCredential, getCredential, credentialStatus,
  upsertTracks, trackCount, listTracks, getTrack, publicTrack,
  addFavorite, removeFavorite, listFavorites, addHistory, listHistory, writeAudit,
};
