//! DSP 配置：M1 接收/描述/存储，M2 实装处理链。
//!
//! cfg 与渲染层 `engineDspPayload()`（src/renderer/main.js:571）字段一一对应：
//! eqOn/gains[10]/preamp、pan/width/mono/swap/invL/invR、crossfeedOn/cfStrength/cfRange、
//! compOn/compThresh/compRatio/compAttack/compRelease/compMakeup、limOn/limCeiling、
//! delayL/delayR、srcRate/dither、irPath。
//! 链序（对齐 mpv-engine.js:356）：EQ+前置 → SRC/抖动 → crossfeed → 声道矩阵 → 压缩 → 限幅 → 延迟 → FIR。

use serde_json::Value;

/// 全关判断：任何阶段都不活跃时为 true（位完美直通的必要条件）
pub fn is_bypass(cfg: &Value) -> bool {
    let g = |k: &str| cfg.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let b = |k: &str| cfg.get(k).and_then(Value::as_bool).unwrap_or(false);
    let eq_active = b("eqOn")
        && (cfg.get("gains").and_then(Value::as_array).map(|a| a.iter().any(|v| v.as_f64().unwrap_or(0.0) != 0.0)).unwrap_or(false)
            || g("preamp") != 0.0);
    let src_active = cfg.get("srcRate").and_then(Value::as_str).map(|s| s != "off").unwrap_or(false)
        || cfg.get("dither").and_then(Value::as_str).map(|s| s != "off").unwrap_or(false);
    let matrix_active = b("mono")
        || b("swap")
        || b("invL")
        || b("invR")
        || g("pan") != 0.0
        || g("width").clamp(0.0, 200.0) != 100.0;
    !(eq_active
        || src_active
        || b("crossfeedOn")
        || matrix_active
        || b("compOn")
        || b("limOn")
        || g("delayL") != 0.0
        || g("delayR") != 0.0
        || !cfg.get("irPath").and_then(Value::as_str).unwrap_or("").is_empty())
}

/// 生成人类可读链描述（对齐 mpv 的 af 字段语义，全关 = 空串）
pub fn build_summary(cfg: &Value) -> String {
    if is_bypass(cfg) {
        return String::new();
    }
    let mut parts: Vec<String> = Vec::new();
    let g = |k: &str| cfg.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let b = |k: &str| cfg.get(k).and_then(Value::as_bool).unwrap_or(false);
    let s = |k: &str| cfg.get(k).and_then(Value::as_str).unwrap_or("");

    if b("eqOn") {
        let gains: Vec<String> = {
            let arr = cfg.get("gains").and_then(Value::as_array).cloned().unwrap_or_default();
            (0..10)
                .map(|i| {
                    format!("{:.1}", arr.get(i).and_then(Value::as_f64).unwrap_or(0.0))
                })
                .collect()
        };
        let pre = g("preamp");
        if pre != 0.0 {
            parts.push(format!("EQ[31..16k]×10 前置{pre:+.1}dB [{}]", gains.join(",")));
        } else {
            parts.push(format!("EQ[31..16k]×10 [{}]", gains.join(",")));
        }
    }
    let rate = s("srcRate");
    let dith = s("dither");
    if rate != "off" || dith != "off" {
        parts.push(format!("SRC[{}]/抖动[{}]", rate, dith));
    }
    if b("crossfeedOn") {
        parts.push(format!(
            "crossfeed(强度{}%,范围{}%)",
            g("cfStrength"), g("cfRange")
        ));
    }
    if b("mono") {
        parts.push("单声道".into());
    }
    if b("swap") {
        parts.push("左右交换".into());
    }
    if b("invL") || b("invR") {
        parts.push("相位反转".into());
    }
    if g("pan") != 0.0 {
        parts.push(format!("平衡{:+.0}", g("pan")));
    }
    if g("width").clamp(0.0, 200.0) != 100.0 {
        parts.push(format!("声场宽度{}%", g("width")));
    }
    if b("compOn") {
        parts.push(format!(
            "压缩(阈值{}dB 比{}:{} 起{}ms 释{}ms 补{}dB)",
            g("compThresh"), 1, g("compRatio"), g("compAttack"), g("compRelease"), g("compMakeup")
        ));
    }
    if b("limOn") {
        parts.push(format!("限幅({}dB)", g("limCeiling")));
    }
    if g("delayL") != 0.0 || g("delayR") != 0.0 {
        parts.push(format!("延迟(L{}ms R{}ms)", g("delayL"), g("delayR")));
    }
    let ir = s("irPath");
    if !ir.is_empty() {
        parts.push(format!("FIR卷积[{ir}]"));
    }
    parts.join(" → ")
}
