using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace IpadPcServer.Services;

/// <summary>
/// Native Windows desktop window hosting the SideCockpit Web UI via Microsoft Edge WebView2.
/// Closing the window hides it to the system tray so iPad/sub-monitor connections stay alive.
/// </summary>
public sealed class MainWindowForm : Form
{
    private const int DwmwaUseImmersiveDarkMode = 20;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly int _port;
    private readonly Action<string> _fallbackOpenBrowser;
    private readonly WebView2 _webView;
    private bool _initialized;
    private bool _initializing;
    private string _pendingUrl;

    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public bool AllowClose { get; set; }

    public MainWindowForm(int port, Icon? appIcon, Action<string> fallbackOpenBrowser)
    {
        _port = port;
        _fallbackOpenBrowser = fallbackOpenBrowser;
        _pendingUrl = $"http://localhost:{port}/";

        Text = "SideCockpit";
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1320, 840);
        MinimumSize = new Size(920, 600);
        BackColor = Color.FromArgb(11, 13, 17);
        if (appIcon is not null)
        {
            Icon = (Icon)appIcon.Clone();
        }

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(11, 13, 17)
        };
        Controls.Add(_webView);

        HandleCreated += (_, _) => ApplyDarkTitleBar();
        Shown += async (_, _) => await EnsureWebViewInitializedAsync();
        FormClosing += (_, e) =>
        {
            if (!AllowClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
            }
        };
    }

    public void ShowAndNavigate(string? url = null)
    {
        if (!string.IsNullOrWhiteSpace(url))
        {
            _pendingUrl = url;
        }

        if (!Visible)
        {
            Show();
        }
        if (WindowState == FormWindowState.Minimized)
        {
            WindowState = FormWindowState.Normal;
        }
        Activate();

        if (_initialized && _webView.CoreWebView2 is not null && !string.IsNullOrWhiteSpace(url))
        {
            try
            {
                if (!string.Equals(_webView.Source?.ToString(), url, StringComparison.OrdinalIgnoreCase))
                {
                    _webView.CoreWebView2.Navigate(url);
                }
            }
            catch { }
        }
        else if (!_initialized && !_initializing)
        {
            _ = EnsureWebViewInitializedAsync();
        }
    }

    private async Task EnsureWebViewInitializedAsync()
    {
        if (_initialized || _initializing || IsDisposed) return;
        _initializing = true;
        try
        {
            string userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SideCockpit",
                "WebView2");
            Directory.CreateDirectory(userDataFolder);

            var env = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: userDataFolder);

            if (IsDisposed) return;

            await _webView.EnsureCoreWebView2Async(env);
            if (IsDisposed || _webView.CoreWebView2 is null) return;

            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;

            _webView.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                if (!string.IsNullOrWhiteSpace(e.Uri) && !IsLocalAppUrl(e.Uri))
                {
                    e.Handled = true;
                    _fallbackOpenBrowser(e.Uri);
                }
            };

            _initialized = true;
            await WaitForLocalServerReadyAsync();
            if (!IsDisposed && _webView.CoreWebView2 is not null)
            {
                _webView.CoreWebView2.Navigate(_pendingUrl);
            }
        }
        catch (Exception ex)
        {
            try
            {
                string logDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SideCockpit");
                Directory.CreateDirectory(logDir);
                File.WriteAllText(Path.Combine(logDir, "webview2-error.log"), $"{DateTimeOffset.Now:O}\n{ex}");
            }
            catch { }

            // Fallback to default browser if WebView2 runtime is unavailable
            try
            {
                Hide();
                _fallbackOpenBrowser(_pendingUrl);
            }
            catch { }
        }
        finally
        {
            _initializing = false;
        }
    }

    private async Task WaitForLocalServerReadyAsync()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(400) };
        string probeUrl = $"http://localhost:{_port}/";
        for (int i = 0; i < 20; i++)
        {
            if (IsDisposed) return;
            try
            {
                using var res = await http.GetAsync(probeUrl);
                if ((int)res.StatusCode < 500) return;
            }
            catch { }
            await Task.Delay(150);
        }
    }

    private bool IsLocalAppUrl(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var parsed)) return false;
        return (parsed.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
                || parsed.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase))
               && parsed.Port == _port;
    }

    private void ApplyDarkTitleBar()
    {
        try
        {
            int useDark = 1;
            _ = DwmSetWindowAttribute(Handle, DwmwaUseImmersiveDarkMode, ref useDark, Marshal.SizeOf<int>());
        }
        catch { }
    }
}
