using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Security.Principal;
using Microsoft.Win32;

namespace IpadPcServer.Services;

public sealed record WolAdapterInfoDto(
    string Name,
    string Description,
    string MacAddress,
    bool IsEthernet,
    bool? WolMagicPacketEnabled
);

public sealed record StartupWolStatusDto(
    bool IsAdmin,
    bool AdminAutoStartEnabled,
    bool RegistryAutoStartEnabled,
    bool? FastStartupEnabled,
    List<WolAdapterInfoDto> Adapters,
    bool ReadyForWol,
    string Summary,
    bool FirewallAllowed = false
);

/// <summary>
/// Manages Windows startup registration (UAC-free Admin Scheduled Task & Registry Run)
/// and locale-independent Wake-on-LAN diagnostics/configuration.
/// </summary>
public sealed class StartupWolService
{
    public const string AdminTaskName = "SideCockpit AutoStart (Admin)";
    private const string RunRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "SideCockpitServer";
    private const string PowerRegPath = @"SYSTEM\CurrentControlSet\Control\Session Manager\Power";
    private const string NicClassRegPath = @"SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}";

    public static string GetCurrentInteractiveUser()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            if (!string.IsNullOrWhiteSpace(identity.Name))
                return identity.Name;
        }
        catch { }

        return string.IsNullOrWhiteSpace(Environment.UserDomainName)
            ? Environment.UserName
            : $"{Environment.UserDomainName}\\{Environment.UserName}";
    }

    public static bool IsRegistryStartupEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: false);
            return key?.GetValue(RunValueName) is string s && !string.IsNullOrWhiteSpace(s);
        }
        catch { return false; }
    }

    public static void SetRegistryStartup(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true);
            if (key is null) return;
            if (enabled)
            {
                string? exePath = Environment.ProcessPath;
                if (!string.IsNullOrWhiteSpace(exePath))
                    key.SetValue(RunValueName, $"\"{exePath}\"");
            }
            else
            {
                key.DeleteValue(RunValueName, throwOnMissingValue: false);
            }
        }
        catch { }
    }

    public static bool IsAdminTaskStartupEnabled()
    {
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "schtasks.exe",
                Arguments = $"/Query /TN \"{AdminTaskName}\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc is null) return false;
            if (!proc.WaitForExit(3500))
            {
                try { proc.Kill(); } catch { }
                return false;
            }
            return proc.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    public static (bool ok, string message) SetAdminTaskStartup(bool enabled)
    {
        try
        {
            bool needElevate = !TrayHost.IsAdministrator();
            string targetUser = GetCurrentInteractiveUser();
            string exePath = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "SideCockpit.exe");
            string workDir = Path.GetDirectoryName(exePath) ?? AppContext.BaseDirectory;

            if (enabled)
            {
                // Clean up HKCU registry startup to avoid double-launching at login
                SetRegistryStartup(false);

                string safeExe = exePath.Replace("'", "''");
                string safeDir = workDir.Replace("'", "''");
                string safeUser = targetUser.Replace("'", "''");
                string safeTask = AdminTaskName.Replace("'", "''");

                string psScript =
                    $"$ErrorActionPreference='Stop'; " +
                    $"Unregister-ScheduledTask -TaskName '{safeTask}' -Confirm:$false -ErrorAction SilentlyContinue; " +
                    $"$a = New-ScheduledTaskAction -Execute '\"{safeExe}\"' -WorkingDirectory '{safeDir}'; " +
                    $"$t = New-ScheduledTaskTrigger -AtLogOn -User '{safeUser}'; " +
                    $"$p = New-ScheduledTaskPrincipal -UserId '{safeUser}' -LogonType Interactive -RunLevel Highest; " +
                    $"$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1); " +
                    $"Register-ScheduledTask -TaskName '{safeTask}' -Action $a -Trigger $t -Principal $p -Settings $s -Description 'Starts SideCockpit in System Tray with Admin privileges (no UAC prompt).' | Out-Null";

                int code = RunPowerShell(psScript, needElevate);
                if (code == 0 && IsAdminTaskStartupEnabled())
                    return (true, "管理者自動起動（UACなし）を登録しました");

                return (false, "管理者自動起動の登録を完了できませんでした（UAC 許可が必要です）");
            }
            else
            {
                SetRegistryStartup(false);
                if (!IsAdminTaskStartupEnabled())
                    return (true, "自動起動を解除しました");

                string safeTask = AdminTaskName.Replace("'", "''");
                string psScript = $"Unregister-ScheduledTask -TaskName '{safeTask}' -Confirm:$false -ErrorAction SilentlyContinue";
                int code = RunPowerShell(psScript, needElevate);
                return code == 0
                    ? (true, "管理者自動起動を解除しました")
                    : (false, "管理者自動起動の解除を完了できませんでした（UAC 許可が必要です）");
            }
        }
        catch (Exception ex)
        {
            return (false, $"自動起動設定に失敗しました: {ex.Message}");
        }
    }

    public static bool? IsFastStartupEnabled()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(PowerRegPath, writable: false);
            object? val = key?.GetValue("HiberbootEnabled");
            if (val is int i) return i != 0;
            if (val is string s && int.TryParse(s, out int parsed)) return parsed != 0;
        }
        catch { }
        return null;
    }

    public static List<WolAdapterInfoDto> GetWolAdapterDiagnostics()
    {
        var list = new List<WolAdapterInfoDto>();
        try
        {
            var nicWolMap = ReadNicWolRegistryMap();
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                if (nic.NetworkInterfaceType is not (NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211)) continue;
                if (nic.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("WSL", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Hyper-V", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Tailscale", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Loopback", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Packet Scheduler", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("LightWeight Filter", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("WFP ", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Filter-", StringComparison.OrdinalIgnoreCase))
                    continue;

                byte[] macBytes = nic.GetPhysicalAddress().GetAddressBytes();
                if (macBytes.Length != 6) continue;
                string mac = string.Join(":", macBytes.Select(b => b.ToString("X2")));

                bool? wolEnabled = null;
                if (!string.IsNullOrWhiteSpace(nic.Id) && nicWolMap.TryGetValue(nic.Id.Trim(), out bool? found))
                    wolEnabled = found;

                list.Add(new WolAdapterInfoDto(
                    Name: nic.Name,
                    Description: nic.Description,
                    MacAddress: mac,
                    IsEthernet: nic.NetworkInterfaceType == NetworkInterfaceType.Ethernet,
                    WolMagicPacketEnabled: wolEnabled
                ));
            }
        }
        catch { }

        return list
            .GroupBy(a => a.MacAddress, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.OrderByDescending(a => a.WolMagicPacketEnabled.HasValue).ThenBy(a => a.Name.Length).First())
            .OrderByDescending(a => a.IsEthernet)
            .ThenBy(a => a.Name)
            .ToList();
    }

    private static Dictionary<string, bool?> ReadNicWolRegistryMap()
    {
        var map = new Dictionary<string, bool?>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using var root = Registry.LocalMachine.OpenSubKey(NicClassRegPath, writable: false);
            if (root is null) return map;

            foreach (string subName in root.GetSubKeyNames())
            {
                if (subName.Length != 4 || !subName.All(char.IsAsciiDigit)) continue;
                try
                {
                    using var sub = root.OpenSubKey(subName, writable: false);
                    if (sub is null) continue;
                    string? guid = sub.GetValue("NetCfgInstanceId") as string;
                    if (string.IsNullOrWhiteSpace(guid)) continue;

                    object? magicVal = sub.GetValue("*WakeOnMagicPacket");
                    if (magicVal is string strVal)
                    {
                        map[guid.Trim()] = strVal == "1";
                    }
                    else if (magicVal is int intVal)
                    {
                        map[guid.Trim()] = intVal != 0;
                    }
                }
                catch { }
            }
        }
        catch { }
        return map;
    }

    public static bool IsFirewallRuleAllowed(int port)
    {
        try
        {
            string ruleName = TrayHost.GetFirewallRuleName(port);
            var psi = new ProcessStartInfo
            {
                FileName = "netsh.exe",
                Arguments = $"advfirewall firewall show rule name=\"{ruleName}\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc is null) return false;
            if (!proc.WaitForExit(3500))
            {
                try { proc.Kill(); } catch { }
                return false;
            }
            return proc.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    public static (bool ok, string message) EnableFirewallRule(int port)
    {
        try
        {
            if (TrayHost.IsAdministrator())
            {
                bool ok = TrayHost.EnsureFirewallRuleSilent(port);
                return ok
                    ? (true, $"ポート {port} のファイアウォール通信を許可しました")
                    : (false, "ファイアウォール設定を変更できませんでした");
            }

            string ruleName = TrayHost.GetFirewallRuleName(port);
            string? exePath = Environment.ProcessPath;
            string escapedExe = (exePath ?? "").Replace("'", "''");
            string escapedRule = ruleName.Replace("'", "''");

            string psScript =
                $"netsh advfirewall firewall delete rule name='{escapedRule}' | Out-Null; " +
                (!string.IsNullOrEmpty(exePath) ? $"netsh advfirewall firewall delete rule name=all dir=in program='{escapedExe}' | Out-Null; " : "") +
                $"netsh advfirewall firewall add rule name='{escapedRule}' dir=in action=allow protocol=TCP localport={port} remoteip=localsubnet,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,100.64.0.0/10 profile=private,public";

            int code = RunPowerShell(psScript, elevated: true);
            if (code == 0)
                return (true, $"ポート {port} のファイアウォール通信を許可しました。iPad から接続できます");
            return (false, "管理者権限の確認 (UAC) がキャンセルされたか、設定に失敗しました");
        }
        catch (Exception ex)
        {
            return (false, $"ファイアウォール設定に失敗しました: {ex.Message}");
        }
    }

    public static StartupWolStatusDto GetDiagnosticsSnapshot(int port = 5123)
    {
        bool isAdmin = TrayHost.IsAdministrator();
        bool adminAuto = IsAdminTaskStartupEnabled();
        bool regAuto = IsRegistryStartupEnabled();
        bool? fastStartup = IsFastStartupEnabled();
        bool firewallAllowed = IsFirewallRuleAllowed(port);
        var adapters = GetWolAdapterDiagnostics();

        bool hasEnabledEthernet = adapters.Any(a => a.IsEthernet && a.WolMagicPacketEnabled == true);
        bool hasAnyWolEnabled = adapters.Any(a => a.WolMagicPacketEnabled == true);
        bool fastStartupOff = fastStartup == false;
        bool ready = (hasEnabledEthernet || hasAnyWolEnabled) && fastStartupOff;

        string summary = ready
            ? "Windows 側の Wake-on-LAN 設定は準備完了です（マザーボード BIOS の Wake on LAN も有効にしてください）"
            : fastStartup == true
                ? "Windows の「高速スタートアップ」が ON のため、シャットダウン状態からの WoL が失敗する可能性があります"
                : !hasAnyWolEnabled
                    ? "ネットワークアダプタの Magic Packet 起動が未有効です（下のボタンから一括設定できます）"
                    : "一部設定を確認してください";

        return new StartupWolStatusDto(
            IsAdmin: isAdmin,
            AdminAutoStartEnabled: adminAuto,
            RegistryAutoStartEnabled: regAuto,
            FastStartupEnabled: fastStartup,
            Adapters: adapters,
            ReadyForWol: ready,
            Summary: summary,
            FirewallAllowed: firewallAllowed
        );
    }

    public static (bool ok, string message) EnableWolAndDisableFastStartup()
    {
        try
        {
            bool needElevate = !TrayHost.IsAdministrator();
            const string psScript =
                "$ErrorActionPreference='Continue'; " +
                "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Type DWord -Value 0 -ErrorAction SilentlyContinue; " +
                "$adapters = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.PhysicalMediaType -notlike '*Unspecified*' -and $_.InterfaceDescription -notlike '*Virtual*' -and $_.InterfaceDescription -notlike '*Tailscale*' -and $_.InterfaceDescription -notlike '*Hyper-V*' }; " +
                "foreach ($a in $adapters) { " +
                "  try { Enable-NetAdapterPowerManagement -Name $a.Name -WakeOnMagicPacket -NoRestart -ErrorAction SilentlyContinue } catch {}; " +
                "  foreach ($kw in @('*WakeOnMagicPacket','ShutdownWakeOnLan','S5WakeOnLan','WakeOnMagicPacketFromS5','WakeFromShutdown')) { " +
                "    try { $p = Get-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $kw -ErrorAction SilentlyContinue; if ($p) { Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $kw -RegistryValue 1 -NoRestart -ErrorAction SilentlyContinue } } catch {} " +
                "  } " +
                "}";

            int code = RunPowerShell(psScript, needElevate);
            if (code == 0)
                return (true, "Wake-on-LAN の有効化と Windows 高速スタートアップ OFF を適用しました");

            return (false, $"WoL 設定を完了できませんでした（終了コード: {code}）。管理者許可をご確認ください。");
        }
        catch (Exception ex)
        {
            return (false, $"WoL 設定に失敗しました: {ex.Message}");
        }
    }

    private static int RunPowerShell(string script, bool elevated)
    {
        string encoded = Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(script));
        var psi = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = $"-NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded}",
            UseShellExecute = elevated,
            CreateNoWindow = !elevated,
            WindowStyle = ProcessWindowStyle.Hidden
        };
        if (elevated) psi.Verb = "runas";

        using var proc = Process.Start(psi);
        if (proc is null) return -1;
        if (!proc.WaitForExit(20000))
        {
            try { proc.Kill(); } catch { }
            return -2;
        }
        return proc.ExitCode;
    }
}
