#!/usr/bin/env python3
# 安装链 v3：download/task(已完成) -> install/task -> 轮询安装状态
import asyncio, sys, logging, subprocess, urllib.parse, json, time, base64
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=300)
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
    DTID = "file_1796126295539099904"

    # install/info 的参数尝试
    for q in [f"downloadTaskId={urllib.parse.quote(DTID)}",
              f"downloadTaskId={urllib.parse.quote(DTID)}&version=1.0.0",
              f"taskID={urllib.parse.quote(DTID)}"]:
        r = get(f"{B}/install/info?{q}&language=zh-CN", tq)
        print("install/info", q[:40], ":", r[:300])

    # install/task 多种参数尝试
    for body in [
        {"appName": "mspmusic", "version": "1.0.0", "packageType": "file", "language": "zh-CN"},
        {"appName": "mspmusic", "version": "1.0.0", "packageType": "path", "language": "zh-CN"},
        {"appName": "mspmusic", "version": "1.0.0", "packageType": "file", "language": "zh-CN",
         "downloadTaskId": DTID},
    ]:
        r = post_json(f"{B}/install/task", body, tq)
        print("install/task", json.dumps(body)[:80], ":", r[:400])

asyncio.run(main())
