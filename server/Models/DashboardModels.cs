namespace IpadPcServer.Models;

public sealed record DiskDriveDto(
    string Name,
    string Label,
    double UsedGb,
    double TotalGb,
    double UsagePercent
);

public sealed record TopProcessDto(
    int Pid,
    string Name,
    double CpuPercent,
    double MemoryMb
);

public sealed record SystemHistoryPointDto(
    long TimestampMs,
    double CpuPercent,
    double GpuPercent,
    double MemoryPercent,
    double NetDownKbps = 0,
    double NetUpKbps = 0
);

public sealed record SystemSnapshotDto(
    double CpuPercent,
    double? CpuTempC,
    string CpuName,
    double GpuPercent,
    double? GpuTempC,
    string GpuName,
    double MemoryPercent,
    double MemoryUsedGb,
    double MemoryTotalGb,
    double NetworkUpKbps,
    double NetworkDownKbps,
    List<DiskDriveDto> Drives,
    bool HasAdminSensors,
    List<SystemHistoryPointDto> History,
    double NetDownKbps = 0,
    double NetUpKbps = 0,
    double? NetworkPingMs = null,
    string NetworkMediaLabel = "",
    long NetworkLinkSpeedMbps = 0,
    List<TopProcessDto>? TopProcesses = null
);

public sealed record MediaSnapshotDto(
    bool HasSession,
    string Title,
    string Artist,
    string Album,
    string AppName,
    bool IsPlaying,
    string? ThumbnailUrl
);

public sealed record ObsSnapshotDto(
    bool Enabled,
    bool Connected,
    bool Recording,
    bool RecordPaused,
    long RecordDurationMs,
    bool ReplayBufferActive,
    string? LastError,
    string Host,
    int Port
);

public sealed class LauncherItem
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Title { get; set; } = string.Empty;
    public string Target { get; set; } = string.Empty;
    public string Arguments { get; set; } = string.Empty;
    public string Type { get; set; } = "app"; // "app" | "url" | "steam"
    public string? ImageUrl { get; set; }
    public string AccentColor { get; set; } = "#2563eb";
    public bool ShowOnHome { get; set; } = true;
    public int Order { get; set; }
}

public sealed record DiscoveredAppDto(
    string Title,
    string Target,
    string Type,
    string? IconPreviewUrl
);

public sealed record GameStateDto(
    bool IsPlaying,
    string? GameName,
    string? ProcessName,
    string? SteamAppId,
    string? AppliedPresetName,
    bool DiscordRunning
);

public sealed record DiscordVoiceMemberDto(
    string UserId,
    string DisplayName,
    string? AvatarUrl,
    bool Muted,
    bool ServerMuted,
    bool Deafened,
    bool LocalMuted,
    int Volume,
    bool CameraOn,
    bool Streaming,
    bool Speaking,
    bool IsSelf
);

public sealed record DiscordClientStateDto(
    string Variant,          // "normal" | "ptb"
    string Label,            // "Discord" | "Discord PTB"
    bool Running,
    bool RpcConnected,
    bool RpcAuthorized,
    string? UserId,
    string? Username,
    bool InVoiceChannel,
    string? ChannelId,
    string? ChannelName,
    string? GuildName,
    int? PingMs,
    string? Region,
    int MemberCount,
    List<DiscordVoiceMemberDto> Members,
    bool? Muted,
    bool? Deafened,
    bool LocalStreaming,
    string? LocalStreamTarget,
    string? LastError
);

public sealed record DiscordSnapshotDto(
    DiscordClientStateDto Normal,
    DiscordClientStateDto Ptb,
    bool PtbEnabled = true
);

public sealed record DiscordVcEventDto(
    string Id,
    string Variant,
    string Label,
    string ChannelName,
    string Kind,          // "join" | "leave"
    string UserId,
    string DisplayName,
    string? AvatarUrl,
    DateTime TimestampUtc
);

public sealed record AfkStateDto(
    bool Active,
    DateTime? StartedAtUtc,
    string Summary
);

public sealed record CalendarEventDto(
    string Id,
    string CalendarId,
    string CalendarName,
    string Color,
    string Title,
    DateTime StartUtc,
    DateTime EndUtc,
    bool AllDay,
    string Location,
    string Description
);

public sealed record GoogleCalendarInfoDto(
    string Id,
    string Name,
    string Color,
    bool Primary,
    bool Enabled
);

public sealed record CalendarSnapshotDto(
    bool Enabled,
    int FeedCount,
    DateTime? LastSyncedUtc,
    string? LastError,
    List<CalendarEventDto> Events,
    bool GoogleConnected = false,
    string? GoogleAccountEmail = null,
    List<GoogleCalendarInfoDto>? GoogleCalendars = null,
    bool HasBundledGoogleApp = false
);

public sealed record CalendarReminderDto(
    string Id,
    string EventId,
    string Title,
    string CalendarName,
    string Color,
    DateTime StartUtc,
    int MinutesUntilStart,
    string Location
);

public sealed record TimerLapDto(
    int Index,
    int SplitSeconds,
    int TotalSeconds
);

public sealed record TimerItemDto(
    string Id,
    string Label,
    string Mode,          // "countdown" | "stopwatch" | "pomodoro" | "alarm"
    int TotalSeconds,
    int RemainingSeconds, // for countdown/pomodoro/alarm: seconds left; for stopwatch: elapsed seconds
    bool Running,
    bool Finished,
    DateTime? StartedAtUtc,
    string Color,
    bool Repeat = false,
    string Sound = "chime",             // "chime" | "digital" | "bell" | "gentle" | "silent"
    string OnFinishAction = "none",     // "none" | "pause_media" | "mute_mic" | "lock_pc" | "sleep_pc"
    string? TargetTimeText = null,
    int WorkSeconds = 0,
    int BreakSeconds = 0,
    int TotalRounds = 0,
    int CurrentRound = 0,
    string? Phase = null,               // "work" | "break"
    List<TimerLapDto>? Laps = null
);

public sealed record TimerSnapshotDto(
    List<TimerItemDto> Timers,
    int ActiveCount,
    int FinishedCount
);

public sealed record TimerAlarmDto(
    string Id,
    string TimerId,
    string Label,
    int TotalSeconds,
    string Color,
    DateTime FinishedAtUtc,
    string Sound = "chime",
    string OnFinishAction = "none",
    string? Phase = null,
    string Mode = "countdown"
);

public sealed record UpdateStatusDto(
    bool RepoConfigured,
    string GitHubRepo,
    string CurrentVersion,
    string? LatestVersion,
    bool UpdateAvailable,
    string? ReleaseUrl,
    string? ReleaseNotes,
    DateTime? PublishedAtUtc,
    string? AssetName,
    long AssetSizeBytes,
    string? ExpectedSha256,
    string State,            // "idle" | "checking" | "available" | "up_to_date" | "downloading" | "verifying" | "extracting" | "applying" | "restarting" | "error"
    int ProgressPercent,
    bool CanSelfUpdate,
    DateTime? LastCheckedUtc,
    string? LastError
);
