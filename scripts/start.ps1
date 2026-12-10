$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$exe = Join-Path $Root "server\bin\Release\net10.0-windows10.0.19041.0\SideCockpit.exe"
Write-Host "[SideCockpit] Starting server (port 5123)..." -ForegroundColor Cyan
if (Test-Path $exe) {
    & $exe
} else {
    dotnet run --project server/IpadPcServer.csproj -c Release --no-restore
}
