#!/usr/bin/env python3
# 完整安装链：download/task -> status -> install/info -> install/task
import asyncio, sys, logging, subprocess, urllib.parse, json, time
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=300)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

def post(url, body, tq):
    return nas_cmd(f"echo '@sunjinnas1106' | sudo -S sh -c \"curl -s -X POST '{url}?token={tq}' -H 'Content-Type: application/json' -d '{json.dumps(body, separators=(',',':'))}'\" 2>/dev/null")

def get(url, tq):
    return nas_cmd(f"echo '@sunjinnas1106' | sudo -S sh -c \"curl -s '{url}?token={tq}'\" 2>/dev/null")

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    B = "http://127.0.0.1:5666/app-center/v1"

    # 1. 创建下载任务（NAS 文件方式）
    r = post(f"{B}/download/task", {"packageSourceType": "file", "path": "/root/mspbuild/mspmusic.fpk"}, tq)
    print("1 download/task:", r[:300])
    try:
        dtid = json.loads(r)["data"]["downloadTaskId"]
    except Exception as e:
        print("!! no downloadTaskId:", e); return

    # 2. 轮询下载状态
    for i in range(30):
        s = get(f"{B}/download/status?downloadTaskId={urllib.parse.quote(dtid)}", tq)
        print(f"2 status[{i}]:", s[:250])
        d = json.loads(s).get("data") or {}
        if d.get("status") in ("success", 2, "SUCCESS", 1):
            break
        time.sleep(2)

    # 3. 安装信息
    r = get(f"{B}/install/info?downloadTaskId={urllib.parse.quote(dtid)}", tq)
    print("3 install/info:", r[:600])

asyncio.run(main())
