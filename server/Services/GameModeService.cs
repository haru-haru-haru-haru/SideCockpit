using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

/// <summary>
/// Detects currently running Steam games and user-configured game processes,
/// automatically applying audio presets and starting OBS Replay Buffer if configured.
/// Also tracks whether Discord / Discord PTB is running.
/// Uses lightweight Win32 Toolhelp + single-pass EnumWindows + QueryFullProcessImageNameW
/// (~0.3ms per poll, zero Process.MainWindowHandle O(N*M) enumeration).
/// </summary>
public sealed class GameModeService : BackgroundService
{
    private readonly ConfigStore _configStore;
    private readonly AudioService _audioService;
    private readonly ObsWebSocketService _obsService;
    private readonly RealtimeHub _hub;

    private List<SteamGameEntry> _steamGames = [];
    private DateTime _lastSteamScanUtc = DateTime.MinValue;
    private string? _lastDetectedProcess;
    private GameStateDto _latest = new(false, null, null, null, null, false);
    private string _lastSignature = string.Empty;

    // Cache PID -> full executable path for visible top-level windows so we don't re-query every poll
    private readonly Dictionary<int, string?> _windowExeCache = new();

    public GameModeService(
        ConfigStore configStore,
        AudioService audioService,
        ObsWebSocketService obsService,
        RealtimeHub hub)
    {
        _configStore = configStore;
        _audioService = audioService;
        _obsService = obsService;
        _hub = hub;
    }

    public GameStateDto GetSnapshot() => _latest;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(6));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await CheckRunningGamesAsync();
            }
            catch { }

            try
            {
                await timer.WaitForNextTickAsync(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task CheckRunningGamesAsync()
    {
        var cfg = _configStore.GetSnapshot();
        var gm = cfg.GameMode;

        // Zero-CPU idle fast-path: if no iPad is connected and Game Mode automation is disabled, skip all checks
        if (_hub.ConnectedCount == 0 && !gm.Enabled)
            return;

        if ((DateTime.UtcNow - _lastSteamScanUtc).TotalMinutes >= 10)
        {
            _steamGames = ScanSteamInstallDirs();
            _lastSteamScanUtc = DateTime.UtcNow;
        }

        bool discordRunning = false;
        string? detectedName = null;
        string? detectedProc = null;
        string? detectedSteamId = null;
        GameModeRule? matchedRule = null;

        // 1. Ultra-fast single Win32 process snapshot (~0.2ms, zero .NET Process object allocations)
        var runningProcNames = SnapshotProcessNames();

        if (runningProcNames.Contains("Discord") ||
            runningProcNames.Contains("DiscordPTB") ||
            runningProcNames.Contains("DiscordCanary"))
        {
            discordRunning = true;
        }

        // Check user-defined game rules first (O(rules.Count) HashSet lookup)
        foreach (var r in gm.Rules)
        {
            if (string.IsNullOrWhiteSpace(r.ProcessName)) continue;
            string clean = r.ProcessName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                ? r.ProcessName[..^4]
                : r.ProcessName;
            if (runningProcNames.Contains(clean))
            {
                matchedRule = r;
                detectedName = string.IsNullOrWhiteSpace(r.Name) ? clean : r.Name;
                detectedProc = clean;
                break;
            }
        }

        // 2. Check Steam games via a SINGLE EnumWindows pass over visible windows (~10-20 PIDs total!)
        // Skip EnumWindows when idle and no generic Steam automation is enabled
        bool needSteamCheck = _hub.ConnectedCount > 0 || gm.AutoStartReplayOnAnySteamGame || !string.IsNullOrWhiteSpace(gm.DefaultGamePresetId);
        if (detectedName is null && needSteamCheck && _steamGames.Count > 0)
        {
            var visiblePids = GetVisibleWindowPids();

            // Prune closed PIDs from cache
            if (_windowExeCache.Count > 0)
            {
                var stale = _windowExeCache.Keys.Where(pid => !visiblePids.Contains(pid)).ToList();
                foreach (int pid in stale)
                    _windowExeCache.Remove(pid);
            }

            foreach (int pid in visiblePids)
            {
                if (!_windowExeCache.TryGetValue(pid, out string? exePath))
                {
                    exePath = QueryProcessExePath(pid);
                    _windowExeCache[pid] = exePath;
                }

                if (string.IsNullOrEmpty(exePath)) continue;

                var steamHit = _steamGames.FirstOrDefault(g =>
                    exePath.StartsWith(g.InstallFullPath, StringComparison.OrdinalIgnoreCase));
                if (steamHit is not null)
                {
                    detectedName = steamHit.Name;
                    detectedProc = Path.GetFileNameWithoutExtension(exePath);
                    detectedSteamId = steamHit.AppId;
                    break;
                }
            }
        }

        string? appliedPresetName = _latest.AppliedPresetName;

        // Trigger automation ONCE when transitioning into a newly launched game
        if (gm.Enabled && detectedProc is not null && !string.Equals(detectedProc, _lastDetectedProcess, StringComparison.OrdinalIgnoreCase))
        {
            _lastDetectedProcess = detectedProc;
            appliedPresetName = null;

            string? presetId = matchedRule?.PresetId ?? gm.DefaultGamePresetId;
            if (!string.IsNullOrWhiteSpace(presetId))
            {
                var preset = cfg.Presets.FirstOrDefault(x => x.Id == presetId);
                if (preset is not null)
                {
                    _audioService.ApplyPreset(preset);
                    appliedPresetName = preset.Name;
                    await _hub.BroadcastAsync("obs:toast", new
                    {
                        kind = "info",
                        message = $"🎮 {detectedName} を検知 → プリセット「{preset.Name}」を適用しました"
                    });
                }
            }

            bool wantReplay = matchedRule?.AutoStartReplayBuffer ?? gm.AutoStartReplayOnAnySteamGame;
            if (wantReplay)
            {
                var obsSnap = _obsService.GetSnapshot();
                if (obsSnap.Connected && !obsSnap.ReplayBufferActive)
                {
                    var (ok, _) = await _obsService.StartReplayBufferAsync();
                    if (ok)
                    {
                        await _hub.BroadcastAsync("obs:toast", new
                        {
                            kind = "success",
                            message = $"🎮 {detectedName} 検知 → OBSリプレイバッファを自動開始しました"
                        });
                    }
                }
            }
        }
        else if (detectedProc is null)
        {
            _lastDetectedProcess = null;
            appliedPresetName = null;
        }

        var next = new GameStateDto(
            IsPlaying: detectedName is not null,
            GameName: detectedName,
            ProcessName: detectedProc,
            SteamAppId: detectedSteamId,
            AppliedPresetName: appliedPresetName,
            DiscordRunning: discordRunning
        );

        _latest = next;
        if (_hub.ConnectedCount > 0)
        {
            string sig = JsonSerializer.Serialize(next);
            if (sig != _lastSignature)
            {
                _lastSignature = sig;
                await _hub.BroadcastAsync("game:update", next);
            }
        }
        else
        {
            _lastSignature = string.Empty;
        }
    }

    private static HashSet<string> SnapshotProcessNames()
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        IntPtr snap = CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
        if (snap == IntPtr.Zero || snap == InvalidHandleValue)
            return names;

        try
        {
            var entry = new PROCESSENTRY32W { dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32W>() };
            if (Process32FirstW(snap, ref entry))
            {
                do
                {
                    string exe = entry.szExeFile;
                    if (!string.IsNullOrEmpty(exe))
                    {
                        if (exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                            exe = exe[..^4];
                        names.Add(exe);
                    }
                }
                while (Process32NextW(snap, ref entry));
            }
        }
        finally
        {
            CloseHandle(snap);
        }

        return names;
    }

    private static HashSet<int> GetVisibleWindowPids()
    {
        var pids = new HashSet<int>();
        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd)) return true;
            if (GetWindowTextLengthW(hwnd) <= 0) return true;
            GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid > 0) pids.Add((int)pid);
            return true;
        }, IntPtr.Zero);
        return pids;
    }

    private static string? QueryProcessExePath(int pid)
    {
        IntPtr hProc = OpenProcess(ProcessQueryLimitedInformation, false, (uint)pid);
        if (hProc == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(512);
            int size = sb.Capacity;
            if (QueryFullProcessImageNameW(hProc, 0, sb, ref size))
                return sb.ToString();
            return null;
        }
        finally
        {
            CloseHandle(hProc);
        }
    }

    private const uint Th32csSnapProcess = 0x00000002;
    private const uint ProcessQueryLimitedInformation = 0x1000;
    private static readonly IntPtr InvalidHandleValue = new(-1);

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PROCESSENTRY32W
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32FirstW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32NextW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLengthW(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    private static List<SteamGameEntry> ScanSteamInstallDirs()
    {
        var results = new List<SteamGameEntry>();
        var libraryPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (string steamDir in new[] { @"C:\Program Files (x86)\Steam", @"C:\Program Files\Steam" })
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

        foreach (string steamApps in libraryPaths)
        {
            if (!Directory.Exists(steamApps)) continue;
            try
            {
                foreach (string acf in Directory.EnumerateFiles(steamApps, "appmanifest_*.acf"))
                {
                    string text = File.ReadAllText(acf);
                    var idM = Regex.Match(text, "\"appid\"\\s+\"(\\d+)\"");
                    var nameM = Regex.Match(text, "\"name\"\\s+\"([^\"]+)\"");
                    var dirM = Regex.Match(text, "\"installdir\"\\s+\"([^\"]+)\"");
                    if (!idM.Success || !nameM.Success || !dirM.Success) continue;

                    string name = nameM.Groups[1].Value;
                    if (name.Contains("Steamworks", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Redistributable", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Wallpaper Engine", StringComparison.OrdinalIgnoreCase))
                        continue;

                    string fullPath = Path.Combine(steamApps, "common", dirM.Groups[1].Value);
                    if (Directory.Exists(fullPath))
                    {
                        results.Add(new SteamGameEntry(idM.Groups[1].Value, name, fullPath));
                    }
                }
            }
            catch { }
        }

        return results;
    }

    private sealed record SteamGameEntry(string AppId, string Name, string InstallFullPath);
}
