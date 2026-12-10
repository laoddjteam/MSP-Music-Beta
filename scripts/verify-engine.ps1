# MSP Rust audio engine - one-click verification
# Usage (PowerShell):  powershell -ExecutionPolicy Bypass -File .\scripts\verify-engine.ps1
# ASCII-only output to avoid PowerShell 5.1 encoding issues.

$ErrorActionPreference = 'Continue'

# rustup may not have added cargo\bin to PATH in this session - add it explicitly
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $cargoBin) {
  $env:PATH = "$cargoBin;$env:PATH"
} else {
  Write-Host "ERROR: cargo bin not found at $cargoBin" -ForegroundColor Red
  exit 1
}

Set-Location (Join-Path $PSScriptRoot '..')

Write-Host "=== 1/5 Rust toolchain ===" -ForegroundColor Cyan
rustc --version
if ($LASTEXITCODE -ne 0) {
  Write-Host "rustc unavailable. Run: rustup toolchain install stable-x86_64-pc-windows-msvc" -ForegroundColor Red
  exit 1
}

Write-Host "=== 2/5 cargo check ===" -ForegroundColor Cyan
Push-Location msp-audio-engine
cargo check --message-format short
if ($LASTEXITCODE -ne 0) {
  Write-Host "cargo check FAILED. Send errors above to AI." -ForegroundColor Red
  Pop-Location; exit 1
}
Write-Host "cargo check OK" -ForegroundColor Green

Write-Host "=== 3/5 cargo test ===" -ForegroundColor Cyan
cargo test --message-format short
Write-Host "=== 4/5 cargo build --release ===" -ForegroundColor Cyan
cargo build --release --message-format short
if ($LASTEXITCODE -ne 0) {
  Write-Host "cargo build FAILED" -ForegroundColor Red
  Pop-Location; exit 1
}
Pop-Location

Write-Host "=== 5/5 engine self-test ===" -ForegroundColor Cyan
$exe = 'msp-audio-engine\target\release\msp-audio-engine.exe'
if (Test-Path $exe) {
  Write-Host "--- list devices ---"
  & $exe --list-devices
  Write-Host "--- self-test (3s 1kHz tone, lower volume first) ---"
  & $exe --self-test
} else {
  Write-Host "ERROR: $exe not found" -ForegroundColor Red
}
Write-Host "=== DONE ===" -ForegroundColor Green
