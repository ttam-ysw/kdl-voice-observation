[CmdletBinding()]
param(
    [switch]$Check,
    [string]$RemoteCommand
)

$ErrorActionPreference = 'Stop'

$serverIp = 'YOUR_SERVER_IP'
$serverUser = 'root'
$privateKey = Join-Path $env:USERPROFILE '.ssh\YOUR_SSH_PRIVATE_KEY.pem'
$expectedKeyFingerprint = 'SHA256:sY2t5jJmLFGK0FuHHvYm7MuHlNdoyE3121rIud8nAFc'
$knownHosts = Join-Path $PSScriptRoot 'known_hosts'

if (-not (Get-Command ssh.exe -ErrorAction SilentlyContinue)) {
    throw 'Windows OpenSSH client ssh.exe was not found.'
}
if (-not (Get-Command ssh-keygen.exe -ErrorAction SilentlyContinue)) {
    throw 'Windows OpenSSH tool ssh-keygen.exe was not found.'
}
if (-not (Test-Path -LiteralPath $privateKey -PathType Leaf)) {
    throw "Temporary private key was not found: $privateKey"
}
if (-not (Test-Path -LiteralPath $knownHosts -PathType Leaf)) {
    throw "Pinned server host key file was not found: $knownHosts"
}

$keyCheck = & ssh-keygen.exe -lf $privateKey -E sha256 2>&1
if ($LASTEXITCODE -ne 0 -or ($keyCheck -join "`n") -notmatch [regex]::Escape($expectedKeyFingerprint)) {
    throw 'Private key fingerprint does not match the registered value. Connection refused.'
}

$sshArguments = @(
    '-i', $privateKey,
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'ConnectTimeout=20',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=2',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', "UserKnownHostsFile=$knownHosts",
    "$serverUser@$serverIp"
)

if ($Check) {
    $RemoteCommand = "printf 'CONNECTED\n'; hostname; id -un; uname -sr; systemctl is-active ssh.service; df -h /"
}

if ($RemoteCommand) {
    $sshArguments += $RemoteCommand
}

& ssh.exe @sshArguments
exit $LASTEXITCODE
