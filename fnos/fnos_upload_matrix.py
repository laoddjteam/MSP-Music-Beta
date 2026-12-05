#!/usr/bin/env python3
# 对照实验：不同字段组合上传
import asyncio, sys, logging, json, subprocess, urllib.parse, os
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(
        ["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
        capture_output=True, text=True, timeout=120,
    )
    return r.stdout

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    tests = [
        # (说明, curl 数据部分)
        ("file only", '-F "file=@/root/mspbuild/mspmusic.fpk"'),
        ("fpk field", '-F "fpk=@/root/mspbuild/mspmusic.fpk"'),
        ("file+volumeID", '-F "file=@/root/mspbuild/mspmusic.fpk" -F "volumeID=vol1"'),
        ("file+uploadType+volumeID", '-F "file=@/root/mspbuild/mspmusic.fpk" -F "uploadType=1" -F "volumeID=vol1"'),
        ("no body", ''),
    ]
    for label, data in tests:
        cmd = ("echo '@sunjinnas1106' | sudo -S sh -c 'curl -s -X POST "
               f"\"http://127.0.0.1:5666/app-center/v1/download/upload?token={tq}\" {data}' 2>/dev/null")
        out = nas_cmd(cmd).replace("[sudo] password for sunjin1106:", "").strip()
        print(f"{label}: {out[:200]}")

asyncio.run(main())
