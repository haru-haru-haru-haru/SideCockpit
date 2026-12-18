using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using IpadPcServer.Models;
using IpadPcServer.Native;
using Microsoft.Win32.SafeHandles;

namespace IpadPcServer.Services;

/// <summary>
/// Manages BOTH Discord (Normal) and Discord PTB independently over Windows Named Pipes (discord-ipc-0..9)
/// for real-time Voice Channel name, guild name, member count, live mute/deafen state, and 1-click mute toggle.
/// Gracefully falls back to separate per-instance global hotkeys (SendInput) + active capture session VC detection
/// when RPC OAuth is not yet configured.
/// </summary>
public sealed class DiscordDualService : BackgroundService
{
    private readonly ConfigStore _configStore;
    private readonly AudioService _audioService;
    private readonly DiscordScreenShareAutomation _screenShare;
    private readonly RealtimeHub _hub;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(12) };

    private readonly DiscordPipeConnection _normalConn;
    private readonly DiscordPipeConnection _ptbConn;

    private DiscordSnapshotDto _latest;
    private string _lastSignature = string.Empty;
    private DateTime _lastStreamSyncUtc = DateTime.MinValue;

    // Lock-free coalescing queue for high-frequency member volume slider drags
    private readonly ConcurrentDictionary<(string variant, string userId), (int? volume, bool? localMute)> _pendingUserVoices = new();
    private readonly SemaphoreSlim _userVoiceSignal = new(0, 1);

    public DiscordDualService(
        ConfigStore configStore,
        AudioService audioService,
        DiscordScreenShareAutomation screenShare,
        RealtimeHub hub)
    {
        _configStore = configStore;
        _audioService = audioService;
        _screenShare = screenShare;
        _hub = hub;
        _normalConn = new DiscordPipeConnection("normal", "Discord", _configStore, _http, () => NotifyStateChanged(), HandleVcEvent, HandleVoiceEntered);
        _ptbConn = new DiscordPipeConnection("ptb", "Discord PTB", _configStore, _http, () => NotifyStateChanged(), HandleVcEvent, HandleVoiceEntered);
        _latest = BuildSnapshot();
    }

    private void HandleVoiceEntered(string activeVariant)
    {
        var active = GetConn(activeVariant);
        var other = activeVariant.Equals("ptb", StringComparison.OrdinalIgnoreCase) ? _normalConn : _ptbConn;
        if (active is null || other is null) return;

        // Discord allows the SAME account to stay in TWO VCs simultaneously across DIFFERENT servers
        // (e.g., Normal in Server A + PTB in Server B). Only clear the other client when joining
        // the SAME channel or SAME server (guild), where Discord takes over the session.
        bool sameChannel = !string.IsNullOrEmpty(active.ChannelId) &&
            string.Equals(active.ChannelId, other.ChannelId, StringComparison.Ordinal);
        bool sameGuild = !string.IsNullOrEmpty(active.GuildId) &&
            string.Equals(active.GuildId, other.GuildId, StringComparison.Ordinal);

        if (other.IsAuthorized && other.IsInVoice &&
            !string.IsNullOrEmpty(active.UserId) &&
            string.Equals(active.UserId, other.UserId, StringComparison.Ordinal) &&
            (sameChannel || sameGuild))
        {
            other.ClearVoiceState();
            NotifyStateChanged();
        }
    }

    private void HandleVcEvent(DiscordVcEventDto ev)
    {
        _ = _hub.BroadcastAsync("discord:vcEvent", ev);
    }

    public Task BroadcastTestVcEventAsync(string kind)
    {
        var ev = new DiscordVcEventDto(
            Id: Guid.NewGuid().ToString("N")[..8],
            Variant: "normal",
            Label: "Discord",
            ChannelName: _normalConn.IsInVoice ? (_latest.Normal.ChannelName ?? "VC") : "テストVC",
            Kind: kind.Equals("leave", StringComparison.OrdinalIgnoreCase) ? "leave" : "join",
            UserId: "test",
            DisplayName: kind.Equals("leave", StringComparison.OrdinalIgnoreCase) ? "テストユーザー" : "フレンド",
            AvatarUrl: null,
            TimestampUtc: DateTime.UtcNow
        );
        return _hub.BroadcastAsync("discord:vcEvent", ev);
    }

    public DiscordSnapshotDto GetSnapshot() => _latest;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _ = Task.Run(() => UserVoiceCoalescingWorkerAsync(stoppingToken), stoppingToken);

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(3));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await PollAndMaintainAsync(stoppingToken);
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

    public async Task<(bool ok, string message)> AuthorizeVariantAsync(
        string variant,
        string? clientId = null,
        string? clientSecret = null,
        string? redirectUri = null)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");

        if (!string.IsNullOrWhiteSpace(clientId) ||
            !string.IsNullOrWhiteSpace(clientSecret) ||
            !string.IsNullOrWhiteSpace(redirectUri))
        {
            _configStore.Update(c =>
            {
                if (!string.IsNullOrWhiteSpace(clientId))
                    c.Discord.ClientId = clientId.Trim();
                if (!string.IsNullOrWhiteSpace(clientSecret))
                    c.Discord.ClientSecret = clientSecret.Trim();
                if (!string.IsNullOrWhiteSpace(redirectUri))
                    c.Discord.RedirectUri = redirectUri.Trim();
            });
        }

        var cfg = _configStore.GetSnapshot().Discord;
        if (!cfg.HasValidCredentials)
            return (false, "Discord アプリの連携設定が未設定です。管理者設定または高度な設定を確認してください。");

        string? pipeName = FindPipeForVariant(variant);
        if (pipeName is null)
        {
            string procName = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase) ? "DiscordPTB" : "Discord";
            bool procRunning = Process.GetProcessesByName(procName).Length > 0;
            if (!procRunning)
            {
                return (false, $"{conn.Label} が起動していません。先にPC上で {conn.Label} を起動してからお試しください");
            }
            // Fallback when elevated Discord blocks GetNamedPipeServerProcessId: try discord-ipc-0
            if (variant.Equals("normal", StringComparison.OrdinalIgnoreCase))
                pipeName = "discord-ipc-0";
            else
                return (false, $"{conn.Label} のIPCパイプが見つかりません。{conn.Label} を再起動するか、PCで通常起動しているか確認してください");
        }

        var res = await conn.AuthorizeInteractiveAsync(pipeName, cfg);
        NotifyStateChanged();
        return res;
    }

    public async Task<bool> SetMuteExplicitAsync(string variant, bool muted)
    {
        var conn = GetConn(variant);
        if (conn is null || !conn.IsAuthorized) return false;
        bool ok = await conn.SetMuteExplicitRpcAsync(muted);
        if (ok) NotifyStateChanged();
        return ok;
    }

    public async Task<bool> SetDeafenExplicitAsync(string variant, bool deafened)
    {
        var conn = GetConn(variant);
        if (conn is null || !conn.IsAuthorized) return false;
        bool ok = await conn.SetDeafenExplicitRpcAsync(deafened);
        if (ok) NotifyStateChanged();
        return ok;
    }

    public async Task<(bool ok, string message)> ToggleMuteAsync(string variant, string? excludeClientId = null)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");

        if (conn.IsAuthorized)
        {
            var res = await conn.ToggleMuteFastRpcAsync();
            if (res.ok)
            {
                NotifyStateChanged(excludeClientId);
                return res;
            }
        }

        // Fallback to variant-specific global hotkey
        var cfg = _configStore.GetSnapshot().Discord;
        string shortcut = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase)
            ? cfg.Ptb.MuteShortcut
            : cfg.Normal.MuteShortcut;
        var (ok, msg) = InputSender.SendShortcut(shortcut);
        return (ok, ok ? $"{conn.Label} ミュート切替 ({shortcut})" : msg);
    }

    public async Task<(bool ok, string message)> ToggleDeafenAsync(string variant, string? excludeClientId = null)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");

        if (conn.IsAuthorized)
        {
            var res = await conn.ToggleDeafenFastRpcAsync();
            if (res.ok)
            {
                NotifyStateChanged(excludeClientId);
                return res;
            }
        }

        var cfg = _configStore.GetSnapshot().Discord;
        string shortcut = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase)
            ? cfg.Ptb.DeafenShortcut
            : cfg.Normal.DeafenShortcut;
        var (ok, msg) = InputSender.SendShortcut(shortcut);
        return (ok, ok ? $"{conn.Label} スピーカーミュート切替 ({shortcut})" : msg);
    }

    public async Task<(bool ok, string message)> ToggleStreamAsync(string variant, ScreenShareTarget? overrideTarget = null)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");

        var cfg = _configStore.GetSnapshot().Discord;
        string shortcut = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase)
            ? (string.IsNullOrWhiteSpace(cfg.Ptb.StreamShortcut) ? "F18" : cfg.Ptb.StreamShortcut)
            : (string.IsNullOrWhiteSpace(cfg.Normal.StreamShortcut) ? "F17" : cfg.Normal.StreamShortcut);

        var priority = (cfg.SharePriority is { Count: > 0 })
            ? cfg.SharePriority
            : DiscordSettings.CreateDefaultSharePriority();

        var res = await _screenShare.ToggleOrStartAsync(variant, conn.Label, shortcut, priority, overrideTarget);
        if (res.Ok)
        {
            conn.SetLocalStreamingState(res.IsStreaming, res.TargetLabel);
            NotifyStateChanged();
        }
        return (res.Ok, res.Message);
    }

    /// <summary>
    /// Ultra-low-latency coalesced member volume/mute update (used by WebSocket slider drags).
    /// Immediately updates in-memory state and coalesces rapid slider ticks so the IPC pipe never backs up.
    /// </summary>
    public void EnqueueUserVoiceSettings(string variant, string userId, int? volume, bool? localMute, string? excludeClientId = null)
    {
        var conn = GetConn(variant);
        if (conn is null || !conn.IsAuthorized || string.IsNullOrWhiteSpace(userId)) return;

        conn.ApplyLocalUserVoiceOptimistic(userId, volume, localMute);
        NotifyStateChanged(excludeClientId);

        var key = (variant.ToLowerInvariant(), userId);
        _pendingUserVoices.AddOrUpdate(
            key,
            (volume, localMute),
            (_, prev) => (volume ?? prev.volume, localMute ?? prev.localMute));

        try
        {
            if (_userVoiceSignal.CurrentCount == 0)
                _userVoiceSignal.Release();
        }
        catch (SemaphoreFullException) { }
    }

    private async Task UserVoiceCoalescingWorkerAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await _userVoiceSignal.WaitAsync(ct);
                while (!_pendingUserVoices.IsEmpty && !ct.IsCancellationRequested)
                {
                    foreach (var key in _pendingUserVoices.Keys.ToArray())
                    {
                        if (_pendingUserVoices.TryRemove(key, out var val))
                        {
                            var conn = GetConn(key.variant);
                            if (conn is not null && conn.IsAuthorized)
                                await conn.SendUserVoiceFireAndForgetAsync(key.userId, val.volume, val.localMute);
                        }
                    }
                    // Brief pacing so Discord IPC processes smoothly without throttling
                    if (!_pendingUserVoices.IsEmpty)
                        await Task.Delay(25, ct);
                }
            }
            catch (OperationCanceledException) { break; }
            catch { }
        }
    }

    public async Task<(bool ok, string message)> SetUserVoiceSettingsAsync(string variant, string userId, int? volume, bool? localMute)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");
        if (!conn.IsAuthorized) return (false, $"{conn.Label} のRPC認証が必要です");

        EnqueueUserVoiceSettings(variant, userId, volume, localMute);
        return (true, "メンバー音声設定を更新しました");
    }

    public async Task<(bool ok, string message)> SelectVoiceChannelAsync(string variant, string? channelId, string? excludeClientId = null)
    {
        var conn = GetConn(variant);
        if (conn is null) return (false, $"不明なDiscord種別です: {variant}");
        if (!conn.IsAuthorized) return (false, $"{conn.Label} のRPC認証が必要です");

        var res = await conn.SelectVoiceChannelRpcAsync(channelId);
        if (res.ok) NotifyStateChanged(excludeClientId);
        return res;
    }

    public void TriggerReconnect()
    {
        var cfg = _configStore.GetSnapshot().Discord;
        _normalConn.Disconnect();
        _ptbConn.Disconnect();
        if (!cfg.EnablePtb)
            _ptbConn.UpdateProcessPresence(false, false);
        NotifyStateChanged();
    }

    private DiscordPipeConnection? GetConn(string variant)
    {
        if (variant.Equals("normal", StringComparison.OrdinalIgnoreCase)) return _normalConn;
        if (variant.Equals("ptb", StringComparison.OrdinalIgnoreCase)) return _ptbConn;
        return null;
    }

    private async Task PollAndMaintainAsync(CancellationToken ct)
    {
        var cfg = _configStore.GetSnapshot().Discord;
        bool ptbEnabled = cfg.EnablePtb;

        if (!ptbEnabled)
        {
            _ptbConn.UpdateProcessPresence(false, false);
            if (_ptbConn.IsConnected) _ptbConn.Disconnect();
        }

        // Zero-CPU idle fast-path when enabled pipes are live and no client is connected
        if (_normalConn.IsConnected && (!ptbEnabled || _ptbConn.IsConnected) && _hub.ConnectedCount == 0)
            return;

        // Avoid expensive Process.GetProcessesByName() when the IPC pipe is already live!
        bool normalRunning = _normalConn.IsConnected || Process.GetProcessesByName("Discord").Length > 0;
        bool ptbRunning = ptbEnabled && (_ptbConn.IsConnected || Process.GetProcessesByName("DiscordPTB").Length > 0);

        // Detect active microphone capture session via AudioService (serialized COM lock, zero race!)
        bool normalMicActive = _audioService.IsCaptureProcessActive("discord");
        bool ptbMicActive = ptbEnabled && _audioService.IsCaptureProcessActive("discordptb");

        _normalConn.UpdateProcessPresence(normalRunning, normalMicActive);
        if (ptbEnabled) _ptbConn.UpdateProcessPresence(ptbRunning, ptbMicActive);

        bool hasCreds = cfg.HasValidCredentials;

        bool needNormalConnect = hasCreds && normalRunning && !_normalConn.IsConnected && !_normalConn.IsAuthorizing && !string.IsNullOrWhiteSpace(cfg.Normal.AccessToken);
        bool needPtbConnect = ptbEnabled && hasCreds && ptbRunning && !_ptbConn.IsConnected && !_ptbConn.IsAuthorizing && !string.IsNullOrWhiteSpace(cfg.Ptb.AccessToken);

        // Only probe named pipes when at least one Discord client needs to connect (saves ~450ms/poll!)
        if (needNormalConnect || needPtbConnect)
        {
            var pipes = DiscoverDiscordPipes();

            if (needNormalConnect && pipes.TryGetValue("normal", out string? normalPipe))
                await _normalConn.TryAutoConnectAsync(normalPipe, cfg, ct);

            if (needPtbConnect && pipes.TryGetValue("ptb", out string? ptbPipe))
                await _ptbConn.TryAutoConnectAsync(ptbPipe, cfg, ct);
        }

        // Lightweight two-way sync for Discord Desktop local member volume/mute changes (0.2ms over named pipe)
        if (_hub.ConnectedCount > 0)
        {
            if (_normalConn.IsAuthorized && _normalConn.IsInVoice)
                await _normalConn.SyncMemberVolumesQuietlyAsync();
            if (ptbEnabled && _ptbConn.IsAuthorized && _ptbConn.IsInVoice)
                await _ptbConn.SyncMemberVolumesQuietlyAsync();
        }

        // Only run lightweight UIA stream-status sync when an iPad/browser is connected, every 6s
        if (_hub.ConnectedCount > 0 && (DateTime.UtcNow - _lastStreamSyncUtc).TotalSeconds >= 6)
        {
            _lastStreamSyncUtc = DateTime.UtcNow;
            if (normalRunning && _normalConn.IsInVoice)
            {
                bool? streaming = await _screenShare.CheckIsStreamingAsync("normal");
                if (streaming.HasValue) _normalConn.SyncLocalStreamingFromUi(streaming.Value);
            }
            if (ptbEnabled && ptbRunning && _ptbConn.IsInVoice)
            {
                bool? streaming = await _screenShare.CheckIsStreamingAsync("ptb");
                if (streaming.HasValue) _ptbConn.SyncLocalStreamingFromUi(streaming.Value);
            }
        }

        NotifyStateChanged();
    }

    private void NotifyStateChanged(string? excludeClientId = null)
    {
        var next = BuildSnapshot();
        _latest = next;
        if (_hub.ConnectedCount == 0)
        {
            _lastSignature = string.Empty;
            return;
        }

        string sig = JsonSerializer.Serialize(next);
        if (sig != _lastSignature)
        {
            _lastSignature = sig;
            if (string.IsNullOrEmpty(excludeClientId))
                _ = _hub.BroadcastAsync("discord:update", next);
            else
                _ = _hub.BroadcastExceptAsync(excludeClientId, "discord:update", next);
        }
    }

    private DiscordSnapshotDto BuildSnapshot()
        => new(_normalConn.ToDto(), _ptbConn.ToDto(), _configStore.GetSnapshot().Discord.EnablePtb);

    private static string? FindPipeForVariant(string variant)
    {
        var map = DiscoverDiscordPipes();
        return map.TryGetValue(variant.ToLowerInvariant(), out string? name) ? name : null;
    }

    private static Dictionary<string, string> DiscoverDiscordPipes()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < 10; i++)
        {
            string pipeName = $"discord-ipc-{i}";
            try
            {
                using var probe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.None);
                probe.Connect(220);
                if (GetNamedPipeServerProcessId(probe.SafePipeHandle, out uint pid) && pid > 0)
                {
                    using var proc = Process.GetProcessById((int)pid);
                    string pname = proc.ProcessName;
                    if (pname.Equals("DiscordPTB", StringComparison.OrdinalIgnoreCase))
                        map.TryAdd("ptb", pipeName);
                    else if (pname.Equals("Discord", StringComparison.OrdinalIgnoreCase))
                        map.TryAdd("normal", pipeName);
                }
            }
            catch
            {
                // Pipe does not exist, busy, or owned by elevated process
            }
        }
        return map;
    }

    public override void Dispose()
    {
        _normalConn.Dispose();
        _ptbConn.Dispose();
        _http.Dispose();
        base.Dispose();
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint serverProcessId);
}

internal sealed class DiscordPipeConnection : IDisposable
{
    private readonly string _variant;
    private readonly string _label;
    private readonly ConfigStore _configStore;
    private readonly HttpClient _http;
    private readonly Action _onChanged;
    private readonly Action<DiscordVcEventDto> _onVcEvent;
    private readonly Action<string> _onVoiceEntered;
    private readonly SemaphoreSlim _ioLock = new(1, 1);
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonElement>> _pending = new();
    private readonly ConcurrentDictionary<string, string> _guildNameCache = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, long> _userVoiceEditTicks = new(StringComparer.Ordinal);

    private NamedPipeClientStream? _pipe;
    private CancellationTokenSource? _readCts;

    private bool _running;
    private bool _micFallbackInVc;
    private bool _connected;
    private bool _authorized;
    private volatile bool _authorizing;
    public bool IsAuthorizing => _authorizing;
    private string? _userId;
    private string? _username;
    private bool _inVoice;
    private string? _channelId;
    private string? _subscribedChannelId;
    private string? _channelName;
    private string? _guildId;
    private string? _guildName;
    private int? _pingMs;
    private string? _region;
    private int _memberCount;
    private List<DiscordVoiceMemberDto> _members = [];
    private readonly HashSet<string> _speakingUserIds = new(StringComparer.Ordinal);
    private bool? _muted;
    private bool? _deafened;
    private bool _localStreaming;
    private string? _localStreamTarget;
    private string? _lastError;

    public bool IsInVoice => _authorized ? _inVoice : _micFallbackInVc;

    public void SetLocalStreamingState(bool streaming, string? targetLabel)
    {
        _localStreaming = streaming;
        _localStreamTarget = streaming ? targetLabel : null;
    }

    public void SyncLocalStreamingFromUi(bool isStreaming)
    {
        if (isStreaming)
        {
            if (!_localStreaming)
            {
                _localStreaming = true;
                _localStreamTarget = "共有中";
            }
        }
        else if (_localStreaming)
        {
            _localStreaming = false;
            _localStreamTarget = null;
        }
    }

    public string Label => _label;
    public string? UserId => _userId;
    public string? ChannelId => _channelId;
    public string? GuildId => _guildId;
    public bool IsConnected => _connected;
    public bool IsAuthorized => _connected && _authorized;

    public DiscordPipeConnection(
        string variant,
        string label,
        ConfigStore configStore,
        HttpClient http,
        Action onChanged,
        Action<DiscordVcEventDto> onVcEvent,
        Action<string> onVoiceEntered)
    {
        _variant = variant;
        _label = label;
        _configStore = configStore;
        _http = http;
        _onChanged = onChanged;
        _onVcEvent = onVcEvent;
        _onVoiceEntered = onVoiceEntered;
    }

    public void ClearVoiceState()
    {
        string? prevSub = Interlocked.Exchange(ref _subscribedChannelId, null);
        if (!string.IsNullOrEmpty(prevSub))
            _ = UnsubscribeChannelEventsAsync(prevSub);
        _inVoice = false;
        _channelId = null;
        _channelName = null;
        _guildId = null;
        _guildName = null;
        _pingMs = null;
        _region = null;
        _localStreaming = false;
        _localStreamTarget = null;
        _memberCount = 0;
        _members = [];
        _speakingUserIds.Clear();
    }

    public void UpdateProcessPresence(bool running, bool micFallbackInVc)
    {
        _running = running;
        _micFallbackInVc = micFallbackInVc;
        if (!running && _connected)
            Disconnect();
    }

    public DiscordClientStateDto ToDto()
    {
        bool inVc = _authorized ? _inVoice : _micFallbackInVc;
        if (!inVc && _localStreaming)
        {
            _localStreaming = false;
            _localStreamTarget = null;
        }

        var membersCopy = _authorized
            ? _members.Select(m => m with
            {
                Speaking = _speakingUserIds.Contains(m.UserId),
                Streaming = m.Streaming || (m.IsSelf && _localStreaming)
            }).ToList()
            : new List<DiscordVoiceMemberDto>();

        return new DiscordClientStateDto(
            Variant: _variant,
            Label: _label,
            Running: _running,
            RpcConnected: _connected,
            RpcAuthorized: _authorized,
            UserId: _authorized ? _userId : null,
            Username: _username,
            InVoiceChannel: inVc,
            ChannelId: _authorized ? _channelId : null,
            ChannelName: _authorized ? _channelName : (inVc ? "通話中（RPC未認証）" : null),
            GuildName: _authorized ? _guildName : null,
            PingMs: _authorized && _inVoice ? _pingMs : null,
            Region: _authorized && _inVoice ? _region : null,
            MemberCount: _authorized ? _memberCount : 0,
            Members: membersCopy,
            Muted: _authorized ? _muted : null,
            Deafened: _authorized ? _deafened : null,
            LocalStreaming: inVc && _localStreaming,
            LocalStreamTarget: inVc && _localStreaming ? _localStreamTarget : null,
            LastError: _lastError
        );
    }

    public async Task TryAutoConnectAsync(string pipeName, DiscordSettings cfg, CancellationToken ct)
    {
        var inst = GetInstanceConfig(cfg);
        if (string.IsNullOrWhiteSpace(inst.AccessToken)) return;

        try
        {
            string token = inst.AccessToken!;
            if (inst.TokenExpiresUtc.HasValue && inst.TokenExpiresUtc.Value <= DateTime.UtcNow.AddMinutes(5) &&
                !string.IsNullOrWhiteSpace(inst.RefreshToken))
            {
                var refreshed = await RefreshAccessTokenAsync(cfg, inst.RefreshToken!);
                if (refreshed is not null)
                    token = refreshed;
            }

            await ConnectAndHandshakeAsync(pipeName, cfg.EffectiveClientId, ct);
            bool authOk = await AuthenticateWithTokenAsync(token);
            if (!authOk && !string.IsNullOrWhiteSpace(inst.RefreshToken))
            {
                string? refreshed = await RefreshAccessTokenAsync(cfg, inst.RefreshToken!);
                if (refreshed is not null)
                    authOk = await AuthenticateWithTokenAsync(refreshed);
            }

            if (authOk)
            {
                await InitializeSubscriptionsAndStateAsync();
            }
            else
            {
                _lastError = "トークン期限切れのため再認証してください";
                Disconnect();
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            Disconnect();
        }
        catch (OperationCanceledException)
        {
            _lastError = "接続がタイムアウトしました（再接続待機中）";
            Disconnect();
        }
        catch (TimeoutException)
        {
            _lastError = "接続がタイムアウトしました（再接続待機中）";
            Disconnect();
        }
        catch (Exception ex)
        {
            _lastError = ex.Message;
            Disconnect();
        }
    }

    public async Task<(bool ok, string message)> AuthorizeInteractiveAsync(string pipeName, DiscordSettings cfg)
    {
        _authorizing = true;
        try
        {
            Disconnect();
            // Brief settle after PID pipe probing so Discord Desktop's IPC server re-arms cleanly
            await Task.Delay(120);

            Exception? lastHandshakeEx = null;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    await ConnectAndHandshakeAsync(pipeName, cfg.EffectiveClientId, CancellationToken.None);
                    lastHandshakeEx = null;
                    break;
                }
                catch (Exception ex) when (ex is IOException or TimeoutException)
                {
                    lastHandshakeEx = ex;
                    Disconnect();
                    await Task.Delay(250);
                }
            }
            if (lastHandshakeEx is not null)
                throw lastHandshakeEx;

            var authResp = await SendCommandAsync("AUTHORIZE", new
            {
                client_id = cfg.EffectiveClientId,
                scopes = new[] { "rpc", "rpc.voice.read", "rpc.voice.write" }
            }, timeoutSeconds: 60);

            if (!authResp.HasValue)
                return (false, $"{_label} での認証許可がタイムアウトしました（{_label} アプリ内の許可ポップアップを確認してください）");

            if (authResp.Value.TryGetProperty("evt", out var evtEl) && evtEl.GetString() == "ERROR")
            {
                string errMsg = authResp.Value.TryGetProperty("data", out var ed) && ed.TryGetProperty("message", out var em)
                    ? em.GetString() ?? "認証エラー"
                    : "認証エラー";
                _lastError = errMsg;
                Disconnect();
                return (false, $"{_label} RPC認証拒否: {errMsg}");
            }

            string? code = authResp.Value.TryGetProperty("data", out var dataEl) && dataEl.TryGetProperty("code", out var cEl)
                ? cEl.GetString()
                : null;
            if (string.IsNullOrWhiteSpace(code))
                return (false, "認可コードを取得できませんでした");

            var (tokenOk, accessToken, err) = await ExchangeCodeForTokenAsync(cfg, code);
            if (!tokenOk || string.IsNullOrWhiteSpace(accessToken))
            {
                _lastError = err;
                Disconnect();
                return (false, err ?? "トークン交換に失敗しました");
            }

            bool ok = await AuthenticateWithTokenAsync(accessToken);
            if (!ok)
            {
                Disconnect();
                return (false, "AUTHENTICATE に失敗しました");
            }

            await InitializeSubscriptionsAndStateAsync();
            return (true, $"{_label} のRPC連携が完了しました！");
        }
        catch (OperationCanceledException)
        {
            _lastError = "認証処理がキャンセルまたはタイムアウトしました";
            Disconnect();
            return (false, "認証処理がキャンセルまたはタイムアウトしました");
        }
        catch (TimeoutException)
        {
            _lastError = "Discord との接続がタイムアウトしました";
            Disconnect();
            return (false, "Discord との接続がタイムアウトしました");
        }
        catch (Exception ex)
        {
            _lastError = ex.Message;
            Disconnect();
            return (false, $"連携エラー: {ex.Message}");
        }
        finally
        {
            _authorizing = false;
        }
    }

    public async Task<bool> SetMuteExplicitRpcAsync(bool muted)
    {
        _muted = muted;
        return await SendCommandFireAndForgetAsync("SET_VOICE_SETTINGS", new { mute = muted });
    }

    public async Task<bool> SetDeafenExplicitRpcAsync(bool deafened)
    {
        _deafened = deafened;
        return await SendCommandFireAndForgetAsync("SET_VOICE_SETTINGS", new { deaf = deafened });
    }

    public async Task<(bool ok, string message)> ToggleMuteFastRpcAsync()
    {
        bool nextMute = !(_muted ?? false);
        _muted = nextMute;
        bool sent = await SendCommandFireAndForgetAsync("SET_VOICE_SETTINGS", new { mute = nextMute });
        if (!sent) return (false, $"{_label} への送信に失敗しました");
        return (true, $"{_label} マイク: {(nextMute ? "ミュート" : "オン")}");
    }

    public async Task<(bool ok, string message)> ToggleDeafenFastRpcAsync()
    {
        bool nextDeaf = !(_deafened ?? false);
        _deafened = nextDeaf;
        bool sent = await SendCommandFireAndForgetAsync("SET_VOICE_SETTINGS", new { deaf = nextDeaf });
        if (!sent) return (false, $"{_label} への送信に失敗しました");
        return (true, $"{_label} スピーカー: {(nextDeaf ? "ミュート" : "オン")}");
    }

    public void ApplyLocalUserVoiceOptimistic(string userId, int? volume, bool? localMute)
    {
        _userVoiceEditTicks[userId] = Environment.TickCount64;
        _members = _members.Select(m =>
        {
            if (m.UserId != userId) return m;
            return m with
            {
                Volume = volume.HasValue ? Math.Clamp(volume.Value, 0, 200) : m.Volume,
                LocalMuted = localMute ?? m.LocalMuted
            };
        }).ToList();
    }

    public Task<bool> SendUserVoiceFireAndForgetAsync(string userId, int? volume, bool? localMute)
    {
        var args = new Dictionary<string, object?> { ["user_id"] = userId };
        // Discord RPC SET_USER_VOICE_SETTINGS takes linear amplitude (0..200), while UI displays perceptual 0..200%
        if (volume.HasValue) args["volume"] = PerceptualToAmplitude(volume.Value);
        if (localMute.HasValue) args["mute"] = localMute.Value;
        return SendCommandFireAndForgetAsync("SET_USER_VOICE_SETTINGS", args);
    }

    /// <summary>
    /// Refreshes local per-member volume & local-mute changes made directly inside Discord Desktop
    /// (Discord does not emit VOICE_STATE_UPDATE when you drag a user's local volume slider in Discord).
    /// </summary>
    public async Task SyncMemberVolumesQuietlyAsync()
    {
        if (!_connected || !_authorized || !_inVoice) return;
        var vc = await SendCommandAsync("GET_SELECTED_VOICE_CHANNEL", new { }, timeoutSeconds: 2);
        if (!vc.HasValue) return;
        if (!vc.Value.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object) return;
        if (!data.TryGetProperty("voice_states", out var vs) || vs.ValueKind != JsonValueKind.Array) return;

        var parsed = new List<DiscordVoiceMemberDto>();
        foreach (var entry in vs.EnumerateArray())
        {
            var m = ParseVoiceStateMember(entry);
            if (m is not null) parsed.Add(m);
        }
        if (parsed.Count > 0)
        {
            _members = parsed;
            _memberCount = parsed.Count;
        }
    }

    /// <summary>
    /// Converts Discord UI perceptual percentage (0..200%) to Discord RPC linear amplitude (0.0..200.0)
    /// matching @discordapp/perceptual (50 dB range below 100%, 2x / +6.02 dB boost above 100%).
    /// </summary>
    internal static double PerceptualToAmplitude(int perceptual)
    {
        int p = Math.Clamp(perceptual, 0, 200);
        if (p <= 0) return 0.0;
        if (p <= 100)
        {
            double db = ((p / 100.0) - 1.0) * 50.0;
            return Math.Round(100.0 * Math.Pow(10.0, db / 20.0), 4);
        }
        return Math.Round(100.0 * Math.Pow(2.0, (p - 100.0) / 100.0), 4);
    }

    /// <summary>
    /// Converts Discord RPC linear amplitude (0.0..200.0) back to Discord UI perceptual percentage (0..200%).
    /// </summary>
    internal static int AmplitudeToPerceptual(double amplitude)
    {
        if (double.IsNaN(amplitude) || amplitude <= 0.001) return 0;
        if (amplitude <= 100.0)
        {
            double db = 20.0 * Math.Log10(amplitude / 100.0);
            double p = 100.0 * (1.0 + db / 50.0);
            return Math.Clamp((int)Math.Round(p), 0, 100);
        }
        double boosted = 100.0 + 100.0 * Math.Log2(amplitude / 100.0);
        return Math.Clamp((int)Math.Round(boosted), 100, 200);
    }

    public async Task<(bool ok, string message)> SelectVoiceChannelRpcAsync(string? channelId)
    {
        bool isLeave = string.IsNullOrWhiteSpace(channelId);
        object args = isLeave
            ? new { channel_id = (string?)null }
            : new { channel_id = channelId, force = true };

        if (isLeave)
        {
            // Immediate optimistic leave + non-blocking RPC dispatch
            string? prevSub = Interlocked.Exchange(ref _subscribedChannelId, null);
            bool sent = await SendCommandFireAndForgetAsync("SELECT_VOICE_CHANNEL", args);
            if (!sent) return (false, $"{_label} への送信に失敗しました");
            if (!string.IsNullOrEmpty(prevSub))
                _ = UnsubscribeChannelEventsAsync(prevSub);
            _inVoice = false;
            _channelId = null;
            _channelName = null;
            _guildId = null;
            _guildName = null;
            _pingMs = null;
            _region = null;
            _localStreaming = false;
            _localStreamTarget = null;
            _memberCount = 0;
            _members = [];
            _speakingUserIds.Clear();
            return (true, $"{_label} のVCから切断しました");
        }

        var resp = await SendCommandAsync("SELECT_VOICE_CHANNEL", args, timeoutSeconds: 6);
        if (!resp.HasValue) return (false, $"{_label} からの応答がありません");
        if (resp.Value.TryGetProperty("evt", out var e) && e.GetString() == "ERROR")
        {
            string msg = resp.Value.TryGetProperty("data", out var ed) && ed.TryGetProperty("message", out var em)
                ? em.GetString() ?? "VC移動に失敗しました"
                : "VC移動に失敗しました";
            return (false, msg);
        }

        // Fast-path: parse channel name, guild_id, and full voice_states DIRECTLY from SELECT_VOICE_CHANNEL response!
        // Saves a full GET_SELECTED_VOICE_CHANNEL round-trip + avoids waiting for 5 SUBSCRIBE RPCs before UI updates!
        if (resp.Value.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object)
        {
            ApplyVoiceChannelData(data);
        }
        else
        {
            _ = Task.Run(async () =>
            {
                try { await RefreshSelectedVoiceChannelAsync(); }
                catch { }
            });
        }
        return (true, $"{_label} でVCに接続しました");
    }

    private async Task ConnectAndHandshakeAsync(string pipeName, string clientId, CancellationToken ct)
    {
        var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
        using var connTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        connTimeout.CancelAfter(TimeSpan.FromSeconds(3));
        await pipe.ConnectAsync(connTimeout.Token);

        _pipe = pipe;
        _readCts = new CancellationTokenSource();

        // Send Handshake (op 0)
        await WriteFrameAsync(pipe, 0, JsonSerializer.Serialize(new { v = 1, client_id = clientId }));

        // Read READY frame (op 1) or CLOSE/ERROR frame (op 2)
        var readyFrame = await ReadFrameAsync(pipe, connTimeout.Token);
        if (readyFrame is null)
            throw new IOException("Discord IPC READY を受信できませんでした（再接続を試行します）");

        using (var doc = JsonDocument.Parse(readyFrame.Value.json))
        {
            string? evtName = doc.RootElement.TryGetProperty("evt", out var evtEl) ? evtEl.GetString() : null;
            if (readyFrame.Value.opcode == 2 || evtName == "ERROR")
            {
                string? msg = doc.RootElement.TryGetProperty("message", out var topMsg) ? topMsg.GetString() : null;
                if (string.IsNullOrEmpty(msg) && doc.RootElement.TryGetProperty("data", out var ed) && ed.TryGetProperty("message", out var dm))
                    msg = dm.GetString();
                throw new InvalidOperationException($"Discord IPC ハンドシェイクエラー: {msg ?? "Client ID を確認してください"}");
            }

            if (doc.RootElement.TryGetProperty("data", out var d) && d.TryGetProperty("user", out var u))
            {
                _userId = u.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
                _username = u.TryGetProperty("global_name", out var gn) && gn.ValueKind == JsonValueKind.String
                    ? gn.GetString()
                    : (u.TryGetProperty("username", out var un) ? un.GetString() : null);
            }
        }

        _connected = true;
        _lastError = null;
        _ = Task.Run(() => ReadLoopAsync(pipe, _readCts.Token));
    }

    private async Task<bool> AuthenticateWithTokenAsync(string accessToken)
    {
        var resp = await SendCommandAsync("AUTHENTICATE", new { access_token = accessToken });
        if (!resp.HasValue) return false;
        if (resp.Value.TryGetProperty("evt", out var e) && e.GetString() == "ERROR")
            return false;

        _authorized = true;
        _lastError = null;
        return true;
    }

    private async Task InitializeSubscriptionsAndStateAsync()
    {
        // Send initial subscriptions + voice settings query in parallel (4x faster connect!)
        var sub1 = SendCommandAsync("SUBSCRIBE", null, evt: "VOICE_SETTINGS_UPDATE");
        var sub2 = SendCommandAsync("SUBSCRIBE", null, evt: "VOICE_CHANNEL_SELECT");
        var sub3 = SendCommandAsync("SUBSCRIBE", null, evt: "VOICE_CONNECTION_STATUS");
        var vsTask = SendCommandAsync("GET_VOICE_SETTINGS", new { });

        await Task.WhenAll(sub1, sub2, sub3, vsTask);
        if (vsTask.Result.HasValue) ParseVoiceSettings(vsTask.Result.Value);

        await RefreshSelectedVoiceChannelAsync();
        _onChanged();
    }

    private async Task RefreshSelectedVoiceChannelAsync()
    {
        var vc = await SendCommandAsync("GET_SELECTED_VOICE_CHANNEL", new { });
        if (!vc.HasValue) return;

        if (!vc.Value.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
        {
            string? prevSub = Interlocked.Exchange(ref _subscribedChannelId, null);
            if (!string.IsNullOrEmpty(prevSub))
                _ = UnsubscribeChannelEventsAsync(prevSub);

            _inVoice = false;
            _channelId = null;
            _channelName = null;
            _guildId = null;
            _guildName = null;
            _pingMs = null;
            _region = null;
            _localStreaming = false;
            _localStreamTarget = null;
            _memberCount = 0;
            _members = [];
            _speakingUserIds.Clear();
            _onChanged();
            return;
        }

        ApplyVoiceChannelData(data);
    }

    /// <summary>
    /// Applies a Discord voice channel payload immediately and notifies UI BEFORE running
    /// guild-name lookup or 5x channel event SUBSCRIBE calls in the background (zero UI lag!).
    /// </summary>
    private void ApplyVoiceChannelData(JsonElement data)
    {
        string? newChannelId = data.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.String
            ? idEl.GetString()
            : null;
        bool switchedChannel = !string.Equals(_channelId, newChannelId, StringComparison.Ordinal);

        _inVoice = true;
        _channelId = newChannelId;
        _channelName = data.TryGetProperty("name", out var n) ? n.GetString() : "ボイスチャンネル";

        var parsedMembers = new List<DiscordVoiceMemberDto>();
        if (data.TryGetProperty("voice_states", out var vs) && vs.ValueKind == JsonValueKind.Array)
        {
            foreach (var entry in vs.EnumerateArray())
            {
                var member = ParseVoiceStateMember(entry);
                if (member is not null) parsedMembers.Add(member);
            }
        }
        _members = parsedMembers;
        _memberCount = parsedMembers.Count;
        if (switchedChannel) _speakingUserIds.Clear();

        string? guildId = data.TryGetProperty("guild_id", out var gid) && gid.ValueKind == JsonValueKind.String
            ? gid.GetString()
            : null;
        _guildId = guildId;

        bool needGuildLookup = false;
        if (!string.IsNullOrWhiteSpace(guildId))
        {
            if (_guildNameCache.TryGetValue(guildId, out string? cachedGuild))
                _guildName = cachedGuild;
            else
                needGuildLookup = true;
        }
        else
        {
            _guildName = "DM / グループ通話";
        }

        // Push channel name & full member list to iPad IMMEDIATELY!
        _onVoiceEntered(_variant);
        _onChanged();

        // Background: resolve uncached guild name without blocking UI
        if (needGuildLookup && !string.IsNullOrWhiteSpace(guildId))
        {
            string targetGuildId = guildId;
            _ = Task.Run(async () =>
            {
                try
                {
                    var gResp = await SendCommandAsync("GET_GUILD", new { guild_id = targetGuildId });
                    if (gResp.HasValue && gResp.Value.TryGetProperty("data", out var gd) && gd.TryGetProperty("name", out var gName))
                    {
                        string? nameStr = gName.GetString();
                        if (!string.IsNullOrWhiteSpace(nameStr))
                        {
                            _guildNameCache[targetGuildId] = nameStr;
                            _guildName = nameStr;
                            _onChanged();
                        }
                    }
                }
                catch { }
            });
        }

        // Background: subscribe/unsubscribe channel events once per unique channelId
        if (!string.IsNullOrEmpty(newChannelId))
        {
            string? prevSub = Interlocked.Exchange(ref _subscribedChannelId, newChannelId);
            if (!string.Equals(prevSub, newChannelId, StringComparison.Ordinal))
            {
                _ = Task.Run(async () =>
                {
                    try
                    {
                        var tasks = new List<Task>(2);
                        if (!string.IsNullOrEmpty(prevSub))
                            tasks.Add(UnsubscribeChannelEventsAsync(prevSub));
                        tasks.Add(SubscribeChannelEventsAsync(newChannelId));
                        await Task.WhenAll(tasks);
                    }
                    catch { }
                });
            }
        }
    }

    private Task SubscribeChannelEventsAsync(string channelId)
    {
        var args = new { channel_id = channelId };
        return Task.WhenAll(
            SendCommandAsync("SUBSCRIBE", args, evt: "VOICE_STATE_CREATE"),
            SendCommandAsync("SUBSCRIBE", args, evt: "VOICE_STATE_UPDATE"),
            SendCommandAsync("SUBSCRIBE", args, evt: "VOICE_STATE_DELETE"),
            SendCommandAsync("SUBSCRIBE", args, evt: "SPEAKING_START"),
            SendCommandAsync("SUBSCRIBE", args, evt: "SPEAKING_STOP")
        );
    }

    private Task UnsubscribeChannelEventsAsync(string channelId)
    {
        var args = new { channel_id = channelId };
        return Task.WhenAll(
            SendCommandAsync("UNSUBSCRIBE", args, evt: "VOICE_STATE_CREATE"),
            SendCommandAsync("UNSUBSCRIBE", args, evt: "VOICE_STATE_UPDATE"),
            SendCommandAsync("UNSUBSCRIBE", args, evt: "VOICE_STATE_DELETE"),
            SendCommandAsync("UNSUBSCRIBE", args, evt: "SPEAKING_START"),
            SendCommandAsync("UNSUBSCRIBE", args, evt: "SPEAKING_STOP")
        );
    }

    private DiscordVoiceMemberDto? ParseVoiceStateMember(JsonElement entry)
    {
        if (!entry.TryGetProperty("user", out var u) || u.ValueKind != JsonValueKind.Object)
            return null;

        string userId = u.TryGetProperty("id", out var idEl) ? (idEl.GetString() ?? string.Empty) : string.Empty;
        if (string.IsNullOrEmpty(userId)) return null;

        string? nick = entry.TryGetProperty("nick", out var nickEl) && nickEl.ValueKind == JsonValueKind.String
            ? nickEl.GetString()
            : null;
        string? globalName = u.TryGetProperty("global_name", out var gnEl) && gnEl.ValueKind == JsonValueKind.String
            ? gnEl.GetString()
            : null;
        string? username = u.TryGetProperty("username", out var unEl) && unEl.ValueKind == JsonValueKind.String
            ? unEl.GetString()
            : null;

        string displayName = !string.IsNullOrWhiteSpace(nick)
            ? nick!
            : (!string.IsNullOrWhiteSpace(globalName) ? globalName! : (username ?? "User"));

        string? avatarHash = u.TryGetProperty("avatar", out var avEl) && avEl.ValueKind == JsonValueKind.String
            ? avEl.GetString()
            : null;
        string? avatarUrl = !string.IsNullOrWhiteSpace(avatarHash)
            ? $"https://cdn.discordapp.com/avatars/{userId}/{avatarHash}.png?size=64"
            : null;

        bool muted = false;
        bool serverMuted = false;
        bool deafened = false;
        bool cameraOn = false;
        bool streaming = false;
        if (entry.TryGetProperty("voice_state", out var vs) && vs.ValueKind == JsonValueKind.Object)
        {
            bool selfMute = vs.TryGetProperty("self_mute", out var sm) && sm.ValueKind == JsonValueKind.True;
            serverMuted = vs.TryGetProperty("mute", out var m) && m.ValueKind == JsonValueKind.True;
            bool selfDeaf = vs.TryGetProperty("self_deaf", out var sd) && sd.ValueKind == JsonValueKind.True;
            bool srvDeaf = vs.TryGetProperty("deaf", out var d) && d.ValueKind == JsonValueKind.True;
            cameraOn = vs.TryGetProperty("self_video", out var vid) && vid.ValueKind == JsonValueKind.True;
            streaming = vs.TryGetProperty("self_stream", out var st) && st.ValueKind == JsonValueKind.True;
            muted = selfMute || serverMuted;
            deafened = selfDeaf || srvDeaf;
        }

        bool localMuted = entry.TryGetProperty("mute", out var lm) && lm.ValueKind == JsonValueKind.True;
        int volume = 100;
        if (entry.TryGetProperty("volume", out var volEl) && volEl.ValueKind == JsonValueKind.Number)
        {
            volume = AmplitudeToPerceptual(volEl.GetDouble());
        }

        // Preserve optimistic local volume/mute during active slider drags (1.2s window) so stale events never snap back
        if (_userVoiceEditTicks.TryGetValue(userId, out long editTick) &&
            (Environment.TickCount64 - editTick) < 1200)
        {
            var prev = _members.FirstOrDefault(m => m.UserId == userId);
            if (prev is not null)
            {
                volume = prev.Volume;
                localMuted = prev.LocalMuted;
            }
        }

        return new DiscordVoiceMemberDto(
            UserId: userId,
            DisplayName: displayName,
            AvatarUrl: avatarUrl,
            Muted: muted,
            ServerMuted: serverMuted,
            Deafened: deafened,
            LocalMuted: localMuted,
            Volume: volume,
            CameraOn: cameraOn,
            Streaming: streaming,
            Speaking: _speakingUserIds.Contains(userId),
            IsSelf: !string.IsNullOrEmpty(_userId) && string.Equals(userId, _userId, StringComparison.Ordinal)
        );
    }

    private async Task ReadLoopAsync(NamedPipeClientStream pipe, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested && pipe.IsConnected)
            {
                var frame = await ReadFrameAsync(pipe, ct);
                if (frame is null) break;

                using var doc = JsonDocument.Parse(frame.Value.json);
                var root = doc.RootElement;

                string? nonce = root.TryGetProperty("nonce", out var nEl) && nEl.ValueKind == JsonValueKind.String
                    ? nEl.GetString()
                    : null;

                if (!string.IsNullOrEmpty(nonce) && _pending.TryRemove(nonce, out var tcs))
                {
                    tcs.TrySetResult(root.Clone());
                    continue;
                }

                string? evt = root.TryGetProperty("evt", out var eEl) ? eEl.GetString() : null;
                if (evt == "VOICE_SETTINGS_UPDATE")
                {
                    ParseVoiceSettings(root);
                    _onChanged();
                }
                else if (evt == "VOICE_CHANNEL_SELECT")
                {
                    // Skip redundant GET_SELECTED_VOICE_CHANNEL if SELECT_VOICE_CHANNEL already populated this exact channel!
                    string? evtChannelId = root.TryGetProperty("data", out var vcsData)
                        && vcsData.ValueKind == JsonValueKind.Object
                        && vcsData.TryGetProperty("channel_id", out var chIdEl)
                        && chIdEl.ValueKind == JsonValueKind.String
                        ? chIdEl.GetString()
                        : null;

                    if (string.IsNullOrEmpty(evtChannelId))
                    {
                        // Disconnected from VC — clear immediately without an extra round-trip!
                        ClearVoiceState();
                        _onChanged();
                    }
                    else if (!string.Equals(evtChannelId, _channelId, StringComparison.Ordinal) || _members.Count == 0)
                    {
                        _ = Task.Run(async () =>
                        {
                            try { await RefreshSelectedVoiceChannelAsync(); }
                            catch { }
                        });
                    }
                }
                else if (evt == "VOICE_CONNECTION_STATUS")
                {
                    if (root.TryGetProperty("data", out var connData) && connData.ValueKind == JsonValueKind.Object)
                    {
                        string? connState = connData.TryGetProperty("state", out var st) && st.ValueKind == JsonValueKind.String
                            ? st.GetString()
                            : null;
                        if (string.Equals(connState, "DISCONNECTED", StringComparison.OrdinalIgnoreCase))
                        {
                            _pingMs = null;
                            _region = null;
                            // When Discord drops this client's voice session (e.g., same account moved to PTB/mobile),
                            // VOICE_CHANNEL_SELECT null is sometimes omitted; verify via GET_SELECTED_VOICE_CHANNEL.
                            if (_inVoice)
                            {
                                _ = Task.Run(async () =>
                                {
                                    try
                                    {
                                        await Task.Delay(250);
                                        if (_inVoice && _pingMs is null)
                                            await RefreshSelectedVoiceChannelAsync();
                                    }
                                    catch { }
                                });
                            }
                        }
                        else
                        {
                            if (connData.TryGetProperty("last_ping", out var lp) && lp.ValueKind == JsonValueKind.Number)
                                _pingMs = (int)Math.Round(lp.GetDouble());
                            else if (connData.TryGetProperty("average_ping", out var ap) && ap.ValueKind == JsonValueKind.Number)
                                _pingMs = (int)Math.Round(ap.GetDouble());

                            if (connData.TryGetProperty("hostname", out var hn) && hn.ValueKind == JsonValueKind.String)
                                _region = ParseRegionFromHostname(hn.GetString());
                        }

                        _onChanged();
                    }
                }
                else if (evt is "VOICE_STATE_CREATE" or "VOICE_STATE_UPDATE")
                {
                    if (root.TryGetProperty("data", out var vsData))
                    {
                        var member = ParseVoiceStateMember(vsData);
                        if (member is not null)
                        {
                            bool alreadyPresent = _members.Any(m => m.UserId == member.UserId);
                            var nextList = _members.Where(m => m.UserId != member.UserId).ToList();
                            nextList.Add(member);
                            _members = nextList;
                            _memberCount = nextList.Count;
                            _onChanged();

                            if (evt == "VOICE_STATE_CREATE" && !alreadyPresent && !member.IsSelf)
                            {
                                _onVcEvent(new DiscordVcEventDto(
                                    Id: Guid.NewGuid().ToString("N")[..8],
                                    Variant: _variant,
                                    Label: _label,
                                    ChannelName: _channelName ?? "VC",
                                    Kind: "join",
                                    UserId: member.UserId,
                                    DisplayName: member.DisplayName,
                                    AvatarUrl: member.AvatarUrl,
                                    TimestampUtc: DateTime.UtcNow
                                ));
                            }
                        }
                    }
                }
                else if (evt == "VOICE_STATE_DELETE")
                {
                    if (root.TryGetProperty("data", out var vsData) &&
                        vsData.TryGetProperty("user", out var u) &&
                        u.TryGetProperty("id", out var idEl))
                    {
                        string uid = idEl.GetString() ?? string.Empty;
                        if (!string.IsNullOrEmpty(_userId) && string.Equals(uid, _userId, StringComparison.Ordinal))
                        {
                            // Self left or was moved to another client — clear VC state immediately!
                            ClearVoiceState();
                            _onChanged();
                            continue;
                        }

                        var leaving = _members.FirstOrDefault(m => m.UserId == uid) ?? ParseVoiceStateMember(vsData);
                        _speakingUserIds.Remove(uid);
                        _members = _members.Where(m => m.UserId != uid).ToList();
                        _memberCount = _members.Count;
                        _onChanged();

                        if (leaving is not null && !leaving.IsSelf)
                        {
                            _onVcEvent(new DiscordVcEventDto(
                                Id: Guid.NewGuid().ToString("N")[..8],
                                Variant: _variant,
                                Label: _label,
                                ChannelName: _channelName ?? "VC",
                                Kind: "leave",
                                UserId: leaving.UserId,
                                DisplayName: leaving.DisplayName,
                                AvatarUrl: leaving.AvatarUrl,
                                TimestampUtc: DateTime.UtcNow
                            ));
                        }
                    }
                }
                else if (evt == "SPEAKING_START")
                {
                    if (root.TryGetProperty("data", out var spData) && spData.TryGetProperty("user_id", out var uidEl))
                    {
                        string uid = uidEl.GetString() ?? string.Empty;
                        if (!string.IsNullOrEmpty(uid) && _speakingUserIds.Add(uid))
                            _onChanged();
                    }
                }
                else if (evt == "SPEAKING_STOP")
                {
                    if (root.TryGetProperty("data", out var spData) && spData.TryGetProperty("user_id", out var uidEl))
                    {
                        string uid = uidEl.GetString() ?? string.Empty;
                        if (!string.IsNullOrEmpty(uid) && _speakingUserIds.Remove(uid))
                            _onChanged();
                    }
                }
            }
        }
        catch { }
        finally
        {
            Disconnect();
            _onChanged();
        }
    }

    private void ParseVoiceSettings(JsonElement root)
    {
        if (!root.TryGetProperty("data", out var d) || d.ValueKind != JsonValueKind.Object) return;
        if (d.TryGetProperty("mute", out var m) && m.ValueKind is JsonValueKind.True or JsonValueKind.False)
            _muted = m.GetBoolean();
        if (d.TryGetProperty("deaf", out var df) && df.ValueKind is JsonValueKind.True or JsonValueKind.False)
            _deafened = df.GetBoolean();
    }

    private async Task<bool> SendCommandFireAndForgetAsync(string cmd, object? args, string? evt = null)
    {
        var pipe = _pipe;
        if (pipe is null || !pipe.IsConnected) return false;

        try
        {
            var payload = new Dictionary<string, object?>
            {
                ["cmd"] = cmd,
                ["nonce"] = Guid.NewGuid().ToString("N")
            };
            if (args is not null) payload["args"] = args;
            if (evt is not null) payload["evt"] = evt;

            await WriteFrameAsync(pipe, 1, JsonSerializer.Serialize(payload));
            return true;
        }
        catch
        {
            return false;
        }
    }

    private async Task<JsonElement?> SendCommandAsync(string cmd, object? args, string? evt = null, int timeoutSeconds = 5)
    {
        var pipe = _pipe;
        if (pipe is null || !pipe.IsConnected) return null;

        string nonce = Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[nonce] = tcs;

        try
        {
            var payload = new Dictionary<string, object?>
            {
                ["cmd"] = cmd,
                ["nonce"] = nonce
            };
            if (args is not null) payload["args"] = args;
            if (evt is not null) payload["evt"] = evt;

            await WriteFrameAsync(pipe, 1, JsonSerializer.Serialize(payload));
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(timeoutSeconds));
            return await tcs.Task.WaitAsync(cts.Token);
        }
        catch
        {
            _pending.TryRemove(nonce, out _);
            return null;
        }
    }

    private async Task<(bool ok, string? accessToken, string? error)> ExchangeCodeForTokenAsync(DiscordSettings cfg, string code)
    {
        string redirectUri = string.IsNullOrWhiteSpace(cfg.RedirectUri) ? "http://localhost:5123" : cfg.RedirectUri;
        HttpResponseMessage resp;
        if (string.IsNullOrWhiteSpace(cfg.ClientSecret) && !string.IsNullOrWhiteSpace(cfg.EffectiveTokenExchangeUrl))
        {
            var payload = JsonSerializer.Serialize(new
            {
                grant_type = "authorization_code",
                code,
                redirect_uri = redirectUri
            });
            using var jsonContent = new StringContent(payload, System.Text.Encoding.UTF8, "application/json");
            resp = await _http.PostAsync(cfg.EffectiveTokenExchangeUrl, jsonContent);
        }
        else
        {
            using var form = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["client_id"] = cfg.EffectiveClientId,
                ["client_secret"] = cfg.ClientSecret,
                ["grant_type"] = "authorization_code",
                ["code"] = code,
                ["redirect_uri"] = redirectUri
            });
            resp = await _http.PostAsync("https://discord.com/api/oauth2/token", form);
        }
        using (resp)
        {
        string body = await resp.Content.ReadAsStringAsync();
        if (!resp.IsSuccessStatusCode)
        {
            string hint = body;
            try
            {
                using var errDoc = JsonDocument.Parse(body);
                string? errCode = errDoc.RootElement.TryGetProperty("error", out var ec) ? ec.GetString() : null;
                string? errDesc = errDoc.RootElement.TryGetProperty("error_description", out var ed) ? ed.GetString() : null;
                if (errCode == "redirect_uri_mismatch" || (errDesc?.Contains("redirect", StringComparison.OrdinalIgnoreCase) ?? false))
                    hint = $"Redirect URI ({(string.IsNullOrWhiteSpace(cfg.RedirectUri) ? "http://localhost:5123" : cfg.RedirectUri)}) が Discord Developer Portal の設定と一致しません";
                else if (errCode == "invalid_client")
                    hint = "Client ID または Client Secret が正しくありません（Reset Secret した場合は新しい Secret を入力してください）";
                else if (!string.IsNullOrWhiteSpace(errDesc))
                    hint = errDesc!;
            }
            catch { }
            return (false, null, $"OAuth2トークン交換エラー ({(int)resp.StatusCode}): {hint}");
        }

        using var doc = JsonDocument.Parse(body);
        string? access = doc.RootElement.TryGetProperty("access_token", out var at) ? at.GetString() : null;
        string? refresh = doc.RootElement.TryGetProperty("refresh_token", out var rt) ? rt.GetString() : null;
        int expiresIn = doc.RootElement.TryGetProperty("expires_in", out var ex) ? ex.GetInt32() : 604800;

        SaveTokens(access, refresh, DateTime.UtcNow.AddSeconds(expiresIn));
        return (true, access, null);
        }
    }

    private async Task<string?> RefreshAccessTokenAsync(DiscordSettings cfg, string refreshToken)
    {
        try
        {
            HttpResponseMessage resp;
            if (string.IsNullOrWhiteSpace(cfg.ClientSecret) && !string.IsNullOrWhiteSpace(cfg.EffectiveTokenExchangeUrl))
            {
                var payload = JsonSerializer.Serialize(new
                {
                    grant_type = "refresh_token",
                    refresh_token = refreshToken
                });
                using var jsonContent = new StringContent(payload, System.Text.Encoding.UTF8, "application/json");
                resp = await _http.PostAsync(cfg.EffectiveTokenExchangeUrl, jsonContent);
            }
            else
            {
                using var form = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = cfg.EffectiveClientId,
                    ["client_secret"] = cfg.ClientSecret,
                    ["grant_type"] = "refresh_token",
                    ["refresh_token"] = refreshToken
                });
                resp = await _http.PostAsync("https://discord.com/api/oauth2/token", form);
            }

            using (resp)
            {
            if (!resp.IsSuccessStatusCode) return null;

            string body = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(body);
            string? access = doc.RootElement.TryGetProperty("access_token", out var at) ? at.GetString() : null;
            string? refresh = doc.RootElement.TryGetProperty("refresh_token", out var rt) ? rt.GetString() : refreshToken;
            int expiresIn = doc.RootElement.TryGetProperty("expires_in", out var ex) ? ex.GetInt32() : 604800;

            SaveTokens(access, refresh, DateTime.UtcNow.AddSeconds(expiresIn));
            return access;
            }
        }
        catch
        {
            return null;
        }
    }

    private void SaveTokens(string? access, string? refresh, DateTime expiresUtc)
    {
        _configStore.Update(c =>
        {
            var target = _variant == "ptb" ? c.Discord.Ptb : c.Discord.Normal;
            target.AccessToken = access;
            target.RefreshToken = refresh;
            target.TokenExpiresUtc = expiresUtc;
        });
    }

    private DiscordInstanceConfig GetInstanceConfig(DiscordSettings cfg)
        => _variant == "ptb" ? cfg.Ptb : cfg.Normal;

    private async Task WriteFrameAsync(NamedPipeClientStream pipe, int opcode, string json)
    {
        byte[] payload = Encoding.UTF8.GetBytes(json);
        byte[] frame = new byte[8 + payload.Length];
        BitConverter.GetBytes(opcode).CopyTo(frame, 0);
        BitConverter.GetBytes(payload.Length).CopyTo(frame, 4);
        payload.CopyTo(frame, 8);

        await _ioLock.WaitAsync();
        try
        {
            await pipe.WriteAsync(frame);
            await pipe.FlushAsync();
        }
        finally
        {
            _ioLock.Release();
        }
    }

    private static async Task<(int opcode, string json)?> ReadFrameAsync(NamedPipeClientStream pipe, CancellationToken ct)
    {
        byte[] header = new byte[8];
        if (!await ReadExactAsync(pipe, header, ct)) return null;
        int op = BitConverter.ToInt32(header, 0);
        int len = BitConverter.ToInt32(header, 4);
        if (len <= 0 || len > 4 * 1024 * 1024) return null;

        byte[] body = new byte[len];
        if (!await ReadExactAsync(pipe, body, ct)) return null;
        return (op, Encoding.UTF8.GetString(body));
    }

    private static async Task<bool> ReadExactAsync(Stream s, byte[] buf, CancellationToken ct)
    {
        int offset = 0;
        while (offset < buf.Length)
        {
            int n = await s.ReadAsync(buf.AsMemory(offset, buf.Length - offset), ct);
            if (n <= 0) return false;
            offset += n;
        }
        return true;
    }

    public void Disconnect()
    {
        _connected = false;
        _authorized = false;
        _inVoice = false;
        _channelId = null;
        _subscribedChannelId = null;
        _channelName = null;
        _guildId = null;
        _guildName = null;
        _pingMs = null;
        _region = null;
        _memberCount = 0;
        _members = [];
        _speakingUserIds.Clear();
        _muted = null;
        _deafened = null;
        _localStreaming = false;
        _localStreamTarget = null;
        try { _readCts?.Cancel(); } catch { }
        try { _pipe?.Dispose(); } catch { }
        _pipe = null;
        foreach (var kv in _pending) kv.Value.TrySetCanceled();
        _pending.Clear();
    }

    private static string? ParseRegionFromHostname(string? hostname)
    {
        if (string.IsNullOrWhiteSpace(hostname)) return null;
        // Handles both modern ("c-nrt01-xxxx.discord.media", "c-jp-xxxx.discord.media")
        // and legacy ("japan1234.discord.media", "us-west123.discord.media") hostnames.
        string first = hostname.Split('.')[0].Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(first)) return null;

        string[] parts = first.Split('-', StringSplitOptions.RemoveEmptyEntries);
        string rawCode;
        if (parts.Length >= 2 && parts[0].Length <= 2 && parts[0] is "c" or "m" or "v" or "s")
        {
            rawCode = new string(parts[1].TakeWhile(char.IsLetter).ToArray());
        }
        else if (parts.Length >= 2 && parts[0] is "us" or "eu" or "ap" or "sa" or "af")
        {
            string second = new string(parts[1].TakeWhile(char.IsLetter).ToArray());
            if (!string.IsNullOrEmpty(second))
                return $"{parts[0].ToUpperInvariant()} {char.ToUpperInvariant(second[0])}{second[1..]}";
            rawCode = parts[0];
        }
        else
        {
            rawCode = new string(parts[0].TakeWhile(char.IsLetter).ToArray());
        }

        if (string.IsNullOrWhiteSpace(rawCode)) return first;

        return rawCode switch
        {
            "nrt" or "hnd" or "tyo" or "tokyo" => "Tokyo",
            "kix" or "itm" or "osa" or "osaka" => "Osaka",
            "jp" or "japan" => "Japan",
            "sin" or "sg" or "singapore" => "Singapore",
            "hkg" or "hk" or "hongkong" => "Hong Kong",
            "icn" or "sel" or "kr" or "seoul" => "Seoul",
            "tpe" or "tw" or "taipei" => "Taipei",
            "syd" or "sydney" => "Sydney",
            "lax" => "Los Angeles",
            "sjc" or "sfo" => "San Jose",
            "sea" => "Seattle",
            "ord" => "Chicago",
            "dfw" => "Dallas",
            "atl" => "Atlanta",
            "iad" or "ewr" or "jfk" => "US East",
            "fra" or "frankfurt" => "Frankfurt",
            "ams" or "amsterdam" or "rotterdam" => "Amsterdam",
            "lhr" or "lon" or "london" => "London",
            "cdg" or "paris" => "Paris",
            "mad" => "Madrid",
            "mil" => "Milan",
            "waw" => "Warsaw",
            "arn" => "Stockholm",
            "gru" or "brazil" => "Brazil",
            "bom" or "del" or "india" => "India",
            _ when rawCode.Length <= 3 => rawCode.ToUpperInvariant(),
            _ => char.ToUpperInvariant(rawCode[0]) + rawCode[1..]
        };
    }

    public void Dispose()
    {
        Disconnect();
        _ioLock.Dispose();
    }
}
