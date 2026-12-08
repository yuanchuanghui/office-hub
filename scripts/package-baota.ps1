$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Push-Location $projectDir
try {
  $resultText=& node (Join-Path $PSScriptRoot 'prepare-baota.cjs')
  if($LASTEXITCODE -ne 0){throw 'Deployment snapshot failed.'}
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
    foreach($entry in @('.env','data/.encryption-key','data/officehub.json','frontend/dist/index.html','backend/server.js','DEPLOY-BAOTA.md')){
      if(-not $archive.GetEntry($entry)){throw ('Archive missing: '+$entry)}
    }
  } finally {$archive.Dispose()}
  Write-Output ('Deployment archive: '+$archivePath)
  Write-Output ($result.counts | ConvertTo-Json -Compress)
} finally {Pop-Location}
