#!/usr/bin/env python3
# 带正确编码 token 的上传/任务对照实验（全部在本地 python 内完成）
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
    print("token(len):", len(c.token))
    await c.close()

    B = "http://127.0.0.1:5666/app-center/v1"
    sh = lambda body: f"echo '@sunjinnas1106' | sudo -S sh -c \"{body}\" 2>/dev/null"

    tests = [
        ("1 garbage+taskID",
         f"curl -s -X POST '{B}/download/upload?token={tq}' -F 'taskID=app-upload-t1' -F 'file=@/tmp/g.bin'"),
        ("2 fpk+taskID",
         f"curl -s -X POST '{B}/download/upload?token={tq}' -F 'taskID=app-upload-t2' -F 'file=@/root/mspbuild/mspmusic.fpk'"),
        ("3 fpk+taskID+vol",
         f"curl -s -X POST '{B}/download/upload?token={tq}' -F 'taskID=app-upload-t3' -F 'file=@/root/mspbuild/mspmusic.fpk' -F 'volumeID=vol1'"),
        ("4 task POST t2",
         f"curl -s -X POST '{B}/download/task?token={tq}' -H 'Content-Type: application/json' -d '{{\"taskID\":\"app-upload-t2\"}}'"),
        ("5 status GET t2",
         f"curl -s '{B}/download/status?token={tq}&taskID=app-upload-t2'"),
        ("6 GET base-info",
         f"curl -s '{B}/app/installed/base-info?token={tq}'"),
    ]
    for label, body in tests:
        out = nas_cmd(sh(body))
        print(f"--- {label}: {out[:300]}")

asyncio.run(main())
