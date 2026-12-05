[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$command=@'
systemd-run --quiet --wait --unit=kdl-interview-batch1-restore /usr/bin/python3 /root/kdl-interview-batch1-c6e0a95f/publish-interview-batch1-20261108.py rollback --receipt /root/kdl-preview-updates/observation-ui-20261108T113224213304Z/transition.json
result=$?
journalctl --no-pager -o cat -n 5 -u kdl-interview-batch1-restore
exit "$result"
'@
& (Join-Path $PSScriptRoot '../connect.ps1') -RemoteCommand $command
exit $LASTEXITCODE
