#!/usr/bin/env python3
# 登录 + 测试 app_center HTTP 认证
import asyncio, sys, logging, json, requests
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient

logging.disable(logging.CRITICAL)

NAS = "http://192.168.1.134:5666"

async def get_token():
    client = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await client.connect(f"ws://192.168.1.134:5666/websocket?type=main")
    await client.login("sunjin1106", "@sunjinnas1106")
    token = client.token
    await client.close()
    return token

token = asyncio.run(get_token())
print("TOKEN:", token)

for name, headers in [
    ("Trim-Token", {"Trim-Token": token}),
    ("Cookie", {"Cookie": f"token={token}"}),
    ("Authorization", {"Authorization": f"Bearer {token}"}),
    ("token", {"token": token}),
]:
    r = requests.get(f"{NAS}/app-center/v1/app/installed/base-info", headers=headers, timeout=10)
    print(f"{name}: {r.status_code} {r.text[:120]}")
