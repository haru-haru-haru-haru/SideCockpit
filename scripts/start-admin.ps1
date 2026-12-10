# Launches SideCockpit with Administrator privileges so CPU temperature sensors can be read.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "[SideCockpit] Requesting Administrator privileges for CPU temperature sensors..." -ForegroundColor Yellow
    $shellExe = (Get-Process -Id $PID).Path
    Start-Process -FilePath $shellExe -Verb RunAs -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`""
    exit 0
}

Set-Location $Root
$exe = Join-Path $Root "server\bin\Release\net10.0-windows10.0.19041.0\SideCockpit.exe"
Write-Host "[SideCockpit] Starting server with Administrator privileges (port 5123)..." -ForegroundColor Green
if (Test-Path $exe) {
    & $exe
} else {
    dotnet run --project server/IpadPcServer.csproj -c Release --no-restore
}
