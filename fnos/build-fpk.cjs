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
const out = path.join(__dirname, 'mspmusic.fpk');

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
    'wizard/install', 'wizard/config', 'wizard/uninstall']) {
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

  // 2) manifest：注入 checksum = app.tgz 的 MD5（fnOS 安装时校验，缺失会报"应用包格式不符合系统版本要求"）
  //    manifest 源文件不含 checksum 行（fnpack build 会自行计算），自打包时在此追加。
  const crypto = require('crypto');
  const md5 = crypto.createHash('md5').update(fs.readFileSync(appTgz)).digest('hex');
  const src = fs.readFileSync(path.join(root, 'manifest'), 'utf8');
  const manifest = src.includes('__CHECKSUM__')
    ? src.replace('__CHECKSUM__', md5)
    : `${src.trimEnd()}\nchecksum              = ${md5}\n`;
  fs.writeFileSync(path.join(staging, 'manifest'), manifest);

  // 3) 顶层文件：图标 / cmd / config / wizard
  cp(path.join(root, 'ICON.PNG'), path.join(staging, 'ICON.PNG'));
  cp(path.join(root, 'ICON_256.PNG'), path.join(staging, 'ICON_256.PNG'));
  for (const dir of ['cmd', 'config', 'wizard']) {
    fs.cpSync(path.join(root, dir), path.join(staging, dir), { recursive: true, filter: (s) => !s.endsWith('wizard/upgrade') });
  }

  // 4) 顶层 fpk = gzip tar（app.tgz 在前，与 fnpack 产物一致）
  await tar.c({ gzip: true, file: out, cwd: staging, portable: true },
    ['app.tgz', ...fs.readdirSync(staging).filter((f) => f !== 'app.tgz').sort()]);

  fs.rmSync(staging, { recursive: true, force: true });
  const size = fs.statSync(out).size;
  console.log(`[fpk] 已生成 ${out} (${(size / 1024).toFixed(1)} KB)`);
}

build().catch((e) => { console.error(e); process.exit(1); });
