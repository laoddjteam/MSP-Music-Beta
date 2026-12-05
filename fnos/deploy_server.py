#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 原地升级 NAS 上的 msp-server：上传 fpk -> 解出 server/ -> 备份旧代码 -> 替换 -> 重启 -> 验证
# 不走应用中心重装，var 数据目录完全不动
import sys, time, paramiko

HOST, PORT, USER, PWD = "192.168.1.134", 22, "sunjin1106", "@sunjinnas1106"
LOCAL_FPK = r"E:\mspmusic\MSP-Music-Beta\fnos\mspmusic.fpk"
SUDO = "echo '@sunjinnas1106' | sudo -S sh -c "

cl = paramiko.SSHClient()
cl.set_missing_host_key_policy(paramiko.AutoAddPolicy())
cl.connect(HOST, PORT, USER, PWD, timeout=15)

def run(cmd, timeout=90, show=True):
    _, out, err = cl.exec_command(cmd, timeout=timeout)
    o = out.read().decode("utf-8", "replace").replace("[sudo] password for sunjin1106:", "").strip()
    e = err.read().decode("utf-8", "replace").strip()
    if show:
        print(o or ("(no output)"))
        if e: print("[stderr]", e[:200])
    return o

def sh(body, timeout=90):
    return run(SUDO + '"' + body.replace('"', '\\"') + '" 2>/dev/null', timeout)

# 1. 上传（/tmp 用户可直接写，无需 sudo；家目录不存在不能用 ~）
print("== 1. 上传 fpk（base64 over SSH → /tmp）==")
import base64, hashlib
data = open(LOCAL_FPK, "rb").read()
local_md5 = hashlib.md5(data).hexdigest()
b64 = base64.b64encode(data).decode()
chan = cl.get_transport().open_session()
chan.exec_command("cat > /tmp/mspmusic.fpk.b64")
chan.sendall(b64.encode())
chan.shutdown_write()
if chan.recv_exit_status() != 0:
    print("!! 上传失败"); cl.close(); sys.exit(1)
print("b64 已写入 /tmp，", len(b64), "bytes")
out = run("base64 -d /tmp/mspmusic.fpk.b64 > /tmp/mspmusic.fpk && chmod 644 /tmp/mspmusic.fpk && md5sum /tmp/mspmusic.fpk && rm /tmp/mspmusic.fpk.b64")
remote_md5 = out.split()[0] if out else ""
if remote_md5 != local_md5:
    print("local  md5:", local_md5)
    print("!! MD5 不匹配，退出"); cl.close(); sys.exit(1)
print("md5 一致")

# 2. NAS 解包
print("== 2. 解包 fpk ==")
sh("rm -rf /tmp/mspfpk && mkdir -p /tmp/mspfpk && cd /tmp/mspfpk && tar -xzf /tmp/mspmusic.fpk && tar -xzf app.tgz && ls server/src | head -3")

# 3. 探测部署目录
print("== 3. 探测部署目录 ==")
srvdir = sh("for d in /vol1/@appcenter/mspmusic/server /var/apps/mspmusic/server /var/apps/mspmusic/target/server /vol1/@appcenter/mspmusic/target/server; do [ -d $d ] && echo $d && break; done")
if not srvdir:
    print("!! 未找到部署目录，退出"); sys.exit(1)
print("SRVDIR =", srvdir)
appdir = srvdir.rsplit("/server", 1)[0]

# 4. 备份旧代码
print("== 4. 备份旧代码 ==")
bak = "/root/mspbuild/server-bak-" + str(int(time.time()))
sh("mkdir -p /root/mspbuild && cp -a " + srvdir + " " + bak + " && echo backup -> " + bak, timeout=120)

# 5. 替换代码（src/admin/bin/package.json，var 不动）
print("== 5. 替换代码 ==")
sh("rm -rf " + srvdir + "/src " + srvdir + "/admin " + srvdir + "/bin && "
   "cp -a /tmp/mspfpk/server/src " + srvdir + "/src && "
   "cp -a /tmp/mspfpk/server/admin " + srvdir + "/admin && "
   "cp -a /tmp/mspfpk/server/bin " + srvdir + "/bin && "
   "cp -a /tmp/mspfpk/server/package.json " + srvdir + "/package.json && "
   "grep -c newEmail " + srvdir + "/admin/app.js && grep -c encSubject " + srvdir + "/src/mailer.js")

# 6. 重启服务
print("== 6. 重启服务 ==")
main_sh = appdir + "/cmd/main"
if not run("[ -f " + main_sh + " ] && echo yes || echo no").strip() == "yes":
    # cmd/main 可能不在同层，全局找
    main_sh = sh("ls /vol1/@appcenter/mspmusic/cmd/main /var/apps/mspmusic/cmd/main 2>/dev/null | head -1")
print("MAIN =", main_sh)
sh("bash " + main_sh + " stop")
time.sleep(2)
print(sh("bash " + main_sh + " start"))

# 7. 验证
print("== 7. 验证 ==")
time.sleep(3)
print(sh("bash " + main_sh + " status"))
print(sh("curl -s --max-time 5 http://127.0.0.1:18753/api/v1/health || curl -s --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:18753/"))
cl.close()
