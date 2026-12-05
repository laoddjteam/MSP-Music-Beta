#!/usr/bin/env python3
# SFTP 上传文件到 NAS
import sys, paramiko
HOST, PORT, USER, PWD = "192.168.1.134", 22, "sunjin1106", "@sunjinnas1106"

def upload(local, remote):
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, PORT, USER, PWD, timeout=15)
    s = c.open_sftp()
    # 需要 root 权限写 /root —— 先传到 /tmp 再 sudo 移动
    s.put(local, "/tmp/" + remote.rsplit("/", 1)[-1])
    s.close()
    _, stdout, stderr = c.exec_command(f"echo '@sunjinnas1106' | sudo -S mv /tmp/{remote.rsplit('/', 1)[-1]} {remote} 2>&1")
    print(stdout.read().decode(), stderr.read().decode())
    c.close()

if __name__ == "__main__":
    upload(sys.argv[1], sys.argv[2])
    print("uploaded:", sys.argv[1], "->", sys.argv[2])
