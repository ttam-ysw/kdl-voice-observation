param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$heldFiles = [System.Collections.Generic.List[System.IO.FileStream]]::new()
try {
  $request = [Console]::ReadLine() | ConvertFrom-Json
  foreach ($path in $request.paths) {
    $heldFiles.Add([System.IO.FileStream]::new([string]$path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read))
  }
  [Console]::WriteLine('{"event":"held"}')
  while ($null -ne ($line = [Console]::ReadLine())) {
    if ($line -eq 'inspect') { [Console]::WriteLine('{"event":"held"}') }
    elseif ($line -eq 'close') { break }
    else { throw 'UNKNOWN_CONTROL_COMMAND' }
  }
} catch {
  [Console]::WriteLine('{"event":"failed","code":"FILE_STORAGE_FENCE_UNAVAILABLE"}')
  exit 1
} finally {
  foreach ($file in $heldFiles) { $file.Dispose() }
}
