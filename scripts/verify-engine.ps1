# MSP Rust 音频引擎验证脚本
# 用法：在项目根目录的 PowerShell 里运行  .\scripts\verify-engine.ps1
# 注意：必须在你自己的终端运行（WorkBuddy 工具会话的沙箱会拦截 exe 执行）

$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')

Write-Host "=== 1/5 检查 Rust 工具链 ===" -ForegroundColor Cyan
rustc --version
if ($LASTEXITCODE -ne 0) {
  Write-Host "rustc 不可用，请先运行: rustup toolchain install stable-x86_64-pc-windows-msvc" -ForegroundColor Red
  exit 1
}

Write-Host "=== 2/5 cargo check（类型检查）===" -ForegroundColor Cyan
Push-Location msp-audio-engine
cargo check --message-format short
if ($LASTEXITCODE -ne 0) {
  Write-Host "cargo check 失败，请把上面的错误发给 AI 修复" -ForegroundColor Red
  Pop-Location; exit 1
}
Write-Host "cargo check 通过" -ForegroundColor Green

Write-Host "=== 3/5 cargo test ===" -ForegroundColor Cyan
cargo test --message-format short
Write-Host "=== 4/5 cargo build --release ===" -ForegroundColor Cyan
cargo build --release --message-format short
if ($LASTEXITCODE -ne 0) {
  Write-Host "cargo build 失败" -ForegroundColor Red
  Pop-Location; exit 1
}
Pop-Location

Write-Host "=== 5/5 引擎自检 ===" -ForegroundColor Cyan
$exe = 'msp-audio-engine\target\release\msp-audio-engine.exe'
if (Test-Path $exe) {
  Write-Host "--- 设备列表 ---"
  & $exe --list-devices
  Write-Host "--- 自检（会播放 3 秒 1kHz 正弦，请调低音量）---"
  & $exe --self-test
} else {
  Write-Host "找不到 $exe" -ForegroundColor Red
}
Write-Host "=== 全部完成 ===" -ForegroundColor Green
