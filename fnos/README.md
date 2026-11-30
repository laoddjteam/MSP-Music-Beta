# MSP Music 服务器 · 飞牛 fnOS 应用

这个目录把 `msp-server` 打成一个可安装的飞牛 fpk 应用，附带 Web 管理后台。

## 产物

- `mspmusic-1.0.0.fpk` — 可直接安装的应用包（35 KB，纯 JS，无架构依赖）

## 包含什么

- 常驻 Node 服务：曲库、Range 流、收藏/历史、在线音源代理、WebSocket
- Web 管理后台：`/admin/index.html`，登录后看运行状态、账号、审计、服务器指纹
- 依赖声明：`install_dep_apps=nodejs_v22`（飞牛应用中心会自动装 Node 22 运行时）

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
