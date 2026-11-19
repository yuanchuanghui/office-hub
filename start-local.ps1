$ErrorActionPreference = 'Stop'
$siteDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $siteDir
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw '没有找到 Node.js。请先安装 Node.js 20 或更高版本。'
}
if (-not (Test-Path (Join-Path $siteDir 'data'))) {
  New-Item -ItemType Directory -Path (Join-Path $siteDir 'data') | Out-Null
}
Write-Host 'OfficeHub 正在启动： http://localhost:5173（前端） / 8787（API）' -ForegroundColor Cyan
Write-Host '保持此窗口打开，关闭窗口后服务会停止。' -ForegroundColor DarkGray
node (Join-Path $siteDir 'scripts/dev.js')
