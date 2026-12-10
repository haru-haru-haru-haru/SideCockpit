using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace IpadPcServer.Services;

public sealed record PhysicalMonitorDto(
    string Key,
    string Name,
    string DeviceName,
    bool Enabled,
    bool IsPrimary,
    int Width,
    int Height,
    int Order
);

/// <summary>
/// Reads connected physical monitors with true EDID/monitor friendly names (e.g. "DELL U2720QM", "GCU271HXA")
/// and toggles individual displays ON/OFF or promotes a display to Primary via Windows CCD (DisplayConfig) APIs.
/// </summary>
public sealed class MonitorControlService
{
    private const uint QdcAllPaths = 0x00000001;
    private const uint QdcOnlyActivePaths = 0x00000002;
    private const uint DisplayConfigPathActive = 0x00000001;
    private const uint InvalidModeIndex = 0xFFFFFFFF;

    private const uint SdcApply = 0x00000080;
    private const uint SdcUseSuppliedDisplayConfig = 0x00000020;
    private const uint SdcAllowChanges = 0x00000400;
    private const uint SdcSaveToDatabase = 0x00000200;

    private const int DeviceInfoGetSourceName = 1;
    private const int DeviceInfoGetTargetName = 2;
    private const int ModeInfoTypeSource = 1;

    private readonly object _lock = new();
    private readonly Dictionary<string, (int Order, int Width, int Height, string Name)> _knownMeta = new(StringComparer.Ordinal);
    private int _nextOrder;

    public List<PhysicalMonitorDto> GetMonitors()
    {
        lock (_lock)
        {
            if (!TryQueryDisplayConfig(QdcAllPaths, out var allPaths, out var allModes))
            {
                return BuildFallbackFromScreens();
            }

            TryQueryDisplayConfig(QdcOnlyActivePaths, out var activePaths, out var activeModes);

            // Build active target lookup: Key -> (SourceId, Width, Height, IsPrimary, DeviceName)
            var activeLookup = new Dictionary<string, (uint SourceId, int W, int H, bool IsPrimary, string DeviceName)>(StringComparer.Ordinal);
            foreach (var ap in activePaths)
            {
                string key = MakeKey(ap.targetInfo.adapterId, ap.targetInfo.id);
                if (activeLookup.ContainsKey(key)) continue;

                int w = 0, h = 0;
                bool isPrimary = false;
                if (ap.sourceInfo.modeInfoIdx < activeModes.Length &&
                    activeModes[ap.sourceInfo.modeInfoIdx].infoType == ModeInfoTypeSource)
                {
                    var sm = activeModes[ap.sourceInfo.modeInfoIdx].sourceMode;
                    w = (int)sm.width;
                    h = (int)sm.height;
                    isPrimary = sm.position.x == 0 && sm.position.y == 0;
                }
                string gdiName = GetSourceDeviceName(ap.sourceInfo.adapterId, ap.sourceInfo.id) ?? string.Empty;
                activeLookup[key] = (ap.sourceInfo.id, w, h, isPrimary, gdiName);
            }

            var groupedTargets = new Dictionary<string, DisplayConfigPathInfo>(StringComparer.Ordinal);
            foreach (var p in allPaths)
            {
                string key = MakeKey(p.targetInfo.adapterId, p.targetInfo.id);
                bool isActive = (p.flags & DisplayConfigPathActive) != 0;
                bool isAvailable = p.targetInfo.targetAvailable;

                if (!isAvailable && !isActive && !_knownMeta.ContainsKey(key))
                    continue;

                if (!groupedTargets.TryGetValue(key, out var existing))
                {
                    groupedTargets[key] = p;
                }
                else if (isActive && (existing.flags & DisplayConfigPathActive) == 0)
                {
                    groupedTargets[key] = p;
                }
            }

            var results = new List<PhysicalMonitorDto>();
            foreach (var (key, samplePath) in groupedTargets)
            {
                bool isEnabled = activeLookup.TryGetValue(key, out var activeInfo);
                string friendlyName = GetTargetFriendlyName(samplePath.targetInfo.adapterId, samplePath.targetInfo.id) ?? string.Empty;
                if (string.IsNullOrWhiteSpace(friendlyName))
                {
                    friendlyName = _knownMeta.TryGetValue(key, out var km) && !string.IsNullOrWhiteSpace(km.Name)
                        ? km.Name
                        : !string.IsNullOrWhiteSpace(activeInfo.DeviceName)
                            ? activeInfo.DeviceName
                            : $"ディスプレイ {results.Count + 1}";
                }

                int w = isEnabled ? activeInfo.W : (_knownMeta.TryGetValue(key, out var m0) ? m0.Width : 0);
                int h = isEnabled ? activeInfo.H : (_knownMeta.TryGetValue(key, out var m1) ? m1.Height : 0);

                int order;
                if (_knownMeta.TryGetValue(key, out var prevMeta))
                {
                    order = prevMeta.Order;
                }
                else
                {
                    order = isEnabled && activeInfo.IsPrimary ? -100 : _nextOrder++;
                }

                _knownMeta[key] = (order, w > 0 ? w : (prevMeta.Width), h > 0 ? h : (prevMeta.Height), friendlyName);

                results.Add(new PhysicalMonitorDto(
                    Key: key,
                    Name: friendlyName,
                    DeviceName: activeInfo.DeviceName ?? string.Empty,
                    Enabled: isEnabled,
                    IsPrimary: isEnabled && activeInfo.IsPrimary,
                    Width: w,
                    Height: h,
                    Order: order
                ));
            }

            // Normalize ordering so primary appears first on cold start, then stays stable across toggles
            var ordered = results
                .OrderByDescending(m => m.IsPrimary && m.Order < 0)
                .ThenBy(m => m.Order)
                .ThenBy(m => m.Key, StringComparer.Ordinal)
                .ToList();

            for (int i = 0; i < ordered.Count; i++)
            {
                var cur = ordered[i];
                var meta = _knownMeta[cur.Key];
                _knownMeta[cur.Key] = (i, meta.Width, meta.Height, meta.Name);
                ordered[i] = cur with { Order = i };
            }
            _nextOrder = Math.Max(_nextOrder, ordered.Count);

            return ordered;
        }
    }

    public (bool ok, string message, List<PhysicalMonitorDto> monitors) SetMonitorEnabled(string key, bool enabled)
    {
        if (string.IsNullOrWhiteSpace(key))
            return (false, "モニター指定が不正です", GetMonitors());

        lock (_lock)
        {
            if (!TryQueryDisplayConfig(QdcOnlyActivePaths, out var activePaths, out var activeModes))
                return (false, "ディスプレイ構成の取得に失敗しました", GetMonitors());

            var currentActiveKeys = activePaths
                .Select(p => MakeKey(p.targetInfo.adapterId, p.targetInfo.id))
                .Distinct(StringComparer.Ordinal)
                .ToList();

            bool currentlyEnabled = currentActiveKeys.Contains(key);
            if (currentlyEnabled == enabled)
            {
                return (true, enabled ? "すでに有効です" : "すでに無効です", GetMonitors());
            }

            if (!enabled)
            {
                if (currentActiveKeys.Count <= 1)
                    return (false, "最後の1台のモニターは無効にできません", GetMonitors());

                var nextPaths = activePaths
                    .Where(p => !string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal))
                    .ToArray();

                // Re-anchor remaining primary source position if the disabled monitor happened to hold (0,0)
                bool removedWasPrimary = activePaths.Any(p =>
                    string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal) &&
                    p.sourceInfo.modeInfoIdx < activeModes.Length &&
                    activeModes[p.sourceInfo.modeInfoIdx].infoType == ModeInfoTypeSource &&
                    activeModes[p.sourceInfo.modeInfoIdx].sourceMode.position is { x: 0, y: 0 });

                if (removedWasPrimary)
                {
                    for (int i = 0; i < nextPaths.Length; i++)
                    {
                        nextPaths[i].sourceInfo.modeInfoIdx = InvalidModeIndex;
                        nextPaths[i].targetInfo.modeInfoIdx = InvalidModeIndex;
                    }
                    activeModes = [];
                }

                uint flags = SdcApply | SdcUseSuppliedDisplayConfig | SdcAllowChanges | SdcSaveToDatabase;
                int err = SetDisplayConfig(
                    (uint)nextPaths.Length, nextPaths,
                    (uint)activeModes.Length, activeModes.Length > 0 ? activeModes : null,
                    flags);

                if (err != 0)
                {
                    // Retry letting Windows recompute modes cleanly
                    for (int i = 0; i < nextPaths.Length; i++)
                    {
                        nextPaths[i].sourceInfo.modeInfoIdx = InvalidModeIndex;
                        nextPaths[i].targetInfo.modeInfoIdx = InvalidModeIndex;
                    }
                    err = SetDisplayConfig((uint)nextPaths.Length, nextPaths, 0, null, flags);
                }

                var updated = GetMonitors();
                return err == 0
                    ? (true, "モニターを OFF にしました", updated)
                    : (false, $"モニターの無効化に失敗しました (エラーコード: {err})", updated);
            }
            else
            {
                if (!TryQueryDisplayConfig(QdcAllPaths, out var allPaths, out _))
                    return (false, "全ディスプレイ経路の取得に失敗しました", GetMonitors());

                // Collect active source IDs per adapter so we pick a free source for the target monitor
                var usedSources = new HashSet<(uint Low, int High, uint SourceId)>();
                foreach (var ap in activePaths)
                {
                    usedSources.Add((ap.sourceInfo.adapterId.LowPart, ap.sourceInfo.adapterId.HighPart, ap.sourceInfo.id));
                }

                var candidate = allPaths.FirstOrDefault(p =>
                    string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal) &&
                    !usedSources.Contains((p.sourceInfo.adapterId.LowPart, p.sourceInfo.adapterId.HighPart, p.sourceInfo.id)));

                if (candidate.targetInfo.adapterId.LowPart == 0 && candidate.targetInfo.adapterId.HighPart == 0 && candidate.targetInfo.id == 0)
                {
                    // Fallback to any path matching target key
                    candidate = allPaths.FirstOrDefault(p =>
                        string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal));
                }

                if (candidate.targetInfo.id == 0 && !allPaths.Any(p => string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal)))
                {
                    return (false, "対象のモニター経路が見つかりません", GetMonitors());
                }

                candidate.flags |= DisplayConfigPathActive;
                candidate.sourceInfo.modeInfoIdx = InvalidModeIndex;
                candidate.targetInfo.modeInfoIdx = InvalidModeIndex;

                // Strip mode indices on all paths and let Windows Restore / Extend cleanly from topology database
                var nextPaths = new DisplayConfigPathInfo[activePaths.Length + 1];
                for (int i = 0; i < activePaths.Length; i++)
                {
                    var p = activePaths[i];
                    p.sourceInfo.modeInfoIdx = InvalidModeIndex;
                    p.targetInfo.modeInfoIdx = InvalidModeIndex;
                    nextPaths[i] = p;
                }
                nextPaths[^1] = candidate;

                uint flags = SdcApply | SdcUseSuppliedDisplayConfig | SdcAllowChanges | SdcSaveToDatabase;
                int err = SetDisplayConfig((uint)nextPaths.Length, nextPaths, 0, null, flags);

                var updated = GetMonitors();
                return err == 0
                    ? (true, "モニターを ON にしました", updated)
                    : (false, $"モニターの有効化に失敗しました (エラーコード: {err})", updated);
            }
        }
    }

    public (bool ok, string message, List<PhysicalMonitorDto> monitors) SetPrimaryMonitor(string key)
    {
        if (string.IsNullOrWhiteSpace(key))
            return (false, "モニター指定が不正です", GetMonitors());

        lock (_lock)
        {
            if (!TryQueryDisplayConfig(QdcOnlyActivePaths, out var activePaths, out var activeModes))
                return (false, "ディスプレイ構成の取得に失敗しました", GetMonitors());

            var targetPath = activePaths.FirstOrDefault(p =>
                string.Equals(MakeKey(p.targetInfo.adapterId, p.targetInfo.id), key, StringComparison.Ordinal));

            if (targetPath.sourceInfo.modeInfoIdx >= activeModes.Length ||
                activeModes[targetPath.sourceInfo.modeInfoIdx].infoType != ModeInfoTypeSource)
                return (false, "アクティブなモニターのみメインに設定できます", GetMonitors());

            var offset = activeModes[targetPath.sourceInfo.modeInfoIdx].sourceMode.position;
            if (offset.x == 0 && offset.y == 0)
                return (true, "すでにメインモニターです", GetMonitors());

            // Shift all active source positions so target becomes (0, 0)
            for (int i = 0; i < activeModes.Length; i++)
            {
                if (activeModes[i].infoType == ModeInfoTypeSource)
                {
                    activeModes[i].sourceMode.position.x -= offset.x;
                    activeModes[i].sourceMode.position.y -= offset.y;
                }
            }

            uint flags = SdcApply | SdcUseSuppliedDisplayConfig | SdcAllowChanges | SdcSaveToDatabase;
            int err = SetDisplayConfig(
                (uint)activePaths.Length, activePaths,
                (uint)activeModes.Length, activeModes,
                flags);

            var updated = GetMonitors();
            return err == 0
                ? (true, "メインモニターを変更しました", updated)
                : (false, $"メインモニターの変更に失敗しました (エラーコード: {err})", updated);
        }
    }

    private static List<PhysicalMonitorDto> BuildFallbackFromScreens()
    {
        var list = new List<PhysicalMonitorDto>();
        try
        {
            var screens = Screen.AllScreens;
            for (int i = 0; i < screens.Length; i++)
            {
                var s = screens[i];
                list.Add(new PhysicalMonitorDto(
                    Key: s.DeviceName,
                    Name: s.Primary ? "メインディスプレイ" : $"サブディスプレイ {i + 1}",
                    DeviceName: s.DeviceName,
                    Enabled: true,
                    IsPrimary: s.Primary,
                    Width: s.Bounds.Width,
                    Height: s.Bounds.Height,
                    Order: i
                ));
            }
        }
        catch { }
        return list;
    }

    private static string MakeKey(LUID adapterId, uint targetId)
        => $"{adapterId.LowPart:x8}:{adapterId.HighPart:x8}:{targetId}";

    private static bool TryQueryDisplayConfig(
        uint flags,
        out DisplayConfigPathInfo[] paths,
        out DisplayConfigModeInfo[] modes)
    {
        paths = [];
        modes = [];
        for (int attempt = 0; attempt < 3; attempt++)
        {
            int err = GetDisplayConfigBufferSizes(flags, out uint numPaths, out uint numModes);
            if (err != 0 || numPaths == 0) return false;

            var p = new DisplayConfigPathInfo[numPaths];
            var m = new DisplayConfigModeInfo[Math.Max(1u, numModes)];
            err = QueryDisplayConfig(flags, ref numPaths, p, ref numModes, m, IntPtr.Zero);
            if (err == 0)
            {
                paths = p.Take((int)numPaths).ToArray();
                modes = m.Take((int)numModes).ToArray();
                return true;
            }
            if (err != 122 /* ERROR_INSUFFICIENT_BUFFER */) return false;
        }
        return false;
    }

    private static string? GetTargetFriendlyName(LUID adapterId, uint targetId)
    {
        var info = new DisplayConfigTargetDeviceName
        {
            header = new DisplayConfigDeviceInfoHeader
            {
                type = DeviceInfoGetTargetName,
                size = (uint)Marshal.SizeOf<DisplayConfigTargetDeviceName>(),
                adapterId = adapterId,
                id = targetId
            }
        };
        int err = DisplayConfigGetDeviceInfo(ref info);
        if (err != 0) return null;
        return string.IsNullOrWhiteSpace(info.monitorFriendlyDeviceName)
            ? null
            : info.monitorFriendlyDeviceName.Trim();
    }

    private static string? GetSourceDeviceName(LUID adapterId, uint sourceId)
    {
        var info = new DisplayConfigSourceDeviceName
        {
            header = new DisplayConfigDeviceInfoHeader
            {
                type = DeviceInfoGetSourceName,
                size = (uint)Marshal.SizeOf<DisplayConfigSourceDeviceName>(),
                adapterId = adapterId,
                id = sourceId
            }
        };
        int err = DisplayConfigGetDeviceInfo(ref info);
        if (err != 0) return null;
        return string.IsNullOrWhiteSpace(info.viewGdiDeviceName)
            ? null
            : info.viewGdiDeviceName.Trim();
    }

    #region Win32 CCD P/Invoke Structures

    [StructLayout(LayoutKind.Sequential)]
    private struct LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINTL
    {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigRational
    {
        public uint Numerator;
        public uint Denominator;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfig2DRegion
    {
        public uint cx;
        public uint cy;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigPathSourceInfo
    {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigPathTargetInfo
    {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint outputTechnology;
        public uint rotation;
        public uint scaling;
        public DisplayConfigRational refreshRate;
        public uint scanLineOrdering;
        [MarshalAs(UnmanagedType.Bool)]
        public bool targetAvailable;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigPathInfo
    {
        public DisplayConfigPathSourceInfo sourceInfo;
        public DisplayConfigPathTargetInfo targetInfo;
        public uint flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigVideoSignalInfo
    {
        public ulong pixelRate;
        public DisplayConfigRational hSyncFreq;
        public DisplayConfigRational vSyncFreq;
        public DisplayConfig2DRegion activeSize;
        public DisplayConfig2DRegion totalSize;
        public uint videoStandard;
        public uint scanLineOrdering;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigTargetMode
    {
        public DisplayConfigVideoSignalInfo targetVideoSignalInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigSourceMode
    {
        public uint width;
        public uint height;
        public uint pixelFormat;
        public POINTL position;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct DisplayConfigModeInfo
    {
        [FieldOffset(0)] public uint infoType;
        [FieldOffset(4)] public uint id;
        [FieldOffset(8)] public LUID adapterId;
        [FieldOffset(16)] public DisplayConfigTargetMode targetMode;
        [FieldOffset(16)] public DisplayConfigSourceMode sourceMode;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayConfigDeviceInfoHeader
    {
        public int type;
        public uint size;
        public LUID adapterId;
        public uint id;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DisplayConfigTargetDeviceName
    {
        public DisplayConfigDeviceInfoHeader header;
        public uint flags;
        public uint outputTechnology;
        public ushort edidManufactureId;
        public ushort edidProductCodeId;
        public uint connectorInstance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
        public string monitorFriendlyDeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string monitorDevicePath;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DisplayConfigSourceDeviceName
    {
        public DisplayConfigDeviceInfoHeader header;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string viewGdiDeviceName;
    }

    [DllImport("user32.dll")]
    private static extern int GetDisplayConfigBufferSizes(
        uint flags,
        out uint numPathArrayElements,
        out uint numModeInfoArrayElements);

    [DllImport("user32.dll")]
    private static extern int QueryDisplayConfig(
        uint flags,
        ref uint numPathArrayElements,
        [Out] DisplayConfigPathInfo[] pathArray,
        ref uint numModeInfoArrayElements,
        [Out] DisplayConfigModeInfo[] modeInfoArray,
        IntPtr currentTopologyId);

    [DllImport("user32.dll")]
    private static extern int SetDisplayConfig(
        uint numPathArrayElements,
        [In] DisplayConfigPathInfo[]? pathArray,
        uint numModeInfoArrayElements,
        [In] DisplayConfigModeInfo[]? modeInfoArray,
        uint flags);

    [DllImport("user32.dll")]
    private static extern int DisplayConfigGetDeviceInfo(
        ref DisplayConfigTargetDeviceName deviceName);

    [DllImport("user32.dll")]
    private static extern int DisplayConfigGetDeviceInfo(
        ref DisplayConfigSourceDeviceName deviceName);

    #endregion
}
