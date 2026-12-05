$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$output=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../app/evidence/m024/live'))
$ledgerZip=[IO.Compression.ZipFile]::OpenRead((Join-Path $output 'fictional-ledger.zip'))
$audioZip=[IO.Compression.ZipFile]::OpenRead((Join-Path $output 'fictional-audio.zip'))
function Read-Entry($zip,$name){$stream=$zip.GetEntry($name).Open(); $memory=[IO.MemoryStream]::new(); try{$stream.CopyTo($memory); return ,$memory.ToArray()}finally{$stream.Dispose();$memory.Dispose()}}
function Hash-Bytes($bytes){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()}
try {
  $ledgerBytes=Read-Entry $ledgerZip '账本.json'
  $ledger=[Text.Encoding]::UTF8.GetString($ledgerBytes) | ConvertFrom-Json
  $index=[Text.Encoding]::UTF8.GetString((Read-Entry $audioZip '音频索引.json')) | ConvertFrom-Json
  $checks=[Collections.Generic.List[object]]::new()
  $checks.Add(@{name='ended fictional session and same export batch';pass=($ledger.session.sessionStatus -eq 'ended' -and $index.sessionId -eq $ledger.session.sessionId -and $index.exportSetId -eq $ledger.exportManifest.exportSetId -and $index.ledgerSnapshotId -eq $ledger.exportManifest.ledgerSnapshotId)})
  foreach($name in @('账本.txt','账本.json')){$checks.Add(@{name=('ledger hash '+$name);pass=((Hash-Bytes (Read-Entry $ledgerZip $name)) -eq $index.ledgerFiles.$name.value)})}
  foreach($item in $index.items){$bytes=Read-Entry $audioZip $item.expectedFileName; $asset=$ledger.audioAssets | Where-Object audioId -eq $item.audioId; $checks.Add(@{name='original audio bytes and both hashes agree';pass=($bytes.Length -eq $item.byteLength -and (Hash-Bytes $bytes) -eq $item.checksum.value -and $item.checksum.value -eq $asset.checksum.value)})}
  $checks.Add(@{name='complete package and exact member counts';pass=($index.packageComplete -and $ledgerZip.Entries.Count -eq 2 -and $audioZip.Entries.Count -eq ($index.items.Count+1))})
  $report=@{checks=$checks;passed=(@($checks | Where-Object {-not $_.pass}).Count -eq 0)} | ConvertTo-Json -Depth 6
  $report | Set-Content (Join-Path $output 'export-verification.json') -Encoding utf8
  $report
} finally {$ledgerZip.Dispose();$audioZip.Dispose()}
