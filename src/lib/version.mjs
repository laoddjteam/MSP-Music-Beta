// 纯函数：日期式版本号比较（YY.MM.DD 或标准 semver 前三段）

export function compareVersion(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export function isNewer(a, b) { return compareVersion(a, b) > 0; }
