[CmdletBinding()]
param(
    # Without this switch, only the two exact reviewed files are uploaded and verified.
    [switch]$Publish
)

$ErrorActionPreference = 'Stop'
$slug = 'feature-trim-navigation-20261030-e7b3'
$expectedUrl = 'https://preview.kdl-observe.cn/design/' + $slug + '/'
$demoDirectory = [IO.Path]::GetFullPath($PSScriptRoot)
$repositoryRoot = $demoDirectory
for ($parentIndex = 0; $parentIndex -lt 4; $parentIndex++) {
    $repositoryRoot = Split-Path -Parent $repositoryRoot
}
$knownHosts = Join-Path $repositoryRoot '01_KDL语音观察网页/deployment/shanghai/known_hosts'
$privateKey = 'D:/KDL.pem'
$expectedKeyFingerprint = 'SHA256:SnrdRT8oKOO9OzIUxTGn14NGIcc2R/IMozXCEmL7JsU'
$server = 'root@YOUR_SHANGHAI_SERVER_IP'
$buildFile = Join-Path $demoDirectory 'publication-build.json'
$publisherFile = Join-Path $demoDirectory 'publish-demo.py'
$archiveFile = Join-Path $demoDirectory ($slug + '.tar.gz')
$remoteArchive = '/root/' + $slug + '.tar.gz'
$remotePublisher = '/root/feature-trim-navigation-publish-e7b3-20261030.py'
$evidenceDirectory = Join-Path $demoDirectory 'evidence'
$receiptStamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')

function Require-Condition([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

foreach ($commandName in @('ssh.exe', 'scp.exe', 'ssh-keygen.exe')) {
    Require-Condition ([bool](Get-Command $commandName -ErrorAction SilentlyContinue)) ('Required tool is missing: ' + $commandName)
}
foreach ($file in @($knownHosts, $privateKey, $buildFile, $publisherFile, $archiveFile)) {
    Require-Condition (Test-Path -LiteralPath $file -PathType Leaf) ('Required local file is missing: ' + $file)
}
$keyCheck = & ssh-keygen.exe -lf $privateKey -E sha256 2>&1
Require-Condition ($LASTEXITCODE -eq 0 -and ($keyCheck -join "`n") -match [regex]::Escape($expectedKeyFingerprint)) 'SSH identity fingerprint differs from the registered connector. Refusing to connect.'

$build = Get-Content -LiteralPath $buildFile -Raw -Encoding utf8 | ConvertFrom-Json
Require-Condition ($build.status -eq 'STATIC_DEMO_PACKAGED_NOT_DEPLOYED' -and $build.slug -eq $slug -and $build.url -eq $expectedUrl) 'Prepared publication identity differs.'
Require-Condition ([IO.Path]::GetFullPath([string]$build.archive) -eq [IO.Path]::GetFullPath($archiveFile)) 'Archive is not the fixed local task archive.'
Require-Condition ([string]$build.archiveSha256 -cmatch '^[0-9a-f]{64}$') 'Invalid prepared archive hash.'
Require-Condition ($build.publisherFile -eq 'publish-demo.py' -and [string]$build.publisherSha256 -cmatch '^[0-9a-f]{64}$') 'Prepared publisher hash is missing or invalid; rebuild the publication after reviewing the publisher.'
$archiveHash = (Get-FileHash -LiteralPath $archiveFile -Algorithm SHA256).Hash.ToLowerInvariant()
$publisherHash = (Get-FileHash -LiteralPath $publisherFile -Algorithm SHA256).Hash.ToLowerInvariant()
Require-Condition ($archiveHash -ceq [string]$build.archiveSha256) 'Archive bytes changed after packaging.'
Require-Condition ($publisherHash -ceq [string]$build.publisherSha256) 'Publisher bytes changed after packaging.'

# Match the existing connector's strict identity and pinned host-key policy.
$sshOptions = @('-i', $privateKey, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
    '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2',
    '-o', 'StrictHostKeyChecking=yes', '-o', ('UserKnownHostsFile=' + $knownHosts))

function Invoke-Remote([string]$RemoteCommand) {
    $text = & ssh.exe @sshOptions $server $RemoteCommand 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw ('Remote operation failed; no automatic retry. ' + ($text -join "`n"))
    }
    return ($text -join "`n")
}

function Read-RemotePreparedFile([string]$RemotePath) {
    Require-Condition ($RemotePath -in @($remoteArchive, $remotePublisher)) 'Unapproved remote file path.'
    # All inserted paths are fixed literals from the two allowlisted remote names.
    $python = 'import hashlib,json; from pathlib import Path; p=Path("__PATH__"); print(json.dumps({"exists":p.exists() or p.is_symlink(),"symlink":p.is_symlink(),"file":p.is_file(),"sha256":hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() and not p.is_symlink() else None}))'.Replace('__PATH__', $RemotePath)
    return (Invoke-Remote ("python3 -c '" + $python + "'") | ConvertFrom-Json)
}

$uploads = @()
foreach ($item in @(
    @{ Local = $archiveFile; Remote = $remoteArchive; Hash = $archiveHash },
    @{ Local = $publisherFile; Remote = $remotePublisher; Hash = $publisherHash }
)) {
    $existing = Read-RemotePreparedFile $item.Remote
    if ($existing.exists) {
        Require-Condition ($existing.file -and -not $existing.symlink -and $existing.sha256 -ceq $item.Hash) ('Existing remote prepared file differs; refusing to overwrite: ' + $item.Remote)
        $uploaded = $false
    } else {
        $transferOutput = & scp.exe -q @sshOptions $item.Local ($server + ':' + $item.Remote) 2>&1
        if ($LASTEXITCODE -ne 0) { throw ('Exact-file upload failed; publisher was not started. ' + ($transferOutput -join "`n")) }
        $uploaded = $true
    }
    $verified = Read-RemotePreparedFile $item.Remote
    Require-Condition ($verified.file -and -not $verified.symlink -and $verified.sha256 -ceq $item.Hash) ('Remote upload hash verification failed: ' + $item.Remote)
    $uploads += [ordered]@{ remote = $item.Remote; sha256 = $item.Hash; uploaded = $uploaded; hashVerified = $true }
}

New-Item -ItemType Directory -Path $evidenceDirectory -Force | Out-Null
$uploadReceipt = Join-Path $evidenceDirectory ('upload-' + $receiptStamp + '.json')
[ordered]@{ status = 'TWO_PREPARED_FILES_UPLOADED_AND_VERIFIED'; url = $expectedUrl; files = $uploads; published = $false } |
    ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $uploadReceipt -Encoding utf8

if (-not $Publish) {
    [ordered]@{ status = 'UPLOADED_NOT_PUBLISHED'; uploadReceipt = $uploadReceipt; url = $expectedUrl } | ConvertTo-Json
    exit 0
}

# This is the sole publishing invocation. Unknown outcomes are recorded and never retried automatically.
$publicationCommand = 'python3 ' + $remotePublisher + ' --archive ' + $remoteArchive + ' --sha256 ' + $archiveHash
$publicationReceipt = Join-Path $evidenceDirectory ('publication-server-' + $receiptStamp + '.json')
try {
    $publicationText = Invoke-Remote $publicationCommand
    $published = $publicationText | ConvertFrom-Json
    Require-Condition ($published.status -eq 'FICTIONAL_FEATURE_TRIM_DEMO_ONLY_PUBLISHED' -and $published.url -eq $expectedUrl -and $published.archiveSha256 -ceq $archiveHash) 'Unexpected publication result; inspect the original operation before any retry.'
    Require-Condition ($published.applicationServiceUnchanged -eq $true -and $published.applicationConfigUnchanged -eq $true -and $published.otherNginxConfigsUnchanged -eq $true -and $published.oldPreviewRoutesUnchanged -eq $true) 'Publication did not prove preservation of the existing application.'
    foreach ($asset in $build.files.PSObject.Properties) {
        $returned = $published.files.PSObject.Properties[$asset.Name]
        Require-Condition ($null -ne $returned -and [string]$returned.Value -ceq [string]$asset.Value) ('Published asset hash differs: ' + $asset.Name)
    }
    Require-Condition (@($published.files.PSObject.Properties).Count -eq @($build.files.PSObject.Properties).Count) 'Published file count differs.'
    $publicationText | Set-Content -LiteralPath $publicationReceipt -Encoding utf8
    [ordered]@{ status = $published.status; url = $published.url; uploadReceipt = $uploadReceipt; publicationReceipt = $publicationReceipt; archiveSha256 = $archiveHash } | ConvertTo-Json
} catch {
    [ordered]@{ status = 'PUBLISH_FAILED_OR_RESULT_UNKNOWN'; url = $expectedUrl; archiveSha256 = $archiveHash; message = $_.Exception.Message; automaticRetry = $false } |
        ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $publicationReceipt -Encoding utf8
    throw
}
