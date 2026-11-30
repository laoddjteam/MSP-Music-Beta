// 按飞牛官方格式打包 fpk：
//   mspmusic-1.0.0.fpk  (gzip 压缩的 tar)
//   ├── manifest
//   ├── ICON.PNG / ICON_256.PNG
//   ├── app.tgz        <- 应用文件（安装后落到 target/）
//   ├── cmd/           <- 生命周期脚本
//   ├── config/        <- privilege + resource
//   └── wizard/        <- 安装向导
// 不依赖 fnpack CLI，产物与 fnpack build 等价。
const fs = require('fs');
const path = require('path');
const tar = require('tar');

const root = path.join(__dirname, 'msp-music');
const staging = path.join(__dirname, '.fpk-stage');
const out = path.join(__dirname, 'mspmusic-1.0.0.fpk');

function check() {
  const required = [
    'manifest', 'ICON.PNG', 'ICON_256.PNG',
    'config/privilege', 'config/resource', 'cmd/main',
    'wizard/install', 'app/ui/config',
  ];
  for (const rel of required) {
    if (!fs.existsSync(path.join(root, rel))) throw new Error(`缺少必需文件: ${rel}`);
  }
  for (const rel of ['config/privilege', 'config/resource', 'app/ui/config',
    'wizard/install', 'wizard/upgrade', 'wizard/uninstall', 'wizard/config']) {
    JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  }
}

function cp(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

async function build() {
  check();
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });

  // 1) app.tgz：把 app/ 的内容打包（安装后就是 target/ 目录）
  const appTgz = path.join(staging, 'app.tgz');
  await tar.c({ gzip: true, file: appTgz, cwd: path.join(root, 'app'), portable: true }, ['ui', 'server']);

  // 2) 顶层文件：manifest / 图标 / cmd / config / wizard
  cp(path.join(root, 'manifest'), path.join(staging, 'manifest'));
  cp(path.join(root, 'ICON.PNG'), path.join(staging, 'ICON.PNG'));
  cp(path.join(root, 'ICON_256.PNG'), path.join(staging, 'ICON_256.PNG'));
  for (const dir of ['cmd', 'config', 'wizard']) {
    fs.cpSync(path.join(root, dir), path.join(staging, dir), { recursive: true });
  }

  // 3) 顶层 fpk = gzip tar
  await tar.c({ gzip: true, file: out, cwd: staging, portable: true },
    fs.readdirSync(staging).sort());

  fs.rmSync(staging, { recursive: true, force: true });
  const size = fs.statSync(out).size;
  console.log(`[fpk] 已生成 ${out} (${(size / 1024).toFixed(1)} KB)`);
}

build().catch((e) => { console.error(e); process.exit(1); });
