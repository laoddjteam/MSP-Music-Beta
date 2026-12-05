#!/usr/bin/env python3
# 安装链 v4：补上 wizard 字段触发安装
import asyncio, sys, logging, subprocess, urllib.parse, json, time, base64
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=600)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

def post_json(url, body, tq):
    b64 = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    return nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"echo " + b64 +
                   " | base64 -d > /tmp/req.json; curl -s -X POST '" + url + "?token=" + tq +
                   "' -H 'Content-Type: application/json' -d @/tmp/req.json\" 2>/dev/null")

def get(url, tq):
    return nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"curl -s '" + url + "?token=" + tq + "'\" 2>/dev/null")

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    B = "http://127.0.0.1:5666/app-center/v1"

    body = {
        "appName": "mspmusic",
        "version": "1.0.0",
        "packageType": "path",
        "language": "zh-CN",
        "systemParameters": {
            "wizard_account": "owner",
            "wizard_password": "MspMusic@2026",
            "volumeID": 1,
            "immediateStart": True,
        },
    }
    r = post_json(f"{B}/install/task", body, tq)
    print("install/task:", r[:500])

    # 若返回 taskId，轮询任务状态
    try:
        taskid = json.loads(r)["data"]["taskId"]
    except Exception:
        taskid = None
    print("taskId:", taskid)
    for i in range(60):
        out = nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c 'ls /var/apps/mspmusic 2>/dev/null; ps -ef | grep -c msp-server' 2>/dev/null")
        if "mspmusic" in out:
            print(f"[{i}] APP DIR EXISTS:")
            print(out[:500])
            break
        time.sleep(3)

asyncio.run(main())
