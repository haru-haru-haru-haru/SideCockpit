# Registers a Windows Scheduled Task so PC Deck auto-starts silently in the System Tray
# with Administrator privileges (for CPU temperature sensors) and ZERO UAC prompt at every login.
param(
    [string]$TargetUser = ""
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($TargetUser)) {
    $TargetUser = if (-not [string]::IsNullOrWhiteSpace($env:USERDOMAIN)) {
        "$env:USERDOMAIN\$env:USERNAME"
    } else {
        $env:USERNAME
    }
}

$Root = Split-Path -Parent $PSScriptRoot
$PackagedExe = Join-Path $Root "SideCockpit.exe"
$LegacyPackagedExe = Join-Path $Root "IpadPcServer.exe"
$DevExe = Join-Path $Root "server\bin\Release\net10.0-windows10.0.19041.0\SideCockpit.exe"
$ExePath = if (Test-Path $PackagedExe) { $PackagedExe } elseif (Test-Path $LegacyPackagedExe) { $LegacyPackagedExe } else { $DevExe }

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    $shellExe = (Get-Process -Id $PID).Path
    Start-Process -FilePath $shellExe -Verb RunAs -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-TargetUser", "`"$TargetUser`""
    exit 0
}

if (-not (Test-Path $ExePath)) {
    $Csproj = Join-Path $Root "server\IpadPcServer.csproj"
    if (Test-Path $Csproj) {
        Write-Host "[PC Deck] Building server first..." -ForegroundColor Yellow
        Set-Location $Root
        dotnet build server/IpadPcServer.csproj -c Release --no-restore
    } else {
        Write-Error "[PC Deck] IpadPcServer.exe が見つかりません: $ExePath"
        exit 1
    }
}

$TaskName = "SideCockpit AutoStart (Admin)"
Unregister-ScheduledTask -TaskName "PC Deck AutoStart (Admin)" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

$action = New-ScheduledTaskAction -Execute "`"$ExePath`"" -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $TargetUser
$principal = New-ScheduledTaskPrincipal -UserId $TargetUser -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Starts SideCockpit in System Tray with Admin privileges for CPU sensors." | Out-Null

Write-Host "[SideCockpit] Auto-start registered for $TargetUser! SideCockpit will now start automatically in the System Tray at login (no UAC prompt)." -ForegroundColor Green
