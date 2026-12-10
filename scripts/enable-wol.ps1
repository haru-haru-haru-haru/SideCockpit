# Enables Wake-on-LAN (Magic Packet) on active physical adapters and disables Windows Fast Startup
# (Fast Startup prevents cold-boot WoL on most Windows 10/11 PCs).
$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    $shellExe = (Get-Process -Id $PID).Path
    Start-Process -FilePath $shellExe -Verb RunAs -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`""
    exit 0
}

# 1. Disable Windows Fast Startup (HiberbootEnabled = 0) so shutdown state accepts Magic Packets
try {
    Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power" -Name "HiberbootEnabled" -Type DWord -Value 0 -ErrorAction Stop
    Write-Host "[PC Deck] Windows Fast Startup disabled (HiberbootEnabled = 0)." -ForegroundColor Green
} catch {
    Write-Host "[PC Deck] Warning: Could not update HiberbootEnabled: $($_.Exception.Message)" -ForegroundColor Yellow
}

# 2. Configure Wake-on-LAN using locale-independent RegistryKeywords (works on Japanese & English drivers)
$adapters = Get-NetAdapter | Where-Object {
    $_.Status -eq "Up" -and
    $_.PhysicalMediaType -notlike "*Unspecified*" -and
    $_.InterfaceDescription -notlike "*Virtual*" -and
    $_.InterfaceDescription -notlike "*Tailscale*" -and
    $_.InterfaceDescription -notlike "*Hyper-V*"
}

foreach ($a in $adapters) {
    Write-Host "[PC Deck] Configuring Wake-on-LAN on: $($a.Name) ($($a.InterfaceDescription)) MAC=$($a.MacAddress)" -ForegroundColor Cyan
    try {
        Enable-NetAdapterPowerManagement -Name $a.Name -WakeOnMagicPacket -NoRestart -ErrorAction Stop
        Write-Host "  -> WakeOnMagicPacket power management enabled." -ForegroundColor Green
    } catch {
        Write-Host "  -> Warning: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    foreach ($kw in @("*WakeOnMagicPacket", "ShutdownWakeOnLan", "S5WakeOnLan", "WakeOnMagicPacketFromS5", "WakeFromShutdown")) {
        try {
            $adv = Get-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $kw -ErrorAction SilentlyContinue
            if ($adv) {
                Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $kw -RegistryValue 1 -NoRestart -ErrorAction SilentlyContinue
                Write-Host "  -> RegistryKeyword '$kw' = 1 (Enabled)" -ForegroundColor Green
            }
        } catch {}
    }
}

Write-Host ""
Write-Host "[PC Deck] Windows-side Wake-on-LAN setup finished!" -ForegroundColor Green
Write-Host "Note: Also make sure 'Power On By PCI-E' / 'Wake on LAN' is Enabled in your motherboard BIOS." -ForegroundColor Yellow
