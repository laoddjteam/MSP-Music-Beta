//! 解码层：symphonia 流式解码，格式保真转换。
//!
//! 位完美规则：S16/S24/S32/F32 源在目标格式匹配时**直拷**，不经过浮点；
//! 其他源（u8/s8/f64）走 f32 中间态（非 Hi-Fi 源，可接受）。

use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;

use ringbuf::traits::Producer;
use ringbuf::HeapProd;
use serde_json::json;

use crate::protocol::{SampleFmt, TrackInfo};
use symphonia::core::audio::{AudioBufferRef, Signal}; // chan()/frames() 来自 Signal trait
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, Track};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;
use symphonia::default;

/// 探测文件，返回曲目信息（不保持 reader——解码线程会重新打开）。
pub fn probe(path: &str) -> Result<TrackInfo, String> {
    let mut reader = open_reader(path)?;
    let track = find_track(&mut reader)?;
    let cp = &track.codec_params;
    let rate = cp.sample_rate.ok_or("无法确定采样率")?;
    let channels = cp.channels.as_ref().map(|c| c.count()).unwrap_or(2) as u16;
    let bits = cp.bits_per_sample.unwrap_or(32) as u16;
    let duration = match (cp.n_frames, cp.sample_rate) {
        (Some(n), Some(r)) => n as f64 / r as f64,
        _ => 0.0,
    };
    // DSD 检测（M4 实装；dsf/dff 扩展名先行标记）
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let dsd_rate = if ext == "dsf" || ext == "dff" { Some(2_822_400) } else { None };
    Ok(TrackInfo {
        codec: codec_name(cp.codec),
        samplerate: rate,
        channels,
        bits,
        duration,
        dsd_rate,
        metadata: json!({}),
    })
}

fn codec_name(c: symphonia::core::codecs::CodecType) -> String {
    use symphonia::core::codecs;
    // CodecType 是 6-bit 打包编码，Debug 无可读信息——直接匹配已知常量
    let name = if c == codecs::CODEC_TYPE_FLAC { "flac" }
        else if c == codecs::CODEC_TYPE_MP3 { "mp3" }
        else if c == codecs::CODEC_TYPE_VORBIS { "vorbis" }
        else if c == codecs::CODEC_TYPE_OPUS { "opus" }
        else if c == codecs::CODEC_TYPE_ALAC { "alac" }
        else if c == codecs::CODEC_TYPE_AAC { "aac" }
        else if c == codecs::CODEC_TYPE_PCM_F32LE || c == codecs::CODEC_TYPE_PCM_F32BE
            || c == codecs::CODEC_TYPE_PCM_F64LE || c == codecs::CODEC_TYPE_PCM_F64BE
            || c == codecs::CODEC_TYPE_PCM_S16LE || c == codecs::CODEC_TYPE_PCM_S16BE
            || c == codecs::CODEC_TYPE_PCM_S24LE || c == codecs::CODEC_TYPE_PCM_S24BE
            || c == codecs::CODEC_TYPE_PCM_S32LE || c == codecs::CODEC_TYPE_PCM_S32BE { "lpcm" }
        else { "" };
    name.to_string()
}

fn open_reader(path: &str) -> Result<Box<dyn FormatReader>, String> {
    let file = File::open(path).map_err(|e| format!("打开文件失败: {e}"))?;
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(ext);
    }
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let probed = default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("无法识别文件格式: {e}"))?;
    Ok(probed.format)
}

fn find_track(reader: &mut Box<dyn FormatReader>) -> Result<&Track, String> {
    reader
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "文件中没有音频轨道".to_string())
}

/// 解码线程的一次会话参数
pub struct DecodeSession {
    pub path: String,
    pub start: f64,
    pub end: Option<f64>,
    /// 设备协商结果：解码输出目标
    pub out_fmt: SampleFmt,
    #[allow(dead_code)]
    pub out_rate: u32,
    pub out_channels: u16,
}

pub enum DecodeMsg {
    /// 就绪（打开成功，返回实际源参数：源率/源声道）
    Ready { src_rate: u32, src_channels: u16 },
    /// 出错（致命）
    Error(String),
}

/// 解码线程主函数：producer → 环形缓冲（字节）。
/// 正常 EOF 返回 Ok(true)，被 stop 返回 Ok(false)。
pub fn decode_thread(
    session: DecodeSession,
    mut prod: HeapProd<u8>,
    stop: Arc<AtomicBool>,
    msg_tx: Sender<DecodeMsg>,
) -> Result<bool, String> {
    let mut reader = open_reader(&session.path)?;
    let track = find_track(&mut reader)?.clone();
    let cp = track.codec_params.clone();
    let src_rate = cp.sample_rate.ok_or("无法确定采样率")?;
    let src_channels = cp.channels.as_ref().map(|c| c.count()).unwrap_or(2) as u16;
    let _ = msg_tx.send(DecodeMsg::Ready { src_rate, src_channels });

    let mut decoder = default::get_codecs()
        .make(&cp, &DecoderOptions::default())
        .map_err(|e| format!("初始化解码器失败: {e}"))?;

    // start 边界：seek 到 start 秒
    if session.start > 0.0 {
        let sec = session.start.floor() as u64;
        let frac = session.start - sec as f64;
        let time = Time { seconds: sec, frac };
        reader
            .seek(SeekMode::Accurate, SeekTo::Time { time, track_id: Some(track.id) })
            .map_err(|e| format!("定位失败: {e}"))?;
        decoder.reset();
    }

    // 端到端时间：用累计源帧数（open 时已 seek 到 start）
    let mut frames_played: u64 = 0;
    let blockalign = session.out_channels as usize * session.out_fmt.bytes_per_sample();
    let mut byte_buf: Vec<u8> = Vec::with_capacity(8192 * blockalign);

    loop {
        if stop.load(Ordering::Relaxed) {
            return Ok(false);
        }
        let packet = match reader.next_packet() {
            Ok(p) => p,
            Err(symphonia::core::errors::Error::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(symphonia::core::errors::Error::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(e) => {
                let _ = msg_tx.send(DecodeMsg::Error(format!("解码错误: {e}")));
                return Err(format!("解码错误: {e}"));
            }
        };

        // end 边界：精确截断
        let mut keep = packet.dur() as usize;
        if let Some(end) = session.end {
            let frames_to_end = ((end - session.start).max(0.0) * src_rate as f64) as i64
                - frames_played as i64;
            if frames_to_end <= 0 {
                break;
            }
            keep = keep.min(frames_to_end as usize);
        }

        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(symphonia::core::errors::Error::DecodeError(_)) => continue, // 跳过坏包
            Err(e) => {
                let _ = msg_tx.send(DecodeMsg::Error(format!("解码错误: {e}")));
                return Err(format!("解码错误: {e}"));
            }
        };
        let abuf: AudioBufferRef = decoded;
        let frames = abuf.frames() as usize;
        if frames == 0 {
            continue;
        }
        let keep = keep.min(frames);

        byte_buf.clear();
        convert(&abuf, keep, session.out_fmt, &mut byte_buf);
        // 推入环形缓冲（满则等待）
        let mut pushed = 0usize;
        while pushed < byte_buf.len() {
            if stop.load(Ordering::Relaxed) {
                return Ok(false);
            }
            let n = prod.push_slice(&byte_buf[pushed..]);
            pushed += n;
            if n == 0 {
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
        }
        frames_played += keep as u64;
    }
    Ok(true)
}

/// AudioBufferRef → 目标格式交错字节。S16/S24/S32/F32 直拷；其余经 f32。
fn convert(abuf: &AudioBufferRef, frames: usize, fmt: SampleFmt, out: &mut Vec<u8>) {
    let channels = abuf.spec().channels.count();
    match (abuf, fmt) {
        (AudioBufferRef::S16(b), SampleFmt::S16) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let v = b.chan(ch)[f];
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        (AudioBufferRef::S24(b), SampleFmt::S24In32) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let v: i32 = b.chan(ch)[f].inner() << 8;
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        (AudioBufferRef::S24(b), SampleFmt::S32) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let v: i32 = b.chan(ch)[f].inner() << 8;
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        (AudioBufferRef::S32(b), SampleFmt::S32) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let v = b.chan(ch)[f];
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        (AudioBufferRef::F32(b), SampleFmt::F32) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let v = b.chan(ch)[f];
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        // 非直配 → f32 中间态再量化
        (buf, fmt) => {
            let mut tmp: Vec<f32> = Vec::with_capacity(frames * channels);
            to_f32(buf, frames, &mut tmp);
            for v in tmp {
                match fmt {
                    SampleFmt::S16 => {
                        let q = (v * 32767.0).clamp(-32768.0, 32767.0).round() as i16;
                        out.extend_from_slice(&q.to_le_bytes());
                    }
                    SampleFmt::S24In32 => {
                        let q = ((v * 8388607.0).clamp(-8388608.0, 8388607.0).round() as i32) << 8;
                        out.extend_from_slice(&q.to_le_bytes());
                    }
                    SampleFmt::S32 => {
                        let q = (v * 2147483647.0).clamp(-2147483648.0, 2147483647.0).round() as i32;
                        out.extend_from_slice(&q.to_le_bytes());
                    }
                    SampleFmt::F32 => out.extend_from_slice(&v.to_le_bytes()),
                }
            }
        }
    }
}

/// 任意 AudioBufferRef → f32（[-1,1]）
fn to_f32(abuf: &AudioBufferRef, frames: usize, out: &mut Vec<f32>) {
    let channels = abuf.spec().channels.count();
    macro_rules! scale_loop {
        ($buf:expr, $expr:expr) => {
            for f in 0..frames {
                for ch in 0..channels {
                    let raw = $buf.chan(ch)[f];
                    out.push($expr(raw));
                }
            }
        };
    }
    match abuf {
        AudioBufferRef::U8(b) => scale_loop!(b, |v: u8| (v as f32 - 128.0) / 128.0),
        AudioBufferRef::S8(b) => scale_loop!(b, |v: i8| v as f32 / 128.0),
        AudioBufferRef::S16(b) => scale_loop!(b, |v: i16| v as f32 / 32768.0),
        AudioBufferRef::S24(b) => scale_loop!(b, |v: symphonia::core::sample::i24| v.inner() as f32 / 8388608.0),
        AudioBufferRef::S32(b) => scale_loop!(b, |v: i32| v as f32 / 2147483648.0),
        AudioBufferRef::F32(b) => scale_loop!(b, |v: f32| v),
        AudioBufferRef::F64(b) => scale_loop!(b, |v: f64| v as f32),
        _ => {
            // 未知格式：静音占位
            for _ in 0..frames * channels {
                out.push(0.0);
            }
        }
    }
}
