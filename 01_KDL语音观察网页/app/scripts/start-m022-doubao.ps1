$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$env:KDL_ASR_ENABLE = '1'
$env:KDL_ASR_PROVIDER = 'doubao'
$env:KDL_ASR_MODEL = 'doubao-recording-file-recognition-2.0'
$env:KDL_ASR_AUDIO_MODE = 'wav'
$env:KDL_ASR_HOTWORDS_ENABLE = '1'
$env:KDL_ASR_FFMPEG = 'C:/Program Files (x86)/Lenovo/LegionZone/2.0.28.8182/SEGamingAI/services/editor/ffmpeg.exe'
$env:KDL_ASR_FFPROBE = 'C:/Users/30878/Documents/Codex/2026-08-22/skill-https-github-com-vincentwei1021-video/work/paper-plane-messenger/node_modules/@remotion/compositor-win32-x64-msvc/ffprobe.exe'
if (-not $env:KDL_ASR_CLIENT_TOKEN) { $env:KDL_ASR_CLIENT_TOKEN = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') }
if (-not $env:KDL_DOUBAO_API_KEY) {
  $m022SecureKey = Read-Host 'Doubao API Key (hidden, local only)' -AsSecureString
  $m022KeyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($m022SecureKey)
  try { $env:KDL_DOUBAO_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($m022KeyPtr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($m022KeyPtr); $m022SecureKey.Dispose() }
}
if (-not $env:KDL_DOUBAO_BOOSTING_TABLE_ID) {
  $env:KDL_DOUBAO_BOOSTING_TABLE_ID = 'd1d5d621-84ca-4eaa-a1ad-b3a632f88eb3'
}
try { node scripts/start-m021-asr.mjs }
finally {
  Remove-Item Env:KDL_DOUBAO_API_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:KDL_DOUBAO_BOOSTING_TABLE_ID -ErrorAction SilentlyContinue
  Remove-Item Env:KDL_ASR_CLIENT_TOKEN -ErrorAction SilentlyContinue
}
