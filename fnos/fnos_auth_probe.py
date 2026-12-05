#!/usr/bin/env python3
# 尝试不同 cookie 名 / header / query 传 token 给 app_center
import asyncio, sys, logging, requests
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient
logging.disable(logging.CRITICAL)

NAS = "http://192.168.1.134:5666"
URL = f"{NAS}/app-center/v1/app/installed/base-info"

async def get_token():
    c = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await c.connect("ws://192.168.1.134:5666/websocket?type=main")
    await c.login("sunjin1106", "@sunjinnas1106")
    t = c.token
    await c.close()
    return t

token = asyncio.run(get_token())
names = ["token", "t", "trim_token", "trim-token", "fnos_token", "trimToken", "Trim-Token",
         "session", "sid", "trim_session", "auth", "trim_auth", "jwt", "access_token"]
print("token:", token[:20], "...")

def report(label, r):
    if r.status_code != 401:
        print(f"*** {label} -> {r.status_code} {r.text[:200]}")

for n in names:
    report(f"cookie:{n}", requests.get(URL, cookies={n: token}, timeout=10))
    report(f"header:{n}", requests.get(URL, headers={n: token}, timeout=10))
    report(f"hdr:Trim-{n}", requests.get(URL, headers={f"Trim-{n}": token}, timeout=10))
    report(f"query:{n}", requests.get(f"{URL}?{n}={token}", timeout=10))
print("done - anything above this line marked *** is a hit")
