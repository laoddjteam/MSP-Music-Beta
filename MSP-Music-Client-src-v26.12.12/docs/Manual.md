# MSP Music 完整手册

[🏠 返回主页](../README.md) | **当前版本：v26.12.3（Beta）**

> 本手册面向两类读者：普通用户按第一、二篇使用；开发者按第三篇「想做什么 → 改哪个文件」直接动手。

---

## 总目录

**第一篇：使用篇**

1. [这是什么软件](#一这是什么软件)
2. [快速开始](#二快速开始)
3. [音频引擎与 Bit-perfect](#三音频引擎与-bit-perfect)
4. [曲库 · 歌手 · 搜索](#四曲库--歌手--搜索)
5. [MSP 服务器账号](#五msp-服务器账号)
6. [外观与个性化](#六外观与个性化)
7. [常见问题 FAQ](#七常见问题-faq)

**第二篇：服务器与插件**

8. [MSP Server 部署与运维](#八msp-server-部署与运维)
9. [管理台功能](#九管理台功能)
10. [插件系统](#十插件系统)

**第三篇：开发篇**

11. [架构心智模型](#十一架构心智模型)
12. [文件职责地图](#十二文件职责地图)
13. [想改什么效果 → 动哪里](#十三想改什么效果--动哪里)
14. [故障排查工具箱](#十四故障排查工具箱)

---

# 第一篇：使用篇

## 一、这是什么软件

MSP Music 是一款「本地优先」的桌面 Hi-Fi 音乐播放器，支持两种使用方式（可随时切换）：

- **纯本地**：扫描本机/共享文件夹，完全离线可用
- **云同步**：登录自建的 MSP Server，获得服务器曲库、收藏与播放记录同步、在线刮削

## 二、快速开始

1. `npm install && npm run build:ui && npm start`（或直接运行打包好的安装版）
2. 首次启动向导：选主题 → 添加音乐文件夹 → 设置关闭行为
3. 想上云：设置 → 账号 → MSP Music 服务器 → 登录（可先「跳过」，随时回来登录）
4. 想要 Bit-perfect：设置 → 音频输出 → 打开「启用 Bit-perfect 引擎」（总开关）→ 选引擎 → 播放本地文件

## 三、音频引擎与 Bit-perfect

### 3.1 两个引擎

| 引擎 | 说明 |
|---|---|
| **自研 Rust**（推荐） | WASAPI 独占/共享输出、FLAC/MP3/AAC/PCM 解码、DSP、ReplayGain、启动预热防吞音 |
| **mpv / FFmpeg** | 备选方案（需 `bin/mpv/mpv.exe`） |

- 引擎选择**重启后保持**；只有「启用 Bit-perfect 引擎」总开关打开时引擎才会接管播放
- 引擎只处理**本地文件**；服务器/在线歌曲走流媒体通道（设计如此）

### 3.2 信号路径面板

播放栏弹出面板实时显示：来源编码（FLAC/AAC/PCM）、采样率、位深、独占/共享、当前引擎、DSP 状态。Bit-perfect 直通时显示「零处理」。

### 3.3 推荐设置

| 场景 | 配置 |
|---|---|
| 母带直通 | 独占输出 ✓ + DSP 全关 + 音源原生采样率（设备需支持） |
| 设备不支持独占 | 保持独占开关，引擎自动回退共享模式（非位完美） |
| 小音量听感 | 软件音量 ✓（独占下系统音量无效） |

## 四、曲库 · 歌手 · 搜索

### 4.1 曲库
- 设置 → 音乐文件夹：可添加多个（含 SMB/NAS 共享路径）
- 扫描自动识别 CUE 分轨；元数据（标题/歌手/专辑/封面/歌词）由**服务器刮削**或本地 .lrc 提供
- 客户端本地曲目会自动匹配服务器刮削结果借用封面

### 4.2 歌手页
- 侧栏「歌手」：左侧歌手列表（官方照片自动刮削，回退曲目封面），右侧歌手详情
- 歌手名自动合并别名（「宇多田光 (宇多田ヒカル)」≡「宇多田光」）
- 支持播放全部、查看该歌手所有曲目

### 4.3 搜索
- 回车进入搜索页，聚合多来源：本地 / 服务器 / 网易云 / QQ / 酷狗 / YouTube / Spotify
- 顶部筛选按钮按来源过滤；服务器来源播放走签名流地址

### 4.4 卡片快捷菜单
主页歌曲卡片悬停 → 左上角三点 → 背景虚化 + 功能圆环飞出：
播放 / 下一首播放 / 收藏 / 查看专辑 / 查看歌手 / 在文件夹中查看 / 歌曲信息（Esc 或点空白关闭）

## 五、MSP 服务器账号

- 登录：服务器地址（如 `192.168.1.134:18753`）+ 账号或邮箱 + 密码
- 邮箱已验证的账号走「密码 → 滑块 → 邮箱验证码」完整流程；未验证/未配置 SMTP 时自动跳过验证码
- 退出登录回到本地模式；重新登录自动恢复
- 所有凭据保存在本地 userData（`msp-session.json`），refresh token 30 天

## 六、外观与个性化

- 深浅主题跟随选择；自定义壁纸（图片/GIF/视频）+ 高斯模糊 + 黑白遮罩，**界面文字色自动跟随遮罩深浅**
- 液态玻璃质感开关与强度
- 面板透明度、关闭行为（询问/托盘/退出）
- 配置可导出 `.msp` 文件（内嵌壁纸），换机一键恢复

## 七、常见问题 FAQ

**Q：切了引擎还是浏览器解码？**
按顺序检查：①「启用 Bit-perfect 引擎」总开关是否打开（最大概率）；②播放的是不是**本地文件**（服务器/在线歌曲不走引擎）；③是否彻底退出旧实例后重启（单实例锁）。

**Q：重启后设置变了/界面是旧的？**
客户端有单实例锁，`npm start` 只会唤起挂着的旧窗口——托盘右键退出后再启动。前端改动需要 `npm run build:ui`。

**Q：封面/歌词不显示？**
刮削在**服务器端**执行：管理台 → 曲库 → 重新扫描/手动刮削。刮削完成客户端重新登录或刷新即可拿到封面歌词（本地 .lrc 优先）。

**Q：服务器歌曲没有验证码直接登录了？**
账号邮箱未标记已验证或服务器未配置 SMTP 时，客户端自动跳过验证码。完整流程需在管理台配置 SMTP 并验证邮箱。

**Q：播放本地歌开头吞音？**
已内置启动预热。若仍出现，检查磁盘/NAS 网络读取速度；独占模式下设备缓冲较严格。

**Q：深色模式下部分文字黑色看不清？**
若开启了自定义壁纸，文字色自动跟随遮罩（黑白遮罩切换处有过渡）；纯主题下请反馈具体界面截图。

---

# 第二篇：服务器与插件

## 八、MSP Server 部署与运维

> 📌 v26.12.3 起服务器源码与部署工程已拆分到独立仓库，本仓库只含客户端。以下部署说明针对服务器仓库（历史内容保留备查）。

### 8.1 手动部署（Linux + Node 22+）

```bash
cd msp-server && npm install
npm start
# 数据目录：var/（SQLite 曲库、日志、备份、artists/ 歌手照片）
```

### 8.2 fnOS 应用（推荐）

`fnos/` 目录为飞牛 fnOS 打包工程：`fnos/README.md` 有完整说明；`build-fpk.cjs` 打包 fpk，`deploy_server.py` / `reinstall_app.py` 部署脚本。fnOS 下服务启停请用 `appcenter-cli stop/start mspmusic` 或应用中心界面。

### 8.3 安全

- 所有 API 需 Bearer Token；音频流走限时签名地址（最长 24h，支持 Range）
- 密码 PBKDF2；refresh token 30 天；登录限速防爆破
- 对外暴露请走 TLS 反向代理（参考 `docs/cloudflare-tunnel-guide.md`）

## 九、管理台功能

`http://<NAS>:18753/admin`（owner 账号登录）：

| 模块 | 功能 |
|---|---|
| 概览/系统监控 | 内存磁盘、运行信息、**运行日志**（刷新/自动刷新/下载） |
| 曲库 | 扫描、手动刮削（封面/歌词/歌手照片）、曲目列表 |
| 歌词 | 本地 .lrc 目录导入与匹配（双向模糊 + 文件名兜底） |
| 用户 | 增删、封禁、邮箱绑定 |
| 设置 | SMTP 邮箱验证码、刮削源与开关、媒体目录 |
| 备份 | 数据库/配置备份与恢复 |

## 十、插件系统

插件运行在 `utilityProcess` 隔离进程，通过宿主受控能力访问音源/歌词 API，无 `ipcRenderer`/Cookie/裸 spawn 权限。内置 `com.msp.bilibili`、`com.msp.lrclib`。开发见 `docs/Plugin-System-and-Renderer-Refactor.md`（仓库外存档）与 `tools/plugin-pack.mjs`。

---

# 第三篇：开发篇

## 十一、架构心智模型

```
index.html（界面骨架）
   └── dist/renderer.js（src/renderer/main.js esbuild 打包）
            ├── core/   视图注册 · 事件总线 · store
            └── 渲染层逻辑（曲库/播放/设置/歌手/圆环菜单…）
main.js（主进程）
   ├── 引擎调度：engine-kind.json 持久化 → mpv-engine | native-engine
   ├── native-engine → spawn msp-audio-engine.exe（stdin/stdout JSON-lines）
   ├── MSP 会话：msp-session.json + msp-request 代理（自动带 token/刷新）
   └── IPC 全表见 preload.js
msp-audio-engine（Rust）
   └── decode(symphonia) → DSP → WASAPI(独占/共享) → 事件回传 progress/params
msp-server（Node）
   └── gateway（路由+鉴权）→ db(SQLite) / library(扫描) / scraper(刮削) / stream(签名流) / mailer(SMTP)
```

## 十二、文件职责地图

| 想找什么 | 位置 |
|---|---|
| 主窗口创建/托盘/关闭行为 | `main.js` |
| 引擎切换与持久化 | `main.js` → `setEngineKind`（engine-kind.json） |
| Rust 引擎 IPC 协议 | `native-engine.js`（客户端适配层）；引擎源码见独立仓库 |
| 播放决策（引擎 vs 浏览器解码） | `src/renderer/main.js` → `playSong` / `startEnginePlayback` |
| 服务器曲目接入/封面匹配 | 同上 → `syncServerTracksIntoLibrary` / `preloadServerCovers` |
| 搜索聚合与筛选 | 同上 → `showSearchResults` / `buildSearchRow` |
| 圆环菜单 | 同上 → `openOrbitalMenu` / `orbitalActions` |
| 歌手页 | 同上 → `renderArtists` / `renderArtistDetail` |
| 主题/壁纸/玻璃 | `src/renderer/styles/app.css`（`body[data-theme]`、`body.bg-active`） |
| 服务器路由 | 独立仓库 `msp-server`（本仓库不含） |
| 刮削/歌手照片 | 独立仓库 `msp-server` → `src/scraper.js` |

## 十三、想改什么效果 → 动哪里

| 目标 | 改法 |
|---|---|
| 改主页布局 | `index.html` `#home-view` + `src/renderer/main.js` `renderHome` |
| 加一个搜索来源 | `showSearchResults` 加来源块 + `buildSearchRow` badge/点击 + `index.html` 筛选按钮 |
| 加引擎能力 | Rust `player.rs` 加命令 → `native-engine.js` 适配 → 渲染层调用 |
| 改主题色 | 设置 → 个性化（accent 覆盖），或 `app.css` 变量块 |
| 加服务器 API | `gateway.js` 路由（注意 owner 鉴权与审计）→ 客户端 `mspRequest` 调用 |
| 出安装包 | `npm run dist`（产物到 `release-new/`，不入库） |

### 构建与发布纪律

1. 改 `src/renderer/**` 后必须 `npm run build:ui`（客户端加载的是 dist）
2. 改 Rust 后 `cargo build --release` 并复制 exe 到 `bin/engine/`
3. 服务器更新：替换 NAS 上 `server/src/` + `server/admin/` 后 `appcenter-cli stop/start mspmusic`
4. 重启客户端前**托盘彻底退出**（单实例锁）

## 十四、故障排查工具箱

| 症状 | 工具/位置 |
|---|---|
| 引擎不接管 | `userData/engine-debug.log`（每次播放尝试/失败原因/引擎日志） |
| 引擎类型重置 | `userData/engine-kind.json` 是否存在 |
| 服务器 500 | 管理台 → 运行日志，或 `/var/log/apps/mspmusic.log` |
| 界面没更新 | `dist/` 时间戳 vs `src/`；托盘彻底退出重开 |
| 会话丢失 | `userData/msp-session.json`（auto=false 只存内存） |
| 登录窗口没弹出 | 设置页按钮 → 主进程日志 `[msp-login]` |
