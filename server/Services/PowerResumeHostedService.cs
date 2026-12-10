using Microsoft.Win32;

namespace IpadPcServer.Services;

/// <summary>
/// Listens for Windows Sleep/Hibernate resume events (PowerModes.Resume) and triggers
/// a clean refresh of Calendar, Audio, System, Media, and Timer snapshots to all connected iPads.
/// </summary>
public sealed class PowerResumeHostedService : IHostedService
{
    private readonly RealtimeHub _hub;
    private readonly AudioService _audio;
    private readonly SystemMonitorService _system;
    private readonly MediaService _media;
    private readonly GoogleCalendarService _calendar;
    private readonly TimerService _timers;
    private int _refreshing;

    public PowerResumeHostedService(
        RealtimeHub hub,
        AudioService audio,
        SystemMonitorService system,
        MediaService media,
        GoogleCalendarService calendar,
        TimerService timers)
    {
        _hub = hub;
        _audio = audio;
        _system = system;
        _media = media;
        _calendar = calendar;
        _timers = timers;
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            SystemEvents.PowerModeChanged += OnPowerModeChanged;
        }
        catch { }
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        try
        {
            SystemEvents.PowerModeChanged -= OnPowerModeChanged;
        }
        catch { }
        return Task.CompletedTask;
    }

    private void OnPowerModeChanged(object? sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode != PowerModes.Resume) return;
        if (Interlocked.Exchange(ref _refreshing, 1) == 1) return;

        _ = Task.Run(async () =>
        {
            try
            {
                // Allow NIC & audio drivers a moment to settle after Windows wakes from sleep
                await Task.Delay(2500);
                await _hub.BroadcastAsync("audio:update", _audio.GetSnapshot());
                await _hub.BroadcastAsync("system:update", _system.GetSnapshot());
                await _hub.BroadcastAsync("media:update", _media.GetSnapshot());
                await _hub.BroadcastAsync("timer:update", _timers.GetSnapshot());
                await _calendar.RefreshNowAsync();
            }
            catch { }
            finally
            {
                Interlocked.Exchange(ref _refreshing, 0);
            }
        });
    }
}
