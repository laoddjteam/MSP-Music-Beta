//! MSP Music 音频引擎。
//!
//! 无参数：以 IPC 服务运行（stdin JSON-lines 命令，stdout JSON-lines 事件）。
//! `--list-devices`：打印输出设备 JSON 数组后退出。
//! `--info <file>`：探测文件格式，打印 JSON 后退出。
//! `--self-test`：在默认设备独占播放 3 秒 1kHz 正弦（位完美路径验证）。

mod decode;
mod dsp;
mod ipc;
mod output;
mod player;
mod protocol;

use std::process::exit;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--list-devices") => {
            if let Err(e) = cmd_list_devices() {
                eprintln!("list-devices failed: {e}");
                exit(2);
            }
        }
        Some("--info") => match args.get(1) {
            Some(path) => {
                if let Err(e) = cmd_info(path) {
                    eprintln!("info failed: {e}");
                    exit(2);
                }
            }
            None => {
                eprintln!("usage: msp-audio-engine --info <file>");
                exit(1);
            }
        },
        Some("--self-test") => {
            if let Err(e) = cmd_self_test() {
                eprintln!("self-test failed: {e}");
                exit(2);
            }
        }
        Some(flag) if flag.starts_with('-') => {
            eprintln!("unknown flag {flag}; usage: msp-audio-engine [--list-devices|--info <file>|--self-test]");
            exit(1);
        }
        _ => {
            // IPC 服务模式
            if let Err(e) = ipc::serve() {
                eprintln!("engine exit: {e}");
                exit(1);
            }
        }
    }
}

fn cmd_list_devices() -> Result<(), String> {
    let list = output::list_devices().map_err(|e| e.to_string())?;
    println!("{}", serde_json::to_string(&list).map_err(|e| e.to_string())?);
    Ok(())
}

fn cmd_info(path: &str) -> Result<(), String> {
    let info = decode::probe(path).map_err(|e| e.to_string())?;
    println!("{}", serde_json::to_string_pretty(&info).map_err(|e| e.to_string())?);
    Ok(())
}

fn cmd_self_test() -> Result<(), String> {
    output::self_test().map_err(|e| e.to_string())
}
