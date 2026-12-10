using System.Diagnostics;
using System.Runtime;
using System.Runtime.InteropServices;

namespace IpadPcServer.Services;

/// <summary>
/// Compacts managed heap and trims cold startup/idle WorkingSet pages once after startup warmup
/// and whenever all iPad/browser clients disconnect, keeping idle RAM usage at the physical minimum.
/// </summary>
public sealed class MemoryTrimService : BackgroundService
{
    private readonly RealtimeHub _hub;

    public MemoryTrimService(RealtimeHub hub)
    {
        _hub = hub;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            // Wait for startup init (Discord IPC, OBS WS, initial snapshots) to settle
            await Task.Delay(TimeSpan.FromSeconds(8), stoppingToken);
            TrimNow();

            bool wasActive = _hub.ConnectedCount > 0;
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
            while (!stoppingToken.IsCancellationRequested)
            {
                await timer.WaitForNextTickAsync(stoppingToken);
                bool activeNow = _hub.ConnectedCount > 0;
                if (wasActive && !activeNow)
                {
                    TrimNow();
                }
                wasActive = activeNow;
            }
        }
        catch (OperationCanceledException) { }
        catch { }
    }

    public static void TrimNow()
    {
        try
        {
            GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
            GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking: true, compacting: true);
            GC.WaitForPendingFinalizers();
            GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking: true, compacting: true);
            EmptyWorkingSet(Process.GetCurrentProcess().Handle);
        }
        catch { }
    }

    [DllImport("psapi.dll", SetLastError = true)]
    private static extern bool EmptyWorkingSet(IntPtr hProcess);
}
