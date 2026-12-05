#!/usr/bin/env python3
# 一体化：上传项目 -> NAS 打包 -> 创建下载任务 -> 安装任务
import asyncio, sys, logging, subprocess, urllib.parse, json, base64, time, tarfile, os
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
import paramiko
logging.disable(logging.CRITICAL)

LOCAL = r"E:\mspmusic\MSP-Music-Beta\fnos"
PROJ = os.path.join(LOCAL, "msp-music")
TGZ = os.path.join(os.environ["TEMP"], "msp-music.tgz")

def nas_cmd(cmd, timeout=120):
    r = subprocess.run(["python", os.path.join(LOCAL, "nas.py"), cmd],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

def sftp_upload(local, remote):
    c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect("192.168.1.134", 22, "sunjin1106", "@sunjinnas1106", timeout=15)
    s = c.open_sftp()
    s.put(local, "/tmp/" + os.path.basename(remote))
    s.close()
    c.exec_command(f"echo '@sunjinnas1106' | sudo -S mv /tmp/{os.path.basename(remote)} {remote}")
    time.sleep(1)
    c.close()

def post_json(url, body, tq):
    b64 = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    return nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"echo " + b64 +
                   " | base64 -d > /tmp/req.json; curl -s --max-time 60 -X POST '" + url + "?token=" + tq +
                   "' -H 'Content-Type: application/json' -d @/tmp/req.json\" 2>/dev/null")

def get(url, tq):
    return nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"curl -s '" + url + "?token=" + tq + "'\" 2>/dev/null")

async def main():
    # 1. 本地打包项目
    with tarfile.open(TGZ, "w:gz") as t:
        t.add(PROJ, arcname="msp-music")
    print("1 project packed:", os.path.getsize(TGZ), "bytes")

    # 2. 上传 + NAS 打包
    sftp_upload(TGZ, "/root/mspbuild/msp-music.tgz")
    out = nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c 'cd /root/mspbuild && rm -rf msp-music && tar -xzf msp-music.tgz && ./fnpack build --directory msp-music --nosign && cp mspmusic.fpk /vol1/1000/mspmusic.fpk && ls -la /vol1/1000/mspmusic.fpk'")
    print("2 fnpack:", out[:300])

    # 3. 下载任务
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    r = post_json("http://127.0.0.1:5666/app-center/v1/download/task",
                  {"packageSourceType": "file", "path": "/vol1/1000/mspmusic.fpk", "language": "zh-CN"}, tq)
    print("3 download/task:", r[:200])
    dtid = json.loads(r)["data"]["downloadTaskId"]

    for i in range(10):
        s = get(f"http://127.0.0.1:5666/app-center/v1/download/status?downloadTaskId={urllib.parse.quote(dtid)}&language=zh-CN", tq)
        d = (json.loads(s).get("data") or {})
        if str(d.get("status")) == "2":
            print("4 download status:", d.get("message"), d.get("appName"), d.get("version"))
            break
        time.sleep(2)

    # 5. 安装任务
    body = {
        "appName": "mspmusic", "version": "1.0.0", "packageType": "path",
        "language": "zh-CN",
        "systemParameters": {"volumeID": 1, "immediateStart": True},
        "customParameters": [
            {"key": "wizard_account", "value": "owner"},
            {"key": "wizard_password", "value": "MspMusic@2026"},
        ],
    }
    r = post_json("http://127.0.0.1:5666/app-center/v1/install/task", body, tq)
    print("5 install/task:", r[:300])

    # 6. 轮询安装结果
    for i in range(20):
        time.sleep(3)
        chk = nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c 'ls /var/apps/mspmusic/ 2>/dev/null | head -3; ps -ef | grep -v grep | grep -c \"msp-server\\|node src/index\"'")
        print(f"6 [{i}]", chk.replace("\n", " | ")[:150])
        if "manifest" in chk or "target" in chk:
            print(">>> APP INSTALLED DIRECTORY EXISTS <<<")
            break

asyncio.run(main())
