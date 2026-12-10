# Opens TCP port 5123 on Private (home Wi-Fi) networks so iPad can connect to PC Deck.
param(
    [int]$Port = 5123
)

$ErrorActionPreference = "Stop"
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "[PC Deck] Requesting Administrator privileges to configure Windows Firewall..." -ForegroundColor Yellow
    $shellExe = (Get-Process -Id $PID).Path
    Start-Process -FilePath $shellExe -Verb RunAs -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-Port", "$Port"
    exit 0
}

$RuleName = "SideCockpit Controller (TCP $Port)"
$existing = Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue
if ($existing) {
    Remove-NetFirewallRule -DisplayName $RuleName
}

# Remove any auto-generated Windows Firewall Block rules for IpadPcServer.exe
$blockRules = Get-NetFirewallRule -Direction Inbound -Action Block -ErrorAction SilentlyContinue | Where-Object {
    $_.DisplayName -like "*SideCockpit*" -or $_.DisplayName -like "*ipadpcserver*" -or $_.DisplayName -like "*IpadPcServer*"
}
if ($blockRules) {
    $blockRules | Remove-NetFirewallRule
    Write-Host "[PC Deck] Removed $($blockRules.Count) blocking firewall rule(s) for IpadPcServer.exe." -ForegroundColor Yellow
}

New-NetFirewallRule `
    -DisplayName $RuleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort $Port `
    -RemoteAddress @("LocalSubnet", "192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "100.64.0.0/10") `
    -Profile Private,Public `
    -Action Allow | Out-Null

Write-Host "[PC Deck] Firewall rule created: TCP $Port allowed on LAN & Tailscale (Private & Public profiles)." -ForegroundColor Green
