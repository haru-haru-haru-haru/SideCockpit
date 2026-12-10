using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.RegularExpressions;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed class LauncherService
{
    private const uint AsfwAny = 0xFFFFFFFF;
    private const int SwShowNormal = 1;

    private readonly ConfigStore _configStore;
    private readonly ConcurrentDictionary<string, byte[]> _fileIconCache = new(StringComparer.OrdinalIgnoreCase);

    public LauncherService(ConfigStore configStore)
    {
        _configStore = configStore;
    }

    public (bool ok, string message) LaunchById(string id)
    {
        var item = _configStore.GetSnapshot().LauncherItems.FirstOrDefault(x => x.Id == id);
        if (item is null)
            return (false, "指定されたランチャー項目が見つかりません");

        return LaunchTarget(item.Target, item.Arguments, item.Title);
    }

    public (bool ok, string message) LaunchTarget(string target, string arguments, string title)
    {
        if (string.IsNullOrWhiteSpace(target))
            return (false, "起動先が設定されていません");

        string trimmed = target.Trim();
        string args = arguments ?? string.Empty;

        // Allow launched application to take foreground focus on Windows desktop
        try { AllowSetForegroundWindow(AsfwAny); } catch { }

        // ShellExecuteW MUST run on an STA thread (ASP.NET Core worker threads are MTA,
        // which causes URL / .lnk / steam:// shell launches to silently fail or stay hidden).
        var result = RunOnStaThread(() =>
        {
            string? workDir = null;
            if (!trimmed.Contains("://") && File.Exists(trimmed))
                workDir = Path.GetDirectoryName(trimmed);

            IntPtr hInst = ShellExecuteW(
                IntPtr.Zero,
                "open",
                trimmed,
                string.IsNullOrWhiteSpace(args) ? null : args,
                workDir,
                SwShowNormal
            );

            long code = hInst.ToInt64();
            if (code > 32)
                return (true, $"{title} を起動しました");

            // Fallback via explorer.exe (handles URLs, UWP apps, .lnk, and steam:// reliably)
            try
            {
                string explorerArg = string.IsNullOrWhiteSpace(args) ? $"\"{trimmed}\"" : $"\"{trimmed}\" {args}";
                Process.Start(new ProcessStartInfo
                {
                    FileName = "explorer.exe",
                    Arguments = explorerArg,
                    UseShellExecute = false
                });
                return (true, $"{title} を起動しました");
            }
            catch (Exception ex)
            {
                return (false, $"起動に失敗しました (code={code}): {ex.Message}");
            }
        }, (false, $"{title} の起動処理がタイムアウトしました"));

        return result;
    }

    private static T RunOnStaThread<T>(Func<T> func, T timeoutFallback = default!)
    {
        T result = timeoutFallback;
        Exception? captured = null;
        var thread = new Thread(() =>
        {
            try { result = func(); }
            catch (Exception ex) { captured = ex; }
        })
        {
            IsBackground = true
        };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        bool completed = thread.Join(TimeSpan.FromSeconds(5));

        if (captured is not null)
            throw captured;
        return completed ? result : timeoutFallback;
    }

    public byte[]? ExtractIconForFile(string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath))
            return null;

        // Block UNC / network paths (\\server\share) to avoid outbound SMB handshakes and STA stalls
        string trimmed = filePath.Trim();
        if (trimmed.StartsWith(@"\\", StringComparison.Ordinal) ||
            trimmed.StartsWith("//", StringComparison.Ordinal) ||
            (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) && uri.IsUnc))
            return null;

        string ext = Path.GetExtension(trimmed).ToLowerInvariant();
        if (ext is not (".exe" or ".lnk" or ".ico" or ".dll"))
            return null;

        if (!File.Exists(trimmed))
            return null;

        if (_fileIconCache.TryGetValue(trimmed, out var cached))
            return cached;

        try
        {
            byte[]? bytes = RunOnStaThread(() => ExtractHighResNoArrowIconPng(trimmed));
            if (bytes is null)
            {
                using var icon = Icon.ExtractAssociatedIcon(trimmed);
                if (icon is null) return null;
                using var bmp = icon.ToBitmap();
                bytes = EncodePng(bmp);
            }

            if (_fileIconCache.Count >= 256)
            {
                _fileIconCache.Clear();
            }
            _fileIconCache[trimmed] = bytes;
            return bytes;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Extracts a crisp 256x256 high-resolution PNG icon with ZERO Windows shortcut arrow overlay:
    /// 1. Resolves .lnk shortcut's IconLocation / TargetPath via IShellLinkW.
    /// 2. Extracts native 256x256 icon directly from the target .ico / .exe / .dll via PrivateExtractIconsW.
    /// 3. Falls back to Windows Shell SHIL_JUMBO (256x256) via SHGFI_SYSICONINDEX (no SHGFI_LINKOVERLAY!)
    ///    with automatic crop/centering for legacy small icons placed in the top-left of a 256x256 canvas.
    /// </summary>
    private static byte[]? ExtractHighResNoArrowIconPng(string filePath)
    {
        string? iconSourcePath = null;
        int iconIndex = 0;
        string? resolvedTargetPath = null;

        if (filePath.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
        {
            TryResolveShellLink(filePath, out resolvedTargetPath, out iconSourcePath, out iconIndex);
        }

        // Tier 1a: Explicit icon location specified inside the .lnk (e.g. Discord.ico, VALORANT, etc.)
        if (!string.IsNullOrWhiteSpace(iconSourcePath) && File.Exists(iconSourcePath))
        {
            var png = TryExtractPrivateIconPng(iconSourcePath, iconIndex);
            if (png is not null) return png;
        }

        // Tier 1b: Resolved target executable/icon (for .lnk) or direct .exe/.ico/.dll
        string directCandidate = !string.IsNullOrWhiteSpace(resolvedTargetPath) && File.Exists(resolvedTargetPath)
            ? resolvedTargetPath!
            : filePath;

        string ext = Path.GetExtension(directCandidate);
        if (ext.Equals(".exe", StringComparison.OrdinalIgnoreCase) ||
            ext.Equals(".ico", StringComparison.OrdinalIgnoreCase) ||
            ext.Equals(".dll", StringComparison.OrdinalIgnoreCase))
        {
            var png = TryExtractPrivateIconPng(directCandidate, 0);
            if (png is not null) return png;
        }

        // Tier 2: Windows Shell Jumbo (256x256) system image list WITHOUT shortcut overlay
        var jumbo = TryExtractShellJumboIconPng(directCandidate)
            ?? (!string.Equals(directCandidate, filePath, StringComparison.OrdinalIgnoreCase)
                ? TryExtractShellJumboIconPng(filePath)
                : null);
        if (jumbo is not null) return jumbo;

        // Tier 3: Standard Shell large icon (still without SHGFI_LINKOVERLAY)
        return ExtractShellLargeIconPng(directCandidate) ?? ExtractShellLargeIconPng(filePath);
    }

    private static void TryResolveShellLink(string lnkPath, out string? targetPath, out string? iconLocation, out int iconIndex)
    {
        targetPath = null;
        iconLocation = null;
        iconIndex = 0;

        IShellLinkW? link = null;
        try
        {
            link = (IShellLinkW)new ShellLinkCoClass();
            ((IPersistFile)link).Load(lnkPath, 0 /* STGM_READ */);

            var iconSb = new StringBuilder(1024);
            if (link.GetIconLocation(iconSb, iconSb.Capacity, out int idx) == 0)
            {
                string expandedIcon = Environment.ExpandEnvironmentVariables(iconSb.ToString().Trim());
                if (!string.IsNullOrWhiteSpace(expandedIcon))
                {
                    iconLocation = expandedIcon;
                    iconIndex = idx;
                }
            }

            var pathSb = new StringBuilder(1024);
            var findData = new WIN32_FIND_DATAW();
            if (link.GetPath(pathSb, pathSb.Capacity, ref findData, 0) == 0)
            {
                string expandedTarget = Environment.ExpandEnvironmentVariables(pathSb.ToString().Trim());
                if (!string.IsNullOrWhiteSpace(expandedTarget))
                    targetPath = expandedTarget;
            }
        }
        catch { }
        finally
        {
            if (link is not null)
                try { Marshal.ReleaseComObject(link); } catch { }
        }
    }

    private static byte[]? TryExtractPrivateIconPng(string sourcePath, int iconIndex)
    {
        // Try 256px first, then 128px, then 64px so we always get the sharpest available resource
        foreach (int size in new[] { 256, 128, 64 })
        {
            IntPtr[] hIcons = new IntPtr[1];
            uint[] ids = new uint[1];
            uint extracted = PrivateExtractIconsW(sourcePath, iconIndex, size, size, hIcons, ids, 1, 0);
            if (extracted > 0 && hIcons[0] != IntPtr.Zero)
            {
                try
                {
                    using var icon = Icon.FromHandle(hIcons[0]);
                    using var bmp = icon.ToBitmap();
                    using var normalized = NormalizeIconBitmap(bmp);
                    return EncodePng(normalized);
                }
                catch { }
                finally
                {
                    DestroyIcon(hIcons[0]);
                }
            }
        }
        return null;
    }

    private static byte[]? TryExtractShellJumboIconPng(string filePath)
    {
        var shfi = new SHFILEINFOW();
        // SHGFI_SYSICONINDEX returns the base icon index WITHOUT any shortcut arrow overlay!
        IntPtr res = SHGetFileInfoW(filePath, 0, ref shfi, (uint)Marshal.SizeOf<SHFILEINFOW>(), ShgfiSysIconIndex);
        if (res == IntPtr.Zero || shfi.iIcon < 0)
            return null;

        // Try SHIL_JUMBO (256x256) first, then SHIL_EXTRALARGE (48x48)
        foreach (int shil in new[] { ShilJumbo, ShilExtraLarge })
        {
            Guid iid = IidIImageList;
            if (SHGetImageList(shil, ref iid, out IImageList? imgList) != 0 || imgList is null)
                continue;

            IntPtr hIcon = IntPtr.Zero;
            try
            {
                // ILD_TRANSPARENT (0x1) ONLY — no overlay flags -> zero shortcut arrow!
                if (imgList.GetIcon(shfi.iIcon, IldTransparent, out hIcon) == 0 && hIcon != IntPtr.Zero)
                {
                    using var icon = Icon.FromHandle(hIcon);
                    using var bmp = icon.ToBitmap();
                    using var normalized = NormalizeIconBitmap(bmp);
                    return EncodePng(normalized);
                }
            }
            catch { }
            finally
            {
                if (hIcon != IntPtr.Zero) DestroyIcon(hIcon);
                try { Marshal.ReleaseComObject(imgList); } catch { }
            }
        }
        return null;
    }

    /// <summary>
    /// Detects the non-transparent bounding box of an extracted icon. If Windows placed a small
    /// legacy icon (e.g. 32x32 or 48x48) into the top-left of a 256x256 jumbo canvas, crops tightly
    /// and re-centers cleanly onto a crisp square bitmap so every icon looks sharp and well-proportioned.
    /// </summary>
    private static Bitmap NormalizeIconBitmap(Bitmap src)
    {
        int w = src.Width;
        int h = src.Height;
        int minX = w, minY = h, maxX = -1, maxY = -1;

        var data = src.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            byte[] buf = new byte[Math.Abs(stride) * h];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);

            for (int y = 0; y < h; y++)
            {
                int rowOff = y * stride;
                for (int x = 0; x < w; x++)
                {
                    byte alpha = buf[rowOff + x * 4 + 3];
                    if (alpha > 10)
                    {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
        }
        finally
        {
            src.UnlockBits(data);
        }

        if (maxX < minX || maxY < minY)
            return new Bitmap(src);

        int contentW = maxX - minX + 1;
        int contentH = maxY - minY + 1;

        // If the icon already fills most of the canvas cleanly, keep it untouched at full resolution!
        if (contentW >= w * 0.72 && contentH >= h * 0.72)
            return new Bitmap(src);

        // Otherwise crop tightly to the visible icon and center it cleanly on a square canvas
        int side = Math.Max(contentW, contentH);
        int targetSize = Math.Clamp(side <= 64 ? 128 : 256, 64, 256);
        int pad = (int)Math.Round(targetSize * 0.05);
        int drawMax = targetSize - pad * 2;
        float scale = Math.Min((float)drawMax / contentW, (float)drawMax / contentH);
        int drawW = Math.Max(1, (int)Math.Round(contentW * scale));
        int drawH = Math.Max(1, (int)Math.Round(contentH * scale));
        int destX = (targetSize - drawW) / 2;
        int destY = (targetSize - drawH) / 2;

        var dest = new Bitmap(targetSize, targetSize, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(dest))
        {
            g.Clear(Color.Transparent);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(src, new Rectangle(destX, destY, drawW, drawH), new Rectangle(minX, minY, contentW, contentH), GraphicsUnit.Pixel);
        }
        return dest;
    }

    private static byte[] EncodePng(Bitmap bmp)
    {
        using var ms = new MemoryStream();
        bmp.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }

    private static byte[]? ExtractShellLargeIconPng(string filePath)
    {
        var shfi = new SHFILEINFOW();
        IntPtr res = SHGetFileInfoW(filePath, 0, ref shfi, (uint)Marshal.SizeOf<SHFILEINFOW>(), ShgfiIcon | ShgfiLargeIcon);
        if (res == IntPtr.Zero || shfi.hIcon == IntPtr.Zero)
            return null;

        try
        {
            using var icon = Icon.FromHandle(shfi.hIcon);
            using var bmp = icon.ToBitmap();
            return EncodePng(bmp);
        }
        finally
        {
            DestroyIcon(shfi.hIcon);
        }
    }

    public List<DiscoveredAppDto> DiscoverInstalledApps()
    {
        var results = new List<DiscoveredAppDto>();
        var seenTitles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        DiscoverSteamGames(results, seenTitles);

        string[] roots =
        [
            Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms),
            Environment.GetFolderPath(Environment.SpecialFolder.Programs)
        ];

        foreach (string root in roots)
        {
            if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) continue;
            try
            {
                foreach (string lnk in Directory.EnumerateFiles(root, "*.lnk", SearchOption.AllDirectories))
                {
                    string title = Path.GetFileNameWithoutExtension(lnk);
                    if (string.IsNullOrWhiteSpace(title)) continue;
                    if (title.Contains("Uninstall", StringComparison.OrdinalIgnoreCase) ||
                        title.Contains("アンインストール", StringComparison.OrdinalIgnoreCase) ||
                        title.Contains("Readme", StringComparison.OrdinalIgnoreCase))
                        continue;

                    if (!seenTitles.Add(title)) continue;
                    results.Add(new DiscoveredAppDto(
                        Title: title,
                        Target: lnk,
                        Type: "app",
                        IconPreviewUrl: $"/api/icons/file?path={Uri.EscapeDataString(lnk)}&hq=2"
                    ));

                    if (results.Count >= 160) break;
                }
            }
            catch { }
        }

        return results.OrderBy(r => r.Type == "steam" ? 0 : 1).ThenBy(r => r.Title, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static void DiscoverSteamGames(List<DiscoveredAppDto> results, HashSet<string> seenTitles)
    {
        var libraryPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string[] defaultSteamDirs =
        [
            @"C:\Program Files (x86)\Steam",
            @"C:\Program Files\Steam"
        ];

        foreach (string steamDir in defaultSteamDirs)
        {
            if (!Directory.Exists(steamDir)) continue;
            libraryPaths.Add(Path.Combine(steamDir, "steamapps"));

            string vdfPath = Path.Combine(steamDir, "steamapps", "libraryfolders.vdf");
            if (File.Exists(vdfPath))
            {
                try
                {
                    string content = File.ReadAllText(vdfPath);
                    foreach (Match m in Regex.Matches(content, "\"path\"\\s+\"([^\"]+)\""))
                    {
                        string lib = m.Groups[1].Value.Replace("\\\\", "\\");
                        libraryPaths.Add(Path.Combine(lib, "steamapps"));
                    }
                }
                catch { }
            }
        }

        foreach (string steamAppsDir in libraryPaths)
        {
            if (!Directory.Exists(steamAppsDir)) continue;
            try
            {
                foreach (string acf in Directory.EnumerateFiles(steamAppsDir, "appmanifest_*.acf"))
                {
                    string text = File.ReadAllText(acf);
                    var idMatch = Regex.Match(text, "\"appid\"\\s+\"(\\d+)\"");
                    var nameMatch = Regex.Match(text, "\"name\"\\s+\"([^\"]+)\"");
                    if (!idMatch.Success || !nameMatch.Success) continue;

                    string appId = idMatch.Groups[1].Value;
                    string name = nameMatch.Groups[1].Value;
                    if (name.Contains("Steamworks", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Redistributable", StringComparison.OrdinalIgnoreCase))
                        continue;

                    if (!seenTitles.Add(name)) continue;
                    results.Add(new DiscoveredAppDto(
                        Title: name,
                        Target: $"steam://rungameid/{appId}",
                        Type: "steam",
                        IconPreviewUrl: $"https://cdn.akamai.steamstatic.com/steam/apps/{appId}/header.jpg"
                    ));
                }
            }
            catch { }
        }
    }

    private const uint ShgfiIcon = 0x000000100;
    private const uint ShgfiLargeIcon = 0x000000000;
    private const uint ShgfiSysIconIndex = 0x000004000;
    private const int ShilExtraLarge = 2;
    private const int ShilJumbo = 4;
    private const int IldTransparent = 0x00000001;
    private static readonly Guid IidIImageList = new("46EB5926-582E-4017-9FDF-E8998DAA0950");

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLinkCoClass { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        [PreserveSig] int GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, ref WIN32_FIND_DATAW pfd, uint fFlags);
        [PreserveSig] int GetIDList(out IntPtr ppidl);
        [PreserveSig] int SetIDList(IntPtr pidl);
        [PreserveSig] int GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
        [PreserveSig] int SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        [PreserveSig] int GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
        [PreserveSig] int SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        [PreserveSig] int GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
        [PreserveSig] int SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        [PreserveSig] int GetHotkey(out short pwHotkey);
        [PreserveSig] int SetHotkey(short wHotkey);
        [PreserveSig] int GetShowCmd(out int piShowCmd);
        [PreserveSig] int SetShowCmd(int iShowCmd);
        [PreserveSig] int GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
        [PreserveSig] int SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        [PreserveSig] int SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
        [PreserveSig] int Resolve(IntPtr hwnd, uint fFlags);
        [PreserveSig] int SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("46EB5926-582E-4017-9FDF-E8998DAA0950")]
    private interface IImageList
    {
        [PreserveSig] int Add(IntPtr hbmImage, IntPtr hbmMask, ref int pi);
        [PreserveSig] int ReplaceIcon(int i, IntPtr hicon, ref int pi);
        [PreserveSig] int SetOverlayImage(int iImage, int iOverlay);
        [PreserveSig] int Replace(int i, IntPtr hbmImage, IntPtr hbmMask);
        [PreserveSig] int AddMasked(IntPtr hbmImage, int crMask, ref int pi);
        [PreserveSig] int Draw(IntPtr pimldp);
        [PreserveSig] int Remove(int i);
        [PreserveSig] int GetIcon(int i, int flags, out IntPtr picon);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WIN32_FIND_DATAW
    {
        public uint dwFileAttributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME ftCreationTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME ftLastAccessTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME ftLastWriteTime;
        public uint nFileSizeHigh;
        public uint nFileSizeLow;
        public uint dwReserved0;
        public uint dwReserved1;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string cFileName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)]
        public string cAlternateFileName;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct SHFILEINFOW
    {
        public IntPtr hIcon;
        public int iIcon;
        public uint dwAttributes;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szDisplayName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)]
        public string szTypeName;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SHGetFileInfoW(
        string pszPath,
        uint dwFileAttributes,
        ref SHFILEINFOW psfi,
        uint cbSizeFileInfo,
        uint uFlags);

    [DllImport("shell32.dll", EntryPoint = "#727")]
    private static extern int SHGetImageList(int iImageList, ref Guid riid, out IImageList? ppv);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint PrivateExtractIconsW(
        string szFileName,
        int nIconIndex,
        int cxIcon,
        int cyIcon,
        [Out] IntPtr[] phicon,
        [Out] uint[] piconid,
        uint nIcons,
        uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr ShellExecuteW(
        IntPtr hwnd,
        string? lpOperation,
        string lpFile,
        string? lpParameters,
        string? lpDirectory,
        int nShowCmd);

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(uint dwProcessId);
}
