<#
.SYNOPSIS
  Uninstalls PC Deck from %LocalAppData%\PCDeck, removes Start Menu shortcuts,
  and cleans up Scheduled Task & Registry auto-start entries.
#>
param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "SideCockpit"),
    [switch]$KeepData
)

$ErrorActionPreference = "Stop"

Write-Host "[SideCockpit Uninstaller] Stopping SideCockpit..." -ForegroundColor Yellow
Stop-Process -Name SideCockpit, IpadPcServer -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

# Remove Windows Settings Uninstall entries & Registry auto-start
Remove-Item -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SideCockpit" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PCDeck" -Recurse -Force -ErrorAction SilentlyContinue
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "SideCockpitServer" -ErrorAction SilentlyContinue
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "PCDeckServer" -ErrorAction SilentlyContinue

# Remove Scheduled Task (elevate only if task exists and we aren't Admin)
$hasTask = $false
foreach ($tn in @("SideCockpit AutoStart (Admin)", "PC Deck AutoStart (Admin)")) {
    try {
        & schtasks.exe /Query /TN $tn > $null 2>&1
        if ($LASTEXITCODE -eq 0) { $hasTask = $true }
    } catch {}
}

if ($hasTask) {
    $isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($isAdmin) {
        Unregister-ScheduledTask -TaskName "SideCockpit AutoStart (Admin)" -Confirm:$false -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName "PC Deck AutoStart (Admin)" -Confirm:$false -ErrorAction SilentlyContinue
    } else {
        try {
            Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "Unregister-ScheduledTask -TaskName 'SideCockpit AutoStart (Admin)' -Confirm:`$false -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'PC Deck AutoStart (Admin)' -Confirm:`$false -ErrorAction SilentlyContinue" -Wait
        } catch {}
    }
}

# Remove Start Menu folder & Desktop shortcut
foreach ($sm in @(
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\SideCockpit"),
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\PC Deck")
)) {
    if (Test-Path $sm) { Remove-Item -Recurse -Force $sm }
}
foreach ($dl in @("SideCockpit.lnk", "PC Deck.lnk")) {
    $DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) $dl
    if (Test-Path $DesktopShortcut) {
        Remove-Item -Force $DesktopShortcut -ErrorAction SilentlyContinue
    }
}

# Remove installed files
if (Test-Path $InstallDir) {
    if ($KeepData) {
        Get-ChildItem -Path $InstallDir -Force | Where-Object { $_.Name -ne "data" } | Remove-Item -Recurse -Force
        Write-Host "[PC Deck Uninstaller] Removed binaries (kept $InstallDir\data)." -ForegroundColor Green
    } else {
        # Schedule removal outside install folder if running from inside it
        Set-Location $env:TEMP
        Remove-Item -Recurse -Force $InstallDir -ErrorAction SilentlyContinue
        Write-Host "[PC Deck Uninstaller] Removed $InstallDir." -ForegroundColor Green
    }
}

Write-Host "[PC Deck Uninstaller] Uninstall finished." -ForegroundColor Green
