#!/usr/bin/env python3
# 完整安装实验：上传 -> check-installed -> download/task -> status
import asyncio, sys, logging, subprocess, urllib.parse
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=180)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    B = "http://127.0.0.1:5666/app-center/v1"
    sh = lambda body: f"echo '@sunjinnas1106' | sudo -S sh -c \"{body}\" 2>/dev/null"
    T = "app-upload-msp-1"

    # 1. 上传
    out = nas_cmd(sh(f"curl -s -X POST '{B}/download/upload?token={tq}' -F 'taskID={T}' -F 'file=@/root/mspbuild/mspmusic.fpk'"))
    print("1 upload:", out)

    # 2. check-installed 各种参数形式
    for body in [f'{{"taskID":"{T}"}}', f'{{"taskID":"{T}","packageSourceType":"file"}}']:
        out = nas_cmd(sh(f"curl -s -X POST '{B}/app/check-installed?token={tq}' -H 'Content-Type: application/json' -d '{body}'"))
        print(f"2 check-installed {body[:40]}: {out[:300]}")

    # 3. download/task 各种参数形式
    for body in [
        f'{{"taskID":"{T}","packageSourceType":"file"}}',
        f'{{"taskID":"{T}","packageSourceType":"file","volumeID":"vol1"}}',
        f'{{"packageSourceType":"file","taskID":"{T}"}}',
    ]:
        out = nas_cmd(sh(f"curl -s -X POST '{B}/download/task?token={tq}' -H 'Content-Type: application/json' -d '{body}'"))
        print(f"3 download/task {body[:60]}: {out[:300]}")

    # 4. status
    out = nas_cmd(sh(f"curl -s '{B}/download/status?token={tq}&taskID={T}'"))
    print("4 status:", out[:300])

asyncio.run(main())
