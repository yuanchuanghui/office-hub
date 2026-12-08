$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Push-Location $projectDir
try {
  & node scripts/build-frontend.js
  if($LASTEXITCODE -ne 0){throw 'Frontend build failed'}
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $releaseDir=Join-Path $projectDir 'releases'
  [IO.Directory]::CreateDirectory($releaseDir) | Out-Null
  $archivePath=Join-Path $releaseDir ('OfficeHub-time-periods-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.zip')
  $files=@('shared/message.js','frontend/dist/message.js')
  foreach($file in @('index.html','app.js','trigger-guide.js','customer-ui.js')) {
    $files+=@(('frontend/public/'+$file),('frontend/dist/'+$file))
  }
  $writer=[IO.Compression.ZipFile]::Open($archivePath,[IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach($file in $files){[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($writer,(Join-Path $projectDir $file),$file,[IO.Compression.CompressionLevel]::Optimal) | Out-Null}
  } finally {$writer.Dispose()}
  $reader=[IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    if($reader.Entries.Count -ne $files.Count){throw 'Unexpected archive contents'}
    foreach($file in $files){if(-not $reader.GetEntry($file)){throw ('Archive missing '+$file)}}
  } finally {$reader.Dispose()}
  Write-Output ('Update archive: '+$archivePath)
  Write-Output 'Includes only shared templates and related frontend files. No data, credentials or server startup configuration.'
} finally {Pop-Location}
