# MSP Audio Engine（Rust）

自研音频引擎：WASAPI 输出 + symphonia 解码，独立进程运行，通过 stdin/stdout JSON-lines 与 Electron 主进程通信。

## 状态（M1 骨架）

**已实装**：
- IPC 服务（ping/load/seek/stop/setPaused/setVolume/setMuted/setDsp/setReplayGain/setBufferProfile/setLowPower/useDevice/status/quit）
- symphonia 流式解码（FLAC/WAV/MP3/AAC-LC/ALAC/Vorbis/AIFF/MP4/MKV），S16/S24/S32/F32 位完美直通
- WASAPI 独占格式协商（失败回退共享）、轮询输出、音量/静音增益、250ms 进度心跳
- `--list-devices` / `--info <file>` / `--self-test` CLI

**未实装（后续里程碑）**：
- M2：DSP 全链（EQ/SRC/交叉馈送/声道矩阵/压缩/限幅/延迟/FIR）、ReplayGain 增益读取
- M3：gapless 预载、CUE、采样级 seek（当前 seek 是整轨重开）
- M4：DSD/DSF/DoP
- M5：ALSA 后端（Linux）

## 构建

需要先装好 Rust 工具链（VS 2022 + MSVC target）：

```powershell
rustup toolchain install stable-x86_64-pc-windows-msvc
cd msp-audio-engine
cargo build --release
cd ..
npm run build:engine      # 复制 exe 到 bin/engine/
```

然后在设置 → Bit-perfect → 音频引擎 选「自研 Rust」。默认仍是 mpv，随时可切回。

## 自检

```powershell
bin\engine\msp-audio-engine.exe --list-devices
bin\engine\msp-audio-engine.exe --info "D:\music\test.flac"
bin\engine\msp-audio-engine.exe --self-test     # 默认设备播放 3 秒 1kHz 正弦
```
