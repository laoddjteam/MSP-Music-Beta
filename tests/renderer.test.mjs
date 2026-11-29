import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTime, formatDuration } from '../src/lib/time.mjs';
import { parseLRC, parseLRCMap, mergeLyricsTranslation, stripLrcTags } from '../src/lib/lrc.mjs';
import { scoreMvResults } from '../src/lib/match.mjs';
import { bus, EVENTS } from '../src/core/bus.mjs';

test('时间格式化', () => {
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatDuration(3661), '61:01');
  assert.equal(formatDuration('bad'), '--:--');
});

test('LRC 解析按时间排序', () => {
  const lines = parseLRC('[00:02.50]第二句\n[00:01.00]第一句\n[ar:测试]');
  assert.deepEqual(lines.map((l) => l.text), ['第一句', '第二句']);
  assert.equal(lines[1].time, 2.5);
  assert.equal(parseLRCMap('[00:01.00]A').get(1), 'A');
  assert.deepEqual(stripLrcTags('[00:01.00]你好\n[ar:测试]'), ['你好']);
});

test('翻译按 1 秒以内对齐', () => {
  const merged = mergeLyricsTranslation('[00:01.00]Hello', '[00:01.40]你好');
  assert.equal(merged[0].translation, '你好');
});

test('offset 正值表示歌词提前显示', () => {
  const merged = mergeLyricsTranslation('[offset:500]\n[00:02.00]后句', '');
  assert.equal(merged[0].time, 1.5);
});

test('MV 打分：官方加权、翻唱降权', () => {
  const ranked = scoreMvResults([
    { title: 'xxx 翻唱版', play: 100 },
    { title: '官方 MV', play: 10 },
  ], 'xxx');
  assert.equal(ranked[0].title, '官方 MV');
  assert.ok(ranked[0]._score > ranked[1]._score);
});

test('事件总线隔离异常订阅者', () => {
  const got = [];
  bus.on(EVENTS.TRACK_CHANGE, () => { throw new Error('插件异常'); });
  bus.on(EVENTS.TRACK_CHANGE, (p) => got.push(p));
  const original = console.error;
  console.error = () => {};
  try { bus.emit(EVENTS.TRACK_CHANGE, { title: 'T' }); }
  finally { console.error = original; }
  assert.deepEqual(got, [{ title: 'T' }]);
});
