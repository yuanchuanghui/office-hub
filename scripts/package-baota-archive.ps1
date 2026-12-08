$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  $resultText=& node (Join-Path $PSScriptRoot 'prepare-baota-archive.cjs')
  if($LASTEXITCODE -ne 0){throw 'Code-only preparation failed.'}
  $result=$resultText | ConvertFrom-Json
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip=$result.directory+'.zip'
  $writer=[IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -LiteralPath $result.directory -File -Recurse | ForEach-Object {
      $relative=$_.FullName.Substring($result.directory.Length+1).Replace('\','/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($writer,$_.FullName,$relative,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally {$writer.Dispose()}
  Write-Output ('Archive: '+$zip)
  Write-Output ('Files: '+$result.files)
  Write-Output 'Contains local data: false'
} finally {Pop-Location}
