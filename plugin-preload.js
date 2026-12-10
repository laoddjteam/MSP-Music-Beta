'use strict';

// 插件隔离进程的桥接占位（PoC）。
// 当前 B 站插件直接用 utilityProcess 的 process.parentPort 与宿主通信，
// 本文件保留给后续 runtime=ui 的 iframe 插件使用；禁止在这里暴露 ipcRenderer。

module.exports = {
  apiVersion: 1,
  bridge: 'parentPort',
};
