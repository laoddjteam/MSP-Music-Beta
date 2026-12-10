// 纯函数：LRC 解析 / 翻译对齐（从 index.html 主脚本原样外置）

const TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\](.*)/;

export function parseLRC(lrcText) {
  if (!lrcText) return [];
  const result = [];
  for (const line of String(lrcText).split('\n')) {
    const match = line.match(TIME_TAG);
    if (!match) continue;
    const minutes = parseInt(match[1], 10);
    const seconds = parseFloat(match[2]);
    const text = match[3].trim();
    if (text) result.push({ time: minutes * 60 + seconds, text });
  }
  return result.sort((a, b) => a.time - b.time);
}

export function parseLRCMap(lrcText) {
  const map = new Map();
  if (!lrcText) return map;
  for (const line of String(lrcText).split('\n')) {
    const match = line.match(TIME_TAG);
    if (match && match[3].trim()) {
      const time = Math.round((parseInt(match[1], 10) * 60 + parseFloat(match[2])) * 100) / 100;
      map.set(time, match[3].trim());
    }
  }
  return map;
}

export function mergeLyricsTranslation(synced, translation) {
  let lines = parseLRC(synced);
  let shift = 0;
  const offMatch = synced && String(synced).match(/\[offset:\s*([+-]?\d+(?:\.\d+)?)\s*\]/i);
  if (offMatch && lines.length) {
    shift = -parseFloat(offMatch[1]) / 1000;
    lines.forEach((l) => { l.time = Math.max(0, l.time + shift); });
  }
  if (!translation) return lines;
  let tmap = parseLRCMap(translation);
  if (shift !== 0 && tmap.size) {
    const shifted = new Map();
    tmap.forEach((text, t) => shifted.set(Math.round(Math.max(0, t + shift) * 100) / 100, text));
    tmap = shifted;
  }
  if (tmap.size === 0) return lines;
  const times = [...tmap.keys()];
  return lines.map((l) => {
    let tr = tmap.get(l.time);
    if (tr === undefined) {
      let bestTime = null;
      let bestDiff = 1.01;
      for (const t of times) {
        const diff = Math.abs(t - l.time);
        if (diff < bestDiff) { bestDiff = diff; bestTime = t; }
      }
      if (bestTime !== null && bestDiff <= 1) tr = tmap.get(bestTime);
    }
    return tr ? { ...l, translation: tr } : l;
  });
}

export function stripLrcTags(lrcText) {
  if (!lrcText) return [];
  return String(lrcText).split('\n')
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter((l) => l);
}
