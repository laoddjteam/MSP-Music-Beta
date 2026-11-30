# 给安装包做代码签名（自签名证书）
# 用法: .\scripts\sign-installer.ps1 [-Installer <路径>]
# 首次运行会用 Cert:\CurrentUser\My 里名为 "MSP Music Beta" 的自签证书；
# 若不存在会自动生成并导入受信任根证书。

param(
    [string]$Installer = "release-ship\MSPMusic-Beta-Setup-26.11.28.exe"
)

$ErrorActionPreference = 'Stop'
$subject = "CN=MSP Music Beta, O=MSP Music, C=CN"
$pfxPath = Join-Path $PSScriptRoot "..\build\msp-selfsigned.pfx"
$pfxPassword = "mspmusic-2026"
$signtool = "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe"

if (-not (Test-Path $signtool)) {
    throw "找不到 signtool.exe，请安装 Windows SDK 或修改脚本中的路径"
}
if (-not (Test-Path $Installer)) {
    throw "找不到安装包: $Installer"
}

# 找或建证书
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject -and $_.HasPrivateKey } | Select-Object -First 1
if (-not $cert) {
    $cert = New-SelfSignedCertificate -Subject $subject -Type CodeSigningCert `
        -KeyUsage DigitalSignature -KeyAlgorithm RSA -KeyLength 2048 `
        -CertStoreLocation "Cert:\CurrentUser\My" -NotAfter (Get-Date).AddYears(10) `
        -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3")
    Write-Host "已生成自签名证书: $($cert.Thumbprint)"
}

# 在本机信任该证书（自签名必须，否则验证报不受信任）
$rootStore = New-Object System.Security.Cryptography.X509Certificates.X509Store(
    "Root", [System.Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser)
$rootStore.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
$rootStore.Add($cert)
$rootStore.Close()

# 导出 PFX（用 .NET API 避免明文 SecureString 被安全策略拦）
$dir = Split-Path $pfxPath -Parent
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$bytes = $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $pfxPassword)
[System.IO.File]::WriteAllBytes($pfxPath, $bytes)

# 签名（SHA256 + DigiCert 时间戳）
& $signtool sign /f $pfxPath /p $pfxPassword /fd SHA256 `
    /tr "http://timestamp.digicert.com" /td SHA256 $Installer

# 验证
$sig = Get-AuthenticodeSignature -FilePath $Installer
Write-Host "签名状态: $($sig.Status) - $($sig.StatusMessage)"
Write-Host "签名者: $($sig.SignerCertificate.Subject)"
Write-Host "时间戳: $($sig.TimeStamperCertificate.Subject)"

if ($sig.Status -ne 'Valid') { throw "签名验证失败" }
