$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  $resultText=& node (Join-Path $PSScriptRoot 'prepare-baota-update.cjs') --features-only
  if($LASTEXITCODE -ne 0){throw 'Feature package preparation failed.'}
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
    foreach($required in @('migration/local-config.json','migration/local.key','migration-manifest.json','scripts/apply-baota-update.cjs','frontend/dist/index.html','frontend/dist/navigation.js','frontend/dist/table-workflows.js','frontend/dist/inspection-ui.js','backend/table-chat.js','backend/inspections.js')){
      if(-not $archive.GetEntry($required)){throw ('Archive missing: '+$required)}
    }
    if($archive.GetEntry('data/officehub.json')){throw 'Archive contains live data file'}
  } finally {$archive.Dispose()}
  Write-Output ('Archive: '+$archivePath)
  Write-Output ($result.counts | ConvertTo-Json -Compress)
  Write-Output ('SHA256: '+(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash)
} finally {Pop-Location}
