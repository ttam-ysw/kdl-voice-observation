$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$checks=@(); $sessions=@()
function Read-ZipBytes($zip,$name) {
  $entry=$zip.GetEntry($name); if(-not $entry){throw 'ZIP_ENTRY_MISSING'}
  $stream=$entry.Open(); $buffer=[IO.MemoryStream]::new()
  try{$stream.CopyTo($buffer);return ,$buffer.ToArray()}finally{$stream.Dispose();$buffer.Dispose()}
}
function Hash-Bytes($bytes){return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()}
foreach($folder in @('browser','live-TEST01','live-TEST02')) {
  $root=Join-Path $PSScriptRoot ('../evidence/m025/'+$folder)
  $ledger=[IO.Compression.ZipFile]::OpenRead((Join-Path $root 'fictional-ledger.zip'))
  $audio=[IO.Compression.ZipFile]::OpenRead((Join-Path $root 'fictional-audio.zip'))
  try {
    $book=[Text.Encoding]::UTF8.GetString((Read-ZipBytes $ledger '账本.json'))|ConvertFrom-Json
    $index=[Text.Encoding]::UTF8.GetString((Read-ZipBytes $audio '音频索引.json'))|ConvertFrom-Json
    if($book.session.sessionStatus -ne 'ended' -or $book.session.sessionId -ne $index.sessionId -or $book.exportManifest.exportSetId -ne $index.exportSetId){throw 'ZIP_BATCH_MISMATCH'}
    foreach($name in @('账本.txt','账本.json')){if((Hash-Bytes (Read-ZipBytes $ledger $name)) -ne $index.ledgerFiles.$name.value){throw 'LEDGER_HASH_MISMATCH'}}
    foreach($item in $index.items){$bytes=Read-ZipBytes $audio $item.expectedFileName; $asset=$book.audioAssets|Where-Object audioId -eq $item.audioId
      if((Hash-Bytes $bytes) -ne $item.checksum.value -or $item.checksum.value -ne $asset.checksum.value -or $bytes.Length -ne $item.byteLength){throw 'AUDIO_HASH_MISMATCH'}}
    if(-not $index.packageComplete -or $audio.Entries.Count -ne $index.items.Count+1 -or $ledger.Entries.Count -ne 2){throw 'ZIP_INCOMPLETE'}
    $sessions+=$index.sessionId; $checks+=@{name=$folder;pass=$true;audioCount=$index.items.Count}
  } finally {$ledger.Dispose();$audio.Dispose()}
}
if(($sessions|Select-Object -Unique).Count -ne 3){throw 'OBSERVER_SESSION_COLLISION'}
$result=@{checks=$checks;passed=$true;distinctSessions=$true}|ConvertTo-Json -Depth 5
$result|Set-Content (Join-Path $PSScriptRoot '../evidence/m025/export-verification.json')
$result
