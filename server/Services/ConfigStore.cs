using System.IO;
using System.Text.Json;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed class ConfigStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly object _lock = new();
    private readonly string _dataDir;
    private readonly string _configPath;
    private readonly string _uploadsDir;
    private AppConfig _config;

    public string UploadsDir => _uploadsDir;
    public bool IsFirstRun { get; private set; }

    public ConfigStore(string? baseDir = null)
    {
        _dataDir = Path.Combine(baseDir ?? AppContext.BaseDirectory, "data");
        _uploadsDir = Path.Combine(_dataDir, "uploads");
        _configPath = Path.Combine(_dataDir, "config.json");
        Directory.CreateDirectory(_dataDir);
        Directory.CreateDirectory(_uploadsDir);
        _config = LoadOrCreateDefault();
    }

    public AppConfig GetSnapshot()
    {
        lock (_lock)
        {
            string json = JsonSerializer.Serialize(_config, JsonOptions);
            return JsonSerializer.Deserialize<AppConfig>(json, JsonOptions) ?? new AppConfig();
        }
    }

    public AppConfig Update(Action<AppConfig> mutator)
    {
        lock (_lock)
        {
            mutator(_config);
            SaveUnlocked();
            string json = JsonSerializer.Serialize(_config, JsonOptions);
            return JsonSerializer.Deserialize<AppConfig>(json, JsonOptions) ?? new AppConfig();
        }
    }

    public async Task<string> SaveUploadedImageAsync(string fileName, Stream stream)
    {
        string ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext is not (".png" or ".jpg" or ".jpeg" or ".webp" or ".gif" or ".svg"))
            ext = ".png";

        string safeName = $"{DateTime.UtcNow:yyyyMMddHHmmss}_{Guid.NewGuid():N}"[..24] + ext;
        string fullPath = Path.Combine(_uploadsDir, safeName);

        await using var fs = File.Create(fullPath);
        await stream.CopyToAsync(fs);
        return $"/uploads/{safeName}";
    }

    private AppConfig LoadOrCreateDefault()
    {
        if (File.Exists(_configPath))
        {
            try
            {
                string json = File.ReadAllText(_configPath);
                var loaded = JsonSerializer.Deserialize<AppConfig>(json, JsonOptions);
                if (loaded is not null)
                {
                    loaded.Security ??= new();
                    loaded.Security.HasPin = !string.IsNullOrEmpty(loaded.Security.Pin);
                    if (loaded.Security.PinEnabled && loaded.Security.HasPin && string.IsNullOrEmpty(loaded.Security.AccessToken))
                    {
                        loaded.Security.AccessToken = PinAuthService.GenerateAccessToken();
                    }
                    loaded.Obs ??= new();
                    loaded.Discord ??= new();
                    loaded.Discord.Normal ??= new();
                    loaded.Discord.Ptb ??= new();
                    loaded.Discord.FavoriteChannels ??= new();
                    if (loaded.Discord.SharePriority is null || loaded.Discord.SharePriority.Count == 0)
                        loaded.Discord.SharePriority = DiscordSettings.CreateDefaultSharePriority();
                    loaded.Afk ??= new();
                    loaded.Calendar ??= new();
                    loaded.Calendar.Feeds ??= new();
                    loaded.Calendar.DisabledGoogleCalendarIds ??= new();
                    loaded.GameMode ??= new();
                    loaded.GameMode.Rules ??= new();
                    loaded.Devices ??= new();
                    loaded.HiddenSessions ??= new();
                    loaded.SessionPriorityOrder ??= new();
                    loaded.LauncherItems ??= new();
                    loaded.Presets ??= new();
                    loaded.HomePages ??= new();
                    if (loaded.Port is < 1024 or > 65535) loaded.Port = 5123;
                    return loaded;
                }
            }
            catch
            {
                // Fall back to default if corrupted
            }
        }

        IsFirstRun = !File.Exists(_configPath);
        var defaults = CreateDefaultConfig();
        _config = defaults;
        SaveUnlocked();
        return defaults;
    }

    private void SaveUnlocked()
    {
        string tempPath = _configPath + ".tmp";
        string json = JsonSerializer.Serialize(_config, JsonOptions);
        File.WriteAllText(tempPath, json);
        File.Move(tempPath, _configPath, overwrite: true);
    }

    private static AppConfig CreateDefaultConfig() => new()
    {
        Port = 5123,
        Obs = new ObsSettings
        {
            Enabled = true,
            Host = "127.0.0.1",
            Port = 4455,
            Password = string.Empty
        },
        LauncherItems =
        [
            new LauncherItem
            {
                Id = "youtube",
                Title = "YouTube",
                Target = "https://www.youtube.com",
                Type = "url",
                AccentColor = "#ff0033",
                ShowOnHome = true,
                Order = 0
            },
            new LauncherItem
            {
                Id = "amazon",
                Title = "Amazon",
                Target = "https://www.amazon.co.jp",
                Type = "url",
                AccentColor = "#ff9900",
                ShowOnHome = true,
                Order = 1
            },
            new LauncherItem
            {
                Id = "x-com",
                Title = "X",
                Target = "https://x.com",
                Type = "url",
                AccentColor = "#1d9bf0",
                ShowOnHome = true,
                Order = 2
            }
        ]
    };
}
