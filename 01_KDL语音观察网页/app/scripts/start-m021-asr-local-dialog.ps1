param(
    [int]$ReplaceServerPid = 0,
    [int]$ReplaceLauncherPid = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class M021LocalKeyWindow {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle, int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
}
'@
$m021AppDirectory = Split-Path -Parent $PSScriptRoot
$m021RuntimeDirectory = Join-Path $m021AppDirectory 'evidence/m021-asr-monitor/runtime'
New-Item -ItemType Directory -Path $m021RuntimeDirectory -Force | Out-Null
$m021StatusPath = Join-Path $m021RuntimeDirectory 'asr-launch-status.json'
$m021LogPath = Join-Path $m021RuntimeDirectory 'asr.stdout.log'
function Set-M021LaunchStatus([string]$Value) {
    [ordered]@{status=$Value;pid=$PID;updatedAt=[DateTimeOffset]::UtcNow.ToString('o')} |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $m021StatusPath -Encoding utf8
}
try {
    Set-M021LaunchStatus 'AWAITING_LOCAL_KEY'
    $m021Form = New-Object System.Windows.Forms.Form
    $m021Form.Text = 'KDL 语音转写 · 本机启动'
    $m021Form.ClientSize = New-Object System.Drawing.Size(520,230)
    $m021Form.StartPosition = 'CenterScreen'
    $m021Form.FormBorderStyle = 'FixedDialog'
    $m021Form.MaximizeBox = $false
    $m021Form.MinimizeBox = $false
    $m021Form.TopMost = $true
    $m021Label = New-Object System.Windows.Forms.Label
    $m021Label.SetBounds(22,20,478,60)
    $m021Label.Text = "请输入豆包 API Key，仅用于本机转写服务。`r`n密钥不会写入文件或发送到聊天。默认使用已发布的KDL热词表。"
    $m021Form.Controls.Add($m021Label)
    $m021Input = New-Object System.Windows.Forms.TextBox
    $m021Input.SetBounds(22,88,474,28)
    $m021Input.UseSystemPasswordChar = $true
    $m021Input.MaxLength = 256
    $m021Form.Controls.Add($m021Input)
    $m021Error = New-Object System.Windows.Forms.Label
    $m021Error.SetBounds(22,124,474,24)
    $m021Form.Controls.Add($m021Error)
    $m021Start = New-Object System.Windows.Forms.Button
    $m021Start.SetBounds(274,174,106,34)
    $m021Start.Text = '启动转写'
    $m021Start.Add_Click({
        if ($m021Input.Text.Length -lt 20) { $m021Error.Text = '请填写完整的 API Key。'; return }
        $m021Form.DialogResult = [System.Windows.Forms.DialogResult]::OK
        $m021Form.Close()
    })
    $m021Cancel = New-Object System.Windows.Forms.Button
    $m021Cancel.SetBounds(390,174,106,34)
    $m021Cancel.Text = '取消'
    $m021Cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $m021Form.Controls.AddRange(@($m021Start,$m021Cancel))
    $m021Form.AcceptButton = $m021Start
    $m021Form.CancelButton = $m021Cancel
    # The PowerShell console is hidden. Explicitly show only this interactive
    # credential form instead of inheriting its hidden startup window state.
    $m021Form.Add_Shown({
        [M021LocalKeyWindow]::ShowWindow($m021Form.Handle,5) | Out-Null
        [M021LocalKeyWindow]::SetForegroundWindow($m021Form.Handle) | Out-Null
        $m021Input.Focus() | Out-Null
    })
    if ($m021Form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
        $m021Form.Dispose(); Set-M021LaunchStatus 'CANCELLED'; exit
    }
    $env:KDL_DOUBAO_API_KEY = $m021Input.Text.Trim()
    $m021Input.Clear(); $m021Form.Dispose()
    if ($ReplaceServerPid -or $ReplaceLauncherPid) {
        # Replace only the explicitly identified launcher/server pair after the
        # user has supplied the key. Cancelling the form keeps the old service.
        $m021OldServer = Get-CimInstance Win32_Process -Filter "ProcessId=$ReplaceServerPid"
        $m021OldLauncher = Get-CimInstance Win32_Process -Filter "ProcessId=$ReplaceLauncherPid"
        $m021ExpectedLauncher = Join-Path $PSScriptRoot 'start-m021-asr-local-dialog.ps1'
        if (-not $m021OldServer -or -not $m021OldLauncher -or
            $m021OldServer.Name -ne 'node.exe' -or $m021OldLauncher.Name -ne 'pwsh.exe' -or
            $m021OldServer.ParentProcessId -ne $ReplaceLauncherPid -or
            -not $m021OldServer.CommandLine.Contains('scripts/start-m021-asr.mjs') -or
            -not $m021OldLauncher.CommandLine.Contains($m021ExpectedLauncher)) {
            throw 'REPLACEMENT_PROCESS_MISMATCH'
        }
        Stop-Process -Id $ReplaceLauncherPid -ErrorAction Stop
        if (Get-Process -Id $ReplaceServerPid -ErrorAction SilentlyContinue) {
            Stop-Process -Id $ReplaceServerPid -ErrorAction Stop
        }
        (Get-Process -Id $ReplaceServerPid -ErrorAction SilentlyContinue) | Wait-Process -Timeout 5 -ErrorAction SilentlyContinue
    }
    Set-M021LaunchStatus 'STARTING'
    # The launcher sets decoder paths and uses the explicitly authorized
    # unlimited batch. Only its safe server status output enters this log.
    & (Join-Path $PSScriptRoot 'start-m021-asr.ps1') 2>&1 | Tee-Object -FilePath $m021LogPath | ForEach-Object {
        $m021StartupEvent = $null
        try { $m021StartupEvent = $_.ToString() | ConvertFrom-Json -ErrorAction Stop } catch { }
        if ($m021StartupEvent.status -eq 'M022_ASR_READY') { Set-M021LaunchStatus 'RUNNING' }
    }
    if ($LASTEXITCODE -ne 0) { throw 'ASR_START_FAILED' }
    Set-M021LaunchStatus 'STOPPED'
} catch {
    Set-M021LaunchStatus 'LAUNCH_FAILED'
    [System.Windows.Forms.MessageBox]::Show('转写启动未完成，请返回Codex检查。密钥未写入日志。','KDL 转写启动') | Out-Null
} finally {
    Remove-Item Env:KDL_DOUBAO_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:KDL_ASR_CLIENT_TOKEN -ErrorAction SilentlyContinue
}
