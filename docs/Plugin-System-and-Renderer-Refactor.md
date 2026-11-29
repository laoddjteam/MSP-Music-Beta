# MSP Music-Beta 插件系统 与 渲染层重构 设计方案

> 版本：v1.0　编写日期：2026-11-29
> 适用代码基线：`bdb4d9a feat: ship MSP Music-Beta 26.11.28`（v26.11.28）
> 本文档包含四件互相咬合的事：
> 1. **插件系统**（第三部分）——让第三方能扩展音源、歌词、DSP、UI、主题；
> 2. **渲染层重构**（第二部分）——`index.html` 18397 行的单体文件如何解开，**它不是选修课，而是插件系统的前置条件**；
> 3. **服务器端**（第四部分，2026-11-29 增补）——输入 IP/域名 + 账户密码登录后远程取曲库、搜歌、听歌，与插件系统共用同一套 provider / bus / 权限契约；
> 4. **安装包自检测与原位更新**（第五部分，2026-11-29 增补）——用户每次双击新安装包时，自动识别“已安装”并在原目录升级，同时保住曲库、账号、插件与服务器连接。
>
> 读完本文你应该能回答五个问题：为什么要拆、按什么顺序拆、拆到什么程度就够用、服务器怎么接进来、新安装包怎么自动更新而不弄丢数据。

---

## 目录

- [0. 一页纸结论](#0-一页纸结论)
- [1. 现状快照（实测数据）](#1-现状快照实测数据)
- [2. 第一部分：为什么现在的架构长不出插件](#2-第一部分为什么现在的架构长不出插件)
- [3. 第二部分：渲染层重构（index.html 解耦）](#3-第二部分渲染层重构indexhtml-解耦)
  - [3.1 问题清单](#31-问题清单)
  - [3.2 方案对比：四条路怎么选](#32-方案对比四条路怎么选)
  - [3.3 推荐路线总览](#33-推荐路线总览)
  - [3.4 P0：构建管线（半天）](#34-p0构建管线半天)
  - [3.5 P1：搬运纯函数（1–2 天）](#35-p1搬运纯函数12-天)
  - [3.6 P2：状态与事件总线（3–5 天）](#36-p2状态与事件总线35-天)
  - [3.7 P3：视图模块化（1–2 周）](#37-p3视图模块化12-周)
  - [3.8 P4：插槽与插件边界（2–4 天）](#38-p4插槽与插件边界24-天)
  - [3.9 绕行路线 X / Y](#39-绕行路线-x--y)
  - [3.10 关键坑与规避](#310-关键坑与规避)
  - [3.11 回归门与度量](#311-回归门与度量)
- [4. 第三部分：插件系统设计](#4-第三部分插件系统设计)
  - [4.1 目标与非目标](#41-目标与非目标)
  - [4.2 扩展点矩阵](#42-扩展点矩阵)
  - [4.3 运行时方案比较](#43-运行时方案比较)
  - [4.4 整体架构](#44-整体架构)
  - [4.5 目录结构与插件包格式](#45-目录结构与插件包格式)
  - [4.6 manifest 规范](#46-manifest-规范)
  - [4.7 权限模型](#47-权限模型)
  - [4.8 生命周期](#48-生命周期)
  - [4.9 通信协议](#49-通信协议)
  - [4.10 插件 API（ctx）参考](#410-插件-apictx参考)
  - [4.11 UI 挂载与插槽](#411-ui-挂载与插槽)
  - [4.12 DSP 合并策略](#412-dsp-合并策略)
  - [4.13 音源接入（SourceProvider 契约）](#413-音源接入sourceprovider-契约)
  - [4.14 LAN 路由扩展（已废止，由服务器取代）](#414-lan-路由扩展已废止由服务器取代)
  - [4.15 存储隔离](#415-存储隔离)
  - [4.16 安全模型（含诚实说明）](#416-安全模型含诚实说明)
  - [4.17 错误处理与降级](#417-错误处理与降级)
  - [4.18 打包、签名与分发](#418-打包签名与分发)
- [5. 第四部分：服务器端方案（远程登录与曲库服务）](#5-第四部分服务器端方案远程登录与曲库服务)
  - [5.1 需求边界、删除清单与两条红线](#51-需求边界删除清单与两条红线)
  - [5.2 两种模式，一个服务器](#52-两种模式一个服务器)
  - [5.3 总体架构](#53-总体架构)
  - [5.4 双层身份：MSP 账号与音乐平台账号](#54-双层身份msp-账号与音乐平台账号)
  - [5.5 登录、会话与凭据保管](#55-登录会话与凭据保管)
  - [5.6 HTTP API 与事件契约](#56-http-api-与事件契约)
  - [5.7 客户端改造：首次启动二选一](#57-客户端改造首次启动二选一)
  - [5.8 数据模型与迁移](#58-数据模型与迁移)
  - [5.9 安全基线](#59-安全基线)
  - [5.10 部署、域名与运维](#510-部署域名与运维)
    - [5.10.1 Linux 落地清单](#5101-linux-落地清单)
  - [5.11 与插件系统 / 渲染层重构的咬合](#511-与插件系统--渲染层重构的咬合)
  - [5.12 分期路线与验收](#512-分期路线与验收)
  - [5.13 明确不做的事](#513-明确不做的事)
  - [5.14 当前实现状态](#514-当前实现状态)
- [6. 第五部分：安装包自检测与原位更新](#6-第五部分安装包自检测与原位更新)
  - [6.1 需求、边界与一条底线](#61-需求边界与一条底线)
  - [6.2 现状：为什么现在做不到](#62-现状为什么现在做不到)
  - [6.3 总体设计：安装态记录 + 版本决策 + 原位替换](#63-总体设计安装态记录--版本决策--原位替换)
  - [6.4 安装态文件格式与存放位置](#64-安装态文件格式与存放位置)
  - [6.5 NSIS 安装器改造（Windows）](#65-nsis-安装器改造windows)
  - [6.6 更新执行器与回滚](#66-更新执行器与回滚)
  - [6.7 数据保全清单](#67-数据保全清单)
  - [6.8 版本比较与通道策略](#68-版本比较与通道策略)
  - [6.9 校验、签名与失败处理](#69-校验签名与失败处理)
  - [6.10 便携版与 Linux 的处理](#610-便携版与-linux-的处理)
  - [6.11 与服务器 / 插件系统的咬合](#611-与服务器--插件系统的咬合)
  - [6.12 分期与验收](#612-分期与验收)
- [7. 第六部分：路线图与工时](#7-第六部分路线图与工时)
- [8. 第七部分：验收指标](#8-第七部分验收指标)
- [附录 A：文件清单](#附录-a文件清单)
- [附录 B：术语表](#附录-b术语表)

---

## 0. 一页纸结论

| 问题 | 结论 |
|---|---|
| 要不要重写渲染层？ | **不要重写**。10.5k 行代码包在一个 IIFE 里，是"巨型函数"而不是"全局变量泥潭"，可以原地拆，不需要推倒。 |
| 最大的技术坑是什么？ | `main.js:3420` 的 `loadFile('index.html')` 让页面 origin 是 `file://`，**ES module 会被 CORS 拦死**。必须用 esbuild 打成 IIFE，或者改 `app://` 自定义协议。 |
| 拆的顺序？ | 纯函数 → 状态/事件 → 视图 → 插槽。**风险从低到高，收益也从前到后**。 |
| 插件系统怎么落地？ | 「统一 manifest + 三种运行时」：声明式（默认、绝对安全）、隔离进程（抓取/转码）、沙箱 UI（iframe/Shadow DOM）。**不要 WebExtension MV3**。 |
| 插件最该先支持什么？ | **歌词/元数据源**（★5/难度低），其次音源 provider 契约（★5/中）。UI 插件最后做。 |
| 总工期？ | 渲染层+插件一个人约 **4–5 周**；**3 周**可到"第三方能写第一个插件"。服务器另见 §5.12，约 **3–4 周**可到可用。 |
| 服务器怎么接？ | **局域网互通整条删掉**（`lan-server.js`、配对码、UDP 发现、7 条 `lan:*` IPC、相关设置页与 `msp_lan_peer_tokens`）。改为独立 `msp-server` + **MSP 账号登录（scrypt + 短期 access token + 轮换 refresh token）**；首次启动让用户二选一：**连接服务器**或**本地使用**。平台账号只在服务端用 QR/短信登录，Cookie 加密落盘，**绝不把平台密码提交到服务器**。 |
| 每步怎么验证？ | `main.js` 里已有一个 `--nav-test` 自测分支（自动点 16 个入口并收集 `window.onerror`），**这就是现成的冒烟测试**，每阶段必须 `ALL OK`；服务器另需 §5.12 的 S0–S4 门。 |

---

## 1. 现状快照（实测数据）

这一节是后续所有估算的依据，全部为实测（可用文末命令复现）。

### 1.1 代码规模

| 文件 | 行数 | 体积 | 职责 |
|---|---:|---:|---|
| `index.html` | **18,397** | 875 KB | 渲染层全部：样式 + 结构 + 10.5k 行 JS |
| `main.js` | 4,563 | 188 KB | 主进程全部：窗口、扫描、刮削、四大音源、IPC |
| `lan-server.js` | 521 | — | 局域网 HTTP API + 发现 |
| `mpv-engine.js` | 480 | — | mpv 子进程 + IPC 管道 + DSP 链 |
| `db.js` | 341 | — | SQLite（sql.js）曲库 |
| `preload.js` | 241 | — | `contextBridge` 暴露 103 个方法 |
| `login-preload.js` | 61 | — | 登录窗口专用 |
| `ui-shell.css` | 1,610 | — | 外壳/主题覆盖 |

### 1.2 关键计数

| 指标 | 实测值 | 说明 |
|---|---:|---|
| `ipcMain.handle/on` | **103** | 扁平、无命名空间、无权限、无版本 |
| `preload` 暴露方法 | **103** | 与 IPC 一一对应（`webContents.send` 不计） |
| `<main id="*-view">` | **16** | 视图靠 CSS 显隐切换，不是组件挂载 |
| `function` 定义（渲染层） | **411** | 平均 25 行/个 |
| `$('id')` 调用 | **702** | 605 个唯一 id，全靠字符串耦合 |
| IIFE 内顶层 `var/let/const` | **712** | 拆文件后必须显式传依赖 |
| `localStorage.` 直接调用 | **72** | 无单一入口，插件无法订阅/迁移 |
| `addEventListener` | **350** | 全部裸挂，无统一解绑 |
| `dispatchEvent` | **1** | 实质上**没有事件机制** |
| `onclick=""` 内联绑定 | 0 | 这点做得对 |
| Tailwind | CDN 远程 | `index.html:8`，断网即无样式 |

### 1.3 16 个视图

```
home-view          playlist-view      bili-view          bili-creative-view
bili-coinlog-view  bili-fav-view      search-view        album-view
recommend-view     recent-view        history-view       favorites-view
audio-view         tune-view          player-view        settings-view
```

注意：视图之间不是互斥的（`player-view` 可与其它视图叠加），`bili-*` 四个是 B 站专属子页面且有共享状态。**这套"视图"本质是 CSS 显隐面板，不是路由。**

### 1.4 13 个 localStorage 键

```
hermes-favorites        hermes-fav-online       hermes-music-dirs
hermes-recent           msp-bg-image            msp-close-pref
msp-dock-collapsed      msp-lg-enabled          msp-player-layout
msp-shuffle-scope       msp-sidebar-collapsed   msp_bp_cfg
msp_lan_peer_tokens
```

再加上 userData 下的 `accounts.json`、托盘偏好 JSON、LAN 配置 JSON（`lan-config.json` / `lan-paired.json`，**新方案中要删除**），以及 SQLite 曲库——**状态分散在 4 个层次**，这是插件系统最大的隐性成本。`msp_lan_peer_tokens` 随局域网互通一起移除，不再迁移到新版 store。

### 1.5 渲染层骨架（关键行号）

| 位置 | 内容 |
|---|---|
| `index.html:8` | `<script src="https://cdn.tailwindcss.com"></script>` |
| `index.html:9-5364` | `<style>` 全部样式（5.3k 行） |
| `index.html:5368-5383` | 一小段 `<script>`（16 行，早期逻辑） |
| `index.html:5434` 起 | `#sidebar-nav` 侧栏 |
| `index.html:5435-5477` | 7 个导航按钮 `nav-home/nav-bili/nav-playlist/nav-album/nav-favorites/nav-audio/nav-tune` |
| `index.html:5496` | `settings-btn`（在侧栏 footer） |
| **`index.html:7912`** | `(function(){ 'use strict'; ... })();` 主脚本开始 |
| `index.html:7918` | `const $ = (id) => document.getElementById(id);` |
| `index.html:14919` | `const navBtns = { home, playlist, album, favorites, bili, audio, tune, settings }` |
| `index.html:14932` | `const SB_NAV_KEYS = ['home','bili','playlist','album','favorites','audio','tune']` |
| **`index.html:18392`** | 主 IIFE 结束 |
| `index.html:18395-18397` | ⚠️ 重复的 `</script></body></html>`（历史拼接残留） |

### 1.6 主进程关键行号

| 位置 | 内容 |
|---|---|
| `main.js:12-20` | require 依赖 + `./mpv-engine` `./lan-server` `./db`（`./lan-server` 及下方 LAN IPC 在服务器方案中**整体删除**） |
| `main.js:63-129` | 日志系统：劫持 `console.*` 进 `logRing`（上限 2000），`log-subscribe` / `log-clear` IPC |
| `main.js:141` | `IS_DEV` 判定（`--dev` 或 `NODE_ENV=development`） |
| `main.js:527` | `MusicMetaFetcher`：刮削优先级 QQ→网易→MusicBrainz/CAA→LRCLIB |
| `main.js:1229` / `1731` / `2252` / `2414` | `NeteaseAPI` / `QQAPI` / `KugouAPI` / `BilibiliAPI`（硬编码单例） |
| `main.js:3397` | `createWindow()` |
| `main.js:3409-3414` | `webPreferences`: `preload`, `nodeIntegration:false`, `contextIsolation:true`, `webSecurity:true` |
| `main.js:3420` | `mainWindow.loadFile('index.html')` ← **file:// origin 的根源** |
| `main.js:3434-3461` | `--nav-test` 自测分支（点 16 个入口收集 `window.onerror`，通过返回 `ALL OK`，见 §3.11） |
| `main.js:3540-4348` | IPC 主体（窗口 3540 / 配置 3572 / 扫描 3678 / **LAN 3770：整段删除** / 引擎 3880 / 硬件音量 4109 / 音源 4119） |
| `main.js:4443+` | `fs-list` / `fs-mkdir` / `fs-rename` / `fs-delete` |
| `main.js:4489+` | 应用生命周期：`app.whenReady()` → `db.init` → `createWindow` → `protocol.handle('bilistream'/'audiostream')` |

---

## 2. 第一部分：为什么现在的架构长不出插件

把"加一个音源"作为标尺，今天是这样的：

```
① 在 main.js 写一个 class XxxAPI（约 300-600 行）
② 加 8 个左右 ipcMain.handle('xxx-…')
③ 改 preload.js 补 8 个 invoke 包装
④ 改 index.html：设置页账号区 + 搜索源选择 + 歌词来源 + 状态展示
⑤ 改 UI 的 provider 判断分支（散落在 3-4 个函数里）
⑥ 改扫描/刮削流程里的优先级链
```

一处扩展要动 **4 个文件、十几个位置**，且没有任何一处是"契约"——全是约定俗成的字面量。这带来五个结构性问题：

| # | 问题 | 具体表现 | 对插件的影响 |
|---|---|---|---|
| 1 | **没有扩展点** | 音源是 `class` 单例，直接 `new` 在模块作用域；没有注册表 | 插件无法"注册"任何东西，只能改宿主源码 |
| 2 | **能力通道扁平** | 103 条 IPC 一一对应暴露给渲染层，没有权限概念 | 要么全给（等于给插件整个 app 的能力），要么不给（插件无用） |
| 3 | **渲染层是单体** | 10.5k 行单 IIFE，视图靠 CSS 显隐 | 插件没有 UI 的家；宿主也无法给插件"一块地" |
| 4 | **状态无入口** | 72 处 `localStorage` + 3 个 JSON + SQLite | 插件看不到"收藏变了"，也存不了自己的状态 |
| 5 | **无事件** | `dispatchEvent` 仅 1 次，350 个监听各自为战 | 插件无法挂 `track-change` / `lyric-line` 这类钩子 |

**结论**：插件系统的工程量，80% 不在"插件加载器"，而在"把宿主改造成有契约的样子"。所以本文把 `index.html` 重构放在插件系统之前——不是排版顺序问题，是依赖顺序问题。

---

## 3. 第二部分：渲染层重构（index.html 解耦）

### 3.1 问题清单

`index.html` 的 18397 行里，真正"坏"的不是长度，是这六件事：

**P1｜物理不可拆分。** 一个文件里塞了样式、DOM、业务逻辑。改一行歌词解析，diff 里出现的是一个 875KB 的文件，code review 和 `git blame` 都失效。

**P2｜ES module 被 `file://` 锁死。** 这是最硬的限制。`loadFile()` 让页面 origin 是 `file://`，浏览器对 `file://` 的 module script 一律按 CORS 失败处理：

```
Access to script at 'file:///.../src/renderer/main.js' from origin 'null'
has been blocked by CORS policy: Cross origin requests are only supported
for protocol schemes: http, data, isolated-app, chrome-extension, chrome,
https, chrome-untrusted.
```

所以"加个 `<script type="module">`"这条路**直接不通**，必须先解决运行形态。

**P3｜605 个 id 靠字符串耦合。** `$('lyric-container')` 这类调用 702 次。拆文件后，拼错一个 id 是运行时静默 `null`，不是编译错误。

**P4｜状态没有单一真源。** 72 处直写 `localStorage`，没有序列化层、没有版本、没有迁移、没有变更通知。

**P5｜没有生命周期。** 视图切换只是 `classList` 切换；350 个 `addEventListener` 挂了不摘；`beforeunload` 里只清 1 个监听。

**P6｜外部依赖联网。** `index.html:8` 的 Tailwind CDN：断网无样式、首屏多一次 400KB 请求、版本不可控。

**顺带两个小 bug：**
- `index.html:18395-18397` 重复了 `</script></body></html>`，浏览器容错吞掉了，但说明历史上做过脚本拼接，应清理。
- `IS_DEV` 在 `main.js:141` 定义了，但没有在 `createWindow` 里据此 `openDevTools()`，开发体验浪费。

### 3.2 方案对比：四条路怎么选

| 方案 | 做法 | 改动量 | 能否用 ES module | 能否 sourcemap | 风险 | 结论 |
|---|---|---|---|---|---|---|
| **A. esbuild 打 IIFE** | 源码拆到 `src/`，esbuild 打成单文件 `dist/renderer.js`，`index.html` 只留一个 `<script src>` | 小 | ❌（但**不需要**，IIFE 内可用 import 语法，打包期解析） | ✅ | 低 | ✅ **推荐** |
| **B. 注册 `app://` 协议** | `protocol.handle('app', …)` + `loadURL('app://bundle/index.html')` | 中 | ✅ | ✅ | 中（相对路径、CSP、`file://` 假设全要复核） | 可选，长期可升级到 A→B |
| **C. 局部框架化重写** | 引入 Vue/React，视图逐个改写 | 大 | ✅ | ✅ | 高 | ❌ 现在不做 |
| **D. 全量重写渲染层** | 从零写 | 极大 | ✅ | ✅ | 极高 | ❌ 明确不做 |

**为什么选 A 而不是 B：**

- **A 保留 `file://` 语义**，所有现有假设（相对路径、`loadFile`、`bilistream` 协议、CSP 现状）零变化，回归面积最小。
- 你**仍然可以用 ES module 语法**写源码——`import`/`export` 是 esbuild 在构建期解析的，产物是经典脚本。这就是 esbuild 的全部价值：**开发期模块化，运行期零依赖**。
- 产物只有一个文件，没有多请求、没有 CORS、没有缓存失效问题。缺点是没有"按需加载"，但对一个 10k 行的桌面 app 而言，一次加载 1–2MB JS 完全可接受（本地文件，毫秒级）。

> ⚠️ 唯一必须接受的事实：**不能 `openDevTools` 直接在 `src/` 上打断点**。解决方式是开 `sourcemap: true`，DevTools 会自动映射回 `src/` 原文件，断点体验基本等价。

### 3.3 推荐路线总览

```
P0  构建管线（半天）       → 能拆文件了，行为零变化
P1  纯函数外链（1-2 天）    → -2000 行，零 DOM 依赖，可单测
P2  状态 + 总线（3-5 天）   → 插件系统真正的前提
P3  视图模块化（1-2 周）    → 每个视图一个文件 + mount/unmount
P4  插槽 + 插件边界（2-4 天）→ 插件有家了
```

每一阶段都**可独立发布**，都不改变用户可见行为（P4 之前）。**不要并行做 P3 和 P4**——P4 的插槽要挂在 P3 产出的视图结构上。

### 3.4 P0：构建管线（半天）

**目标**：把 `index.html:7912-18392` 的整个 IIFE 原样搬进 `src/renderer/main.js`，用 esbuild 打成 `dist/renderer.js`，页面行为完全不变。

#### 3.4.1 目录

```
src/
  renderer/
    main.js            ← 从 index.html 搬来的 IIFE 主体（暂时原样）
    styles/
      app.css           ← 从 <style> 搬来的 5.3k 行
dist/
  renderer.js          ← 构建产物（.gitignore）
  renderer.js.map      ← 只在 dev 构建产出
build.mjs              ← 构建脚本
```

#### 3.4.2 `build.mjs`

```js
// build.mjs —— 零配置依赖，只用 esbuild
import * as esbuild from 'esbuild';
import { rmSync } from 'node:fs';

const dev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');

rmSync('dist', { recursive: true, force: true });

await esbuild.build({
  entryPoints: ['src/renderer/main.js'],
  bundle: true,
  format: 'iife',            // ← 关键：file:// 下唯一可用形态
  target: 'chrome128',       // Electron 33 内置 Chromium 130，留余量
  outfile: 'dist/renderer.js',
  sourcemap: dev,            // dev: 可断点回源；prod: null
  minify: !dev,
  legalComments: 'none',
  define: {
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
  },
  logLevel: 'info',
});

console.log(`[build] ${dev ? 'dev' : 'prod'} done`);
```

#### 3.4.3 `index.html` 的改动（三处）

```diff
-  <script src="https://cdn.tailwindcss.com"></script>
+  <link rel="stylesheet" href="dist/app.css">
+  <!-- Tailwind CDN 由构建期本地化，见 3.4.4 -->
...
-  <script id="renderer-main">
-    (function () {
-      'use strict';
-      /* ... 10480 行 ... */
-    })();
-  </script>
-</body>
-</html>
-</script></body></html>
+  <script src="dist/renderer.js"></script>
+</body>
+</html>
```

注意最后一行：**顺手删掉 `index.html:18395-18397` 的重复尾标签**。

#### 3.4.4 样式与 Tailwind

```js
// build.mjs 追加：把 <style> 内容与 Tailwind 一起打成一个 css
await esbuild.build({
  entryPoints: ['src/renderer/styles/app.css'],
  bundle: true,
  outfile: 'dist/app.css',
  minify: !dev,
  loader: { '.woff2': 'file', '.png': 'file' },
});
```

Tailwind 的处理有两种，按实际用量选：

| 做法 | 说明 | 推荐度 |
|---|---|---|
| **直接删掉** | 若实际只用了少量工具类（本项目 `ui-shell.css` 已经覆盖了主要外观），把用到的工具类手抄进 `app.css` | ⭐⭐⭐ 最省 |
| 本地构建 | 加 `tailwindcss` devDep + `tailwind.config.js`，`npx tailwindcss -i in.css -o dist/tw.css --minify` | ⭐⭐ |
| Play CDN 保留 | 现状 | ❌ 断网即崩，必须改 |

建议先跑一遍统计再决定：

```bash
grep -o 'class="[^"]*"' index.html | tr ' ' '\n' | grep -oE '^(flex|grid|gap-|p[xy]?-|m[xy]?-|text-|bg-|rounded|border|w-|h-)' | sort | uniq -c | sort -rn | head -20
```

#### 3.4.5 收尾

```json
// package.json scripts 追加
"build:ui": "node build.mjs",
"dev:ui": "node build.mjs --dev",
"watch:ui": "node build.mjs --dev --watch",
"start": "npm run dev:ui && electron ."
```

```js
// main.js: createWindow 内，loadFile 之前
if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
```

**验收**：`npm run build:ui && npx electron . --nav-test` → `ALL OK`；`index.html` 从 18397 行降到约 7930 行；功能零差异。

**风险**：极低。唯一的坑是 IIFE 顶部若有 `document.currentScript` 或相对路径拼接会变，实测本项目没有。

---

### 3.5 P1：搬运纯函数（1–2 天）

**目标**：把**零 DOM 依赖、零状态依赖**的逻辑搬出去。这一阶段不碰任何交互，纯搬运 + 补 `export`。

#### 3.5.1 目标模块

| 新文件 | 从 index.html 搬什么 | 预估行数 | 备注 |
|---|---|---:|---|
| `src/lib/lrc.js` | LRC 解析、逐行时间轴、翻译对齐、简繁转换（`opencc-js` 已在依赖里） | 400–600 | 最值得单测的一块 |
| `src/lib/match.js` | `diceSimilarity`、`normalizeForMatch`、候选打分、歌手/歌名边界猜测 | 250–400 | 刮削准确率的命门 |
| `src/lib/time.js` | `fmtTime`、`fmtDuration`、CUE 时间换算、相对时间 | 60–120 | — |
| `src/lib/cue.js` | CUE 分轨解析 | 100–200 | 边缘功能，但完全独立 |
| `src/lib/text.js` | 文件名兜底、`artist - title` 拆分、拼音首字母 | 150–250 | — |
| `src/lib/format.js` | 数字/字节/比特率格式化 | 50–100 | — |

**为什么先动这些**：它们是"叶子节点"——不调用 `$()`、不读全局状态、不挂监听。搬错的风险是可被静态发现的（构建报未定义变量），而不是用户点了才炸。

#### 3.5.2 契约形态

```js
// src/lib/time.js
export function fmtTime(sec) { /* ... */ }
export function fmtDuration(sec) { /* ... */ }
```

```js
// src/renderer/main.js 顶部
import { fmtTime, fmtDuration } from '../lib/time.js';
```

**这一步会暴露出"隐式依赖"**：很多函数你以为纯，其实内部读了 `state.currentTrack`。遇到这种情况**不要急着传参**，先把它记为 `TODO(P2)`，留在原位等状态层抽好再搬——搬一半的东西比不搬更糟。

#### 3.5.3 顺手加单测（可选但强烈建议）

```bash
npm i -D vitest
npx vitest run
```

```js
// tests/lrc.test.js
import { test, expect } from 'vitest';
import { parseLrc } from '../src/lib/lrc.js';

test('解析带毫秒的 LRC', () => {
  const r = parseLrc('[00:12.34]第一行\n[00:15.60]第二行');
  expect(r).toHaveLength(2);
  expect(r[0].time).toBeCloseTo(12.34);
});
```

`--nav-test` 只能证明"没崩"，单测才能证明"算对了"。歌词解析和刮削打分这类纯逻辑，值得这 30 分钟。

**验收**：`index.html` < 16000 行；`--nav-test` 全绿；新增但未使用的导出 = 0。

---

### 3.6 P2：状态与事件总线（3–5 天）

> **这是整个计划里最关键的一步。** 没有它，插件系统只能靠"偷偷读 DOM"，那才是真正的死路。

#### 3.6.1 `src/core/store.js`：收口 72 处 localStorage

现状：13 个键散写在 72 处，读写裸调 `localStorage.getItem/setItem`，存的是零散 JSON，没有版本号，没有迁移，改结构就得写兼容分支。

目标形态：

```js
// src/core/store.js
const SCHEMA_VERSION = 2;
const PREFIX = 'msp.';
const LEGACY = {
  'hermes-favorites': 'favorites',
  'hermes-recent': 'recent',
  'hermes-music-dirs': 'musicDirs',
  'hermes-fav-online': 'favoritesOnline',
  'msp-bg-image': 'background',
  'msp-close-pref': 'closePref',
  'msp-dock-collapsed': 'dockCollapsed',
  'msp-lg-enabled': 'lyricsGrouped',
  'msp-player-layout': 'playerLayout',
  'msp-shuffle-scope': 'shuffleScope',
  'msp-sidebar-collapsed': 'sidebarCollapsed',
  'msp_bp_cfg': 'bufferProfile',
  // 'msp_lan_peer_tokens' 不迁移：局域网互通已删除，旧键直接忽略
};

// 新增：首次启动模式与服务器档案（无旧键，默认 local）
const DEFAULTS = { appMode: 'local', serverProfile: null, servers: [] };

const listeners = new Map();
let state = {};

export function init() {
  migrate();
  state = { ...DEFAULTS, ...loadAll() };
}

export function get(key) { return state[key]; }

export function set(key, value) {
  if (Object.is(state[key], value)) return;
  state[key] = value;
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
  emit(key, value);
}

export function subscribe(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key).delete(fn);   // 返回取消函数
}

function emit(key, value) {
  for (const fn of listeners.get(key) ?? []) {
    try { fn(value); } catch (e) { console.error(`[store] listener for ${key}`, e); }
  }
}
```

**迁移策略（关键）**：

```js
function migrate() {
  const v = Number(localStorage.getItem(PREFIX + '__v') || 0);
  if (v >= SCHEMA_VERSION) return;

  if (v < 1) {
    // v0 → v1：旧裸键 → 带前缀的统一结构
    for (const [legacy, key] of Object.entries(LEGACY)) {
      const raw = localStorage.getItem(legacy);
      if (raw == null) continue;
      try { localStorage.setItem(PREFIX + key, raw); } catch {}
      // 不删旧键：允许用户回退到旧版本一次
    }
  }
  if (v < 2) {
    // 未来结构变更写这里
  }
  localStorage.setItem(PREFIX + '__v', String(SCHEMA_VERSION));
}
```

> 迁移必须**幂等 + 保留旧键一个版本**。用户从 v26.11.28 升级后回滚到旧版，不应该丢收藏。

**改造方式**：不要一次性全改。给 `localStorage` 加一个 dev 期哨兵，谁在直写就 `console.warn` 报调用栈，然后逐个消灭：

```js
if (IS_DEV && !window.__MSP_IN_STORE) {
  const raw = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    console.warn('[store] 绕过 store 的直写:', k, new Error().stack);
    return raw.call(this, k, v);
  };
}
```

**完成标准**：`grep -c "localStorage\." src/renderer` → 0（除 `store.js`）。

#### 3.6.2 `src/core/bus.js`：先埋 6 个事件

现状 `dispatchEvent` 只有 1 次——等于没有事件系统。但**不要设计一个大而全的事件框架**，先埋这 6 个高频点，它们覆盖了 90% 的插件需求：

| 事件 | payload | 触发点 | 谁需要 |
|---|---|---|---|
| `track:change` | `{ track, index, source }` | 播放器切歌、双击列表项 | 歌词插件、Scrobble、通知 |
| `play:state` | `{ playing, trackId }` | 播放/暂停/停止 | UI 插件、Discord RPC |
| `library:scan-progress` | `{ done, total, phase }` | `scan-folder` 进度回传 | 进度展示、索引插件 |
| `lyric:line` | `{ index, text, time }` | LRC 高亮推进 | 翻译插件、可视化 |
| `theme:change` | `{ theme }` | 主题切换 | 主题插件 |
| `view:change` | `{ view, prev }` | `setActiveNav` | 埋点、UI 插件挂载时机 |

```js
// src/core/bus.js
const handlers = new Map();

export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event)?.delete(fn);
}

export function emit(event, payload) {
  for (const fn of handlers.get(event) ?? []) {
    try { fn(payload); } catch (e) { console.error(`[bus] ${event}`, e); }
  }
  // 转发给插件宿主（P4 接入），插件拿到的事件名带命名空间
  if (window.MSPHostBus) window.MSPHostBus(event, payload);
}
```

**注意同步/异步**：`emit` 里逐个调用，一个插件抛错不能影响其他插件——所以每个调用都包 `try/catch`，这是硬要求，不是可选项。

**改造方式**：在现有函数体里加一行 `bus.emit(...)`，**先不删原有调用**。等 P3 视图拆完后，再回头删掉直连。

#### 3.6.3 `src/core/player.js`：包住播放控制

现在播放逻辑分散在 `index.html` 的多个函数里（播放、暂停、seek、音量、DSP、设备切换），并且直接调 `window.electronAPI.engineXxx`。

```js
// src/core/player.js
import { bus } from './bus.js';

export const player = {
  async play(track, { index } = {}) {
    await window.electronAPI.enginePlay(track.filePath);
    this._current = track;
    bus.emit('track:change', { track, index, source: 'local' });
    bus.emit('play:state', { playing: true, trackId: track.id });
  },
  async pause() { /* ... */ },
  async seek(t) { /* ... */ },
  async setVolume(v) { /* ... */ },
  async setDsp(patch) { /* 见 §4.12 */ },
  get current() { return this._current; },
  get state() { return this._state; },
};
```

**收益**：视图不再知道 `engineXxx` 存在；插件通过 `ctx.player.on(...)` 观察，通过 `ctx.player.control(...)`（受权限约束）控制。

**完成标准**：`index.html`（此时已改名定位）< 12000 行；`localStorage` 直调 0；`bus.emit` 至少 6 个事件已发出且能被 `console` 观察。

---

### 3.7 P3：视图模块化（1–2 周）

#### 3.7.1 视图契约

```js
// src/views/favorites.js
export default {
  id: 'favorites',
  /** 只在首次显示时调用 */
  async mount(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.offBus = ctx.bus.on('track:change', () => this.refresh());
    this.onClick = (e) => this.handleClick(e);
    el.addEventListener('click', this.onClick);
    await this.refresh();
  },
  /** 每次切入时调用（可选，比 mount 便宜） */
  activate() {},
  /** 每次切出时调用（可选） */
  deactivate() {},
  /** 卸载：必须摘掉所有监听 */
  unmount() {
    this.offBus?.();
    this.el.removeEventListener('click', this.onClick);
    this.el = null;
  },
};
```

`ctx` 就是宿主的门面：

```js
const ctx = {
  bus, store, player,            // 核心
  api: window.electronAPI,       // 受控的宿主能力
  ui: { toast, confirm, modal }, // 通用 UI
  lib: { lrc, match, time },     // P1 搬出的纯函数
};
```

#### 3.7.2 注册表与挂载器

```js
// src/views/index.js
import home from './home.js';
import playlist from './playlist.js';
// ... 其余 14 个

export const views = new Map(
  [home, playlist, album, favorites, audio, tune, player, settings,
   search, recommend, recent, history, bili, biliCreative, biliCoinlog, biliFav]
    .map(v => [v.id, v])
);
```

```js
// src/core/viewport.js
export const viewport = {
  _active: null,
  _mounted: new Map(),

  async show(id, ctx) {
    const view = views.get(id);
    if (!view) return console.warn('[viewport] 未注册视图', id);

    // 1. 切 CSS（沿用现有 class 机制，零回归）
    if (this._active) views.get(this._active)?.deactivate?.();
    document.querySelectorAll('main[id$="-view"]').forEach(el => {
      el.classList.toggle('hidden', el.id !== id + '-view');
    });

    // 2. 首次挂载
    if (!this._mounted.has(id)) {
      const el = document.getElementById(id + '-view');
      await view.mount(el, ctx);
      this._mounted.set(id, view);
    }
    view.activate?.();
    this._active = id;
    ctx.bus.emit('view:change', { view: id });
  },
};
```

> **注意**：`mount` 是懒加载（首次进入才挂），这能显著改善启动时间——现在 16 个视图的 DOM 全在首屏，每个视图的初始化都在启动时竞争主线程。

#### 3.7.3 导航动态化

现状 `index.html:14919`：

```js
const navBtns = { home, playlist, album, favorites, bili, audio, tune, settings };
const SB_NAV_KEYS = ['home','bili','playlist','album','favorites','audio','tune'];
```

改成：

```js
// src/core/nav.js
const items = new Map();   // key -> { key, title, icon, el }

export function registerNavItem({ key, title, icon, order = 100 }) {
  // 创建按钮，插入 #sidebar-nav（按 order 排序）
  // 绑定点击 → viewport.show(key)
  // 返回卸载函数（P4 插件用）
}

export function setActiveNav(key) { /* 原实现，改为查 Map */ }
```

`index.html:14932` 的 `SB_NAV_KEYS` 改成 `() => [...items.keys()]`。

**关键**：`positionNavIndicator(key)` 的逻辑（取按钮 `offsetTop`/`offsetHeight` 算指示条位置）**一行都不用改**，它只需要"能按 key 找到按钮"。这是这套方案的一个便宜之处——导航是从对象改 Map，不是重写。

#### 3.7.4 顺手做的两件小事

1. **`dom-ids.js` 常量表**（可选但推荐）：`export const ID = { lyric: 'lyric-container', ... }`，配合 dev 期校验代理：
   ```js
   export const $ = IS_DEV
     ? (id) => {
         const el = document.getElementById(id);
         if (!el && !document.querySelector(`#${id}`)) console.warn('[dom] 找不到', id);
         return el;
       }
     : (id) => document.getElementById(id);
   ```
   605 个 id 的拼写错误会立刻在控制台暴露，而不是静默 `null` 后引发 `Cannot read properties of null`。
2. **`bootstrap()` 统一入口**：现在 IIFE 末尾的初始化调用是散着的。抽成一个显式入口，保证 DOM 就绪后才跑：
   ```js
   // src/renderer/main.js
   function bootstrap() {
     store.init();
     registerCoreNav();
     viewport.show(location.hash ? location.hash.slice(1) : 'home', ctx);
     refreshLibrary();
   }
   document.readyState === 'loading'
     ? document.addEventListener('DOMContentLoaded', bootstrap, { once: true })
     : bootstrap();
   ```
   这条解决了 §3.10 的坑 #3。

**验收**：新增一个视图 = 在 `src/views/` 加一个文件 + `views/index.js` 加一行，**不碰 `index.html`**。

---

### 3.8 P4：插槽与插件边界（2–4 天）

**目标**：给插件留出 6 个"能挂东西"的位置，且**永远不与宿主的 605 个 id 冲突**。

| 插槽 | 宿主位置 | 容器类型 | 插件典型用途 |
|---|---|---|---|
| `sidebar:bottom` | `#sidebar-nav` 末尾（`settings-btn` 之前） | 空 `div` | 插件入口、状态角标 |
| `player:right` | 底部播放条右侧 | Shadow DOM | 可视化、RPC 状态 |
| `queue:tab` | 播放队列面板标签区 | 空 `div` | 新队列视图 |
| `settings:section` | 设置页菜单末尾 | 空 `div` | 插件配置界面 |
| `track:context-menu` | 歌曲行右键菜单 | 菜单项数组 | "用 X 刮削"、"发送到 Y" |
| `fullscreen:overlay` | 全屏播放页浮层 | Shadow DOM | 歌词特效、频谱 |

宿主 API 只有三个：

```js
window.MSPHost = {
  /** 注册整页视图（iframe 沙箱） */
  registerView({ id, title, icon, url }),
  /** 注册插槽内容，返回卸载函数 */
  registerSlot(name, mount) { /* mount(hostEl) → cleanup */ },
  /** 只读/受控能力 */
  bus, store, commands,
};
```

**硬规则：插件 UI 一律在 Shadow DOM 或 iframe 内。** 宿主只给一个空容器。理由：605 个 id 和 5.3k 行样式是全局面，插件一旦能写宿主 DOM，样式污染和 id 冲突只是时间问题。

---

### 3.9 绕行路线 X / Y

如果不想等 P3（1–2 周），可以先走这两条，**立刻就能写插件**：

| 路线 | 做法 | 工期 | 上限 |
|---|---|---:|---|
| **X 外挂优先** | 插件只做「整页视图（`<main id="plugin-view-host">` + iframe）+ 侧栏项 + 命令」，主界面一行不改 | **2–3 天** | 做不了播放条嵌入、右键菜单、歌词特效 |
| **Y 局部框架化** | 宿主保持原生 DOM，只在**插件视图内部**允许 Preact(3KB)/Vue(40KB)，宿主仍提供 slot | 3–5 天 | 插件侧体验接近现代框架，宿主仍受限 |

> **建议：X + Y 组合作为 P1 交付**（立刻能写插件），同时并行推进 P2（store/bus）——因为无论走哪条路，插件都要事件和状态，否则只能偷读 DOM，那是真正的死路。

---

### 3.10 关键坑与规避

| # | 坑 | 后果 | 规避 |
|---|---|---|---|
| 1 | **`file://` + ES module** | 白屏，控制台 CORS 报错 | esbuild `format:'iife'`；或改 `app://` 协议（见下） |
| 2 | **605 个 id 字符串耦合** | 拆文件后拼错 id，静默 `null` | `dom-ids.js` 常量 + dev 期校验 `$` |
| 3 | **`const audio = $('audio-element')` 在模块顶层** | DOM 未就绪时拿到 `null`，之后全链路失败 | 统一 `bootstrap()` 入口，见 §3.7.4 |
| 4 | **350 个监听无解绑** | 视图反复切换 → 内存泄漏 + 重复回调 | `unmount()` 是契约，不是可选；每个 `on()` 都返回取消函数 |
| 5 | **Tailwind CDN** | 断网无样式、首屏多 400KB 请求 | 本地化或删除 |
| 6 | **重复尾标签** `index.html:18395` | 现在被浏览器容错吞掉，但污染 diff | 删 |
| 7 | **没有 sourcemap** | 出错只有 `renderer.js:1:23456` | `sourcemap: dev` + `--dev` 开 DevTools |
| 8 | **拆模块后共享状态隐式传递** | "搬了一半"的函数比不搬更糟 | 见 §3.5.2：遇隐式依赖先记 `TODO(P2)` 留在原位 |

**如果将来要上 `app://` 协议（B 方案）**，骨架如下，供参考：

```js
// main.js，必须在 app.ready 之前
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

// app.whenReady() 之后
protocol.handle('app', (req) => {
  const url = new URL(req.url);            // app://bundle/index.html
  const file = path.join(__dirname, url.pathname.replace(/^\//, ''));
  // ⚠️ 必须校验路径不逃逸出 __dirname
  if (!file.startsWith(__dirname)) return new Response('forbidden', { status: 403 });
  return net.fetch(pathToFileURL(file).toString());
});
```

升级时机：等你确实需要"多入口按需加载"或"插件 UI 走 http-like 协议"时（P4 之后）。

---

### 3.11 回归门与度量

#### 3.11.1 现成的冒烟测试：`--nav-test`

`main.js:3434-3461` 的 `createWindow()` 里已经有一段自测逻辑：窗口加载后 7 秒，用 `executeJavaScript` 依次点击

```
nav-home → nav-playlist → nav-album → nav-favorites → nav-audio → nav-tune → nav-home
→ settings-btn → menu-dirs → menu-preview → menu-playback → menu-theme
→ menu-accounts → menu-about → menu-logs → nav-home
```

并收集 `window.onerror`，没问题返回 `"ALL OK"`，有问题返回错误串。

**这就是这个项目最有价值的一笔资产**——16 个入口 + 设置页 6 个面板的全覆盖冒烟测试。**每阶段收尾必须跑它**，并且后续所有重构都以"它仍然 ALL OK"为不可退让的门。

建议把它变成脚本：

```json
"test:smoke": "npm run build:ui && electron . --nav-test"
```

进一步（P2 之后）：让 `--nav-test` 额外断言 6 个 `bus` 事件各被触发过至少一次，把"事件确实发出去了"也纳入回归。

#### 3.11.2 阶段指标

| 指标 | 现在 | P0 | P2 后 | P4 后 |
|---|---:|---:|---:|---:|
| `index.html` 行数 | 18,397 | ~7,930 | < 12,000（主脚本已搬走，此列改为 `.js` 总量） | < 8,000 |
| `localStorage.` 直接调用 | 72 | 72 | **0**（只经 store） | 0 |
| `$('…')` 调用次数 | 702 | 702 | ~400 | 视图内 < 100/文件 |
| 新增视图要改的文件数 | 4 | 4 | 2 | **1（插件自己的文件）** |
| `--nav-test` | ALL OK | ALL OK | ALL OK | ALL OK |
| 冷启动到可交互 | 基线 | 略快（无 CDN） | 快（懒挂载） | 更快 |

#### 3.11.3 复现本文数据的命令

```bash
cd MSP-Music-Beta
wc -l index.html main.js preload.js db.js mpv-engine.js lan-server.js ui-shell.css
grep -c "ipcMain\.\(handle\|on\)(" main.js
grep -c "ipcRenderer\.\(invoke\|send\)(" preload.js
grep -o '<main id="[^"]*"' index.html
grep -o "localStorage\.\(getItem\|setItem\)('[^']*'" index.html | sort -u
grep -o '\$(' index.html | wc -l
grep -o "addEventListener(" index.html | wc -l
grep -c dispatchEvent index.html
```

---

## 4. 第三部分：插件系统设计

### 4.1 目标与非目标

**目标（v1）**

1. 第三方能在**不改宿主源码**的前提下，新增：歌词/元数据来源、音源、DSP 预设、一套主题、一个整页视图、几个设置项。
2. 插件**崩溃不得拖垮主程序**。
3. 插件的每一次能力调用都**可审计、可拒绝**（按 manifest 声明的权限）。
4. 一个插件写好，**升级宿主不炸**（API 版本协商）。

**非目标（v1 明确不做）**

- ❌ 插件市场 / 在线商店
- ❌ 插件间依赖与通信总线（v2 再说）
- ❌ 插件热更新（改了要重启宿主）
- ❌ 任意 Node 原生模块加载（`.node` 一律拒绝）
- ❌ 让插件接管 mpv 命令行（见 §4.12）

**判断标准**：如果一个设计不能让"LRCLIB 歌词插件"在 30 行代码内跑起来，它就太复杂了。

---

### 4.2 扩展点矩阵

按"用户价值 × 实现难度"排，**这就是路线图的依据**：

| 扩展点 | 价值 | 难度 | 需要的能力 | 建议优先级 |
|---|:--:|:--:|---|:--:|
| 歌词/元数据来源 | ★★★★★ | 低 | `http:proxy` + `lyrics:provide` | **P0** |
| 音源 / 搜索源 | ★★★★★ | 中 | `sources:provide` + `http:proxy` + 登录态 | **P1** |
| 主题 / 皮肤 | ★★★☆☆ | 低 | 无（纯声明式） | **P1** |
| 设置项 / 命令 / 快捷键 | ★★☆☆☆ | 低 | `ui:settings` | **P1** |
| DSP / 音频后处理 | ★★★☆☆ | 中 | `audio:dsp`（只能白名单滤镜片段） | **P2** |
| 整页 UI 视图 | ★★★★☆ | 高 | `ui:view`（iframe） | **P2** |
| 播放页 / 侧栏插槽 | ★★★★☆ | 高 | `ui:slot`（Shadow DOM） | **P3** |
| 服务器 API 路由 | ★★★☆☆ | 低 | `net:server` | **P3**（见 §5.11） |
| 媒体代理协议扩展 | ★★★★☆ | 中 | `net:proxy` | **P3** |
| 生命周期钩子 | ★★★☆☆ | 低 | 事件订阅（默认允许） | **P1** |

**为什么歌词源排第一**：它只需要 `GET + JSON`、不需要登录、不需要写 DOM、不需要碰音频链，却能立刻验证整条链路（manifest → 加载 → 调用 → 结果落进 UI）。**用最小风险验证最大不确定性，这是 PoC 该干的事。**

---

### 4.3 运行时方案比较

| 方案 | 名称 | 隔离 | 表达力 | 工期 | 适用 |
|---|---|---|---|---|---|
| **A** | 进程内 Node 模块 | ❌ 无 | 💯 满血 | 2–3 天 | 内置音源、开发者模式插件 |
| **B** | 渲染层 iframe 沙箱 | ✅ UI 隔离（同源策略 + `sandbox`） | 中（不能直接碰 Node） | 1–2 周 | UI 插件、主题编辑器 |
| **C** | `utilityProcess` 独立进程 + JSON-RPC | ✅ 进程隔离（崩溃不传染） | 高（完整 Node） | 1–2 周 | 抓取、转码、索引 |
| **D** | 声明式 manifest（无代码） | ✅ 绝对安全（没有可执行代码） | 低（只能组合已有能力） | 3–5 天 | 主题、DSP 预设、开放协议源（Subsonic/Navidrome/Jellyfin/WebDAV） |
| ❌ | WebExtension MV3 | — | — | — | **不推荐**：Electron 对 MV3 支持碎片化，调试体验差，收益不抵成本 |

**推荐：统一 manifest，三种运行时并存。**

```
runtime: "declarative"  →  方案 D，无代码，默认
runtime: "isolated"     →  方案 C，utilityProcess
runtime: "ui"           →  方案 B，沙箱 iframe
```

外加一条开发者通道：

```
--enable-trusted-plugins   →  方案 A，仅本地签名或开发者模式
```

**理由**：用户装一个"网易云歌词源"和装一个"随便哪个群友的插件"，风险不是一个量级。用 manifest 里的 `runtime` 字段区分，就能既给开发者自由，又不把普通用户暴露在风险里。

---

### 4.4 整体架构

```
┌──────────────────────────────────────────────────────────────┐
│  渲染进程 (index.html + dist/renderer.js)                     │
│  ┌────────────────────┐   ┌──────────────────────────────┐   │
│  │ 宿主 UI（原生 DOM） │   │ 插件 UI（iframe / Shadow）    │   │
│  └─────────┬──────────┘   └──────────────┬───────────────┘   │
│            │ window.MSPHost              │ window.MSPPlugins │
└────────────┼─────────────────────────────┼───────────────────┘
             │                             │
     ┌───────▼─────────────────────────────▼───────┐
     │             plugin-preload.js               │
     │   contextBridge: 只有 4 个方法，无 ipcRenderer │
     └───────────────────┬─────────────────────────┘
                         │ ipcRenderer.invoke('plugin:call', ...)
┌────────────────────────▼─────────────────────────────────────┐
│  主进程                                                       │
│  ┌──────────────┐   ┌──────────────┐   ┌─────────────────┐   │
│  │ plugin-host  │──▶│ 权限校验      │──▶│ capability 路由  │   │
│  │ (加载/生命周期)│   │ permission   │   │ providers/http… │   │
│  └──────┬───────┘   └──────────────┘   └─────────────────┘   │
│         │                                                     │
│    ┌────▼──────────┬──────────────┬──────────────────┐        │
│    │ declarative   │ utilityProcess│ 沙箱 UI (iframe)  │        │
│    │ (JSON, 无代码) │ (独立 Node)   │ (同源策略隔离)     │        │
│    └───────────────┴──────────────┴──────────────────┘        │
└──────────────────────────────────────────────────────────────┘
```

三条铁律：

1. **插件永远拿不到 `ipcRenderer`**。它只能通过 `plugin:call` 这一个通道说话。
2. **通道上的每一个 method 都要过权限表**，没有"默认允许"。
3. **`plugin:call` 是唯一新增的 IPC**，不再往 103 条扁平通道里加第 104 条。

---

### 4.5 目录结构与插件包格式

#### 用户插件（可写）

```
%APPDATA%\msp-music-beta\plugins\
  com.example.lrclib\
    plugin.json        ← 必需
    main.js            ← runtime=isolated 时必需
    ui\index.html      ← runtime=ui 时必需
    themes\dark.json   ← runtime=declarative 的贡献资源
    assets\…
  com.example.navidrome\
    ...
```

#### 内置插件（只读，随安装包分发）

```
<app>/plugins\
  builtin.lastfm\      ← 随 asar 打包
  builtin.subsonic\
```

**为什么用户插件不放安装目录**：安装目录在 asar 里是只读的，且升级会覆盖。用户插件必须放 `userData`，才能在升级后存活。

#### 插件包格式（`.mspx`）

```
<id>-<version>.mspx  =  zip 包
  ├─ plugin.json
  ├─ main.js / ui/ / themes/
  └─ SIGNATURE       ← 可选的 ed25519 分离签名（对 manifest 的规范化 JSON 签名）
```

安装流程：解压到临时目录 → 校验 `plugin.json`（见 §4.6）→ 校验签名（若有）→ 检查 `apiVersion` 兼容 → 原子移动到 `plugins/<id>/` → 写 `installed.json`。

---

### 4.6 manifest 规范

#### 4.6.1 完整字段表

| 字段 | 类型 | 必需 | 说明 |
|---|---|:--:|---|
| `id` | string | ✅ | 反向域名，全局唯一，`^[a-z0-9](\.[a-z0-9-]+)+$`，不可变 |
| `name` | string | ✅ | 显示名 |
| `version` | string | ✅ | semver |
| `apiVersion` | int | ✅ | 宿主插件 API 主版本，当前 `1` |
| `minAppVersion` | string | ❌ | 最低宿主版本，低于则拒绝加载 |
| `author` / `license` / `homepage` | string | ❌ | 展示与合规 |
| `description` | string | ❌ | 一句话 |
| `runtime` | enum | ✅ | `declarative` \| `isolated` \| `ui` |
| `main` | string | 条件 | `runtime=isolated` 必填，相对路径，**必须在插件目录内** |
| `ui` | string | 条件 | `runtime=ui` 必填 |
| `permissions` | string[] | ✅ | 见 §4.7，空数组也必须写 |
| `contributes` | object | ❌ | 声明"我提供什么"，见下 |
| `settings` | array | ❌ | 设置项声明（P1 实现） |

#### 4.6.2 `contributes` 子结构

```jsonc
{
  "contributes": {
    "lyricProviders": [{ "priority": 200 }],          // 歌词源
    "metaProviders":  [{ "priority": 200, "fields": ["cover", "year"] }],
    "sources":        [{ "id": "navidrome", "title": "Navidrome", "kind": "http" }],
    "themes":         [{ "id": "midnight", "title": "午夜", "file": "themes/midnight.json" }],
    "dspPresets":     [{ "id": "warm", "title": "暖声" }],
    "views":          [{ "id": "com.example.stats", "title": "统计", "icon": "chart", "order": 50 }],
    "slots":          [{ "name": "player:right", "entry": "player.html" }],
    "settings":       [{ "section": "播放", "items": [] }],
    "commands":       [{ "id": "refresh-lyrics", "title": "重抓歌词", "defaultKey": "Ctrl+Alt+L" }],
    "serverRoutes":   [{ "method": "GET", "path": "/api/plugin/stats" }]
  }
}
```

**`priority` 约定**：数值越小越先调用（同宿主现有刮削链风格，QQ→网易→MusicBrainz→LRCLIB）。插件默认 `200`，即"排在所有内建源之后"，避免抢戏。

#### 4.6.3 示例：30 行的歌词插件

```json
// plugin.json
{
  "id": "com.example.lrclib",
  "name": "LRCLIB 歌词源",
  "version": "1.0.0",
  "apiVersion": 1,
  "runtime": "isolated",
  "main": "main.js",
  "permissions": ["lyrics:provide", "http:proxy:lrclib.net"],
  "contributes": {
    "lyricProviders": [{ "priority": 150 }]
  }
}
```

```js
// main.js —— utilityProcess 内运行
const { parentPort } = process;

const handlers = {
  async 'lyrics.resolve'({ title, artist, duration }) {
    const q = new URLSearchParams({
      track_name: title, artist_name: artist, duration: String(Math.round(duration)),
    });
    const res = await ctx.http.json(`https://lrclib.net/api/get?${q}`);
    return { lrc: res.syncedLyrics ?? null, plain: res.plainLyrics ?? null, source: 'lrclib' };
  },
};

parentPort.on('message', async ({ id, method, args }) => {
  try {
    const fn = handlers[method];
    if (!fn) throw new Error(`未实现 ${method}`);
    parentPort.postMessage({ id, ok: true, value: await fn(args) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message ?? e) });
  }
});
```

宿主侧接收这样一份 `{ lrc, plain, source }`，塞进现有的歌词渲染管线——**宿主里没有一行代码是为这个插件写的**。这就是验收标准。

---

### 4.7 权限模型

#### 4.7.1 权限清单

| 权限 | 授权的能力 | 风险 | 说明 |
|---|---|:--:|---|
| `lyrics:provide` | `lyrics.resolve` 参与歌词链 | 低 | 只读输入、只写歌词 |
| `meta:provide` | 参与元数据刮削 | 低 | 同上 |
| `sources:provide` | 注册音源，出现在搜索/选择列表 | 中 | 会出现在用户可视列表 |
| `http:proxy:<host>` | 经宿主导航的 HTTP（域名白名单） | 中 | **不返回 cookie**；host 精确匹配 |
| `audio:dsp` | 提交 DSP 滤镜片段 | 中 | 只能选白名单滤镜，见 §4.12 |
| `player:observe` | 订阅 `track:change` / `play:state` | 低 | 默认给 |
| `player:control` | 播放/暂停/切歌/音量 | 中 | 需显式声明 |
| `library:read` | 读曲库索引（不含路径） | 低 | — |
| `library:write` | 写收藏/播放记录 | 中 | — |
| `fs:userData` | 插件私有目录读写 | 低 | **只能** `<userData>/plugins/<id>/data` |
| `fs:music` | 读音乐文件 | 高 | 需用户二次确认 |
| `ui:view` | 注册整页视图 | 中 | iframe，受同源策略保护 |
| `ui:slot` | 注册插槽内容 | 中 | Shadow DOM |
| `ui:settings` | 往设置页加分区 | 低 | — |
| `net:server` | 往服务器 API 加路由 | 高 | 需 owner 确认；插件路由强制 `/api/plugin/` 前缀 |
| `net:proxy` | 注册自定义协议 | 高 | 需审计 |

#### 4.7.2 三条红线（永不可授予）

1. **`ipcRenderer` / `ipcMain` 任意调用** —— 插件拿不到，也不提供封装。
2. **`accounts.json` 读写** —— 登录态封在宿主内，插件只能拿到"某源已登录/未登录"这一布尔。
3. **原始 `shell.openExternal` / `child_process.spawn`** —— 想打开链接就调 `ctx.ui.openExternal(url)`，由宿主校验协议必须是 `https:` 且域名在 `homepage` 里。

#### 4.7.3 授权体验

首次启用插件时弹一张卡片：

```
┌────────────────────────────────────────┐
│  LRCLIB 歌词源  v1.0.0                  │
│  by example                            │
│                                        │
│  将获得以下权限：                        │
│  ✓ 提供歌词                             │
│  ✓ 访问 lrclib.net                      │
│                                        │
│  [取消]                    [启用]       │
└────────────────────────────────────────┘
```

授权结果写入 `installed.json` 的 `granted` 数组。**权限只在安装时确认一次**，升级时若 `permissions` 增加，重新弹窗要求确认（这是 Chrome/VS Code 的成熟做法）。

---

### 4.8 生命周期

```
discover  ── 扫 plugins/ 与 <app>/plugins
   │          （读取每个目录的 plugin.json，失败则记为 invalid）
   ▼
validate  ── id 唯一？semver 合法？runtime 与 main/ui 匹配？
   │          apiVersion ≤ HOST_API？minAppVersion ≤ 当前版本？
   │          路径逃逸检查（main / ui 必须在插件目录内）
   ▼
resolve   ── 依赖排序（v1 无插件间依赖，只做内置优先级）
   │
   ▼
load      ── declarative: 解析 contributes 直接注册
   │          isolated:    utilityProcess.fork(main.js)
   │          ui:          注册 iframe 视图（懒加载，点开才创建）
   ▼
activate  ── 超时 5s；失败 → status = 'failed'，记错误，禁用并通知
   │
   ▼
  (running)  ── 处理 plugin:call
   │
   ▼
deactivate ── 超时 3s；未响应 → 强杀进程
   │
   ▼
dispose   ── 释放端口/文件句柄，清除注册表项
```

**状态机**：`installed → enabled → activating → active → (deactivating) → enabled｜failed｜disabled`。

**崩溃处理**（关键）：

```js
proc.on('exit', (code) => {
  plugin.status = 'failed';
  plugin.lastError = `进程退出 code=${code}`;
  registry.unregisterAll(plugin.id);       // 撤销它的所有贡献
  bus.emit('plugin:crashed', { id: plugin.id });
  // 连续崩溃 3 次 → 自动禁用，写 installed.json 的 autoDisabled=true
  if (++plugin.crashCount >= 3) plugin.disabled = true;
});
```

用户的感受必须是：**"那个插件坏了"，而不是"播放器坏了"**。

---

### 4.9 通信协议

#### 4.9.1 唯一通道

```js
// preload.js（宿主）
contextBridge.exposeInMainWorld('MSPPlugins', {
  call: (pluginId, method, args) => ipcRenderer.invoke('plugin:call', pluginId, method, args),
  on:   (event, cb) => { /* 仅允许白名单事件 */ },
  theme: () => ipcRenderer.invoke('plugin:theme'),
  i18n:  (key) => ipcRenderer.invoke('plugin:i18n', key),
});
```

⚠️ 注意：`pluginId` 由**宿主**在创建 iframe/preload 时注入，不能信任渲染层传上来的值——否则 A 插件可以冒充 B 插件调用。实现上用 `event.senderFrame` 反查属于哪个插件：

```js
ipcMain.handle('plugin:call', async (event, method, args) => {
  const plugin = registry.forWebContents(event.sender.id);   // ← 由宿主映射，不信参数
  if (!plugin) throw new Error('未知调用方');
  ...
});
```

#### 4.9.2 宿主侧权限校验（骨架）

```js
// plugin-host.js
const METHOD_PERMISSIONS = {
  'lyrics.resolve':      ['lyrics:provide'],
  'meta.fetch':          ['meta:provide'],
  'sources.search':      ['sources:provide'],
  'sources.resolveStream': ['sources:provide'],
  'player.control':      ['player:control'],
  'library.query':       ['library:read'],
  'library.write':       ['library:write'],
  'http.json':           ['http:proxy:'],        // 前缀匹配，带 host 校验
  'fs.read':             ['fs:userData'],
  'ui.openExternal':     [],                      // 无权限要求，但校验 URL
  'dsp.propose':         ['audio:dsp'],
};

ipcMain.handle('plugin:call', async (event, method, args) => {
  const plugin = registry.forWebContents(event.sender.id);
  if (!plugin || plugin.status !== 'active') throw new Error('插件未激活');

  const need = METHOD_PERMISSIONS[method];
  if (!need) throw new Error(`未知方法 ${method}`);
  if (!need.every(p => plugin.hasPermission(p))) {
    throw new Error(`插件 ${plugin.id} 缺少权限 ${need.join(',')}`);
  }
  if (method === 'http.json') assertHostAllowed(plugin, args.url);   // 域名白名单 + https only

  const t0 = Date.now();
  try {
    const value = await dispatch(plugin, method, args);
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    plugin.metrics.record(method, Date.now() - t0);   // 慢调用可观测
  }
});
```

#### 4.9.3 HTTP 代理的细节（最容易被忽视的一条）

`ctx.http.json(url)` 不是简单转发。它必须：

1. **只允许 `https:`**；
2. **域名精确匹配** `permissions` 里的 `http:proxy:<host>`（不允许通配符，或通配符需二次确认）；
3. 注入宿主已有的平台 `Referer`（现在在 `session.defaultSession.webRequest.onBeforeSendHeaders` 里做，复用同一套规则）；
4. **永不返回 `Set-Cookie`**，也不保存 cookie jar；
5. 限制响应体 5MB、超时 15s。

> 因为宿主自身已经在注入 Referer 绕防盗链，如果插件代理不隔离 cookie，第三方插件就能借宿主的登录态刷接口。这是权限模型里最需要写清楚的边界。

---

### 4.10 插件 API（ctx）参考

在 `isolated` 与 `declarative` 运行时里，插件拿到一个 `ctx` 对象（由宿主注入，**不是全局变量**）：

| API | 签名 | 说明 |
|---|---|---|
| `ctx.log` | `(level, ...args)` | 写进宿主日志环（`logRing`），用户可在"日志"面板看到 |
| `ctx.player.on` | `(event, cb) → off` | `track:change` / `play:state` / `device:change` |
| `ctx.player.getState` | `() → { current, playing }` | — |
| `ctx.player.control` | `(action, arg)` | 需 `player:control` |
| `ctx.providers.register` | `(kind, descriptor)` | `kind ∈ lyrics \| meta \| source` |
| `ctx.http.json` | `(url, opts?) → Promise<object>` | 域名白名单 + Referer + 无 cookie |
| `ctx.storage` | `get/set/delete(key)` | 落在插件私有目录，容量 10MB |
| `ctx.commands.register` | `({ id, title, run })` | 出现在命令面板/快捷键绑定 |
| `ctx.ui.emit` | `(event, payload)` | 推给插件自己的 UI（iframe） |
| `ctx.ui.openExternal` | `(url)` | 仅 https + 域名白名单 |
| `ctx.settings.get` | `(key)` | 读用户在设置页填的值 |

**示例（DSP 预设插件，声明式）**：

```json
{
  "id": "com.example.warm",
  "name": "暖声预设",
  "runtime": "declarative",
  "version": "1.0.0",
  "apiVersion": 1,
  "permissions": ["audio:dsp"],
  "contributes": {
    "dspPresets": [{
      "id": "warm",
      "title": "暖声",
      "chain": [
        { "filter": "firequalizer", "args": "gain_entry='entry(0,-1.5);entry(1000,0);entry(8000,1.5)'" }
      ]
    }]
  }
}
```

宿主把这段 chain 拼进它自己维护的 af 链——**插件永远不直接 `set af`**。

---

### 4.11 UI 挂载与插槽

#### 4.11.1 整页视图（`runtime: "ui"`）

```html
<!-- index.html 新增一个并列的 main -->
<main id="plugin-view-host" class="hidden">
  <!-- 运行时插入 <iframe sandbox="allow-scripts allow-forms"> -->
</main>
```

```js
// 宿主
function mountPluginView(plugin, view) {
  const frame = document.createElement('iframe');
  frame.src = `plugin://${plugin.id}/${view.entry}`;   // 自定义协议，见下
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  frame.setAttribute('allow', '');                      // 不给摄像头等
  document.getElementById('plugin-view-host').appendChild(frame);
}
```

`plugin://` 协议在宿主侧注册，只服务该插件目录内的文件，并注入 `plugin-preload.js`：

```js
protocol.registerSchemesAsPrivileged([{
  scheme: 'plugin',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);
```

这个协议同时解决了"插件 UI 不能用 ES module"的问题——`plugin://` 是 standard scheme，module 可用。

#### 4.11.2 插槽（`contributes.slots`）

宿主给 6 个位置（见 §3.8），插件声明 `{ "name": "player:right", "entry": "player.html" }`，宿主在对应位置挂一个 **Shadow DOM 宿主**：

```js
function mountSlot(slotName, plugin) {
  const hostEl = document.getElementById(`slot-${slotName}`);
  const root = hostEl.attachShadow({ mode: 'open' });   // ← 样式与 id 完全隔离
  const frame = document.createElement('iframe');
  frame.src = `plugin://${plugin.id}/${plugin.contributes.slots.find(s => s.name === slotName).entry}`;
  frame.style.cssText = 'border:0;width:100%;height:100%;background:transparent';
  root.appendChild(frame);
  return () => frame.remove();
}
```

**为什么 Shadow DOM + iframe 双保险**：Shadow DOM 隔离样式，iframe 隔离 JS 与 DOM 查询。只做 Shadow DOM 的话，插件里一句 `document.getElementById('audio-element')` 依然能摸到宿主的播放器。

#### 4.11.3 主题隔离

插件 UI 想跟宿主的主题走，通过宿主注入的 CSS 变量：

```js
// 宿主在 iframe 加载完成后
frame.contentWindow.postMessage({
  type: 'theme',
  tokens: Object.fromEntries(
    [...document.documentElement.computedStyleMap?.() ?? []]
    // 实际上：从 getComputedStyle 读 --msp-* 前缀变量
  ),
}, '*');
```

⚠️ 前置条件：**主题必须先 token 化**。现在 `ui-shell.css:1460` 起是用 80+ 条硬编码颜色覆盖 `[data-theme="light"]`，没有变量。这一步是主题插件的前置工作：

```css
:root {
  --msp-bg: #14120f;
  --msp-surface: #1e1a16;
  --msp-fg: #f2ece2;
  --msp-accent: #e0a45c;
}
body.ui-shell[data-theme="light"] {
  --msp-bg: #f7f3ea;
  --msp-surface: #fffdf8;
  --msp-fg: #2a251f;
}
```

工作量约 1–2 天（逐条把硬编码颜色换成 var，视觉不变即为正确）。

---

### 4.12 DSP 合并策略

**问题**：`mpv-engine.js:359` 的 `setDsp` 会构造一整条 af 链并 `set af`。如果两个插件各自 `set af`，后一个会覆盖前一个，且宿主的内置 DSP 可能被悄悄关掉。

**规则（硬性）**：

1. **宿主独占 `af`**。永远只有宿主调 `set af`。
2. 插件只能**提交贡献项**：`{ id, position, filters: [...] }`。
3. 宿主按 `position` 排序后拼接，任何一项都必须是**白名单滤镜名**：

```
白名单：firequalizer, crossfeed, afir, alimiter, acompressor, aecho, 
        dynaudnorm, loudnorm, equalizer, bass, treble, pan, extrastereo
```

4. 插件提交的滤镜**参数做语法校验**（拒绝 `;`、`|`、`` ` ``、`$` 等可能注入 mpv 命令的字符）——这是必须的，因为 af 字符串最终会进入 mpv 命令通道。

```js
const FILTER_RE = /^(firequalizer|crossfeed|afir|alimiter|acompressor|aecho|dynaudnorm|loudnorm|equalizer|bass|treble|pan|extrastereo)$/;
const ARG_RE = /^[A-Za-z0-9_=:'",.+\-()\s%;]*$/;
```

5. 与现有"全关 = 空 af = Bit-perfect 直通"的语义兼容：所有插件项都关时，af 必须是空字符串，不能被拼出一个空壳滤镜。

---

### 4.13 音源接入（SourceProvider 契约）

这是价值最高那块，也是最需要先做**宿主侧抽象**的：

```js
// src/providers/types.js —— 纯文档 + JSDoc typedef
/**
 * @typedef {Object} SourceProvider
 * @property {string} id
 * @property {string} title
 * @property {'https'|'local'|'plugin'} kind
 * @property {(q: string, opts) => Promise<SearchResult[]>} search
 * @property {(item) => Promise<StreamInfo>} resolveStream   // { url, headers, expiresAt }
 * @property {(item) => Promise<LyricInfo|null>} fetchLyric
 * @property {(item) => Promise<MetaInfo|null>} fetchMeta
 * @property {() => Promise<'logged-in'|'logged-out'|'unavailable'>} status
 * @property {() => Promise<void>} [login]
 */
```

宿主侧的改造（P0，3–5 天）：

1. 新建 `providers/registry.js`：`register(provider)` / `list()` / `find(id)`；
2. 把 `NeteaseAPI`(main.js:1229)、`QQAPI`(1731)、`KugouAPI`(2252)、`BilibiliAPI`(2414) 各自**包一层适配器**实现上面的接口，注册为内置 provider；
3. 搜索/播放/歌词的调用点从"直接点名单例"改成"遍历 registry"，失败降级到下一条；
4. 这一步用户完全看不出来——但它让"插件音源"和"内置音源"走同一条路。

**验收**：把 QQ 音乐 provider 临时禁用，其余功能全部正常且自动降级——这证明抽象是干净的吗？其实不完全（还有登录态耦合），但足以证明注册表成立。

---

### 4.14 LAN 路由扩展（已废止，由服务器取代）

**这一节原本设计的是给 `lan-server.js` 的插件路由扩展，现已整体作废**：局域网互通（HTTP 服务、UDP 发现、6 位配对码、`X-MSP-Token`、7 条 `lan:*` IPC）全部删除，桌面端不再监听任何端口，也不再广播自己。

保留下来的只有下面这条**路由约束**，平移到独立服务器（§5.6 / §5.11）：

```js
// msp-server/src/gateway.js：插件路由注入（权限 net:server + owner 确认）
function registerPluginRoute(pluginId, method, path, handler) {
  if (!path.startsWith('/api/plugin/')) throw new Error('插件路由必须以 /api/plugin/ 开头');
  routes.push({ method, path, handler, auth: 'bearer', pluginId });
}
```

**要求**：插件路由必须落在 `/api/plugin/` 前缀下，且默认需要 Bearer access token；禁止 token 走查询参数，禁止匿名端点。manifest 里对应字段为 `contributes.serverRoutes`（原 `lanRoutes` 同步改名）。

---

### 4.15 存储隔离

| 数据 | 位置 | 说明 |
|---|---|---|
| 插件本体 | `<userData>/plugins/<id>/` | 只读（安装后不改） |
| 插件私有数据 | `<userData>/plugins/<id>/data/` | `ctx.storage` 写入，**只能读写这里** |
| 授权记录 | `<userData>/plugins/installed.json` | `{ id, version, enabled, granted[], autoDisabled }` |
| 内置插件 | `<app>/plugins/<id>/` | 只读，随包分发 |

`fs:userData` 权限的实现必须做**路径规范化 + 前缀断言**，防 `../../` 逃逸：

```js
function assertInside(root, target) {
  const rel = path.relative(root, path.resolve(target));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('路径越界');
}
```

---

### 4.16 安全模型（含诚实说明）

**必须诚实的一点**：`utilityProcess` 提供的是**进程隔离**，不是**代码沙箱**。它仍然是完整 Node 环境——恶意插件可以 `require('fs')` 读你的整个磁盘。

所以安全边界不能靠"运行时限制"，只能靠**三条**：

1. **默认不信任**：`runtime: "isolated"` 的插件在安装时明确告知"可执行代码，请只安装可信来源"，并把签名验证作为推荐路径。
2. **能力最小化**：即使插件能读磁盘，宿主也**不告诉它你的路径**——`library:read` 返回的字段里不含绝对路径（只给 `id` 和元数据），`http:proxy` 不给 cookie。让"能作恶"的成本高于"作恶的收益"。
3. **可审计与可撤销**：所有 `plugin:call` 记日志（method + 耗时 + 成败），用户能在设置页看到"某插件调用了 3000 次 http.json"并一键禁用。

**如果将来真的需要"不可信插件"**，路径是 `runtime: "ui"` 的 iframe 沙箱（`sandbox="allow-scripts"` 且**不加** `allow-same-origin`）——此时插件连宿主 DOM 都摸不到，只能靠 postMessage。这也是为什么 UI 插件和逻辑插件要分两种运行时，别混为一谈。

---

### 4.17 错误处理与降级

| 场景 | 行为 |
|---|---|
| manifest 解析失败 | 标记 `invalid`，设置页红色提示 + 原始错误，不加载 |
| `apiVersion` 不兼容 | 标记 `incompatible`，提示"需要新版宿主" |
| `activate` 超时 5s | 强杀，标记 `failed`，不影响其他插件 |
| 运行中崩溃 | 撤销其全部贡献，通知一次；连续 3 次自动禁用 |
| `plugin:call` 抛错 | 返回 `{ ok:false, error }`，宿主侧**永远不 throw 到渲染层** |
| 插件返回非法数据 | 进宿主前做 zod/手写校验，失败当作"没结果"并 warn |
| 歌词源全部失败 | 降级到"无歌词"，不影响播放 |
| 音源全部失败 | 回退内置 provider |

**核心原则**：插件世界里，"失败"是常态不是异常。所有跨边界调用都必须有超时、有降级、有日志。

---

### 4.18 打包、签名与分发

#### 4.18.1 打包白名单（**最容易忘的一步**）

```json
// package.json
"build": {
  "files": [
    "main.js", "preload.js", "login-preload.js", "plugin-preload.js",
    "plugin-host.js",
    "index.html", "ui-shell.css",          // lan-server.js 已删除
    "mpv-engine.js", "default_cover.png", "db.js",
    "dist/**",              // ← 渲染层构建产物
    "plugins/**",           // ← 内置插件
    "!plugins/**/*.md"
  ]
}
```

漏了 `dist/**` → 白屏；漏了 `plugins/**` → 内置插件消失。**这两个是最典型的"开发机能跑、装完就挂"。**

#### 4.18.2 签名

```js
// 对 manifest 规范化 JSON（键排序 + 无空白）做 ed25519 签名
const msg = Buffer.from(canonicalJson(manifest));
const ok = crypto.verify(null, msg, publicKey, sig);
```

- 无签名 → 允许安装，但显示"未签名"黄条；
- 签名无效 → **拒绝加载**（防止装到一半被篡改）；
- 宿主内置公钥 → 内置插件走同一套路径，天然可信。

#### 4.18.3 许可证

项目是 GPL-3.0。插件通过 `plugin:call` 与宿主通信，属于"独立程序"，可以不是 GPL。但**内置插件随包分发，必须 GPL-3 兼容**。建议 manifest 里 `license` 字段必填（v1.1 起），设置页展示。

---

## 5. 第四部分：服务器端方案（远程登录与曲库服务）

> 本节是 2026-11-29 增补并于同日按最终需求修订。目标：**首次启动让用户二选一——本地使用，或连接独立服务器**。选服务器时输入 IP/域名 + 账号密码登录，曲库、搜索、播放、收藏、歌词都由服务器提供。**原有局域网互通整条删除**，桌面端不再开服务端口、不再做设备配对。
>
> 一句话路线：远端只有 `msp-server` 一个形态；“本地”是纯单机播放，不是“内置服务”。所以 `lan-server.js` 不迁移、不复用，直接删除。

### 5.1 需求边界、删除清单与两条红线

**要做到的用户故事**

1. **首次启动向导**：两个卡片——“本地使用（扫描本机音乐）”与“连接服务器（输入地址、账号、密码）”。选择写入 `store.js` 的 `appMode`，以后可在设置里切换并按模式重启相应子系统。
2. **本地模式**：和现在一样扫本机目录、mpv 播放、离线可用；**不监听任何端口、不广播 UDP、没有配对码、没有账号体系**。
3. **服务器模式**：填 `music.example.com` 或 `192.168.1.10`（IP 也走 HTTPS + 指纹确认）→ 登录 → 服务器曲库/搜索/播放/收藏/歌词；另一台设备用同一账号登录，收藏、歌单、历史同步。
4. **旧用户升级**：没有 `appMode` 的既有安装默认落到“本地模式”，不弹迁移提示；LAN 相关的旧配置读不出来就直接丢弃。

**必须删掉的局域网互通（不是改，是删）**

| 位置 | 删除内容 |
|---|---|
| `lan-server.js`（521 行） | 整个文件；HTTP 18753、UDP 45337 发现、6 位配对码、`?t=` token 全部消失 |
| `main.js:19` | `require('./lan-server')` |
| `main.js` 的 `lanServerHooks()` 与 `lan:get-status`/`lan:set`/`lan:regen-pin`/`lan:unpair`/`lan:get-peers`/`lan:peer-request`/`lan:sync-library` | 共 7 条 IPC 及相关 `lan-config.json` / `lan-paired.json` 读写 |
| `index.html:7012-7040` | 设置页“局域网共享/附近设备”整块 UI |
| `index.html:15925-16091` | 上述 UI 的全部事件绑定与状态刷新逻辑 |
| localStorage | `msp_lan_peer_tokens` 键不再写入、不再迁移 |
| `package.json` 打包白名单 | 去掉 `lan-server.js` |
| 本文 §4.14 | LAN 路由扩展方案作废，只保留“插件路由必须带鉴权”的约束，平移到服务器 |
| 插件权限 | `lan:route` 删除，改为 `net:server`（见 §4.7 / §5.11） |

**红线一：音乐平台账号密码绝不提交到服务器。** 用户输入的账号密码只用于 **MSP 服务器账号**。网易/QQ/酷狗/B站只能在服务端用二维码、短信或 Cookie 导入，服务端只保存登录后的会话 Cookie（加密），不保存密码。明文密码落盘一旦泄露就是全平台连带失守，且多数平台条款不允许把账号密码交给第三方中转。

**红线二：桌面端永不监听端口、永不广播。** 服务器是唯一的网络服务端，公网必须 HTTPS/WSS；客户端只有出向连接。这样即使插件被装进来，也没有“把本机变成服务”的路径。

**假设**：单租户/小团队自用，不做对外开放注册、不做多租户计费、不做 P2P、不碰 DRM 绕过。

### 5.2 两种模式，一个服务器

| 模式 | 数据在哪 | 网络行为 | 账号 |
|---|---|---|---|
| **本地** | 用户自己磁盘 + 本机 `music-library.db` | 无任何监听/广播，全离线可用 | 无 |
| **服务器** | 独立 `msp-server` 的媒体目录 + 服务端 SQLite | 客户端只发出向 HTTPS/WSS | MSP 账号；平台凭据只存服务端 |

不做官方中继/SaaS：服务器由用户自己部署在家用 NAS、小主机或云主机上，这符合本项目“本地优先”的定位。两种模式共用同一套播放器 UI 和 `bus.js` 事件，只是数据来源不同——**不是两套播放器代码**。

### 5.3 总体架构

```
                      ┌─ 本地模式：本机磁盘 + mpv（无网络服务）
首次启动 → 模式选择 ───┤
                      └─ 服务器模式 ──→ HTTPS / WSS（仅出向）
                                              │
┌──────────────────────────────────────────────▼──────────────────────┐
│ 桌面客户端（Electron）                                              │
│ 渲染层  首次启动向导 / 连接服务器视图 / 播放页（复用 P2 的 bus 事件） │
│ preload server:request（token 只驻留主进程内存，不进 localStorage）  │
│ 音频    mspstream:// 自定义协议 → 主进程代理短时签名地址             │
└──────────────────────────────┬──────────────────────────────────────┘
                   Bearer access token / 短时签名流地址
┌──────────────────────────────▼──────────────────────────────────────┐
│ msp-server（Node 22.5+，独立进程，与 Electron ABI 解耦）              │
│  gateway(Fastify)   auth   library   provider-broker   stream        │
│  event-hub（复用 bus 事件名）  plugin-bridge（可选，见 §5.11）         │
└───────┬────────────────────┬────────────────────┬───────────────────┘
      SQLite(DB)        媒体目录 / 缓存          平台 API（QR/短信登录态）
```

**注意：桌面端不出现在图的右侧**——它不提供任何服务，旧的 `lan-server.js` 已删除。

| 模块 | 职责 | 来源 |
|---|---|---|
| `gateway` | Fastify 路由校验、JSON schema、限流、错误格式 | 新写（§4.14 的旧 LAN 路由方案已废止） |
| `auth` | MSP 账号、密码哈希、access/refresh token、设备绑定 | 新写 |
| `library` | 扫描、元数据、封面/歌词、搜索索引 | 沿用 `db.js` 的 `tracks` schema 与 `music-metadata` |
| `provider-broker` | 平台登录态、搜索/取播放地址，按用户隔离 | `main.js` 的四个平台 API 抽成 §4.13 的 provider |
| `stream` | Range、MIME、转码可选、短时签名 URL | 新写；Range 逻辑参考已删除的 `serveStream`，代码不直接搬 |
| `event-hub` | WebSocket 推送，事件名与 §3.6 的 `bus.js` 一致 | `bus.js` 的事件常量表 |
| `vault` | 平台 Cookie 的 AES-256-GCM 加解密 | 替代 `main.js:1147` 的明文 `accounts.json` |

### 5.4 双层身份：MSP 账号与音乐平台账号

这是整个设计里最容易搞混、也最不能搞混的地方：

| 维度 | MSP 账号（服务器账号） | 音乐平台账号（网易/QQ/B站…） |
|---|---|---|
| 用户在哪里输入 | 客户端“连接服务器”对话框的账号密码 | 服务器设置页的二维码 / 短信 / Cookie 导入 |
| 密码是否上传 | 是，但只用于本服务器登录校验，服务端存 scrypt 哈希 | **否**，密码不进入本系统 |
| 服务端存什么 | `pass_hash` + salt，永不存明文 | 登录后的会话 Cookie（加密） |
| 谁能看到 | 账号本人 + 服务器所有者（仅元数据） | **仅账号本人**；管理员也读不到明文 |
| 作用域 | 登录、权限、收藏、歌单、历史 | 搜索在线歌曲、获取播放地址、歌单同步 |

角色分三档：`owner`（服务器所有者，可管理用户/媒体目录）、`member`（可听可收藏）、`guest`（只读，不能导入平台凭据）。默认关闭自助注册，由 owner 生成邀请码。

如果某天确实需要“用平台账号密码登录”的体验：只能在**客户端本地**一次性调用平台登录接口，密码用完即弃、不写日志、不上传；成功后把会话 Cookie 导入服务端保险箱。服务端永远不接收平台密码。

### 5.5 登录、会话与凭据保管

**首次启动**：`msp-server setup` 创建 owner 账号与随机 32 字节主密钥（写入 `server.key`，权限 0600，不进 git）；之后允许 owner 生成邀请码。

**登录流程**

1. 首次启动选“连接服务器”后输入地址：`https://music.example.com` 或 `https://192.168.1.10`（IP 也强制 HTTPS + 自签指纹确认）。**不再提供 HTTP/LAN 明文模式**；`http://` 只允许 `127.0.0.1` 用于本机开发调试。
2. 先请求 `GET /api/v1/info`，拿到服务器名称、`apiVersion` 和 TLS 指纹；首次连接把指纹记入本地 profile（TOFU），后续指纹变化必须报警而不是静默放行。
3. `POST /api/v1/auth/login`（JSON：`account`、`password`、`device`）。服务端用 `crypto.scrypt`（N=2^15, r=8, p=1, keylen=32）+ 每用户 16 字节 salt，比对用 `timingSafeEqual`。
4. 成功返回 `access_token`（15 分钟）与 `refresh_token`（30 天，单次使用）；refresh token 在数据库里只存哈希，刷新时轮换并绑定 `device_id`。检测到重用旧 refresh token 视为被盗，直接吊销整个 token family。
5. access token 用 Ed25519 签名（或 HS256 + 32 字节密钥），claims 含 `sub / sid / dev / role / exp`；WebSocket 握手同样带 access token。

**防爆破**：单 IP 每账号 5 次/分钟，连续 10 次失败锁定 15 分钟并记录审计日志；登录接口不区分“账号不存在”和“密码错误”，统一返回 `E_INVALID_CREDENTIALS`。

**平台凭据保险箱**：每个用户一个 DEK，用主密钥封装；Cookie 用 AES-256-GCM 加密后存 `credentials(user_id, provider, ciphertext, iv, tag)`。日志统一脱敏，禁止把 Cookie / token 打进 `console.log`。`main.js:1165` 的 `saveAccounts()` 明文 JSON 写法只适用于本地单机，**服务器上禁止复用**。

### 5.6 HTTP API 与事件契约

统一前缀 `/api/v1`，错误体统一为 `{ "error": { "code": "E_XXX", "message": "..." } }`；列表统一 `?limit=&cursor=`，`limit ≤ 200`；支持 `ETag`。

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/health` `/info` | 否 | 存活、名称、`apiVersion`、TLS 指纹 |
| POST | `/auth/setup` `/auth/login` `/auth/refresh` `/auth/logout` | 部分 | 建 owner / 登录 / 轮换 / 登出 |
| GET | `/me` `/devices` | 是 | 当前用户与已登录设备，支持远程登出 |
| GET | `/library/tracks` `/library/search?q=` | 是 | 分页曲库与全文搜索 |
| POST | `/library/scan` | owner | 触发重新扫描（对应 `library:scan-progress` 事件） |
| GET | `/library/cover/:id` `/library/lrc/:id` | 是 | 封面与歌词 |
| GET | `/stream/:id` | 是 | Range 音频流，Bearer access token 头鉴权，禁止 `?t=`（旧 LAN 的 `X-MSP-Token` 已废止） |
| POST | `/stream/:id/url` | 是 | 签发 60 秒、绑定设备的短链给 `<audio>` 用 |
| GET/POST/DELETE | `/favorites` `/playlists` `/history` | 是 | 收藏、歌单、播放历史，多设备同步 |
| GET/POST | `/providers` `/providers/:id/login/qr` `/providers/:id/status` | member | 平台登录态管理 |
| GET | `/providers/:id/search?q=` `/providers/:id/song-url` | member | 在线搜歌与取播放地址（由服务端代理） |
| GET/PATCH | `/admin/users` `/admin/config` | owner | 用户与媒体目录管理 |
| ANY | `/plugin/:id/*` | 是 | 服务端插件路由，沿用 §4.14 的前缀约束 |

**WebSocket `/ws`**：事件名与 §3.6 严格一致——`track:change`、`play:state`、`library:scan-progress`、`lyric:line`、`theme:change`、`view:change`；另加服务器特有的 `server:device-added`、`server:token-revoked`。客户端收到 `server:token-revoked` 立即切回本地模式并提示重新登录。

### 5.7 客户端改造：首次启动二选一

1. **首次启动向导**：`views/onboarding.js`（同样遵守 P3 的 `mount/activate/deactivate/unmount` 契约）在检测到 `store.appMode` 不存在时全屏显示；两张卡片“本地使用”“连接服务器”。选择后写 `appMode`，随后进入对应的启动分支；设置页提供“切换模式”入口，切换后重启相应子系统（服务器连接断开，本地扫描器按需启动）。
2. **本地分支**：沿用现有扫描/元数据/mpv 链路，**代码里不再有 lanServer 的启动与库同步调用**；删除设置页的局域网区块后，设置页不再出现“共享/附近设备”。
3. **服务器分支**：表单字段为地址、账号、密码、“记住此服务器”（只记地址 + TLS 指纹，不记密码）。地址规范化：去路径/尾斜杠、识别 IPv4/IPv6/域名、默认补 `https://`；`http://` 仅允许 `127.0.0.1` 开发环境。
4. Token 保管：refresh token 只存主进程内存或系统钥匙串；渲染层拿到的 access token 只在内存里；所有 API 调用走 `preload.js` 新增的 `server:request` IPC，渲染层不直接 `fetch` 服务器，因此**不需要放宽现有 CSP 的 `connect-src`**。
5. 音频播放：主进程注册 `mspstream://` 协议，把短链代理成流式响应；CSP 增加 `media-src mspstream:`，不改 `script-src`。拖动进度由协议处理器转发 Range。
6. 断线行为：WebSocket 断开时提示“服务器不可达”，已缓冲的音频继续播完；access token 过期自动用 refresh token 续期一次，失败弹出重新登录。用户可手动切到“本地模式”，此时才启用本机曲库。
7. 多服务器档案：`{ id, address, fingerprint, account }` 存在 `store.js` 的 `servers` 键，`appMode` 与 `serverProfile` 同属 §3.6 的迁移框架；同一时刻只激活一个服务器。

### 5.8 数据模型与迁移

服务端用 `better-sqlite3`（服务器没有 Electron ABI 约束）；`db.js` 的 `tracks` 表结构作为基线，用迁移脚本从现有 `music-library.db` 导入：

```sql
users(id TEXT PK, account TEXT UNIQUE, display_name, pass_hash, salt, role, created_at)
sessions(id_hash TEXT PK, user_id, device_id, refresh_hash, expires_at, revoked_at)
devices(id TEXT PK, user_id, name, last_seen)
credentials(user_id, provider, kind, ciphertext, iv, tag, updated_at,
            PRIMARY KEY(user_id, provider, kind))
tracks(track_key TEXT PK, path, folder, title, artist, album, duration, meta_json, ...)
favorites(user_id, track_key, created_at)       -- 同 §1.4 的 hermes-favorites 语义
playlists(id, user_id, name, created_at)
playlist_tracks(playlist_id, track_key, position)
play_history(id, user_id, track_key, played_at)
audit(id, ts, user_id, action, ip, ua, ok)
```

三个迁移约束：① `track_key` 继续用路径摘要（沿用现有 `db.js` 的 16 位 md5 规则），但**返回给客户端时去掉服务器绝对路径**，只给 id 和元数据；② 旧 `accounts.json` 里的 Cookie 由 owner 在服务器上重新扫码导入，不写自动迁移脚本（避免把明文密码/过期 Cookie 带进新库）；③ `lan-paired.json` / `lan-config.json` / `msp_lan_peer_tokens` **一律不导入**，旧安装按 `appMode: 'local'` 启动；④ 表结构变更必须带 `PRAGMA user_version` 和可逆迁移文件。

### 5.9 安全基线

| 项 | 规则 | 为什么 |
|---|---|---|
| 传输 | 全场景 HTTPS/WSS + HSTS；客户端只发出向连接，不监听端口 | 新服务器从零设计，不继承旧 LAN 的明文缺陷 |
| CORS | 不写 `*`；Electron 走 IPC 时可完全不开 CORS | 桌面端与服务器不是同源页面 |
| token | 只放 `Authorization` 头；禁止 `?t=`；短链 60 秒过期且绑定设备 | 防止 URL 进日志/历史 |
| 路径安全 | 所有媒体路径先 `assertInside(root, target)`（§4.15）再 `realpath`，拒符号链接逃逸 | 防读取任意文件 |
| SSRF | provider 出站请求走白名单域名 + 禁跳转私有网段 | 用户可控的搜索词不能变成内网探测 |
| 限流 | 登录 5 次/分钟；API 每用户 120 次/分钟；流地址签发 10 次/分钟 | 防爆破与刷接口 |
| 凭据 | 只加密存 Cookie，不存平台密码；管理员接口不返回凭据字段 | §5.4 红线一 |
| 审计 | 登录、登出、导入凭据、改配置、解除设备全部记 `audit` 表 | 出事能查 |
| 备份 | `server.key` 与 DB 分开备份；备份文件加密；恢复演练每季一次 | 密钥和数据一起丢 = 白加密 |
| 默认关闭 | 自助注册、设备发现/广播（彻底没有）、插件自动安装、明文 HTTP | fail-closed |

### 5.10 部署、域名与运维

- 推荐 Caddy（自动 Let's Encrypt）或 nginx 反代到 `127.0.0.1:18753`；域名方案零告警，纯 IP 方案用自签证书 + 客户端指纹确认（§5.7 第 3 步），**没有“局域网明文模式”这个选项**。
- 配置放 `server.yaml`（监听地址、媒体根目录、数据库路径、允许的 origin、JWT 密钥文件），密钥只从文件或环境变量读，不写进仓库。
- 进程用 systemd / Docker Compose 托管，设 `restart=always`；日志按天轮转，`audit` 表定期归档。
- **没有 UDP 发现、没有设备广播、没有配对码**：服务器地址只由用户显式输入（`appMode` 不是 server 时无需知道任何地址）。
- 升级流程：备份 DB + 密钥 → 停服 → 跑迁移 → 启动 → 调 `/health` 与一次 Range 请求 → 再放开流量。

#### 5.10.1 Linux 落地清单

**目标环境**：Ubuntu 22.04/24.04 LTS 或 Debian 12，x86-64/ARM64 均可；**Node.js 22.5+（推荐 22 LTS）**——服务使用内置 `node:sqlite`，Node 20 没有该模块，`bin/setup.js` 与 `src/index.js` 会在启动时明确拒绝旧版本；不做桌面依赖，**服务器上没有 mpv**——播放是 HTTP Range 直出文件，转码（ffmpeg）留到 MVP 之后。

| 项 | 约定 |
|---|---|
| 系统用户 | `msp`，禁止用 root 跑服务 |
| 程序目录 | `/opt/msp-server/`（代码，零运行时依赖） |
| 数据目录 | `/var/lib/msp-server/`（`music-library.db`、缓存、插件数据） |
| 媒体目录 | `/srv/music/`，**只读挂载**，服务账号只有 rx 权限 |
| 配置/密钥 | `/etc/msp-server/server.yaml`、`/etc/msp-server/server.key`（0600，属主 `msp`） |
| 监听 | `127.0.0.1:18753`，外部只经 Caddy/nginx 的 443 进入 |
| 日志 | journald（`journalctl -u msp-server -f`）+ `audit` 表，应用日志不打 Cookie/token |

**systemd unit 最小骨架**（`/etc/systemd/system/msp-server.service`）：

```ini
[Unit]
Description=MSP Music Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=msp
Group=msp
WorkingDirectory=/opt/msp-server
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/msp-server

[Install]
WantedBy=multi-user.target
```

**Caddy 最小配置**（域名方案，自动证书）：

```
music.example.com {
    reverse_proxy 127.0.0.1:18753
}
```

**防火墙**：`ufw allow 80/tcp`、`ufw allow 443/tcp`，**不要放行 18753**；服务器不需要 UDP 45337（发现已删除）。纯 IP 场景用自签证书 + 客户端 TOFU 指纹，不放开明文 HTTP。

**开发/发布流程**：Windows 上写客户端与服务器代码 → GitHub Actions 在 ubuntu-latest 跑 `npm test`（auth / stream / vault 集成测试）→ 打 `msp-server-<version>.tar.gz`（或 Docker 镜像）→ ssh 上传到 `/opt/msp-server` → `systemctl restart msp-server` → `curl https://music.example.com/api/v1/health` 验收。

**备份**：`server.key` 与 DB 分开存放；用 restic/borg 或定时任务分别加密备份，季度做一次恢复演练。升级前必须先备份 DB + 密钥。

### 5.11 与插件系统 / 渲染层重构的咬合

| 已有设计 | 服务器怎么复用 |
|---|---|
| §3.6 `bus.js` 六个事件 | WebSocket 事件名一一对应，客户端收到后直接 `bus.emit`，服务端不是第二套协议 |
| §3.6 `store.js` 键迁移 | 新增 `appMode`（默认 `local`）、`serverProfile`、`servers`，走同一套版本迁移；`msp_lan_peer_tokens` 不迁移 |
| §4.13 `SourceProvider` 契约 | `provider-broker` 直接调用同一份 provider，桌面本地搜索和服务器在线搜歌共用一个实现 |
| §4.14 的 `/api/plugin/` 约束（原 LAN 路由方案已废止） | 服务端插件路由沿用同前缀，改为 Bearer 鉴权，权限由 `lan:route` 改为 `net:server` |
| §4.15 存储隔离 | 服务端插件只允许写 `<server data>/plugins/<id>/data/`，不碰 `credentials` 表 |
| §4.16 安全模型 | 服务器侧“隔离进程 = 不是沙箱”的结论同样成立；服务端插件只能按显式授权启用 |

明确禁止：把平台凭据通过 `ctx` 暴露给插件；让插件开匿名 HTTP 端点；在渲染层重新实现一套登录状态。

### 5.12 分期路线与验收

| 阶段 | 工期 | 内容 | 出门禁（必须全绿） |
|---|---:|---|---|
| **S0** | 0.5–1 天 | **删除局域网互通**：`lan-server.js`、7 条 IPC、设置页 LAN UI、`msp_lan_peer_tokens`、打包白名单；加首次启动模式选择骨架（默认 local） | `grep -r lan` 在客户端代码零命中；`--nav-test` 仍 ALL OK；`msp-server` 能起 `/health` |
| **S1** | 1 周 | MSP 登录（scrypt + access/refresh）、曲库 API、Range 流、客户端“连接服务器”视图与 `server:request` | 真机输 IP/域名登录成功；拖进度不卡；账号错 10 次被锁；本地模式无网络请求 |
| **S2** | 1 周 | provider-broker、二维码/短信登录、加密凭据保险箱、在线搜歌 | 服务器重启后平台登录态仍在；日志里 grep 不到 Cookie |
| **S3** | 1 周 | 收藏/歌单/历史、设备列表、WebSocket 事件同步、断线降级 | 两台设备收藏互通；服务器关掉后手动切本地模式能正常播放 |
| **S4** | 0.5–1 周 | TLS/HSTS、限流、审计、备份恢复、权限复核、文档 | 冒扫无高危；换域名后指纹变更有告警；备份可恢复 |

合计约 **3–4 周**，可与渲染层重构的 P0–P2 并行（S0/S1 只碰主进程、启动流程与服务，不碰视图内部）；S3 依赖 P3 的视图注册表，S4 依赖 P4 的权限模型定稿。S0 是**删除优先**：先把旧 LAN 清干净，再长出新服务器，避免两套网络栈并存。

**对应里程碑**（见 §7.2）：**M6** = S1 远程登录可用；**M7** = S2 平台凭据只存服务端；**M8** = S4 可公网部署；**M9** = U2 新安装包自动原位升级且数据不丢。

### 5.13 明确不做的事

- 不把网易/QQ 等平台的**密码**提交到服务器，也不做“代输密码”——只做二维码/短信/Cookie 导入。
- 不对外开放注册、不做多租户与计费；服务器是自用基础设施。
- 不做任何形式的局域网互通：没有配对码、没有 UDP 发现、没有附近设备、没有桌面端监听端口；本地模式就是纯单机，不是“内置服务器”。
- 不做 DRM 破解、不做盗版资源聚合；只服务用户自己拥有或平台合法授权的内容。
- 不在服务器插件里复用桌面端“用户明确确认即放行”的宽松策略；服务端插件默认全关。

### 5.14 当前实现状态

本方案已落到可运行代码，实际文件与职责如下：

| 能力 | 实际文件 | 说明 |
|---|---|---|
| 渲染层构建 | `build.mjs`、`src/renderer/`、`dist/` | 内联脚本/样式已外置并用 esbuild 打包，`index.html` 只留骨架 |
| 状态与事件 | `src/core/store.mjs`、`bus.mjs`、`player.mjs` | 13+ 旧键兼容迁移、六类事件、播放命令门面 |
| 视图与插槽 | `src/core/view-registry.mjs`、`host.mjs`、`dom-ids.mjs` | 16 个视图注册、6 个事件、Shadow DOM / sandbox iframe 边界，`window.MSPHost` |
| 纯函数 | `src/lib/{time,lrc,match}.mjs` | 歌词解析/对齐、时间格式、MV 打分，配 `tests/renderer.test.mjs` |
| 独立服务器 | `msp-server/` | 零运行时依赖，Node 22.5+ 内置 `node:sqlite`；账号、Range 流、保险箱、WebSocket |
| 在线搜歌代理 | `msp-server/src/provider-broker.js` | 网易/QQ/酷狗/B站的搜索、播放地址、歌词统一走服务端；Cookie 从保险箱按用户读取，不回传客户端 |
| 客户端接入 | `main.js` 的 `server:*` IPC、`preload.js`、`src/renderer/main.js` | 首次启动二选一；服务器模式下在线搜索/播放/歌词自动改走 `server:request` |

服务端新增端点：`GET /api/v1/providers/:id/search?q=&limit=`、`POST /api/v1/providers/:id/resolve`、`GET /api/v1/providers/:id/lyrics?id=`，默认需要 Bearer token，搜索限流 30 次/分钟/用户/音源。

---

## 6. 第五部分：安装包自检测与原位更新

> 本节是 2026-11-29 增补。用户故事：**每次拿到新的安装包，双击安装；安装器自动判断这台设备是否已经装过——装过就在原目录升级，没装过才走首次安装；无论哪种，曲库、账号、主题、插件、服务器连接都不能丢。**

### 6.1 需求、边界与一条底线

**要做到的三件事**

1. 用户不需要选“我以前装过吗”、不需要手动卸载旧版、不需要手动指定路径。
2. 更新只替换**程序文件**，安装目录保持不变（开始菜单、桌面快捷方式、文件关联都指向同一处）。
3. 更新失败能自动回到旧版本，用户下次打开还是能听歌。

**一条底线：数据目录与程序目录必须分离。**

本项目目前恰好满足这个前提：程序在 `%LOCALAPPDATA%\Programs\MSPMusic Beta`，数据全在 `%APPDATA%\MSPMusic-Beta`（`music-library.db`、`accounts.json`、`server-profile.json`、`server-session.json`、`meta-cache/`、`backgrounds/`、`tray-prefs.json`）。**更新器永远不许递归删除 `userData`**，也不许把 `deleteAppDataOnUninstall` 打开（当前 `package.json` 已是 `false`，保持）。

**不做的事**

- 不做静默后台自动下载安装（用户明确是“拿到安装包 → 点击安装”触发）。
- 不做增量包/差量补丁（v1 用整包替换，体积换可靠性）。
- 不跨大版本自动降级；不把 `msp-server` 的数据当桌面端数据一起搬。
- 不因为安装失败就清空用户配置——“先坏也不删数据”。

### 6.2 现状：为什么现在做不到

| 现状 | 后果 |
|---|---|
| `build/installer.nsh` 只有一行注释（reserved） | NSIS 没有任何自定义安装逻辑 |
| `package.json` 只有 `oneClick: true`、`perMachine: false`、`runAfterFinish: true` | 重复安装只是“再装一次”，没有版本概念、没有更新分支 |
| 版本号写死在 `package.json`（`26.11.28`），装完后没有可读的“已装版本”记录 | 安装器无法比较新旧 |
| 没有“安装态”记录（`installDir` / `installId` / `version` / `channel`） | 无法区分首次安装与升级，也无法审计 |
| 用户安装的插件若落在程序目录 | 原位替换会被一起覆盖（§6.7 给出迁移方案） |

### 6.3 总体设计：安装态记录 + 版本决策 + 原位替换

```
用户双击 MSPMusic-Beta-Setup-<新版本>.exe
        │
        ▼
① NSIS customInit：读注册表卸载表的 InstallLocation
        │
        ├─ 读不到 → 首次安装：照常装到默认目录，写 install-state.json
        │
        └─ 读得到 → 升级模式：把 $INSTDIR 覆盖为原目录，不弹目录选择
                       │
                       ▼
② 读原目录的 install-state.json + 新包 install-manifest.json
        │
        ├─ 新版本 <= 已装版本 → 中止并提示“已安装相同或更新版本”
        └─ 新版本 >  已装版本 → 继续
                       │
                       ▼
③ 校验新包文件哈希 + 校验清单签名（见 §6.9）
                       │
                       ▼
④ 复制新文件到 <installDir>/.msp-update/pending/<version>/
   写 install-state.json：phase = "staged"
                       │
                       ▼
⑤ 温和关闭正在运行的 MSPMusic（WM_CLOSE → 等待 ≤ 8s → 必要时强制结束并记审计）
                       │
                       ▼
⑥ 原子替换：旧程序文件改名到 .msp-update/backup/<旧版本>/ → pending 文件移入原位
                       │
                       ▼
⑦ 验证（文件哈希 + 冒烟启动）→ 成功删 backup；失败则从 backup 回滚
                       │
                       ▼
⑧ install-state.json：phase = "done"，version = 新版本；按原设置启动应用
```

**关键取舍**：先把文件暂存在 `.msp-update/pending`，再做“改名 + 移动”而不是逐个覆盖。这样任意一步中断，都能靠 `.msp-update/backup` 整体回滚；不会出现“一半新一半旧”的灰状态。

### 6.4 安装态文件格式与存放位置

**位置**：`<installDir>/install-state.json`（跟程序走，不进 `userData`；备份/回滚时一起处理）。
额外在 `userData/install-history.json` 追加一条只写日志，供用户在设置页看到“这台设备更新过哪些版本”。

```json
{
  "schemaVersion": 1,
  "installId": "6f1c...e2a4",
  "installDir": "C:\\Users\\me\\AppData\\Local\\Programs\\MSPMusic Beta",
  "version": "26.11.28",
  "channel": "stable",
  "installedAt": "2026-11-28T09:12:33Z",
  "updatedAt": "2026-11-29T10:03:11Z",
  "phase": "done",
  "lastUpdate": { "from": "26.11.27", "to": "26.11.28", "result": "ok" }
}
```

| 字段 | 作用 |
|---|---|
| `installId` | 同一台设备的安装实例标识；换机器/换目录会变，用于防止误把别的安装当自己 |
| `installDir` | 与 NSIS 读到的 `InstallLocation` 交叉校验；不一致时以注册表为准并更新此处 |
| `version` | 版本决策的唯一依据（与 `install-manifest.json` 的 `version` 比） |
| `phase` | `done` / `staged` / `swapping` / `rolled_back`，崩溃恢复用 |
| `channel` | `stable` / `beta`，跨通道安装需要显式确认（§6.8） |

**新包自带清单**：`install-manifest.json` 随 Electron 包一起打进安装包（放应用根目录，并加入 `package.json` 的 `build.files`）：

```json
{
  "schemaVersion": 1,
  "product": "MSPMusic-Beta",
  "version": "26.12.01",
  "channel": "stable",
  "minVersion": "26.11.27",
  "files": [
    { "path": "main.js", "sha256": "..." },
    { "path": "dist/renderer.js", "sha256": "..." },
    { "path": "dist/app.css", "sha256": "..." }
  ],
  "signature": "ed25519:..."
}
```

`minVersion` 用于拒绝跨过旧版本的跳跃升级（例如从 26.10 直接上 26.12 可能漏了 DB 迁移）。

### 6.5 NSIS 安装器改造（Windows）

在 `build/installer.nsh` 里用 electron-builder 提供的钩子宏；**不要**改生成的 `installer.nsi`（会被覆盖）。

```nsis
; build/installer.nsh —— 只写钩子，不写完整安装脚本
!macro customInit
  ; ① 读 HKCU 卸载表（perMachine=false 写在这里），拿到上次安装目录
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_GUID}" "InstallLocation"
  ${If} $0 != ""
    IfFileExists "$0\install-state.json" 0 noState
      StrCpy $INSTDIR "$0"          ; 原位：覆盖默认目录，之后所有文件都装回这里
      StrCpy $MSP_MODE "update"
      Goto doneDetect
    noState:
      ; 目录在但状态文件缺失：按“可疑升级”处理，装到原目录但强制走完整校验
      StrCpy $INSTDIR "$0"
      StrCpy $MSP_MODE "recover"
      Goto doneDetect
  ${EndIf}
  StrCpy $MSP_MODE "install"
  doneDetect:
!macroend

!macro customInstall
  ; ② 把 install-manifest.json / install-state.json 一起落盘，交由 JS 更新执行器接管
  ;    NSIS 只负责“暂存 + 写 phase=staged”，真正的替换交给应用侧（见 §6.6）
  SetOutPath "$INSTDIR\.msp-update\pending"
  File /r "install-manifest.json"
  WriteIniStr "$INSTDIR\install-state.json" "state" "phase" "staged"
!macroend
```

注意事项：

- `customInit` 在目录选择之后、真正写文件之前执行，`oneClick` 下没有 UI，正好适合静默改 `$INSTDIR`。
- 卸载表键名来自 electron-builder 生成的 GUID，实际项目里应从 `build/` 配置或生成日志里取一次并写成常量；**不要猜**。
- 若以后改成 `perMachine: true`，同一段逻辑要同时读 `HKLM` 分支，并需要管理员权限。
- 快捷方式 POINTER 不要重建：NSIS 重复写同名快捷方式是幂等的，但 `perMachine` 变化会让开始菜单多一份，需在升级时校验 `APP_NAME` 一致。

### 6.6 更新执行器与回滚

把“替换文件”放在**应用侧**而不是 NSIS 里做，理由：Electron 进程可以自己保存曲库、停掉 mpv、退出前把 `phase` 写清楚；NSIS 在 `customInstall` 阶段做文件替换容易和运行中的 exe 抢锁。

新增 `updater.js`（主进程模块）职责：

| 阶段 | 动作 | 失败处理 |
|---|---|---|
| `staged` | 应用启动读到 `phase=staged`，校验 pending 里的清单和哈希 | 校验失败 → 删除 pending，状态回 `done`，照常用旧版启动 |
| `closing` | 通知渲染层“即将更新”，保存播放进度/曲库；停 mpv；`app.quit()` | 超时 8s 仍无法退出 → 记日志并放弃本次更新 |
| `swapping` | **由独立的 `updater.exe` 辅助进程**执行：旧文件改名进 `backup/<旧版本>/`，pending 移入原位 | 任一步失败 → 从 backup 逐个移回 |
| `verifying` | 按 `install-manifest.json` 重算 sha256；跑一次 `--nav-test` 冒烟 | 不通过 → 回滚并写 `rolled_back` |
| `done` | 删除 backup，写 `install-state.json`，重新启动主程序 | — |

**为什么需要 `updater.exe`**：Windows 不允许覆盖/删除正在运行的 exe。主程序自己改自己是改不动的，必须有一个**没被占用**的独立小进程来做改名和移动。这个辅助进程随包分发、体积极小（可以是 Node 单文件或 Go 小程序），只接受 `--swap <installDir>` 一个参数，不联网、不读用户数据。

**如果不想引入辅助进程（MVP 简化版）**：让 NSIS 在 `customInstall` 里先温和关闭应用（通过 `user32.dll` 的 `FindWindow`/`PostMessage` 发 `WM_CLOSE`，等 8 秒，仍占用则 `taskkill /F` 并写审计），然后由 NSIS 自己做改名替换。代价是强制结束可能丢掉未保存的播放进度。**建议先做这一版，验证流程后再上辅助进程。**

### 6.7 数据保全清单

| 数据 | 位置 | 更新时怎么处理 |
|---|---|---|
| 曲库 / 目录配置 | `userData/music-library.db` | **完全不碰**；只在新版 schema 变化时由 `db.js` 自己的迁移处理 |
| 平台账号 Cookie | `userData/accounts.json` | 不碰；若 §5 服务器模式已启用，则服务端凭据更不碰 |
| 服务器连接 | `userData/server-profile.json`、`server-session.json` | 不碰；access token 过期由 `server:request` 自动 refresh |
| 主题 / 背景 / 布局 | `userData` 下各 JSON 与 `backgrounds/` | 不碰；新增主题 token 由 §3 的 `store.js` 迁移兜底 |
| 元数据缓存 | `userData/meta-cache/` | 可保留；格式变更时按缓存版本键自然失效，不必主动删 |
| 用户安装的插件 | 目标：`userData/plugins/` | **必须先迁移**：当前设计里 `plugins/` 随包在程序目录，升级会被覆盖。v1 起把用户插件根迁到 `userData/plugins`，程序目录只留内置插件 |
| 安装态 / 更新日志 | `<installDir>/install-state.json`、`userData/install-history.json` | 前者由更新器改写，后者只追加 |
| 待更新暂存 / 备份 | `<installDir>/.msp-update/` | 更新成功后删 backup；连续两次失败保留最近一份 backup 供人工恢复 |
| `msp-server/` | **独立进程，不在 Electron 包里** | 桌面端更新不触碰；服务端升级走 §5.10 的 systemd + tar.gz 流程 |

### 6.8 版本比较与通道策略

版本号是日期式 `YY.MM.DD`，不是标准 semver。统一用一个纯函数比较（放进 `src/lib/version.mjs`，与 §3.5 的纯函数体系一致）：

```js
export function compareVersion(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
```

决策表：

| 情况 | 动作 |
|---|---|
| `新 > 已装` 且 `新 >= minVersion` | 正常升级 |
| `新 == 已装` | 提示“已是最新”，可选择“修复安装”（覆盖同名文件，不动数据） |
| `新 < 已装` | 拒绝，提示“安装包比当前版本旧”；除非清单带 `forceDowngrade` 且用户二次确认 |
| `新 > 已装` 但 `< minVersion` | 拒绝，提示“请先升级到 x.y.z”（防漏迁移） |
| `channel` 不同（stable ↔ beta） | 拒绝自动切换，提示“跨通道安装请确认会重置到该通道版本” |
| `install-state.json` 缺失 / 损坏 | 按 `recover`：仍装到原目录，但强制完整校验 + 写新状态文件 |

### 6.9 校验、签名与失败处理

- **完整性**：`install-manifest.json` 列出每个程序文件的 sha256；`staged` 和 `verifying` 各验一次。缺文件/哈希不符 → 不进入替换。
- **真实性**：清单里的 `signature` 用宿主内置 ed25519 公钥验证（复用 §4.18.2 的规范化 JSON + 签名方案）；安装包本身另有 Authenticode 签名。两者都不通过时宁可不装。
- **不碰数据**：校验范围严格限制在程序目录，`userData` 路径只用于读 `install-history.json` 追加日志。
- **中断恢复**：`phase` 是状态机的持久化锚点。下次启动按 `phase` 决定续做、回滚还是忽略：
  - `staged` → 续做或校验失败后丢弃；
  - `swapping` → 直接回滚（无法确定改到哪一步）；
  - `verifying` → 重跑校验；
  - `rolled_back` → 正常启动旧版，并在设置页显示“上次更新失败，已恢复”。
- **日志**：`userData/install-history.json` 与 `<installDir>/.msp-update/update.log`，只记版本、时间、阶段、错误码，**不记 Cookie / token / 用户路径以外的敏感信息**。

### 6.10 便携版与 Linux 的处理

| 载体 | 能不能“点击即更新” | 方案 |
|---|---|---|
| NSIS `Setup.exe` | **能**，本节主线 | 安装器读注册表 + 原位替换 |
| `portable.zip` | 不能自动运行内部脚本 | 提供一个 `update.cmd`（随包）让用户在原目录运行：读同目录 `install-state.json` → 解压到 `.msp-update/pending` → 调 `updater.exe --swap`；`userData` 仍不动 |
| Linux `tar.gz` | 不能“双击安装” | 按 §5.10.1 由 systemd + 部署脚本处理：`systemctl stop` → 备份 `/opt/msp-server` → 解压 → `start` → `/health` 验收；桌面版若出 Linux 包，同理用 deb postinst 读取 `/opt/msp-music/install-state.json` |
| macOS `.dmg` | 本轮不做 | 如以后支持，用 `Sparkle` 或自定义 `install-state.json` 走同一状态机 |

### 6.11 与服务器 / 插件系统的咬合

- **第 3 部分（渲染层）**：新增 `views/settings-update.js`，在设置页显示当前版本、通道、更新历史、回滚提示；走 P3 视图注册表，不往 `index.html` 塞脚本。
- **第 4 部分（插件）**：更新前把用户插件从旧程序目录复制到 `userData/plugins`（§6.7）；更新后用 §4.18.2 的签名校验逐个加载，签名失败的插件禁用但不删文件。
- **第 5 部分（服务器）**：桌面端更新不碰 `msp-server/`；但 `install-manifest.json` 的 `apiVersion` 字段要记录客户端期望的服务器 API 版本，连到不兼容的服务器时提示“请升级服务端”，而不是让播放悄悄失败。
- **事件总线**：新增 `update:state` 事件（在第 3.6 的六类之外扩展），渲染层用它显示更新进度条；订阅同样包 `try/catch`。

### 6.12 分期与验收

| 阶段 | 工作量 | 内容 | 验收 |
|---|---|---|---|
| **U0** | 0.5 天 | `install-manifest.json` + `install-state.json` 读写 + `compareVersion` 纯函数与单测 | 版本号比较覆盖等同/升降级/缺字段 |
| **U1** | 1 天 | NSIS `customInit` 原位检测 + 首次安装/升级分支 + 拒绝降级 | 双击新包不弹目录选择，装完还在原目录；旧包被拒 |
| **U2** | 1–2 天 | staging → 温和关闭 → 替换 → 回滚状态机（MVP 用 NSIS 直替） | 杀掉安装器后能回滚；应用运行时升级不丢曲库 |
| **U3** | 1 天 | `updater.exe` 辅助进程 + 崩溃恢复 + 设置页更新状态 | 强制关闭不再丢进度；`phase=swapping` 中断能恢复 |
| **U4** | 1 天 | 清单签名、插件迁移、便携版 `update.cmd`、文档 | 篡改清单被拒；用户插件升级后仍在 |

合计约 **4–5 天**。U1 之后就能演示“重复安装自动原位升级”，U2 之后才敢给真实用户用。

**硬性验收清单**

- [ ] 在装有 v1 的机器上双击 v2 安装包 → 安装目录与 v1 **完全相同**，卸载表只有一条记录。
- [ ] 更新前后 `music-library.db` 的曲数、 favorites、最近播放一致；`accounts.json`、`server-profile.json` 内容一致。
- [ ] 更新后再打开软件 → 首次启动向导**不再出现**（`msp-onboarded` 保留），仍保持原来的本地/服务器模式。
- [ ] 双击比当前旧的安装包 → 明确拒绝，且**不改动任何文件**。
- [ ] 更新过程中强杀安装器 → 下次启动自动回滚到旧版本，能正常播放。
- [ ] 更新中途断电 → 状态机从 `phase` 恢复到 `rolled_back`，数据完好。
- [ ] 用户安装的插件升级后仍可用（签名校验通过），内置插件被正确覆盖。
- [ ] 更新后 `npx electron . --nav-test` 返回 `ALL OK`。

---

## 7. 第六部分：路线图与工时

### 7.1 三条并行的轨道

插件系统和渲染层重构**前两阶段可以并行**，之后必须合流；服务器作为第三条轨道，S0/S1 不碰视图内部，可以同期推进：

```
周 1  ┌─ 轨道 A：渲染层 P0（半天）+ P1（1-2 天）
      ├─ 轨道 B：插件 manifest 规范定稿 + 目录设计（0.5 天，纯设计）
      └─ 轨道 C：服务器 S0 删除 LAN 互通 + 首次启动模式骨架（0.5-1 天）
周 2  ┌─ 轨道 A：P2 状态层 store.js（2 天）
      ├─ 轨道 B：plugin-host.js 骨架 + 声明式插件加载（2-3 天）
      └─ 轨道 C：S1 登录/曲库 API/Range 流（第 1 周）
周 3  ┌─ 合流：P2 的 bus.js 接上 plugin-host（1 天）
      ├─ 合流：P1 第一个真实插件 —— LRCLIB 歌词源（1 天）
      └─ 轨道 C：S1 首次启动向导 + 连接视图 + server:request（收尾）
周 4-5 ┌─ 轨道 A：P3 视图模块化（1-2 周，与轨道 B 交错）
       ├─ 轨道 B：iframe 沙箱 + 插槽（与 P3 的视图契约绑定）
       └─ 轨道 C：S2 provider-broker + 加密凭据（1 周）
周 6  ┌─ P4 收尾：安装 UI、签名、权限弹窗、打包白名单、文档
      └─ 轨道 C：S3 多设备同步（1 周）
周 7  └─ 轨道 C：S4 TLS/限流/审计/备份（0.5-1 周，与 P4 收尾交错）
```

### 7.2 里程碑

| 里程碑 | 内容 | 判定标准 | 累计工期 |
|---|---|---|---|
| **M0** | P0 构建管线通 | `--nav-test` ALL OK，`index.html` 降到 8k 行 | 0.5 天 |
| **M1** | 插件内核能加载声明式插件 | 一个 JSON 插件装上、启用、生效、卸载 | 3–4 天 |
| **M2** | 第一个真实插件跑起来 | LRCLIB 歌词源返回歌词并渲染 | 5–6 天 |
| **M3** | 音源 provider 契约 | 内置 QQ/网易 走注册表，插件可注册新源 | 2 周 |
| **M4** | 渲染层可插拔 | 新视图只改插件自己的文件；6 个插槽可用 | 3–4 周 |
| **M5** | 可分发 | 打包白名单正确，`.mspx` 安装/签名/权限弹窗 | 4–5 周 |
| **M6** | 服务器远程登录可用（S1） | 输 IP/域名 + 账号密码登录，曲库与 Range 流正常 | 5–6 周 |
| **M7** | 平台凭据只存服务端（S2） | 扫码/短信导入，重启后可用，日志无 Cookie 明文 | 6–7 周 |
| **M8** | 服务器可公网部署（S4） | TLS/HSTS、限流、审计、备份恢复全绿 | 7–8 周 |
| **M9** | 新安装包自动原位升级（U2） | 重复安装不换目录、数据不丢、中断能回滚 | 8–9 周 |

### 7.3 最小 PoC（2 天，建议立刻做）

**目标**：验证整条链路，不写一行 UI。

1. 建 `plugins/com.example.lrclib/{plugin.json, main.js}`；
2. `plugin-host.js` 只做三件事：扫目录、校验 manifest、`fork` 子进程；
3. `lyrics.resolve` 返回 LRC 字符串；
4. 宿主把它塞进现有歌词渲染函数（**就一行**）。

**如果这个 PoC 能在 2 天内跑通，"插件系统可行"这个结论就有了实证**；如果跑不通，说明瓶颈在宿主抽象而不在加载器——早发现比晚发现好。

**前置条件（2026-11-29 复核）**：`node_modules/electron/dist` 现已存在，不必重装 Electron；但 `esbuild` / `vitest` 尚未安装。若换机器重装，可用：

```bash
cd MSP-Music-Beta
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
npm i -D esbuild vitest
npx electron --version
```

---

## 8. 第七部分：验收指标

### 8.1 客观指标

| 指标 | 现状 | M2 | M5 |
|---|---:|---:|---:|
| `index.html` 行数 | 18,397 | ~7,930 | < 8,000（主脚本已全部外置） |
| `localStorage.` 直接调用 | 72 | 0 | 0 |
| `$('…')` 调用 | 702 | ~500 | 视图内 < 100/文件 |
| 新增一个视图的改动文件数 | 4 | 3 | **1** |
| 新增一个音源的改动文件数 | 4 | 4 | **1**（插件自己的） |
| IPC 通道数 | 103（含 7 条 `lan:*`） | 97（删 7 条 LAN，加 `plugin:call`） | 97 |
| `--nav-test` | ALL OK | ALL OK | ALL OK |
| 冷启动时间 | 基线 | −10%（无 CDN） | −25%（懒挂载视图） |
| 服务器：输地址+账号密码登录 | 不存在 | S1 可用 | S4 支持域名+TLS 指纹校验 |
| 服务器：平台密码进服务端次数 | 不适用 | 0 | 0 |
| 服务器：登录接口限流 | 无 | 5 次/分钟/账号 | 锁定+审计全开 |
| 客户端 LAN 残留（IPC/文件/UI/键） | `lan-server.js` + 7 IPC + 2 配置 + 1 键 | 0 | 0 |
| 首次启动模式选择 | 不存在 | 有，默认 local | 可随时切换 |

### 8.2 主观验收（用户视角）

1. **装一个歌词插件**：设置 → 插件 → 拖入 `.mspx` → 看到权限卡片 → 启用 → 播放一首歌 → 歌词来自插件源。
2. **插件崩溃不拖垮播放器**：杀掉插件进程 → 提示一次 → 音乐继续放。
3. **禁用即恢复**：禁用插件后，歌词立刻回退到内置源。
4. **主题插件**：装上后侧栏出现新主题选项，切换即时生效。
5. **卸载干净**：卸载插件后 `plugins/` 下无残留、设置页无残项。
6. **首次启动二选一**：全新安装先看到“本地使用 / 连接服务器”，选本地直接进播放页、无网络请求；选服务器才出现地址与账号密码。
7. **远程听歌**：在客户端填 `music.example.com` 与账号密码 → 登录后看到曲库 → 拖进度 → 歌词出现。
8. **换台设备接着听**：另一台设备登录同账号，收藏/歌单出现；原设备收到 `server:device-added`。
9. **服务器重启不掉登录**：平台 Cookie 加密保存，重启后在线搜歌仍可用，且用户无需重输密码。

### 8.3 反向验收（防"做完了但其实不行"）

- [ ] 拔掉网线启动 → 界面样式正常（证明 Tailwind 已本地化）
- [ ] 断网启用歌词插件 → 明确提示"网络不可用"，不白屏、不卡死
- [ ] 装一个故意 `throw` 的插件 → 宿主正常，只有该插件标红
- [ ] 装一个 `permissions` 越权的插件 → 设置页显示"缺少权限"，调用被拒
- [ ] 把 `node_modules` 删掉重装 → `npm run build:ui && npx electron .` 能起（证明构建不依赖隐式全局）
- [ ] 服务器日志 `grep -i 'cookie\|password'` → 零命中（证明脱敏有效）
- [ ] 用 `?t=` 访问 `/stream/:id` → 401（证明 token 只走请求头）
- [ ] 连续输错 10 次密码 → 账号锁定 15 分钟且有审计记录
- [ ] 客户端启动后用 `netstat -ano` 看端口 → 无任何监听（证明 LAN 真的删了，不是改名）
- [ ] `grep -r 'lan:\|lan-server\|msp_lan_peer_tokens' main.js index.html preload.js` → 零命中
- [ ] 全新安装首次启动 → 只出现模式选择，不出现账号密码框；选本地后可直接播放

---

## 附录 A：文件清单

### A.1 现有文件

| 文件 | 行数 | 角色 | 在本次改造中的去向 |
|---|---:|---|---|
| `main.js` | 4,563 | 主进程 | 拆出 `plugin-host.js`、`providers/registry.js`；**删除 `require('./lan-server')`、`lanServerHooks()` 与 7 条 `lan:*` IPC** |
| `index.html` | 18,397 | 渲染层单体 | 样式→`src/renderer/styles/`，JS→`src/renderer/main.js`，剩骨架；**删设置页 LAN 区块（约 7012-7040）与其逻辑（约 15925-16091）** |
| `preload.js` | 241 | 桥 | 追加 `plugin:call`、`server:request`；新增 `plugin-preload.js` |
| `ui-shell.css` | 1,610 | 外壳样式 | 主题 token 化后并入 `src/renderer/styles/` |
| `db.js` | 341 | 曲库 | 本地模式不动（`library:*` 能力在 host 侧包一层） |
| `mpv-engine.js` | 480 | 播放引擎 | 不动（`audio:dsp` 走宿主合并，见 §4.12） |
| `lan-server.js` | 521 | 局域网 | **整个文件删除**，不迁移、不复用（§5.1） |
| `login-preload.js` | 61 | 登录窗桥 | 不动（指平台账号登录窗） |

### A.2 新增文件（目标态）

```
build.mjs
install-manifest.json         随包清单（版本、哈希、签名、minVersion）
updater.exe / updater/        独立替换辅助进程（Windows）
build/installer.nsh           NSIS 钩子：原位检测 + staging
src/lib/version.mjs           日期式版本号比较纯函数
src/core/update-state.mjs     安装态读写 + 阶段状态机
src/views/settings-update.js  设置页：版本 / 通道 / 更新历史 / 回滚提示
src/
  renderer/main.js          入口（bootstrap）
  renderer/styles/app.css
  core/store.js  core/bus.js  core/player.js  core/nav.js  core/viewport.js
  lib/lrc.js  lib/match.js  lib/time.js  lib/cue.js  lib/text.js  lib/format.js
  views/{onboarding,home,playlist,album,favorites,audio,tune,player,settings,server,...}.js
  views/index.js
plugin-host.js
plugin-preload.js
providers/registry.js
providers/{netease,qq,kugou,bilibili}.js
plugins/                     内置插件（随包分发）
tests/                       vitest
msp-server/                  独立服务器（Node 22.5+，不进 Electron 包）
  package.json  server.yaml.example
  bin/setup.js              owner 初始化、邀请码
  src/gateway.js            Fastify 路由、schema、限流
  src/auth.js               scrypt、access/refresh、设备绑定
  src/library.js            扫描、元数据、搜索
  src/stream.js             Range 流 + 短时签名 URL（新写，不复用已删除的 lan-server.js）
  src/provider-broker.js    平台登录态与在线搜歌
  src/vault.js              AES-256-GCM 凭据保险箱
  src/event-hub.js          WebSocket（复用 bus 事件名）
  src/db/schema.sql         users/sessions/credentials/... 迁移
  src/routes/               服务器专属路由（桌面端无服务，不共享）
  tests/                    auth/stream/vault 集成测试
```

---

## 附录 B：术语表

| 术语 | 含义 |
|---|---|
| **IIFE** | 立即调用的函数表达式。本项目渲染层整体就是一个 IIFE，所以叫"巨型函数"而非"全局泥潭" |
| **manifest** | `plugin.json`，描述插件身份、权限与贡献点 |
| **runtime** | 插件运行形态：`declarative` / `isolated` / `ui` |
| **contributes** | 插件声明"我提供什么"（歌词源、视图、主题…） |
| **capability** | 宿主提供给插件的一组受权限约束的方法 |
| **插槽 slot** | 宿主 UI 里预留的空容器，插件往里挂内容 |
| **Bit-perfect 直通** | 本项目 mpv DSP 链全关时 `af` 为空字符串，音频位精确输出 |
| **`--nav-test`** | `main.js` 内置冒烟测试：自动点 16 个入口并收集 `window.onerror`，成功返回 `ALL OK` |
| **MSP 账号** | 服务器侧账号，账号密码只用于登录本服务器；与音乐平台账号是两回事（§5.4） |
| **provider-broker** | 服务器端平台账号代理：保管登录态，替客户端搜索在线歌曲并返回播放地址 |
| **TOFU** | Trust On First Use：首次连接记住 TLS 指纹，之后变更即告警 |
| **refresh token 轮换** | 每次刷新签发新 token 并吊销旧 token；旧 token 被重用则吊销整个家族 |
| **本地模式 / 服务器模式** | 首次启动二选一：前者纯单机、无网络服务；后者只发出向连接到独立 `msp-server` |
| **`appMode`** | `store.js` 中记录当前模式的键，缺省为 `local`；旧安装没有此键，按本地模式启动 |
| **安装态 `install-state.json`** | 随程序目录存放的安装实例记录：`installId` / `installDir` / `version` / `phase`，安装器据此判断“首次安装还是升级” |
| **`install-manifest.json`** | 新安装包自带的清单：版本、最小可升级版本、每个程序文件的 sha256 与 ed25519 签名 |
| **staging / backup** | `.msp-update/pending` 是新版本暂存区，`.msp-update/backup` 是旧版本备份；更新失败靠它整体回滚 |
| **`updater.exe`** | 独立辅助进程，专门做“改名 + 移动”的文件替换；绕开 Windows 不能覆盖运行中 exe 的限制 |

---

## 结语：一句话

> **先把 `index.html` 的"巨型函数"拆成"有契约的模块"，插件系统才有地方长；而插件系统的第一块砖，不是加载器，是事件总线。服务器的第一块砖，也不是登录页，而是把局域网互通彻底删干净。**

按本文顺序做，第 3 天你应该能看到一个 JSON 插件被装上、启用、生效；第 1 周结束应该能在全新安装的启动页选择“连接服务器”，输 IP/域名和账号密码登上自己的服务器听歌——那一刻起，剩下的事都是工程量，不再是可行性问题。
