using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace IpadPcServer.Services;

public sealed record MonitorInfoDto(
    int Index,
    string Label,
    string DeviceName,
    bool IsPrimary,
    int Width,
    int Height,
    int X,
    int Y
);

public sealed record WindowInfoDto(
    string Hwnd,
    string Title,
    string ProcessName,
    int ProcessId,
    int MonitorIndex,
    bool IsMinimized,
    bool IsMaximized,
    bool IsForeground,
    string? IconUrl
);

public sealed record WindowsSnapshotDto(
    List<MonitorInfoDto> Monitors,
    List<WindowInfoDto> Windows
);

/// <summary>
/// Enumerates visible desktop windows across monitors and performs focus, minimize,
/// maximize, half-screen snap, monitor transfer, and graceful close actions via Win32 APIs.
/// </summary>
public sealed class WindowManagerService
{
    private const int GwlExStyle = -20;
    private const long WsExToolWindow = 0x00000080L;
    private const long WsExAppWindow = 0x00040000L;
    private const int DwmwaCloaked = 14;
    private const int SwRestore = 9;
    private const int SwMinimize = 6;
    private const int SwMaximize = 3;
    private const int SwShow = 5;
    private const uint SwpNoZOrder = 0x0004;
    private const uint SwpShowWindow = 0x0040;
    private const uint MonitorDefaultToNearest = 2;
    private const uint WmClose = 0x0010;

    private readonly ConcurrentDictionary<string, byte[]> _iconCache = new(StringComparer.OrdinalIgnoreCase);

    public byte[]? GetCachedWindowIcon(string processName)
        => _iconCache.TryGetValue(processName, out var bytes) ? bytes : null;

    public WindowsSnapshotDto GetSnapshot()
    {
        var screens = GetOrderedScreens();
        var monitors = BuildMonitorDtos(screens);
        var windows = new List<WindowInfoDto>();

        IntPtr fgHwnd = GetForegroundWindow();
        IntPtr shellHwnd = GetShellWindow();

        EnumWindows((hwnd, _) =>
        {
            if (hwnd == shellHwnd || !IsWindowVisible(hwnd))
                return true;

            // Skip cloaked UWP background windows (Settings, Calculator suspended shells, etc.)
            if (IsWindowCloaked(hwnd))
                return true;

            long exStyle = GetWindowLongPtrW(hwnd, GwlExStyle).ToInt64();
            if ((exStyle & WsExToolWindow) != 0 && (exStyle & WsExAppWindow) == 0)
                return true;

            int len = GetWindowTextLengthW(hwnd);
            if (len <= 0) return true;

            var sb = new StringBuilder(len + 1);
            GetWindowTextW(hwnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrWhiteSpace(title) || title == "Program Manager")
                return true;

            GetWindowThreadProcessId(hwnd, out uint upid);
            int pid = (int)upid;
            if (pid <= 0) return true;

            string procName = string.Empty;
            string? exePath = null;
            try
            {
                using var proc = Process.GetProcessById(pid);
                procName = proc.ProcessName;
                if (procName.Equals("TextInputHost", StringComparison.OrdinalIgnoreCase) ||
                    procName.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase) && title == "Windows Input Experience")
                    return true;
                exePath = QueryProcessExePathFast(pid);
            }
            catch
            {
                return true;
            }

            string? iconUrl = null;
            if (!string.IsNullOrWhiteSpace(exePath))
            {
                EnsureIconCached(procName, exePath);
                if (_iconCache.ContainsKey(procName))
                    iconUrl = $"/api/icons/window/{Uri.EscapeDataString(procName)}";
            }

            int monIdx = ResolveMonitorIndex(hwnd, screens);
            windows.Add(new WindowInfoDto(
                Hwnd: hwnd.ToInt64().ToString(),
                Title: title,
                ProcessName: procName,
                ProcessId: pid,
                MonitorIndex: monIdx,
                IsMinimized: IsIconic(hwnd),
                IsMaximized: IsZoomed(hwnd),
                IsForeground: hwnd == fgHwnd,
                IconUrl: iconUrl
            ));

            return true;
        }, IntPtr.Zero);

        return new WindowsSnapshotDto(monitors, windows);
    }

    public (bool ok, string message) FocusWindow(string hwndStr)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        BringToFront(hwnd);
        return (true, "ウィンドウを前面に表示しました");
    }

    public (bool ok, string message) MinimizeWindow(string hwndStr)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        ShowWindow(hwnd, SwMinimize);
        return (true, "ウィンドウを最小化しました");
    }

    public (bool ok, string message) ToggleMaximizeWindow(string hwndStr)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        if (IsZoomed(hwnd))
            ShowWindow(hwnd, SwRestore);
        else
            ShowWindow(hwnd, SwMaximize);
        BringToFront(hwnd);
        return (true, "ウィンドウサイズを切り替えました");
    }

    public (bool ok, string message) MoveToMonitor(string hwndStr, int monitorIndex)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        var screens = GetOrderedScreens();
        if (monitorIndex < 0 || monitorIndex >= screens.Count)
            return (false, "指定されたモニターが見つかりません");

        var targetArea = screens[monitorIndex].WorkingArea;
        bool wasMax = IsZoomed(hwnd);
        if (wasMax || IsIconic(hwnd))
            ShowWindow(hwnd, SwRestore);

        GetWindowRect(hwnd, out var rect);
        int curW = Math.Max(400, rect.Right - rect.Left);
        int curH = Math.Max(300, rect.Bottom - rect.Top);
        int w = Math.Min(curW, targetArea.Width);
        int h = Math.Min(curH, targetArea.Height);
        int x = targetArea.Left + Math.Max(0, (targetArea.Width - w) / 2);
        int y = targetArea.Top + Math.Max(0, (targetArea.Height - h) / 2);

        SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, SwpNoZOrder | SwpShowWindow);
        if (wasMax)
            ShowWindow(hwnd, SwMaximize);

        BringToFront(hwnd);
        return (true, "ウィンドウを移動しました");
    }

    public (bool ok, string message) SnapWindow(string hwndStr, string side, int? monitorIndex = null)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        var screens = GetOrderedScreens();
        int idx = monitorIndex ?? ResolveMonitorIndex(hwnd, screens);
        if (idx < 0 || idx >= screens.Count) idx = 0;

        var area = screens[idx].WorkingArea;
        if (IsZoomed(hwnd) || IsIconic(hwnd))
            ShowWindow(hwnd, SwRestore);

        switch (side.ToLowerInvariant())
        {
            case "left":
                SetWindowPos(hwnd, IntPtr.Zero, area.Left, area.Top, area.Width / 2, area.Height, SwpNoZOrder | SwpShowWindow);
                break;
            case "right":
                SetWindowPos(hwnd, IntPtr.Zero, area.Left + area.Width / 2, area.Top, area.Width - area.Width / 2, area.Height, SwpNoZOrder | SwpShowWindow);
                break;
            case "full":
                SetWindowPos(hwnd, IntPtr.Zero, area.Left, area.Top, area.Width, area.Height, SwpNoZOrder | SwpShowWindow);
                ShowWindow(hwnd, SwMaximize);
                break;
            default:
                return (false, $"未対応のスナップ指定: {side}");
        }

        BringToFront(hwnd);
        return (true, "ウィンドウを配置しました");
    }

    public (bool ok, string message) CloseWindow(string hwndStr)
    {
        if (!TryParseHwnd(hwndStr, out IntPtr hwnd)) return (false, "ウィンドウが見つかりません");
        PostMessageW(hwnd, WmClose, IntPtr.Zero, IntPtr.Zero);
        return (true, "ウィンドウに終了を送信しました");
    }

    private static void BringToFront(IntPtr hwnd)
    {
        if (IsIconic(hwnd))
            ShowWindow(hwnd, SwRestore);
        else
            ShowWindow(hwnd, SwShow);

        IntPtr fg = GetForegroundWindow();
        uint curThread = GetCurrentThreadId();
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out _) : 0;
        uint targetThread = GetWindowThreadProcessId(hwnd, out _);

        bool attachedFg = fgThread != 0 && fgThread != curThread && AttachThreadInput(curThread, fgThread, true);
        bool attachedTarget = targetThread != 0 && targetThread != curThread && AttachThreadInput(curThread, targetThread, true);
        try
        {
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
        }
        finally
        {
            if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
            if (attachedFg) AttachThreadInput(curThread, fgThread, false);
        }
    }

    private static bool TryParseHwnd(string hwndStr, out IntPtr hwnd)
    {
        hwnd = IntPtr.Zero;
        if (!long.TryParse(hwndStr, out long val) || val == 0) return false;
        hwnd = new IntPtr(val);
        return IsWindow(hwnd);
    }

    private static List<Screen> GetOrderedScreens()
    {
        return Screen.AllScreens
            .OrderByDescending(s => s.Primary)
            .ThenBy(s => s.Bounds.Left)
            .ThenBy(s => s.Bounds.Top)
            .ToList();
    }

    private static List<MonitorInfoDto> BuildMonitorDtos(List<Screen> screens)
    {
        var primary = screens.FirstOrDefault(s => s.Primary) ?? screens.FirstOrDefault();
        var list = new List<MonitorInfoDto>(screens.Count);
        int subNum = 1;
        for (int i = 0; i < screens.Count; i++)
        {
            var s = screens[i];
            string label;
            if (s.Primary)
            {
                label = "メイン";
            }
            else
            {
                string pos = string.Empty;
                if (primary is not null)
                {
                    if (s.Bounds.Left < primary.Bounds.Left) pos = "左";
                    else if (s.Bounds.Left >= primary.Bounds.Right) pos = "右";
                    else if (s.Bounds.Top < primary.Bounds.Top) pos = "上";
                    else if (s.Bounds.Top >= primary.Bounds.Bottom) pos = "下";
                }
                label = string.IsNullOrEmpty(pos) ? $"サブ {subNum}" : $"サブ（{pos}）";
                subNum++;
            }

            list.Add(new MonitorInfoDto(
                Index: i,
                Label: label,
                DeviceName: s.DeviceName,
                IsPrimary: s.Primary,
                Width: s.Bounds.Width,
                Height: s.Bounds.Height,
                X: s.Bounds.X,
                Y: s.Bounds.Y
            ));
        }
        return list;
    }

    private static int ResolveMonitorIndex(IntPtr hwnd, List<Screen> screens)
    {
        try
        {
            IntPtr hMon = MonitorFromWindow(hwnd, MonitorDefaultToNearest);
            var mi = new MONITORINFOEX { cbSize = Marshal.SizeOf<MONITORINFOEX>() };
            if (GetMonitorInfoW(hMon, ref mi))
            {
                for (int i = 0; i < screens.Count; i++)
                {
                    if (screens[i].Bounds.Left == mi.rcMonitor.Left && screens[i].Bounds.Top == mi.rcMonitor.Top)
                        return i;
                }
            }
        }
        catch { }
        return 0;
    }

    private void EnsureIconCached(string processName, string exePath)
    {
        if (_iconCache.ContainsKey(processName) || !File.Exists(exePath)) return;
        try
        {
            using var icon = Icon.ExtractAssociatedIcon(exePath);
            if (icon is null) return;
            using var bmp = icon.ToBitmap();
            using var ms = new MemoryStream();
            bmp.Save(ms, ImageFormat.Png);
            _iconCache[processName] = ms.ToArray();
        }
        catch { }
    }

    private static string? QueryProcessExePathFast(int pid)
    {
        IntPtr hProc = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, (uint)pid);
        if (hProc == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(512);
            int size = sb.Capacity;
            return QueryFullProcessImageNameW(hProc, 0, sb, ref size) ? sb.ToString() : null;
        }
        finally
        {
            CloseHandle(hProc);
        }
    }

    private static bool IsWindowCloaked(IntPtr hwnd)
    {
        return DwmGetWindowAttribute(hwnd, DwmwaCloaked, out int cloaked, sizeof(int)) == 0 && cloaked != 0;
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFOEX
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEX lpmi);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLengthW(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtrW(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr hObject);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
}
