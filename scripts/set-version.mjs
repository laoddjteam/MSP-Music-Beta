#!/usr/bin/env node
// 版本号唯一入口：node scripts/set-version.mjs 26.12.01
// 只改 package.json / package-lock.json；界面版本号在运行时由 app:version 注入。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const next = (process.argv[2] || '').trim().replace(/^v/i, '');

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(next)) {
  console.error('用法: node scripts/set-version.mjs <版本号，例如 26.12.01>');
  process.exit(1);
}

for (const name of ['package.json', 'package-lock.json', 'install-manifest.json']) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (json.version === next) { console.log(`${name}: 已是 ${next}`); continue; }
  json.version = next;
  if (json.packages && json.packages['']) json.packages[''].version = next;
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf8');
  console.log(`${name}: ${json.version} -> ${next}`);
}

console.log(`\n完成。界面版本号由 app.getVersion() 自动读取，无需修改 index.html。`);
console.log(`下一步: npm run build:ui && npm run dist`);
