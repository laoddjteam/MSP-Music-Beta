//! 播放编排：load/seek/stop 的线程生命周期管理、事件发射、状态存储。
//!
//! 线程模型：
//!   [ipc 主线程] --控制--> [解码线程] --ring--> [输出线程]
//!        |                                        |
//!        +------------- 事件通道(事件行) <---------+

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use ringbuf::traits::Split;
use ringbuf::HeapRb;
use serde_json::{json, Value};

use crate::decode::{self, DecodeSession};
use crate::dsp;
use crate::output::{self, OutputControls, VolState};
use crate::protocol::{ring_capacity_frames, OpenRequest, OutParams, SampleFmt};

pub struct Player {
    ev: Sender<Value>,
    device_id: String,
    profile: String,
    low_power: bool,
    softvol: bool,
    exclusive: bool,
    vol: Arc<VolState>,
    dsp_cfg: Value,
    dsp_af: String,
    current: Option<Playback>,
}

/// 一次播放会话的全部线程与控制句柄
#[allow(dead_code)]
struct Playback {
    path: String,
    exclusive: bool,
    start: f64,
    end: Option<f64>,
    out: OutParams,
    stop: Arc<AtomicBool>,
    pause: Arc<AtomicBool>,
    decoder_done: Arc<AtomicBool>,
    pos_frames: Arc<AtomicU64>,
    start_offset: f64,
    duration: f64,
    src_rate: u32,
    src_channels: u16,
    codec: String,
    workers: Vec<JoinHandle<()>>,
}

impl Player {
    pub fn new(ev: Sender<Value>) -> Self {
        Self {
            ev,
            device_id: "auto".to_string(),
            profile: "balanced".to_string(),
            low_power: false,
            softvol: true,
            exclusive: true,
            vol: Arc::new(VolState::new()),
            dsp_cfg: json!({}),
            dsp_af: String::new(),
            current: None,
        }
    }

    pub fn emit(&self, v: Value) {
        let _ = self.ev.send(v);
    }

    pub fn log(&self, msg: impl Into<String>) {
        self.emit(json!({"log": msg.into()}));
    }

    pub fn handle(&mut self, id: u64, cmd: &str, args: &Value) -> Value {
        let result: Result<Value, String> = match cmd {
            "ping" => Ok(json!({"pong": true})),
            "load" => self.cmd_load(args),
            "append" => {
                // M1：暂不支持预载队列（M3 实装），返回 false 让上层走整轨加载
                let _ = args;
                Ok(Value::Bool(false))
            }
            "setPaused" => {
                let p = args.get("paused").and_then(Value::as_bool).unwrap_or(false);
                if let Some(pb) = &self.current {
                    pb.pause.store(p, Ordering::Relaxed);
                }
                Ok(json!({"ok": true}))
            }
            "seek" => self.cmd_seek(args),
            "stop" => {
                self.teardown();
                Ok(json!({"ok": true}))
            }
            "setVolume" => {
                let v = args.get("v").and_then(Value::as_f64).unwrap_or(100.0);
                *self.vol.volume.lock().unwrap() = v.clamp(0.0, 130.0);
                Ok(json!({"ok": true}))
            }
            "setMuted" => {
                let m = args.get("m").and_then(Value::as_bool).unwrap_or(false);
                *self.vol.muted.lock().unwrap() = m;
                Ok(json!({"ok": true}))
            }
            "setDsp" => {
                self.dsp_cfg = args.get("cfg").cloned().unwrap_or(json!({}));
                self.dsp_af = dsp::build_summary(&self.dsp_cfg);
                self.log(format!("DSP: {}", if self.dsp_af.is_empty() { "直通（无滤波）" } else { &self.dsp_af }));
                // M1：DSP 在下次 load 生效；M2 做在线重建
                Ok(json!({"af": self.dsp_af}))
            }
            "setReplayGain" => {
                // M2 实装增益读取；M1 只记录配置
                Ok(json!({"needRestart": true}))
            }
            "setBufferProfile" => {
                self.profile = args
                    .get("profile")
                    .and_then(Value::as_str)
                    .unwrap_or("balanced")
                    .to_string();
                Ok(json!({"needRestart": true}))
            }
            "setLowPower" => {
                self.low_power = args.get("on").and_then(Value::as_bool).unwrap_or(false);
                Ok(json!({"needRestart": true}))
            }
            "useDevice" => {
                self.device_id = args
                    .get("device")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("auto")
                    .to_string();
                Ok(json!({"ok": true}))
            }
            "status" => Ok(json!({
                "playing": self.current.is_some(),
                "softvol": self.softvol,
                "device": self.device_id,
                "profile": self.profile,
                "lowPower": self.low_power,
                "exclusive": self.exclusive,
                "dsp": self.dsp_af,
            })),
            "quit" => Ok(json!({"ok": true})),
            _ => Err(format!("未知命令: {cmd}")),
        };
        match result {
            Ok(data) => json!({"id": id, "ok": true, "data": data}),
            Err(e) => json!({"id": id, "ok": false, "error": e}),
        }
    }

    fn cmd_load(&mut self, args: &Value) -> Result<Value, String> {
        let path = args
            .get("path")
            .and_then(Value::as_str)
            .ok_or("缺少文件路径")?
            .to_string();
        if let Some(d) = args.get("device").and_then(Value::as_str) {
            if !d.is_empty() {
                self.device_id = d.to_string();
            }
        }
        if let Some(sv) = args.get("softvol").and_then(Value::as_bool) {
            self.softvol = sv;
        }
        let exclusive = args
            .get("exclusive")
            .and_then(Value::as_bool)
            .unwrap_or(self.exclusive);
        let start = args.get("start").and_then(Value::as_f64).unwrap_or(0.0);
        let end = args.get("end").and_then(Value::as_f64);

        self.teardown();
        self.emit(json!({"ev": "start-file"}));

        let info = decode::probe(&path).map_err(|e| {
            self.emit(json!({"ev": "file-error", "message": e.clone()}));
            e
        })?;
        if info.dsd_rate.is_some() {
            let msg = "DSD 播放将在后续版本实装（当前引擎版本不支持）".to_string();
            self.emit(json!({"ev": "file-error", "message": msg.clone()}));
            return Err(msg);
        }

        // 源格式 → 期望设备格式
        let want = match info.bits {
            16 => SampleFmt::S16,
            24 => SampleFmt::S24In32,
            32 => SampleFmt::S32,
            _ => SampleFmt::F32, // 有损编码（mp3/aac/vorbis）解码为 float
        };

        let open = OpenRequest {
            device_id: self.device_id.clone(),
            samplerate: info.samplerate,
            channels: info.channels,
            want,
            exclusive,
            period_hns: None,
        };

        // ---------- 输出线程 ----------
        let stop = Arc::new(AtomicBool::new(false));
        let pause = Arc::new(AtomicBool::new(false));
        let decoder_done = Arc::new(AtomicBool::new(false));
        let pos_frames = Arc::new(AtomicU64::new(0));

        let (opened_tx, opened_rx) = channel::<Result<OutParams, String>>();
        let (consumer_tx, consumer_rx) = channel::<ringbuf::HeapCons<u8>>();
        let controls = OutputControls {
            stop: stop.clone(),
            pause: pause.clone(),
            vol: self.vol.clone(),
            pos_frames: pos_frames.clone(),
            decoder_done: decoder_done.clone(),
        };
        let out_thread = std::thread::Builder::new()
            .name("msp-output".into())
            .spawn({
                let open = open.clone();
                let ev = self.ev.clone();
                move || {
                    output::run_output_thread(open, controls, consumer_rx, ev, opened_tx);
                }
            })
            .map_err(|e| format!("启动输出线程失败: {e}"))?;

        let out = match opened_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => {
                let _ = out_thread.join();
                self.emit(json!({"ev": "file-error", "message": e.clone()}));
                return Err(e);
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                let _ = out_thread.join();
                let msg = "输出初始化超时".to_string();
                self.emit(json!({"ev": "file-error", "message": msg.clone()}));
                return Err(msg);
            }
        };

        // ---------- 环形缓冲 + 解码线程 ----------
        let blockalign = out.channels as usize * out.format.bytes_per_sample();
        let ring_bytes = ring_capacity_frames(&self.profile, self.low_power, out.samplerate)
            * blockalign;
        let (prod, cons) = HeapRb::<u8>::new(ring_bytes.max(64 * 1024)).split();

        let session = DecodeSession {
            path: path.clone(),
            start,
            end,
            out_fmt: out.format,
            out_rate: out.samplerate,
            out_channels: out.channels,
        };
        let dec_stop = stop.clone();
        let dec_done = decoder_done.clone();
        let ev_to_value = self.ev.clone();
        let (dec_msg_tx, dec_msg_rx) = channel::<decode::DecodeMsg>();
        // 把解码线程的 DecodeMsg 转成统一的 Value 事件
        let _msg_thread = std::thread::Builder::new()
            .name("msp-decode-msg".into())
            .spawn(move || {
                for m in dec_msg_rx {
                    match m {
                        decode::DecodeMsg::Ready { src_rate, src_channels } => {
                            let _ = ev_to_value.send(json!({"log": format!("解码就绪: {}Hz {}ch", src_rate, src_channels)}));
                        }
                        decode::DecodeMsg::Error(e) => {
                            let _ = ev_to_value.send(json!({"ev": "file-error", "message": e}));
                        }
                    }
                }
            })
            .map_err(|e| format!("启动解码消息线程失败: {e}"))?;
        let dec_thread = std::thread::Builder::new()
            .name("msp-decode".into())
            .spawn(move || {
                let ok = decode::decode_thread(session, prod, dec_stop, dec_msg_tx);
                if let Ok(true) = ok {
                    dec_done.store(true, Ordering::Relaxed);
                }
            })
            .map_err(|e| format!("启动解码线程失败: {e}"))?;

        let _ = consumer_tx.send(cons);

        // ---------- 事件 ----------
        let src_fmt_name = match info.bits {
            16 => "s16",
            24 => "s24",
            32 => "s32",
            _ => "float",
        };
        self.emit(json!({
            "ev": "params",
            "audioParams": {
                "samplerate": info.samplerate,
                "channel-count": info.channels,
                "format": src_fmt_name,
                "codec": info.codec,
            },
            "outParams": {
                "samplerate": out.samplerate,
                "channel-count": out.channels,
                "format": out.format.mpv_name(),
                "exclusive": out.exclusive,
            },
            "codec": info.codec,
        }));
        self.emit(json!({"ev": "loaded", "path": path}));

        // 进度心跳（250ms）
        let tick_stop = stop.clone();
        let tick_pause = pause.clone();
        let tick_pos = pos_frames.clone();
        let tick_ev = self.ev.clone();
        let tick_rate = out.samplerate as f64;
        let tick_start = start;
        let tick_duration = info.duration;
        let ticker = std::thread::Builder::new()
            .name("msp-ticker".into())
            .spawn(move || loop {
                if tick_stop.load(Ordering::Relaxed) {
                    break;
                }
                let time = tick_start + tick_pos.load(Ordering::Relaxed) as f64 / tick_rate;
                let _ = tick_ev.send(json!({
                    "ev": "progress",
                    "time": (time * 1000.0).round() / 1000.0,
                    "duration": tick_duration,
                    "paused": tick_pause.load(Ordering::Relaxed),
                }));
                std::thread::sleep(Duration::from_millis(250));
            })
            .map_err(|e| format!("启动进度线程失败: {e}"))?;

        self.current = Some(Playback {
            path,
            exclusive,
            start,
            end,
            out,
            stop,
            pause,
            decoder_done,
            pos_frames,
            start_offset: start,
            duration: info.duration,
            src_rate: info.samplerate,
            src_channels: info.channels,
            codec: info.codec,
            workers: vec![out_thread, dec_thread, ticker],
        });

        Ok(json!({"ok": true}))
    }

    fn cmd_seek(&mut self, args: &Value) -> Result<Value, String> {
        let t = args.get("t").and_then(Value::as_f64).ok_or("缺少 seek 时间")?;
        // M1 粗定位：停掉当前线程组，从新位置重新打开
        let (path, exclusive, end) = match &self.current {
            Some(pb) => (pb.path.clone(), pb.exclusive, pb.end),
            None => return Err("引擎未在播放".to_string()),
        };
        let start = t.max(0.0);
        let _ = self.cmd_load(&json!({
            "path": path,
            "exclusive": exclusive,
            "start": start,
            "end": end,
        }));
        Ok(json!({"ok": true}))
    }

    /// 停止当前会话（join 全部线程）
    fn teardown(&mut self) {
        if let Some(pb) = self.current.take() {
            pb.stop.store(true, Ordering::Relaxed);
            for h in pb.workers {
                let _ = h.join();
            }
        }
    }

    pub fn shutdown(&mut self) {
        self.teardown();
        self.emit(json!({"ev": "engine-shutdown"}));
    }
}
