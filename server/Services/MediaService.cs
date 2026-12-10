using System.Security.Cryptography;
using System.Text.Json;
using IpadPcServer.Models;
using Windows.Media.Control;

namespace IpadPcServer.Services;

public sealed class MediaService : BackgroundService
{
    private readonly RealtimeHub _hub;
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private MediaSnapshotDto _latest = new(false, string.Empty, string.Empty, string.Empty, string.Empty, false, null);
    private byte[]? _thumbnailBytes;
    private string _thumbnailContentType = "image/png";
    private string _lastTrackKey = string.Empty;
    private string? _lastThumbUrl;
    private string _lastSignature = string.Empty;
    private int _refreshing;

    public MediaService(RealtimeHub hub)
    {
        _hub = hub;
    }

    public MediaSnapshotDto GetSnapshot() => _latest;

    public (byte[]? bytes, string contentType) GetThumbnail() => (_thumbnailBytes, _thumbnailContentType);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            _manager.CurrentSessionChanged += (_, _) => _ = RefreshAsync();
        }
        catch
        {
            // SMTC unavailable in headless/restricted contexts
        }

        await RefreshAsync();

        // Poll every 2.5s only while a client is connected (0% idle CPU when disconnected;
        // SMTC CurrentSessionChanged still updates automatically in the background!)
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2.5));
        bool wasIdle = true;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await timer.WaitForNextTickAsync(stoppingToken);
                if (_hub.ConnectedCount == 0)
                {
                    wasIdle = true;
                    continue;
                }
                if (wasIdle) wasIdle = false;
                await RefreshAsync();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch { }
        }
    }

    public async Task<bool> TogglePlayPauseAsync()
    {
        var session = _manager?.GetCurrentSession();
        if (session is null) return false;
        try
        {
            bool ok = await session.TryTogglePlayPauseAsync();
            await Task.Delay(150);
            await RefreshAsync();
            return ok;
        }
        catch { return false; }
    }

    public async Task<bool> NextAsync()
    {
        var session = _manager?.GetCurrentSession();
        if (session is null) return false;
        try
        {
            bool ok = await session.TrySkipNextAsync();
            await Task.Delay(250);
            await RefreshAsync();
            return ok;
        }
        catch { return false; }
    }

    public async Task<bool> PreviousAsync()
    {
        var session = _manager?.GetCurrentSession();
        if (session is null) return false;
        try
        {
            bool ok = await session.TrySkipPreviousAsync();
            await Task.Delay(250);
            await RefreshAsync();
            return ok;
        }
        catch { return false; }
    }

    private async Task RefreshAsync()
    {
        if (Interlocked.CompareExchange(ref _refreshing, 1, 0) != 0)
            return;

        try
        {
            MediaSnapshotDto next;
            try
            {
                if (_manager is null)
                {
                    _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
                }

                var session = _manager?.GetCurrentSession();
                if (session is null)
                {
                    _thumbnailBytes = null;
                    _lastTrackKey = string.Empty;
                    _lastThumbUrl = null;
                    next = new MediaSnapshotDto(false, string.Empty, string.Empty, string.Empty, string.Empty, false, null);
                }
                else
                {
                    var props = await session.TryGetMediaPropertiesAsync();
                    var playback = session.GetPlaybackInfo();
                    bool isPlaying = playback?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;

                    string title = props?.Title ?? string.Empty;
                    string artist = props?.Artist ?? string.Empty;
                    string album = props?.AlbumTitle ?? string.Empty;
                    string appName = FormatAppName(session.SourceAppUserModelId);
                    string trackKey = $"{appName}|{title}|{artist}|{album}";

                    string? thumbUrl = _lastThumbUrl;
                    bool trackChanged = !string.Equals(trackKey, _lastTrackKey, StringComparison.Ordinal);

                    // Only read & SHA-256 hash thumbnail bytes when the track actually changes!
                    if (trackChanged || (_lastThumbUrl is null && props?.Thumbnail is not null))
                    {
                        _lastTrackKey = trackKey;
                        if (props?.Thumbnail is not null)
                        {
                            try
                            {
                                using var stream = await props.Thumbnail.OpenReadAsync();
                                using var netStream = stream.AsStreamForRead();
                                using var ms = new MemoryStream();
                                await netStream.CopyToAsync(ms);
                                byte[] bytes = ms.ToArray();
                                if (bytes.Length > 0)
                                {
                                    _thumbnailBytes = bytes;
                                    _thumbnailContentType = string.IsNullOrWhiteSpace(stream.ContentType) ? "image/png" : stream.ContentType;
                                    string hash = Convert.ToHexString(SHA256.HashData(bytes))[..10].ToLowerInvariant();
                                    thumbUrl = $"/api/media/thumbnail?v={hash}";
                                }
                                else
                                {
                                    thumbUrl = null;
                                }
                            }
                            catch
                            {
                                thumbUrl = null;
                            }
                        }
                        else
                        {
                            _thumbnailBytes = null;
                            thumbUrl = null;
                        }
                        _lastThumbUrl = thumbUrl;
                    }

                    next = new MediaSnapshotDto(
                        HasSession: !string.IsNullOrWhiteSpace(title),
                        Title: title,
                        Artist: artist,
                        Album: album,
                        AppName: appName,
                        IsPlaying: isPlaying,
                        ThumbnailUrl: thumbUrl
                    );
                }
            }
            catch
            {
                next = _latest;
            }

            _latest = next;
            if (_hub.ConnectedCount > 0)
            {
                string sig = JsonSerializer.Serialize(next);
                if (sig != _lastSignature)
                {
                    _lastSignature = sig;
                    await _hub.BroadcastAsync("media:update", next);
                }
            }
            else
            {
                _lastSignature = string.Empty;
            }
        }
        finally
        {
            Volatile.Write(ref _refreshing, 0);
        }
    }

    private static string FormatAppName(string? appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return string.Empty;
        string lower = appId.ToLowerInvariant();
        if (lower.Contains("spotify")) return "Spotify";
        if (lower.Contains("chrome")) return "Chrome";
        if (lower.Contains("msedge") || lower.Contains("edge")) return "Edge";
        if (lower.Contains("firefox")) return "Firefox";
        if (lower.Contains("applemusic") || lower.Contains("itunes")) return "Apple Music";
        if (lower.Contains("vlc")) return "VLC";
        int bang = appId.IndexOf('!');
        string baseName = bang > 0 ? appId[..bang] : appId;
        return Path.GetFileNameWithoutExtension(baseName);
    }
}
