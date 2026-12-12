/**
 * ─── mini-preload.js ───
 * 迷你播放器独立窗口的预加载脚本：只暴露播放控制与状态接收能力。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniPlayer', {
  /** 接收播放状态：{ title, artist, cover, playing, cur, dur, theme } */
  onData: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('mini-player:data', handler);
    return () => ipcRenderer.removeListener('mini-player:data', handler);
  },
  /** 发送播放控制命令：toggle-play / prev / next */
  command: (cmd) => ipcRenderer.send('mini-player:command', cmd),
  /** 跳转到指定比例（0~1） */
  seek: (ratio) => ipcRenderer.send('mini-player:seek', ratio),
  /** 获取/设置窗口置顶状态 */
  getPinned: () => ipcRenderer.invoke('mini-player:get-pinned'),
  setPinned: (pinned) => ipcRenderer.send('mini-player:set-pinned', pinned),
  /** 关闭迷你播放器并返回主界面 */
  close: () => ipcRenderer.send('mini-player:close'),
});
