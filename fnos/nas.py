#!/usr/bin/env python3
# SSH 命令执行辅助工具（用法: python nas.py "命令"）
import sys, paramiko

HOST, PORT = "192.168.1.134", 22
USER, PWD = "sunjin1106", "@sunjinnas1106"

def client():
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, PORT, USER, PWD, timeout=15, banner_timeout=15, auth_timeout=15)
    return c

def run(cmd, timeout=120):
    c = client()
    try:
        stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
        out = stdout.read().decode("utf-8", "replace")
        err = stderr.read().decode("utf-8", "replace")
        code = stdout.channel.recv_exit_status()
        print(out)
        if err:
            print("[STDERR]", err, file=sys.stderr)
        sys.exit(code)
    finally:
        c.close()

if __name__ == "__main__":
    run(sys.argv[1] if len(sys.argv) > 1 else "uname -a")
