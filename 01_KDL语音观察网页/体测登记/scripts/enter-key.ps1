$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$form=[Windows.Forms.Form]::new();$form.Text='上海体测与语音观察：重新配置豆包 API Key';$form.Size=[Drawing.Size]::new(620,270);$form.StartPosition='CenterScreen';$form.TopMost=$true
$label=[Windows.Forms.Label]::new();$label.Location=[Drawing.Point]::new(20,15);$label.Size=[Drawing.Size]::new(560,65);$label.Text='请输入豆包转写 API Key。只通过加密 SSH 写入上海服务器；不保存到本机、不显示在聊天或日志。原有成员、无限次数、到期时间和历史调用保留。'
$keyBox=[Windows.Forms.TextBox]::new();$keyBox.Location=[Drawing.Point]::new(20,85);$keyBox.Size=[Drawing.Size]::new(560,30);$keyBox.UseSystemPasswordChar=$true
$status=[Windows.Forms.Label]::new();$status.Location=[Drawing.Point]::new(20,130);$status.Size=[Drawing.Size]::new(560,30)
$button=[Windows.Forms.Button]::new();$button.Text='保存到上海并重新启动转写';$button.Location=[Drawing.Point]::new(270,170);$button.Size=[Drawing.Size]::new(310,38)
$button.Add_Click({
  try{
    if($keyBox.Text -notmatch '^[A-Za-z0-9._~+/-]+=*$' -or $keyBox.Text.Length -lt 20 -or $keyBox.Text.Length -gt 256){$status.Text='Key 格式不正确，请重新输入。';return}
    $button.Enabled=$false;$status.Text='正在通过 SSH 配置，请稍候…';$form.Refresh()
    $payload=@{apiKey=$keyBox.Text}|ConvertTo-Json -Compress;$keyBox.Clear()
    $start=[Diagnostics.ProcessStartInfo]::new('ssh.exe');$start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardInput=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
    foreach($argument in @('-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o',('UserKnownHostsFile='+[IO.Path]::GetFullPath((Join-Path $root '../deployment/shanghai/known_hosts'))),'root@YOUR_SHANGHAI_SERVER_IP','python3 /tmp/kdl-fitness-rotate-key.py')){$start.ArgumentList.Add($argument)}
    $child=[Diagnostics.Process]::Start($start);$child.StandardInput.WriteLine($payload);$child.StandardInput.Close();$payload=$null
    if(-not $child.WaitForExit(45000)){throw 'CONFIGURATION_UNKNOWN'}
    $result=$child.StandardOutput.ReadToEnd().Trim()|ConvertFrom-Json
    if($child.ExitCode -ne 0 -or $result.status -ne 'KEY_CONFIGURED'){throw 'CONFIGURATION_FAILED'}
    [IO.File]::WriteAllText((Join-Path $root '.private/key-status.json'),($result|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
    $status.Text='配置完成，上海转写服务已就绪。可以关闭窗口。';$button.Text='已完成'
  }catch{$status.Text='配置未确认，请检查网络或重新输入。';$button.Enabled=$true}
})
$form.Controls.AddRange(@($label,$keyBox,$status,$button));$form.AcceptButton=$button;$form.Add_Shown({$form.Activate();$keyBox.Focus()})
try{[void]$form.ShowDialog()}finally{$keyBox.Clear();$form.Dispose()}
