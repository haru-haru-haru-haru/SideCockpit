# Removes PC Deck auto-start Scheduled Task and Registry entry.
$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    $shellExe = (Get-Process -Id $PID).Path
    Start-Process -FilePath $shellExe -Verb RunAs -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`""
    exit 0
}

Unregister-ScheduledTask -TaskName "SideCockpit AutoStart (Admin)" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "PC Deck AutoStart (Admin)" -Confirm:$false -ErrorAction SilentlyContinue
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "SideCockpitServer" -ErrorAction SilentlyContinue
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "PCDeckServer" -ErrorAction SilentlyContinue
Write-Host "[SideCockpit] Auto-start removed." -ForegroundColor Green
