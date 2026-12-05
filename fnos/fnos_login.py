#!/usr/bin/env python3
# 登录 fnOS WebSocket API，输出 token，供后续 HTTP 调用使用
import asyncio, sys, logging, json
sys.path.insert(0, r"C:\Users\Administrator\AppData\Local\Temp\fnnas-api")
from sdk import FnOsClient

logging.getLogger().setLevel(logging.CRITICAL)
for name in list(logging.root.manager.loggerDict):
    logging.getLogger(name).setLevel(logging.CRITICAL)

async def main():
    client = FnOsClient(ping_interval=30, logger=logging.getLogger("null"))
    await client.connect("ws://192.168.1.134:5666/websocket?type=main")
    res = await client.login("sunjin1106", "@sunjinnas1106")
    out = {"token": client.token, "secret": client.secret, "uid": client.uid, "admin": client.admin, "backId": client.backId}
    print(json.dumps(out, ensure_ascii=False))
    # 保持一段事件循环时间退出
    await client.close()

asyncio.run(main())
