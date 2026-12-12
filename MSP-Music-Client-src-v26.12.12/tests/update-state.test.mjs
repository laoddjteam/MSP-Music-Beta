import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const u = require(path.join(root, 'update-state.js'));

test('版本比较覆盖等同与升降级', () => {
  assert.equal(u.compareVersion('26.11.28', '26.11.28'), 0);
  assert.equal(u.compareVersion('26.12.01', '26.11.28'), 1);
  assert.equal(u.compareVersion('26.10.01', '26.11.28'), -1);
  assert.equal(u.compareVersion('26.11', '26.11.0'), 0);
});

test('首次安装直接进入 install', () => {
  assert.equal(u.decide('', '26.12.01').action, 'install');
});

test('旧安装包被拒绝，除非显式强制', () => {
  assert.equal(u.decide('26.12.01', '26.11.28').action, 'reject');
  assert.equal(u.decide('26.12.01', '26.11.28', { forceDowngrade: true }).action, 'update');
});

test('当前版本低于 minVersion 时拒绝跨版本跳跃', () => {
  const r = u.decide('26.10.01', '26.12.01', { minVersion: '26.11.01' });
  assert.equal(r.action, 'reject');
  assert.match(r.reason, /26\.11\.01/);
});

test('minVersion 是下限，满足时允许升级', () => {
  const r = u.decide('26.11.15', '26.12.01', { minVersion: '26.11.01' });
  assert.equal(r.action, 'update');
});

test('跨通道需要确认', () => {
  const r = u.decide('26.11.28', '26.12.01', { channel: 'beta', currentChannel: 'stable' });
  assert.equal(r.action, 'confirm');
});

test('非法阶段被拒绝', () => {
  assert.throws(() => u.setPhase('/tmp/not-used', 'bogus'), /未知阶段/);
});
