using IpadPcServer.Models;
using IpadPcServer.Native;

namespace IpadPcServer.Services;

/// <summary>
/// Manages one-tap AFK (離席) mode: saves current Discord Normal, Discord PTB, PC Mic,
/// and Media states on enter, applies user-configured mute/deafen/pause/lock actions,
/// and cleanly restores pre-AFK states when returning.
/// </summary>
public sealed class AfkModeService
{
    private readonly ConfigStore _configStore;
    private readonly DiscordDualService _discord;
    private readonly AudioService _audio;
    private readonly MediaService _media;
    private readonly RealtimeHub _hub;
    private readonly SemaphoreSlim _lock = new(1, 1);

    private bool _active;
    private DateTime? _startedAtUtc;
    private string _summary = string.Empty;

    // Saved pre-AFK states for clean restore on return
    private bool? _prevNormalMuted;
    private bool? _prevNormalDeafened;
    private bool? _prevPtbMuted;
    private bool? _prevPtbDeafened;
    private bool? _prevMicMuted;
    private bool _didPauseMedia;

    public AfkModeService(
        ConfigStore configStore,
        DiscordDualService discord,
        AudioService audio,
        MediaService media,
        RealtimeHub hub)
    {
        _configStore = configStore;
        _discord = discord;
        _audio = audio;
        _media = media;
        _hub = hub;
    }

    public AfkStateDto GetSnapshot() => new(_active, _startedAtUtc, _summary);

    public async Task<(bool ok, AfkStateDto state, string message)> ToggleAsync()
    {
        return _active ? await ExitAsync() : await EnterAsync();
    }

    public async Task<(bool ok, AfkStateDto state, string message)> EnterAsync()
    {
        await _lock.WaitAsync();
        try
        {
            if (_active)
                return (true, GetSnapshot(), "すでに離席モード中です");

            var cfg = _configStore.GetSnapshot().Afk ?? new AfkSettings();
            var dcSnap = _discord.GetSnapshot();
            var audioSnap = _audio.GetSnapshot();
            var mediaSnap = _media.GetSnapshot();

            _prevNormalMuted = null;
            _prevNormalDeafened = null;
            _prevPtbMuted = null;
            _prevPtbDeafened = null;
            _prevMicMuted = null;
            _didPauseMedia = false;

            var actions = new List<string>();
            var tasks = new List<Task>();

            if (cfg.MuteNormalDiscord && dcSnap.Normal.RpcAuthorized)
            {
                _prevNormalMuted = dcSnap.Normal.Muted ?? false;
                if (_prevNormalMuted == false)
                    tasks.Add(_discord.SetMuteExplicitAsync("normal", true));
                actions.Add("Discordミュート");
            }

            if (cfg.DeafenNormalDiscord && dcSnap.Normal.RpcAuthorized)
            {
                _prevNormalDeafened = dcSnap.Normal.Deafened ?? false;
                if (_prevNormalDeafened == false)
                    tasks.Add(_discord.SetDeafenExplicitAsync("normal", true));
                actions.Add("Discord消音");
            }

            if (cfg.MutePtbDiscord && dcSnap.Ptb.RpcAuthorized)
            {
                _prevPtbMuted = dcSnap.Ptb.Muted ?? false;
                if (_prevPtbMuted == false)
                    tasks.Add(_discord.SetMuteExplicitAsync("ptb", true));
                actions.Add("PTBミュート");
            }

            if (cfg.DeafenPtbDiscord && dcSnap.Ptb.RpcAuthorized)
            {
                _prevPtbDeafened = dcSnap.Ptb.Deafened ?? false;
                if (_prevPtbDeafened == false)
                    tasks.Add(_discord.SetDeafenExplicitAsync("ptb", true));
                actions.Add("PTB消音");
            }

            if (cfg.MutePcMic && audioSnap.Microphone.Available)
            {
                _prevMicMuted = audioSnap.Microphone.Muted;
                if (!audioSnap.Microphone.Muted)
                    _audio.SetMicMute(true);
                actions.Add("PCマイクミュート");
            }

            if (cfg.PauseMedia && mediaSnap.HasSession && mediaSnap.IsPlaying)
            {
                _didPauseMedia = true;
                tasks.Add(_media.TogglePlayPauseAsync());
                actions.Add("メディア一時停止");
            }

            if (tasks.Count > 0)
                await Task.WhenAll(tasks);

            if (cfg.LockPc)
            {
                PowerInterop.Execute("lock");
                actions.Add("PCロック");
            }

            _active = true;
            _startedAtUtc = DateTime.UtcNow;
            _summary = actions.Count > 0 ? string.Join(" / ", actions) : "離席中";

            var snap = GetSnapshot();
            await _hub.BroadcastAsync("afk:update", snap);
            return (true, snap, $"離席モードON（{_summary}）");
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<(bool ok, AfkStateDto state, string message)> ExitAsync()
    {
        await _lock.WaitAsync();
        try
        {
            if (!_active)
                return (true, GetSnapshot(), "離席モードは解除されています");

            var tasks = new List<Task>();

            // Restore only states that were originally unmuted/un-deafened before AFK
            if (_prevNormalDeafened == false)
                tasks.Add(_discord.SetDeafenExplicitAsync("normal", false));
            if (_prevNormalMuted == false)
                tasks.Add(_discord.SetMuteExplicitAsync("normal", false));

            if (_prevPtbDeafened == false)
                tasks.Add(_discord.SetDeafenExplicitAsync("ptb", false));
            if (_prevPtbMuted == false)
                tasks.Add(_discord.SetMuteExplicitAsync("ptb", false));

            if (_prevMicMuted == false)
                _audio.SetMicMute(false);

            if (_didPauseMedia)
            {
                var mediaSnap = _media.GetSnapshot();
                if (mediaSnap.HasSession && !mediaSnap.IsPlaying)
                    tasks.Add(_media.TogglePlayPauseAsync());
            }

            if (tasks.Count > 0)
                await Task.WhenAll(tasks);

            _active = false;
            _startedAtUtc = null;
            _summary = string.Empty;
            _prevNormalMuted = null;
            _prevNormalDeafened = null;
            _prevPtbMuted = null;
            _prevPtbDeafened = null;
            _prevMicMuted = null;
            _didPauseMedia = false;

            var snap = GetSnapshot();
            await _hub.BroadcastAsync("afk:update", snap);
            return (true, snap, "離席モードを解除して元の状態に復帰しました");
        }
        finally
        {
            _lock.Release();
        }
    }
}
