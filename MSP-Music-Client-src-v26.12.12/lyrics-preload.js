/**
 * ─── lyrics-preload.js ───
 * 桌面歌词独立窗口的预加载脚本：只暴露歌词数据接收与关闭能力。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopLyric', {
  /** 监听主进程推送的歌词数据：{ cur, trans, next, playing } */
  onData: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('desktop-lyric:data', handler);
    return () => ipcRenderer.removeListener('desktop-lyric:data', handler);
  },
  /** 关闭桌面歌词窗口 */
  close: () => ipcRenderer.send('desktop-lyric:close'),
  /** 拖动窗口到目标位置（固定宽高由主进程保证） */
  dragMove: (x, y) => ipcRenderer.send('desktop-lyric:drag-move', x, y),
  /** 向主窗口发送播放控制命令（目前支持 toggle-play） */
  command: (cmd) => ipcRenderer.send('desktop-lyric:command', cmd),
});
