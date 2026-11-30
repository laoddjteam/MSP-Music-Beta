// 生成 fpk 所需的 PNG 图标（零依赖，使用项目已有的 pngjs）
const { PNG } = require('pngjs');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, 'msp-music');
const dirs = [
  root,
  path.join(root, 'app', 'ui', 'images'),
];
for (const d of dirs) fs.mkdirSync(d, { recursive: true });

function make(size) {
  const p = new PNG({ width: size, height: size });
  const cx = size / 2, cy = size / 2, corner = size * 0.22;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (size * y + x) * 4;
    const dx = Math.max(corner - x, x - (size - 1 - corner), 0);
    const dy = Math.max(corner - y, y - (size - 1 - corner), 0);
    const inside = dx * dx + dy * dy <= corner * corner;
    const sx = cx + size * 0.06;
    const stem = Math.abs(x - sx) < size * 0.035 && y >= cy - size * 0.24 && y <= cy + size * 0.10;
    const hx = cx - size * 0.06, hy = cy + size * 0.13;
    const head = (((x - hx) / (size * 0.16)) ** 2 + ((y - hy) / (size * 0.12)) ** 2) <= 1;
    const flag = x > sx && x < sx + size * 0.18 && y > cy - size * 0.24 && y < cy - size * 0.19 && (x - sx) > (y - (cy - size * 0.24)) * 1.6;
    const note = stem || head || flag;
    p.data[i] = inside ? (note ? 255 : 37) : 0;
    p.data[i + 1] = inside ? (note ? 255 : 99) : 0;
    p.data[i + 2] = inside ? (note ? 255 : 235) : 0;
    p.data[i + 3] = inside ? 255 : 0;
  }
  return PNG.sync.write(p);
}

for (const [file, size] of [
  ['ICON.PNG', 64], ['ICON_256.PNG', 256],
  ['app/ui/images/icon-64.png', 64], ['app/ui/images/icon-256.png', 256],
]) {
  fs.writeFileSync(path.join(root, file), make(size));
  console.log('生成', file, size);
}
