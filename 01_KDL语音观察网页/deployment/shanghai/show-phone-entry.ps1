$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$start=[Diagnostics.ProcessStartInfo]::new('ssh.exe')
$start.UseShellExecute=$false; $start.CreateNoWindow=$true
$start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
foreach($arg in @('-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','ConnectTimeout=15','-o','StrictHostKeyChecking=yes','-o',('UserKnownHostsFile='+(Join-Path $PSScriptRoot 'known_hosts')),'root@YOUR_SHANGHAI_SERVER_IP','python3 /opt/kdl-observe/bin/status.py --pair')){$start.ArgumentList.Add($arg)}
$child=[Diagnostics.Process]::Start($start)
$privateOutput=$child.StandardOutput.ReadToEnd()
$child.WaitForExit()
if($child.ExitCode -ne 0){throw 'PHONE_ENTRY_UNAVAILABLE'}
$entry=$privateOutput | ConvertFrom-Json
$privateOutput=$null
$uri=[uri]$entry.pairingUrl
if($uri.Scheme -ne 'https' -or $uri.Host -ne 'kdl-observe.cn'){throw 'PHONE_ENTRY_INVALID'}
$form=[Windows.Forms.Form]::new(); $form.Text='M024 上海站点：手机测试入口'
$form.Size=[Drawing.Size]::new(790,390); $form.StartPosition='CenterScreen'; $form.TopMost=$true
$label=[Windows.Forms.Label]::new(); $label.Location=[Drawing.Point]::new(20,20); $label.Size=[Drawing.Size]::new(735,115)
$label.Text="上海站点已部署，默认使用豆包。请把下面完整配对链接复制到安卓 Chrome 或 iPhone Safari。无需同一 Wi-Fi，也无需安装证书。`r`n`r`n本轮只用虚构观察内容；先测录音、转写、回放和刷新，再结束课堂下载两个 ZIP。链接含访问凭据，请勿公开。"
$box=[Windows.Forms.TextBox]::new(); $box.Location=[Drawing.Point]::new(20,145); $box.Size=[Drawing.Size]::new(735,65); $box.Multiline=$true; $box.ReadOnly=$true; $box.Text=$entry.pairingUrl
$copy=[Windows.Forms.Button]::new(); $copy.Location=[Drawing.Point]::new(20,235); $copy.Size=[Drawing.Size]::new(170,40); $copy.Text='复制完整测试链接'
$copy.Add_Click({[Windows.Forms.Clipboard]::SetText($box.Text); $copy.Text='已复制'})
$open=[Windows.Forms.Button]::new(); $open.Location=[Drawing.Point]::new(215,235); $open.Size=[Drawing.Size]::new(170,40); $open.Text='本机打开网站'
$open.Add_Click({Start-Process $box.Text})
$form.Controls.AddRange(@($label,$box,$copy,$open)); $form.Add_Shown({$form.Activate()})
[void]$form.ShowDialog(); $box.Clear(); $entry=$null; $form.Dispose()
