param(
  [string]$OutputDir = (Join-Path (Get-Location) 'backups')
)

$ErrorActionPreference = 'Stop'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not (Test-Path $OutputDir)) { New-Item -ItemType Directory -Path $OutputDir | Out-Null }
$target = Join-Path (Resolve-Path $OutputDir).Path "officehub-$stamp"
New-Item -ItemType Directory -Path $target | Out-Null

$dataDir = if ($env:DATA_DIR) { $env:DATA_DIR } else { Join-Path $PSScriptRoot 'data' }
if ((Get-ChildItem -LiteralPath $dataDir -ErrorAction SilentlyContinue | Measure-Object).Count -eq 0) { throw "数据目录为空或不存在：$dataDir" }
Copy-Item -LiteralPath (Join-Path $dataDir '.encryption-key') -Destination $target -ErrorAction Stop
if ($env:DB_DRIVER -eq 'mysql' -or $env:MYSQL_HOST) {
  if (-not $env:MYSQL_PWD) { $env:MYSQL_PWD = $env:MYSQL_PASSWORD }
  if (-not $env:MYSQL_PWD) { throw 'MySQL 备份需要 MYSQL_PASSWORD 环境变量，且不要把密码写进命令行参数' }
  & mysqldump --single-transaction --quick --routines --triggers -h ($env:MYSQL_HOST ?? '127.0.0.1') -P ($env:MYSQL_PORT ?? '3306') -u ($env:MYSQL_USER ?? 'officehub') ($env:MYSQL_DATABASE ?? 'officehub') | Out-File -FilePath (Join-Path $target 'officehub.sql') -Encoding utf8
  if ($LASTEXITCODE -ne 0) { throw "mysqldump 失败，退出码：$LASTEXITCODE" }
} else {
  Copy-Item -LiteralPath (Join-Path $dataDir 'officehub.json') -Destination $target -ErrorAction Stop
}
Write-Output "备份完成：$target"
