$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$env:KDL_ASR_ENABLE = '1'
$env:KDL_ASR_AUDIO_MODE = 'wav'
$env:KDL_ASR_FFMPEG = 'C:/Program Files (x86)/Lenovo/LegionZone/2.0.28.8182/SEGamingAI/services/editor/ffmpeg.exe'
$env:KDL_ASR_FFPROBE = 'C:/Users/30878/Documents/Codex/2026-08-22/skill-https-github-com-vincentwei1021-video/work/paper-plane-messenger/node_modules/@remotion/compositor-win32-x64-msvc/ffprobe.exe'
if (-not $env:KDL_ASR_CLIENT_TOKEN) { $env:KDL_ASR_CLIENT_TOKEN = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') }
if (-not $env:KDL_ASR_API_KEY) {
 $m020SecureKey = Read-Host 'Aliyun API Key (hidden, local only)' -AsSecureString
 $m020KeyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($m020SecureKey)
 try { $env:KDL_ASR_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($m020KeyPtr) }
 finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($m020KeyPtr); $m020SecureKey.Dispose() }
}
try { node scripts/start-m020-asr.mjs }
finally { Remove-Item Env:KDL_ASR_API_KEY -ErrorAction SilentlyContinue; Remove-Item Env:KDL_ASR_CLIENT_TOKEN -ErrorAction SilentlyContinue }
