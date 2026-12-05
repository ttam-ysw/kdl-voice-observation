$ErrorActionPreference = 'Stop'
$pluginSource = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$registeredSource = 'C:/Users/30878/plugins/co-creation-mcp'
$oldInstalled = 'C:/Users/30878/.codex/plugins/cache/personal/co-creation-mcp/0.1.2+codex.20261012122136'
$newVersion = '0.1.2+codex.20261018144941'
$files = @('.codex-plugin/plugin.json', 'README.md', 'skills/co-creation-workflow/SKILL.md',
  'skills/co-creation-workflow/references/records.md', 'skills/co-creation-workflow/references/ui-design.md')
if ((Get-Content -Raw -LiteralPath (Join-Path $pluginSource '.codex-plugin/plugin.json') | ConvertFrom-Json).version -ne $newVersion) { throw 'Unexpected source version' }
# This release updates guidance only. Never replace a changed runtime or lockfile.
foreach ($relative in @('dist/server.mjs', '.mcp.json', 'package.json', 'package-lock.json')) {
  $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $pluginSource $relative)).Hash
  foreach ($location in @($registeredSource, $oldInstalled)) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $location $relative)).Hash -ne $expected) { throw "Runtime mismatch: $relative" }
  }
}
$before = @()
foreach ($relative in $files) {
  $registeredFile = Join-Path $registeredSource $relative
  $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $PSScriptRoot ('before/02_AI共创开发工具/co-creation-mcp/' + $relative))).Hash
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $registeredFile).Hash -ne $expected) { throw "Registered source changed: $relative" }
  $backup = Join-Path $PSScriptRoot ('before/registered/' + $relative)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
  Copy-Item -LiteralPath $registeredFile -Destination $backup
  $before += [pscustomobject]@{file=$relative;sha256=$expected}
}
$before | ConvertTo-Json | Set-Content -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot 'registered-before.json')
foreach ($relative in $files) {
  Copy-Item -LiteralPath (Join-Path $pluginSource $relative) -Destination (Join-Path $registeredSource $relative)
}
codex plugin add co-creation-mcp@personal --json
if ($LASTEXITCODE -ne 0) { throw 'Plugin installation failed; reviewed source and backups retained' }
$newInstalled = Join-Path 'C:/Users/30878/.codex/plugins/cache/personal/co-creation-mcp' $newVersion
$verified = foreach ($relative in $files + @('dist/server.mjs', '.mcp.json', 'package.json', 'package-lock.json')) {
  $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $pluginSource $relative)).Hash
  foreach ($location in @($registeredSource, $newInstalled)) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $location $relative)).Hash -ne $expected) { throw "Installed mismatch: $relative" }
  }
  [pscustomobject]@{file=$relative;sha256=$expected;sourceRegisteredInstalledMatch=$true}
}
foreach ($previous in $before) {
  $savedOriginal = Join-Path $PSScriptRoot ('before/registered/' + $previous.file)
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $savedOriginal).Hash -ne $previous.sha256) { throw 'Original guidance backup changed' }
}
[pscustomobject]@{version=$newVersion;installedPath=$newInstalled;oldCacheRetained=(Test-Path -LiteralPath $oldInstalled);originalGuidanceBackedUp=$true;files=$verified} |
  ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot 'installed-match.json')
