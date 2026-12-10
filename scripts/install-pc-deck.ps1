<#
.SYNOPSIS
  Installs PC Deck into %LocalAppData%\PCDeck, creates Start Menu shortcuts,
  configures Windows Firewall, and optionally registers UAC-free Admin autostart.
#>
param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "SideCockpit"),
    [string]$TargetUser = "",
    [switch]$NoAutoStart,
    [switch]$NoDesktop,
    [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($TargetUser)) {
    $TargetUser = if (-not [string]::IsNullOrWhiteSpace($env:USERDOMAIN)) {
        "$env:USERDOMAIN\$env:USERNAME"
    } else {
        $env:USERNAME
    }
}

$SourceRoot = Split-Path -Parent $PSScriptRoot
$SourceExe = Join-Path $SourceRoot "SideCockpit.exe"
if (-not (Test-Path $SourceExe)) {
    $LegacyExe = Join-Path $SourceRoot "IpadPcServer.exe"
    $DevExe = Join-Path $SourceRoot "dist\SideCockpit-v1.0.0-win-x64\SideCockpit.exe"
    if (Test-Path $LegacyExe) {
        $SourceExe = $LegacyExe
    } elseif (Test-Path $DevExe) {
        $SourceRoot = Split-Path -Parent $DevExe
        $SourceExe = $DevExe
    } else {
        Write-Error "[SideCockpit Installer] SideCockpit.exe が見つかりません。先に配布 ZIP を展開するか build-release.ps1 を実行してください。"
        exit 1
    }
}

Write-Host "[SideCockpit Installer] Installing to: $InstallDir" -ForegroundColor Cyan

# 1. Stop any running instance cleanly
Stop-Process -Name SideCockpit, IpadPcServer -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

# 2. Copy files while preserving existing user data/ and custom oauth-app.json on upgrades
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Get-ChildItem -Path $SourceRoot -Force | Where-Object {
    $_.Name -ne "data" -and -not ($_.Name -ieq "oauth-app.json" -and (Test-Path (Join-Path $InstallDir "oauth-app.json")))
} | ForEach-Object {
    $dest = Join-Path $InstallDir $_.Name
    if ($_.PSIsContainer) {
        if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
        Copy-Item -Path $_.FullName -Destination $dest -Recurse -Force
    } else {
        Copy-Item -Path $_.FullName -Destination $dest -Force
    }
}
Write-Host "  [1/3] Files installed (existing user data preserved)." -ForegroundColor Green

# 3. Create Start Menu & Desktop shortcuts
$StartMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\SideCockpit"
New-Item -ItemType Directory -Force -Path $StartMenuDir | Out-Null
$WshShell = New-Object -ComObject WScript.Shell
$InstalledExe = if (Test-Path (Join-Path $InstallDir "SideCockpit.exe")) { Join-Path $InstallDir "SideCockpit.exe" } else { Join-Path $InstallDir "IpadPcServer.exe" }

$sc1 = $WshShell.CreateShortcut((Join-Path $StartMenuDir "SideCockpit.lnk"))
$sc1.TargetPath = $InstalledExe
$sc1.WorkingDirectory = $InstallDir
$sc1.IconLocation = "$InstalledExe,0"
$sc1.Description = "SideCockpit — ゲーミングコックピット HUD"
$sc1.Save()

$AdminBat = if (Test-Path (Join-Path $InstallDir "start-sidecockpit-admin.bat")) { Join-Path $InstallDir "start-sidecockpit-admin.bat" } else { Join-Path $InstallDir "start-pc-deck-admin.bat" }
if (Test-Path $AdminBat) {
    $sc2 = $WshShell.CreateShortcut((Join-Path $StartMenuDir "SideCockpit (管理者・おすすめ).lnk"))
    $sc2.TargetPath = $AdminBat
    $sc2.WorkingDirectory = $InstallDir
    $sc2.IconLocation = "$InstalledExe,0"
    $sc2.WindowStyle = 7
    $sc2.Description = "SideCockpit を管理者権限で起動（CPU温度表示・ファイアウォール自動許可）"
    $sc2.Save()
}

$UninstallPs = Join-Path $InstallDir "scripts\uninstall-pc-deck.ps1"
if (Test-Path $UninstallPs) {
    $sc3 = $WshShell.CreateShortcut((Join-Path $StartMenuDir "SideCockpit をアンインストール.lnk"))
    $sc3.TargetPath = "powershell.exe"
    $sc3.Arguments = "-ExecutionPolicy Bypass -File `"$UninstallPs`""
    $sc3.WorkingDirectory = $InstallDir
    $sc3.Description = "SideCockpit をアンインストール"
    $sc3.Save()
}

if (-not $NoDesktop) {
    $DesktopDir = [Environment]::GetFolderPath("Desktop")
    if (-not [string]::IsNullOrWhiteSpace($DesktopDir) -and (Test-Path $DesktopDir)) {
        $dsc = $WshShell.CreateShortcut((Join-Path $DesktopDir "SideCockpit.lnk"))
        $dsc.TargetPath = $InstalledExe
        $dsc.WorkingDirectory = $InstallDir
        $dsc.IconLocation = "$InstalledExe,0"
        $dsc.Description = "SideCockpit — ゲーミングコックピット HUD"
        $dsc.Save()
    }
}
Write-Host "  [2/3] Start Menu & Desktop shortcuts created." -ForegroundColor Green

# 4. Configure Firewall + Optional UAC-free Admin Autostart
$SetupFw = Join-Path $InstallDir "scripts\setup-firewall.ps1"
$InstallAuto = Join-Path $InstallDir "scripts\install-startup-admin.ps1"
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$adminSteps = @()
if (Test-Path $SetupFw) { $adminSteps += "& '$($SetupFw.Replace("'","''"))'" }
if (-not $NoAutoStart -and (Test-Path $InstallAuto)) {
    $adminSteps += "& '$($InstallAuto.Replace("'","''"))' -TargetUser '$($TargetUser.Replace("'","''"))'"
}

if ($adminSteps.Count -gt 0) {
    $combined = $adminSteps -join "; "
    if ($isAdmin) {
        Invoke-Expression $combined
    } else {
        Write-Host "  [3/3] Requesting Administrator permission for Firewall & UAC-free AutoStart..." -ForegroundColor Yellow
        try {
            $enc = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($combined))
            Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $enc -Wait
        } catch {
            Write-Host "  Warning: Skipped elevated Firewall/AutoStart setup (you can enable them anytime from PC Deck Settings or System Tray)." -ForegroundColor Yellow
        }
    }
}

Write-Host ""
Write-Host "[SideCockpit Installer] Installation complete!" -ForegroundColor Green
Write-Host "  Location: $InstallDir"

if (-not $NoLaunch) {
    Write-Host "  Launching SideCockpit..." -ForegroundColor Cyan
    if (Test-Path $AdminBat) {
        Start-Process -FilePath $AdminBat -WorkingDirectory $InstallDir -WindowStyle Hidden
    } else {
        Start-Process -FilePath $InstalledExe -WorkingDirectory $InstallDir
    }
}
