//! IPC 协议类型：stdin 上的 JSON 请求、stdout 上的响应/事件行。
//!
//! 请求：`{"id":1,"cmd":"load","args":{...}}`
//! 响应：`{"id":1,"ok":true,"data":{...}}` 或 `{"id":1,"ok":false,"error":"..."}`
//! 事件：`{"ev":"progress","time":12.5,"duration":180.0,"paused":false}`
//! 日志：`{"log":"..."}`

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Deserialize)]
pub struct Request {
    pub id: u64,
    pub cmd: String,
    #[serde(default)]
    pub args: Value,
}

#[allow(dead_code)]
#[derive(Debug, Serialize)]
pub struct Response {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[allow(dead_code)]
impl Response {
    pub fn ok(id: u64, data: Value) -> Self {
        Self { id, ok: true, data: Some(data), error: None }
    }
    pub fn err(id: u64, msg: impl Into<String>) -> Self {
        Self { id, ok: false, data: None, error: Some(msg.into()) }
    }
}

/// 引擎侧样本格式（设备/解码共用）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SampleFmt {
    /// 16-bit 整型
    S16,
    /// 24-bit 整型，存于 32-bit 容器高位（WASAPI 24-in-32）
    S24In32,
    /// 32-bit 整型
    S32,
    /// 32-bit 浮点
    F32,
}

impl SampleFmt {
    /// 每样本字节数（不含交错）
    pub fn bytes_per_sample(self) -> usize {
        match self {
            SampleFmt::S16 => 2,
            SampleFmt::S24In32 | SampleFmt::S32 | SampleFmt::F32 => 4,
        }
    }
    /// mpv 风格名称（renderer params 事件使用）
    pub fn mpv_name(self) -> &'static str {
        match self {
            SampleFmt::S16 => "s16",
            SampleFmt::S24In32 => "s32p-24", // 24 有效位存于 32 容器，对外显示 24bit
            SampleFmt::S32 => "s32",
            SampleFmt::F32 => "float",
        }
    }
}

/// 探测得到的曲目信息
#[derive(Debug, Clone, Serialize)]
pub struct TrackInfo {
    pub codec: String,
    pub samplerate: u32,
    pub channels: u16,
    /// 有效位深（PCM）；DSD 时为 1
    pub bits: u16,
    pub duration: f64,
    /// DSD 流采样率（如 2822400）；PCM 为 None
    pub dsd_rate: Option<u64>,
    /// CUE 起点之后的有效时长等由上层用 start/end 控制，这里存文件总时长
    pub metadata: Value,
}

/// 输出线程回报的设备实际格式
#[derive(Debug, Clone, Serialize)]
pub struct OutParams {
    pub samplerate: u32,
    pub channels: u16,
    pub format: SampleFmt,
    pub exclusive: bool,
    /// 独占时设备接受的通道掩码（调试用）
    pub channel_mask: Option<u32>,
}

/// 输出线程的打开请求（!Send 的 COM 对象都在输出线程内创建）
#[derive(Debug, Clone)]
pub struct OpenRequest {
    /// 'auto' 或 endpoint id（Device::get_id() 返回的字符串）
    pub device_id: String,
    /// 想要的采样率（DSD-DoP 时为打包后的 PCM 率，如 DSD64→176400）
    pub samplerate: u32,
    pub channels: u16,
    /// 期望的样本格式（按源位深映射）；协商失败时按候选序列降级
    pub want: SampleFmt,
    pub exclusive: bool,
    /// 独占周期（100ns 单位），None = 默认 20ms
    pub period_hns: Option<i64>,
}

/// 环形缓冲容量（帧），由输出协商结果决定后创建
pub fn ring_capacity_frames(profile: &str, low_power: bool, rate: u32) -> usize {
    let secs = match profile {
        "low" => 2.0,
        "stable" => 30.0,
        _ => 10.0,
    };
    let mut frames = (rate as f64 * secs) as usize;
    if low_power {
        frames /= 2;
    }
    frames.clamp(4096, 1 << 22)
}
