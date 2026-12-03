//! IPC 服务循环：stdin JSON-lines 请求 → player → stdout JSON-lines 响应/事件。

use std::error::Error;
use std::io::{BufRead, Write};
use std::sync::mpsc::{self, Receiver};
use std::thread;

use serde_json::{json, Value};

use crate::player::Player;
use crate::protocol::Request;

/// 事件输出线程：所有 stdout 行都经此单线程写出，避免交错
fn writer_loop(rx: Receiver<Value>) {
    let stdout = std::io::stdout();
    let mut lock = stdout.lock();
    for value in rx {
        match serde_json::to_string(&value) {
            Ok(line) => {
                let _ = writeln!(lock, "{line}");
                let _ = lock.flush();
            }
            Err(_) => continue,
        }
    }
}

pub fn serve() -> Result<(), Box<dyn Error>> {
    eprintln!("[msp-audio-engine] IPC 服务启动 (pid={})", std::process::id());

    let (ev_tx, ev_rx) = mpsc::channel::<Value>();
    let writer = thread::Builder::new()
        .name("msp-writer".into())
        .spawn(move || writer_loop(ev_rx))
        .expect("启动事件输出线程失败");

    let mut player = Player::new(ev_tx.clone());

    let stdin = std::io::stdin();
    let mut reader = stdin.lock();
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 {
            // stdin EOF：父进程关闭 → 优雅退出
            eprintln!("[msp-audio-engine] stdin EOF，退出");
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Request = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                let _ = ev_tx.send(json!({"log": format!("无效请求 ({e}): {trimmed}")}));
                continue;
            }
        };
        let resp = player.handle(req.id, &req.cmd, &req.args);
        let _ = ev_tx.send(resp);
        if req.cmd == "quit" {
            eprintln!("[msp-audio-engine] 收到 quit，退出");
            break;
        }
    }

    player.shutdown();
    drop(ev_tx);
    let _ = writer.join();
    Ok(())
}
