$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = [System.Windows.Forms.Form]::new()
$form.Text = 'M023 豆包真实接入演练'
$form.Size = [System.Drawing.Size]::new(530,245)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.ShowInTaskbar = $true
$label = [System.Windows.Forms.Label]::new()
$label.Location = [System.Drawing.Point]::new(20,18)
$label.Size = [System.Drawing.Size]::new(480,55)
$label.Text = '请输入豆包 API Key。仅在本机内存中使用，不写入文件。随后自动用一段合成的虚构体育观察语音完成演练，不调用麦克风。'
$inputBox = [System.Windows.Forms.TextBox]::new()
$inputBox.Location = [System.Drawing.Point]::new(20,80)
$inputBox.Size = [System.Drawing.Size]::new(475,28)
$inputBox.UseSystemPasswordChar = $true
$submit = [System.Windows.Forms.Button]::new()
$submit.Text = '开始本轮演练'
$submit.Location = [System.Drawing.Point]::new(315,130)
$submit.Size = [System.Drawing.Size]::new(180,36)
$submit.DialogResult = [System.Windows.Forms.DialogResult]::OK
$form.Controls.AddRange(@($label,$inputBox,$submit))
$form.AcceptButton = $submit
$form.Add_Shown({
  $form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
  $form.BringToFront()
  $form.Activate()
  $inputBox.Focus()
  Write-Output 'M023_KEY_DIALOG_SHOWN'
})
try {
  Write-Output 'M023_KEY_DIALOG_STARTING'
  if ($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { exit 0 }
  if ([string]::IsNullOrWhiteSpace($inputBox.Text)) { throw 'M023_KEY_REQUIRED' }
  $env:KDL_DOUBAO_API_KEY = $inputBox.Text
  $inputBox.Clear()
  $env:KDL_ASR_CLIENT_TOKEN = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  $env:KDL_ASR_ENABLE = '1'
  $env:KDL_ASR_PROVIDER = 'doubao'
  $env:KDL_ASR_MODEL = 'doubao-recording-file-recognition-2.0'
  $env:KDL_ASR_AUDIO_MODE = 'wav'
  $env:KDL_ASR_HOTWORDS_ENABLE = '1'
  $env:KDL_DOUBAO_BOOSTING_TABLE_ID = 'd1d5d621-84ca-4eaa-a1ad-b3a632f88eb3'
  $env:KDL_ASR_FFMPEG = 'C:/Program Files (x86)/Lenovo/LegionZone/2.0.28.8182/SEGamingAI/services/editor/ffmpeg.exe'
  $env:KDL_ASR_FFPROBE = 'C:/Users/30878/Documents/Codex/2026-08-22/skill-https-github-com-vincentwei1021-video/work/paper-plane-messenger/node_modules/@remotion/compositor-win32-x64-msvc/ffprobe.exe'
  $certInfo = (& (Join-Path $PSScriptRoot 'prepare-m023-certificate.ps1')) | ConvertFrom-Json
  $env:KDL_M023_CERT_CONFIG = $certInfo.configPath
  $tlsDirectory = Split-Path $certInfo.configPath -Parent
  $env:KDL_DEPLOYMENT_CERT_FILE = Join-Path $tlsDirectory 'server.crt'
  $env:KDL_DEPLOYMENT_KEY_FILE = Join-Path $tlsDirectory 'server.key'
  $env:KDL_DEPLOYMENT_CA_FILE = Join-Path $tlsDirectory 'root.crt'
  $releaseRoot = Join-Path (Get-Location) 'release-m023'
  $latestRelease = Get-ChildItem -LiteralPath $releaseRoot -Directory | Sort-Object Name | Select-Object -Last 1
  if (-not $latestRelease) { throw 'M023_RELEASE_REQUIRED' }
  $env:KDL_DEPLOYMENT_BUILD_DIR = Join-Path $latestRelease.FullName 'public'
  $privateDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ('kdl-m023-live-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $privateDirectory | Out-Null
  $acl = Get-Acl -LiteralPath $privateDirectory
  $acl.SetAccessRuleProtection($true,$false)
  foreach ($identity in @([System.Security.Principal.WindowsIdentity]::GetCurrent().User,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  }
  Set-Acl -LiteralPath $privateDirectory -AclObject $acl
  $env:KDL_M023_PRIVATE_DIR = $privateDirectory
  $speechPath = Join-Path $privateDirectory 'fictional-speech.wav'
  $speaker = New-Object -ComObject SAPI.SpVoice
  $chineseVoice = $speaker.GetVoices() | Where-Object { $_.GetDescription() -match 'Huihui|Chinese' } | Select-Object -First 1
  if (-not $chineseVoice) { throw 'M023_CHINESE_VOICE_REQUIRED' }
  $speaker.Voice = $chineseVoice
  $stream = New-Object -ComObject SAPI.SpFileStream
  $stream.Format.Type = 22
  $stream.Open($speechPath,3)
  $speaker.AudioOutputStream = $stream
  [void]$speaker.Speak('这是虚构的体育观察测试。红一号完成一次足球传球，蓝二号完成一次篮球运球。')
  $stream.Close()
  $env:KDL_M023_SYNTHETIC_WAV = $speechPath
  & node (Join-Path $PSScriptRoot 'verify-m023-live.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'M023_LIVE_INCOMPLETE' }
} catch { Write-Output 'M023_LIVE_INCOMPLETE_OR_CANCELLED' }
finally {
  Remove-Item Env:KDL_DOUBAO_API_KEY,Env:KDL_ASR_CLIENT_TOKEN -ErrorAction SilentlyContinue
  $inputBox.Clear()
  $form.Dispose()
}
