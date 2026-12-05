param(
  [Parameter(Mandatory = $true)]
  [string]$ArchivePath
)

$resolved = (Resolve-Path -LiteralPath $ArchivePath -ErrorAction Stop).Path
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($resolved)
try {
  $items = @($archive.Entries | ForEach-Object {
    $stream = $_.Open()
    $memory = [IO.MemoryStream]::new()
    try {
      $stream.CopyTo($memory)
      [pscustomobject]@{
        Name = $_.FullName
        Length = $_.Length
        Bytes = [Convert]::ToBase64String($memory.ToArray())
      }
    }
    finally {
      $stream.Dispose()
      $memory.Dispose()
    }
  })
  [pscustomobject]@{ Entries = $items } | ConvertTo-Json -Compress -Depth 5
}
finally {
  $archive.Dispose()
}
