using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Reflection;
using System.Security.Principal;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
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

    public static void Start(
        IHostApplicationLifetime lifetime,
        int port,
        Func<string> getPrimaryLanUrl,
        bool isFirstRun = false)
    {
        _ = getPrimaryLanUrl;
        var thread = new Thread(() =>
        {
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                using var icon = CreateTrayIcon();
                string initialUrl = isFirstRun
                    ? $"http://localhost:{port}/?setup=1"
                    : $"http://localhost:{port}/";

                using var mainWindow = new MainWindowForm(port, icon, OpenUrl, initialUrl);
                mainWindow.FormClosed += (_, _) =>
                {
                    try { lifetime.StopApplication(); } catch { }
                };

                using var stopReg = lifetime.ApplicationStopping.Register(() =>
                {
                    try
                    {
                        if (!mainWindow.IsDisposed && mainWindow.IsHandleCreated)
                        {
                            mainWindow.BeginInvoke(() =>
                            {
                                mainWindow.AllowClose = true;
                                mainWindow.Close();
                            });
                        }
                        else
                        {
                            Application.ExitThread();
                        }
                    }
                    catch { }
                });

                Application.Run(mainWindow);
            }
            catch
            {
                // Gracefully ignore UI creation failure in headless/non-interactive sessions
            }
        })
        {
            IsBackground = true,
            Name = "SideCockpitDesktopUI"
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

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern IntPtr FindWindow(string? lpClassName, string? lpWindowName);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    public static bool BringExistingWindowToFront(int port)
    {
        try
        {
            IntPtr hwnd = FindWindow(null, "SideCockpit");
            if (hwnd != IntPtr.Zero)
            {
                const int SwRestore = 9;
                ShowWindow(hwnd, SwRestore);
                SetForegroundWindow(hwnd);
                return true;
            }
        }
        catch { }

        OpenUrl($"http://localhost:{port}/");
        return false;
    }

    public static void ShowBalloonNotification(string title, string message, ToolTipIcon icon = ToolTipIcon.Info, int timeoutMs = 4500)
    {
        // System tray notifications are disabled; UI feedback is shown inside the app.
        _ = (title, message, icon, timeoutMs);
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

    public static void OpenUrl(string url)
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

    /// <summary>
    /// Opens a native WebView2 window directly on https://companion-rust.facepunch.com/login
    /// with window.ReactNativeWebView.postMessage injected BEFORE document creation.
    /// Eliminates Chrome, port 3000, popup blockers, and redirect races.
    /// </summary>
    public static Task<string?> ShowRustPlusSteamLoginAsync(CancellationToken ct = default)
    {
        var tcs = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);

        var thread = new Thread(() =>
        {
            Form? form = null;
            try
            {
                Application.EnableVisualStyles();
                form = new Form
                {
                    Text = "SideCockpit — Rust+ Steam ログイン",
                    StartPosition = FormStartPosition.CenterScreen,
                    Size = new Size(560, 760),
                    MinimumSize = new Size(420, 560),
                    BackColor = Color.FromArgb(11, 13, 17),
                    TopMost = true
                };

                var wv = new WebView2
                {
                    Dock = DockStyle.Fill,
                    DefaultBackgroundColor = Color.FromArgb(11, 13, 17)
                };
                form.Controls.Add(wv);

                using var ctReg = ct.Register(() =>
                {
                    try
                    {
                        if (form is not null && !form.IsDisposed && form.IsHandleCreated)
                            form.BeginInvoke(() => form.Close());
                    }
                    catch { }
                });

                form.Shown += async (_, _) =>
                {
                    try
                    {
                        string userDataDir = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "SideCockpit",
                            "WebView2RustLogin");
                        Directory.CreateDirectory(userDataDir);
                        var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                        await wv.EnsureCoreWebView2Async(env);

                        // Inject ReactNativeWebView bridge BEFORE any page script runs!
                        await wv.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                            "window.ReactNativeWebView = { postMessage: function(m) { try { window.chrome.webview.postMessage(typeof m === 'string' ? m : JSON.stringify(m)); } catch(e) {} } };");

                        wv.CoreWebView2.WebMessageReceived += (_, e) =>
                        {
                            try
                            {
                                string msg = e.TryGetWebMessageAsString();
                                if (string.IsNullOrWhiteSpace(msg)) return;
                                using var doc = JsonDocument.Parse(msg);
                                string? tok = null;
                                if (doc.RootElement.TryGetProperty("Token", out var t1)) tok = t1.GetString();
                                else if (doc.RootElement.TryGetProperty("token", out var t2)) tok = t2.GetString();

                                if (!string.IsNullOrWhiteSpace(tok))
                                {
                                    tcs.TrySetResult(tok.Trim());
                                    form.BeginInvoke(() => form.Close());
                                }
                            }
                            catch { }
                        };

                        form.TopMost = false; // bring to front once, then allow normal window switching
                        wv.CoreWebView2.Navigate("https://companion-rust.facepunch.com/login");
                    }
                    catch
                    {
                        tcs.TrySetResult(null);
                        try { form.Close(); } catch { }
                    }
                };

                form.FormClosed += (_, _) =>
                {
                    tcs.TrySetResult(null);
                };

                Application.Run(form);
            }
            catch
            {
                tcs.TrySetResult(null);
            }
            finally
            {
                try { form?.Dispose(); } catch { }
            }
        })
        {
            IsBackground = true,
            Name = "SideCockpitRustLogin"
        };

        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return tcs.Task;
    }
}
