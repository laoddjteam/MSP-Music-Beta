'use strict';

// U0/U2：安装态读写与更新状态机（主进程使用，零依赖）
// 数据位置：<installDir>/install-state.json；历史：userData/install-history.json

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PHASES = ['done', 'staged', 'closing', 'swapping', 'verifying', 'rolled_back'];

function compareVersion(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

function statePath(installDir) { return path.join(installDir, 'install-state.json'); }

function read(installDir) {
  const file = statePath(installDir);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

function write(installDir, patch) {
  const old = read(installDir) || {};
  const next = {
    schemaVersion: 1,
    installId: old.installId || crypto.randomUUID(),
    installDir: installDir,
    version: patch.version || old.version || '',
    channel: patch.channel || old.channel || 'stable',
    installedAt: old.installedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    phase: patch.phase || old.phase || 'done',
    lastUpdate: patch.lastUpdate || old.lastUpdate || null,
  };
  fs.writeFileSync(statePath(installDir), JSON.stringify(next, null, 2));
  appendHistory(installDir, next);
  return next;
}

function historyPath(installDir) {
  // 历史跟随 userData，不随安装目录；这里用 app.getPath('userData') 由调用方传入
  return path.join(installDir, 'install-history.json');
}

function appendHistory(installDir, state) {
  try {
    const p = historyPath(installDir);
    const list = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!Array.isArray(list)) throw new Error('bad');
    list.push({ at: state.updatedAt, version: state.version, phase: state.phase });
    fs.writeFileSync(p, JSON.stringify(list.slice(-100), null, 2));
  } catch {
    fs.writeFileSync(historyPath(installDir), JSON.stringify([
      { at: state.updatedAt, version: state.version, phase: state.phase },
    ], null, 2));
  }
}

function decide(currentVersion, incomingVersion, incoming = {}) {
  if (!currentVersion) return { action: 'install', reason: '首次安装' };
  const cmp = compareVersion(incomingVersion, currentVersion);
  if (cmp < 0 && !incoming.forceDowngrade) return { action: 'reject', reason: '安装包比当前版本旧' };
  if (incoming.minVersion && compareVersion(currentVersion, incoming.minVersion) < 0) {
    return { action: 'reject', reason: `请先升级到 ${incoming.minVersion}` };
  }
  if (incoming.channel && incoming.channel !== (incoming.currentChannel || 'stable')) {
    return { action: 'confirm', reason: '跨通道安装需要确认' };
  }
  if (cmp === 0) return { action: 'repair', reason: '版本相同，执行修复安装' };
  return { action: 'update', reason: '正常升级' };
}

function setPhase(installDir, phase, extra = {}) {
  if (!PHASES.includes(phase)) throw new Error(`未知阶段: ${phase}`);
  return write(installDir, { phase, ...extra });
}

module.exports = { compareVersion, read, write, decide, setPhase, statePath, PHASES };
