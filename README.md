<div align="center">

# 🎵 MSP Music (Beta)

**本地优先的 Hi-Fi 音乐播放器 · Bit-perfect 输出 · 独立音乐服务器 · 插件化音源**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-success.svg)]()
[![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)]()
[![SQLite](https://img.shields.io/badge/Library-SQLite-003B57?logo=sqlite&logoColor=white)]()

[功能特性](#-核心特性) • [快速开始](#-快速开始) • [两种模式](#-两种使用模式) • [插件系统](#-插件系统) • [独立服务器](#-独立服务器-msp-server) • [完整手册](./docs/Manual.md)

</div>

<p align="center">
  <img src="./docs/screenshot-onboarding.png" alt="首次启动向导" width="760">
</p>

---

> 📌 **当前版本**：`v26.11.28`　|　项目处于 Beta 阶段，欢迎提交 Issue。
> 🔧 改版本号只需一条命令：`npm run version:set 26.12.01`，界面版本号会自动同步。

## 📖 简介

**MSP Music** 是一款以「本地曲库」为核心的桌面音乐播放器：自动扫描、CUE 分轨、封面与歌词刮削、mpv 位精确输出、均衡器与 DSP 调音台，深浅主题与自定义背景。

从 v26.11.28 起，桌面端不再内置局域网互通，改为：

1. **本地模式**——纯单机，不监听任何端口；
2. **服务器模式**——连接你自己部署的 `msp-server`，登录后远程取曲库、搜歌、听歌。

首次启动让用户二选一，之后可随时在设置里切换。音源（网易云 / QQ / 酷狗 / B站）既保留内置实现，也已开始迁移为**隔离进程插件**。

## ✨ 核心特性

- **🎵 Bit-perfect 音质**：mpv / FFmpeg 解码，WASAPI 独占输出，支持 DSD（DoP 直通）。
- **🗄️ SQLite 本地曲库**：扫描结果与 CUE 分轨落库，根目录 mtime 未变时跨重启复用缓存，不再全盘重扫。
- **📃 智能刮削与歌词**：QQ / 网易云标签封面，本地 `.lrc` 优先，逐行高亮、简繁转换；LRCLIB 已做成插件。
- **📺 B站 MV 模式**：搜索并播放当前歌曲的 MV，1080P DASH 音视频流；B站搜索/热门/播放地址已迁进插件。
- **🎛 专业调音台**：均衡器、混响、Crossfeed、延迟校正等 DSP。
- **🖥 现代桌面 UI**：三栏布局、Hero 推荐、3D 封面卡堆、行内操作节点、右侧队列、全屏播放页，深浅主题即时切换。
- **🧩 插件系统**：`plugin.json` 清单 + `utilityProcess` 隔离进程 + 权限确认 + `.mspx` 签名包；插件拿不到账号 Cookie。
- **☁️ 独立服务器**：`msp-server` 零运行时依赖（Node 22.5+ 内置 `node:sqlite`），scrypt 账号、邮箱验证码登录、封禁账户、Range 流、AES-256-GCM 凭据保险箱、四平台在线搜歌代理、**全自动歌曲刮削 + 本地歌词库优先**、WebSocket 事件；**Web 管理控制台**含概览、曲库/存储、用户与权限、系统监控、本地歌词库、备份与恢复、域名绑定向导、本地数据路径、SMTP/刮削设置；所有数据本地保存；另有飞牛 fnOS 的 `.fpk` 应用包。
- **⬆️ 原位更新**：新安装包自动识别已安装实例，在原目录升级并保留曲库/账号/插件，失败自动回滚。

## 🚀 快速开始

### 电脑版（Windows / Linux）

```bash
git clone https://github.com/sunji621/MSP-Music-Beta.git
cd MSP-Music-Beta
npm install
npm run build:ui      # 生成 dist/renderer.js 与 dist/app.css
npx electron .        # 开发运行
```

开发时常用命令：

```bash
npm run watch:ui      # 监听 src/renderer 变化自动构建
npm run test:unit     # 渲染层纯函数与插件/更新单测
npm run test:smoke    # Electron 冒烟测试（--nav-test）
npm run pack          # 生成未打包目录
npm run dist          # 生成安装包到 release-new/
```

> 打包前请把 `mpv.exe` 放到 `bin/mpv/mpv.exe`（约 62 MB，未纳入 Git）。GitHub 下载慢时可设置 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

## 🏁 两种使用模式

首次启动会出现一个二选一向导：

| 模式 | 行为 |
|---|---|
| **本地使用** | 扫描本机音乐文件夹，完全离线，**不监听任何端口**；随后进入原有的五步初始设置（主题 / 文件夹 / 关闭行为） |
| **连接服务器** | 输入 IP/域名 + 账号密码，登录后读取服务器曲库；曲库、收藏、历史、在线搜歌都由服务器提供 |

服务器连接使用 TOFU 指纹校验：首次连接记住服务器指纹，变更后拒绝连接，防止中间人攻击。

## 🧩 插件系统

插件运行在 `utilityProcess` 隔离进程中，只能经宿主提供的受控能力工作，**拿不到 `ipcRenderer`、账号 Cookie 或裸 `spawn`**。

内置插件：

- `com.msp.bilibili` — B站搜索 / 热门 / 视频播放地址
- `com.msp.lrclib` — LRCLIB 同步歌词

插件包 `.mspx` 本质是一个 zip：

```text
com.example.foo-1.0.0.mspx
├── plugin.json     必需，清单与权限
├── main.js         isolated 插件入口
└── signature.txt   ed25519 签名（可选）
```

打包与安装：

```bash
npm run plugin:keygen                              # 首次生成签名密钥
npm run plugin:pack -- plugins/com.msp.lrclib      # 生成带签名的 .mspx
node tools/plugin-pack.mjs unsigned <插件目录>     # 开发用未签名包
```

在「设置 → 插件」里安装 `.mspx`、启停插件、确认权限；开发时也可把解压目录直接放进 `plugins/`。详见 [完整手册](./docs/Manual.md)。

## ☁️ 独立服务器 (msp-server)

一个**零第三方运行时依赖**的 Node 服务，使用 Node 22.5+ 内置的 `node:sqlite`：

```bash
cd msp-server
node bin/setup.js --account owner --password '至少8位'
npm start
```

默认监听 `127.0.0.1:18753`，**生产环境必须经 Caddy / nginx 的 443 反向代理**，不要直接暴露。提供：

- scrypt 密码哈希 + access/refresh token 轮换 + 设备绑定；账号连续失败 10 次锁定 15 分钟；
- SQLite 曲库、收藏、历史、设备列表；Range 流 + 60 秒签名短链；
- AES-256-GCM 凭据保险箱：网易/QQ/酷狗/B站 Cookie 加密存储，不回传客户端；
- 在线搜歌代理：搜索 / 播放地址 / 歌词统一走服务端；
- HSTS、TOFU 指纹、限流、审计日志；
- `bin/backup.js`、`bin/restore.js`、`bin/audit.js` 运维脚本。

服务器详细设计与部署清单见 [架构设计文档](./docs/Plugin-System-and-Renderer-Refactor.md)。

## 🗄️ 本地曲库数据库

桌面端 `db.js` 使用 [sql.js](https://github.com/sql-js/sql.js)（SQLite WebAssembly），避免 Electron ABI 下原生模块重编译：

```text
%APPDATA%\msp-music-beta\music-library.db
```

- `tracks`：曲目、CUE 分轨、标题/歌手/专辑/时长/歌词/元数据
- `scan_dirs`：音乐目录 mtime 与扫描结果缓存
- `kv`：配置与迁移数据

数据库文件是标准 SQLite，可用 DB Browser for SQLite 直接打开。

## 🧱 技术栈

| 层 | 桌面端 | 服务器 |
|---|---|---|
| 界面 | HTML/CSS/JS，esbuild 打包到 `dist/` | HTTP JSON + WebSocket |
| 外壳 | Electron 33 | Node.js 22.5+（零运行时依赖） |
| 播放 | mpv / FFmpeg（HTTP Range 直出） | 无 mpv，纯文件流 |
| 数据 | SQLite(sql.js) + localStorage | Node 内置 `node:sqlite` |
| 插件 | `utilityProcess` 隔离进程 | 默认全关 |

## 📁 目录结构

```text
.
├─ index.html              界面骨架（无内联脚本，样式在 dist/）
├─ main.js                 Electron 主进程：扫描 / 刮削 / IPC / 托盘 / 更新
├─ preload.js              contextBridge 白名单
├─ db.js                   桌面端 SQLite 曲库（sql.js）
├─ mpv-engine.js           mpv 进程封装
├─ build.mjs               esbuild 构建脚本
├─ src/                    渲染层源码：core / lib / renderer / styles
├─ dist/                   构建产物（renderer.js + app.css + sourcemap）
├─ providers/              provider 注册表
├─ plugins/                内置插件（B站 / LRCLIB）
├─ plugin-host.js          插件宿主
├─ plugin-package.js       .mspx 签名与安装
├─ tools/plugin-pack.mjs   插件打包工具
├─ update-state.js         原位更新状态机
├─ updater/                独立替换进程
├─ msp-server/             独立服务器（不进 Electron 包）
├─ tests/                  渲染层 / 插件 / 更新单测
├─ scripts/set-version.mjs 版本号唯一入口
└─ docs/
   ├─ Manual.md                          完整使用与开发手册
   └─ Plugin-System-and-Renderer-Refactor.md  架构与方案设计
```

## 📚 完整文档

- [《MSP Music 完整手册》](./docs/Manual.md) — 使用教程、服务器、插件、开发指南、FAQ
- [插件系统与服务器端架构设计](./docs/Plugin-System-and-Renderer-Refactor.md) — 设计决策与验收指标

## ⚖️ 声明

- 本项目采用 **GPL-3.0**，衍生作品需继续开源，详见 [LICENSE](./LICENSE)。
- 仅供学习与个人音乐管理；在线音源版权归原平台及权利人所有，VIP / 无版权内容无法播放，请支持正版。
- 账号登录在平台官方页面完成；本软件不获取、不上传平台账号密码。
