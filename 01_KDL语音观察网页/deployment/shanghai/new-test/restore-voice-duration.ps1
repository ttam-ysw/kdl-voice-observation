[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$command=@'
systemd-run --quiet --wait --unit=kdl-voice-duration-restore /usr/bin/python3 /root/kdl-voice-duration-83e243ad/publish-voice-duration-20261108.py rollback --receipt /root/kdl-preview-updates/observation-ui-20261109T041530296987Z/transition.json
result=$?
journalctl --no-pager -o cat -n 5 -u kdl-voice-duration-restore
exit "$result"
'@
& (Join-Path $PSScriptRoot '../connect.ps1') -RemoteCommand $command
exit $LASTEXITCODE
