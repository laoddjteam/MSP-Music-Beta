#!/usr/bin/env node
// 插件打包与签名工具
//   node tools/plugin-pack.mjs keygen                    生成 ed25519 密钥对（一次性）
//   node tools/plugin-pack.mjs pack <插件目录> [输出.mspx>  打包并签名
//   node tools/plugin-pack.mjs unsigned <插件目录> [输出.mspx> 打包但不签名（开发用）

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const keyDir = path.join(root, '.plugin-keys');
const privatePath = path.join(keyDir, 'private.pem');
const publicPath = path.join(keyDir, 'public.pem');

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = canonical(v[k]);
    return o;
  }
  return v;
}

function keygen() {
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(publicPath, publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
  console.log(`[keygen] 私钥: ${privatePath}（切勿提交仓库）`);
  console.log(`[keygen] 公钥: ${publicPath}`);
  console.log('[keygen] 把公钥内容填进 plugin-package.js 的 PUBLIC_KEY_PEM，或设置 MSP_PLUGIN_PUBLIC_KEY。');
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function zip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

function collect(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) collect(full, base, out);
    else out.push([path.relative(base, full).replace(/\\/g, '/'), fs.readFileSync(full)]);
  }
  return out;
}

function pack(dirArg, signed = true) {
  const dir = path.resolve(dirArg);
  const manifestPath = path.join(dir, 'plugin.json');
  if (!fs.existsSync(manifestPath)) throw new Error('插件目录缺少 plugin.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = collect(dir);

  if (signed) {
    if (!fs.existsSync(privatePath)) throw new Error('未找到私钥，请先执行 node tools/plugin-pack.mjs keygen');
    const msg = Buffer.from(JSON.stringify(canonical(manifest)));
    const sig = crypto.sign(null, msg, fs.readFileSync(privatePath)).toString('base64');
    files.push(['signature.txt', 'ed25519:' + sig]);
  }

  const out = process.argv[4] || path.join(root, `${manifest.id}-${manifest.version}.mspx`);
  fs.writeFileSync(out, zip(files));
  console.log(`[pack] 已生成 ${out}（${signed ? '已签名' : '未签名'}，${files.length} 个文件）`);
}

const cmd = process.argv[2];
try {
  if (cmd === 'keygen') keygen();
  else if (cmd === 'pack') pack(process.argv[3], true);
  else if (cmd === 'unsigned') pack(process.argv[3], false);
  else {
    console.error('用法:');
    console.error('  node tools/plugin-pack.mjs keygen');
    console.error('  node tools/plugin-pack.mjs pack <插件目录> [输出.mspx]');
    console.error('  node tools/plugin-pack.mjs unsigned <插件目录> [输出.mspx]');
    process.exit(1);
  }
} catch (e) {
  console.error('[error]', e.message);
  process.exit(1);
}
