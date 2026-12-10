namespace IpadPcServer.Models;

public sealed class DeviceDisplayConfig
{
    public string? Alias { get; set; }
    public bool Hidden { get; set; }
    public bool PinnedOnHome { get; set; } = true;
    public int Order { get; set; } = 100;
}

public sealed class ObsSettings
{
    public bool Enabled { get; set; } = true;
    public string Host { get; set; } = "127.0.0.1";
    public int Port { get; set; } = 4455;
    public string Password { get; set; } = string.Empty;
}

public sealed class DiscordInstanceConfig
{
    public string MuteShortcut { get; set; } = "F13";
    public string DeafenShortcut { get; set; } = "F14";
    public string StreamShortcut { get; set; } = "F17";
    public string? AccessToken { get; set; }
    public string? RefreshToken { get; set; }
    public DateTime? TokenExpiresUtc { get; set; }
}

public sealed class FavoriteVoiceChannel
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string ChannelId { get; set; } = string.Empty;
    public string ChannelName { get; set; } = string.Empty;
    public string GuildName { get; set; } = string.Empty;
    public string PreferredVariant { get; set; } = "normal"; // "normal" | "ptb"
}

public sealed class ScreenShareTarget
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    /// <summary>
    /// "active_game" | "foreground" | "app" | "screen"
    /// </summary>
    public string Kind { get; set; } = "screen";
    public string Label { get; set; } = "画面 1（メイン）";
    /// <summary>
    /// For "screen": "1", "2", ...; For "app": process name or window title substring (e.g. "VALORANT", "chrome").
    /// </summary>
    public string Target { get; set; } = "1";
    public bool Enabled { get; set; } = true;
}

public sealed class DiscordSettings
{
    public bool EnablePtb { get; set; } = true;

    // Legacy top-level fields kept for backward compatibility
    public string MuteShortcut { get; set; } = "Ctrl+Shift+M";
    public string DeafenShortcut { get; set; } = "Ctrl+Shift+D";

    // Local RPC OAuth2 app credentials (free personal app in Discord Developer Portal)
    public const string DefaultClientId = "1578807739763793980";
    public const string DefaultTokenExchangeUrl = "https://sidecockpit-discord-auth.haruharu1221.workers.dev";

    public string ClientId { get; set; } = DefaultClientId;
    public string ClientSecret { get; set; } = string.Empty;
    public string TokenExchangeUrl { get; set; } = DefaultTokenExchangeUrl;
    public string RedirectUri { get; set; } = "http://localhost:5123";

    public string EffectiveClientId =>
        string.IsNullOrWhiteSpace(ClientId) ? DefaultClientId : ClientId.Trim();

    public string EffectiveTokenExchangeUrl =>
        string.IsNullOrWhiteSpace(TokenExchangeUrl) ? DefaultTokenExchangeUrl : TokenExchangeUrl.Trim();

    public bool HasValidCredentials =>
        !string.IsNullOrWhiteSpace(EffectiveClientId) &&
        (!string.IsNullOrWhiteSpace(ClientSecret) || !string.IsNullOrWhiteSpace(EffectiveTokenExchangeUrl));

    public DiscordInstanceConfig Normal { get; set; } = new() { MuteShortcut = "F13", DeafenShortcut = "F14", StreamShortcut = "F17" };
    public DiscordInstanceConfig Ptb { get; set; } = new() { MuteShortcut = "F15", DeafenShortcut = "F16", StreamShortcut = "F18" };
    public List<FavoriteVoiceChannel> FavoriteChannels { get; set; } = new();
    public List<ScreenShareTarget> SharePriority { get; set; } = CreateDefaultSharePriority();
    public bool VcAlertVisual { get; set; } = true;
    public bool VcAlertSound { get; set; } = true;

    public static List<ScreenShareTarget> CreateDefaultSharePriority() =>
    [
        new ScreenShareTarget { Id = "active-game", Kind = "active_game", Label = "起動中のゲーム", Target = "", Enabled = true },
        new ScreenShareTarget { Id = "screen-1", Kind = "screen", Label = "画面 1（メイン）", Target = "1", Enabled = true },
        new ScreenShareTarget { Id = "screen-2", Kind = "screen", Label = "画面 2（サブ）", Target = "2", Enabled = true }
    ];
}

public sealed class GameModeRule
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Name { get; set; } = string.Empty;
    public string ProcessName { get; set; } = string.Empty;
    public string? PresetId { get; set; }
    public bool AutoStartReplayBuffer { get; set; } = true;
}

public sealed class GameModeSettings
{
    public bool Enabled { get; set; } = true;
    public string? DefaultGamePresetId { get; set; }
    public bool AutoStartReplayOnAnySteamGame { get; set; } = false;
    public List<GameModeRule> Rules { get; set; } = new();
}

public sealed class WidgetPlacement
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Type { get; set; } = "clock";
    public int X { get; set; }
    public int Y { get; set; }
    public int W { get; set; } = 3;
    public int H { get; set; } = 2;
    public string? Variant { get; set; }
}

public sealed class HomeBoardPage
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Name { get; set; } = "メイン";
    public List<WidgetPlacement> Widgets { get; set; } = new();
}

public sealed class AfkSettings
{
    public bool MuteNormalDiscord { get; set; } = true;
    public bool DeafenNormalDiscord { get; set; } = false;
    public bool MutePtbDiscord { get; set; } = true;
    public bool DeafenPtbDiscord { get; set; } = false;
    public bool MutePcMic { get; set; } = true;
    public bool PauseMedia { get; set; } = false;
    public bool LockPc { get; set; } = false;
}

public sealed class CalendarFeedConfig
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string Name { get; set; } = "Google カレンダー";
    public string IcsUrl { get; set; } = string.Empty;
    public string Color { get; set; } = "#38bdf8";
    public bool Enabled { get; set; } = true;
}

public sealed class CalendarSettings
{
    public bool Enabled { get; set; } = true;
    public int RefreshMinutes { get; set; } = 15;
    public int ReminderMinutesBefore { get; set; } = 10;
    public bool ReminderVisual { get; set; } = true;
    public bool ReminderSound { get; set; } = true;
    public string GasWebAppUrl { get; set; } = string.Empty;
    public string GasToken { get; set; } = string.Empty;
    public string GoogleClientId { get; set; } = string.Empty;
    public string GoogleClientSecret { get; set; } = string.Empty;
    public string GoogleRedirectUri { get; set; } = "http://localhost:5123/api/calendar/oauth/callback";
    public List<string> DisabledGoogleCalendarIds { get; set; } = new();
    public List<CalendarFeedConfig> Feeds { get; set; } = new();
}

public sealed class UpdateSettings
{
    public bool Enabled { get; set; } = true;
    public string GitHubRepo { get; set; } = "haru-haru-haru-haru/SideCockpit";
    public bool CheckOnStartup { get; set; } = true;
    public bool AutoInstall { get; set; } = true;
    public bool IncludePrerelease { get; set; } = false;
}

public sealed class SecuritySettings
{
    public bool PinEnabled { get; set; } = false;
    public bool HasPin { get; set; } = false;
    public string Pin { get; set; } = string.Empty;
    public string AccessToken { get; set; } = string.Empty;
}

public sealed class AppConfig
{
    public int Port { get; set; } = 5123;
    public bool SetupCompleted { get; set; } = false;
    public SecuritySettings Security { get; set; } = new();
    public ObsSettings Obs { get; set; } = new();
    public DiscordSettings Discord { get; set; } = new();
    public AfkSettings Afk { get; set; } = new();
    public CalendarSettings Calendar { get; set; } = new();
    public GameModeSettings GameMode { get; set; } = new();
    public UpdateSettings Update { get; set; } = new();
    public Dictionary<string, DeviceDisplayConfig> Devices { get; set; } = new();
    public List<string> HiddenSessions { get; set; } = new();
    public List<string> SessionPriorityOrder { get; set; } = new();
    public List<LauncherItem> LauncherItems { get; set; } = new();
    public List<AudioPreset> Presets { get; set; } = new();
    public List<HomeBoardPage> HomePages { get; set; } = new();
}
