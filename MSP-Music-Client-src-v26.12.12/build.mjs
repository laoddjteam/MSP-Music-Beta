import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(root, 'index.html');
const srcDir = path.join(root, 'src', 'renderer');
const styleDir = path.join(srcDir, 'styles');
const distDir = path.join(root, 'dist');

fs.mkdirSync(styleDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

let html = fs.readFileSync(htmlPath, 'utf8');

const styleRe = /<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi;
const inlineScriptRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

const styles = [...html.matchAll(styleRe)].map((m) => m[1]);
const scripts = [...html.matchAll(inlineScriptRe)].map((m) => m[1]);

const jsSource = path.join(srcDir, 'main.js');
const cssSource = path.join(styleDir, 'app.css');

if (styles.length || scripts.length) {
  if (styles.length) fs.writeFileSync(cssSource, styles.join('\n\n'), 'utf8');
  if (scripts.length) fs.writeFileSync(jsSource, scripts.join('\n\n'), 'utf8');
  html = html.replace(styleRe, '');
  html = html.replace(inlineScriptRe, '');
  if (styles.length) {
    html = html.replace('</head>', '  <link rel="stylesheet" href="dist/app.css">\n</head>');
  }
  html = html.replace('</body>', '  <script src="dist/renderer.js"></script>\n</body>');
  console.log(`[build:ui] extracted ${scripts.length} script block(s), ${styles.length} style block(s)`);
}

// 版本化资源参数（无条件执行）：升级后 Electron 磁盘缓存里的旧 CSS/JS 自动失效
let ver = '';
try { ver = '?v=' + JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch (e) { console.warn('[build:ui] 版本号读取失败，缓存参数禁用:', e.message); }
html = html.replace(/href="dist\/app\.css(?:\?v=[^"]*)?"/, `href="dist/app.css${ver}"`);

html = html.replace(/src="dist\/renderer\.js(?:\?v=[^"]*)?"/, `src="dist/renderer.js${ver}"`);
fs.writeFileSync(htmlPath, html, 'utf8');

if (!fs.existsSync(jsSource)) throw new Error(`缺少 ${jsSource}，请先运行一次提取`);

await esbuild.build({
  entryPoints: [jsSource],
  outfile: path.join(distDir, 'renderer.js'),
  bundle: true,
  format: 'iife',
  target: ['chrome130'],
  minify: false,
  sourcemap: true,
  logLevel: 'info',
});

if (fs.existsSync(cssSource)) {
  await esbuild.build({
    entryPoints: [cssSource],
    outfile: path.join(distDir, 'app.css'),
    bundle: true,
    minify: false,
    logLevel: 'info',
  });
}

console.log('[build:ui] done → dist/renderer.js, dist/app.css');

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context({
    entryPoints: [jsSource],
    outfile: path.join(distDir, 'renderer.js'),
    bundle: true,
    format: 'iife',
    target: ['chrome130'],
    logLevel: 'info',
  });
  await ctx.watch();
  console.log('[build:ui] watching src/renderer/main.js');
}
