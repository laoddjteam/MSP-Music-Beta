const { app, BrowserWindow } = require('electron');
console.log('BOOT', process.version, process.execPath);
app.whenReady().then(() => {
  console.log('READY');
  const w = new BrowserWindow({ width: 800, height: 600, show: false });
  w.loadURL('data:text/html,<h1>ok</h1>');
  setTimeout(() => { console.log('QUIT'); app.quit(); }, 1500);
});
app.on('window-all-closed', () => console.log('ALL CLOSED'));
