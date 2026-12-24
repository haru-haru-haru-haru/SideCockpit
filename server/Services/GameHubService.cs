using System.Buffers.Binary;
using System.Diagnostics;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed class GameHubService : BackgroundService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly ConfigStore _configStore;
    private readonly GameModeService _gameMode;
    private readonly AudioService _audioService;
    private readonly MediaService _mediaService;
    private readonly string _playtimePath;
    private readonly object _playtimeLock = new();
    private readonly HttpClient _http;

    // date (yyyy-MM-dd) -> gameName -> seconds
    private Dictionary<string, Dictionary<string, int>> _playtime = new();

    // Clutch audio state
    private bool _clutchActive;
    private readonly Dictionary<string, int> _savedDiscordVolumes = new(StringComparer.OrdinalIgnoreCase);

    public GameHubService(
        ConfigStore configStore,
        GameModeService gameMode,
        AudioService audioService,
        MediaService mediaService,
        string baseDir)
    {
        _configStore = configStore;
        _gameMode = gameMode;
        _audioService = audioService;
        _mediaService = mediaService;
        _playtimePath = Path.Combine(baseDir, "data", "playtime.json");
        Directory.CreateDirectory(Path.GetDirectoryName(_playtimePath)!);

        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("SideCockpit-GameHub/1.0");
        LoadPlaytime();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                var snap = _gameMode.GetSnapshot();
                if (snap.IsPlaying && !string.IsNullOrWhiteSpace(snap.GameName))
                {
                    RecordPlaytimeSeconds(NormalizeGameBucket(snap.GameName, snap.ProcessName), 30);
                }
            }
            catch { }
        }
    }

    public static string NormalizeGameBucket(string? gameName, string? processName)
    {
        string p = (processName ?? string.Empty).ToLowerInvariant();
        string n = (gameName ?? string.Empty).ToLowerInvariant();
        if (p.Contains("rust") || n.Contains("rust")) return "Rust";
        if (p.Contains("valorant") || n.Contains("valorant")) return "VALORANT";
        if (p.Contains("r5apex") || n.Contains("apex")) return "Apex Legends";
        if (p.Contains("minecraft") || p == "javaw" || n.Contains("minecraft")) return "Minecraft";
        return string.IsNullOrWhiteSpace(gameName) ? (processName ?? "Unknown") : gameName!;
    }

    public void RecordPlaytimeSeconds(string gameName, int seconds)
    {
        if (string.IsNullOrWhiteSpace(gameName) || seconds <= 0) return;
        string today = DateTime.Now.ToString("yyyy-MM-dd");
        lock (_playtimeLock)
        {
            if (!_playtime.TryGetValue(today, out var dayMap))
            {
                dayMap = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                _playtime[today] = dayMap;
            }
            dayMap[gameName] = (dayMap.TryGetValue(gameName, out int cur) ? cur : 0) + seconds;
            SavePlaytimeUnsafe();
        }
    }

    public object GetPlaytimeSummary()
    {
        string todayKey = DateTime.Now.ToString("yyyy-MM-dd");
        var last7Keys = Enumerable.Range(0, 7)
            .Select(i => DateTime.Now.AddDays(-i).ToString("yyyy-MM-dd"))
            .Reverse()
            .ToList();

        lock (_playtimeLock)
        {
            var todayGames = _playtime.TryGetValue(todayKey, out var tMap)
                ? new Dictionary<string, int>(tMap)
                : new Dictionary<string, int>();

            var weekTotals = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var daily = new List<object>();

            foreach (string day in last7Keys)
            {
                int dayTotal = 0;
                if (_playtime.TryGetValue(day, out var dMap))
                {
                    foreach (var kv in dMap)
                    {
                        dayTotal += kv.Value;
                        weekTotals[kv.Key] = (weekTotals.TryGetValue(kv.Key, out int wCur) ? wCur : 0) + kv.Value;
                    }
                }
                daily.Add(new { date = day, label = day[5..], totalSeconds = dayTotal });
            }

            return new
            {
                todayDate = todayKey,
                todayTotalSeconds = todayGames.Values.Sum(),
                todayByGame = todayGames.OrderByDescending(k => k.Value).Select(k => new { game = k.Key, seconds = k.Value }).ToList(),
                weekTotalSeconds = weekTotals.Values.Sum(),
                weekByGame = weekTotals.OrderByDescending(k => k.Value).Select(k => new { game = k.Key, seconds = k.Value }).ToList(),
                daily
            };
        }
    }

    public bool IsClutchActive => _clutchActive;

    public async Task<(bool ok, bool active, string message)> ToggleClutchModeAsync()
    {
        var snap = _audioService.GetSnapshot();
        if (!_clutchActive)
        {
            _savedDiscordVolumes.Clear();
            foreach (var s in snap.Sessions)
            {
                if (s.Key.Contains("discord", StringComparison.OrdinalIgnoreCase))
                {
                    _savedDiscordVolumes[s.Key] = s.Volume;
                    _audioService.SetSessionVolume(s.Key, Math.Min(s.Volume, 15));
                }
            }
            if (_mediaService.GetSnapshot().IsPlaying)
            {
                await _mediaService.TogglePlayPauseAsync();
            }
            _clutchActive = true;
            return (true, true, "クラッチモード ON（Discord 音量を低減・BGM を一時停止しました）");
        }
        else
        {
            foreach (var kv in _savedDiscordVolumes)
            {
                _audioService.SetSessionVolume(kv.Key, kv.Value);
            }
            _savedDiscordVolumes.Clear();
            _clutchActive = false;
            return (true, false, "クラッチモード OFF（元の音量に復帰しました）");
        }
    }

    // ==================== RUST: BattleMetrics ====================
    public async Task<object> GetRustBattleMetricsAsync(string? serverIdOverride = null)
    {
        string serverId = (serverIdOverride ?? _configStore.GetSnapshot().GameHub.Rust.BattleMetricsServerId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(serverId))
            return new { ok = false, message = "BattleMetrics サーバー ID を入力してください（例: 23456789）" };

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.battlemetrics.com/servers/{Uri.EscapeDataString(serverId)}");
            req.Headers.TryAddWithoutValidation("Accept", "application/json");
            req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
            using var resp = await _http.SendAsync(req);
            if (!resp.IsSuccessStatusCode)
            {
                string hint = (int)resp.StatusCode == 403
                    ? "BattleMetrics がアクセス制限（HTTP 403）を返しました。Rust+ をペアリングすると人数・キュー・マップを直接取得できます。"
                    : $"BattleMetrics HTTP {(int)resp.StatusCode}";
                return new { ok = false, message = hint };
            }

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            var attr = doc.RootElement.GetProperty("data").GetProperty("attributes");
            string name = attr.TryGetProperty("name", out var n) ? (n.GetString() ?? serverId) : serverId;
            string status = attr.TryGetProperty("status", out var s) ? (s.GetString() ?? "unknown") : "unknown";
            int players = attr.TryGetProperty("players", out var p) ? p.GetInt32() : 0;
            int maxPlayers = attr.TryGetProperty("maxPlayers", out var mp) ? mp.GetInt32() : 0;
            int queued = 0;
            string? map = null;
            string? lastWipe = null;
            if (attr.TryGetProperty("details", out var details) && details.ValueKind == JsonValueKind.Object)
            {
                if (details.TryGetProperty("rust_queued_players", out var qp) && qp.TryGetInt32(out int qv)) queued = qv;
                if (details.TryGetProperty("map", out var m) && m.ValueKind == JsonValueKind.String) map = m.GetString();
                if (details.TryGetProperty("rust_last_wipe", out var lw) && lw.ValueKind == JsonValueKind.String) lastWipe = lw.GetString();
            }

            return new { ok = true, serverId, name, status, players, maxPlayers, queued, map, lastWipe };
        }
        catch (Exception ex)
        {
            return new { ok = false, message = $"BattleMetrics 取得エラー: {ex.Message}" };
        }
    }

    private sealed record RustTeamMemberTrack(
        string SteamId,
        string Name,
        float X,
        float Y,
        bool IsOnline,
        bool IsAlive,
        DateTime LastMovedUtc,
        DateTime LastSeenUtc);

    private sealed record BmPlayerEntry(
        string Id,
        string Name,
        DateTime? SessionStartUtc,
        int? OnlineMinutes);

    private readonly object _rustPlayerTrackLock = new();
    private readonly Dictionary<string, RustTeamMemberTrack> _rustTeamTracks = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTime> _enemyLastSeenUtc = new(StringComparer.Ordinal);
    private string? _resolvedBmServerId;
    private string? _resolvedBmQueryKey;
    private DateTime _resolvedBmAtUtc = DateTime.MinValue;
    private DateTime _cachedBmPlayersAtUtc = DateTime.MinValue;
    private string? _cachedBmPlayersServerId;
    private string? _cachedBmServerName;
    private int _cachedBmOnlineCount;
    private bool _cachedBmOk;
    private string? _cachedBmMessage;
    private List<BmPlayerEntry> _cachedBmPlayers = new();

    private void UpdateRustTeamTrack(string steamId, string name, float x, float y, bool isOnline, bool isAlive, out bool isAfk, out int afkMinutes)
    {
        DateTime now = DateTime.UtcNow;
        lock (_rustPlayerTrackLock)
        {
            if (_rustTeamTracks.TryGetValue(steamId, out var prev))
            {
                float dx = x - prev.X;
                float dy = y - prev.Y;
                bool moved = !prev.IsOnline || (dx * dx + dy * dy) > 2.25f;
                DateTime lastMoved = isOnline ? (moved ? now : prev.LastMovedUtc) : now;
                DateTime lastSeen = isOnline ? now : prev.LastSeenUtc;
                _rustTeamTracks[steamId] = new RustTeamMemberTrack(steamId, name, x, y, isOnline, isAlive, lastMoved, lastSeen);
                afkMinutes = isOnline ? Math.Max(0, (int)Math.Floor((now - lastMoved).TotalMinutes)) : 0;
                isAfk = isOnline && afkMinutes >= 5;
            }
            else
            {
                _rustTeamTracks[steamId] = new RustTeamMemberTrack(steamId, name, x, y, isOnline, isAlive, now, isOnline ? now : DateTime.MinValue);
                afkMinutes = 0;
                isAfk = false;
            }
        }
    }

    private async Task<string?> ResolveBattleMetricsServerIdAsync(RustHubSettings r)
    {
        string configured = (r.BattleMetricsServerId ?? string.Empty).Trim();
        if (!string.IsNullOrWhiteSpace(configured)) return configured;

        string serverName = (r.RustPlusServerName ?? string.Empty).Trim();
        string host = (r.RustPlusHost ?? string.Empty).Trim();
        string query = !string.IsNullOrWhiteSpace(serverName) ? serverName : host;
        if (string.IsNullOrWhiteSpace(query)) return null;

        if (_resolvedBmServerId is not null &&
            string.Equals(_resolvedBmQueryKey, query, StringComparison.OrdinalIgnoreCase) &&
            (DateTime.UtcNow - _resolvedBmAtUtc).TotalMinutes < 15)
        {
            return _resolvedBmServerId;
        }

        // Try full server name first, then shortened prefix (before '|' or first 32 chars) if needed
        string[] candidates = query.Contains('|')
            ? new[] { query, query.Split('|')[0].Trim() }
            : new[] { query };

        foreach (string q in candidates)
        {
            if (string.IsNullOrWhiteSpace(q)) continue;
            try
            {
                string url = $"https://api.battlemetrics.com/servers?filter[game]=rust&filter[search]={Uri.EscapeDataString(q)}&page[size]=5";
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.TryAddWithoutValidation("Accept", "application/json");
                req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
                using var resp = await _http.SendAsync(req);
                if (!resp.IsSuccessStatusCode) continue;

                using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                if (!doc.RootElement.TryGetProperty("data", out var arr) || arr.ValueKind != JsonValueKind.Array || arr.GetArrayLength() == 0)
                    continue;

                string? bestId = null;
                foreach (var item in arr.EnumerateArray())
                {
                    string id = item.TryGetProperty("id", out var idEl) ? (idEl.GetString() ?? string.Empty) : string.Empty;
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    bestId ??= id;

                    if (item.TryGetProperty("attributes", out var attr))
                    {
                        string ip = attr.TryGetProperty("ip", out var ipEl) ? (ipEl.GetString() ?? string.Empty) : string.Empty;
                        string nm = attr.TryGetProperty("name", out var nmEl) ? (nmEl.GetString() ?? string.Empty) : string.Empty;
                        if (!string.IsNullOrWhiteSpace(host) && string.Equals(ip, host, StringComparison.OrdinalIgnoreCase))
                        {
                            bestId = id;
                            break;
                        }
                        if (!string.IsNullOrWhiteSpace(serverName) && string.Equals(nm.Trim(), serverName, StringComparison.OrdinalIgnoreCase))
                        {
                            bestId = id;
                            break;
                        }
                    }
                }

                if (!string.IsNullOrWhiteSpace(bestId))
                {
                    _resolvedBmServerId = bestId;
                    _resolvedBmQueryKey = query;
                    _resolvedBmAtUtc = DateTime.UtcNow;
                    return bestId;
                }
            }
            catch { }
        }
        return null;
    }

    public async Task<object> GetRustServerPlayersAsync(bool forceRefresh = false)
    {
        var r = _configStore.GetSnapshot().GameHub.Rust;
        string? bmServerId = await ResolveBattleMetricsServerIdAsync(r);

        bool needFetch = forceRefresh ||
                         _cachedBmPlayersServerId != bmServerId ||
                         (DateTime.UtcNow - _cachedBmPlayersAtUtc).TotalSeconds >= 25;

        if (needFetch)
        {
            if (string.IsNullOrWhiteSpace(bmServerId))
            {
                _cachedBmOk = false;
                _cachedBmMessage = "Rust+ をペアリングするか、BattleMetrics サーバー ID を設定するとサーバー内プレイヤー一覧を取得できます。";
                _cachedBmPlayers = new List<BmPlayerEntry>();
                _cachedBmOnlineCount = 0;
                _cachedBmServerName = r.RustPlusServerName;
                _cachedBmPlayersServerId = null;
                _cachedBmPlayersAtUtc = DateTime.UtcNow;
            }
            else
            {
                try
                {
                    string url = $"https://api.battlemetrics.com/servers/{Uri.EscapeDataString(bmServerId)}?include=player,session";
                    using var req = new HttpRequestMessage(HttpMethod.Get, url);
                    req.Headers.TryAddWithoutValidation("Accept", "application/json");
                    req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
                    using var resp = await _http.SendAsync(req);

                    if (!resp.IsSuccessStatusCode)
                    {
                        _cachedBmOk = false;
                        _cachedBmMessage = (int)resp.StatusCode == 403
                            ? "BattleMetrics がアクセス制限（HTTP 403）を返しました。手動入力またはチームメンバーから選択できます。"
                            : (int)resp.StatusCode == 429
                                ? "BattleMetrics のレート制限（HTTP 429）中です。少し待ってから再更新してください。"
                                : $"BattleMetrics プレイヤー取得エラー (HTTP {(int)resp.StatusCode})";
                        _cachedBmPlayersServerId = bmServerId;
                        _cachedBmPlayersAtUtc = DateTime.UtcNow;
                    }
                    else
                    {
                        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                        var data = doc.RootElement.GetProperty("data");
                        var attr = data.GetProperty("attributes");
                        string sName = attr.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? r.RustPlusServerName) : r.RustPlusServerName;
                        int pCount = attr.TryGetProperty("players", out var pEl) && pEl.TryGetInt32(out int pc) ? pc : 0;

                        var sessionStartByPlayerId = new Dictionary<string, DateTime>(StringComparer.Ordinal);
                        var rawPlayers = new List<(string id, string name)>();

                        if (doc.RootElement.TryGetProperty("included", out var inc) && inc.ValueKind == JsonValueKind.Array)
                        {
                            foreach (var el in inc.EnumerateArray())
                            {
                                string type = el.TryGetProperty("type", out var tEl) ? (tEl.GetString() ?? string.Empty) : string.Empty;
                                if (type == "session")
                                {
                                    if (el.TryGetProperty("attributes", out var sAttr) &&
                                        sAttr.TryGetProperty("start", out var stEl) &&
                                        stEl.ValueKind == JsonValueKind.String &&
                                        DateTime.TryParse(stEl.GetString(), null, System.Globalization.DateTimeStyles.RoundtripKind, out var stUtc))
                                    {
                                        bool stopped = sAttr.TryGetProperty("stop", out var spEl) && spEl.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(spEl.GetString());
                                        if (!stopped &&
                                            el.TryGetProperty("relationships", out var rel) &&
                                            rel.TryGetProperty("player", out var pRel) &&
                                            pRel.TryGetProperty("data", out var pd) &&
                                            pd.TryGetProperty("id", out var pidEl))
                                        {
                                            string pid = pidEl.GetString() ?? string.Empty;
                                            if (!string.IsNullOrWhiteSpace(pid))
                                                sessionStartByPlayerId[pid] = stUtc.ToUniversalTime();
                                        }
                                    }
                                }
                                else if (type == "player")
                                {
                                    string pid = el.TryGetProperty("id", out var pidEl) ? (pidEl.GetString() ?? string.Empty) : string.Empty;
                                    string pname = el.TryGetProperty("attributes", out var pAttr) && pAttr.TryGetProperty("name", out var pnEl)
                                        ? (pnEl.GetString() ?? string.Empty).Trim()
                                        : string.Empty;
                                    if (!string.IsNullOrWhiteSpace(pid) && !string.IsNullOrWhiteSpace(pname))
                                        rawPlayers.Add((pid, pname));
                                }
                            }
                        }

                        DateTime nowUtc = DateTime.UtcNow;
                        var parsed = rawPlayers
                            .GroupBy(x => x.id, StringComparer.Ordinal)
                            .Select(g =>
                            {
                                var first = g.First();
                                DateTime? st = sessionStartByPlayerId.TryGetValue(first.id, out var sUtc) ? sUtc : null;
                                int? mins = st.HasValue ? Math.Max(0, (int)Math.Floor((nowUtc - st.Value).TotalMinutes)) : null;
                                return new BmPlayerEntry(first.id, first.name, st, mins);
                            })
                            .OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase)
                            .ToList();

                        _cachedBmOk = true;
                        _cachedBmMessage = parsed.Count == 0 && pCount > 0
                            ? "このサーバーは BattleMetrics 上でプレイヤー一覧を非公開にしています（Rust+ チームメンバーや手動入力は利用できます）"
                            : null;
                        _cachedBmServerName = sName;
                        _cachedBmOnlineCount = pCount;
                        _cachedBmPlayers = parsed;
                        _cachedBmPlayersServerId = bmServerId;
                        _cachedBmPlayersAtUtc = nowUtc;
                    }
                }
                catch (Exception ex)
                {
                    _cachedBmOk = false;
                    _cachedBmMessage = $"サーバープレイヤー取得エラー: {ex.Message}";
                    _cachedBmPlayersServerId = bmServerId;
                    _cachedBmPlayersAtUtc = DateTime.UtcNow;
                }
            }
        }

        // Snapshot Rust+ team tracks (coordinate-based real AFK detection)
        List<RustTeamMemberTrack> teamSnap;
        lock (_rustPlayerTrackLock)
        {
            teamSnap = _rustTeamTracks.Values.ToList();
        }

        DateTime now = DateTime.UtcNow;
        var bmList = _cachedBmPlayers;
        var combinedPlayers = new List<object>();
        var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var tm in teamSnap)
        {
            int afkMin = tm.IsOnline ? Math.Max(0, (int)Math.Floor((now - tm.LastMovedUtc).TotalMinutes)) : 0;
            bool isAfk = tm.IsOnline && afkMin >= 5;
            seenNames.Add(tm.Name);
            combinedPlayers.Add(new
            {
                id = $"team:{tm.SteamId}",
                battleMetricsPlayerId = string.Empty,
                steamId = tm.SteamId,
                name = tm.Name,
                source = "team",
                online = tm.IsOnline,
                isAfk,
                afkMinutes = afkMin,
                onlineMinutes = (int?)null,
                sessionStartUtc = (string?)null
            });
        }

        foreach (var bp in bmList)
        {
            if (seenNames.Contains(bp.Name)) continue;
            combinedPlayers.Add(new
            {
                id = bp.Id,
                battleMetricsPlayerId = bp.Id,
                steamId = string.Empty,
                name = bp.Name,
                source = "battlemetrics",
                online = true,
                isAfk = false,
                afkMinutes = 0,
                onlineMinutes = bp.OnlineMinutes,
                sessionStartUtc = bp.SessionStartUtc?.ToString("O")
            });
        }

        // Compute status for every registered enemy note
        var enemyStatuses = new Dictionary<string, object>(StringComparer.Ordinal);
        bool hasReliableServerList = _cachedBmOk && bmList.Count > 0;

        foreach (var en in r.Enemies)
        {
            // 1. Check Rust+ team member match (supports real coordinate-based AFK)
            RustTeamMemberTrack? tm = teamSnap.FirstOrDefault(t =>
                (!string.IsNullOrWhiteSpace(en.SteamId) && string.Equals(t.SteamId, en.SteamId, StringComparison.Ordinal)) ||
                string.Equals(t.Name, en.PlayerName, StringComparison.OrdinalIgnoreCase));

            if (tm is not null)
            {
                int afkMin = tm.IsOnline ? Math.Max(0, (int)Math.Floor((now - tm.LastMovedUtc).TotalMinutes)) : 0;
                bool isAfk = tm.IsOnline && afkMin >= 5;
                if (tm.IsOnline)
                {
                    lock (_rustPlayerTrackLock) { _enemyLastSeenUtc[en.Id] = now; }
                }
                enemyStatuses[en.Id] = new
                {
                    status = tm.IsOnline ? (isAfk ? "afk" : "online") : "offline",
                    isAfk,
                    afkMinutes = afkMin,
                    afkSource = isAfk ? "position" : "none",
                    onlineMinutes = (int?)null,
                    lastSeenUtc = tm.LastSeenUtc > DateTime.MinValue ? tm.LastSeenUtc.ToString("O") : null,
                    source = "team"
                };
                continue;
            }

            // 2. Check BattleMetrics online list match
            BmPlayerEntry? bm = bmList.FirstOrDefault(p =>
                (!string.IsNullOrWhiteSpace(en.BattleMetricsPlayerId) && string.Equals(p.Id, en.BattleMetricsPlayerId, StringComparison.Ordinal)) ||
                string.Equals(p.Name, en.PlayerName, StringComparison.OrdinalIgnoreCase));

            if (bm is not null)
            {
                lock (_rustPlayerTrackLock) { _enemyLastSeenUtc[en.Id] = now; }
                // Note: Rust does not expose enemy coordinates externally, so AFK cannot be directly measured for non-team enemies;
                // long continuous online sessions (>= 180m) are flagged as longSession for quick situational awareness.
                bool longSession = (bm.OnlineMinutes ?? 0) >= 180;
                enemyStatuses[en.Id] = new
                {
                    status = "online",
                    isAfk = false,
                    afkMinutes = 0,
                    afkSource = "none",
                    onlineMinutes = bm.OnlineMinutes,
                    longSession,
                    sessionStartUtc = bm.SessionStartUtc?.ToString("O"),
                    lastSeenUtc = now.ToString("O"),
                    source = "battlemetrics"
                };
                continue;
            }

            // 3. Not found in online list -> offline (if BattleMetrics list is populated) or unknown
            DateTime? lastSeen = null;
            lock (_rustPlayerTrackLock)
            {
                if (_enemyLastSeenUtc.TryGetValue(en.Id, out var ls)) lastSeen = ls;
            }
            enemyStatuses[en.Id] = new
            {
                status = hasReliableServerList ? "offline" : "unknown",
                isAfk = false,
                afkMinutes = 0,
                afkSource = "none",
                onlineMinutes = (int?)null,
                longSession = false,
                lastSeenUtc = lastSeen?.ToString("O"),
                source = hasReliableServerList ? "battlemetrics" : "none"
            };
        }

        return new
        {
            ok = _cachedBmOk || teamSnap.Count > 0,
            serverName = _cachedBmServerName ?? r.RustPlusServerName,
            battleMetricsServerId = bmServerId ?? string.Empty,
            battleMetricsOk = _cachedBmOk,
            battleMetricsMessage = _cachedBmMessage,
            onlineCount = _cachedBmOnlineCount,
            listedCount = bmList.Count,
            teamCount = teamSnap.Count,
            updatedAtUtc = now.ToString("O"),
            players = combinedPlayers,
            enemyStatuses
        };
    }

    // ==================== RUST+: Official rustplus.proto WebSocket Client ====================
    private string? _cachedRustMapKey;
    private object? _cachedRustMapPayload;

    // Background auto-pairing listener (zero-CLI UX for users)
    private readonly object _pairLock = new();
    private Process? _pairProc;
    private CancellationTokenSource? _pairCts;
    private string _pairState = "idle"; // idle | starting | waiting_pair | paired | need_nodejs | error
    private string _pairMessage = string.Empty;
    private string _pairLastLog = string.Empty;

    public object GetRustPlusPairingStatus()
    {
        lock (_pairLock)
        {
            return new { state = _pairState, message = _pairMessage, lastLog = _pairLastLog };
        }
    }

    public void StopRustPlusAutoPairing()
    {
        lock (_pairLock)
        {
            try { _pairCts?.Cancel(); } catch { }
            try { _pairCts?.Dispose(); } catch { }
            _pairCts = null;
            try
            {
                if (_pairProc is not null && !_pairProc.HasExited)
                    _pairProc.Kill(entireProcessTree: true);
            }
            catch { }
            _pairProc = null;
            if (_pairState is "starting" or "waiting_pair")
            {
                _pairState = "idle";
                _pairMessage = "自動ペアリングをキャンセルしました";
            }
        }
        CleanupLingeringRustPlusHelpers();
    }

    private static void CleanupLingeringRustPlusHelpers()
    {
        try
        {
            // Kill any detached node.exe running @liamcottle/rustplus.js (prevents EADDRINUSE on port 3000)
            using var p = Process.Start(new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -Command \"Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*rustplus.js*') -or ($_.Name -eq 'chrome.exe' -and $_.CommandLine -like '*temporary-chrome-profile-dir-rustplus*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\"",
                UseShellExecute = false,
                CreateNoWindow = true
            });
            p?.WaitForExit(2500);
        }
        catch { }
    }

    public object ResetRustPlusAuth()
    {
        StopRustPlusAutoPairing();
        ResetRustWebSocket();
        _rustRelayCooldownUntilUtc = DateTime.MinValue;
        _cachedRustLivePayload = null;
        _cachedRustMapPayload = null;
        try
        {
            string credFile = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SideCockpit",
                "rustplus",
                "rustplus.config.json");
            if (File.Exists(credFile)) File.Delete(credFile);
        }
        catch { }

        lock (_pairLock)
        {
            _pairState = "idle";
            _pairMessage = "Steam 認証情報をリセットしました。もう一度「かんたん自動ペアリングを開始」を押すと Steam ログインからやり直せます。";
            _pairLastLog = string.Empty;
        }
        return GetRustPlusPairingStatus();
    }

    public object StartRustPlusAutoPairing()
    {
        StopRustPlusAutoPairing();

        // Check if npx / node is available on PATH
        string? npxPath = FindExecutableOnPath("npx.cmd") ?? FindExecutableOnPath("npx");
        if (npxPath is null)
        {
            lock (_pairLock)
            {
                _pairState = "need_nodejs";
                _pairMessage = "自動ペアリングには Node.js が必要です。下のボタンからインストールするか、手動入力をご利用ください。";
                _pairLastLog = string.Empty;
            }
            return GetRustPlusPairingStatus();
        }

        CancellationToken pairCt;
        lock (_pairLock)
        {
            _pairCts = new CancellationTokenSource();
            pairCt = _pairCts.Token;
            _pairState = "starting";
            _pairMessage = "ペアリング待機を起動中...";
            _pairLastLog = string.Empty;
        }

        _ = Task.Run(async () =>
        {
            try
            {
                string workDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SideCockpit",
                    "rustplus");
                Directory.CreateDirectory(workDir);
                string credFile = Path.Combine(workDir, "rustplus.config.json");

                // Ensure existing rustplus.config.json has no UTF-8 BOM (Node JSON.parse fails on BOM)
                // and actually contains fcm_credentials before skipping Step 1.
                bool hasValidFcmCreds = false;
                if (File.Exists(credFile))
                {
                    try
                    {
                        string rawCred = File.ReadAllText(credFile, Encoding.UTF8).TrimStart('\uFEFF');
                        File.WriteAllText(credFile, rawCred, Utf8NoBom);
                        using var doc = JsonDocument.Parse(rawCred);
                        hasValidFcmCreds = doc.RootElement.TryGetProperty("fcm_credentials", out var fc) &&
                                           fc.ValueKind == JsonValueKind.Object;
                    }
                    catch
                    {
                        hasValidFcmCreds = false;
                    }
                }

                // Step 1: Native WebView2 Steam Login + FCM/Expo/Rust+ registration (no Chrome / no port 3000!)
                if (!hasValidFcmCreds)
                {
                    lock (_pairLock)
                    {
                        _pairState = "waiting_pair";
                        _pairMessage = "Step 1/2: SideCockpit 専用の Steam ログイン画面を開きました。Steam にサインインしてください（初回のみ）";
                        _pairLastLog = string.Empty;
                    }

                    string? authToken = await TrayHost.ShowRustPlusSteamLoginAsync(pairCt);
                    if (pairCt.IsCancellationRequested) return;
                    if (string.IsNullOrWhiteSpace(authToken))
                    {
                        lock (_pairLock)
                        {
                            _pairState = "error";
                            _pairMessage = "Steam ログインがキャンセルされました。もう一度お試しください。";
                        }
                        return;
                    }

                    lock (_pairLock)
                    {
                        _pairMessage = "Step 1/2: Steam 認証成功！Rust+ 通知サーバー（FCM）へ登録中...";
                    }

                    string regScriptPath = Path.Combine(workDir, "register-fcm.js");
                    File.WriteAllText(regScriptPath,
                        "const path = require('path');\n" +
                        "const fs = require('fs');\n" +
                        "const binEntry = (process.env.PATH || '').split(path.delimiter).find(p => p.includes('_npx') && p.endsWith('.bin'));\n" +
                        "const nmDir = binEntry ? path.dirname(binEntry) : null;\n" +
                        "const req = (m) => require(nmDir ? require.resolve(m, { paths: [nmDir] }) : m);\n" +
                        "const axios = req('axios');\n" +
                        "const { v4: uuidv4 } = req('uuid');\n" +
                        "const AndroidFCM = req('@liamcottle/push-receiver/src/android/fcm');\n" +
                        "(async () => {\n" +
                        "  const authToken = process.env.RUSTPLUS_AUTH_TOKEN;\n" +
                        "  const deviceId = 'sidecockpit-' + uuidv4();\n" +
                        "  const fcmCredentials = await AndroidFCM.register('AIzaSyB5y2y-Tzqb4-I4Qnlsh_9naYv_TD8pCvY','rust-companion-app','976529667804','1:976529667804:android:d6f1ddeb4403b338fea619','com.facepunch.rust.companion','E28D05345FB78A7A1A63D70F4A302DBF426CA5AD');\n" +
                        "  const expoRes = await axios.post('https://exp.host/--/api/v2/push/getExpoPushToken', { type:'fcm', deviceId:uuidv4(), development:false, appId:'com.facepunch.rust.companion', deviceToken:fcmCredentials.fcm.token, projectId:'49451aca-a822-41e6-ad59-955718d0ff9c' });\n" +
                        "  const expoPushToken = expoRes.data.data.expoPushToken;\n" +
                        "  const payload = { AuthToken:authToken, DeviceId:deviceId, PushKind:3, PushToken:expoPushToken, PushDenied:false };\n" +
                        "  let regRes;\n" +
                        "  try {\n" +
                        "    regRes = await axios.post('https://api.facepunch.com/companion/api/push/register', payload);\n" +
                        "  } catch (err) {\n" +
                        "    const st = err && err.response ? err.response.status : 0;\n" +
                        "    if (st === 429) throw new Error('HTTP_429_RATE_LIMITED');\n" +
                        "    regRes = await axios.post('https://companion-rust.facepunch.com:443/api/push/register', payload);\n" +
                        "  }\n" +
                        "  const finalToken = (regRes && regRes.data && (regRes.data.token || regRes.data.Token)) || authToken;\n" +
                        "  fs.writeFileSync(path.join(process.cwd(), 'rustplus.config.json'), JSON.stringify({ device_id: deviceId, fcm_credentials: fcmCredentials, expo_push_token: expoPushToken, rustplus_auth_token: finalToken, registered_at_utc: new Date().toISOString() }, null, 2), 'utf8');\n" +
                        "  console.log('FCM_REGISTER_OK');\n" +
                        "})().catch(e => { console.error(e.message || e); process.exit(1); });\n",
                        Utf8NoBom);

                    var regPsi = new ProcessStartInfo
                    {
                        FileName = npxPath,
                        Arguments = "-y --package=@liamcottle/rustplus.js node register-fcm.js",
                        WorkingDirectory = workDir,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8
                    };
                    regPsi.Environment["RUSTPLUS_AUTH_TOKEN"] = authToken;

                    var regProc = Process.Start(regPsi);
                    if (regProc is null)
                    {
                        lock (_pairLock) { _pairState = "error"; _pairMessage = "FCM 登録の起動に失敗しました"; }
                        return;
                    }

                    lock (_pairLock) { _pairProc = regProc; }
                    regProc.OutputDataReceived += (_, e) =>
                    {
                        if (string.IsNullOrEmpty(e.Data)) return;
                        lock (_pairLock) { _pairLastLog = e.Data.Length > 180 ? e.Data[..180] : e.Data; }
                    };
                    regProc.ErrorDataReceived += (_, e) =>
                    {
                        if (string.IsNullOrEmpty(e.Data)) return;
                        lock (_pairLock) { _pairLastLog = e.Data.Length > 180 ? e.Data[..180] : e.Data; }
                    };
                    regProc.BeginOutputReadLine();
                    regProc.BeginErrorReadLine();
                    await regProc.WaitForExitAsync(pairCt);

                    if (pairCt.IsCancellationRequested) return;
                    if (!File.Exists(credFile))
                    {
                        lock (_pairLock)
                        {
                            _pairState = "error";
                            _pairMessage = _pairLastLog.Contains("HTTP_429_RATE_LIMITED", StringComparison.Ordinal)
                                ? "Facepunch 側の通知登録レート制限（429）中です。連打せず時間を空けてから再度お試しください。"
                                : "Rust+ 通知サーバーへの登録に失敗しました。もう一度お試しください。";
                        }
                        return;
                    }

                    // Clear any previous Relay cooldown since we now have a brand new token!
                    _rustRelayCooldownUntilUtc = DateTime.MinValue;
                    ResetRustWebSocket();
                }

                // Step 2: Run fcm-listen with full untruncated util.inspect options
                string inspectPreload = Path.Combine(workDir, "inspect-full.js");
                File.WriteAllText(inspectPreload,
                    "const util = require('util');\n" +
                    "util.inspect.defaultOptions.depth = null;\n" +
                    "util.inspect.defaultOptions.maxStringLength = null;\n" +
                    "util.inspect.defaultOptions.breakLength = Infinity;\n" +
                    "util.inspect.defaultOptions.colors = false;\n",
                    Encoding.UTF8);
                string fcmLogFile = Path.Combine(workDir, "last-fcm.log");
                try { File.WriteAllText(fcmLogFile, $"[{DateTime.Now:HH:mm:ss}] Starting fcm-listen\n", Encoding.UTF8); } catch { }

                var psi = new ProcessStartInfo
                {
                    FileName = npxPath,
                    Arguments = "-y @liamcottle/rustplus.js fcm-listen",
                    WorkingDirectory = workDir,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                psi.Environment["NODE_OPTIONS"] = "--require ./inspect-full.js";

                var proc = Process.Start(psi);
                if (proc is null)
                {
                    lock (_pairLock) { _pairState = "error"; _pairMessage = "ペアリング待機の起動に失敗しました"; }
                    return;
                }

                lock (_pairLock)
                {
                    _pairProc = proc;
                    _pairState = "waiting_pair";
                    _pairMessage = "Step 2/2: 待機中！Rust ゲーム内で「ESC → Rust+ → サーバーとペアリング」を押してください。";
                }

                var sb = new StringBuilder();
                proc.OutputDataReceived += (_, e) =>
                {
                    if (string.IsNullOrEmpty(e.Data)) return;
                    string line = e.Data;
                    sb.AppendLine(line);
                    try { File.AppendAllText(fcmLogFile, line + "\n", Encoding.UTF8); } catch { }
                    lock (_pairLock) { _pairLastLog = line.Length > 180 ? line[..180] : line; }

                    // Extract pairing fields from JSON, escaped JSON string inside FCM body, or Node util.inspect output
                    string acc = NormalizePairingLog(sb.ToString());
                    var serverIdM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?id[""']?\s*:\s*[""']([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})[""']");
                    var ipM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?ip[""']?\s*:\s*[""']([^""'\s,}]+)[""']");
                    var portM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?port[""']?\s*:\s*[""']?(\d+)[""']?");
                    var pidM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?playerId[""']?\s*:\s*[""']?(\d{15,20})[""']?");
                    var tokM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?playerToken[""']?\s*:\s*[""']?(-?\d+)[""']?");
                    var nameM = System.Text.RegularExpressions.Regex.Match(acc, @"[""']?name[""']?\s*:\s*[""']([^""']+)[""']");

                    if (pidM.Success && tokM.Success && (serverIdM.Success || ipM.Success))
                    {
                        string pid = pidM.Groups[1].Value.Trim();
                        string tok = tokM.Groups[1].Value.Trim();
                        string serverId = serverIdM.Success ? serverIdM.Groups[1].Value.Trim() : string.Empty;
                        string serverName = nameM.Success ? nameM.Groups[1].Value.Trim() : "Rust サーバー";
                        string ip = ipM.Success ? ipM.Groups[1].Value.Trim() : string.Empty;
                        int port = portM.Success && int.TryParse(portM.Groups[1].Value, out int pv) ? pv : 28082;

                        _configStore.Update(c =>
                        {
                            c.GameHub.Rust.RustPlusServerId = serverId;
                            c.GameHub.Rust.RustPlusServerName = serverName;
                            if (!string.IsNullOrEmpty(ip)) c.GameHub.Rust.RustPlusHost = ip;
                            c.GameHub.Rust.RustPlusPort = port;
                            c.GameHub.Rust.RustPlusSteamId = pid;
                            c.GameHub.Rust.RustPlusToken = tok;
                        });
                        _cachedRustMapKey = null;
                        _cachedRustMapPayload = null;
                        _cachedRustLivePayload = null;
                        _cachedRustLiveFailedPayload = null;
                        _rustRelay403Count = 0;
                        _rustRelayCooldownUntilUtc = DateTime.MinValue;
                        _directHostFailedKey = null;
                        ResetRustWebSocket();

                        lock (_pairLock)
                        {
                            _pairState = "paired";
                            _pairMessage = !string.IsNullOrEmpty(ip)
                                ? $"ペアリング完了！（{serverName} / 直接接続優先 {ip}:{port}）ライブマップを自動読み込みします。"
                                : $"ペアリング完了！（{serverName}）Rust+ Relay 経由でライブマップを自動読み込みします。";
                        }

                        try { if (!proc.HasExited) proc.Kill(entireProcessTree: true); } catch { }
                    }
                };
                proc.ErrorDataReceived += (_, e) =>
                {
                    if (string.IsNullOrEmpty(e.Data)) return;
                    try { File.AppendAllText(fcmLogFile, "[ERR] " + e.Data + "\n", Encoding.UTF8); } catch { }
                    lock (_pairLock) { _pairLastLog = e.Data.Length > 180 ? e.Data[..180] : e.Data; }
                };

                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                proc.WaitForExit();

                lock (_pairLock)
                {
                    if (_pairState is "starting" or "waiting_pair")
                    {
                        _pairState = "error";
                        _pairMessage = "ペアリング待機が終了しました。もう一度お試しください。";
                    }
                }
            }
            catch (Exception ex)
            {
                lock (_pairLock)
                {
                    _pairState = "error";
                    _pairMessage = $"自動ペアリングエラー: {ex.Message}";
                }
            }
        });

        return GetRustPlusPairingStatus();
    }

    internal static string NormalizePairingLog(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return string.Empty;
        // 1. Strip ANSI escape sequences
        string s = System.Text.RegularExpressions.Regex.Replace(raw, @"\x1B\[[0-9;]*m", string.Empty);
        // 2. Collapse Node.js util.inspect multi-line string concatenations ('...' +\n  '...')
        s = System.Text.RegularExpressions.Regex.Replace(s, @"'\s*\+\s*\r?\n\s*'", string.Empty);
        s = System.Text.RegularExpressions.Regex.Replace(s, @"""\s*\+\s*\r?\n\s*""", string.Empty);
        // 3. Unescape nested JSON quotes inside FCM body strings
        s = s.Replace("\\\\\"", "\"").Replace("\\\"", "\"").Replace("\\'", "'");
        return s;
    }

    private static string? FindExecutableOnPath(string exeName)
    {
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (string dir in pathEnv.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                string full = Path.Combine(dir.Trim(), exeName);
                if (File.Exists(full)) return full;
            }
            catch { }
        }
        return null;
    }

    private static string? ReadRustPlusAuthToken()
    {
        try
        {
            string credFile = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SideCockpit",
                "rustplus",
                "rustplus.config.json");
            if (!File.Exists(credFile)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(credFile, Encoding.UTF8));
            if (doc.RootElement.TryGetProperty("rustplus_auth_token", out var tokEl))
            {
                string? raw = tokEl.GetString()?.Trim();
                if (string.IsNullOrEmpty(raw)) return null;
                if (raw.Contains('%'))
                {
                    try { raw = Uri.UnescapeDataString(raw); } catch { }
                }
                return raw;
            }
        }
        catch { }
        return null;
    }

    private static string Base64UrlEncode(string text)
        => Convert.ToBase64String(Encoding.UTF8.GetBytes(text))
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');

    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
    private readonly SemaphoreSlim _rustWsLock = new(1, 1);
    private readonly object _liveSingleFlightGate = new();
    private Task<object>? _inFlightRustLiveTask;
    private ClientWebSocket? _rustWs;
    private string? _rustWsKey;
    private uint _rustWsSeq;
    private int _rustRelay403Count;
    private DateTime _rustRelayCooldownUntilUtc = DateTime.MinValue;
    private string? _directHostFailedKey;
    private DateTime _directHostFailedAtUtc = DateTime.MinValue;
    private DateTime _cachedRustLiveAtUtc = DateTime.MinValue;
    private object? _cachedRustLivePayload;
    private DateTime _cachedRustLiveFailedAtUtc = DateTime.MinValue;
    private object? _cachedRustLiveFailedPayload;

    public async Task<object> RefreshRustPlusTokenAsync()
    {
        try
        {
            string? authToken = await TrayHost.ShowRustPlusSteamLoginAsync();
            if (string.IsNullOrWhiteSpace(authToken))
                return new { ok = false, message = "Steam 再認証がキャンセルされました" };

            string workDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SideCockpit",
                "rustplus");
            Directory.CreateDirectory(workDir);
            string credFile = Path.Combine(workDir, "rustplus.config.json");

            var dict = new Dictionary<string, object?>();
            if (File.Exists(credFile))
            {
                try
                {
                    var existing = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(File.ReadAllText(credFile, Encoding.UTF8));
                    if (existing is not null)
                        foreach (var kv in existing) dict[kv.Key] = kv.Value;
                }
                catch { }
            }
            dict["rustplus_auth_token"] = authToken;
            // Write UTF-8 WITHOUT BOM so Node.js (@liamcottle/rustplus.js) JSON.parse() never fails on BOM
            File.WriteAllText(credFile, JsonSerializer.Serialize(dict, new JsonSerializerOptions { WriteIndented = true }), Utf8NoBom);

            ResetRustWebSocket();
            _rustRelay403Count = 0;
            _rustRelayCooldownUntilUtc = DateTime.MinValue;
            _cachedRustLivePayload = null;
            _cachedRustLiveFailedPayload = null;
            return new { ok = true, message = "Steam 認証トークンを更新しました！ライブマップへ再接続します。" };
        }
        catch (Exception ex)
        {
            return new { ok = false, message = $"再認証エラー: {ex.Message}" };
        }
    }

    private void ResetRustWebSocket()
    {
        try { _rustWs?.Dispose(); } catch { }
        _rustWs = null;
        _rustWsKey = null;
    }

    private async Task<(bool ok, Dictionary<uint, byte[]> responses, string? error, string? errorKind)> SendRustPlusBatchAsync(
        IReadOnlyList<(uint? entityId, Action<MemoryStream> writeBodyField)> requests,
        int timeoutSeconds = 12)
    {
        var responses = new Dictionary<uint, byte[]>();
        var r = _configStore.GetSnapshot().GameHub.Rust;
        bool hasRelayId = !string.IsNullOrWhiteSpace(r.RustPlusServerId);
        bool hasDirectHost = !string.IsNullOrWhiteSpace(r.RustPlusHost);

        if ((!hasRelayId && !hasDirectHost) || string.IsNullOrWhiteSpace(r.RustPlusSteamId) || string.IsNullOrWhiteSpace(r.RustPlusToken))
            return (false, responses, "Rust+ のペアリング設定を完了してください", "unpaired");

        if (!ulong.TryParse(r.RustPlusSteamId.Trim(), out ulong steamId) || !int.TryParse(r.RustPlusToken.Trim(), out int token))
            return (false, responses, "SteamID64 または PlayerToken の形式が正しくありません", "unpaired");

        string directKey = hasDirectHost ? $"direct:{r.RustPlusHost.Trim()}:{r.RustPlusPort}:{steamId}" : string.Empty;
        string relayKey = hasRelayId ? $"relay:{r.RustPlusServerId.Trim()}:{steamId}" : string.Empty;

        // Prefer direct server WebSocket (ws://IP:Port) whenever available to avoid Facepunch Relay 429/403 limits completely!
        bool directRecentlyFailed = hasDirectHost &&
                                    string.Equals(_directHostFailedKey, directKey, StringComparison.Ordinal) &&
                                    (DateTime.UtcNow - _directHostFailedAtUtc).TotalMinutes < 10;
        bool tryDirectFirst = hasDirectHost && (!hasRelayId || !directRecentlyFailed);

        if (!tryDirectFirst && DateTime.UtcNow < _rustRelayCooldownUntilUtc)
        {
            int rem = Math.Max(1, (int)Math.Ceiling((_rustRelayCooldownUntilUtc - DateTime.UtcNow).TotalSeconds));
            return (false, responses, $"Rust+ Relay の一時制限を待機中です（あと約 {rem} 秒で自動再接続します）", "server_unreachable");
        }

        string activeConnKey = tryDirectFirst ? directKey : relayKey;

        await _rustWsLock.WaitAsync();
        string phase = "connect";
        bool usingRelay = !tryDirectFirst;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(timeoutSeconds));

            // Reuse existing open WebSocket connection to avoid handshake rate limits
            if (_rustWs is null || _rustWs.State != WebSocketState.Open || (_rustWsKey != directKey && _rustWsKey != relayKey))
            {
                ResetRustWebSocket();

                ClientWebSocket? connectedWs = null;
                string? connectedKey = null;

                if (tryDirectFirst)
                {
                    var directWs = new ClientWebSocket();
                    directWs.Options.KeepAliveInterval = TimeSpan.FromSeconds(25);
                    try
                    {
                        using var directCts = CancellationTokenSource.CreateLinkedTokenSource(cts.Token);
                        directCts.CancelAfter(TimeSpan.FromSeconds(hasRelayId ? 4 : timeoutSeconds));
                        await directWs.ConnectAsync(new Uri($"ws://{r.RustPlusHost.Trim()}:{r.RustPlusPort}"), directCts.Token);
                        connectedWs = directWs;
                        connectedKey = directKey;
                        usingRelay = false;
                        _directHostFailedKey = null;
                    }
                    catch when (hasRelayId && !cts.IsCancellationRequested)
                    {
                        try { directWs.Dispose(); } catch { }
                        _directHostFailedKey = directKey;
                        _directHostFailedAtUtc = DateTime.UtcNow;
                        usingRelay = true;
                    }
                }

                if (connectedWs is null)
                {
                    if (DateTime.UtcNow < _rustRelayCooldownUntilUtc)
                    {
                        int rem = Math.Max(1, (int)Math.Ceiling((_rustRelayCooldownUntilUtc - DateTime.UtcNow).TotalSeconds));
                        return (false, responses, $"Rust+ Relay の一時制限を待機中です（あと約 {rem} 秒で自動再接続します）", "server_unreachable");
                    }

                    string? authToken = ReadRustPlusAuthToken();
                    if (string.IsNullOrWhiteSpace(authToken))
                        return (false, responses, "Rust+ の Steam 認証トークンが見つかりません。「Steam 再認証」ボタンを押してください。", "auth");

                    var relayWs = new ClientWebSocket();
                    relayWs.Options.KeepAliveInterval = TimeSpan.FromSeconds(25);
                    relayWs.Options.SetRequestHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
                    long tsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    var targetUri = new Uri($"wss://companion-rust.facepunch.com/socket/{r.RustPlusServerId.Trim()}?v={tsMs}");
                    relayWs.Options.AddSubProtocol("rustplus.auth.v1");
                    relayWs.Options.AddSubProtocol(Base64UrlEncode(authToken));
                    relayWs.Options.SetRequestHeader("Origin", "https://app.playrust.com");

                    await relayWs.ConnectAsync(targetUri, cts.Token);
                    connectedWs = relayWs;
                    connectedKey = relayKey;
                    usingRelay = true;
                }

                _rustWs = connectedWs;
                _rustWsKey = connectedKey ?? activeConnKey;
            }
            else
            {
                usingRelay = _rustWsKey == relayKey;
            }

            phase = "send";
            // Send all requests over this persistent WebSocket with small spacing so Rust server doesn't drop bursts
            var seqToIndex = new Dictionary<uint, uint>();
            for (int idx = 0; idx < requests.Count; idx++)
            {
                if (idx > 0) await Task.Delay(120, cts.Token);
                uint seq = ++_rustWsSeq;
                seqToIndex[seq] = (uint)(idx + 1);
                using var req = new MemoryStream();
                WriteProtoVarint(req, 1, seq);
                WriteProtoVarint(req, 2, steamId);
                WriteProtoVarint(req, 3, unchecked((ulong)(long)token));
                if (requests[idx].entityId.HasValue) WriteProtoVarint(req, 4, requests[idx].entityId!.Value);
                requests[idx].writeBodyField(req);
                await _rustWs.SendAsync(req.ToArray(), WebSocketMessageType.Binary, true, cts.Token);
            }

            phase = "receive";
            var buf = new byte[32768];
            while (responses.Count < requests.Count)
            {
                using var ms = new MemoryStream();
                WebSocketReceiveResult res;
                do
                {
                    res = await _rustWs.ReceiveAsync(buf, cts.Token);
                    if (res.MessageType == WebSocketMessageType.Close)
                    {
                        ResetRustWebSocket();
                        break;
                    }
                    ms.Write(buf, 0, res.Count);
                }
                while (!res.EndOfMessage);

                if (res.MessageType == WebSocketMessageType.Close) break;
                // Facepunch Rust+ Relay may send text frames; only binary frames carry protobuf AppMessages
                if (res.MessageType != WebSocketMessageType.Binary) continue;

                byte[] msgBytes = ms.ToArray();
                if (msgBytes.Length == 0) continue;

                // AppMessage field 1 = AppResponse (ignore field 2 AppBroadcast frames)
                byte[]? respBytes = ReadProtoBytesField(msgBytes, 1);
                if (respBytes is null) continue;

                uint seq = (uint)ReadProtoVarintField(respBytes, 1);
                if (seqToIndex.TryGetValue(seq, out uint slot))
                    responses[slot] = respBytes;
            }

            if (responses.Count == 0)
            {
                ResetRustWebSocket();
                return (false, responses, "サーバー側の Rust+ から応答がありません（サーバーが再起動中・オフライン・Rust+ メンテナンス中の可能性があります）", "server_unreachable");
            }

            _rustRelay403Count = 0;
            return (true, responses, null, null);
        }
        catch (OperationCanceledException)
        {
            ResetRustWebSocket();
            if (responses.Count > 0) return (true, responses, null, null);
            return (false, responses, phase == "connect"
                ? "Rust+ Relay への接続がタイムアウトしました（ネットワークまたは Relay 側の一時障害）"
                : "サーバー側の Rust+ から応答がありません（認証は正常・サーバーのオフラインまたは Rust+ メンテナンス中の可能性があります）", "server_unreachable");
        }
        catch (Exception ex)
        {
            ResetRustWebSocket();
            bool is429 = ex.Message.Contains("429", StringComparison.Ordinal);
            bool is403 = ex.Message.Contains("403", StringComparison.Ordinal);
            if (is429)
            {
                _rustRelay403Count++;
                int waitSec = _rustRelay403Count == 1 ? 60 : _rustRelay403Count == 2 ? 180 : 300;
                _rustRelayCooldownUntilUtc = DateTime.UtcNow.AddSeconds(waitSec);
                return (false, responses, $"Rust+ Relay のレート制限（429）を検知しました。安全のためあと {waitSec} 秒待機してから自動再接続します。", "server_unreachable");
            }
            if (is403)
            {
                _rustRelay403Count++;
                int waitSec = _rustRelay403Count == 1 ? 8 : _rustRelay403Count == 2 ? 20 : _rustRelay403Count == 3 ? 60 : 180;
                _rustRelayCooldownUntilUtc = DateTime.UtcNow.AddSeconds(waitSec);
                if (_rustRelay403Count >= 3)
                    return (false, responses, "Steam 認証トークンが期限切れまたは無効化されました（403）。「Steam 再認証」を行ってください。", "auth");
                return (false, responses, $"Rust+ Relay の一時制限を待機中です（あと {waitSec} 秒で自動再接続）", "server_unreachable");
            }
            if (responses.Count > 0) return (true, responses, null, null);
            return (false, responses, $"サーバー側 Rust+ 通信エラー: {ex.Message}", "server_unreachable");
        }
        finally
        {
            _rustWsLock.Release();
        }
    }

    private async Task<(bool ok, byte[]? appResponseBytes, string? error, string? errorKind)> SendRustPlusRequestAsync(
        Action<MemoryStream> writeBodyField,
        uint? entityId = null,
        int timeoutSeconds = 10)
    {
        var (ok, map, err, errKind) = await SendRustPlusBatchAsync(new[] { (entityId, writeBodyField) }, timeoutSeconds);
        if (!ok || !map.TryGetValue(1, out byte[]? respBytes))
            return (false, null, err ?? "Rust+ レスポンスを取得できませんでした", errKind ?? "server_unreachable");

        // AppResponse field 5 = AppError { field 1: string error }
        byte[]? errBytes = ReadProtoBytesField(respBytes, 5);
        if (errBytes is not null)
        {
            string errText = ReadProtoStringField(errBytes, 1) ?? "Rust+ エラー";
            string kind = (errText.Contains("not_found", StringComparison.OrdinalIgnoreCase) ||
                           errText.Contains("banned", StringComparison.OrdinalIgnoreCase) ||
                           errText.Contains("access", StringComparison.OrdinalIgnoreCase) ||
                           errText.Contains("token", StringComparison.OrdinalIgnoreCase))
                ? "auth"
                : "server_unreachable";
            return (false, null, $"Rust+ エラー: {errText}", kind);
        }

        return (true, respBytes, null, null);
    }

    public async Task<(bool ok, string message)> SendRustPlusSwitchAsync(uint entityId, bool value)
    {
        using var inner = new MemoryStream();
        WriteProtoVarint(inner, 1, value ? 1UL : 0UL);
        byte[] innerBytes = inner.ToArray();

        // Official rustplus.proto: AppRequest field 15 = setEntityValue
        var (ok, _, err, _) = await SendRustPlusRequestAsync(req => WriteProtoBytes(req, 15, innerBytes), entityId: entityId);
        if (!ok) return (false, err ?? "Rust+ スイッチ操作に失敗しました");
        return (true, value ? $"Entity #{entityId} を ON にしました" : $"Entity #{entityId} を OFF にしました");
    }

    private static string RustMapDiskCachePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SideCockpit",
        "rustplus",
        "rust-map-cache.json");

    public async Task<object> GetRustPlusMapAsync(bool forceRefresh = false)
    {
        var r = _configStore.GetSnapshot().GameHub.Rust;
        string cacheKey = $"{r.RustPlusServerId}|{r.RustPlusHost}:{r.RustPlusPort}|{r.RustPlusSteamId}";
        if (!forceRefresh && _cachedRustMapKey == cacheKey && _cachedRustMapPayload is not null)
            return _cachedRustMapPayload;

        // Instant startup: load persisted map image & monuments from disk cache if matching the same server
        if (!forceRefresh && !string.IsNullOrWhiteSpace(r.RustPlusSteamId) && File.Exists(RustMapDiskCachePath))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(RustMapDiskCachePath, Encoding.UTF8));
                if (doc.RootElement.TryGetProperty("cacheKey", out var ckEl) &&
                    string.Equals(ckEl.GetString(), cacheKey, StringComparison.Ordinal) &&
                    doc.RootElement.TryGetProperty("payload", out var payEl))
                {
                    var restored = JsonSerializer.Deserialize<JsonElement>(payEl.GetRawText());
                    _cachedRustMapKey = cacheKey;
                    _cachedRustMapPayload = restored;
                    return restored;
                }
            }
            catch { }
        }

        // AppRequest field 10 = getMap (AppEmpty)
        var (ok, respBytes, err, errKind) = await SendRustPlusRequestAsync(req => WriteProtoBytes(req, 10, Array.Empty<byte>()), timeoutSeconds: 15);
        if (!ok || respBytes is null) return new { ok = false, message = err, errorKind = errKind ?? "server_unreachable" };

        // AppResponse field 8 = AppMap
        byte[]? mapBytes = ReadProtoBytesField(respBytes, 8);
        if (mapBytes is null) return new { ok = false, message = "マップデータを取得できませんでした" };

        uint width = (uint)ReadProtoVarintField(mapBytes, 1);
        uint height = (uint)ReadProtoVarintField(mapBytes, 2);
        byte[]? jpgBytes = ReadProtoBytesField(mapBytes, 3);
        int oceanMargin = (int)ReadProtoVarintField(mapBytes, 4);

        var monuments = new List<object>();
        foreach (byte[] monBytes in ReadProtoRepeatedBytesField(mapBytes, 5))
        {
            string token = ReadProtoStringField(monBytes, 1) ?? "";
            float mx = ReadProtoFloatField(monBytes, 2);
            float my = ReadProtoFloatField(monBytes, 3);
            if (!string.IsNullOrWhiteSpace(token))
                monuments.Add(new { name = token.Replace("_display_name", "").Replace("_", " "), x = mx, y = my });
        }

        string? imageDataUrl = jpgBytes is { Length: > 0 }
            ? "data:image/jpeg;base64," + Convert.ToBase64String(jpgBytes)
            : null;

        var payload = new { ok = true, width, height, oceanMargin, imageDataUrl, monuments };
        _cachedRustMapKey = cacheKey;
        _cachedRustMapPayload = payload;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(RustMapDiskCachePath)!);
            File.WriteAllText(
                RustMapDiskCachePath,
                JsonSerializer.Serialize(new { cacheKey, payload }),
                Encoding.UTF8);
        }
        catch { }
        return payload;
    }

    public Task<object> GetRustPlusLiveStateAsync()
    {
        if (_cachedRustLivePayload is not null && (DateTime.UtcNow - _cachedRustLiveAtUtc).TotalSeconds < 12)
            return Task.FromResult(_cachedRustLivePayload);

        if (_cachedRustLiveFailedPayload is not null && (DateTime.UtcNow - _cachedRustLiveFailedAtUtc).TotalSeconds < 12)
            return Task.FromResult(_cachedRustLiveFailedPayload);

        // Single-flight deduplication: concurrent widgets share ONE live fetch instead of piling up
        lock (_liveSingleFlightGate)
        {
            if (_inFlightRustLiveTask is not null && !_inFlightRustLiveTask.IsCompleted)
                return _inFlightRustLiveTask;

            _inFlightRustLiveTask = FetchRustPlusLiveStateCoreAsync();
            return _inFlightRustLiveTask;
        }
    }

    private async Task<object> FetchRustPlusLiveStateCoreAsync()
    {
        try
        {
            // Fetch Info (8), Time (9), TeamInfo (11), MapMarkers (18) in ONE WebSocket connection!
            var (ok, resMap, err, errKind) = await SendRustPlusBatchAsync(
                new (uint? entityId, Action<MemoryStream> writeBodyField)[]
                {
                    (null, req => WriteProtoBytes(req, 8, Array.Empty<byte>())),
                    (null, req => WriteProtoBytes(req, 9, Array.Empty<byte>())),
                    (null, req => WriteProtoBytes(req, 11, Array.Empty<byte>())),
                    (null, req => WriteProtoBytes(req, 18, Array.Empty<byte>()))
                },
                timeoutSeconds: 12);

            if (!ok || !resMap.TryGetValue(1, out byte[]? infoResp))
            {
                var failPayload = new
                {
                    ok = false,
                    message = err ?? "Rust+ ライブ情報を取得できませんでした",
                    errorKind = errKind ?? "server_unreachable"
                };
                _cachedRustLiveFailedPayload = failPayload;
                _cachedRustLiveFailedAtUtc = DateTime.UtcNow;
                return failPayload;
            }

            byte[]? errBytes = ReadProtoBytesField(infoResp, 5);
            if (errBytes is not null)
            {
                string errText = ReadProtoStringField(errBytes, 1) ?? "unknown";
                string kind = (errText.Contains("not_found", StringComparison.OrdinalIgnoreCase) ||
                               errText.Contains("banned", StringComparison.OrdinalIgnoreCase) ||
                               errText.Contains("access", StringComparison.OrdinalIgnoreCase) ||
                               errText.Contains("token", StringComparison.OrdinalIgnoreCase))
                    ? "auth"
                    : "server_unreachable";
                var failPayload = new { ok = false, message = $"Rust+ エラー: {errText}", errorKind = kind };
                _cachedRustLiveFailedPayload = failPayload;
                _cachedRustLiveFailedAtUtc = DateTime.UtcNow;
                return failPayload;
            }

            // AppResponse field 6 = AppInfo (official rustplus.proto: name=1, url=3, map=4, mapSize=5, wipeTime=6, players=7, maxPlayers=8, queuedPlayers=9)
            byte[]? infoBytes = ReadProtoBytesField(infoResp, 6);
            string serverName = infoBytes is not null ? (ReadProtoStringField(infoBytes, 1) ?? "Rust Server") : "Rust Server";
            string mapName = infoBytes is not null ? (ReadProtoStringField(infoBytes, 4) ?? "") : "";
            uint mapSize = infoBytes is not null ? (uint)ReadProtoVarintField(infoBytes, 5) : 4000;
            uint wipeTime = infoBytes is not null ? (uint)ReadProtoVarintField(infoBytes, 6) : 0;
            uint players = infoBytes is not null ? (uint)ReadProtoVarintField(infoBytes, 7) : 0;
            uint maxPlayers = infoBytes is not null ? (uint)ReadProtoVarintField(infoBytes, 8) : 0;
            uint queued = infoBytes is not null ? (uint)ReadProtoVarintField(infoBytes, 9) : 0;

            // AppResponse field 7 = AppTime
            object? timeObj = null;
            if (resMap.TryGetValue(2, out byte[]? timeResp))
            {
                byte[]? tb = ReadProtoBytesField(timeResp, 7);
                if (tb is not null)
                {
                    float dayLen = ReadProtoFloatField(tb, 1);
                    float sunrise = ReadProtoFloatField(tb, 3);
                    float sunset = ReadProtoFloatField(tb, 4);
                    float curTime = ReadProtoFloatField(tb, 5);
                    timeObj = new { dayLengthMinutes = dayLen, sunrise, sunset, time = curTime };
                }
            }

            // AppResponse field 9 = AppTeamInfo (field 2 = members, field 3 = mapNotes, field 4 = leaderMapNotes)
            var teamMembers = new List<object>();
            var mapNotes = new List<object>();
            if (resMap.TryGetValue(3, out byte[]? teamResp))
            {
                byte[]? teamBytes = ReadProtoBytesField(teamResp, 9);
                if (teamBytes is not null)
                {
                    foreach (byte[] mb in ReadProtoRepeatedBytesField(teamBytes, 2))
                    {
                        string tmSteamId = ReadProtoVarintField(mb, 1).ToString();
                        string tmName = ReadProtoStringField(mb, 2) ?? "Teammate";
                        float tmX = ReadProtoFloatField(mb, 3);
                        float tmY = ReadProtoFloatField(mb, 4);
                        bool tmOnline = ReadProtoVarintField(mb, 5) != 0;
                        bool tmAlive = ReadProtoVarintField(mb, 7) != 0;
                        UpdateRustTeamTrack(tmSteamId, tmName, tmX, tmY, tmOnline, tmAlive, out bool tmAfk, out int tmAfkMin);
                        teamMembers.Add(new
                        {
                            steamId = tmSteamId,
                            name = tmName,
                            x = tmX,
                            y = tmY,
                            isOnline = tmOnline,
                            isAlive = tmAlive,
                            isAfk = tmAfk,
                            afkMinutes = tmAfkMin
                        });
                    }

                    void AddNotes(int fieldNum, bool isLeader)
                    {
                        foreach (byte[] nb in ReadProtoRepeatedBytesField(teamBytes, fieldNum))
                        {
                            int nType = (int)ReadProtoVarintField(nb, 2); // 0 = death, 1 = pin
                            float nx = ReadProtoFloatField(nb, 3);
                            float ny = ReadProtoFloatField(nb, 4);
                            int icon = (int)ReadProtoVarintField(nb, 5);
                            int colourIndex = (int)ReadProtoVarintField(nb, 6);
                            string label = ReadProtoStringField(nb, 7) ?? "";
                            mapNotes.Add(new { type = nType, x = nx, y = ny, icon, colourIndex, label, isLeader });
                        }
                    }
                    AddNotes(3, false);
                    AddNotes(4, true);
                }
            }

            // AppResponse field 13 = AppMapMarkers (field 1 = repeated markers; Marker: id=1, type=2, x=3, y=4, rotation=6, name=11)
            var markers = new List<object>();
            if (resMap.TryGetValue(4, out byte[]? markerResp))
            {
                var mkWraps = ReadProtoRepeatedBytesField(markerResp, 13);
                foreach (byte[] mkWrap in mkWraps)
                {
                    foreach (byte[] mk in ReadProtoRepeatedBytesField(mkWrap, 1))
                    {
                        uint id = (uint)ReadProtoVarintField(mk, 1);
                        int mtype = (int)ReadProtoVarintField(mk, 2);
                        float x = ReadProtoFloatField(mk, 3);
                        float y = ReadProtoFloatField(mk, 4);
                        float rotation = ReadProtoFloatField(mk, 6);
                        string name = ReadProtoStringField(mk, 11) ?? "";
                        string kind = mtype switch
                        {
                            1 => "player",
                            2 => "explosion",
                            3 => "vending",
                            4 => "ch47",
                            5 => "cargo",
                            6 => "crate",
                            8 => "heli",
                            9 => "vendor",
                            10 => "vendor",
                            _ => "other"
                        };
                        markers.Add(new { id, type = mtype, kind, x, y, rotation, name });
                    }
                }
            }

            var livePayload = new
            {
                ok = true,
                info = new { serverName, mapName, mapSize, wipeTime, players, maxPlayers, queued },
                time = timeObj,
                teamMembers,
                mapNotes,
                markers
            };
            _cachedRustLivePayload = livePayload;
            _cachedRustLiveAtUtc = DateTime.UtcNow;
            _cachedRustLiveFailedPayload = null;
            return livePayload;
        }
        finally
        {
            lock (_liveSingleFlightGate)
            {
                _inFlightRustLiveTask = null;
            }
        }
    }

    private static IEnumerable<(int field, int wireType, ulong varint, byte[]? bytes, uint fixed32)> ParseProtoFields(byte[] data)
    {
        int i = 0;
        while (i < data.Length)
        {
            ulong tag = ReadRawVarint(data, ref i);
            int field = (int)(tag >> 3);
            int wire = (int)(tag & 0x7);
            if (wire == 0)
            {
                ulong v = ReadRawVarint(data, ref i);
                yield return (field, wire, v, null, 0);
            }
            else if (wire == 1)
            {
                if (i + 8 > data.Length) yield break;
                ulong v = BinaryPrimitives.ReadUInt64LittleEndian(data.AsSpan(i, 8));
                i += 8;
                yield return (field, wire, v, null, 0);
            }
            else if (wire == 2)
            {
                int len = (int)ReadRawVarint(data, ref i);
                if (len < 0 || i + len > data.Length) yield break;
                byte[] slice = data.AsSpan(i, len).ToArray();
                i += len;
                yield return (field, wire, 0, slice, 0);
            }
            else if (wire == 5)
            {
                if (i + 4 > data.Length) yield break;
                uint f32 = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(i, 4));
                i += 4;
                yield return (field, wire, 0, null, f32);
            }
            else
            {
                yield break;
            }
        }
    }

    private static ulong ReadRawVarint(byte[] data, ref int idx)
    {
        ulong result = 0;
        int shift = 0;
        while (idx < data.Length && shift < 64)
        {
            byte b = data[idx++];
            result |= (ulong)(b & 0x7F) << shift;
            if ((b & 0x80) == 0) break;
            shift += 7;
        }
        return result;
    }

    private static byte[]? ReadProtoBytesField(byte[] data, int fieldNum)
    {
        foreach (var f in ParseProtoFields(data))
            if (f.field == fieldNum && f.wireType == 2) return f.bytes;
        return null;
    }

    private static List<byte[]> ReadProtoRepeatedBytesField(byte[] data, int fieldNum)
    {
        var list = new List<byte[]>();
        foreach (var f in ParseProtoFields(data))
            if (f.field == fieldNum && f.wireType == 2 && f.bytes is not null) list.Add(f.bytes);
        return list;
    }

    private static string? ReadProtoStringField(byte[] data, int fieldNum)
    {
        byte[]? b = ReadProtoBytesField(data, fieldNum);
        return b is not null ? Encoding.UTF8.GetString(b) : null;
    }

    private static ulong ReadProtoVarintField(byte[] data, int fieldNum)
    {
        foreach (var f in ParseProtoFields(data))
            if (f.field == fieldNum && f.wireType == 0) return f.varint;
        return 0;
    }

    private static float ReadProtoFloatField(byte[] data, int fieldNum)
    {
        foreach (var f in ParseProtoFields(data))
            if (f.field == fieldNum && f.wireType == 5) return BitConverter.UInt32BitsToSingle(f.fixed32);
        return 0f;
    }

    // ==================== VALORANT: Local Riot Client (Zero API Key) + HenrikDev Fallback ====================
    private static readonly string[] ValorantRankNames =
    {
        "Unranked", "Unranked", "Unranked",
        "Iron 1", "Iron 2", "Iron 3",
        "Bronze 1", "Bronze 2", "Bronze 3",
        "Silver 1", "Silver 2", "Silver 3",
        "Gold 1", "Gold 2", "Gold 3",
        "Platinum 1", "Platinum 2", "Platinum 3",
        "Diamond 1", "Diamond 2", "Diamond 3",
        "Ascendant 1", "Ascendant 2", "Ascendant 3",
        "Immortal 1", "Immortal 2", "Immortal 3",
        "Radiant"
    };

    private static string ResolveValorantMapName(string? mapId)
    {
        if (string.IsNullOrWhiteSpace(mapId)) return "Map";
        string lower = mapId.ToLowerInvariant();
        if (lower.Contains("ascent")) return "Ascent";
        if (lower.Contains("duality") || lower.Contains("bind")) return "Bind";
        if (lower.Contains("triad") || lower.Contains("haven")) return "Haven";
        if (lower.Contains("bonsai") || lower.Contains("split")) return "Split";
        if (lower.Contains("port") || lower.Contains("icebox")) return "Icebox";
        if (lower.Contains("foxtrot") || lower.Contains("breeze")) return "Breeze";
        if (lower.Contains("canyon") || lower.Contains("fracture")) return "Fracture";
        if (lower.Contains("pitt") || lower.Contains("pearl")) return "Pearl";
        if (lower.Contains("jam") || lower.Contains("lotus")) return "Lotus";
        if (lower.Contains("juliett") || lower.Contains("sunset")) return "Sunset";
        if (lower.Contains("infinity") || lower.Contains("abyss")) return "Abyss";
        if (lower.Contains("corrode") || lower.Contains("rook")) return "Corrode";
        string tail = mapId.Split('/', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "Map";
        return tail;
    }

    private static string ValorantCachePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SideCockpit",
        "valorant-cache.json");

    private static string GetValorantRankIconUrl(int tierId)
    {
        int clamped = Math.Clamp(tierId, 0, 27);
        return $"https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/{clamped}/largeicon.png";
    }

    private static void SaveValorantCache(object payload)
    {
        try
        {
            string path = ValorantCachePath;
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(payload), Encoding.UTF8);
        }
        catch { }
    }

    private static object? LoadValorantCache()
    {
        try
        {
            string path = ValorantCachePath;
            if (!File.Exists(path)) return null;
            var dict = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(File.ReadAllText(path, Encoding.UTF8));
            if (dict is null || !dict.TryGetValue("ok", out var okEl) || okEl.ValueKind != JsonValueKind.True)
                return null;
            var result = new Dictionary<string, object?>();
            foreach (var kv in dict) result[kv.Key] = kv.Value;
            result["cached"] = true;
            return result;
        }
        catch
        {
            return null;
        }
    }

    private async Task<object?> TryGetValorantFromLocalRiotClientAsync()
    {
        try
        {
            string lockfilePath = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Riot Games",
                "Riot Client",
                "Config",
                "lockfile");
            if (!File.Exists(lockfilePath)) return null;

            string lockText;
            using (var fs = new FileStream(lockfilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var sr = new StreamReader(fs, Encoding.UTF8))
                lockText = await sr.ReadToEndAsync();

            string[] parts = lockText.Trim().Split(':');
            if (parts.Length < 5) return null;
            string port = parts[2];
            string password = parts[3];
            string protocol = parts[4];
            string basicAuth = Convert.ToBase64String(Encoding.UTF8.GetBytes($"riot:{password}"));

            // Riot Client uses a local self-signed TLS cert on 127.0.0.1
            using var handler = new HttpClientHandler
            {
                ServerCertificateCustomValidationCallback = (_, _, _, _) => true
            };
            using var localHttp = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(5) };
            localHttp.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Basic", basicAuth);

            // 1. Get local entitlements + access token + puuid
            using var entResp = await localHttp.GetAsync($"{protocol}://127.0.0.1:{port}/entitlements/v1/token");
            if (!entResp.IsSuccessStatusCode) return null;
            using var entDoc = JsonDocument.Parse(await entResp.Content.ReadAsStringAsync());
            string? accessToken = entDoc.RootElement.TryGetProperty("accessToken", out var atEl) ? atEl.GetString() : null;
            string? entitlement = entDoc.RootElement.TryGetProperty("token", out var tkEl) ? tkEl.GetString() : null;
            string? puuid = entDoc.RootElement.TryGetProperty("subject", out var sbEl) ? sbEl.GetString() : null;
            if (string.IsNullOrWhiteSpace(accessToken) || string.IsNullOrWhiteSpace(entitlement) || string.IsNullOrWhiteSpace(puuid))
                return null;

            // 2. Get logged-in Riot Name, Tag, and Region
            string riotName = string.Empty;
            string riotTag = string.Empty;
            string shard = "ap";
            try
            {
                using var sessResp = await localHttp.GetAsync($"{protocol}://127.0.0.1:{port}/chat/v1/session");
                if (sessResp.IsSuccessStatusCode)
                {
                    using var sessDoc = JsonDocument.Parse(await sessResp.Content.ReadAsStringAsync());
                    if (sessDoc.RootElement.TryGetProperty("game_name", out var gn)) riotName = gn.GetString() ?? "";
                    if (sessDoc.RootElement.TryGetProperty("game_tag", out var gt)) riotTag = gt.GetString() ?? "";
                    if (sessDoc.RootElement.TryGetProperty("region", out var rg))
                    {
                        string rStr = (rg.GetString() ?? "ap").ToLowerInvariant();
                        shard = rStr is "jp" or "ap" or "oce" or "sea" or "asia" ? "ap"
                            : rStr is "kr" ? "kr"
                            : rStr is "eu" or "tr" or "ru" ? "eu"
                            : "na";
                    }
                }
            }
            catch { }

            // Also check ShooterGame.log for exact shard & client version if available
            string? clientVersion = null;
            try
            {
                string logPath = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "VALORANT", "Saved", "Logs", "ShooterGame.log");
                if (File.Exists(logPath))
                {
                    using var fs = new FileStream(logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                    using var sr = new StreamReader(fs, Encoding.UTF8);
                    char[] head = new char[65536];
                    int read = await sr.ReadAsync(head, 0, head.Length);
                    string logHead = new string(head, 0, read);
                    var shM = System.Text.RegularExpressions.Regex.Match(logHead, @"https://pd\.([a-z]+)\.a\.pvp\.net");
                    if (shM.Success) shard = shM.Groups[1].Value;
                    var verM = System.Text.RegularExpressions.Regex.Match(logHead, @"CI server version:\s*([^\r\n]+)");
                    if (verM.Success) clientVersion = verM.Groups[1].Value.Trim();
                }
            }
            catch { }

            if (string.IsNullOrWhiteSpace(clientVersion))
            {
                try
                {
                    using var verDoc = JsonDocument.Parse(await _http.GetStringAsync("https://valorant-api.com/v1/version"));
                    if (verDoc.RootElement.TryGetProperty("data", out var vd) && vd.TryGetProperty("riotClientVersion", out var rcv))
                        clientVersion = rcv.GetString();
                }
                catch { }
            }
            clientVersion ??= "release-09.10-shipping-20-2960000";

            // Persist detected Riot Name/Tag/Region so UI shows who is connected
            if (!string.IsNullOrWhiteSpace(riotName) && !string.IsNullOrWhiteSpace(riotTag))
            {
                _configStore.Update(c =>
                {
                    c.GameHub.Valorant.RiotName = riotName;
                    c.GameHub.Valorant.RiotTag = riotTag;
                    c.GameHub.Valorant.Region = shard;
                });
            }

            // 3. Query Riot PD API directly for live Competitive MMR & recent matches
            using var pdReq = new HttpRequestMessage(
                HttpMethod.Get,
                $"https://pd.{shard}.a.pvp.net/mmr/v1/players/{puuid}/competitiveupdates?startIndex=0&endIndex=10&queue=competitive");
            pdReq.Headers.TryAddWithoutValidation("Authorization", $"Bearer {accessToken}");
            pdReq.Headers.TryAddWithoutValidation("X-Riot-Entitlements-JWT", entitlement);
            pdReq.Headers.TryAddWithoutValidation("X-Riot-ClientPlatform", "ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9");
            pdReq.Headers.TryAddWithoutValidation("X-Riot-ClientVersion", clientVersion);

            using var pdResp = await _http.SendAsync(pdReq);
            if (!pdResp.IsSuccessStatusCode) return null;

            using var pdDoc = JsonDocument.Parse(await pdResp.Content.ReadAsStringAsync());
            string tier = "Unranked";
            int currentTierId = 0;
            int rr = 0, lastDelta = 0, todayWins = 0, todayLosses = 0, todayRrDelta = 0;
            var recent = new List<object>();

            if (pdDoc.RootElement.TryGetProperty("Matches", out var matches) && matches.ValueKind == JsonValueKind.Array)
            {
                var todayLocal = DateTime.Now.Date;
                bool first = true;
                foreach (var m in matches.EnumerateArray())
                {
                    int tierIdx = m.TryGetProperty("TierAfterUpdate", out var tEl) && tEl.TryGetInt32(out int tv) ? tv : 0;
                    int rrAfter = m.TryGetProperty("RankedRatingAfterUpdate", out var rEl) && rEl.TryGetInt32(out int rv) ? rv : 0;
                    int delta = m.TryGetProperty("RankedRatingEarned", out var dEl) && dEl.TryGetInt32(out int dv) ? dv : 0;
                    long startMs = m.TryGetProperty("MatchStartTime", out var msEl) && msEl.TryGetInt64(out long msv) ? msv : 0;
                    string mapId = m.TryGetProperty("MapID", out var mpEl) ? (mpEl.GetString() ?? "") : "";
                    string tName = tierIdx >= 0 && tierIdx < ValorantRankNames.Length ? ValorantRankNames[tierIdx] : "Unranked";

                    if (first)
                    {
                        currentTierId = tierIdx;
                        tier = tName;
                        rr = rrAfter;
                        lastDelta = delta;
                        first = false;
                    }

                    var localDate = startMs > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(startMs).ToLocalTime().Date : DateTime.MinValue;
                    if (localDate == todayLocal)
                    {
                        todayRrDelta += delta;
                        if (delta >= 0) todayWins++; else todayLosses++;
                    }
                    recent.Add(new { map = ResolveValorantMapName(mapId), delta, tier = tName });
                }
            }

            var liveResult = new
            {
                ok = true,
                cached = false,
                source = "local",
                updatedAtUtc = DateTime.UtcNow.ToString("O"),
                riotId = string.IsNullOrWhiteSpace(riotName) ? "" : $"{riotName}#{riotTag}",
                region = shard.ToUpperInvariant(),
                tierId = currentTierId,
                rankIconUrl = GetValorantRankIconUrl(currentTierId),
                tier,
                rr,
                lastDelta,
                elo = 0,
                todayWins,
                todayLosses,
                todayRrDelta,
                recent
            };
            SaveValorantCache(liveResult);
            return liveResult;
        }
        catch
        {
            return null;
        }
    }

    public async Task<object> GetValorantStatsAsync()
    {
        // 1. Try zero-config local Riot Client first (no API key required!)
        var localStats = await TryGetValorantFromLocalRiotClientAsync();
        if (localStats is not null) return localStats;

        // 2. Fallback to HenrikDev API when VALORANT / Riot Client is not running
        var v = _configStore.GetSnapshot().GameHub.Valorant;
        if (string.IsNullOrWhiteSpace(v.RiotName) || string.IsNullOrWhiteSpace(v.RiotTag) || string.IsNullOrWhiteSpace(v.ApiKey))
        {
            var cached = LoadValorantCache();
            if (cached is not null) return cached;
            return new { ok = false, message = "VALORANT（または Riot Client）を起動すると自動でランク・戦績を取得します（APIキー不要）。一度取得すれば未起動時も直近データを表示します。" };
        }

        try
        {
            string region = string.IsNullOrWhiteSpace(v.Region) ? "ap" : v.Region.Trim().ToLowerInvariant();
            string name = Uri.EscapeDataString(v.RiotName.Trim());
            string tag = Uri.EscapeDataString(v.RiotTag.Trim().TrimStart('#'));

            using var mmrReq = new HttpRequestMessage(HttpMethod.Get, $"https://api.henrikdev.xyz/valorant/v2/mmr/{region}/{name}/{tag}");
            if (!string.IsNullOrWhiteSpace(v.ApiKey))
                mmrReq.Headers.TryAddWithoutValidation("Authorization", v.ApiKey.Trim());

            using var mmrResp = await _http.SendAsync(mmrReq);
            if (!mmrResp.IsSuccessStatusCode)
            {
                var cached = LoadValorantCache();
                if (cached is not null) return cached;
                return new { ok = false, message = $"HenrikDev API エラー (HTTP {(int)mmrResp.StatusCode}) — API キーを確認してください" };
            }

            using var mmrDoc = JsonDocument.Parse(await mmrResp.Content.ReadAsStringAsync());
            var data = mmrDoc.RootElement.GetProperty("data");
            var cur = data.GetProperty("current_data");
            int tierId = cur.TryGetProperty("currenttier", out var tidEl) && tidEl.TryGetInt32(out int tidv) ? tidv : 0;
            string tier = cur.TryGetProperty("currenttierpatched", out var tp) ? (tp.GetString() ?? "Unranked") : "Unranked";
            int rr = cur.TryGetProperty("ranking_in_tier", out var rEl) && rEl.TryGetInt32(out int rv) ? rv : 0;
            int lastDelta = cur.TryGetProperty("mmr_change_to_last_game", out var dEl) && dEl.TryGetInt32(out int dv) ? dv : 0;
            int elo = cur.TryGetProperty("elo", out var eEl) && eEl.TryGetInt32(out int ev) ? ev : 0;

            // Recent MMR history for today's session W/L & RR delta
            int todayWins = 0, todayLosses = 0, todayRrDelta = 0;
            var recent = new List<object>();
            try
            {
                using var histReq = new HttpRequestMessage(HttpMethod.Get, $"https://api.henrikdev.xyz/valorant/v1/mmr-history/{region}/{name}/{tag}");
                if (!string.IsNullOrWhiteSpace(v.ApiKey))
                    histReq.Headers.TryAddWithoutValidation("Authorization", v.ApiKey.Trim());
                using var histResp = await _http.SendAsync(histReq);
                if (histResp.IsSuccessStatusCode)
                {
                    using var histDoc = JsonDocument.Parse(await histResp.Content.ReadAsStringAsync());
                    if (histDoc.RootElement.TryGetProperty("data", out var arr) && arr.ValueKind == JsonValueKind.Array)
                    {
                        var todayLocal = DateTime.Now.Date;
                        foreach (var item in arr.EnumerateArray().Take(10))
                        {
                            int chg = item.TryGetProperty("mmr_change_to_last_game", out var c) && c.TryGetInt32(out int cv) ? cv : 0;
                            string mapName = item.TryGetProperty("map", out var m) && m.ValueKind == JsonValueKind.Object && m.TryGetProperty("name", out var mn)
                                ? (mn.GetString() ?? "Map")
                                : "Map";
                            long ts = item.TryGetProperty("date_raw", out var dr) && dr.TryGetInt64(out long tsv) ? tsv : 0;
                            var localDate = ts > 0 ? DateTimeOffset.FromUnixTimeSeconds(ts).ToLocalTime().Date : DateTime.MinValue;
                            if (localDate == todayLocal)
                            {
                                todayRrDelta += chg;
                                if (chg >= 0) todayWins++; else todayLosses++;
                            }
                            recent.Add(new { map = mapName, delta = chg, tier = item.TryGetProperty("currenttierpatched", out var ct) ? ct.GetString() : tier });
                        }
                    }
                }
            }
            catch { }

            var henrikResult = new
            {
                ok = true,
                cached = false,
                source = "henrikdev",
                updatedAtUtc = DateTime.UtcNow.ToString("O"),
                player = $"{v.RiotName}#{v.RiotTag.TrimStart('#')}",
                tierId,
                rankIconUrl = GetValorantRankIconUrl(tierId),
                tier,
                rr,
                lastDelta,
                elo,
                todayWins,
                todayLosses,
                todayRrDelta,
                recent
            };
            SaveValorantCache(henrikResult);
            return henrikResult;
        }
        catch (Exception ex)
        {
            var cached = LoadValorantCache();
            if (cached is not null) return cached;
            return new { ok = false, message = $"VALORANT 取得エラー: {ex.Message}" };
        }
    }

    // ==================== APEX LEGENDS: Map Rotation & Stats (with Disk Cache) ====================
    private static string ApexStatsCachePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SideCockpit",
        "apex-stats-cache.json");

    private static string ApexMapCachePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SideCockpit",
        "apex-map-cache.json");

    private static void SaveJsonCache(string path, object payload)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(payload), Encoding.UTF8);
        }
        catch { }
    }

    private static object? LoadJsonCache(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            var dict = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(File.ReadAllText(path, Encoding.UTF8));
            if (dict is null || !dict.TryGetValue("ok", out var okEl) || okEl.ValueKind != JsonValueKind.True)
                return null;
            var result = new Dictionary<string, object?>();
            foreach (var kv in dict) result[kv.Key] = kv.Value;
            result["cached"] = true;
            return result;
        }
        catch
        {
            return null;
        }
    }

    private static string? TryDetectLocalSteamPersonaName()
    {
        try
        {
            var candidates = new List<string>();
            try
            {
                using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
                string? steamPath = key?.GetValue("SteamPath")?.ToString();
                if (!string.IsNullOrWhiteSpace(steamPath))
                    candidates.Add(Path.Combine(steamPath.Replace('/', '\\'), "config", "loginusers.vdf"));
            }
            catch { }
            candidates.Add(@"C:\Program Files (x86)\Steam\config\loginusers.vdf");
            candidates.Add(@"C:\Program Files\Steam\config\loginusers.vdf");

            string? vdfPath = candidates.FirstOrDefault(File.Exists);
            if (vdfPath is null) return null;

            string text = File.ReadAllText(vdfPath, Encoding.UTF8);
            string? fallbackName = null;
            string? currentName = null;
            bool isMostRecent = false;

            foreach (string rawLine in text.Split('\n'))
            {
                string line = rawLine.Trim();
                if (line == "}")
                {
                    if (isMostRecent && !string.IsNullOrWhiteSpace(currentName))
                        return currentName;
                    if (fallbackName is null && !string.IsNullOrWhiteSpace(currentName))
                        fallbackName = currentName;
                    currentName = null;
                    isMostRecent = false;
                    continue;
                }

                var mName = System.Text.RegularExpressions.Regex.Match(line, "^\"PersonaName\"\\s+\"([^\"]+)\"$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                if (mName.Success) currentName = mName.Groups[1].Value.Trim();

                var mRecent = System.Text.RegularExpressions.Regex.Match(line, "^\"MostRecent\"\\s+\"1\"$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                if (mRecent.Success) isMostRecent = true;
            }

            return fallbackName;
        }
        catch
        {
            return null;
        }
    }

    public async Task<object> GetApexMapRotationAsync()
    {
        var a = _configStore.GetSnapshot().GameHub.Apex;
        bool useCustomKey = !string.IsNullOrWhiteSpace(a.ApiKey);
        string url = useCustomKey
            ? $"https://api.mozambiquehe.re/maprotation?version=2&auth={Uri.EscapeDataString(a.ApiKey.Trim())}"
            : $"{DiscordSettings.DefaultTokenExchangeUrl.TrimEnd('/')}/apex/map";

        try
        {
            using var resp = await _http.GetAsync(url);
            if (!resp.IsSuccessStatusCode)
            {
                var cached = LoadJsonCache(ApexMapCachePath);
                if (cached is not null) return cached;
                if ((int)resp.StatusCode == 503 && !useCustomKey)
                    return new { ok = false, message = "クラウド中継の Apex API キーが未設定です（Cloudflare Worker に APEX_API_KEY を設定するか、独自の無料 API キーを入力してください）" };
                return new { ok = false, message = $"Apex API エラー (HTTP {(int)resp.StatusCode})" };
            }

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            static object ReadMode(JsonElement root, string prop)
            {
                if (!root.TryGetProperty(prop, out var el)) return new { current = "--", next = "--", remaining = "--" };
                string cur = el.TryGetProperty("current", out var c) && c.TryGetProperty("map", out var cm) ? (cm.GetString() ?? "--") : "--";
                string rem = el.TryGetProperty("current", out var c2) && c2.TryGetProperty("remainingTimer", out var rt) ? (rt.GetString() ?? "--") : "--";
                string nxt = el.TryGetProperty("next", out var n) && n.TryGetProperty("map", out var nm) ? (nm.GetString() ?? "--") : "--";
                return new { current = cur, next = nxt, remaining = rem };
            }

            var mapResult = new
            {
                ok = true,
                cached = false,
                updatedAtUtc = DateTime.UtcNow.ToString("O"),
                battleRoyale = ReadMode(doc.RootElement, "battle_royale"),
                ranked = ReadMode(doc.RootElement, "ranked"),
                ltm = ReadMode(doc.RootElement, "ltm")
            };
            SaveJsonCache(ApexMapCachePath, mapResult);
            return mapResult;
        }
        catch (Exception ex)
        {
            var cached = LoadJsonCache(ApexMapCachePath);
            if (cached is not null) return cached;
            return new { ok = false, message = $"Apex マップ取得エラー: {ex.Message}" };
        }
    }

    public async Task<object> GetApexPlayerAndSquadAsync()
    {
        var a = _configStore.GetSnapshot().GameHub.Apex;
        bool useCustomKey = !string.IsNullOrWhiteSpace(a.ApiKey);
        string savedUid = (a.PlayerUid ?? string.Empty).Trim();
        string rawInputName = (a.PlayerName ?? string.Empty).Trim();
        bool inputIsUid = System.Text.RegularExpressions.Regex.IsMatch(rawInputName, @"^\d{8,24}$");
        string effectiveUid = !string.IsNullOrWhiteSpace(savedUid) ? savedUid : (inputIsUid ? rawInputName : string.Empty);

        string? detectedSteamName = (string.IsNullOrWhiteSpace(effectiveUid) && string.IsNullOrWhiteSpace(rawInputName))
            ? TryDetectLocalSteamPersonaName()
            : null;
        string effectivePlayerName = !string.IsNullOrWhiteSpace(rawInputName) ? rawInputName : (detectedSteamName ?? string.Empty);

        if (string.IsNullOrWhiteSpace(effectiveUid) && string.IsNullOrWhiteSpace(effectivePlayerName))
        {
            var cached = LoadJsonCache(ApexStatsCachePath);
            if (cached is not null) return cached;
            return new { ok = false, message = "EA アカウント名または UID を入力してください（初回取得後は不変の UID を自動保存します）" };
        }

        async Task<(bool ok, int statusCode, string? resolvedUid, object data)> FetchOneAsync(string nameOrUid, string platform, bool isUidQuery)
        {
            try
            {
                string queryParam = isUidQuery
                    ? $"uid={Uri.EscapeDataString(nameOrUid.Trim())}"
                    : $"player={Uri.EscapeDataString(nameOrUid.Trim())}";
                string url = useCustomKey
                    ? $"https://api.mozambiquehe.re/bridge?auth={Uri.EscapeDataString(a.ApiKey.Trim())}&{queryParam}&platform={Uri.EscapeDataString(platform.Trim())}"
                    : $"{DiscordSettings.DefaultTokenExchangeUrl.TrimEnd('/')}/apex/stats?{queryParam}&platform={Uri.EscapeDataString(platform.Trim())}";
                using var resp = await _http.GetAsync(url);
                if (!resp.IsSuccessStatusCode) return (false, (int)resp.StatusCode, null, new { ok = false, name = nameOrUid, error = $"HTTP {(int)resp.StatusCode}" });
                using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                var g = doc.RootElement.GetProperty("global");
                var rank = g.GetProperty("rank");
                string resolvedName = g.TryGetProperty("name", out var gn) ? (gn.GetString() ?? nameOrUid) : nameOrUid;
                string? uidStr = null;
                if (g.TryGetProperty("uid", out var uidEl))
                {
                    uidStr = uidEl.ValueKind == JsonValueKind.Number
                        ? uidEl.GetRawText().Trim()
                        : uidEl.GetString()?.Trim();
                }
                string rankName = rank.TryGetProperty("rankName", out var rn) ? (rn.GetString() ?? "Unranked") : "Unranked";
                int rankDiv = rank.TryGetProperty("rankDiv", out var rd) && rd.TryGetInt32(out int dv) ? dv : 0;
                int rp = rank.TryGetProperty("rankScore", out var rs) && rs.TryGetInt32(out int rv) ? rv : 0;
                string rankImg = rank.TryGetProperty("rankImg", out var ri) ? (ri.GetString() ?? "") : "";
                int level = g.TryGetProperty("level", out var lv) && lv.TryGetInt32(out int lvv) ? lvv : 0;
                return (true, 200, uidStr, new { ok = true, name = resolvedName, uid = uidStr, platform, rank = rankDiv > 0 ? $"{rankName} {rankDiv}" : rankName, rankImg, rp, level });
            }
            catch (Exception ex)
            {
                return (false, 0, null, new { ok = false, name = nameOrUid, error = ex.Message });
            }
        }

        string plat = string.IsNullOrWhiteSpace(a.Platform) ? "PC" : a.Platform;
        bool queryByUid = !string.IsNullOrWhiteSpace(effectiveUid);
        var (selfOk, selfStatus, resolvedUid, self) = await FetchOneAsync(
            queryByUid ? effectiveUid : effectivePlayerName,
            plat,
            queryByUid);

        // Automatically persist permanent EA UID on first successful resolution so Steam/EA renames never break tracking
        if (selfOk && !string.IsNullOrWhiteSpace(resolvedUid) && !string.Equals(savedUid, resolvedUid, StringComparison.Ordinal))
        {
            _configStore.Update(c => { c.GameHub.Apex.PlayerUid = resolvedUid; });
            savedUid = resolvedUid;
        }

        if (!selfOk)
        {
            var cached = LoadJsonCache(ApexStatsCachePath);
            if (cached is not null) return cached;
            if (selfStatus == 503 && !useCustomKey)
                return new { ok = false, detectedPlayerName = detectedSteamName, message = "クラウド中継の Apex API キーが未設定です（Cloudflare Worker に APEX_API_KEY を設定するか、独自の無料 API キーを入力してください）" };
            if (selfStatus == 404)
                return new { ok = false, detectedPlayerName = detectedSteamName, message = $"プレイヤー「{(queryByUid ? effectiveUid : effectivePlayerName)}」が見つかりませんでした（EA アカウント名または UID を入力してください）" };
        }
        var friends = new List<object>();
        foreach (var f in a.Friends.Take(5))
        {
            if (!string.IsNullOrWhiteSpace(f.PlayerName))
            {
                bool fIsUid = System.Text.RegularExpressions.Regex.IsMatch(f.PlayerName.Trim(), @"^\d{8,24}$");
                var (_, _, _, fData) = await FetchOneAsync(f.PlayerName, string.IsNullOrWhiteSpace(f.Platform) ? "PC" : f.Platform, fIsUid);
                friends.Add(fData);
            }
        }

        var result = new { ok = selfOk, cached = false, playerUid = savedUid, detectedPlayerName = detectedSteamName, updatedAtUtc = DateTime.UtcNow.ToString("O"), self, friends };
        if (selfOk) SaveJsonCache(ApexStatsCachePath, result);
        return result;
    }

    // ==================== MINECRAFT: Server List Ping (Java TCP) ====================
    public static byte[] EncodeVarInt(int value)
    {
        var bytes = new List<byte>(5);
        uint v = unchecked((uint)value);
        do
        {
            byte temp = (byte)(v & 0x7F);
            v >>= 7;
            if (v != 0) temp |= 0x80;
            bytes.Add(temp);
        } while (v != 0);
        return bytes.ToArray();
    }

    private static async Task<int> ReadVarIntAsync(Stream stream, CancellationToken ct)
    {
        int numRead = 0;
        int result = 0;
        byte[] buf = new byte[1];
        while (true)
        {
            int n = await stream.ReadAsync(buf, 0, 1, ct);
            if (n == 0) throw new EndOfStreamException();
            int read = buf[0];
            result |= (read & 0x7F) << (7 * numRead);
            numRead++;
            if (numRead > 5) throw new InvalidDataException("VarInt too big");
            if ((read & 0x80) == 0) break;
        }
        return result;
    }

    public async Task<object> PingMinecraftServerAsync(string host, int port = 25565)
    {
        if (string.IsNullOrWhiteSpace(host))
            return new { ok = false, online = false, message = "ホスト名を入力してください" };

        var sw = Stopwatch.StartNew();
        try
        {
            using var tcp = new TcpClient();
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            await tcp.ConnectAsync(host.Trim(), port, cts.Token);
            await using var stream = tcp.GetStream();

            // Handshake packet (id=0x00, protocol=765, host, port, nextState=1)
            using var hs = new MemoryStream();
            hs.Write(EncodeVarInt(0x00));
            hs.Write(EncodeVarInt(765));
            byte[] hostBytes = Encoding.UTF8.GetBytes(host.Trim());
            hs.Write(EncodeVarInt(hostBytes.Length));
            hs.Write(hostBytes);
            hs.WriteByte((byte)((port >> 8) & 0xFF));
            hs.WriteByte((byte)(port & 0xFF));
            hs.Write(EncodeVarInt(1));

            byte[] hsPayload = hs.ToArray();
            await stream.WriteAsync(EncodeVarInt(hsPayload.Length), cts.Token);
            await stream.WriteAsync(hsPayload, cts.Token);

            // Status Request packet (length=1, id=0x00)
            await stream.WriteAsync(new byte[] { 0x01, 0x00 }, cts.Token);
            await stream.FlushAsync(cts.Token);

            _ = await ReadVarIntAsync(stream, cts.Token); // packet length
            _ = await ReadVarIntAsync(stream, cts.Token); // packet id
            int jsonLen = await ReadVarIntAsync(stream, cts.Token);
            byte[] jsonBuf = new byte[Math.Min(jsonLen, 128 * 1024)];
            int offset = 0;
            while (offset < jsonBuf.Length)
            {
                int read = await stream.ReadAsync(jsonBuf, offset, jsonBuf.Length - offset, cts.Token);
                if (read == 0) break;
                offset += read;
            }
            sw.Stop();

            string json = Encoding.UTF8.GetString(jsonBuf, 0, offset);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            int online = 0, max = 0;
            var samplePlayers = new List<string>();
            if (root.TryGetProperty("players", out var pl))
            {
                if (pl.TryGetProperty("online", out var on)) online = on.GetInt32();
                if (pl.TryGetProperty("max", out var mx)) max = mx.GetInt32();
                if (pl.TryGetProperty("sample", out var sp) && sp.ValueKind == JsonValueKind.Array)
                {
                    foreach (var p in sp.EnumerateArray().Take(12))
                        if (p.TryGetProperty("name", out var pn) && pn.ValueKind == JsonValueKind.String)
                            samplePlayers.Add(pn.GetString()!);
                }
            }
            string version = root.TryGetProperty("version", out var v) && v.TryGetProperty("name", out var vn) ? (vn.GetString() ?? "") : "";
            string motd = "";
            if (root.TryGetProperty("description", out var desc))
            {
                motd = desc.ValueKind == JsonValueKind.String
                    ? (desc.GetString() ?? "")
                    : (desc.TryGetProperty("text", out var dt) ? (dt.GetString() ?? "") : "");
            }

            return new { ok = true, online = true, players = online, maxPlayers = max, samplePlayers, version, motd, pingMs = (int)sw.ElapsedMilliseconds };
        }
        catch (Exception ex)
        {
            return new { ok = false, online = false, message = ex.Message };
        }
    }

    // ==================== MINECRAFT: RCON Client (TCP) ====================
    public async Task<(bool ok, string output)> ExecuteMinecraftRconAsync(string host, int rconPort, string password, string command)
    {
        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(command))
            return (false, "ホスト名とコマンドを指定してください");

        try
        {
            using var tcp = new TcpClient();
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            await tcp.ConnectAsync(host.Trim(), rconPort, cts.Token);
            await using var stream = tcp.GetStream();

            static byte[] BuildPacket(int id, int type, string payload)
            {
                byte[] body = Encoding.UTF8.GetBytes(payload);
                int len = 4 + 4 + body.Length + 2;
                byte[] pkt = new byte[4 + len];
                BinaryPrimitives.WriteInt32LittleEndian(pkt.AsSpan(0, 4), len);
                BinaryPrimitives.WriteInt32LittleEndian(pkt.AsSpan(4, 4), id);
                BinaryPrimitives.WriteInt32LittleEndian(pkt.AsSpan(8, 4), type);
                body.CopyTo(pkt, 12);
                return pkt;
            }

            static async Task<(int id, int type, string body)> ReadPacketAsync(Stream s, CancellationToken token)
            {
                byte[] lenBuf = new byte[4];
                await s.ReadExactlyAsync(lenBuf, token);
                int len = BinaryPrimitives.ReadInt32LittleEndian(lenBuf);
                byte[] buf = new byte[Math.Clamp(len, 10, 65536)];
                await s.ReadExactlyAsync(buf, token);
                int id = BinaryPrimitives.ReadInt32LittleEndian(buf.AsSpan(0, 4));
                int type = BinaryPrimitives.ReadInt32LittleEndian(buf.AsSpan(4, 4));
                int textLen = Math.Max(0, buf.Length - 10);
                string text = Encoding.UTF8.GetString(buf, 8, textLen);
                return (id, type, text);
            }

            // Auth (type = 3)
            await stream.WriteAsync(BuildPacket(100, 3, password ?? string.Empty), cts.Token);
            var authRes = await ReadPacketAsync(stream, cts.Token);
            if (authRes.id == -1) return (false, "RCON 認証に失敗しました（パスワードを確認してください）");

            // Command (type = 2)
            await stream.WriteAsync(BuildPacket(101, 2, command.Trim()), cts.Token);
            var cmdRes = await ReadPacketAsync(stream, cts.Token);
            return (true, string.IsNullOrWhiteSpace(cmdRes.body) ? $"実行しました: {command.Trim()}" : cmdRes.body.Trim());
        }
        catch (Exception ex)
        {
            return (false, $"RCON エラー: {ex.Message}");
        }
    }

    private static void WriteProtoVarint(Stream s, int fieldNumber, ulong value)
    {
        WriteRawVarint(s, (ulong)((fieldNumber << 3) | 0));
        WriteRawVarint(s, value);
    }

    private static void WriteProtoBytes(Stream s, int fieldNumber, byte[] data)
    {
        WriteRawVarint(s, (ulong)((fieldNumber << 3) | 2));
        WriteRawVarint(s, (ulong)data.Length);
        s.Write(data, 0, data.Length);
    }

    private static void WriteRawVarint(Stream s, ulong value)
    {
        while (value >= 0x80)
        {
            s.WriteByte((byte)((value & 0x7F) | 0x80));
            value >>= 7;
        }
        s.WriteByte((byte)value);
    }

    // ==================== Local Installed Game Icon Extractor (No Asset Redistribution) ====================
    public static byte[]? TryExtractLocalGameIconPng(string gameKey)
    {
        string key = (gameKey ?? string.Empty).Trim().ToLowerInvariant();
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] steamLibs =
        [
            Path.Combine(pf86, "Steam", "steamapps", "common"),
            Path.Combine(pf, "Steam", "steamapps", "common"),
            @"D:\SteamLibrary\steamapps\common",
            @"E:\SteamLibrary\steamapps\common",
            @"C:\SteamLibrary\steamapps\common"
        ];

        var candidates = new List<string>();
        if (key == "rust")
        {
            foreach (var lib in steamLibs)
            {
                candidates.Add(Path.Combine(lib, "Rust", "RustClient.exe"));
                candidates.Add(Path.Combine(lib, "Rust", "Rust.exe"));
            }
        }
        else if (key == "valorant")
        {
            candidates.Add(@"C:\Riot Games\VALORANT\live\VALORANT.exe");
            candidates.Add(@"C:\Riot Games\VALORANT\live\ShooterGame\Binaries\Win64\VALORANT-Win64-Shipping.exe");
            candidates.Add(@"D:\Riot Games\VALORANT\live\VALORANT.exe");
        }
        else if (key == "apex")
        {
            foreach (var lib in steamLibs)
                candidates.Add(Path.Combine(lib, "Apex Legends", "r5apex.exe"));
            candidates.Add(Path.Combine(pf, "EA Games", "Apex", "r5apex.exe"));
            candidates.Add(Path.Combine(pf86, "Origin Games", "Apex", "r5apex.exe"));
        }
        else if (key == "minecraft")
        {
            candidates.Add(Path.Combine(pf86, "Minecraft Launcher", "MinecraftLauncher.exe"));
            candidates.Add(Path.Combine(pf, "Minecraft Launcher", "MinecraftLauncher.exe"));
            candidates.Add(Path.Combine(localApp, "Programs", "PrismLauncher", "prismlauncher.exe"));
            candidates.Add(Path.Combine(localApp, "Programs", "Modrinth App", "Modrinth App.exe"));
        }

        string? foundExe = candidates.FirstOrDefault(File.Exists);
        if (foundExe is null) return null;

        try
        {
            using var icon = System.Drawing.Icon.ExtractAssociatedIcon(foundExe);
            if (icon is null) return null;
            using var bmp = icon.ToBitmap();
            using var ms = new MemoryStream();
            bmp.Save(ms, System.Drawing.Imaging.ImageFormat.Png);
            return ms.ToArray();
        }
        catch
        {
            return null;
        }
    }

    private void LoadPlaytime()
    {
        try
        {
            if (!File.Exists(_playtimePath)) return;
            string raw = File.ReadAllText(_playtimePath, Encoding.UTF8);
            _playtime = JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, int>>>(raw, JsonOpts) ?? new();
        }
        catch
        {
            _playtime = new();
        }
    }

    private void SavePlaytimeUnsafe()
    {
        try
        {
            File.WriteAllText(_playtimePath, JsonSerializer.Serialize(_playtime, JsonOpts), Encoding.UTF8);
        }
        catch { }
    }
}
