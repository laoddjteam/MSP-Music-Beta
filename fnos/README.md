# MSP Music 服务器 · 飞牛 fnOS 应用

这个目录把 `msp-server` 打成一个可安装的飞牛 fpk 应用，附带 Web 管理后台。

## 产物

- `mspmusic-1.0.0.fpk` — 可直接安装的应用包（35 KB，纯 JS，无架构依赖）

## 包含什么

- 常驻 Node 服务：曲库、Range 流、收藏/历史、在线音源代理、WebSocket
- Web 管理后台：`/admin/index.html`，运行状态、账号、审计、服务器指纹
- **邮箱验证码登录**：后台配置 SMTP（密码加密存储），客户端可用「邮箱 + 验证码」登录
- **全自动歌曲刮削**：从在线源补全标题/歌手/专辑/封面/歌词，后台可配置来源优先级与并发数并手动触发
- 依赖声明：`install_dep_apps=nodejs_v22`（飞牛应用中心会自动装 Node 22 运行时）

## fpk 格式说明

fpk 是 **gzip 压缩的 tar 包**，不是 zip。本目录的 `build-fpk.cjs` 按官方格式生成：

```
mspmusic-1.0.0.fpk
├── manifest / ICON.PNG / ICON_256.PNG
├── app.tgz          <- app/ 目录内容（安装后为 target/）
├── cmd/             <- 生命周期脚本
├── config/          <- privilege + resource
└── wizard/          <- 安装向导
```

早期版本误用 zip 格式，飞牛会提示「不是有效的 fpk 包」——现在已修正。

## 官方开发文档

- 开发指南：https://developer.fnnas.com/docs/guide/
- 应用框架：https://developer.fnnas.com/docs/core-concepts/framework/
- manifest 规范：https://developer.fnnas.com/docs/core-concepts/manifest/
- fnpack CLI：https://developer.fnnas.com/docs/cli/fnpack/
- 手把手教程：https://leelaa.cn/p/afppva.html

标准开发流程：`fnpack create <appname>` → 改 manifest/config/cmd/wizard/app → `fnpack build` → `appcenter-cli install-fpk <file>`。本目录的 `build-fpk.cjs` 是 fnpack 不可用时按同一格式手写的等价实现。

## 管理控制台功能

- **概览**：曲目/账号/会话/收藏/凭据统计、审计日志、TOFU 指纹
- **曲库与存储**：重新扫描、手动刮削、曲目列表与删除、媒体目录与磁盘占用
- **用户与权限**：创建/删除用户、改角色（owner/member/guest）、重置密码、会话列表与撤销
- **系统监控**：内存/磁盘用量、运行时间、WebSocket 客户端数、审计统计
- **本地歌词库**：指定 .lrc 目录扫描建索引，搜刮时本地优先，歌词复制到音乐同目录永久保存
- **封禁账户**：用户封禁/解封，封禁后密码与邮箱验证码登录均被拒绝，refresh 也无法续期
- **备份与恢复**：一键创建 tar.gz 备份（数据库+密钥 SHA256 校验）、下载、上传恢复
- **域名绑定向导**：显示本地监听端口、局域网地址、Caddy/nginx 反代配置、6 步绑定流程
- **本地数据**：展示并修改数据库/密钥/媒体/歌词/备份目录，改路径自动迁移文件，重启生效
- **设置**：SMTP、邮箱验证码、刮削来源与并发

## 安装

1. 把 `mspmusic-1.0.0.fpk` 传到飞牛 NAS。
2. 应用中心 → 手动安装 → 选择 fpk。
3. 安装向导会要求填**管理员账号和密码**（创建 owner），以及提示固定端口 `18753`。
4. 安装完成，桌面出现「MSP Music 服务器」图标，点击打开管理后台。

命令行安装：

```bash
appcenter-cli install-fpk mspmusic-1.0.0.fpk
```

## 访问

- 管理后台：`http://<NAS地址>:18753/admin/index.html`
- API：`http://<NAS地址>:18753/api/v1/...`
- 健康检查：`http://<NAS地址>:18753/api/v1/health`

**注意**：服务只监听 `127.0.0.1`。桌面图标走 fnOS 的端口反代才能从浏览器访问；如果要让桌面端 App 连接，需要另外配置反向代理（Caddy/nginx）或飞牛的统一网关。

## 数据位置

| 内容 | 路径 |
|---|---|
| 数据库与主密钥 | `$TRIM_PKGVAR/data/`（即 `/volN/@appdata/mspmusic/data/`） |
| 音乐目录 | `config/resource` 声明的 `mspmusic/music` 共享目录 |
| 日志 | `$TRIM_PKGVAR/msp-server.log` |

卸载时 `var` 和 `shares` 目录保留，数据不会丢。

## 重新打包

```bash
node fnos/gen-icons.cjs     # 重新生成图标（可选）
node fnos/build-fpk.cjs     # 生成 mspmusic-1.0.0.fpk
```

脚本会校验必需文件与 JSON 合法性。也支持用官方 `fnpack build --directory fnos/msp-music` 打包。

## 关于 fnpack CLI

官方 fnpack 1.3.3 Windows 版已下载到 `fnos/fnpack.exe`，但在部分环境（如受限沙箱）可能无法执行。本项目自带的 `build-fpk.cjs` 产生等价的标准 zip 包，可直接安装。若你的环境能运行 fnpack，优先用它。

## 限制

- 飞牛应用中心**不支持本地 fpk 就地升级**（会报"应用已安装"），更新需要卸载后重装；数据因 `var` 目录保留不会丢。
- 管理后台需要 owner 账号；普通 member 账号登录后看不到统计接口（403）。
- 需要在 fnOS 真机上做最终安装验证；本目录的包结构与静态校验已通过，但开发环境无法模拟 fnOS 的生命周期脚本执行。
