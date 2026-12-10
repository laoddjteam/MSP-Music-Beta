// MSP Music 登录窗口 preload：以最小接口暴露主进程登录服务
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mspLogin', {
  // 启动信息：是否已有保存的会话（主进程已尝试自动登录）
  boot: () => ipcRenderer.invoke('msp-login:boot'),
  // 第一步：密码校验（服务器地址 + 账号/邮箱 + 密码）
  //   返回 { ok, user?, sendDisabled? }  sendDisabled=服务端未启用邮箱验证码，可直接完成登录
  passwordCheck: (server, account, password, autoLogin) =>
    ipcRenderer.invoke('msp-login:password', { server, account, password, autoLogin }),
  // 发送邮箱验证码：{ ok, skipped?, expiresIn? }
  sendCode: (server, email) => ipcRenderer.invoke('msp-login:sendcode', { server, email }),
  // 验证码登录：{ ok, user }
  verify: (server, email, code, autoLogin) =>
    ipcRenderer.invoke('msp-login:verify', { server, email, code, autoLogin }),
  // 登录完成：关闭登录窗口、打开主窗口
  finish: () => ipcRenderer.invoke('msp-login:finish'),
  // 跳过登录（本地模式）：不连接服务器直接进主窗口
  skip: () => ipcRenderer.invoke('msp-login:skip'),
});
