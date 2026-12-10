<#
.SYNOPSIS
  Builds a self-contained Windows x64 release package for PC Deck (.NET runtime bundled).

.EXAMPLE
  .\scripts\build-release.ps1
  .\scripts\build-release.ps1 -Version "1.0.0" -ExcludeOAuthApp
#>
param(
    [string]$Version = "1.0.0",
    [switch]$SkipClient,
    [switch]$SkipTests,
    [switch]$NoRestore,
    [switch]$ExcludeOAuthApp
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$PackageName = "SideCockpit-v$Version-win-x64"
$SetupExeName = "SideCockpit-Setup-v$Version-win-x64.exe"
$DistRoot = Join-Path $Root "dist"
$OutDir = Join-Path $DistRoot $PackageName
$ZipPath = Join-Path $DistRoot "$PackageName.zip"
$ShaPath = "$ZipPath.sha256.txt"
$SetupExePath = Join-Path $DistRoot $SetupExeName
$SetupShaPath = "$SetupExePath.sha256.txt"

Write-Host "[SideCockpit Release] Target: $PackageName" -ForegroundColor Cyan

# 1. Build frontend PWA into server/wwwroot
if (-not $SkipClient) {
    Write-Host "[1/5] Building frontend (client -> server/wwwroot)..." -ForegroundColor Yellow
    pnpm --dir client build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
}

# 2. Run unit tests
if (-not $SkipTests) {
    Write-Host "[2/5] Running server unit tests..." -ForegroundColor Yellow
    dotnet test server.Tests/IpadPcServer.Tests.csproj -c Release
    if ($LASTEXITCODE -ne 0) { throw "Unit tests failed." }
}

# 3. Clean previous output
Write-Host "[3/5] Publishing self-contained win-x64 binary..." -ForegroundColor Yellow
if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
if (Test-Path $ShaPath) { Remove-Item -Force $ShaPath }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$NumericVersion = ($Version -split '-')[0]
$publishArgs = @(
    "publish", "server/IpadPcServer.csproj",
    "-c", "Release",
    "-r", "win-x64",
    "--self-contained", "true",
    "-p:Version=$Version",
    "-p:AssemblyVersion=$NumericVersion.0",
    "-p:FileVersion=$NumericVersion.0",
    "-p:PublishSingleFile=true",
    "-p:IncludeNativeLibrariesForSelfExtract=true",
    "-p:SatelliteResourceLanguages=ja",
    "-p:DebugType=None",
    "-p:DebugSymbols=false",
    "-o", $OutDir
)
if ($NoRestore) { $publishArgs += "--no-restore" }

& dotnet @publishArgs
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed." }

# Guarantee personal runtime data is NEVER included in release package
$AccidentalData = Join-Path $OutDir "data"
if (Test-Path $AccidentalData) {
    Remove-Item -Recurse -Force $AccidentalData
}

# 4. Copy user-facing scripts, launchers, docs, and optional bundled OAuth app config
Write-Host "[4/5] Assembling launchers, helper scripts, and legal docs..." -ForegroundColor Yellow

$ScriptsOut = Join-Path $OutDir "scripts"
New-Item -ItemType Directory -Force -Path $ScriptsOut | Out-Null
foreach ($scriptName in @("setup-firewall.ps1", "install-startup-admin.ps1", "uninstall-startup-admin.ps1", "enable-wol.ps1", "install-pc-deck.ps1", "uninstall-pc-deck.ps1")) {
    $src = Join-Path $Root "scripts\$scriptName"
    if (Test-Path $src) {
        Copy-Item $src (Join-Path $ScriptsOut $scriptName) -Force
    }
}

foreach ($doc in @("README.md", "LICENSE", "THIRD_PARTY_NOTICES.md")) {
    $src = Join-Path $Root $doc
    if (Test-Path $src) {
        Copy-Item $src (Join-Path $OutDir $doc) -Force
    }
}

$PrivacySrc = Join-Path $Root "docs\PRIVACY_POLICY.md"
if (Test-Path $PrivacySrc) {
    $DocsOut = Join-Path $OutDir "docs"
    New-Item -ItemType Directory -Force -Path $DocsOut | Out-Null
    Copy-Item $PrivacySrc (Join-Path $DocsOut "PRIVACY_POLICY.md") -Force
}

$OAuthSrc = Join-Path $Root "server\oauth-app.json"
$OAuthOut = Join-Path $OutDir "oauth-app.json"
if ($ExcludeOAuthApp) {
    if (Test-Path $OAuthOut) { Remove-Item -Force $OAuthOut }
    Write-Host "  - oauth-app.json excluded (-ExcludeOAuthApp)" -ForegroundColor DarkGray
} elseif (Test-Path $OAuthSrc) {
    Copy-Item $OAuthSrc $OAuthOut -Force
    Write-Host "  + Bundled oauth-app.json (1-click Google Calendar login enabled)" -ForegroundColor Green
} else {
    Write-Host "  - oauth-app.json not found (users can still connect via iCal / GAS / own OAuth JSON)" -ForegroundColor DarkGray
}

# Clean ASCII double-click launchers for end users (handles spaces, quotes, and Japanese folder names safely)
$AdminBat = @'
@echo off
set "DIR=%~dp0"
if "%DIR:~-1%"=="\" set "DIR=%DIR:~0,-1%"
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath ($env:DIR + '\SideCockpit.exe') -WorkingDirectory $env:DIR -Verb RunAs"
'@
Set-Content -Path (Join-Path $OutDir "start-sidecockpit-admin.bat") -Value $AdminBat -Encoding Ascii

$NormalBat = @'
@echo off
set "DIR=%~dp0"
if "%DIR:~-1%"=="\" set "DIR=%DIR:~0,-1%"
start "" /D "%DIR%" "%DIR%\SideCockpit.exe"
'@
Set-Content -Path (Join-Path $OutDir "start-sidecockpit.bat") -Value $NormalBat -Encoding Ascii

$InstallBat = @'
@echo off
chcp 65001 > nul
set "DIR=%~dp0"
if "%DIR:~-1%"=="\" set "DIR=%DIR:~0,-1%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%DIR%\scripts\install-pc-deck.ps1"
pause
'@
Set-Content -Path (Join-Path $OutDir "install-sidecockpit.bat") -Value $InstallBat -Encoding Ascii

# Plain Japanese quick-start guide inside root folder (UTF-8 BOM for Windows Notepad)
$QuickStartTxt = @"
============================================================
  SideCockpit v$Version - はじめに（かんたん使い方ガイド）
============================================================

【1. おすすめ：ワンクリックでPCへインストール】
  1) 「install-sidecockpit.bat」をダブルクリックします。
  2) 管理者権限の許可（はい）を押すと、以下が自動で完了します：
     - PC本体（%LocalAppData%\SideCockpit）への配置
     - デスクトップ & スタートメニューへショートカット登録
     - Windows ファイアウォール通信許可（TCP 5123）
     - Windows起動時の自動起動（UAC確認なし）設定
  3) 起動後、自動でブラウザに「セットアップウィザード（iPad QR / OBS / Discord）」が開きます。

【2. インストールせずこのフォルダから直接起動したい場合】
  - おすすめ（CPU温度表示・通信自動許可）：
      「start-sidecockpit-admin.bat」をダブルクリック
  - 通常権限で起動：
      「start-sidecockpit.bat」または「SideCockpit.exe」をダブルクリック

【3. iPad との接続（フルスクリーンアプリ化）】
  1) PCと同じ Wi-Fi に繋いだ iPad のカメラで QRコードを読み取ります。
  2) Safari の共有ボタン（□↑）→「ホーム画面に追加」を押すと、
     アドレスバーなしの全画面リモコンとして使えます。

【Windows 保護（SmartScreen）の警告が出たとき】
  個人制作アプリで電子署名がないため、初回のみ警告が出ることがあります。
  「詳細情報」→「実行」をクリックして起動してください。
  （設定画面 →「情報・システム」から GitHub Releases 自動更新も利用できます）
============================================================
"@
$GuidePath = Join-Path $OutDir "はじめに（使い方）.txt"
[System.IO.File]::WriteAllText($GuidePath, $QuickStartTxt, [System.Text.UTF8Encoding]::new($true))

# 5. Create ZIP archive & SHA-256 checksum
Write-Host "[5/6] Creating ZIP archive and SHA-256 checksum..." -ForegroundColor Yellow
Compress-Archive -Path $OutDir -DestinationPath $ZipPath -CompressionLevel Optimal
$Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash
Set-Content -Path $ShaPath -Value "$Hash  $PackageName.zip" -Encoding Ascii

# 6. Build standalone Windows GUI Setup Installer (.exe) embedding the ZIP payload
Write-Host "[6/6] Building standalone GUI Installer (.exe)..." -ForegroundColor Yellow
if (Test-Path $SetupExePath) { Remove-Item -Force $SetupExePath }
if (Test-Path $SetupShaPath) { Remove-Item -Force $SetupShaPath }

$CscPath = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$SetupSrc = Join-Path $Root "installer\SetupApp\Program.cs"
$IconPath = Join-Path $Root "server\app.ico"
$MetaSrc = Join-Path $DistRoot "_SetupAssemblyInfo.cs"

if ((Test-Path $CscPath) -and (Test-Path $SetupSrc)) {
    @"
using System.Reflection;
[assembly: AssemblyTitle("SideCockpit Setup")]
[assembly: AssemblyProduct("SideCockpit")]
[assembly: AssemblyCompany("SideCockpit")]
[assembly: AssemblyVersion("$NumericVersion.0")]
[assembly: AssemblyFileVersion("$NumericVersion.0")]
"@ | Set-Content -Path $MetaSrc -Encoding UTF8

    $cscArgs = @(
        "/nologo",
        "/target:winexe",
        "/platform:x64",
        "/optimize+",
        "/out:$SetupExePath",
        "/resource:$ZipPath,PCDeckPayload.zip",
        "/reference:System.dll",
        "/reference:System.Core.dll",
        "/reference:System.Drawing.dll",
        "/reference:System.Windows.Forms.dll",
        "/reference:System.IO.Compression.dll",
        "/reference:System.IO.Compression.FileSystem.dll",
        "/reference:Microsoft.CSharp.dll"
    )
    if (Test-Path $IconPath) { $cscArgs += "/win32icon:$IconPath" }
    $cscArgs += $SetupSrc
    $cscArgs += $MetaSrc

    & $CscPath @cscArgs
    $cscExit = $LASTEXITCODE
    Remove-Item -Force $MetaSrc -ErrorAction SilentlyContinue
    if ($cscExit -ne 0) { throw "Setup .exe compilation failed." }

    $SetupHash = (Get-FileHash -Path $SetupExePath -Algorithm SHA256).Hash
    Set-Content -Path $SetupShaPath -Value "$SetupHash  $SetupExeName" -Encoding Ascii
    $SetupSizeMb = [Math]::Round((Get-Item $SetupExePath).Length / 1MB, 1)
}

$SizeMb = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host ""
Write-Host "[SideCockpit Release] Done!" -ForegroundColor Green
Write-Host "  Installer EXE: $SetupExePath ($SetupSizeMb MB)"
Write-Host "  EXE SHA256:    $SetupHash"
Write-Host "  Portable ZIP:  $ZipPath ($SizeMb MB)"
Write-Host "  ZIP SHA256:    $Hash"
