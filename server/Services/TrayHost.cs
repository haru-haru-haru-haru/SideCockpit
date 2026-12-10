using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Reflection;
using System.Security.Principal;
using System.Windows.Forms;
using Microsoft.Win32;

namespace IpadPcServer.Services;

/// <summary>
/// Hosts a native Windows System Tray icon (NotifyIcon) on a dedicated STA UI thread so
/// SideCockpit runs silently in the background without a console window.
/// </summary>
public static class TrayHost
{
    private const string RunRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "SideCockpitServer";
    private static NotifyIcon? _activeNotifyIcon;
    private static ContextMenuStrip? _activeMenu;

    public static void Start(
        IHostApplicationLifetime lifetime,
        int port,
        Func<string> getPrimaryLanUrl,
        bool isFirstRun = false)
    {
        var thread = new Thread(() =>
        {
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                using var icon = CreateTrayIcon();
                using var menu = new ContextMenuStrip();
                bool isAdmin = IsAdministrator();
                string appVer = GetAppVersion();

                var titleItem = new ToolStripMenuItem(isAdmin
                    ? $"SideCockpit v{appVer} (管理者・実行中)"
                    : $"SideCockpit v{appVer} (実行中)")
                {
                    Enabled = false
                };
                menu.Items.Add(titleItem);
                menu.Items.Add(new ToolStripSeparator());

                using var mainWindow = new MainWindowForm(port, icon, OpenUrl);

                var showWindowItem = new ToolStripMenuItem("SideCockpit ウィンドウを開く")
                {
                    Font = new Font(menu.Font, FontStyle.Bold)
                };
                showWindowItem.Click += (_, _) => mainWindow.ShowAndNavigate();
                menu.Items.Add(showWindowItem);

                var openItem = new ToolStripMenuItem($"ブラウザで開く (localhost:{port})");
                openItem.Click += (_, _) => OpenUrl($"http://localhost:{port}");
                menu.Items.Add(openItem);

                var copyUrlItem = new ToolStripMenuItem("接続URLをコピー (iPad / サブ画面)");
                copyUrlItem.Click += (_, _) =>
                {
                    try
                    {
                        string url = getPrimaryLanUrl();
                        Clipboard.SetText(url);
                    }
                    catch { }
                };
                menu.Items.Add(copyUrlItem);

                NotifyIcon? notifyIconRef = null;
                var firewallItem = new ToolStripMenuItem($"ファイアウォール許可（TCP {port}）");
                firewallItem.Click += (_, _) =>
                {
                    Task.Run(() => ConfigureFirewallInteractive(port, notifyIconRef));
                };
                menu.Items.Add(firewallItem);

                menu.Items.Add(new ToolStripSeparator());

                var adminAutoStartItem = new ToolStripMenuItem("Windows 起動時に自動起動（管理者・UACなし・おすすめ）")
                {
                    Checked = StartupWolService.IsAdminTaskStartupEnabled()
                };
                var normalAutoStartItem = new ToolStripMenuItem("Windows 起動時に自動起動（通常権限）")
                {
                    Checked = StartupWolService.IsRegistryStartupEnabled()
                };

                adminAutoStartItem.Click += (_, _) =>
                {
                    bool targetState = !adminAutoStartItem.Checked;
                    Task.Run(() =>
                    {
                        var (ok, msg) = StartupWolService.SetAdminTaskStartup(targetState);
                        try
                        {
                            menu.BeginInvoke(() =>
                            {
                                adminAutoStartItem.Checked = StartupWolService.IsAdminTaskStartupEnabled();
                                normalAutoStartItem.Checked = StartupWolService.IsRegistryStartupEnabled();
                            });
                            notifyIconRef?.ShowBalloonTip(3500, "SideCockpit", msg, ok ? ToolTipIcon.Info : ToolTipIcon.Warning);
                        }
                        catch { }
                    });
                };

                normalAutoStartItem.Click += (_, _) =>
                {
                    bool targetState = !normalAutoStartItem.Checked;
                    if (targetState && StartupWolService.IsAdminTaskStartupEnabled())
                    {
                        _ = StartupWolService.SetAdminTaskStartup(false);
                    }
                    StartupWolService.SetRegistryStartup(targetState);
                    adminAutoStartItem.Checked = StartupWolService.IsAdminTaskStartupEnabled();
                    normalAutoStartItem.Checked = StartupWolService.IsRegistryStartupEnabled();
                };

                menu.Items.Add(adminAutoStartItem);
                menu.Items.Add(normalAutoStartItem);

                if (!isAdmin)
                {
                    var elevateItem = new ToolStripMenuItem("管理者権限で再起動（CPU温度表示）");
                    elevateItem.Click += (_, _) => _ = RelaunchAsAdmin(lifetime);
                    menu.Items.Add(elevateItem);
                }

                menu.Items.Add(new ToolStripSeparator());

                var exitItem = new ToolStripMenuItem("SideCockpit を終了");
                exitItem.Click += (_, _) => lifetime.StopApplication();
                menu.Items.Add(exitItem);

                using var notifyIcon = new NotifyIcon
                {
                    Icon = icon,
                    Text = $"SideCockpit v{appVer} — PC コックピット HUD (:{port})",
                    ContextMenuStrip = menu,
                    Visible = true
                };
                notifyIconRef = notifyIcon;
                _activeNotifyIcon = notifyIcon;
                _activeMenu = menu;

                notifyIcon.MouseClick += (_, e) =>
                {
                    if (e.Button == MouseButtons.Left)
                    {
                        mainWindow.ShowAndNavigate();
                    }
                };
                notifyIcon.DoubleClick += (_, _) => mainWindow.ShowAndNavigate();
                notifyIcon.BalloonTipClicked += (_, _) => mainWindow.ShowAndNavigate($"http://localhost:{port}/?setup=1");

                string initialUrl = isFirstRun
                    ? $"http://localhost:{port}/?setup=1"
                    : $"http://localhost:{port}/";
                mainWindow.ShowAndNavigate(initialUrl);

                if (isFirstRun)
                {
                    notifyIcon.ShowBalloonTip(
                        5000,
                        "SideCockpit 初回セットアップ",
                        "ウィンドウが開きました。iPad の QR 接続や OBS・Discord を順に設定できます！",
                        ToolTipIcon.Info);
                }

                using var stopReg = lifetime.ApplicationStopping.Register(() =>
                {
                    try
                    {
                        _activeNotifyIcon = null;
                        _activeMenu = null;
                        notifyIcon.Visible = false;
                        if (!mainWindow.IsDisposed)
                        {
                            mainWindow.BeginInvoke(() =>
                            {
                                mainWindow.AllowClose = true;
                                mainWindow.Close();
                                Application.ExitThread();
                            });
                        }
                        else
                        {
                            Application.ExitThread();
                        }
                    }
                    catch { }
                });

                Application.Run();
            }
            catch
            {
                // Gracefully ignore tray creation failure in headless/non-interactive sessions
            }
        })
        {
            IsBackground = true,
            Name = "PCDeckTrayUI"
        };

        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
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

    public static string GetAppVersion()
    {
        var ver = Assembly.GetExecutingAssembly().GetName().Version;
        return ver is not null ? $"{ver.Major}.{ver.Minor}.{ver.Build}" : "1.0.0";
    }

    public static bool IsAdministrator()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        }
        catch { return false; }
    }

    public static void ShowBalloonNotification(string title, string message, ToolTipIcon icon = ToolTipIcon.Info, int timeoutMs = 4500)
    {
        try
        {
            var ni = _activeNotifyIcon;
            var menu = _activeMenu;
            if (ni is null || menu is null || menu.IsDisposed) return;
            menu.BeginInvoke(() =>
            {
                try
                {
                    ni.ShowBalloonTip(timeoutMs, title, message, icon);
                }
                catch { }
            });
        }
        catch { }
    }

    public static (bool Ok, string Message) RelaunchAsAdmin(IHostApplicationLifetime lifetime)
    {
        try
        {
            if (IsAdministrator())
                return (true, "すでに管理者権限で実行されています");

            string? exePath = Environment.ProcessPath;
            if (string.IsNullOrEmpty(exePath))
                return (false, "実行ファイルパスを取得できませんでした");

            if (!AppUpdateService.IsRunningPackagedExe(exePath, AppContext.BaseDirectory))
                return (false, "開発環境 (dotnet run) からは権限昇格再起動できません。start-pc-deck-admin.bat を使用してください");

            Process.Start(new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = "--restarting",
                UseShellExecute = true,
                Verb = "runas"
            });

            _ = Task.Run(async () =>
            {
                await Task.Delay(350);
                lifetime.StopApplication();
            });
            return (true, "UAC 確認後に管理者権限で再起動します");
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return (false, "管理者権限の確認 (UAC) がキャンセルされました");
        }
        catch (Exception ex)
        {
            return (false, $"管理者権限での再起動に失敗しました: {ex.Message}");
        }
    }

    public static string GetFirewallRuleName(int port) => $"SideCockpit Controller (TCP {port})";

    /// <summary>
    /// Silently ensures the inbound Windows Firewall allow rule exists (and removes auto-generated Block rules) when running elevated.
    /// </summary>
    public static bool EnsureFirewallRuleSilent(int port)
    {
        if (!IsAdministrator()) return false;
        try
        {
            string ruleName = GetFirewallRuleName(port);
            // Remove any auto-generated Windows Defender Block rule for IpadPcServer.exe that would override our Allow rule
            string? exePath = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exePath))
            {
                RunNetsh($"advfirewall firewall delete rule name=all dir=in program=\"{exePath}\"", elevated: false);
            }

            if (RunNetsh($"advfirewall firewall show rule name=\"{ruleName}\"", elevated: false) == 0)
                return true;

            int addCode = RunNetsh(
                $"advfirewall firewall add rule name=\"{ruleName}\" dir=in action=allow protocol=TCP localport={port} remoteip=localsubnet,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,100.64.0.0/10 profile=private,public",
                elevated: false);
            return addCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private static void ConfigureFirewallInteractive(int port, NotifyIcon? notifyIcon)
    {
        try
        {
            string ruleName = GetFirewallRuleName(port);
            bool needElevate = !IsAdministrator();
            string? exePath = Environment.ProcessPath;

            // Run delete-block + delete-duplicate + add-allow atomically in one elevated PowerShell/cmd invocation
            string psScript =
                $"netsh advfirewall firewall delete rule name=\"{ruleName}\" | Out-Null; " +
                (!string.IsNullOrEmpty(exePath) ? $"netsh advfirewall firewall delete rule name=all dir=in program=\"{exePath}\" | Out-Null; " : "") +
                $"netsh advfirewall firewall add rule name=\"{ruleName}\" dir=in action=allow protocol=TCP localport={port} remoteip=localsubnet,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,100.64.0.0/10 profile=private,public";

            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = $"-NoProfile -ExecutionPolicy Bypass -Command \"{psScript.Replace("\"", "\\\"")}\"",
                UseShellExecute = needElevate,
                CreateNoWindow = !needElevate,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            if (needElevate) psi.Verb = "runas";

            using var proc = Process.Start(psi);
            int exitCode = -1;
            if (proc is not null && proc.WaitForExit(15000))
                exitCode = proc.ExitCode;

            if (exitCode == 0)
            {
                notifyIcon?.ShowBalloonTip(
                    3500,
                    "SideCockpit",
                    $"Windows ファイアウォールでポート {port} を許可しました。iPad から接続できます。",
                    ToolTipIcon.Info);
            }
            else
            {
                MessageBox.Show(
                    $"ファイアウォール設定を完了できませんでした（終了コード: {exitCode}）。\n管理者権限で SideCockpit を再起動するか、scripts\\setup-firewall.ps1 を実行してください。",
                    "SideCockpit",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
            }
        }
        catch
        {
            // User likely cancelled UAC prompt
        }
    }

    private static int RunNetsh(string arguments, bool elevated)
    {
        var psi = new ProcessStartInfo
        {
            FileName = "netsh.exe",
            Arguments = arguments,
            UseShellExecute = elevated,
            CreateNoWindow = !elevated,
            WindowStyle = ProcessWindowStyle.Hidden
        };
        if (elevated)
        {
            psi.Verb = "runas";
        }
        using var proc = Process.Start(psi);
        if (proc is null) return -1;
        if (!proc.WaitForExit(15000))
        {
            try { proc.Kill(); } catch { }
            return -2;
        }
        return proc.ExitCode;
    }

    private static void OpenUrl(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        }
        catch { }
    }

    private static Icon CreateTrayIcon()
    {
        try
        {
            string? exePath = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath))
            {
                var extracted = Icon.ExtractAssociatedIcon(exePath);
                if (extracted is not null)
                    return extracted;
            }
        }
        catch { }

        using var bmp = new Bitmap(32, 32);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);

        using var bgBrush = new LinearGradientBrush(new Rectangle(0, 0, 32, 32), Color.FromArgb(20, 26, 46), Color.FromArgb(46, 22, 78), 45f);
        g.FillEllipse(bgBrush, 1, 1, 30, 30);

        using var railPen = new Pen(Color.FromArgb(90, 255, 255, 255), 2.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawLine(railPen, 10, 8, 10, 24);
        g.DrawLine(railPen, 16, 8, 16, 24);
        g.DrawLine(railPen, 22, 8, 22, 24);

        using var cyanPen = new Pen(Color.FromArgb(56, 189, 248), 2.8f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        using var pinkPen = new Pen(Color.FromArgb(236, 72, 153), 2.8f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawLine(cyanPen, 10, 14, 10, 24);
        g.DrawLine(pinkPen, 16, 18, 16, 24);
        g.DrawLine(cyanPen, 22, 11, 22, 24);

        using var thumbBrush = new SolidBrush(Color.White);
        g.FillRectangle(thumbBrush, 7.5f, 12.5f, 5f, 3f);
        g.FillRectangle(thumbBrush, 13.5f, 16.5f, 5f, 3f);
        g.FillRectangle(thumbBrush, 19.5f, 9.5f, 5f, 3f);

        IntPtr hIcon = bmp.GetHicon();
        return (Icon)Icon.FromHandle(hIcon).Clone();
    }
}
