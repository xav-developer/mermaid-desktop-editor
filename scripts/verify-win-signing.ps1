$ErrorActionPreference = 'Stop'
function Assert-Signed([string] $File) {
  $signature = Get-AuthenticodeSignature -LiteralPath $File
  if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or -not $signature.TimeStamperCertificate) {
    throw "Authenticode или timestamp не прошли проверку: $File"
  }
  return $signature.SignerCertificate.Thumbprint
}
$artifacts = @(Get-ChildItem release -Filter '*.exe' -File)
if ($artifacts.Count -eq 0) { throw 'Portable EXE отсутствует.' }
foreach ($artifact in $artifacts) {
  $outer = Assert-Signed $artifact.FullName
  $temp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
  New-Item -ItemType Directory $temp | Out-Null
  try {
    & 7z x $artifact.FullName "-o$temp" -y | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось извлечь portable wrapper.' }
    $archives = @(Get-ChildItem $temp -Recurse -Filter 'app-64.7z' -File)
    if ($archives.Count -ne 1) { throw 'В portable wrapper не найден единственный app-64.7z.' }
    $innerDir = Join-Path $temp 'inner'
    & 7z x $archives[0].FullName "-o$innerDir" -y | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось извлечь внутреннее приложение.' }
    $inner = Join-Path $innerDir 'Mermaid Desktop Editor.exe'
    if ((Assert-Signed $inner) -ne $outer) { throw 'Сертификаты wrapper и приложения различаются.' }
  } finally { Remove-Item $temp -Recurse -Force }
}
Write-Host 'Authenticode и timestamp проверены у portable wrapper и извлечённого приложения.'
