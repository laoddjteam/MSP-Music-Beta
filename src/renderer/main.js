import { bus, EVENTS } from '../core/bus.mjs';
import { store } from '../core/store.mjs';
import { player } from '../core/player.mjs';
import { views } from '../core/view-registry.mjs';
import { host } from '../core/host.mjs';
import { assertDom } from '../core/dom-ids.mjs';
import { formatTime, formatDuration } from '../lib/time.mjs';
import { parseLRC, parseLRCMap, mergeLyricsTranslation, stripLrcTags } from '../lib/lrc.mjs';
import { scoreMvResults } from '../lib/match.mjs';

  // 版本号从 package.json 经 app:version 注入，界面不再硬编码
  (async function injectAppVersion() {
    try {
      const v = window.electronAPI && window.electronAPI.appVersion
        ? await window.electronAPI.appVersion() : '';
      if (!v) return;
      document.querySelectorAll('[data-app-version]').forEach((el) => { el.textContent = 'v' + v; });
    } catch (e) { /* 保留 HTML 中的回退版本 */ }
  })();

  (function () {
    try {
      // 播放栏布局：默认右侧停靠列；仅显式存 'bottom' 时使用底部经典模式
      if (store.getItem('msp-player-layout') !== 'bottom') {
        document.documentElement.classList.add('pre-dock');
        document.body.classList.add('player-dock');
      }
      // 液态玻璃：默认开启
      var lg = store.getItem('msp-lg-enabled');
      if (lg === null || lg === '1') document.body.classList.add('liquid-glass');
      // 底部模式下侧栏折叠态
      if (store.getItem('msp-sidebar-collapsed') === '1') document.body.classList.add('sidebar-collapsed');
    } catch (e) { /* 忽略 */ }
  })();
  


  // ============================================================
  // 渲染进程 JS — 纯原生，无框架
  // ============================================================

  (function() {
    'use strict';

    // ── DOM 引用 ──
    const $ = (id) => document.getElementById(id);
    const audio = $('audio-element');
    const playlistBig = $('playlist-big');
    const playlistCountBig = $('playlist-count-big');
    const playBtn = $('play-btn');
    const playIcon = $('play-icon');
    const prevBtn = $('prev-btn');
    const nextBtn = $('next-btn');
    const shuffleBtn = $('shuffle-btn');
    const modeBtn = $('mode-btn');
    const muteBtn = $('mute-btn');
    const volumeSlider = $('volume-slider');
    const volumeIcon = $('volume-icon');
    const progressBarBg = $('progress-bar-bg');
    const progressBarFill = $('progress-bar-fill');
    const currentTimeEl = $('current-time');
    const totalTimeEl = $('total-time');
    const playerPlaceholder = $('player-placeholder');
    const playerContent = $('player-content');
    const coverImage = $('cover-image');
    const coverPlaceholder = $('cover-placeholder');
    const songTitle = $('song-title');
    const songArtist = $('song-artist');
    const songAlbum = $('song-album');
    const barCoverImg = $('bar-cover-img');
    const barSongTitle = $('bar-song-title');
    const barSongArtist = $('bar-song-artist');
    const playerBar = $('player-bar');
    const fsBtn = $('fs-btn');
    const fsLyrics = $('fullscreen-lyrics');
    const fsCoverImg = $('fs-cover-img');
    const fsCoverPlaceholder = $('fs-cover-placeholder');
    const fsLyricsContainer = $('fs-lyrics-container');
    const fsNoLyrics = $('fs-no-lyrics');
    const fsBgImg = $('fs-bg-img');
    const fsBgVideo = $('fs-bg-video');
    const fsBgEl = $('fs-bg');
    const appBgVideo = $('app-bg-video');
    const fsSongTitle = $('fs-song-title');
    const fsSongArtist = $('fs-song-artist');
    const fsPlayBtn = $('fs-play-btn');
    const fsPlayIcon = $('fs-play-icon');
    const fsPrevBtn = $('fs-prev-btn');
    const fsNextBtn = $('fs-next-btn');
    const fsMvBtn = $('fs-mv-btn');
    const fsMvVideo = $('fs-mv-video');
    // MV 底部控制条
    const fsMvBar = $('fs-mv-bar');
    const fsMvBarFav = $('fs-mv-bar-fav');
    const fsMvBarPrev = $('fs-mv-bar-prev');
    const fsMvBarPlay = $('fs-mv-bar-play');
    const fsMvBarPlayIcon = $('fs-mv-bar-play-icon');
    const fsMvBarNext = $('fs-mv-bar-next');
    const fsMvBarMute = $('fs-mv-bar-mute');
    const fsMvBarVolumeIcon = $('fs-mv-bar-volume-icon');
    const fsMvBarVolume = $('fs-mv-bar-volume');
    const fsMvBarCloseMv = $('fs-mv-bar-close-mv');
    const fsMvBarPick = $('fs-mv-bar-pick');
    const fsMvPicker = $('fs-mv-picker');
    const fsMvPickerScrim = $('fs-mv-picker-scrim');
    const fsMvPickerList = $('fs-mv-picker-list');
    const fsMvPickerRetry = $('fs-mv-picker-retry');
    const fsMvPickerClose = $('fs-mv-picker-close');
    const fsMvPickerInput = $('fs-mv-picker-input');
    const fsMvBarCur = $('fs-mv-bar-cur');
    const fsMvBarTotal = $('fs-mv-bar-total');
    const fsMvBarProgress = $('fs-mv-bar-progress');
    const fsMvBarFill = $('fs-mv-bar-fill');
    const fsProgressBarBg = $('fs-progress-bar-bg');
    const fsProgressBarFill = $('fs-progress-bar-fill');
    const fsCurrentTimeEl = $('fs-current-time');
    const fsTotalTimeEl = $('fs-total-time');
    const fsMuteBtn = $('fs-mute-btn');
    const fsVolumeIcon = $('fs-volume-icon');
    const fsVolumeSlider = $('fs-volume-slider');
    const loadingOverlay = $('loading-overlay');

    // ── 状态 ──
    let playlistData = [];       // { path, name, ext, meta? }
    let currentIndex = -1;
    let currentOnlineMeta = null; // 在线播放时记录 { name, source, song }，供信号路径面板显示
    // 流媒体播放队列：{ platform: 'netease'|'qq'|'kugou', songs: [...], index, history: [索引...] }
    // 有该队列时，上一首/下一首在流媒体歌曲之间切换，不会错误跳进本地曲库
    let onlineQueue = null;
    // 在线播放代际令牌：每次发起在线切歌 +1；异步 URL/歌词返回后比对，过期结果直接丢弃，
    // 防止快速切歌时旧请求晚到覆盖新歌曲（卡顿/播错歌/状态错乱的根因）
    let onlinePlaySeq = 0;
    let activeOfficialSource = null;
    let officialTime = 0;
    let officialDuration = 0;
    let officialPoll = null;
    let isPlaying = false;
    let playMode = 'list';      // 'list' | 'single' | 'shuffle'
    let isMuted = false;
    let lyricsData = [];        // 解析后的 LRC: [{time: seconds, text: string, translation?: string}]
    let isFullscreen = false;
    let customBgUrl = '';        // 当前自定义背景 URL（图片或视频），非空时全屏背景优先显示它
    let pendingMetaRequests = 0; // 待处理的元数据请求数
    let metaTotal = 0;           // 本次刮取总数（进度条用）
    let metaDone = 0;            // 已完成数
    let removeSongInfoListener = null;
    let musicDirs = [];          // 音乐文件夹列表（支持多个，曲库为合集）
    let fmDir = null;            // 文件管理当前操作的文件夹根目录

    // ── Bit-perfect 引擎状态 ──
    const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const BP_DEFAULTS = {
      enabled: false, exclusive: true, softvol: true,
      eqOn: false, gains: [0,0,0,0,0,0,0,0,0,0],
      preamp: 0,          // EQ 前置增益 dB（-12..12）
      pan: 0,             // 声道平衡（-100 左 .. 100 右）
      width: 100,         // 立体声宽度百分比（0=单声，100=原样，200=最宽）
      reverbOn: false,    // 混响开关（仅 Web Audio 通路）
      reverb: 25,         // 混响强度 0..100
      irPath: '',
      // ── 声道工具 ──
      mono: false,        // 立体声转单声道
      swap: false,        // 左右声道交换
      invL: false,        // 左声道反相
      invR: false,        // 右声道反相
      // ── Crossfeed 交叉馈送（耳机听感）──
      crossfeedOn: false,
      cfStrength: 20,     // 强度百分比（→ 0.01..1）
      cfRange: 50,        // 作用范围百分比（→ 0..1）
      // ── 动态控制 ──
      compOn: false,
      compThresh: -18,    // 压缩阈值 dB
      compRatio: 3,       // 压缩比
      compAttack: 20,     // 启动 ms
      compRelease: 250,   // 释放 ms
      compMakeup: 0,      // 补偿增益 dB
      limOn: false,
      limCeiling: -1,     // 限幅上限 dB
      // ── 左右声道延迟校正（ms）──
      delayL: 0,
      delayR: 0,
      // ── 引擎输出：设备 / 重采样 / 抖动 ──
      device: 'auto',
      srcRate: 'off',     // off | 44100 | 48000 | 88200 | 96000 | 176400 | 192000
      dither: 'off',      // off | rectangular | triangular | triangular_hp | lipshitz | shibata
      // ── 音量归一化（ReplayGain）──
      rgMode: 'off',      // off | track | album
      rgPreamp: 0,        // 前置增益 dB（-15..15）
      rgClip: true,       // 防削波
      // ── 缓冲与性能 ──
      bufferProfile: 'balanced', // low | balanced | stable
      lowPower: false,    // 低负载模式：降低缓存、关闭 Gapless 预载
      // ── 硬件系统音量（常规通路）──
      hwVolOn: false,
    };
    let bpCfg = loadBpCfg();
    let engineActive = false;    // 当前曲目正由引擎（独占）播放
    let engineActiveKind = 'mpv'; // 当前生效引擎类型：'native' | 'mpv'
    let engineTime = 0;          // 引擎播放进度（秒）
    let engineDuration = 0;      // 引擎曲目时长（秒）
    let enginePaused = false;
    let removeEngineEventListener = null;
    let engineProgressRaf = 0;   // progress 事件 rAF 合并句柄（避免高频事件触发重复 DOM 重绘）
    let engineOutInfo = null;    // 最近一次 DAC 输出参数 {samplerate, channel-count, format}
    let engineInInfo = null;     // 最近一次源文件解码参数 {samplerate, channel-count, format}
    let engineCodec = null;      // 源解码器（如 flac / aac）

    function loadBpCfg() {
      try {
        const raw = store.getItem('msp_bp_cfg');
        if (!raw) return { ...BP_DEFAULTS };
        const parsed = JSON.parse(raw);
        return {
          ...BP_DEFAULTS,
          ...parsed,
          gains: Array.isArray(parsed.gains) && parsed.gains.length === 10 ? parsed.gains.map(Number) : [...BP_DEFAULTS.gains],
          preamp: Number.isFinite(+parsed.preamp) ? +parsed.preamp : 0,
          pan: Number.isFinite(+parsed.pan) ? +parsed.pan : 0,
          width: Number.isFinite(+parsed.width) ? +parsed.width : 100,
          reverb: Number.isFinite(+parsed.reverb) ? +parsed.reverb : 25,
          cfStrength: Number.isFinite(+parsed.cfStrength) ? +parsed.cfStrength : 20,
          cfRange: Number.isFinite(+parsed.cfRange) ? +parsed.cfRange : 50,
          compThresh: Number.isFinite(+parsed.compThresh) ? +parsed.compThresh : -18,
          compRatio: Number.isFinite(+parsed.compRatio) ? +parsed.compRatio : 3,
          compAttack: Number.isFinite(+parsed.compAttack) ? +parsed.compAttack : 20,
          compRelease: Number.isFinite(+parsed.compRelease) ? +parsed.compRelease : 250,
          compMakeup: Number.isFinite(+parsed.compMakeup) ? +parsed.compMakeup : 0,
          limCeiling: Number.isFinite(+parsed.limCeiling) ? +parsed.limCeiling : -1,
          delayL: Number.isFinite(+parsed.delayL) ? +parsed.delayL : 0,
          delayR: Number.isFinite(+parsed.delayR) ? +parsed.delayR : 0,
          rgPreamp: Number.isFinite(+parsed.rgPreamp) ? +parsed.rgPreamp : 0,
        };
      } catch { return { ...BP_DEFAULTS }; }
    }
    function saveBpCfg() {
      try { store.setItem('msp_bp_cfg', JSON.stringify(bpCfg)); } catch { /* ignore */ }
    }

    // ── HTML5 通路 Web Audio 调音图（在线歌曲 / 引擎关闭时的本地播放走这里）──
    // 链路：MediaElement → 10 段 peaking EQ → 前置增益 → M/S 宽度
    //       → Crossfeed → 声道矩阵（单声/交换/反相/平衡）→ 声道延迟
    //       → [干声 + 卷积混响] → 压缩 → 补偿 → 限幅 → 输出
    let webEqCtx = null;        // AudioContext（惰性创建）
    let webEqSrc = null;        // MediaElementAudioSourceNode
    let webEqFilters = [];      // 10 个 peaking BiquadFilter
    let webPreamp = null;       // 前置增益 GainNode
    let webWidthPos = null;     // 宽度：侧信号正相增益（送左声道）
    let webWidthNeg = null;     // 宽度：侧信号反相增益（送右声道）
    let webPanner = null;       // 保留节点（平衡改由声道矩阵完成，pan 恒为 0）
    let webDry = null;          // 混响干声增益
    let webWet = null;          // 混响湿声增益
    let webConv = null;         // ConvolverNode
    let webIrReady = false;     // 混响脉冲是否渲染完成
    let webEqOk = false;        // 节点图是否建立成功
    // Crossfeed
    let webCfLP_L = null, webCfLP_R = null;   // 对侧低通（700Hz 附近）
    let webCfMixL = null, webCfMixR = null;   // 混入对侧的增益
    // 声道矩阵：Lout=cLL·L+cLR·R，Rout=cRL·L+cRR·R
    let webMLL = null, webMLR = null, webMRL = null, webMRR = null;
    // 声道延迟校正
    let webDlyL = null, webDlyR = null;
    // 动态控制总线
    let webBus = null, webComp = null, webMakeup = null, webLim = null;
    // 信号路径面板：电平 + 波形分析器（L/R 各一，从链路末端分路）
    let webMeterL = null, webMeterR = null;

    /** 线性增益 → dB */
    const dbToLin = (db) => Math.pow(10, (Number(db) || 0) / 20);

    /** 程序化生成立体声衰减噪声脉冲响应（厅堂感混响 IR） */
    function makeReverbIR(ctx, seconds, decay) {
      const rate = ctx.sampleRate;
      const len = Math.max(1, Math.floor(rate * seconds));
      const off = new OfflineAudioContext(2, len, rate);
      const buf = off.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        }
      }
      const src = off.createBufferSource();
      src.buffer = buf;
      src.connect(off.destination);
      src.start();
      return off.startRendering();
    }

    /**
     * 惰性建立调音节点图。一个 audio 元素只能 createMediaElementSource 一次，故图常驻；
     * 效果全关 / 参数居中时频响直通，不影响普通播放音质。
     * 须在用户手势链中首次调用（点击歌曲即满足）。
     */
    function ensureWebEq() {
      if (webEqOk) {
        if (webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
        return true;
      }
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return false;
        webEqCtx = new Ctx();
        webEqSrc = webEqCtx.createMediaElementSource(audio);

        // 1) 10 段 peaking EQ
        let node = webEqSrc;
        webEqFilters = EQ_FREQS.map((f) => {
          const flt = webEqCtx.createBiquadFilter();
          flt.type = 'peaking';
          flt.frequency.value = f;
          flt.Q.value = 1.0;
          flt.gain.value = 0;
          node.connect(flt);
          node = flt;
          return flt;
        });

        // 2) 前置增益
        webPreamp = webEqCtx.createGain();
        webPreamp.gain.value = 1;
        node.connect(webPreamp);
        node = webPreamp;

        // 3) M/S 立体声宽度：mid=(L+R)/2，side=(L-R)/2；L'=mid+w·side，R'=mid-w·side
        const split = webEqCtx.createChannelSplitter(2);
        const merge = webEqCtx.createChannelMerger(2);
        node.connect(split);
        const midL = webEqCtx.createGain(); midL.gain.value = 0.5;
        const midR = webEqCtx.createGain(); midR.gain.value = 0.5;
        const sideL = webEqCtx.createGain(); sideL.gain.value = 0.5;
        const sideR = webEqCtx.createGain(); sideR.gain.value = -0.5;
        split.connect(midL, 0); split.connect(midR, 1);
        split.connect(sideL, 0); split.connect(sideR, 1);
        webWidthPos = webEqCtx.createGain(); webWidthPos.gain.value = 1;
        webWidthNeg = webEqCtx.createGain(); webWidthNeg.gain.value = -1;
        sideL.connect(webWidthPos); sideR.connect(webWidthPos);
        sideL.connect(webWidthNeg); sideR.connect(webWidthNeg);
        // 左声道 = mid + w·side
        midL.connect(merge, 0, 0); midR.connect(merge, 0, 0);
        webWidthPos.connect(merge, 0, 0);
        // 右声道 = mid - w·side
        midL.connect(merge, 0, 1); midR.connect(merge, 0, 1);
        webWidthNeg.connect(merge, 0, 1);

        // 3.5) Crossfeed：对侧低通混入（耳机减轻头中效应）
        const cfSplit = webEqCtx.createChannelSplitter(2);
        merge.connect(cfSplit);
        webCfLP_L = webEqCtx.createBiquadFilter();
        webCfLP_L.type = 'lowpass'; webCfLP_L.frequency.value = 700;
        webCfLP_R = webEqCtx.createBiquadFilter();
        webCfLP_R.type = 'lowpass'; webCfLP_R.frequency.value = 700;
        webCfMixL = webEqCtx.createGain(); webCfMixL.gain.value = 0; // R 的低频 → L
        webCfMixR = webEqCtx.createGain(); webCfMixR.gain.value = 0; // L 的低频 → R
        cfSplit.connect(webCfLP_R, 1); webCfLP_R.connect(webCfMixL);
        cfSplit.connect(webCfLP_L, 0); webCfLP_L.connect(webCfMixR);

        // 3.6) 声道矩阵：宽度由上一级完成，这里做 单声/交换/反相/平衡
        // Lout=cLL·L+cLR·R，Rout=cRL·L+cRR·R（系数在 applyWebEqLive 中实时写入）
        webMLL = webEqCtx.createGain(); webMLR = webEqCtx.createGain();
        webMRL = webEqCtx.createGain(); webMRR = webEqCtx.createGain();
        const sumL = webEqCtx.createGain();
        const sumR = webEqCtx.createGain();
        cfSplit.connect(webMLL, 0); cfSplit.connect(webMRL, 0);
        cfSplit.connect(webMLR, 1); cfSplit.connect(webMRR, 1);
        webCfMixL.connect(sumL); webCfMixR.connect(sumR);
        webMLL.connect(sumL); webMLR.connect(sumL);
        webMRL.connect(sumR); webMRR.connect(sumR);

        // 3.7) 左右声道延迟校正（0..200ms）
        webDlyL = webEqCtx.createDelay(0.25);
        webDlyR = webEqCtx.createDelay(0.25);
        const dlyMerge = webEqCtx.createChannelMerger(2);
        sumL.connect(webDlyL); sumR.connect(webDlyR);
        webDlyL.connect(dlyMerge, 0, 0);
        webDlyR.connect(dlyMerge, 0, 1);

        // 4) 声像节点保留在链路中（平衡已由矩阵完成，pan 恒为 0）
        webPanner = webEqCtx.createStereoPanner ? webEqCtx.createStereoPanner() : null;
        if (webPanner) { dlyMerge.connect(webPanner); node = webPanner; } else { node = dlyMerge; }

        // 5) 干声 / 卷积混响并联 → 动态总线（压缩 → 补偿 → 限幅）→ 输出
        webDry = webEqCtx.createGain();
        webWet = webEqCtx.createGain();
        webConv = webEqCtx.createConvolver();
        node.connect(webDry);
        node.connect(webConv);
        webConv.connect(webWet);
        webBus = webEqCtx.createGain();
        webDry.connect(webBus);
        webWet.connect(webBus);
        webWet.gain.value = 0;
        webComp = webEqCtx.createDynamicsCompressor ? webEqCtx.createDynamicsCompressor() : null;
        webMakeup = webEqCtx.createGain();
        webLim = webEqCtx.createDynamicsCompressor ? webEqCtx.createDynamicsCompressor() : null;
        let tail = webBus;
        if (webComp) { webBus.connect(webComp); tail = webComp; }
        tail.connect(webMakeup);
        tail = webMakeup;
        if (webLim) { webMakeup.connect(webLim); tail = webLim; }
        // 末端分路：L/R 各接一个 AnalyserNode（供信号路径面板实时电平 + 波形），再合并输出
        const spSplit = webEqCtx.createChannelSplitter(2);
        const spMerge = webEqCtx.createChannelMerger(2);
        tail.connect(spSplit);
        webMeterL = webEqCtx.createAnalyser();
        webMeterL.fftSize = 2048;
        webMeterL.smoothingTimeConstant = 0.8;
        webMeterR = webEqCtx.createAnalyser();
        webMeterR.fftSize = 2048;
        webMeterR.smoothingTimeConstant = 0.8;
        spSplit.connect(webMeterL, 0);
        spSplit.connect(webMeterR, 1);
        webMeterL.connect(spMerge, 0, 0);
        webMeterR.connect(spMerge, 0, 1);
        spMerge.connect(webEqCtx.destination);
        // IR 异步渲染（约 2.2s 衰减噪声），完成前湿声保持静音
        makeReverbIR(webEqCtx, 2.2, 2.6).then((ir) => {
          if (!webConv) return;
          webConv.buffer = ir;
          webIrReady = true;
          applyWebEqLive();
        }).catch((err) => console.warn('[web-eq] 混响 IR 生成失败:', err));

        webEqOk = true;
        if (webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
        return true;
      } catch (err) {
        console.warn('[web-eq] 初始化失败:', err);
        webEqOk = false;
        return false;
      }
    }

    /** 把当前 bpCfg 实时写到 Web Audio 全链路（关闭项 = 直通参数） */
    function applyWebEqLive() {
      if (!webEqOk) return;
      if (webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
      const eqOn = bpCfg.eqOn;
      webEqFilters.forEach((flt, i) => {
        flt.gain.value = eqOn ? (Number(bpCfg.gains[i]) || 0) : 0;
      });
      webPreamp.gain.value = dbToLin(eqOn ? bpCfg.preamp : 0);
      // 立体声宽度
      const w = Math.max(0, Math.min(2, (Number(bpCfg.width) || 100) / 100));
      webWidthPos.gain.value = w;
      webWidthNeg.gain.value = -w;
      // 声道矩阵系数：单声 / 交换 / 反相 / 平衡（与 mpv pan 公式一致）
      let a = (1 + w) / 2, b = (1 - w) / 2;
      if (bpCfg.mono) a = b = 0.5;
      let cLL = a, cLR = b, cRL = b, cRR = a;
      if (bpCfg.swap) { const t1 = cLL, t2 = cLR; cLL = cRL; cLR = cRR; cRL = t1; cRR = t2; }
      const pan = Math.max(-1, Math.min(1, (Number(bpCfg.pan) || 0) / 100));
      const gl = pan >= 0 ? 1 - pan : 1;
      const gr = pan <= 0 ? 1 + pan : 1;
      cLL *= gl; cLR *= gl; cRL *= gr; cRR *= gr;
      if (bpCfg.invL) { cLL = -cLL; cLR = -cLR; }
      if (bpCfg.invR) { cRL = -cRL; cRR = -cRR; }
      webMLL.gain.value = cLL; webMLR.gain.value = cLR;
      webMRL.gain.value = cRL; webMRR.gain.value = cRR;
      if (webPanner) webPanner.pan.value = 0;
      // Crossfeed：强度百分比 → 混入增益；范围百分比 → 低通截止（300~2000Hz）
      if (bpCfg.crossfeedOn) {
        const s = Math.max(0, Math.min(1, (Number(bpCfg.cfStrength) || 0) / 100));
        const r = Math.max(0, Math.min(1, (Number(bpCfg.cfRange) || 50) / 100));
        const g = 0.2 + s * 0.5;
        const cutoff = 2000 - r * 1700;
        webCfLP_L.frequency.value = cutoff;
        webCfLP_R.frequency.value = cutoff;
        webCfMixL.gain.value = g;
        webCfMixR.gain.value = g;
      } else {
        webCfMixL.gain.value = 0;
        webCfMixR.gain.value = 0;
      }
      // 声道延迟（ms → s）
      if (webDlyL) webDlyL.delayTime.value = Math.max(0, Math.min(200, Number(bpCfg.delayL) || 0)) / 1000;
      if (webDlyR) webDlyR.delayTime.value = Math.max(0, Math.min(200, Number(bpCfg.delayR) || 0)) / 1000;
      // 混响：等功率干湿曲线，关闭或引擎不支持时纯干声
      const v = bpCfg.reverbOn ? Math.max(0, Math.min(1, (Number(bpCfg.reverb) || 0) / 100)) : 0;
      webWet.gain.value = webIrReady ? Math.sin(v * Math.PI / 2) : 0;
      webDry.gain.value = Math.cos(v * Math.PI / 2);
      // 压缩器（关闭 = 阈值 0dB + 比率 1，等于直通）
      if (webComp) {
        const on = !!bpCfg.compOn;
        webComp.threshold.value = on ? Math.max(-60, Math.min(0, Number(bpCfg.compThresh) || -18)) : 0;
        webComp.knee.value = 3;
        webComp.ratio.value = on ? Math.max(1, Math.min(20, Number(bpCfg.compRatio) || 3)) : 1;
        webComp.attack.value = on ? Math.max(0, Math.min(1, (Number(bpCfg.compAttack) || 20) / 1000)) : 0.003;
        webComp.release.value = on ? Math.max(0, Math.min(1, (Number(bpCfg.compRelease) || 250) / 1000)) : 0.25;
      }
      if (webMakeup) webMakeup.gain.value = dbToLin(bpCfg.compOn ? bpCfg.compMakeup : 0);
      // 限幅器（硬顶：阈值=上限，比率 20，极快启动）
      if (webLim) {
        if (bpCfg.limOn) {
          webLim.threshold.value = Math.max(-30, Math.min(0, Number(bpCfg.limCeiling) || -1));
          webLim.knee.value = 0;
          webLim.ratio.value = 20;
          webLim.attack.value = 0.002;
          webLim.release.value = 0.05;
        } else {
          webLim.threshold.value = 0;
          webLim.knee.value = 0;
          webLim.ratio.value = 1;
          webLim.attack.value = 0.002;
          webLim.release.value = 0.05;
        }
      }
    }

    /** 是否有任一调音效果需要 Web Audio 图 */
    function webDspWanted() {
      return !!(bpCfg.eqOn || bpCfg.pan !== 0 || bpCfg.width !== 100 || bpCfg.reverbOn ||
        bpCfg.mono || bpCfg.swap || bpCfg.invL || bpCfg.invR ||
        bpCfg.crossfeedOn || bpCfg.compOn || bpCfg.limOn ||
        (Number(bpCfg.delayL) > 0) || (Number(bpCfg.delayR) > 0));
    }

    /** HTML5 通路播放入口统一调用：需要时建图并把全部参数推下去 */
    function prepareHtml5Playback() {
      if (webDspWanted()) ensureWebEq();
      applyWebEqLive();
    }

    /** 在线音频直链 → 主进程代理协议（注入 Referer + 补 CORS，供 Web Audio 处理） */
    function toAudioStream(directUrl) {
      return 'audiostream://play?url=' + encodeURIComponent(directUrl);
    }

    /** 当前开启了哪些调音效果 */
    function activeDspEffects() {
      const fx = [];
      if (bpCfg.eqOn) fx.push('10 段 EQ');
      if (bpCfg.pan !== 0) fx.push('声道平衡');
      if (bpCfg.width !== 100) fx.push('立体声宽度');
      if (bpCfg.mono) fx.push('单声道');
      if (bpCfg.swap) fx.push('左右交换');
      if (bpCfg.invL || bpCfg.invR) fx.push('相位反转');
      if (bpCfg.crossfeedOn) fx.push('Crossfeed');
      if (bpCfg.compOn) fx.push('压缩器');
      if (bpCfg.limOn) fx.push('限幅器');
      if (Number(bpCfg.delayL) > 0 || Number(bpCfg.delayR) > 0) fx.push('延迟校正');
      if (bpCfg.reverbOn) fx.push('混响');
      if (bpCfg.irPath) fx.push('FIR 卷积');
      if (bpCfg.srcRate && bpCfg.srcRate !== 'off') fx.push('强制 SRC');
      if (bpCfg.dither && bpCfg.dither !== 'off') fx.push('抖动');
      if (bpCfg.rgMode && bpCfg.rgMode !== 'off') fx.push('响度归一化');
      return fx;
    }

    /** 调音台状态提示：当前效果落在哪条声音通路 */
    function updateEqPathHint() {
      const el = $('bp-eq-path-hint');
      if (!el) return;
      const fx = activeDspEffects();
      if (!fx.length) {
        el.textContent = '所有调音效果均已关闭，声音直通';
        el.style.color = 'var(--text-muted)';
        return;
      }
      const tag = '当前效果：' + fx.join(' · ');
      if (engineActive) {
        el.textContent = tag + ' ｜ 作用于 Bit-perfect 引擎（mpv 独占输出）' + (bpCfg.reverbOn ? '；混响仅常规通路生效' : '');
        el.style.color = '#16a34a';
      } else if (webEqOk) {
        el.textContent = tag + ' ｜ 作用于常规播放通路（在线歌曲 / 非引擎本地）';
        el.style.color = '#2563eb';
      } else {
        el.textContent = tag + ' ｜ 已开启，播放歌曲后即时生效';
        el.style.color = 'var(--text-muted)';
      }
    }

    /** 送进 mpv 引擎的 DSP 配置快照 */
    function engineDspPayload() {
      return {
        eqOn: bpCfg.eqOn,
        gains: bpCfg.gains,
        preamp: bpCfg.preamp,
        pan: bpCfg.pan,
        width: bpCfg.width,
        mono: bpCfg.mono,
        swap: bpCfg.swap,
        invL: bpCfg.invL,
        invR: bpCfg.invR,
        crossfeedOn: bpCfg.crossfeedOn,
        cfStrength: bpCfg.cfStrength,
        cfRange: bpCfg.cfRange,
        compOn: bpCfg.compOn,
        compThresh: bpCfg.compThresh,
        compRatio: bpCfg.compRatio,
        compAttack: bpCfg.compAttack,
        compRelease: bpCfg.compRelease,
        compMakeup: bpCfg.compMakeup,
        limOn: bpCfg.limOn,
        limCeiling: bpCfg.limCeiling,
        delayL: bpCfg.delayL,
        delayR: bpCfg.delayR,
        srcRate: bpCfg.srcRate,
        dither: bpCfg.dither,
        reverbOn: false, // 混响仅 Web Audio 通路
        irPath: bpCfg.irPath,
      };
    }

    /** 当前播放时钟（引擎激活时用引擎进度，否则用 audio 元素；CUE 轨换算为轨内相对时间） */
    function playTime() {
      if (activeOfficialSource) return officialTime;
      const cue = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const off = cue && cue.cue ? cueStartOf(cue) : 0;
      if (engineActive) return Math.max(0, engineTime - off);
      if (audio.currentTime) {
        // HTML5 通路播放 CUE：audio.currentTime 是整轨文件时间
        return cue && cue.cue ? Math.max(0, audio.currentTime - off) : audio.currentTime;
      }
      return 0;
    }
    function playDuration() {
      if (activeOfficialSource) return officialDuration;
      const cue = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const total = engineActive ? (engineDuration || 0) : (audio.duration || 0);
      if (cue && cue.cue) {
        const off = cueStartOf(cue);
        const en = cueEndOf(cue);
        return en != null ? Math.max(0, en - off) : Math.max(0, total - off);
      }
      return total;
    }

    // ── CUE 分轨 / 断点记忆 / Gapless 预载 / AB 复读 / 高级随机 ──
    /** 曲目唯一键：CUE 虚拟轨用 cueId，普通文件用 path */
    function songKey(it) { return it ? (it.cueId || it.path) : ''; }
    function cueStartOf(it) { return it && it.cue && Number.isFinite(it.cueStart) ? it.cueStart : 0; }
    function cueEndOf(it) { return it && it.cue && Number.isFinite(it.cueEnd) ? it.cueEnd : null; }

    /** 断点记忆：key → { t: 轨内秒, d: 轨时长 }，LRU 上限 3000 */
    const POS_KEY = 'msp-positions';
    let resumePositions = {};
    try { resumePositions = JSON.parse(store.getItem(POS_KEY) || '{}') || {}; } catch { resumePositions = {}; }
    let lastPosSaveTs = 0;
    function persistPositions() {
      try { store.setItem(POS_KEY, JSON.stringify(resumePositions)); } catch { /* ignore */ }
    }
    /** 记录当前曲目进度（rel 为轨内相对秒） */
    function saveCurrentPosition(rel, dur) {
      if (currentIndex < 0) return;
      const k = songKey(playlistData[currentIndex]);
      if (!k || !Number.isFinite(rel)) return;
      const d = dur || playDuration();
      // 片头 8 秒 / 片尾 8 秒内不记忆（从头播）
      if (rel < 8 || (d && rel > d - 8)) {
        if (resumePositions[k]) { delete resumePositions[k]; }
        return;
      }
      resumePositions[k] = { t: Math.round(rel * 10) / 10, d: d || 0 };
    }
    /** 读取断点（轨内相对秒），无有效记录返回 null */
    function getSavedPosition(key, dur) {
      const p = resumePositions[key];
      if (!p || !Number.isFinite(p.t)) return null;
      const d = dur || p.d || 0;
      if (p.t < 8 || (d && p.t > d - 8)) return null;
      return p.t;
    }
    /** 进度心跳：节流保存断点 + AB 复读判定（两条通路共用） */
    function playbackTick() {
      // MSP 记忆：播放心跳累计
      tickPlayEvent();
      // 断点（约每 5 秒落一次内存，暂停/切歌/退出时统一持久化）
      const now = Date.now();
      if (now - lastPosSaveTs > 5000) {
        lastPosSaveTs = now;
        saveCurrentPosition(playTime(), playDuration());
      }
      // 系统媒体会话：同步弹窗进度（函数内部 2s 节流）
      syncMediaSessionPosition();
      // AB 复读
      if (abA != null && abB != null) {
        const t = playTime();
        if (t >= abB) seekRelative(abA);
      }
      // HTML5 通路的 CUE：到达虚拟轨结束点即视为本轨播完
      if (!engineActive && currentIndex >= 0) {
        const it = playlistData[currentIndex];
        if (it && it.cue) {
          const en = cueEndOf(it);
          if (en != null && audio.currentTime >= en) {
            if (playMode === 'single') seekRelative(0);
            else playNext();
          }
        }
      }
    }

    /** Gapless：mpv 内部播放列表中已预载的下一首（{idx}），自动推进时消费 */
    let enginePreloaded = null;
    /** 高级随机范围：all 全部 | album 同专辑 | artist 同艺术家 */
    let shuffleScope = 'all';
    try { shuffleScope = store.getItem('msp-shuffle-scope') || 'all'; } catch { shuffleScope = 'all'; }
    /** 按当前随机范围给出候选索引集（在线播放 currentIndex<0 时回退全部） */
    function shufflePool() {
      if (currentIndex < 0 || shuffleScope === 'all') return playlistData.map((_, i) => i);
      const cur = playlistData[currentIndex];
      if (!cur) return playlistData.map((_, i) => i);
      const same = (x) => {
        const a = cur.meta, b = x.meta;
        if (shuffleScope === 'album') {
          const ka = a ? (a.album || '') : (cur.cue ? cur.cueAlbum : '');
          const kb = b ? (b.album || '') : (x.cue ? x.cueAlbum : '');
          return ka && kb && ka === kb;
        }
        // artist
        const ka = a ? (a.artist || '') : (cur.cue ? cur.cueArtist : '');
        const kb = b ? (b.artist || '') : (x.cue ? x.cueArtist : '');
        return ka && kb && ka === kb;
      };
      const pool = playlistData.map((it, i) => same(it) ? i : -1).filter(i => i >= 0);
      return pool.length >= 2 ? pool : playlistData.map((_, i) => i);
    }
    /** 计算"下一首"索引（不执行播放；单曲循环由调用方处理） */
    function peekNextIndex() {
      if (playlistData.length === 0) return -1;
      if (playMode === 'shuffle') {
        const pool = shufflePool();
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick === currentIndex && pool.length > 1) {
          pick = pool[(pool.indexOf(currentIndex) + 1) % pool.length];
        }
        return pick;
      }
      return (currentIndex + 1) % playlistData.length;
    }
    function peekPrevIndex() {
      if (playlistData.length === 0) return -1;
      if (playMode === 'shuffle') {
        const pool = shufflePool();
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick === currentIndex && pool.length > 1) {
          pick = pool[(pool.indexOf(currentIndex) - 1 + pool.length) % pool.length];
        }
        return pick;
      }
      return (currentIndex - 1 + playlistData.length) % playlistData.length;
    }

    // ── AB 复读（时间均为轨内相对秒）──
    let abA = null, abB = null;
    function resetAb() { abA = null; abB = null; updateAbUI(); }
    function cycleAbPoint() {
      const t = playTime();
      if (abA == null) { abA = t; abB = null; }
      else if (abB == null) { if (t <= abA + 1) { resetAb(); return; } abB = t; }
      else resetAb();
      updateAbUI();
    }
    function updateAbUI() {
      const label = abA == null ? 'AB 复读'
        : abB == null ? `A ${formatTime(abA)} · 点按设 B`
        : `↺ ${formatTime(abA)}–${formatTime(abB)}`;
      const on = abA != null;
      [ $('ab-btn'), $('fs-ab-btn') ].forEach((btn) => {
        if (!btn) return;
        btn.classList.toggle('active', on);
        btn.title = label;
        const cap = btn.querySelector('.ab-cap');
        if (cap) cap.textContent = label;
      });
    }

    /** 停止引擎播放（切在线歌曲 / 回落普通播放时调用） */
    async function stopEngine() {
      engineCodec = null; engineInInfo = null; engineOutInfo = null; engineActiveKind = 'mpv';
      engineCodec = null; engineInInfo = null; engineOutInfo = null; engineActiveKind = 'mpv';
      if (!engineActive) return;
      // 落盘当前断点
      saveCurrentPosition(playTime(), playDuration());
      persistPositions();
      enginePreloaded = null;
      engineActive = false;
      engineTime = 0; engineDuration = 0;
      updateEqPathHint();
      if (spOpen) renderSignalPanel();
      try { await electronAPI.engineStop(); } catch { /* ignore */ }
    }

    /** Gapless：把"下一首"追加进 mpv 内部播放列表（同文件连续 CUE 轨也走这里） */
    async function preloadNextIntoEngine() {
      enginePreloaded = null;
      if (bpCfg.lowPower) return; // 低负载模式关闭预载
      if (!engineActive || playMode === 'single') return;
      const ni = peekNextIndex();
      if (ni < 0 || ni === currentIndex) return;
      const nx = playlistData[ni];
      if (!nx || !nx.path) return;
      try {
        const ok = await electronAPI.engineAppend({
          path: nx.path,
          start: nx.cue ? cueStartOf(nx) : undefined,
          end: nx.cue ? (cueEndOf(nx) ?? undefined) : undefined,
        });
        if (ok && ok.ok) enginePreloaded = { idx: ni };
      } catch { /* ignore */ }
    }

    /**
     * 用 mpv 引擎播放本地文件（Bit-perfect / WASAPI 独占 / DSD DoP / CUE 分轨）。
     * opts.resumeRel：从断点恢复时的轨内相对秒。成功返回 true
     */
    async function startEnginePlayback(item, opts = {}) {
      try {
        const st = await electronAPI.engineStatus();
        if (electronAPI.engineDebug) electronAPI.engineDebug(`startEngine: file=${item.path} enabled=${bpCfg.enabled} available=${st && st.available} kind=${st && st.kind}`);
        if (!st || !st.available) return false;
        audio.pause();
        enginePreloaded = null;
        const res = await electronAPI.enginePlay({
          path: item.path,
          exclusive: bpCfg.exclusive,
          softvol: bpCfg.softvol,
          device: bpCfg.device,
          start: item.cue ? cueStartOf(item) : undefined,
          end: item.cue ? (cueEndOf(item) ?? undefined) : undefined,
        });
        if (!res || !res.ok) {
          console.warn('[engine] 播放失败:', res && res.error);
          if (electronAPI.engineDebug) electronAPI.engineDebug('startEngine FAILED: ' + (res && res.error));
          return false;
        }
        engineActive = true;
        engineActiveKind = st.kind || 'native';
        engineTime = item.cue ? cueStartOf(item) : 0;
        engineDuration = 0;
        enginePaused = false;
        isPlaying = true;
        updatePlayBtn();
        // 同步静音/音量到新引擎会话（mpv 冷启动 volume 恒为 100，与滑块不一致）
        if (isMuted && electronAPI.engineMute) electronAPI.engineMute(true).catch(() => {});
        else if (bpCfg.softvol) electronAPI.engineVolume(parseFloat(volumeSlider.value) * 100).catch(() => {});
        // 断点恢复：seek 到整轨绝对时间
        if (Number.isFinite(opts.resumeRel) && opts.resumeRel > 0) {
          try { await electronAPI.engineSeek(cueStartOf(item) + opts.resumeRel); } catch { /* ignore */ }
        }
        // 应用当前 DSP 配置（EQ / 前置增益 / 平衡 / 宽度 / FIR；全关时下发直通）
        electronAPI.engineSetDsp(engineDspPayload())
          .then((res) => { if (res && res.ok === false) console.warn('[engine] DSP 应用失败:', res.error); })
          .catch((err) => console.warn('[engine] DSP 调用异常:', err));
        // 应用 ReplayGain 到引擎（下一曲 loadfile 时生效）
        electronAPI.engineSetReplayGain({
          mode: bpCfg.rgMode || 'off',
          preamp: bpCfg.rgPreamp || 0,
          clip: bpCfg.rgClip !== false,
        }).catch((err) => console.warn('[engine] ReplayGain 应用异常:', err));
        updateEqPathHint();
        // Gapless：预载下一首到 mpv 播放列表
        preloadNextIntoEngine();
        return true;
      } catch (err) {
        console.warn('[engine] 异常:', err);
        return false;
      }
    }

    /** 引擎事件接线：进度 / 结束 / 出错 / 退出 */
    function setupEngineEvents() {
      if (removeEngineEventListener) removeEngineEventListener();
      removeEngineEventListener = electronAPI.onEngineEvent((data) => {
        if (!data || !data.type) return;
        switch (data.type) {
          case 'progress': {
            engineTime = data.time || 0;
            engineDuration = data.duration || 0;
            enginePaused = !!data.paused;
            if (engineActive) {
              isPlaying = !enginePaused;
              // rAF 合并：mpv playback-time 观察每秒约推 10 次，
              // 合并到下一帧统一刷新，避免每帧内多次 DOM 写入触发重排。
              if (!engineProgressRaf) {
                engineProgressRaf = requestAnimationFrame(() => {
                  engineProgressRaf = 0;
                  updatePlayBtn();
                  updateProgress();
                  updateLyricsHighlight();
                });
              }
              // AB 复读 / CUE 虚拟轨结束检测需要精确时间，留在事件回调里即时执行
              if (!enginePaused) playbackTick();
            }
            break;
          }
          case 'track-change': {
            // Gapless：mpv 已无间隙推进到追加的下一首，渲染层只同步索引与 UI
            if (!engineActive || !enginePreloaded) break;
            const idx = enginePreloaded.idx;
            enginePreloaded = null;
            advanceLocalTrack(idx);
            break;
          }
          case 'params': {
            engineOutInfo = data.outParams || null;
            engineInInfo = data.audioParams || null;
            engineCodec = data.codec || null;
            renderEngineOutputInfo();
            if (spOpen) renderSignalPanel();
            break;
          }
          case 'ended': {
            if (!engineActive) break;
            enginePreloaded = null;
            engineActive = false;
            engineTime = 0; engineDuration = 0;
            if (spOpen) renderSignalPanel();
            if (playMode === 'single' && currentIndex >= 0) {
              playSong(currentIndex); // 单曲循环：重放当前曲目
            } else {
              playNext();
            }
            break;
          }
          case 'file-error': {
            if (!engineActive) break;
            engineActive = false;
            alert('解码失败：' + (data.message || '未知错误'));
            break;
          }
          case 'engine-exit': {
            if (engineActive) {
              engineActive = false;
              engineTime = 0; engineDuration = 0;
              isPlaying = false;
              updatePlayBtn();
              updateEqPathHint();
              if (spOpen) renderSignalPanel();
            }
            break;
          }
        }
      });
    }
    // 恢复上次添加的文件夹（持久化），启动后由 refreshLibrary 重新扫描
    try {
      const savedDirs = JSON.parse(store.getItem('hermes-music-dirs') || '[]');
      if (Array.isArray(savedDirs)) musicDirs = savedDirs.filter(d => typeof d === 'string');
    } catch (err) { musicDirs = []; }
    function saveMusicDirs() {
      try { store.setItem('hermes-music-dirs', JSON.stringify(musicDirs)); } catch (err) { /* 忽略存储失败 */ }
    }
    let currentFilter = null;    // 搜索过滤函数（null = 显示全部）
    // 大曲库批量刮取门控：收到 large-library-detected 后置 false，
    // 由弹窗按钮决定是否对全部歌曲发起刮取（false 时仅靠虚拟滚动按需加载）
    let allowBulkScrape = true;

    // ── 刮取进度圆圈（右上角悬浮，点击弹出详情） ──
    const scrapeIndicator = $('scrape-indicator');
    const scrapeRingFg = $('scrape-ring-fg');
    const scrapePopover = $('scrape-popover');
    const scrapePopFill = $('scrape-pop-fill');
    const scrapePopText = $('scrape-pop-text');
    const scrapePopStatus = $('scrape-pop-status');
    const scrapePopCount = $('scrape-pop-count');
    const RING_C = 2 * Math.PI * 12.5; // 圆环周长（r=12.5）
    scrapeRingFg.style.strokeDasharray = RING_C;
    scrapeRingFg.style.strokeDashoffset = RING_C;
    let metaProgressHideTimer = null;

    function updateMetaProgress() {
      if (metaTotal === 0) {
        scrapeIndicator.classList.remove('show', 'done');
        scrapePopover.classList.remove('show', 'done');
        scrapeRingFg.style.strokeDashoffset = RING_C;
        return;
      }
      const frac = Math.min(1, metaDone / metaTotal);
      const pct = Math.round(frac * 100);
      // 圆环进度：dashoffset = 周长 × (1 - 进度)
      scrapeRingFg.style.strokeDashoffset = RING_C * (1 - frac);
      scrapePopFill.style.width = `${pct}%`;
      scrapePopCount.textContent = `${metaDone}/${metaTotal} · ${pct}%`;
      scrapeIndicator.classList.add('show');
      if (metaDone >= metaTotal) {
        // 完成态：绿色满环 + 对勾，1.8s 后隐藏
        scrapeIndicator.classList.add('done');
        scrapePopover.classList.add('done');
        scrapePopStatus.textContent = '已完成';
        scrapePopText.textContent = '封面与歌词已补全';
        scrapeRingFg.style.strokeDashoffset = 0;
        clearTimeout(metaProgressHideTimer);
        metaProgressHideTimer = setTimeout(() => {
          metaTotal = 0;
          metaDone = 0;
          scrapeIndicator.classList.remove('show', 'done');
          scrapePopover.classList.remove('show', 'done');
        }, 1800);
      } else {
        scrapeIndicator.classList.remove('done');
        scrapePopover.classList.remove('done');
        scrapePopStatus.textContent = '进行中';
        scrapePopText.textContent = '正在补全封面与歌词…';
      }
    }
    // 点击圆圈切换详情弹层；点击外部或关闭按钮收起
    scrapeIndicator.addEventListener('click', (e) => {
      e.stopPropagation();
      scrapePopover.classList.toggle('show');
    });
    $('scrape-pop-close').addEventListener('click', () => scrapePopover.classList.remove('show'));
    document.addEventListener('click', (e) => {
      if (!scrapePopover.contains(e.target) && !scrapeIndicator.contains(e.target)) {
        scrapePopover.classList.remove('show');
      }
    });

    // ── 工具函数已从 src/lib/{time,lrc,match}.mjs 导入 ──

    function showLoading(show) {
      loadingOverlay.classList.toggle('show', show);
    }

    function shuffleArray(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    // ── 封面显示 ──
    function setCover(url) {
      if (url) {
        coverImage.src = url;
        coverImage.classList.add('show');
        coverPlaceholder.classList.add('hide');
        barCoverImg.src = url;
        fsCoverImg.src = url;
        fsCoverImg.style.display = 'block';
        fsCoverPlaceholder.style.display = 'none';
        // 全屏背景：有自定义背景时不被歌曲封面覆盖
        if (!customBgUrl) {
          fsBgImg.style.display = 'block';
          fsBgImg.src = url;
        }
      } else {
        coverImage.classList.remove('show');
        coverPlaceholder.classList.remove('hide');
        barCoverImg.removeAttribute('src');
        fsCoverImg.style.display = 'none';
        fsCoverPlaceholder.style.display = 'flex';
        if (!customBgUrl) {
          fsBgImg.style.display = 'block';
          fsBgImg.removeAttribute('src');
        }
      }
    }

    // ── 歌单渲染 ──
    /** 构建一行歌曲（播放列表页与搜索结果页共用） */
    function buildSongRow(item, realIdx) {
      const div = document.createElement('div');
      div.className = 'pl-item' + (realIdx === currentIndex ? ' active' : '');
      if (item._loading) div.style.opacity = '0.6';

      const num = document.createElement('span');
      num.className = 'pl-num';
      num.textContent = realIdx + 1;

      const cover = document.createElement('div');
      cover.className = 'pl-cover';
      if (item.meta && item.meta.coverUrl) {
        const img = document.createElement('img');
        img.src = item.meta.coverUrl;
        cover.appendChild(img);
      }

      const info = document.createElement('div');
      info.className = 'pl-info';
      const title = document.createElement('div');
      title.className = 'pl-title';
      title.textContent = item._loading ? '加载中…'
        : (item.meta ? item.meta.title : (item.cue ? (item.cueTitle || item.name) : item.name));
      const artist = document.createElement('div');
      artist.className = 'pl-artist';
      artist.textContent = item._loading ? ''
        : (item.meta ? item.meta.artist : (item.cue ? (item.cueArtist || '—') : '—'));
      info.appendChild(title);
      info.appendChild(artist);

      const dur = document.createElement('span');
      dur.className = 'pl-dur';
      const cueDurSec = item.cue ? Math.max(0, (item.cueEnd || 0) - (item.cueStart || 0)) : 0;
      dur.textContent = item._loading ? '…'
        : (item.meta && item.meta.duration ? formatDuration(item.meta.duration)
          : (cueDurSec ? formatDuration(cueDurSec) : '--:--'));

      const favKey = songKey(item);
      const favBtn = document.createElement('button');
      favBtn.className = 'row-fav-btn' + (isFavorite(favKey) ? ' active' : '');
      favBtn.dataset.key = favKey;
      favBtn.title = isFavorite(favKey) ? '取消收藏' : '收藏';
      favBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
      favBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleFavorite(favKey); });

      div.appendChild(num);
      div.appendChild(cover);
      div.appendChild(info);
      div.appendChild(dur);
      div.appendChild(favBtn);
      div.addEventListener('click', () => playSong(realIdx));
      return div;
    }

    // ── 虚拟滚动（大曲库优化：仅渲染可视区域 ± 缓冲区，滚动时回收复用节点） ──
    // 行高与 #playlist-big .pl-item 的 height 保持一致
    const VIRT_ROW_HEIGHT = 60;
    const VIRT_BUFFER = 6;
    let virtualItems = [];          // 当前过滤后的歌曲数组
    let virtualRealIndices = [];    // 每个虚拟位置对应的 playlistData 真实索引
    let virtualTotal = 0;           // 当前列表总条数
    let renderedRows = new Map();   // 虚拟索引 → DOM 节点（缓存已创建的行，便于复用）
    let virtStart = -1, virtEnd = -1;   // 当前已渲染的 [start, end) 区间
    let lastRenderedFilter = '__none__'; // 上次渲染所用 filter（用于判断是否需重置滚动）
    let virtPlaceholder = null;     // 撑起完整滚动高度的占位 div
    let virtContainer = null;       // 实际渲染容器（absolute + translateY 定位）
    let virtScrollEl = null;        // 滚动容器（playlistBig 的父级 .view-scroll）
    let virtRafPending = false;     // requestAnimationFrame 节流标志
    // 按需元数据加载：记录已请求过的 path，避免重复请求
    const requestedMetaPaths = new Set();

    /** 懒构建虚拟滚动所需的 DOM 骨架（占位 + 绝对定位容器），并绑定 scroll 监听 */
    function ensureVirtualDom() {
      if (virtPlaceholder && virtPlaceholder.parentNode === playlistBig) return;
      playlistBig.innerHTML = '';
      virtPlaceholder = document.createElement('div');
      virtPlaceholder.className = 'virt-placeholder';
      virtContainer = document.createElement('div');
      virtContainer.className = 'virt-container';
      playlistBig.appendChild(virtPlaceholder);
      playlistBig.appendChild(virtContainer);
      renderedRows.clear();
      virtStart = virtEnd = -1;
      if (!virtScrollEl) {
        virtScrollEl = playlistBig.parentElement;
        virtScrollEl.addEventListener('scroll', onVirtualScroll, { passive: true });
      }
    }

    /** scroll 回调：requestAnimationFrame 节流，避免高频滚动卡顿 */
    function onVirtualScroll() {
      if (virtRafPending) return;
      virtRafPending = true;
      requestAnimationFrame(() => {
        virtRafPending = false;
        renderVirtualRows();
      });
    }

    /** 计算当前可视范围 [startIndex, endIndex)，含上下缓冲区 */
    function computeVisibleRange() {
      if (!virtScrollEl || virtualTotal === 0) return [0, 0];
      const scrollRect = virtScrollEl.getBoundingClientRect();
      // 列表顶部相对滚动视口顶部的偏移（>0 表示列表顶还在视口下方；<0 表示已滚出上方）
      const bigTop = playlistBig.getBoundingClientRect().top - scrollRect.top;
      const viewportH = scrollRect.height;
      // 列表内容在视口内的可见像素区间（相对列表顶部）
      const visibleStart = bigTop > 0 ? 0 : -bigTop;
      const visibleEnd = visibleStart + (viewportH - Math.max(0, bigTop));
      let startIndex = Math.floor(visibleStart / VIRT_ROW_HEIGHT) - VIRT_BUFFER;
      let endIndex = Math.ceil(visibleEnd / VIRT_ROW_HEIGHT) + VIRT_BUFFER;
      startIndex = Math.max(0, startIndex);
      endIndex = Math.min(virtualTotal, Math.max(startIndex + 1, endIndex));
      return [startIndex, endIndex];
    }

    /** 仅渲染当前可视范围内的行；滚动时比较新旧区间，只增删差异部分 */
    function renderVirtualRows() {
      if (virtualTotal === 0 || !virtContainer) return;
      const [start, end] = computeVisibleRange();
      if (start === virtStart && end === virtEnd) return;
      // 回收离开可视区的行
      for (const [idx, node] of renderedRows) {
        if (idx < start || idx >= end) {
          node.remove();
          renderedRows.delete(idx);
        }
      }
      // 新增进入可视区的行（复用已存在的节点）
      for (let i = start; i < end; i++) {
        if (renderedRows.has(i)) continue;
        const realIdx = virtualRealIndices[i];
        const item = virtualItems[i];
        if (!item) continue;
        const row = buildSongRow(item, realIdx);
        renderedRows.set(i, row);
        virtContainer.appendChild(row);
        // 按需元数据加载：进入可视区且无完整元数据时自动发起请求
        ensureMetaForItem(item);
      }
      // 通过 transform 定位渲染容器，使首行对齐到正确位置
      virtContainer.style.transform = `translateY(${start * VIRT_ROW_HEIGHT}px)`;
      virtStart = start;
      virtEnd = end;
    }

    /** 按需元数据：对进入可视区、尚无完整元数据的歌曲发起 requestSongInfo */
    function ensureMetaForItem(item) {
      if (!item || item.cue) return;
      // 已有完整元数据（非 quick 摘要）则跳过
      if (item.meta && item.meta.quick !== true) return;
      if (item._loading) return;
      if (requestedMetaPaths.has(item.path)) return;
      requestedMetaPaths.add(item.path);
      item._loading = true;
      window.electronAPI.requestSongInfo(item.path);
    }

    function renderPlaylist(filter) {
      const f = filter || null;
      const items = f ? playlistData.filter(f) : playlistData;
      virtualItems = items;
      // 预计算每个虚拟位置对应的真实索引（避免 O(n²) 的 indexOf）
      if (f) {
        const idxMap = new Map(playlistData.map((it, i) => [it, i]));
        virtualRealIndices = items.map((it) => idxMap.get(it));
      } else {
        virtualRealIndices = items.map((_, i) => i);
      }
      virtualTotal = items.length;
      playlistCountBig.textContent = `${playlistData.length} 首歌曲`;

      if (items.length === 0) {
        // 空状态：清空虚拟结构，显示占位
        virtualTotal = 0;
        renderedRows.clear();
        virtStart = virtEnd = -1;
        playlistBig.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><p>' + (f ? '没有匹配的歌曲' : '暂无歌曲') + '</p></div>';
        virtPlaceholder = null;
        virtContainer = null;
        lastRenderedFilter = f;
        return;
      }

      ensureVirtualDom();
      // 占位 div 撑起完整滚动高度
      virtPlaceholder.style.height = `${virtualTotal * VIRT_ROW_HEIGHT}px`;
      // 过滤条件变化时重置滚动位置，重新计算可视范围
      if (f !== lastRenderedFilter && virtScrollEl) {
        virtScrollEl.scrollTop = 0;
      }
      // 数据/过滤可能已变：清空已缓存行，强制按新数据重建（避免复用旧内容）
      renderedRows.forEach((node) => node.remove());
      renderedRows.clear();
      // 强制全量重算渲染区间（数据/过滤可能已变）
      virtStart = virtEnd = -1;
      renderVirtualRows();
      lastRenderedFilter = f;
    }

    function updatePlaylistItem(index) {
      // 虚拟列表：仅刷新当前可见的对应行；不可见时无需操作（滚入视口时自会按最新数据重建）
      refreshVirtualRowByRealIdx(index);
    }

    /** 按 playlistData 真实索引刷新对应虚拟行（元数据到达后增量更新单行） */
    function refreshVirtualRowByRealIdx(realIdx) {
      if (realIdx < 0 || !virtContainer) return;
      for (const [vIdx, node] of renderedRows) {
        if (virtualRealIndices[vIdx] === realIdx) {
          const item = virtualItems[vIdx];
          if (!item) continue;
          const fresh = buildSongRow(item, realIdx);
          node.replaceWith(fresh);
          renderedRows.set(vIdx, fresh);
        }
      }
    }

    // ── 主页推荐 ──
    // 主页推荐缓存：只在曲库变化时重新挑选一次，避免每次渲染顺序跳动
    // 精选策略：不把全部歌搬进来 —— 按歌手轮询挑选保证多样性，再混入最近在听
    let homePicks = null;
    function getHomePicks() {
      const want = Math.min(12, Math.max(6, Math.ceil(playlistData.length * 0.3)));
      const _d = new Date();
      const todayStr = `${_d.getFullYear()}-${_d.getMonth() + 1}-${_d.getDate()}`;
      const stale = !homePicks
        || homePicks._want !== want
        || homePicks._date !== todayStr
        || homePicks.some(it => !playlistData.includes(it));
      if (!stale) return homePicks;

      const picked = new Set();
      const picks = [];
      const take = (item) => {
        if (!item || picked.has(item) || picks.length >= want) return;
        picked.add(item);
        picks.push(item);
      };

      // ① 混入最近在听（最多 3 首，跳过最近一首正在播的）
      const recentValid = recentHistory
        .filter(i => i > 0 && i < playlistData.length)
        .map(i => playlistData[i]);
      recentValid.slice(1, 4).forEach(take);

      // ② 按歌手分组后轮询抽取：先保证每个歌手出 1 首，再第 2 轮，避免同歌手霸榜
      const byArtist = new Map();
      playlistData.forEach((it) => {
        const a = (it.meta && it.meta.artist) || '未知歌手';
        if (!byArtist.has(a)) byArtist.set(a, []);
        byArtist.get(a).push(it);
      });
      const groups = shuffleArray([...byArtist.values()]).map(g => shuffleArray(g));
      for (let round = 0; round < 3 && picks.length < want; round++) {
        for (const g of groups) {
          if (picks.length >= want) break;
          take(g[round]);
        }
      }

      // ③ 兜底：随机补满
      if (picks.length < want) {
        shuffleArray([...playlistData]).forEach(take);
      }
      picks._want = want;
      picks._date = todayStr;
      homePicks = picks;
      return homePicks;
    }

    // 最近播放历史（存 playlistData 索引，播放时记录；路径持久化到 localStorage）
    let recentHistory = [];
    const RECENT_MAX = 50;
    function pushRecent(index) {
      recentHistory = recentHistory.filter(i => i !== index);
      recentHistory.unshift(index);
      if (recentHistory.length > RECENT_MAX) recentHistory.length = RECENT_MAX;
      saveRecentPaths();
    }
    /** 把最近播放的曲目唯一键存盘（用于重启后恢复"继续播放"，兼容 CUE 分轨） */
    function saveRecentPaths() {
      try {
        const keys = recentHistory
          .filter(i => i >= 0 && i < playlistData.length)
          .map(i => songKey(playlistData[i]));
        store.setItem('hermes-recent', JSON.stringify(keys));
      } catch (e) { /* 忽略 */ }
    }
    /** 曲库加载完成后，从已保存的键恢复最近播放历史（索引重映射；旧版纯路径仍兼容） */
    function restoreRecentFromPaths() {
      try {
        const keys = JSON.parse(store.getItem('hermes-recent') || '[]');
        if (!Array.isArray(keys)) return;
        const restored = [];
        for (const k of keys) {
          const idx = playlistData.findIndex(it => songKey(it) === k || it.path === k);
          if (idx >= 0) restored.push(idx);
        }
        recentHistory = restored;
      } catch (e) { recentHistory = []; }
    }

    // ── MSP 记忆：播放事件流（播放次数/聆听时长/完播率/时段统计的数据源） ──
    const PLAY_EVENTS_KEY = 'msp-play-events';
    const PLAY_EVENTS_MAX = 5000;
    let playEvents = [];
    try {
      const rawEv = JSON.parse(store.getItem(PLAY_EVENTS_KEY) || '[]');
      if (Array.isArray(rawEv)) playEvents = rawEv;
    } catch (e) { playEvents = []; }
    let currentPlayEvent = null; // { k,t,a,al,ts,dur,played,src,fmt,br,cv }
    let lastEventTickTs = 0;

    function savePlayEvents() {
      try {
        if (playEvents.length > PLAY_EVENTS_MAX) playEvents = playEvents.slice(-PLAY_EVENTS_MAX);
        store.setItem(PLAY_EVENTS_KEY, JSON.stringify(playEvents));
      } catch (e) { /* 存储失败不阻断播放 */ }
    }

    /** 开始一条播放事件（自动结算上一条） */
    function startPlayEvent({ key, title, artist, album, duration, src, fmt, br, cv }) {
      finalizePlayEvent();
      currentPlayEvent = {
        k: key || '', t: title || '未知歌曲', a: artist || '未知艺术家', al: album || '',
        ts: Date.now(), dur: Math.round(duration || 0), played: 0,
        src: src || 'local', fmt: fmt || '', br: br || 0, cv: cv || '',
      };
      lastEventTickTs = Date.now();
    }

    /** 播放心跳：累计实际播放时长（仅播放状态下累计；>5s 的间隔视为休眠不计） */
    function tickPlayEvent() {
      const now = Date.now();
      if (currentPlayEvent && isPlaying) {
        const dt = (now - lastEventTickTs) / 1000;
        if (dt > 0 && dt < 5) currentPlayEvent.played += dt;
      }
      lastEventTickTs = now;
    }

    /** 结算当前事件入库：有效播放（≥3 秒）才记录；播放时长封顶为歌曲时长 */
    function finalizePlayEvent() {
      tickPlayEvent();
      if (!currentPlayEvent) return;
      const ev = currentPlayEvent;
      currentPlayEvent = null;
      ev.played = Math.round(ev.played);
      if (ev.dur > 0) ev.played = Math.min(ev.played, ev.dur);
      if (ev.played < 3) return;
      playEvents.push(ev);
      savePlayEvents();
      refreshEchoCard(); // 新事件入库，主页热力立即跟进
    }

    /** 完播判定：播放 ≥85% 或距结尾 ≤15 秒 */
    function isCompletedEvent(ev) {
      return ev.dur > 0 && ev.played >= Math.min(ev.dur * 0.85, ev.dur - 15);
    }

    // ── MSP 记忆：统计计算 ──
    function dayStartTs(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
    /** 一周起点（周一） */
    function weekStartTs(t) { const d = new Date(dayStartTs(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
    function dayKey(t) { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    const SLOT_NAMES = ['深夜', '上午', '白天', '夜晚'];
    function slotOf(t) { const h = new Date(t).getHours(); return h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3; }

    /** 统计口径事件流：已入库事件 + 当前正在进行且 ≥3 秒的有效播放（实时热力用） */
    function statsEventStream() {
      if (currentPlayEvent && currentPlayEvent.played >= 3) {
        const e = currentPlayEvent;
        const played = e.dur > 0 ? Math.min(Math.round(e.played), e.dur) : Math.round(e.played);
        return playEvents.concat([{
          k: e.k, t: e.t, a: e.a, al: e.al, ts: e.ts, dur: e.dur,
          played, src: e.src, fmt: e.fmt, br: e.br, cv: e.cv,
        }]);
      }
      return playEvents;
    }

    /** 汇总全部统计（单次遍历事件流；可传入自定义事件流，默认仅已入库事件） */
    function computePlayStats(source) {
      const now = Date.now();
      const wkStart = weekStartTs(now);
      const dayStart = dayStartTs(now);
      const nowD = new Date(now);
      const monthStart = new Date(nowD.getFullYear(), nowD.getMonth(), 1).getTime();
      const s = {
        total: 0, completed: 0, rated: 0, early: 0,
        totalPlayedSec: 0, weekCount: 0, weekPlayedSec: 0, todayCount: 0, monthCount: 0,
        slots: [0, 0, 0, 0], byDay: new Map(), bySong: new Map(), byArtist: new Map(),
      };
      for (const ev of (source || playEvents)) {
        s.total++;
        if (ev.ts >= wkStart) { s.weekCount++; s.weekPlayedSec += ev.played; }
        if (ev.ts >= dayStart) s.todayCount++;
        if (ev.ts >= monthStart) s.monthCount++;
        s.totalPlayedSec += ev.played;
        s.slots[slotOf(ev.ts)]++;
        if (ev.dur > 0) {
          s.rated++;
          if (isCompletedEvent(ev)) s.completed++;
          else if (ev.played < ev.dur * 0.3) s.early++;
        }
        const dk = dayKey(ev.ts);
        s.byDay.set(dk, (s.byDay.get(dk) || 0) + 1);
        const g = s.bySong.get(ev.k) || { k: ev.k, t: ev.t, a: ev.a, al: ev.al, count: 0, played: 0, lastTs: 0, prevTs: 0, src: ev.src, fmt: ev.fmt, br: ev.br, cv: ev.cv, dur: ev.dur, completed: 0, nightCount: 0 };
        g.count++; g.played += ev.played;
        if (ev.ts >= g.lastTs) { g.prevTs = g.lastTs; g.lastTs = ev.ts; g.t = ev.t; g.a = ev.a; g.al = ev.al; g.cv = ev.cv || g.cv; g.dur = ev.dur || g.dur; g.src = ev.src || g.src; }
        if (isCompletedEvent(ev)) g.completed++;
        if (slotOf(ev.ts) === 0) g.nightCount++;
        s.bySong.set(ev.k, g);
        const ak = ev.a || '未知艺术家';
        const ag = s.byArtist.get(ak) || { name: ak, count: 0, played: 0 };
        ag.count++; ag.played += ev.played;
        s.byArtist.set(ak, ag);
      }
      return s;
    }

    // 收藏（存曲目唯一键：普通文件为 path，CUE 虚拟轨为 cueId；持久化到 localStorage）
    let favorites = new Set();
    try { favorites = new Set(JSON.parse(store.getItem('hermes-favorites') || '[]')); } catch (e) { favorites = new Set(); }
    function saveFavorites() {
      store.setItem('hermes-favorites', JSON.stringify([...favorites]));
    }
    function isFavorite(key) { return key ? favorites.has(key) : false; }
    function toggleFavorite(key) {
      if (!key) return;
      if (favorites.has(key)) favorites.delete(key);
      else favorites.add(key);
      saveFavorites();
      updateFavUI(key);
      // 若收藏视图可见，刷新列表
      if (favoritesView.style.display === 'flex') renderFavorites();
    }
    /** 刷新所有与 key 相关的收藏按钮状态（播放器栏 + 各视图歌曲行） */
    function updateFavUI(key) {
      // 所有歌曲行里的收藏按钮（按 data-key 匹配）
      document.querySelectorAll('.row-fav-btn[data-key]').forEach((btn) => {
        if (btn.dataset.key === key) btn.classList.toggle('active', favorites.has(key));
      });
      // 收藏视图计数
      const fc = $('favorites-count');
      if (fc) fc.textContent = `${favorites.size} 首歌曲`;
      // 当前播放歌曲的收藏按钮（底部播放栏 + MV 控制条，含流媒体）
      updateCurrentFavUI();
    }

    /** 根据当前播放歌曲（本地/流媒体）刷新底部播放栏与 MV 控制条的收藏按钮 */
    function updateCurrentFavUI() {
      const barFav = $('bar-fav-btn');
      const mvFav = $('fs-mv-bar-fav');
      let on = false, visible = false;
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        visible = true;
        on = isFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        visible = true;
        on = isOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
      if (barFav) {
        barFav.classList.toggle('active', on);
        barFav.style.display = visible ? 'flex' : 'none';
      }
      if (mvFav) {
        mvFav.classList.toggle('active', on);
        mvFav.style.display = visible ? 'flex' : 'none';
      }
    }

    /** 构建一张推荐歌曲卡片（主页推荐页复用） */
    // ── 歌曲圆环操作菜单（三点按钮 → 背景虚化 → 功能圆环依次飞出）──
    function openOrbitalMenu(item, realIdx, anchorEl, opts = {}) {
      const old = document.getElementById('orbital-overlay');
      if (old) old.remove();
      const overlay = document.createElement('div');
      overlay.id = 'orbital-overlay';
      overlay.innerHTML = '<div class="orb-backdrop"></div>';

      const rect = anchorEl.getBoundingClientRect();
      let cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      cx = Math.min(Math.max(cx, 200), window.innerWidth - 200);
      cy = Math.min(Math.max(cy, 200), window.innerHeight - 200);
      const R = 132;

      const actions = orbitalActions(item, realIdx, opts);
      const n = actions.length;
      actions.forEach((a, i) => {
        const ang = (-90 + (i * 360) / n) * Math.PI / 180;
        const dx = Math.cos(ang) * R, dy = Math.sin(ang) * R;
        const btn = document.createElement('div');
        btn.className = 'orb-item';
        btn.style.left = cx + 'px';
        btn.style.top = cy + 'px';
        btn.innerHTML = '<div class="orb-btn">' + a.icon + '</div><div class="orb-label">' + a.label + '</div>';
        overlay.appendChild(btn);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          btn.style.transitionDelay = (i * 24) + 'ms';
          btn.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(1)';
          btn.style.opacity = '1';
        }));
        btn.addEventListener('click', (e) => { e.stopPropagation(); close(); setTimeout(() => { try { a.action && a.action(); } catch (err) { console.warn(err); } }, 120); });
      });

      const dot = document.createElement('div');
      dot.className = 'orb-anchor';
      dot.style.left = cx + 'px';
      dot.style.top = cy + 'px';
      overlay.appendChild(dot);

      function close() {
        overlay.classList.add('closing');
        document.removeEventListener('keydown', onKey);
        setTimeout(() => overlay.remove(), 170);
      }
      function onKey(e) { if (e.key === 'Escape') close(); }
      document.addEventListener('keydown', onKey);
      overlay.addEventListener('click', close);
      document.body.appendChild(overlay);
    }

    function orbitalActions(item, realIdx, opts = {}) {
      const playSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
      const nextSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>';
      const heartSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
      const discSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
      const micSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>';
      const folderSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
      const infoSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';

      const acts = [];
      acts.push({ label: '播放', icon: playSvg, action: () => { if (opts.playFn) opts.playFn(); else playSong(realIdx); } });
      acts.push({ label: '下一首播放', icon: nextSvg, action: () => playNextInsert(item, realIdx) });
      acts.push({ label: '收藏', icon: heartSvg, action: () => { const k = songKey(item); toggleFavorite(k); showToast && showToast(isFavorite(k) ? '已收藏' : '已取消收藏'); } });
      acts.push({ label: '查看专辑', icon: discSvg, action: () => gotoAlbumOf(item) });
      acts.push({ label: '查看歌手', icon: micSvg, action: () => { showArtistDetail((item.meta && item.meta.artist) || '未知歌手'); } });
      if (item.path && !item.server && electronAPI.revealInFolder) {
        acts.push({ label: '在文件夹中查看', icon: folderSvg, action: () => electronAPI.revealInFolder(item.path) });
      }
      acts.push({ label: '歌曲信息', icon: infoSvg, action: () => showSongInfoDialog(item) });
      return acts;
    }

    /** 下一首播放：本地曲库内把目标移到当前曲目之后；在线队列则插入队列 */
    function playNextInsert(item, realIdx) {
      if (currentIndex >= 0 && realIdx >= 0) {
        const cur = currentIndex;
        playlistData.splice(realIdx, 1);
        const insertAt = realIdx < cur ? cur : cur + 1;
        playlistData.splice(insertAt, 0, item);
        currentIndex = cur;
        showToast && showToast('已设为下一首播放');
        renderHome();
        renderPlaylist(currentFilter);
        return;
      }
      if (onlineQueue && Array.isArray(onlineQueue.songs)) {
        onlineQueue.songs.splice(Math.min(onlineQueue.index + 1, onlineQueue.songs.length), 0, item);
        showToast && showToast('已设为下一首播放');
        return;
      }
      showToast && showToast('当前没有播放队列');
    }

    function gotoAlbumOf(item) {
      const g = groupAlbums().find((grp) => grp.items.some((x) => x.item.path === item.path));
      if (g) { views.show('album'); showAlbumDetail(g.key); }
      else showToast && showToast('未找到对应专辑');
    }

    function showSongInfoDialog(item) {
      const m = item.meta || {};
      const old = document.getElementById('orbital-overlay');
      if (old) old.remove();
      const ov = document.createElement('div');
      ov.id = 'orbital-overlay';
      ov.innerHTML = '<div class="orb-backdrop"></div><div class="song-info-card">' +
        '<h3>歌曲信息</h3>' +
        '<div class="si-row"><span>标题</span><b>' + escapeHtml(m.title || item.name || '—') + '</b></div>' +
        '<div class="si-row"><span>歌手</span><b>' + escapeHtml(m.artist || '—') + '</b></div>' +
        '<div class="si-row"><span>专辑</span><b>' + escapeHtml(m.album || '—') + '</b></div>' +
        '<div class="si-row"><span>时长</span><b>' + (m.duration ? formatDuration(m.duration) : '—') + '</b></div>' +
        '<div class="si-row"><span>来源</span><b>' + (item.server ? 'MSP 服务器' : '本地文件') + '</b></div>' +
        '<div class="si-path">' + escapeHtml(item.path || '') + '</div>' +
        '<button class="fm-btn primary" id="si-close">关闭</button></div>';
      ov.addEventListener('click', (e) => { if (e.target === ov.firstChild || e.target === ov) ov.remove(); });
      document.body.appendChild(ov);
      $('si-close').onclick = () => ov.remove();
    }

    // ── 歌手页 ──
    var artistPhotoCache = {};
    async function getArtistPhotoUrl(name) {
      name = String(name || '').trim();
      if (!name) return '';
      if (Object.prototype.hasOwnProperty.call(artistPhotoCache, name)) return artistPhotoCache[name];
      artistPhotoCache[name] = '';
      // ① 服务器刮削的歌手照片
      if (electronAPI.mspRequest) {
        try {
          const r = await electronAPI.mspRequest({ path: '/api/v1/library/artist-photo?name=' + encodeURIComponent(name), responseType: 'arraybuffer' });
          if (r.status === 200 && r.data && r.data.byteLength > 0) {
            const url = URL.createObjectURL(new Blob([r.data], { type: 'image/jpeg' }));
            artistPhotoCache[name] = url;
            return url;
          }
        } catch { /* ignore */ }
      }
      // ② 网易云直抓（friend 版回退路径）
      if (electronAPI.artistPhoto) {
        try {
          const n = await electronAPI.artistPhoto(name);
          if (n && n.status === 200) {
            if (n.data) {
              const url = 'data:' + (n.mime || 'image/jpeg') + ';base64,' + n.data;
              artistPhotoCache[name] = url;
              return url;
            }
            if (n.url) { artistPhotoCache[name] = n.url; return n.url; }
          }
        } catch { /* ignore */ }
      }
      return '';
    }
    /** 歌手名归一化：去掉括号别名后缀（"宇多田光 (宇多田ヒカル)" → "宇多田光"） */
    function artistGroupKey(name) {
      const n = String(name || '').trim();
      const stripped = n.replace(/\s*[（(][^）)]*[)）]\s*$/g, '').trim();
      // 小写化归并：BEYOND / Beyond / beyond 视为同一歌手
      return (stripped || n).toLowerCase();
    }
    function renderArtists() {
      const listEl = $('artists-list');
      $('artists-detail').style.display = 'none';
      $('artist-detail-empty').style.display = '';
      const byArtist = {};
      playlistData.forEach((item, idx) => {
        const raw = (item.meta && item.meta.artist) || '未知歌手';
        const key = artistGroupKey(raw);
        (byArtist[key] = byArtist[key] || { variants: {}, items: [], albums: new Set() });
        byArtist[key].variants[raw] = (byArtist[key].variants[raw] || 0) + 1;
        byArtist[key].items.push({ item, idx });
        const al = (item.meta && item.meta.album) || '';
        if (al) byArtist[key].albums.add(al);
      });
      const list = Object.values(byArtist);
      // 显示名：取该歌手出现次数最多的原始写法（保留用户标签的大小写风格）
      list.forEach((g) => {
        g.name = Object.entries(g.variants).sort((a, b) => b[1] - a[1])[0][0];
      });
      list.sort((x, y) => y.items.length - x.items.length);
      $('artists-count').textContent = list.length + ' 位歌手';
      listEl.innerHTML = '';
      if (!list.length) {
        listEl.innerHTML = '<div style="padding:30px 10px;color:var(--text-3);font-size:13px;">暂无歌手</div>';
        return;
      }
      list.forEach((g, i) => {
        const row = document.createElement('div');
        row.className = 'artist-row' + (i === 0 ? ' active' : '');
        row.dataset.artist = g.name;
        row.innerHTML = '<div class="artist-avatar"><img src="default_cover.png" alt="" class="default-cover"></div>' +
          '<div class="artist-row-info">' +
          '<div class="artist-row-name">' + escapeHtml(g.name) + '</div>' +
          '<div class="artist-row-meta">' + g.items.length + ' 首 · ' + g.albums.size + ' 张专辑</div></div>';
        const img = row.querySelector('.artist-avatar img');
        getArtistPhotoUrl(g.name).then((url) => {
          if (!url) url = firstCoverUrlOf(g.items.map((x) => x.item));
          if (url && img) { img.src = url; img.classList.remove('default-cover'); }
        });
        row.addEventListener('click', () => {
          listEl.querySelectorAll('.artist-row').forEach((r) => r.classList.remove('active'));
          row.classList.add('active');
          renderArtistDetail(g.name);
        });
        listEl.appendChild(row);
      });
      if (list.length) renderArtistDetail(list[0].name); // 自动选中第一位
    }
    function renderArtistDetail(name) {
      const items = playlistData.map((item, idx) => ({ item, idx }))
        .filter((x) => artistGroupKey((x.item.meta && x.item.meta.artist) || '未知歌手') === name);
      if (!items.length) {
        // 该歌手在当前曲库中已无歌曲：清空详情并显示空态，避免残留上一位歌手的内容
        $('artist-detail-empty').style.display = '';
        $('artists-detail').style.display = 'none';
        const list = $('artist-detail-list');
        if (list) list.innerHTML = '';
        return;
      }
      $('artist-detail-empty').style.display = 'none';
      $('artists-detail').style.display = 'block';
      $('artist-detail-name').textContent = name;
      const albums = new Set(items.map((x) => (x.item.meta && x.item.meta.album)).filter(Boolean));
      $('artist-detail-count').textContent = items.length + ' 首歌曲 · ' + albums.size + ' 张专辑';
      const av = $('artist-detail-avatar');
      av.innerHTML = '<img src="default_cover.png" alt="" class="default-cover">';
      getArtistPhotoUrl(name).then((url) => {
        if (!url) url = firstCoverUrlOf(items.map((x) => x.item));
        if (url) av.innerHTML = '<img src="' + url + '" alt="">';
      });
      const list = $('artist-detail-list');
      list.innerHTML = '';
      items.forEach(({ item, idx }) => list.appendChild(buildSongRow(item, idx)));
      $('artist-play-all').onclick = () => { if (items.length) playSong(items[0].idx); };
    }

    function showArtistDetail(name) {
      const key = artistGroupKey(name);
      views.show('artists');
      const row = document.querySelector('#artists-list .artist-row[data-artist="' + CSS.escape(key) + '"]');
      if (row) {
        document.querySelectorAll('#artists-list .artist-row').forEach((r) => r.classList.remove('active'));
        row.classList.add('active');
      }
      renderArtistDetail(key);
    }

    function buildRecCard(item) {
      const realIdx = playlistData.indexOf(item);
      const meta = item.meta;
      const title = meta ? meta.title : item.name;
      const artist = meta ? meta.artist : '未知歌手';
      const cover = meta && meta.coverUrl
        ? `<img src="${meta.coverUrl}" alt="">`
        : `<img src="default_cover.png" alt="" class="default-cover">`;
      const card = document.createElement('div');
      card.className = 'rec-card';
      card.dataset.path = item.path;
      card.innerHTML = `
        <div class="rec-card-cover">${cover}
          <span class="rec-card-more" title="更多操作"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></span>
          <span class="rec-card-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        </div>
        <div class="rec-card-title">${escapeHtml(title)}</div>
        <div class="rec-card-artist">${escapeHtml(artist)}</div>`;
      card.addEventListener('click', () => playSong(realIdx));
      const moreBtn = card.querySelector('.rec-card-more');
      if (moreBtn) moreBtn.addEventListener('click', (e) => { e.stopPropagation(); openOrbitalMenu(item, realIdx, moreBtn); });
      return card;
    }

    /** 构建流媒体推荐卡片；queueSongs 为整份在线列表时，点击即以其为队列播放 */
    function buildOnlineRecCard(song, queueSongs) {
      const cover = song.cover
        ? `<img src="${song.cover}" alt="">`
        : `<img src="default_cover.png" alt="" class="default-cover">`;
      const card = document.createElement('div');
      card.className = 'rec-card';
      card.innerHTML = `
        <div class="rec-card-cover">${cover}
          <span class="src-badge src-netease">网易云</span>
          <span class="rec-card-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        </div>
        <div class="rec-card-title">${escapeHtml(song.name)}</div>
        <div class="rec-card-artist">${escapeHtml(song.artist || '未知歌手')}</div>`;
      card.addEventListener('click', () => {
        if (Array.isArray(queueSongs) && queueSongs.length) {
          playOnlineFromQueue('netease', queueSongs, Math.max(0, queueSongs.indexOf(song)));
        } else {
          playNeteaseSong(song);
        }
      });
      return card;
    }

    // ── 封面/元数据增量刷新（刮取过程中不重建 DOM，避免界面闪烁） ──
    /** 取歌曲封面 URL（无封面返回 ''） */
    function coverUrlOf(it) {
      return (it && it.meta && it.meta.coverUrl) ? it.meta.coverUrl : '';
    }
    /** 列表中第一首有真实封面的歌曲的封面 URL（默认占位图 default_cover.png 视为无封面） */
    function firstCoverUrlOf(list) {
      for (const it of list) { const u = coverUrlOf(it); if (isRealCover(u)) return u; }
      return '';
    }
    /** 把封面图补进封面槽（替换品牌封面占位/占位 svg，保留其它子元素如播放钮）；已有真实封面则跳过 */
    function fillCoverSlot(slot, url) {
      if (!slot || !url) return;
      const img = document.createElement('img');
      img.src = url; img.alt = '';
      // 只匹配"直接子级"里的占位（品牌 img.default-cover / 占位 svg）。
      // querySelector 会命中深层嵌套元素（如播放按钮里的 svg），replaceChild 会抛
      // "not a child of this node" 导致元数据回调链中断
      let old = null;
      for (const child of slot.children) {
        const tag = child.tagName;
        if ((tag === 'IMG' && child.classList.contains('default-cover')) || tag === 'svg') { old = child; break; }
      }
      if (old) { slot.replaceChild(img, old); return; }
      if (!slot.querySelector(':scope > img')) slot.insertBefore(img, slot.firstChild);
    }
    /** 主页各快捷入口对应的封面来源列表 */
    function quickCoverList(id) {
      switch (id) {
        case 'quick-recommend': return getHomePicks();
        case 'quick-shuffle': { const d = getDailyPick(); return d ? [d].concat(playlistData) : playlistData; }
        case 'quick-favorites': return playlistData.filter(it => favorites.has(songKey(it)));
        case 'quick-albums': { const g = groupAlbums(); return g.length ? g[0].items.map(x => x.item) : []; }
        case 'quick-playlist': return playlistData;
        case 'quick-recent': return recentHistory.filter(i => i >= 0 && i < playlistData.length).map(i => playlistData[i]);
        default: return null;
      }
    }
    /** 刮取到新元数据时调用：只更新可见页面上的封面/标题文本，不重建 DOM */
    function refreshVisibleCovers() {
      // ① 主页 Hero（每日推荐）
      const heroCover = document.querySelector('#home-content .hero-cover');
      if (heroCover) {
        const daily = getDailyPick();
        if (daily) {
          fillCoverSlot(heroCover, coverUrlOf(daily));
          // meta 可能尚未刮取完成（为 null），判空避免整条元数据回调链中断
          if (daily.meta) {
            const ht = document.querySelector('#home-content .hero-title');
            const ha = document.querySelector('#home-content .hero-artist');
            if (ht) ht.textContent = daily.meta.title || daily.name;
            if (ha) ha.textContent = `${daily.meta.artist || '未知歌手'} · ${getGreeting().tip}`;
          }
        }
      }
      // ② 主页快捷入口缩略图
      document.querySelectorAll('#home-content .home-quick').forEach((btn) => {
        const list = quickCoverList(btn.id);
        if (list) fillCoverSlot(btn.querySelector('.hq-cover'), firstCoverUrlOf(list));
      });
      // ③ 封面卡片墙 + 推荐页网格（rec-card 带 data-path）
      document.querySelectorAll('.rec-card[data-path]').forEach((card) => {
        const it = playlistData.find(x => x.path === card.dataset.path);
        if (!it || !it.meta) return;
        fillCoverSlot(card.querySelector('.rec-card-cover'), coverUrlOf(it));
        const t = card.querySelector('.rec-card-title');
        const a = card.querySelector('.rec-card-artist');
        if (t) t.textContent = it.meta.title || it.name;
        if (a) a.textContent = it.meta.artist || '未知歌手';
      });
    }

    /** 根据当前时间返回问候语（icon 为 SVG path） */
    function getGreeting() {
      const h = new Date().getHours();
      if (h >= 5 && h < 11) {
        return {
          text: '早上好',
          tip: '新的一天开始了，来首歌清醒一下吧',
          icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
        };
      }
      if (h >= 11 && h < 14) {
        return {
          text: '中午好',
          tip: '午休时光，听首歌放松一下吧',
          icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2"/>',
        };
      }
      if (h >= 14 && h < 18) {
        return {
          text: '下午好',
          tip: '下午茶时间，让音乐陪你充充电',
          icon: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
        };
      }
      if (h >= 18 && h < 23) {
        return {
          text: '晚上好',
          tip: '夜幕降临，用音乐犒劳一下自己吧',
          icon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
        };
      }
      return {
        text: '夜深了',
        tip: '夜深人静，让轻柔的音乐伴你入眠吧',
        icon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/><circle cx="17" cy="7" r="0.5" fill="currentColor"/>',
      };
    }

    /** 基于当天日期的每日推荐（同一天固定同一首，跨天自动换下一首）。
     *  直接以完整曲库（扫描后顺序固定）按日期取模，不依赖刮取进度——
     *  否则刮取刚开始只有第一首有 meta 时会把它"锁死"为当天推荐。
     *  被选中歌曲的封面/标题由 refreshVisibleCovers 在元数据到达后增量补上。 */
    let dailyPickCache = { date: '', index: -1 };
    function getDailyPick() {
      if (playlistData.length === 0) return null;
      const today = new Date();
      const dateStr = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
      // 缓存当天索引，且确认索引仍在曲库范围内
      if (dailyPickCache.date === dateStr && dailyPickCache.index >= 0 && dailyPickCache.index < playlistData.length) {
        return playlistData[dailyPickCache.index];
      }
      const seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
      const index = seed % playlistData.length;
      dailyPickCache = { date: dateStr, index };
      return playlistData[index];
    }

    // ── 主页「本周回声」卡片 ──
    /** 近 N 周 × 7 天热力图格子（列=周，行=周一~周日，含本周） */
    function buildHeatCells(weeks) {
      const stats = computePlayStats(statsEventStream());
      const start = weekStartTs(Date.now()) - (weeks - 1) * 7 * 86400000;
      let max = 0;
      const cells = [];
      for (let w = 0; w < weeks; w++) {
        for (let d = 0; d < 7; d++) {
          const ts = start + (w * 7 + d) * 86400000;
          const c = ts > Date.now() ? -1 : (stats.byDay.get(dayKey(ts)) || 0); // -1 未来
          if (c > max) max = c;
          cells.push(c);
        }
      }
      return { cells, max, stats };
    }
    function heatLevel(c, max) {
      if (c <= 0) return 0;
      if (max <= 1) return 4;
      const r = c / max;
      return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
    }
    function fmtListenSec(sec) {
      if (sec < 3600) return { v: Math.round(sec / 60), u: '分钟' };
      return { v: (sec / 3600).toFixed(1), u: '小时' };
    }
    function fmtShortTs(ts) {
      const d = new Date(ts);
      const now = new Date();
      const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      if (dayStartTs(ts) === dayStartTs(now.getTime())) return hm;
      return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
    }

    function buildEchoCardHTML() {
      const { cells, max, stats } = buildHeatCells(6);
      const monthLabels = [];
      const start = weekStartTs(Date.now()) - 5 * 7 * 86400000;
      for (let w = 0; w < 6; w++) monthLabels.push((new Date(start + w * 7 * 86400000).getMonth() + 1) + '月');
      const dur = fmtListenSec(stats.weekPlayedSec);
      const cellsHtml = cells.map(c => c < 0 ? '<i style="visibility:hidden"></i>' : `<i class="${c > 0 ? 'lv' + heatLevel(c, max) : ''}"></i>`).join('');
      return `
        <section class="echo-card" id="echo-card-sec">
          <div class="echo-card-head">
            <div class="echo-card-title"><span class="echo-dot"></span>本周回声</div>
            <button class="echo-history-btn" id="echo-history-btn" type="button">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              历史
            </button>
          </div>
          ${stats.total === 0 ? '<div class="echo-empty">开始播放，生成你的回声</div>' : `
          <div class="echo-card-body">
            <div class="echo-stats">
              <div class="echo-stat"><span class="es-label">本周播放</span><span class="es-value">${stats.weekCount}</span><span class="es-unit">次</span></div>
              <div class="echo-stat"><span class="es-label">聆听时长</span><span class="es-value">${dur.v}</span><span class="es-unit">${dur.u}</span></div>
            </div>
            <div class="echo-week">
              <div class="echo-week-labels">${monthLabels.map(m => `<span>${m}</span>`).join('')}</div>
              <div class="echo-heat">${cellsHtml}</div>
              <div class="echo-week-foot">
                <span>6 周活跃</span>
                <span class="echo-legend">少<i style="background:var(--accent-soft)"></i><i style="background:rgba(var(--accent-rgb),0.3)"></i><i style="background:rgba(var(--accent-rgb),0.55)"></i><i style="background:rgba(var(--accent-rgb),0.8)"></i><i style="background:var(--accent)"></i>多</span>
              </div>
            </div>
          </div>`}
        </section>`;
    }

    // ── 「本周回声」卡片实时刷新：只在主页可见时原地替换，不重跑整个 renderHome ──
    let echoCardSig = '';
    function refreshEchoCard() {
      const hv = $('home-view');
      if (!hv || hv.style.display === 'none') return;
      const old = $('echo-card-sec');
      if (!old) return;
      // 签名：格子计数（整数）+ 本周次数 + 聆听时长（5 秒粒度），无变化不动 DOM
      const { cells, max, stats } = buildHeatCells(6);
      const sig = [
        stats.total, stats.weekCount, stats.todayCount,
        Math.round(stats.weekPlayedSec / 5),
        cells.join(','), max,
      ].join('|');
      if (sig === echoCardSig) return;
      echoCardSig = sig;
      const tmp = document.createElement('div');
      tmp.innerHTML = buildEchoCardHTML().trim();
      const neu = tmp.firstElementChild;
      old.replaceWith(neu);
      // 替换后重新绑定历史按钮
      const btn = $('echo-history-btn');
      if (btn) btn.addEventListener('click', showHistoryView);
    }
    // 播放中每 2 秒检查一次（当前曲目满 3 秒即点亮今日格）
    setInterval(refreshEchoCard, 2000);

    // ── MSP 记忆 · 历史视图 ──
    const historyView = $('history-view');
    let historyFilter = { q: '', src: 'all', time: 'all', completedOnly: false };

    /** 事件 → 封面（本地曲目实时查库，在线曲目用事件内快照） */
    function eventCover(g) {
      const idx = playlistData.findIndex(it => songKey(it) === g.k);
      if (idx >= 0 && playlistData[idx].meta && playlistData[idx].meta.coverUrl) return playlistData[idx].meta.coverUrl;
      return g.cv || '';
    }
    /** 按筛选条件过滤后按歌曲聚合的列表 */
    function filteredSongGroups() {
      const stats = computePlayStats();
      const now = Date.now();
      const bounds = { today: dayStartTs(now), week: weekStartTs(now), month: new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime() };
      const q = historyFilter.q.trim().toLowerCase();
      const map = new Map();
      for (const ev of playEvents) {
        if (historyFilter.time !== 'all' && ev.ts < bounds[historyFilter.time]) continue;
        if (historyFilter.src === 'local' && ev.src !== 'local') continue;
        if (historyFilter.src === 'stream' && ev.src === 'local') continue;
        if (historyFilter.completedOnly && !isCompletedEvent(ev)) continue;
        if (q && !(ev.t + ' ' + ev.a + ' ' + (ev.al || '')).toLowerCase().includes(q)) continue;
        const g0 = stats.bySong.get(ev.k) || { k: ev.k, t: ev.t, a: ev.a, al: ev.al, src: ev.src, cv: ev.cv };
        let g = map.get(ev.k);
        if (!g) { g = { ...g0, count: 0, played: 0, lastTs: 0, dur: ev.dur || g0.dur || 0 }; map.set(ev.k, g); }
        g.count++; g.played += ev.played; g.lastTs = Math.max(g.lastTs, ev.ts);
      }
      const list = [...map.values()];
      list.sort((a, b) => b.count - a.count || b.lastTs - a.lastTs);
      return { list, stats };
    }

    const MUSIC_NOTE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

    function renderHistoryView() {
      const { list, stats } = filteredSongGroups();
      $('history-count').textContent = playEvents.length ? `共 ${playEvents.length} 次播放` : '';
      // 最近播放（最近 5 条事件，倒序）
      const recentRow = $('history-recent-row');
      const latest = playEvents.slice(-5).reverse();
      recentRow.innerHTML = latest.length ? latest.map(ev => {
        const g = stats.bySong.get(ev.k) || ev;
        const cov = eventCover(g);
        return `<div class="history-recent-card" data-key="${escapeHtml(ev.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="hrc-ph">${MUSIC_NOTE_SVG.replace('16', '22').replace('16', '22')}</div>`}
          <div class="hrc-t">${escapeHtml(ev.t)}</div>
          <div class="hrc-a">${escapeHtml(ev.a)}</div>
          <div class="hrc-ts">${fmtShortTs(ev.ts)}</div>
        </div>`;
      }).join('') : '<div class="echo-empty" style="padding:14px 0">暂无播放记录</div>';
      recentRow.querySelectorAll('.history-recent-card').forEach(el => el.addEventListener('click', () => playByKey(el.dataset.key)));
      // 播放历史列表（按播放次数排序）
      const listEl = $('history-list');
      listEl.innerHTML = list.length ? list.map(g => {
        const cov = eventCover(g);
        const durTip = g.dur > 0 ? `${formatTime(g.played)} / ${formatTime(g.dur)}` : formatTime(g.played);
        return `<div class="history-row" data-key="${escapeHtml(g.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="hr-ph">${MUSIC_NOTE_SVG}</div>`}
          <div style="min-width:0"><div class="hr-t">${escapeHtml(g.t)}</div><div class="hr-a">${escapeHtml(g.a)}${g.al ? ' · ' + escapeHtml(g.al) : ''}</div></div>
          <span class="hr-ts">${fmtShortTs(g.lastTs)}</span>
          <span class="hr-dur">${durTip}</span>
          <span class="hr-count">播放${g.count}次</span>
        </div>`;
      }).join('') : '<div class="echo-empty" style="padding:30px 0">没有符合筛选条件的播放记录</div>';
      listEl.querySelectorAll('.history-row').forEach(el => el.addEventListener('click', () => playByKey(el.dataset.key)));
      renderMemoryPanel(stats);
    }

    /** 按曲目键播放（本地找曲库索引；在线曲目提示去搜索） */
    function playByKey(key) {
      const idx = playlistData.findIndex(it => songKey(it) === key);
      if (idx >= 0) { playSong(idx); return; }
      alert('该曲目不在本地曲库，请从搜索播放');
    }

    /** MSP 记忆侧栏 */
    function renderMemoryPanel(stats) {
      const el = $('memory-panel');
      if (stats.total === 0) {
        el.innerHTML = `<div class="memory-head"><span class="memory-title">MSP 记忆</span></div><div class="echo-empty" style="padding:16px 0">暂无数据</div>`;
        return;
      }
      const compRate = stats.rated ? Math.round(stats.completed / stats.rated * 100) : 0;
      const earlyRate = stats.rated ? Math.round(stats.early / stats.rated * 100) : 0;
      const slotMax = Math.max(...stats.slots, 1);
      const topSlot = SLOT_NAMES[stats.slots.indexOf(Math.max(...stats.slots))];
      const songs = [...stats.bySong.values()];
      const now = Date.now();
      // 深夜常听：深夜时段播放次数最多
      const night = songs.filter(g => g.nightCount > 0).sort((a, b) => b.nightCount - a.nightCount)[0];
      // 最近回溯：最近 7 天内播放，但距上一次播放超过 30 天
      const retro = songs.filter(g => g.prevTs > 0 && now - g.lastTs < 7 * 86400000 && g.lastTs - g.prevTs > 30 * 86400000).sort((a, b) => b.lastTs - a.lastTs)[0];
      // 被遗忘的神曲：播放 ≥3 次但 30 天没听
      const forgotten = songs.filter(g => g.count >= 3 && now - g.lastTs > 30 * 86400000).sort((a, b) => b.count - a.count)[0];
      const itemHtml = (label, g, sub) => {
        if (!g) return '';
        const cov = eventCover(g);
        return `<div class="memory-item" data-key="${escapeHtml(g.k)}">
          ${cov ? `<img src="${escapeHtml(cov)}" loading="lazy">` : `<div class="mi-ph">${MUSIC_NOTE_SVG}</div>`}
          <div style="min-width:0"><div class="mi-label">${label}</div><div class="mi-t">${escapeHtml(g.t)}</div><div class="mi-sub">${escapeHtml(sub)}</div></div>
        </div>`;
      };
      el.innerHTML = `
        <div class="memory-head"><span class="memory-title">MSP 记忆</span><span class="memory-updated">更新于 ${fmtShortTs(now)}</span></div>
        <div class="memory-grid">
          <div class="memory-cell"><span class="mc-label">已分析事件</span><div class="mc-value">${stats.total}</div></div>
          <div class="memory-cell"><span class="mc-label">完播率</span><div class="mc-value">${compRate}%</div></div>
          <div class="memory-cell"><span class="mc-label">早退率</span><div class="mc-value">${earlyRate}%</div></div>
          <div class="memory-cell"><span class="mc-label">高频时段</span><div class="mc-value">${topSlot}</div></div>
        </div>
        <div class="memory-slots">
          ${SLOT_NAMES.map((n, i) => `<div class="memory-slot"><span>${n}</span><div class="bar"><i style="width:${Math.round(stats.slots[i] / slotMax * 100)}%"></i></div><span>${stats.slots[i]}</span></div>`).join('')}
        </div>
        ${itemHtml('深夜常听', night, night ? `深夜播放 ${night.nightCount} 次` : '')}
        ${itemHtml('最近回溯', retro, retro ? `上次 ${fmtShortTs(retro.prevTs)} 播放` : '')}
        ${itemHtml('被遗忘的神曲', forgotten, forgotten ? `共播放 ${forgotten.count} 次` : '')}
      `;
      el.querySelectorAll('.memory-item').forEach(it => it.addEventListener('click', () => playByKey(it.dataset.key)));
    }

    // ── 统计仪表盘 ──
    function renderStatsView() {
      const stats = computePlayStats(statsEventStream());
      const pane = $('history-stats-pane');
      if (stats.total === 0) {
        pane.innerHTML = '<div class="echo-empty" style="padding:60px 0">暂无统计数据，开始播放后自动生成</div>';
        return;
      }
      const compRate = stats.rated ? Math.round(stats.completed / stats.rated * 100) : 0;
      const dur = fmtListenSec(stats.totalPlayedSec);
      const songs = [...stats.bySong.values()];
      const artists = [...stats.byArtist.values()];
      const topSong = songs.sort((a, b) => b.count - a.count)[0];
      const topArtist = artists.sort((a, b) => b.count - a.count)[0];
      // 音质分布（本地按码率分桶，在线归入流媒体）
      const brBuckets = [['Hi-Res', 921], ['无损', 700], ['高品质', 256], ['标准', 0]];
      const brCount = { 'Hi-Res': 0, '无损': 0, '高品质': 0, '标准': 0, '流媒体': 0 };
      for (const ev of playEvents) {
        if (ev.src !== 'local') { brCount['流媒体']++; continue; }
        const b = brBuckets.find(x => (ev.br || 0) >= x[1]);
        brCount[b ? b[0] : '标准']++;
      }
      const brMax = Math.max(...Object.values(brCount), 1);
      // 格式分布
      const fmtCount = {};
      for (const ev of playEvents) { const f = ev.fmt || '未知'; fmtCount[f] = (fmtCount[f] || 0) + 1; }
      const fmtEntries = Object.entries(fmtCount).sort((a, b) => b[1] - a[1]).slice(0, 5);
      const fmtMax = Math.max(...fmtEntries.map(x => x[1]), 1);
      // 年度热力图（53 周）
      const { cells, max } = buildHeatCells(53);
      const ywWeeks = [];
      for (let w = 0; w < 53; w++) {
        ywWeeks.push(`<div class="yw-week">${cells.slice(w * 7, w * 7 + 7).map(c => c < 0 ? '<i style="visibility:hidden"></i>' : `<i class="${c > 0 ? 'lv' + heatLevel(c, max) : ''}"></i>`).join('')}</div>`);
      }
      const ywStart = weekStartTs(Date.now()) - 52 * 7 * 86400000;
      const ywMonths = [];
      let lastM = -1;
      for (let w = 0; w < 53; w++) { const m = new Date(ywStart + w * 7 * 86400000).getMonth(); if (m !== lastM) { ywMonths.push((m + 1) + '月'); lastM = m; } }
      // 右侧统计
      const dayEntries = [...stats.byDay.entries()];
      const hottest = [...dayEntries].sort((a, b) => b[1] - a[1])[0];
      const activeDays = dayEntries.length;
      const avg = activeDays ? (stats.total / activeDays).toFixed(1) : 0;
      // 最长连续播放天数
      let longest = 0, cur = 0, prev = 0;
      for (const [dk] of dayEntries.sort((a, b) => a[0] < b[0] ? -1 : 1)) {
        const t = new Date(dk).getTime();
        cur = (prev && Math.round((t - prev) / 86400000) === 1) ? cur + 1 : 1;
        if (cur > longest) longest = cur;
        prev = t;
      }
      pane.innerHTML = `
        <div class="stats-total-row">
          <div class="stats-total"><div class="st-value">${stats.total}</div><div class="st-label">总播放次数</div></div>
          <div class="stats-total"><div class="st-value">${stats.completed}</div><div class="st-label">完播次数</div></div>
          <div class="stats-total"><div class="st-value">${dur.v}</div><div class="st-label">总聆听时长（${dur.u}）</div></div>
          <div class="stats-total"><div class="st-value">${compRate}%</div><div class="st-label">完播率（${stats.completed}/${stats.rated}）</div></div>
        </div>
        <div class="stats-quad">
          <div class="sq"><div class="sq-label">最常听曲目</div>${topSong ? `<div class="sq-main">${escapeHtml(topSong.t)}</div><div class="sq-sub">${escapeHtml(topSong.a)} · 播放 ${topSong.count} 次</div>` : '<div class="sq-empty">暂无曲目统计</div>'}</div>
          <div class="sq"><div class="sq-label">最常听艺人</div>${topArtist ? `<div class="sq-main">${escapeHtml(topArtist.name)}</div><div class="sq-sub">播放 ${topArtist.count} 次</div>` : '<div class="sq-empty">暂无艺人统计</div>'}</div>
          <div class="sq"><div class="sq-label">音质使用</div>${Object.entries(brCount).filter(x => x[1] > 0).map(x => `<div class="sq-bar"><span style="width:44px">${x[0]}</span><div class="bar"><i style="width:${Math.round(x[1] / brMax * 100)}%"></i></div><span>${x[1]}</span></div>`).join('') || '<div class="sq-empty">暂无数据</div>'}</div>
          <div class="sq"><div class="sq-label">格式分布</div>${fmtEntries.map(x => `<div class="sq-bar"><span style="width:44px">${escapeHtml(x[0])}</span><div class="bar"><i style="width:${Math.round(x[1] / fmtMax * 100)}%"></i></div><span>${x[1]}</span></div>`).join('') || '<div class="sq-empty">暂无数据</div>'}</div>
        </div>
        <div class="yearwall-wrap">
          <div class="yearwall-head"><span class="yearwall-title">近一年播放墙</span><span class="yearwall-sub">累计播放 ${stats.total} 次</span></div>
          <div class="yearwall">${ywWeeks.join('')}</div>
          <div class="yearwall-months">${ywMonths.map(m => `<span>${m}</span>`).join('')}</div>
          <div class="yearwall-side">
            <div class="yws"><div class="yws-label">最热一天</div><div class="yws-value">${hottest ? hottest[0].slice(5).replace('-', '月') + '日' : '—'}</div><div class="yws-label">${hottest ? hottest[1] + ' 次播放' : ''}</div></div>
            <div class="yws"><div class="yws-label">最长连续</div><div class="yws-value">${longest} 天</div></div>
            <div class="yws"><div class="yws-label">活跃天数</div><div class="yws-value">${activeDays} 天</div></div>
            <div class="yws"><div class="yws-label">活跃日均</div><div class="yws-value">${avg} 次</div></div>
          </div>
        </div>`;
    }

    function showHistoryView() {
      finalizePlayEvent(); // 结算当前播放，保证数据最新
      allViews.forEach(v => v.style.display = 'none');
      historyView.style.display = 'flex';
      setActiveNav(null);
      // 默认回到历史列表 tab
      $('history-tab-list').classList.add('active');
      $('history-tab-stats').classList.remove('active');
      $('history-list-pane').style.display = '';
      $('history-stats-pane').style.display = 'none';
      renderHistoryView();
      // 进入视图：指示器直接落到「播放历史」段，不做滑动
      requestAnimationFrame(() => positionEchoTabIndicator(false));
    }

    var serverTracks = [];   // 服务器曲库缓存（登录后由 refreshMspAccountData 填充）
    var mspServerBase = '';  // 归一化服务器 origin（http://host:port）
    var serverCoverCache = {};  // trackKey → blob objectURL（null = 加载中/无封面）
    /** 服务器封面：接口带鉴权，用 blob objectURL 缓存展示 */
    async function getServerCoverUrl(trackKey) {
      if (Object.prototype.hasOwnProperty.call(serverCoverCache, trackKey)) return serverCoverCache[trackKey];
      serverCoverCache[trackKey] = null;
      try {
        const r = await electronAPI.mspRequest({ path: '/api/v1/library/cover/' + trackKey, responseType: 'arraybuffer' });
        if (r.status === 200 && r.data && r.data.byteLength > 0) {
          const url = URL.createObjectURL(new Blob([r.data], { type: 'image/jpeg' }));
          serverCoverCache[trackKey] = url;
          return url;
        }
      } catch { /* ignore */ }
      return null;
    }
    /** 把服务器曲目并入统一曲库 playlistData（path = 'server:<trackKey>' 唯一键） */
    function syncServerTracksIntoLibrary() {
      const keys = new Set(serverTracks.map((t) => 'server:' + t.id));
      for (let i = playlistData.length - 1; i >= 0; i--) {
        const it = playlistData[i];
        if (it.server && !keys.has(it.path)) playlistData.splice(i, 1);
      }
      const existing = new Set(playlistData.map((i) => i.path));
      serverTracks.forEach((t) => {
        const p = 'server:' + t.id;
        if (existing.has(p)) return;
        playlistData.push({
          path: p, name: t.title || '未知曲目', ext: t.ext || '.flac',
          server: true, serverId: t.id, _loading: false,
          meta: { title: t.title || '未知曲目', artist: t.artist || '', album: t.album || '', duration: t.duration || 0, coverUrl: '' },
        });
      });
    }
    /** 预取服务器封面并写入 meta.coverUrl（blob objectURL） */
    async function preloadServerCovers() {
      await Promise.all(serverTracks.map(async (t) => {
        const u = await getServerCoverUrl(t.id);
        const it = playlistData.find((x) => x.server && x.serverId === t.id);
        if (it && u) it.meta.coverUrl = u;
      }));
    }
    function renderHome() {
      const homeContent = $('home-content');
      if (playlistData.length === 0) {
        homePicks = null;
        homeContent.innerHTML = `
          <div class="home-empty">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
            </svg>
            <p>选择音乐文件夹，发现你的音乐</p>
          </div>`;
        return;
      }
      const picks = getHomePicks();
      const albumCount = groupAlbums().length;
      const recentValid = recentHistory.filter(i => i >= 0 && i < playlistData.length);
      const favCount = favorites.size;
      const greeting = getGreeting();
      const daily = getDailyPick();
      const dailyIdx = daily ? playlistData.indexOf(daily) : -1;
      // 继续播放：上次最后听的歌
      const resumeIdx = recentValid.length > 0 ? recentValid[0] : -1;
      const resumeItem = resumeIdx >= 0 ? playlistData[resumeIdx] : null;

      // 封面/图标工具
      const noteSvg = '<img src="default_cover.png" alt="" class="default-cover">';
      const coverImgOf = (it) => { const u = coverUrlOf(it); return u ? `<img src="${u}" alt="">` : null; };
      const firstCoverOf = (list) => { const u = firstCoverUrlOf(list); return u ? `<img src="${u}" alt="">` : null; };
      const ICONS = {
        note: noteSvg,
        shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
        heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
        disc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>',
        list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1.5"/><circle cx="3.5" cy="12" r="1.5"/><circle cx="3.5" cy="18" r="1.5"/></svg>',
        clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
      };

      // ── Hero 横幅：每日推荐 / 欢迎回来 ──
      let heroHTML;
      if (daily) {
        const dailyTitle = (daily.meta && daily.meta.title) || daily.name;
        const dailyArtist = (daily.meta && daily.meta.artist) || '未知歌手';
        heroHTML = `
        <section class="home-hero">
          <div class="hero-deco hero-deco-1"></div>
          <div class="hero-deco hero-deco-2"></div>
          <div class="hero-info">
            <div class="hero-eyebrow"><span class="hero-dot"></span>${greeting.text} · 每日推荐</div>
            <h2 class="hero-title">${escapeHtml(dailyTitle)}</h2>
            <div class="hero-artist">${escapeHtml(dailyArtist)} · ${escapeHtml(greeting.tip)}</div>
            <div class="hero-actions">
              <button class="hero-play-btn" id="hero-play-daily" type="button">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>播放今日推荐
              </button>
              ${resumeItem && resumeIdx !== dailyIdx ? `
              <button class="hero-ghost-btn" id="hero-resume" type="button">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>继续播放 · ${escapeHtml(resumeItem.meta && resumeItem.meta.title ? resumeItem.meta.title : resumeItem.name)}</span>
              </button>` : ''}
            </div>
          </div>
          <div class="hero-cover">${coverImgOf(daily) || noteSvg}</div>
        </section>`;
      } else {
        heroHTML = `
        <section class="home-hero">
          <div class="hero-deco hero-deco-1"></div>
          <div class="hero-deco hero-deco-2"></div>
          <div class="hero-info">
            <div class="hero-eyebrow"><span class="hero-dot"></span>${greeting.text}</div>
            <h2 class="hero-title">欢迎回来</h2>
            <div class="hero-artist">曲库共 ${playlistData.length} 首歌曲 · ${escapeHtml(greeting.tip)}</div>
            <div class="hero-actions">
              <button class="hero-play-btn" id="hero-shuffle" type="button">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>随机播放全部
              </button>
            </div>
          </div>
          <div class="hero-cover">${noteSvg}</div>
        </section>`;
      }

      // ── 快捷入口（封面缩略图取自曲库真实歌曲，无封面时显示渐变图标） ──
      const favItems = playlistData.filter(it => favorites.has(songKey(it)));
      const albumGroups = groupAlbums();
      const albumFirstItems = albumGroups.length ? albumGroups[0].items.map(x => x.item) : [];
      const quickDefs = [
        { id: 'quick-recommend', name: '为你推荐', sub: `${picks.length} 首精选好歌`, cover: firstCoverOf(picks), icon: ICONS.note },
        { id: 'quick-shuffle', name: '随机播放', sub: `${playlistData.length} 首歌曲随心听`, cover: firstCoverOf([daily]) || firstCoverOf(playlistData), icon: ICONS.shuffle },
        { id: 'quick-favorites', name: '我的收藏', sub: favCount ? `${favCount} 首心爱歌曲` : '收藏喜欢的音乐', cover: firstCoverOf(favItems), icon: ICONS.heart },
        { id: 'quick-albums', name: '专辑', sub: `${albumCount} 张专辑`, cover: firstCoverOf(albumFirstItems), icon: ICONS.disc },
        { id: 'quick-playlist', name: '播放列表', sub: `${playlistData.length} 首歌曲`, cover: firstCoverOf(playlistData), icon: ICONS.list },
        { id: 'quick-recent', name: '最近播放', sub: recentValid.length ? `${recentValid.length} 首播放记录` : '还没有播放记录', cover: firstCoverOf(recentValid.map(i => playlistData[i])), icon: ICONS.clock },
      ];
      const quickHTML = `
        <div class="home-quick-grid">
          ${quickDefs.map((d, i) => `
          <button class="home-quick" id="${d.id}" style="animation-delay:${i * 40}ms" type="button">
            <span class="hq-cover">${d.cover || d.icon}</span>
            <span class="hq-meta"><span class="hq-name">${d.name}</span><span class="hq-sub">${d.sub}</span></span>
          </button>`).join('')}
        </div>`;

      // ── 横向封面卡片墙：最近播放 + 为你推荐（流媒体推荐开启时，在线歌曲穿插进为你推荐） ──
      const streamRecOn = store.getItem(STREAM_REC_KEY) === '1';
      const railHTML = `
        ${recentValid.length ? `
        <section class="home-rail-section">
          <div class="rail-head">
            <h3>最近播放</h3>
            <button class="rail-more" id="rail-more-recent" type="button">查看全部</button>
          </div>
          <div class="home-rail" id="rail-recent"></div>
        </section>` : ''}
        <section class="home-rail-section">
          <div class="rail-head">
            <h3>为你推荐</h3>
            <button class="rail-more" id="rail-more-recommend" type="button">查看全部</button>
          </div>
          <div class="home-rail" id="rail-pick"></div>
        </section>`;

      homeContent.innerHTML = heroHTML + quickHTML + buildEchoCardHTML() + railHTML;

      // 快捷入口事件：按住鼠标才跟随指针倾斜，松开后旋转放大并打开新页面
      const bindTile = (id, action) => {
        const tile = $(id);
        if (!tile) return;
        const MAX_TILT = 12; // 最大倾斜角度：接近 MIUI 通知中心控件的 3D 倾斜幅度
        const setTilt = (e) => {
          const r = tile.getBoundingClientRect();
          const cx = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
          const cy = Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)));
          const px = cx - 0.5;
          const py = cy - 0.5;
          tile.style.setProperty('--tile-rx', (-py * 2 * MAX_TILT).toFixed(2) + 'deg');
          tile.style.setProperty('--tile-ry', (px * 2 * MAX_TILT).toFixed(2) + 'deg');
        };
        const resetTilt = () => {
          tile.style.setProperty('--tile-rx', '0deg');
          tile.style.setProperty('--tile-ry', '0deg');
        };
        const launch = () => {
          if (tile.dataset.launching) return;
          tile.dataset.launching = '1';
          tile.classList.add('tile-launching');
          // 等旋转放大淡出的启动帧播放完再切页（330ms 处切换）
          setTimeout(() => {
            tile.classList.remove('tile-launching');
            delete tile.dataset.launching;
            resetTilt();
            action();
          }, 330);
        };
        let pressed = false;
        let suppressClick = false;
        const insideAt = (e) => {
          const r = tile.getBoundingClientRect();
          return e.clientX >= r.left && e.clientX <= r.right
            && e.clientY >= r.top && e.clientY <= r.bottom;
        };
        tile.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          pressed = true;
          // 捕获指针：按住后移出控件仍能保留倾斜，并能在松开时判断是否在控件内
          try { tile.setPointerCapture(e.pointerId); } catch (err) {}
          setTilt(e);
        });
        tile.addEventListener('pointermove', (e) => {
          if (!pressed || tile.dataset.launching) return;
          setTilt(e);
        });
        tile.addEventListener('pointercancel', () => {
          pressed = false;
          resetTilt();
        });
        // 松开：在控件内才启动；移出后松开只取消启动，倾斜保留到此时才回正
        tile.addEventListener('pointerup', (e) => {
          if (e.button !== 0 || !pressed) return;
          pressed = false;
          try { tile.releasePointerCapture(e.pointerId); } catch (err) {}
          suppressClick = true;
          setTimeout(() => { suppressClick = false; }, 0);
          if (insideAt(e)) launch();
          else resetTilt();
        });
        // 键盘触发的 click 没有 pointer 事件，仍可启动
        tile.addEventListener('click', () => {
          if (suppressClick) return;
          launch();
        });
      };
      bindTile('quick-recommend', showRecommendView);
      bindTile('quick-favorites', showFavoritesView);
      bindTile('quick-albums', showAlbumView);
      bindTile('quick-playlist', showPlaylistView);
      bindTile('quick-recent', showRecentView);
      $('quick-shuffle').addEventListener('click', shufflePlayAll);
      // 「本周回声」卡片事件
      const echoHistoryBtn = $('echo-history-btn');
      if (echoHistoryBtn) echoHistoryBtn.addEventListener('click', showHistoryView);
      // Hero 按钮事件
      const heroDailyBtn = $('hero-play-daily');
      if (heroDailyBtn && dailyIdx >= 0) heroDailyBtn.addEventListener('click', () => playSong(dailyIdx));
      const heroResumeBtn = $('hero-resume');
      if (heroResumeBtn && resumeIdx >= 0) heroResumeBtn.addEventListener('click', () => playSong(resumeIdx));
      const heroShuffleBtn = $('hero-shuffle');
      if (heroShuffleBtn) heroShuffleBtn.addEventListener('click', shufflePlayAll);
      // 卡片墙「查看全部」
      const railMoreRecent = $('rail-more-recent');
      if (railMoreRecent) railMoreRecent.addEventListener('click', showRecentView);
      $('rail-more-recommend').addEventListener('click', showRecommendView);
      // 填充卡片墙（用 DOM 构建以保留点击事件）
      const railRecent = $('rail-recent');
      if (railRecent) recentValid.slice(0, 10).forEach(idx => railRecent.appendChild(buildRecCard(playlistData[idx])));
      const railPick = $('rail-pick');
      picks.slice(0, 10).forEach(it => railPick.appendChild(buildRecCard(it)));
      // 流媒体推荐：异步加载，不阻塞主页渲染；到位后穿插进「为你推荐」
      if (streamRecOn) mergeStreamIntoRail();
    }

    /**
     * 拉取网易云每日推荐，与本地精选均匀交错后重填主页「为你推荐」卡片墙。
     * 交错结果形如：本地·在线·本地·在线……，在线卡片带「网易云」角标。
     */
    async function mergeStreamIntoRail() {
      const rail = $('rail-pick');
      if (!rail) return;
      try {
        const res = await electronAPI.neteaseRecommend();
        // 等待期间用户可能已离开主页
        if (!$('rail-pick')) return;
        const online = (res && res.songs && !res.needLogin) ? res.songs : [];
        if (!online.length) return; // 失败则保留纯本地卡片墙
        const local = getHomePicks().slice(0, 10);
        const merged = interleaveLists(local, online.slice(0, 10));
        rail.innerHTML = '';
        merged.forEach((entry) => {
          rail.appendChild(entry.online ? buildOnlineRecCard(entry.data, online) : buildRecCard(entry.data));
        });
        // 模块封面：从合并后的全部歌曲里选（优先有封面者），原地更新「为你推荐」入口缩略图
        const coverUrl = firstCoverUrlOfMerged(merged);
        if (coverUrl) setQuickCover('quick-recommend', coverUrl);
        // 同步更新快捷入口上的推荐计数
        const sub = document.querySelector('#quick-recommend .hq-sub');
        if (sub) sub.textContent = `${local.length + merged.filter(e => e.online).length} 首精选好歌`;
        // 每日推荐也有机会随机到网络流媒体歌曲（50% 概率替换当前本地 daily）
        if (online.length && Math.random() < 0.5) {
          const pick = online[Math.floor(Math.random() * online.length)];
          updateHeroDaily(pick, online);
        }
      } catch (e) { /* 保留本地卡片墙 */ }
    }

    /** 把在线项均匀穿插进本地列表，返回 [{online:false,data}, {online:true,data}, ...] */
    function interleaveLists(local, online) {
      const result = local.map((data) => ({ online: false, data }));
      online.forEach((data, i) => {
        // 按比例计算插入基准位，再加回此前已插入的条数
        const base = Math.round((i + 1) * (local.length + 1) / (online.length + 1)) - 1;
        result.splice(Math.min(result.length, base + i), 0, { online: true, data });
      });
      return result;
    }

    /** 判断封面 URL 是否为真实封面（排除默认占位图 default_cover.png） */
    function isRealCover(url) {
      if (!url) return false;
      return !/default_cover\.png(\?.*)?$/i.test(String(url).split('#')[0]);
    }

    /**
     * 在线歌曲入选今日推荐时，原地更新 hero 横幅（标题/歌手/封面/来源标签），
     * 并把「播放今日推荐」改为以整份网易云每日推荐为队列开始播放（切歌在流媒体之间进行）。
     */
    function updateHeroDaily(onlineSong, onlineSongs) {
      const titleEl = document.querySelector('.hero-title');
      const artistEl = document.querySelector('.hero-artist');
      const coverEl = document.querySelector('.hero-cover');
      const eyebrowEl = document.querySelector('.hero-eyebrow');
      const btn = $('hero-play-daily');
      if (!titleEl || !btn) return;
      titleEl.textContent = onlineSong.name;
      // 保留末尾问候语
      if (artistEl) {
        const tail = artistEl.textContent.match(/·\s*(.+)$/) ? artistEl.textContent.replace(/^[^·]+/, '') : '';
        artistEl.textContent = (onlineSong.artist || '未知歌手') + tail;
      }
      if (coverEl && isRealCover(onlineSong.cover)) {
        coverEl.innerHTML = `<img src="${onlineSong.cover}" alt="">`;
      }
      if (eyebrowEl) {
        eyebrowEl.innerHTML = `<span class="hero-dot"></span>${eyebrowEl.textContent.replace(/·\s*每日推荐\s*$/, '')} · 每日推荐 · 来自网易云`;
      }
      const fresh = btn.cloneNode(true);
      btn.replaceWith(fresh);
      const list = Array.isArray(onlineSongs) && onlineSongs.length ? onlineSongs : [onlineSong];
      fresh.addEventListener('click', () => {
        const idx = Math.max(0, list.indexOf(onlineSong));
        playOnlineFromQueue('netease', list, idx);
      });
    }

    /** 从交错结果（本地/在线混合）中取第一首有封面歌曲的封面 URL（跳过默认占位图） */
    function firstCoverUrlOfMerged(merged) {
      for (const entry of merged) {
        const u = entry.online ? entry.data.cover : coverUrlOf(entry.data);
        if (isRealCover(u)) return u;
      }
      return '';
    }

    /** 原地更新主页快捷入口缩略图（替换占位/旧图，不动其余内容） */
    function setQuickCover(quickId, url) {
      const slot = document.querySelector(`#${quickId} .hq-cover`);
      if (!slot) return;
      const existing = slot.querySelector('img');
      if (existing && existing.getAttribute('src') === url) return;
      const img = document.createElement('img');
      img.src = url; img.alt = '';
      if (existing) slot.replaceChild(img, existing);
      else slot.innerHTML = ''; slot.appendChild(img);
    }

    /** 为你推荐页（流媒体推荐开启时，在线歌曲与本地精选交错展示） */
    function showRecommendView() {
      allViews.forEach(v => v.style.display = 'none');
      recommendView.style.display = 'flex';
      setActiveNav(null);
      const picks = getHomePicks();
      const countEl = $('recommend-count');
      const grid = $('recommend-grid');
      countEl.textContent = `${picks.length} 首歌曲`;
      grid.innerHTML = '';
      picks.forEach(item => grid.appendChild(buildRecCard(item)));
      // 异步融入在线推荐
      if (store.getItem(STREAM_REC_KEY) === '1') {
        (async () => {
          try {
            const res = await electronAPI.neteaseRecommend();
            if (getComputedStyle(recommendView).display === 'none') return; // 已离开该页
            const online = (res && res.songs && !res.needLogin) ? res.songs : [];
            if (!online.length) return;
            const merged = interleaveLists(picks, online);
            grid.innerHTML = '';
            merged.forEach((entry) => {
              grid.appendChild(entry.online ? buildOnlineRecCard(entry.data, online) : buildRecCard(entry.data));
            });
            countEl.textContent = `${merged.length} 首歌曲`;
          } catch (e) { /* 保留本地结果 */ }
        })();
      }
    }

    /** 最近播放页 */
    function showRecentView() {
      allViews.forEach(v => v.style.display = 'none');
      recentView.style.display = 'flex';
      setActiveNav(null);
      const valid = recentHistory.filter(i => i >= 0 && i < playlistData.length);
      $('recent-count').textContent = `${valid.length} 首歌曲`;
      const list = $('recent-list');
      list.innerHTML = '';
      if (valid.length === 0) {
        list.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><p>还没有播放记录</p></div>';
        return;
      }
      valid.forEach(idx => list.appendChild(buildSongRow(playlistData[idx], idx)));
    }

    function showFavoritesView() {
      allViews.forEach(v => v.style.display = 'none');
      favoritesView.style.display = 'flex';
      setActiveNav('favorites');
      renderFavorites();
    }

    /** 获取在线收藏存储（按平台分组） */
    function getOnlineFavorites() {
      try { return JSON.parse(store.getItem('hermes-fav-online') || '{}'); } catch { return {}; }
    }
    function saveOnlineFavorites(data) {
      try { store.setItem('hermes-fav-online', JSON.stringify(data)); } catch { /* ignore */ }
    }
    function onlineSongId(song, platform) {
      return platform === 'qq' ? song.songmid : platform === 'kugou' ? song.hash : song.id;
    }

    /** 判断一首流媒体歌曲是否已收藏 */
    function isOnlineFavorite(song, platform) {
      if (!song) return false;
      const data = getOnlineFavorites();
      const list = (data[platform] && Array.isArray(data[platform].songs)) ? data[platform].songs : [];
      return list.some(s => onlineSongId(s, platform) === onlineSongId(song, platform));
    }

    /** 切换流媒体歌曲收藏状态（本地存储 + 网易云/QQ 云端「我喜欢」同步） */
    async function toggleOnlineFavorite(song, platform) {
      if (!song) return;
      const data = getOnlineFavorites();
      if (!data[platform] || !Array.isArray(data[platform].songs)) data[platform] = { ts: Date.now(), songs: [] };
      const exists = isOnlineFavorite(song, platform);
      if (exists) {
        data[platform].songs = data[platform].songs.filter(s =>
          onlineSongId(s, platform) !== onlineSongId(song, platform));
      } else {
        const entry = { ...(platform === 'qq' ? { songmid: song.songmid, songid: song.songid } : { id: song.id }),
          ...(platform === 'kugou' ? { hash: song.hash, albumId: song.albumId, albumAudioId: song.albumAudioId } : {}),
          ...(platform === 'spotify' ? { uri: song.uri } : {}),
          name: song.name, artist: song.artist || '', album: song.album || '',
          cover: song.cover || '', duration: song.duration || 0 };
        data[platform].songs.unshift(entry);
      }
      data[platform].ts = Date.now();
      saveOnlineFavorites(data);
      if (favoritesView.style.display === 'flex') renderFavorites();
      updateCurrentFavUI();

      // 云端同步：仅网易云 / QQ 有写接口，YouTube/Spotify 只保留本地收藏
      if (platform !== 'netease' && platform !== 'qq') return;
      const platformName = platform === 'netease' ? '网易云' : 'QQ 音乐';
      try {
        const res = platform === 'netease'
          ? await electronAPI.neteaseLikeSong(song.id, !exists)
          : await electronAPI.qqLikeSong(song.songmid, song.songid, !exists);
        if (res && res.needLogin) {
          showToast(`未登录${platformName}，仅保存在本地收藏`, 3000);
        } else if (res && !res.ok) {
          showToast(`${platformName}云端同步失败：${res.message || '未知错误'}`, 3000);
        } else {
          showToast(exists ? `已从${platformName}「我喜欢」移除` : `已同步到${platformName}「我喜欢」`);
        }
      } catch (e) {
        showToast(`${platformName}云端同步失败：${e.message}`, 3000);
      }
    }

    /** 渲染在线收藏行 */
    function renderOnlineFavRow(song, platform) {
      const row = document.createElement('div');
      row.className = 'fav-online-row';
      row.dataset.platform = platform;
      const coverHtml = song.cover
        ? `<img class="fav-online-cover" src="${song.cover}" onerror="this.style.display='none'" />`
        : `<div class="fav-online-cover" style="display:flex;align-items:center;justify-content:center;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>`;
      const platformLabel = { netease: '网易云', qq: 'QQ 音乐', kugou: '酷狗音乐', youtube: 'YouTube', spotify: 'Spotify' }[platform];
      const platformClass = platform;
      row.innerHTML = `
        ${coverHtml}
        <div class="fav-online-info">
          <div class="fav-online-name">${escapeHtml(song.name)}</div>
          <div class="fav-online-artist">${escapeHtml(song.artist || '—')}${song.album ? ' · ' + escapeHtml(song.album) : ''}</div>
        </div>
        <span class="fav-online-platform ${platformClass}">${platformLabel}</span>
        <button class="fav-online-remove" title="移除">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      `;
      // 点击播放（以同平台收藏列表为队列，可连续切歌）
      row.addEventListener('click', (e) => {
        if (e.target.closest('.fav-online-remove')) return;
        const data = getOnlineFavorites();
        const songs = (data[platform] && Array.isArray(data[platform].songs)) ? data[platform].songs : [song];
        const idx = Math.max(0, songs.findIndex(s =>
          onlineSongId(s, platform) === onlineSongId(song, platform)));
        playOnlineFromQueue(platform, songs, idx);
      });
      // 移除
      row.querySelector('.fav-online-remove').addEventListener('click', (e) => {
        e.stopPropagation();
        removeOnlineFavorite(song, platform);
      });
      return row;
    }

    /** 移除在线收藏 */
    function removeOnlineFavorite(song, platform) {
      const data = getOnlineFavorites();
      if (!data[platform] || !data[platform].songs) return;
      data[platform].songs = data[platform].songs.filter(s =>
        onlineSongId(s, platform) !== onlineSongId(song, platform));
      saveOnlineFavorites(data);
      renderFavorites();
      updateCurrentFavUI();
    }

    /** 同步在线收藏 */
    async function syncOnlineFavorites(platform) {
      const btn = platform === 'netease' ? $('sync-netease-btn') : $('sync-qq-btn');
      const status = $('sync-status');
      const origText = btn.textContent.trim();
      btn.disabled = true;
      btn.style.opacity = '0.6';
      status.textContent = `正在同步${platform === 'netease' ? '网易云' : 'QQ 音乐'}收藏…`;

      try {
        const api = platform === 'netease' ? electronAPI.neteaseSyncFavorites : electronAPI.qqSyncFavorites;
        const result = await api();

        if (result.needLogin) {
          status.textContent = `未登录，请先在设置中登录`;
          status.style.color = 'var(--text-muted)';
        } else if (!result.ok) {
          status.textContent = result.message || '同步失败';
          status.style.color = '#ef4444';
        } else {
          const data = getOnlineFavorites();
          data[platform] = { ts: Date.now(), songs: result.songs || [] };
          saveOnlineFavorites(data);
          const debugInfo = result.debug ? ` (${result.debug})` : '';
          status.textContent = `已同步 ${result.songs.length} 首${debugInfo}`;
          status.style.color = 'var(--text-muted)';
          renderFavorites();
          updateCurrentFavUI();
        }
      } catch (e) {
        status.textContent = `同步出错: ${e.message}`;
        status.style.color = '#ef4444';
      } finally {
        btn.disabled = false;
        btn.style.opacity = '';
        setTimeout(() => { status.textContent = ''; status.style.color = ''; }, 5000);
      }
    }

    function renderFavorites() {
      // 本地收藏
      const localItems = playlistData.filter(it => favorites.has(songKey(it)));
      // 在线收藏
      const onlineData = getOnlineFavorites();
      const neteaseSongs = (onlineData.netease && onlineData.netease.songs) || [];
      const qqSongs = (onlineData.qq && onlineData.qq.songs) || [];
      const kugouSongs = (onlineData.kugou && onlineData.kugou.songs) || [];
      const youtubeSongs = (onlineData.youtube && onlineData.youtube.songs) || [];
      const spotifySongs = (onlineData.spotify && onlineData.spotify.songs) || [];
      const onlineCount = neteaseSongs.length + qqSongs.length + kugouSongs.length + youtubeSongs.length + spotifySongs.length;
      const totalCount = localItems.length + onlineCount;

      favoritesCount.textContent = `${totalCount} 首歌曲`;
      favoritesList.innerHTML = '';

      const onlineSection = $('fav-online-section');
      const onlineList = $('fav-online-list');
      const localTitle = $('fav-local-title');

      // 在线收藏区
      if (onlineCount > 0) {
        onlineSection.style.display = 'block';
        localTitle.style.display = 'block';
        onlineList.innerHTML = '';
        neteaseSongs.forEach(s => onlineList.appendChild(renderOnlineFavRow(s, 'netease')));
        qqSongs.forEach(s => onlineList.appendChild(renderOnlineFavRow(s, 'qq')));
        kugouSongs.forEach(s => onlineList.appendChild(renderOnlineFavRow(s, 'kugou')));
        youtubeSongs.forEach(s => onlineList.appendChild(renderOnlineFavRow(s, 'youtube')));
        spotifySongs.forEach(s => onlineList.appendChild(renderOnlineFavRow(s, 'spotify')));
      } else {
        onlineSection.style.display = 'none';
        localTitle.style.display = 'none';
      }

      // 本地收藏区
      if (localItems.length === 0 && onlineCount === 0) {
        favoritesEmpty.style.display = 'flex';
        return;
      }
      favoritesEmpty.style.display = 'none';
      localItems.forEach(it => {
        const idx = playlistData.indexOf(it);
        favoritesList.appendChild(buildSongRow(it, idx));
      });
    }

    /** 随机播放全部 */
    function shufflePlayAll() {
      if (playlistData.length === 0) return;
      playMode = 'shuffle';
      updateModeBtn();
      playSong(Math.floor(Math.random() * playlistData.length));
    }

    function escapeHtml(s) {
      const div = document.createElement('div');
      div.textContent = s;
      return div.innerHTML;
    }

    // ── 专辑 ──
    let currentAlbumKey = null;

    /** 将歌曲按 专辑+歌手 分组，返回 [{key, album, artist, items:[{item, idx}]}] */
    function groupAlbums() {
      const map = new Map();
      playlistData.forEach((item, idx) => {
        const album = (item.meta && item.meta.album) || (item.cue ? (item.cueAlbum || '未知专辑') : '未知专辑');
        const artist = (item.meta && item.meta.artist) || (item.cue ? (item.cueArtist || '未知歌手') : '未知歌手');
        // 归一化专辑名（trim/压空格/小写）：同一专辑因标签写法差异不再分裂；合辑（同专辑多歌手）合并为一组
        const key = String(album).trim().replace(/\s+/g, ' ').toLowerCase();
        if (!map.has(key)) map.set(key, { key, album: String(album).trim(), artists: new Map(), items: [] });
        const g = map.get(key);
        g.artists.set(artist, (g.artists.get(artist) || 0) + 1);
        g.items.push({ item, idx });
      });
      const groups = [...map.values()];
      // 显示歌手：按出现次数排序，最多展示 3 位
      groups.forEach((g) => {
        const arr = [...g.artists.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
        g.artist = arr.length > 3 ? arr.slice(0, 3).join('/') + ' 等' : arr.join('/');
      });
      // 未知专辑排最后，其余按专辑名排序
      groups.sort((a, b) => {
        if (a.album === '未知专辑' && b.album !== '未知专辑') return 1;
        if (b.album === '未知专辑' && a.album !== '未知专辑') return -1;
        return a.album.localeCompare(b.album, 'zh-CN');
      });
      return groups;
    }

    function renderAlbumGrid() {
      currentAlbumKey = null;
      $('album-grid-wrap').style.display = 'block';
      $('album-detail').style.display = 'none';
      const grid = $('album-grid');
      const groups = groupAlbums();
      $('album-count').textContent = `${groups.length} 张专辑`;
      if (groups.length === 0) {
        grid.innerHTML = '<div class="empty-state" style="padding:60px 16px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg><p>暂无专辑</p></div>';
        return;
      }
      grid.innerHTML = '';
      groups.forEach((g) => {
        const coverItem = g.items.find(x => x.item.meta && x.item.meta.coverUrl);
        const cover = coverItem
          ? `<img src="${coverItem.item.meta.coverUrl}" alt="">`
          : `<img src="default_cover.png" alt="" class="default-cover">`;
        const card = document.createElement('div');
        card.className = 'album-card';
        card.innerHTML = `
          <div class="album-card-cover">
            ${cover}
            <div class="album-play-hint">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            </div>
          </div>
          <div class="album-card-title">${escapeHtml(g.album)}</div>
          <div class="album-card-artist">${escapeHtml(g.artist)} · ${g.items.length} 首</div>`;
        card.addEventListener('click', () => showAlbumDetail(g.key));
        grid.appendChild(card);
      });
    }

    function showAlbumDetail(key) {
      const groups = groupAlbums();
      const g = groups.find(x => x.key === key);
      if (!g) { renderAlbumGrid(); return; }
      currentAlbumKey = key;
      $('album-grid-wrap').style.display = 'none';
      const detail = $('album-detail');
      detail.style.display = 'block';
      $('album-detail-title').textContent = g.album;
      $('album-detail-count').textContent = `${g.artist} · ${g.items.length} 首歌曲`;
      const list = $('album-detail-list');
      list.innerHTML = '';
      g.items.forEach(({ item, idx }) => {
        list.appendChild(buildSongRow(item, idx));
      });
    }

    // ── 搜索 ──
    const homeSearchInput = $('home-search-input');
    const homeSuggestions = $('home-suggestions');
    const searchPageInput = $('search-page-input');
    const searchPageSuggestions = $('search-page-suggestions');
    let currentSearchQuery = '';
    let allSearchResults = []; // [{source, item, song, realIdx}]
    let officialSearchErrors = {};
    let currentSearchPage = 1;
    const SEARCH_PAGE_SIZE = 40;
    let currentPlatformFilter = 'all';

    /** 按歌名/歌手/专辑过滤歌曲 */
    function searchSongs(q) {
      const query = (q || '').trim().toLowerCase();
      if (!query) return [];
      return playlistData.filter((item) => {
        if (item.server) return false; // 服务器曲目由独立的 server 来源展示
        const title = ((item.meta && item.meta.title) || item.name).toLowerCase();
        const artist = ((item.meta && item.meta.artist) || '').toLowerCase();
        const album = ((item.meta && item.meta.album) || '').toLowerCase();
        return title.includes(query) || artist.includes(query) || album.includes(query);
      });
    }

    /** 渲染建议下拉内容（前 6 条，含封面/歌名/歌手） */
    function fillSuggestions(container, q) {
      const matches = searchSongs(q);
      if (matches.length === 0) {
        container.innerHTML = '<div class="suggest-empty">没有匹配的歌曲，回车查看结果</div>';
      } else {
        container.innerHTML = matches.slice(0, 6).map((item) => {
          const realIdx = playlistData.indexOf(item);
          const title = (item.meta && item.meta.title) || item.name;
          const artist = (item.meta && item.meta.artist) || '未知歌手';
          const cover = item.meta && item.meta.coverUrl
            ? `<img src="${item.meta.coverUrl}" alt="">`
            : `<img src="default_cover.png" alt="" class="default-cover">`;
          return `<div class="suggest-item" data-idx="${realIdx}">
            <div class="s-cover">${cover}</div>
            <div class="s-info">
              <div class="s-title">${escapeHtml(title)}</div>
              <div class="s-artist">${escapeHtml(artist)}</div>
            </div>
          </div>`;
        }).join('');
      }
      container.classList.add('show');
    }

    /** 给一个搜索框（输入框 + 建议容器 + 外层 bar）绑定完整搜索交互 */
    function setupSearchBox(inputEl, suggestEl, barSelector) {
      inputEl.addEventListener('input', () => {
        const q = inputEl.value.trim();
        if (!q) { suggestEl.classList.remove('show'); return; }
        fillSuggestions(suggestEl, q);
      });
      inputEl.addEventListener('focus', () => {
        const q = inputEl.value.trim();
        if (q) fillSuggestions(suggestEl, q);
      });
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const q = inputEl.value.trim();
          if (q) {
            suggestEl.classList.remove('show');
            inputEl.blur();
            showSearchResults(q);
          }
        } else if (e.key === 'Escape') {
          suggestEl.classList.remove('show');
          inputEl.blur();
        }
      });
      // 点击建议项直接播放（mousedown 先于 blur 触发）
      suggestEl.addEventListener('mousedown', (e) => {
        const itemEl = e.target.closest('.suggest-item');
        if (!itemEl) return;
        e.preventDefault();
        const idx = parseInt(itemEl.dataset.idx, 10);
        suggestEl.classList.remove('show');
        if (!isNaN(idx)) playSong(idx);
      });
      // 点击该搜索框外部时收起
      document.addEventListener('mousedown', (e) => {
        if (suggestEl.classList.contains('show') && !e.target.closest(barSelector)) {
          suggestEl.classList.remove('show');
        }
      });
    }

    /** 回车：进入独立搜索结果页，展示全部匹配 */
    // ── 服务器模式：在线搜歌 / 播放地址 / 歌词全部由服务端代理，客户端不碰平台 Cookie ──
    async function isServerMode() {
      const api = window.electronAPI || {};
      if (!api.serverGetProfile || !api.serverRequest) return false;
      try { return ((await api.serverGetProfile()) || {}).mode === 'server'; }
      catch { return false; }
    }
    async function remoteSearch(provider, query) {
      const api = window.electronAPI || {};
      if (!(await isServerMode())) {
        if (provider === 'netease') return electronAPI.neteaseSearch(query);
        if (provider === 'qq') return electronAPI.qqSearch(query);
        if (provider === 'kugou') return electronAPI.kugouSearch(query);
        return [];
      }
      const r = await api.serverRequest({
        path: `/api/v1/providers/${provider}/search?q=${encodeURIComponent(query)}&limit=30`,
      });
      return (r.status === 200 && r.data && Array.isArray(r.data.tracks)) ? r.data.tracks : [];
    }
    async function remoteResolve(provider, id, extra = {}) {
      const r = await window.electronAPI.serverRequest({
        path: `/api/v1/providers/${provider}/resolve`,
        method: 'POST',
        body: { id, ...extra },
      });
      return r.status === 200 ? r.data : null;
    }
    async function remoteLyrics(provider, id) {
      const r = await window.electronAPI.serverRequest({
        path: `/api/v1/providers/${provider}/lyrics?id=${encodeURIComponent(id)}`,
      });
      return r.status === 200 ? r.data : null;
    }

    function showSearchResults(q) {
      const query = (q || '').trim();
      if (!query) return;
      currentSearchQuery = query;
      currentSearchPage = 1;
      const activeBtn = document.querySelector('#search-platform-buttons .pf-btn.active');
      currentPlatformFilter = activeBtn ? activeBtn.dataset.source : 'all';
      allSearchResults = [];
      officialSearchErrors = {};
      const localMatches = searchSongs(query);
      views.show('search');
      homeSearchInput.value = query;
      searchPageInput.value = query;
      searchTitle.textContent = `搜索“${query}”`;
      searchResultsList.innerHTML = '';

      // 构建带来源标签的搜索结果行
      const buildSearchRow = (item, opts) => {
        const row = buildSongRow(item, opts.realIdx);
        const num = row.querySelector('.pl-num');
        if (num) num.remove();
        const badge = document.createElement('span');
        badge.className = 'src-badge src-' + opts.source;
        badge.textContent = { local: '本地', netease: '网易云', qq: 'QQ', kugou: '酷狗',
          youtube: 'YouTube', spotify: 'Spotify', server: '服务器' }[opts.source];
        const info = row.querySelector('.pl-info');
        if (info) {
          const title = info.querySelector('.pl-title');
          if (title) title.insertBefore(badge, title.firstChild);
        }
        if (opts.source !== 'local') {
          row.style.cursor = 'pointer';
          row.addEventListener('click', () => {
            if (opts.source === 'netease') playNeteaseSong(opts.song);
            else if (opts.source === 'qq') playQqSong(opts.song);
            else if (opts.source === 'kugou') playKugouSong(opts.song);
            else if (opts.source === 'server') playServerSong(opts.song);
            else playOfficialSong(opts.source, opts.song);
          });
          // 服务器歌曲封面：blob 方式异步注入
          if (opts.source === 'server' && opts.song && opts.song.id) {
            getServerCoverUrl(opts.song.id).then((url) => {
              const c = row.querySelector('.pl-cover');
              if (url && c && !c.querySelector('img:not(.default-cover)')) {
                c.innerHTML = '';
                const img = document.createElement('img');
                img.src = url;
                c.appendChild(img);
              }
            });
          }
          const s = opts.song;
          const isNeteaseVip = opts.source === 'netease' && (s.fee === 1 || s.fee === 8);
          const isQqVip = opts.source === 'qq' && s.vip;
          const isKugouVip = opts.source === 'kugou' && s.vip;
          const isKugouPaid = opts.source === 'kugou' && s.paid;
          if (isNeteaseVip || isQqVip || isKugouVip || isKugouPaid) {
            const vip = document.createElement('span');
            vip.style.cssText = 'display:inline-block;margin-left:6px;padding:1px 5px;font-size:10px;border-radius:3px;font-weight:600;vertical-align:middle;';
            if (opts.source === 'netease' && s.fee === 8) {
              vip.textContent = '专辑';
              vip.style.background = 'linear-gradient(135deg,#f7b500,#ff6b00)';
              vip.style.color = '#fff';
            } else if (isKugouPaid) {
              vip.textContent = '付费';
              vip.style.background = 'linear-gradient(135deg,#f7b500,#ff6b00)';
              vip.style.color = '#fff';
            } else {
              vip.textContent = 'VIP';
              vip.style.background = 'linear-gradient(135deg,#c6a06b,#8b6914)';
              vip.style.color = '#fff';
            }
            const title = info.querySelector('.pl-title');
            if (title) title.appendChild(vip);
          }
        }
        return row;
      };

      // 根据平台筛选 + 分页渲染
      function renderSearchResults() {
        const filtered = currentPlatformFilter === 'all'
          ? allSearchResults
          : allSearchResults.filter((r) => r.source === currentPlatformFilter);
        const totalPages = Math.max(1, Math.ceil(filtered.length / SEARCH_PAGE_SIZE));
        if (currentSearchPage > totalPages) currentSearchPage = totalPages;
        const start = (currentSearchPage - 1) * SEARCH_PAGE_SIZE;
        const pageItems = filtered.slice(start, start + SEARCH_PAGE_SIZE);

        searchResultsList.innerHTML = '';
        // 按来源分组显示
        const groups = { local: [], netease: [], qq: [], kugou: [], youtube: [], spotify: [], server: [] };
        pageItems.forEach((r) => groups[r.source].push(r));
        const sourceLabels = { local: '本地歌曲', netease: '网易云音乐', qq: 'QQ音乐', kugou: '酷狗音乐',
          youtube: 'YouTube 音乐视频', spotify: 'Spotify', server: '服务器曲库' };
        for (const src of ['local', 'server', 'netease', 'qq', 'kugou', 'youtube', 'spotify']) {
          if (groups[src].length === 0) continue;
          const header = document.createElement('div');
          header.className = 'search-section-label';
          header.textContent = `${sourceLabels[src]} (${groups[src].length})`;
          searchResultsList.appendChild(header);
          groups[src].forEach((r) => {
            searchResultsList.appendChild(buildSearchRow(r.item, { source: r.source, realIdx: r.realIdx, song: r.song }));
          });
        }
        if (pageItems.length === 0) {
          const msg = officialSearchErrors[currentPlatformFilter] || '无搜索结果';
          searchResultsList.innerHTML = '';
          const empty = document.createElement('div');
          empty.style.cssText = 'padding:40px;text-align:center;color:var(--text-muted);';
          empty.textContent = msg;
          searchResultsList.appendChild(empty);
        }
        // 分页控件
        const pagination = $('search-pagination');
        if (filtered.length > SEARCH_PAGE_SIZE) {
          pagination.style.display = 'flex';
          $('search-page-info').textContent = `第 ${currentSearchPage} / ${totalPages} 页（共 ${filtered.length} 条）`;
          $('search-prev-page').disabled = currentSearchPage <= 1;
          $('search-next-page').disabled = currentSearchPage >= totalPages;
        } else {
          pagination.style.display = 'none';
        }
        // 计数
        const counts = { local: 0, server: 0, netease: 0, qq: 0, kugou: 0, youtube: 0, spotify: 0 };
        allSearchResults.forEach((r) => counts[r.source]++);
        searchCount.textContent = Object.entries(counts).map(([src, count]) =>
          `${{ local: '本地', server: '服务器', netease: '网易云', qq: 'QQ', kugou: '酷狗', youtube: 'YouTube', spotify: 'Spotify' }[src]} ${count}`).join(' · ');
      }

      // ①+ 服务器曲库结果（serverTracks 独立匹配，searchSongs 已跳过 server 项）
      if (serverTracks.length) {
        const ql = query.toLowerCase();
        serverTracks.forEach((t) => {
          const hay = ((t.title || '') + ' ' + (t.artist || '') + ' ' + (t.album || '')).toLowerCase();
          if (hay.includes(ql)) {
            const song = serverSongOf(t);
            allSearchResults.push({
              source: 'server',
              item: { path: 'server:' + song.id, name: song.name, meta: { title: song.name, artist: song.artist, album: song.album, duration: song.duration } },
              realIdx: -1, song,
            });
          }
        });
      }
      // ① 本地结果（服务器曲目以 server 来源展示，走 playSong 分支）
      localMatches.forEach((item) => {
        allSearchResults.push({ source: item.server ? 'server' : 'local', item, realIdx: playlistData.indexOf(item), song: item.server ? { id: item.serverId, name: item.name, artist: (item.meta && item.meta.artist) || '', album: (item.meta && item.meta.album) || '', duration: (item.meta && item.meta.duration) || 0 } : null });
      });
      // 暴露渲染函数供平台切换/分页按钮调用
      window._renderSearchPage = renderSearchResults;
      renderSearchResults();

      // ② 网易云结果（异步）
      (async () => {
        try {
          const neSongs = await remoteSearch('netease', query);
          neSongs.forEach((s) => {
            allSearchResults.push({
              source: 'netease',
              item: { path: 'netease:' + s.id, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover } },
              realIdx: -1, song: s,
            });
          });
          renderSearchResults();
        } catch (e) { /* ignore */ }
      })();

      // ③ QQ音乐结果（异步）
      (async () => {
        try {
          const qqSongs = await remoteSearch('qq', query);
          if (currentSearchQuery !== query) return;
          qqSongs.forEach((s) => {
            allSearchResults.push({
              source: 'qq',
              item: { path: 'qq:' + s.songmid, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover } },
              realIdx: -1, song: s,
            });
          });
          renderSearchResults();
        } catch (e) { /* ignore */ }
      })();
      // ④ 酷狗音乐结果（异步）
      (async () => {
        try {
          const kugouSongs = await remoteSearch('kugou', query);
          if (currentSearchQuery !== query) return;
          kugouSongs.forEach((s) => {
            allSearchResults.push({
              source: 'kugou',
              item: { path: 'kugou:' + s.hash, name: s.name, meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover, duration: s.duration } },
              realIdx: -1, song: s,
            });
          });
          renderSearchResults();
        } catch (e) { /* ignore */ }
      })();
      for (const source of ['youtube', 'spotify']) {
        (async () => {
          try {
            const songs = await (source === 'youtube'
              ? electronAPI.youtubeSearch(query) : electronAPI.spotifySearch(query));
            if (currentSearchQuery !== query) return;
            songs.forEach(s => allSearchResults.push({ source,
              item: { path: source + ':' + s.id, name: s.name,
                meta: { title: s.name, artist: s.artist, album: s.album, coverUrl: s.cover,
                  duration: s.duration } }, realIdx: -1, song: s }));
          } catch (e) {
            if (currentSearchQuery !== query) return;
            officialSearchErrors[source] = String(e.message || e).replace(/^Error(?::| invoking remote method[^:]*:)\s*/, '');
          }
          renderSearchResults();
        })();
      }
    }

    // 平台筛选按钮切换
    const platformBtns = document.querySelectorAll('#search-platform-buttons .pf-btn');
    platformBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        platformBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        currentPlatformFilter = btn.dataset.source;
        currentSearchPage = 1;
        if (window._renderSearchPage) window._renderSearchPage();
      });
    });

    // 分页按钮
    if ($('search-pagination')) {
      $('search-prev-page').addEventListener('click', () => {
        if (currentSearchPage > 1) { currentSearchPage--; if (window._renderSearchPage) window._renderSearchPage(); }
      });
      $('search-next-page').addEventListener('click', () => {
        const filtered = currentPlatformFilter === 'all' ? allSearchResults : allSearchResults.filter((r) => r.source === currentPlatformFilter);
        const totalPages = Math.max(1, Math.ceil(filtered.length / SEARCH_PAGE_SIZE));
        if (currentSearchPage < totalPages) { currentSearchPage++; if (window._renderSearchPage) window._renderSearchPage(); }
      });
    }

    setupSearchBox(homeSearchInput, homeSuggestions, '#home-search-bar');
    setupSearchBox(searchPageInput, searchPageSuggestions, '#search-page-bar');

    // ── 元数据获取 ──
    function requestMetaForFile(filePath, index) {
      if (index < 0 || index >= playlistData.length) return;
      if (playlistData[index].meta) return; // 已有元数据
      playlistData[index]._loading = true;
      pendingMetaRequests++;
      metaTotal++;
      updateMetaProgress();
      // 虚拟列表：仅刷新该行可见状态，避免批量刮取时频繁全量重渲染
      refreshVirtualRowByRealIdx(index);
      window.electronAPI.requestSongInfo(filePath);
    }

    function requestMetaForAll() {
      // 大曲库：由检测弹窗决定是否批量刮取（false 时跳过，改由虚拟滚动按需加载）
      if (!allowBulkScrape) return;
      playlistData.forEach((item, idx) => {
        if (item.cue) return; // CUE 虚拟轨标签来自 CUE 表，不参与在线刮取
        if (!item.meta && !item._loading) {
          requestMetaForFile(item.path, idx);
        }
      });
    }

    // ── 播放 / 控制 ──
    
    // ── 文件夹预览（聚合所有音乐文件夹） ──
    async function loadPreviewAll() {
      try {
        previewFolderPath.textContent = musicDirs.length === 0
          ? '尚未添加音乐文件夹'
          : (musicDirs.length === 1 ? musicDirs[0] : `已添加 ${musicDirs.length} 个文件夹`);
        showLoading(true);
        if (musicDirs.length === 0) {
          previewList.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 40px 0;">请先在「音乐文件夹管理」中添加文件夹</div>';
          previewMore.textContent = '';
          return;
        }
        // 逐个文件夹扫描并聚合（每个文件夹最多取 10 首预览）
        const results = await Promise.all(musicDirs.map(d => window.electronAPI.previewFolder(d)));
        const files = [];
        results.forEach((result, i) => {
          if (result.error) return;
          result.files.forEach((f) => {
            files.push({ ...f, folder: musicDirs.length > 1 ? path_basename(musicDirs[i]) : null });
          });
        });
        const total = results.reduce((sum, r) => sum + (r.total || 0), 0);
        if (files.length === 0) {
          previewList.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 40px 0;">文件夹内没有音频文件</div>';
          previewMore.textContent = '';
          return;
        }

        previewList.innerHTML = '';
        files.forEach((file, idx) => {
          const row = document.createElement('div');
          row.style.cssText = 'display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 6px; cursor: pointer; transition: background 0.1s;';
          row.addEventListener('mouseover', () => { row.style.background = 'var(--surface-2)'; });
          row.addEventListener('mouseout', () => { row.style.background = 'transparent'; });

          const num = document.createElement('span');
          num.style.cssText = 'width: 20px; font-size: 12px; color: var(--text-muted); text-align: right; flex-shrink: 0;';
          num.textContent = idx + 1;

          const info = document.createElement('div');
          info.style.cssText = 'flex: 1; min-width: 0;';
          const name = document.createElement('div');
          name.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';
          name.textContent = file.name;
          info.appendChild(name);
          if (file.folder) {
            const folderTag = document.createElement('div');
            folderTag.style.cssText = 'font-size: 11px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';
            folderTag.textContent = file.folder;
            info.appendChild(folderTag);
          }

          const ext = document.createElement('span');
          ext.style.cssText = 'font-size: 11px; color: var(--text-muted); flex-shrink: 0;';
          ext.textContent = file.ext;

          row.appendChild(num);
          row.appendChild(info);
          row.appendChild(ext);
          row.addEventListener('click', () => playSongFromPreview(file.path));
          previewList.appendChild(row);
        });

        previewMore.textContent = `共 ${total} 首歌曲`;
      } catch (err) {
        console.error('预览加载失败:', err);
        previewList.innerHTML = `
          <div style="text-align: center; color: #ef4444; padding: 40px 0;">
            <div>预览加载失败</div>
          </div>
        `;
      } finally {
        showLoading(false);
      }
    }

    /** 取路径最后一段作为文件夹显示名（不依赖 Node 的 path 模块） */
    function path_basename(p) {
      if (!p) return '';
      const norm = p.replace(/[\\/]+$/, '');
      const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
      return i >= 0 ? norm.slice(i + 1) : norm;
    }
    
    function playSongFromPreview(filePath) {
      const index = playlistData.findIndex(item => songKey(item) === filePath || item.path === filePath);
      if (index >= 0) {
        playSong(index);
        showPlayerView();
      }
    }
    
    // ── 播放 / 控制 ──
    /** 无歌曲时隐藏底部播放栏，有歌曲时显示 */
    function updatePlayerBarVisibility() {
      playerBar.classList.toggle('visible', currentIndex >= 0);
    }

    /** 本地曲目 → 播放页 UI（封面 / 信息 / 收藏 / 歌词 / 元数据请求），手动选歌与 Gapless 推进共用 */
    function applyLocalItemUI(index, { switchView = false } = {}) {
      const item = playlistData[index];
      if (!item) return;
      const meta = item.meta;
      currentIndex = index;
      currentOnlineMeta = null; // 本地播放，清除在线标记
      onlineQueue = null;       // 本地播放接管，清除流媒体队列
      updatePlayerBarVisibility();
      pushRecent(index);

      if (switchView) {
        // 跳转到播放页
        showPlayerView();
        playerPlaceholder.style.display = 'none';
        playerContent.classList.add('show');
      }
      // 更新高亮（歌单页）
      renderPlaylist(currentFilter);

      // 更新封面
      setCover(meta ? meta.coverUrl : null);

      // 更新歌曲信息（CUE 虚拟轨在 meta 到达前用分轨标签兜底）
      const title = meta ? meta.title : (item.cue ? (item.cueTitle || item.name) : item.name);
      const artist = meta ? meta.artist : (item.cue ? (item.cueArtist || '—') : '—');
      const album = meta ? meta.album : (item.cue ? (item.cueAlbum || '—') : '—');
      songTitle.textContent = title;
      songArtist.textContent = artist;
      songAlbum.textContent = album;
      barSongTitle.textContent = title;
      barSongArtist.textContent = artist;
      fsSongTitle.textContent = title;
      fsSongArtist.textContent = artist;
      // 系统媒体会话：弹窗显示真实歌名/封面（本地元数据异步到达后会再次更新）
      updateMediaSessionMeta({ title, artist, album, cover: meta ? meta.coverUrl : null });
      player.emitTrack({ title, artist, album, source: 'local' });
      // MSP 记忆：记录播放事件
      startPlayEvent({
        key: songKey(item), title, artist, album,
        duration: meta && meta.duration ? meta.duration : 0,
        src: 'local',
        fmt: (meta && meta.format) || (item.path ? item.path.split('.').pop().toUpperCase() : ''),
        br: (meta && meta.bitrate) || 0,
        cv: (meta && meta.coverUrl) || '',
      });

      // 更新收藏按钮状态（CUE 轨用 cueId 作为收藏键）
      updateFavUI(songKey(item));

      // 解析歌词
      if (meta && meta.lyrics && meta.lyrics.syncedLyrics) {
        lyricsData = mergeLyricsTranslation(meta.lyrics.syncedLyrics, meta.lyrics.translationLyrics);
        renderFullscreenLyrics();
      } else if (meta && meta.lyrics && meta.lyrics.plainLyrics) {
        lyricsData = [];
        renderFullscreenLyricsPlain(meta.lyrics.plainLyrics, meta.lyrics.translationLyrics);
      } else {
        lyricsData = [];
        renderFullscreenLyricsEmpty();
      }

      // 如果没有元数据，请求（CUE 虚拟轨标签来自 CUE 表，不参与在线刮取）
      if (!item.cue && !meta && !item._loading) {
        requestMetaForFile(item.path, index);
      }
    }

    /** Gapless 自动推进：引擎已在播下一首，这里只同步索引 / UI / 预载队列 */
    function advanceLocalTrack(index) {
      if (index < 0 || index >= playlistData.length) return;
      resetAb();
      engineTime = cueStartOf(playlistData[index]);
      applyLocalItemUI(index, { switchView: false });
      // 再预载一首，保持连续无缝
      preloadNextIntoEngine();
    }

    async function playSong(index) {
      if (index < 0 || index >= playlistData.length) return;
      ++onlinePlaySeq;
      await stopOfficialPlayback();
      // 停止 MV（属于上一首歌），保存进度
      if (fsMvVideo.classList.contains('show') && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains('show')) {
        fsMvVideo.classList.remove('show');
        hideMvBar();
        fsLyrics.classList.remove('mv-mode');
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = '';
      } else if (fsMvVideo.getAttribute('src')) {
        // MV 已手动关闭但流仍在后台下载：切歌时一并中断并关掉候选面板，避免偷带宽/串歌
        destroyMvPlayback();
        closeMvPicker();
      }
      // 切歌前落盘上一首断点
      if (currentIndex >= 0 && currentIndex !== index) {
        saveCurrentPosition(playTime(), playDuration());
        persistPositions();
      }
      currentIndex = index;
      resetAb();
      const item = playlistData[index];
      // 服务器曲目：走签名流地址（audio 元素直通）
      if (item.server) {
        try {
          const st = await electronAPI.serverCacheLookup(item.serverId);
          if (st && st.cached) { item.path = st.path; item.server = false; item._serverOrigin = true; item.ext = st.ext || item.ext; }
        } catch { /* ignore */ }
        if (item.server) {
          await playServerSong({ id: item.serverId,
          name: (item.meta && item.meta.title) || item.name,
          artist: (item.meta && item.meta.artist) || '',
          album: (item.meta && item.meta.album) || '',
          duration: (item.meta && item.meta.duration) || 0 });
          return;
        }
      }
      const meta = item.meta;
      // 断点（CUE 轨时长可直接算出；普通轨先查记录中保存的时长）
      const cueDur = item.cue ? ((cueEndOf(item) ?? 0) - cueStartOf(item)) || 0 : 0;
      const resumeRel = getSavedPosition(songKey(item), cueDur);

      // 设置音频源：Bit-perfect 引擎（本地文件）→ 独占输出；否则走常规 audio 元素
      await stopEngine(); // 若上一首由引擎播放，先停掉独占流
      audio.pause();
      const engineOk = bpCfg.enabled && item.path && await startEnginePlayback(item, { resumeRel });
      if (!engineOk) {
        engineActive = false;
        prepareHtml5Playback(); // Web Audio EQ 图（EQ 关闭时频响直通）
        audio.removeAttribute('crossorigin'); // 本地 file:// 同源，无需 CORS 模式
        if (meta && meta.fileUrl) {
          audio.src = meta.fileUrl;
        } else {
          // 退回到 file:// 路径
          audio.src = `file:///${encodeURI(item.path.replace(/\\/g, '/'))}`;
        }
        // CUE 分轨 / 断点：元数据就绪后定位到起始点（HTML5 通路用偏移兜底）
        const cueOff = item.cue ? cueStartOf(item) : 0;
        const seekTo = cueOff + (resumeRel || 0);
        if (seekTo > 0) {
          const doSeek = () => { try { audio.currentTime = seekTo; } catch { /* ignore */ } };
          if (audio.readyState >= 1) doSeek();
          audio.addEventListener('loadedmetadata', doSeek, { once: true });
        }
        audio.load();
        audio.play().then(() => {
          isPlaying = true;
          updatePlayBtn();
        }).catch(err => {
          console.warn('播放失败:', err);
          isPlaying = false;
          updatePlayBtn();
        });
      }

      // 更新封面 / 信息 / 歌词 / 收藏
      applyLocalItemUI(index, { switchView: true });
    }

    let youtubePlayer = null;
    let youtubeApiPromise = null;
    function ensureYoutubeApi() {
      if (window.YT?.Player) return Promise.resolve();
      if (!youtubeApiPromise) youtubeApiPromise = new Promise((resolve, reject) => {
        window.onYouTubeIframeAPIReady = resolve;
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.onerror = () => reject(new Error('YouTube 播放器加载失败'));
        document.head.appendChild(script);
      });
      return youtubeApiPromise;
    }
    async function stopOfficialPlayback() {
      const previous = activeOfficialSource;
      activeOfficialSource = null;
      if (officialPoll) { clearInterval(officialPoll); officialPoll = null; }
      if (youtubePlayer) { youtubePlayer.destroy(); youtubePlayer = null; }
      $('youtube-player-host').replaceChildren();
      $('youtube-player-host').classList.remove('active');
      playerContent.classList.remove('youtube-active');
      if (previous === 'spotify') await electronAPI.spotifyControl('pause').catch(() => {});
    }
    async function playOfficialSong(source, song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopEngine();
      await stopOfficialPlayback();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) onlineQueue = { platform: source, songs: [song], index: 0, history: [0] };
      currentOnlineMeta = { name: song.name, source, song };
      activeOfficialSource = source;
      officialTime = 0;
      officialDuration = song.duration || 0;
      isPlaying = false;
      updatePlayBtn();
      showPlayerView();
      playerBar.classList.add('visible');
      playerPlaceholder.style.display = 'none';
      playerContent.classList.add('show');
      setCover(song.cover || null);
      songTitle.textContent = barSongTitle.textContent = fsSongTitle.textContent = song.name;
      songArtist.textContent = barSongArtist.textContent = fsSongArtist.textContent = song.artist || '—';
      songAlbum.textContent = song.album || '—';
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover });
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      updateCurrentFavUI();
      if (source === 'youtube') {
        const host = $('youtube-player-host');
        const slot = document.createElement('div');
        host.replaceChildren(slot);
        host.classList.add('active');
        playerContent.classList.add('youtube-active');
        try {
          await ensureYoutubeApi();
          if (token !== onlinePlaySeq) return;
          youtubePlayer = new YT.Player(slot, { width: '480', height: '270', videoId: song.id,
            playerVars: { autoplay: 1, playsinline: 1 },
            events: {
              onReady: e => { e.target.setVolume(Math.round(Number(volumeSlider.value) * 100)); e.target.playVideo(); },
              onStateChange: e => {
                if (activeOfficialSource !== 'youtube') return;
                if (e.data === YT.PlayerState.ENDED) {
                  if (playMode === 'single') e.target.seekTo(0, true);
                  else playNext();
                } else if (e.data === YT.PlayerState.PLAYING || e.data === YT.PlayerState.PAUSED) {
                  isPlaying = e.data === YT.PlayerState.PLAYING;
                  updatePlayBtn();
                }
              },
              onError: e => { barSongTitle.textContent = song.name + '（YouTube 无法嵌入播放）'; console.warn('YouTube 播放失败:', e.data); },
            } });
          officialPoll = setInterval(() => {
            if (activeOfficialSource !== 'youtube' || !youtubePlayer?.getCurrentTime) return;
            officialTime = youtubePlayer.getCurrentTime() || 0;
            officialDuration = youtubePlayer.getDuration() || 0;
            updateProgress();
          }, 1000);
        } catch (e) { barSongTitle.textContent = song.name + '（播放器加载失败）'; console.warn(e); }
      } else {
        try {
          await electronAPI.spotifyControl('play', song.uri);
          if (token !== onlinePlaySeq) return;
          isPlaying = true;
          updatePlayBtn();
          officialPoll = setInterval(async () => {
            if (activeOfficialSource !== 'spotify') return;
            try {
              const state = await electronAPI.spotifyControl('state');
              if (!state || state.item?.id !== song.id) return;
              officialTime = (state.progress_ms || 0) / 1000;
              officialDuration = (state.item.duration_ms || 0) / 1000;
              isPlaying = !!state.is_playing;
              updatePlayBtn();
              updateProgress();
            } catch (e) { console.warn('Spotify 状态获取失败:', e); }
          }, 2500);
        } catch (e) {
          barSongTitle.textContent = song.name + '（请先打开 Spotify 播放设备）';
          console.warn('Spotify 播放失败:', e);
        }
      }
    }

    /** 播放网易云在线歌曲（opts.fromQueue=true 时由流媒体队列派发，不重建队列） */
    async function playNeteaseSong(song, opts = {}) {
      const token = ++onlinePlaySeq; // 本次播放的代际令牌，快速切歌时旧令牌的异步结果全部作废
      await stopOfficialPlayback();
      await stopEngine(); // 在线歌曲走 audio 元素，停掉独占引擎
      if (token !== onlinePlaySeq) return; // 更新的切歌已发起
      // 立即中断上一首在线流（释放网络/解码器，避免多首并发下载导致卡住）
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      // 停止 MV（属于上一首歌），保存进度
      if (fsMvVideo.classList.contains('show') && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains('show')) {
        fsMvVideo.classList.remove('show');
        hideMvBar();
        fsLyrics.classList.remove('mv-mode');
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = '';
      } else if (fsMvVideo.getAttribute('src')) {
        // MV 已手动关闭但流仍在后台下载：切歌时一并中断并关掉候选面板，避免偷带宽/串歌
        destroyMvPlayback();
        closeMvPicker();
      }
      // 先更新 UI 显示歌曲信息（不等 URL 返回）
      currentIndex = -1; // 标记为非本地歌曲
      resetAb();
      if (!opts.fromQueue) {
        // 无队列上下文的单首播放（搜索结果等）：建立仅含该歌曲的队列，切歌不会误跳本地库
        onlineQueue = { platform: 'netease', songs: [song], index: 0, history: [0] };
      }
      currentOnlineMeta = { name: song.name, source: 'netease', song }; // 供信号路径面板显示 + 流媒体收藏
      showPlayerView();
      playerBar.classList.add('visible'); // 在线歌曲也显示底部播放栏
      playerPlaceholder.style.display = 'none';
      playerContent.classList.add('show');
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || '—';
      songAlbum.textContent = song.album || '—';
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || '—';
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || '—';
      // 系统媒体会话
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      // MSP 记忆：记录播放事件（网易云）
      startPlayEvent({
        key: 'netease:' + song.id, title: song.name, artist: song.artist || '', album: song.album || '',
        duration: song.duration || 0, src: 'netease', fmt: '流媒体', br: 0, cv: song.cover || '',
      });
      updateCurrentFavUI();
      // 在线歌曲歌词：通过网易云接口按 song id 获取
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      // 后台获取歌词，不阻塞播放；过期请求的歌词不得覆盖当前歌曲
      (song._viaServer ? remoteLyrics('netease', song.id) : electronAPI.neteaseLyric(song.id)).then((lyr) => {
        if (token !== onlinePlaySeq) return;
        if (!lyr) return;
        if (lyr.syncedLyrics) {
          lyricsData = mergeLyricsTranslation(lyr.syncedLyrics, lyr.translationLyrics);
          renderFullscreenLyrics();
        } else if (lyr.plainLyrics) {
          lyricsData = [];
          renderFullscreenLyricsPlain(lyr.plainLyrics, lyr.translationLyrics);
        }
      }).catch(() => {});
      // 播放列表高亮清除
      renderPlaylist(currentFilter);

      // 获取播放地址
      const res = await (song._viaServer ? remoteResolve('netease', song.id) : electronAPI.neteaseSongUrl(song.id));
      if (token !== onlinePlaySeq) return; // 请求期间用户已切走，丢弃过期结果
      if (!res || !res.url) {
        barSongTitle.textContent = song.name + '（无法播放，可能需要登录）';
        return;
      }
      prepareHtml5Playback(); // Web Audio EQ
      audio.crossOrigin = 'anonymous'; // 跨域音频经代理 + CORS 才能进 Web Audio 图
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return; // 已切歌，忽略旧的播放成功回调
        isPlaying = true;
        updatePlayBtn();
      }).catch(err => {
        if (token !== onlinePlaySeq) return; // 切歌引发的 AbortError 等不作为失败处理
        console.warn('网易云播放失败:', err);
        isPlaying = false;
        updatePlayBtn();
      });
    }

    /** 播放 QQ 音乐在线歌曲（opts.fromQueue=true 时由流媒体队列派发，不重建队列） */
    async function playQqSong(song, opts = {}) {
      const token = ++onlinePlaySeq; // 代际令牌，快速切歌时旧请求作废
      await stopOfficialPlayback();
      await stopEngine(); // 在线歌曲走 audio 元素，停掉独占引擎
      if (token !== onlinePlaySeq) return; // 更新的切歌已发起
      // 立即中断上一首在线流（释放网络/解码器，避免多首并发下载导致卡住）
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      // 停止 MV（属于上一首歌），保存进度
      if (fsMvVideo.classList.contains('show') && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains('show')) {
        fsMvVideo.classList.remove('show');
        hideMvBar();
        fsLyrics.classList.remove('mv-mode');
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = '';
      } else if (fsMvVideo.getAttribute('src')) {
        // MV 已手动关闭但流仍在后台下载：切歌时一并中断并关掉候选面板，避免偷带宽/串歌
        destroyMvPlayback();
        closeMvPicker();
      }
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) {
        onlineQueue = { platform: 'qq', songs: [song], index: 0, history: [0] };
      }
      currentOnlineMeta = { name: song.name, source: 'qq', song }; // 供信号路径面板显示 + 流媒体收藏
      showPlayerView();
      playerBar.classList.add('visible');
      playerPlaceholder.style.display = 'none';
      playerContent.classList.add('show');
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || '—';
      songAlbum.textContent = song.album || '—';
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || '—';
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || '—';
      // 系统媒体会话
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      // MSP 记忆：记录播放事件（QQ音乐）
      startPlayEvent({
        key: 'qq:' + song.songmid, title: song.name, artist: song.artist || '', album: song.album || '',
        duration: song.duration || 0, src: 'qq', fmt: '流媒体', br: 0, cv: song.cover || '',
      });
      updateCurrentFavUI();
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      // 异步获取 QQ 音乐歌词；过期请求的歌词不得覆盖当前歌曲
      (song._viaServer ? remoteLyrics('qq', song.songmid || song.id) : electronAPI.qqLyric(song.songmid)).then((lr) => {
        if (token !== onlinePlaySeq) return;
        if (lr && lr.lyric) {
          lyricsData = mergeLyricsTranslation(lr.lyric, lr.trans);
          renderFullscreenLyrics();
        }
      }).catch(() => {});
      const res = await (song._viaServer ? remoteResolve('qq', song.songmid || song.id) : electronAPI.qqSongUrl(song.songmid));
      if (token !== onlinePlaySeq) return; // 请求期间用户已切走，丢弃过期结果
      if (!res || !res.url) {
        barSongTitle.textContent = song.name + '（无法播放，VIP 歌曲或需登录）';
        return;
      }
      prepareHtml5Playback(); // Web Audio EQ
      audio.crossOrigin = 'anonymous'; // 跨域音频经代理 + CORS 才能进 Web Audio 图
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return;
        isPlaying = true;
        updatePlayBtn();
      }).catch(err => {
        if (token !== onlinePlaySeq) return;
        console.warn('QQ音乐播放失败:', err);
        isPlaying = false;
        updatePlayBtn();
      });
    }

    /** 播放酷狗音乐在线歌曲（opts.fromQueue=true 时由流媒体队列派发） */
    async function playKugouSong(song, opts = {}) {
      const token = ++onlinePlaySeq;
      await stopOfficialPlayback();
      await stopEngine();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      if (fsMvVideo.classList.contains('show') && currentMvKey) {
        mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
      }
      if (fsMvVideo.classList.contains('show')) {
        fsMvVideo.classList.remove('show');
        hideMvBar();
        fsLyrics.classList.remove('mv-mode');
        stopMvSync();
        destroyMvPlayback();
        closeMvPicker();
        fsMvBtn.style.color = '';
      } else if (fsMvVideo.getAttribute('src')) {
        destroyMvPlayback();
        closeMvPicker();
      }
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) onlineQueue = { platform: 'kugou', songs: [song], index: 0, history: [0] };
      currentOnlineMeta = { name: song.name, source: 'kugou', song };
      showPlayerView();
      playerBar.classList.add('visible');
      playerPlaceholder.style.display = 'none';
      playerContent.classList.add('show');
      setCover(song.cover || null);
      songTitle.textContent = song.name;
      songArtist.textContent = song.artist || '—';
      songAlbum.textContent = song.album || '—';
      barSongTitle.textContent = song.name;
      barSongArtist.textContent = song.artist || '—';
      fsSongTitle.textContent = song.name;
      fsSongArtist.textContent = song.artist || '—';
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: song.cover || null });
      startPlayEvent({
        key: 'kugou:' + song.hash, title: song.name, artist: song.artist || '', album: song.album || '',
        duration: song.duration || 0, src: 'kugou', fmt: '流媒体', br: 0, cv: song.cover || '',
      });
      updateCurrentFavUI();
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      const res = await (song._viaServer
        ? remoteResolve('kugou', song.hash || song.id, { albumId: song.albumId })
        : electronAPI.kugouSongUrl(song.hash, song.albumId));
      if (token !== onlinePlaySeq) return;
      if (!res || !res.url) {
        const reason = song.paid
          ? '酷狗数字专辑/付费单曲，需在酷狗购买后播放（VIP 会员不包含）'
          : ((res && res.message) || '无法播放，VIP 歌曲或需登录');
        barSongTitle.textContent = song.name + '（' + reason + '）';
        return;
      }
      prepareHtml5Playback();
      audio.crossOrigin = 'anonymous';
      audio.src = toAudioStream(res.url);
      audio.load();
      audio.play().then(() => {
        if (token !== onlinePlaySeq) return;
        isPlaying = true;
        updatePlayBtn();
      }).catch(err => {
        if (token !== onlinePlaySeq) return;
        console.warn('酷狗音乐播放失败:', err);
        isPlaying = false;
        updatePlayBtn();
      });
    }

    function togglePlay() {
      if (activeOfficialSource === 'youtube') {
        if (!youtubePlayer) return;
        if (isPlaying) youtubePlayer.pauseVideo(); else youtubePlayer.playVideo();
        return;
      }
      if (activeOfficialSource === 'spotify') {
        electronAPI.spotifyControl(isPlaying ? 'pause' : 'resume').then(() => {
          isPlaying = !isPlaying;
          updatePlayBtn();
        }).catch(e => console.warn('Spotify 控制失败:', e));
        return;
      }
      // 用户手势：恢复 Web Audio 上下文（EQ 图建在该上下文上）
      if (webEqCtx && webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
      // 在线歌曲（currentIndex<0）只要 audio 有 src 就允许暂停/继续
      if (currentIndex < 0) {
        if (!audio.src) return;
        if (audio.paused) {
          audio.play().then(() => { isPlaying = true; updatePlayBtn(); }).catch(() => {});
        } else {
          audio.pause();
          isPlaying = false;
          updatePlayBtn();
        }
        return;
      }
      if (playlistData.length === 0) return;
      // Bit-perfect 引擎激活时控制走引擎
      if (engineActive) {
        // 暂停瞬间落盘断点
        if (isPlaying) {
          saveCurrentPosition(playTime(), playDuration());
          persistPositions();
        }
        electronAPI.enginePause(isPlaying).catch(() => {});
        isPlaying = !isPlaying;
        updatePlayBtn();
        return;
      }
      if (audio.paused) {
        audio.play().then(() => { isPlaying = true; updatePlayBtn(); }).catch(() => {});
      } else {
        audio.pause();
        isPlaying = false;
        updatePlayBtn();
      }
    }

    function playNext() {
      // 正在播放流媒体：在流媒体队列内切下一首（支持随机），不跳进本地曲库
      if (currentIndex < 0 && onlineQueue) { playOnlineStep(1); return; }
      if (playlistData.length === 0) return;
      playSong(peekNextIndex());
    }

    function playPrev() {
      // 正在播放流媒体：优先按播放历史精确回到上一首流媒体歌曲
      if (currentIndex < 0 && onlineQueue) { playOnlineStep(-1); return; }
      if (playlistData.length === 0) return;
      playSong(peekPrevIndex());
    }

    // ── 流媒体队列导航 ──
    /** 以完整歌曲列表为队列，从指定索引开始播放流媒体（今日推荐 / 推荐卡片 / 在线收藏） */
    function playOnlineFromQueue(platform, songs, index) {
      if (!songs || !songs.length) return;
      onlineQueue = { platform, songs, index, history: [index] };
      dispatchOnlineSong();
    }
    /** 派发当前 onlineQueue 指向的歌曲到对应平台播放器（不重建队列） */
    function dispatchOnlineSong() {
      if (!onlineQueue) return;
      const { platform, songs, index } = onlineQueue;
      const song = songs[index];
      if (!song) return;
      if (platform === 'netease') playNeteaseSong(song, { fromQueue: true });
      else if (platform === 'qq') playQqSong(song, { fromQueue: true });
      else if (platform === 'kugou') playKugouSong(song, { fromQueue: true });
      else playOfficialSong(platform, song, { fromQueue: true });
    }
    /** 流媒体队列内上一首/下一首（delta: 1 下一首, -1 上一首） */
    function playOnlineStep(delta) {
      const q = onlineQueue;
      if (!q || !q.songs.length) return;
      if (delta > 0) {
        let target;
        if (playMode === 'shuffle' && q.songs.length > 1) {
          do { target = Math.floor(Math.random() * q.songs.length); } while (target === q.index);
        } else {
          target = (q.index + 1) % q.songs.length;
        }
        q.index = target;
        q.history.push(target);
      } else {
        // 有历史则精确回退到上一首；否则按顺序向前（循环）
        if (q.history.length >= 2) {
          q.history.pop(); // 弹出当前
          q.index = q.history[q.history.length - 1];
        } else {
          q.index = (q.index - 1 + q.songs.length) % q.songs.length;
          q.history = [q.index];
        }
      }
      dispatchOnlineSong();
    }

    /** 立即中断当前 HTML5 在线流：停止播放并卸载资源，释放网络连接与解码器（快速切歌时先于新请求执行） */
    function abortCurrentAudioStream() {
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch { /* 无 src 时忽略 */ }
    }

    function updatePlayBtn() {
      // 同步系统媒体会话播放状态（暂停/播放图标）
      if (mediaSession) {
        try { mediaSession.playbackState = isPlaying ? 'playing' : 'paused'; } catch { /* ignore */ }
      }
      if (isPlaying) {
        playIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        fsPlayIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        playBtn.title = '暂停';
        fsPlayBtn.title = '暂停';
      } else {
        playIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        fsPlayIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        playBtn.title = '播放';
        fsPlayBtn.title = '播放';
      }
      updateMvBarPlayBtn();
      player.emitState(isPlaying, { source: activeOfficialSource || 'local' });
    }

    function updateModeBtn() {
      const paths = {
        list: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
        single: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
        shuffle: '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
      };
      modeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[playMode] || paths.list}</svg>`;
      modeBtn.title = playMode === 'list' ? '列表循环' : playMode === 'single' ? '单曲循环' : '随机播放';
      shuffleBtn.classList.toggle('active', playMode === 'shuffle');
      updateShuffleScopeUI();
    }

    /** 随机范围徽标 / 提示 */
    const SCOPE_META = {
      all: { badge: '', title: '全部歌曲' },
      album: { badge: 'A', title: '同专辑' },
      artist: { badge: 'R', title: '同艺术家' },
    };
    function updateShuffleScopeUI() {
      const meta = SCOPE_META[shuffleScope] || SCOPE_META.all;
      const badge = $('shuffle-scope-badge');
      if (badge) {
        badge.textContent = meta.badge;
        shuffleBtn.classList.toggle('scoped', !!meta.badge && playMode === 'shuffle');
      }
      shuffleBtn.title = playMode === 'shuffle'
        ? `随机播放（当前范围：${meta.title}；右键切换）`
        : '随机播放（右键切换随机范围：全部/专辑/艺术家）';
      try { store.setItem('msp-shuffle-scope', shuffleScope); } catch { /* ignore */ }
      // Gapless 预载只对"列表循环"的确定性下一首有意义，随机下一首无法提前知道 → 重预载
      if (engineActive) preloadNextIntoEngine();
    }
    function cycleShuffleScope() {
      shuffleScope = shuffleScope === 'all' ? 'album' : shuffleScope === 'album' ? 'artist' : 'all';
      updateShuffleScopeUI();
    }

    // ── 音量（底部栏与全屏共用同一状态） ──
    function volumeIconPaths(vol, muted) {
      const m = (muted === undefined) ? (isMuted || audio.volume === 0) : !!muted;
      const v = (vol === undefined) ? audio.volume : vol;
      if (m || v === 0) {
        return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>';
      } else if (v < 0.5) {
        return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>';
      }
      return '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>';
    }

    function updateVolume() {
      audio.volume = parseFloat(volumeSlider.value);
      if (activeOfficialSource === 'youtube' && youtubePlayer?.setVolume)
        youtubePlayer.setVolume(Math.round(Number(volumeSlider.value) * 100));
      if (activeOfficialSource === 'spotify')
        electronAPI.spotifyControl('volume', isMuted ? 0 : Number(volumeSlider.value)).catch(() => {});
      const paths = volumeIconPaths();
      volumeIcon.innerHTML = paths;
      fsVolumeIcon.innerHTML = paths;
      muteBtn.classList.toggle('active', isMuted);
      fsMuteBtn.classList.toggle('active', isMuted);
      muteBtn.title = isMuted ? '取消静音' : '静音';
      fsMuteBtn.title = isMuted ? '取消静音' : '静音';
      updateMvBarVolume();
    }

    function toggleMute() {
      isMuted = !isMuted;
      audio.muted = isMuted;
      if (activeOfficialSource === 'youtube' && youtubePlayer) {
        if (isMuted) youtubePlayer.mute(); else youtubePlayer.unMute();
      }
      updateVolume();
      // 引擎播放时同步静音到 mpv（独占输出下 HTML5 muted 无效）
      if (engineActive && electronAPI.engineMute) electronAPI.engineMute(isMuted).catch(() => {});
    }

    /** 任一音量滑块拖动时：同步另一滑块，静音状态下调高音量自动取消静音 */
    function onVolumeInput(sourceEl) {
      const val = parseFloat(sourceEl.value);
      const wasMuted = isMuted;
      volumeSlider.value = val;
      fsVolumeSlider.value = val;
      fsMvBarVolume.value = val;
      if (isMuted && val > 0) {
        isMuted = false;
        audio.muted = false;
      }
      updateVolume();
      if (!engineActive) return;
      // 引擎播放时走软件音量（独占模式下系统音量失效）
      if (bpCfg.softvol) {
        electronAPI.engineVolume(val * 100).catch(() => {});
      }
      // 静音状态翻转时同步到 mpv
      if (wasMuted !== isMuted && electronAPI.engineMute) {
        electronAPI.engineMute(isMuted).catch(() => {});
      }
    }

    // ── MV 底部控制条 ──
    let mvVideoMode = false; // 独立 bilibili 视频模式（有声、独立时间轴）；false=歌曲静音 MV
    /** 同步 MV 条播放/暂停图标与标题（视频模式跟随视频元素，歌曲模式跟随主播放器） */
    function updateMvBarPlayBtn() {
      if (!fsMvBarPlayIcon) return;
      const playing = mvVideoMode ? !fsMvVideo.paused : isPlaying;
      if (playing) {
        fsMvBarPlayIcon.innerHTML = '<path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>';
        fsMvBarPlay.title = '暂停';
      } else {
        fsMvBarPlayIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        fsMvBarPlay.title = '播放';
      }
    }
    /** 同步 MV 条音量状态（视频模式跟随视频元素） */
    function updateMvBarVolume() {
      if (!fsMvBarVolume) return;
      if (mvVideoMode) { updateMvBarVideoVolume(); return; }
      fsMvBarVolume.value = volumeSlider.value;
      fsMvBarVolumeIcon.innerHTML = volumeIconPaths();
      fsMvBarMute.classList.toggle('active', isMuted);
      fsMvBarMute.title = isMuted ? '取消静音' : '静音';
    }
    /** 同步 MV 条收藏状态（本地/流媒体统一处理） */
    function updateMvBarFav() {
      updateCurrentFavUI();
    }
    /** 显示 MV 控制条 */
    function showMvBar() {
      if (!fsMvBar) return;
      fsMvBar.classList.add('mv-animating');
      fsMvBar.classList.add('show');
      updateMvBarPlayBtn();
      updateMvBarVolume();
      updateMvBarFav();
      clearTimeout(showMvBar._t);
      showMvBar._t = setTimeout(() => fsMvBar.classList.remove('mv-animating'), Math.round(920 / fsAnimSpeed));
    }
    /** 隐藏 MV 控制条 */
    function hideMvBar() {
      if (!fsMvBar) return;
      fsMvBar.classList.add('mv-animating');
      fsMvBar.classList.remove('show');
      clearTimeout(hideMvBar._t);
      hideMvBar._t = setTimeout(() => fsMvBar.classList.remove('mv-animating'), Math.round(600 / fsAnimSpeed));
    }

    // ── MV 候选选择面板（手动挑选 B站 搜索到的 MV） ──
    let mvPickerCache = null;        // { key, results, keyword } 当前歌曲的搜索结果缓存
    let mvPickerSearchSeq = 0;       // 面板搜索代际令牌
    let mvPickingBvid = null;        // 正在加载的候选 bvid（行内 spinner）
    let mvPickerKeyword = '';        // 最近一次实际搜索的关键词（回填搜索框）
    const mvFailedMap = Object.create(null); // bvid -> 失败原因（本搜索周期内）
    const MV_SEARCH_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    const MV_PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const MV_CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    const MV_WARN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

    function closeMvPicker() {
      if (!fsMvPicker) return;
      fsMvPicker.classList.remove('show');
      fsMvPickerScrim.classList.remove('show');
    }

    /** B站播放量格式化：12345 → 1.2万播放，亿级同理 */
    function fmtBiliPlay(n) {
      n = Number(n);
      if (!Number.isFinite(n) || n <= 0) return '';
      if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿播放';
      if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万播放';
      return n + ' 播放';
    }

    /** 打开面板：优先展示当前歌曲缓存的候选，否则现场搜索 */
    function openMvPicker(opts = {}) {
      if (!fsMvPicker) return;
      fsMvPicker.classList.add('show');
      fsMvPickerScrim.classList.add('show');
      const key = currentSongMvKey();
      if (!opts.forceRefresh && mvPickerCache && mvPickerCache.key === key) {
        if (fsMvPickerInput) fsMvPickerInput.value = mvPickerCache.keyword || '';
        renderMvPickerResults(mvPickerCache.results, { keyword: mvPickerCache.keyword, ...opts });
      } else {
        doMvPickerSearch(opts);
      }
    }

    /** 按当前歌曲自动搜索候选（两组关键词并发合并） */
    async function doMvPickerSearch(opts = {}) {
      const seq = ++mvPickerSearchSeq;
      for (const k in mvFailedMap) delete mvFailedMap[k];
      mvPickingBvid = null;
      const title = (fsSongTitle.textContent || '').trim();
      const artist = (fsSongArtist.textContent || '').trim();
      if (!title || title === '—') {
        if (fsMvPickerInput) fsMvPickerInput.value = '';
        renderMvPickerMessage('请先播放一首歌曲');
        return;
      }
      const keyword = `${title} ${artist} MV`;
      mvPickerKeyword = keyword;
      if (fsMvPickerInput) fsMvPickerInput.value = keyword;
      renderMvPickerLoading();
      try {
        const results = await searchMvCandidates(title, artist);
        if (seq !== mvPickerSearchSeq) return;
        mvPickerCache = { key: `${title}|${artist}`, results, keyword };
        renderMvPickerResults(results, { keyword, ...opts });
      } catch (e) {
        if (seq !== mvPickerSearchSeq) return;
        renderMvPickerResults([], { keyword, error: '搜索失败：' + (e.message || e) });
      }
    }

    /** 用户手动输入关键词搜索（完全按用户输入，保留 B站 默认排序，不再二次评分） */
    async function doMvPickerCustomSearch(keyword) {
      const kw = (keyword || '').trim();
      if (!kw) return;
      const seq = ++mvPickerSearchSeq;
      for (const k in mvFailedMap) delete mvFailedMap[k];
      mvPickingBvid = null;
      mvPickerKeyword = kw;
      if (fsMvPickerInput) fsMvPickerInput.value = kw;
      renderMvPickerLoading();
      try {
        const results = await electronAPI.bilibiliSearch(kw);
        if (seq !== mvPickerSearchSeq) return;
        const list = Array.isArray(results) ? results : [];
        mvPickerCache = { key: currentSongMvKey(), results: list, keyword: kw };
        renderMvPickerResults(list, { keyword: kw });
      } catch (e) {
        if (seq !== mvPickerSearchSeq) return;
        renderMvPickerResults([], { keyword: kw, error: '搜索失败：' + (e.message || e) });
      }
    }

    function setMvRowPicking(bvid, on) {
      if (on) mvPickingBvid = bvid;
      else if (mvPickingBvid === bvid) mvPickingBvid = null;
      refreshMvRowState(bvid);
    }

    function setMvRowFailed(bvid, reason) {
      mvFailedMap[bvid] = reason || '加载失败';
      refreshMvRowState(bvid);
    }

    /** 计算某行右侧状态图标 HTML */
    function mvRowStateHtml(bvid) {
      if (mvPickingBvid === bvid) return '<div class="mv-pick-spin"></div>';
      const isCur = !!(currentMvVid && currentMvVid.bvid === bvid);
      if (!isCur && mvFailedMap[bvid]) return MV_WARN_SVG;
      if (isCur) return MV_CHECK_SVG;
      return MV_PLAY_SVG;
    }

    /** 局部刷新某行的选中/加载/失败状态（不重建列表，不滚动） */
    function refreshMvRowState(bvid) {
      if (!fsMvPickerList) return;
      fsMvPickerList.querySelectorAll('.mv-pick-row').forEach((row) => {
        if (row.dataset.bvid !== bvid) return;
        const isCur = !!(currentMvVid && currentMvVid.bvid === bvid);
        const picking = mvPickingBvid === bvid;
        const failed = !picking && !isCur && !!mvFailedMap[bvid];
        row.classList.toggle('picking', picking);
        row.classList.toggle('current', isCur);
        row.classList.toggle('failed', failed);
        row.title = failed ? (mvFailedMap[bvid] || '') : '';
        const st = row.querySelector('.mv-pick-state');
        if (st) st.innerHTML = mvRowStateHtml(bvid);
      });
    }

    function renderMvPickerLoading() {
      fsMvPickerList.innerHTML =
        '<div class="mv-pick-msg"><div class="mv-pick-spin"></div><div>正在搜索 B站 MV…</div></div>';
    }

    function renderMvPickerMessage(text) {
      fsMvPickerList.innerHTML = '';
      const msg = document.createElement('div');
      msg.className = 'mv-pick-msg';
      const t = document.createElement('div');
      t.textContent = text;
      msg.appendChild(t);
      fsMvPickerList.appendChild(msg);
    }

    /**
     * 构造大号搜索栏（空结果/错误时替代高亮提示条）：
     * 自动聚焦并选中文字，回车即按用户输入搜索 B站
     */
    function buildMvPickerSearchbar(keyword, hint, isError, focusAndSelect) {
      const wrap = document.createDocumentFragment();
      const bar = document.createElement('div');
      bar.className = 'mv-pick-searchbar' + (isError ? ' error' : '');
      bar.insertAdjacentHTML('afterbegin', MV_SEARCH_ICON_SVG);
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = '输入关键词搜索 B站 MV，回车搜索';
      input.value = keyword || '';
      input.spellcheck = false;
      bar.appendChild(input);
      const submit = () => {
        const kw = input.value.trim();
        if (!kw) {
          bar.classList.add('error');
          setTimeout(() => bar.classList.remove('error'), 900);
          input.focus();
          return;
        }
        doMvPickerCustomSearch(kw);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        if (e.key === 'Escape') { e.stopPropagation(); closeMvPicker(); }
      });
      wrap.appendChild(bar);
      if (hint) {
        const h = document.createElement('div');
        h.className = 'mv-pick-hint';
        h.textContent = hint;
        wrap.appendChild(h);
      }
      // 等元素进 DOM 后再聚焦选中
      if (focusAndSelect !== false) {
        requestAnimationFrame(() => { try { input.focus(); input.select(); } catch (e) { } });
      }
      return wrap;
    }

    function renderMvPickerResults(results, opts = {}) {
      fsMvPickerList.innerHTML = '';
      const kw = opts.keyword || mvPickerKeyword || '';
      if (!results || !results.length) {
        // 没有结果：高亮栏直接变成搜索框，用户可自行输入关键词（右上角刷新按钮仍可按歌曲重新搜）
        const hint = opts.error
          ? opts.error
          : (opts.notice || '没有找到符合条件的 MV，换个关键词试试，或点右上角按歌曲重新搜索');
        fsMvPickerList.appendChild(buildMvPickerSearchbar(kw, hint, !!opts.error, true));
        return;
      }
      if (opts.error || opts.notice) {
        // 播放报错但列表有候选：顶部保留提示条，另外给一条可直接编辑的搜索栏
        const n = document.createElement('div');
        n.className = 'mv-pick-notice' + (opts.error ? ' error' : '');
        n.textContent = opts.error || opts.notice;
        fsMvPickerList.appendChild(n);
      }
      results.forEach((v, idx) => fsMvPickerList.appendChild(buildMvPickRow(v, idx)));
    }

    /** 构造一条候选视频行 */
    function buildMvPickRow(v, idx) {
      const row = document.createElement('div');
      row.className = 'mv-pick-row';
      row.dataset.bvid = v.bvid;

      // 封面（主进程 webRequest 已为 hdslb.com 注入 Referer，直接 https 即可）
      const cover = document.createElement('img');
      cover.className = 'mv-pick-cover';
      cover.alt = '';
      if (v.cover) cover.src = v.cover;
      cover.addEventListener('error', () => { cover.style.visibility = 'hidden'; });
      cover.addEventListener('load', () => { cover.style.visibility = ''; });
      row.appendChild(cover);

      const info = document.createElement('div');
      info.className = 'mv-pick-info';
      const name = document.createElement('div');
      name.className = 'mv-pick-name';
      name.textContent = v.title || v.bvid;
      info.appendChild(name);

      const meta = document.createElement('div');
      meta.className = 'mv-pick-meta';
      const metaParts = [];
      if (v.author) metaParts.push(v.author);
      if (v.duration) metaParts.push(v.duration);
      const plays = fmtBiliPlay(v.play);
      if (plays) metaParts.push(plays);
      metaParts.forEach((p, i) => {
        if (i) {
          const dot = document.createElement('span');
          dot.className = 'mv-pick-dot';
          dot.textContent = '·';
          meta.appendChild(dot);
        }
        const s = document.createElement('span');
        s.textContent = p;
        meta.appendChild(s);
      });
      info.appendChild(meta);
      row.appendChild(info);

      // 标签：首选“推荐”，其余标官方/二创，帮助判断
      const isOfficial = /官方|official|mv|超清|4k|1080/i.test(v.title || '');
      const isDerivative = /翻唱|cover|live|现场|剪辑|混剪|reaction|鬼畜|搞笑|二创/i.test(v.title || '');
      const tagWrap = document.createElement('div');
      tagWrap.className = 'mv-pick-tags';
      const addTag = (text, accent) => {
        const tg = document.createElement('span');
        tg.className = 'mv-pick-tag' + (accent ? ' accent' : '');
        tg.textContent = text;
        tagWrap.appendChild(tg);
      };
      if (idx === 0) addTag('推荐', true);
      else if (isOfficial) addTag('官方', false);
      if (isDerivative) addTag('二创', false);
      if (tagWrap.children.length) row.appendChild(tagWrap);

      const state = document.createElement('div');
      state.className = 'mv-pick-state';
      state.innerHTML = mvRowStateHtml(v.bvid);
      row.appendChild(state);

      row.addEventListener('click', () => {
        if (mvPickingBvid) return; // 加载中禁止连点，避免竞态
        if (currentMvVid && currentMvVid.bvid === v.bvid &&
            fsMvVideo.classList.contains('show') && fsMvVideo.readyState > 0) {
          closeMvPicker(); // 已在播放这一支，直接收起面板
          return;
        }
        for (const k in mvFailedMap) delete mvFailedMap[k];
        loadAndPlayMv(v).catch((e) => console.warn('MV 换源失败', e));
      });
      return row;
    }

    // ════════════════════════════════════════════════════════════
    // bilibili 独立视频：侧边栏视频视图（每日推荐 + 搜索）+ 有声播放
    // ════════════════════════════════════════════════════════════
    const biliGrid = $('bili-grid');
    const biliSectionTitle = $('bili-section-title');
    const biliSearchInput = $('bili-search-input');
    const biliBackRec = $('bili-back-rec');
    const biliRefreshBtn = $('bili-refresh-btn');
    const fsVideoChipTitle = $('fs-video-chip-title');
    const fsVideoChipAuthor = $('fs-video-chip-author');
    const fsVideoMsg = $('fs-video-msg');
    const fsVideoMsgText = $('fs-video-msg-text');
    const fsVideoMsgBack = $('fs-video-msg-back');
    const vstatViewNum = $('vstat-view-num');
    const vstatLikeNum = $('vstat-like-num');
    const vstatCoinNum = $('vstat-coin-num');

    /** 紧凑数字：103.5万 / 1.2亿（不带文字后缀，图标已表义） */
    function fmtBiliNum(n) {
      n = Number(n);
      if (!Number.isFinite(n) || n < 0) return '–';
      if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
      if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
      return String(n);
    }

    /** 更新视频底部播放/点赞/投币数据；stat 缺失时用卡片自带的播放量兜底 */
    function updateVideoStats(stat, fallbackPlay) {
      const s = stat || {};
      vstatViewNum.textContent = fmtBiliNum(s.view != null ? s.view : fallbackPlay);
      vstatLikeNum.textContent = fmtBiliNum(s.like);
      vstatCoinNum.textContent = fmtBiliNum(s.coin);
    }
    function resetVideoStats() {
      vstatViewNum.textContent = '–';
      vstatLikeNum.textContent = '–';
      vstatCoinNum.textContent = '–';
    }

    let biliViewInited = false;
    let biliPopularCache = null;      // 每日推荐会话缓存
    let biliSearchSeq = 0;            // 搜索代际令牌
    let biliRenderedBvids = [];       // 当前网格已展示的 bvid，刷新时传给主进程排除以更换视频
    const biliVideoQueue = { items: [], index: -1 }; // 视频模式下的切集队列

    // ════════════════════════════════════════════════════════════
    // B站用户模块：头像 + 下拉面板
    // ════════════════════════════════════════════════════════════
    const biliAvatarWrap = $('bili-avatar-wrap');
    const biliAvatarImg = $('bili-avatar');
    const biliAvatarLevel = $('bili-avatar-level');
    const biliUserPanel = $('bili-user-panel');
    const biliUserName = $('bili-user-name');
    const biliUserAvatarLg = $('bili-user-avatar-lg');
    const biliLevelIcon = $('bili-level-icon');
    const biliLevelProbe = $('bili-level-probe');
    // 精灵图可用 → 移除兜底态；加载失败 → CSS 胶囊兜底
    biliLevelProbe.addEventListener('load', () => biliLevelIcon.classList.remove('level-fallback'));
    biliLevelProbe.addEventListener('error', () => biliLevelIcon.classList.add('level-fallback'));
    if (biliLevelProbe.complete && biliLevelProbe.naturalWidth > 0) {
      biliLevelIcon.classList.remove('level-fallback');
    }
    const biliExpProgress = $('bili-exp-progress');
    const biliExpText = $('bili-exp-text');
    const biliCoinNum = $('bili-coin-num');
    const biliCreativeStats = $('bili-creative-stats');
    const biliStatPlay = $('bili-stat-play');
    const biliStatLike = $('bili-stat-like');
    const biliStatCoin = $('bili-stat-coin');
    const biliPanelLoginBtn = $('bili-panel-login');

    let biliUserPanelOpen = false;
    let biliUserInfoCache = null;     // 缓存用户信息避免频繁请求
    let biliUserInfoCacheTime = 0;
    const BILI_USER_CACHE_TTL = 60000; // 1分钟缓存

    /** 设置等级贴图（官方精灵图背景位）；等级 n → y = 10 + 36n */
    function setBiliLevelBadge(lv) {
      const n = Math.min(9, Math.max(0, Number(lv) || 0));
      biliLevelIcon.dataset.lv = 'Lv' + n;
      biliLevelIcon.style.backgroundPosition = `-21px -${10 + 36 * n}px`;
    }

    /** 渲染用户信息到面板 */
    function renderBiliUserPanel(info) {
      if (!info || !info.isLogin) {
        biliUserName.textContent = '未登录';
        biliUserAvatarLg.src = '';
        setBiliLevelBadge(0);
        biliExpProgress.style.width = '0%';
        biliExpText.textContent = '0/0';
        biliCoinNum.textContent = '0';
        biliCreativeStats.style.display = 'none';
        biliPanelLoginBtn.style.display = 'inline-block';
        return;
      }
      biliUserName.textContent = info.uname || '—';
      biliUserAvatarLg.src = info.face || '';
      setBiliLevelBadge(info.level);
      // 经验条：currentExp / nextExp
      const cur = info.currentExp || 0;
      const next = info.nextExp || 0;
      const pct = next > 0 ? Math.min(100, (cur / next) * 100) : 0;
      biliExpProgress.style.width = pct + '%';
      biliExpText.textContent = `${cur}/${next}`;
      biliCoinNum.textContent = String(info.money || 0);
      biliPanelLoginBtn.style.display = 'none';
    }

    /** 更新搜索栏头像区域 */
    function updateBiliAvatarUI(info) {
      if (!info || !info.isLogin) {
        biliAvatarWrap.style.display = 'none';
        return;
      }
      biliAvatarWrap.style.display = 'block';
      biliAvatarImg.src = info.face || '';
      biliAvatarLevel.textContent = `Lv${info.level || 0}`;
    }

    /** 加载用户信息（带缓存） */
    async function loadBiliUserInfo(force) {
      const now = Date.now();
      if (!force && biliUserInfoCache && (now - biliUserInfoCacheTime) < BILI_USER_CACHE_TTL) {
        renderBiliUserPanel(biliUserInfoCache);
        updateBiliAvatarUI(biliUserInfoCache);
        return biliUserInfoCache;
      }
      try {
        const info = await electronAPI.bilibiliMyInfo();
        if (info && info.isLogin) {
          biliUserInfoCache = info;
          biliUserInfoCacheTime = now;
          renderBiliUserPanel(info);
          updateBiliAvatarUI(info);
          return info;
        } else {
          biliUserInfoCache = null;
          renderBiliUserPanel({ isLogin: false });
          updateBiliAvatarUI({ isLogin: false });
          return null;
        }
      } catch (e) {
        console.warn('[bili-user] 加载用户信息失败:', e);
        renderBiliUserPanel({ isLogin: false });
        updateBiliAvatarUI({ isLogin: false });
        return null;
      }
    }

    /** 加载创作中心数据 */
    async function loadBiliCreativeStats() {
      try {
        const stats = await electronAPI.bilibiliCreativeStats();
        if (stats) {
          biliStatPlay.textContent = fmtBiliNum(stats.viewCount || 0);
          biliStatLike.textContent = fmtBiliNum(stats.likeCount || 0);
          biliStatCoin.textContent = stats.coinCount == null ? '—' : fmtBiliNum(stats.coinCount);
          biliCreativeStats.style.display = 'grid';
        } else {
          biliCreativeStats.style.display = 'none';
        }
      } catch (e) {
        biliCreativeStats.style.display = 'none';
      }
    }

    /** 打开/关闭用户面板 */
    function openBiliUserPanel() {
      if (biliUserPanelOpen) return;
      biliUserPanelOpen = true;
      biliUserPanel.style.display = 'block';
      loadBiliUserInfo(false);
      loadBiliCreativeStats();
    }
    function closeBiliUserPanel() {
      if (!biliUserPanelOpen) return;
      biliUserPanelOpen = false;
      biliUserPanel.style.display = 'none';
    }

    // 头像点击 → 展开面板
    biliAvatarWrap.addEventListener('click', (e) => {
      e.stopPropagation();
      if (biliUserPanelOpen) closeBiliUserPanel(); else openBiliUserPanel();
    });
    // 面板内点击不冒泡
    biliUserPanel.addEventListener('click', (e) => e.stopPropagation());
    // 点击其他地方关闭面板
    document.addEventListener('click', () => closeBiliUserPanel());

    // 面板内"去登录"按钮
    biliPanelLoginBtn.addEventListener('click', () => {
      closeBiliUserPanel();
      // 跳转到账号管理页
      const accountBtn = document.querySelector('[data-nav="audio"]');
      if (accountBtn) accountBtn.click();
    });

    // 硬币行点击 → 应用内硬币流水页
    $('bili-coin-row').addEventListener('click', async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin) return;
      showCoinLogView();
    });

    // 收藏入口（应用内收藏页）
    $('bili-link-favorite').addEventListener('click', async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin || !info.mid) return;
      showFavView();
    });

    // 创作中心入口（应用内创作中心）
    $('bili-link-creative').addEventListener('click', async () => {
      const info = biliUserInfoCache;
      if (!info || !info.isLogin || !info.mid) return;
      showCreativeView();
    });

    /** 进入 bilibili 视图时刷新用户头像 */
    async function refreshBiliAvatarOnEnter() {
      try {
        const st = await electronAPI.bilibiliStatus();
        if (st.loggedIn) {
          loadBiliUserInfo(false);
        } else {
          updateBiliAvatarUI({ isLogin: false });
        }
      } catch (e) { updateBiliAvatarUI({ isLogin: false }); }
    }

    // ════════════════════════════════════════════════════════════
    // 应用内功能模块：创作中心 / 硬币流水 / 我的收藏
    // ════════════════════════════════════════════════════════════

    // ── 轻提示 ──
    const appToast = $('app-toast');
    let toastTimer = 0;
    function showToast(msg, ms = 2000) {
      appToast.textContent = msg;
      appToast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => appToast.classList.remove('show'), ms);
    }

    // ── 视图引用 ──
    const bcView = $('bili-creative-view');
    const clView = $('bili-coinlog-view');
    const fvView = $('bili-fav-view');

    // ── 工具：秒 → h:mm:ss；时间戳 → YYYY-MM-DD；时间戳 → 日期时间 ──
    function secToHMS(s) {
      s = Math.max(0, Math.floor(Number(s) || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const x = s % 60;
      const ss = String(x).padStart(2, '0');
      if (h) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
      return `${m}:${ss}`;
    }
    function tsDate(ts) {
      if (!ts) return '';
      const d = new Date(ts * 1000);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    /** 通用分页器：buildPager(el,{page,total,pageSize,onChange}) */
    function buildPager(el, { page, total, pageSize, onChange }) {
      el.innerHTML = '';
      const totalPages = Math.max(1, Math.ceil((total || 0) / pageSize));
      const prev = document.createElement('button');
      prev.type = 'button'; prev.textContent = '上一页'; prev.disabled = page <= 1;
      const info = document.createElement('span');
      info.className = 'bili-pager-info';
      info.textContent = `${page} / ${totalPages}`;
      const next = document.createElement('button');
      next.type = 'button'; next.textContent = '下一页'; next.disabled = page >= totalPages;
      prev.addEventListener('click', () => onChange(page - 1));
      next.addEventListener('click', () => onChange(page + 1));
      el.append(prev, info, next);
    }

    /** 统一的"加载失败/空"态渲染 */
    function moduleMessage(el, html) {
      el.innerHTML = `<div class="bili-module-empty">${html}</div>`;
    }

    // ════════════════════════════════════════════════════════════
    // 创作中心
    // ════════════════════════════════════════════════════════════
    const bcTodayRow = $('bc-today-row');
    const bcTotalRow = $('bc-total-row');
    const bcToolsEl = $('bc-tools');
    const bcWorksList = $('bc-works-list');
    const bcWorksCount = $('bc-works-count');
    const bcPagerEl = $('bc-pager');
    let bcPn = 1;
    let bcWorksItems = [];

    // KPI 定义：键 / 标签 / 主题色 / 图标
    const BC_KPI = [
      { key: 'view', label: '播放量', color: '#23ade5', svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' },
      { key: 'like', label: '点赞', color: '#fb7299', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>' },
      { key: 'coin', label: '投币', color: '#f5a623', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.2 9.6c0-1 1.2-1.7 2.8-1.7s2.8.7 2.8 1.7-1.3 1.6-2.8 1.6-2.8.6-2.8 1.6 1.2 1.7 2.8 1.7 2.8-.7 2.8-1.7"/></svg>' },
      { key: 'fan', label: '粉丝', color: '#10b981', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>' },
    ];

    function bcKpiCard(def, val) {
      const shown = val == null ? '—' : fmtBiliNum(val);
      return `<div class="bc-kpi-card">
        <div class="bc-kpi-icon" style="background:${def.color}">${def.svg}</div>
        <div><div class="bc-kpi-num">${shown}</div><div class="bc-kpi-label">${def.label}</div></div>
      </div>`;
    }

    async function renderBcKpi() {
      bcTodayRow.innerHTML = '';
      bcTotalRow.innerHTML = '';
      const stats = await electronAPI.bilibiliCreativeStats();
      if (!stats) {
        moduleMessage(bcTodayRow, '统计数据加载失败');
        moduleMessage(bcTotalRow, '统计数据加载失败');
        return;
      }
      const t = stats.today || {};
      bcTodayRow.innerHTML = BC_KPI.map((d) => bcKpiCard(d, t[d.key])).join('');
      bcTotalRow.innerHTML = BC_KPI.map((d) => bcKpiCard(d, stats[d.key + 'Count'])).join('');
    }

    // 创作工具入口（投稿类能力在应用内仅作入口提示，不跳外部浏览器）
    const BC_TOOLS = [
      { label: '视频投稿', tip: '视频投稿请在B站网页端创作中心完成', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>' },
      { label: '专栏投稿', tip: '专栏投稿请在B站网页端创作中心完成', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>' },
      { label: '音频投稿', tip: '音频投稿请在B站网页端创作中心完成', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>' },
      { label: '素材管理', tip: '素材管理请在B站网页端创作中心完成', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>' },
      { label: '互动管理', tip: '互动管理请在B站网页端创作中心完成', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
      { label: '数据中心', tip: '数据中心即本页的数据看板', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>' },
    ];
    function renderBcTools() {
      bcToolsEl.innerHTML = BC_TOOLS.map((t, i) =>
        `<div class="bc-tool-item" data-i="${i}">${t.svg}<span>${t.label}</span></div>`).join('');
    }
    bcToolsEl.addEventListener('click', (e) => {
      const item = e.target.closest('.bc-tool-item');
      if (!item) return;
      const t = BC_TOOLS[Number(item.dataset.i)];
      if (t.label === '数据中心') { bcView.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      showToast(t.tip);
    });

    // 作品行：小图标定义
    const BC_WSTAT = [
      { key: 'view', svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' },
      { key: 'danmaku', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
      { key: 'reply', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>' },
      { key: 'like', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>' },
      { key: 'coin', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.2 9.6c0-1 1.2-1.7 2.8-1.7s2.8.7 2.8 1.7-1.3 1.6-2.8 1.6-2.8.6-2.8 1.6 1.2 1.7 2.8 1.7 2.8-.7 2.8-1.7"/></svg>' },
      { key: 'favorite', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>' },
      { key: 'share', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>' },
    ];

    async function renderBcWorks(pn) {
      bcPn = pn;
      bcWorksList.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>正在加载作品…</div>';
      const r = await electronAPI.bilibiliCreativeWorks(pn, 10);
      if (!r) { moduleMessage(bcWorksList, '作品列表加载失败'); bcPagerEl.innerHTML = ''; bcWorksCount.textContent = ''; return; }
      bcWorksItems = r.items || [];
      bcWorksCount.textContent = `共 ${r.page.count} 个作品`;
      if (!bcWorksItems.length) { moduleMessage(bcWorksList, '还没有已发布的作品'); bcPagerEl.innerHTML = ''; return; }

      bcWorksList.innerHTML = bcWorksItems.map((w) => {
        const stats = BC_WSTAT.map((d) =>
          `<span title="${d.key}">${d.svg}${fmtBiliNum(w.stat[d.key])}</span>`).join('');
        return `<div class="bc-work-row" data-bvid="${w.bvid}">
          <img class="bc-work-cover" src="${escapeHtml(w.cover)}" alt="" loading="lazy">
          <div class="bc-work-main">
            <div class="bc-work-title">${escapeHtml(w.title)}<span class="bc-work-state">${escapeHtml(w.state)}</span></div>
            <div class="bc-work-stats">${stats}</div>
          </div>
          <div class="bc-work-date">${tsDate(w.ptime)}</div>
        </div>`;
      }).join('');

      buildPager(bcPagerEl, { page: r.page.pn, total: r.page.count, pageSize: r.page.ps, onChange: renderBcWorks });
    }

    // 点击作品行 → 直接播放我的作品
    bcWorksList.addEventListener('click', (e) => {
      const row = e.target.closest('.bc-work-row');
      if (!row) return;
      const w = bcWorksItems.find((x) => x.bvid === row.dataset.bvid);
      if (!w) return;
      const playable = bcWorkToPlayable(w);
      playBiliVideo(playable, {
        items: bcWorksItems.map(bcWorkToPlayable),
        index: bcWorksItems.indexOf(w),
      }).catch((err) => console.warn('播放作品失败', err));
    });
    function bcWorkToPlayable(w) {
      return {
        aid: w.aid, bvid: w.bvid, title: w.title, cover: w.cover,
        author: '（我的作品）', duration: secToHMS(w.duration),
      };
    }

    function showCreativeView() {
      allViews.forEach((v) => (v.style.display = 'none'));
      bcView.style.display = 'flex';
      setActiveNav('bili');
      renderBcKpi();
      if (!bcToolsEl.children.length) renderBcTools();
      renderBcWorks(1);
    }

    // ════════════════════════════════════════════════════════════
    // 硬币流水
    // ════════════════════════════════════════════════════════════
    const clBalance = $('cl-balance');
    const clIncomeCount = $('cl-income-count');
    const clExpenseCount = $('cl-expense-count');
    const clList = $('cl-list');
    const clPagerEl = $('cl-pager');
    let clPn = 1;
    let clFilter = 'all';
    let clRows = [];
    const CL_PAGE_SIZE = 20;

    function renderClRows() {
      const rows = clRows.filter((r) =>
        clFilter === 'all' ? true : clFilter === 'in' ? r.delta > 0 : r.delta < 0);
      if (!rows.length) { moduleMessage(clList, '当前筛选下没有记录'); return; }
      clList.innerHTML = rows.map((r) => {
        const plus = r.delta >= 0;
        return `<div class="cl-row">
          <div class="cl-row-main">
            <span class="cl-row-time">${escapeHtml(r.time)}</span>
            <span class="cl-row-reason">${escapeHtml(r.reason)}</span>
            <span class="cl-row-delta ${plus ? 'plus' : 'minus'}">${plus ? '+' : ''}${r.delta}</span>
          </div>
          <div class="cl-row-detail">
            流水时间：${escapeHtml(r.time)}<br>
            变动原因：${escapeHtml(r.reason)}<br>
            变动数量：${plus ? '+' : ''}${r.delta} 枚硬币（${plus ? '收入' : '支出'}）
          </div>
        </div>`;
      }).join('');
    }

    async function renderCoinLog(pn) {
      clPn = pn;
      clList.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>正在加载流水…</div>';

      // 余额：优先缓存的用户信息
      clBalance.textContent = biliUserInfoCache && biliUserInfoCache.money != null
        ? String(biliUserInfoCache.money) : '—';

      const r = await electronAPI.bilibiliCoinLog(pn, CL_PAGE_SIZE);
      if (!r) { moduleMessage(clList, '流水加载失败'); clPagerEl.innerHTML = ''; return; }
      clRows = r.list || [];
      clIncomeCount.textContent = clRows.filter((x) => x.delta > 0).length;
      clExpenseCount.textContent = clRows.filter((x) => x.delta < 0).length;
      renderClRows();
      buildPager(clPagerEl, { page: pn, total: r.count, pageSize: CL_PAGE_SIZE, onChange: renderCoinLog });
    }

    // 行点击 → 展开流水详情
    clList.addEventListener('click', (e) => {
      const row = e.target.closest('.cl-row');
      if (row) row.classList.toggle('expanded');
    });
    // 筛选切换
    document.querySelectorAll('.cl-tabs .history-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.cl-tabs .history-chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        clFilter = btn.dataset.f;
        renderClRows();
      });
    });

    function showCoinLogView() {
      allViews.forEach((v) => (v.style.display = 'none'));
      clView.style.display = 'flex';
      setActiveNav('bili');
      renderCoinLog(1);
    }

    // ════════════════════════════════════════════════════════════
    // 我的收藏
    // ════════════════════════════════════════════════════════════
    const fvFolderSelect = $('fv-folder-select');
    const fvSortSelect = $('fv-sort-select');
    const fvGrid = $('fv-grid');
    const fvPagerEl = $('fv-pager');
    const fvCount = $('fv-count');
    let fvFolders = [];
    let fvFolderId = null;
    let fvPn = 1;
    let fvOrder = 'mtime';
    let fvItems = [];
    const FV_PAGE_SIZE = 12;

    async function initFvFolders() {
      fvFolders = (await electronAPI.bilibiliFavorites()) || [];
      fvFolderSelect.innerHTML = fvFolders.map((f) =>
        `<option value="${f.id}">${escapeHtml(f.title)}（${f.count}）</option>`).join('');
      if (!fvFolderId || !fvFolders.some((f) => f.id === fvFolderId)) {
        fvFolderId = fvFolders[0] ? fvFolders[0].id : null;
      }
      fvFolderSelect.value = fvFolderId;
    }

    function favToPlayable(v) {
      return {
        aid: v.aid, bvid: v.bvid, title: v.title, cover: v.cover,
        author: v.upName, duration: secToHMS(v.duration),
      };
    }

    /** 构建收藏卡片：封面/徽标/标题/UP + 收藏时间 + 移除按钮 */
    function buildFavCard(v, idx) {
      const card = document.createElement('div');
      card.className = 'bili-card';

      const cover = document.createElement('div');
      cover.className = 'bili-card-cover';
      const img = document.createElement('img');
      img.loading = 'lazy'; img.alt = '';
      if (v.cover) img.src = v.cover;
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      cover.appendChild(img);

      // 移除按钮
      const rm = document.createElement('div');
      rm.className = 'bili-card-remove';
      rm.title = '取消收藏';
      rm.dataset.aid = v.aid;
      rm.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
      cover.appendChild(rm);

      // 播放遮罩
      const play = document.createElement('div');
      play.className = 'bili-card-play';
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
      cover.appendChild(play);

      // 徽标：播放量 + 时长
      const badges = document.createElement('div');
      badges.className = 'bili-card-badges';
      const pb = document.createElement('span');
      pb.className = 'bili-card-badge';
      pb.textContent = fmtBiliNum(v.play);
      badges.appendChild(pb);
      if (v.duration) {
        const db2 = document.createElement('span');
        db2.className = 'bili-card-badge';
        db2.textContent = secToHMS(v.duration);
        badges.appendChild(db2);
      }
      cover.appendChild(badges);
      card.appendChild(cover);

      const title = document.createElement('div');
      title.className = 'bili-card-title';
      title.textContent = v.title || v.bvid;
      card.appendChild(title);

      const meta = document.createElement('div');
      meta.className = 'bili-card-meta fv-card-meta';
      meta.innerHTML = `<span>UP · ${escapeHtml(v.upName || '')}</span><span class="fv-fav-time">收藏于 ${tsDate(v.favTime)}</span>`;
      card.appendChild(meta);

      // 移除按钮：独立事件，不触发卡片播放
      rm.addEventListener('click', async (e) => {
        e.stopPropagation();
        rm.style.pointerEvents = 'none';
        const ok = await electronAPI.bilibiliFavRemove(v.aid, fvFolderId);
        if (ok) {
          showToast('已取消收藏');
          renderFavGrid(fvPn);
        } else {
          rm.style.pointerEvents = '';
          showToast('操作失败，请稍后再试');
        }
      });

      card.addEventListener('click', () => {
        playBiliVideo(favToPlayable(v), {
          items: fvItems.map(favToPlayable), index: idx,
        }).catch((err) => console.warn('播放收藏视频失败', err));
      });
      return card;
    }

    async function renderFavGrid(pn) {
      fvPn = pn;
      fvGrid.innerHTML = '<div class="bili-module-empty"><div class="mv-pick-spin"></div>正在加载…</div>';
      const r = await electronAPI.bilibiliFavList(fvFolderId, pn, FV_PAGE_SIZE, fvOrder);
      if (!r) { moduleMessage(fvGrid, '收藏内容加载失败'); fvPagerEl.innerHTML = ''; fvCount.textContent = ''; return; }
      fvItems = r.items || [];
      fvCount.textContent = r.total != null ? `共 ${r.total} 个视频` : '';
      fvGrid.innerHTML = '';
      if (!fvItems.length) {
        moduleMessage(fvGrid, '该收藏夹还没有内容，去 bilibili 主页发现喜欢的视频吧');
        fvPagerEl.innerHTML = '';
        return;
      }
      fvItems.forEach((v, i) => fvGrid.appendChild(buildFavCard(v, i)));
      buildPager(fvPagerEl, { page: pn, total: r.total, pageSize: FV_PAGE_SIZE, onChange: renderFavGrid });
    }

    fvFolderSelect.addEventListener('change', () => {
      fvFolderId = Number(fvFolderSelect.value);
      renderFavGrid(1);
    });
    fvSortSelect.addEventListener('change', () => {
      fvOrder = fvSortSelect.value;
      renderFavGrid(1);
    });

    async function showFavView() {
      allViews.forEach((v) => (v.style.display = 'none'));
      fvView.style.display = 'flex';
      setActiveNav('bili');
      await initFvFolders();
      if (fvFolderId) renderFavGrid(1);
      else moduleMessage(fvGrid, '没有可用的收藏夹');
    }

    // ── 热门/搜索卡片：收藏开关 ──
    let biliDefaultFavId = null;
    async function ensureDefaultFavId() {
      if (biliDefaultFavId) return biliDefaultFavId;
      const folders = (await electronAPI.bilibiliFavorites()) || [];
      const def = folders.find((f) => /默认/.test(f.title)) || folders[0];
      biliDefaultFavId = def ? def.id : null;
      return biliDefaultFavId;
    }
    const FAV_HEART_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';

    function attachCardFavButton(cover, v) {
      if (!v.aid) return; // 无 aid 无法收藏
      const btn = document.createElement('div');
      btn.className = 'bili-card-fav';
      btn.title = '收藏';
      btn.innerHTML = FAV_HEART_SVG;
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const fid = await ensureDefaultFavId();
        if (!fid) { showToast('未找到收藏夹'); return; }
        btn.style.pointerEvents = 'none';
        try {
          if (btn.classList.contains('faved')) {
            const ok = await electronAPI.bilibiliFavRemove(v.aid, fid);
            if (ok) { btn.classList.remove('faved'); btn.title = '收藏'; showToast('已取消收藏'); }
            else showToast('操作失败，请稍后再试');
          } else {
            const ok = await electronAPI.bilibiliFavAdd(v.aid, fid);
            if (ok) { btn.classList.add('faved'); btn.title = '已收藏（点击取消）'; showToast('已加入默认收藏夹'); }
            else showToast('收藏失败，请稍后再试');
          }
        } finally {
          btn.style.pointerEvents = '';
        }
      });
      cover.appendChild(btn);
    }

    // 返回按钮
    $('bc-back-btn').addEventListener('click', () => showBiliView());
    $('cl-back-btn').addEventListener('click', () => showBiliView());
    $('fv-back-btn').addEventListener('click', () => showBiliView());

    /** 居中加载/错误层（spin=true 转圈；error=true 显示退出按钮） */
    function showVideoError(msg, isError) {
      if (!fsVideoMsg) return;
      fsVideoMsgText.textContent = msg || '';
      fsVideoMsg.classList.toggle('error', !!isError);
      fsVideoMsg.classList.add('show');
    }
    function hideVideoError() {
      if (fsVideoMsg) fsVideoMsg.classList.remove('show', 'error');
    }

    /** 进入/退出应用内全屏层（复用全屏歌词层，独立视频在其上播放） */
    function enterFsLayer() {
      if (isFullscreen) return;
      isFullscreen = true;
      fsLyrics.classList.remove('fs-leaving');
      fsLyrics.classList.add('show');
      fsBtn.classList.add('exit');
      fsBtn.title = '退出全屏';
      resetLyricScroll();
      updateLyricsHighlight();
      if (customBgUrl && isVideoBgUrl(customBgUrl) && fsBgVideo) {
        const p = fsBgVideo.play();
        if (p && p.catch) p.catch(() => {});
      }
      if (appBgVideo && !appBgVideo.paused) appBgVideo.pause();
    }
    function leaveFsLayer() {
      if (!isFullscreen) return;
      isFullscreen = false;
      fsBtn.classList.remove('exit');
      fsBtn.title = '全屏';
      fsLyrics.classList.add('fs-leaving');
      if (appBgVideo && appBgVideo.paused) {
        const p = appBgVideo.play();
        if (p && p.catch) p.catch(() => {});
      }
      if (fsBgVideo && !fsBgVideo.paused) fsBgVideo.pause();
      clearTimeout(leaveFsLayer._t);
      leaveFsLayer._t = setTimeout(() => {
        fsLyrics.classList.remove('show', 'fs-leaving');
      }, Math.round(620 / fsAnimSpeed));
    }

    /** 更新顶部视频信息签 */
    function updateVideoChip(vid) {
      if (!vid) return;
      fsVideoChipTitle.textContent = vid.title || vid.bvid || '';
      fsVideoChipAuthor.textContent = vid.author || '';
    }

    /** 从 bilibili 视图进入视频播放：暂停歌曲 → 打开全屏层 → 有声播放 */
    async function playBiliVideo(vid, queue) {
      if (queue && Array.isArray(queue.items)) {
        biliVideoQueue.items = queue.items;
        biliVideoQueue.index = queue.index;
      }
      // 暂停主播放器（引擎/HTML5 两条通路都走 togglePlay），避免歌曲声和视频声叠加
      if (isPlaying) { try { togglePlay(); } catch (e) { } }
      enterFsLayer();
      mvVideoMode = true;
      mvHiddenByExit = false;
      currentVideoBvid = vid.bvid || null;
      commentForBvid = null; // 新视频需重新拉评论（面板打开时会自动加载）
      fsLyrics.classList.add('video-mode');
      fsLyrics.classList.toggle('danmaku-on', danmakuOn);
      updateVideoChip(vid);
      if (fsMvBarCloseMv) fsMvBarCloseMv.title = '退出视频';
      if (fsMvBarPrev) fsMvBarPrev.title = '上一个视频';
      if (fsMvBarNext) fsMvBarNext.title = '下一个视频';
      showVideoError('正在加载视频…', false);
      const token = ++mvLoadSeq;
      await loadAndPlayMv(vid, { token, withAudio: true });
    }

    /** 视频模式切上/下一个（推荐列表或搜索结果队列） */
    function biliStep(delta) {
      if (!mvVideoMode) return false;
      const q = biliVideoQueue;
      if (!q.items.length) return false;
      const i = q.index + delta;
      if (i < 0 || i >= q.items.length) return false;
      q.index = i;
      const v = q.items[i];
      currentVideoBvid = v.bvid || null;
      commentForBvid = null;
      if (fsCommentPanel.classList.contains('show')) loadComments();
      updateVideoChip(v);
      showVideoError('正在加载视频…', false);
      loadAndPlayMv(v, { withAudio: true }).catch((e) => console.warn('视频切集失败', e));
      return true;
    }

    /** 退出独立视频：销毁流、恢复静音属性、收起全屏层 */
    function exitVideoMode() {
      if (!mvVideoMode) return;
      mvVideoMode = false;
      clearDanmaku();
      closeCommentPanel();
      currentVideoBvid = null;
      commentForBvid = null;
      fsMvBar.classList.remove('user-hidden');
      fsLyrics.classList.remove('danmaku-on');
      resetVideoStats();
      destroyMvPlayback();
      mvLoading = false;
      fsMvBtn.classList.remove('mv-loading');
      fsMvBtn.style.color = '';
      fsLyrics.classList.remove('video-mode', 'mv-mode');
      fsMvVideo.classList.remove('show');
      hideMvBar();
      hideVideoError();
      closeMvPicker();
      fsMvVideo.muted = true; // 还原歌曲 MV 的静音约定
      if (fsMvBarCloseMv) fsMvBarCloseMv.title = '关闭 MV';
      if (fsMvBarPrev) fsMvBarPrev.title = '上一首';
      if (fsMvBarNext) fsMvBarNext.title = '下一首';
      updateMvBarPlayBtn();
      leaveFsLayer();
    }

    // ── 视频元素控制（仅视频模式使用） ──
    function toggleMvVideoPlay() {
      if (fsMvVideo.paused) fsMvVideo.play().catch(() => {});
      else fsMvVideo.pause();
    }
    function toggleMvVideoMute() {
      fsMvVideo.muted = !fsMvVideo.muted;
      if (fsMvVideo.muted) fsMvBarVolume.value = 0;
      else {
        fsMvVideo.volume = 0.8;
        fsMvBarVolume.value = 0.8;
      }
      updateMvBarVideoVolume();
    }
    /** 视频音量图标/滑块/静音按钮 */
    function updateMvBarVideoVolume() {
      if (!fsMvBarVolume) return;
      const v = fsMvVideo.muted ? 0 : fsMvVideo.volume;
      fsMvBarVolume.value = v;
      // 复用主播放器的音量路径图标
      fsMvBarVolumeIcon.innerHTML = volumeIconPaths(v);
      fsMvBarMute.classList.toggle('active', fsMvVideo.muted || v === 0);
      fsMvBarMute.title = (fsMvVideo.muted || v === 0) ? '取消静音' : '静音';
    }
    /** 视频模式下按进度条位置 seek */
    function seekMvVideoOnBar(clientX) {
      const dur = fsMvVideo.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const rect = fsMvBarProgress.getBoundingClientRect();
      let pct = (clientX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct));
      fsMvVideo.currentTime = pct * dur;
      fsMvBarFill.style.width = (pct * 100) + '%';
      fsMvBarCur.textContent = formatTime(pct * dur);
    }
    /** timeupdate：视频进度直接驱动 MV 条 */
    function onMvVideoTimeUpdate() {
      if (!mvVideoMode) return;
      const dur = fsMvVideo.duration;
      const cur = fsMvVideo.currentTime || 0;
      if (Number.isFinite(dur) && dur > 0) {
        fsMvBarFill.style.width = ((cur / dur) * 100) + '%';
        fsMvBarCur.textContent = formatTime(cur);
        fsMvBarTotal.textContent = formatTime(dur);
      }
    }
    let _mvVideoEventsBound = false;
    function bindMvVideoEvents() {
      if (_mvVideoEventsBound) return;
      _mvVideoEventsBound = true;
      ['play', 'pause', 'waiting', 'playing'].forEach((ev) =>
        fsMvVideo.addEventListener(ev, () => { if (mvVideoMode) updateMvBarPlayBtn(); }));
      fsMvVideo.addEventListener('timeupdate', onMvVideoTimeUpdate);
      fsMvVideo.addEventListener('volumechange', () => { if (mvVideoMode) updateMvBarVideoVolume(); });
      fsMvVideo.addEventListener('ended', () => { if (mvVideoMode && !biliStep(1)) updateMvBarPlayBtn(); });
      if (fsVideoMsgBack) fsVideoMsgBack.addEventListener('click', exitVideoMode);
    }

    // ── bilibili 侧边栏视图 ──
    function initBiliView() {
      if (!biliViewInited) {
        biliViewInited = true;
        bindMvVideoEvents();
        biliSearchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); doBiliSearch(biliSearchInput.value); }
        });
        biliBackRec.addEventListener('click', () => showBiliRecommended(true));
        biliRefreshBtn.addEventListener('click', () => showBiliRecommended(true));
      }
      if (!biliPopularCache) showBiliRecommended(false);
      refreshBiliAvatarOnEnter();
    }

    function biliStateEl(html) {
      biliGrid.innerHTML = '';
      const d = document.createElement('div');
      d.className = 'bili-state';
      d.innerHTML = html;
      biliGrid.appendChild(d);
      return d;
    }

    /** 加载每日热门推荐（force=true 强制刷新并转动图标） */
    async function showBiliRecommended(force) {
      biliSectionTitle.textContent = '每日热门推荐';
      biliBackRec.style.display = 'none';
      if (biliPopularCache && !force) { renderBiliGrid(biliPopularCache, 'rec'); return; }
      biliStateEl('<div class="mv-pick-spin"></div><div>正在加载 bilibili 推荐…</div>');
      biliRefreshBtn.classList.add('spinning');
      try {
        // 点刷新（force）时把当前已展示的 bvid 传给主进程排除，保证每次点击都换到新视频；
        // 首次进入不传排除，由主进程随机抽页 + 洗牌返回推荐
        const list = await electronAPI.bilibiliPopular(force ? { exclude: biliRenderedBvids.slice() } : {});
        biliPopularCache = Array.isArray(list) ? list : [];
        if (!biliPopularCache.length) {
          const d = biliStateEl('<div>暂时没有获取到推荐内容</div>');
          const btn = document.createElement('button');
          btn.className = 'bili-retry';
          btn.type = 'button';
          btn.textContent = '重新加载';
          btn.addEventListener('click', () => showBiliRecommended(true));
          d.appendChild(btn);
          return;
        }
        renderBiliGrid(biliPopularCache, 'rec');
      } catch (e) {
        const d = biliStateEl('<div>加载失败：' + (e.message || e) + '</div>');
        const btn = document.createElement('button');
        btn.className = 'bili-retry';
        btn.type = 'button';
        btn.textContent = '重新加载';
        btn.addEventListener('click', () => showBiliRecommended(true));
        d.appendChild(btn);
      } finally {
        biliRefreshBtn.classList.remove('spinning');
      }
    }

    /** 按关键词搜索 bilibili 视频 */
    async function doBiliSearch(keyword) {
      const kw = (keyword || '').trim();
      if (!kw) return;
      const seq = ++biliSearchSeq;
      biliSectionTitle.textContent = '搜索：' + kw;
      biliBackRec.style.display = '';
      biliStateEl('<div class="mv-pick-spin"></div><div>正在搜索…</div>');
      try {
        const list = await electronAPI.bilibiliSearch(kw);
        if (seq !== biliSearchSeq) return;
        const items = Array.isArray(list) ? list : [];
        if (!items.length) {
          biliStateEl('<div>没有找到与「' + escapeHtml(kw) + '」相关的视频</div>');
          return;
        }
        renderBiliGrid(items, 'search');
      } catch (e) {
        if (seq !== biliSearchSeq) return;
        biliStateEl('<div>搜索失败：' + escapeHtml(e.message || String(e)) + '</div>');
      }
    }

    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /** 渲染视频卡片网格（封面 + 时长/播放量徽标 + 标题 + UP主） */
    function renderBiliGrid(items, source) {
      biliGrid.innerHTML = '';
      biliRenderedBvids = items.map((v) => (v && v.bvid) || null).filter(Boolean);
      items.forEach((v, idx) => biliGrid.appendChild(buildBiliCard(v, idx, items)));
    }

    function buildBiliCard(v, idx, items) {
      const card = document.createElement('div');
      card.className = 'bili-card';

      const cover = document.createElement('div');
      cover.className = 'bili-card-cover';
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      if (v.cover) img.src = v.cover;
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      cover.appendChild(img);

      // 播放遮罩
      const play = document.createElement('div');
      play.className = 'bili-card-play';
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
      cover.appendChild(play);

      // 时长 + 播放量徽标
      const badges = document.createElement('div');
      badges.className = 'bili-card-badges';
      const plays = fmtBiliPlay(v.play);
      if (plays) {
        const b = document.createElement('span');
        b.className = 'bili-card-badge';
        b.textContent = plays.replace('播放', '');
        badges.appendChild(b);
      }
      if (v.duration) {
        const b = document.createElement('span');
        b.className = 'bili-card-badge';
        b.textContent = v.duration;
        badges.appendChild(b);
      }
      cover.appendChild(badges);
      // 收藏开关（加入/移出默认收藏夹）
      attachCardFavButton(cover, v);
      card.appendChild(cover);

      const title = document.createElement('div');
      title.className = 'bili-card-title';
      title.textContent = v.title || v.bvid;
      card.appendChild(title);

      const meta = document.createElement('div');
      meta.className = 'bili-card-meta';
      meta.textContent = v.author ? ('UP · ' + v.author) : '';
      card.appendChild(meta);

      card.addEventListener('click', () => {
        playBiliVideo(v, { items, index: idx }).catch((e) => console.warn('播放视频失败', e));
      });
      return card;
    }

    // ════════════════════════════════════════════════════════════
    // 弹幕：主进程拉取解析 → 渲染层 rAF 滚动/顶部/底部引擎
    // ════════════════════════════════════════════════════════════
    const fsDanmakuLayer = $('fs-danmaku-layer');
    let danmakuList = [];      // 按时间升序
    let danmakuIdx = 0;        // 下一条待发射
    let danmakuActive = [];    // {el, mode, x, speed, w, expire}
    let danmakuOn = true;
    let danmakuRaf = 0;
    let danmakuLastTs = 0;
    let dmLanes = [];          // 滚动弹幕各车道最近一条的右缘进度
    const DM_SCROLL_MS = 8500; // 滚动弹幕横屏时长
    const DM_STATIC_MS = 5000; // 顶部/底部停留时长
    const DM_LANE_H = 34;
    const DM_TOP_OFFSET = 64;  // 避开顶部视频信息签

    function clearDanmaku() {
      for (const d of danmakuActive) d.el.remove();
      danmakuActive = [];
      danmakuList = [];
      danmakuIdx = 0;
      dmLanes = [];
      if (danmakuRaf) { cancelAnimationFrame(danmakuRaf); danmakuRaf = 0; }
    }

    /** seek 后重置弹幕游标到当前时间点（丢弃已飞出的） */
    function resetDanmakuCursor() {
      const t = fsMvVideo.currentTime || 0;
      danmakuIdx = 0;
      while (danmakuIdx < danmakuList.length && danmakuList[danmakuIdx].time < t) danmakuIdx++;
      for (const d of danmakuActive) d.el.remove();
      danmakuActive = [];
      dmLanes = [];
    }

    async function loadDanmakuForCid(cid, token) {
      clearDanmaku();
      if (!cid || !danmakuOn) return;
      try {
        const list = await electronAPI.bilibiliDanmaku(cid);
        if (token !== undefined && token !== mvLoadSeq) return; // 已切视频
        if (!mvVideoMode) return;
        danmakuList = Array.isArray(list) ? list : [];
        resetDanmakuCursor();
        startDanmakuLoop();
      } catch (e) { /* 弹幕失败静默 */ }
    }

    function pickDmLane(W) {
      const H = fsDanmakuLayer.clientHeight || 0;
      const laneCount = Math.max(2, Math.floor((H - DM_TOP_OFFSET - 140) / DM_LANE_H));
      for (let i = 0; i < laneCount; i++) {
        const st = dmLanes[i];
        // 上一条弹幕的右缘已完全进入屏幕并留有余量，该车道可用
        if (!st || (st.x + st.w) < W - 60) return i;
      }
      return -1; // 全满则丢这一条，避免叠字
    }

    function spawnDanmaku(dm) {
      const layer = fsDanmakuLayer;
      const W = layer.clientWidth;
      if (!W) return;
      const el = document.createElement('div');
      el.className = 'dm-item';
      el.textContent = dm.text;
      el.style.color = dm.color || '#fff';
      el.style.fontSize = (dm.size >= 25 ? 19 : 15) + 'px';
      const lane = pickDmLane(W);
      if (lane < 0) return;
      if (dm.mode === 5 || dm.mode === 4) {
        // 顶部/底部固定弹幕
        el.style.transform = 'translateX(-50%)';
        el.style.left = '50%';
        el.style.top = dm.mode === 5
          ? (DM_TOP_OFFSET + lane * DM_LANE_H) + 'px'
          : '';
        if (dm.mode === 4) el.style.bottom = (150 + lane * DM_LANE_H) + 'px';
        layer.appendChild(el);
        danmakuActive.push({ el, mode: dm.mode, expire: performance.now() + DM_STATIC_MS });
      } else {
        // 滚动弹幕：从右缘飞入
        el.style.top = (DM_TOP_OFFSET + lane * DM_LANE_H) + 'px';
        layer.appendChild(el);
        const w = el.offsetWidth || 120;
        const d = { el, mode: 1, x: W, w, speed: (W + w) / (DM_SCROLL_MS / 1000) };
        danmakuActive.push(d);
        dmLanes[lane] = d;
        el.style.transform = `translate3d(${W}px,0,0)`;
      }
    }

    function danmakuStep(ts) {
      danmakuRaf = 0;
      if (!mvVideoMode || !danmakuOn) return;
      const paused = fsMvVideo.paused;
      const dt = danmakuLastTs && !paused ? Math.min(0.1, (ts - danmakuLastTs) / 1000) : 0;
      danmakuLastTs = ts;
      const now = fsMvVideo.currentTime || 0;
      // 发射到点弹幕（跳过头补发 1.5s 窗口外的，防 seek 后刷屏）
      while (danmakuIdx < danmakuList.length && danmakuList[danmakuIdx].time <= now) {
        const dm = danmakuList[danmakuIdx++];
        if (dm.time > now - 1.5 && dm.text) spawnDanmaku(dm);
      }
      // 推进/清理
      for (let i = danmakuActive.length - 1; i >= 0; i--) {
        const d = danmakuActive[i];
        if (d.mode === 1) {
          d.x -= d.speed * dt;
          d.el.style.transform = `translate3d(${d.x}px,0,0)`;
          if (d.x + d.w < -20) { d.el.remove(); danmakuActive.splice(i, 1); }
        } else if (ts >= d.expire) {
          d.el.remove();
          danmakuActive.splice(i, 1);
        }
      }
      danmakuRaf = requestAnimationFrame(danmakuStep);
    }

    function startDanmakuLoop() {
      danmakuLastTs = 0;
      if (!danmakuRaf) danmakuRaf = requestAnimationFrame(danmakuStep);
    }

    // ════════════════════════════════════════════════════════════
    // 评论面板（右侧滑出）
    // ════════════════════════════════════════════════════════════
    const fsCommentPanel = $('fs-comment-panel');
    const fsCommentList = $('fs-comment-list');
    const fsCommentClose = $('fs-comment-close');
    const fsMvBarComment = $('fs-mv-bar-comment');
    const fsMvBarDanmaku = $('fs-mv-bar-danmaku');
    const fsMvBarHide = $('fs-mv-bar-hide');
    let currentVideoBvid = null;   // 当前视频模式播放的 bvid
    let commentForBvid = null;     // 面板已加载的 bvid
    let commentLoading = false;

    function closeCommentPanel() { fsCommentPanel.classList.remove('show'); }

    function renderComments(list) {
      fsCommentList.innerHTML = '';
      if (!list.length) {
        fsCommentList.innerHTML = '<div class="cmt-state">暂无评论</div>';
        return;
      }
      for (const c of list) {
        const item = document.createElement('div');
        item.className = 'cmt-item';
        const av = document.createElement('img');
        av.className = 'cmt-avatar';
        av.loading = 'lazy';
        if (c.avatar) av.src = c.avatar;
        av.addEventListener('error', () => { av.style.visibility = 'hidden'; });
        const body = document.createElement('div');
        body.className = 'cmt-body';
        const author = document.createElement('div');
        author.className = 'cmt-author';
        author.textContent = c.author;
        const text = document.createElement('div');
        text.className = 'cmt-text';
        text.textContent = c.message;
        const meta = document.createElement('div');
        meta.className = 'cmt-meta';
        meta.textContent = (c.time ? c.time + '  ' : '') + (c.like ? '👍 ' + fmtBiliPlay(c.like).replace('播放', '') : '');
        body.appendChild(author);
        body.appendChild(text);
        body.appendChild(meta);
        item.appendChild(av);
        item.appendChild(body);
        fsCommentList.appendChild(item);
      }
    }

    async function loadComments() {
      const bvid = currentVideoBvid;
      if (!bvid || commentLoading) return;
      if (commentForBvid === bvid) return; // 已缓存
      commentLoading = true;
      fsCommentList.innerHTML = '<div class="cmt-state"><div class="mv-pick-spin" style="margin:0 auto 12px;"></div>正在加载评论…</div>';
      try {
        const list = await electronAPI.bilibiliComments(bvid);
        if (currentVideoBvid !== bvid) return; // 已切视频
        commentForBvid = bvid;
        renderComments(Array.isArray(list) ? list : []);
      } catch (e) {
        if (currentVideoBvid !== bvid) return;
        fsCommentList.innerHTML = '';
        const d = document.createElement('div');
        d.className = 'cmt-state';
        d.textContent = '评论加载失败：' + (e.message || e);
        const btn = document.createElement('button');
        btn.className = 'cmt-retry';
        btn.type = 'button';
        btn.textContent = '重试';
        btn.addEventListener('click', () => { commentForBvid = null; loadComments(); });
        d.appendChild(btn);
        fsCommentList.appendChild(d);
      } finally {
        commentLoading = false;
      }
    }

    // ── 控制条新增按钮事件 ──
    if (fsMvBarComment) fsMvBarComment.addEventListener('click', () => {
      fsCommentPanel.classList.toggle('show');
      if (fsCommentPanel.classList.contains('show')) loadComments();
    });
    if (fsCommentClose) fsCommentClose.addEventListener('click', closeCommentPanel);
    if (fsMvBarDanmaku) {
      fsMvBarDanmaku.classList.add('active');
      fsMvBarDanmaku.addEventListener('click', () => {
        danmakuOn = !danmakuOn;
        fsLyrics.classList.toggle('danmaku-on', danmakuOn);
        fsMvBarDanmaku.classList.toggle('active', danmakuOn);
        fsMvBarDanmaku.title = danmakuOn ? '关闭弹幕' : '打开弹幕';
        if (danmakuOn && mvVideoMode && danmakuList.length) { resetDanmakuCursor(); startDanmakuLoop(); }
        else if (!danmakuOn) {
          for (const d of danmakuActive) d.el.remove();
          danmakuActive = [];
        }
      });
    }
    if (fsMvBarHide) fsMvBarHide.addEventListener('click', () => {
      fsMvBar.classList.add('user-hidden');
    });
    // 隐藏后移动鼠标即在原位置唤出控制栏
    fsLyrics.addEventListener('mousemove', () => {
      if (fsMvBar.classList.contains('user-hidden')) fsMvBar.classList.remove('user-hidden');
    });

    // seek 后弹幕游标重置
    fsMvVideo.addEventListener('seeked', () => { if (mvVideoMode && danmakuOn) resetDanmakuCursor(); });

    // ── 进度条 ──
    function updateProgress() {
      const dur = playDuration();
      if (!dur) return;
      const cur = playTime();
      const pct = (cur / dur) * 100;
      progressBarFill.style.width = `${pct}%`;
      currentTimeEl.textContent = formatTime(cur);
      totalTimeEl.textContent = formatTime(dur);
      // 全屏进度条
      fsProgressBarFill.style.width = `${pct}%`;
      fsCurrentTimeEl.textContent = formatTime(cur);
      fsTotalTimeEl.textContent = formatTime(dur);
      // MV 控制条进度（视频模式由 fsMvVideo timeupdate 独立驱动）
      if (fsMvBarFill && !mvVideoMode) {
        fsMvBarFill.style.width = `${pct}%`;
        fsMvBarCur.textContent = formatTime(cur);
        fsMvBarTotal.textContent = formatTime(dur);
      }
    }

    /** 在指定进度条元素上按鼠标位置 seek（CUE 轨自动换算整轨绝对时间） */
    function seekOn(barEl, clientX) {
      const dur = playDuration();
      if (!dur) return;
      const rect = barEl.getBoundingClientRect();
      let pct = (clientX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct));
      seekRelative(pct * dur);
    }

    /** seek 到轨内相对时间（引擎 / HTML5 两条通路，CUE 自动加偏移） */
    function seekRelative(rel) {
      if (activeOfficialSource === 'youtube' && youtubePlayer?.seekTo) {
        youtubePlayer.seekTo(Math.max(0, rel), true);
        officialTime = rel;
        updateProgress();
        return;
      }
      if (activeOfficialSource === 'spotify') {
        electronAPI.spotifyControl('seek', rel).catch(e => console.warn('Spotify 定位失败:', e));
        officialTime = rel;
        updateProgress();
        return;
      }
      const it = currentIndex >= 0 ? playlistData[currentIndex] : null;
      const off = it && it.cue ? cueStartOf(it) : 0;
      const abs = off + Math.max(0, rel);
      if (engineActive) {
        electronAPI.engineSeek(abs).catch(() => {});
        engineTime = abs;
        updateProgress();
      } else if (Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(audio.duration, abs);
      }
      // MV 画面同步跟随歌曲进度
      if (fsMvVideo.classList.contains('show')) mvAlignToSong();
      // 系统媒体会话：立即同步新位置
      syncMediaSessionPosition(true);
    }

    // ============================================================
    // Morph 播放器（移植自 ai_handoff / PlayerSurface.qml）
    // 单一驱动值 p（0=迷你 1=全屏）：几何全部为 p 的绑定；
    // 手势 1:1 跟手；松手吸附（开 320ms easeOutQuint / 关 220ms easeOutCubic）。
    // ============================================================
    const morphPlayer = $('morph-player');
    const mpCard = $('mp-card');
    const mpCover = $('mp-cover');
    const mpCoverImg = $('mp-cover-img');
    const mpMini = $('mp-mini');
    const mpFull = $('mp-full');

    /** 线性插值 / 钳制 */
    const mLerp = (a, b, t) => a + (b - a) * t;
    const mClamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const mClamp01 = v => mClamp(v, 0, 1);
    /** 缓动：OutCubic / OutQuint（与 Motion.qml 一致） */
    const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
    const easeOutQuint = t => 1 - Math.pow(1 - t, 5);

    /** 解析任意 CSS 颜色为 {r,g,b,a} */
    function mParseColor(str) {
      if (!str) return { r: 255, g: 255, b: 255, a: 1 };
      const probe = document.createElement('div');
      probe.style.color = '#000';
      probe.style.color = str;
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      const m = rgb.match(/[\d.]+/g);
      if (!m) return { r: 0, g: 0, b: 0, a: 1 };
      return { r: +m[0], g: +m[1], b: +m[2], a: m[3] === undefined ? 1 : +m[3] };
    }
    function mMixColor(c1, c2, t) {
      const a = mClamp(mLerp(c1.a, c2.a, t), 0, 1);
      // 在透明色与不透明色间做合成插值（避免发灰）
      return `rgba(${Math.round(mLerp(c1.r * c1.a, c2.r * c2.a, t) / Math.max(a, 0.001))},${Math.round(mLerp(c1.g * c1.a, c2.g * c2.a, t) / Math.max(a, 0.001))},${Math.round(mLerp(c1.b * c1.a, c2.b * c2.a, t) / Math.max(a, 0.001))},${a})`;
    }

    /** 动画速率倍率（复用「全屏弹出动画」拖条 --fs-scale） */
    function mSpeedScale() {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs-scale'));
      return Number.isFinite(v) && v > 0 ? v : 1;
    }
    const mReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const morph = {
      p: 0,
      shown: false,
      endpoints: null,
      _raf: 0,
      _t0: 0,
      _dur: 0,
      _from: 0,
      _to: 0,
      _ease: easeOutCubic,

      /** 测量迷你/全屏两端矩形与颜色 */
      measure() {
        const bar = $('player-bar').getBoundingClientRect();
        const bc = $('bar-cover').getBoundingClientRect();
        const w = window.innerWidth, h = window.innerHeight;
        // 全屏封面尺寸：clamp(min(w-48, h*0.42), 200, 360)
        const fullSize = Math.max(200, Math.min(w - 48, h * 0.42, 360));
        const bgVar = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f6f7f9';
        this.endpoints = {
          miniCard: { x: bar.left, y: bar.top, w: bar.width, h: bar.height },
          fullCard: { x: 0, y: 0, w, h },
          miniCover: { x: bc.left, y: bc.top, s: bc.width, r: 10 },
          fullCover: { x: (w - fullSize) / 2, y: 56, s: fullSize, r: 32 },
          miniCardColor: mParseColor(getComputedStyle($('player-bar')).backgroundColor),
          fullCardColor: mParseColor(bgVar),
        };
        // 全屏内容纵向定位
        const contentTop = 56 + fullSize + 24;
        $('mp-titleblock').style.top = contentTop + 'px';
        $('mp-seekwrap').style.top = contentTop + 56 + 'px';
        $('mp-mainctrl').style.top = contentTop + 104 + 'px';
      },

      /** 按 p 渲染全部绑定属性 */
      render() {
        const p = this.p, e = this.endpoints;
        // 卡片矩形
        const x = mLerp(e.miniCard.x, e.fullCard.x, p);
        const y = mLerp(e.miniCard.y, e.fullCard.y, p);
        const cw = mLerp(e.miniCard.w, e.fullCard.w, p);
        const ch = mLerp(e.miniCard.h, e.fullCard.h, p);
        mpCard.style.transform = `translate(${x}px,${y}px)`;
        mpCard.style.width = cw + 'px';
        mpCard.style.height = ch + 'px';
        mpCard.style.background = mMixColor(e.miniCardColor, e.fullCardColor, p);

        // 共享封面矩形
        const cx = mLerp(e.miniCover.x, e.fullCover.x, p);
        const cy = mLerp(e.miniCover.y, e.fullCover.y, p);
        const cs = mLerp(e.miniCover.s, e.fullCover.s, p);
        // 圆角非线性插值：封面放大早期就快速变圆（p=0.3 时已约 24px），
        // 避免「大封面 + 小圆角」在动画前半段看起来是直角方块
        const cr = mLerp(e.miniCover.r, e.fullCover.r, easeOutCubic(p));
        mpCover.style.transform = `translate(${cx}px,${cy}px)`;
        mpCover.style.width = cs + 'px';
        mpCover.style.height = cs + 'px';
        mpCover.style.borderRadius = cr + 'px';

        // 迷你/全屏内容透明度（与 PlayerSurface 阈值一致）
        mpMini.style.opacity = mClamp01(1 - p / 0.45);
        const fullOp = mClamp01((p - 0.4) / 0.35);
        mpFull.style.opacity = fullOp;
        // 全屏控件仅在 p>0.6 可交互
        mpFull.style.pointerEvents = p > 0.6 ? 'auto' : 'none';
      },

      _frame(now) {
        const t = mClamp01((now - this._t0) / Math.max(1, this._dur));
        this.p = mLerp(this._from, this._to, this._ease(t));
        this.render();
        if (t < 1) {
          this._raf = requestAnimationFrame(n => this._frame(n));
        } else {
          this._raf = 0;
          if (this._to === 0) this._onClosed();
        }
      },
      _stopAnim() { if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; } },
      _runTo(target, baseDur, easeFn) {
        this._stopAnim();
        this._from = this.p;
        this._to = target;
        this._dur = mReduced ? 160 : baseDur * mSpeedScale();
        this._ease = mReduced ? t => t : easeFn;
        this._t0 = performance.now();
        this._raf = requestAnimationFrame(n => this._frame(n));
      },

      /** 打开：迷你 → 全屏 */
      open() {
        if (this.shown || currentIndex < 0) return;
        this.measure();
        this.p = 0;
        this.shown = true;
        morphPlayer.classList.add('live');
        // 真实播放栏内容隐藏（卡片在迷你态完全覆盖它）
        $('player-bar').style.visibility = 'hidden';
        syncMorphState(true);
        this.render();
        this._runTo(1, 320, easeOutQuint);
      },
      /** 关闭：全屏 → 迷你 */
      close() {
        if (!this.shown) return;
        this._runTo(0, 220, easeOutCubic);
      },
      _onClosed() {
        this.shown = false;
        this.p = 0;
        morphPlayer.classList.remove('live');
        $('player-bar').style.visibility = '';
        this.render();
      },
    };

    // ── 全屏下拖关闭：1:1 跟手，松手按阈值/速度吸附 ──
    let surfaceDrag = null;
    mpFull.addEventListener('pointerdown', (e) => {
      if (!morph.shown) return;
      if (e.target.closest('button')) return;            // 不抢按钮
      const travel = Math.max(240, window.innerHeight - morph.endpoints.miniCard.h - 40);
      surfaceDrag = { id: e.pointerId, startY: e.clientY, startP: morph.p, lastY: e.clientY, lastT: performance.now(), vy: 0, travel, moved: false };
      morph._stopAnim();
    });
    window.addEventListener('pointermove', (e) => {
      const d = surfaceDrag;
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.startY;
      if (Math.abs(dy) > 3) d.moved = true;
      // 速度采样（px/s）
      const now = performance.now();
      const dt = now - d.lastT;
      if (dt > 0) d.vy = 0.7 * d.vy + 0.3 * ((e.clientY - d.lastY) / dt) * 1000;
      d.lastY = e.clientY; d.lastT = now;
      morph.p = mClamp01(d.startP + dy / d.travel);
      morph.render();
    });
    window.addEventListener('pointerup', (e) => {
      const d = surfaceDrag;
      if (!d || e.pointerId !== d.id) return;
      surfaceDrag = null;
      // p<0.75 或向下速度>600 → 关闭；否则吸回全屏
      if (morph.p < 0.75 || d.vy > 600) morph.close();
      else morph._runTo(1, 180, easeOutCubic);
    });

    // ── 状态同步：从底部播放栏/全局状态拉取（每 200ms）──
    function fmtMorphTime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    }
    function syncMorphState(force) {
      if (!morph.shown && !force) return;
      // 文本
      $('mp-mini-title').textContent = $('bar-song-title').textContent;
      $('mp-mini-artist').textContent = $('bar-song-artist').textContent;
      $('mp-title').textContent = $('bar-song-title').textContent;
      $('mp-artist').textContent = $('bar-song-artist').textContent;
      // 封面（用 getAttribute 取原始值，避免无 src 时 .src 返回页面 URL）
      const rawSrc = $('bar-cover-img').getAttribute('src');
      const want = rawSrc && !rawSrc.endsWith('#') ? rawSrc : 'default_cover.png';
      if (mpCoverImg.getAttribute('src') !== want) mpCoverImg.src = want;
      // 收藏
      const favOn = $('bar-fav-btn').classList.contains('active');
      $('mp-fav').classList.toggle('on', favOn);
      // 播放/暂停图标
      const tri = '<path d="M8 5v14l11-7z"/>';
      const pause = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
      const iconHtml = isPlaying ? pause : tri;
      ['mp-mini-play-icon', 'mp-play-main-icon'].forEach(id => {
        if ($(id).innerHTML.trim() !== iconHtml) $(id).innerHTML = iconHtml;
      });
      // 随机 / 模式
      $('mp-shuffle').classList.toggle('on', playMode === 'shuffle');
      $('mp-mode').classList.toggle('on', playMode !== 'list');
      // 进度（拖动 SeekBar 期间不回写）
      const track = $('mp-seektrack');
      if (!track.classList.contains('dragging')) {
        const t = playTime(), dur = playDuration();
        const frac = dur > 0 ? mClamp01(t / dur) : 0;
        $('mp-seekfill').style.width = (frac * 100) + '%';
        $('mp-seekknob').style.left = (frac * 100) + '%';
        $('mp-cur').textContent = fmtMorphTime(t);
        $('mp-total').textContent = fmtMorphTime(dur);
      }
    }
    setInterval(syncMorphState, 200);

    // ============================================================
    // 右侧 Now Playing 停靠列（移植自 Qt NowPlayingDock.qml）
    // 收展：body.dock-collapsed 驱动；收起时内容区底部浮起 64px 迷你条
    // ============================================================
    const dockMiniEl = $('dock-mini');
    const dmCoverEl = $('dm-cover');
    const dmTitleEl = $('dm-title');
    const dmArtistEl = $('dm-artist');
    const dmPlayIconEl = $('dm-play-icon');
    const dmCurEl = $('dm-cur'), dmTotalEl = $('dm-total');
    const dmFillEl = $('dm-fill');
    const dmBgEl = $('dm-bg');
    const dockQueueEl = $('dock-queue');
    const homeDateEl = $('home-date');

    let dockCollapsed = store.getItem('msp-dock-collapsed') === '1';
    function applyDockState() {
      document.body.classList.toggle('dock-collapsed', dockCollapsed);
      try { store.setItem('msp-dock-collapsed', dockCollapsed ? '1' : '0'); } catch (e) {}
    }
    function setDockCollapsed(v) { dockCollapsed = v; applyDockState(); }
    applyDockState();

    $('dock-collapse-btn').addEventListener('click', () => setDockCollapsed(true));
    $('dm-expand').addEventListener('click', () => setDockCollapsed(false));
    $('dock-lyrics-btn').addEventListener('click', () => toggleFullscreen());

    // 迷你条控件：全部转发到既有控制按钮 / 既有函数
    $('dm-prev').addEventListener('click', () => $('prev-btn').click());
    $('dm-next').addEventListener('click', () => $('next-btn').click());
    $('dm-play').addEventListener('click', () => $('play-btn').click());
    // 点封面 / 信息区：展开停靠列
    dmCoverEl.addEventListener('click', () => setDockCollapsed(false));
    $('dm-info').addEventListener('click', () => setDockCollapsed(false));

    // 迷你条进度：点击 / 拖动 → seekRelative（引擎与 HTML5 双通道，CUE 自动换算）
    let dmSeekDragging = false;
    function dmSeekFromX(clientX) {
      const dur = playDuration();
      if (!dur) return;
      const r = dmBgEl.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      seekRelative(frac * dur);
    }
    dmBgEl.addEventListener('pointerdown', (e) => {
      dmSeekDragging = true;
      try { dmBgEl.setPointerCapture(e.pointerId); } catch (err) {}
      dmSeekFromX(e.clientX);
    });
    dmBgEl.addEventListener('pointermove', (e) => {
      if (dmSeekDragging) dmSeekFromX(e.clientX);
    });
    dmBgEl.addEventListener('pointerup', () => { dmSeekDragging = false; });
    dmBgEl.addEventListener('pointercancel', () => { dmSeekDragging = false; });

    // 迷你条状态同步（仅收起且有曲目时可见）
    function syncDockMini() {
      const hasSong = playerBar.classList.contains('visible');
      // 以 DOM 实际状态为准，避免与闭包变量不同步
      const collapsed = document.body.classList.contains('dock-collapsed');
      dockMiniEl.classList.toggle('on', collapsed && hasSong && document.body.classList.contains('player-dock'));
      if (!dockMiniEl.classList.contains('on')) return;
      dmTitleEl.textContent = $('bar-song-title').textContent || '未在播放';
      dmArtistEl.textContent = $('bar-song-artist').textContent || '—';
      const raw = $('bar-cover-img').getAttribute('src');
      const want = raw && !raw.endsWith('#') ? raw : 'default_cover.png';
      if (dmCoverEl.getAttribute('src') !== want) dmCoverEl.src = want;
      const iconHtml = isPlaying
        ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
      if (dmPlayIconEl.innerHTML.trim() !== iconHtml) dmPlayIconEl.innerHTML = iconHtml;
      const t = playTime(), dur = playDuration();
      dmCurEl.textContent = fmtMorphTime(t);
      dmTotalEl.textContent = fmtMorphTime(dur);
      const frac = dur > 0 ? Math.max(0, Math.min(1, t / dur)) : 0;
      dmFillEl.style.width = (frac * 100) + '%';
    }

    // 停靠列队列：渲染整个播放列表，当前曲目琥珀铜高亮，点击即播
    let dqSig = '';
    function renderDockQueue() {
      const sig = playlistData.length + ':' + currentIndex;
      if (sig === dqSig) return;
      dqSig = sig;
      if (!playlistData.length) {
        dockQueueEl.innerHTML = '<div class="dq-empty">播放队列为空</div>';
        return;
      }
      let html = '';
      for (let i = 0; i < playlistData.length; i++) {
        const it = playlistData[i];
        const isCur = i === currentIndex;
        const nameStyle = isCur ? 'color:var(--accent);' : '';
        html += `<button class="dqrow" data-idx="${i}">
          <img src="${it.cover || 'default_cover.png'}" onerror="this.src='default_cover.png'">
          <div style="flex:1;min-width:0;">
            <div class="dq-name" style="${nameStyle}">${escapeHtml(it.title || it.name || '未知')}</div>
            <div class="dq-artist">${escapeHtml(it.artist || '—')}</div>
          </div>
        </button>`;
      }
      dockQueueEl.innerHTML = html;
      dockQueueEl.querySelectorAll('.dqrow').forEach(btn => {
        btn.addEventListener('click', () => playSong(+btn.dataset.idx));
      });
      // 当前曲目滚动到可见
      const curBtn = dockQueueEl.querySelector('.dqrow[data-idx="' + currentIndex + '"]');
      if (curBtn) curBtn.scrollIntoView({ block: 'nearest' });
    }

    setInterval(() => {
      syncDockMini();
      renderDockQueue();
    }, 200);

    // Home 页头日期
    if (homeDateEl) {
      const week = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
      const d = new Date();
      homeDateEl.textContent = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + week[d.getDay()];
    }

    // ── 自定义 SeekBar 拖动（1:1，松手才 seek）──
    const mpSeekTrack = $('mp-seektrack');
    let seekDrag = null;
    function seekFracFromX(clientX) {
      const r = mpSeekTrack.getBoundingClientRect();
      return mClamp01((clientX - r.left) / r.width);
    }
    mpSeekTrack.addEventListener('pointerdown', (e) => {
      if (!morph.shown) return;
      e.stopPropagation();
      seekDrag = { id: e.pointerId };
      mpSeekTrack.setPointerCapture(e.pointerId);
      mpSeekTrack.classList.add('dragging');
      const frac = seekFracFromX(e.clientX);
      $('mp-seekfill').style.width = (frac * 100) + '%';
      $('mp-seekknob').style.left = (frac * 100) + '%';
      $('mp-cur').textContent = fmtMorphTime(frac * playDuration());
    });
    mpSeekTrack.addEventListener('pointermove', (e) => {
      if (!seekDrag || e.pointerId !== seekDrag.id) return;
      const frac = seekFracFromX(e.clientX);
      $('mp-seekfill').style.width = (frac * 100) + '%';
      $('mp-seekknob').style.left = (frac * 100) + '%';
      $('mp-cur').textContent = fmtMorphTime(frac * playDuration());
    });
    function endSeek(e) {
      if (!seekDrag || e.pointerId !== seekDrag.id) return;
      const frac = seekFracFromX(e.clientX);
      seekDrag = null;
      mpSeekTrack.classList.remove('dragging');
      seekRelative(frac * playDuration());
    }
    mpSeekTrack.addEventListener('pointerup', endSeek);
    mpSeekTrack.addEventListener('pointercancel', endSeek);

    // ── 控件接线（直接触发既有按钮/函数）──
    $('mp-chevron').addEventListener('click', () => morph.close());
    $('mp-mini-play').addEventListener('click', () => $('play-btn').click());
    $('mp-mini-next').addEventListener('click', () => $('next-btn').click());
    $('mp-play-main').addEventListener('click', () => $('play-btn').click());
    $('mp-prev').addEventListener('click', () => $('prev-btn').click());
    $('mp-next').addEventListener('click', () => $('next-btn').click());
    $('mp-shuffle').addEventListener('click', () => $('shuffle-btn').click());
    $('mp-mode').addEventListener('click', () => $('mode-btn').click());
    $('mp-fav').addEventListener('click', () => $('bar-fav-btn').click());

    // 歌词：收起 morph 后打开既有全屏歌词
    $('mp-tool-lyrics').addEventListener('click', () => {
      morph.close();
      if (!isFullscreen) toggleFullscreen();
    });

    // ── 底部 Sheet（移植自 Sheet.qml）──
    const mpSheetEl = $('mp-sheet');
    function openMpSheet(title, bodyHtml) {
      $('mp-sheet-title').textContent = title;
      $('mp-sheet-body').innerHTML = bodyHtml;
      mpSheetEl.classList.remove('closing');
      mpSheetEl.classList.add('show');
    }
    function closeMpSheet() {
      if (!mpSheetEl.classList.contains('show')) return;
      mpSheetEl.classList.add('closing');
      setTimeout(() => {
        mpSheetEl.classList.remove('show', 'closing');
      }, 170);
    }
    $('mp-sheet-dim').addEventListener('click', closeMpSheet);

    /** 队列 Sheet：接下来播放 */
    $('mp-tool-queue').addEventListener('click', () => {
      let html = '';
      for (let i = currentIndex + 1; i < playlistData.length && i < currentIndex + 101; i++) {
        const it = playlistData[i];
        const cover = it.cover || 'default_cover.png';
        const artist = it.artist || '—';
        html += `<button class="mp-qrow" data-idx="${i}">
          <img class="mp-qrow-cover" src="${cover}" onerror="this.src='default_cover.png'">
          <div style="flex:1;min-width:0;">
            <div class="mp-qrow-name">${escapeHtml(it.title || it.name || '未知')}</div>
            <div class="mp-qrow-artist">${escapeHtml(artist)}</div>
          </div>
        </button>`;
      }
      if (!html) html = '<div style="padding:20px;text-align:center;color:var(--m-text-2);font-size:13px;">队列中没有更多歌曲</div>';
      openMpSheet('接下来播放', html);
      mpSheetEl.querySelectorAll('.mp-qrow').forEach(btn => {
        btn.addEventListener('click', () => {
          closeMpSheet();
          playSong(+btn.dataset.idx);
        });
      });
    });

    /** 更多 Sheet：曲目操作 */
    $('mp-tool-more').addEventListener('click', () => {
      const modeText = playMode === 'list' ? '列表循环' : playMode === 'single' ? '单曲循环' : '随机播放';
      const html = `
        <button class="mp-sheet-item" data-act="fav">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          ${$('bar-fav-btn').classList.contains('active') ? '取消收藏' : '收藏'}
        </button>
        <button class="mp-sheet-item" data-act="mode">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
          播放模式<span class="msi-sub">${modeText}</span>
        </button>
        <button class="mp-sheet-item" data-act="sp">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12h3l2-7 4 14 3-9 2 4h6"/></svg>
          信号路径
        </button>
        <button class="mp-sheet-item" data-act="lyrics">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/></svg>
          全屏歌词
        </button>`;
      openMpSheet('更多', html);
      mpSheetEl.querySelectorAll('.mp-sheet-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.act;
          closeMpSheet();
          if (act === 'fav') $('bar-fav-btn').click();
          else if (act === 'mode') $('mode-btn').click();
          else if (act === 'sp') $('sp-btn').click();
          else if (act === 'lyrics') { morph.close(); if (!isFullscreen) toggleFullscreen(); }
        });
      });
    });

    // Esc：先关 Sheet，再关 morph
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (mpSheetEl.classList.contains('show')) closeMpSheet();
        else if (morph.shown) morph.close();
      }
    });

    // 封面加载失败：回退到默认封面（仍失败则移除 src，绝不显示碎图占位符）
    mpCoverImg.addEventListener('error', () => {
      if (mpCoverImg.getAttribute('src') !== 'default_cover.png') {
        mpCoverImg.src = 'default_cover.png';
      } else {
        mpCoverImg.removeAttribute('src');
      }
    });

    // 迷你态触发：点击底部封面或歌曲信息
    [$('bar-cover'), $('bar-song-info')].forEach(el => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', () => morph.open());
    });

    // ── 全屏歌词 ──
    function renderFullscreenLyrics() {
      // 新歌/新歌词渲染时，恢复自动跟随播放行
      resetLyricScroll();
      currentActiveLyricIdx = -1;
      if (lyricsData.length === 0) {
        renderFullscreenLyricsEmpty();
        return;
      }
      fsNoLyrics.style.display = 'none';
      fsLyricsContainer.innerHTML = '<div id="fs-no-lyrics"></div>';
      lyricsData.forEach((line, idx) => {
        const div = document.createElement('div');
        div.className = 'fs-lyric-line';
        div.dataset.index = idx;
        div.textContent = line.text;
        if (line.translation) {
          const tl = document.createElement('span');
          tl.className = 'lyric-translation';
          tl.textContent = line.translation;
          div.appendChild(tl);
        }
        fsLyricsContainer.appendChild(div);
      });
    }

    function renderFullscreenLyricsPlain(plainText, translationText) {
      if (!plainText) {
        renderFullscreenLyricsEmpty();
        return;
      }
      fsNoLyrics.style.display = 'none';
      fsLyricsContainer.innerHTML = '<div id="fs-no-lyrics"></div>';
      const lines = plainText.split('\n').filter(l => l.trim());
      // 翻译行（去掉 LRC 时间标签后按行号配对）
      const translations = translationText ? stripLrcTags(translationText) : [];
      lines.forEach((line, i) => {
        const div = document.createElement('div');
        div.className = 'fs-lyric-line';
        div.textContent = line;
        if (translations[i]) {
          const tl = document.createElement('span');
          tl.className = 'lyric-translation';
          tl.textContent = translations[i];
          div.appendChild(tl);
        }
        fsLyricsContainer.appendChild(div);
      });
    }

    function renderFullscreenLyricsEmpty() {
      fsNoLyrics.style.display = 'block';
      fsNoLyrics.textContent = '暂无歌词';
      // 保留 no-lyrics 元素，清空其他
      fsLyricsContainer.innerHTML = '';
      fsLyricsContainer.appendChild(fsNoLyrics);
      // 清空普通播放视图歌词
      const plLines = document.querySelectorAll('.pl-lyric-line');
      plLines.forEach((l) => { l.textContent = ''; });
      currentActiveLyricIdx = -1;
    }

    // ── 歌词滚动状态：用户手动滚动时暂停自动跟随，停止 2.5s 后回到播放行 ──
    const lyricScrollState = { userScrolling: false, resumeTimer: null };
    let currentActiveLyricIdx = -1;

    function pauseLyricAutoScroll() {
      if (!isFullscreen) return;
      lyricScrollState.userScrolling = true;
      clearTimeout(lyricScrollState.resumeTimer);
      lyricScrollState.resumeTimer = setTimeout(() => {
        lyricScrollState.userScrolling = false;
        followActiveLyric();
      }, 2500);
    }

    function resetLyricScroll() {
      lyricScrollState.userScrolling = false;
      clearTimeout(lyricScrollState.resumeTimer);
      // 强制下一次高亮重新计算并滚动（切歌/进入全屏/重渲染歌词后）
      currentActiveLyricIdx = -2;
    }

    /** 滚动当前播放行到中间（用户手动滚动期间不执行） */
    function followActiveLyric() {
      if (!isFullscreen || lyricsData.length === 0) return;
      if (lyricScrollState.userScrolling) return;
      if (currentActiveLyricIdx < 0) return;
      const lines = fsLyricsContainer.querySelectorAll('.fs-lyric-line');
      const activeLine = lines[currentActiveLyricIdx];
      if (activeLine) activeLine.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function updateLyricsHighlight() {
      if (lyricsData.length === 0) return;
      const currentTime = playTime();
      let activeIdx = -1;
      for (let i = lyricsData.length - 1; i >= 0; i--) {
        if (currentTime >= lyricsData[i].time) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx === currentActiveLyricIdx) return;
      currentActiveLyricIdx = activeIdx;
      bus.emit(EVENTS.LYRIC_LINE, {
        index: activeIdx,
        text: activeIdx >= 0 ? (lyricsData[activeIdx].text || '') : '',
        time: activeIdx >= 0 ? lyricsData[activeIdx].time : 0,
      });

      // 普通播放视图歌词（三行：上一句/当前/下一句）
      const plPrev = document.querySelector('.pl-lyric-prev');
      const plActive = document.querySelector('.pl-lyric-active');
      const plNext = document.querySelector('.pl-lyric-next');
      if (plPrev && plActive && plNext) {
        plPrev.textContent = activeIdx > 0 ? (lyricsData[activeIdx - 1].text || '') : '';
        plActive.textContent = activeIdx >= 0 ? (lyricsData[activeIdx].text || '') : '';
        plNext.textContent = activeIdx >= 0 && activeIdx < lyricsData.length - 1 ? (lyricsData[activeIdx + 1].text || '') : '';
      }

      // 全屏视图歌词
      if (!isFullscreen) return;
      const lines = fsLyricsContainer.querySelectorAll('.fs-lyric-line');
      lines.forEach((line, idx) => {
        line.classList.remove('active', 'past');
        if (idx < activeIdx) line.classList.add('past');
        else if (idx === activeIdx) line.classList.add('active');
      });
      followActiveLyric();
    }

    // ── 应用内全屏（不调用系统全屏 API，仅在软件窗口内铺满） ──
    // 进出场动画全部由 CSS 驱动（#fullscreen-lyrics.show / .fs-leaving），
    // 元素只在自身最终位置做浮现/淡出，不做跨容器位移，避免位置错乱与闪烁。
    function toggleFullscreen() {
      clearTimeout(toggleFullscreen._t);
      if (!isFullscreen) {
        // 进入全屏
        isFullscreen = true;
        fsLyrics.classList.remove('fs-leaving');
        fsLyrics.classList.add('show');
        fsBtn.classList.add('exit');
        fsBtn.title = '退出全屏';
        resetLyricScroll();
        updateLyricsHighlight();
        // 视频背景：全屏层播放 fs-bg-video，暂停被遮挡的 app-bg-video（省一半解码）
        if (customBgUrl && isVideoBgUrl(customBgUrl) && fsBgVideo) {
          const p = fsBgVideo.play();
          if (p && p.catch) p.catch(() => {});
        }
        if (appBgVideo && !appBgVideo.paused) appBgVideo.pause();
        // 如果 MV 因退出全屏而隐藏，重新显示（流必须仍然存活；切歌/流损坏后不可恢复）
        if (mvHiddenByExit && currentMvKey && fsMvVideo.src && fsMvVideo.readyState > 0 && !mvStreamBroken) {
          fsMvVideo.classList.add('show');
          fsLyrics.classList.add('mv-mode');
          fsMvBtn.style.color = '#ff4757';
          showMvBar();
          // 退出全屏期间音频仍在后台播放，画面重新对齐歌曲进度
          mvAlignToSong();
          if (isPlaying) fsMvVideo.play().catch(() => {});
          startMvSync();
          mvHiddenByExit = false;
        } else if (mvHiddenByExit) {
          mvHiddenByExit = false;
        }
      } else {
        // 独立 bilibili 视频模式：退出全屏即退出视频（销毁有声流，不保留）
        if (mvVideoMode) { exitVideoMode(); return; }
        // 退出全屏：保持显示并播出场动画，结束后再隐藏
        isFullscreen = false;
        fsBtn.classList.remove('exit');
        fsBtn.title = '全屏';
        fsLyrics.classList.add('fs-leaving');
        // 恢复应用背景视频播放，暂停全屏背景视频
        if (appBgVideo && appBgVideo.paused) {
          const p = appBgVideo.play();
          if (p && p.catch) p.catch(() => {});
        }
        if (fsBgVideo && !fsBgVideo.paused) fsBgVideo.pause();
        // 退出全屏时隐藏 MV 但不销毁（保存进度，回来时恢复）
        closeMvPicker();
        if (fsMvVideo.classList.contains('show')) {
          if (currentMvKey) {
            mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
          }
          fsMvVideo.classList.remove('show');
          hideMvBar();
          stopMvSync();
          fsMvVideo.pause();
          mvHiddenByExit = true;
        }
        toggleFullscreen._t = setTimeout(() => {
          fsLyrics.classList.remove('show', 'fs-leaving');
        }, Math.round(620 / fsAnimSpeed)); // 与 fs-leaving 总时长(580ms 基准)按速率缩放并留余量
      }
    }

    /** 在全屏歌词下叠加播放当前歌曲的 MV（B站） */
    let mvLoading = false;
    let mvOsFullscreen = false;
    // MV 进度保存：key = title|artist
    const mvProgressMap = {};
    let currentMvKey = null;       // 当前播放的歌曲 key
    let currentMvUrlRes = null;    // 当前 MV 的 urlRes（含 dash 信息）
    let mvHiddenByExit = false;    // 是否因退出全屏而隐藏的 MV
    // ── 抗卡顿：代际令牌 + 拉流中断，快速换源/切歌时旧请求与旧流全部作废 ──
    let mvLoadSeq = 0;             // MV 加载代际令牌（搜索/取流/MSE 回调都校验）
    let mvFetchAbort = null;       // 当前 DASH 拉流 AbortController
    let mvDashUrl = null;          // 当前 MediaSource objectURL（换源时 revoke）
    let currentMvVid = null;       // 当前播放的 B站搜索结果项（候选面板高亮用）
    let mvFatalNotifiedFor = 0;    // 已弹出过致命提示的令牌，防重复弹窗
    let mvStreamBroken = false;    // 当前流是否已中断损坏（阻止重开时恢复死画面）

    // ── MV 音画同步：视频仅播画面（muted），必须持续对齐主播放器时钟 ──
    // 起播/seek/缓冲恢复都会造成偏差：>0.6s 直接跳变对齐，0.15~0.6s 变速平滑追齐
    let mvSyncTimer = null;
    /** 视频可安全 seek 到的上限（DASH 顺序下载时不能跳到未缓冲位置） */
    function mvMaxSeekable() {
      const buf = fsMvVideo.buffered;
      if (buf && buf.length) { try { return buf.end(buf.length - 1); } catch { /* ignore */ } }
      return Infinity;
    }
    /** 立即把 MV 画面对齐到当前歌曲进度（clamp 到已缓冲范围） */
    function mvAlignToSong() {
      const t = playTime();
      if (!Number.isFinite(t) || fsMvVideo.readyState === 0) return;
      const target = Math.max(0, Math.min(t, mvMaxSeekable()));
      if (Math.abs(fsMvVideo.currentTime - target) > 0.05) fsMvVideo.currentTime = target;
    }
    function startMvSync() {
      stopMvSync();
      mvSyncTimer = setInterval(() => {
        if (!fsMvVideo.classList.contains('show')) { stopMvSync(); return; }
        const t = playTime();
        if (!Number.isFinite(t)) return;
        // 主播放器暂停 → 画面同步暂停
        if (!isPlaying) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          return;
        }
        // MV 比歌曲短且已播完 → 停在最后一帧，不再拉扯
        if (Number.isFinite(fsMvVideo.duration) && fsMvVideo.duration > 0 && t >= fsMvVideo.duration - 0.1) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          if (fsMvVideo.playbackRate !== 1) fsMvVideo.playbackRate = 1;
          return;
        }
        // 歌曲进度尚未下载到（DASH 顺序下载）→ 停在缓冲末尾等数据
        const maxBuf = mvMaxSeekable();
        if (t > maxBuf + 0.5) {
          if (!fsMvVideo.paused) fsMvVideo.pause();
          return;
        }
        if (fsMvVideo.paused && fsMvVideo.readyState > 2) fsMvVideo.play().catch(() => {});
        if (fsMvVideo.seeking || fsMvVideo.readyState === 0) return;
        const diff = t - fsMvVideo.currentTime;
        const adiff = Math.abs(diff);
        if (adiff > 0.6) {
          fsMvVideo.currentTime = Math.max(0, Math.min(t, maxBuf));
          if (fsMvVideo.playbackRate !== 1) fsMvVideo.playbackRate = 1;
        } else if (adiff > 0.15) {
          fsMvVideo.playbackRate = diff > 0 ? 1.06 : 0.94;
        } else if (fsMvVideo.playbackRate !== 1) {
          fsMvVideo.playbackRate = 1;
        }
      }, 250);
    }
    function stopMvSync() {
      if (mvSyncTimer) { clearInterval(mvSyncTimer); mvSyncTimer = null; }
      fsMvVideo.playbackRate = 1;
    }

    async function toggleMV() {
      // 独立视频模式下该入口等同于退出视频
      if (mvVideoMode) { exitVideoMode(); return; }
      // 如果 MV 正在播放，关闭
      if (fsMvVideo.classList.contains('show')) {
        // 保存进度
        if (currentMvKey) {
          mvProgressMap[currentMvKey] = fsMvVideo.currentTime || 0;
        }
        fsMvVideo.classList.remove('show');
        hideMvBar();
        closeMvPicker();
        fsLyrics.classList.remove('mv-mode');
        stopMvSync();
        fsMvVideo.pause();
        fsMvBtn.style.color = '';
        mvHiddenByExit = false;
        // 如果处于系统级全屏，退出
        if (mvOsFullscreen) {
          electronAPI.toggleFullscreen();
          mvOsFullscreen = false;
          const fsb = $('fs-top-fullscreen');
          const svg = fsb.querySelector('svg');
          svg.innerHTML = '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
          fsb.title = 'MV 全屏';
        }
        return;
      }
      if (mvLoading) return;
      // 取当前歌曲标题+歌手
      const title = (fsSongTitle.textContent || '').trim();
      const artist = (fsSongArtist.textContent || '').trim();
      if (!title || title === '—') {
        alert('请先播放一首歌曲');
        return;
      }
      const mvKey = `${title}|${artist}`;
      // 如果是同一首歌且之前播放过（视频有实际数据，readyState>0），直接恢复（不重新搜索）
      if (currentMvKey === mvKey && currentMvUrlRes && fsMvVideo.src && fsMvVideo.readyState > 0 && !mvStreamBroken) {
        fsMvVideo.classList.add('show');
        fsLyrics.classList.add('mv-mode');
        fsMvBtn.style.color = '#ff4757';
        showMvBar();
        // 画面必须对齐歌曲当前进度（音频在后台一直在走，不能恢复旧视频进度）
        mvAlignToSong();
        if (isPlaying) fsMvVideo.play().catch(() => {});
        startMvSync();
        mvHiddenByExit = false;
        return;
      }
      // 自动匹配评分最高的候选；无结果/失败时弹出候选面板让用户手动选源
      mvLoading = true;
      fsMvBtn.classList.add('mv-loading');
      const token = ++mvLoadSeq;
      try {
        const results = await searchMvCandidates(title, artist);
        if (token !== mvLoadSeq) return; // 已被切歌/换源取代
        mvPickerCache = { key: mvKey, results };
        if (!results.length) {
          openMvPicker({ notice: '未在 B站 找到相关 MV，可点右上角重新搜索' });
          return;
        }
        await loadAndPlayMv(results[0], token);
      } catch (e) {
        if (token !== mvLoadSeq) return;
        console.error('MV 加载失败', e);
        openMvPicker({ notice: 'MV 加载失败：' + (e.message || e) });
      } finally {
        if (token === mvLoadSeq) {
          mvLoading = false;
          fsMvBtn.classList.remove('mv-loading');
          if (!fsMvVideo.classList.contains('show')) fsMvBtn.style.color = '';
        }
      }
    }

    // ── MV 取流/换源公共逻辑（自动匹配与候选面板共用） ──
    /** 当前歌曲的 MV key */
    function currentSongMvKey() {
      return `${(fsSongTitle.textContent || '').trim()}|${(fsSongArtist.textContent || '').trim()}`;
    }

    /** 评分并排序 B站搜索结果：实现已外置到 src/lib/match.mjs */

    /** 两组关键词并发搜索并按 bvid 合并去重，返回评分排序后的候选 */
    async function searchMvCandidates(title, artist) {
      const [a, b] = await Promise.all([
        electronAPI.bilibiliSearch(`${title} ${artist} 官方MV`).catch(() => []),
        electronAPI.bilibiliSearch(`${title} ${artist} MV`).catch(() => []),
      ]);
      const map = new Map();
      for (const v of [...(a || []), ...(b || [])]) {
        if (v && v.bvid && !map.has(v.bvid)) map.set(v.bvid, v);
      }
      return scoreMvResults(Array.from(map.values()), title);
    }

    /** 彻底中断当前 MV 流（DASH 拉流/MediaSource/objectURL/视频源），但不动 UI 类名 */
    function teardownMvStream() {
      if (mvFetchAbort) {
        try { mvFetchAbort.abort(); } catch (e) { }
        mvFetchAbort = null;
      }
      if (_dashMediaSource) {
        const ms = _dashMediaSource;
        _dashMediaSource = null;
        try { if (ms.readyState === 'open') ms.endOfStream(); } catch (e) { }
        try { ms.close(); } catch (e) { }
      }
      if (mvDashUrl) {
        try { URL.revokeObjectURL(mvDashUrl); } catch (e) { }
        mvDashUrl = null;
      }
      try { fsMvVideo.pause(); } catch (e) { }
      fsMvVideo.removeAttribute('src');
      fsMvVideo.load();
    }

    /** 切歌/失效：作废旧令牌并销毁流（旧的异步回调不会再污染新状态） */
    function destroyMvPlayback() {
      mvLoadSeq++;
      teardownMvStream();
    }

    /** 致命错误（缓冲中断/视频流错误）：歌曲 MV 弹候选面板换源；独立视频弹居中错误层 */
    function onMvFatal(msg) {
      mvStreamBroken = true;
      if (!fsLyrics.classList.contains('show')) return; // 全屏层不可见时仅记录，不弹窗
      if (mvFatalNotifiedFor === mvLoadSeq) return;
      mvFatalNotifiedFor = mvLoadSeq;
      console.warn('MV 致命错误:', msg);
      if (mvVideoMode) showVideoError(msg, true);
      else openMvPicker({ error: msg + '，可换一个 MV 来源' });
    }

    /** 绑定起播对齐/错误监听，全部带代际令牌，旧令牌事件自动失效 */
    function bindMvReady(token, withAudio) {
      const onMeta = () => {
        if (token !== mvLoadSeq) { fsMvVideo.removeEventListener('loadedmetadata', onMeta); return; }
        fsMvVideo.removeEventListener('loadedmetadata', onMeta);
        if (!withAudio) mvAlignToSong(); // 独立视频按自身时间轴播放，不对齐歌曲
      };
      const onCp = () => {
        if (token !== mvLoadSeq) { fsMvVideo.removeEventListener('canplay', onCp); return; }
        fsMvVideo.removeEventListener('canplay', onCp);
        mvFatalNotifiedFor = 0; // 已成功出画，允许后续再次报错时提示
        mvStreamBroken = false;  // 流确实可用，清除损坏标记
        hideVideoError();
        if (!withAudio) mvAlignToSong();
      };
      const onErr = () => {
        fsMvVideo.removeEventListener('loadedmetadata', onMeta);
        fsMvVideo.removeEventListener('canplay', onCp);
        fsMvVideo.removeEventListener('error', onErr);
        if (token !== mvLoadSeq) return; // 换源 teardown 清空 src 引起的报错，忽略
        const ve = fsMvVideo.error;
        onMvFatal(ve ? ('视频流错误（code ' + ve.code + '）') : '视频流错误');
      };
      fsMvVideo.addEventListener('loadedmetadata', onMeta);
      fsMvVideo.addEventListener('canplay', onCp);
      fsMvVideo.addEventListener('error', onErr);
    }

    /**
     * 取流并播放指定候选（自动匹配/面板手选/独立视频共用）。
     * 第二参可为 token（歌曲 MV 旧调用）或 { token, withAudio }：
     * withAudio=true 表示 bilibili 独立视频（有声、独立时间轴、不联动歌曲）。
     */
    async function loadAndPlayMv(vid, opts) {
      let token, withAudio = false;
      if (opts && typeof opts === 'object') { token = opts.token; withAudio = !!opts.withAudio; }
      else token = opts;
      if (token == null) token = ++mvLoadSeq;
      if (token !== mvLoadSeq) return false;
      mvLoading = true;
      fsMvBtn.classList.add('mv-loading');
      // 立即中断旧流，避免多路下载/解码把播放卡死
      teardownMvStream();
      stopMvSync();
      if (withAudio) showVideoError('正在加载视频…', false); else hideVideoError();
      setMvRowPicking(vid.bvid, true);
      try {
        const urlRes = await electronAPI.bilibiliVideoUrl(vid.bvid);
        if (token !== mvLoadSeq) return false; // 已被更新的换源/切歌取代
        if (!urlRes || !urlRes.url) throw new Error('无法获取视频播放地址');
        currentMvVid = vid;
        mvFatalNotifiedFor = 0;
        mvStreamBroken = false;
        if (withAudio) {
          // 独立视频模式：有声播放，不写歌曲 MV 状态
          currentMvKey = null;
          currentMvUrlRes = null;
          fsMvVideo.muted = false;
          fsMvVideo.volume = Math.max(0, Math.min(1, parseFloat(fsMvBarVolume && fsMvBarVolume.value) || 0.8));
          updateMvBarVideoVolume();
          updateVideoStats(urlRes.stat, vid.play);
        } else {
          currentMvKey = currentSongMvKey();
          currentMvUrlRes = urlRes;
          fsMvVideo.muted = true;
        }
        fsMvVideo.classList.add('show');
        fsLyrics.classList.add('mv-mode');
        if (!withAudio) fsMvBtn.style.color = '#ff4757';
        showMvBar();
        if (urlRes.dash) {
          if (withAudio) {
            // 独立视频：DASH 音视频双轨合并
            await playDashMv(urlRes, token, true);
          } else {
            // 歌曲 MV：仅需视频轨（声音走主播放器），省一半带宽与卡顿源
            await playDashMv(urlRes, token, false);
          }
        } else {
          // Progressive MP4：直接通过 bilistream 播放（自带声音，muted 与否决定有无声）
          bindMvReady(token, withAudio);
          fsMvVideo.src = 'bilistream://play?url=' + encodeURIComponent(urlRes.url);
        }
        if (withAudio) {
          // 独立视频：按自身时间轴从头播放；不启动音画同步
          fsMvVideo.play().catch(e => console.warn('视频播放失败', e));
          updateMvBarPlayBtn();
          if (urlRes.cid) loadDanmakuForCid(urlRes.cid, token);
        } else {
          // 歌曲 MV：起播即对齐歌曲当前进度
          if (isPlaying) fsMvVideo.play().catch(e => console.warn('MV 播放失败', e));
          startMvSync();
        }
        closeMvPicker();
        return true;
      } catch (e) {
        if (token !== mvLoadSeq) return false;
        if (String(e && e.message) === 'AbortError') return false;
        console.error('MV 加载失败', e);
        if (withAudio) {
          showVideoError('视频加载失败：' + (e.message || e), true);
        } else {
          setMvRowFailed(vid.bvid, '加载失败：' + (e.message || e));
          onMvFatal('该 MV 加载失败（' + (e.message || e) + '）');
        }
        return false;
      } finally {
        if (token === mvLoadSeq) {
          mvLoading = false;
          fsMvBtn.classList.remove('mv-loading');
          setMvRowPicking(vid.bvid, false);
        }
      }
    }

    // DASH 播放：通过 MSE 流式播放视频轨（MV 本身静音、声音走主播放器，无需音频轨，省一半带宽与卡顿源）
    let _dashMediaSource = null; // 持有引用防止 GC
    /** 单次 read 加超时/中止：30 秒无新数据视为网络卡死，换源时立即中止，避免永久挂起 */
    function readChunkWithTimeout(reader, signal) {
      let t;
      return Promise.race([
        reader.read(),
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error('网络超时（30秒无数据）')), 30000); }),
        new Promise((_, rej) => {
          if (signal.aborted) return rej(new Error('AbortError'));
          signal.addEventListener('abort', () => rej(new Error('AbortError')), { once: true });
        }),
      ]).finally(() => clearTimeout(t));
    }

    /** 从 ReadableStream 流式读取并 append 到 SourceBuffer（边下边播，攒批 2MB；缓冲满自动淘汰已播旧数据） */
    async function pumpStreamIntoBuffer(resp, ms, buf, token, signal) {
      const reader = resp.body.getReader();
      const waitUpdateEnd = () => new Promise((resolve, reject) => {
        if (!buf.updating) return resolve();
        const cleanup = () => {
          buf.removeEventListener('updateend', onEnd);
          buf.removeEventListener('error', onErr);
          signal.removeEventListener('abort', onAbort);
          clearTimeout(t);
        };
        const t = setTimeout(() => { cleanup(); reject(new Error('SourceBuffer 更新超时')); }, 30000);
        const onEnd = () => { cleanup(); resolve(); };
        const onErr = () => { cleanup(); reject(new Error('SourceBuffer 错误')); };
        const onAbort = () => { cleanup(); reject(new Error('AbortError')); };
        buf.addEventListener('updateend', onEnd);
        buf.addEventListener('error', onErr);
        signal.addEventListener('abort', onAbort);
      });
      const mergeChunks = (chunks, bytes) => {
        const data = new Uint8Array(bytes);
        let off = 0;
        for (const c of chunks) { data.set(c, off); off += c.byteLength; }
        return data;
      };
      const appendData = async (data) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (token !== mvLoadSeq || signal.aborted) throw new Error('AbortError');
          if (ms.readyState !== 'open') throw new Error('MediaSource 已关闭');
          await waitUpdateEnd();
          try {
            buf.appendBuffer(data);
            await waitUpdateEnd();
            return;
          } catch (e) {
            // MSE 缓冲超限（长 MV 顺序下载）：淘汰播放位置 30s 之前的旧数据后重试
            if ((e.name === 'QuotaExceededError' || e.code === 22) && attempt < 2) {
              const removeEnd = Math.max(0, fsMvVideo.currentTime - 30);
              if (removeEnd > 5 && ms.readyState === 'open') {
                await waitUpdateEnd();
                buf.remove(0, removeEnd);
                await waitUpdateEnd();
                continue;
              }
            }
            throw e;
          }
        }
      };
      let pending = [], pendingBytes = 0;
      try {
        while (true) {
          const { done, value } = await readChunkWithTimeout(reader, signal);
          if (token !== mvLoadSeq) throw new Error('AbortError');
          if (done) break;
          pending.push(value);
          pendingBytes += value.byteLength;
          if (pendingBytes >= 2 * 1024 * 1024) {
            const batch = mergeChunks(pending, pendingBytes);
            pending = [];
            pendingBytes = 0;
            await appendData(batch);
          }
        }
        if (pendingBytes) await appendData(mergeChunks(pending, pendingBytes));
      } finally {
        try { reader.cancel(); } catch (e) { }
      }
    }

    async function playDashMv(urlRes, token, withAudio) {
      const ac = new AbortController();
      mvFetchAbort = ac;

      const ms = new MediaSource();
      _dashMediaSource = ms;
      if (mvDashUrl) { try { URL.revokeObjectURL(mvDashUrl); } catch (e) { } }
      const objUrl = URL.createObjectURL(ms);
      mvDashUrl = objUrl;
      bindMvReady(token, !!withAudio);
      fsMvVideo.src = objUrl;

      await new Promise((resolve, reject) => {
        const onOpen = () => { ms.removeEventListener('sourceopen', onOpen); clearTimeout(t); resolve(); };
        const onErr = () => { ms.removeEventListener('sourceopen', onOpen); clearTimeout(t); reject(new Error('MediaSource sourceopen 失败')); };
        const t = setTimeout(() => { ms.removeEventListener('sourceopen', onOpen); reject(new Error('MediaSource 打开超时')); }, 8000);
        ms.addEventListener('sourceopen', onOpen);
        ms.addEventListener('sourceerror', onErr);
      });
      if (token !== mvLoadSeq || ac.signal.aborted) throw new Error('AbortError');
      if (ms.readyState !== 'open') throw new Error('MediaSource 未就绪');

      const vMime = `video/mp4; codecs="${urlRes.videoCodec || 'avc1.4d401f'}"`;
      if (!MediaSource.isTypeSupported(vMime)) throw new Error('不支持视频编码: ' + vMime);

      const vBuf = ms.addSourceBuffer(vMime);
      vBuf.mode = 'segments';

      // 独立视频需要音频轨：独立 bilistream 拉流，与视频轨并行泵入同一个 MediaSource
      let aBuf = null;
      if (withAudio && urlRes.audioUrl) {
        const aMime = `audio/mp4; codecs="${urlRes.audioCodec || 'mp4a.40.2'}"`;
        if (MediaSource.isTypeSupported(aMime)) {
          aBuf = ms.addSourceBuffer(aMime);
          aBuf.mode = 'segments';
        }
      }

      // 只等响应头到达；数据体由后台任务流式泵入，边下边播。
      // signal 让换源/切歌能立即中断下载，杜绝旧流占满带宽导致新 MV 卡死
      const resp = await fetch('bilistream://play?url=' + encodeURIComponent(urlRes.url), { signal: ac.signal });
      if (token !== mvLoadSeq || ac.signal.aborted) throw new Error('AbortError');
      if (!resp.ok) throw new Error('视频流请求失败（HTTP ' + resp.status + '）');
      if (!resp.body) throw new Error('浏览器不支持流式响应');

      let aResp = null;
      if (aBuf) {
        aResp = await fetch('bilistream://play?url=' + encodeURIComponent(urlRes.audioUrl), { signal: ac.signal });
        if (token !== mvLoadSeq || ac.signal.aborted) throw new Error('AbortError');
        if (!aResp.ok || !aResp.body) { aBuf = null; } // 音频拉不到就退回纯画面
      }

      // 后台泵入：非中止类失败要冒泡到 UI（歌曲 MV 弹候选面板/独立视频弹错误层），不再静默卡死
      const videoPump = pumpStreamIntoBuffer(resp, ms, vBuf, token, ac.signal);
      const audioPump = aBuf ? pumpStreamIntoBuffer(aResp, ms, aBuf, token, ac.signal) : Promise.resolve();
      Promise.all([videoPump, audioPump]).then(() => {
        if (token !== mvLoadSeq || ac.signal.aborted) return;
        if (ms.readyState === 'open') { try { ms.endOfStream(); } catch (e) { } }
      }).catch((e) => {
        if (token !== mvLoadSeq || ac.signal.aborted) return;
        if (String(e.message) === 'AbortError') return;
        console.warn('MV 流式加载中断:', e);
        onMvFatal('视频缓冲中断（' + (e.message || '网络异常') + '）');
      });
    }

    // ── 添加音乐文件夹（支持多个，曲库为所有文件夹的合集） ──
    async function handleAddFolder() {
      showLoading(true);
      try {
        const result = await window.electronAPI.selectFolder();
        if (result.canceled || !result.dirPath) {
          showLoading(false);
          return;
        }
        if (musicDirs.includes(result.dirPath)) {
          dirsShowMsg('该文件夹已在列表中');
          showLoading(false);
          return;
        }
        // 加入列表并持久化，随后 refreshLibrary 增量合入新文件夹的歌曲
        musicDirs.push(result.dirPath);
        saveMusicDirs();
        renderDirsList();
        dirsShowMsg('');
        if (currentIndex === -1 || playlistData.length === 0) {
          showHomeView();
        }
        await refreshLibrary();
      } catch (err) {
        console.error('添加文件夹失败:', err);
      } finally {
        showLoading(false);
      }
    }

    /** 移除某个音乐文件夹（不删除磁盘文件，仅从曲库剔除） */
    async function removeMusicFolder(dirPath) {
      musicDirs = musicDirs.filter(d => d !== dirPath);
      saveMusicDirs();
      renderDirsList();
      dirsShowMsg('');
      fmDir = musicDirs.includes(fmDir) ? fmDir : (musicDirs[0] || null);
      await refreshLibrary();
    }

    /** 渲染"已添加的文件夹"列表 */
    function renderDirsList() {
      refreshLibBtn.style.display = musicDirs.length > 0 ? 'flex' : 'none';
      dirsList.innerHTML = '';
      if (musicDirs.length === 0) {
        dirsList.innerHTML = '<div class="fm-empty">尚未添加文件夹，点击下方「添加文件夹」开始</div>';
        return;
      }
      musicDirs.forEach((dir) => {
        const row = document.createElement('div');
        row.className = 'fm-row';
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const name = document.createElement('span');
        name.className = 'fm-name';
        name.textContent = dir;
        name.title = dir;
        row.appendChild(name);
        const delBtn = document.createElement('button');
        delBtn.className = 'fm-act danger';
        delBtn.textContent = '移除';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          // 二次确认防误移除
          if (delBtn.textContent === '确认移除') {
            removeMusicFolder(dir);
          } else {
            delBtn.textContent = '确认移除';
            setTimeout(() => { if (document.body.contains(delBtn)) delBtn.textContent = '移除'; }, 2500);
          }
        });
        row.appendChild(delBtn);
        dirsList.appendChild(row);
      });
    }

    let dirsMsgTimer = null;
    function dirsShowMsg(text) {
      if (!dirsMsg) return;
      dirsMsg.textContent = text || '';
      clearTimeout(dirsMsgTimer);
      if (text) dirsMsgTimer = setTimeout(() => { dirsMsg.textContent = ''; }, 4000);
    }

    // ── 刷新音乐库：重新扫描所有音乐文件夹，合入新歌、剪除已删除文件 ──
    async function refreshLibrary() {
      if (musicDirs.length === 0) return;
      refreshLibBtn.disabled = true;
      showLoading(true);
      try {
        // 扫描全部文件夹并按曲目唯一键去重合并（CUE 虚拟轨用 cueId，普通文件用 path）
        const results = await Promise.all(musicDirs.map(d => window.electronAPI.scanFolder(d)));
        const allFiles = [];
        const seen = new Set();
        results.forEach((result) => {
          if (result.error) {
            console.warn('扫描文件夹失败:', result.error);
            return;
          }
          result.files.forEach((f) => {
            const k = songKey(f);
            if (!seen.has(k)) {
              seen.add(k);
              allFiles.push(f);
            }
          });
        });
        // 合入新文件（按唯一键去重，已刮取的元数据全部保留；CUE 字段原样带入）
        const existingKeys = new Set(playlistData.map(i => songKey(i)));
        let added = 0;
        allFiles.forEach((f) => {
          if (!existingKeys.has(songKey(f))) {
            playlistData.push({
              path: f.path, name: f.name, ext: f.ext, meta: null, _loading: false,
              cue: !!f.cue, cueId: f.cueId, cueNo: f.cueNo,
              cueStart: f.cueStart, cueEnd: f.cueEnd,
              cueTitle: f.cueTitle, cueArtist: f.cueArtist, cueAlbum: f.cueAlbum,
            });
            added++;
          }
        });
        // 剪除已被删除/移走/所在文件夹被移除的文件（曲库与磁盘保持一致）
        const validKeys = new Set(allFiles.map(f => songKey(f)));
        const oldList = playlistData;
        const kept = oldList.filter(i => i.server || validKeys.has(songKey(i)));
        const removed = oldList.length - kept.length;
        if (removed > 0) {
          // 旧索引 → 新索引映射，修正最近播放记录与当前播放
          const idxMap = new Map();
          kept.forEach((it, ni) => idxMap.set(oldList.indexOf(it), ni));
          recentHistory = recentHistory.map(oi => idxMap.has(oi) ? idxMap.get(oi) : -1).filter(i => i >= 0);
          const curKey = currentIndex >= 0 ? songKey(oldList[currentIndex]) : null;
          playlistData = kept;
          if (curKey) {
            const ni = playlistData.findIndex(i => songKey(i) === curKey);
            if (ni >= 0) {
              currentIndex = ni;
            } else {
              // 正在播放的文件已被删除：停止播放并复位界面
              audio.pause();
              currentIndex = -1;
              isPlaying = false;
              updatePlayBtn();
              updatePlayerBarVisibility();
              playerPlaceholder.style.display = 'block';
              playerContent.classList.remove('show');
              barSongTitle.textContent = '未选择歌曲';
              barSongArtist.textContent = '—';
              setCover(null);
            }
          } else {
            currentIndex = -1;
          }
        }
        // 刷新各视图
        // 首次加载（最近播放为空）时从本地记录恢复"继续播放"
        if (recentHistory.length === 0) restoreRecentFromPaths();
        renderPlaylist(currentFilter);
        if (homeView.style.display !== 'none') renderHome();
        if (albumView.style.display !== 'none') {
          if (currentAlbumKey) showAlbumDetail(currentAlbumKey);
          else renderAlbumGrid();
        }
        updateMetaProgress();
        // 对所有缺少元数据的歌曲发起刮取（新歌 + 之前刮取失败的）
        requestMetaForAll();
        updateSettingsSummaries();
        console.log(`[刷新音乐库] 新增 ${added} 首，共 ${playlistData.length} 首`);
      } catch (err) {
        console.error('刷新音乐库失败:', err);
      } finally {
        refreshLibBtn.disabled = false;
        showLoading(false);
      }
    }

    // ── 事件绑定 ──
    // 视图引用
    const homeView = $('home-view');
    const playlistView = $('playlist-view');
    const playerView = $('player-view');
    const settingsView = $('settings-view');
    const settingsTabs = document.querySelectorAll('.settings-tab');
    const searchView = $('search-view');
    const albumView = $('album-view');
    const artistsView = $('artists-view');
    const serverView = $('server-view');
    const recommendView = $('recommend-view');
    const recentView = $('recent-view');
    const favoritesView = $('favorites-view');
    const biliView = $('bili-view');
    const audioView = $('audio-view');
    const tuneView = $('tune-view');
    const pluginsView = $('plugins-view');
    const favoritesList = $('favorites-list');
    const favoritesEmpty = $('favorites-empty');
    const favoritesCount = $('favorites-count');
    const favoritesBackBtn = $('favorites-back-btn');
    const navFavorites = $('nav-favorites');
    const barFavBtn = $('bar-fav-btn');
    const searchResultsList = $('search-results-list');
    const searchTitle = $('search-title');
    const searchCount = $('search-count');
    const searchBackBtn = $('search-back-btn');
    const refreshLibBtn = $('refresh-lib-btn');
    const allViews = [homeView, playlistView, playerView, settingsView, searchView, albumView, recommendView, recentView, favoritesView, biliView, audioView, tuneView, pluginsView, historyView, bcView, clView, fvView];

    // ── 自定义标题栏窗口控制 ──
    const isAndroid = /Android/i.test(navigator.userAgent);
    if (isAndroid) document.body.classList.add('is-android');
    (function setupTitlebar() {
      const winMinBtn = $('win-min-btn');
      const winMaxBtn = $('win-max-btn');
      const winCloseBtn = $('win-close-btn');
      // 安卓端无窗口控制概念，隐藏标题栏所有窗口按钮
      if (isAndroid) {
        winMinBtn.style.display = 'none';
        winMaxBtn.style.display = 'none';
        winCloseBtn.style.display = 'none';
        return; // 不绑定事件
      }
      const iconMax = winMaxBtn.querySelector('.icon-max');
      const iconRestore = winMaxBtn.querySelector('.icon-restore');
      winMinBtn.addEventListener('click', () => window.electronAPI.winMinimize());
      winMaxBtn.addEventListener('click', () => window.electronAPI.winToggleMaximize());
      winCloseBtn.addEventListener('click', () => requestAppClose());
      /** 根据最大化状态切换图标与提示 */
      function setMaximized(isMax) {
        iconMax.style.display = isMax ? 'none' : 'block';
        iconRestore.style.display = isMax ? 'block' : 'none';
        winMaxBtn.title = isMax ? '向下还原' : '最大化';
      }
      window.electronAPI.onWinMaximizeChange(setMaximized);
      window.electronAPI.winIsMaximized().then(setMaximized);
    })();

    // ── 关闭确认：应用内模态 + 关闭行为设置（ask=每次询问 / tray=最小化到托盘 / quit=直接退出） ──
    const CLOSE_ACTION_KEY = 'msp-close-action';
    const closeModal = $('close-modal');
    const closeRemember = $('close-remember');
    const closeActBtns = { ask: $('close-act-ask'), tray: $('close-act-tray'), quit: $('close-act-quit') };
    /** 读取关闭行为；未设置时返回 null（交由旧偏好迁移/默认询问） */
    function getCloseAction() {
      let act = null;
      try { act = store.getItem(CLOSE_ACTION_KEY); } catch (e) {}
      if (act === 'ask' || act === 'tray' || act === 'quit') return act;
      // 旧版本偏好迁移：localStorage 里的 msp-close-pref
      let legacy = null;
      try { legacy = store.getItem('msp-close-pref'); } catch (e) {}
      return legacy === 'tray' ? 'tray' : null;
    }
    /** 应用关闭行为：持久化 + 同步设置页按钮态 + 同步主进程托盘偏好 */
    function applyCloseAction(act) {
      if (act !== 'ask' && act !== 'tray' && act !== 'quit') act = 'ask';
      try { store.setItem(CLOSE_ACTION_KEY, act); } catch (e) {}
      Object.keys(closeActBtns).forEach((k) => {
        if (closeActBtns[k]) closeActBtns[k].classList.toggle('active', k === act);
      });
      if (window.electronAPI.winSetTrayPref) window.electronAPI.winSetTrayPref(act === 'tray');
    }
    function openCloseModal() { closeModal.classList.add('show'); }
    function hideCloseModal() { closeModal.classList.remove('show'); }
    /** 标题栏 X / Alt+F4 / 任务栏关闭入口 */
    function requestAppClose() {
      const act = getCloseAction() || 'ask';
      if (act === 'tray') window.electronAPI.winHideToTray();
      else if (act === 'quit') window.electronAPI.winQuitApp();
      else openCloseModal();
    }
    $('close-min-btn').addEventListener('click', () => {
      if (closeRemember.checked) applyCloseAction('tray');  // 勾选"不再询问"→记住为最小化
      hideCloseModal();
      window.electronAPI.winHideToTray();
    });
    $('close-quit-btn').addEventListener('click', () => {
      hideCloseModal();
      window.electronAPI.winQuitApp();
    });
    // 点击遮罩空白处关闭弹窗（不执行任何关闭动作）
    closeModal.addEventListener('click', (e) => { if (e.target === closeModal) hideCloseModal(); });
    // 主进程转发来的关闭请求（Alt+F4 / 任务栏右键关闭）
    window.electronAPI.onCloseRequested(() => requestAppClose());
    // 设置页：关闭行为分段按钮
    Object.keys(closeActBtns).forEach((act) => {
      if (closeActBtns[act]) closeActBtns[act].addEventListener('click', () => applyCloseAction(act));
    });
    // 初始化：本地已有选择直接用；否则参考主进程旧偏好，再默认"每次询问"
    const localCloseAct = getCloseAction();
    if (localCloseAct) {
      applyCloseAction(localCloseAct);
    } else if (window.electronAPI.winGetTrayPref) {
      window.electronAPI.winGetTrayPref()
        .then((min) => applyCloseAction(min ? 'tray' : 'ask'))
        .catch(() => applyCloseAction('ask'));
    } else {
      applyCloseAction('ask');
    }

    // 导航按钮
    const navHome = $('nav-home');
    const navPlaylist = $('nav-playlist');
    const navAlbum = $('nav-album');
    const navArtists = $('nav-artists');
    const navAudio = $('nav-audio');
    const navTune = $('nav-tune');
    const navBili = $('nav-bili');
    const settingsBtn = $('settings-btn');
    const navServer = $('nav-server');
    const navBtns = { home: navHome, playlist: navPlaylist, album: navAlbum, artists: navArtists, serverlib: navServer, favorites: navFavorites, bili: navBili, audio: navAudio, tune: navTune, plugins: $('nav-plugins'), settings: settingsBtn };

    // ── 侧栏滑动指示条：在 #sidebar-nav 内按钮背后滑移；设置按钮在 footer，不参与 ──
    const navIndicator = $('nav-indicator');
    const sidebarNav = $('sidebar-nav');
    const SB_NAV_KEYS = ['home', 'bili', 'playlist', 'album', 'favorites', 'audio', 'tune', 'plugins'];
    let sbIndicatorInit = false;   // 首次定位不做滑动动画
    let sbActiveKey = null;        // 当前高亮的导航项（供尺寸变化时重定位）
    function positionNavIndicator(key) {
      if (!navIndicator || !sidebarNav) return;
      sbActiveKey = key;
      const btn = SB_NAV_KEYS.includes(key) ? navBtns[key] : null;
      if (!btn) { navIndicator.style.opacity = '0'; return; }
      const cs = getComputedStyle(sidebarNav);
      const pl = parseFloat(cs.paddingLeft) || 0;
      const pr = parseFloat(cs.paddingRight) || 0;
      const place = () => {
        if (document.body.classList.contains('player-dock')) {
          // dock 模式：指示条是 20px 小竖条，垂直居中于选中按钮，仅滑动 transform
          navIndicator.style.transform = `translate3d(0, ${btn.offsetTop + (btn.offsetHeight - 20) / 2}px, 0)`;
        } else {
          navIndicator.style.height = btn.offsetHeight + 'px';
          navIndicator.style.left = pl + 'px';
          navIndicator.style.width = Math.max(0, sidebarNav.clientWidth - pl - pr) + 'px';
          navIndicator.style.transform = `translate3d(0, ${btn.offsetTop}px, 0)`;
        }
        navIndicator.style.opacity = '1';
      };
      if (!sbIndicatorInit) {
        // 首帧：关掉过渡直接就位，避免从顶部飞入
        const prev = navIndicator.style.transition;
        navIndicator.style.transition = 'none';
        place();
        void navIndicator.offsetHeight;
        navIndicator.style.transition = prev;
        sbIndicatorInit = true;
      } else {
        place();
      }
    }

    function setActiveNav(key) {
      Object.entries(navBtns).forEach(([k, btn]) => {
        if (btn) btn.classList.toggle('active', k === key);
      });
      positionNavIndicator(key);
      bus.emit(EVENTS.VIEW_CHANGE, { nav: key || null, source: 'navigation' });
    }

    // ── 侧栏折叠（只显示图标；状态持久化，窄屏由 CSS 自动强制图标态） ──
    const sbCollapseBtn = $('sb-collapse');
    const SIDEBAR_COLLAPSE_KEY = 'msp-sidebar-collapsed';
    function applySidebarCollapsed(v) {
      document.body.classList.toggle('sidebar-collapsed', !!v);
      if (sbCollapseBtn) sbCollapseBtn.title = v ? '展开侧栏' : '收起侧栏';
    }
    let sbCollapsed = false;
    try { sbCollapsed = store.getItem(SIDEBAR_COLLAPSE_KEY) === '1'; } catch (e) {}
    applySidebarCollapsed(sbCollapsed);
    if (sbCollapseBtn) {
      sbCollapseBtn.addEventListener('click', () => {
        const v = !document.body.classList.contains('sidebar-collapsed');
        applySidebarCollapsed(v);
        try { store.setItem(SIDEBAR_COLLAPSE_KEY, v ? '1' : '0'); } catch (e) {}
        // 立即冻结指示条过渡，避免首帧从旧位置滑入；后续校位由 ResizeObserver 逐帧完成
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        positionNavIndicator(sbActiveKey);
      });
    }
    // 侧栏宽度/内边距变化（折叠动画、窗口缩放、响应式断点）时逐帧校准指示条
    // 关键：尺寸动画期间必须关掉指示条自身的 transition，否则 transform 过渡会让它
    // 滞后于正在位移的导航按钮，出现「指示条与页面动画不同步」。
    let sbIndicatorNoTrans = false;
    let sbIndicatorRestoreTimer = 0;
    function setIndicatorTransitionFrozen(frozen) {
      if (!navIndicator) return;
      if (frozen) {
        if (!sbIndicatorNoTrans) {
          navIndicator.style.transition = 'none';
          sbIndicatorNoTrans = true;
        }
      } else {
        if (sbIndicatorNoTrans) {
          navIndicator.style.transition = '';
          sbIndicatorNoTrans = false;
        }
      }
    }
    function scheduleIndicatorTransitionRestore() {
      clearTimeout(sbIndicatorRestoreTimer);
      sbIndicatorRestoreTimer = setTimeout(() => setIndicatorTransitionFrozen(false), 260);
    }
    if (typeof ResizeObserver !== 'undefined' && sidebarNav) {
      let sbRoRaf = 0;
      const sbRo = new ResizeObserver(() => {
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        cancelAnimationFrame(sbRoRaf);
        sbRoRaf = requestAnimationFrame(() => {
          if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
        });
      });
      sbRo.observe(sidebarNav);
    } else {
      let sbRaf = 0;
      window.addEventListener('resize', () => {
        setIndicatorTransitionFrozen(true);
        scheduleIndicatorTransitionRestore();
        cancelAnimationFrame(sbRaf);
        sbRaf = requestAnimationFrame(() => {
          if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
        });
      });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (sbActiveKey && navBtns[sbActiveKey]) positionNavIndicator(sbActiveKey);
      }).catch(() => {});
    }

    // ── 视图注册表（P3）：16 个视图统一 mount/activate/deactivate/unmount ──
    const VIEW_DEFS = {
      home: { el: homeView, nav: 'home', activate: () => { setActiveNav('home'); renderHome(); } },
      playlist: { el: playlistView, nav: 'playlist', activate: () => { setActiveNav('playlist'); renderPlaylist(currentFilter); } },
      album: { el: albumView, nav: 'album', activate: () => { setActiveNav('album'); renderAlbumGrid(); } },
      artists: { el: artistsView, nav: 'artists', activate: () => { setActiveNav('artists'); renderArtists(); } },
      serverlib: { el: serverView, nav: 'serverlib', activate: () => { setActiveNav('serverlib'); loadServerLibrary(); } },
      player: { el: playerView, activate: () => setActiveNav(null) },
      search: { el: searchView, activate: () => setActiveNav(null) },
      settings: { el: settingsView, nav: 'settings', activate: () => {
        setActiveNav('settings');
        updateSettingsSummaries();
        const vol = Math.round(parseFloat(volumeSlider.value) * 100);
        settingsDefaultVolume.value = volumeSlider.value;
        settingsVolumeLabel.textContent = vol + '%';
        showSettingsSub('dirs');
      } },
      audio: { el: audioView, nav: 'audio', activate: () => { setActiveNav('audio'); initAudioSettings(); } },
      tune: { el: tuneView, nav: 'tune', activate: () => { setActiveNav('tune'); initTuneView(); } },
      plugins: { el: pluginsView, nav: 'plugins', activate: () => { setActiveNav('plugins'); refreshSidePlugins(); } },
      bili: { el: biliView, nav: 'bili', activate: () => { setActiveNav('bili'); initBiliView(); } },
      recommend: { el: recommendView },
      recent: { el: recentView },
      favorites: { el: favoritesView, nav: 'favorites' },
      history: { el: historyView },
      'bili-creative': { el: bcView },
      'bili-coinlog': { el: clView },
      'bili-fav': { el: fvView },
    };
    for (const [id, def] of Object.entries(VIEW_DEFS)) host.registerView(id, def);

    function showHomeView() { views.show('home'); }
    function showPlaylistView() { views.show('playlist'); }
    function showArtistsView() { views.show('artists'); }
    function showAlbumView() { views.show('album'); }
    function showPlayerView() {
      // dock（右侧停靠列）模式下，播放器固定在右栏，主区域不再切换为中央播放器视图
      if (document.body.classList.contains('player-dock')) { showHomeView(); return; }
      views.show('player');
    }
    function showSettingsView() { views.show('settings'); }
    function showAudioView() { views.show('audio'); }
    function showTuneView() { views.show('tune'); }
    function showPluginsView() { views.show('plugins'); }

    // ── 侧栏「插件」视图：显示能力、启用状态、安装 ──
    async function refreshSidePlugins() {
      const box = $('side-plugin-list');
      const note = $('plugin-active-note');
      if (!box) return;
      box.textContent = '';
      const api = window.electronAPI || {};
      if (!api.pluginList) { box.textContent = '当前版本不支持插件'; return; }
      try {
        const list = await api.pluginList();
        const active = list.filter((p) => p.status !== 'disabled');
        if (note) note.textContent = active.length
          ? `已启用 ${active.length} 个插件，正在参与音源 / 歌词处理。`
          : '当前没有启用插件，功能由内置实现提供。';
        if (!list.length) { box.textContent = '未发现插件'; return; }
        list.forEach((p) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2);';
          const info = document.createElement('div');
          info.style.cssText = 'flex:1;min-width:0;';
          const title = document.createElement('div');
          title.style.cssText = 'font-size:14px;font-weight:600;color:var(--text);';
          title.textContent = `${p.name}  v${p.version}`;
          const desc = document.createElement('div');
          desc.style.cssText = 'font-size:12px;color:var(--text-3);margin-top:4px;line-height:1.6;';
          const caps = p.permissions.map((x) => x.startsWith('http:proxy:') ? `访问 ${x.slice(11)}` : x).join(' · ');
          desc.textContent = `ID: ${p.id}　|　能力: ${caps || '无'}　|　状态: ${p.status}`;
          const activeTag = document.createElement('div');
          activeTag.style.cssText = 'font-size:11.5px;color:var(--accent);margin-top:4px;';
          activeTag.textContent = p.id === 'com.msp.bilibili' ? '正在为 B站搜索/热门/播放地址提供服务'
            : p.id === 'com.msp.lrclib' ? '正在为缺失歌词的歌曲提供 LRCLIB 歌词' : '';
          info.appendChild(title); info.appendChild(desc);
          if (activeTag.textContent) info.appendChild(activeTag);
          const btn = document.createElement('button');
          btn.className = 'fm-btn';
          btn.textContent = p.status === 'disabled' ? '启用' : '禁用';
          btn.addEventListener('click', async () => {
            if (p.status !== 'disabled') await api.pluginSetEnabled(p.id, false);
            else {
              const c = api.pluginConfirmPermissions ? await api.pluginConfirmPermissions(p.id) : { ok: true };
              if (!c.ok) return;
              await api.pluginSetEnabled(p.id, true);
            }
            refreshSidePlugins();
          });
          row.appendChild(info); row.appendChild(btn);
          box.appendChild(row);
        });
      } catch (e) { box.textContent = '插件列表读取失败: ' + e.message; }
    }
    const sideInstallBtn = $('side-plugin-install');
    if (sideInstallBtn) {
      const fileInput = $('side-plugin-file');
      sideInstallBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const api = window.electronAPI || {};
        if (!api.pluginInstall) return;
        const r = await api.pluginInstall(file.path);
        if (r && r.id) refreshSidePlugins();
        fileInput.value = '';
      });
    }
    function showBiliView() { views.show('bili'); }

    // ── 音频输出 / 调音台 ──
    let bpEqBuilt = false;
    const EQ_PRESETS = {
      flat:       [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      pop:        [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2],
      rock:       [5, 4, 3, 1, -1, -1, 0, 2, 4, 5],
      classical:  [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
      jazz:       [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
      electronic: [5, 4, 2, 0, -2, 2, 1, 2, 4, 5],
      bass:       [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
      vocal:      [-2, -1, 0, 2, 3, 3, 2, 0, -1, -2],
      treble:     [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
    };

    /** 构建竖直 EQ 滑块（仅一次） */
    function buildEqSliders() {
      if (bpEqBuilt) return;
      bpEqBuilt = true;
      const wrap = $('bp-eq-sliders');
      wrap.innerHTML = '';
      EQ_FREQS.forEach((f, i) => {
        const col = document.createElement('div');
        col.className = 'bp-eq-col';
        const val = document.createElement('div');
        val.className = 'eq-val';
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = '-12';
        slider.max = '12';
        slider.step = '0.5';
        slider.value = bpCfg.gains[i] || 0;
        slider.dataset.idx = i;
        const freq = document.createElement('div');
        freq.className = 'eq-freq';
        freq.textContent = f >= 1000 ? (f / 1000) + 'k' : f;
        slider.addEventListener('input', () => {
          const g = parseFloat(slider.value);
          bpCfg.gains[i] = g;
          val.textContent = (g > 0 ? '+' : '') + g + ' dB';
          // 常规通路拖动即时试听；引擎通路在 change 时统一下发（firequalizer 每次重建 FFT 图）
          if (bpCfg.eqOn && !engineActive) applyWebEqLive();
        });
        slider.addEventListener('change', () => { saveBpCfg(); applyDspLive(); });
        col.appendChild(val);
        col.appendChild(slider);
        col.appendChild(freq);
        wrap.appendChild(col);
      });
      syncEqLabels();
    }

    function syncEqLabels() {
      const wrap = $('bp-eq-sliders');
      EQ_FREQS.forEach((f, i) => {
        const col = wrap.children[i];
        if (!col) return;
        col.querySelector('input').value = bpCfg.gains[i] || 0;
        const g = bpCfg.gains[i] || 0;
        col.querySelector('.eq-val').textContent = (g > 0 ? '+' : '') + g + ' dB';
      });
    }

    /** DSP 变化实时下发：引擎播放走 mpv（firequalizer/pan/afir）；HTML5 播放走 Web Audio 全链路 */
    function applyDspLive() {
      if (engineActive) {
        electronAPI.engineSetDsp(engineDspPayload())
          .then((res) => { if (res && res.ok === false) console.warn('[engine] DSP 应用失败:', res.error); })
          .catch((err) => console.warn('[engine] DSP 调用异常:', err));
      } else {
        // 在线歌曲 / 引擎未启用：Web Audio 调音图（用户点击事件中可建图）
        if (webDspWanted()) ensureWebEq();
        applyWebEqLive();
      }
      updateEqPathHint();
    }

    /** 应用 ReplayGain（仅引擎通路；若正在播放则重启当前曲目以立即生效） */
    async function applyReplayGain() {
      if (!electronAPI.engineSetReplayGain) return;
      const r = await electronAPI.engineSetReplayGain({
        mode: bpCfg.rgMode || 'off',
        preamp: bpCfg.rgPreamp || 0,
        clip: bpCfg.rgClip !== false,
      }).catch(() => null);
      if (r && r.needRestart && engineActive) await restartCurrentPlayback();
    }

    /** 开关变化后重启当前播放（engine 参数需重启生效） */
    async function restartCurrentPlayback() {
      if (currentIndex < 0 || currentIndex >= playlistData.length) return;
      const item = playlistData[currentIndex];
      // 在线歌曲不受引擎开关影响，继续走它原来的 HTML5 通路
      if (!item.path) return;
      const wasPlaying = isPlaying;
      const resumeRel = playTime(); // 重启前的轨内位置（CUE 轨为相对分轨起点的秒数）
      if (bpCfg.enabled && item.path) {
        const ok = await startEnginePlayback(item, { resumeRel });
        if (ok) return;
      }
      await stopEngine();
      const meta = item.meta;
      prepareHtml5Playback();
      audio.removeAttribute('crossorigin'); // 本地 file:// 同源
      audio.src = (meta && meta.fileUrl) ? meta.fileUrl : `file:///${encodeURI(item.path.replace(/\\/g, '/'))}`;
      // CUE 分轨 / 保持位置：元数据就绪后定位
      const seekTo = cueStartOf(item) + (Number.isFinite(resumeRel) ? resumeRel : 0);
      if (seekTo > 0) {
        const doSeek = () => { try { audio.currentTime = seekTo; } catch { /* ignore */ } };
        if (audio.readyState >= 1) doSeek();
        audio.addEventListener('loadedmetadata', doSeek, { once: true });
      }
      audio.load();
      if (wasPlaying) audio.play().catch(() => {});
    }

    /** 刷新引擎可用性显示（mpv / 自研 Rust） */
    async function renderEngineStatus() {
      const el = $('bp-engine-status');
      const sel = $('bp-engine-kind');
      try {
        const st = await electronAPI.engineStatus();
        const kind = st && st.kind === 'native' ? 'native' : 'mpv';
        if (sel) sel.value = kind;
        if (st && st.available) {
          const label = kind === 'native' ? '自研 Rust 引擎' : 'mpv / FFmpeg 解码核心';
          if (st.ready) {
            el.textContent = `● ${label} 就绪`;
          } else if (!bpCfg.enabled) {
            el.textContent = `● ${label} 可用，但「启用 Bit-perfect 引擎」总开关未开启，播放将不会使用引擎`;
            el.style.color = '#f59e0b';
            el.title = '到本页顶部打开「启用 Bit-perfect 引擎」开关';
            return;
          } else {
            el.textContent = `● ${label} 可用，等待播放`;
          }
          el.style.color = '#16a34a';
          if (st.error) el.title = st.error;
        } else {
          const hint = kind === 'native'
            ? '未检测到 Rust 引擎（bin/engine/msp-audio-engine.exe），请先运行 npm run build:engine'
            : '未检测到 mpv 引擎（bin/mpv/mpv.exe），将使用常规输出';
          el.textContent = '● ' + hint;
          el.style.color = '#ef4444';
        }
      } catch {
        el.textContent = '● 引擎状态未知';
        el.style.color = '#ef4444';
      }
    }

    /** 切换音频引擎（切换后重启当前播放以应用） */
    async function onEngineKindChange(e) {
      const kind = e.target.value === 'native' ? 'native' : 'mpv';
      try {
        const r = await electronAPI.engineSetKind(kind);
        if (!r || !r.ok) throw new Error('切换失败');
        if (kind === 'native') {
          const st = await electronAPI.engineStatus();
          if (!st || !st.nativeAvailable) {
            showToast && showToast('自研 Rust 引擎尚未构建，请先运行 npm run build:engine');
          }
        }
        await renderEngineStatus();
        if (bpCfg.enabled) await restartCurrentPlayback();
      } catch (err) {
        e.target.value = 'mpv';
        showToast && showToast('引擎切换失败：' + err.message);
        await renderEngineStatus();
      }
    }

    /** 刷新 DAC 实际输出参数显示（由 params 事件触发） */
    function renderEngineOutputInfo() {
      const el = $('bp-out-info');
      if (!engineOutInfo || !engineActive) { el.style.display = 'none'; return; }
      const sr = engineOutInfo.samplerate;
      const ch = engineOutInfo['channel-count'];
      const fmt = engineOutInfo.format;
      if (!sr) { el.style.display = 'none'; return; }
      const srText = sr >= 1000 ? (sr / 1000).toFixed(sr % 1000 ? 1 : 0) + ' kHz' : sr + ' Hz';
      const fmtText = fmt === 'dop' ? 'DSD (DoP)' : (fmt || '').replace(/^s/, 'PCM ').replace(/^float/, 'Float');
      el.textContent = `DAC 输出：${srText} · ${fmtText} · ${ch || '?'} 声道`;
      el.style.display = 'block';
    }

    // ── 信号路径面板（播放栏弹出）──
    const signalPanel = $('signal-panel');
    const spBtn = $('sp-btn');
    let spOpen = false;
    let spCtxRate = null;

    function spSrText(sr) {
      if (!sr) return '—';
      return sr >= 1000000 ? (sr / 1000000).toFixed(sr % 1000000 ? 2 : 0) + ' MHz'
        : sr >= 1000 ? (sr / 1000).toFixed(sr % 1000 ? 1 : 0) + ' kHz' : sr + ' Hz';
    }
    function spFmtText(fmt) {
      if (!fmt) return '—';
      if (fmt === 'dop') return 'DoP';
      if (fmt.startsWith('dsd')) return fmt.toUpperCase();
      if (fmt.startsWith('float')) return (parseInt(fmt.slice(5), 10) || 32) + 'bit Float';
      const bits = parseInt(fmt.slice(1), 10);
      return bits ? bits + 'bit' : fmt;
    }
    function spCodecText() {
      if (engineCodec) return String(engineCodec).toUpperCase();
      const item = playlistData[currentIndex];
      if (item && item.path) return (item.path.split('.').pop() || '').toUpperCase();
      return '—';
    }
    function spSourceSub() {
      if (currentOnlineMeta) return ({ netease: '网易云在线', qq: 'QQ 在线', kugou: '酷狗在线',
        youtube: 'YouTube 嵌入播放器', spotify: 'Spotify Connect' })[currentOnlineMeta.source] || '在线';
      const item = playlistData[currentIndex];
      if (engineActive && item && item.path) return item.path.split(/[\\/]/).pop();
      if (item) return '本地';
      return '在线串流';
    }
    function spGetCtxRate() {
      if (spCtxRate) return spCtxRate;
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        spCtxRate = ctx.sampleRate;
        ctx.close();
      } catch { spCtxRate = null; }
      return spCtxRate;
    }
    function spCard(label, value, sub) {
      return `<div class="sp-card"><div class="sp-label">${label}</div><div class="sp-value">${value}</div><div class="sp-sub2">${sub || '&nbsp;'}</div></div>`;
    }

    function renderSignalPanel() {
      if (!spOpen) return;
      let statusHtml, cardsHtml = '', chainHtml = '', layers = 0;

      if (engineActive && engineOutInfo) {
        const engineName = engineActiveKind === 'native' ? '自研 Rust' : 'mpv';
        statusHtml = '<span class="sp-status on">' + (bpCfg.exclusive ? '独占输出' : '直通输出') + ' · ' + engineName + '</span>';
        const inP = engineInInfo || {};
        const out = engineOutInfo;
        const proc = [];
        if (inP.samplerate && out.samplerate && inP.samplerate !== out.samplerate) {
          proc.push(`重采样 ${spSrText(inP.samplerate)}→${spSrText(out.samplerate)}`);
        }
        if (inP.format && out.format && inP.format !== out.format) {
          proc.push(`位深 ${spFmtText(inP.format)}→${spFmtText(out.format)}`);
        }
        if (bpCfg.eqOn) proc.push('10 段 EQ');
        if (bpCfg.pan !== 0) proc.push('声道平衡');
        if (bpCfg.width !== 100) proc.push('立体声宽度');
        if (bpCfg.irPath) proc.push('FIR 卷积');
        const dspOn = bpCfg.eqOn || bpCfg.irPath || bpCfg.pan !== 0 || bpCfg.width !== 100;
        cardsHtml =
          spCard('来源', `${spCodecText()} ${spSrText(inP.samplerate)} ${inP['channel-count'] || '?'}ch`, spSourceSub()) +
          spCard('处理', proc.length ? proc.join(' · ') : '直通（零处理）', (dspOn ? 'DSP 已启用' : 'Bit-perfect') + ' · ' + (engineActiveKind === 'native' ? '自研 Rust 引擎' : 'mpv 引擎')) +
          spCard('输出', bpCfg.exclusive ? 'WASAPI 独占' : '共享输出', `${spSrText(out.samplerate)} · ${spFmtText(out.format)} · ${out['channel-count'] || '?'}ch`) +
          spCard('时钟', `${spSrText(inP.samplerate || out.samplerate)} → ${spSrText(out.samplerate)}`,
            (inP.samplerate && inP.samplerate !== out.samplerate) ? '采样率转换已启用' : '原生采样率 · 无转换');
        const steps = [
          ['数据源', `${spCodecText()} · ${spSrText(inP.samplerate)}`],
          ['处理', proc.length ? proc.join(' · ') : '直通'],
          ['输出', `${bpCfg.exclusive ? '独占' : '共享'} ${spSrText(out.samplerate)} / ${spFmtText(out.format)}`],
        ];
        layers = steps.length;
        chainHtml = steps.map(([k, v]) => `<div class="sp-step"><span>${k}</span><span class="sp-step-val">${v}</span></div>`).join('');
      } else if (currentIndex >= 0 || currentOnlineMeta) {
        statusHtml = '<span class="sp-status off">标准输出</span>';
        const ctxRate = spGetCtxRate();
        const codec = currentOnlineMeta ? 'AAC' : spCodecText();
        const fx = [];
        if (bpCfg.eqOn) fx.push('10 段 EQ');
        if (bpCfg.pan !== 0) fx.push('声道平衡');
        if (bpCfg.width !== 100) fx.push('立体声宽度');
        if (bpCfg.reverbOn) fx.push('混响');
        const procText = fx.length ? 'Web Audio · ' + fx.join(' · ') : '浏览器解码';
        cardsHtml =
          spCard('来源', codec, spSourceSub()) +
          spCard('处理', procText, fx.length ? '调音台已启用' : '系统混音器参与') +
          spCard('输出', '系统混音 · 共享', ctxRate ? `设备输出 ${spSrText(ctxRate)}` : '') +
          spCard('时钟', ctxRate ? spSrText(ctxRate) : '—', '共享混音模式');
        const steps = [
          ['数据源', codec],
          ['处理', procText],
          ['输出', `系统混音 ${ctxRate ? spSrText(ctxRate) : ''}`],
        ];
        layers = steps.length;
        chainHtml = steps.map(([k, v]) => `<div class="sp-step"><span>${k}</span><span class="sp-step-val">${v}</span></div>`).join('');
      } else {
        statusHtml = '<span class="sp-status off">未播放</span>';
        cardsHtml = spCard('状态', '暂无播放', '播放歌曲后显示链路');
      }

      const cur = playlistData[currentIndex];
      const curTitle = currentOnlineMeta ? currentOnlineMeta.name : (cur ? (cur.title || cur.name || '—') : '');
      const subText = curTitle ? `${curTitle} / ${engineActive && engineOutInfo ? spSrText(engineOutInfo.samplerate) : ''}` : '';
      signalPanel.innerHTML = `
        <div class="sp-head">
          <span class="sp-title">信号路径</span>
          ${statusHtml}
          <button class="sp-close" id="sp-close" title="关闭">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="sp-sub"><span>${subText}</span>${layers ? `<span class="sp-layers">${layers} 层链路</span>` : ''}</div>
        <div class="sp-cards">${cardsHtml}</div>
        ${chainHtml ? `<div class="sp-chain">${chainHtml}</div>` : ''}
        <div class="sp-meter" id="sp-meter">
          <div class="sp-meter-head"><span>实时电平 / 波形</span><span class="sp-meter-note" id="sp-meter-note"></span></div>
          <div class="sp-meter-bars">
            <div class="sp-meter-row"><span class="sp-meter-lbl">L</span>
              <div class="sp-meter-track"><div class="sp-meter-fill" id="sp-vol-l"></div></div>
              <span class="sp-meter-db" id="sp-db-l">-∞</span></div>
            <div class="sp-meter-row"><span class="sp-meter-lbl">R</span>
              <div class="sp-meter-track"><div class="sp-meter-fill" id="sp-vol-r"></div></div>
              <span class="sp-meter-db" id="sp-db-r">-∞</span></div>
          </div>
          <canvas class="sp-scope" id="sp-scope"></canvas>
        </div>
        <div class="sp-tip">面板数据仅供诊断参考，削波与劣化最终要用耳朵确认。</div>
        <div class="sp-foot"><button id="sp-open-audio">打开音频输出设置 →</button></div>
      `;
      $('sp-close').onclick = closeSignalPanel;
      $('sp-open-audio').onclick = () => { closeSignalPanel(); showAudioView(); };
      startSpMeter();
    }

    let spDrawRaf = 0;
    const spTimeBuf = new Uint8Array(2048);
    const spFloatL = new Float32Array(2048);
    const spFloatR = new Float32Array(2048);
    function spAccentStroke() {
      const c = getComputedStyle(document.body).getPropertyValue('--accent').trim();
      return c || '#3b82f6';
    }
    function spRms(arr) {
      let s = 0;
      for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
      return Math.sqrt(s / arr.length);
    }
    function spToDb(r) { return r <= 1e-6 ? -Infinity : 20 * Math.log10(r); }
    function spDrawMeter() {
      spDrawRaf = requestAnimationFrame(spDrawMeter);
      const scope = $('sp-scope');
      const fillL = $('sp-vol-l'), fillR = $('sp-vol-r');
      const dbL = $('sp-db-l'), dbR = $('sp-db-r');
      const note = $('sp-meter-note');
      if (!scope) { stopSpMeter(); return; }
      const ctx = scope.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      const W = scope.width = Math.max(1, Math.floor(scope.clientWidth * dpr));
      const H = scope.height = Math.max(1, Math.floor(scope.clientHeight * dpr));
      ctx.clearRect(0, 0, W, H);

      // 中线
      ctx.strokeStyle = 'rgba(127,127,127,0.25)';
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

      if (engineActive) {
        if (note) note.textContent = '独占输出：音频不经浏览器，无实时电平';
        ctx.strokeStyle = 'rgba(127,127,127,0.5)';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
        if (fillL) fillL.style.width = '0%';
        if (fillR) fillR.style.width = '0%';
        if (dbL) dbL.textContent = '-∞';
        if (dbR) dbR.textContent = '-∞';
        return;
      }

      // 标准输出：尝试建立 Web Audio 分析链路（惰性，仅本次面板打开期间读取）
      if (!webMeterL || !webMeterR) {
        try { ensureWebEq(); } catch (e) { /* ignore */ }
      }
      if (!webMeterL || !webMeterR) {
        if (note) note.textContent = '分析链路未就绪';
        if (fillL) fillL.style.width = '0%';
        if (fillR) fillR.style.width = '0%';
        return;
      }
      if (note) note.textContent = '';

      // 波形（取左声道时域）
      webMeterL.getByteTimeDomainData(spTimeBuf);
      ctx.strokeStyle = spAccentStroke();
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      const slice = W / spTimeBuf.length;
      for (let i = 0; i < spTimeBuf.length; i++) {
        const v = spTimeBuf[i] / 128.0; // 0..2
        const y = (v * H) / 2;
        const x = i * slice;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // 电平 RMS → dB
      webMeterL.getFloatTimeDomainData(spFloatL);
      webMeterR.getFloatTimeDomainData(spFloatR);
      const dbLv = spToDb(spRms(spFloatL));
      const dbRv = spToDb(spRms(spFloatR));
      const pctOf = (db) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      if (fillL) fillL.style.width = pctOf(dbLv) + '%';
      if (fillR) fillR.style.width = pctOf(dbRv) + '%';
      if (dbL) dbL.textContent = isFinite(dbLv) ? dbLv.toFixed(1) : '-∞';
      if (dbR) dbR.textContent = isFinite(dbRv) ? dbRv.toFixed(1) : '-∞';
    }
    function startSpMeter() {
      stopSpMeter();
      spDrawRaf = requestAnimationFrame(spDrawMeter);
    }
    function stopSpMeter() {
      if (spDrawRaf) { cancelAnimationFrame(spDrawRaf); spDrawRaf = 0; }
    }

    function openSignalPanel() {
      spOpen = true;
      signalPanel.style.display = 'block';
      spBtn.classList.add('on');
      renderSignalPanel();
      // 在用户点击手势内建立/恢复 Web Audio 分析链路，否则 AudioContext 会保持 suspended
      if (!engineActive) {
        try { ensureWebEq(); } catch (e) { /* ignore */ }
        if (webEqCtx && webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
      }
    }
    function closeSignalPanel() {
      spOpen = false;
      stopSpMeter();
      signalPanel.style.display = 'none';
      spBtn.classList.remove('on');
    }
    spBtn.addEventListener('click', () => { spOpen ? closeSignalPanel() : openSignalPanel(); });
    document.addEventListener('click', (e) => {
      if (!spOpen) return;
      if (signalPanel.contains(e.target) || e.target === spBtn || spBtn.contains(e.target)) return;
      closeSignalPanel();
    });

    /** 音频输出页初始化（引擎专属，每次进入同步 UI） */
    function initAudioSettings() {
      $('bp-enabled').checked = bpCfg.enabled;
      $('bp-exclusive').checked = bpCfg.exclusive;
      $('bp-softvol').checked = bpCfg.softvol;
      // 输出设备（异步枚举，保留当前选择）
      refreshDeviceSelect();
      $('bp-src').value = bpCfg.srcRate || 'off';
      $('bp-dither').value = bpCfg.dither || 'off';
      // ReplayGain
      $('bp-rg-mode').value = bpCfg.rgMode || 'off';
      $('bp-rg-preamp').value = bpCfg.rgPreamp ?? 0;
      $('bp-rg-preamp-val').textContent = dbText(bpCfg.rgPreamp || 0);
      $('bp-rg-clip').checked = bpCfg.rgClip !== false;
      // 缓冲与性能
      $('bp-buffer').value = bpCfg.bufferProfile || 'balanced';
      $('bp-lowpower').checked = !!bpCfg.lowPower;
      syncHwVolUI(false);
      // 引擎切换下拉框（只绑定一次）
      const kindSel = $('bp-engine-kind');
      if (kindSel && !kindSel._bound) {
        kindSel._bound = true;
        kindSel.addEventListener('change', onEngineKindChange);
      }
      renderEngineStatus();
      renderEngineOutputInfo();
    }

    /** 枚举 WASAPI 输出设备并填充下拉框 */
    async function refreshDeviceSelect() {
      const sel = $('bp-device');
      if (!sel || !electronAPI.engineDevices) return;
      try {
        const devs = await electronAPI.engineDevices();
        sel.innerHTML = '';
        (devs && devs.length ? devs : [{ id: 'auto', name: '自动选择（系统默认设备）' }]).forEach((d) => {
          const opt = document.createElement('option');
          opt.value = d.id;
          opt.textContent = d.name;
          sel.appendChild(opt);
        });
        sel.value = bpCfg.device || 'auto';
      } catch {
        sel.innerHTML = '<option value="auto">自动选择（系统默认设备）</option>';
      }
    }

    /** 硬件系统音量 UI 同步（startNow=true 时尝试拉起 PowerShell 控制进程） */
    async function syncHwVolUI(startNow) {
      const on = !!bpCfg.hwVolOn;
      $('bp-hwvol-on').checked = on;
      $('bp-hwvol-panel').style.display = on ? 'block' : 'none';
      if (!on || !electronAPI.hwVolStart) return;
      try {
        // hwVolStart 幂等：进程已在运行时直接回缓存值
        const r = await electronAPI.hwVolStart();
        if (r && r.ok) {
          if (Number.isFinite(r.volume)) {
            const pct = Math.round(r.volume * 100);
            $('bp-hwvol-slider').value = pct;
            $('bp-hwvol-val').textContent = pct + '%';
          }
          $('bp-hwvol-mute').textContent = r.muted ? '取消静音' : '静音';
          $('bp-hwvol-mute').classList.toggle('active', !!r.muted);
        }
      } catch { /* ignore */ }
    }

    function panLabel(v) {
      if (!v) return '居中';
      return v < 0 ? `左 ${-v}%` : `右 ${v}%`;
    }
    const dbText = (g) => (g > 0 ? '+' : '') + g + ' dB';

    /** 解析 Equalizer APO 文本，把 PK/Peaking 频段映射到最近 10 段增益 */
    function parseApoToGains(text) {
      const lines = String(text || '').split(/\r?\n/);
      const freqs = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
      const gains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      let found = false;
      for (const line of lines) {
        // 匹配：Filter: ON PK Fc 250 Hz Gain -3.0 dB Q 1.41
        const m = line.match(/Filter\s*\d*\s*:\s*ON\s+(?:PK|PEAK|Peaking)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+([-\d.]+)\s*dB/i);
        if (!m) continue;
        found = true;
        const fc = parseFloat(m[1]);
        const gain = parseFloat(m[2]);
        if (!Number.isFinite(fc) || !Number.isFinite(gain)) continue;
        // 找最近频点（对数距离）
        let best = 0, bestDist = Infinity;
        for (let i = 0; i < freqs.length; i++) {
          const d = Math.abs(Math.log2(fc / freqs[i]));
          if (d < bestDist) { bestDist = d; best = i; }
        }
        gains[best] = Math.max(-12, Math.min(12, Math.round(gain * 2) / 2));
      }
      return found ? gains : null;
    }

    /** 调音台所有控件与 bpCfg 对齐（每次进入页面调用） */
    function syncTuneControls() {
      $('bp-eq-on').checked = bpCfg.eqOn;
      $('bp-eq-panel').style.display = bpCfg.eqOn ? 'block' : 'none';
      syncEqLabels();
      $('bp-preamp').value = bpCfg.preamp;
      $('bp-preamp-val').textContent = dbText(bpCfg.preamp || 0);
      $('bp-pan').value = bpCfg.pan;
      $('bp-pan-val').textContent = panLabel(bpCfg.pan);
      $('bp-width').value = bpCfg.width;
      $('bp-width-val').textContent = bpCfg.width + '%';
      // 声道工具
      $('bp-mono').checked = !!bpCfg.mono;
      $('bp-swap').checked = !!bpCfg.swap;
      $('bp-inv-l').checked = !!bpCfg.invL;
      $('bp-inv-r').checked = !!bpCfg.invR;
      // Crossfeed
      $('bp-crossfeed-on').checked = !!bpCfg.crossfeedOn;
      $('bp-crossfeed-panel').style.display = bpCfg.crossfeedOn ? 'block' : 'none';
      $('bp-cf-strength').value = bpCfg.cfStrength;
      $('bp-cf-strength-val').textContent = bpCfg.cfStrength + '%';
      $('bp-cf-range').value = bpCfg.cfRange;
      $('bp-cf-range-val').textContent = bpCfg.cfRange + '%';
      // 压缩器 / 限幅器
      $('bp-comp-on').checked = !!bpCfg.compOn;
      $('bp-comp-panel').style.display = bpCfg.compOn ? 'block' : 'none';
      $('bp-comp-thresh').value = bpCfg.compThresh;
      $('bp-comp-thresh-val').textContent = bpCfg.compThresh + ' dB';
      $('bp-comp-ratio').value = bpCfg.compRatio;
      $('bp-comp-ratio-val').textContent = bpCfg.compRatio + ' : 1';
      $('bp-comp-attack').value = bpCfg.compAttack;
      $('bp-comp-attack-val').textContent = bpCfg.compAttack + ' ms';
      $('bp-comp-release').value = bpCfg.compRelease;
      $('bp-comp-release-val').textContent = bpCfg.compRelease + ' ms';
      $('bp-comp-makeup').value = bpCfg.compMakeup;
      $('bp-comp-makeup-val').textContent = dbText(bpCfg.compMakeup || 0);
      $('bp-lim-on').checked = !!bpCfg.limOn;
      $('bp-lim-panel').style.display = bpCfg.limOn ? 'block' : 'none';
      $('bp-lim-ceiling').value = bpCfg.limCeiling;
      $('bp-lim-ceiling-val').textContent = (bpCfg.limCeiling || 0).toFixed(1) + ' dB';
      // 延迟校正
      $('bp-delay-l').value = bpCfg.delayL;
      $('bp-delay-l-val').textContent = bpCfg.delayL + ' ms';
      $('bp-delay-r').value = bpCfg.delayR;
      $('bp-delay-r-val').textContent = bpCfg.delayR + ' ms';
      // 混响
      $('bp-reverb-on').checked = bpCfg.reverbOn;
      $('bp-reverb-panel').style.display = bpCfg.reverbOn ? 'block' : 'none';
      $('bp-reverb').value = bpCfg.reverb;
      $('bp-reverb-val').textContent = bpCfg.reverb + '%';
      updateIrUI();
      updateEqPathHint();
    }

    /** 调音台页初始化 */
    function initTuneView() {
      buildEqSliders();
      syncTuneControls();
    }

    function updateIrUI() {
      const has = !!bpCfg.irPath;
      $('bp-ir-clear').style.display = has ? '' : 'none';
      const nameEl = $('bp-ir-name');
      if (has) {
        nameEl.textContent = '已加载：' + bpCfg.irPath.split(/[\\/]/).pop();
        nameEl.style.display = 'block';
      } else {
        nameEl.style.display = 'none';
      }
    }

    // ── 音频输出页：引擎开关（初始化一次）──
    (function bindAudioSettings() {
      $('bp-enabled').addEventListener('change', async (e) => {
        bpCfg.enabled = e.target.checked;
        saveBpCfg();
        await restartCurrentPlayback();
      });
      $('bp-exclusive').addEventListener('change', async (e) => {
        bpCfg.exclusive = e.target.checked;
        saveBpCfg();
        if (engineActive) await restartCurrentPlayback();
      });
      $('bp-softvol').addEventListener('change', async (e) => {
        bpCfg.softvol = e.target.checked;
        saveBpCfg();
        if (engineActive) await restartCurrentPlayback();
      });
      $('bp-goto-tune').addEventListener('click', showTuneView);
      // 输出设备：保存后下次播放生效（引擎内部会在设备变化时重启）
      $('bp-device').addEventListener('change', (e) => {
        bpCfg.device = e.target.value || 'auto';
        saveBpCfg();
      });
      // 强制 SRC / 抖动：立即下发引擎（未播放则下次播放生效）
      $('bp-src').addEventListener('change', (e) => {
        bpCfg.srcRate = e.target.value;
        saveBpCfg();
        applyDspLive();
      });
      $('bp-dither').addEventListener('change', (e) => {
        bpCfg.dither = e.target.value;
        saveBpCfg();
        applyDspLive();
      });
      // ReplayGain
      $('bp-rg-mode').addEventListener('change', async (e) => {
        bpCfg.rgMode = e.target.value;
        saveBpCfg();
        await applyReplayGain();
      });
      $('bp-rg-preamp').addEventListener('input', (e) => {
        bpCfg.rgPreamp = parseFloat(e.target.value);
        $('bp-rg-preamp-val').textContent = dbText(bpCfg.rgPreamp);
      });
      $('bp-rg-preamp').addEventListener('change', async () => {
        saveBpCfg();
        await applyReplayGain();
      });
      $('bp-rg-clip').addEventListener('change', async (e) => {
        bpCfg.rgClip = e.target.checked;
        saveBpCfg();
        await applyReplayGain();
      });
      // 缓冲与性能
      $('bp-buffer').addEventListener('change', async (e) => {
        bpCfg.bufferProfile = e.target.value;
        saveBpCfg();
        if (!electronAPI.engineSetBuffer) return;
        const r = await electronAPI.engineSetBuffer(bpCfg.bufferProfile).catch(() => null);
        if (r && r.needRestart && engineActive) await restartCurrentPlayback();
      });
      $('bp-lowpower').addEventListener('change', async (e) => {
        bpCfg.lowPower = e.target.checked;
        saveBpCfg();
        if (!electronAPI.engineSetLowPower) return;
        const r = await electronAPI.engineSetLowPower(bpCfg.lowPower).catch(() => null);
        if (r && r.needRestart && engineActive) await restartCurrentPlayback();
      });
      // 硬件系统音量
      $('bp-hwvol-on').addEventListener('change', async (e) => {
        bpCfg.hwVolOn = e.target.checked;
        saveBpCfg();
        $('bp-hwvol-panel').style.display = bpCfg.hwVolOn ? 'block' : 'none';
        if (bpCfg.hwVolOn) await syncHwVolUI(true);
      });
      $('bp-hwvol-slider').addEventListener('input', (e) => {
        const pct = parseInt(e.target.value, 10);
        $('bp-hwvol-val').textContent = pct + '%';
        if (electronAPI.hwVolSet) electronAPI.hwVolSet(pct / 100).catch(() => {});
      });
      $('bp-hwvol-mute').addEventListener('click', async () => {
        if (!electronAPI.hwVolMute) return;
        const muted = $('bp-hwvol-mute').textContent.trim() !== '取消静音';
        await electronAPI.hwVolMute(muted).catch(() => {});
        $('bp-hwvol-mute').textContent = muted ? '取消静音' : '静音';
        $('bp-hwvol-mute').classList.toggle('active', muted);
      });
    })();

    // ── 调音台：EQ / 前置增益 / 声场 / 混响 / FIR（初始化一次）──
    (function bindTuneSettings() {
      $('bp-eq-on').addEventListener('change', (e) => {
        bpCfg.eqOn = e.target.checked;
        saveBpCfg();
        $('bp-eq-panel').style.display = bpCfg.eqOn ? 'block' : 'none';
        applyDspLive();
      });
      document.querySelectorAll('[data-eq-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = EQ_PRESETS[btn.dataset.eqPreset];
          if (!preset) return;
          bpCfg.gains = [...preset];
          saveBpCfg();
          syncEqLabels();
          applyDspLive();
        });
      });
      /** 水平参数滑块通用绑定：input 即时试听（Web 通路），change 落盘 + 引擎下发 */
      function bindLiveRange(id, key, fmt, live) {
        const el = $(id);
        el.addEventListener('input', () => {
          bpCfg[key] = parseFloat(el.value);
          fmt();
          if (!engineActive) applyWebEqLive();
          if (live) live();
        });
        el.addEventListener('change', () => { saveBpCfg(); applyDspLive(); });
      }
      bindLiveRange('bp-preamp', 'preamp', () => { $('bp-preamp-val').textContent = dbText(bpCfg.preamp || 0); });
      bindLiveRange('bp-pan', 'pan', () => { $('bp-pan-val').textContent = panLabel(bpCfg.pan); });
      bindLiveRange('bp-width', 'width', () => { $('bp-width-val').textContent = bpCfg.width + '%'; });
      bindLiveRange('bp-reverb', 'reverb', () => { $('bp-reverb-val').textContent = bpCfg.reverb + '%'; });
      $('bp-reverb-on').addEventListener('change', (e) => {
        bpCfg.reverbOn = e.target.checked;
        saveBpCfg();
        $('bp-reverb-panel').style.display = bpCfg.reverbOn ? 'block' : 'none';
        applyDspLive();
      });
      // ── 声道工具（开关：Web 实时，引擎 change 即下发）──
      function bindSwitch(id, key, panelId) {
        $(id).addEventListener('change', (e) => {
          bpCfg[key] = e.target.checked;
          saveBpCfg();
          if (panelId) $(panelId).style.display = bpCfg[key] ? 'block' : 'none';
          applyDspLive();
        });
      }
      bindSwitch('bp-mono', 'mono');
      bindSwitch('bp-swap', 'swap');
      bindSwitch('bp-inv-l', 'invL');
      bindSwitch('bp-inv-r', 'invR');
      bindSwitch('bp-crossfeed-on', 'crossfeedOn', 'bp-crossfeed-panel');
      bindSwitch('bp-comp-on', 'compOn', 'bp-comp-panel');
      bindSwitch('bp-lim-on', 'limOn', 'bp-lim-panel');
      bindLiveRange('bp-cf-strength', 'cfStrength', () => { $('bp-cf-strength-val').textContent = bpCfg.cfStrength + '%'; });
      bindLiveRange('bp-cf-range', 'cfRange', () => { $('bp-cf-range-val').textContent = bpCfg.cfRange + '%'; });
      bindLiveRange('bp-comp-thresh', 'compThresh', () => { $('bp-comp-thresh-val').textContent = bpCfg.compThresh + ' dB'; });
      bindLiveRange('bp-comp-ratio', 'compRatio', () => { $('bp-comp-ratio-val').textContent = bpCfg.compRatio + ' : 1'; });
      bindLiveRange('bp-comp-attack', 'compAttack', () => { $('bp-comp-attack-val').textContent = bpCfg.compAttack + ' ms'; });
      bindLiveRange('bp-comp-release', 'compRelease', () => { $('bp-comp-release-val').textContent = bpCfg.compRelease + ' ms'; });
      bindLiveRange('bp-comp-makeup', 'compMakeup', () => { $('bp-comp-makeup-val').textContent = dbText(bpCfg.compMakeup || 0); });
      bindLiveRange('bp-lim-ceiling', 'limCeiling', () => { $('bp-lim-ceiling-val').textContent = (bpCfg.limCeiling || 0).toFixed(1) + ' dB'; });
      bindLiveRange('bp-delay-l', 'delayL', () => { $('bp-delay-l-val').textContent = bpCfg.delayL + ' ms'; });
      bindLiveRange('bp-delay-r', 'delayR', () => { $('bp-delay-r-val').textContent = bpCfg.delayR + ' ms'; });
      $('bp-tune-reset').addEventListener('click', () => {
        bpCfg.gains = BP_DEFAULTS.gains.slice();
        bpCfg.preamp = 0;
        bpCfg.pan = 0;
        bpCfg.width = 100;
        bpCfg.reverbOn = false;
        bpCfg.reverb = 25;
        bpCfg.mono = false; bpCfg.swap = false; bpCfg.invL = false; bpCfg.invR = false;
        bpCfg.crossfeedOn = false; bpCfg.cfStrength = 20; bpCfg.cfRange = 50;
        bpCfg.compOn = false; bpCfg.compThresh = -18; bpCfg.compRatio = 3;
        bpCfg.compAttack = 20; bpCfg.compRelease = 250; bpCfg.compMakeup = 0;
        bpCfg.limOn = false; bpCfg.limCeiling = -1;
        bpCfg.delayL = 0; bpCfg.delayR = 0;
        saveBpCfg();
        syncTuneControls();
        applyDspLive();
      });
      // Equalizer APO 配置导入：解析 PK 频段映射到最近 10 段
      $('bp-apo-import').addEventListener('click', async () => {
        try {
          const f = await electronAPI.pickApoFile();
          if (!f) return;
          if (f.error || !f.content) {
            alert('读取 APO 文件失败：' + (f.error || '内容为空'));
            return;
          }
          const gains = parseApoToGains(f.content);
          if (!gains) {
            alert('未能在文件中找到可用的 PK/Peaking 频段。\n支持格式示例：Filter: ON PK Fc 250 Hz Gain -3.0 dB Q 1.41');
            return;
          }
          bpCfg.gains = gains;
          bpCfg.eqOn = true; // 导入后自动启用 EQ
          saveBpCfg();
          syncTuneControls();
          applyDspLive();
        } catch (err) {
          alert('导入 APO 失败：' + err.message);
        }
      });
      $('bp-ir-pick').addEventListener('click', async () => {
        try {
          const p = await electronAPI.pickIrFile();
          if (!p) return;
          bpCfg.irPath = p;
          saveBpCfg();
          updateIrUI();
          applyDspLive();
        } catch { /* ignore */ }
      });
      $('bp-ir-clear').addEventListener('click', () => {
        bpCfg.irPath = '';
        saveBpCfg();
        updateIrUI();
        applyDspLive();
      });
    })();


    async function refreshUpdateStatus() {
      const el = $('update-status');
      if (!el) return;
      const api = window.electronAPI || {};
      if (!api.updateStatus) { el.textContent = '当前版本不支持更新状态显示'; return; }
      try {
        const s = await api.updateStatus();
        const label = { done: '已安装', staged: '待更新', closing: '正在准备', swapping: '正在替换', verifying: '正在校验', rolled_back: '已回滚' }[s.phase] || s.phase;
        el.textContent = `当前版本 v${s.version || '?'} · 状态：${label}${s.lastUpdate ? ` · 上次更新 ${s.lastUpdate.from} → ${s.lastUpdate.to}` : ''}`;
      } catch { el.textContent = '更新状态读取失败'; }
    }

    // ── 插件管理（设置 → 插件）──
    async function refreshPluginUI() {
      const box = $('plugin-list');
      if (!box) return;
      box.textContent = '';
      const api = window.electronAPI || {};
      if (!api.pluginList) { box.textContent = '当前版本不支持插件管理'; return; }
      const list = await api.pluginList();
      if (!list.length) { box.textContent = '未发现插件'; return; }
      list.forEach((p) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);';
        const info = document.createElement('div');
        info.style.cssText = 'flex:1;min-width:0;';
        const title = document.createElement('div');
        title.style.cssText = 'font-size:13px;font-weight:600;color:var(--text);';
        title.textContent = `${p.name} · v${p.version}`;
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:11.5px;color:var(--text-3);margin-top:3px;';
        sub.textContent = `${p.id} · ${p.runtime} · ${p.status} · 权限: ${p.permissions.join(', ') || '无'}`;
        info.appendChild(title); info.appendChild(sub);
        const btn = document.createElement('button');
        btn.className = 'fm-btn';
        btn.textContent = p.status === 'disabled' ? '启用' : '禁用';
        btn.addEventListener('click', async () => {
          if (p.status !== 'disabled') {
            await api.pluginSetEnabled(p.id, false);
          } else {
            const confirm = api.pluginConfirmPermissions ? await api.pluginConfirmPermissions(p.id) : { ok: true };
            if (!confirm.ok) return;
            await api.pluginSetEnabled(p.id, true);
          }
          refreshPluginUI();
        });
        row.appendChild(info); row.appendChild(btn);
        box.appendChild(row);
      });
    }
    const pluginInstallBtn = $('plugin-install-btn');
    if (pluginInstallBtn) {
      const fileInput = $('plugin-install-file');
      pluginInstallBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const api = window.electronAPI || {};
        if (!api.pluginInstall) return;
        const result = await api.pluginInstall(file.path);
        if (result && result.id) refreshPluginUI();
        fileInput.value = '';
      });
    }

    /** 设置标签页定义：key → { onOpen } */
    const SETTINGS_SUB_PAGES = {
      lan: { onOpen: () => { refreshLanUI(); startLanPeersPoll(); } },
      dirs: { onOpen: () => { renderDirsList(); syncFmDirSelect(); if (fmDir) renderFileManager(); else { fmContent.style.display = 'none'; fmShowMsg('请先添加音乐文件夹'); } } },
      preview: { onOpen: () => loadPreviewAll() },
      playback: { onOpen: () => {} },
      theme: { onOpen: () => {} },
      accounts: { onOpen: () => refreshAccountsUI() },
      plugins: { onOpen: () => { refreshPluginUI(); refreshUpdateStatus(); } },
      about: { onOpen: () => {} },
      logs: { onOpen: () => initLogViewer() },
    };

    /** 切换设置标签：左侧高亮 + 右侧显示对应详情（不离开设置页） */
    function showSettingsSub(key) {
      const page = SETTINGS_SUB_PAGES[key];
      if (!page) return;
      // 高亮对应标签
      settingsTabs.forEach(tab => tab.classList.toggle('active', tab.dataset.tab === key));
      // 切换右侧详情
      document.querySelectorAll('#settings-view .sub-page').forEach(el => { el.style.display = 'none'; });
      const target = $('sub-' + key);
      if (target) target.style.display = 'block';
      page.onOpen();
    }

    // 导航按钮绑定
    navHome.addEventListener('click', showHomeView);
    navPlaylist.addEventListener('click', showPlaylistView);
    if (navArtists) navArtists.addEventListener('click', () => { views.show('artists'); });
    if (navServer) navServer.addEventListener('click', () => { views.show('serverlib'); });
    // ── 桌面歌词：把当前歌词行同步到独立的置顶透明窗口（自 friend 版移植）──
    let desktopLyricOpen = false;
    function desktopLyricPayload() {
      const idx = currentActiveLyricIdx;
      const line = idx >= 0 ? lyricsData[idx] : null;
      const nextLine = idx >= 0 && idx < lyricsData.length - 1 ? lyricsData[idx + 1] : null;
      return {
        cur: line ? (line.text || '') : '',
        trans: line && line.translation ? line.translation : '',
        next: nextLine ? (nextLine.text || '') : '',
        playing: !!isPlaying,
      };
    }
    function updateDesktopLyricButtons() {
      ['desktop-lyric-btn'].forEach((id) => {
        const el = $(id);
        if (el) el.classList.toggle('active', desktopLyricOpen);
      });
    }
    function pushDesktopLyric() {
      if (!desktopLyricOpen || !electronAPI.desktopLyricUpdate) return;
      electronAPI.desktopLyricUpdate(desktopLyricPayload());
    }
    async function toggleDesktopLyric() {
      try {
        const r = await electronAPI.desktopLyricToggle();
        desktopLyricOpen = !!(r && r.open);
        updateDesktopLyricButtons();
        if (desktopLyricOpen) pushDesktopLyric();
      } catch (err) { console.warn('[desktop-lyric] 切换失败:', err.message); }
    }
    if (electronAPI.onDesktopLyricState) {
      electronAPI.onDesktopLyricState((open) => {
        desktopLyricOpen = !!open;
        updateDesktopLyricButtons();
        if (desktopLyricOpen) pushDesktopLyric();
      });
    }
    if (electronAPI.desktopLyricIsOpen) {
      electronAPI.desktopLyricIsOpen().then((open) => { desktopLyricOpen = !!open; updateDesktopLyricButtons(); }).catch(() => {});
    }
    if (electronAPI.onDesktopLyricCommand) {
      electronAPI.onDesktopLyricCommand((cmd) => { if (cmd === 'toggle-play') $('play-btn').click(); });
    }
    setInterval(pushDesktopLyric, 500);
    const desktopLyricBtn = $('desktop-lyric-btn');
    if (desktopLyricBtn) desktopLyricBtn.addEventListener('click', () => toggleDesktopLyric());

    // ── 迷你播放器（自 friend 版移植）──
    function miniPlayerPayload() {
      const cs = getComputedStyle(document.body);
      return {
        title: barSongTitle.textContent || '',
        artist: barSongArtist.textContent || '',
        cover: barCoverImg.getAttribute('src') ? (barCoverImg.currentSrc || barCoverImg.src || '') : '',
        playing: !!isPlaying,
        cur: Math.max(0, playTime()),
        dur: Math.max(0, playDuration()),
        theme: document.body.dataset.theme === 'dark' ? 'dark' : 'light',
        accent: cs.getPropertyValue('--accent').trim(),
        accentContrast: cs.getPropertyValue('--accent-contrast').trim(),
        accentSoft: cs.getPropertyValue('--accent-soft').trim(),
        progress: cs.getPropertyValue('--progress-color').trim(),
        progressKnob: cs.getPropertyValue('--progress-knob').trim(),
      };
    }
    setInterval(() => {
      if (electronAPI.miniPlayerUpdate) electronAPI.miniPlayerUpdate(miniPlayerPayload());
    }, 500);
    const miniBtn = $('mini-btn');
    if (miniBtn) miniBtn.addEventListener('click', () => {
      electronAPI.openMiniPlayer().catch((err) => console.warn('[mini] 打开失败:', err.message));
    });
    if (electronAPI.onMiniPlayerCommand) {
      electronAPI.onMiniPlayerCommand((cmd) => {
        if (cmd === 'toggle-play') playBtn.click();
        else if (cmd === 'prev') prevBtn.click();
        else if (cmd === 'next') nextBtn.click();
      });
    }
    if (electronAPI.onMiniPlayerSeek) {
      electronAPI.onMiniPlayerSeek((ratio) => {
        const dur = playDuration();
        if (!dur) return;
        seekRelative(Math.max(0, Math.min(1, Number(ratio) || 0)) * dur);
      });
    }

    // ── 服务器曲库视图（自 friend 版移植，适配统一 API）──
    let slServerLibraryTracks = [];
    let slServerViewTracks = [];
    let slLibraryLoading = false;
    function slSongOf(t) {
      return {
        id: t.id != null ? t.id : t.track_key,
        trackKey: t.track_key || t.id,
        name: t.title || t.name || '未知曲目',
        artist: t.artist || '',
        album: t.album || '',
        duration: Number(t.duration) || 0,
      };
    }
    function fmtServerTime(sec) {
      const s = Math.max(0, Math.round(Number(sec) || 0));
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    function escHtmlSl(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function renderServerLibrary() {
      const list = $('server-list');
      const count = $('server-track-count');
      const q = (($('server-search-input') || {}).value || '').trim().toLowerCase();
      slServerViewTracks = q
        ? slServerLibraryTracks.filter((t) => [t.title, t.name, t.artist, t.album].some((v) => String(v || '').toLowerCase().includes(q)))
        : slServerLibraryTracks;
      if (!slServerViewTracks.length) {
        list.innerHTML = '<div class="server-empty">' + (q ? '没有匹配的歌曲' : '服务器曲库为空') + '</div>';
        count.textContent = q ? '0 / ' + slServerLibraryTracks.length + ' 首' : '0 首歌曲';
        return;
      }
      count.textContent = q
        ? slServerViewTracks.length + ' / ' + slServerLibraryTracks.length + ' 首'
        : slServerLibraryTracks.length + ' 首歌曲';
      list.innerHTML = slServerViewTracks.map((t, i) => {
        const sg = slSongOf(t);
        return '<div class="server-track-row" data-index="' + i + '">' +
          '<div class="server-track-cover"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>' +
          '<div class="server-track-main"><div class="server-track-title">' + escHtmlSl(sg.name) + '</div>' +
          '<div class="server-track-sub">' + (escHtmlSl([sg.artist, sg.album].filter(Boolean).join(' · ')) || '—') + '</div></div>' +
          '<div class="server-track-dur">' + (sg.duration ? fmtServerTime(sg.duration) : '—') + '</div></div>';
      }).join('');
      // 封面：走统一的服务器封面缓存
      if (typeof getServerCoverUrl === 'function') {
        list.querySelectorAll('.server-track-row').forEach((row, i) => {
          const key = slSongOf(slServerViewTracks[i]).trackKey;
          if (!key) return;
          const coverEl = row.querySelector('.server-track-cover');
          getServerCoverUrl(key).then((url) => {
            if (url && coverEl) coverEl.innerHTML = '<img src="' + url + '" alt="">';
          }).catch(() => {});
        });
      }
    }
    async function loadServerLibrary() {
      const notConn = $('server-not-connected');
      const list = $('server-list');
      const count = $('server-track-count');
      if (!electronAPI.mspSessionInfo || !electronAPI.mspRequest) return;
      let sess = null;
      try { sess = await electronAPI.mspSessionInfo(); } catch { /* ignore */ }
      if (!sess || !sess.hasSession) {
        slServerLibraryTracks = [];
        notConn.style.display = 'block';
        list.innerHTML = '';
        count.textContent = '';
        return;
      }
      notConn.style.display = 'none';
      if (slLibraryLoading) return;
      slLibraryLoading = true;
      count.textContent = '加载中…';
      try {
        const r = await electronAPI.mspRequest({ path: '/api/v1/library/tracks?limit=1000' });
        if (r && r.status === 200 && r.data && Array.isArray(r.data.tracks)) {
          slServerLibraryTracks = r.data.tracks;
          renderServerLibrary();
        } else {
          slServerLibraryTracks = [];
          list.innerHTML = '<div class="server-empty">读取失败：' + escHtmlSl((r && r.error) || (r && r.status === 401 ? '会话已过期，请重新登录' : '服务器返回异常')) + '</div>';
          count.textContent = '0 首歌曲';
        }
      } catch (e) {
        slServerLibraryTracks = [];
        list.innerHTML = '<div class="server-empty">读取失败：' + escHtmlSl(e.message) + '</div>';
        count.textContent = '0 首歌曲';
      } finally {
        slLibraryLoading = false;
      }
    }
    const serverSearchInput = $('server-search-input');
    if (serverSearchInput) serverSearchInput.addEventListener('input', () => renderServerLibrary());
    const serverList = $('server-list');
    if (serverList) serverList.addEventListener('click', (e) => {
      const row = e.target.closest('.server-track-row');
      if (!row) return;
      const i = Number(row.dataset.index) || 0;
      const t = slServerViewTracks[i];
      if (!t) return;
      const song = slSongOf(t);
      playServerSong(song, { queue: slServerViewTracks.map(slSongOf), queueIndex: i });
    });

    // ── 局域网互通：曲库同步 + 设置页控制（自 friend 版移植）──
    function buildLanTracks() {
      return playlistData
        .filter((it) => {
          if (it.cue || !it.path) return false;
          return !/^[a-z][a-z0-9+.-]*:/i.test(it.path) || /^[A-Za-z]:[\\/]/.test(it.path) || it.path.startsWith('\\\\') || it.path.startsWith('/');
        })
        .map((it) => {
          const m = it.meta || {};
          const ext = (it.ext || '').toLowerCase();
          const fallbackTitle = (it.name || '').replace(/\.[^.]+$/, '');
          return {
            title: m.title || fallbackTitle,
            artist: m.artist || '',
            album: m.album || '',
            duration: Math.round((m.duration || 0) * 1000),
            ext: ext.startsWith('.') ? ext : (ext ? '.' + ext : ''),
            path: it.path,
          };
        });
    }
    function escHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function osHostname() { try { return navigator.platform || '电脑'; } catch (e) { return '电脑'; } }
    let lanSyncScheduled = false;
    let lanRunning = false;
    function syncLanLibrarySoon() {
      if (!lanRunning || lanSyncScheduled) return;
      lanSyncScheduled = true;
      setTimeout(() => {
        lanSyncScheduled = false;
        if (!lanRunning) return;
        try { electronAPI.lanSyncLibrary(buildLanTracks()); } catch (e) { /* ignore */ }
      }, 2500);
    }
    setInterval(() => { if (lanRunning) { try { electronAPI.lanSyncLibrary(buildLanTracks()); } catch (e) {} } }, 10000);
    async function refreshLanUI() {
      const sw = $('lan-enabled'), nameInput = $('lan-name'), box = $('lan-status');
      if (!sw) return;
      let st;
      try { st = await electronAPI.lanGetStatus(); } catch (e) { box.textContent = '当前版本不支持局域网功能'; return; }
      const wasRunning = lanRunning;
      lanRunning = !!st.running;
      sw.checked = !!st.running;
      if (!nameInput.value) nameInput.value = st.name || '';
      if (st.running) {
        const ips = (st.ips && st.ips.length ? st.ips : (st.preferredIP ? [st.preferredIP] : []));
        box.innerHTML =
          '<span style="color:var(--accent);font-weight:600;">● 共享中</span> · 已共享 ' + st.count + ' 首歌曲<br>' +
          '电脑地址：' + (ips.length ? ips.map((ip) => 'http://' + ip + ':' + st.port).join('　') : '（未检测到局域网 IP）') + '<br>' +
          '<span style="color:var(--text-muted);">手机端打开「局域网」即可看到设备「' + escHtml(st.name) + '」，首次连接需输入配对码</span>';
      } else {
        box.textContent = '已关闭。开启后，同一 WiFi 下的手机才能发现这台电脑。';
      }
      renderLanPair(st);
      if (lanRunning && !wasRunning) syncLanLibrarySoon();
    }
    function renderLanPair(st) {
      const pinBox = $('lan-pin'), clientsBox = $('lan-clients');
      if (!pinBox) return;
      pinBox.textContent = st.running && st.pin ? st.pin : '------';
      const clients = (st.running && Array.isArray(st.clients)) ? st.clients : [];
      if (!clients.length) { clientsBox.innerHTML = '<span style="font-size:12px;color:var(--text-muted);">暂无已配对设备</span>'; return; }
      clientsBox.innerHTML =
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">已配对 ' + clients.length + ' 台设备：</div>' +
        clients.map((c) =>
          '<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;font-size:13px;">' +
          '<span>' + escHtml(c.name) + '</span>' +
          '<button class="fm-btn lan-unpair" data-id="' + escHtml(c.id) + '" style="padding:3px 10px;font-size:12px;">解除</button>' +
          '</div>').join('');
      clientsBox.querySelectorAll('.lan-unpair').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await electronAPI.lanUnpair(btn.dataset.id);
          refreshLanUI();
        });
      });
    }
    const lanPeerTokens = (() => {
      try { return JSON.parse(localStorage.getItem('msp_lan_peer_tokens') || '{}'); }
      catch (e) { return {}; }
    })();
    function saveLanPeerTokens() {
      try { localStorage.setItem('msp_lan_peer_tokens', JSON.stringify(lanPeerTokens)); } catch (e) {}
    }
    function peerKey(p) { return p.ip + ':' + p.port; }
    function peerBase(p) { return 'http://' + p.ip + ':' + p.port; }
    async function peerApi(p, apiPath) {
      return electronAPI.lanPeerRequest({ base: peerBase(p), path: apiPath, token: lanPeerTokens[peerKey(p)] || '' });
    }
    async function pairPhone(p) {
      const pin = String(prompt('输入手机「局域网 → 本机共享」屏幕上显示的 6 位配对码：') || '').trim();
      if (!/^\d{6}$/.test(pin)) { if (pin) alert('请输入 6 位数字配对码'); return false; }
      const r = await electronAPI.lanPeerRequest({
        base: peerBase(p), method: 'POST', path: '/api/pair',
        body: { pin, device: osHostname() },
      });
      if (r.status === 200 && r.data && r.data.token) {
        lanPeerTokens[peerKey(p)] = r.data.token;
        saveLanPeerTokens();
        return true;
      }
      alert(r.status === 403 ? '配对码不正确' : ('配对失败（' + (r.status || r.error || '无响应') + '）'));
      return false;
    }
    let lanPeersSig = '';
    async function renderLanPeers() {
      const box = $('lan-peers');
      if (!box) return;
      let peers = [];
      try { peers = await electronAPI.lanGetPeers(); } catch (e) { return; }
      peers = (peers || []).filter((x) => x.kind === 'mobile');
      const sig = peers.map((x) => peerKey(x) + ':' + x.count + ':' + x.name).join('|');
      if (sig === lanPeersSig) return;
      lanPeersSig = sig;
      if (!peers.length) { box.textContent = '暂无在线设备（需先开启本机共享以监听发现广播）'; return; }
      box.innerHTML = peers.map((x) => {
        const k = peerKey(x);
        const paired = lanPeerTokens[k];
        return '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;font-size:13px;">' +
          '<span><b>' + escHtml(x.name || '手机') + '</b> · ' + escHtml(k) + ' · ' + (x.count || 0) + ' 首' + (paired ? ' · <span style="color:var(--accent);">已配对</span>' : '') + '</span>' +
          '<button class="fm-btn lan-pair-btn" data-key="' + escHtml(k) + '" style="padding:4px 12px;font-size:12px;">' + (paired ? '刷新配对' : '配对') + '</button></div>';
      }).join('');
      box.querySelectorAll('.lan-pair-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const x = peers.find((pp) => peerKey(pp) === btn.dataset.key);
          if (x && await pairPhone(x)) { lanPeerTokens[peerKey(x)] = lanPeerTokens[peerKey(x)]; saveLanPeerTokens(); renderLanPeers(); }
        });
      });
    }
    let lanPeersTimer = null;
    function startLanPeersPoll() {
      stopLanPeersPoll();
      renderLanPeers();
      lanPeersTimer = setInterval(() => {
        if ($('sub-lan') && $('sub-lan').style.display !== 'none' && lanRunning) renderLanPeers();
      }, 3000);
    }
    function stopLanPeersPoll() { if (lanPeersTimer) { clearInterval(lanPeersTimer); lanPeersTimer = null; } }
    function initLanSettings() {
      const sw = $('lan-enabled'), nameInput = $('lan-name');
      if (!sw || sw._lanBound) return;
      sw._lanBound = true;
      sw.addEventListener('change', async () => {
        const r = await electronAPI.lanSet({ enabled: sw.checked, name: nameInput.value.trim() });
        if (!r || !r.ok) {
          alert('局域网服务启动失败：' + (r && r.error ? r.error : '未知错误'));
          sw.checked = false;
        }
        await refreshLanUI();
        if (sw.checked) syncLanLibrarySoon();
      });
      nameInput.addEventListener('change', async () => {
        await electronAPI.lanSet({ name: nameInput.value.trim() });
        await refreshLanUI();
      });
      const regen = $('lan-pin-regen');
      if (regen) regen.addEventListener('click', async () => {
        await electronAPI.lanRegenPin();
        await refreshLanUI();
      });
    }
    initLanSettings();
    refreshLanUI();


    if (electronAPI.onServerCacheProgress) {
      const cacheDoneOnce = new Set();
      electronAPI.onServerCacheProgress((d) => {
        if (!d || !d.trackKey) return;
        if (d.pct >= 100) {
          if (cacheDoneOnce.has(d.trackKey)) return;
          cacheDoneOnce.add(d.trackKey);
          const it = playlistData.find((x) => x.server && x.serverId === d.trackKey);
          if (it) { it.cachedPath = d.path; }
          const nm = it ? ((it.meta && it.meta.title) || it.name) : d.trackKey;
          showToast && showToast('《' + nm + '》已缓存，下次播放自动走无损引擎');
          if (it && it.server === false) renderPlaylist(currentFilter);
        }
      });
    }
    const artistsBackBtn = $('artists-back-btn');
    if (artistsBackBtn) artistsBackBtn.addEventListener('click', () => views.show('artists'));
    navAlbum.addEventListener('click', showAlbumView);
    navFavorites.addEventListener('click', showFavoritesView);
    navBili.addEventListener('click', showBiliView);
    navAudio.addEventListener('click', showAudioView);
    navTune.addEventListener('click', showTuneView);
    $('nav-plugins').addEventListener('click', showPluginsView);
    favoritesBackBtn.addEventListener('click', showHomeView);
    // 在线收藏同步按钮
    $('sync-netease-btn').addEventListener('click', () => syncOnlineFavorites('netease'));
    $('sync-qq-btn').addEventListener('click', () => syncOnlineFavorites('qq'));
    barFavBtn.addEventListener('click', () => {
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        toggleFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        toggleOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
    });
    settingsBtn.addEventListener('click', showSettingsView);

    // 设置左侧标签栏：点击切换右侧详情
    $('menu-dirs').addEventListener('click', () => showSettingsSub('dirs'));
    const menuLan = $('menu-lan');
    if (menuLan) menuLan.addEventListener('click', () => showSettingsSub('lan'));
    $('menu-preview').addEventListener('click', () => showSettingsSub('preview'));
    $('menu-playback').addEventListener('click', () => showSettingsSub('playback'));
    $('menu-theme').addEventListener('click', () => showSettingsSub('theme'));
    $('menu-plugins').addEventListener('click', () => showSettingsSub('plugins'));
    $('menu-about').addEventListener('click', () => showSettingsSub('about'));
    $('menu-logs').addEventListener('click', () => showSettingsSub('logs'));
    $('menu-accounts').addEventListener('click', () => showSettingsSub('accounts'));
    // 搜索结果页返回按钮
    searchBackBtn.addEventListener('click', showHomeView);
    // 推荐页 / 最近播放页返回按钮
    $('recommend-back-btn').addEventListener('click', showHomeView);
    $('recent-back-btn').addEventListener('click', showHomeView);
    // MSP 记忆：历史视图事件
    $('history-back-btn').addEventListener('click', showHomeView);
    // MSP 记忆：历史分段滑动胶囊指示器
    // 选中段背景由绝对定位的 .echo-tab-indicator 承担，切换时在两个按钮间平滑滑过
    const echoTabsBox = document.querySelector('.history-tabs');
    const echoTabIndicator = echoTabsBox ? echoTabsBox.querySelector('.echo-tab-indicator') : null;
    function positionEchoTabIndicator(animate) {
      if (!echoTabsBox || !echoTabIndicator) return;
      const active = echoTabsBox.querySelector('.echo-tab.active');
      if (!active) return;
      const place = () => {
        echoTabIndicator.style.width = active.offsetWidth + 'px';
        echoTabIndicator.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      };
      if (animate === false) {
        const prev = echoTabIndicator.style.transition;
        echoTabIndicator.style.transition = 'none';
        place();
        void echoTabIndicator.offsetHeight;
        echoTabIndicator.style.transition = prev;
      } else {
        place();
      }
    }
    // 分段容器尺寸变化（窗口缩放）时校位
    if (echoTabsBox && typeof ResizeObserver !== 'undefined') {
      let echoRoRaf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(echoRoRaf);
        echoRoRaf = requestAnimationFrame(() => positionEchoTabIndicator(false));
      }).observe(echoTabsBox);
    }
    $('history-tab-list').addEventListener('click', () => {
      $('history-tab-list').classList.add('active');
      $('history-tab-stats').classList.remove('active');
      $('history-list-pane').style.display = '';
      $('history-stats-pane').style.display = 'none';
      renderHistoryView();
      positionEchoTabIndicator(true);
    });
    $('history-tab-stats').addEventListener('click', () => {
      $('history-tab-stats').classList.add('active');
      $('history-tab-list').classList.remove('active');
      $('history-list-pane').style.display = 'none';
      $('history-stats-pane').style.display = '';
      renderStatsView();
      positionEchoTabIndicator(true);
    });
    $('history-search-input').addEventListener('input', (e) => {
      historyFilter.q = e.target.value;
      renderHistoryView();
    });
    $('history-src-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('.history-chip');
      if (!btn) return;
      $('history-src-chips').querySelectorAll('.history-chip').forEach(c => c.classList.toggle('active', c === btn));
      historyFilter.src = btn.dataset.src;
      renderHistoryView();
    });
    $('history-time-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('.history-chip');
      if (!btn) return;
      $('history-time-chips').querySelectorAll('.history-chip').forEach(c => c.classList.toggle('active', c === btn));
      historyFilter.time = btn.dataset.time;
      renderHistoryView();
    });
    $('history-completed-chip').addEventListener('click', () => {
      historyFilter.completedOnly = !historyFilter.completedOnly;
      $('history-completed-chip').classList.toggle('active', historyFilter.completedOnly);
      renderHistoryView();
    });
    // 专辑详情返回按钮
    $('album-back-btn').addEventListener('click', renderAlbumGrid);
    // 刷新音乐库按钮
    refreshLibBtn.addEventListener('click', refreshLibrary);

    const dirsList = $('dirs-list');
    const dirsMsg = $('dirs-msg');
    $('dirs-add-btn').addEventListener('click', handleAddFolder);
    const settingsDefaultVolume = $('settings-default-volume');
    const settingsVolumeLabel = $('settings-volume-label');

    settingsDefaultVolume.addEventListener('input', () => {
      const vol = Math.round(parseFloat(settingsDefaultVolume.value) * 100);
      settingsVolumeLabel.textContent = vol + '%';
      volumeSlider.value = settingsDefaultVolume.value;
      fsVolumeSlider.value = settingsDefaultVolume.value;
      updateVolume();
    });

    // ── 全屏弹出动画速率（0.4× 慢 ~ 2.5× 快）：CSS 变量 --fs-scale = 1/速率 ──
    const FS_SPEED_KEY = 'msp-fs-anim-speed';
    let fsAnimSpeed = 1;
    try {
      fsAnimSpeed = parseFloat(store.getItem(FS_SPEED_KEY));
      if (!Number.isFinite(fsAnimSpeed)) fsAnimSpeed = 1;
      fsAnimSpeed = Math.max(0.4, Math.min(2.5, fsAnimSpeed));
    } catch { fsAnimSpeed = 1; }
    /** 把速率写入根元素 CSS 变量（所有 fs 动画时长自动按比例缩放） */
    function applyFsAnimSpeed() {
      document.documentElement.style.setProperty('--fs-scale', String(1 / fsAnimSpeed));
    }
    applyFsAnimSpeed();
    const fsAnimSlider = $('fs-anim-speed');
    const fsAnimLabel = $('fs-anim-speed-label');
    fsAnimSlider.value = String(fsAnimSpeed);
    fsAnimLabel.textContent = fsAnimSpeed.toFixed(2) + '×';
    fsAnimSlider.addEventListener('input', () => {
      fsAnimSpeed = parseFloat(fsAnimSlider.value);
      fsAnimLabel.textContent = fsAnimSpeed.toFixed(2) + '×';
    });
    fsAnimSlider.addEventListener('change', () => {
      fsAnimSpeed = Math.max(0.4, Math.min(2.5, parseFloat(fsAnimSlider.value) || 1));
      try { store.setItem(FS_SPEED_KEY, String(fsAnimSpeed)); } catch { /* ignore */ }
      applyFsAnimSpeed();
    });

    // ── 系统媒体会话（SMTC）：统一接管引擎通路与 HTML5 通路，弹窗显示真实歌名/封面，硬件媒体键可控 ──
    const mediaSession = ('mediaSession' in navigator) ? navigator.mediaSession : null;
    /** 注册媒体键动作（只执行一次） */
    function setupMediaSession() {
      if (!mediaSession || mediaSession._mspBound) return;
      mediaSession._mspBound = true;
      try {
        mediaSession.setActionHandler('play', () => { if (!isPlaying) togglePlay(); });
        mediaSession.setActionHandler('pause', () => { if (isPlaying) togglePlay(); });
        mediaSession.setActionHandler('previoustrack', playPrev);
        mediaSession.setActionHandler('nexttrack', playNext);
        mediaSession.setActionHandler('stop', () => { if (isPlaying) togglePlay(); });
        mediaSession.setActionHandler('seekto', (d) => {
          if (d && Number.isFinite(d.seekTime)) seekRelative(d.seekTime);
        });
        mediaSession.setActionHandler('seekbackward', (d) => {
          const off = (d && Number.isFinite(d.seekOffset)) ? d.seekOffset : 10;
          seekRelative(Math.max(0, playTime() - off));
        });
        mediaSession.setActionHandler('seekforward', (d) => {
          const off = (d && Number.isFinite(d.seekOffset)) ? d.seekOffset : 10;
          const dur = playDuration();
          seekRelative(dur ? Math.min(dur, playTime() + off) : playTime() + off);
        });
      } catch { /* 某些动作不支持时忽略 */ }
    }
    /** 更新媒体会话元数据（歌名/艺人/专辑/封面） */
    function updateMediaSessionMeta({ title, artist, album, cover }) {
      if (!mediaSession) return;
      setupMediaSession();
      try {
        const artwork = cover ? [{ src: cover, sizes: '512x512' }] : [];
        mediaSession.metadata = new MediaMetadata({
          title: title || '未知歌曲',
          artist: artist && artist !== '—' ? artist : '',
          album: album && album !== '—' ? album : '',
          artwork,
        });
        mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      } catch { /* ignore */ }
      syncMediaSessionPosition(true);
    }
    /** 同步播放位置（系统弹窗进度条）；节流避免高频调用 */
    let lastMsPosSync = 0;
    function syncMediaSessionPosition(force) {
      if (!mediaSession) return;
      const now = performance.now();
      if (!force && now - lastMsPosSync < 2000) return;
      lastMsPosSync = now;
      try {
        const dur = playDuration() || 0;
        const pos = Math.max(0, Math.min(playTime(), dur || playTime()));
        mediaSession.setPositionState({
          duration: dur || Math.max(pos + 1, 1),
          playbackRate: 1,
          position: pos,
        });
      } catch { /* ignore */ }
    }
    setupMediaSession();

    const previewFolderPath = $('preview-folder-path');
    const previewList = $('preview-list');
    const previewMore = $('preview-more');

    /** 刷新设置主页菜单项右侧的摘要文字 */
    function updateSettingsSummaries() {
      // 标签栏已不显示摘要，保留函数以兼容调用
    }

    // ── 文件管理（设置子页）：新建文件夹 / 重命名 / 删除（移入回收站） ──
    const fmContent = $('fm-content');
    const fmFolders = $('fm-folders');
    const fmFiles = $('fm-files');
    const fmMsg = $('fm-msg');
    const fmDirSelect = $('fm-dir-select');
    let fmMsgTimer = null;
    function fmShowMsg(text) {
      fmMsg.textContent = text || '';
      clearTimeout(fmMsgTimer);
      if (text) fmMsgTimer = setTimeout(() => { fmMsg.textContent = ''; }, 4000);
    }

    /** 同步文件管理的根目录下拉框（选择管理哪个音乐文件夹） */
    function syncFmDirSelect() {
      fmDirSelect.innerHTML = '';
      musicDirs.forEach((dir) => {
        const opt = document.createElement('option');
        opt.value = dir;
        opt.textContent = dir;
        fmDirSelect.appendChild(opt);
      });
      if (musicDirs.length === 0) {
        fmDir = null;
        return;
      }
      if (!fmDir || !musicDirs.includes(fmDir)) fmDir = musicDirs[0];
      fmDirSelect.value = fmDir;
    }
    fmDirSelect.addEventListener('change', () => {
      fmDir = fmDirSelect.value || null;
      renderFileManager();
    });

    async function renderFileManager() {
      if (!fmDir) {
        fmContent.style.display = 'none';
        fmShowMsg('请先在上方添加音乐文件夹');
        return;
      }
      fmShowMsg('');
      const result = await window.electronAPI.fsList(fmDir);
      if (result.error) {
        fmContent.style.display = 'none';
        fmShowMsg(result.error);
        return;
      }
      fmContent.style.display = 'block';
      renderFmFolders(result.folders);
      renderFmFiles(result.files);
    }

    /** 文件变更（重命名/删除）后：重扫曲库 + 刷新列表 */
    async function afterFsChange() {
      await refreshLibrary();
      await renderFileManager();
      updateSettingsSummaries();
    }

    function buildFmActions(onRename, onDelete) {
      const wrap = document.createElement('span');
      wrap.className = 'fm-actions';
      wrap.style.cssText = 'display:flex; gap:4px; flex-shrink:0;';
      const renameBtn = document.createElement('button');
      renameBtn.className = 'fm-act';
      renameBtn.textContent = '重命名';
      const delBtn = document.createElement('button');
      delBtn.className = 'fm-act danger';
      delBtn.textContent = '删除';
      renameBtn.addEventListener('click', (e) => { e.stopPropagation(); onRename(); });
      delBtn.addEventListener('click', (e) => { e.stopPropagation(); onDelete(); });
      wrap.appendChild(renameBtn);
      wrap.appendChild(delBtn);
      return wrap;
    }

    /** 行内重命名：nameEl 换成输入框；extSuffix 为文件扩展名（文件夹传空串） */
    function startFmRename(row, nameEl, baseName, extSuffix, apply) {
      const actions = row.querySelector('.fm-actions');
      nameEl.style.display = 'none';
      if (actions) actions.style.display = 'none';
      const input = document.createElement('input');
      input.className = 'fm-input';
      input.value = baseName;
      const ok = document.createElement('button'); ok.className = 'fm-act'; ok.textContent = '确定';
      const cancel = document.createElement('button'); cancel.className = 'fm-act'; cancel.textContent = '取消';
      row.appendChild(input);
      if (extSuffix) {
        const extTag = document.createElement('span');
        extTag.className = 'fm-ext';
        extTag.textContent = extSuffix;
        row.appendChild(extTag);
      }
      row.appendChild(ok);
      row.appendChild(cancel);
      input.focus();
      input.select();
      const done = () => {
        input.remove(); ok.remove(); cancel.remove();
        row.querySelectorAll('.fm-ext').forEach(el => el.remove());
        nameEl.style.display = '';
        if (actions) actions.style.display = '';
      };
      cancel.addEventListener('click', done);
      ok.addEventListener('click', async () => {
        const val = input.value.trim();
        if (!val || val === baseName) { done(); return; }
        const err = await apply(val + extSuffix);
        if (err) { fmShowMsg(err); done(); return; }
        done();
        await afterFsChange();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') ok.click();
        if (e.key === 'Escape') done();
      });
    }

    /** 行内删除确认：两步操作防误删 */
    function startFmDelete(row, apply) {
      const actions = row.querySelector('.fm-actions');
      if (actions) actions.style.display = 'none';
      const confirmWrap = document.createElement('span');
      confirmWrap.style.cssText = 'display:flex; gap:6px; flex-shrink:0; align-items:center;';
      const txt = document.createElement('span');
      txt.className = 'fm-confirm-text';
      txt.textContent = '确认删除？';
      const ok = document.createElement('button'); ok.className = 'fm-act danger'; ok.textContent = '删除';
      const cancel = document.createElement('button'); cancel.className = 'fm-act'; cancel.textContent = '取消';
      confirmWrap.appendChild(txt);
      confirmWrap.appendChild(ok);
      confirmWrap.appendChild(cancel);
      row.appendChild(confirmWrap);
      const done = () => { confirmWrap.remove(); if (actions) actions.style.display = ''; };
      cancel.addEventListener('click', done);
      ok.addEventListener('click', async () => {
        const err = await apply();
        done();
        if (err) { fmShowMsg(err); return; }
        await afterFsChange();
      });
    }

    function renderFmFolders(folders) {
      fmFolders.innerHTML = '';
      if (folders.length === 0) {
        fmFolders.innerHTML = '<div class="fm-empty">暂无子文件夹</div>';
        return;
      }
      folders.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'fm-row';
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const name = document.createElement('span');
        name.className = 'fm-name is-folder';
        name.textContent = f.name;
        name.title = f.name;
        row.appendChild(name);
        row.appendChild(buildFmActions(
          () => startFmRename(row, name, f.name, '', async (newName) => {
            const r = await window.electronAPI.fsRename(f.path, newName);
            return r.error || '';
          }),
          () => startFmDelete(row, async () => {
            const r = await window.electronAPI.fsDelete(f.path);
            return r.error || '';
          })
        ));
        fmFolders.appendChild(row);
      });
    }

    function renderFmFiles(files) {
      fmFiles.innerHTML = '';
      const label = $('fm-files-label');
      if (label) label.textContent = `音频文件（${files.length}）`;
      if (files.length === 0) {
        fmFiles.innerHTML = '<div class="fm-empty">暂无音频文件</div>';
        return;
      }
      files.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'fm-row';
        row.innerHTML = '<svg class="fm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
        const name = document.createElement('span');
        name.className = 'fm-name';
        name.textContent = f.relPath;
        name.title = f.relPath;
        const ext = document.createElement('span');
        ext.className = 'fm-ext';
        ext.textContent = f.ext;
        row.appendChild(name);
        row.appendChild(ext);
        const base = f.name.slice(0, f.name.length - f.ext.length);
        row.appendChild(buildFmActions(
          () => startFmRename(row, name, base, f.ext, async (newFullName) => {
            const r = await window.electronAPI.fsRename(f.path, newFullName);
            return r.error || '';
          }),
          () => startFmDelete(row, async () => {
            const r = await window.electronAPI.fsDelete(f.path);
            return r.error || '';
          })
        ));
        fmFiles.appendChild(row);
      });
    }

    /** 新建文件夹：在文件夹列表顶部插入行内输入行 */
    function addFmMkdirRow() {
      fmFolders.querySelectorAll('.fm-row.editing').forEach(el => el.remove());
      const empty = fmFolders.querySelector('.fm-empty');
      if (empty) empty.remove();
      const row = document.createElement('div');
      row.className = 'fm-row editing';
      const input = document.createElement('input');
      input.className = 'fm-input';
      input.placeholder = '输入新文件夹名称';
      const ok = document.createElement('button'); ok.className = 'fm-act'; ok.textContent = '创建';
      const cancel = document.createElement('button'); cancel.className = 'fm-act'; cancel.textContent = '取消';
      row.appendChild(input);
      row.appendChild(ok);
      row.appendChild(cancel);
      fmFolders.prepend(row);
      input.focus();
      const done = () => row.remove();
      cancel.addEventListener('click', done);
      const submit = async () => {
        const val = input.value.trim();
        if (!val) { done(); return; }
        const r = await window.electronAPI.fsMkdir(fmDir, val);
        if (r.error) { fmShowMsg(r.error); return; }
        done();
        await renderFileManager();
      };
      ok.addEventListener('click', submit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') done();
      });
    }
    $('fm-mkdir-btn').addEventListener('click', async () => {
      if (!fmDir) { fmShowMsg('请先添加音乐文件夹'); return; }
      if (fmContent.style.display === 'none') await renderFileManager();
      if (fmContent.style.display !== 'none') addFmMkdirRow();
    });
    $('fm-refresh-btn').addEventListener('click', renderFileManager);
    
    // 播放控制
    playBtn.addEventListener('click', togglePlay);
    prevBtn.addEventListener('click', playPrev);
    nextBtn.addEventListener('click', playNext);

    // 播放模式
    modeBtn.addEventListener('click', () => {
      const modes = ['list', 'single', 'shuffle'];
      const idx = modes.indexOf(playMode);
      playMode = modes[(idx + 1) % modes.length];
      updateModeBtn();
    });

    shuffleBtn.addEventListener('click', () => {
      // 长按已触发范围切换，本次 click 只用于抑制模式切换
      if (shuffleLongPressed) { shuffleLongPressed = false; return; }
      playMode = playMode === 'shuffle' ? 'list' : 'shuffle';
      updateModeBtn();
    });
    // 右键（或长按）在 全部 / 同专辑 / 同艺术家 之间切换随机范围
    let shuffleLongPressed = false;
    shuffleBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      cycleShuffleScope();
    });
    let shufflePressTimer = null;
    shuffleBtn.addEventListener('mousedown', () => {
      shuffleLongPressed = false;
      shufflePressTimer = setTimeout(() => { cycleShuffleScope(); shufflePressTimer = null; shuffleLongPressed = true; }, 500);
    });
    ['mouseup', 'mouseleave'].forEach((ev) => shuffleBtn.addEventListener(ev, () => {
      if (shufflePressTimer) { clearTimeout(shufflePressTimer); shufflePressTimer = null; }
    }));
    // AB 复读（底部栏 + 全屏）
    $('ab-btn').addEventListener('click', () => { if (currentIndex >= 0 || engineActive) cycleAbPoint(); });
    $('fs-ab-btn').addEventListener('click', () => { if (currentIndex >= 0 || engineActive) cycleAbPoint(); });

    // 音量：底部栏 + 全屏共用
    volumeSlider.addEventListener('input', () => onVolumeInput(volumeSlider));
    fsVolumeSlider.addEventListener('input', () => onVolumeInput(fsVolumeSlider));
    muteBtn.addEventListener('click', toggleMute);
    fsMuteBtn.addEventListener('click', toggleMute);

    // 进度条：底部 + 全屏（共用同一拖拽状态）
    let isDragging = false;
    let dragBar = null;
    function bindSeekBar(barEl) {
      barEl.addEventListener('mousedown', (e) => {
        isDragging = true;
        dragBar = barEl;
        seekOn(barEl, e.clientX);
      });
      barEl.addEventListener('click', (e) => seekOn(barEl, e.clientX));
    }
    bindSeekBar(progressBarBg);
    bindSeekBar(fsProgressBarBg);
    // MV 条进度：视频模式 seek 视频本身，歌曲模式 seek 主播放器
    if (fsMvBarProgress) {
      fsMvBarProgress.addEventListener('mousedown', (e) => {
        isDragging = true;
        dragBar = fsMvBarProgress;
        if (mvVideoMode) seekMvVideoOnBar(e.clientX);
        else seekOn(fsMvBarProgress, e.clientX);
      });
      fsMvBarProgress.addEventListener('click', (e) => {
        if (mvVideoMode) seekMvVideoOnBar(e.clientX);
      });
    }

    // MV 控制条事件（视频模式走独立视频通路）
    if (fsMvBarPlay) fsMvBarPlay.addEventListener('click', () => {
      if (mvVideoMode) toggleMvVideoPlay(); else togglePlay();
    });
    if (fsMvBarPrev) fsMvBarPrev.addEventListener('click', () => {
      if (mvVideoMode) biliStep(-1); else playPrev();
    });
    if (fsMvBarNext) fsMvBarNext.addEventListener('click', () => {
      if (mvVideoMode) biliStep(1); else playNext();
    });
    if (fsMvBarMute) fsMvBarMute.addEventListener('click', () => {
      if (mvVideoMode) toggleMvVideoMute(); else toggleMute();
    });
    if (fsMvBarVolume) fsMvBarVolume.addEventListener('input', () => {
      if (mvVideoMode) {
        fsMvVideo.muted = false;
        fsMvVideo.volume = Number(fsMvBarVolume.value);
        updateMvBarVideoVolume();
      } else {
        onVolumeInput(fsMvBarVolume);
      }
    });
    if (fsMvBarCloseMv) fsMvBarCloseMv.addEventListener('click', () => {
      if (mvVideoMode) exitVideoMode(); else toggleMV();
    });
    if (fsMvBarPick) fsMvBarPick.addEventListener('click', () => openMvPicker());
    if (fsMvPickerClose) fsMvPickerClose.addEventListener('click', closeMvPicker);
    if (fsMvPickerScrim) fsMvPickerScrim.addEventListener('click', closeMvPicker);
    if (fsMvPickerRetry) fsMvPickerRetry.addEventListener('click', () => doMvPickerSearch({ forceRefresh: true }));
    if (fsMvPickerInput) {
      fsMvPickerInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doMvPickerCustomSearch(fsMvPickerInput.value);
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          closeMvPicker();
        }
      });
    }
    if (fsMvBarFav) fsMvBarFav.addEventListener('click', () => {
      if (currentIndex >= 0 && currentIndex < playlistData.length) {
        toggleFavorite(songKey(playlistData[currentIndex]));
      } else if (currentOnlineMeta && currentOnlineMeta.song) {
        toggleOnlineFavorite(currentOnlineMeta.song, currentOnlineMeta.source);
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (isDragging && dragBar) {
        if (mvVideoMode && dragBar === fsMvBarProgress) seekMvVideoOnBar(e.clientX);
        else seekOn(dragBar, e.clientX);
      }
    });
    document.addEventListener('mouseup', () => {
      isDragging = false;
      dragBar = null;
    });

    // 音频事件
    audio.addEventListener('play', () => {
      // 兜底：音频真正开始流动时恢复 Web Audio 上下文
      if (webEqCtx && webEqCtx.state === 'suspended') webEqCtx.resume().catch(() => {});
      updateEqPathHint();
    });
    audio.addEventListener('timeupdate', () => {
      updateProgress();
      updateLyricsHighlight();
      if (!audio.paused) playbackTick();
    });
    audio.addEventListener('loadedmetadata', () => {
      totalTimeEl.textContent = formatTime(playDuration());
    });
    audio.addEventListener('pause', () => {
      // 暂停即落盘断点（切歌前也会再存一次）
      if (!engineActive && currentIndex >= 0 && !audio.ended) {
        saveCurrentPosition(playTime(), playDuration());
        persistPositions();
      }
    });
    audio.addEventListener('ended', () => {
      // 有明确 cueEnd 的 CUE 虚拟轨由 playbackTick 在边界处处理；
      // 但若结束点超出文件实际时长（损坏/截断的 CUE），让自然结束流程兜底，避免卡死
      if (currentIndex >= 0 && playlistData[currentIndex] && playlistData[currentIndex].cue) {
        const it = playlistData[currentIndex];
        const en = cueEndOf(it);
        if (en != null && (!Number.isFinite(audio.duration) || en < audio.duration)) return;
      }
      // 自然播完：清除本曲断点（下次播放从头开始，避免残留末尾断点）
      if (currentIndex >= 0 && playlistData[currentIndex]) {
        try { delete resumePositions[songKey(playlistData[currentIndex])]; persistPositions(); } catch { /* ignore */ }
      }
      if (playMode === 'single') {
        seekRelative(0);
        audio.play().then(() => { isPlaying = true; updatePlayBtn(); }).catch(() => {
          // 直接重放失败（服务器流过期 / 媒体源异常）：重新走 playSong 换取新签名流
          if (currentIndex >= 0) playSong(currentIndex);
          else { isPlaying = false; updatePlayBtn(); }
        });
      } else {
        playNext();
      }
    });

    // 媒体错误：服务器流过期 / 文件被移动 / 解码失败——静默卡死的常见来源
    audio.addEventListener('error', () => {
      const err = audio.error;
      if (!err) return;
      if (err.code === MediaError.MEDIA_ERR_ABORTED) return; // 切歌时的正常中断
      if (activeOfficialSource) return;                        // 在线平台通路有自己的错误处理
      if (currentIndex < 0 || !playlistData[currentIndex]) return;
      const it = playlistData[currentIndex];
      console.warn('[audio-error]', err.code, err.message || '');
      if (playMode === 'single' && it.server) {
        // 单曲循环 + 服务器歌曲：重新签名重放
        playSong(currentIndex);
      } else if (it.server) {
        showToast && showToast('《' + ((it.meta && it.meta.title) || it.name) + '》播放失败，已跳下一首');
        playNext();
      } else {
        isPlaying = false; updatePlayBtn();
        showToast && showToast('《' + ((it.meta && it.meta.title) || it.name) + '》无法播放：' + (err.message || '媒体错误'));
      }
    });

    // 退出 / 刷新前落盘断点
    window.addEventListener('beforeunload', () => {
      try {
        if (currentIndex >= 0) saveCurrentPosition(playTime(), playDuration());
        persistPositions();
        finalizePlayEvent();
      } catch { /* ignore */ }
    });

    // 全屏
    fsBtn.addEventListener('click', toggleFullscreen);
    // MV 全屏按钮：让窗口进入/退出系统级全屏（纯音乐全屏也可用，不限于 MV）
    const fsFullscreenBtn = $('fs-top-fullscreen');
    const fsFullscreenSvg = fsFullscreenBtn.querySelector('svg');
    const FS_ENTER_ICON = '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
    const FS_EXIT_ICON = '<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/>';
    fsFullscreenBtn.addEventListener('click', () => {
      fsFullscreenBtn.classList.add('is-fullscreen');
      setTimeout(() => fsFullscreenBtn.classList.remove('is-fullscreen'), 300);
      electronAPI.toggleFullscreen();
      mvOsFullscreen = !mvOsFullscreen;
      fsFullscreenSvg.innerHTML = mvOsFullscreen ? FS_EXIT_ICON : FS_ENTER_ICON;
      fsFullscreenBtn.title = mvOsFullscreen ? '退出全屏' : '全屏';
    });
    if (isAndroid) {
      $('fs-top-close').style.display = 'none';
    } else {
      $('fs-top-close').addEventListener('click', () => requestAppClose());
    }
    // 全屏内控件
    fsPlayBtn.addEventListener('click', togglePlay);
    fsPrevBtn.addEventListener('click', playPrev);
    fsNextBtn.addEventListener('click', playNext);
    fsMvBtn.addEventListener('click', toggleMV);
    // 歌词手动滚动检测：滚轮/触摸/拖动滚动条时暂停自动跟随，停止 2.5s 后回到播放行
    // （程序化 scrollIntoView 不会触发 wheel/touch 事件，可可靠区分）
    fsLyricsContainer.addEventListener('wheel', pauseLyricAutoScroll, { passive: true });
    fsLyricsContainer.addEventListener('touchstart', pauseLyricAutoScroll, { passive: true });
    fsLyricsContainer.addEventListener('mousedown', pauseLyricAutoScroll);
    // 用户滚动期间（含拖滚动条）持续重置计时器；程序化回位时 userScrolling 为 false，不受影响
    fsLyricsContainer.addEventListener('scroll', () => {
      if (!lyricScrollState.userScrolling) return;
      clearTimeout(lyricScrollState.resumeTimer);
      lyricScrollState.resumeTimer = setTimeout(() => {
        lyricScrollState.userScrolling = false;
        followActiveLyric();
      }, 2500);
    }, { passive: true });
    // 应用内全屏，不再监听系统 fullscreenchange 事件

    // 键盘快捷键
    document.addEventListener('keydown', (e) => {
      // 任一引导显示时屏蔽全部全局快捷键
      if ($('onboarding') && $('onboarding').classList.contains('show')) return;
      if ($('ws-root') && !$('ws-root').hidden) return;
      if (e.code === 'Escape' && closeModal.classList.contains('show')) { hideCloseModal(); return; }
      if (e.target.tagName === 'INPUT') return;
      switch (e.code) {
        case 'Space':
          // 焦点在按钮上时浏览器会触发其 click，避免重复切换
          if (e.target.tagName === 'BUTTON') return;
          e.preventDefault();
          if (mvVideoMode) toggleMvVideoPlay(); else togglePlay();
          break;
        case 'ArrowRight':
          if (mvVideoMode) biliStep(1); else playNext();
          break;
        case 'ArrowLeft':
          if (mvVideoMode) biliStep(-1); else playPrev();
          break;
        case 'KeyF': toggleFullscreen(); break;
        case 'ArrowUp':
          if (mvVideoMode) {
            fsMvVideo.muted = false;
            fsMvVideo.volume = Math.min(1, fsMvVideo.volume + 0.05);
            updateMvBarVideoVolume();
          } else {
            volumeSlider.value = Math.min(1, parseFloat(volumeSlider.value) + 0.05); fsVolumeSlider.value = volumeSlider.value; updateVolume();
          }
          break;
        case 'ArrowDown':
          if (mvVideoMode) {
            fsMvVideo.muted = false;
            fsMvVideo.volume = Math.max(0, fsMvVideo.volume - 0.05);
            updateMvBarVideoVolume();
          } else {
            volumeSlider.value = Math.max(0, parseFloat(volumeSlider.value) - 0.05); fsVolumeSlider.value = volumeSlider.value; updateVolume();
          }
          break;
        case 'Escape':
          if (mvVideoMode) { exitVideoMode(); break; }
          if (fsMvPicker && fsMvPicker.classList.contains('show')) { closeMvPicker(); break; }
          if (isFullscreen) toggleFullscreen();
          else if (searchView.style.display !== 'none') showHomeView();
          else if (settingsView.style.display !== 'none') showHomeView();
          else if (recommendView.style.display !== 'none') showHomeView();
          else if (recentView.style.display !== 'none') showHomeView();
          else if (favoritesView.style.display !== 'none') showHomeView();
          else if (biliView.style.display !== 'none') showHomeView();
          break;
      }
    });

    // ── IPC 监听 ──
    setupEngineEvents(); // Bit-perfect 引擎事件（进度/结束/出错）
    removeSongInfoListener = window.electronAPI.onSongInfoResult((data) => {
      if (data.success && data.info) {
        // CUE 虚拟轨共享整轨路径，但它们不刮取元数据；只回填非 CUE 的普通文件项
        const idx = playlistData.findIndex(item => !item.cue && item.path === data.info.filePath);
        pendingMetaRequests = Math.max(0, pendingMetaRequests - 1);
        if (idx >= 0) {
          playlistData[idx].meta = data.info;
          playlistData[idx]._loading = false;
          metaDone++;
          updateMetaProgress();
          updatePlaylistItem(idx);
          // 可见页面只做封面/标题增量更新（不重建 DOM，避免刮取时整页闪烁）；
          // 专辑页/最近页/收藏页等在切回该页时全量渲染即为最新数据
          refreshVisibleCovers();
          // 搜索建议下拉打开时同步候选文本（下拉本身轻量更新，不影响主页）
          if (homeView.style.display !== 'none' && homeSuggestions.classList.contains('show')) {
            fillSuggestions(homeSuggestions, homeSearchInput.value.trim());
          }
          if (searchView.style.display !== 'none') {
            if (currentSearchQuery) showSearchResults(currentSearchQuery);
            if (searchPageSuggestions.classList.contains('show')) {
              fillSuggestions(searchPageSuggestions, searchPageInput.value.trim());
            }
          }
          // 如果当前正在播放这首歌，更新 UI
          if (idx === currentIndex) {
            const meta = data.info;
            setCover(meta.coverUrl);
            songTitle.textContent = meta.title;
            songArtist.textContent = meta.artist;
            songAlbum.textContent = meta.album;
            barSongTitle.textContent = meta.title;
            barSongArtist.textContent = meta.artist;
            fsSongTitle.textContent = meta.title;
            fsSongArtist.textContent = meta.artist;
            // 系统媒体会话：用刮取到的真实信息/封面更新
            updateMediaSessionMeta({ title: meta.title, artist: meta.artist, album: meta.album, cover: meta.coverUrl || null });
            // 引擎独占播放时不动 audio 元素；仅常规通路替换为在线试听源
            if (meta.fileUrl && !engineActive) {
              audio.src = meta.fileUrl;
              audio.load();
              if (isPlaying) {
                audio.play().catch(() => {});
              }
            }
            // 解析歌词
            if (meta.lyrics && meta.lyrics.syncedLyrics) {
              lyricsData = mergeLyricsTranslation(meta.lyrics.syncedLyrics, meta.lyrics.translationLyrics);
              renderFullscreenLyrics();
            } else if (meta.lyrics && meta.lyrics.plainLyrics) {
              lyricsData = [];
              renderFullscreenLyricsPlain(meta.lyrics.plainLyrics, meta.lyrics.translationLyrics);
            } else {
              lyricsData = [];
              renderFullscreenLyricsEmpty();
            }
          }
        }
      } else {
        // 刮取失败：复位加载状态并推进进度，避免卡在"加载中"
        pendingMetaRequests = Math.max(0, pendingMetaRequests - 1);
        metaDone++;
        updateMetaProgress();
        if (data.filePath) {
          const idx = playlistData.findIndex(item => !item.cue && item.path === data.filePath);
          if (idx >= 0) {
            playlistData[idx]._loading = false;
            updatePlaylistItem(idx);
          }
        }
        console.warn('元数据刮取失败:', data.filePath, data.error);
      }
    });

    // ── 大曲库检测弹窗 ──
    const largeLibModal = $('large-library-modal');
    const largeLibDesc = $('large-library-desc');
    const largeLibStartBtn = $('large-lib-start-btn');
    const largeLibLaterBtn = $('large-lib-later-btn');
    // 监听主进程的大曲库检测事件：暂停批量刮取，弹窗让用户选择
    window.electronAPI.onLargeLibraryDetected((data) => {
      const count = (data && typeof data.count === 'number') ? data.count : playlistData.length;
      largeLibDesc.textContent = `您的曲库有 ${count} 首歌曲。是否开始刮取元数据（封面、歌词等）？`;
      // 暂停批量刮取，等待用户选择（弹窗期间 virtualScroll 仍可按需加载可视区元数据）
      allowBulkScrape = false;
      largeLibModal.classList.add('show');
    });
    // “开始刮取”：对所有歌曲发起 requestSongInfo（带刮取进度统计）
    largeLibStartBtn.addEventListener('click', () => {
      largeLibModal.classList.remove('show');
      allowBulkScrape = true;
      requestMetaForAll();
    });
    // “稍后再说”：只显示文件名，不批量刮取（靠虚拟滚动按需加载）
    largeLibLaterBtn.addEventListener('click', () => {
      largeLibModal.classList.remove('show');
      allowBulkScrape = false;
    });
    // 遮罩点击不关闭：必须选择一个按钮（此处不绑定 mask 关闭逻辑）

    // ── 扫描进度条 ──
    const scanProgressEl = $('scan-progress');
    const scanProgressText = $('scan-progress-text');
    const scanProgressFill = $('scan-progress-fill');
    const scanProgressCount = $('scan-progress-count');
    window.electronAPI.onScanProgress((data) => {
      if (!data) return;
      bus.emit(EVENTS.SCAN_PROGRESS, { ...data });
      // 完成 / 结束：隐藏进度条
      if (data.phase === 'done' || data.done) {
        scanProgressEl.classList.remove('show');
        return;
      }
      const total = data.total || 0;
      const current = data.current || 0;
      const pct = (typeof data.percent === 'number')
        ? data.percent
        : (total ? Math.min(100, Math.round((current / total) * 100)) : 0);
      scanProgressText.textContent = data.text || '扫描曲库中…';
      scanProgressFill.style.width = pct + '%';
      scanProgressCount.textContent = total ? `${current}/${total}` : '';
      scanProgressEl.classList.add('show');
    });

    // ── 主题切换 ──
    const THEME_KEY = 'hermes-theme';
    const themeLightBtn = $('theme-light');
    const themeDarkBtn = $('theme-dark');

    // ── 文字颜色统一管理：设置 → 个性化 → 文字颜色（明暗各三级，body 内联覆盖）──
    const TEXT_CFG_KEY = 'msp-text-cfg';
    const TEXT_DEFAULTS = { light: { p: '#1C1B1A', s: '#6B6A68', t: '#9C9A97' }, dark: { p: '#ECEAE6', s: '#B8B5AE', t: '#8A8881' } };
    let textCfg = null;
    try { textCfg = JSON.parse(store.getItem(TEXT_CFG_KEY) || 'null'); } catch { textCfg = null; }
    function applyTextColors() {
      const bs = document.body.style;
      ['--text', '--text-primary', '--text-2', '--text-secondary', '--text-3', '--text-tertiary', '--text-muted'].forEach((v) => bs.removeProperty(v));
      // 自定义壁纸开启时，文字色由遮罩体系自适应接管，覆盖不生效
      if (document.body.classList.contains('bg-active')) return;
      const theme = document.body.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      const cfg = (textCfg && textCfg[theme]) || null;
      if (cfg) {
        bs.setProperty('--text', cfg.p); bs.setProperty('--text-primary', cfg.p);
        bs.setProperty('--text-2', cfg.s); bs.setProperty('--text-secondary', cfg.s);
        bs.setProperty('--text-3', cfg.t); bs.setProperty('--text-tertiary', cfg.t); bs.setProperty('--text-muted', cfg.t);
      }
    }
    function saveTextCfg(cfg) {
      textCfg = cfg;
      try { cfg ? store.setItem(TEXT_CFG_KEY, JSON.stringify(cfg)) : store.removeItem(TEXT_CFG_KEY); } catch { /* ignore */ }
      applyTextColors();
    }
    function applyTheme(theme) {
      document.body.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
      applyTextColors();
      try { store.setItem(THEME_KEY, theme); } catch (err) { /* 忽略存储失败 */ }
      bus.emit(EVENTS.THEME_CHANGE, { theme: theme === 'dark' ? 'dark' : 'light' });
      themeLightBtn.classList.toggle('active', theme !== 'dark');
      themeDarkBtn.classList.toggle('active', theme === 'dark');
    }
    function initTextColorEditor() {
      const ids = { light: ['txt-light-p', 'txt-light-s', 'txt-light-t'], dark: ['txt-dark-p', 'txt-dark-s', 'txt-dark-t'] };
      const keys = ['p', 's', 't'];
      Object.keys(ids).forEach((theme) => {
        const vals = (textCfg && textCfg[theme]) || TEXT_DEFAULTS[theme];
        ids[theme].forEach((id, i) => {
          const well = $(id);
          if (!well) return;
          well.value = vals[keys[i]];
          well.addEventListener('input', () => {
            const base = JSON.parse(JSON.stringify((textCfg && textCfg[theme]) || TEXT_DEFAULTS[theme]));
            base[keys[i]] = well.value;
            saveTextCfg(Object.assign({}, textCfg || {}, { [theme]: base }));
          });
        });
      });
      const resetBtn = $('txt-reset-btn');
      if (resetBtn) resetBtn.addEventListener('click', () => {
        saveTextCfg(null);
        initTextColorEditor();
        showToast && showToast('文字颜色已恢复默认');
      });
    }
    initTextColorEditor();
    themeLightBtn.addEventListener('click', () => applyTheme('light'));
    themeDarkBtn.addEventListener('click', () => applyTheme('dark'));
    // 初始化主题（默认浅色）
    let savedTheme = 'light';
    try { savedTheme = store.getItem(THEME_KEY) || 'light'; } catch (err) {}
    applyTheme(savedTheme);

    // ── 个性化：自定义背景 / 背景遮罩 / 面板透明度（启动即应用，修改即保存） ──
    const BG_IMAGE_KEY = 'msp-bg-image';
    const BG_DIM_KEY = 'msp-bg-dim';
    const rootStyle = document.documentElement.style;
    /** 判断背景 URL 是否为视频文件 */
    function isVideoBgUrl(url) {
      return /\.(mp4|webm|ogv|m4v|mov)(\?|#|$)/i.test(url || '');
    }
    /** 应用自定义背景（图片/GIF 走 CSS 背景，视频走 <video> 层；url 为空则恢复默认） */
    function applyBgImage(url) {
      customBgUrl = url || '';
      const video = $('app-bg-video');
      const appBg = $('app-bg');
      if (isVideoBgUrl(url)) {
        // 视频模式：#app-bg 只留遮罩渐变（底色透明），视频在其下方播放
        rootStyle.setProperty('--app-bg-image', 'none');
        if (appBg) appBg.style.backgroundColor = 'transparent';
        if (video) {
          if (video.getAttribute('src') !== url) video.setAttribute('src', url);
          video.style.display = 'block';
          const p = video.play();
          if (p && p.catch) p.catch(() => { /* 自动播放被拦时静默 */ });
        }
      } else {
        // 图片/默认模式：停掉并清空视频
        if (video) {
          video.style.display = 'none';
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
        if (appBg) appBg.style.backgroundColor = '';
        rootStyle.setProperty('--app-bg-image', url ? `url("${url}")` : 'none');
      }
      try {
        if (url) store.setItem(BG_IMAGE_KEY, url);
        else store.removeItem(BG_IMAGE_KEY);
      } catch (e) { /* 忽略存储失败 */ }
      // 背景激活时侧栏透明、导航只显示文字
      document.body.classList.toggle('bg-active', !!url);
      const preview = $('bg-preview');
      if (preview) {
        // 视频无法作为缩略图，显示占位图标
        const showImg = url && !isVideoBgUrl(url);
        preview.style.backgroundImage = showImg ? `url("${url}")` : '';
        const svg = preview.querySelector('svg');
        if (svg) svg.style.display = showImg ? 'none' : 'block';
      }
      const clearBtn = $('bg-clear-btn');
      if (clearBtn) clearBtn.style.display = url ? 'inline-flex' : 'none';

      // ── 同步全屏歌词背景 ──
      // 有自定义背景时全屏显示用户背景（图片清晰 / 视频播放），否则恢复为当前歌曲封面
      if (customBgUrl) {
        fsBgEl.classList.add('custom');
        if (isVideoBgUrl(customBgUrl)) {
          // 视频背景：隐藏 img，设置 video src；仅在全屏时播放，否则待命（省解码）
          fsBgImg.style.display = 'none';
          fsBgImg.removeAttribute('src');
          if (fsBgVideo) {
            fsBgVideo.style.display = 'block';
            if (fsBgVideo.getAttribute('src') !== customBgUrl) fsBgVideo.setAttribute('src', customBgUrl);
            if (isFullscreen) {
              const p = fsBgVideo.play();
              if (p && p.catch) p.catch(() => { /* 自动播放被拦时静默 */ });
            } else {
              fsBgVideo.pause();
            }
          }
        } else {
          // 图片背景：显示 img（.custom 类已去掉虚化），停掉 video
          if (fsBgVideo) {
            fsBgVideo.style.display = 'none';
            fsBgVideo.pause();
            fsBgVideo.removeAttribute('src');
            fsBgVideo.load();
          }
          fsBgImg.style.display = 'block';
          fsBgImg.src = customBgUrl;
        }
      } else {
        // 无自定义背景：移除 custom 类，恢复歌曲封面为全屏背景
        fsBgEl.classList.remove('custom');
        if (fsBgVideo) {
          fsBgVideo.style.display = 'none';
          fsBgVideo.pause();
          fsBgVideo.removeAttribute('src');
          fsBgVideo.load();
        }
        fsBgImg.style.display = 'block';
        const cur = playlistData[currentIndex];
        if (cur && cur.meta && cur.meta.coverUrl) {
          fsBgImg.src = cur.meta.coverUrl;
        } else {
          fsBgImg.removeAttribute('src');
        }
      }
    }
    /** 应用背景遮罩浓度（0~0.9） */
    function applyBgDim(v) {
      v = Math.min(0.9, Math.max(0, Number(v) || 0));
      rootStyle.setProperty('--app-bg-dim', String(v));
      try { store.setItem(BG_DIM_KEY, String(v)); } catch (e) {}
      const pct = Math.round(v * 100);
      const slider = $('bg-dim-slider');
      const label = $('bg-dim-label');
      if (slider) slider.value = String(pct);
      if (label) label.textContent = pct + '%';
    }
    /** 动态壁纸高斯模糊：模糊程度（0~1 → 0~40px）与黑白遮罩浓度（0~1） */
    const WP_BLUR_KEY = 'msp-wp-blur';
    const WP_VEIL_KEY = 'msp-wp-veil';
    const WP_VEIL_COLOR_KEY = 'msp-wp-veil-color';
    function applyWpBlur(v) {
      v = Math.min(1, Math.max(0, Number(v) || 0));
      const px = Math.round(v * 40);
      rootStyle.setProperty('--wp-blur', px + 'px');
      try { store.setItem(WP_BLUR_KEY, String(v)); } catch (e) {}
      const slider = $('wp-blur-slider');
      const label = $('wp-blur-label');
      if (slider) slider.value = String(Math.round(v * 100));
      if (label) label.textContent = px + 'px';
    }
    function applyWpVeil(v) {
      v = Math.min(1, Math.max(0, Number(v) || 0));
      rootStyle.setProperty('--wp-veil-alpha', String(v));
      try { store.setItem(WP_VEIL_KEY, String(v)); } catch (e) {}
      const slider = $('wp-veil-slider');
      const label = $('wp-veil-label');
      if (slider) slider.value = String(Math.round(v * 100));
      if (label) label.textContent = Math.round(v * 100) + '%';
    }
    function applyWpVeilColor(color) {
      const black = color === 'black';
      document.body.classList.toggle('veil-black', black);
      document.body.classList.toggle('veil-white', !black);
      try { store.setItem(WP_VEIL_COLOR_KEY, black ? 'black' : 'white'); } catch (e) {}
      const whiteBtn = $('wp-veil-white');
      const blackBtn = $('wp-veil-black');
      if (whiteBtn) whiteBtn.classList.toggle('active', !black);
      if (blackBtn) blackBtn.classList.toggle('active', black);
    }
    /** 面板透明度配置：存储键 / CSS 变量 / 滑条与标签 id */
    const ALPHA_CONFIGS = [
      { key: 'msp-alpha-titlebar', cssVar: '--titlebar-alpha', slider: 'alpha-titlebar', label: 'alpha-titlebar-label' },
      { key: 'msp-alpha-sidebar', cssVar: '--sidebar-alpha', slider: 'alpha-sidebar', label: 'alpha-sidebar-label' },
      { key: 'msp-alpha-playerbar', cssVar: '--playerbar-alpha', slider: 'alpha-playerbar', label: 'alpha-playerbar-label' },
    ];
    /** 任一面板半透明时给 body 加 glass 类（毛玻璃模糊只作用于面板，不影响文字） */
    function refreshGlassClass() {
      const translucent = ALPHA_CONFIGS.some((cfg) => {
        const slider = $(cfg.slider);
        return slider ? Number(slider.value) < 100 : false;
      });
      document.body.classList.toggle('glass', translucent);
    }
    /** 应用单个面板透明度（0.3~1） */
    function applyPanelAlpha(cfg, v) {
      v = Math.min(1, Math.max(0.3, Number(v) || 1));
      rootStyle.setProperty(cfg.cssVar, String(v));
      try { store.setItem(cfg.key, String(v)); } catch (e) {}
      const pct = Math.round(v * 100);
      const slider = $(cfg.slider);
      const label = $(cfg.label);
      if (slider) slider.value = String(pct);
      if (label) label.textContent = pct + '%';
      refreshGlassClass();
    }
    (function initPersonalization() {
      // 背景图
      let bgUrl = '';
      try { bgUrl = store.getItem(BG_IMAGE_KEY) || ''; } catch (e) {}
      applyBgImage(bgUrl);
      // 遮罩浓度
      let dim = NaN;
      try { dim = Number(store.getItem(BG_DIM_KEY)); } catch (e) {}
      if (!isFinite(dim)) dim = 0;
      applyBgDim(dim);
      // 动态壁纸高斯模糊 / 黑白遮罩
      let wpBlur = NaN;
      try {
        const s = store.getItem(WP_BLUR_KEY);
        if (s !== null) wpBlur = Number(s);
      } catch (e) {}
      if (!isFinite(wpBlur)) wpBlur = 0.75;
      applyWpBlur(wpBlur);
      let wpVeil = NaN;
      try {
        const s = store.getItem(WP_VEIL_KEY);
        if (s !== null) wpVeil = Number(s);
      } catch (e) {}
      if (!isFinite(wpVeil)) wpVeil = 0.68;
      applyWpVeil(wpVeil);
      let wpVeilColor = '';
      try { wpVeilColor = store.getItem(WP_VEIL_COLOR_KEY) || ''; } catch (e) {}
      if (wpVeilColor !== 'white' && wpVeilColor !== 'black') {
        wpVeilColor = document.body.getAttribute('data-theme') === 'dark' ? 'black' : 'white';
      }
      applyWpVeilColor(wpVeilColor);
      const wpBlurSlider = $('wp-blur-slider');
      if (wpBlurSlider) wpBlurSlider.addEventListener('input', () => applyWpBlur(Number(wpBlurSlider.value) / 100));
      const wpVeilSlider = $('wp-veil-slider');
      if (wpVeilSlider) wpVeilSlider.addEventListener('input', () => applyWpVeil(Number(wpVeilSlider.value) / 100));
      const wpVeilWhiteBtn = $('wp-veil-white');
      if (wpVeilWhiteBtn) wpVeilWhiteBtn.addEventListener('click', () => applyWpVeilColor('white'));
      const wpVeilBlackBtn = $('wp-veil-black');
      if (wpVeilBlackBtn) wpVeilBlackBtn.addEventListener('click', () => applyWpVeilColor('black'));
      // 面板透明度
      ALPHA_CONFIGS.forEach((cfg) => {
        let v = NaN;
        try {
          const s = store.getItem(cfg.key);
          if (s !== null) v = Number(s);
        } catch (e) {}
        if (!isFinite(v)) v = 1;
        applyPanelAlpha(cfg, v);
        const slider = $(cfg.slider);
        if (slider) slider.addEventListener('input', () => applyPanelAlpha(cfg, Number(slider.value) / 100));
      });
      // 遮罩滑条
      const dimSlider = $('bg-dim-slider');
      if (dimSlider) dimSlider.addEventListener('input', () => applyBgDim(Number(dimSlider.value) / 100));
      // 选择背景图片
      const pickBtn = $('bg-pick-btn');
      if (pickBtn) pickBtn.addEventListener('click', async () => {
        try {
          const res = await window.electronAPI.pickBgImage();
          if (!res || res.canceled || !res.url) return;
          applyBgImage(res.url);
          // 首次设置背景且遮罩为 0 时自动给 45% 遮罩，保证文字可读
          let dimNow = NaN;
          try { dimNow = Number(store.getItem(BG_DIM_KEY)); } catch (e) {}
          if (!isFinite(dimNow) || dimNow <= 0) applyBgDim(0.45);
        } catch (err) {
          console.error('选择背景图片失败:', err);
        }
      });
      // 恢复默认背景
      const clearBtn = $('bg-clear-btn');
      if (clearBtn) clearBtn.addEventListener('click', () => applyBgImage(''));

      // ── 拖入图片/视频文件设置背景 ──
      const BG_DROP_EXT = /\.(png|jpe?g|webp|gif|bmp|mp4|webm|ogv|m4v|mov)$/i;
      async function importBgFile(file) {
        if (!file || !BG_DROP_EXT.test(file.name)) return false;
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(file);
        });
        const res = await window.electronAPI.writeBgDataUrl(dataUrl);
        if (!res || !res.ok) return false;
        try { store.setItem(BG_IMAGE_KEY, res.url); } catch (e) { /* 忽略 */ }
        applyBgImage(res.url);
        // 首次设置背景且遮罩为 0 时自动给 45% 遮罩，保证文字可读
        let dimNow = NaN;
        try { dimNow = Number(store.getItem(BG_DIM_KEY)); } catch (e) {}
        if (!isFinite(dimNow) || dimNow <= 0) applyBgDim(0.45);
        return true;
      }
      const bgCard = $('bg-card');
      if (bgCard) {
        let dragDepth = 0;
        bgCard.addEventListener('dragenter', (e) => {
          e.preventDefault();
          dragDepth++;
          bgCard.classList.add('drag-over');
        });
        bgCard.addEventListener('dragover', (e) => e.preventDefault());
        bgCard.addEventListener('dragleave', () => {
          dragDepth = Math.max(0, dragDepth - 1);
          if (dragDepth === 0) bgCard.classList.remove('drag-over');
        });
        bgCard.addEventListener('drop', async (e) => {
          e.preventDefault();
          dragDepth = 0;
          bgCard.classList.remove('drag-over');
          const files = (e.dataTransfer && e.dataTransfer.files) || [];
          for (const f of files) {
            try { await importBgFile(f); } catch (err) { console.error('拖入背景失败:', err); }
          }
        });
      }
      // 防止把文件拖到窗口其它位置时触发浏览器默认打开行为
      window.addEventListener('dragover', (e) => e.preventDefault());
      window.addEventListener('drop', (e) => e.preventDefault());
    })();

    // ── 新手引导（首次启动五步：欢迎 → 主题 → 音乐文件夹 → 关闭行为 → 完成） ──
    const ONBOARDED_KEY = 'msp-onboarded';
    const onboarding = $('onboarding');
    const obTrack = $('ob-track');
    const obDots = $('ob-dots');
    const obBack = $('ob-back');
    const obNext = $('ob-next');
    const obSkip = $('ob-skip');
    const OB_STEPS = 5;
    let obIndex = 0;

    function obRenderDots() {
      obDots.innerHTML = '';
      for (let i = 0; i < OB_STEPS; i++) {
        const d = document.createElement('span');
        d.className = 'ob-dot' + (i === obIndex ? ' active' : '');
        obDots.appendChild(d);
      }
    }
    function obGo(i) {
      obIndex = Math.max(0, Math.min(OB_STEPS - 1, i));
      obTrack.style.transform = `translateX(-${obIndex * 100}%)`;
      obRenderDots();
      obBack.style.display = obIndex === 0 ? 'none' : 'inline-flex';
      obSkip.style.display = obIndex === OB_STEPS - 1 ? 'none' : 'inline-block';
      const label = obNext.querySelector('.ob-next-label');
      if (label) {
        label.textContent = obIndex === 0 ? '开始设置'
          : obIndex === OB_STEPS - 1 ? '进入 MSP Music-Beta' : '下一步';
      }
    }
    /** 引导页：已添加文件夹列表 */
    function renderObDirs() {
      const box = $('ob-dirs');
      if (!box) return;
      box.innerHTML = '';
      musicDirs.forEach((dir) => {
        const row = document.createElement('div');
        row.className = 'ob-dir-row';
        row.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        const sp = document.createElement('span');
        sp.textContent = dir;
        sp.title = dir;
        row.appendChild(sp);
        box.appendChild(row);
      });
    }
    /** 引导页：主题选择（点击即实时生效） */
    $('ob-theme-light').addEventListener('click', () => {
      applyTheme('light');
      $('ob-theme-light').classList.add('active');
      $('ob-theme-dark').classList.remove('active');
    });
    $('ob-theme-dark').addEventListener('click', () => {
      applyTheme('dark');
      $('ob-theme-dark').classList.add('active');
      $('ob-theme-light').classList.remove('active');
    });
    /** 引导页：添加音乐文件夹 */
    $('ob-add-folder').addEventListener('click', async () => {
      try {
        const result = await window.electronAPI.selectFolder();
        if (result.canceled || !result.dirPath) return;
        if (!musicDirs.includes(result.dirPath)) {
          musicDirs.push(result.dirPath);
          saveMusicDirs();
        }
        renderObDirs();
      } catch (e) {
        console.error('引导页选择文件夹失败:', e);
      }
    });
    /** 引导页：关闭行为 */
    const obCloseBtns = { ask: $('ob-close-ask'), tray: $('ob-close-tray'), quit: $('ob-close-quit') };
    function obSetClose(act) {
      applyCloseAction(act);
      Object.keys(obCloseBtns).forEach((k) => {
        if (obCloseBtns[k]) obCloseBtns[k].classList.toggle('active', k === act);
      });
    }
    Object.keys(obCloseBtns).forEach((k) => {
      if (obCloseBtns[k]) obCloseBtns[k].addEventListener('click', () => obSetClose(k));
    });
    /** 引导结束：记住标记、进入主页、扫描曲库 */
    function finishOnboarding() {
      try { store.setItem(ONBOARDED_KEY, '1'); } catch (e) { /* 忽略 */ }
      onboarding.classList.remove('show');
      showHomeView();
      if (musicDirs.length > 0) refreshLibrary();
    }
    obNext.addEventListener('click', () => {
      if (obIndex >= OB_STEPS - 1) finishOnboarding();
      else obGo(obIndex + 1);
    });
    obBack.addEventListener('click', () => obGo(obIndex - 1));
    obSkip.addEventListener('click', finishOnboarding);
    function startOnboarding() {
      // 同步当前状态
      let theme = null;
      try { theme = store.getItem(THEME_KEY); } catch (e) { /* 忽略 */ }
      const isDark = theme === 'dark';
      $('ob-theme-dark').classList.toggle('active', isDark);
      $('ob-theme-light').classList.toggle('active', !isDark);
      obSetClose(getCloseAction() || 'tray');
      renderObDirs();
      obGo(0);
      onboarding.classList.add('show');
    }
    // 新启动向导（本地/服务器二选一）会决定何时进入这套五步设置，避免两套装向导同时弹出
    window.MSP_START_ONBOARDING = startOnboarding;
    if (!$('ws-root')) {
      try { if (store.getItem(ONBOARDED_KEY) !== '1') startOnboarding(); } catch (e) { /* 忽略 */ }
    }

    // ═══════════════════════════════════════════════════════════════
    // 播放器布局：底部经典栏 ⇆ 右侧停靠列
    // ═══════════════════════════════════════════════════════════════
    const PLAYER_LAYOUT_KEY = 'msp-player-layout';
    const layoutBottomBtn = $('layout-bottom');
    const layoutDockBtn = $('layout-dock');
    function applyPlayerLayout(mode) {
      const isDock = mode === 'dock';
      document.body.classList.toggle('player-dock', isDock);
      try { store.setItem(PLAYER_LAYOUT_KEY, isDock ? 'dock' : 'bottom'); } catch (e) {}
      if (layoutBottomBtn) layoutBottomBtn.classList.toggle('selected', !isDock);
      if (layoutDockBtn) layoutDockBtn.classList.toggle('selected', isDock);
      // dock 模式下恢复 dock 展开/收起状态；底部模式强制清除 dock-collapsed 避免残留
      if (isDock && typeof applyDockState === 'function') applyDockState();
      else document.body.classList.remove('dock-collapsed');
      // 布局几何过渡后校准侧栏指示条
      setTimeout(() => {
        try { if (sbActiveKey && typeof positionNavIndicator === 'function') positionNavIndicator(sbActiveKey); } catch (e) {}
      }, 260);
    }
    let playerLayout = 'bottom';
    try {
      const rawLayout = store.getItem(PLAYER_LAYOUT_KEY);
      playerLayout = rawLayout === 'bottom' || rawLayout === 'dock' ? rawLayout : 'bottom';
    } catch (e) {}
    if (layoutBottomBtn) layoutBottomBtn.addEventListener('click', () => applyPlayerLayout('bottom'));
    if (layoutDockBtn) layoutDockBtn.addEventListener('click', () => applyPlayerLayout('dock'));
    applyPlayerLayout(playerLayout);

    // ═══════════════════════════════════════════════════════════════
    // 主题色彩：歌词当前行 + 进度条（纯色 / 双色渐变 / 色图预设）
    // 进度条：--progress-color（填充）/ --progress-knob（小圆点）
    // 歌  词：--fs-lyric-active（纯色）或 body.lyric-gradient + --lyric-gradient
    // ═══════════════════════════════════════════════════════════════
    const COLOR_CFG_KEY = 'msp-color-cfg';
    const COLOR_TARGETS = [
      { key: 'lyric', container: 'ce-lyric' },
      { key: 'progress', container: 'ce-progress' },
    ];
    const COLOR_PRESETS = [
      { id: 'amber',    name: '琥珀铜',   c: ['#C07830', '#E8A04C'] },
      { id: 'sunset',   name: '日落赤霞', c: ['#FF6B6B', '#FFB347'] },
      { id: 'neon',     name: '紫霞霓光', c: ['#A855F7', '#EC4899'] },
      { id: 'ocean',    name: '深海碧波', c: ['#0EA5E9', '#14B8A6'] },
      { id: 'aurora',   name: '极光青流', c: ['#34D399', '#22D3EE'] },
      { id: 'lava',     name: '熔岩烈焰', c: ['#EF4444', '#F59E0B'] },
      { id: 'lavender', name: '薰衣草梦', c: ['#818CF8', '#C084FC'] },
      { id: 'forest',   name: '青柠森林', c: ['#84CC16', '#10B981'] },
      { id: 'sakura',   name: '樱花纷飞', c: ['#F472B6', '#FDA4AF'] },
      { id: 'rainbow',  name: '彩虹光谱', c: ['#FF5E5E', '#FBBF24', '#34D399', '#38BDF8', '#A855F7'] },
    ];
    // CSS linear-gradient 角度：90=向右 0=向上 45=右上 135=右下
    const ANGLES = [
      { v: 90,  name: '向右', icon: 0 },
      { v: 0,   name: '向上', icon: -90 },
      { v: 45,  name: '右上', icon: -45 },
      { v: 135, name: '右下', icon: 45 },
    ];
    const DEFAULT_COLOR_ITEM = { mode: 'solid', solid: '#C07830', g1: '#C07830', g2: '#E8A04C', angle: 90, preset: 'amber' };
    let colorCfg = null;
    try {
      const rawColor = store.getItem(COLOR_CFG_KEY);
      if (rawColor) colorCfg = JSON.parse(rawColor);
    } catch (e) {}
    if (!colorCfg || typeof colorCfg !== 'object') colorCfg = {};
    COLOR_TARGETS.forEach((t) => {
      colorCfg[t.key] = Object.assign({}, DEFAULT_COLOR_ITEM, colorCfg[t.key] || {});
    });

    function presetById(id) {
      return COLOR_PRESETS.find((p) => p.id === id) || COLOR_PRESETS[0];
    }
    /** 生成颜色 CSS 值 */
    function colorCssValue(item) {
      if (item.mode === 'solid') return item.solid;
      if (item.mode === 'gradient') {
        return `linear-gradient(${item.angle}deg, ${item.g1}, ${item.g2})`;
      }
      return `linear-gradient(${item.angle}deg, ${presetById(item.preset).c.join(', ')})`;
    }
    /** 小圆点 / 旋钮用纯色 */
    function knobCssValue(item) {
      if (item.mode === 'solid') return item.solid;
      if (item.mode === 'gradient') return item.g2;
      const c = presetById(item.preset).c;
      return c[c.length - 1];
    }
    function applyColorConfig() {
      rootStyle.setProperty('--progress-color', colorCssValue(colorCfg.progress));
      rootStyle.setProperty('--progress-knob', knobCssValue(colorCfg.progress));
      const lyricItem = colorCfg.lyric;
      if (lyricItem.mode === 'solid') {
        document.body.classList.remove('lyric-gradient');
        rootStyle.setProperty('--fs-lyric-active', lyricItem.solid);
      } else {
        document.body.classList.add('lyric-gradient');
        rootStyle.setProperty('--lyric-gradient', colorCssValue(lyricItem));
      }
      try { store.setItem(COLOR_CFG_KEY, JSON.stringify(colorCfg)); } catch (e) {}
    }

    // ── 色彩编辑器渲染 ──
    function makeColorPick(label, value, onChange) {
      const wrap = document.createElement('label');
      wrap.className = 'color-pick-item';
      wrap.appendChild(document.createTextNode(label));
      const input = document.createElement('input');
      input.type = 'color';
      input.className = 'color-well';
      input.value = value;
      input.addEventListener('input', () => onChange(input.value));
      wrap.appendChild(input);
      return wrap;
    }
    function renderColorEditor(targetKey) {
      const t = COLOR_TARGETS.find((x) => x.key === targetKey);
      const host = $(t.container);
      if (!host) return;
      const item = colorCfg[targetKey];
      host.innerHTML = '';

      // 模式分段
      const seg = document.createElement('div');
      seg.className = 'color-mode-seg';
      [['solid', '纯色'], ['gradient', '渐变'], ['preset', '色图']].forEach(([m, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-mode-btn' + (item.mode === m ? ' active' : '');
        b.textContent = label;
        b.addEventListener('click', () => { item.mode = m; applyColorConfig(); renderColorEditor(targetKey); });
        seg.appendChild(b);
      });
      host.appendChild(seg);

      // 参数行
      const row = document.createElement('div');
      row.className = 'color-row2';
      if (item.mode === 'solid') {
        row.appendChild(makeColorPick('颜色', item.solid, (v) => { item.solid = v; applyColorConfig(); }));
      } else {
        if (item.mode === 'gradient') {
          row.appendChild(makeColorPick('起始', item.g1, (v) => { item.g1 = v; applyColorConfig(); }));
          row.appendChild(makeColorPick('结束', item.g2, (v) => { item.g2 = v; applyColorConfig(); }));
        }
        // 渐变方向
        const angleWrap = document.createElement('div');
        angleWrap.className = 'color-pick-item';
        angleWrap.appendChild(document.createTextNode('方向'));
        const angSeg = document.createElement('div');
        angSeg.className = 'angle-seg';
        ANGLES.forEach((a) => {
          const ab = document.createElement('button');
          ab.type = 'button';
          ab.className = 'angle-btn' + (item.angle === a.v ? ' active' : '');
          ab.title = a.name;
          ab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${a.icon}deg)"><line x1="4" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg>`;
          ab.addEventListener('click', () => { item.angle = a.v; applyColorConfig(); renderColorEditor(targetKey); });
          angSeg.appendChild(ab);
        });
        angleWrap.appendChild(angSeg);
        row.appendChild(angleWrap);
      }
      host.appendChild(row);

      // 色图网格
      if (item.mode === 'preset') {
        const grid = document.createElement('div');
        grid.className = 'preset-grid';
        grid.style.marginTop = '16px';
        COLOR_PRESETS.forEach((p) => {
          const sw = document.createElement('button');
          sw.type = 'button';
          sw.className = 'preset-swatch' + (item.preset === p.id ? ' selected' : '');
          sw.style.background = `linear-gradient(90deg, ${p.c.join(', ')})`;
          sw.innerHTML = `<span class="ps-tip">${p.name}</span>`;
          sw.addEventListener('click', () => { item.preset = p.id; applyColorConfig(); renderColorEditor(targetKey); });
          grid.appendChild(sw);
        });
        host.appendChild(grid);
      }
    }
    COLOR_TARGETS.forEach((t) => renderColorEditor(t.key));
    applyColorConfig();

    // ── 液态玻璃：开关 + 浓度（与面板透明度同一作用域，复用 rootStyle）──
    const LG_ENABLED_KEY = 'msp-lg-enabled';
    const LG_LEVEL_KEY = 'msp-lg-level';
    const lgSwitch = $('lg-enabled');
    const lgSlider = $('lg-level');
    const lgLabel = $('lg-level-label');
    const lgLevelRow = $('lg-level-row');
    /** 浓度（0.2~1）→ 模糊半径 / 饱和度 / 玻璃底色不透明度 */
    function applyLiquidGlassLevel(v) {
      v = Math.min(1, Math.max(0.2, Number(v) || 0.6));
      rootStyle.setProperty('--lg-blur', (6 + v * 16).toFixed(1) + 'px');
      rootStyle.setProperty('--lg-sat', (1.35 + v * 0.55).toFixed(2));
      rootStyle.setProperty('--lg-alpha', (0.5 + v * 0.38).toFixed(3));
      try { store.setItem(LG_LEVEL_KEY, String(v)); } catch (e) {}
      const pct = Math.round(v * 100);
      if (lgSlider) lgSlider.value = String(pct);
      if (lgLabel) lgLabel.textContent = pct + '%';
    }
    function applyLiquidGlassEnabled(on) {
      document.body.classList.toggle('liquid-glass', !!on);
      try { store.setItem(LG_ENABLED_KEY, on ? '1' : '0'); } catch (e) {}
      if (lgSwitch) lgSwitch.checked = !!on;
      if (lgSlider) lgSlider.disabled = !on;
      if (lgLevelRow) lgLevelRow.style.opacity = on ? '1' : '0.45';
    }
    let lgEnabled = true;
    let lgLevel = 0.6;
    try {
      const rawLg = store.getItem(LG_ENABLED_KEY);
      lgEnabled = rawLg === null ? true : rawLg === '1';
    } catch (e) {}
    try {
      const raw = store.getItem(LG_LEVEL_KEY);
      if (raw !== null) lgLevel = Number(raw);
    } catch (e) {}
    if (!isFinite(lgLevel)) lgLevel = 0.6;
    applyLiquidGlassLevel(lgLevel);
    applyLiquidGlassEnabled(lgEnabled);
    if (lgSwitch) lgSwitch.addEventListener('change', () => applyLiquidGlassEnabled(lgSwitch.checked));
    if (lgSlider) lgSlider.addEventListener('input', () => applyLiquidGlassLevel(Number(lgSlider.value) / 100));

    // ── 配置备份：导出 / 导入 .msp（JSON 格式，自定义背景内嵌为 dataURL） ──
    const CONFIG_EXPORT_KEYS = [
      'hermes-theme',
      'hermes-music-dirs', 'hermes-recent', 'hermes-favorites',
      'msp-close-action', 'msp-bg-dim',
      'msp-wp-blur', 'msp-wp-veil', 'msp-wp-veil-color',
      'msp-alpha-titlebar', 'msp-alpha-sidebar', 'msp-alpha-playerbar',
      'msp-lg-enabled', 'msp-lg-level',
      'msp-player-layout', 'msp-color-cfg',
      'msp-stream-rec',
      'msp-accent-color',
    ];
    function showConfigMsg(text, ok) {
      const msg = $('config-backup-msg');
      if (!msg) return;
      msg.style.display = 'block';
      msg.style.color = ok ? '#10b981' : '#ef4444';
      msg.textContent = text;
    }
    async function exportConfig() {
      try {
        const data = {};
        CONFIG_EXPORT_KEYS.forEach((k) => {
          const v = store.getItem(k);
          if (v !== null) data[k] = v;
        });
        // 背景（图片/GIF/视频）一律内嵌进配置文件（换电脑也不丢），不做体积限制
        try {
          const bg = await window.electronAPI.readBgDataUrl();
          if (bg && bg.ok) data._bgDataUrl = bg.dataUrl;
        } catch (e) { /* 无背景时忽略 */ }
        const payload = {
          format: 'msp-config',
          app: 'MSPMusic',
          version: 1,
          exportedAt: new Date().toISOString(),
          data,
        };
        const res = await window.electronAPI.saveConfigFile(JSON.stringify(payload, null, 2));
        if (res && !res.canceled) showConfigMsg('配置已导出：' + res.path, true);
      } catch (e) {
        console.error('导出配置失败:', e);
        showConfigMsg('导出失败：' + e.message, false);
      }
    }
    async function importConfig() {
      try {
        const res = await window.electronAPI.openConfigFile();
        if (!res || res.canceled) return;
        if (res.error) { showConfigMsg('读取失败：' + res.error, false); return; }
        let payload;
        try { payload = JSON.parse(res.content); } catch (e) {
          showConfigMsg('这不是有效的 MSP 配置文件', false);
          return;
        }
        if (!payload || payload.format !== 'msp-config' || !payload.data) {
          showConfigMsg('配置文件格式不正确', false);
          return;
        }
        const data = payload.data;
        // 写入全部配置键
        CONFIG_EXPORT_KEYS.forEach((k) => {
          if (typeof data[k] === 'string') { try { store.setItem(k, data[k]); } catch (e) { /* 忽略 */ } }
        });
        // 背景：内嵌图片落盘后应用；配置无背景则清除
        if (data._bgDataUrl) {
          const r = await window.electronAPI.writeBgDataUrl(data._bgDataUrl);
          if (r && r.ok) {
            try { store.setItem('msp-bg-image', r.url); } catch (e) { /* 忽略 */ }
            applyBgImage(r.url);
          }
        } else {
          try { store.removeItem('msp-bg-image'); } catch (e) { /* 忽略 */ }
          applyBgImage('');
        }
        // 视觉类设置实时生效
        if (data['hermes-theme'] === 'dark' || data['hermes-theme'] === 'light') applyTheme(data['hermes-theme']);
        const dim = Number(data['msp-bg-dim']);
        if (isFinite(dim)) applyBgDim(dim);
        ALPHA_CONFIGS.forEach((cfg) => {
          const v = Number(data[cfg.key]);
          if (isFinite(v)) applyPanelAlpha(cfg, v);
        });
        // 液态玻璃设置实时生效
        if (data[LG_ENABLED_KEY] === '1' || data[LG_ENABLED_KEY] === '0') {
          applyLiquidGlassEnabled(data[LG_ENABLED_KEY] === '1');
        }
        const lgV = Number(data[LG_LEVEL_KEY]);
        if (isFinite(lgV)) applyLiquidGlassLevel(lgV);
        // 播放器布局实时切换
        if (data[PLAYER_LAYOUT_KEY] === 'dock' || data[PLAYER_LAYOUT_KEY] === 'bottom') {
          applyPlayerLayout(data[PLAYER_LAYOUT_KEY]);
        }
        // 流媒体推荐开关实时同步
        if (data[STREAM_REC_KEY] === '1' || data[STREAM_REC_KEY] === '0') {
          applyStreamRecEnabled(data[STREAM_REC_KEY] === '1');
        }
        // 主题色彩实时生效并重建设置编辑器
        if (typeof data[COLOR_CFG_KEY] === 'string') {
          try {
            const parsed = JSON.parse(data[COLOR_CFG_KEY]);
            if (parsed && typeof parsed === 'object') {
              colorCfg = parsed;
              COLOR_TARGETS.forEach((t) => {
                colorCfg[t.key] = Object.assign({}, DEFAULT_COLOR_ITEM, colorCfg[t.key] || {});
              });
              applyColorConfig();
              COLOR_TARGETS.forEach((t) => renderColorEditor(t.key));
            }
          } catch (e) { /* 忽略损坏的色彩配置 */ }
        }
        // 自定义主题强调色实时生效
        if (typeof data[ACCENT_COLOR_KEY] === 'string') {
          applyAccentOverride(data[ACCENT_COLOR_KEY] || null);
        }
        if (data['msp-close-action'] === 'ask' || data['msp-close-action'] === 'tray' || data['msp-close-action'] === 'quit') {
          applyCloseAction(data['msp-close-action']);
        }
        try { store.setItem(ONBOARDED_KEY, '1'); } catch (e) { /* 忽略 */ }
        // 音乐文件夹/收藏/最近播放/歌词校准需重启后重载，给出重启入口
        const msg = $('config-backup-msg');
        if (msg) {
          msg.style.display = 'block';
          msg.style.color = '#10b981';
          msg.textContent = '导入成功！主题、背景、透明度已立即生效。';
          const rb = document.createElement('button');
          rb.className = 'fm-btn';
          rb.type = 'button';
          rb.textContent = '立即重启以加载全部设置';
          rb.style.marginLeft = '10px';
          rb.addEventListener('click', () => location.reload());
          msg.appendChild(document.createTextNode(' '));
          msg.appendChild(rb);
        }
      } catch (e) {
        console.error('导入配置失败:', e);
        showConfigMsg('导入失败：' + e.message, false);
      }
    }
    $('config-export-btn').addEventListener('click', exportConfig);
    $('config-import-btn').addEventListener('click', importConfig);

    // ═══════════════════════════════════════════════════════════════
    // 自定义主题强调色：覆盖 --accent 系列变量（按钮 / 开关 / 选中态）
    // ═══════════════════════════════════════════════════════════════
    const ACCENT_COLOR_KEY = 'msp-accent-color';
    const ACCENT_PRESETS = [
      { id: 'amber',  name: '默认琥珀', c: '#C07830' },
      { id: 'red',    name: '烈焰红',   c: '#EF4444' },
      { id: 'orange', name: '活力橙',   c: '#F97316' },
      { id: 'green',  name: '青翠绿',   c: '#22C55E' },
      { id: 'teal',   name: '青碧',     c: '#14B8A6' },
      { id: 'blue',   name: '海蓝',     c: '#3B82F6' },
      { id: 'purple', name: '幻紫',     c: '#8B5CF6' },
      { id: 'pink',   name: '樱花粉',   c: '#EC4899' },
    ];
    /** hex(#rgb/#rrggbb) → {r,g,b} */
    function hexToRgb(hex) {
      let s = String(hex || '').trim().replace(/^#/, '');
      if (s.length === 3) s = s.split('').map((c) => c + c).join('');
      if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
      return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
    }
    const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
    /** 与目标颜色混合（t=0 原色，t=1 目标色） */
    function mixRgb(c, t, target) {
      return { r: c.r + (target.r - c.r) * t, g: c.g + (target.g - c.g) * t, b: c.b + (target.b - c.b) * t };
    }
    /** 相对亮度（WCAG） */
    function relLuminance(c) {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    }
    let accentOverride = null;
    try { accentOverride = store.getItem(ACCENT_COLOR_KEY); } catch (e) { /* 忽略 */ }
    /** 应用 / 取消自定义强调色；hex=null 恢复各主题默认强调色 */
    function applyAccentOverride(hex) {
      accentOverride = hex ? String(hex) : null;
      try {
        if (accentOverride) store.setItem(ACCENT_COLOR_KEY, accentOverride);
        else store.removeItem(ACCENT_COLOR_KEY);
      } catch (e) { /* 忽略 */ }
      // 注意：body[data-theme] 规则在 body 上重新声明了整套 --accent 变量，
      // 自定义属性按元素级联（自身声明优先于继承），因此覆盖必须写在 body 上才能穿透全部界面
      const accentStyle = document.body.style;
      const props = ['--accent', '--accent-rgb', '--accent-strong', '--accent-contrast',
                     '--accent-soft', '--accent-soft-2', '--accent-ring'];
      const rgb = accentOverride ? hexToRgb(accentOverride) : null;
      if (!rgb) {
        props.forEach((p) => { accentStyle.removeProperty(p); rootStyle.removeProperty(p); });
      } else {
        const isDark = document.body.getAttribute('data-theme') === 'dark';
        // 深色主题 strong 提亮（悬停态更亮），浅色主题 strong 压暗
        const strong = isDark ? mixRgb(rgb, 0.18, { r: 255, g: 255, b: 255 })
                              : mixRgb(rgb, 0.24, { r: 0, g: 0, b: 0 });
        // 文字对比色：亮度高用深色文字，低用白色
        const contrast = relLuminance(rgb) > 0.30 ? '#1A1408' : '#ffffff';
        const aSoft = isDark ? 0.16 : 0.12, aSoft2 = isDark ? 0.26 : 0.20, aRing = isDark ? 0.22 : 0.16;
        accentStyle.setProperty('--accent', accentOverride);
        accentStyle.setProperty('--accent-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
        accentStyle.setProperty('--accent-strong', `rgb(${clamp255(strong.r)}, ${clamp255(strong.g)}, ${clamp255(strong.b)})`);
        accentStyle.setProperty('--accent-contrast', contrast);
        accentStyle.setProperty('--accent-soft', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aSoft})`);
        accentStyle.setProperty('--accent-soft-2', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aSoft2})`);
        accentStyle.setProperty('--accent-ring', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${aRing})`);
      }
      renderAccentEditor();
      // 全局通知：主题强调色变更（波形、进度条等组件据此同步刷新）
      try { document.dispatchEvent(new CustomEvent('msp-accent-change', { detail: { color: accentOverride } })); } catch (e) {}
    }
    /** 构建强调色编辑器：自定义取色 + 预设圆点 + 恢复默认 */
    function renderAccentEditor() {
      const host = $('accent-editor');
      if (!host) return;
      host.innerHTML = '';
      // 自定义取色 + 恢复默认
      const wellRow = document.createElement('div');
      wellRow.className = 'accent-well-row';
      const wellLabel = document.createElement('label');
      wellLabel.className = 'color-pick-item';
      wellLabel.textContent = '自定义';
      const well = document.createElement('input');
      well.type = 'color';
      well.className = 'color-well';
      well.value = accentOverride || '#C07830';
      well.addEventListener('input', () => applyAccentOverride(well.value));
      wellLabel.appendChild(well);
      wellRow.appendChild(wellLabel);
      if (accentOverride) {
        const reset = document.createElement('button');
        reset.className = 'fm-btn';
        reset.type = 'button';
        reset.textContent = '恢复默认';
        reset.addEventListener('click', () => applyAccentOverride(null));
        wellRow.appendChild(reset);
      }
      host.appendChild(wellRow);
      // 预设圆点（琥珀点 = 默认，即取消覆盖）
      const dotRow = document.createElement('div');
      dotRow.className = 'accent-dot-row';
      ACCENT_PRESETS.forEach((p) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'accent-dot';
        dot.style.background = p.c;
        dot.title = p.name;
        const selected = accentOverride
          ? accentOverride.toLowerCase() === p.c.toLowerCase()
          : p.id === 'amber';
        if (selected) dot.classList.add('selected');
        dot.addEventListener('click', () => applyAccentOverride(p.id === 'amber' ? null : p.c));
        dotRow.appendChild(dot);
      });
      host.appendChild(dotRow);
    }
    // 启动即应用已保存的自定义强调色（含构建编辑器 UI）
    applyAccentOverride(accentOverride);
    // 切换深浅色主题后，按当前主题重算 strong / soft 等派生变量
    try {
      new MutationObserver(() => { if (accentOverride) applyAccentOverride(accentOverride); })
        .observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    } catch (e) { /* 忽略 */ }

    // ── 账号管理：网易云 + B站 ──
    let bilibiliQrTimer = null;

    // 流媒体主页推荐开关（仅网易云登录后可用）
    const STREAM_REC_KEY = 'msp-stream-rec';
    const streamRecSwitch = $('stream-rec-enabled');
    function applyStreamRecEnabled(on) {
      try { store.setItem(STREAM_REC_KEY, on ? '1' : '0'); } catch (e) { /* 忽略 */ }
      if (streamRecSwitch) streamRecSwitch.checked = !!on;
    }
    if (streamRecSwitch) {
      streamRecSwitch.addEventListener('change', () => applyStreamRecEnabled(streamRecSwitch.checked));
      applyStreamRecEnabled(store.getItem(STREAM_REC_KEY) === '1');
    }

    /** 刷新账号登录状态 UI */
    async function refreshAccountsUI() {
      // 网易云
      try {
        const st = await electronAPI.neteaseStatus();
        if (st.loggedIn) {
          $('netease-login-box').style.display = 'none';
          $('netease-logged-box').style.display = 'block';
          $('netease-nickname').textContent = st.nickname || '已登录';
          $('netease-phone-display').textContent = st.phone || '';
          // 登录后按存储值恢复开关
          applyStreamRecEnabled(store.getItem(STREAM_REC_KEY) === '1');
        } else {
          $('netease-login-box').style.display = 'block';
          $('netease-logged-box').style.display = 'none';
          // 未登录时流媒体推荐不可用，强制关闭
          applyStreamRecEnabled(false);
        }
      } catch (e) { /* 忽略 */ }
      // B站
      try {
        const st = await electronAPI.bilibiliStatus();
        if (st.loggedIn) {
          $('bilibili-login-box').style.display = 'none';
          $('bilibili-logged-box').style.display = 'block';
        } else {
          $('bilibili-login-box').style.display = 'block';
          $('bilibili-logged-box').style.display = 'none';
          $('bilibili-qrcode-area').style.display = 'none';
        }
      } catch (e) { /* 忽略 */ }
      // QQ音乐
      try {
        const st = await electronAPI.qqStatus();
        if (st.loggedIn) {
          $('qq-login-area').style.display = 'none';
          $('qq-logged-in').style.display = 'block';
          $('qq-qrcode-wrap').style.display = 'none';
        } else {
          $('qq-login-area').style.display = 'block';
          $('qq-logged-in').style.display = 'none';
        }
      } catch (e) { /* 忽略 */ }
      // 酷狗音乐
      try {
        const st = await electronAPI.kugouStatus();
        if (st.loggedIn) {
          $('kugou-login-area').style.display = 'none';
          $('kugou-logged-in').style.display = 'block';
          $('kugou-nickname').textContent = st.nickname || '已登录';
          $('kugou-user-id').textContent = st.userId ? `酷狗 ID：${st.userId}` : '可在线搜索播放酷狗音乐曲库';
        } else {
          $('kugou-login-area').style.display = 'block';
          $('kugou-logged-in').style.display = 'none';
        }
      } catch (e) { /* 忽略 */ }
    }

    async function refreshOfficialConfig() {
      try {
        const cfg = await electronAPI.officialConfig();
        $('youtube-api-key').value = cfg.youtubeKey;
        $('spotify-client-id').value = cfg.spotifyClientId;
        $('youtube-config-status').textContent = cfg.youtubeKey ? '已配置' : '未配置 API 密钥';
        $('spotify-config-status').textContent = cfg.spotifyLoggedIn ? '已登录' : '未登录';
      } catch (e) { $('spotify-config-status').textContent = e.message; }
    }
    async function saveOfficialConfig() {
      const cfg = await electronAPI.officialSaveConfig({
        youtubeKey: $('youtube-api-key').value,
        spotifyClientId: $('spotify-client-id').value,
      });
      $('youtube-config-status').textContent = cfg.youtubeKey ? '已保存' : '未配置 API 密钥';
      $('spotify-config-status').textContent = cfg.spotifyLoggedIn ? '已登录' : '已保存，待登录';
    }
    $('youtube-save-key').addEventListener('click', () => saveOfficialConfig().catch(e => {
      $('youtube-config-status').textContent = e.message;
    }));
    $('spotify-save-id').addEventListener('click', () => saveOfficialConfig().catch(e => {
      $('spotify-config-status').textContent = e.message;
    }));
    $('spotify-login-btn').addEventListener('click', async () => {
      const status = $('spotify-config-status');
      status.textContent = '请在浏览器中完成 Spotify 授权';
      try {
        await saveOfficialConfig();
        await electronAPI.spotifyLogin();
        status.textContent = '已登录';
      } catch (e) { status.textContent = e.message; }
    });
    $('spotify-logout-btn').addEventListener('click', async () => {
      await electronAPI.spotifyLogout();
      $('spotify-config-status').textContent = '已退出';
    });
    refreshOfficialConfig();

    // ── MSP 服务器账号（设置页）──
    async function renderMspAccount() {
      const loginBox = $('msp-acc-login-box'), loggedBox = $('msp-acc-logged-box');
      try {
        const s = await electronAPI.mspSessionInfo();
        if (s && s.hasSession) {
          loginBox.style.display = 'none';
          loggedBox.style.display = '';
          $('msp-acc-name').textContent = s.account || '已登录';
          $('msp-acc-server').textContent = '服务器：' + (s.server || '—') + (serverTracks.length ? ' · 曲库 ' + serverTracks.length + ' 首' : '');
        } else {
          loginBox.style.display = '';
          loggedBox.style.display = 'none';
        }
      } catch { /* 忽略，保持现状 */ }
    }
    $('msp-acc-login-btn').addEventListener('click', async () => {
      try {
        await electronAPI.mspOpenLogin();
        const msg = $('msp-acc-msg');
        if (msg) msg.textContent = '请在弹出的窗口中完成登录…';
      } catch (e) {
        const msg = $('msp-acc-msg');
        if (msg) msg.textContent = '打开登录窗口失败：' + e.message;
      }
    });
    $('msp-acc-logout-btn').addEventListener('click', async () => {
      try {
        await electronAPI.mspLogout();
        showToast && showToast('已退出 MSP 服务器登录');
      } catch { showToast && showToast('退出失败'); }
      renderMspAccount();
    });
    if (electronAPI.onMspSessionChanged) electronAPI.onMspSessionChanged(async () => { await refreshMspAccountData(); renderMspAccount(); renderHome(); });
    refreshMspAccountData().then(() => { renderMspAccount(); renderHome(); });
    renderMspAccount();

    // ── 服务器曲库（MSP /api/v1/library/tracks）──
    async function refreshMspAccountData() {
      try {
        const s = await electronAPI.mspSessionInfo();
        serverTracks = [];
        mspServerBase = '';
        if (s && s.hasSession) {
          mspServerBase = (() => {
            let v = String(s.server || '').trim().replace(/\/+$/, '');
            if (!v) return '';
            if (/^https?:\/\//i.test(v)) return v;
            const host = v.split('/')[0];
            if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(host) || /^localhost(:\d+)?$/i.test(host)) return 'http://' + v;
            return 'https://' + v;
          })();
          const r = await electronAPI.mspRequest({ path: '/api/v1/library/tracks?limit=1000' });
          if (r.status === 200 && Array.isArray(r.data && r.data.tracks)) serverTracks = r.data.tracks;
        }
      } catch { serverTracks = []; }
      // 并入统一曲库 + 预取封面，然后刷新各视图
      syncServerTracksIntoLibrary();
      await preloadServerCovers();
      // 已缓存的服务器曲目：水合缓存路径（下次播放自动走引擎 Bit-perfect）
      if (electronAPI.serverCacheLookup) {

        for (const it of playlistData) {
          if (!it.server) continue;
          try { const st = await electronAPI.serverCacheLookup(it.serverId); if (st && st.cached) { it.cachedPath = st.path; it.ext = st.ext || it.ext; } } catch { /* ignore */ }
        }
      }
      // 本地曲目与服务器曲目按 标题+歌手 匹配，借用服务器已刮削的封面
      const normTitle = (t) => String(t || '').toLowerCase().replace(/\s*[（(][^）)]*[)）]\s*/g, '').replace(/\s+/g, ' ').trim();
      let matched = 0;
      playlistData.forEach((item) => {
        if (item.server || !item.meta || item.meta.coverUrl) return;
        const title = normTitle(item.meta.title || item.name);
        const artist = artistGroupKey((item.meta && item.meta.artist) || '');
        const hit = serverTracks.find((t) => normTitle(t.title || t.name) === title && artistGroupKey(t.artist || '') === artist)
          || serverTracks.find((t) => normTitle(t.title || t.name) === title);
        if (hit && serverCoverCache[hit.id]) { item.meta.coverUrl = serverCoverCache[hit.id]; matched++; }
      });
      renderHome();
      renderPlaylist(currentFilter);
      try { renderAlbumGrid(); } catch { /* 专辑视图未激活时忽略 */ }
    }
    function serverSongOf(t) {
      return { id: t.track_key || t.id, name: t.title || t.name || '未知曲目',
        artist: t.artist || '', album: t.album || '', duration: t.duration || 0 };
    }
    /** 播放服务器曲目：实时换取签名流地址（60s 有效），走 audio 元素直通 */
    /** 请求后台缓存某首服务器曲目（去重；下载完成由进度事件提示） */
    const serverCacheInFlight = new Set();
    async function requestServerCache(song, ext) {
      const key = song && song.id;
      if (!key || serverCacheInFlight.has(key)) return;
      serverCacheInFlight.add(key);
      try {
        const st = await electronAPI.serverCacheLookup(key);
        if (st && st.cached) return;
        const r = await electronAPI.mspRequest({ path: '/api/v1/stream/' + key + '/url', method: 'POST', body: { ttl: 21600 } });
        if (r.status === 200 && r.data && r.data.url) electronAPI.serverCacheDownload({ trackKey: key, url: r.data.url, ext: ext || song.ext || '.flac' });
      } catch { /* 缓存失败不影响流式播放 */ }
      finally { serverCacheInFlight.delete(key); }
    }
    /** 缓存命中：把 playlistData 中的服务器条目转为本地文件（引擎 Bit-perfect 接管），返回索引或 -1 */
    async function promoteCachedServerItem(song) {
      const st = await electronAPI.serverCacheLookup(song.id);
      if (!st || !st.cached) return -1;
      const idx = playlistData.findIndex((x) => x.server && x.serverId === song.id);
      if (idx < 0) return -1;
      const it = playlistData[idx];
      it.path = st.path; it.server = false; it._serverOrigin = true;
      it.ext = st.ext || it.ext;
      return idx;
    }
    async function playServerSong(song, opts = {}) {
      // 缓存命中：转本地后走 playSong（Rust 引擎接管，不再卡也不再浏览器解码）
      try {
        const cachedIdx = await promoteCachedServerItem(song);
        if (cachedIdx >= 0) { await playSong(cachedIdx); return; }
      } catch { /* 回退流式 */ }
      requestServerCache(song, song.ext);
      const token = ++onlinePlaySeq;
      await stopOfficialPlayback();
      await stopEngine();
      if (token !== onlinePlaySeq) return;
      abortCurrentAudioStream();
      isPlaying = false;
      updatePlayBtn();
      currentIndex = -1;
      resetAb();
      if (!opts.fromQueue) {
        const q = opts.queue || [song];
        onlineQueue = { platform: 'server', songs: q, index: opts.queueIndex || 0, history: [opts.queueIndex || 0] };
      }
      currentOnlineMeta = { name: song.name, source: 'server', song };
      engineCodec = null; engineInInfo = null; engineOutInfo = null; engineActiveKind = 'mpv';
      showPlayerView();
      playerBar.classList.add('visible');
      playerPlaceholder.style.display = 'none';
      playerContent.classList.add('show');
      setCover(null);
      songTitle.textContent = barSongTitle.textContent = fsSongTitle.textContent = song.name;
      songArtist.textContent = barSongArtist.textContent = fsSongArtist.textContent = song.artist || '—';
      songAlbum.textContent = song.album || '—';
      updateMediaSessionMeta({ title: song.name, artist: song.artist, album: song.album, cover: null });
      lyricsData = [];
      renderFullscreenLyricsEmpty();
      renderPlaylist(currentFilter);
      updateCurrentFavUI();
      try {
        // 签名地址是相对路径（/api/v1/stream/...），必须拼接服务器 origin
        const quality = mspServerBase.startsWith('https') ? 'auto' : 'original'; // 公网域名（隧道/反代）→ 智能转码；内网 IP → 原始无损
        const r = await electronAPI.mspRequest({ path: '/api/v1/stream/' + song.id + '/url', method: 'POST', body: { ttl: 21600, quality } });
        // 远程首播：服务器后台转码，就绪后提示（下次播放即流畅低延迟）
        if (r.status === 200 && r.data && r.data.transcoding) {
          const key = song.id, nm = song.name || '歌曲';
          const poll = setInterval(async () => {
            try {
              const st = await electronAPI.mspRequest({ path: '/api/v1/stream/' + key + '/transcode-status' });
              if (st.status === 200 && st.data && st.data.status === 'done') {
                clearInterval(poll);
                showToast && showToast('《' + nm + '》流畅版已就绪，下次播放秒开不卡');
              }
            } catch { /* ignore */ }
          }, 5000);
          setTimeout(() => clearInterval(poll), 600000); // 最多轮询 10 分钟
        }
        if (token !== onlinePlaySeq) return;
        if (r.status !== 200 || !r.data || !r.data.url) {
          const em = (r.data && r.data.error && r.data.error.message) || '获取播放地址失败';
          showToast && showToast('服务器播放失败：' + em);
          return;
        }
        audio.removeAttribute('crossorigin'); // 同源签名地址，无需 CORS
        audio.src = mspServerBase + r.data.url;
        audio.load();
        audio.play().then(() => {
          if (token !== onlinePlaySeq) return;
          isPlaying = true;
          updatePlayBtn();
        }).catch(() => {
          if (token !== onlinePlaySeq) return;
          isPlaying = false;
          updatePlayBtn();
        });
      } catch (e) {
        if (token === onlinePlaySeq) showToast && showToast('服务器播放失败：' + e.message);
        return;
      }
      // 封面：接口带鉴权，用 blob 方式拉取（带缓存）
      (async () => {
        const url = await getServerCoverUrl(song.id);
        if (token !== onlinePlaySeq) return;
        if (url) setCover(url);
      })();
      // 歌词：服务器本地 .lrc
      (async () => {
        try {
          const lr = await electronAPI.mspRequest({ path: '/api/v1/library/lrc/' + song.id });
          if (token !== onlinePlaySeq) return;
          if (lr.status === 200 && lr.data && typeof lr.data === 'string' && lr.data.trim()) {
            const lines = parseLRC(lr.data);
            if (lines.length) {
              lyricsData = lines;
              renderFullscreenLyrics();
            }
          }
        } catch { /* 无歌词忽略 */ }
      })();
    }

    // 网易云登录：模式切换
    let neteaseCaptchaTimer = null;
    function setNeteaseMode(mode) {
      const pwdBtn = $('netease-mode-pwd');
      const capBtn = $('netease-mode-captcha');
      if (mode === 'captcha') {
        pwdBtn.classList.remove('primary');
        capBtn.classList.add('primary');
        $('netease-pwd-form').style.display = 'none';
        $('netease-captcha-form').style.display = 'flex';
      } else {
        capBtn.classList.remove('primary');
        pwdBtn.classList.add('primary');
        $('netease-captcha-form').style.display = 'none';
        $('netease-pwd-form').style.display = 'flex';
      }
    }
    $('netease-mode-pwd').addEventListener('click', () => setNeteaseMode('pwd'));
    $('netease-mode-captcha').addEventListener('click', () => setNeteaseMode('captcha'));
    setNeteaseMode('pwd');

    // 密码登录
    $('netease-login-btn').addEventListener('click', async () => {
      const phone = $('netease-phone').value.trim();
      const password = $('netease-password').value;
      const msg = $('netease-login-msg');
      if (!phone || !password) { msg.textContent = '请输入手机号和密码'; msg.style.color = '#ef4444'; return; }
      msg.textContent = '登录中…'; msg.style.color = 'var(--text-muted)';
      const res = await electronAPI.neteaseLogin(phone, password, null);
      if (res.success) {
        msg.textContent = '';
        $('netease-password').value = '';
        refreshAccountsUI();
      } else {
        msg.textContent = res.message || '登录失败';
        msg.style.color = '#ef4444';
      }
    });

    // 发送验证码
    $('netease-send-captcha-btn').addEventListener('click', async () => {
      const phone = $('netease-phone2').value.trim();
      const msg = $('netease-login-msg');
      const btn = $('netease-send-captcha-btn');
      if (!phone) { msg.textContent = '请输入手机号'; msg.style.color = '#ef4444'; return; }
      btn.disabled = true;
      const res = await electronAPI.neteaseSendCaptcha(phone);
      if (res.success) {
        msg.textContent = '验证码已发送'; msg.style.color = '#10b981';
        let sec = 60;
        btn.textContent = `${sec}s 后重发`;
        neteaseCaptchaTimer = setInterval(() => {
          sec--;
          if (sec <= 0) {
            clearInterval(neteaseCaptchaTimer);
            neteaseCaptchaTimer = null;
            btn.textContent = '获取验证码';
            btn.disabled = false;
          } else {
            btn.textContent = `${sec}s 后重发`;
          }
        }, 1000);
      } else {
        msg.textContent = res.message || '发送失败';
        msg.style.color = '#ef4444';
        btn.disabled = false;
      }
    });

    // 验证码登录
    $('netease-login-captcha-btn').addEventListener('click', async () => {
      const phone = $('netease-phone2').value.trim();
      const captcha = $('netease-captcha').value.trim();
      const msg = $('netease-login-msg');
      if (!phone || !captcha) { msg.textContent = '请输入手机号和验证码'; msg.style.color = '#ef4444'; return; }
      msg.textContent = '登录中…'; msg.style.color = 'var(--text-muted)';
      const res = await electronAPI.neteaseLogin(phone, null, captcha);
      if (res.success) {
        msg.textContent = '';
        $('netease-captcha').value = '';
        if (neteaseCaptchaTimer) { clearInterval(neteaseCaptchaTimer); neteaseCaptchaTimer = null; }
        $('netease-send-captcha-btn').textContent = '获取验证码';
        $('netease-send-captcha-btn').disabled = false;
        refreshAccountsUI();
      } else {
        msg.textContent = res.message || '登录失败';
        msg.style.color = '#ef4444';
      }
    });

    $('netease-logout-btn').addEventListener('click', async () => {
      await electronAPI.neteaseLogout();
      refreshAccountsUI();
    });

    // 网易云网页登录：打开官方登录窗口，支持扫码/短信/密码等所有方式
    $('netease-web-login-btn').addEventListener('click', async () => {
      const msg = $('netease-login-msg');
      msg.style.color = 'var(--text-muted)';
      msg.textContent = '正在打开网易云登录窗口，请在窗口内完成登录...';
      const ok = await electronAPI.neteaseWebLogin();
      if (ok) {
        msg.style.color = '#10b981';
        msg.textContent = '网易云登录成功！';
      } else {
        msg.style.color = '#ef4444';
        msg.textContent = '已取消登录';
      }
      refreshAccountsUI();
    });

    // B站扫码登录
    $('bilibili-qrcode-btn').addEventListener('click', async () => {
      const area = $('bilibili-qrcode-area');
      const imgBox = $('bilibili-qrcode-img');
      const status = $('bilibili-qrcode-status');
      const msg = $('bilibili-login-msg');
      area.style.display = 'block';
      imgBox.innerHTML = '<div style="color:var(--text-muted);font-size:13px;">生成中…</div>';
      status.textContent = '正在生成二维码';
      const qr = await electronAPI.bilibiliQrcode();
      if (!qr) {
        imgBox.innerHTML = '<div style="color:#ef4444;font-size:13px;">生成失败</div>';
        return;
      }
      // 用图片显示二维码（bilibili 页面被 X-Frame-Options 拦截，不能用 iframe）
      imgBox.innerHTML = `<img src="${qr.qrDataUrl}" style="width:100%;height:100%;object-fit:contain;" alt="B站登录二维码">`;
      status.textContent = '请使用 B站 App 扫码登录';
      // 轮询扫码状态
      if (bilibiliQrTimer) clearInterval(bilibiliQrTimer);
      bilibiliQrTimer = setInterval(async () => {
        const res = await electronAPI.bilibiliPollQrcode(qr.qrcodeKey);
        if (res.code === 0) {
          clearInterval(bilibiliQrTimer);
          bilibiliQrTimer = null;
          msg.textContent = '登录成功'; msg.style.color = '#10b981';
          area.style.display = 'none';
          refreshAccountsUI();
        } else if (res.code === 86038) {
          clearInterval(bilibiliQrTimer);
          bilibiliQrTimer = null;
          status.textContent = '二维码已过期，请重新获取';
        } else if (res.code === 86090) {
          status.textContent = '已扫描，请在手机上确认';
        } else {
          status.textContent = '请使用 B站 App 扫码登录';
        }
      }, 2500);
    });
    $('bilibili-logout-btn').addEventListener('click', async () => {
      await electronAPI.bilibiliLogout();
      refreshAccountsUI();
    });

    // B站 短信登录：打开官方登录窗口，用户手动完成滑块+短信验证码
    $('bilibili-sms-btn').addEventListener('click', async () => {
      const msg = $('bilibili-login-msg');
      msg.style.color = 'var(--text-muted)';
      msg.textContent = '正在打开 B站 登录窗口，请在窗口内完成手机号+验证码登录...';
      const ok = await electronAPI.bilibiliSmsLogin();
      if (ok) {
        msg.style.color = '#4caf50';
        msg.textContent = 'B站 登录成功！';
      } else {
        msg.style.color = '#ff6b6b';
        msg.textContent = '已取消登录';
      }
      refreshAccountsUI();
    });

    // ── QQ音乐 二维码登录 ──
    let qqQrTimer = null;
    let qqQrsig = null;
    /** 生成二维码并轮询；过期（code 54）自动重新生成，无需手动点击 */
    async function startQqQrLogin() {
      const wrap = $('qq-qrcode-wrap');
      const img = $('qq-qrcode-img');
      const status = $('qq-qrcode-status');
      wrap.style.display = 'block';
      img.src = '';
      status.textContent = '正在生成二维码…';
      const qr = await electronAPI.qqQrcode();
      if (!qr) {
        status.textContent = '二维码生成失败';
        return;
      }
      qqQrsig = qr.qrsig;
      img.src = qr.img;
      status.textContent = '请使用 QQ 扫码登录';
      if (qqQrTimer) clearInterval(qqQrTimer);
      qqQrTimer = setInterval(async () => {
        const res = await electronAPI.qqPollQrcode(qqQrsig);
        if (res.code === 0 && res.cookie) {
          clearInterval(qqQrTimer); qqQrTimer = null;
          await electronAPI.qqLoginSave(res.cookie);
          status.textContent = '登录成功';
          wrap.style.display = 'none';
          refreshAccountsUI();
        } else if (res.code === 66) {
          status.textContent = '二维码未失效，请扫码';
        } else if (res.code === 67) {
          status.textContent = '已扫描，请在手机上确认';
        } else if (res.code === 54 || (res.msg || '').includes('过期')) {
          // 二维码过期：自动刷新，避免用户扫码/确认时已失效
          clearInterval(qqQrTimer); qqQrTimer = null;
          status.textContent = '二维码已过期，正在自动刷新…';
          setTimeout(startQqQrLogin, 800);
        }
      }, 2500);
    }
    $('qq-login-btn').addEventListener('click', startQqQrLogin);
    $('qq-logout-btn').addEventListener('click', async () => {
      if (qqQrTimer) { clearInterval(qqQrTimer); qqQrTimer = null; }
      await electronAPI.qqLogout();
      refreshAccountsUI();
    });
    // QQ 短信登录：打开官方登录窗口
    $('qq-sms-btn').addEventListener('click', async () => {
      const msg = $('qq-sms-msg');
      msg.style.color = 'var(--text-muted)';
      msg.textContent = '已打开 QQ 音乐页面，请在页面右上角点击「登录」，选择手机号+验证码方式登录，登录成功后窗口将自动关闭...';
      const ok = await electronAPI.qqSmsLogin();
      if (ok) {
        msg.style.color = '#10b981';
        msg.textContent = 'QQ 登录成功！';
      } else {
        msg.style.color = '#ff6b6b';
        msg.textContent = '已取消登录';
      }
      refreshAccountsUI();
    });

    // ── 酷狗音乐：官方网页登录，密码仅在酷狗页面内输入 ──
    $('kugou-login-btn').addEventListener('click', async () => {
      const btn = $('kugou-login-btn');
      const msg = $('kugou-login-msg');
      btn.disabled = true;
      msg.style.color = 'var(--text-muted)';
      msg.textContent = '已打开酷狗官方页面，请在页面内完成登录，成功后窗口将自动关闭...';
      try {
        const ok = await electronAPI.kugouLogin();
        msg.style.color = ok ? '#10b981' : '#ef4444';
        msg.textContent = ok ? '酷狗音乐登录成功！' : '已取消登录';
      } catch (e) {
        msg.style.color = '#ef4444';
        msg.textContent = `登录失败：${e.message || e}`;
      } finally {
        btn.disabled = false;
        refreshAccountsUI();
      }
    });
    $('kugou-logout-btn').addEventListener('click', async () => {
      await electronAPI.kugouLogout();
      $('kugou-login-msg').textContent = '支持在官方页面使用扫码、短信或账号密码登录，密码不会经过 MSP Music。';
      $('kugou-login-msg').style.color = 'var(--text-muted)';
      refreshAccountsUI();
    });

    // ── 运行日志查看器（设置子页） ──
    const logViewer = $('log-viewer');
    const logStatus = $('log-status');
    const logAutoScroll = $('log-autoscroll');
    const logFilterWarn = $('log-filter-warn');
    const logFilterError = $('log-filter-error');
    let logUnsubscribe = null;
    let logCount = 0;

    /** 添加一条日志到查看器 */
    function appendLogEntry(entry) {
      const showWarn = logFilterWarn.checked;
      const showError = logFilterError.checked;
      if (entry.level === 'warn' && !showWarn) return;
      if (entry.level === 'error' && !showError) return;

      const line = document.createElement('div');
      line.className = 'log-line log-' + entry.level;
      const time = document.createElement('span');
      time.className = 'log-time';
      time.textContent = entry.time;
      const lvl = document.createElement('span');
      lvl.className = 'log-level';
      lvl.textContent = entry.level === 'error' ? '✗' : (entry.level === 'warn' ? '⚠' : '›');
      const msg = document.createElement('span');
      msg.className = 'log-msg';
      msg.textContent = entry.msg;
      line.appendChild(time);
      line.appendChild(lvl);
      line.appendChild(msg);
      logViewer.appendChild(line);
      logCount++;
      // 限制 DOM 数量防内存膨胀
      while (logViewer.children.length > 1500) logViewer.removeChild(logViewer.firstChild);
      logStatus.textContent = `${logCount} 条`;
      if (logAutoScroll.checked) {
        logViewer.scrollTop = logViewer.scrollHeight;
      }
    }

    /** 初始化日志查看器：拉取已有日志 + 订阅新日志推送 */
    async function initLogViewer() {
      if (logUnsubscribe) return; // 已初始化过，只订阅一次
      // 拉取已有日志快照
      const existing = await window.electronAPI.logGetAll();
      if (Array.isArray(existing)) {
        existing.forEach(appendLogEntry);
      }
      // 订阅实时推送
      logUnsubscribe = window.electronAPI.logSubscribe((entry) => {
        appendLogEntry(entry);
      });
    }

    // 日志工具栏交互
    $('log-clear-btn').addEventListener('click', async () => {
      logViewer.innerHTML = '';
      logCount = 0;
      logStatus.textContent = '已清空';
      await window.electronAPI.logClear();
    });
    $('log-copy-btn').addEventListener('click', () => {
      const lines = [];
      logViewer.querySelectorAll('.log-line').forEach((line) => {
        const time = line.querySelector('.log-time')?.textContent || '';
        const msg = line.querySelector('.log-msg')?.textContent || '';
        lines.push(`${time} ${msg}`);
      });
      const text = lines.join('\n');
      navigator.clipboard.writeText(text).then(() => {
        const btn = $('log-copy-btn');
        const orig = btn.textContent;
        btn.textContent = '已复制';
        setTimeout(() => { btn.textContent = orig; }, 1500);
      }).catch(() => {});
    });
    // 过滤/跟随变化时重新渲染已有日志（从主进程重新拉取）
    let _logRebuildTimer = null;
    function scheduleLogRebuild() {
      clearTimeout(_logRebuildTimer);
      _logRebuildTimer = setTimeout(async () => {
        logViewer.innerHTML = '';
        logCount = 0;
        const existing = await window.electronAPI.logGetAll();
        if (Array.isArray(existing)) existing.forEach(appendLogEntry);
      }, 200);
    }
    logFilterWarn.addEventListener('change', scheduleLogRebuild);
    logFilterError.addEventListener('change', scheduleLogRebuild);
    // 用户手动滚动时暂停自动跟随
    logViewer.addEventListener('wheel', () => { logAutoScroll.checked = false; }, { passive: true });
    logViewer.addEventListener('touchstart', () => { logAutoScroll.checked = false; }, { passive: true });

    // 窗口关闭前取消订阅
    window.addEventListener('beforeunload', () => {
      if (logUnsubscribe) logUnsubscribe();
    });

    // ── 关于页：外链用系统默认浏览器打开 ──
    document.querySelectorAll('#sub-about .about-link').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.dataset.href;
        if (url && window.electronAPI && typeof window.electronAPI.openExternal === 'function') {
          window.electronAPI.openExternal(url);
        }
      });
    });

    // ── P4：插件插槽与命令边界 ──
    function ensureSlot(name, parent) {
      if (!parent) return;
      const el = document.createElement('div');
      el.dataset.mspSlot = name;
      el.style.cssText = 'display:none';
      parent.appendChild(el);
      host.registerSlot(name, el);
    }
    ensureSlot('library-toolbar', $('home-view'));
    ensureSlot('player-extra', $('player-bar'));
    ensureSlot('settings-panel', $('settings-view'));

    host.registerCommand('player.toggle', () => togglePlay());
    host.registerCommand('player.next', () => playNext());
    host.registerCommand('player.prev', () => playPrev());
    host.registerCommand('player.seek', (rel) => seekRelative(rel));
    host.registerCommand('library.scan', () => refreshLibrary());
    player.bind({
      play: () => { if (!isPlaying) togglePlay(); },
      pause: () => { if (isPlaying) togglePlay(); },
      toggle: () => togglePlay(),
      next: () => playNext(),
      prev: () => playPrev(),
      seek: (rel) => seekRelative(rel),
      getState: () => ({
        playing: !!isPlaying,
        track: currentOnlineMeta || (playlistData[currentIndex] ? {
          title: playlistData[currentIndex].name, path: playlistData[currentIndex].path,
        } : null),
      }),
    });
    assertDom();
    host.lock();

    // ── 初始化 ──
    updateModeBtn();
    updateVolume();
    renderPlaylist();
    updatePlayerBarVisibility();
    // 默认显示主页
    showHomeView();
    // 恢复上次添加的音乐文件夹（静默重扫曲库）
    if (musicDirs.length > 0) {
      fmDir = musicDirs[0];
      renderDirsList();
      refreshLibrary();
    }

    // 清理
    window.addEventListener('beforeunload', () => {
      if (removeSongInfoListener) removeSongInfoListener();
    });

  })();
  


(function () {
  'use strict';
  var api = window.electronAPI || {};
  var $ = function (id) { return document.getElementById(id); };
  var root = $('ws-root'), titleEl = $('ws-title'), subEl = $('ws-subtitle');
  var steps = { mode: $('ws-step-mode'), login: $('ws-step-login'), library: $('ws-step-library') };
  var form = $('ws-form'), errorEl = $('ws-error');
  var addressEl = $('ws-address'), accountEl = $('ws-account'), passwordEl = $('ws-password');
  var statusEl = $('ws-status'), tracksEl = $('ws-tracks'), audio = $('ws-audio');
  var serverAddress = '';
  var ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 3l18 18"/><path d="M6.4 7.1A17.4 17.4 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6"/></svg>';

  function showStep(name) {
    Object.keys(steps).forEach(function (k) {
      if (steps[k]) steps[k].classList.toggle('is-active', k === name);
    });
  }
  function setHead(title, sub) {
    titleEl.textContent = title;
    subEl.textContent = sub;
  }
  function fail(msg) {
    root.classList.remove('has-error');
    void root.offsetWidth;
    root.classList.add('has-error');
    errorEl.textContent = msg || '连接失败';
    statusEl.textContent = msg || '连接失败';
    setTimeout(function () { root.classList.remove('has-error'); }, 600);
  }
  function clearError() { errorEl.textContent = ''; statusEl.textContent = ''; root.classList.remove('has-error'); }
  function syncFloat(input) {
    var field = input.closest('.ws-field');
    if (field) field.classList.toggle('has-value', input.value.length > 0);
  }
  [addressEl, accountEl, passwordEl].forEach(function (input) {
    input.addEventListener('input', function () { clearError(); syncFloat(input); });
    syncFloat(input);
  });
  var peekEl = $('ws-peek');
  peekEl.innerHTML = ICON_EYE;
  peekEl.addEventListener('click', function () {
    var show = passwordEl.type === 'password';
    passwordEl.type = show ? 'text' : 'password';
    peekEl.innerHTML = show ? ICON_EYE_OFF : ICON_EYE;
    passwordEl.focus();
  });

  // 本地模式：若老引导尚未完成，接着走原来的五步设置；否则直接回播放器
  function maybeStartLegacyOnboarding() {
    try {
      if (window.MSP_START_ONBOARDING && store.getItem('msp-onboarded') !== '1') {
        window.MSP_START_ONBOARDING();
      }
    } catch (e) { /* 忽略 */ }
  }
  function chooseLocal() {
    if (api.serverSetMode) api.serverSetMode('local');
    root.hidden = true;
    maybeStartLegacyOnboarding();
  }

  $('ws-local').addEventListener('click', chooseLocal);
  $('ws-server').addEventListener('click', function () {
    clearError();
    setHead('连接服务器', '输入你的音乐服务器地址与账号。');
    showStep('login');
    addressEl.focus();
  });
  $('ws-back').addEventListener('click', function () {
    clearError();
    setHead('选择使用方式', '第一次启动，决定这台设备怎么听歌。');
    showStep('mode');
  });
  $('ws-enter-local').addEventListener('click', chooseLocal);
  $('ws-logout').addEventListener('click', async function () {
    if (api.serverLogout) await api.serverLogout();
    audio.removeAttribute('src');
    tracksEl.textContent = '';
    setHead('选择使用方式', '第一次启动，决定这台设备怎么听歌。');
    showStep('mode');
  });

  function renderTracks(tracks) {
    tracksEl.textContent = '';
    if (!tracks.length) {
      statusEl.textContent = '服务器曲库为空，请先在服务器上扫描音乐目录。';
      return;
    }
    statusEl.textContent = '已连接 · ' + tracks.length + ' 首歌曲';
    tracks.forEach(function (t) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-track';
      var b = document.createElement('b');
      b.textContent = t.title || '未命名';
      var s = document.createElement('span');
      s.textContent = [t.artist, t.album].filter(Boolean).join(' · ');
      btn.appendChild(b); btn.appendChild(s);
      btn.addEventListener('click', async function () {
        if (!api.serverRequest) return fail('当前版本不支持服务器连接');
        var r = await api.serverRequest({ method: 'POST', path: '/api/v1/stream/' + t.id + '/url' });
        if (r.status !== 200 || !r.data || !r.data.url) return fail((r.data && r.data.error && r.data.error.message) || '无法获取播放地址');
        audio.src = serverAddress + r.data.url;
        audio.play().catch(function (e) { fail('播放失败：' + e.message); });
      });
      tracksEl.appendChild(btn);
    });
  }

  async function loadLibrary() {
    setHead('服务器曲库', '在线播放你的音乐服务器里的歌曲。');
    showStep('library');
    statusEl.textContent = '正在读取服务器曲库…';
    if (!api.serverRequest) return fail('当前版本不支持服务器连接');
    var r = await api.serverRequest({ path: '/api/v1/library/tracks?limit=1000' });
    if (r.status !== 200 || !r.data || !r.data.tracks) {
      return fail((r.data && r.data.error && r.data.error.message) || '读取曲库失败');
    }
    // 已选择服务器模式，老引导不应在下次启动时再弹出
    try { store.setItem('msp-onboarded', '1'); } catch (e) {}
    renderTracks(r.data.tracks);
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    clearError();
    var address = addressEl.value.trim(), account = accountEl.value.trim(), password = passwordEl.value;
    if (!address || !account || !password) return fail('请填写地址、账号与密码');
    if (!api.serverLogin) return fail('当前版本不支持服务器连接');
    var btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    var r = await api.serverLogin({ address: address, account: account, password: password, device: 'desktop' });
    btn.disabled = false;
    if (!r.ok) return fail(r.error || '登录失败');
    serverAddress = r.profile.address;
    await loadLibrary();
  });

  async function init() {
    var profile = { mode: 'local' };
    if (api.serverGetProfile) {
      try { profile = await api.serverGetProfile() || profile; } catch (e) {}
    }
    if (!profile.mode) { root.hidden = false; showStep('mode'); return; }
    if (profile.mode === 'local') { root.hidden = true; maybeStartLegacyOnboarding(); return; }
    root.hidden = false;
    addressEl.value = profile.address || '';
    accountEl.value = profile.account || '';
    syncFloat(addressEl); syncFloat(accountEl);
    serverAddress = profile.address || '';
    var me = api.serverRequest ? await api.serverRequest({ path: '/api/v1/me' }) : { status: 0 };
    if (me.status === 200) await loadLibrary();
    else { setHead('连接服务器', '会话已过期，请重新输入账号密码。'); showStep('login'); }
  }
  init();
})();
