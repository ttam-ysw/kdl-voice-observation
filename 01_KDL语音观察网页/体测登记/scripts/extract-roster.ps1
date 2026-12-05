param([string]$Source, [string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($Source)
function Read-XmlEntry([string]$Name) {
  $reader = [IO.StreamReader]::new($zip.GetEntry($Name).Open())
  try { return [xml]$reader.ReadToEnd() } finally { $reader.Dispose() }
}
try {
  $shared = Read-XmlEntry 'xl/sharedStrings.xml'
  $strings = @($shared.sst.si | ForEach-Object { $_.InnerText })
  $sheet = Read-XmlEntry 'xl/worksheets/sheet1.xml'
  $people = @()
  foreach ($row in $sheet.worksheet.sheetData.row) {
    if ([int]$row.r -eq 1) { continue }
    $cells = @{}
    foreach ($cell in $row.c) {
      $value = [string]$cell.v
      if ($cell.t -eq 's') { $value = $strings[[int]$cell.v] }
      $cells[($cell.r -replace '\d','')] = $value
    }
    if (-not $cells['I']) { continue }
    $people += [ordered]@{ id=('P{0:D3}' -f $people.Count); number=$cells['A']; name=$cells['I'].Trim(); gender=$cells['J']; grade=$cells['K']; school=$cells['L']; sourceRow=[int]$row.r }
  }
  if (-not $people.Count -or ($people.id | Select-Object -Unique).Count -ne $people.Count) { throw 'ROSTER_INVALID' }
  $duplicates = @($people | Group-Object { $_['name'] } | Where-Object Count -gt 1)
  foreach ($group in $duplicates) {
    $suffix = 0
    foreach ($person in $group.Group) { $suffix++; $person['sourceName'] = $person['name']; $person['name'] = $person['name'] + $suffix }
  }
  $data = [ordered]@{ schema='kdl-fitness-roster/v1'; sourceSha256=(Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash.ToLower(); people=$people }
  New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($Destination)) -Force | Out-Null
  [IO.File]::WriteAllText($Destination, ($data | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
  [ordered]@{count=$people.Count; duplicateNameGroups=$duplicates.Count; duplicateLabels=@($people | Where-Object { $_['sourceName'] } | ForEach-Object { $_['name'] }); grades=@($people.grade | Select-Object -Unique); sourceSha256=$data.sourceSha256; excludedFields=@('家长姓名','手机号','来源IP','答卷来源')} | ConvertTo-Json -Depth 5
} finally { $zip.Dispose() }
