#!/usr/bin/env node
'use strict';

// U3：独立替换进程。Windows 无法覆盖正在运行的 exe，主程序退出后由本进程做改名+移动。
// 用法: updater.exe --swap <installDir>
// 严格只接受一个参数，不联网、不读用户数据。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function verify(dir, manifest) {
  for (const rel of manifest.files || []) {
    const file = path.join(dir, rel);
    if (!fs.existsSync(file)) throw new Error(`缺少文件: ${rel}`);
    if (manifest.hashes && manifest.hashes[rel] && sha256(file) !== manifest.hashes[rel]) {
      throw new Error(`文件校验失败: ${rel}`);
    }
  }
}

function moveInto(srcDir, destDir) {
  for (const name of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, name);
    const dest = path.join(destDir, name);
    const st = fs.statSync(src);
    if (st.isDirectory()) {
      fs.mkdirSync(dest, { recursive: true });
      moveInto(src, dest);
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }
}

function main() {
  if (!process.argv.includes('--swap')) {
    console.error('用法: updater.exe --swap <installDir>');
    process.exit(2);
  }
  const dir = path.resolve(arg('swap'));
  const root = path.join(dir, '.msp-update');
  const pending = path.join(root, 'pending');
  const backup = path.join(root, 'backup');
  const manifestPath = path.join(pending, 'install-manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('待更新清单不存在');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  verify(pending, manifest);

  const version = manifest.version;
  const oldVersion = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'install-state.json'), 'utf8')).version || 'unknown'; }
    catch { return 'unknown'; }
  })();
  const backupDir = path.join(backup, oldVersion);
  fs.mkdirSync(backupDir, { recursive: true });

  // 备份旧文件
  for (const rel of manifest.files || []) {
    const src = path.join(dir, rel);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(backupDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  try {
    moveInto(pending, dir);
    const state = {
      schemaVersion: 1,
      installId: crypto.randomUUID(),
      installDir: dir,
      version,
      channel: manifest.channel || 'stable',
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      phase: 'done',
      lastUpdate: { from: oldVersion, to: version, result: 'ok' },
    };
    fs.writeFileSync(path.join(dir, 'install-state.json'), JSON.stringify(state, null, 2));
    fs.rmSync(pending, { recursive: true, force: true });
    console.log(`[updater] 已更新 ${oldVersion} -> ${version}`);
  } catch (e) {
    moveInto(backupDir, dir);
    const statePath = path.join(dir, 'install-state.json');
    try {
      const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      s.phase = 'rolled_back';
      fs.writeFileSync(statePath, JSON.stringify(s, null, 2));
    } catch { /* ignore */ }
    throw e;
  }
}

try { main(); }
catch (e) { console.error('[updater] 失败:', e.message); process.exit(1); }
