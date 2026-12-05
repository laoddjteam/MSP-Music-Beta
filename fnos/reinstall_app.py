#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 通过 fnOS 应用中心正式重装 mspmusic（让 fnOS 监管器接管进程，消除"异常退出"）
# 前置：本地已 build-fpk.cjs 生成 mspmusic.fpk（版本 1.0.1）
import asyncio, sys, time, base64, json, hashlib, urllib.parse, subprocess, paramiko

sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
import logging
logging.disable(logging.CRITICAL)

LOCAL_FPK = r"E:\mspmusic\MSP-Music-Beta\fnos\mspmusic.fpk"
HOST, PORT, USER, PWD = "192.168.1.134", 22, "sunjin1106", "@sunjinnas1106"
SUDO = "echo '@sunjinnas1106' | sudo -S sh -c "

cl = paramiko.SSHClient()
cl.set_missing_host_key_policy(paramiko.AutoAddPolicy())
cl.connect(HOST, PORT, USER, PWD, timeout=15)

def run(body, t=120):
    cmd = SUDO + '"' + body.replace('"', '\\"') + '" 2>/dev/null'
    _, o, e = cl.exec_command(cmd, timeout=t)
    out = o.read().decode("utf-8", "replace").strip()
    print(out or "(no output)")
    return out

async def fresh_token():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login(USER, PWD)
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()
    return tq

def nas_cmd(cmd, timeout=120):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

def post_json(url, body, tq):
    b64 = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    return nas_cmd(SUDO + "\"echo " + b64 + " | base64 -d > /tmp/req.json; curl -s --max-time 60 -X POST '" +
                   url + "?token=" + tq + "' -H 'Content-Type: application/json' -d @/tmp/req.json\" 2>/dev/null")

# 1. 上传新 fpk 到 /vol1/1000/
print("== 1. 上传 fpk ==")
data = open(LOCAL_FPK, "rb").read()
local_md5 = hashlib.md5(data).hexdigest()
b64 = base64.b64encode(data).decode()
chan = cl.get_transport().open_session()
chan.exec_command("cat > /tmp/mspmusic.fpk.b64")
chan.sendall(b64.encode())
chan.shutdown_write()
chan.recv_exit_status()
out = run("base64 -d /tmp/mspmusic.fpk.b64 > /tmp/mspmusic.fpk && cp -f /tmp/mspmusic.fpk /vol1/1000/mspmusic.fpk && chmod 644 /vol1/1000/mspmusic.fpk && md5sum /vol1/1000/mspmusic.fpk")
if out.split()[0] != local_md5:
    print("!! md5 不匹配:", local_md5); sys.exit(1)
print("md5 一致")

# 2. 备份 var 数据目录
print("== 2. 备份 var 数据 ==")
run("cd /var/apps/mspmusic && tar -czf /root/mspbuild/var-bak-$(date +%s).tar.gz var && ls -la /root/mspbuild/var-bak-*.tar.gz | tail -1")

# 3. 停掉手动实例
print("== 3. 停止手动实例 ==")
run("TRIM_APPDEST=/vol1/@appcenter/mspmusic TRIM_PKGVAR=/var/apps/mspmusic/var TRIM_PKGETC=/var/apps/mspmusic/etc "
    "TRIM_DATA_SHARE_PATHS=/vol1/@appshare/mspmusic TRIM_SERVICE_PORT=18753 TRIM_SERVICE_HOST=0.0.0.0 "
    "bash /var/apps/mspmusic/cmd/main stop")
time.sleep(2)
run("ss -tlnp | grep 18753 || echo PORT_FREE")

# 4. 应用中心安装（fnOS 自己拉起并监管）
print("== 4. 应用中心 install/task ==")
tq = asyncio.run(fresh_token())
B = "http://127.0.0.1:5666/app-center/v1"
body = {
    "appName": "mspmusic", "version": "1.0.1", "packageType": "path",
    "language": "zh-CN",
    "systemParameters": {"volumeID": 1, "immediateStart": True},
    "customParameters": [
        {"key": "wizard_account", "value": "owner"},
        {"key": "wizard_password", "value": "MspMusic@2026"},
    ],
}
r = post_json(B + "/install/task", body, tq)
print("install/task:", r[:300])

# 5. 轮询验证
print("== 5. 轮询 ==")
for i in range(12):
    time.sleep(5)
    st = run("ss -tlnp | grep 18753 | head -1; ps aux | grep 'node src/index.js' | grep -v grep | awk '{print $1, $2}' | head -1")
    if "18753" in st:
        print(">>> 服务已由 fnOS 拉起 <<<")
        break
run("tail -3 /var/apps/mspmusic/var/msp-server.log 2>/dev/null; ls /var/apps/mspmusic/var/data/ 2>/dev/null")
cl.close()
