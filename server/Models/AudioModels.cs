namespace IpadPcServer.Models;

public sealed record AudioDeviceDto(
    string Id,
    string Name,
    string DisplayName,
    int Volume,
    bool Muted,
    bool IsDefault,
    bool Hidden,
    bool PinnedOnHome,
    int Order
);

public sealed record MicStateDto(
    string? Id,
    string Name,
    int Volume,
    bool Muted,
    bool Available
);

public sealed record AudioSessionDto(
    string Key,
    int ProcessId,
    string ProcessName,
    string DisplayName,
    int Volume,
    bool Muted,
    bool IsSystemSounds,
    string? IconUrl,
    string? OutputDeviceId,
    bool CanRouteOutput
);

public sealed record AudioSnapshotDto(
    List<AudioDeviceDto> OutputDevices,
    MicStateDto Microphone,
    List<AudioSessionDto> Sessions,
    bool RoutingSupported
);

public sealed class AudioPreset
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Name { get; set; } = "新しいプリセット";
    public string? DefaultOutputDeviceId { get; set; }
    public Dictionary<string, DeviceVolumeRule> DeviceVolumes { get; set; } = new();
    public int? MicVolume { get; set; }
    public bool? MicMuted { get; set; }
    public List<AppAudioRule> AppRules { get; set; } = new();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class DeviceVolumeRule
{
    public int Volume { get; set; } = 100;
    public bool Muted { get; set; }
}

public sealed class AppAudioRule
{
    public string ProcessName { get; set; } = string.Empty;
    public int Volume { get; set; } = 100;
    public bool Muted { get; set; }
    public string? OutputDeviceId { get; set; }
}
