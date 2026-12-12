// 纯函数：MV 搜索结果打分（从 index.html 主脚本原样外置）

export function scoreMvResults(list, title) {
  const tl = String(title || '').toLowerCase().slice(0, 4);
  return (list || []).map((v) => {
    const t = String(v.title || '').toLowerCase();
    let score = 0;
    if (/官方|official|mv|超清|4k|1080/.test(t)) score += 10;
    if (/翻唱|cover|live|现场|剪辑|混剪|reaction|鬼畜|搞笑|二创/.test(t)) score -= 15;
    if (tl && t.includes(tl)) score += 5;
    score += Math.min((Number(v.play) || 0) / 10000, 5);
    return Object.assign({}, v, { _score: score });
  }).sort((a, b) => b._score - a._score);
}
