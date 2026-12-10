using System.Diagnostics;
using System.Globalization;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

/// <summary>
/// Lightweight Google Calendar integration supporting:
/// 1) Full Google Account sync via OAuth 2.0 + Google Calendar API v3 (all main + sub + shared calendars automatically), AND
/// 2) Private iCal (.ics) feed sync with full RFC 5545 parsing (TZID/UTC/All-Day, RRULE, EXDATE).
/// Zero external NuGet packages and near-0% idle CPU.
/// </summary>
public sealed class GoogleCalendarService : BackgroundService
{
    private const string GoogleAuthEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
    private const string GoogleTokenEndpoint = "https://oauth2.googleapis.com/token";
    private const string GoogleCalendarListEndpoint = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
    private const string GoogleCalendarScope = "https://www.googleapis.com/auth/calendar.readonly";

    private readonly ConfigStore _configStore;
    private readonly RealtimeHub _hub;
    private readonly HttpClient _http;
    private readonly string _cachePath;
    private readonly string _tokenPath;
    private readonly SemaphoreSlim _syncLock = new(1, 1);
    private readonly HashSet<string> _notifiedEventKeys = new(StringComparer.Ordinal);

    private GoogleOAuthTokenState? _token;
    private string? _gasAccountEmail;
    private List<GoogleCalendarInfoDto> _googleCalendars = new();
    private string? _pendingOAuthState;
    private string? _pendingPkceVerifier;
    private DateTime _pendingOAuthStateExpiresUtc = DateTime.MinValue;
    private readonly string _bundledClientId;
    private readonly string _bundledClientSecret;

    private CalendarSnapshotDto _latest;
    private DateTime _lastFetchUtc = DateTime.MinValue;

    private static readonly string[] AutoColorPalette =
    [
        "#38bdf8", "#a855f7", "#34d399", "#f59e0b",
        "#ec4899", "#6366f1", "#14b8a6", "#fb923c"
    ];

    public GoogleCalendarService(ConfigStore configStore, RealtimeHub hub)
    {
        _configStore = configStore;
        _hub = hub;
        var handler = new HttpClientHandler { AllowAutoRedirect = true, MaxAutomaticRedirections = 10 };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(20) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("PCDeck-Calendar/1.2");
        _cachePath = Path.Combine(AppContext.BaseDirectory, "data", "calendar-cache.json");
        _tokenPath = Path.Combine(AppContext.BaseDirectory, "data", "google-calendar-token.json");
        (_bundledClientId, _bundledClientSecret) = LoadBundledGoogleAppCredentials();
        _token = LoadToken();

        var cfg = _configStore.GetSnapshot().Calendar;
        if (string.IsNullOrWhiteSpace(cfg.GasToken))
        {
            string generated = "pcdeck_" + Guid.NewGuid().ToString("N")[..16];
            cfg = _configStore.Update(c => c.Calendar.GasToken = generated).Calendar;
        }

        bool googleConnected = HasGoogleToken() || HasGasBridge(cfg);
        int icalCount = cfg.Feeds.Count(f => f.Enabled && !string.IsNullOrWhiteSpace(f.IcsUrl));
        _latest = new CalendarSnapshotDto(
            Enabled: cfg.Enabled,
            FeedCount: icalCount + (googleConnected ? 1 : 0),
            LastSyncedUtc: null,
            LastError: null,
            Events: LoadCachedEvents(),
            GoogleConnected: googleConnected,
            GoogleAccountEmail: _token?.Email ?? _gasAccountEmail,
            GoogleCalendars: _googleCalendars,
            HasBundledGoogleApp: HasBundledGoogleApp
        );
    }

    public CalendarSnapshotDto GetSnapshot() => _latest;

    public bool HasBundledGoogleApp => !string.IsNullOrWhiteSpace(_bundledClientId);
    public bool HasGoogleToken() => _token is not null && !string.IsNullOrWhiteSpace(_token.RefreshToken);
    public static bool HasGasBridge(CalendarSettings cfg) => !string.IsNullOrWhiteSpace(cfg.GasWebAppUrl);

    private (string clientId, string clientSecret, string redirectUri) ResolveOAuthCredentials(CalendarSettings cfg)
    {
        int port = int.TryParse(Environment.GetEnvironmentVariable("IPADPC_PORT"), out int envPort)
            ? envPort
            : _configStore.GetSnapshot().Port;
        string defaultRedirect = $"http://localhost:{port}/api/calendar/oauth/callback";

        if (HasBundledGoogleApp)
            return (_bundledClientId, _bundledClientSecret, defaultRedirect);

        string cid = cfg.GoogleClientId?.Trim() ?? string.Empty;
        string csec = cfg.GoogleClientSecret?.Trim() ?? string.Empty;
        string redir = string.IsNullOrWhiteSpace(cfg.GoogleRedirectUri) ? defaultRedirect : cfg.GoogleRedirectUri.Trim();
        return (cid, csec, redir);
    }

    private static (string clientId, string clientSecret) LoadBundledGoogleAppCredentials()
    {
        string envId = Environment.GetEnvironmentVariable("PCDECK_GOOGLE_CLIENT_ID")?.Trim() ?? "";
        string envSecret = Environment.GetEnvironmentVariable("PCDECK_GOOGLE_CLIENT_SECRET")?.Trim() ?? "";
        if (!string.IsNullOrWhiteSpace(envId))
            return (envId, envSecret);

        string[] candidates =
        [
            Path.Combine(AppContext.BaseDirectory, "oauth-app.json"),
            Path.Combine(Directory.GetCurrentDirectory(), "server", "oauth-app.json"),
            Path.Combine(Directory.GetCurrentDirectory(), "oauth-app.json")
        ];

        foreach (string path in candidates)
        {
            try
            {
                if (!File.Exists(path)) continue;
                string json = File.ReadAllText(path, Encoding.UTF8);
                var (ok, cid, csec, _) = ParseGoogleClientSecretJson(json);
                if (ok) return (cid, csec);

                // Also accept flat { "googleClientId": "...", "googleClientSecret": "..." }
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                string flatId = root.TryGetProperty("googleClientId", out var idEl) ? idEl.GetString()?.Trim() ?? "" : "";
                string flatSecret = root.TryGetProperty("googleClientSecret", out var secEl) ? secEl.GetString()?.Trim() ?? "" : "";
                if (!string.IsNullOrWhiteSpace(flatId) && !flatId.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase))
                    return (flatId, flatSecret);
            }
            catch { }
        }

        return (string.Empty, string.Empty);
    }

    public static (string verifier, string challenge) CreatePkcePair()
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(32);
        string verifier = Base64UrlEncode(bytes);
        byte[] hash = SHA256.HashData(Encoding.ASCII.GetBytes(verifier));
        string challenge = Base64UrlEncode(hash);
        return (verifier, challenge);
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public (bool ok, string? authUrl, string message) StartGoogleOAuth()
    {
        var cfg = _configStore.GetSnapshot().Calendar;
        var (clientId, _, redirectUri) = ResolveOAuthCredentials(cfg);

        if (string.IsNullOrWhiteSpace(clientId))
        {
            return (false, null, "配布用 Google OAuth（oauth-app.json）が未同梱です。iCal URL 連携を使うか、配布用 oauth-app.json を配置してください。");
        }

        string state = Guid.NewGuid().ToString("N");
        var (verifier, challenge) = CreatePkcePair();
        _pendingOAuthState = state;
        _pendingPkceVerifier = verifier;
        _pendingOAuthStateExpiresUtc = DateTime.UtcNow.AddMinutes(15);

        string authUrl =
            $"{GoogleAuthEndpoint}" +
            $"?client_id={Uri.EscapeDataString(clientId)}" +
            $"&redirect_uri={Uri.EscapeDataString(redirectUri)}" +
            $"&response_type=code" +
            $"&scope={Uri.EscapeDataString(GoogleCalendarScope)}" +
            $"&access_type=offline" +
            $"&prompt=consent" +
            $"&code_challenge={Uri.EscapeDataString(challenge)}" +
            $"&code_challenge_method=S256" +
            $"&state={Uri.EscapeDataString(state)}";

        bool openedOnPc = false;
        try
        {
            Process.Start(new ProcessStartInfo(authUrl) { UseShellExecute = true });
            openedOnPc = true;
        }
        catch { }

        return (
            true,
            authUrl,
            openedOnPc
                ? "PCのブラウザでGoogleログイン画面を開きました。許可を完了してください。"
                : "下の認証リンクをPCのブラウザで開いてGoogleログインを完了してください。"
        );
    }

    public async Task<(bool ok, string message)> CompleteGoogleOAuthAsync(string? code, string? state, string? error, CancellationToken ct = default)
    {
        if (!string.IsNullOrWhiteSpace(error))
            return (false, $"Google 認証がキャンセルまたは拒否されました ({error})");

        if (string.IsNullOrWhiteSpace(code))
            return (false, "認証コード (code) が見つかりません");

        if (string.IsNullOrWhiteSpace(_pendingOAuthState) ||
            DateTime.UtcNow > _pendingOAuthStateExpiresUtc ||
            !PinAuthService.ConstantTimeEquals(state, _pendingOAuthState))
        {
            return (false, "認証状態 (state) が無効または期限切れです。もう一度設定画面からログインを開始してください。");
        }

        var cfg = _configStore.GetSnapshot().Calendar;
        var (clientId, clientSecret, redirectUri) = ResolveOAuthCredentials(cfg);

        if (string.IsNullOrWhiteSpace(clientId))
            return (false, "Google OAuth クライアントが設定されていません");

        try
        {
            var fields = new Dictionary<string, string>
            {
                ["code"] = code,
                ["client_id"] = clientId,
                ["redirect_uri"] = redirectUri,
                ["grant_type"] = "authorization_code"
            };
            if (!string.IsNullOrWhiteSpace(clientSecret))
                fields["client_secret"] = clientSecret;
            if (!string.IsNullOrWhiteSpace(_pendingPkceVerifier))
                fields["code_verifier"] = _pendingPkceVerifier;

            using var form = new FormUrlEncodedContent(fields);

            using var resp = await _http.PostAsync(GoogleTokenEndpoint, form, ct);
            string body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
                return (false, $"トークン取得エラー ({(int)resp.StatusCode}): {ExtractGoogleError(body)}");

            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            string accessToken = root.TryGetProperty("access_token", out var at) ? at.GetString() ?? "" : "";
            string refreshToken = root.TryGetProperty("refresh_token", out var rt) ? rt.GetString() ?? "" : "";
            int expiresIn = root.TryGetProperty("expires_in", out var ex) && ex.TryGetInt32(out int sec) ? sec : 3500;

            if (string.IsNullOrWhiteSpace(refreshToken))
                refreshToken = _token?.RefreshToken ?? string.Empty;

            if (string.IsNullOrWhiteSpace(accessToken) || string.IsNullOrWhiteSpace(refreshToken))
                return (false, "リフレッシュトークンを取得できませんでした。再度ログインしてください。");

            _token = new GoogleOAuthTokenState
            {
                AccessToken = accessToken,
                RefreshToken = refreshToken,
                ExpiresAtUtc = DateTime.UtcNow.AddSeconds(Math.Max(60, expiresIn - 60)),
                Email = _token?.Email
            };
            _pendingOAuthState = null;
            _pendingPkceVerifier = null;
            SaveToken(_token);

            // Enable calendar sync automatically on successful login
            if (!cfg.Enabled)
            {
                var updated = _configStore.Update(c => c.Calendar.Enabled = true);
                await _hub.BroadcastAsync("config:update", updated, ct);
            }

            await RefreshNowAsync(ct);
            int calCount = _googleCalendars.Count;
            return (true, $"Google アカウント連携が完了しました！（{calCount} 件のカレンダーを同期しました）");
        }
        catch (Exception ex)
        {
            return (false, $"認証処理中にエラーが発生しました: {ex.Message}");
        }
    }

    public async Task DisconnectGoogleOAuthAsync(CancellationToken ct = default)
    {
        _token = null;
        _gasAccountEmail = null;
        _googleCalendars = new();
        try
        {
            if (File.Exists(_tokenPath))
                File.Delete(_tokenPath);
            if (File.Exists(_cachePath))
                File.Delete(_cachePath);
        }
        catch { }

        var updated = _configStore.Update(c => c.Calendar.GasWebAppUrl = string.Empty);
        await _hub.BroadcastAsync("config:update", updated, ct);
        await RefreshNowAsync(ct);
    }

    public async Task<CalendarSnapshotDto> ToggleGoogleCalendarAsync(string calendarId, bool enabled, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(calendarId)) return _latest;

        var updated = _configStore.Update(c =>
        {
            c.Calendar.DisabledGoogleCalendarIds ??= new();
            if (enabled)
            {
                c.Calendar.DisabledGoogleCalendarIds.RemoveAll(id => string.Equals(id, calendarId, StringComparison.OrdinalIgnoreCase));
            }
            else if (!c.Calendar.DisabledGoogleCalendarIds.Any(id => string.Equals(id, calendarId, StringComparison.OrdinalIgnoreCase)))
            {
                c.Calendar.DisabledGoogleCalendarIds.Add(calendarId);
            }
        });
        await _hub.BroadcastAsync("config:update", updated, ct);
        return await RefreshNowAsync(ct);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Initial sync 2s after startup so startup stays instant
        try { await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken); }
        catch (OperationCanceledException) { return; }

        await RefreshNowAsync(stoppingToken);

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var cfg = _configStore.GetSnapshot().Calendar;
                int refreshMins = Math.Clamp(cfg.RefreshMinutes, 5, 180);
                bool hasSources = cfg.Enabled && (HasGasBridge(cfg) || HasGoogleToken() || cfg.Feeds.Any(f => f.Enabled && !string.IsNullOrWhiteSpace(f.IcsUrl)));

                if (hasSources && (DateTime.UtcNow - _lastFetchUtc).TotalMinutes >= refreshMins)
                {
                    await RefreshNowAsync(stoppingToken);
                }

                if (cfg.Enabled && _hub.ConnectedCount > 0 && _latest.Events.Count > 0)
                {
                    await CheckUpcomingRemindersAsync(cfg, stoppingToken);
                }
            }
            catch (OperationCanceledException) { break; }
            catch { }

            try { await timer.WaitForNextTickAsync(stoppingToken); }
            catch (OperationCanceledException) { break; }
        }
    }

    public async Task<CalendarSnapshotDto> RefreshNowAsync(CancellationToken ct = default)
    {
        await _syncLock.WaitAsync(ct);
        try
        {
            var cfg = _configStore.GetSnapshot().Calendar;
            var activeFeeds = cfg.Feeds
                .Where(f => f.Enabled && !string.IsNullOrWhiteSpace(f.IcsUrl))
                .ToList();
            bool gasConnected = HasGasBridge(cfg);
            bool oauthConnected = HasGoogleToken();
            bool googleConnected = gasConnected || oauthConnected;

            if (!cfg.Enabled || (!googleConnected && activeFeeds.Count == 0))
            {
                _lastFetchUtc = DateTime.UtcNow;
                SaveCachedEvents([]);
                _latest = new CalendarSnapshotDto(
                    Enabled: cfg.Enabled,
                    FeedCount: 0,
                    LastSyncedUtc: _latest.LastSyncedUtc,
                    LastError: null,
                    Events: [],
                    GoogleConnected: googleConnected,
                    GoogleAccountEmail: _gasAccountEmail ?? _token?.Email,
                    GoogleCalendars: _googleCalendars,
                    HasBundledGoogleApp: HasBundledGoogleApp
                );
                await _hub.BroadcastAsync("calendar:update", _latest, ct);
                return _latest;
            }

            DateTime localToday = DateTime.Now.Date;
            DateTime windowStartUtc = TimeZoneInfo.ConvertTimeToUtc(localToday.AddDays(-1));
            DateTime windowEndUtc = TimeZoneInfo.ConvertTimeToUtc(localToday.AddDays(31));

            var allEvents = new List<CalendarEventDto>();
            var errors = new List<string>();
            int enabledGoogleCalCount = 0;

            // 1A. Zero-API Google Apps Script Bridge (ALL calendars in Google Account via 1 URL!)
            if (gasConnected)
            {
                var (gasEvents, gasCals, gasEmail, gasErr) = await FetchGasBridgeEventsAsync(cfg, ct);
                if (!string.IsNullOrWhiteSpace(gasEmail))
                    _gasAccountEmail = gasEmail;
                if (gasCals is not null)
                {
                    _googleCalendars = gasCals;
                    enabledGoogleCalCount = gasCals.Count(c => c.Enabled);
                }
                allEvents.AddRange(gasEvents);
                if (!string.IsNullOrWhiteSpace(gasErr))
                    errors.Add(gasErr);
            }
            // 1B. Google Account OAuth (ALL calendars via Calendar API v3)
            else if (oauthConnected)
            {
                var (googleEvents, googleCals, googleErr) = await FetchGoogleAccountEventsAsync(cfg, windowStartUtc, windowEndUtc, ct);
                if (googleCals is not null)
                {
                    _googleCalendars = googleCals;
                    enabledGoogleCalCount = googleCals.Count(c => c.Enabled);
                }
                allEvents.AddRange(googleEvents);
                if (!string.IsNullOrWhiteSpace(googleErr))
                    errors.Add(googleErr);
            }

            // 2. Manual iCal (.ics) feeds
            if (activeFeeds.Count > 0)
            {
                var tasks = activeFeeds.Select(async feed =>
                {
                    try
                    {
                        string feedUrl = feed.IcsUrl.Trim();
                        if (!await IsSafeExternalFeedUrlAsync(feedUrl, ct))
                            return (new List<CalendarEventDto>(), $"{feed.Name}: 安全な外部 https:// URL ではありません");
                        string icsText = await _http.GetStringAsync(feedUrl, ct);
                        var parsed = ParseIcsEvents(icsText, feed.Id, feed.Name, feed.Color, windowStartUtc, windowEndUtc);
                        return (parsed, (string?)null);
                    }
                    catch (Exception ex)
                    {
                        return (new List<CalendarEventDto>(), $"{feed.Name}: {ex.Message}");
                    }
                });

                var results = await Task.WhenAll(tasks);
                foreach (var (evList, err) in results)
                {
                    allEvents.AddRange(evList);
                    if (!string.IsNullOrWhiteSpace(err))
                        errors.Add(err);
                }
            }

            // Sort chronologically (all-day events at top of each day, then start time)
            var sorted = allEvents
                .OrderBy(e => e.StartUtc)
                .ThenByDescending(e => e.AllDay)
                .ThenBy(e => e.Title, StringComparer.OrdinalIgnoreCase)
                .ToList();

            int totalSources = enabledGoogleCalCount + activeFeeds.Count;
            _lastFetchUtc = DateTime.UtcNow;
            DateTime? syncedAt = (errors.Count == 0 || sorted.Count > 0) ? DateTime.UtcNow : _latest.LastSyncedUtc;
            var finalEvents = (sorted.Count > 0 || errors.Count == 0) ? sorted : _latest.Events;

            _latest = new CalendarSnapshotDto(
                Enabled: cfg.Enabled,
                FeedCount: totalSources,
                LastSyncedUtc: syncedAt,
                LastError: errors.Count > 0 ? string.Join(" / ", errors) : null,
                Events: finalEvents,
                GoogleConnected: HasGasBridge(cfg) || HasGoogleToken(),
                GoogleAccountEmail: _gasAccountEmail ?? _token?.Email,
                GoogleCalendars: _googleCalendars,
                HasBundledGoogleApp: HasBundledGoogleApp
            );

            if (errors.Count == 0 || sorted.Count > 0)
                SaveCachedEvents(finalEvents);

            await _hub.BroadcastAsync("calendar:update", _latest, ct);
            return _latest;
        }
        finally
        {
            _syncLock.Release();
        }
    }

    public static string BuildGasRequestUrl(string webAppUrl, string? token)
    {
        string url = webAppUrl.Trim();
        if (string.IsNullOrWhiteSpace(token)) return url;
        if (url.Contains("token=", StringComparison.OrdinalIgnoreCase)) return url;
        char sep = url.Contains('?') ? '&' : '?';
        return $"{url}{sep}token={Uri.EscapeDataString(token.Trim())}";
    }

    public async Task<(bool ok, int calendarCount, int eventCount, string? email, string message)> TestGasWebAppAsync(string webAppUrl, string? token = null)
    {
        if (string.IsNullOrWhiteSpace(webAppUrl))
            return (false, 0, 0, null, "Google Apps Script のウェブアプリ URL を貼り付けてください");

        string trimmed = webAppUrl.Trim();
        if (!trimmed.StartsWith("https://script.google.com/", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("https://script.googleusercontent.com/", StringComparison.OrdinalIgnoreCase))
        {
            return (false, 0, 0, null, "https://script.google.com/macros/s/.../exec 形式の URL を貼り付けてください");
        }

        string effectiveToken = string.IsNullOrWhiteSpace(token)
            ? _configStore.GetSnapshot().Calendar.GasToken
            : token.Trim();

        try
        {
            string url = BuildGasRequestUrl(trimmed, effectiveToken);
            using var resp = await _http.GetAsync(url);
            string body = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode)
                return (false, 0, 0, null, $"HTTP {(int)resp.StatusCode} エラー。デプロイ設定で「アクセスできるユーザー：全員」になっているか確認してください。");

            if (body.TrimStart().StartsWith('<'))
                return (false, 0, 0, null, "Google ログイン画面が返されました。GAS のデプロイ設定を「アクセスできるユーザー：全員」に変更して再デプロイしてください。");

            var (ok, events, cals, email, err) = ParseGasBridgeResponse(body, new HashSet<string>(StringComparer.OrdinalIgnoreCase));
            if (!ok)
                return (false, 0, 0, null, err ?? "GAS レスポンスの解析に失敗しました");

            return (true, cals.Count, events.Count, email, $"接続成功！（{cals.Count} 件のカレンダー / 予定 {events.Count} 件を取得しました）");
        }
        catch (Exception ex)
        {
            return (false, 0, 0, null, $"接続エラー: {ex.Message}");
        }
    }

    private async Task<(List<CalendarEventDto> events, List<GoogleCalendarInfoDto>? calendars, string? email, string? error)> FetchGasBridgeEventsAsync(
        CalendarSettings cfg,
        CancellationToken ct)
    {
        try
        {
            string url = BuildGasRequestUrl(cfg.GasWebAppUrl, cfg.GasToken);
            using var resp = await _http.GetAsync(url, ct);
            string body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
                return ([], null, null, $"GAS 同期エラー (HTTP {(int)resp.StatusCode})");

            if (body.TrimStart().StartsWith('<'))
                return ([], null, null, "GAS の公開範囲を「全員」にして再デプロイしてください");

            var disabledSet = new HashSet<string>(cfg.DisabledGoogleCalendarIds ?? [], StringComparer.OrdinalIgnoreCase);
            var (ok, events, cals, email, err) = ParseGasBridgeResponse(body, disabledSet);
            if (!ok)
                return ([], null, null, err ?? "GAS 同期エラー");

            return (events, cals, email, null);
        }
        catch (Exception ex)
        {
            return ([], null, null, $"GAS 同期エラー: {ex.Message}");
        }
    }

    public static (bool ok, List<CalendarEventDto> events, List<GoogleCalendarInfoDto> calendars, string? email, string? error) ParseGasBridgeResponse(
        string jsonBody,
        HashSet<string> disabledCalendarIds)
    {
        var calendars = new List<GoogleCalendarInfoDto>();
        var events = new List<CalendarEventDto>();
        if (string.IsNullOrWhiteSpace(jsonBody))
            return (false, events, calendars, null, "レスポンスが空です");

        try
        {
            using var doc = JsonDocument.Parse(jsonBody);
            var root = doc.RootElement;
            if (root.TryGetProperty("ok", out var okEl) && okEl.ValueKind == JsonValueKind.False)
            {
                string err = root.TryGetProperty("error", out var errEl) ? errEl.GetString() ?? "認証エラー" : "認証エラー";
                if (err.Contains("Unauthorized", StringComparison.OrdinalIgnoreCase))
                    err = "トークンが一致しません。設定画面の最新 GAS コードを再コピーしてデプロイしてください。";
                return (false, events, calendars, null, err);
            }

            string? email = root.TryGetProperty("email", out var emEl) ? emEl.GetString() : null;

            if (root.TryGetProperty("calendars", out var calsEl) && calsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var c in calsEl.EnumerateArray())
                {
                    string id = c.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? "" : "";
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    string name = c.TryGetProperty("name", out var nEl) ? nEl.GetString() ?? id : id;
                    string color = c.TryGetProperty("color", out var colEl) ? colEl.GetString() ?? "#38bdf8" : "#38bdf8";
                    bool primary = c.TryGetProperty("primary", out var pEl) && pEl.ValueKind == JsonValueKind.True;
                    bool enabled = !disabledCalendarIds.Contains(id);
                    calendars.Add(new GoogleCalendarInfoDto(id, name, color, primary, enabled));
                }
            }

            calendars = calendars
                .OrderByDescending(c => c.Primary)
                .ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            if (root.TryGetProperty("events", out var evsEl) && evsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var ev in evsEl.EnumerateArray())
                {
                    string calId = ev.TryGetProperty("calendarId", out var cidEl) ? cidEl.GetString() ?? "" : "";
                    if (disabledCalendarIds.Contains(calId)) continue;

                    string startStr = ev.TryGetProperty("startUtc", out var sEl) ? sEl.GetString() ?? "" : "";
                    string endStr = ev.TryGetProperty("endUtc", out var eEl) ? eEl.GetString() ?? "" : "";
                    if (!DateTimeOffset.TryParse(startStr, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var sDto))
                        continue;
                    DateTime startUtc = sDto.UtcDateTime;
                    DateTime endUtc = DateTimeOffset.TryParse(endStr, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var eDto)
                        ? eDto.UtcDateTime
                        : startUtc.AddHours(1);

                    bool allDay = ev.TryGetProperty("allDay", out var adEl) && adEl.ValueKind == JsonValueKind.True;
                    if (endUtc <= startUtc) endUtc = allDay ? startUtc.AddDays(1) : startUtc.AddMinutes(30);

                    string id = ev.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? Guid.NewGuid().ToString("N")[..8] : Guid.NewGuid().ToString("N")[..8];
                    string calName = ev.TryGetProperty("calendarName", out var cnEl) ? cnEl.GetString() ?? calId : calId;
                    string color = ev.TryGetProperty("color", out var colEl) ? colEl.GetString() ?? "#38bdf8" : "#38bdf8";
                    string title = ev.TryGetProperty("title", out var tEl) ? tEl.GetString() ?? "(タイトルなし)" : "(タイトルなし)";
                    string location = ev.TryGetProperty("location", out var lEl) ? lEl.GetString() ?? "" : "";
                    string description = ev.TryGetProperty("description", out var dEl) ? dEl.GetString() ?? "" : "";

                    events.Add(new CalendarEventDto(
                        Id: $"gas:{id}",
                        CalendarId: calId,
                        CalendarName: calName,
                        Color: string.IsNullOrWhiteSpace(color) ? "#38bdf8" : color,
                        Title: string.IsNullOrWhiteSpace(title) ? "(タイトルなし)" : title.Trim(),
                        StartUtc: startUtc,
                        EndUtc: endUtc,
                        AllDay: allDay,
                        Location: location.Trim(),
                        Description: description.Trim()
                    ));
                }
            }

            return (true, events, calendars, email, null);
        }
        catch (Exception ex)
        {
            return (false, events, calendars, null, $"JSON解析エラー: {ex.Message}");
        }
    }

    public static string? ExtractIcsCalendarName(string icsContent)
    {
        if (string.IsNullOrWhiteSpace(icsContent)) return null;
        var rawLines = icsContent.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var unfolded = new List<string>(Math.Min(rawLines.Length, 80));
        for (int i = 0; i < rawLines.Length && unfolded.Count < 80; i++)
        {
            string raw = rawLines[i];
            if (raw.Equals("BEGIN:VEVENT", StringComparison.OrdinalIgnoreCase)) break;
            if ((raw.StartsWith(' ') || raw.StartsWith('\t')) && unfolded.Count > 0)
                unfolded[^1] += raw[1..];
            else if (!string.IsNullOrEmpty(raw))
                unfolded.Add(raw);
        }
        foreach (string line in unfolded)
        {
            if (line.StartsWith("X-WR-CALNAME", StringComparison.OrdinalIgnoreCase))
            {
                int colon = line.IndexOf(':');
                if (colon > 0 && colon + 1 < line.Length)
                {
                    string name = UnescapeIcsText(line[(colon + 1)..]).Trim();
                    if (!string.IsNullOrWhiteSpace(name)) return name;
                }
            }
        }
        return null;
    }

    public async Task<(int addedCount, List<string> failed, CalendarSettings settings, CalendarSnapshotDto snapshot, string message)> ImportIcalBatchAsync(
        IEnumerable<string> rawUrls,
        CancellationToken ct = default)
    {
        var urls = (rawUrls ?? [])
            .SelectMany(u => (u ?? "").Split(['\r', '\n', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries))
            .Select(u => u.Trim())
            .Where(u => u.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (urls.Count == 0)
        {
            var cur = _configStore.GetSnapshot().Calendar;
            return (0, [], cur, _latest, "有効な https:// で始まる iCal URL が見つかりませんでした");
        }

        var existingSet = new HashSet<string>(
            _configStore.GetSnapshot().Calendar.Feeds.Select(f => f.IcsUrl.Trim()),
            StringComparer.OrdinalIgnoreCase);

        var toFetch = urls.Where(u => !existingSet.Contains(u)).ToList();
        var fetched = await Task.WhenAll(toFetch.Select(async url =>
        {
            try
            {
                if (!await IsSafeExternalFeedUrlAsync(url, ct))
                    return (ok: false, url, name: (string?)null, err: "ローカル/プライベートアドレスは許可されていません");
                string text = await _http.GetStringAsync(url, ct);
                if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase))
                    return (ok: false, url, name: (string?)null, err: "有効な .ics ではありません");
                string? name = ExtractIcsCalendarName(text);
                return (ok: true, url, name, err: (string?)null);
            }
            catch (Exception ex)
            {
                return (ok: false, url, name: (string?)null, err: ex.Message);
            }
        }));

        var added = new List<CalendarFeedConfig>();
        var failed = new List<string>();
        int colorIdx = _configStore.GetSnapshot().Calendar.Feeds.Count;

        foreach (var item in fetched)
        {
            if (item.ok)
            {
                added.Add(new CalendarFeedConfig
                {
                    Id = "cal-" + Guid.NewGuid().ToString("N")[..8],
                    Name = !string.IsNullOrWhiteSpace(item.name) ? item.name : $"カレンダー {colorIdx + 1}",
                    IcsUrl = item.url,
                    Color = AutoColorPalette[colorIdx % AutoColorPalette.Length],
                    Enabled = true
                });
                colorIdx++;
            }
            else
            {
                failed.Add($"{item.url}: {item.err}");
            }
        }

        var updatedCfg = _configStore.Update(c =>
        {
            if (added.Count > 0)
            {
                c.Calendar.Enabled = true;
                c.Calendar.Feeds.AddRange(added);
            }
        });
        await _hub.BroadcastAsync("config:update", updatedCfg, ct);
        var snap = await RefreshNowAsync(ct);

        string msg = added.Count > 0
            ? $"{added.Count} 件のカレンダーを自動命名して追加しました！" + (failed.Count > 0 ? $"（{failed.Count} 件失敗）" : "")
            : (toFetch.Count == 0 ? "すべて登録済みの URL です" : $"追加できませんでした（{failed.Count} 件失敗）");

        return (added.Count, failed, updatedCfg.Calendar, snap, msg);
    }

    private async Task<(List<CalendarEventDto> events, List<GoogleCalendarInfoDto>? calendars, string? error)> FetchGoogleAccountEventsAsync(
        CalendarSettings cfg,
        DateTime windowStartUtc,
        DateTime windowEndUtc,
        CancellationToken ct)
    {
        var (tokenOk, accessToken, tokenErr) = await EnsureGoogleAccessTokenAsync(cfg, ct);
        if (!tokenOk || string.IsNullOrWhiteSpace(accessToken))
            return ([], null, tokenErr ?? "Google トークン更新に失敗しました");

        try
        {
            // Step A: Fetch ALL calendars in the Google account (paginated)
            var calendars = new List<GoogleCalendarInfoDto>();
            var disabledSet = new HashSet<string>(cfg.DisabledGoogleCalendarIds ?? [], StringComparer.OrdinalIgnoreCase);
            string? pageToken = null;
            string? detectedEmail = _token?.Email;

            do
            {
                string url = $"{GoogleCalendarListEndpoint}?showHidden=false&maxResults=250" +
                    (string.IsNullOrWhiteSpace(pageToken) ? "" : $"&pageToken={Uri.EscapeDataString(pageToken)}");

                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

                using var resp = await _http.SendAsync(req, ct);
                string body = await resp.Content.ReadAsStringAsync(ct);
                if (!resp.IsSuccessStatusCode)
                    return ([], null, $"Google カレンダー一覧取得エラー ({(int)resp.StatusCode}): {ExtractGoogleError(body)}");

                using var doc = JsonDocument.Parse(body);
                var root = doc.RootElement;
                if (root.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in items.EnumerateArray())
                    {
                        string id = item.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? "" : "";
                        if (string.IsNullOrWhiteSpace(id)) continue;

                        string summaryOverride = item.TryGetProperty("summaryOverride", out var soEl) ? soEl.GetString() ?? "" : "";
                        string summary = item.TryGetProperty("summary", out var sEl) ? sEl.GetString() ?? "" : "";
                        string name = !string.IsNullOrWhiteSpace(summaryOverride) ? summaryOverride : (!string.IsNullOrWhiteSpace(summary) ? summary : id);
                        string color = item.TryGetProperty("backgroundColor", out var cEl) ? cEl.GetString() ?? "#38bdf8" : "#38bdf8";
                        bool primary = item.TryGetProperty("primary", out var pEl) && pEl.ValueKind == JsonValueKind.True;
                        bool enabled = !disabledSet.Contains(id);

                        if (primary && string.IsNullOrWhiteSpace(detectedEmail) && id.Contains('@'))
                        {
                            detectedEmail = id;
                            if (_token is not null)
                            {
                                _token.Email = detectedEmail;
                                SaveToken(_token);
                            }
                        }

                        calendars.Add(new GoogleCalendarInfoDto(id, name, color, primary, enabled));
                    }
                }

                pageToken = root.TryGetProperty("nextPageToken", out var nextEl) ? nextEl.GetString() : null;
            } while (!string.IsNullOrWhiteSpace(pageToken));

            // Order primary calendar first, then alphabetically
            calendars = calendars
                .OrderByDescending(c => c.Primary)
                .ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            // Step B: Fetch events from all enabled calendars in parallel (capped concurrency = 6)
            var enabledCalendars = calendars.Where(c => c.Enabled).ToList();
            if (enabledCalendars.Count == 0)
                return ([], calendars, null);

            string timeMin = Uri.EscapeDataString(windowStartUtc.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture));
            string timeMax = Uri.EscapeDataString(windowEndUtc.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture));

            using var throttle = new SemaphoreSlim(6, 6);
            var evTasks = enabledCalendars.Select(async cal =>
            {
                await throttle.WaitAsync(ct);
                try
                {
                    string evUrl =
                        $"https://www.googleapis.com/calendar/v3/calendars/{Uri.EscapeDataString(cal.Id)}/events" +
                        $"?singleEvents=true&orderBy=startTime&timeMin={timeMin}&timeMax={timeMax}&maxResults=250";

                    using var req = new HttpRequestMessage(HttpMethod.Get, evUrl);
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                    using var resp = await _http.SendAsync(req, ct);
                    string body = await resp.Content.ReadAsStringAsync(ct);
                    if (!resp.IsSuccessStatusCode)
                        return (new List<CalendarEventDto>(), (string?)$"{cal.Name}: HTTP {(int)resp.StatusCode}");

                    var parsed = ParseGoogleApiEvents(body, cal.Id, cal.Name, cal.Color);
                    return (parsed, (string?)null);
                }
                catch (Exception ex)
                {
                    return (new List<CalendarEventDto>(), (string?)$"{cal.Name}: {ex.Message}");
                }
                finally
                {
                    throttle.Release();
                }
            });

            var results = await Task.WhenAll(evTasks);
            var allEvents = new List<CalendarEventDto>();
            var errs = new List<string>();
            foreach (var (list, err) in results)
            {
                allEvents.AddRange(list);
                if (!string.IsNullOrWhiteSpace(err)) errs.Add(err);
            }

            return (allEvents, calendars, errs.Count > 0 ? string.Join(" / ", errs.Take(3)) : null);
        }
        catch (Exception ex)
        {
            return ([], null, $"Google カレンダー同期エラー: {ex.Message}");
        }
    }

    private async Task<(bool ok, string? accessToken, string? error)> EnsureGoogleAccessTokenAsync(CalendarSettings cfg, CancellationToken ct)
    {
        if (_token is null || string.IsNullOrWhiteSpace(_token.RefreshToken))
            return (false, null, "Google 未連携");

        if (!string.IsNullOrWhiteSpace(_token.AccessToken) && _token.ExpiresAtUtc > DateTime.UtcNow.AddMinutes(2))
            return (true, _token.AccessToken, null);

        var (clientId, clientSecret, _) = ResolveOAuthCredentials(cfg);
        if (string.IsNullOrWhiteSpace(clientId))
            return (false, null, "Google OAuth クライアントが未設定です");

        try
        {
            var fields = new Dictionary<string, string>
            {
                ["client_id"] = clientId,
                ["refresh_token"] = _token.RefreshToken,
                ["grant_type"] = "refresh_token"
            };
            if (!string.IsNullOrWhiteSpace(clientSecret))
                fields["client_secret"] = clientSecret;

            using var form = new FormUrlEncodedContent(fields);
            using var resp = await _http.PostAsync(GoogleTokenEndpoint, form, ct);
            string body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                if (body.Contains("invalid_grant", StringComparison.OrdinalIgnoreCase))
                    return (false, null, "Google 認証の期限切れまたは取り消し。設定画面から再ログインしてください。");
                return (false, null, $"トークン更新失敗 ({(int)resp.StatusCode}): {ExtractGoogleError(body)}");
            }

            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            string accessToken = root.TryGetProperty("access_token", out var at) ? at.GetString() ?? "" : "";
            int expiresIn = root.TryGetProperty("expires_in", out var ex) && ex.TryGetInt32(out int sec) ? sec : 3500;
            if (string.IsNullOrWhiteSpace(accessToken))
                return (false, null, "アクセストークンが空でした");

            _token.AccessToken = accessToken;
            _token.ExpiresAtUtc = DateTime.UtcNow.AddSeconds(Math.Max(60, expiresIn - 60));
            SaveToken(_token);
            return (true, accessToken, null);
        }
        catch (Exception ex)
        {
            return (false, null, $"トークン更新エラー: {ex.Message}");
        }
    }

    public static List<CalendarEventDto> ParseGoogleApiEvents(
        string jsonBody,
        string calendarId,
        string calendarName,
        string color)
    {
        var results = new List<CalendarEventDto>();
        if (string.IsNullOrWhiteSpace(jsonBody)) return results;

        using var doc = JsonDocument.Parse(jsonBody);
        if (!doc.RootElement.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
            return results;

        foreach (var item in items.EnumerateArray())
        {
            string status = item.TryGetProperty("status", out var stEl) ? stEl.GetString() ?? "" : "";
            if (status.Equals("cancelled", StringComparison.OrdinalIgnoreCase)) continue;

            if (!item.TryGetProperty("start", out var startEl)) continue;

            bool allDay = false;
            DateTime startUtc;
            DateTime endUtc;

            if (startEl.TryGetProperty("dateTime", out var dtEl) && !string.IsNullOrWhiteSpace(dtEl.GetString()))
            {
                if (!DateTimeOffset.TryParse(dtEl.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var sDto))
                    continue;
                startUtc = sDto.UtcDateTime;

                if (item.TryGetProperty("end", out var endEl) &&
                    endEl.TryGetProperty("dateTime", out var edtEl) &&
                    DateTimeOffset.TryParse(edtEl.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var eDto))
                {
                    endUtc = eDto.UtcDateTime;
                }
                else
                {
                    endUtc = startUtc.AddHours(1);
                }
            }
            else if (startEl.TryGetProperty("date", out var dEl) && !string.IsNullOrWhiteSpace(dEl.GetString()))
            {
                if (!DateTime.TryParseExact(dEl.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var localStart))
                    continue;
                allDay = true;
                startUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(localStart, DateTimeKind.Local));

                if (item.TryGetProperty("end", out var endEl) &&
                    endEl.TryGetProperty("date", out var edEl) &&
                    DateTime.TryParseExact(edEl.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var localEnd))
                {
                    endUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(localEnd, DateTimeKind.Local));
                }
                else
                {
                    endUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(localStart.AddDays(1), DateTimeKind.Local));
                }
            }
            else
            {
                continue;
            }

            if (endUtc <= startUtc) endUtc = allDay ? startUtc.AddDays(1) : startUtc.AddMinutes(30);

            string id = item.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? Guid.NewGuid().ToString("N")[..8] : Guid.NewGuid().ToString("N")[..8];
            string title = item.TryGetProperty("summary", out var sumEl) ? sumEl.GetString() ?? "(タイトルなし)" : "(タイトルなし)";
            if (string.IsNullOrWhiteSpace(title)) title = "(タイトルなし)";
            string location = item.TryGetProperty("location", out var locEl) ? locEl.GetString() ?? "" : "";
            string description = item.TryGetProperty("description", out var descEl) ? descEl.GetString() ?? "" : "";
            if (description.Length > 280) description = description[..280] + "…";

            results.Add(new CalendarEventDto(
                Id: $"gcal:{calendarId}:{id}",
                CalendarId: calendarId,
                CalendarName: calendarName,
                Color: string.IsNullOrWhiteSpace(color) ? "#38bdf8" : color,
                Title: title.Trim(),
                StartUtc: startUtc,
                EndUtc: endUtc,
                AllDay: allDay,
                Location: location.Trim(),
                Description: description.Trim()
            ));
        }

        return results;
    }

    public static (bool ok, string clientId, string clientSecret, string? redirectUri) ParseGoogleClientSecretJson(string jsonText)
    {
        if (string.IsNullOrWhiteSpace(jsonText)) return (false, "", "", null);
        try
        {
            using var doc = JsonDocument.Parse(jsonText);
            var root = doc.RootElement;
            JsonElement node = root;
            if (root.TryGetProperty("installed", out var inst) && inst.ValueKind == JsonValueKind.Object)
                node = inst;
            else if (root.TryGetProperty("web", out var web) && web.ValueKind == JsonValueKind.Object)
                node = web;

            string cid = node.TryGetProperty("client_id", out var cidEl) ? cidEl.GetString() ?? "" : "";
            string csec = node.TryGetProperty("client_secret", out var csEl) ? csEl.GetString() ?? "" : "";
            string? redir = null;
            if (node.TryGetProperty("redirect_uris", out var rArr) && rArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var r in rArr.EnumerateArray())
                {
                    string? s = r.GetString();
                    if (!string.IsNullOrWhiteSpace(s) && s.Contains("localhost", StringComparison.OrdinalIgnoreCase))
                    {
                        redir = s;
                        break;
                    }
                }
            }
            return (!string.IsNullOrWhiteSpace(cid) && !string.IsNullOrWhiteSpace(csec), cid.Trim(), csec.Trim(), redir);
        }
        catch
        {
            return (false, "", "", null);
        }
    }

    private static string ExtractGoogleError(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("error_description", out var desc))
                return desc.GetString() ?? body;
            if (doc.RootElement.TryGetProperty("error", out var err))
            {
                if (err.ValueKind == JsonValueKind.Object && err.TryGetProperty("message", out var msg))
                    return msg.GetString() ?? body;
                if (err.ValueKind == JsonValueKind.String)
                    return err.GetString() ?? body;
            }
        }
        catch { }
        return body.Length > 160 ? body[..160] : body;
    }

    private GoogleOAuthTokenState? LoadToken()
    {
        try
        {
            if (!File.Exists(_tokenPath)) return null;
            string json = File.ReadAllText(_tokenPath, Encoding.UTF8);
            return JsonSerializer.Deserialize<GoogleOAuthTokenState>(json);
        }
        catch { return null; }
    }

    private void SaveToken(GoogleOAuthTokenState token)
    {
        try
        {
            string? dir = Path.GetDirectoryName(_tokenPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(_tokenPath, JsonSerializer.Serialize(token), Encoding.UTF8);
        }
        catch { }
    }

    private sealed class GoogleOAuthTokenState
    {
        public string AccessToken { get; set; } = string.Empty;
        public string RefreshToken { get; set; } = string.Empty;
        public DateTime ExpiresAtUtc { get; set; } = DateTime.MinValue;
        public string? Email { get; set; }
    }

    /// <summary>
    /// Rejects non-HTTPS, localhost, link-local (169.254.0.0/16), and RFC 1918 / RFC 6598 private hosts to prevent SSRF.
    /// </summary>
    public static async Task<bool> IsSafeExternalFeedUrlAsync(string url, CancellationToken ct)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
        if (!string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase)) return false;
        if (string.IsNullOrWhiteSpace(uri.Host)) return false;
        if (uri.IsLoopback || string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase))
            return false;

        static bool IsRestrictedIp(System.Net.IPAddress ip)
        {
            if (PinAuthService.IsPrivateOrLocalIp(ip)) return true;
            if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
            if (ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork)
            {
                byte[] b = ip.GetAddressBytes();
                if (b[0] == 0) return true;                          // 0.0.0.0/8
                if (b[0] == 169 && b[1] == 254) return true;         // 169.254.0.0/16 link-local / cloud metadata
            }
            return false;
        }

        string host = uri.Host.Trim('[', ']');
        if (System.Net.IPAddress.TryParse(host, out var literalIp))
            return !IsRestrictedIp(literalIp);

        try
        {
            var addrs = await System.Net.Dns.GetHostAddressesAsync(host, ct);
            if (addrs.Length == 0) return false;
            return addrs.All(ip => !IsRestrictedIp(ip));
        }
        catch
        {
            return false;
        }
    }

    public async Task<(bool ok, int eventCount, string message)> TestFeedAsync(string icsUrl)
    {
        if (string.IsNullOrWhiteSpace(icsUrl))
            return (false, 0, "iCal URL を入力してください");

        try
        {
            string trimmed = icsUrl.Trim();
            if (!trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                return (false, 0, "https:// で始まる Google カレンダーの iCal URL を入力してください");
            if (!await IsSafeExternalFeedUrlAsync(trimmed, CancellationToken.None))
                return (false, 0, "ローカルまたはプライベートネットワークの URL は指定できません");

            string text = await _http.GetStringAsync(trimmed);
            if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase))
                return (false, 0, "有効な iCalendar (.ics) データではありません");

            DateTime start = DateTime.UtcNow.AddDays(-1);
            DateTime end = DateTime.UtcNow.AddDays(30);
            var events = ParseIcsEvents(text, "test", "Test", "#38bdf8", start, end);
            return (true, events.Count, $"接続成功！（今後30日間の予定: {events.Count}件）");
        }
        catch (Exception ex)
        {
            return (false, 0, $"取得に失敗しました: {ex.Message}");
        }
    }

    private async Task CheckUpcomingRemindersAsync(CalendarSettings cfg, CancellationToken ct)
    {
        int leadMin = Math.Clamp(cfg.ReminderMinutesBefore, 0, 120);
        if (leadMin <= 0) return;

        DateTime nowUtc = DateTime.UtcNow;
        foreach (var ev in _latest.Events)
        {
            if (ev.AllDay) continue;
            double minsUntil = (ev.StartUtc - nowUtc).TotalMinutes;
            if (minsUntil >= -0.5 && minsUntil <= leadMin)
            {
                string key = $"{ev.Id}:{ev.StartUtc:yyyyMMddHHmm}";
                if (_notifiedEventKeys.Add(key))
                {
                    var reminder = new CalendarReminderDto(
                        Id: Guid.NewGuid().ToString("N")[..8],
                        EventId: ev.Id,
                        Title: ev.Title,
                        CalendarName: ev.CalendarName,
                        Color: ev.Color,
                        StartUtc: ev.StartUtc,
                        MinutesUntilStart: Math.Max(0, (int)Math.Ceiling(minsUntil)),
                        Location: ev.Location
                    );
                    await _hub.BroadcastAsync("calendar:reminder", reminder, ct);
                }
            }
        }

        // Prevent unbounded growth over weeks
        if (_notifiedEventKeys.Count > 500)
            _notifiedEventKeys.Clear();
    }

    public static List<CalendarEventDto> ParseIcsEvents(
        string icsContent,
        string calendarId,
        string calendarName,
        string color,
        DateTime windowStartUtc,
        DateTime windowEndUtc)
    {
        var results = new List<CalendarEventDto>();
        if (string.IsNullOrWhiteSpace(icsContent)) return results;

        // 1. Unfold RFC 5545 folded lines (CRLF/LF followed by space or tab)
        var rawLines = icsContent.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var lines = new List<string>(rawLines.Length);
        foreach (string raw in rawLines)
        {
            if ((raw.StartsWith(' ') || raw.StartsWith('\t')) && lines.Count > 0)
            {
                lines[^1] += raw[1..];
            }
            else if (!string.IsNullOrEmpty(raw))
            {
                lines.Add(raw);
            }
        }

        // 2. Collect VEVENT blocks (track RECURRENCE-ID overrides so recurring masters don't duplicate moved instances)
        var blocks = new List<Dictionary<string, List<(string paramsPart, string value)>>>();
        Dictionary<string, List<(string paramsPart, string value)>>? cur = null;

        foreach (string line in lines)
        {
            if (line.Equals("BEGIN:VEVENT", StringComparison.OrdinalIgnoreCase))
            {
                cur = new Dictionary<string, List<(string, string)>>(StringComparer.OrdinalIgnoreCase);
                continue;
            }
            if (line.Equals("END:VEVENT", StringComparison.OrdinalIgnoreCase))
            {
                if (cur is not null) blocks.Add(cur);
                cur = null;
                continue;
            }
            if (cur is null) continue;

            int colonIdx = FindUnquotedColon(line);
            if (colonIdx <= 0) continue;

            string left = line[..colonIdx];
            string value = line[(colonIdx + 1)..];
            int semiIdx = left.IndexOf(';');
            string propName = semiIdx >= 0 ? left[..semiIdx].Trim() : left.Trim();
            string paramsPart = semiIdx >= 0 ? left[(semiIdx + 1)..] : string.Empty;

            if (!cur.TryGetValue(propName, out var list))
            {
                list = new List<(string, string)>();
                cur[propName] = list;
            }
            list.Add((paramsPart, value));
        }

        // Track overridden recurrence instances by UID + StartUtc
        var recurrenceOverrides = new HashSet<string>(StringComparer.Ordinal);
        foreach (var b in blocks)
        {
            if (b.TryGetValue("UID", out var uids) && b.TryGetValue("RECURRENCE-ID", out var recIds))
            {
                string uid = uids[0].value.Trim();
                if (TryParseIcsDateTime(recIds[0].paramsPart, recIds[0].value, out var recUtc, out _))
                    recurrenceOverrides.Add($"{uid}|{recUtc:yyyyMMddHHmm}");
            }
        }

        // 3. Parse each VEVENT & expand RRULE if present
        foreach (var b in blocks)
        {
            if (b.TryGetValue("STATUS", out var st) &&
                st[0].value.Trim().Equals("CANCELLED", StringComparison.OrdinalIgnoreCase))
                continue;

            if (!b.TryGetValue("DTSTART", out var starts) || starts.Count == 0)
                continue;

            if (!TryParseIcsDateTime(starts[0].paramsPart, starts[0].value, out DateTime dtStartUtc, out bool allDay))
                continue;

            DateTime dtEndUtc;
            if (b.TryGetValue("DTEND", out var ends) && ends.Count > 0 &&
                TryParseIcsDateTime(ends[0].paramsPart, ends[0].value, out DateTime parsedEnd, out _))
            {
                dtEndUtc = parsedEnd > dtStartUtc ? parsedEnd : (allDay ? dtStartUtc.AddDays(1) : dtStartUtc.AddHours(1));
            }
            else if (b.TryGetValue("DURATION", out var durs) && durs.Count > 0 &&
                     TryParseIsoDuration(durs[0].value, out TimeSpan span))
            {
                dtEndUtc = dtStartUtc.Add(span);
            }
            else
            {
                dtEndUtc = allDay ? dtStartUtc.AddDays(1) : dtStartUtc.AddHours(1);
            }

            TimeSpan duration = dtEndUtc - dtStartUtc;
            string uid = b.TryGetValue("UID", out var u) ? u[0].value.Trim() : Guid.NewGuid().ToString("N")[..8];
            string title = b.TryGetValue("SUMMARY", out var s) ? UnescapeIcsText(s[0].value) : "(タイトルなし)";
            string location = b.TryGetValue("LOCATION", out var loc) ? UnescapeIcsText(loc[0].value) : string.Empty;
            string desc = b.TryGetValue("DESCRIPTION", out var d) ? UnescapeIcsText(d[0].value) : string.Empty;
            if (desc.Length > 280) desc = desc[..280] + "…";

            // Collect EXDATE exclusions
            var exDates = new HashSet<string>(StringComparer.Ordinal);
            if (b.TryGetValue("EXDATE", out var exList))
            {
                foreach (var (exParams, exVal) in exList)
                {
                    foreach (string part in exVal.Split(',', StringSplitOptions.RemoveEmptyEntries))
                    {
                        if (TryParseIcsDateTime(exParams, part.Trim(), out DateTime exUtc, out _))
                            exDates.Add(exUtc.ToString("yyyyMMddHHmm"));
                    }
                }
            }

            if (b.TryGetValue("RRULE", out var rrules) && rrules.Count > 0)
            {
                var occurrences = ExpandRrule(dtStartUtc, allDay, rrules[0].value, windowStartUtc, windowEndUtc);
                foreach (DateTime occStartUtc in occurrences)
                {
                    string occKey = occStartUtc.ToString("yyyyMMddHHmm");
                    if (exDates.Contains(occKey) || recurrenceOverrides.Contains($"{uid}|{occKey}"))
                        continue;

                    DateTime occEndUtc = occStartUtc.Add(duration);
                    if (occEndUtc >= windowStartUtc && occStartUtc <= windowEndUtc)
                    {
                        results.Add(new CalendarEventDto(
                            Id: $"{calendarId}:{uid}:{occKey}",
                            CalendarId: calendarId,
                            CalendarName: calendarName,
                            Color: color,
                            Title: title,
                            StartUtc: occStartUtc,
                            EndUtc: occEndUtc,
                            AllDay: allDay,
                            Location: location,
                            Description: desc
                        ));
                    }
                }
            }
            else
            {
                if (dtEndUtc >= windowStartUtc && dtStartUtc <= windowEndUtc)
                {
                    results.Add(new CalendarEventDto(
                        Id: $"{calendarId}:{uid}:{dtStartUtc:yyyyMMddHHmm}",
                        CalendarId: calendarId,
                        CalendarName: calendarName,
                        Color: color,
                        Title: title,
                        StartUtc: dtStartUtc,
                        EndUtc: dtEndUtc,
                        AllDay: allDay,
                        Location: location,
                        Description: desc
                    ));
                }
            }
        }

        return results;
    }

    private static List<DateTime> ExpandRrule(
        DateTime dtStartUtc,
        bool allDay,
        string rruleRaw,
        DateTime windowStartUtc,
        DateTime windowEndUtc)
    {
        var list = new List<DateTime>();
        var parts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string seg in rruleRaw.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            int eq = seg.IndexOf('=');
            if (eq > 0)
                parts[seg[..eq].Trim()] = seg[(eq + 1)..].Trim();
        }

        if (!parts.TryGetValue("FREQ", out string? freq)) return list;
        int interval = parts.TryGetValue("INTERVAL", out string? iv) && int.TryParse(iv, out int parsedIv) && parsedIv > 0 ? parsedIv : 1;
        int? count = parts.TryGetValue("COUNT", out string? cnt) && int.TryParse(cnt, out int parsedCnt) && parsedCnt > 0 ? parsedCnt : null;
        DateTime? untilUtc = null;
        if (parts.TryGetValue("UNTIL", out string? untilStr) && TryParseIcsDateTime(string.Empty, untilStr, out DateTime uUtc, out _))
            untilUtc = uUtc;

        DateTime effectiveEnd = untilUtc.HasValue && untilUtc.Value < windowEndUtc ? untilUtc.Value : windowEndUtc;
        if (dtStartUtc > effectiveEnd) return list;

        var byDays = new HashSet<DayOfWeek>();
        if (parts.TryGetValue("BYDAY", out string? byDayStr))
        {
            foreach (string token in byDayStr.Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                string code = token.Length >= 2 ? token[^2..] : token;
                if (TryParseIcsDayOfWeek(code, out var dow))
                    byDays.Add(dow);
            }
        }

        // Convert to local time for calendar-accurate day/week/month stepping
        DateTime curLocal = allDay ? dtStartUtc.ToLocalTime().Date : dtStartUtc.ToLocalTime();
        DateTime effectiveEndLocal = effectiveEnd.ToLocalTime();
        DateTime windowStartLocal = windowStartUtc.ToLocalTime().AddDays(-1);

        int generated = 0;
        const int maxSafetyIterations = 4000;

        if (freq.Equals("WEEKLY", StringComparison.OrdinalIgnoreCase) && byDays.Count > 0)
        {
            // Step week-by-week from start week Sunday/Monday
            DateTime weekBase = curLocal.Date.AddDays(-(int)curLocal.DayOfWeek);
            TimeSpan timeOfDay = curLocal.TimeOfDay;
            for (int iter = 0; iter < maxSafetyIterations; iter++)
            {
                if (weekBase > effectiveEndLocal.Date) break;
                for (int d = 0; d < 7; d++)
                {
                    DateTime candidateLocal = weekBase.AddDays(d).Add(timeOfDay);
                    if (candidateLocal < curLocal) continue;
                    if (!byDays.Contains(candidateLocal.DayOfWeek)) continue;
                    if (candidateLocal > effectiveEndLocal) return list;

                    generated++;
                    if (candidateLocal >= windowStartLocal)
                        list.Add(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(candidateLocal, DateTimeKind.Local)));
                    if (count.HasValue && generated >= count.Value) return list;
                }
                weekBase = weekBase.AddDays(7 * interval);
            }
            return list;
        }

        for (int iter = 0; iter < maxSafetyIterations; iter++)
        {
            if (curLocal > effectiveEndLocal) break;

            generated++;
            if (curLocal >= windowStartLocal)
                list.Add(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(curLocal, DateTimeKind.Local)));

            if (count.HasValue && generated >= count.Value) break;

            curLocal = freq.ToUpperInvariant() switch
            {
                "DAILY" => curLocal.AddDays(interval),
                "WEEKLY" => curLocal.AddDays(7 * interval),
                "MONTHLY" => curLocal.AddMonths(interval),
                "YEARLY" => curLocal.AddYears(interval),
                _ => effectiveEndLocal.AddDays(1)
            };
        }

        return list;
    }

    private static bool TryParseIcsDateTime(string paramsPart, string value, out DateTime utc, out bool allDay)
    {
        utc = DateTime.MinValue;
        allDay = false;
        string v = value.Trim();
        if (string.IsNullOrEmpty(v)) return false;

        // Date-only (All-day): YYYYMMDD
        if (v.Length == 8 && DateTime.TryParseExact(v, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime dateOnly))
        {
            allDay = true;
            utc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(dateOnly, DateTimeKind.Local));
            return true;
        }

        // UTC timestamp: YYYYMMDDTHHMMSSZ
        if (v.EndsWith('Z') && DateTime.TryParseExact(v, "yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out DateTime zDt))
        {
            utc = DateTime.SpecifyKind(zDt, DateTimeKind.Utc);
            return true;
        }

        // Floating or TZID timestamp: YYYYMMDDTHHMMSS
        if (DateTime.TryParseExact(v, "yyyyMMdd'T'HHmmss", CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime localDt))
        {
            TimeZoneInfo tz = TimeZoneInfo.Local;
            var tzMatch = Regex.Match(paramsPart, @"TZID=([^;]+)", RegexOptions.IgnoreCase);
            if (tzMatch.Success)
            {
                string tzId = tzMatch.Groups[1].Value.Trim().Trim('"');
                if (TimeZoneInfo.TryFindSystemTimeZoneById(tzId, out var resolved))
                    tz = resolved;
            }
            utc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(localDt, DateTimeKind.Unspecified), tz);
            return true;
        }

        return false;
    }

    private static bool TryParseIsoDuration(string value, out TimeSpan span)
    {
        span = TimeSpan.Zero;
        var m = Regex.Match(value.Trim(), @"^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$", RegexOptions.IgnoreCase);
        if (!m.Success) return false;
        int weeks = m.Groups[1].Success ? int.Parse(m.Groups[1].Value) : 0;
        int days = m.Groups[2].Success ? int.Parse(m.Groups[2].Value) : 0;
        int hours = m.Groups[3].Success ? int.Parse(m.Groups[3].Value) : 0;
        int mins = m.Groups[4].Success ? int.Parse(m.Groups[4].Value) : 0;
        int secs = m.Groups[5].Success ? int.Parse(m.Groups[5].Value) : 0;
        span = new TimeSpan(weeks * 7 + days, hours, mins, secs);
        return span > TimeSpan.Zero;
    }

    private static bool TryParseIcsDayOfWeek(string code, out DayOfWeek dow)
    {
        switch (code.ToUpperInvariant())
        {
            case "SU": dow = DayOfWeek.Sunday; return true;
            case "MO": dow = DayOfWeek.Monday; return true;
            case "TU": dow = DayOfWeek.Tuesday; return true;
            case "WE": dow = DayOfWeek.Wednesday; return true;
            case "TH": dow = DayOfWeek.Thursday; return true;
            case "FR": dow = DayOfWeek.Friday; return true;
            case "SA": dow = DayOfWeek.Saturday; return true;
            default: dow = DayOfWeek.Monday; return false;
        }
    }

    private static int FindUnquotedColon(string line)
    {
        bool inQuotes = false;
        for (int i = 0; i < line.Length; i++)
        {
            char c = line[i];
            if (c == '"') inQuotes = !inQuotes;
            else if (c == ':' && !inQuotes) return i;
        }
        return -1;
    }

    private static string UnescapeIcsText(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return string.Empty;
        return raw
            .Replace("\\n", "\n")
            .Replace("\\N", "\n")
            .Replace("\\,", ",")
            .Replace("\\;", ";")
            .Replace("\\\\", "\\")
            .Trim();
    }

    private List<CalendarEventDto> LoadCachedEvents()
    {
        try
        {
            if (!File.Exists(_cachePath)) return [];
            string json = File.ReadAllText(_cachePath, Encoding.UTF8);
            return JsonSerializer.Deserialize<List<CalendarEventDto>>(json) ?? [];
        }
        catch { return []; }
    }

    private void SaveCachedEvents(List<CalendarEventDto> events)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_cachePath)!);
            File.WriteAllText(_cachePath, JsonSerializer.Serialize(events), Encoding.UTF8);
        }
        catch { }
    }

    public override void Dispose()
    {
        _http.Dispose();
        _syncLock.Dispose();
        base.Dispose();
    }
}
