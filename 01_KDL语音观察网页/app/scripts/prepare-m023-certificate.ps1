$ErrorActionPreference = 'Stop'
$LanAddress = '127.0.0.1'
$parsedAddress = [System.Net.IPAddress]::Parse($LanAddress)
$certificateTempBase = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
$certificateDirectory = [System.IO.Path]::GetFullPath((Join-Path $certificateTempBase ('kdl-m023-loopback-' + [guid]::NewGuid().ToString('N'))))
if (-not $certificateDirectory.StartsWith($certificateTempBase, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Certificate directory escaped the temporary area.' }
New-Item -ItemType Directory -Path $certificateDirectory | Out-Null
$certificateAcl = Get-Acl -LiteralPath $certificateDirectory
$certificateAcl.SetAccessRuleProtection($true, $false)
$certificateUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$certificateSystem = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
foreach ($certificateIdentity in @($certificateUser, $certificateSystem)) {
  $certificateAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($certificateIdentity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
}
Set-Acl -LiteralPath $certificateDirectory -AclObject $certificateAcl
$rootKey = [System.Security.Cryptography.RSA]::Create(3072)
$serverKey = [System.Security.Cryptography.RSA]::Create(2048)
$rootCertificate = $null
$serverCertificate = $null
try {
  $validFrom = [DateTimeOffset]::UtcNow.AddMinutes(-10)
  $validUntil = [DateTimeOffset]::UtcNow.AddDays(1)
  $certificateName = 'KDL M023 Rehearsal ' + [DateTime]::Now.ToString('yyyy-MM-dd')
  $rootRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=$certificateName", $rootKey, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $true, 0, $true))
  $rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::CrlSign, $true))
  $rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($rootRequest.PublicKey, $false))
  $rootCertificate = $rootRequest.CreateSelfSigned($validFrom, $validUntil)
  $serverRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=KDL M023 Loopback', $serverKey, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
  $serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment, $true))
  $serverUsages = [System.Security.Cryptography.OidCollection]::new()
  $serverUsages.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1')) | Out-Null
  $serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($serverUsages, $false))
  $serverAlternativeName = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $serverAlternativeName.AddIpAddress($parsedAddress)
$serverAlternativeName.AddDnsName('localhost')
  $serverRequest.CertificateExtensions.Add($serverAlternativeName.Build())
  $serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($serverRequest.PublicKey, $false))
  $serverSerial = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
  $serverSerial[0] = $serverSerial[0] -band 127
  $serverCertificate = $serverRequest.Create($rootCertificate, $validFrom, $validUntil.AddMinutes(-1), $serverSerial)
  $certificateEncoding = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText((Join-Path $certificateDirectory 'server.key'), $serverKey.ExportPkcs8PrivateKeyPem(), $certificateEncoding)
  [System.IO.File]::WriteAllText((Join-Path $certificateDirectory 'server.crt'), $serverCertificate.ExportCertificatePem(), $certificateEncoding)
  [System.IO.File]::WriteAllText((Join-Path $certificateDirectory 'root.crt'), $rootCertificate.ExportCertificatePem(), $certificateEncoding)
  # The signing key is never exported or installed into a certificate store.
  $certificateConfig = [ordered]@{ schemaVersion = 1; address = $LanAddress; name = $certificateName; expiresAt = $validUntil.ToString('o'); rootSigningKeyRetained = $false }
  $certificateConfigPath = Join-Path $certificateDirectory 'server-config.json'
  [System.IO.File]::WriteAllText($certificateConfigPath, ($certificateConfig | ConvertTo-Json), $certificateEncoding)
  [ordered]@{ configPath = $certificateConfigPath; address = $LanAddress; name = $certificateName; expiresAt = $validUntil.ToString('o'); fingerprintSha256 = $rootCertificate.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256); rootSigningKeyRetained = $false } | ConvertTo-Json -Compress
} finally {
  if ($serverCertificate) { $serverCertificate.Dispose() }
  if ($rootCertificate) { $rootCertificate.Dispose() }
  $serverKey.Dispose()
  $rootKey.Dispose()
}
