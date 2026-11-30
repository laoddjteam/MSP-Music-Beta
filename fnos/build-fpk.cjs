// 把 fnos/msp-music 目录打成 .fpk（标准 zip，根目录即应用根）
// 不依赖 fnpack CLI；结构与 fnpack build 产物一致。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, 'msp-music');
const out = path.join(__dirname, 'mspmusic-1.0.0.fpk');

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function collect(dir, base = dir, outList = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) collect(full, base, outList);
    else outList.push({ name: path.relative(base, full).replace(/\\/g, '/'), file: full });
  }
  return outList;
}

function build() {
  const required = [
    'manifest', 'ICON.PNG', 'ICON_256.PNG',
    'config/privilege', 'config/resource', 'cmd/main', 'wizard/install', 'app/ui/config',
  ];
  for (const rel of required) {
    if (!fs.existsSync(path.join(root, rel))) throw new Error(`缺少必需文件: ${rel}`);
  }
  for (const rel of ['config/privilege', 'config/resource', 'app/ui/config', 'wizard/install', 'wizard/upgrade', 'wizard/uninstall', 'wizard/config']) {
    JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  }

  const files = collect(root);
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, file } of files) {
    const data = fs.readFileSync(file);
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  fs.writeFileSync(out, Buffer.concat([...chunks, cdBuf, end]));
  console.log(`[fpk] 已生成 ${out}`);
  console.log(`[fpk] ${files.length} 个文件，${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
}

build();
