# MSP Music 完整手册

[🏠 返回主页](../README.md) | **当前版本：v26.11.28（Beta）**

> 本手册面向两类读者：普通用户按第一、二篇使用；开发者按第三篇「想做什么 → 改哪个文件」直接动手。
> 架构决策与验收指标见同目录 [《插件系统与服务器端架构设计》](./Plugin-System-and-Renderer-Refactor.md)。

---

## 总目录

**第一篇：使用篇**

1. [这是什么软件](#一这是什么软件)
2. [快速开始](#二快速开始)
3. [功能详解](#三功能详解)
4. [在线音源与 B站 MV](#四在线音源与-b站-mv)
5. [常见问题 FAQ](#五常见问题-faq)

**第二篇：服务器与插件**

6. [独立服务器 msp-server](#六独立服务器-msp-server)
7. [插件系统](#七插件系统)
8. [原位更新机制](#八原位更新机制)

**第三篇：开发篇**

9. [架构心智模型](#九架构心智模型)
10. [文件职责地图](#十文件职责地图)
11. [想改什么效果 → 动哪里](#十一想改什么效果--动哪里)
12. [开发环境、构建与测试](#十二开发环境构建与测试)
13. [调试方法](#十三调试方法)
14. [持久化数据清单](#十四持久化数据清单)
15. [验证清单](#十五验证清单)

**附录**

- [附录 A：支持的音频格式](#附录-a支持的音频格式)
- [附录 B：快捷键](#附录-b快捷键)
- [附录 C：术语表](#附录-c术语表)
- [免责声明与开源声明](#免责声明与开源声明)

---

# 第一篇：使用篇

## 一、这是什么软件

MSP Music 是一款以「**本地音乐**」为核心的桌面播放器，同时提供可选的独立服务器：

| 组件 | 技术 | 作用 |
|---|---|---|
| 桌面端 | Electron 33 + mpv/FFmpeg | 扫描、播放、刮削、歌词、DSP、UI |
| 独立服务器 | Node.js 22.5+（零运行时依赖） | 账号、曲库、Range 流、凭据保险箱、在线搜歌代理 |

**重要变更**：旧版本的局域网互通（配对码、UDP 发现、附近设备）已**全部删除**。现在只有两种模式：

- **本地模式**：纯单机，不监听任何端口；
- **服务器模式**：只发出向连接到你自己部署的 `msp-server`。

核心能力：

- 本地扫描、CUE 整轨拆曲、标签与封面读取；
- 本地 `.lrc` 优先，在线歌词抓取，逐行高亮与简繁转换；
- mpv 位精确输出、均衡器、混响、Crossfeed、延迟校正；
- 深浅主题、自定义图片/视频背景、玻璃质感；
- 网易云 / QQ / 酷狗 / B站在线搜歌与播放（服务端代理或插件）；
- 插件系统：隔离进程、权限确认、`.mspx` 签名包；
- 新安装包自动原位升级且不丢数据。

## 二、快速开始

### 2.1 运行桌面端

```bash
git clone https://github.com/sunji621/MSP-Music-Beta.git
cd MSP-Music-Beta
npm install
npm run build:ui      # 构建 dist/renderer.js 与 dist/app.css
npx electron .
```

打包前把 `mpv.exe` 放到 `bin/mpv/mpv.exe`（约 62 MB，未纳入 Git）：

```bash
npm run pack          # 未打包目录
npm run dist          # 安装包到 release-new/
```

### 2.2 首次启动

1. 看到「本地使用 / 连接服务器」向导，二选一：
   - **本地使用**：接着完成五步初始设置（欢迎 → 主题 → 音乐文件夹 → 关闭行为 → 完成）；
   - **连接服务器**：填 IP/域名 + 账号 + 密码，登录后读取服务器曲库。
2. 选本地后，在「设置 → 音乐文件夹」添加目录，等待扫描完成。
3. 点击歌曲播放；空格播放/暂停，方向键切歌与调音量。

### 2.3 服务器最小启动

```bash
cd msp-server
node bin/setup.js --account owner --password '至少8位密码'
npm start
```

默认监听 `127.0.0.1:18753`，仅本机可访问。公网部署见 [第六节](#六独立服务器-msp-server)。

## 三、功能详解

### 3.1 播放控制

| 操作 | 方式 |
|---|---|
| 播放/暂停 | 空格、播放按钮 |
| 上一首/下一首 | ← / → |
| 音量 | ↑ / ↓ 或进度条 |
| 全屏播放页 | F 或播放器上的全屏按钮 |
| 进度跳转 | 拖动播放条 |
| 倍速、AB 复读 | 播放页工具条 |

### 3.2 曲库与文件夹

- 在「设置 → 音乐文件夹」添加目录，支持多个；
- 扫描结果写入 SQLite，根目录 mtime 未变时跨重启复用缓存；
- 支持 `.cue` 整轨自动拆分为虚拟子轨；
- 歌曲行悬浮展开操作节点：播放 / 收藏 / 专辑 / 更多。

### 3.3 封面与歌词

- 本地同名 `.lrc`、内嵌标签优先；
- 缺失时按 QQ → 网易 → MusicBrainz/CAA → LRCLIB 顺序刮削；
- 简繁自动转换，逐行高亮跟随播放；
- LRCLIB 已做成隔离进程插件，可在「设置 → 插件」管理。

### 3.4 主题与背景

- 浅色 / 深色两套完整色板，设置中即时切换；
- 自定义强调色覆盖整套 `--accent-*` 变量；
- 支持图片 / 视频背景，自定义背景下所有层级都有底色兜底。

### 3.5 MV 模式

对当前歌曲搜索 B站 MV，支持 1080P DASH 音视频流、弹幕、评论、收藏夹。B站的搜索 / 热门 / 播放地址已迁入隔离插件，其余能力仍由内置实现提供，失败会自动回退。

## 四、在线音源与 B站 MV

服务端 `msp-server/src/provider-broker.js` 统一暴露四平台能力：

| 平台 | 搜索 | 播放地址 | 歌词 |
|---|---|---|---|
| 网易云 | ✅ | ✅ | ✅ |
| QQ 音乐 | ✅ | ✅ | ✅ |
| 酷狗 | ✅ | ✅ | — |
| B站 | ✅ | ✅ | — |

所有平台 Cookie 都加密存放在服务端保险箱，客户端拿不到原始 Cookie。

桌面端服务器模式下，在线搜索 / 播放 / 歌词自动改走 `server:request`；本地模式则走内置 API 或插件。

## 五、常见问题 FAQ

**Q：首次启动没有看到「本地/服务器」选择？**
A：说明 `server-profile.json` 已有模式记录。删除 `%APPDATA%\msp-music-beta\server-profile.json` 可重新看到向导。

**Q：扫描很慢？**
A：首次扫描需遍历目录；之后靠 SQLite 缓存，根目录 mtime 未变就不再全盘重扫。

**Q：播放 B站 MV 报 412 / 无法播放？**
A：B站风控会限制匿名请求；部分视频需要登录 Cookie 或 VIP，属上游限制，播放器会自动回退或给出提示。

**Q：插件安装后被拒绝？**
A：未签名插件会弹窗确认；签名插件需公钥匹配。开发调试可用 `node tools/plugin-pack.mjs unsigned <目录>` 生成未签名包。

**Q：更新后数据会丢吗？**
A：不会。曲库、账号、主题、插件都在 `userData` 或独立目录，更新只替换程序文件；失败会整体回滚。

**Q：还会有局域网互通吗？**
A：不会。相关 IPC、文件、UI、配置键已全部删除；本地模式零监听端口。

---

# 第二篇：服务器与插件

## 六、独立服务器 msp-server

### 6.1 特点

- **零第三方运行时依赖**：Node 22.5+ 内置 `node:sqlite`；
- **双层身份**：MSP 账号（scrypt + token）与音乐平台账号（Cookie 保险箱）分开；
- **不暴露公网**：默认只监听回环地址，经 Caddy/nginx 443 反代；
- **不存密码**：平台账号密码绝不上传，只允许 Cookie 导入；
- **服务端没有 mpv**：播放是 HTTP Range 直出文件。

### 6.2 初始化

```bash
cd msp-server
node bin/setup.js --account owner --password '至少8位密码'
npm start
```

生成的主密钥 `data/server.key`（0600）请**离线备份**，不要提交仓库。

### 6.3 配置

复制 `server.yaml.example` 为 `server.yaml`，或设置同名环境变量：

| 键 | 说明 |
|---|---|
| `host` / `port` | 默认 `127.0.0.1:18753` |
| `dataDir` / `mediaDir` | 数据库/密钥与音乐目录，建议分开放置 |
| `publicUrl` | 外部 HTTPS 地址 |
| `hsts` / `hstsMaxAge` | HSTS 开关与 max-age |
| `lockThreshold` / `lockMinutes` | 登录失败锁定阈值（默认 10 次 / 15 分钟） |

### 6.4 主要 API

| 端点 | 用途 |
|---|---|
| `GET /api/v1/health` | 健康检查 |
| `POST /api/v1/auth/login` | 账号登录（失败 10 次锁定） |
| `POST /api/v1/auth/refresh` | refresh token 轮换 |
| `GET /api/v1/library/tracks` | 曲库列表 |
| `GET /api/v1/stream/:id` | Range 流（需 Bearer token） |
| `GET/POST /api/v1/favorites`、`/api/v1/history` | 收藏与历史 |
| `GET /api/v1/fingerprint` | TOFU 服务器指纹 |
| `GET /api/v1/providers/:id/search` | 在线搜歌代理 |
| `POST /api/v1/providers/:id/resolve` | 播放地址代理 |
| `GET /api/v1/providers/:id/lyrics` | 歌词代理 |
| `WS /api/v1/ws` | 事件推送 |

### 6.5 运维

```bash
node bin/backup.js --dir /var/backups/msp          # DB 与密钥分开备份
node bin/restore.js --from <备份目录> --yes         # 校验 sha256 后恢复
node bin/audit.js                                   # 权限与失败登录复核
```

## 七、插件系统

### 7.1 契约

- 清单：`plugin.json`（id / name / version / apiVersion / runtime / permissions / contributes）；
- 运行时：`isolated`（`utilityProcess` 隔离进程），也可 `declarative` / `ui`；
- 通信：唯一入口 `plugin:call`，宿主按权限表放行；
- 红线：插件拿不到 `ipcRenderer`、`accounts.json`、裸 `spawn`；
- 首次启用弹权限确认，结果写入 `userData/plugins-state.json`。

### 7.2 内置插件

| 插件 | 能力 | 权限 |
|---|---|---|
| `com.msp.bilibili` | 搜索、热门、播放地址 | `sources:provide`、`http:proxy:api.bilibili.com` |
| `com.msp.lrclib` | 同步歌词 | `lyrics:provide`、`http:proxy:lrclib.net` |

### 7.3 制作插件

最小目录：

```text
plugins/com.example.foo/
├── plugin.json
└── main.js
```

`plugin.json` 示例：

```json
{
  "id": "com.example.foo",
  "name": "示例插件",
  "version": "1.0.0",
  "apiVersion": 1,
  "runtime": "isolated",
  "main": "main.js",
  "permissions": ["lyrics:provide", "http:proxy:example.com"],
  "contributes": { "lyricProviders": [{ "priority": 300 }] }
}
```

插件入口（`utilityProcess` 环境）：

```js
const port = process.parentPort;
port.on('message', async (event) => {
  const msg = event && event.data ? event.data : event;
  // 只能经宿主 capabilty 访问网络，拿不到 Cookie
  port.postMessage({ type: 'result', callId: msg.callId, value: {} });
});
port.postMessage({ type: 'ready', id: process.env.MSP_PLUGIN_ID });
```

打包成 `.mspx`（本质是 zip）：

```bash
npm run plugin:keygen
npm run plugin:pack -- plugins/com.example.foo
```

在「设置 → 插件 → 安装 .mspx 插件包」安装。开发时也可直接把目录放进 `plugins/`，下次启动自动加载。

## 八、原位更新机制

新安装包会做以下决策：

1. NSIS `customInit` 读注册表卸载表拿到上次安装目录；
2. 读 `<installDir>/install-state.json` 比较版本；
3. 新版 ≤ 旧版拒绝安装；低于 `minVersion` 拒绝；跨通道需确认；
4. 新文件暂存到 `.msp-update/pending`，写 `phase=staged`；
5. 应用退出后由独立 `updater.exe` 做改名 + 移动，旧文件进 `.msp-update/backup`；
6. 校验失败自动回滚，状态写入 `phase=rolled_back`。

**数据保全**：`userData` 里的曲库、账号、主题、服务器会话与插件数据完全不碰。

开发验证：

```bash
npm run version:set 26.12.01
npm run test:unit           # 含版本比较与决策单测
```

---

# 第三篇：开发篇

## 九、架构心智模型

### 9.1 桌面端双进程

- **主进程 `main.js`**：窗口、托盘、扫描、刮削、IPC、插件宿主、更新状态机；
- **渲染进程 `src/renderer/main.js`**：UI、事件订阅、视图注册，经 `preload.js` 白名单调用主进程；
- **构建**：`index.html` 只留骨架，esbuild 把渲染层打成 `dist/renderer.js` + `dist/app.css`；
- **隔离插件进程**：`utilityProcess`，只能经 `parentPort` 调宿主的受控能力。

### 9.2 渲染层模块

| 模块 | 职责 |
|---|---|
| `src/core/store.mjs` | 版本化状态与旧键兼容迁移 |
| `src/core/bus.mjs` | 六类事件，订阅者异常隔离 |
| `src/core/player.mjs` | 播放命令门面 |
| `src/core/view-registry.mjs` | 视图注册与生命周期 |
| `src/core/host.mjs` | `window.MSPHost`、插槽、命令表 |
| `src/core/dom-ids.mjs` | DOM id 单一来源与断言 |
| `src/lib/*.mjs` | 时间、歌词、匹配、版本纯函数 |

### 9.3 服务器进程

`msp-server/` 是**完全独立**的 Node 服务，不进 Electron 包，桌面端更新不会影响它。

## 十、文件职责地图

| 文件 / 目录 | 职责 |
|---|---|
| `index.html` | 界面骨架（无内联脚本），启动向导与设置页 |
| `main.js` | Electron 主进程，所有 IPC 与业务逻辑入口 |
| `preload.js` | contextBridge 白名单 |
| `db.js` | 桌面端 SQLite 曲库（sql.js） |
| `mpv-engine.js` | mpv 进程封装 |
| `build.mjs` | esbuild 构建 |
| `src/renderer/` | 渲染层源码 |
| `src/core/`、`src/lib/` | 状态/事件/视图/纯函数 |
| `dist/` | 构建产物（含 sourcemap） |
| `providers/registry.js` | provider 注册表 |
| `plugin-host.js` | 插件扫描、校验、权限、隔离进程 |
| `plugin-package.js` | `.mspx` 签名校验与安全安装 |
| `plugins/` | 内置插件目录 |
| `tools/plugin-pack.mjs` | 密钥生成与打包工具 |
| `update-state.js` | 安装态与更新状态机 |
| `updater/swap.cjs` | 独立替换进程 |
| `msp-server/` | 独立服务器 |
| `tests/` | 渲染层 / 插件 / 更新单测 |
| `docs/` | 本手册与架构设计文档 |

## 十一、想改什么效果 → 动哪里

| 想做什么 | 改哪里 |
|---|---|
| 改版本号 | `npm run version:set <版本>`，不要手改 index.html |
| 改界面文案 / 结构 | `index.html` |
| 改界面样式 | `src/renderer/styles/app.css`，然后 `npm run build:ui` |
| 改播放逻辑 | `src/renderer/main.js` + `mpv-engine.js` |
| 改扫描 / 刮削 | `main.js` 对应 API 区块 + `db.js` |
| 加 IPC | `main.js` 注册 → `preload.js` 暴露 → 渲染层调用 |
| 加音源 | `providers/registry.js` 注册适配器 |
| 加插件能力 | 插件目录 `plugin.json` + `main.js`，权限表在 `plugin-host.js` |
| 改在线搜歌代理 | `msp-server/src/provider-broker.js` |
| 改服务器 API | `msp-server/src/gateway.js` |
| 改更新决策 | `update-state.js` 的 `decide()` + 单测 |
| 改打包内容 | `package.json` 的 `build.files` |

## 十二、开发环境、构建与测试

```bash
npm install           # 安装依赖
npm run dev:ui        #  equivalent: npm run watch:ui，监听并构建渲染层
npx electron .        # 开发运行

npm run test:unit     # node --test tests/*.test.mjs
npm run test:smoke    # electron . --nav-test
cd msp-server && npm test
```

测试基线：渲染层 19 项、服务器 6 项全绿；`--nav-test` 输出 `ALL OK`。

## 十三、调试方法

- 渲染进程：窗口按 F12 / Ctrl+Shift+I 打开 DevTools；
- 主进程：终端输出，设置 → 运行日志（logRing）；
- 插件进程：启动日志 `[plugin-host]`，崩溃 3 次自动禁用；
- 服务器：`journalctl -u msp-server -f`，审计表在 `audit`；
- 语法检查：`node --check <文件>`；
- 启动自检：`npm run test:smoke`。

## 十四、持久化数据清单

桌面端 `userData`（`%APPDATA%\msp-music-beta`）：

| 文件 | 内容 |
|---|---|
| `music-library.db` | SQLite 曲库：tracks / scan_dirs / kv |
| `accounts.json` | 网易云 / QQ 等平台 Cookie（本地模式） |
| `server-profile.json` | 模式、地址、账号、TOFU 指纹 |
| `server-session.json` | 服务器会话（0600） |
| `plugins-state.json` | 插件启停与已授权权限 |
| `install-history.json` | 更新历史 |
| `meta-cache/` | 16 分片元数据缓存 |
| `backgrounds/` | 自定义背景 |
| `tray-prefs.json` | 托盘偏好 |

程序目录：

| 文件 | 内容 |
|---|---|
| `install-state.json` | 安装实例、版本、阶段 |
| `.msp-update/pending` | 新版本暂存 |
| `.msp-update/backup` | 旧版本备份 |

服务器 `data/`：

| 文件 | 内容 |
|---|---|
| `music-library.db` | 用户、会话、凭据、曲库、收藏、历史、审计 |
| `server.key` | 主密钥（0600，离线备份） |

**迁移规则**：缓存键带 `.v2`、破坏性结构变更升 `CACHE_VERSION`，不要静默改旧结构；旧键保留一个版本。

## 十五、验证清单

**视觉改动**：深浅主题各看一遍；自定义背景开/关；启动向导四个步骤；设置页插件分区。

**播放改动**：本地歌、在线歌各一首；上一首/下一首；随机+循环；倍速；歌词逐行高亮。

**插件改动**：manifest 校验、权限拒绝路径、隔离进程崩溃恢复、`.mspx` 签名验证。

**服务器改动**：health、登录、Range 206、签名短链、错密码 401、日志无 Cookie 明文。

**更新改动**：版本比较覆盖等同/升降级/缺字段；`phase=staged` 中断能回滚；数据目录未被触碰。

---

# 附录

## 附录 A：支持的音频格式

| 类型 | 扩展名 |
|---|---|
| 有损 | `.mp3` `.aac` `.m4a` `.ogg` `.opus` `.wma` `.mka` |
| 无损 | `.flac` `.wav` `.aiff` `.alac`(.m4a) |
| 其他 | `.cue`（整轨分轨） |

以 `main.js` 的 `SUPPORTED_EXTS` 与 mpv/FFmpeg 解码能力为准。

## 附录 B：快捷键

| 按键 | 作用 |
|---|---|
| Space | 播放 / 暂停 |
| ← / → | 上一首 / 下一首（MV 模式为快退/快进） |
| ↑ / ↓ | 音量 ±5% |
| F | 全屏播放页 |
| Ctrl+Shift+I / F12 | DevTools |

引导显示时屏蔽全部全局快捷键；输入框聚焦时不触发。

## 附录 C：术语表

| 术语 | 含义 |
|---|---|
| 主进程 / 渲染进程 | Electron 的 Node 进程 / 浏览器窗口进程 |
| preload | 渲染进程加载前注入的桥脚本，安全白名单 |
| IPC | 进程间通信 |
| `utilityProcess` | Electron 隔离子进程，插件运行容器 |
| provider | 音源适配器，统一 search / resolveStream / lyrics |
| `.mspx` | 带签名的插件 zip 包 |
| TOFU | Trust On First Use，首次连接记住服务器指纹 |
| Range 流 | HTTP 206 分段传输，支持拖动进度 |
| userData | Electron 应用数据目录 |

---

## 免责声明与开源声明

- 本软件仅供学习与个人音乐管理使用；
- 在线音源版权归原平台及权利人所有，VIP / 无版权内容无法播放，请支持正版；
- 账号登录在平台官方页面完成，本软件不获取、不上传平台账号密码；
- 本项目采用 **GPL-3.0** 开源协议，详见根目录 [LICENSE](../LICENSE)；
- 当前处于 Beta 阶段，欢迎 Issue / Pull Request。

*— 本手册基于 v26.11.28 实际代码编写。*
