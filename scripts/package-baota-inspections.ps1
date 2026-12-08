$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  $resultText=& node (Join-Path $PSScriptRoot 'prepare-baota-update.cjs') --inspections-only
  if($LASTEXITCODE -ne 0){throw 'Inspection package preparation failed.'}
  $result=$resultText | ConvertFrom-Json
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archivePath=$result.directory+'.zip'
  $writer=[IO.Compression.ZipFile]::Open($archivePath,[IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -LiteralPath $result.directory -File -Recurse -Force | ForEach-Object {
      $relative=$_.FullName.Substring($result.directory.Length+1).Replace('\','/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($writer,$_.FullName,$relative,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally {$writer.Dispose()}
  $archive=[IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    $names=@($archive.Entries | ForEach-Object FullName)
    foreach($required in @('migration/local-config.json','migration/local.key','migration-manifest.json','scripts/apply-baota-update.cjs')){if($names -notcontains $required){throw ('Archive missing: '+$required)}}
    if($names | Where-Object {$_ -match '^(backend/|frontend/|shared/|data/|package\.json$|package-lock\.json$)'}){throw 'Inspection package unexpectedly contains application code or live data paths'}
  } finally {$archive.Dispose()}
  Write-Output ('Archive: '+$archivePath)
  Write-Output ($result.counts | ConvertTo-Json -Compress)
} finally {Pop-Location}
