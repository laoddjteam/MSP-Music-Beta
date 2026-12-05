# -*- coding: utf-8 -*-
"""一体化安装流程：本地打包 -> 上传 NAS -> fnpack 构建 -> 应用中心安装"""
import asyncio, sys, logging, subprocess, urllib.parse, json, base64, time, os

sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

LOCAL = r"E:\mspmusic\MSP-Music-Beta\fnos"
HOST, USER, PWD = "192.168.1.134", "sunjin1106", "@sunjinnas1106"
SUDO = "echo '@sunjinnas1106' | sudo -S sh -c "


def nas_cmd(cmd, timeout=120):
    r = subprocess.run(["python", LOCAL + r"\nas.py", cmd],
                       capture_output=True, text=True, timeout=timeout)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()


async def fresh_token():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login(USER, PWD)
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()
    return tq


def post_json(url, body, tq):
    b64 = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    return nas_cmd(SUDO + "\"echo " + b64 +
                   " | base64 -d > /tmp/req.json; curl -s --max-time 60 -X POST '" + url +
                   "?token=" + tq + "' -H 'Content-Type: application/json' -d @/tmp/req.json\" 2>/dev/null")


def get(url, tq):
    return nas_cmd(SUDO + "\"curl -s '" + url + "?token=" + tq + "'\" 2>/dev/null")


def main():
    # 1. 本地打包 msp-music -> /tmp（Windows Temp）
    tmp = os.environ.get("TEMP", r"C:\Users\Administrator\AppData\Local\Temp")
    tgz = os.path.join(tmp, "msp-music.tgz")
    subprocess.run(["tar", "-czf", tgz, "msp-music"], cwd=LOCAL, check=True)
    print("1. local tar ok:", os.path.getsize(tgz), "bytes")

    # 2. SFTP 上传到 NAS
    import paramiko
    cl = paramiko.SSHClient(); cl.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    cl.connect(HOST, 22, USER, PWD, timeout=15)
    s = cl.open_sftp()
    s.put(tgz, "/tmp/msp-music.tgz")
    s.close(); cl.close()
    print("2. upload ok")

    # 3. NAS 解包 + fnpack 构建
    out = nas_cmd(SUDO + "\"cd /root/mspbuild && rm -rf msp-music && tar -xzf /tmp/msp-music.tgz && ./fnpack build --directory msp-music --nosign 2>&1 | tail -3; ls -la *.fpk\" 2>/dev/null")
    print("3. fnpack:", out[-300:])

    # 4. 放到用户空间
    out = nas_cmd(SUDO + "\"cp /root/mspbuild/mspmusic.fpk /vol1/1000/mspmusic.fpk && chmod 644 /vol1/1000/mspmusic.fpk && md5sum /vol1/1000/mspmusic.fpk\" 2>/dev/null")
    print("4. staged:", out)

    # 5. 下载任务
    tq = asyncio.run(fresh_token())
    B = "http://127.0.0.1:5666/app-center/v1"
    r = post_json(B + "/download/task",
                  {"packageSourceType": "file", "path": "/vol1/1000/mspmusic.fpk", "language": "zh-CN"}, tq)
    print("5. download/task:", r[:160])
    dtid = json.loads(r)["data"]["downloadTaskId"]

    ok = False
    for i in range(8):
        time.sleep(3)
        try:
            tq2 = asyncio.run(fresh_token())
            s = get(B + "/download/status?downloadTaskId=" + urllib.parse.quote(dtid) + "&language=zh-CN", tq2)
            d = (json.loads(s).get("data") or {})
            print("   status:", d.get("status"), d.get("appName"))
            if str(d.get("status")) == "2":
                ok = True; break
        except Exception as e:
            print("   poll err:", e)
    if not ok:
        print("!! download not success"); return

    # 6. 安装任务
    tq3 = asyncio.run(fresh_token())
    body = {
        "appName": "mspmusic", "version": "1.0.0", "packageType": "path",
        "language": "zh-CN",
        "systemParameters": {"volumeID": 1, "immediateStart": True},
        "customParameters": [
            {"key": "wizard_account", "value": "owner"},
            {"key": "wizard_password", "value": "MspMusic@2026"},
        ],
    }
    r = post_json(B + "/install/task", body, tq3)
    print("6. install/task:", r[:300])

    # 7. 轮询安装结果
    for i in range(14):
        time.sleep(5)
        chk = nas_cmd(SUDO + "\"ls /var/apps/mspmusic/ 2>/dev/null | tr '\\n' ' '\" 2>/dev/null")
        ev = nas_cmd(SUDO + "\"journalctl --no-pager --since '-6 seconds' 2>/dev/null | grep -oE 'APP_INSTALL[A-Z_]*' | head -1\" 2>/dev/null")
        print("7. [%d] dir=[%s] ev=%s" % (i, chk[:80], ev))
        if "manifest" in chk:
            print(">>> INSTALL DIR CREATED <<<")
            break


if __name__ == "__main__":
    main()
