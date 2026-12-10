using System.Globalization;
using IpadPcServer.Models;
using IpadPcServer.Native;

namespace IpadPcServer.Services;

/// <summary>
/// Server-synchronized multi-timer, Pomodoro cycle, target-time alarm, and stopwatch (with laps) engine.
/// Supports end-of-timer PC actions (pause media, mute mic, lock PC, sleep PC) and repeat loops.
/// Consumes 0.00% CPU when no countdown is actively running (blocks on SemaphoreSlim until a timer starts).
/// </summary>
public sealed class TimerService : BackgroundService
{
    private readonly RealtimeHub _hub;
    private readonly AudioService? _audio;
    private readonly MediaService? _media;
    private readonly object _lock = new();
    private readonly List<TimerEntry> _timers = new();
    private readonly SemaphoreSlim _wakeSignal = new(0, 1);

    public TimerService(RealtimeHub hub, AudioService? audio = null, MediaService? media = null)
    {
        _hub = hub;
        _audio = audio;
        _media = media;
    }

    public TimerSnapshotDto GetSnapshot()
    {
        lock (_lock)
        {
            return BuildSnapshotUnlocked(DateTime.UtcNow);
        }
    }

    public static int ComputeSecondsUntilLocalTime(string? hhmm, DateTime localNow)
    {
        if (string.IsNullOrWhiteSpace(hhmm)) return 60;
        if (!TimeSpan.TryParseExact(hhmm.Trim(), [@"h\:mm", @"hh\:mm", @"hh\:mm\:ss"], CultureInfo.InvariantCulture, out var tod))
            return 60;

        DateTime target = localNow.Date.Add(tod);
        if (target <= localNow.AddSeconds(1))
            target = target.AddDays(1);
        return Math.Clamp((int)Math.Ceiling((target - localNow).TotalSeconds), 1, 24 * 3600);
    }

    public TimerItemDto CreateTimer(
        string label,
        string mode,
        int totalSeconds,
        string? color = null,
        bool autoStart = true,
        bool repeat = false,
        string? sound = null,
        string? onFinishAction = null,
        string? targetTimeText = null,
        int workSeconds = 0,
        int breakSeconds = 0,
        int totalRounds = 0)
    {
        string normalizedMode = (mode ?? "countdown").Trim().ToLowerInvariant() switch
        {
            "stopwatch" => "stopwatch",
            "pomodoro" => "pomodoro",
            "alarm" => "alarm",
            _ => "countdown"
        };

        string normalizedSound = (sound ?? "chime").Trim().ToLowerInvariant() switch
        {
            "digital" => "digital",
            "bell" => "bell",
            "gentle" => "gentle",
            "silent" => "silent",
            _ => "chime"
        };

        string normalizedAction = (onFinishAction ?? "none").Trim().ToLowerInvariant() switch
        {
            "pause_media" => "pause_media",
            "mute_mic" => "mute_mic",
            "lock_pc" => "lock_pc",
            "sleep_pc" => "sleep_pc",
            _ => "none"
        };

        int effectiveWork = normalizedMode == "pomodoro" ? Math.Clamp(workSeconds > 0 ? workSeconds : 1500, 60, 4 * 3600) : 0;
        int effectiveBreak = normalizedMode == "pomodoro" ? Math.Clamp(breakSeconds > 0 ? breakSeconds : 300, 30, 2 * 3600) : 0;
        int effectiveRounds = normalizedMode == "pomodoro" ? Math.Clamp(totalRounds > 0 ? totalRounds : 4, 1, 20) : 0;

        int clampedTotal;
        string? cleanTargetTime = null;
        if (normalizedMode == "stopwatch")
        {
            clampedTotal = 0;
        }
        else if (normalizedMode == "pomodoro")
        {
            clampedTotal = effectiveWork;
        }
        else if (normalizedMode == "alarm" && !string.IsNullOrWhiteSpace(targetTimeText))
        {
            cleanTargetTime = targetTimeText.Trim();
            clampedTotal = ComputeSecondsUntilLocalTime(cleanTargetTime, DateTime.Now);
        }
        else
        {
            clampedTotal = Math.Clamp(totalSeconds, 1, 24 * 3600);
        }

        string cleanLabel = string.IsNullOrWhiteSpace(label)
            ? normalizedMode switch
            {
                "stopwatch" => "ストップウォッチ",
                "pomodoro" => $"ポモドーロ ({effectiveWork / 60}分/{effectiveBreak / 60}分)",
                "alarm" => cleanTargetTime is not null ? $"{cleanTargetTime} アラーム" : "時刻アラーム",
                _ => FormatDefaultLabel(clampedTotal)
            }
            : label.Trim();
        if (cleanLabel.Length > 80)
            cleanLabel = cleanLabel[..80];

        string defaultColor = normalizedMode switch
        {
            "stopwatch" => "#38bdf8",
            "pomodoro" => "#a855f7",
            "alarm" => "#f59e0b",
            _ => "#a855f7"
        };
        string cleanColor = IsValidHexColor(color) ? color!.Trim() : defaultColor;

        DateTime now = DateTime.UtcNow;
        var entry = new TimerEntry
        {
            Id = Guid.NewGuid().ToString("N")[..8],
            Label = cleanLabel,
            Mode = normalizedMode,
            TotalSeconds = clampedTotal,
            AccumulatedOrRemainingSeconds = normalizedMode == "stopwatch" ? 0 : clampedTotal,
            Running = autoStart,
            Finished = false,
            StartedAtUtc = autoStart ? now : null,
            Color = cleanColor,
            Repeat = repeat && normalizedMode == "countdown",
            Sound = normalizedSound,
            OnFinishAction = normalizedMode == "stopwatch" ? "none" : normalizedAction,
            TargetTimeText = cleanTargetTime,
            WorkSeconds = effectiveWork,
            BreakSeconds = effectiveBreak,
            TotalRounds = effectiveRounds,
            CurrentRound = normalizedMode == "pomodoro" ? 1 : 0,
            Phase = normalizedMode == "pomodoro" ? "work" : null
        };

        TimerItemDto dto;
        TimerSnapshotDto snap;
        lock (_lock)
        {
            _timers.Insert(0, entry);
            if (_timers.Count > 24)
                _timers.RemoveRange(24, _timers.Count - 24);
            dto = entry.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (autoStart && normalizedMode != "stopwatch") WakeWorker();
        _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public TimerItemDto? ToggleTimer(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerItemDto? dto = null;
        TimerSnapshotDto? snap = null;
        bool startedCountdown = false;

        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null) return null;

            if (t.Running)
            {
                t.AccumulatedOrRemainingSeconds = t.ComputeLiveSeconds(now);
                t.Running = false;
                t.StartedAtUtc = null;
            }
            else
            {
                if (t.Finished || (t.Mode != "stopwatch" && t.AccumulatedOrRemainingSeconds <= 0))
                {
                    if (t.Mode == "pomodoro")
                    {
                        t.Phase = "work";
                        t.CurrentRound = 1;
                        t.TotalSeconds = t.WorkSeconds;
                    }
                    else if (t.Mode == "alarm" && !string.IsNullOrWhiteSpace(t.TargetTimeText))
                    {
                        t.TotalSeconds = ComputeSecondsUntilLocalTime(t.TargetTimeText, DateTime.Now);
                    }
                    t.AccumulatedOrRemainingSeconds = t.TotalSeconds;
                    t.Finished = false;
                }
                t.Running = true;
                t.StartedAtUtc = now;
                startedCountdown = t.Mode != "stopwatch";
            }

            dto = t.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (startedCountdown) WakeWorker();
        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public TimerItemDto? ResetTimer(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerItemDto? dto = null;
        TimerSnapshotDto? snap = null;

        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null) return null;

            t.Running = false;
            t.Finished = false;
            t.StartedAtUtc = null;
            if (t.Mode == "stopwatch")
            {
                t.AccumulatedOrRemainingSeconds = 0;
                t.Laps.Clear();
            }
            else if (t.Mode == "pomodoro")
            {
                t.Phase = "work";
                t.CurrentRound = 1;
                t.TotalSeconds = t.WorkSeconds;
                t.AccumulatedOrRemainingSeconds = t.WorkSeconds;
            }
            else if (t.Mode == "alarm" && !string.IsNullOrWhiteSpace(t.TargetTimeText))
            {
                t.TotalSeconds = ComputeSecondsUntilLocalTime(t.TargetTimeText, DateTime.Now);
                t.AccumulatedOrRemainingSeconds = t.TotalSeconds;
            }
            else
            {
                t.AccumulatedOrRemainingSeconds = t.TotalSeconds;
            }

            dto = t.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public TimerItemDto? AddSeconds(string id, int deltaSeconds)
    {
        DateTime now = DateTime.UtcNow;
        TimerItemDto? dto = null;
        TimerSnapshotDto? snap = null;
        bool wake = false;

        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null || t.Mode == "stopwatch") return null;

            // Never resume a finished timer when subtracting time
            if (t.Finished && deltaSeconds <= 0)
                return t.ToDto(now);

            int live = t.ComputeLiveSeconds(now);
            int nextRem = Math.Clamp(live + deltaSeconds, 1, 24 * 3600);
            t.TotalSeconds = Math.Max(t.TotalSeconds, nextRem);
            t.AccumulatedOrRemainingSeconds = nextRem;

            if (t.Finished && nextRem > 0)
            {
                t.Finished = false;
                t.Running = true;
                t.StartedAtUtc = now;
                wake = true;
            }
            else if (t.Running)
            {
                t.StartedAtUtc = now;
                wake = true;
            }

            dto = t.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (wake) WakeWorker();
        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public TimerItemDto? RecordLap(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerItemDto? dto = null;
        TimerSnapshotDto? snap = null;

        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null || t.Mode != "stopwatch") return null;

            int total = t.ComputeLiveSeconds(now);
            int prevTotal = t.Laps.Count > 0 ? t.Laps[0].TotalSeconds : 0;
            int split = Math.Max(0, total - prevTotal);
            t.Laps.Insert(0, new TimerLapDto(t.Laps.Count + 1, split, total));
            if (t.Laps.Count > 50)
                t.Laps.RemoveRange(50, t.Laps.Count - 50);

            dto = t.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public TimerItemDto? SkipPhase(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerItemDto? dto = null;
        TimerSnapshotDto? snap = null;
        bool wake = false;

        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null || t.Mode != "pomodoro") return null;

            AdvancePomodoroPhaseUnlocked(t, now);
            wake = t.Running;
            dto = t.ToDto(now);
            snap = BuildSnapshotUnlocked(now);
        }

        if (wake) WakeWorker();
        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return dto;
    }

    public bool DismissFinished(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerSnapshotDto? snap = null;
        lock (_lock)
        {
            var t = _timers.FirstOrDefault(x => x.Id == id);
            if (t is null) return false;

            // If timer already auto-advanced (e.g. Pomodoro break or Repeat loop), don't stop it!
            if (!t.Finished)
                return true;

            t.Finished = false;
            t.Running = false;
            t.StartedAtUtc = null;
            if (t.Mode == "pomodoro")
            {
                t.Phase = "work";
                t.CurrentRound = 1;
                t.TotalSeconds = t.WorkSeconds;
                t.AccumulatedOrRemainingSeconds = t.WorkSeconds;
            }
            else
            {
                t.AccumulatedOrRemainingSeconds = t.TotalSeconds;
            }
            snap = BuildSnapshotUnlocked(now);
        }

        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return true;
    }

    public bool DeleteTimer(string id)
    {
        DateTime now = DateTime.UtcNow;
        TimerSnapshotDto? snap = null;
        lock (_lock)
        {
            int removed = _timers.RemoveAll(x => x.Id == id);
            if (removed == 0) return false;
            snap = BuildSnapshotUnlocked(now);
        }

        if (snap is not null) _ = _hub.BroadcastAsync("timer:update", snap);
        return true;
    }

    private static bool AdvancePomodoroPhaseUnlocked(TimerEntry t, DateTime now)
    {
        if (t.Phase == "work")
        {
            if (t.CurrentRound >= t.TotalRounds)
            {
                // Completed all rounds!
                t.Running = false;
                t.Finished = true;
                t.StartedAtUtc = null;
                t.AccumulatedOrRemainingSeconds = 0;
                return true; // fully finished
            }
            // Switch to break
            t.Phase = "break";
            t.TotalSeconds = t.BreakSeconds;
            t.AccumulatedOrRemainingSeconds = t.BreakSeconds;
            t.Finished = false;
            t.Running = true;
            t.StartedAtUtc = now;
            return false;
        }
        else
        {
            // Break finished -> next work round
            t.Phase = "work";
            t.CurrentRound = Math.Min(t.TotalRounds, t.CurrentRound + 1);
            t.TotalSeconds = t.WorkSeconds;
            t.AccumulatedOrRemainingSeconds = t.WorkSeconds;
            t.Finished = false;
            t.Running = true;
            t.StartedAtUtc = now;
            return false;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            bool hasRunningCountdown;
            List<(TimerAlarmDto alarm, string finishAction)>? newlyFinished = null;
            TimerSnapshotDto? updatedSnap = null;

            lock (_lock)
            {
                DateTime now = DateTime.UtcNow;
                hasRunningCountdown = false;

                foreach (var t in _timers)
                {
                    if (!t.Running || t.Mode == "stopwatch") continue;

                    int rem = t.ComputeLiveSeconds(now);
                    if (rem <= 0)
                    {
                        string finishedPhase = t.Phase ?? "";
                        string actionToRun = "none";

                        if (t.Mode == "pomodoro")
                        {
                            bool allDone = AdvancePomodoroPhaseUnlocked(t, now);
                            if (allDone) actionToRun = t.OnFinishAction;
                            if (t.Running) hasRunningCountdown = true;

                            string phaseMsg = allDone
                                ? $"{t.Label}（全{t.TotalRounds}セット完了！）"
                                : finishedPhase == "work"
                                    ? $"{t.Label} — 集中終了！休憩開始"
                                    : $"{t.Label} — 休憩終了！第{t.CurrentRound}セット開始";

                            newlyFinished ??= new();
                            newlyFinished.Add((new TimerAlarmDto(
                                Id: Guid.NewGuid().ToString("N")[..8],
                                TimerId: t.Id,
                                Label: phaseMsg,
                                TotalSeconds: t.TotalSeconds,
                                Color: t.Color,
                                FinishedAtUtc: now,
                                Sound: t.Sound,
                                OnFinishAction: actionToRun,
                                Phase: finishedPhase,
                                Mode: t.Mode
                            ), actionToRun));
                        }
                        else if (t.Repeat && t.Mode == "countdown")
                        {
                            // Auto-restart loop while emitting notification chime
                            t.AccumulatedOrRemainingSeconds = t.TotalSeconds;
                            t.StartedAtUtc = now;
                            t.Running = true;
                            t.Finished = false;
                            hasRunningCountdown = true;
                            actionToRun = t.OnFinishAction;

                            newlyFinished ??= new();
                            newlyFinished.Add((new TimerAlarmDto(
                                Id: Guid.NewGuid().ToString("N")[..8],
                                TimerId: t.Id,
                                Label: $"{t.Label}（リピート）",
                                TotalSeconds: t.TotalSeconds,
                                Color: t.Color,
                                FinishedAtUtc: now,
                                Sound: t.Sound,
                                OnFinishAction: actionToRun,
                                Mode: t.Mode
                            ), actionToRun));
                        }
                        else
                        {
                            t.Running = false;
                            t.Finished = true;
                            t.StartedAtUtc = null;
                            t.AccumulatedOrRemainingSeconds = 0;
                            actionToRun = t.OnFinishAction;

                            newlyFinished ??= new();
                            newlyFinished.Add((new TimerAlarmDto(
                                Id: Guid.NewGuid().ToString("N")[..8],
                                TimerId: t.Id,
                                Label: t.Label,
                                TotalSeconds: t.TotalSeconds,
                                Color: t.Color,
                                FinishedAtUtc: now,
                                Sound: t.Sound,
                                OnFinishAction: actionToRun,
                                Mode: t.Mode
                            ), actionToRun));
                        }
                    }
                    else
                    {
                        hasRunningCountdown = true;
                    }
                }

                if (newlyFinished is not null)
                    updatedSnap = BuildSnapshotUnlocked(now);
            }

            if (newlyFinished is not null)
            {
                if (updatedSnap is not null)
                    await _hub.BroadcastAsync("timer:update", updatedSnap, stoppingToken);

                foreach (var (alarm, action) in newlyFinished)
                {
                    await ExecuteFinishActionAsync(action);
                    await _hub.BroadcastAsync("timer:alarm", alarm, stoppingToken);
                }
            }

            try
            {
                if (hasRunningCountdown)
                {
                    await Task.Delay(500, stoppingToken);
                }
                else
                {
                    // 0.00% idle CPU when no countdown is active
                    await _wakeSignal.WaitAsync(stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task ExecuteFinishActionAsync(string action)
    {
        try
        {
            switch (action)
            {
                case "pause_media":
                    if (_media is not null)
                    {
                        var snap = _media.GetSnapshot();
                        if (snap.HasSession && snap.IsPlaying)
                            await _media.TogglePlayPauseAsync();
                    }
                    break;
                case "mute_mic":
                    _audio?.SetMicMute(true);
                    break;
                case "lock_pc":
                    PowerInterop.Execute("lock");
                    break;
                case "sleep_pc":
                    PowerInterop.Execute("sleep");
                    break;
            }
        }
        catch { }
    }

    private void WakeWorker()
    {
        try
        {
            if (_wakeSignal.CurrentCount == 0)
                _wakeSignal.Release();
        }
        catch (SemaphoreFullException) { }
    }

    private TimerSnapshotDto BuildSnapshotUnlocked(DateTime now)
    {
        var list = _timers.Select(t => t.ToDto(now)).ToList();
        int active = list.Count(t => t.Running);
        int finished = list.Count(t => t.Finished);
        return new TimerSnapshotDto(list, active, finished);
    }

    private static bool IsValidHexColor(string? color)
    {
        if (string.IsNullOrWhiteSpace(color)) return false;
        string s = color.Trim();
        if (s.Length is not (4 or 7 or 9) || s[0] != '#') return false;
        for (int i = 1; i < s.Length; i++)
        {
            if (!Uri.IsHexDigit(s[i])) return false;
        }
        return true;
    }

    private static string FormatDefaultLabel(int totalSeconds)
    {
        if (totalSeconds >= 3600)
        {
            int h = totalSeconds / 3600;
            int m = (totalSeconds % 3600) / 60;
            return m > 0 ? $"{h}時間{m}分タイマー" : $"{h}時間タイマー";
        }
        if (totalSeconds >= 60)
        {
            int m = totalSeconds / 60;
            int s = totalSeconds % 60;
            return s > 0 ? $"{m}分{s}秒タイマー" : $"{m}分タイマー";
        }
        return $"{totalSeconds}秒タイマー";
    }

    private sealed class TimerEntry
    {
        public string Id { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public string Mode { get; set; } = "countdown";
        public int TotalSeconds { get; set; }
        public int AccumulatedOrRemainingSeconds { get; set; }
        public bool Running { get; set; }
        public bool Finished { get; set; }
        public DateTime? StartedAtUtc { get; set; }
        public string Color { get; set; } = "#a855f7";
        public bool Repeat { get; set; }
        public string Sound { get; set; } = "chime";
        public string OnFinishAction { get; set; } = "none";
        public string? TargetTimeText { get; set; }
        public int WorkSeconds { get; set; }
        public int BreakSeconds { get; set; }
        public int TotalRounds { get; set; }
        public int CurrentRound { get; set; }
        public string? Phase { get; set; }
        public List<TimerLapDto> Laps { get; } = new();

        public int ComputeLiveSeconds(DateTime now)
        {
            if (!Running || !StartedAtUtc.HasValue)
                return AccumulatedOrRemainingSeconds;

            int elapsed = Math.Max(0, (int)Math.Floor((now - StartedAtUtc.Value).TotalSeconds));
            if (Mode == "stopwatch")
                return AccumulatedOrRemainingSeconds + elapsed;

            return Math.Max(0, AccumulatedOrRemainingSeconds - elapsed);
        }

        public TimerItemDto ToDto(DateTime now) => new(
            Id: Id,
            Label: Label,
            Mode: Mode,
            TotalSeconds: TotalSeconds,
            RemainingSeconds: ComputeLiveSeconds(now),
            Running: Running,
            Finished: Finished,
            StartedAtUtc: StartedAtUtc,
            Color: Color,
            Repeat: Repeat,
            Sound: Sound,
            OnFinishAction: OnFinishAction,
            TargetTimeText: TargetTimeText,
            WorkSeconds: WorkSeconds,
            BreakSeconds: BreakSeconds,
            TotalRounds: TotalRounds,
            CurrentRound: CurrentRound,
            Phase: Phase,
            Laps: Mode == "stopwatch" ? Laps.ToList() : null
        );
    }
}
