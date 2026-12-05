#Requires -RunAsAdministrator
param([Parameter(Mandatory = $true)][string]$CertificateDirectory, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$rehearsalRoot = [IO.Path]::GetFullPath($CertificateDirectory)
$rehearsalTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
if (-not $rehearsalRoot.StartsWith($rehearsalTemp, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($rehearsalRoot) -notmatch '^kdl-iphone-lan-([a-f0-9]{32})$') { throw 'Only the generated private test directory is allowed.' }
$rehearsalSuffix = $Matches[1].Substring(0, 8)
$rehearsalRule = 'KDL-Phone-Rehearsal-' + $rehearsalSuffix
$rehearsalExe = Join-Path $rehearsalRoot 'kdl-phone-test-node.exe'
if ((Get-Item -LiteralPath $rehearsalRoot).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'A linked directory is not allowed.' }
if ($Remove) {
  $rehearsalExisting = Get-NetFirewallRule -Name $rehearsalRule -ErrorAction SilentlyContinue
  if ($rehearsalExisting) {
    if (($rehearsalExisting | Get-NetFirewallApplicationFilter).Program -ne $rehearsalExe) { throw 'The rule belongs to another program.' }
    $rehearsalExisting | Remove-NetFirewallRule
  }
} else {
  $rehearsalConfig = Get-Content -LiteralPath (Join-Path $rehearsalRoot 'server-config.json') -Raw | ConvertFrom-Json
  if ($rehearsalConfig.schemaVersion -ne 1 -or $rehearsalConfig.rootSigningKeyRetained -ne $false) { throw 'Generated certificate configuration required.' }
  $rehearsalIp = [Net.IPAddress]::Parse($rehearsalConfig.address)
  $rehearsalBytes = $rehearsalIp.GetAddressBytes()
  if ($rehearsalBytes.Length -ne 4 -or $rehearsalBytes[0] -ne 192 -or $rehearsalBytes[1] -ne 168) { throw 'This test requires the selected 192.168 LAN.' }
  $rehearsalSubnet = ($rehearsalBytes[0..2] -join '.') + '.0/24'
  $rehearsalOriginal = (Get-Command node.exe).Source
  if ((Get-FileHash -LiteralPath $rehearsalOriginal).Hash -ne (Get-FileHash -LiteralPath $rehearsalExe).Hash) { throw 'The test executable must match the installed Node executable.' }
  if (Get-NetFirewallRule -Name $rehearsalRule -ErrorAction SilentlyContinue) { throw 'Rule already exists; inspect it instead of replacing it.' }
  New-NetFirewallRule -Name $rehearsalRule -DisplayName 'KDL phone HTTPS test - private subnet only' -Description 'Temporary KDL fictional-data phone test; no paid provider. Remove this one rule after testing.' -Direction Inbound -Action Allow -Profile Any -Program $rehearsalExe -Protocol TCP -LocalAddress $rehearsalIp.IPAddressToString -LocalPort 4297,4298 -RemoteAddress $rehearsalSubnet -EdgeTraversalPolicy Block | Out-Null
}
[ordered]@{ rule = $rehearsalRule; removed = [bool]$Remove; at = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $rehearsalRoot 'firewall-receipt.json') -Encoding utf8
