# Restore the previous observation UI on the preview server. The server checks
# the current release and active recordings, then keeps all current classroom data.
[CmdletBinding()]
param([switch]$RecordingStartup, [switch]$SpeakerConfirmation, [switch]$InterviewCaptions)
$ErrorActionPreference = 'Stop'
if ((@($RecordingStartup,$SpeakerConfirmation,$InterviewCaptions) | Where-Object { $_ }).Count -gt 1) { throw '请选择一份发布回执。' }
$receiptName = if ($InterviewCaptions) { 'interview-captions-deployed.json' } elseif ($SpeakerConfirmation) { 'speaker-confirmation-deployed.json' } elseif ($RecordingStartup) { 'recording-startup-deployed.json' } else { 'observation-ui-deployed.json' }
$previous = if ($InterviewCaptions) { 'f5905c21bda5faf72676e39e5cae425716d53936c5b2c338942c4313290a4d21' } elseif ($SpeakerConfirmation) { '2f6b4703dd6f8e57bd1ae7468a3df8e45dc705c9d270ffa2d452fed36984e73e' } elseif ($RecordingStartup) { '603e0af378298193d00bdfb7b216c0a61bce67cfa740e8b191f01ed3befdd753' } else { '7402f796f2a8eb4654dc29f4557c5891680ef7f89e72e1e625ac99d843e44f15' }
$deployment = Get-Content -LiteralPath (Join-Path $PSScriptRoot $receiptName) -Encoding utf8 -Raw | ConvertFrom-Json
if ($deployment.origin -ne 'https://preview.kdl-observe.cn' -or
    $deployment.previousManifest -ne $previous -or
    $deployment.manifest -notmatch '^[a-f0-9]{64}$' -or
    $deployment.receipt -notmatch '^/root/kdl-preview-updates/observation-ui-[0-9]{8}T[0-9]{12}Z/transition[.]json$') {
    throw '发布回执与本次观察页更新不匹配。'
}
$short = $deployment.manifest.Substring(0,8)
$unit = 'kdl-observe-restore-' + [Guid]::NewGuid().ToString('N').Substring(0,12)
$command = "systemd-run --quiet --wait --unit=$unit /usr/bin/python3 /root/kdl-observation-ui-$short/publish-observation-ui.py rollback --receipt $($deployment.receipt)"
$command += '; result=$?; journalctl --no-pager -o cat -n 6 -u ' + $unit + '; exit "$result"'
& (Join-Path $PSScriptRoot '../connect.ps1') -RemoteCommand $command
exit $LASTEXITCODE
