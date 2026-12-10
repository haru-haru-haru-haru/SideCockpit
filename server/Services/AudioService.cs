using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Text.Json;
using IpadPcServer.Models;
using IpadPcServer.Native;
using NAudio.CoreAudioApi;

namespace IpadPcServer.Services;

public sealed class AudioService : BackgroundService
{
    private readonly ConfigStore _configStore;
    private readonly RealtimeHub _hub;
    private readonly AudioPolicyConfigClient _policyRouting;

    // Separate locks: _sessionComLock serializes IAudioSessionManager2 RCW access
    // so the 120ms meter loop can NEVER race with session enumeration or volume mutation.
    private readonly object _pollLock = new();
    private readonly object _sessionComLock = new();
    private readonly object _stateLock = new();

    private readonly ConcurrentDictionary<string, byte[]> _iconCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<int, CachedProcessInfo> _processInfoCache = new();
    private readonly ConcurrentDictionary<string, HashSet<string>> _sessionDeviceMap = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, PendingVolumeOp> _pendingVolumes = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim _volumeSignal = new(0);

    private MMDeviceEnumerator? _fastEnumerator;
    private long _lastFastMutateTick;
    private HashSet<string> _activeCaptureProcesses = new(StringComparer.OrdinalIgnoreCase);
    private AudioSnapshotDto _latest = new([], new MicStateDto(null, "マイク", 0, false, false), [], false);
    private string _lastSignature = string.Empty;

    public AudioService(ConfigStore configStore, RealtimeHub hub)
    {
        _configStore = configStore;
        _hub = hub;
        _policyRouting = new AudioPolicyConfigClient();
        RefreshNow(broadcastIfChanged: false);
    }

    public AudioSnapshotDto GetSnapshot() => _latest;

    public bool IsCaptureProcessActive(string processName)
    {
        lock (_stateLock)
        {
            return _activeCaptureProcesses.Contains(processName);
        }
    }

    public byte[]? GetCachedProcessIcon(string key)
        => _iconCache.TryGetValue(key, out var bytes) ? bytes : null;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var volumeWorker = Task.Run(() => RunVolumeCoalescingWorkerAsync(stoppingToken), stoppingToken);
        var meterWorker = Task.Run(() => RunAudioMeterLoopAsync(stoppingToken), stoppingToken);

        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(2000));
        int idleSkip = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                // When no iPad/browser is connected, slow session polling to ~30s (near 0% idle CPU!)
                bool hasClients = _hub.ConnectedCount > 0;
                if (!hasClients && (++idleSkip % 15 != 0))
                {
                    await timer.WaitForNextTickAsync(stoppingToken);
                    continue;
                }
                if (hasClients) idleSkip = 0;

                // Defer background COM polling while the user is actively dragging a fader
                long elapsedSinceDrag = Environment.TickCount64 - Interlocked.Read(ref _lastFastMutateTick);
                if (elapsedSinceDrag >= 450)
                {
                    RefreshNow(broadcastIfChanged: hasClients);
                }
            }
            catch
            {
                // Ignore transient COM enumeration errors
            }

            try
            {
                await timer.WaitForNextTickAsync(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }

        try { await Task.WhenAll(volumeWorker, meterWorker); } catch { }
    }

    private async Task RunAudioMeterLoopAsync(CancellationToken ct)
    {
        bool lastWasSilent = false;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (_hub.ConnectedCount == 0)
                {
                    await Task.Delay(1000, ct);
                    continue;
                }

                // Skip sampling while actively dragging a fader or if session COM lock is busy
                bool dragging = (Environment.TickCount64 - Interlocked.Read(ref _lastFastMutateTick)) < 250;
                if (!dragging && Monitor.TryEnter(_sessionComLock))
                {
                    AudioMetersDto meters;
                    try
                    {
                        var snap = _latest;
                        var deviceIds = snap.OutputDevices.Where(d => !d.Hidden).Select(d => d.Id).ToList();
                        meters = NativeAudioMeters.SampleMeters(
                            deviceIds,
                            snap.Microphone.Available ? snap.Microphone.Id : null,
                            (pid, isSystem) =>
                            {
                                if (isSystem) return "system";
                                if (pid <= 0) return null;
                                if (_processInfoCache.TryGetValue(pid, out var cached) && !string.IsNullOrEmpty(cached.ProcessName))
                                    return cached.ProcessName.ToLowerInvariant();
                                return null;
                            }
                        );
                    }
                    finally
                    {
                        Monitor.Exit(_sessionComLock);
                    }

                    bool isSilent = meters.Mic < 0.005f
                        && meters.Devices.Values.All(v => v < 0.005f)
                        && meters.Sessions.Values.All(v => v < 0.005f);

                    if (!isSilent || !lastWasSilent)
                    {
                        lastWasSilent = isSilent;
                        await _hub.BroadcastAsync("audio:meters", meters, ct);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch { }

            try
            {
                await Task.Delay(180, ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    /// <summary>
    /// Enqueues a volume change with latest-value coalescing (conflation).
    /// Returns immediately (&lt;0.01ms) so WebSocket receive loop never backs up during fast drags.
    /// </summary>
    public void EnqueueDeviceVolume(string deviceId, int volume, string? sourceClientId)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);
        _pendingVolumes[$"dev:{deviceId}"] = new PendingVolumeOp(VolumeTargetKind.Device, deviceId, Math.Clamp(volume, 0, 100), sourceClientId);
        if (_volumeSignal.CurrentCount == 0) _volumeSignal.Release();
    }

    public void EnqueueMicVolume(int volume, string? sourceClientId)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);
        _pendingVolumes["mic"] = new PendingVolumeOp(VolumeTargetKind.Mic, string.Empty, Math.Clamp(volume, 0, 100), sourceClientId);
        if (_volumeSignal.CurrentCount == 0) _volumeSignal.Release();
    }

    public void EnqueueSessionVolume(string sessionKey, int volume, string? sourceClientId)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);
        _pendingVolumes[$"app:{sessionKey}"] = new PendingVolumeOp(VolumeTargetKind.Session, sessionKey, Math.Clamp(volume, 0, 100), sourceClientId);
        if (_volumeSignal.CurrentCount == 0) _volumeSignal.Release();
    }

    private async Task RunVolumeCoalescingWorkerAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await _volumeSignal.WaitAsync(ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }

            while (!_pendingVolumes.IsEmpty && !ct.IsCancellationRequested)
            {
                foreach (var key in _pendingVolumes.Keys)
                {
                    if (!_pendingVolumes.TryRemove(key, out var op)) continue;
                    try
                    {
                        switch (op.Kind)
                        {
                            case VolumeTargetKind.Device:
                                SetDeviceVolume(op.TargetId, op.Volume, op.SourceClientId);
                                break;
                            case VolumeTargetKind.Mic:
                                SetMicVolume(op.Volume, op.SourceClientId);
                                break;
                            case VolumeTargetKind.Session:
                                SetSessionVolume(op.TargetId, op.Volume, op.SourceClientId);
                                break;
                        }
                    }
                    catch { }
                }
            }
        }
    }

    public void RefreshNow(bool broadcastIfChanged = true)
    {
        AudioSnapshotDto? snapshot;
        lock (_pollLock)
        {
            snapshot = CaptureSnapshotUnlocked();
        }

        if (snapshot is null)
            return;

        // If a fast drag occurred while we were enumerating, do not overwrite fresh volume values
        if (Environment.TickCount64 - Interlocked.Read(ref _lastFastMutateTick) < 350)
            return;

        if (!broadcastIfChanged || _hub.ConnectedCount == 0)
        {
            lock (_stateLock)
            {
                _latest = snapshot;
                _lastSignature = string.Empty;
            }
            return;
        }

        string sig = JsonSerializer.Serialize(snapshot);
        bool changed;
        lock (_stateLock)
        {
            _latest = snapshot;
            changed = sig != _lastSignature;
            if (changed)
                _lastSignature = sig;
        }

        if (changed)
        {
            _ = _hub.BroadcastAsync("audio:update", snapshot);
        }
    }

    public bool SetDeviceVolume(string deviceId, int volume, string? sourceClientId = null)
    {
        int clamped = Math.Clamp(volume, 0, 100);
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok = false;
        lock (_sessionComLock)
        {
            try
            {
                var enumerator = GetFastEnumeratorUnlocked();
                using var device = enumerator.GetDevice(deviceId);
                device.AudioEndpointVolume.MasterVolumeLevelScalar = clamped / 100f;
                ok = true;
            }
            catch
            {
                ResetFastEnumeratorUnlocked();
            }
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with
                {
                    OutputDevices = snap.OutputDevices
                        .Select(d => d.Id == deviceId ? d with { Volume = clamped } : d)
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool SetDeviceMute(string deviceId, bool muted, string? sourceClientId = null)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok = false;
        lock (_sessionComLock)
        {
            try
            {
                var enumerator = GetFastEnumeratorUnlocked();
                using var device = enumerator.GetDevice(deviceId);
                device.AudioEndpointVolume.Mute = muted;
                ok = true;
            }
            catch
            {
                ResetFastEnumeratorUnlocked();
            }
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with
                {
                    OutputDevices = snap.OutputDevices
                        .Select(d => d.Id == deviceId ? d with { Muted = muted } : d)
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool SetDefaultOutputDevice(string deviceId, string? sourceClientId = null)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok;
        lock (_sessionComLock)
        {
            ok = PolicyConfigClient.SetDefaultEndpoint(deviceId);
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with
                {
                    OutputDevices = snap.OutputDevices
                        .Select(d => d with { IsDefault = string.Equals(d.Id, deviceId, StringComparison.OrdinalIgnoreCase) })
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
            ScheduleDeferredRefresh(120);
        }
        return ok;
    }

    public bool SetMicVolume(int volume, string? sourceClientId = null)
    {
        int clamped = Math.Clamp(volume, 0, 100);
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok = false;
        lock (_sessionComLock)
        {
            try
            {
                var enumerator = GetFastEnumeratorUnlocked();
                using var mic = GetDefaultMicUnlocked(enumerator);
                if (mic is not null)
                {
                    mic.AudioEndpointVolume.MasterVolumeLevelScalar = clamped / 100f;
                    ok = true;
                }
            }
            catch
            {
                ResetFastEnumeratorUnlocked();
            }
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with { Microphone = snap.Microphone with { Volume = clamped } },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool SetMicMute(bool muted, string? sourceClientId = null)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok = false;
        lock (_sessionComLock)
        {
            try
            {
                var enumerator = GetFastEnumeratorUnlocked();
                using var mic = GetDefaultMicUnlocked(enumerator);
                if (mic is not null)
                {
                    mic.AudioEndpointVolume.Mute = muted;
                    ok = true;
                }
            }
            catch
            {
                ResetFastEnumeratorUnlocked();
            }
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with { Microphone = snap.Microphone with { Muted = muted } },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool ToggleMicMute() => SetMicMute(!_latest.Microphone.Muted);

    public bool SetSessionVolume(string sessionKey, int volume, string? sourceClientId = null)
    {
        int clamped = Math.Clamp(volume, 0, 100);
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok;
        lock (_sessionComLock)
        {
            var targetDevices = GetCandidateDevicesForSession(sessionKey);
            Guid ctx = Guid.Empty;
            ok = NativeAudioSessions.MutateMatchingSessions(
                targetDevices,
                (pid, isSystem, displayName) => IsSessionMatchFast(sessionKey, pid, isSystem, displayName),
                (vol, _) => vol.SetMasterVolume(clamped / 100f, ref ctx)
            );
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with
                {
                    Sessions = snap.Sessions
                        .Select(s => string.Equals(s.Key, sessionKey, StringComparison.OrdinalIgnoreCase)
                            ? s with { Volume = clamped }
                            : s)
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool SetSessionMute(string sessionKey, bool muted, string? sourceClientId = null)
    {
        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok;
        lock (_sessionComLock)
        {
            var targetDevices = GetCandidateDevicesForSession(sessionKey);
            Guid ctx = Guid.Empty;
            ok = NativeAudioSessions.MutateMatchingSessions(
                targetDevices,
                (pid, isSystem, displayName) => IsSessionMatchFast(sessionKey, pid, isSystem, displayName),
                (vol, _) => vol.SetMute(muted, ref ctx)
            );
        }

        if (ok)
        {
            PatchStateAndBroadcast(
                snap => snap with
                {
                    Sessions = snap.Sessions
                        .Select(s => string.Equals(s.Key, sessionKey, StringComparison.OrdinalIgnoreCase)
                            ? s with { Muted = muted }
                            : s)
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
        }
        return ok;
    }

    public bool SetSessionOutputDevice(string sessionKey, string? outputDeviceId, string? sourceClientId = null)
    {
        if (!_policyRouting.IsSupported || string.Equals(sessionKey, "system", StringComparison.OrdinalIgnoreCase))
            return false;

        Interlocked.Exchange(ref _lastFastMutateTick, Environment.TickCount64);

        bool ok = false;
        lock (_sessionComLock)
        {
            var allDevices = _latest.OutputDevices.Select(d => d.Id).ToList();
            var pids = new HashSet<uint>();
            NativeAudioSessions.MutateMatchingSessions(
                allDevices,
                (pid, isSystem, displayName) => IsSessionMatchFast(sessionKey, pid, isSystem, displayName),
                (_, pid) => { if (pid > 0) pids.Add((uint)pid); }
            );

            foreach (uint pid in pids)
            {
                if (_policyRouting.SetPersistedDefaultRenderDevice(pid, string.IsNullOrWhiteSpace(outputDeviceId) ? null : outputDeviceId))
                    ok = true;
            }
        }

        if (ok)
        {
            string? normalized = string.IsNullOrWhiteSpace(outputDeviceId) ? null : outputDeviceId;
            PatchStateAndBroadcast(
                snap => snap with
                {
                    Sessions = snap.Sessions
                        .Select(s => string.Equals(s.Key, sessionKey, StringComparison.OrdinalIgnoreCase)
                            ? s with { OutputDeviceId = normalized }
                            : s)
                        .ToList()
                },
                excludeClientId: sourceClientId
            );
            ScheduleDeferredRefresh(200);
        }
        return ok;
    }

    public AudioPreset CaptureCurrentAsPreset(string name)
    {
        var snap = _latest;
        return new AudioPreset
        {
            Id = Guid.NewGuid().ToString("N")[..8],
            Name = string.IsNullOrWhiteSpace(name) ? "プリセット" : name.Trim(),
            DefaultOutputDeviceId = snap.OutputDevices.FirstOrDefault(d => d.IsDefault)?.Id,
            MicVolume = snap.Microphone.Available ? snap.Microphone.Volume : null,
            MicMuted = snap.Microphone.Available ? snap.Microphone.Muted : null,
            DeviceVolumes = snap.OutputDevices.ToDictionary(
                d => d.Id,
                d => new DeviceVolumeRule { Volume = d.Volume, Muted = d.Muted }
            ),
            AppRules = snap.Sessions.Select(s => new AppAudioRule
            {
                ProcessName = s.Key,
                Volume = s.Volume,
                Muted = s.Muted,
                OutputDeviceId = s.OutputDeviceId
            }).ToList(),
            CreatedAt = DateTime.UtcNow
        };
    }

    public void ApplyPreset(AudioPreset preset)
    {
        if (!string.IsNullOrWhiteSpace(preset.DefaultOutputDeviceId))
            SetDefaultOutputDevice(preset.DefaultOutputDeviceId);

        foreach (var (deviceId, rule) in preset.DeviceVolumes)
        {
            SetDeviceVolume(deviceId, rule.Volume);
            SetDeviceMute(deviceId, rule.Muted);
        }

        if (preset.MicVolume.HasValue)
            SetMicVolume(preset.MicVolume.Value);
        if (preset.MicMuted.HasValue)
            SetMicMute(preset.MicMuted.Value);

        foreach (var appRule in preset.AppRules)
        {
            SetSessionVolume(appRule.ProcessName, appRule.Volume);
            SetSessionMute(appRule.ProcessName, appRule.Muted);
            if (!string.Equals(appRule.ProcessName, "system", StringComparison.OrdinalIgnoreCase))
            {
                SetSessionOutputDevice(appRule.ProcessName, appRule.OutputDeviceId);
            }
        }

        ScheduleDeferredRefresh(200);
    }

    private void PatchStateAndBroadcast(Func<AudioSnapshotDto, AudioSnapshotDto> mutator, string? excludeClientId)
    {
        AudioSnapshotDto updated;
        lock (_stateLock)
        {
            updated = mutator(_latest);
            _latest = updated;
            _lastSignature = JsonSerializer.Serialize(updated);
        }

        _ = _hub.BroadcastExceptAsync(excludeClientId, "audio:update", updated);
    }

    private void ScheduleDeferredRefresh(int delayMs)
    {
        _ = Task.Run(async () =>
        {
            await Task.Delay(delayMs);
            RefreshNow(true);
        });
    }

    private List<string> GetCandidateDevicesForSession(string sessionKey)
    {
        if (_sessionDeviceMap.TryGetValue(sessionKey, out var cached) && cached.Count > 0)
            return cached.ToList();
        return _latest.OutputDevices.Select(d => d.Id).ToList();
    }

    private MMDeviceEnumerator GetFastEnumeratorUnlocked()
        => _fastEnumerator ??= new MMDeviceEnumerator();

    private void ResetFastEnumeratorUnlocked()
    {
        try { _fastEnumerator?.Dispose(); } catch { }
        _fastEnumerator = null;
    }

    private AudioSnapshotDto? CaptureSnapshotUnlocked()
    {
        var cfg = _configStore.GetSnapshot();
        var hiddenSessionSet = new HashSet<string>(cfg.HiddenSessions, StringComparer.OrdinalIgnoreCase);

        var outputDevices = new List<AudioDeviceDto>();
        var sessionMap = new Dictionary<string, SessionAccumulator>(StringComparer.OrdinalIgnoreCase);
        var nextDeviceMap = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
        var seenPids = new HashSet<int>();
        MicStateDto micState = new(null, "マイク", 0, false, false);

        lock (_sessionComLock)
        {
            try
            {
                using var enumerator = new MMDeviceEnumerator();

                string? defaultRenderId = null;
                try
                {
                    using var defRender = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
                    defaultRenderId = defRender.ID;
                }
                catch { }

                var renderDevices = enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active);
                int idx = 0;
                foreach (var device in renderDevices)
                {
                    using (device)
                    {
                        string id = device.ID;
                        cfg.Devices.TryGetValue(id, out var dCfg);

                        int vol = 0;
                        bool muted = false;
                        try
                        {
                            float scalar = device.AudioEndpointVolume.MasterVolumeLevelScalar;
                            vol = scalar >= 0.995f ? 100 : Math.Clamp((int)Math.Round(scalar * 100.0, MidpointRounding.AwayFromZero), 0, 100);
                            muted = device.AudioEndpointVolume.Mute;
                        }
                        catch { }

                        string friendlyName = device.FriendlyName;
                        string shortDefault = ShortenDeviceName(friendlyName);
                        string displayName = !string.IsNullOrWhiteSpace(dCfg?.Alias) ? dCfg.Alias! : shortDefault;

                        outputDevices.Add(new AudioDeviceDto(
                            Id: id,
                            Name: friendlyName,
                            DisplayName: displayName,
                            Volume: vol,
                            Muted: muted,
                            IsDefault: string.Equals(id, defaultRenderId, StringComparison.OrdinalIgnoreCase),
                            Hidden: dCfg?.Hidden ?? false,
                            PinnedOnHome: dCfg?.PinnedOnHome ?? true,
                            Order: dCfg?.Order ?? (100 + idx)
                        ));

                        CollectSessionsFromDeviceUnlocked(device, sessionMap, nextDeviceMap, seenPids, hiddenSessionSet);
                        idx++;
                    }
                }

                using var mic = GetDefaultMicUnlocked(enumerator);
                if (mic is not null)
                {
                    float mScalar = mic.AudioEndpointVolume.MasterVolumeLevelScalar;
                    int mVol = mScalar >= 0.995f ? 100 : Math.Clamp((int)Math.Round(mScalar * 100.0, MidpointRounding.AwayFromZero), 0, 100);
                    bool mMuted = mic.AudioEndpointVolume.Mute;
                    micState = new MicStateDto(mic.ID, ShortenDeviceName(mic.FriendlyName), mVol, mMuted, true);

                    var capActive = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var cs in NativeAudioSessions.EnumerateSessions(mic.ID))
                    {
                        if (cs.ProcessId > 0) seenPids.Add(cs.ProcessId);
                        if (cs.State == 1 && cs.ProcessId > 0)
                        {
                            var info = ResolveProcessInfoCached(cs.ProcessId, cs.DisplayName);
                            if (!string.IsNullOrWhiteSpace(info.ProcessName))
                                capActive.Add(info.ProcessName);
                        }
                    }
                    lock (_stateLock) { _activeCaptureProcesses = capActive; }
                }
            }
            catch
            {
                // Transient COM error: keep previous valid snapshot instead of blanking the UI!
                return null;
            }
        }

        // Guard against transient partial enumeration wiping out all devices
        if (outputDevices.Count == 0 && _latest.OutputDevices.Count > 0)
            return null;

        // Refresh session->device map and prune dead PIDs from process cache
        _sessionDeviceMap.Clear();
        foreach (var (k, set) in nextDeviceMap)
            _sessionDeviceMap[k] = set;

        foreach (int cachedPid in _processInfoCache.Keys)
        {
            if (!seenPids.Contains(cachedPid))
                _processInfoCache.TryRemove(cachedPid, out _);
        }

        outputDevices = outputDevices
            .OrderBy(d => d.Order)
            .ThenByDescending(d => d.IsDefault)
            .ThenBy(d => d.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var priorityIndex = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < cfg.SessionPriorityOrder.Count; i++)
        {
            string k = cfg.SessionPriorityOrder[i];
            if (!string.IsNullOrWhiteSpace(k) && !priorityIndex.ContainsKey(k))
                priorityIndex[k] = i;
        }

        var sessions = sessionMap.Values
            .Select(acc => acc.ToDto(_policyRouting))
            .OrderBy(s => priorityIndex.TryGetValue(s.Key, out int idx) ? idx : int.MaxValue)
            .ThenBy(s => s.IsSystemSounds ? 1 : 0)
            .ThenBy(s => s.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new AudioSnapshotDto(outputDevices, micState, sessions, _policyRouting.IsSupported);
    }

    private void CollectSessionsFromDeviceUnlocked(
        MMDevice device,
        Dictionary<string, SessionAccumulator> map,
        Dictionary<string, HashSet<string>> nextDeviceMap,
        HashSet<int> seenPids,
        HashSet<string> hiddenSet)
    {
        var sessions = NativeAudioSessions.EnumerateSessions(device.ID);
        foreach (var s in sessions)
        {
            bool isSystem = s.IsSystemSounds;
            int pid = s.ProcessId;
            if (pid > 0) seenPids.Add(pid);

            string key;
            string processName;
            string displayName;
            string? exePath = null;

            if (isSystem)
            {
                key = "system";
                processName = "system";
                displayName = "システム音";
            }
            else
            {
                var info = ResolveProcessInfoCached(pid, s.DisplayName);
                processName = info.ProcessName;
                displayName = info.DisplayName;
                exePath = info.ExePath;
                if (string.IsNullOrWhiteSpace(processName))
                    continue;
                key = processName.ToLowerInvariant();
            }

            if (!nextDeviceMap.TryGetValue(key, out var devSet))
            {
                devSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                nextDeviceMap[key] = devSet;
            }
            devSet.Add(device.ID);

            if (hiddenSet.Contains(key))
                continue;

            int vol = s.Volume;
            bool muted = s.Muted;
            bool isActive = s.State == 1;

            string? iconUrl = null;
            if (!isSystem && !string.IsNullOrWhiteSpace(exePath))
            {
                EnsureProcessIconCached(key, exePath);
                if (_iconCache.ContainsKey(key))
                    iconUrl = $"/api/icons/process/{Uri.EscapeDataString(key)}";
            }

            if (!map.TryGetValue(key, out var acc))
            {
                acc = new SessionAccumulator(key, pid, processName, displayName, vol, muted, isSystem, iconUrl, isActive);
                map[key] = acc;
            }
            else
            {
                if (isActive && !acc.IsActive)
                {
                    acc.ProcessId = pid;
                    acc.Volume = vol;
                    acc.Muted = muted;
                    acc.IsActive = true;
                }
                if (acc.IconUrl is null && iconUrl is not null)
                    acc.IconUrl = iconUrl;
            }
        }
    }

    private bool IsSessionMatchFast(string sessionKey, int pid, bool isSystem, string displayName)
    {
        if (string.Equals(sessionKey, "system", StringComparison.OrdinalIgnoreCase))
            return isSystem;
        if (isSystem || pid <= 0) return false;

        if (_processInfoCache.TryGetValue(pid, out var cached))
            return string.Equals(cached.ProcessName, sessionKey, StringComparison.OrdinalIgnoreCase);

        var info = ResolveProcessInfoCached(pid, displayName);
        return string.Equals(info.ProcessName, sessionKey, StringComparison.OrdinalIgnoreCase);
    }

    private CachedProcessInfo ResolveProcessInfoCached(int pid, string sessionDisplayName)
    {
        if (pid <= 0) return CachedProcessInfo.Empty;
        if (_processInfoCache.TryGetValue(pid, out var existing))
            return existing;

        try
        {
            using var proc = Process.GetProcessById(pid);
            string procName = proc.ProcessName;
            string? exePath = QueryProcessExePathFast(pid);
            string? fileDescription = null;
            try
            {
                if (!string.IsNullOrEmpty(exePath))
                    fileDescription = FileVersionInfo.GetVersionInfo(exePath).FileDescription;
            }
            catch { }

            string display = !string.IsNullOrWhiteSpace(sessionDisplayName) && !sessionDisplayName.StartsWith('@')
                ? sessionDisplayName
                : (!string.IsNullOrWhiteSpace(fileDescription) ? fileDescription : procName);

            var info = new CachedProcessInfo(procName, display.Trim(), exePath);
            _processInfoCache[pid] = info;
            return info;
        }
        catch
        {
            return CachedProcessInfo.Empty;
        }
    }

    private static MMDevice? GetDefaultMicUnlocked(MMDeviceEnumerator enumerator)
    {
        try { return enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications); }
        catch
        {
            try { return enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Console); }
            catch { return null; }
        }
    }

    private void EnsureProcessIconCached(string key, string exePath)
    {
        if (_iconCache.ContainsKey(key) || !File.Exists(exePath)) return;
        try
        {
            using var icon = Icon.ExtractAssociatedIcon(exePath);
            if (icon is null) return;
            using var bmp = icon.ToBitmap();
            using var ms = new MemoryStream();
            bmp.Save(ms, ImageFormat.Png);
            _iconCache[key] = ms.ToArray();
        }
        catch { }
    }

    private static string ShortenDeviceName(string friendlyName)
    {
        int paren = friendlyName.IndexOf('(');
        if (paren > 1)
            return friendlyName[..paren].Trim();
        return friendlyName.Length > 14 ? friendlyName[..14].Trim() : friendlyName;
    }

    private static string? QueryProcessExePathFast(int pid)
    {
        IntPtr hProc = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, (uint)pid);
        if (hProc == IntPtr.Zero) return null;
        try
        {
            var sb = new System.Text.StringBuilder(512);
            int size = sb.Capacity;
            return QueryFullProcessImageNameW(hProc, 0, sb, ref size) ? sb.ToString() : null;
        }
        finally
        {
            CloseHandle(hProc);
        }
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, System.Text.StringBuilder lpExeName, ref int lpdwSize);

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public override void Dispose()
    {
        ResetFastEnumeratorUnlocked();
        _policyRouting.Dispose();
        base.Dispose();
    }

    private enum VolumeTargetKind { Device, Mic, Session }
    private sealed record PendingVolumeOp(VolumeTargetKind Kind, string TargetId, int Volume, string? SourceClientId);

    private sealed record CachedProcessInfo(string ProcessName, string DisplayName, string? ExePath)
    {
        public static readonly CachedProcessInfo Empty = new(string.Empty, string.Empty, null);
    }

    private sealed class SessionAccumulator(
        string key,
        int processId,
        string processName,
        string displayName,
        int volume,
        bool muted,
        bool isSystemSounds,
        string? iconUrl,
        bool isActive)
    {
        public string Key { get; } = key;
        public int ProcessId { get; set; } = processId;
        public string ProcessName { get; } = processName;
        public string DisplayName { get; } = displayName;
        public int Volume { get; set; } = volume;
        public bool Muted { get; set; } = muted;
        public bool IsSystemSounds { get; } = isSystemSounds;
        public string? IconUrl { get; set; } = iconUrl;
        public bool IsActive { get; set; } = isActive;

        public AudioSessionDto ToDto(AudioPolicyConfigClient routing)
        {
            string? routedDevice = (!IsSystemSounds && routing.IsSupported)
                ? routing.GetPersistedDefaultRenderDeviceId((uint)ProcessId)
                : null;

            return new AudioSessionDto(
                Key: Key,
                ProcessId: ProcessId,
                ProcessName: ProcessName,
                DisplayName: DisplayName,
                Volume: Volume,
                Muted: Muted,
                IsSystemSounds: IsSystemSounds,
                IconUrl: IconUrl,
                OutputDeviceId: routedDevice,
                CanRouteOutput: !IsSystemSounds && routing.IsSupported
            );
        }
    }
}
