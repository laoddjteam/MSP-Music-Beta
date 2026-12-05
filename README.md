<div align="center">

# 🎵 MSP Music (Beta)

**本地优先的 Hi-Fi 音乐播放器 · 双引擎 Bit-perfect · 自建音乐服务器 · 歌手与刮削**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)
[![Platform](https://img.shields.io/badge/Platform-Windows-success.svg)]()
[![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)]()
[![Rust](https://img.shields.io/badge/Engine-Rust-DEA584?logo=rust&logoColor=white)]()

[功能特性](#-核心特性) • [快速开始](#-快速开始) • [源码结构](#-源码结构) • [服务器部署](#-msp-server-服务器) • [完整手册](./docs/Manual.md)

</div>

<p align="center">
  <img src="./docs/screenshot-onboarding.png" alt="MSP Music" width="760">
</p>

---

> 📌 当前版本：`v26.12.3`　|　Beta 阶段，欢迎提交 Issue。
> 改版本号：`npm run version:set 26.12.3`，界面自动同步。

## 📖 简介

**MSP Music** 是一款以本地曲库为核心的桌面 Hi-Fi 音乐播放器，由三部分组成：

| 组件 | 说明 |
|---|---|
| **桌面客户端** | Electron 应用：曲库管理、播放、DSP、歌词、歌手页、插件 |
| **自研 Rust 引擎** | `msp-audio-engine`：WASAPI 独占/共享输出、FLAC/MP3/AAC 解码、DSP、ReplayGain |
| **MSP Server** | 部署在 NAS 上的 Node 服务：曲库扫描刮削、账号、收藏与播放记录同步、流地址签发 |

## ✨ 核心特性

### 音频引擎（Bit-perfect）
- **双引擎可切换**：自研 Rust 引擎（推荐）与 mpv / FFmpeg，重启保持选择
- **WASAPI 独占输出**：绕过系统混音器，按音源原生采样率/位深直通声卡；独占不可用时自动回退共享
- **实时信号路径面板**：来源编码（FLAC/AAC/PCM…）、采样率、位深、独占/共享一目了然
- DSP：10 段 EQ、前置增益、声道平衡、立体声宽度、FIR 卷积、ReplayGain
- CUE 分轨、断点续播、Gapless 预载

### 曲库与歌手
- 多文件夹曲库扫描、封面/歌词刮削（网易云源，本地 .lrc 优先）
- **歌手页**：按歌手聚合，官方歌手照片自动刮削，两栏浏览 + 歌手详情 + 播放全部
- 专辑视图、我的收藏、最近播放、每日推荐、播放统计
- 搜索聚合本地 / 服务器 / 网易云 / QQ / 酷狗 / YouTube / Spotify 来源

### MSP 服务器（自建云）
- 账号登录（密码 + 邮箱验证码，SMTP 可配）、可跳过登录纯本地使用
- 服务器曲库浏览与播放（限时签名流地址），封面 / 歌词同步
- 收藏、播放记录云同步
- 管理台：用户 / 曲库扫描刮削 / 运行日志 / 备份 / 邮箱验证码配置

### 体验
- 深浅主题、自定义壁纸（玻璃面板文字色自适应）、液态玻璃质感
- 歌曲卡片悬浮三点 → 背景虚化 → 功能圆环飞出菜单（播放 / 下一首播放 / 收藏 / 查看专辑 / 查看歌手 / 在文件夹中查看 / 歌曲信息）
- 滚动歌词 / 翻译 / 全屏模式 / B 站 MV 叠加
- 插件系统（音源 / 歌词能力扩展）

## 🚀 快速开始

```bash
# 客户端（Windows，Node 22+，Rust 工具链可选）
npm install
npm run build:engine   # 编译 Rust 引擎（bin/engine 内已有编译版可跳过）
npm run build:ui       # 构建前端 bundle → dist/
npm start              # 启动客户端
```

开发常用命令：

```bash
npm run watch:ui       # 监听 src/renderer 变化自动构建
npm run test:unit      # 渲染层纯函数与插件/更新单测
npm run test:smoke     # Electron 冒烟测试
npm run version:set 26.12.3
```

> ⚠️ 客户端有单实例锁：重新构建后请**托盘彻底退出**旧实例再启动，否则唤起的是旧窗口。

```bash
# 服务器（fnOS 应用市场一键安装，或任意 Linux + Node 22+）
cd msp-server && npm install && npm start   # 默认监听 :18753
```

## 📦 源码结构

```
├── main.js                  # Electron 主进程（窗口/托盘/登录/引擎调度/IPC）
├── preload.js               # 渲染层安全桥接
├── index.html               # 界面骨架
├── db.js                    # 客户端本地 SQLite
├── mpv-engine.js            # mpv 引擎适配层
├── native-engine.js         # Rust 引擎适配层（stdin/stdout JSON-lines IPC）
├── plugin-host.js           # 插件宿主
├── update-state.js          # 更新器
├── msp-login.html           # 独立登录窗口
├── src/
│   ├── renderer/main.js     # 渲染层全部逻辑（esbuild → dist/renderer.js）
│   ├── renderer/styles/     # 主题样式源 → dist/app.css
│   ├── lib/                 # 纯函数（LRC 解析、搜索评分…）
│   └── core/                # 渲染层基础设施（视图注册、总线、store）
├── msp-audio-engine/        # 自研 Rust 音频引擎源码
├── msp-server/              # 服务器源码 + 管理台（admin/）
├── fnos/                    # 飞牛 fnOS 打包与部署（fpk）
├── plugins/                 # 内置插件（bilibili / lrclib）
├── scripts/                 # 构建/校验脚本
├── tests/                   # 测试
└── dist/                    # 构建产物（本地生成，不入库）
```

## 🖥️ MSP Server 服务器

- **部署**：见 [fnos/README.md](./fnos/README.md)（fnOS 一键）或手动 `npm start`
- **管理台**：`http://<NAS>:18753/admin` —— 曲库扫描 / 刮削（封面·歌词·歌手照片）/ 用户 / 运行日志 / 备份
- **客户端登录**：设置 → 账号 → MSP Music 服务器（账号/邮箱 + 密码/验证码）
- 所有 API 需 Bearer 鉴权；音频流走限时签名地址，支持 Range 断点续传

## 🧩 插件系统

插件运行在 `utilityProcess` 隔离进程中，只能经宿主提供的受控能力工作，拿不到 `ipcRenderer`、账号 Cookie 或裸 `spawn`。内置：`com.msp.bilibili`（B站音源）、`com.msp.lrclib`（歌词）。

## 📚 完整手册

安装、曲库、引擎调优、服务器运维、故障排查请看 **[docs/Manual.md](./docs/Manual.md)**。

## 📄 License

[GPL-3.0](./LICENSE)
