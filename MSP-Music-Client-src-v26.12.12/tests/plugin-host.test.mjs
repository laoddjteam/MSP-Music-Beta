import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { validateManifest, METHOD_PERMISSIONS, API_VERSION } = require(path.join(root, 'plugin-host.js'));

const manifest = {
  id: 'com.msp.bilibili',
  name: 'B 站视频源',
  version: '1.0.0',
  apiVersion: API_VERSION,
  runtime: 'isolated',
  main: 'main.js',
  permissions: ['sources:provide', 'http:proxy:api.bilibili.com'],
};

test('B 站插件 manifest 通过校验', () => {
  const dir = path.join(root, 'plugins', 'com.msp.bilibili');
  const result = validateManifest(manifest, dir);
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('main 指向插件目录之外会被拒绝', () => {
  const dir = path.join(root, 'plugins', 'com.msp.bilibili');
  const result = validateManifest({ ...manifest, main: '../../main.js' }, dir);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('插件目录内')));
});

test('未知权限会被拒绝', () => {
  const dir = path.join(root, 'plugins', 'com.msp.bilibili');
  const result = validateManifest({ ...manifest, permissions: ['shell:spawn'] }, dir);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('未知权限')));
});

test('sources.search 需要 sources:provide 权限', () => {
  const plugin = { manifest: { permissions: [] } };
  assert.equal(METHOD_PERMISSIONS['sources.search'](plugin), false);
  plugin.manifest.permissions = ['sources:provide'];
  assert.equal(METHOD_PERMISSIONS['sources.search'](plugin), true);
});

test('bilibili.popular 需要 sources:provide 权限', () => {
  const plugin = { manifest: { permissions: [] } };
  assert.equal(METHOD_PERMISSIONS['bilibili.popular'](plugin), false);
  plugin.manifest.permissions = ['sources:provide'];
  assert.equal(METHOD_PERMISSIONS['bilibili.popular'](plugin), true);
});

test('http.json 需要域名代理权限', () => {
  assert.equal(METHOD_PERMISSIONS['http.json']({ permissions: [] }), false);
  assert.equal(METHOD_PERMISSIONS['http.json']({ permissions: ['http:proxy:api.bilibili.com'] }), true);
});
