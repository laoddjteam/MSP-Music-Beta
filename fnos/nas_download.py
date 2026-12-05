import sys, paramiko
c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("192.168.1.134", 22, "sunjin1106", "@sunjinnas1106", timeout=15)
s = c.open_sftp(); s.get("/tmp/mspmusic.fpk", r"E:/mspmusic/MSP-Music-Beta/fnos/mspmusic.fpk")
s.close(); c.close(); print("downloaded")
