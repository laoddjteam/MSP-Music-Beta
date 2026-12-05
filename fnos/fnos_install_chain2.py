#!/usr/bin/env python3
# 安装链 v2：JSON body 写文件避免引号转义问题
import asyncio, sys, logging, subprocess, urllib.parse, json, time
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

def nas_cmd(cmd):
    r = subprocess.run(["python", r"E:\mspmusic\MSP-Music-Beta\fnos\nas.py", cmd],
                       capture_output=True, text=True, timeout=300)
    return r.stdout.replace("[sudo] password for sunjin1106:", "").strip()

def remote_json_cmd(curlargs_tpl, body):
    # 把 body base64 后在远端解码，彻底绕开引号问题
    import base64
    b64 = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    return nas_cmd(
        "echo '@sunjinnas1106' | sudo -S sh -c \"echo " + b64 +
        " | base64 -d > /tmp/req.json; " + curlargs_tpl + "\" 2>/dev/null"
    )

async def main():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    tq = urllib.parse.quote(c.token, safe="")
    await c.close()

    B = "http://127.0.0.1:5666/app-center/v1"

    tpl = ("curl -s -X POST 'http://127.0.0.1:5666/app-center/v1/download/task?token=" + tq +
           "' -H 'Content-Type: application/json' -d @/tmp/req.json")
    r = remote_json_cmd(tpl, {"packageSourceType": "file", "path": "/vol1/1000/mspmusic.fpk", "language": "zh-CN"})
    print("1 download/task:", r[:300])
    try:
        dtid = json.loads(r)["data"]["downloadTaskId"]
        print("downloadTaskId:", dtid)
    except Exception:
        return

    for i in range(15):
        s = nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"curl -s 'http://127.0.0.1:5666/app-center/v1/download/status?token=" +
                    tq + "&downloadTaskId=" + urllib.parse.quote(dtid, safe='') + "&language=zh-CN'\" 2>/dev/null")
        print(f"2 status[{i}]:", s[:250])
        try:
            d = json.loads(s).get("data") or {}
        except Exception:
            d = {}
        if str(d.get("status")).lower() in ("2", "success"):
            break
        time.sleep(2)

    r = nas_cmd("echo '@sunjinnas1106' | sudo -S sh -c \"curl -s 'http://127.0.0.1:5666/app-center/v1/install/info?token=" +
                tq + "&downloadTaskId=" + urllib.parse.quote(dtid, safe='') + "&language=zh-CN'\" 2>/dev/null")
    print("3 install/info:", r[:900])

asyncio.run(main())
