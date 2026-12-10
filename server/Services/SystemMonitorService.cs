using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using IpadPcServer.Models;
using IpadPcServer.Native;
using LibreHardwareMonitor.Hardware;

namespace IpadPcServer.Services;

public sealed class SystemMonitorService : BackgroundService
{
    private readonly RealtimeHub _hub;
    private readonly Queue<SystemHistoryPointDto> _history = new();
    private readonly NvmlGpuMonitor _nvml = new();
    private Computer? _computer;
    private bool _lhmInitAttempted;
    private bool _lhmReady;

    // Fallback CPU delta via GetSystemTimes
    private ulong _prevIdle;
    private ulong _prevKernel;
    private ulong _prevUser;

    // Network throughput delta + Ping + Link metadata
    private long _prevNetSent;
    private long _prevNetRecv;
    private DateTime _prevNetSampleUtc = DateTime.UtcNow;
    private double? _lastPingMs;
    private IPAddress? _lastGatewayIp;
    private DateTime _lastPingSampleUtc = DateTime.MinValue;
    private int _pingInFlight;

    // Drive info cache (refreshed every 30s instead of every tick)
    private List<DiskDriveDto> _cachedDrives = [];
    private DateTime _lastDrivesSampleUtc = DateTime.MinValue;
    private bool _hasInitialSample;

    // Top-process CPU & memory cache (refreshed every ~3s when active)
    private readonly Dictionary<int, TimeSpan> _prevProcCpu = new();
    private DateTime _prevProcSampleUtc = DateTime.MinValue;
    private List<TopProcessDto> _cachedTopProcesses = [];

    private static readonly HashSet<string> ProtectedProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "idle", "system", "registry", "smss", "csrss", "wininit", "services",
        "lsass", "svchost", "winlogon", "dwm", "fontdrvhost", "memory compression",
        "audiodg", "spoolsv", "explorer", "SideCockpit", "IpadPcServer"
    };

    private SystemSnapshotDto _latest = new(
        0, null, "CPU", 0, null, "GPU", 0, 0, 0, 0, 0, [], false, []
    );

    public SystemMonitorService(RealtimeHub hub)
    {
        _hub = hub;
        // Defer LibreHardwareMonitor initialization until an iPad actually connects (~20MB RAM & 1.5s startup CPU saved!)
        SampleNetworkCounters(out _, out _);
        SampleCpuFallback();
    }

    public SystemSnapshotDto GetSnapshot() => _latest;

    private void EnsureHardwareMonitorInitialized()
    {
        if (_lhmInitAttempted) return;
        _lhmInitAttempted = true;
        try
        {
            _computer = new Computer
            {
                IsCpuEnabled = true,
                // Skip LHM's heavy GPU/NVAPI/HidSharp stack when native nvml.dll is available!
                IsGpuEnabled = !_nvml.IsAvailable,
                IsMemoryEnabled = false,
                IsMotherboardEnabled = false,
                IsStorageEnabled = false,
                IsNetworkEnabled = false
            };
            _computer.Open();
            _lhmReady = true;
        }
        catch
        {
            _lhmReady = false;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(2500));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                bool hasClients = _hub.ConnectedCount > 0;
                // Pause hardware sensor polling completely when no iPad/browser client is connected (0% idle CPU!)
                if (!_hasInitialSample || hasClients)
                {
                    if (hasClients)
                        EnsureHardwareMonitorInitialized();

                    var snap = CollectSample(hasClients);
                    _latest = snap;
                    _hasInitialSample = true;
                    if (hasClients)
                        await _hub.BroadcastAsync("system:update", snap, stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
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

    private SystemSnapshotDto CollectSample(bool hasClients = false)
    {
        double? cpuLoad = null;
        double? cpuTemp = null;
        string cpuName = "CPU";

        double? gpuLoad = null;
        double? gpuTemp = null;
        string gpuName = _nvml.IsAvailable ? _nvml.DeviceName : "GPU";

        // Ultra-fast native NVIDIA NVML sampling (0.01ms, 0 MB overhead)
        if (_nvml.IsAvailable && _nvml.TrySample(out double nvLoad, out double? nvTemp))
        {
            gpuLoad = nvLoad;
            gpuTemp = nvTemp;
        }

        double? memPercent = null;
        double memUsedGb = 0;
        double memTotalGb = 0;

        if (_lhmReady && _computer is not null)
        {
            try
            {
                foreach (var hw in _computer.Hardware)
                {
                    hw.Update();
                    foreach (var sub in hw.SubHardware)
                        sub.Update();

                    if (hw.HardwareType == HardwareType.Cpu)
                    {
                        cpuName = hw.Name;
                        foreach (var s in hw.Sensors)
                        {
                            if (s.SensorType == SensorType.Load && s.Value.HasValue &&
                                (s.Name.Contains("Total", StringComparison.OrdinalIgnoreCase) || cpuLoad is null))
                            {
                                cpuLoad = s.Value.Value;
                            }
                            else if (s.SensorType == SensorType.Temperature && s.Value.HasValue && s.Value.Value > 0 && s.Value.Value < 130)
                            {
                                bool preferred = s.Name.Contains("Package", StringComparison.OrdinalIgnoreCase)
                                    || s.Name.Contains("Tctl", StringComparison.OrdinalIgnoreCase)
                                    || s.Name.Contains("Tdie", StringComparison.OrdinalIgnoreCase)
                                    || s.Name.Contains("Core Max", StringComparison.OrdinalIgnoreCase)
                                    || s.Name.Contains("Core Average", StringComparison.OrdinalIgnoreCase);
                                if (preferred || cpuTemp is null)
                                    cpuTemp = s.Value.Value;
                            }
                        }
                    }
                    else if (hw.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel)
                    {
                        bool isDiscrete = hw.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd;
                        if (isDiscrete || gpuName == "GPU")
                        {
                            gpuName = hw.Name;
                            foreach (var s in hw.Sensors)
                            {
                                if (s.SensorType == SensorType.Load && s.Value.HasValue &&
                                    (s.Name.Contains("Core", StringComparison.OrdinalIgnoreCase) || s.Name.Contains("D3D 3D", StringComparison.OrdinalIgnoreCase)))
                                {
                                    gpuLoad = s.Value.Value;
                                }
                                else if (s.SensorType == SensorType.Temperature && s.Value.HasValue && s.Value.Value > 0 && s.Value.Value < 130)
                                {
                                    if (s.Name.Contains("Core", StringComparison.OrdinalIgnoreCase) || gpuTemp is null)
                                        gpuTemp = s.Value.Value;
                                }
                            }
                        }
                    }
                    else if (hw.HardwareType == HardwareType.Memory)
                    {
                        foreach (var s in hw.Sensors)
                        {
                            if (s.SensorType == SensorType.Load && s.Value.HasValue && s.Name.Equals("Memory", StringComparison.OrdinalIgnoreCase))
                                memPercent = s.Value.Value;
                            else if (s.SensorType == SensorType.Data && s.Value.HasValue)
                            {
                                if (s.Name.Equals("Memory Used", StringComparison.OrdinalIgnoreCase))
                                    memUsedGb = s.Value.Value;
                                else if (s.Name.Equals("Memory Available", StringComparison.OrdinalIgnoreCase))
                                    memTotalGb = memUsedGb + s.Value.Value;
                            }
                        }
                    }
                }
            }
            catch { }
        }

        // Fallbacks when sensors unavailable (e.g. non-admin)
        double finalCpu = Math.Clamp(Math.Round(cpuLoad ?? SampleCpuFallback(), 1), 0, 100);
        double finalGpu = Math.Clamp(Math.Round(gpuLoad ?? 0, 1), 0, 100);

        if (!memPercent.HasValue || memTotalGb <= 0)
        {
            var (pct, used, total) = SampleMemoryFallback();
            memPercent ??= pct;
            if (memTotalGb <= 0)
            {
                memUsedGb = used;
                memTotalGb = total;
            }
        }
        double finalMem = Math.Clamp(Math.Round(memPercent.Value, 1), 0, 100);

        SampleNetworkCounters(out double upKbps, out double downKbps, out double netUpBitsKbps, out double netDownBitsKbps, out string netMediaLabel, out long linkMbps, out IPAddress? gatewayIp);
        _lastGatewayIp = gatewayIp;
        if ((!_hasInitialSample || hasClients) && (DateTime.UtcNow - _lastPingSampleUtc).TotalSeconds >= 5.0)
        {
            _lastPingSampleUtc = DateTime.UtcNow;
            TriggerPingMeasurement(gatewayIp);
        }

        if ((DateTime.UtcNow - _lastDrivesSampleUtc).TotalSeconds >= 30 || _cachedDrives.Count == 0)
        {
            _cachedDrives = SampleDrives();
            _lastDrivesSampleUtc = DateTime.UtcNow;
        }
        var drives = _cachedDrives;

        if ((DateTime.UtcNow - _prevProcSampleUtc).TotalSeconds >= 2.8 || _cachedTopProcesses.Count == 0)
        {
            _cachedTopProcesses = SampleTopProcesses();
        }
        var topProcesses = _cachedTopProcesses;

        var point = new SystemHistoryPointDto(
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            finalCpu,
            finalGpu,
            finalMem,
            Math.Round(netDownBitsKbps, 1),
            Math.Round(netUpBitsKbps, 1)
        );
        _history.Enqueue(point);
        while (_history.Count > 60)
            _history.Dequeue();

        return new SystemSnapshotDto(
            CpuPercent: finalCpu,
            CpuTempC: cpuTemp.HasValue ? Math.Round(cpuTemp.Value, 0) : null,
            CpuName: cpuName,
            GpuPercent: finalGpu,
            GpuTempC: gpuTemp.HasValue ? Math.Round(gpuTemp.Value, 0) : null,
            GpuName: gpuName,
            MemoryPercent: finalMem,
            MemoryUsedGb: Math.Round(memUsedGb, 1),
            MemoryTotalGb: Math.Round(memTotalGb, 1),
            NetworkUpKbps: Math.Round(upKbps, 1),
            NetworkDownKbps: Math.Round(downKbps, 1),
            Drives: drives,
            HasAdminSensors: cpuTemp.HasValue,
            History: _history.ToList(),
            NetDownKbps: Math.Round(netDownBitsKbps, 1),
            NetUpKbps: Math.Round(netUpBitsKbps, 1),
            NetworkPingMs: _lastPingMs,
            NetworkMediaLabel: netMediaLabel,
            NetworkLinkSpeedMbps: linkMbps,
            TopProcesses: topProcesses
        );
    }

    public List<TopProcessDto> GetTopProcesses() => _cachedTopProcesses;

    public (bool ok, string message) KillProcess(int pid)
    {
        if (pid <= 4 || pid == Environment.ProcessId)
            return (false, "システム重要プロセスは終了できません");

        try
        {
            using var proc = Process.GetProcessById(pid);
            string name = proc.ProcessName;
            if (ProtectedProcessNames.Contains(name))
                return (false, $"{name} は保護対象プロセスのため終了できません");

            proc.Kill(entireProcessTree: false);
            _cachedTopProcesses = _cachedTopProcesses.Where(p => p.Pid != pid).ToList();
            return (true, $"{name} (PID {pid}) を終了しました");
        }
        catch (ArgumentException)
        {
            return (false, "プロセスはすでに終了しています");
        }
        catch (Exception ex)
        {
            return (false, $"プロセス終了に失敗しました: {ex.Message}");
        }
    }

    private List<TopProcessDto> SampleTopProcesses()
    {
        var nowUtc = DateTime.UtcNow;
        double elapsedMs = _prevProcSampleUtc == DateTime.MinValue
            ? 0
            : (nowUtc - _prevProcSampleUtc).TotalMilliseconds;
        int cpuCores = Math.Max(1, Environment.ProcessorCount);
        var nextCpuMap = new Dictionary<int, TimeSpan>();
        var list = new List<TopProcessDto>();

        try
        {
            foreach (var p in Process.GetProcesses())
            {
                using (p)
                {
                    try
                    {
                        if (p.Id <= 4) continue;
                        string name = p.ProcessName;
                        if (string.IsNullOrWhiteSpace(name) ||
                            string.Equals(name, "Idle", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(name, "System", StringComparison.OrdinalIgnoreCase))
                            continue;

                        double memMb = Math.Round(p.WorkingSet64 / (1024.0 * 1024.0), 1);
                        double cpuPct = 0;

                        try
                        {
                            var cpuTime = p.TotalProcessorTime;
                            nextCpuMap[p.Id] = cpuTime;
                            if (elapsedMs > 200 && _prevProcCpu.TryGetValue(p.Id, out var prevTime))
                            {
                                double deltaMs = (cpuTime - prevTime).TotalMilliseconds;
                                cpuPct = Math.Clamp(Math.Round((deltaMs / (elapsedMs * cpuCores)) * 100.0, 1), 0, 100);
                            }
                        }
                        catch
                        {
                            // Access denied to CPU times for elevated processes; memory is still valid
                        }

                        list.Add(new TopProcessDto(p.Id, name, cpuPct, memMb));
                    }
                    catch { }
                }
            }
        }
        catch { }

        _prevProcCpu.Clear();
        foreach (var kv in nextCpuMap)
            _prevProcCpu[kv.Key] = kv.Value;
        _prevProcSampleUtc = nowUtc;

        return list
            .OrderByDescending(x => x.CpuPercent > 0.1 ? x.CpuPercent * 1000.0 + x.MemoryMb : x.MemoryMb)
            .Take(5)
            .ToList();
    }

    private double SampleCpuFallback()
    {
        if (!GetSystemTimes(out var idle, out var kernel, out var user))
            return 0;

        ulong i = FileTimeToUInt64(idle);
        ulong k = FileTimeToUInt64(kernel);
        ulong u = FileTimeToUInt64(user);

        ulong dIdle = i - _prevIdle;
        ulong dKernel = k - _prevKernel;
        ulong dUser = u - _prevUser;

        _prevIdle = i;
        _prevKernel = k;
        _prevUser = u;

        ulong total = dKernel + dUser;
        if (total == 0) return 0;
        return Math.Clamp((1.0 - (double)dIdle / total) * 100.0, 0, 100);
    }

    private static (double pct, double usedGb, double totalGb) SampleMemoryFallback()
    {
        var status = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        if (!GlobalMemoryStatusEx(ref status) || status.ullTotalPhys == 0)
            return (0, 0, 0);

        double totalGb = status.ullTotalPhys / (1024.0 * 1024.0 * 1024.0);
        double availGb = status.ullAvailPhys / (1024.0 * 1024.0 * 1024.0);
        double usedGb = Math.Max(0, totalGb - availGb);
        return (status.dwMemoryLoad, usedGb, totalGb);
    }

    private void TriggerPingMeasurement(IPAddress? gatewayIp)
    {
        if (Interlocked.Exchange(ref _pingInFlight, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                using var ping = new Ping();
                // Try public DNS first for real internet latency, fall back to local gateway if ICMP outbound is blocked
                IPAddress[] targets = gatewayIp is not null
                    ? [IPAddress.Parse("1.1.1.1"), gatewayIp]
                    : [IPAddress.Parse("1.1.1.1")];

                foreach (var target in targets)
                {
                    try
                    {
                        var reply = await ping.SendPingAsync(target, 650);
                        if (reply.Status == IPStatus.Success)
                        {
                            _lastPingMs = reply.RoundtripTime;
                            return;
                        }
                    }
                    catch { }
                }
            }
            catch { }
            finally
            {
                Interlocked.Exchange(ref _pingInFlight, 0);
            }
        });
    }

    private void SampleNetworkCounters(out double upKbps, out double downKbps)
        => SampleNetworkCounters(out upKbps, out downKbps, out _, out _, out _, out _, out _);

    private void SampleNetworkCounters(
        out double upKbps,
        out double downKbps,
        out double netUpBitsKbps,
        out double netDownBitsKbps,
        out string netMediaLabel,
        out long linkMbps,
        out IPAddress? gatewayIp)
    {
        upKbps = 0;
        downKbps = 0;
        netUpBitsKbps = 0;
        netDownBitsKbps = 0;
        netMediaLabel = "";
        linkMbps = 0;
        gatewayIp = _lastGatewayIp;

        try
        {
            long sent = 0;
            long recv = 0;
            int bestPriority = -1;

            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                if (nic.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Hyper-V", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("WSL", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Loopback", StringComparison.OrdinalIgnoreCase) ||
                    nic.Description.Contains("Tailscale", StringComparison.OrdinalIgnoreCase))
                    continue;

                var stats = nic.GetIPStatistics();
                sent += stats.BytesSent;
                recv += stats.BytesReceived;

                var ipProps = nic.GetIPProperties();
                var gw = ipProps.GatewayAddresses
                    .Select(g => g.Address)
                    .FirstOrDefault(a => a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && !IPAddress.IsLoopback(a));

                bool isWifi = nic.NetworkInterfaceType == NetworkInterfaceType.Wireless80211;
                bool isEthernet = nic.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT or NetworkInterfaceType.FastEthernetFx;
                int prio = (gw is not null ? 10 : 0) + (isEthernet ? 4 : isWifi ? 3 : 1);
                if (prio > bestPriority && nic.Speed > 0)
                {
                    bestPriority = prio;
                    netMediaLabel = isWifi ? "Wi-Fi" : "有線";
                    linkMbps = Math.Max(1, nic.Speed / 1_000_000L);
                    if (gw is not null)
                        gatewayIp = gw;
                }
            }

            var now = DateTime.UtcNow;
            double secs = Math.Max(0.2, (now - _prevNetSampleUtc).TotalSeconds);
            if (_prevNetSent > 0 && sent >= _prevNetSent)
            {
                long deltaSent = sent - _prevNetSent;
                upKbps = deltaSent / 1024.0 / secs;                  // KB/s (legacy field)
                netUpBitsKbps = (deltaSent * 8.0) / 1000.0 / secs;     // kbps (bits/s)
            }
            if (_prevNetRecv > 0 && recv >= _prevNetRecv)
            {
                long deltaRecv = recv - _prevNetRecv;
                downKbps = deltaRecv / 1024.0 / secs;                // KB/s (legacy field)
                netDownBitsKbps = (deltaRecv * 8.0) / 1000.0 / secs;   // kbps (bits/s)
            }

            _prevNetSent = sent;
            _prevNetRecv = recv;
            _prevNetSampleUtc = now;
        }
        catch { }
    }

    private static List<DiskDriveDto> SampleDrives()
    {
        var list = new List<DiskDriveDto>();
        try
        {
            foreach (var d in DriveInfo.GetDrives())
            {
                if (!d.IsReady || d.DriveType is not (DriveType.Fixed or DriveType.Removable))
                    continue;
                double totalGb = d.TotalSize / (1024.0 * 1024.0 * 1024.0);
                double freeGb = d.AvailableFreeSpace / (1024.0 * 1024.0 * 1024.0);
                double usedGb = Math.Max(0, totalGb - freeGb);
                double pct = totalGb > 0 ? (usedGb / totalGb) * 100.0 : 0;
                list.Add(new DiskDriveDto(
                    d.Name.TrimEnd('\\'),
                    string.IsNullOrWhiteSpace(d.VolumeLabel) ? "ローカルディスク" : d.VolumeLabel,
                    Math.Round(usedGb, 1),
                    Math.Round(totalGb, 1),
                    Math.Round(pct, 1)
                ));
            }
        }
        catch { }
        return list;
    }

    public override void Dispose()
    {
        try { _computer?.Close(); } catch { }
        try { _nvml.Dispose(); } catch { }
        base.Dispose();
    }

    private static ulong FileTimeToUInt64(FILETIME ft) => ((ulong)ft.dwHighDateTime << 32) | ft.dwLowDateTime;

    [StructLayout(LayoutKind.Sequential)]
    private struct FILETIME
    {
        public uint dwLowDateTime;
        public uint dwHighDateTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetSystemTimes(out FILETIME lpIdleTime, out FILETIME lpKernelTime, out FILETIME lpUserTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);
}
