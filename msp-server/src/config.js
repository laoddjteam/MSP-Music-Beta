'use strict';

const fs = require('fs');
const path = require('path');

function parseSimpleYaml(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function resolveDir(value, base) {
  if (!value) return path.resolve(base);
  return path.isAbsolute(value) ? value : path.resolve(base, value);
}

function load() {
  const explicit = process.env.MSP_CONFIG;
  const candidates = [
    explicit,
    path.join(process.cwd(), 'server.yaml'),
    '/etc/msp-server/server.yaml',
  ].filter(Boolean);
  const file = candidates.find((p) => fs.existsSync(p)) || '';
  const raw = file ? parseSimpleYaml(fs.readFileSync(file, 'utf8')) : {};
  const base = file ? path.dirname(file) : process.cwd();

  const env = (name, fallback) => {
    const v = process.env[name];
    if (v === undefined || v === '') return fallback;
    if (/^\d+$/.test(v)) return Number(v);
    return v;
  };

  const dataDir = resolveDir(env('MSP_DATA_DIR', raw.dataDir || './data'), base);
  const config = {
    configFile: file,
    host: String(env('MSP_HOST', raw.host || '127.0.0.1')),
    port: Number(env('MSP_PORT', raw.port || 18753)),
    dataDir,
    mediaDir: resolveDir(env('MSP_MEDIA_DIR', raw.mediaDir || './music'), base),
    allowOrigin: String(env('MSP_ALLOW_ORIGIN', raw.allowOrigin || '')),
    dbPath: path.join(dataDir, 'music-library.db'),
    secretPath: path.join(dataDir, 'server.key'),
  };
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.mediaDir, { recursive: true });
  return config;
}

module.exports = { load };
