//! 输出层（Windows WASAPI）：设备枚举、独占格式协商、轮询输出循环。
//!
//! 独占模式按文件原生 采样率/位深 打开设备；协商失败按候选位深降级；
//! 全部失败回退共享模式（autoconvert，由系统做转换并打日志警告）。
//! COM 对象（Device/AudioClient）不可跨线程（!Send），全部在本线程内创建。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ringbuf::traits::Consumer;
use ringbuf::HeapCons;
use serde_json::{json, Value};

use crate::protocol::{OpenRequest, OutParams, SampleFmt};

#[derive(Debug, Clone, serde::Serialize)]
pub struct DeviceItem {
    pub id: String,
    pub name: String,
}

pub fn list_devices() -> Result<Vec<DeviceItem>, String> {
    if wasapi::initialize_mta().is_err() { return Err("COM MTA 初始化失败".into()); }
    let enumerator = wasapi::DeviceEnumerator::new().map_err(|e| e.to_string())?;
    let coll = enumerator
        .get_device_collection(wasapi::Direction::Render)
        .map_err(|e| e.to_string())?;
    let mut list = vec![DeviceItem {
        id: "auto".to_string(),
        name: "自动选择（系统默认设备）".to_string(),
    }];
    for i in 0..coll.get_nbr_devices().map_err(|e| e.to_string())? {
        let device = coll.get_device_at_index(i).map_err(|e| e.to_string())?;
        let id = device.get_id().map_err(|e| e.to_string())?;
        let name = device.get_friendlyname().map_err(|e| e.to_string())?;
        list.push(DeviceItem { id: format!("wasapi/{id}"), name });
    }
    unsafe { wasapi::deinitialize(); }
    Ok(list)
}

/// 音量/静音共享状态（player 与输出线程共享）
#[derive(Debug)]
pub struct VolState {
    /// 0..130，100 = 0dB（mpv 语义）
    pub volume: Mutex<f64>,
    pub muted: Mutex<bool>,
}

impl VolState {
    pub fn new() -> Self {
        Self { volume: Mutex::new(100.0), muted: Mutex::new(false) }
    }
}

/// 输出线程的控制句柄
pub struct OutputControls {
    pub stop: Arc<AtomicBool>,
    pub pause: Arc<AtomicBool>,
    pub vol: Arc<VolState>,
    /// 已写入设备的总帧数（不含 pause 期间）
    pub pos_frames: Arc<AtomicU64>,
    /// 解码线程正常 EOF 后置位
    pub decoder_done: Arc<AtomicBool>,
}

/// 输出线程：协商格式 → 报告实际参数 → 等 ring 消费端 → 输出循环。
pub fn run_output_thread(
    open: OpenRequest,
    controls: OutputControls,
    consumer_rx: Receiver<HeapCons<u8>>,
    events: Sender<Value>,
    opened_tx: Sender<Result<OutParams, String>>,
) {
    let result = run_output_inner(&open, &controls, consumer_rx, &events, &opened_tx);
    if let Err(e) = result {
        let _ = opened_tx.send(Err(e.clone()));
        let _ = events.send(json!({"ev": "file-error", "message": e}));
    }
}

fn run_output_inner(
    open: &OpenRequest,
    controls: &OutputControls,
    consumer_rx: Receiver<HeapCons<u8>>,
    events: &Sender<Value>,
    opened_tx: &Sender<Result<OutParams, String>>,
) -> Result<(), String> {
    if wasapi::initialize_mta().is_err() { return Err("COM MTA 初始化失败".into()); }

    let enumerator = wasapi::DeviceEnumerator::new().map_err(|e| e.to_string())?;
    let device = if open.device_id == "auto" {
        enumerator
            .get_default_device(wasapi::Direction::Render)
            .map_err(|e| format!("无法打开默认设备: {e}"))?
    } else {
        let endpoint_id = open.device_id.strip_prefix("wasapi/").unwrap_or(&open.device_id);
        enumerator
            .get_device(endpoint_id)
            .map_err(|e| format!("无法打开设备 {}: {e}", open.device_id))?
    };
    let mut audio_client = device.get_iaudioclient().map_err(|e| e.to_string())?;

    // ---------- 格式协商 ----------
    let (waveformat, out_fmt, exclusive) = if open.exclusive {
        match negotiate_exclusive(&mut audio_client, open) {
            Some((wf, fmt)) => (wf, fmt, true),
            None => {
                let _ = events.send(json!({
                    "log": format!(
                        "设备不支持独占模式 {}Hz/{}ch，回退共享模式（系统混音器转换，非位完美）",
                        open.samplerate, open.channels
                    )
                }));
                let (wf, fmt) = shared_format(&mut audio_client, open)?;
                (wf, fmt, false)
            }
        }
    } else {
        let (wf, fmt) = shared_format(&mut audio_client, open)?;
        (wf, fmt, false)
    };

    let blockalign = waveformat.get_blockalign() as usize;
    let out_params = OutParams {
        samplerate: waveformat.get_samplespersec(),
        channels: waveformat.get_nchannels(),
        format: out_fmt,
        exclusive,
        channel_mask: Some(waveformat.get_dwchannelmask()),
    };

    // ---------- 初始化客户端（独占：对齐周期；共享：autoconvert 缓冲） ----------
    // PollingExclusive 需要 period + buffer_duration 两个字段（0.28 定义）
    let mode = if exclusive {
        let (_def_period, min_period) = audio_client.get_device_period().map_err(|e| e.to_string())?;
        let want = open.period_hns.unwrap_or(200_000).max(min_period * 3 / 2);
        let period = audio_client
            .calculate_aligned_period_near(want, Some(128), &waveformat)
            .map_err(|e| e.to_string())?;
        wasapi::StreamMode::PollingExclusive { period_hns: period, buffer_duration_hns: period }
    } else {
        wasapi::StreamMode::PollingShared { autoconvert: true, buffer_duration_hns: 400_000 }
    };

    let mut initialized = false;
    // 失败重试一次：独占改用设备默认周期
    if exclusive {
        let periods: Vec<i64> = match mode {
            wasapi::StreamMode::PollingExclusive { period_hns, .. } => {
                let def = audio_client.get_device_period().map(|(d, _)| d).unwrap_or(period_hns);
                vec![period_hns, def]
            }
            _ => vec![],
        };
        for p in periods {
            let m = wasapi::StreamMode::PollingExclusive { period_hns: p, buffer_duration_hns: p };
            if audio_client
                .initialize_client(&waveformat, wasapi::Direction::Render, m, None)
                .is_ok()
            {
                initialized = true;
                break;
            }
        }
    } else if audio_client
        .initialize_client(&waveformat, wasapi::Direction::Render, mode, None)
        .is_ok()
    {
        initialized = true;
    }
    if !initialized {
        return Err("IAudioClient::Initialize 失败".to_string());
    }

    let render_client = audio_client.get_audiorenderclient().map_err(|e| e.to_string())?;

    // 把实际参数报告给 player，等待环形缓冲消费端
    let _ = opened_tx.send(Ok(out_params.clone()));
    let mut consumer = consumer_rx
        .recv()
        .map_err(|_| "输出线程：未收到环形缓冲消费端（player 已退出）".to_string())?;

    let _ = events.send(json!({
        "log": format!(
            "输出: {}Hz {}ch {:?} {}（设备: {}）",
            out_params.samplerate,
            out_params.channels,
            out_params.format,
            if out_params.exclusive { "独占" } else { "共享" },
            device.get_friendlyname().unwrap_or_default(),
        )
    }));

    // ---------- 输出循环（轮询） ----------
    audio_client.start_stream().map_err(|e| e.to_string())?;
    let period_us = match mode {
        wasapi::StreamMode::PollingExclusive { period_hns, .. } => period_hns / 10,
        _ => 10_000,
    };
    let sleep_us = (period_us / 4).clamp(2000, 10_000) as u64;
    let mut underrun_logged = 0u32;
    // 启动预热期：解码线程尚未填满环形缓冲，欠载时等待数据而不是写静音/推进时间线
    let started_at = std::time::Instant::now();

    loop {
        if controls.stop.load(Ordering::Relaxed) {
            break;
        }
        let available = match audio_client.get_available_space_in_frames() {
            Ok(n) => n as usize,
            Err(e) => return Err(format!("查询缓冲空间失败: {e}")),
        };
        if available == 0 {
            std::thread::sleep(Duration::from_micros(sleep_us));
            continue;
        }

        if controls.pause.load(Ordering::Relaxed) {
            // 暂停：写静音、不消费 ring、位置不前进
            let silence = vec![0u8; available * blockalign];
            let _ = render_client.write_to_device(&silence, None);
            std::thread::sleep(Duration::from_micros(sleep_us));
            continue;
        }

        let need_bytes = available * blockalign;
        let mut buf = vec![0u8; need_bytes];
        let got = consumer.pop_slice(&mut buf);

        let done = controls.decoder_done.load(Ordering::Relaxed);
        if got < need_bytes && !done && started_at.elapsed() < std::time::Duration::from_millis(1500) {
            std::thread::sleep(Duration::from_micros(500));
            continue;
        }
        if got < need_bytes && done {
            // 解码已结束且 ring 已耗尽 → 自然结束
            if got > 0 {
                write_with_gain(&render_client, &mut buf, controls, out_fmt)?;
                controls.pos_frames.fetch_add(available as u64, Ordering::Relaxed);
            }
            let _ = events.send(json!({"ev": "end-of-stream"}));
            break;
        }

        if got < need_bytes && underrun_logged < 3 {
            underrun_logged += 1;
            let _ = events.send(json!({"log": "缓冲欠载（解码速度不足），补静音"}));
        }

        write_with_gain(&render_client, &mut buf, controls, out_fmt)?;
        controls.pos_frames.fetch_add(available as u64, Ordering::Relaxed);
        std::thread::sleep(Duration::from_micros(sleep_us));
    }

    let _ = audio_client.stop_stream();
    unsafe { wasapi::deinitialize(); }
    Ok(())
}

/// 按音量状态应用增益后写入设备（vol==100 且未静音时原样写，保持位完美）
fn write_with_gain(
    render_client: &wasapi::AudioRenderClient,
    buf: &mut [u8],
    controls: &OutputControls,
    fmt: SampleFmt,
) -> Result<(), String> {
    let vol = *controls.vol.volume.lock().unwrap();
    let muted = *controls.vol.muted.lock().unwrap();
    let needs_gain = muted || (vol - 100.0).abs() > f64::EPSILON;
    if needs_gain {
        // 有增益需求时走 f32 域（与 mpv softvol 等价；softvol=false 时 renderer 从不发音量命令）
        let gain = if muted { 0.0f32 } else { (vol / 100.0) as f32 };
        apply_gain(buf, fmt, gain);
    }
    render_client
        .write_to_device(buf, None)
        .map_err(|e| format!("写入设备失败: {e}"))
}

/// 就地增益：按样本格式做 f32 域缩放（DSP 关闭时仅音量/静音会走到这里）
fn apply_gain(buf: &mut [u8], fmt: SampleFmt, gain: f32) {
    match fmt {
        SampleFmt::S16 => {
            for chunk in buf.chunks_exact_mut(2) {
                let raw = i16::from_le_bytes([chunk[0], chunk[1]]);
                let v = raw as f32 / 32768.0 * gain;
                let q = (v * 32767.0).clamp(-32768.0, 32767.0).round() as i16;
                chunk.copy_from_slice(&q.to_le_bytes());
            }
        }
        SampleFmt::F32 => {
            // F32 存的是 IEEE-754 浮点字节，不能当整数缩放
            for chunk in buf.chunks_exact_mut(4) {
                let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]) * gain;
                chunk.copy_from_slice(&v.to_le_bytes());
            }
        }
        SampleFmt::S24In32 | SampleFmt::S32 => {
            for chunk in buf.chunks_exact_mut(4) {
                let raw = i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                let v = raw as f32 / 2147483648.0 * gain;
                let q = (v * 2147483647.0).clamp(-2147483648.0, 2147483647.0).round() as i32;
                chunk.copy_from_slice(&q.to_le_bytes());
            }
        }
    }
}

/// 独占格式协商：原生格式 → 其他位深降级。返回接受的 WaveFormat 与对应 SampleFmt。
fn negotiate_exclusive(
    audio_client: &mut wasapi::AudioClient,
    open: &OpenRequest,
) -> Option<(wasapi::WaveFormat, SampleFmt)> {
    let mut candidates: Vec<SampleFmt> = vec![open.want, SampleFmt::S24In32, SampleFmt::S32, SampleFmt::F32, SampleFmt::S16];
    candidates.dedup();
    for &fmt in candidates.iter() {
        let (store, valid, st) = match fmt {
            SampleFmt::S16 => (16usize, 16usize, wasapi::SampleType::Int),
            SampleFmt::S24In32 => (32, 24, wasapi::SampleType::Int),
            SampleFmt::S32 => (32, 32, wasapi::SampleType::Int),
            SampleFmt::F32 => (32, 32, wasapi::SampleType::Float),
        };
        let wf = wasapi::WaveFormat::new(
            store,
            valid,
            st,
            open.samplerate as usize,
            open.channels as usize,
            None,
        );
        let accepted = match audio_client.is_supported_exclusive_with_quirks(&wf) {
            Ok(accepted) => accepted,
            Err(_) => continue,
        };
        // 位完美要求采样率/声道数完全一致（位深可以是 32 容器装 24 有效位）
        if accepted.get_samplespersec() == open.samplerate
            && accepted.get_nchannels() == open.channels
        {
            let real_fmt = match (accepted.get_subformat().ok()?, accepted.get_validbitspersample()) {
                (wasapi::SampleType::Float, _) => SampleFmt::F32,
                (wasapi::SampleType::Int, 16) => SampleFmt::S16,
                (wasapi::SampleType::Int, 24) => SampleFmt::S24In32,
                (wasapi::SampleType::Int, _) => SampleFmt::S32,
            };
            return Some((accepted, real_fmt));
        }
    }
    None
}

/// 共享模式：请求 源率/源声道 的 F32 + autoconvert（系统混音器负责转换）
fn shared_format(
    _audio_client: &mut wasapi::AudioClient,
    open: &OpenRequest,
) -> Result<(wasapi::WaveFormat, SampleFmt), String> {
    let wf = wasapi::WaveFormat::new(
        32,
        32,
        wasapi::SampleType::Float,
        open.samplerate as usize,
        open.channels as usize,
        None,
    );
    Ok((wf, SampleFmt::F32))
}

/// 自检：默认设备播放 3 秒 1kHz 正弦（逐级降级：独占 Events → 独占默认周期 → 共享）。
pub fn self_test() -> Result<(), String> {
    if wasapi::initialize_mta().is_err() { return Err("COM MTA 初始化失败".into()); }
    let enumerator = wasapi::DeviceEnumerator::new().map_err(|e| e.to_string())?;
    let device = enumerator
        .get_default_device(wasapi::Direction::Render)
        .map_err(|e| e.to_string())?;
    let rate = 44100u32;

    // 候选：(WaveFormat, 是否独占, 描述)
    let mut candidates: Vec<(wasapi::WaveFormat, bool, String)> = Vec::new();
    // 共享模式优先保底（autoconvert 一定可用）
    candidates.push((
        wasapi::WaveFormat::new(32, 32, wasapi::SampleType::Float, rate as usize, 2, None),
        false, "shared/F32".into(),
    ));
    // 独占候选（S16 兼容性最好）
    {
        let ac = device.get_iaudioclient().map_err(|e| e.to_string())?;
        for (store, valid, st, fmt_name) in [
            (16usize, 16usize, wasapi::SampleType::Int, "S16"),
            (32, 32, wasapi::SampleType::Float, "F32"),
            (32, 24, wasapi::SampleType::Int, "S24in32"),
        ] {
            let wf = wasapi::WaveFormat::new(store, valid, st, rate as usize, 2, None);
            if let Ok(accepted) = ac.is_supported_exclusive_with_quirks(&wf) {
                if accepted.get_samplespersec() == rate && accepted.get_nchannels() == 2 {
                    candidates.push((accepted, true, format!("exclusive/{fmt_name}")));
                }
            }
        }
    }

    let mut last_err = String::new();
    for (wf, exclusive, desc) in candidates {
        // 每个候选都新建 AudioClient（Initialize 只能调一次）
        let mut ac = match device.get_iaudioclient() {
            Ok(c) => c,
            Err(e) => { last_err = format!("{desc}: get_iaudioclient 失败: {e}"); continue; }
        };
        let mode = if exclusive {
            let (_def, min) = match ac.get_device_period() { Ok(v) => v, Err(e) => {
                last_err = format!("{desc}: get_device_period 失败: {e}"); continue;
            }};
            let period = match ac.calculate_aligned_period_near(200_000.max(min * 3 / 2), Some(128), &wf) {
                Ok(p) => p,
                Err(e) => { last_err = format!("{desc}: calculate_aligned_period 失败: {e}"); continue; }
            };
            wasapi::StreamMode::EventsExclusive { period_hns: period }
        } else {
            wasapi::StreamMode::PollingShared { autoconvert: true, buffer_duration_hns: 400_000 }
        };
        match ac.initialize_client(&wf, wasapi::Direction::Render, mode, None) {
            Ok(()) => {
                println!("{{\"selftest\":\"trying\",\"mode\":\"{}\"}}", desc);
                return self_test_render(ac, wf, rate, exclusive);
            }
            Err(e) => {
                last_err = format!("{desc}: Initialize 失败: {e}");
                // 独占失败 → 下一个候选（共享保底）
                continue;
            }
        }
    }
    Err(format!("所有输出模式均失败。最后错误: {last_err}"))
}

/// 自检实际渲染（ac 已 Initialize）
fn self_test_render(
    ac: wasapi::AudioClient,
    wf: wasapi::WaveFormat,
    rate: u32,
    exclusive: bool,
) -> Result<(), String> {
    let blockalign = wf.get_blockalign() as usize;
    let is_float = wf.get_subformat().map(|s| s == wasapi::SampleType::Float).unwrap_or(false);
    let valid_bits = wf.get_validbitspersample();
    let rc = ac.get_audiorenderclient().map_err(|e| e.to_string())?;
    ac.start_stream().map_err(|e| e.to_string())?;

    let total_frames = rate as usize * 3;
    let mut frame = 0usize;
    let mut phase = 0.0f64;
    let chunk_frames = 2000usize;
    while frame < total_frames {
        let available = ac.get_available_space_in_frames().map_err(|e| e.to_string())? as usize;
        if available == 0 {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        }
        let n = chunk_frames.min(available).min(total_frames - frame);
        let mut buf = vec![0u8; n * blockalign];
        for i in 0..n {
            let s = (phase * std::f64::consts::TAU).sin() as f32 * 0.25;
            phase += 1000.0 / rate as f64;
            for ch in 0..2 {
                let off = (i * 2 + ch) * blockalign / 2;
                if is_float {
                    buf[off..off + 4].copy_from_slice(&s.to_le_bytes());
                } else if wf.get_bitspersample() == 16 {
                    let q = (s * 32767.0).round() as i16;
                    buf[off..off + 2].copy_from_slice(&q.to_le_bytes());
                } else {
                    let full = (s * 2147483647.0).round() as i32;
                    let q = if valid_bits == 24 { full << 8 } else { full };
                    buf[off..off + 4].copy_from_slice(&q.to_le_bytes());
                }
            }
        }
        rc.write_to_device(&buf, None).map_err(|e| e.to_string())?;
        frame += n;
        std::thread::sleep(Duration::from_millis(4));
    }
    std::thread::sleep(Duration::from_millis(500));
    let _ = ac.stop_stream();
    unsafe { wasapi::deinitialize(); }
    println!("{}", json!({"selftest": {"exclusive": exclusive, "samplerate": rate, "channels": 2, "bits": wf.get_validbitspersample()}}));
    Ok(())
}
