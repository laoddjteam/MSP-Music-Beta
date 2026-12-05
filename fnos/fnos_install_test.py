#!/usr/bin/env python3
# 完整安装流程：WS 登录 -> token -> NAS 上传 fpk -> installapp.start
import asyncio, sys, logging, json, subprocess
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

NAS = "http://192.168.1.134:5666"

def nas_cmd(cmd):
    r = subprocess.run(
        ["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
        capture_output=True, text=True, timeout=120,
        env={"MSYS_NO_PATHCONV": "1", "SYSTEMROOT": __import__("os").environ.get("SYSTEMROOT", ""),
             "PATH": __import__("os").environ.get("PATH", "")},
    )
    return r.stdout

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    token = c.token
    print("token ok:", (token or "")[:16], "...")

    # 1. 上传 fpk（在 NAS 上直接 curl 本机 5666；token 需 URL 编码 +/=）
    import urllib.parse
    tq = urllib.parse.quote(token, safe="")
    cmd = (
        "echo '@sunjinnas1106' | sudo -S sh -c '"
        "curl -s -w \"\\nHTTP=%{http_code}\\n\" -X POST \"http://127.0.0.1:5666/app-center/v1/download/upload?token="
        + tq + "\" -F \"file=@/root/mspbuild/mspmusic.fpk\" -F \"uploadType=1\"; echo CURL_EXIT=$?' 2>&1"
    )
    out = nas_cmd(cmd)
    print("UPLOAD RESP:", out[:1000])

    await c.close()

asyncio.run(main())
