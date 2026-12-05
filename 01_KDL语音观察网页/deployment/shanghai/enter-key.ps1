$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$appDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../app'))
$form = [System.Windows.Forms.Form]::new()
$form.Text = 'M024 上海站点：豆包密钥与测试额度'
$form.Size = [Drawing.Size]::new(640,330)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$label = [System.Windows.Forms.Label]::new()
$label.Location = [Drawing.Point]::new(20,15)
$label.Size = [Drawing.Size]::new(590,80)
$label.Text = '豆包 API Key 将通过加密 SSH 写入上海服务器的私密配置（仅 root 可读），不写入本机文件、网页或普通日志。启动后自动用一段虚构合成语音验证，其余额度供手机测试。额度7天到期；重启不清零。云服务按账户实际计费。'
$keyBox = [System.Windows.Forms.TextBox]::new()
$keyBox.Location = [Drawing.Point]::new(20,100)
$keyBox.Size = [Drawing.Size]::new(590,28)
$keyBox.UseSystemPasswordChar = $true
$quotaLabel = [System.Windows.Forms.Label]::new()
$quotaLabel.Location = [Drawing.Point]::new(20,150)
$quotaLabel.Size = [Drawing.Size]::new(260,30)
$quotaLabel.Text = '本轮允许的转写总次数（1–200）'
$quota = [System.Windows.Forms.NumericUpDown]::new()
$quota.Location = [Drawing.Point]::new(290,147)
$quota.Minimum = 1; $quota.Maximum = 200; $quota.Value = 20
$submit = [System.Windows.Forms.Button]::new()
$submit.Text = '保存到上海并启动测试'
$submit.Location = [Drawing.Point]::new(345,210)
$submit.Size = [Drawing.Size]::new(265,40)
$submit.DialogResult = [System.Windows.Forms.DialogResult]::OK
$form.Controls.AddRange(@($label,$keyBox,$quotaLabel,$quota,$submit))
$form.AcceptButton = $submit
$form.Add_Shown({ $form.Activate(); $keyBox.Focus() })
try {
  if($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK){exit 0}
  if($keyBox.Text -notmatch '^[A-Za-z0-9._~+/-]+=*$' -or $keyBox.Text.Length -lt 20 -or $keyBox.Text.Length -gt 256){throw 'M024_KEY_FORMAT_INVALID'}
  $payload = @{apiKey=$keyBox.Text;maxCalls=[int]$quota.Value} | ConvertTo-Json -Compress
  $keyBox.Clear()
  $start = [Diagnostics.ProcessStartInfo]::new('ssh.exe')
  $start.UseShellExecute=$false; $start.CreateNoWindow=$true
  $start.RedirectStandardInput=$true; $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
  foreach($argument in @('-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o',('UserKnownHostsFile='+(Join-Path $PSScriptRoot 'known_hosts')),'root@YOUR_SHANGHAI_SERVER_IP','python3 /opt/kdl-observe/bin/activate.py')){$start.ArgumentList.Add($argument)}
  $child=[Diagnostics.Process]::Start($start)
  $child.StandardInput.WriteLine($payload); $child.StandardInput.Close(); $payload=$null
  if(-not $child.WaitForExit(60000)){throw 'M024_REMOTE_START_UNKNOWN'}
  $status=$child.StandardOutput.ReadToEnd().Trim()
  if($child.ExitCode -ne 0 -or $status -ne 'M024_ACTIVATED'){throw 'M024_REMOTE_START_NOT_CONFIRMED'}
  Write-Output 'M024_ACTIVATED'
  $privateDirectory=Join-Path ([IO.Path]::GetTempPath()) ('kdl-m024-live-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $privateDirectory | Out-Null
  $acl=Get-Acl -LiteralPath $privateDirectory; $acl.SetAccessRuleProtection($true,$false)
  foreach($identity in @([Security.Principal.WindowsIdentity]::GetCurrent().User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
  Set-Acl -LiteralPath $privateDirectory -AclObject $acl
  $speechPath=Join-Path $privateDirectory 'fictional-speech.wav'
  $speaker=New-Object -ComObject SAPI.SpVoice
  $speaker.Voice=$speaker.GetVoices() | Where-Object {$_.GetDescription() -match 'Huihui|Chinese'} | Select-Object -First 1
  $stream=New-Object -ComObject SAPI.SpFileStream; $stream.Format.Type=22; $stream.Open($speechPath,3); $speaker.AudioOutputStream=$stream
  [void]$speaker.Speak('这是虚构的体育观察测试。红一号完成一次足球传球，蓝二号完成一次篮球运球。')
  $stream.Close()
  $env:KDL_M024_PRIVATE_DIR=$privateDirectory; $env:KDL_M024_SYNTHETIC_WAV=$speechPath
  Set-Location $appDirectory
  & node (Join-Path $appDirectory 'scripts/verify-m024-live.mjs')
} catch { Write-Output 'M024_LOCAL_LAUNCH_INCOMPLETE' }
finally { $payload=$null; $keyBox.Clear(); $form.Dispose() }
