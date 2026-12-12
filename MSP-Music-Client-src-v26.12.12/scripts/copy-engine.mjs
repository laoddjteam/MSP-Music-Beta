/**
 * 把 Rust 引擎编译产物复制到 bin/engine/（打包时被 extraResources 收录）。
 * 运行前提：cd msp-audio-engine && cargo build --release 已成功。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'msp-audio-engine', 'target', 'release', 'msp-audio-engine.exe');
const destDir = path.join(root, 'bin', 'engine');
const dest = path.join(destDir, 'msp-audio-engine.exe');

if (!fs.existsSync(src)) {
  console.error('[copy-engine] 找不到编译产物:', src);
  console.error('[copy-engine] 请先运行: cd msp-audio-engine && cargo build --release');
  process.exit(1);
}
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, dest);
console.log('[copy-engine] 已复制:', dest, '(' + fs.statSync(dest).size + ' bytes)');
