# MSP Music 内网穿透教程（Cloudflare Tunnel）

> 目标：让外网通过 `https://music.你的域名.com` 访问飞牛 NAS 上的 MSP Music（127.0.0.1:18753），
> 无需公网 IP、无需开放路由器端口、自动 HTTPS、隐藏家庭真实 IP。

---

## 一、原理

```
手机/电脑（任何网络）
      │ HTTPS
      ▼
Cloudflare 全球节点（自动申请证书）
      │ 加密隧道（cloudflared 主动外连，不开入站端口）
      ▼
NAS 上的 cloudflared 容器
      │ HTTP
      ▼
MSP Music 服务（127.0.0.1:18753）
```

NAS 上只跑一个 cloudflared 容器，它**主动**连向 Cloudflare（出站连接），
路由器不需要做任何端口映射，运营商封端口也没关系。

## 二、前置准备（一次性）

1. **一个域名**（万维网/阿里云/腾讯云买的都行，几块到几十块一年）
2. **把域名托管到 Cloudflare**：
   - 注册 [cloudflare.com](https://dash.cloudflare.com) 账号 → 添加站点 → 选 Free 套餐
   - 到域名注册商处把 NS 记录改成 Cloudflare 给的两条 NS（等生效，几分钟到几小时）
3. **确认 NAS 能访问外网**

## 三、最简单方式：Dashboard + Token（推荐）

### 3.1 在 Cloudflare 后台创建隧道

1. 登录 Cloudflare Dashboard → 左侧 **Zero Trust** → **Networks → Tunnels**
2. **Create a tunnel** → 选 **Cloudflared** → 起名 `mspmusic` → Save
3. 出现安装命令，复制其中的 **token**（`eyJ...` 那一长串）
4. 在 **Public Hostname** 页添加一条：
   - Subdomain: `music`，Domain: 你的域名
   - Service: `HTTP://192.168.1.134:18753`（NAS 内网 IP + MSP Music 端口）
   - 保存

### 3.2 在飞牛 NAS 上运行 cloudflared 容器

飞牛 fnOS：打开 **Docker** 应用 → 镜像仓库搜索 `cloudflare/cloudflared` → 下载 latest。
或者 SSH 到 NAS 执行（更直接）：

```bash
docker run -d --name cloudflared --restart unless-stopped \
  cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <粘贴你的TOKEN>
```

> Docker 应用界面方式：容器 → 创建 → 镜像 `cloudflare/cloudflared:latest`，
> 启动命令填 `tunnel --no-autoupdate run --token <TOKEN>`，勾选"开机自启 + 崩溃自动重启"。

1 分钟后，Cloudflare 后台隧道状态变成 **HEALTHY** 即成功。

## 四、验证

- 浏览器打开 `https://music.你的域名.com/api/v1/health` → 应返回 `{"ok":true,...}`
- 打开 `https://music.你的域名.com/admin/index.html` → MSP Music 管理后台
- 客户端（Windows 版 / 登录页 demo）的「服务器地址」填 `music.你的域名.com`（不带端口、不带 https://）

## 五、MSP Music 服务端配套（我来改，或照做）

1. **无需改代码**：服务端监听 `0.0.0.0:18753`，签名音频 URL 是相对路径，天然兼容
2. WebSocket 已支持 `?token=` 认证，CF Tunnel 转发 WS 没问题
3. 建议设置 `publicUrl`（让服务端知道公网地址，日志/指纹展示用）：
   - 管理后台 → 系统设置 → 公网地址填 `https://music.你的域名.com`
4. CORS：若登录页/客户端与 API **同域**（都走 music.你的域名.com）则不需要；跨域时再配 `allowOrigin`

## 六、安全清单（公网暴露前必做）

| 项 | 现状 | 建议 |
|---|---|---|
| 传输加密 | CF Tunnel 自动 HTTPS ✅ | 无需操作 |
| 登录爆破防护 | 15 分钟锁定 ✅ | 已内置 |
| owner 密码 | 可 能较弱 | 改成 16 位以上强密码 |
| 邮箱验证码登录 | 需配 SMTP | 可选，公网下推荐开启（双重验证） |
| 再加一层访问控制 | 无 | 可选：Zero Trust → Access 给域名加"邮箱验证码/Google 登录"前置门，连密码爆破面都消失 |

## 七、常见问题

- **速度**：Cloudflare 国内直连速度中等（看线路），听歌 320kbps 足够；想要更快可自建 frp 或用公网 IP 方案
- **流量**：CF 官方 ToS 不鼓励大文件持续分发，个人听歌量级没问题；若重度分享给别人请自建 frp/VPS
- **NAS 重启**：容器加了 `--restart unless-stopped` 会自动恢复
- **换域名**：Dashboard 里 Public Hostname 改一下即可，token 不变
- **多个服务共用一条隧道**：再加几条 Public Hostname 规则即可（如 `navi.你的域名.com` → navidrome:4533）

## 八、备选：Tailscale（不暴露公网，更省心）

如果只是自己/家人用，Tailscale 更简单：
1. 注册 tailscale.com → NAS 的 Docker 里跑 tailscale 容器（或 fnOS 应用中心如有）
2. 手机/电脑装 Tailscale 登录同一账号
3. 客户端服务器地址填 NAS 的 Tailscale IP（100.x.x.x:18753）
4. 优点：点对点直连、速度快、完全私密；缺点：每台设备都要装客户端

---

*教程对应服务版本：MSP Music Server 0.1.0 / fnOS 1.2.x / cloudflared latest*
