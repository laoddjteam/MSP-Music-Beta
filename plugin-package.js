'use strict';

// .mspx = 带签名的插件 zip 包。签名对象为规范化 JSON（manifest 去掉 signature 字段）。
// 内置公钥在宿主代码里；个人插件可用 tools/gen-plugin-key.js 生成自己的密钥对并替换。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const LOCAL_PUBLIC_KEY = path.join(__dirname, '.plugin-keys', 'public.pem');
const PUBLIC_KEY_PEM = process.env.MSP_PLUGIN_PUBLIC_KEY
  || (fs.existsSync(LOCAL_PUBLIC_KEY)
    ? fs.readFileSync(LOCAL_PUBLIC_KEY, 'utf8')
    : '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA9p6q3sVkZ1YtQ0nXh7WmJ4cL8R2bN5dK0sA1fG3hT9uE=\n-----END PUBLIC KEY-----\n');

function canonical(obj) {
  if (Array.isArray(obj)) return obj.map(canonical);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const key of Object.keys(obj).sort()) out[key] = canonical(obj[key]);
    return out;
  }
  return obj;
}

function verifyManifest(manifest, signature) {
  if (!signature) throw new Error('缺少签名');
  const msg = Buffer.from(JSON.stringify(canonical(manifest)));
  const sig = Buffer.from(String(signature).replace(/^ed25519:/, ''), 'base64');
  if (!crypto.verify(null, msg, PUBLIC_KEY_PEM, sig)) throw new Error('插件签名无效');
  return true;
}

// 极简 zip 读取：只提取指定文本文件，不解压到磁盘（PoC 不需要完整 zip 实现）
function readZipEntries(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLen);
    const start = offset + 30 + nameLen + extraLen;
    const raw = buffer.subarray(start, start + compSize);
    let data = raw;
    if (method === 8) {
      try { data = zlib.inflateRawSync(raw); } catch { data = Buffer.alloc(0); }
    }
    entries.set(name, data);
    offset = start + compSize;
  }
  return entries;
}

function installMspx(file, pluginsDir, { allowUnsigned = false } = {}) {
  const buf = fs.readFileSync(file);
  const entries = readZipEntries(buf);
  const manifestBuf = entries.get('plugin.json');
  const sigBuf = entries.get('signature.txt');
  if (!manifestBuf) throw new Error('.mspx 缺少 plugin.json');
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  const signature = sigBuf ? sigBuf.toString('utf8').trim() : '';

  if (signature) verifyManifest(manifest, signature);
  else if (!allowUnsigned) throw new Error('.mspx 未签名（如需调试请显式允许未签名插件）');

  const id = manifest.id;
  if (!/^[a-z0-9](\.[a-z0-9-]+)+$/.test(id)) throw new Error('插件 id 非法');
  const target = path.join(pluginsDir, id);
  fs.mkdirSync(target, { recursive: true });
  for (const [name, data] of entries) {
    if (name.endsWith('/') || name === 'signature.txt') continue;
    const safe = path.normalize(name).replace(/^(\.\.[/\\])+/, '');
    const dest = path.join(target, safe);
    if (!dest.startsWith(path.resolve(target) + path.sep) && dest !== path.resolve(target)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
  return { id, version: manifest.version, signed: !!signature, target };
}

module.exports = { canonical, verifyManifest, readZipEntries, installMspx, PUBLIC_KEY_PEM };
