$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$start=[Diagnostics.ProcessStartInfo]::new('ssh.exe')
$start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
foreach($arg in @('-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','ConnectTimeout=15','-o','StrictHostKeyChecking=yes','-o',('UserKnownHostsFile='+(Join-Path $PSScriptRoot 'known_hosts')),'root@YOUR_SHANGHAI_SERVER_IP','cat /etc/kdl-observe/team-entries.json')){$start.ArgumentList.Add($arg)}
$child=[Diagnostics.Process]::Start($start);$privateOutput=$child.StandardOutput.ReadToEnd();$child.WaitForExit()
if($child.ExitCode -ne 0){throw 'TEAM_ENTRY_UNAVAILABLE'}
$entries=$privateOutput|ConvertFrom-Json -AsHashtable;$privateOutput=$null
$start.ArgumentList.RemoveAt($start.ArgumentList.Count-1)
$start.ArgumentList.Add('python3 /opt/kdl-observe/bin/status.py')
$child=[Diagnostics.Process]::Start($start);$statusOutput=$child.StandardOutput.ReadToEnd();$child.WaitForExit()
if($child.ExitCode -ne 0){throw 'TEAM_STATUS_UNAVAILABLE'}
$status=$statusOutput|ConvertFrom-Json;$statusOutput=$null
$expiry=[DateTimeOffset]::Parse($status.expiresAt).ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy年M月d日HH:mm')
$quota=if($status.unlimited){'不限调用次数'}else{"剩余 $($status.maxCalls-$status.usedCalls) 次"}
$form=[Windows.Forms.Form]::new();$form.Text='M025 KDL团队：独立成员入口';$form.Size=[Drawing.Size]::new(820,410);$form.StartPosition='CenterScreen';$form.TopMost=$true
$label=[Windows.Forms.Label]::new();$label.Location=[Drawing.Point]::new(20,15);$label.Size=[Drawing.Size]::new(765,105)
$label.Text="每位观察员分配一个独立入口，不要多人共用同一链接。供KDL团队观察本团队课堂；录音与账本保存在各自浏览器，豆包负责转写。`r`n当前$quota，有效至$expiry（北京时间）。`r`n链接含私密凭据，请勿公开。"
$select=[Windows.Forms.ComboBox]::new();$select.Location=[Drawing.Point]::new(20,125);$select.Size=[Drawing.Size]::new(280,30);$select.DropDownStyle='DropDownList'
foreach($key in ($entries.Keys|Where-Object {$_ -notmatch '^TEST'}|Sort-Object)){[void]$select.Items.Add($key)}
$box=[Windows.Forms.TextBox]::new();$box.Location=[Drawing.Point]::new(20,170);$box.Size=[Drawing.Size]::new(765,65);$box.Multiline=$true;$box.ReadOnly=$true
$select.Add_SelectedIndexChanged({$box.Text=$entries[[string]$select.SelectedItem]})
$copy=[Windows.Forms.Button]::new();$copy.Location=[Drawing.Point]::new(20,255);$copy.Size=[Drawing.Size]::new(180,40);$copy.Text='复制该成员入口'
$copy.Add_Click({[Windows.Forms.Clipboard]::SetText($box.Text)})
$open=[Windows.Forms.Button]::new();$open.Location=[Drawing.Point]::new(220,255);$open.Size=[Drawing.Size]::new(180,40);$open.Text='本机打开该入口'
$open.Add_Click({$uri=[uri]$box.Text;if($uri.Scheme -eq 'https' -and $uri.Host -eq 'kdl-observe.cn'){Start-Process $box.Text}})
$form.Controls.AddRange(@($label,$select,$box,$copy,$open));$select.SelectedIndex=0
$form.Add_Shown({$form.Activate()});[void]$form.ShowDialog();$box.Clear();$entries=$null;$form.Dispose()
