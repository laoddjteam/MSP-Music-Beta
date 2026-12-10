/**
 * ─── preload.js ───
 * 通过 contextBridge 安全地将主进程能力暴露给渲染进程。
 * 渲染进程无法直接访问 Node.js API 或 Electron 内部模块。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  /** 打开文件夹选择对话框，返回音频文件列表 */
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  /** 获取文件夹内音频文件预览（用于侧边栏显示） */
  previewFolder: (dirPath) => ipcRenderer.invoke('preview-folder', dirPath),

  /** 重新扫描已选择的音乐文件夹（刷新音乐库，不弹对话框） */
  scanFolder: (dirPath) => ipcRenderer.invoke('scan-folder', dirPath),

  /** 请求单首歌曲的元数据（结果通过 onSongInfoResult 回调接收） */
  requestSongInfo: (filePath) => {
    ipcRenderer.send('request-song-info', filePath);
  },

  /** 监听元数据结果回调 */
  onSongInfoResult: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('song-info-result', handler);
    // 返回取消监听的函数
    return () => ipcRenderer.removeListener('song-info-result', handler);
  },

  /** 监听大曲库检测事件（扫描到超过阈值歌曲数时触发） */
  onLargeLibraryDetected: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('large-library-detected', handler);
    return () => ipcRenderer.removeListener('large-library-detected', handler);
  },

  /** 监听扫描进度事件 */
  onScanProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('scan-progress', handler);
    return () => ipcRenderer.removeListener('scan-progress', handler);
  },

  /** 切换全屏 */
  toggleFullscreen: () => ipcRenderer.invoke('toggle-fullscreen'),

  /** ── Bit-perfect 音频引擎（mpv / WASAPI 独占）── */

  /** 播放本地文件：{ path, dop, exclusive, softvol, device, start, end } */
  enginePlay: (opts) => ipcRenderer.invoke('engine:play', opts),
  /** Gapless 预载下一首：{ path, start, end } */
  engineAppend: (opts) => ipcRenderer.invoke('engine:append', opts),
  /** 枚举 WASAPI 输出设备 [{id,name}] */
  engineDevices: () => ipcRenderer.invoke('engine:devices'),
  /** 暂停/恢复 */
  enginePause: (paused) => ipcRenderer.invoke('engine:pause', paused),
  /** 绝对定位（秒，文件绝对时间） */
  engineSeek: (t) => ipcRenderer.invoke('engine:seek', t),
  /** 停止播放 */
  engineStop: () => ipcRenderer.invoke('engine:stop'),
  /** 软件音量（仅 softvol 开启时生效）0-130 */
  engineVolume: (v) => ipcRenderer.invoke('engine:volume', v),
  /** 引擎静音/取消静音（mpv mute 属性，独占输出下同样生效） */
  engineMute: (m) => ipcRenderer.invoke('engine:mute', m),
  /** 应用 DSP（EQ/声场/Crossfeed/压缩限幅/延迟/SRC/FIR） */
  engineSetDsp: (cfg) => ipcRenderer.invoke('engine:dsp', cfg),
  /** 设置 ReplayGain：{ mode: 'track'|'album'|'no', preamp: number, clip: boolean } */
  engineSetReplayGain: (cfg) => ipcRenderer.invoke('engine:replaygain', cfg),
  /** 设置缓冲档位：'low'|'balanced'|'stable' */
  engineSetBuffer: (profile) => ipcRenderer.invoke('engine:buffer', profile),
  /** 设置低负载模式 */
  engineSetLowPower: (on) => ipcRenderer.invoke('engine:lowpower', on),
  /** 引擎状态 { available, ready, softvol, error, props } */
  engineStatus: () => ipcRenderer.invoke('engine:status'),
  /** 当前引擎类型：'mpv' | 'native' */
  engineKind: () => ipcRenderer.invoke('engine:kind'),
  /** 切换引擎类型：'mpv' | 'native' */
  engineSetKind: (kind) => ipcRenderer.invoke('engine:setKind', kind),
  /** ── MSP 服务器账号（设置页）── */
  /** 打开 MSP 登录窗口（清除「跳过登录」标记） */
  mspOpenLogin: () => ipcRenderer.invoke('msp-open-login'),
  /** 当前 MSP 会话：{ hasSession, account, server } 或 { hasSession: false } */
  mspSessionInfo: () => ipcRenderer.invoke('msp-session-info'),
  /** 退出 MSP 登录：清除本地会话 */
  mspLogout: () => ipcRenderer.invoke('msp-logout'),
  /** 登录状态变化推送（登录窗口完成后触发） */
  onMspSessionChanged: (cb) => ipcRenderer.on('msp-session-changed', () => cb()),
  /** MSP API 代理：{ path, method?, body? } → { status, data }，自动带 token + 刷新 */
  mspRequest: (req) => ipcRenderer.invoke('msp-request', req),
  /** 桌面歌词窗口 */
  desktopLyricIsOpen: () => ipcRenderer.invoke('desktop-lyric:is-open'),
  desktopLyricToggle: () => ipcRenderer.invoke('desktop-lyric:toggle'),
  desktopLyricUpdate: (data) => ipcRenderer.send('desktop-lyric:update', data),
  desktopLyricClose: () => ipcRenderer.send('desktop-lyric:close', null),
  onDesktopLyricState: (cb) => ipcRenderer.on('desktop-lyric:state', (_e, open) => { try { cb(open); } catch { /* ignore */ } }),
  /** 迷你播放器 */
  openMiniPlayer: () => ipcRenderer.invoke('mini-player:open'),
  miniPlayerUpdate: (data) => ipcRenderer.send('mini-player:update', data),
  onMiniPlayerCommand: (cb) => ipcRenderer.on('mini-player:command', (_e, cmd) => { try { cb(cmd); } catch { /* ignore */ } }),
  onMiniPlayerSeek: (cb) => ipcRenderer.on('mini-player:seek', (_e, ratio) => { try { cb(ratio); } catch { /* ignore */ } }),
  /** 局域网互通 */
  lanGetStatus: () => ipcRenderer.invoke('lan:get-status'),
  lanSet: (opts) => ipcRenderer.invoke('lan:set', opts),
  lanSyncLibrary: (tracks) => ipcRenderer.send('lan:sync-library', tracks),
  lanRegenPin: () => ipcRenderer.invoke('lan:regen-pin'),
  lanUnpair: (id) => ipcRenderer.invoke('lan:unpair', id),
  lanGetPeers: () => ipcRenderer.invoke('lan:get-peers'),
  lanPeerRequest: (req) => ipcRenderer.invoke('lan:peer-request', req),
  /** 网易云歌手照片直抓（服务器无照片时的回退） */
  artistPhoto: (name) => ipcRenderer.invoke('artist-photo', String(name || '')),
  /** 服务器曲目缓存：查询 / 后台下载 / 进度事件 */
  serverCacheLookup: (trackKey) => ipcRenderer.invoke('server-cache:lookup', String(trackKey || '')),
  serverCacheDownload: (payload) => ipcRenderer.send('server-cache:download', payload),
  onServerCacheProgress: (cb) => ipcRenderer.on('server-cache:progress', (_e, d) => { try { cb(d); } catch { /* ignore */ } }),
  /** 在系统文件管理器中显示文件 */
  revealInFolder: (p) => ipcRenderer.invoke('reveal-path', p),
  /** 引擎调试日志（fire-and-forget，写入 userData/engine-debug.log） */
  engineDebug: (msg) => ipcRenderer.send('engine:debug', String(msg || '')),
  /** 选择 FIR 卷积脉冲响应文件，返回路径或 null */
  pickIrFile: () => ipcRenderer.invoke('pick-ir-file'),
  /** 选择 APO 配置文件，返回 { path, content } 或 null */
  pickApoFile: () => ipcRenderer.invoke('pick-apo-file'),

  /** ── 硬件系统音量（Windows Core Audio / IAudioEndpointVolume）── */
  /** 启动音量控制并读取当前值：{ ok, volume(0..1), muted } */
  hwVolStart: () => ipcRenderer.invoke('hwvol:start'),
  /** 设置系统主音量 0..1 */
  hwVolSet: (v) => ipcRenderer.invoke('hwvol:set', v),
  /** 系统静音/取消静音 */
  hwVolMute: (m) => ipcRenderer.invoke('hwvol:mute', m),
  /** 引擎事件：progress / params / ended / start-file / file-error / engine-exit */
  onEngineEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('engine:event', handler);
    return () => ipcRenderer.removeListener('engine:event', handler);
  },

  /** 获取应用目录路径 */
  getAppPath: () => ipcRenderer.invoke('get-app-path'),

  /** ── 文件管理（设置页）── */

  /** 列出音乐文件夹的一级子文件夹 + 全部音频文件（递归） */
  fsList: (dirPath) => ipcRenderer.invoke('fs-list', dirPath),

  /** 在音乐文件夹下新建子文件夹 */
  fsMkdir: (dirPath, name) => ipcRenderer.invoke('fs-mkdir', dirPath, name),

  /** 重命名文件或文件夹（newName 仅名称，不含路径） */
  fsRename: (targetPath, newName) => ipcRenderer.invoke('fs-rename', targetPath, newName),

  /** 删除文件或文件夹（移入回收站） */
  fsDelete: (targetPath) => ipcRenderer.invoke('fs-delete', targetPath),

  /** ── 日志系统（设置页日志查看器）── */

  /** 订阅主进程日志推送，返回已有日志快照，并在有新日志时回调 */
  logSubscribe: (callback) => {
    const handler = (_event, entry) => callback(entry);
    ipcRenderer.on('log-push', handler);
    // 返回取消订阅的函数
    return () => ipcRenderer.removeListener('log-push', handler);
  },
  /** 获取已有日志快照（初始化时拉取） */
  logGetAll: () => ipcRenderer.invoke('log-subscribe'),
  /** 清空日志 */
  logClear: () => ipcRenderer.invoke('log-clear'),

  /** ── 自定义标题栏窗口控制 ── */
  winMinimize: () => ipcRenderer.send('win-minimize'),
  winToggleMaximize: () => ipcRenderer.send('win-toggle-maximize'),
  winClose: () => ipcRenderer.send('win-close'),
  winIsMaximized: () => ipcRenderer.invoke('win-is-maximized'),
  /** 监听最大化/还原状态变化，返回取消监听函数 */
  onWinMaximizeChange: (callback) => {
    const handler = (_event, isMaximized) => callback(isMaximized);
    ipcRenderer.on('win-maximize-changed', handler);
    return () => ipcRenderer.removeListener('win-maximize-changed', handler);
  },

  /** ── 桌面歌词（置顶透明歌词窗口）── */
  /** 开关桌面歌词窗口，返回 { open } */
  toggleDesktopLyric: () => ipcRenderer.invoke('desktop-lyric:toggle'),
  /** 查询桌面歌词是否已打开 */
  desktopLyricIsOpen: () => ipcRenderer.invoke('desktop-lyric:is-open'),
  /** 推送当前歌词：{ cur, trans, next, playing } */
  desktopLyricUpdate: (data) => ipcRenderer.send('desktop-lyric:update', data),
  /** 监听桌面歌词窗口开关状态 */
  onDesktopLyricState: (callback) => {
    const handler = (_event, open) => callback(open);
    ipcRenderer.on('desktop-lyric:state', handler);
    return () => ipcRenderer.removeListener('desktop-lyric:state', handler);
  },
  /** 监听桌面歌词工具栏发送的播放控制命令 */
  onDesktopLyricCommand: (callback) => {
    const handler = (_event, cmd) => callback(cmd);
    ipcRenderer.on('desktop-lyric:command', handler);
    return () => ipcRenderer.removeListener('desktop-lyric:command', handler);
  },

  /** ── 迷你播放器 ── */
  /** 打开迷你播放器（主界面自动隐藏到托盘） */
  openMiniPlayer: () => ipcRenderer.invoke('mini-player:open'),
  /** 推送当前播放状态到迷你播放器 */
  miniPlayerUpdate: (data) => ipcRenderer.send('mini-player:update', data),
  /** 监听迷你播放器的播放控制命令 */
  onMiniPlayerCommand: (callback) => {
    const handler = (_event, cmd) => callback(cmd);
    ipcRenderer.on('mini-player:command', handler);
    return () => ipcRenderer.removeListener('mini-player:command', handler);
  },
  /** 监听迷你播放器的进度跳转（0~1） */
  onMiniPlayerSeek: (callback) => {
    const handler = (_event, ratio) => callback(ratio);
    ipcRenderer.on('mini-player:seek', handler);
    return () => ipcRenderer.removeListener('mini-player:seek', handler);
  },

  /** ── 系统托盘 / 关闭确认 ── */
  /** 隐藏窗口到系统托盘（音乐继续播放） */
  winHideToTray: () => ipcRenderer.send('win-hide-to-tray'),
  /** 真正退出应用 */
  winQuitApp: () => ipcRenderer.send('win-quit-app'),
  /** 记住"始终最小化到托盘"偏好（同步给主进程落盘） */
  winSetTrayPref: (minimize) => ipcRenderer.send('win-set-tray-pref', minimize),
  /** 读取主进程已保存的托盘偏好（旧版本偏好迁移） */
  winGetTrayPref: () => ipcRenderer.invoke('win-get-tray-pref'),
  /** 选择自定义背景图片（主进程复制到 userData 后返回 file:// URL） */
  pickBgImage: () => ipcRenderer.invoke('pick-bg-image'),
  /** 读取当前背景图为 dataURL（导出配置时内嵌） */
  readBgDataUrl: () => ipcRenderer.invoke('read-bg-dataurl'),
  /** 把内嵌背景 dataURL 落盘，返回 file:// URL（导入配置时） */
  writeBgDataUrl: (dataUrl) => ipcRenderer.invoke('write-bg-dataurl', dataUrl),
  /** 导出配置到 .msp 文件（传入 JSON 字符串） */
  saveConfigFile: (jsonStr) => ipcRenderer.invoke('save-config-file', jsonStr),
  /** 打开 .msp/.json 配置文件并返回内容 */
  openConfigFile: () => ipcRenderer.invoke('open-config-file'),

  /** 监听主进程转发的关闭请求（Alt+F4 / 任务栏关闭），返回取消监听函数 */
  onCloseRequested: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('close-requested', handler);
    return () => ipcRenderer.removeListener('close-requested', handler);
  },

  /** ── 网易云音乐 ── */
  neteaseSearch: (keyword) => ipcRenderer.invoke('netease-search', keyword),
  neteaseSongUrl: (id) => ipcRenderer.invoke('netease-song-url', id),
  neteaseLyric: (id) => ipcRenderer.invoke('netease-lyric', id),
  artistPhoto: (name) => ipcRenderer.invoke('artist-photo', name),
  neteaseLogin: (phone, password, captcha) => ipcRenderer.invoke('netease-login', phone, password, captcha),
  neteaseSendCaptcha: (phone) => ipcRenderer.invoke('netease-send-captcha', phone),
  neteaseLogout: () => ipcRenderer.invoke('netease-logout'),
  neteaseStatus: () => ipcRenderer.invoke('netease-status'),
  neteaseSyncFavorites: () => ipcRenderer.invoke('netease-sync-favorites'),
  neteaseLikeSong: (id, like) => ipcRenderer.invoke('netease-like', id, like),
  neteaseRecommend: () => ipcRenderer.invoke('netease-recommend'),
  neteaseWebLogin: () => ipcRenderer.invoke('netease-web-login'),

  /** ── B站 ── */
  bilibiliSearch: (keyword) => ipcRenderer.invoke('bilibili-search', keyword),
  bilibiliPopular: (opts) => ipcRenderer.invoke('bilibili-popular', opts),
  bilibiliDanmaku: (cid) => ipcRenderer.invoke('bilibili-danmaku', cid),
  bilibiliComments: (bvid) => ipcRenderer.invoke('bilibili-comments', bvid),
  bilibiliVideoUrl: (bvid) => ipcRenderer.invoke('bilibili-video-url', bvid),
  bilibiliQrcode: () => ipcRenderer.invoke('bilibili-qrcode'),
  bilibiliPollQrcode: (qrcodeKey) => ipcRenderer.invoke('bilibili-poll-qrcode', qrcodeKey),
  bilibiliLogout: () => ipcRenderer.invoke('bilibili-logout'),
  bilibiliStatus: () => ipcRenderer.invoke('bilibili-status'),
  bilibiliSmsLogin: () => ipcRenderer.invoke('bilibili-sms-login'),
  bilibiliMyInfo: () => ipcRenderer.invoke('bilibili-my-info'),
  bilibiliFavorites: () => ipcRenderer.invoke('bilibili-favorites'),
  bilibiliCreativeStats: () => ipcRenderer.invoke('bilibili-creative-stats'),
  bilibiliCreativeWorks: (pn, ps) => ipcRenderer.invoke('bilibili-creative-works', pn, ps),
  bilibiliCoinLog: (pn, ps) => ipcRenderer.invoke('bilibili-coin-log', pn, ps),
  bilibiliFavList: (folderId, pn, ps, order) => ipcRenderer.invoke('bilibili-fav-list', folderId, pn, ps, order),
  bilibiliFavAdd: (aid, folderId) => ipcRenderer.invoke('bilibili-fav-add', aid, folderId),
  bilibiliFavRemove: (aid, folderId) => ipcRenderer.invoke('bilibili-fav-remove', aid, folderId),
  // 通用：打开外部链接
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  // QQ音乐
  qqSearch: (keyword) => ipcRenderer.invoke('qq-search', keyword),
  qqSongUrl: (songmid) => ipcRenderer.invoke('qq-song-url', songmid),
  qqLyric: (songmid) => ipcRenderer.invoke('qq-lyric', songmid),
  qqQrcode: () => ipcRenderer.invoke('qq-qrcode'),
  qqSyncFavorites: () => ipcRenderer.invoke('qq-sync-favorites'),
  qqLikeSong: (songmid, songid, like) => ipcRenderer.invoke('qq-like', songmid, songid, like),
  qqPollQrcode: (qrsig) => ipcRenderer.invoke('qq-poll-qrcode', qrsig),
  qqLoginSave: (cookie) => ipcRenderer.invoke('qq-login-save', cookie),
  qqLogout: () => ipcRenderer.invoke('qq-logout'),
  qqStatus: () => ipcRenderer.invoke('qq-status'),
  qqSmsLogin: () => ipcRenderer.invoke('qq-sms-login'),
  // 酷狗音乐
  kugouSearch: (keyword) => ipcRenderer.invoke('kugou-search', keyword),
  kugouSongUrl: (hash, albumId) => ipcRenderer.invoke('kugou-song-url', hash, albumId),
  kugouLogin: () => ipcRenderer.invoke('kugou-login'),
  kugouLogout: () => ipcRenderer.invoke('kugou-logout'),
  kugouStatus: () => ipcRenderer.invoke('kugou-status'),
  officialConfig: () => ipcRenderer.invoke('official-config'),
  officialSaveConfig: (config) => ipcRenderer.invoke('official-save-config', config),
  youtubeSearch: (keyword) => ipcRenderer.invoke('youtube-search', keyword),
  spotifyLogin: () => ipcRenderer.invoke('spotify-login'),
  spotifyLogout: () => ipcRenderer.invoke('spotify-logout'),
  spotifySearch: (keyword) => ipcRenderer.invoke('spotify-search', keyword),
  spotifyControl: (action, value) => ipcRenderer.invoke('spotify-control', action, value),

  /** ── 局域网互通（手机端浏览/播放/下载本机曲库）── */
  /** 状态：{running, port, name, ips, preferredIP, count} */
  lanGetStatus: () => ipcRenderer.invoke('lan:get-status'),
  /** 开关/改名：{ enabled?:boolean, name?:string } */
  lanSet: (opts) => ipcRenderer.invoke('lan:set', opts),
  /** 全量同步本地曲库：[{id,title,artist,album,duration,ext,path}] */
  lanSyncLibrary: (tracks) => ipcRenderer.send('lan:sync-library', tracks),
  /** 更换 6 位配对码，返回新码 */
  lanRegenPin: () => ipcRenderer.invoke('lan:regen-pin'),
  /** 解除已配对设备（id 为 token 前 8 位） */
  lanUnpair: (id) => ipcRenderer.invoke('lan:unpair', id),
  /** 附近的手机共享端列表 */
  lanGetPeers: () => ipcRenderer.invoke('lan:get-peers'),
  /** 代请求手机端 API（配对/取曲库），音频与封面由标签直连 */
  lanPeerRequest: (req) => ipcRenderer.invoke('lan:peer-request', req),
});
