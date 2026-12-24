using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;
using IpadPcServer.Models;
using IpadPcServer.Native;
using IpadPcServer.Services;
using Microsoft.Extensions.FileProviders;

static string ResolveWebRootPath()
{
    string[] candidates =
    [
        Path.Combine(Directory.GetCurrentDirectory(), "server", "wwwroot"),
        Path.Combine(AppContext.BaseDirectory, "wwwroot"),
        Path.Combine(Directory.GetCurrentDirectory(), "wwwroot")
    ];
    foreach (string path in candidates)
    {
        if (Directory.Exists(path) && File.Exists(Path.Combine(path, "index.html")))
            return path;
    }
    return Path.Combine(AppContext.BaseDirectory, "wwwroot");
}

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    WebRootPath = ResolveWebRootPath()
});

var configStore = new ConfigStore(AppContext.BaseDirectory);
var initialConfig = configStore.GetSnapshot();
int listenPort = int.TryParse(Environment.GetEnvironmentVariable("IPADPC_PORT"), out int envPort)
    ? envPort
    : initialConfig.Port;

bool enableTray = !args.Contains("--no-tray", StringComparer.OrdinalIgnoreCase) && Environment.UserInteractive;
bool isRestarting = args.Contains("--restarting", StringComparer.OrdinalIgnoreCase);

Mutex? singleInstanceMutex = null;
bool ownsSingleInstanceMutex = false;
if (enableTray)
{
    string mutexName = $"Local\\PCDeck_SingleInstance_{listenPort}";
    try
    {
        singleInstanceMutex = new Mutex(initiallyOwned: true, mutexName, out bool createdNew);
        if (createdNew)
        {
            ownsSingleInstanceMutex = true;
        }
        else
        {
            int waitMs = isRestarting ? 5000 : 1200;
            try
            {
                ownsSingleInstanceMutex = singleInstanceMutex.WaitOne(waitMs);
            }
            catch (AbandonedMutexException)
            {
                ownsSingleInstanceMutex = true;
            }
        }
    }
    catch (UnauthorizedAccessException)
    {
        ownsSingleInstanceMutex = false;
    }

    if (!ownsSingleInstanceMutex)
    {
        singleInstanceMutex?.Dispose();
        TrayHost.BringExistingWindowToFront(listenPort);
        return;
    }
}

builder.WebHost.UseUrls($"http://0.0.0.0:{listenPort}");

builder.Services.AddSingleton(configStore);
builder.Services.AddSingleton(new WidgetPluginService(AppContext.BaseDirectory));
builder.Services.AddSingleton<PinAuthService>();
builder.Services.AddSingleton<RealtimeHub>();
builder.Services.AddSingleton<AudioService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AudioService>());
builder.Services.AddSingleton<MediaService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<MediaService>());
builder.Services.AddSingleton<SystemMonitorService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SystemMonitorService>());
builder.Services.AddSingleton<ObsWebSocketService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ObsWebSocketService>());
builder.Services.AddSingleton<GameModeService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<GameModeService>());
builder.Services.AddSingleton(sp => new GameHubService(
    sp.GetRequiredService<ConfigStore>(),
    sp.GetRequiredService<GameModeService>(),
    sp.GetRequiredService<AudioService>(),
    sp.GetRequiredService<MediaService>(),
    AppContext.BaseDirectory));
builder.Services.AddHostedService(sp => sp.GetRequiredService<GameHubService>());
builder.Services.AddSingleton<WindowManagerService>();
builder.Services.AddSingleton<MonitorControlService>();
builder.Services.AddSingleton<DiscordScreenShareAutomation>();
builder.Services.AddSingleton<DiscordDualService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<DiscordDualService>());
builder.Services.AddSingleton<AfkModeService>();
builder.Services.AddSingleton<LauncherService>();
builder.Services.AddSingleton<GoogleCalendarService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<GoogleCalendarService>());
builder.Services.AddSingleton<TimerService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<TimerService>());
builder.Services.AddSingleton<AppUpdateService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AppUpdateService>());
builder.Services.AddHostedService<PowerResumeHostedService>();
builder.Services.AddHostedService<MemoryTrimService>();

builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
        policy.SetIsOriginAllowed(PinAuthService.IsAllowedLocalOrigin)
        .AllowAnyHeader()
        .AllowAnyMethod()
        .AllowCredentials());
});

var app = builder.Build();
app.UseCors();
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(20) });

// Cross-site / WebSocket Origin guard + optional LAN PIN / QR token auth gate (localhost is always trusted)
app.Use(async (ctx, next) =>
{
    string path = ctx.Request.Path.Value ?? string.Empty;
    bool isWs = path.Equals("/ws", StringComparison.OrdinalIgnoreCase);
    bool isApi = path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase);
    bool isProtected = isApi || isWs || path.StartsWith("/uploads/", StringComparison.OrdinalIgnoreCase);

    if (isProtected)
    {
        bool isStateChanging = ctx.Request.Method is not ("GET" or "HEAD" or "OPTIONS");
        string? origin = ctx.Request.Headers.Origin.FirstOrDefault();
        if (!string.IsNullOrEmpty(origin) && (isWs || isStateChanging) && !PinAuthService.IsAllowedLocalOrigin(origin))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            ctx.Response.ContentType = "application/json; charset=utf-8";
            await ctx.Response.WriteAsync("{\"ok\":false,\"message\":\"許可されていない Origin からのリクエストです\"}");
            return;
        }

        string? fetchSite = ctx.Request.Headers["Sec-Fetch-Site"].FirstOrDefault();
        if ((isWs || isStateChanging) && string.Equals(fetchSite, "cross-site", StringComparison.OrdinalIgnoreCase))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            ctx.Response.ContentType = "application/json; charset=utf-8";
            await ctx.Response.WriteAsync("{\"ok\":false,\"message\":\"クロスサイトリクエストは拒否されました\"}");
            return;
        }

        bool isAuthEndpoint =
            path.Equals("/api/auth/status", StringComparison.OrdinalIgnoreCase) ||
            path.Equals("/api/auth/verify", StringComparison.OrdinalIgnoreCase) ||
            path.Equals("/api/auth/logout", StringComparison.OrdinalIgnoreCase) ||
            path.Equals("/api/calendar/oauth/callback", StringComparison.OrdinalIgnoreCase);

        if (!isAuthEndpoint)
        {
            var pinAuth = ctx.RequestServices.GetRequiredService<PinAuthService>();
            var sec = configStore.GetSnapshot().Security;
            if (!pinAuth.IsRequestAuthorized(ctx, sec))
            {
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                ctx.Response.ContentType = "application/json; charset=utf-8";
                await ctx.Response.WriteAsync("{\"ok\":false,\"authRequired\":true,\"message\":\"PIN認証が必要です\"}");
                return;
            }
        }
    }

    await next();
});

// Serve uploaded launcher artwork with safe headers
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(configStore.UploadsDir),
    RequestPath = "/uploads",
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        ctx.Context.Response.Headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
    }
});

// Ensure index.html & PWA manifest are never stale-cached by iPad Safari/PWA
app.Use(async (ctx, next) =>
{
    string p = ctx.Request.Path.Value ?? string.Empty;
    if (p == "/" || p.EndsWith(".html", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".webmanifest", StringComparison.OrdinalIgnoreCase))
    {
        ctx.Response.OnStarting(() =>
        {
            ctx.Response.Headers.CacheControl = "no-cache, no-store, must-revalidate";
            ctx.Response.Headers.Pragma = "no-cache";
            ctx.Response.Headers.Expires = "0";
            return Task.CompletedTask;
        });
    }
    await next();
});

// Serve built React PWA from wwwroot
app.UseDefaultFiles();
app.UseStaticFiles();

// Helper to resolve LAN IPv4 addresses for iPad QR code
static List<string> GetLanIpAddresses()
{
    var ips = new List<string>();
    try
    {
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up) continue;
            if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            if (nic.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) ||
                nic.Description.Contains("WSL", StringComparison.OrdinalIgnoreCase) ||
                nic.Description.Contains("Hyper-V", StringComparison.OrdinalIgnoreCase))
                continue;

            foreach (var ua in nic.GetIPProperties().UnicastAddresses)
            {
                if (ua.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ua.Address))
                    ips.Add(ua.Address.ToString());
            }
        }
    }
    catch { }

    static int IpPriority(string ip)
    {
        if (ip.StartsWith("192.168.")) return 0;
        if (ip.StartsWith("10.")) return 1;
        if (ip.StartsWith("172.")) return 2;
        return 3; // e.g. Tailscale 100.x.x.x
    }

    return ips.Distinct().OrderBy(IpPriority).ThenBy(ip => ip).ToList();
}

static (string? macAddress, string? broadcastAddress) GetPrimaryNetworkWolInfo()
{
    try
    {
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up) continue;
            if (nic.NetworkInterfaceType is not (NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211)) continue;
            if (nic.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) ||
                nic.Description.Contains("WSL", StringComparison.OrdinalIgnoreCase) ||
                nic.Description.Contains("Hyper-V", StringComparison.OrdinalIgnoreCase))
                continue;

            var macBytes = nic.GetPhysicalAddress().GetAddressBytes();
            if (macBytes.Length != 6) continue;

            foreach (var ua in nic.GetIPProperties().UnicastAddresses)
            {
                if (ua.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ua.Address)) continue;
                string ipStr = ua.Address.ToString();
                if (!ipStr.StartsWith("192.168.") && !ipStr.StartsWith("10.") && !ipStr.StartsWith("172.")) continue;

                string mac = string.Join(":", macBytes.Select(b => b.ToString("X2")));
                byte[] ipBytes = ua.Address.GetAddressBytes();
                byte[] maskBytes = ua.IPv4Mask?.GetAddressBytes() ?? [255, 255, 255, 0];
                byte[] bcastBytes = new byte[4];
                for (int i = 0; i < 4; i++)
                    bcastBytes[i] = (byte)(ipBytes[i] | ~maskBytes[i]);
                return (mac, new IPAddress(bcastBytes).ToString());
            }
        }
    }
    catch { }
    return (null, null);
}

static object BuildBootstrap(
    ConfigStore cfg,
    AudioService audio,
    SystemMonitorService sys,
    MediaService media,
    ObsWebSocketService obs,
    GameModeService game,
    DiscordDualService discord,
    AfkModeService afk,
    GoogleCalendarService calendar,
    TimerService timers,
    AppUpdateService updater,
    int port,
    bool isLocal)
{
    var config = cfg.GetSnapshot();
    var safeConfig = PinAuthService.SanitizeConfig(config);
    var lanIps = GetLanIpAddresses();
    string primaryIp = lanIps.FirstOrDefault() ?? "127.0.0.1";
    var (mac, bcast) = GetPrimaryNetworkWolInfo();
    return new
    {
        audio = audio.GetSnapshot(),
        system = sys.GetSnapshot(),
        media = media.GetSnapshot(),
        obs = obs.GetSnapshot(),
        game = game.GetSnapshot(),
        discord = discord.GetSnapshot(),
        afk = afk.GetSnapshot(),
        calendar = calendar.GetSnapshot(),
        timers = timers.GetSnapshot(),
        update = updater.GetStatus(),
        config = safeConfig,
        serverInfo = new
        {
            version = TrayHost.GetAppVersion(),
            port,
            primaryLanUrl = $"http://{primaryIp}:{port}",
            lanUrls = lanIps.Select(ip => $"http://{ip}:{port}").ToList(),
            machineName = Environment.MachineName,
            macAddress = mac,
            broadcastAddress = bcast,
            qrToken = isLocal && config.Security.PinEnabled && !string.IsNullOrEmpty(config.Security.AccessToken)
                ? config.Security.AccessToken
                : null
        }
    };
}

// ---------- WebSocket Endpoint (/ws) ----------
app.Map("/ws", async (
    HttpContext ctx,
    RealtimeHub hub,
    ConfigStore cfg,
    AudioService audio,
    SystemMonitorService sys,
    MediaService media,
    ObsWebSocketService obs,
    GameModeService game,
    DiscordDualService discord,
    AfkModeService afk,
    GoogleCalendarService calendar,
    TimerService timers,
    AppUpdateService updater) =>
{
    if (!ctx.WebSockets.IsWebSocketRequest)
    {
        ctx.Response.StatusCode = 400;
        return;
    }

    using var ws = await ctx.WebSockets.AcceptWebSocketAsync();
    string clientId = hub.Register(ws);

    try
    {
        await hub.SendToAsync(clientId, "snapshot", BuildBootstrap(cfg, audio, sys, media, obs, game, discord, afk, calendar, timers, updater, listenPort, PinAuthService.IsLoopback(ctx)));

        var buffer = new byte[4096];
        using var frameBuf = new MemoryStream();
        while (ws.State == WebSocketState.Open)
        {
            frameBuf.SetLength(0);
            WebSocketReceiveResult res;
            bool tooLarge = false;
            do
            {
                res = await ws.ReceiveAsync(buffer, ctx.RequestAborted);
                if (res.MessageType == WebSocketMessageType.Close)
                {
                    await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "closed", CancellationToken.None);
                    break;
                }
                if (res.MessageType == WebSocketMessageType.Text)
                {
                    if (frameBuf.Length + res.Count <= 256 * 1024)
                        frameBuf.Write(buffer, 0, res.Count);
                    else
                        tooLarge = true;
                }
            } while (!res.EndOfMessage && ws.State == WebSocketState.Open);

            if (res.MessageType == WebSocketMessageType.Close) break;
            if (res.MessageType != WebSocketMessageType.Text || tooLarge || frameBuf.Length == 0) continue;

            try
            {
                string msg = Encoding.UTF8.GetString(frameBuf.GetBuffer(), 0, (int)frameBuf.Length);
                using var doc = JsonDocument.Parse(msg);
                string type = doc.RootElement.GetProperty("type").GetString() ?? string.Empty;
                var d = doc.RootElement.TryGetProperty("data", out var dataEl) ? dataEl : default;

                switch (type)
                {
                    case "audio:setDeviceVolume":
                        audio.EnqueueDeviceVolume(d.GetProperty("deviceId").GetString() ?? "", d.GetProperty("volume").GetInt32(), clientId);
                        break;
                    case "audio:setDeviceMute":
                        audio.SetDeviceMute(d.GetProperty("deviceId").GetString() ?? "", d.GetProperty("muted").GetBoolean(), clientId);
                        break;
                    case "audio:setDefaultDevice":
                        audio.SetDefaultOutputDevice(d.GetProperty("deviceId").GetString() ?? "", clientId);
                        break;
                    case "audio:setMicVolume":
                        audio.EnqueueMicVolume(d.GetProperty("volume").GetInt32(), clientId);
                        break;
                    case "audio:setMicMute":
                        audio.SetMicMute(d.GetProperty("muted").GetBoolean(), clientId);
                        break;
                    case "audio:setSessionVolume":
                        audio.EnqueueSessionVolume(d.GetProperty("key").GetString() ?? "", d.GetProperty("volume").GetInt32(), clientId);
                        break;
                    case "audio:setSessionMute":
                        audio.SetSessionMute(d.GetProperty("key").GetString() ?? "", d.GetProperty("muted").GetBoolean(), clientId);
                        break;
                    case "audio:setSessionOutput":
                        audio.SetSessionOutputDevice(
                            d.GetProperty("key").GetString() ?? "",
                            d.TryGetProperty("deviceId", out var devEl) ? devEl.GetString() : null,
                            clientId
                        );
                        break;
                    case "discord:mute":
                        _ = discord.ToggleMuteAsync(d.GetProperty("variant").GetString() ?? "normal", clientId);
                        break;
                    case "discord:deafen":
                        _ = discord.ToggleDeafenAsync(d.GetProperty("variant").GetString() ?? "normal", clientId);
                        break;
                    case "discord:userVoice":
                        discord.EnqueueUserVoiceSettings(
                            d.GetProperty("variant").GetString() ?? "normal",
                            d.GetProperty("userId").GetString() ?? "",
                            d.TryGetProperty("volume", out var vEl) && vEl.ValueKind == JsonValueKind.Number ? vEl.GetInt32() : null,
                            d.TryGetProperty("localMute", out var mEl) && mEl.ValueKind is JsonValueKind.True or JsonValueKind.False ? mEl.GetBoolean() : null,
                            clientId
                        );
                        break;
                    case "discord:leaveVc":
                        _ = discord.SelectVoiceChannelAsync(d.GetProperty("variant").GetString() ?? "normal", null, clientId);
                        break;
                    case "discord:joinVc":
                        // Never exclude caller on joinVc so the tapping iPad immediately receives real member list & guild state!
                        _ = discord.SelectVoiceChannelAsync(
                            d.GetProperty("variant").GetString() ?? "normal",
                            d.GetProperty("channelId").GetString(),
                            excludeClientId: null
                        );
                        break;
                    case "afk:toggle":
                        _ = afk.ToggleAsync();
                        break;
                    case "timer:create":
                        timers.CreateTimer(
                            label: d.TryGetProperty("label", out var tl) ? (tl.GetString() ?? "") : "",
                            mode: d.TryGetProperty("mode", out var tm) ? (tm.GetString() ?? "countdown") : "countdown",
                            totalSeconds: d.TryGetProperty("totalSeconds", out var ts) && ts.ValueKind == JsonValueKind.Number ? ts.GetInt32() : 300,
                            color: d.TryGetProperty("color", out var tc) ? tc.GetString() : null,
                            autoStart: !d.TryGetProperty("autoStart", out var tas) || tas.ValueKind != JsonValueKind.False,
                            repeat: d.TryGetProperty("repeat", out var tr) && tr.ValueKind == JsonValueKind.True,
                            sound: d.TryGetProperty("sound", out var tsnd) ? tsnd.GetString() : null,
                            onFinishAction: d.TryGetProperty("onFinishAction", out var tact) ? tact.GetString() : null,
                            targetTimeText: d.TryGetProperty("targetTimeText", out var ttt) ? ttt.GetString() : null,
                            workSeconds: d.TryGetProperty("workSeconds", out var tws) && tws.ValueKind == JsonValueKind.Number ? tws.GetInt32() : 0,
                            breakSeconds: d.TryGetProperty("breakSeconds", out var tbs) && tbs.ValueKind == JsonValueKind.Number ? tbs.GetInt32() : 0,
                            totalRounds: d.TryGetProperty("totalRounds", out var ttr) && ttr.ValueKind == JsonValueKind.Number ? ttr.GetInt32() : 0
                        );
                        break;
                    case "timer:toggle":
                        timers.ToggleTimer(d.GetProperty("id").GetString() ?? "");
                        break;
                    case "timer:reset":
                        timers.ResetTimer(d.GetProperty("id").GetString() ?? "");
                        break;
                    case "timer:add":
                        timers.AddSeconds(d.GetProperty("id").GetString() ?? "", d.GetProperty("seconds").GetInt32());
                        break;
                    case "timer:lap":
                        timers.RecordLap(d.GetProperty("id").GetString() ?? "");
                        break;
                    case "timer:skip":
                        timers.SkipPhase(d.GetProperty("id").GetString() ?? "");
                        break;
                    case "timer:dismiss":
                        timers.DismissFinished(d.GetProperty("id").GetString() ?? "");
                        break;
                    case "timer:delete":
                        timers.DeleteTimer(d.GetProperty("id").GetString() ?? "");
                        break;
                }
            }
            catch { }
        }
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[WS] Client {clientId} loop ended: {ex.GetType().Name}: {ex.Message}");
    }
    finally
    {
        hub.Unregister(clientId);
    }
});

// ---------- REST API ----------
app.MapGet("/api/bootstrap", (HttpContext ctx, ConfigStore cfg, AudioService audio, SystemMonitorService sys, MediaService media, ObsWebSocketService obs, GameModeService game, DiscordDualService discord, AfkModeService afk, GoogleCalendarService calendar, TimerService timers, AppUpdateService updater)
    => Results.Ok(BuildBootstrap(cfg, audio, sys, media, obs, game, discord, afk, calendar, timers, updater, listenPort, PinAuthService.IsLoopback(ctx))));

// Google Calendar APIs
app.MapGet("/api/calendar", (GoogleCalendarService calendar) => Results.Ok(calendar.GetSnapshot()));
app.MapPost("/api/calendar/refresh", async (GoogleCalendarService calendar) =>
{
    var snap = await calendar.RefreshNowAsync();
    return Results.Ok(snap);
});
app.MapPost("/api/calendar/test-feed", async (CalendarTestFeedReq req, GoogleCalendarService calendar) =>
{
    var (ok, eventCount, message) = await calendar.TestFeedAsync(req.IcsUrl);
    return Results.Ok(new { ok, eventCount, message });
});
app.MapPut("/api/settings/calendar", async (CalendarSettings calCfg, ConfigStore cfg, GoogleCalendarService calendar, RealtimeHub hub) =>
{
    var existingCal = cfg.GetSnapshot().Calendar;
    var sanitized = calCfg ?? new CalendarSettings();
    sanitized.RefreshMinutes = Math.Clamp(sanitized.RefreshMinutes, 5, 180);
    sanitized.ReminderMinutesBefore = Math.Clamp(sanitized.ReminderMinutesBefore, 0, 120);
    sanitized.GasWebAppUrl = sanitized.GasWebAppUrl?.Trim() ?? string.Empty;
    sanitized.GasToken = string.IsNullOrWhiteSpace(sanitized.GasToken)
        ? (string.IsNullOrWhiteSpace(existingCal.GasToken) ? "pcdeck_" + Guid.NewGuid().ToString("N")[..16] : existingCal.GasToken)
        : sanitized.GasToken.Trim();
    sanitized.GoogleClientId = sanitized.GoogleClientId?.Trim() ?? string.Empty;
    sanitized.GoogleClientSecret = sanitized.GoogleClientSecret?.Trim() ?? string.Empty;
    sanitized.GoogleRedirectUri = string.IsNullOrWhiteSpace(sanitized.GoogleRedirectUri)
        ? $"http://localhost:{listenPort}/api/calendar/oauth/callback"
        : sanitized.GoogleRedirectUri.Trim();
    sanitized.DisabledGoogleCalendarIds = (sanitized.DisabledGoogleCalendarIds ?? [])
        .Where(x => !string.IsNullOrWhiteSpace(x))
        .Select(x => x.Trim())
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToList();
    sanitized.Feeds = (sanitized.Feeds ?? [])
        .Where(f => f is not null)
        .Select(f => new CalendarFeedConfig
        {
            Id = string.IsNullOrWhiteSpace(f.Id) ? Guid.NewGuid().ToString("N")[..8] : f.Id,
            Name = string.IsNullOrWhiteSpace(f.Name) ? "Google カレンダー" : f.Name.Trim(),
            IcsUrl = f.IcsUrl?.Trim() ?? string.Empty,
            Color = string.IsNullOrWhiteSpace(f.Color) ? "#38bdf8" : f.Color.Trim(),
            Enabled = f.Enabled
        })
        .ToList();

    var updated = cfg.Update(c => c.Calendar = sanitized);
    await hub.BroadcastAsync("config:update", updated);
    var snap = await calendar.RefreshNowAsync();
    return Results.Ok(new { settings = updated.Calendar, snapshot = snap });
});

app.MapPost("/api/calendar/test-gas", async (TestGasReq req, GoogleCalendarService calendar) =>
{
    var (ok, calendarCount, eventCount, email, message) = await calendar.TestGasWebAppAsync(req.WebAppUrl ?? "", req.Token);
    return Results.Ok(new { ok, calendarCount, eventCount, email, message });
});

app.MapPost("/api/calendar/import-ical-batch", async (ImportIcalBatchReq req, GoogleCalendarService calendar) =>
{
    var (addedCount, failed, settings, snapshot, message) = await calendar.ImportIcalBatchAsync(req.Urls ?? []);
    return Results.Ok(new { ok = addedCount > 0, addedCount, failed, settings, snapshot, message });
});

app.MapPost("/api/calendar/oauth/start", (GoogleCalendarService calendar) =>
{
    var (ok, authUrl, message) = calendar.StartGoogleOAuth();
    return Results.Ok(new { ok, authUrl, message });
});

app.MapGet("/api/calendar/oauth/callback", async (HttpRequest req, GoogleCalendarService calendar) =>
{
    string? code = req.Query["code"].FirstOrDefault();
    string? state = req.Query["state"].FirstOrDefault();
    string? error = req.Query["error"].FirstOrDefault();
    var (ok, message) = await calendar.CompleteGoogleOAuthAsync(code, state, error);

    string safeMsg = WebUtility.HtmlEncode(message);
    string title = ok ? "Google カレンダー連携完了" : "Google カレンダー連携エラー";
    string accent = ok ? "#34d399" : "#fb7185";
    string html = $$"""
<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <title>{{title}} — SideCockpit</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      background:#0b1120; color:#f8fafc; font-family:system-ui,-apple-system,sans-serif; padding:24px; }
    .box { max-width:460px; width:100%; background:#111827; border:1px solid {{accent}}66;
      border-radius:18px; padding:28px; text-align:center; box-shadow:0 20px 50px rgba(0,0,0,0.5); }
    h1 { margin:0 0 12px; font-size:20px; color:{{accent}}; }
    p { margin:0 0 18px; font-size:14px; color:#cbd5e1; line-height:1.6; }
    .hint { font-size:12px; color:#94a3b8; }
  </style>
</head>
<body>
  <div class="box">
    <h1>{{title}}</h1>
    <p>{{safeMsg}}</p>
    <div class="hint">このタブは閉じて、SideCockpit に戻って構いません。</div>
  </div>
</body>
</html>
""";
    return Results.Content(html, "text/html; charset=utf-8");
});

app.MapPost("/api/calendar/oauth/disconnect", async (GoogleCalendarService calendar) =>
{
    await calendar.DisconnectGoogleOAuthAsync();
    return Results.Ok(new { ok = true, snapshot = calendar.GetSnapshot() });
});

app.MapPost("/api/calendar/google-toggle", async (GoogleCalendarToggleReq req, GoogleCalendarService calendar) =>
{
    var snap = await calendar.ToggleGoogleCalendarAsync(req.CalendarId, req.Enabled);
    return Results.Ok(snap);
});

app.MapPost("/api/calendar/import-client-json", async (ImportGoogleClientJsonReq req, ConfigStore cfg, RealtimeHub hub) =>
{
    var (ok, clientId, clientSecret, _) = GoogleCalendarService.ParseGoogleClientSecretJson(req.JsonText ?? "");
    if (!ok)
        return Results.Ok(new { ok = false, message = "有効な Google OAuth クライアント JSON（client_id / client_secret）ではありません" });

    var updated = cfg.Update(c =>
    {
        c.Calendar.GoogleClientId = clientId;
        c.Calendar.GoogleClientSecret = clientSecret;
        if (string.IsNullOrWhiteSpace(c.Calendar.GoogleRedirectUri))
            c.Calendar.GoogleRedirectUri = $"http://localhost:{listenPort}/api/calendar/oauth/callback";
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new
    {
        ok = true,
        clientId,
        settings = updated.Calendar,
        message = "Google OAuth JSON から Client ID と Client Secret を読み込み保存しました！"
    });
});

// Timer & Stopwatch APIs
app.MapGet("/api/timers", (TimerService timers) => Results.Ok(timers.GetSnapshot()));
app.MapPost("/api/timers", (CreateTimerReq req, TimerService timers) =>
{
    var item = timers.CreateTimer(
        label: req.Label ?? "",
        mode: req.Mode ?? "countdown",
        totalSeconds: req.TotalSeconds,
        color: req.Color,
        autoStart: req.AutoStart ?? true,
        repeat: req.Repeat ?? false,
        sound: req.Sound,
        onFinishAction: req.OnFinishAction,
        targetTimeText: req.TargetTimeText,
        workSeconds: req.WorkSeconds ?? 0,
        breakSeconds: req.BreakSeconds ?? 0,
        totalRounds: req.TotalRounds ?? 0
    );
    return Results.Ok(item);
});
app.MapPost("/api/timers/{id}/lap", (string id, TimerService timers) =>
{
    var item = timers.RecordLap(id);
    return item is null ? Results.NotFound() : Results.Ok(item);
});
app.MapPost("/api/timers/{id}/skip", (string id, TimerService timers) =>
{
    var item = timers.SkipPhase(id);
    return item is null ? Results.NotFound() : Results.Ok(item);
});
app.MapPost("/api/timers/{id}/toggle", (string id, TimerService timers) =>
{
    var item = timers.ToggleTimer(id);
    return item is null ? Results.NotFound() : Results.Ok(item);
});
app.MapPost("/api/timers/{id}/reset", (string id, TimerService timers) =>
{
    var item = timers.ResetTimer(id);
    return item is null ? Results.NotFound() : Results.Ok(item);
});
app.MapPost("/api/timers/{id}/add", (string id, AddTimerSecondsReq req, TimerService timers) =>
{
    var item = timers.AddSeconds(id, req.Seconds);
    return item is null ? Results.NotFound() : Results.Ok(item);
});
app.MapPost("/api/timers/{id}/dismiss", (string id, TimerService timers) =>
    timers.DismissFinished(id) ? Results.Ok(new { ok = true }) : Results.NotFound());
app.MapDelete("/api/timers/{id}", (string id, TimerService timers) =>
    timers.DeleteTimer(id) ? Results.Ok(new { ok = true }) : Results.NotFound());

// AFK (離席モード) APIs
app.MapGet("/api/afk", (AfkModeService afk) => Results.Ok(afk.GetSnapshot()));
app.MapPost("/api/afk/toggle", async (AfkModeService afk) =>
{
    var (ok, state, message) = await afk.ToggleAsync();
    return Results.Ok(new { ok, state, message });
});
app.MapPost("/api/afk/enter", async (AfkModeService afk) =>
{
    var (ok, state, message) = await afk.EnterAsync();
    return Results.Ok(new { ok, state, message });
});
app.MapPost("/api/afk/exit", async (AfkModeService afk) =>
{
    var (ok, state, message) = await afk.ExitAsync();
    return Results.Ok(new { ok, state, message });
});
app.MapPut("/api/settings/afk", async (AfkSettings afkCfg, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Afk = afkCfg ?? new AfkSettings());
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.Afk);
});
app.MapPut("/api/discord/vc-alerts", async (VcAlertSettingsReq req, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        c.Discord.VcAlertVisual = req.Visual;
        c.Discord.VcAlertSound = req.Sound;
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true, visual = updated.Discord.VcAlertVisual, sound = updated.Discord.VcAlertSound });
});
app.MapPost("/api/discord/vc-alert-test/{kind}", async (string kind, DiscordDualService dc) =>
{
    await dc.BroadcastTestVcEventAsync(kind);
    return Results.Ok(new { ok = true });
});

app.MapGet("/api/audio", (AudioService audio) => Results.Ok(audio.GetSnapshot()));
app.MapGet("/api/system", (SystemMonitorService sys) => Results.Ok(sys.GetSnapshot()));
app.MapGet("/api/system/processes", (SystemMonitorService sys) => Results.Ok(new { processes = sys.GetTopProcesses() }));
app.MapPost("/api/system/processes/kill", (KillProcessReq req, SystemMonitorService sys) =>
{
    var (ok, message) = sys.KillProcess(req.Pid);
    return Results.Ok(new { ok, message });
});
app.MapGet("/api/media", (MediaService media) => Results.Ok(media.GetSnapshot()));
app.MapGet("/api/obs", (ObsWebSocketService obs) => Results.Ok(obs.GetSnapshot()));

// Icons & Thumbnails
app.MapGet("/api/icons/process/{key}", (string key, AudioService audio) =>
{
    var bytes = audio.GetCachedProcessIcon(Uri.UnescapeDataString(key));
    return bytes is null ? Results.NotFound() : Results.File(bytes, "image/png");
});

app.MapGet("/api/icons/file", (string path, LauncherService launcher) =>
{
    var bytes = launcher.ExtractIconForFile(path);
    return bytes is null ? Results.NotFound() : Results.File(bytes, "image/png");
});

app.MapGet("/api/icons/window/{processName}", (string processName, WindowManagerService wm) =>
{
    var bytes = wm.GetCachedWindowIcon(Uri.UnescapeDataString(processName));
    return bytes is null ? Results.NotFound() : Results.File(bytes, "image/png");
});

app.MapGet("/api/media/thumbnail", (MediaService media) =>
{
    var (bytes, contentType) = media.GetThumbnail();
    return bytes is null ? Results.NotFound() : Results.File(bytes, contentType);
});

// Audio actions
app.MapPost("/api/audio/default-device", (DefaultDeviceReq req, AudioService audio) =>
    Results.Ok(new { ok = audio.SetDefaultOutputDevice(req.DeviceId) }));

app.MapPost("/api/audio/mic-toggle", (AudioService audio) =>
    Results.Ok(new { ok = audio.ToggleMicMute() }));

app.MapPost("/api/audio/session-route", (SessionRouteReq req, AudioService audio) =>
    Results.Ok(new { ok = audio.SetSessionOutputDevice(req.Key, req.DeviceId) }));

app.MapPost("/api/audio/hide-session", async (HideSessionReq req, ConfigStore cfg, AudioService audio, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        if (!c.HiddenSessions.Contains(req.Key, StringComparer.OrdinalIgnoreCase))
            c.HiddenSessions.Add(req.Key);
    });
    audio.RefreshNow(true);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true });
});

app.MapPost("/api/audio/unhide-session", async (HideSessionReq req, ConfigStore cfg, AudioService audio, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        c.HiddenSessions.RemoveAll(s => string.Equals(s, req.Key, StringComparison.OrdinalIgnoreCase));
    });
    audio.RefreshNow(true);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true });
});

// Media controls (SMTC)
app.MapPost("/api/media/toggle", async (MediaService media) => Results.Ok(new { ok = await media.TogglePlayPauseAsync() }));
app.MapPost("/api/media/next", async (MediaService media) => Results.Ok(new { ok = await media.NextAsync() }));
app.MapPost("/api/media/previous", async (MediaService media) => Results.Ok(new { ok = await media.PreviousAsync() }));

// OBS Studio actions
app.MapPost("/api/obs/record-toggle", async (ObsWebSocketService obs) =>
{
    var (ok, message) = await obs.ToggleRecordAsync();
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/obs/clip", async (ObsWebSocketService obs) =>
{
    var (ok, message, replayInactive) = await obs.SaveClipAsync();
    return Results.Ok(new { ok, message, replayInactive });
});

app.MapPost("/api/obs/replay-start", async (ObsWebSocketService obs) =>
{
    var (ok, message) = await obs.StartReplayBufferAsync();
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/obs/replay-toggle", async (ObsWebSocketService obs) =>
{
    var (ok, message) = await obs.ToggleReplayBufferAsync();
    return Results.Ok(new { ok, message });
});

// Discord Normal & PTB independent actions (RPC SET_VOICE_SETTINGS with hotkey fallback)
app.MapGet("/api/discord", (DiscordDualService dc) => Results.Ok(dc.GetSnapshot()));

app.MapPost("/api/discord/{variant}/mute", async (string variant, DiscordDualService dc) =>
{
    var (ok, message) = await dc.ToggleMuteAsync(variant);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/{variant}/deafen", async (string variant, DiscordDualService dc) =>
{
    var (ok, message) = await dc.ToggleDeafenAsync(variant);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/{variant}/stream", async (string variant, HttpRequest req, DiscordDualService dc) =>
{
    ScreenShareTarget? overrideTarget = null;
    if (req.ContentLength is > 0)
    {
        try
        {
            overrideTarget = await JsonSerializer.DeserializeAsync<ScreenShareTarget>(
                req.Body,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (overrideTarget is not null && string.IsNullOrWhiteSpace(overrideTarget.Kind))
                overrideTarget = null;
        }
        catch { }
    }

    var (ok, message) = await dc.ToggleStreamAsync(variant, overrideTarget);
    return Results.Ok(new { ok, message });
});

app.MapPut("/api/discord/share-priority", async (List<ScreenShareTarget> targets, ConfigStore cfg, RealtimeHub hub) =>
{
    var cleaned = (targets ?? [])
        .Select(t => new ScreenShareTarget
        {
            Id = string.IsNullOrWhiteSpace(t.Id) ? Guid.NewGuid().ToString("N")[..8] : t.Id.Trim(),
            Kind = string.IsNullOrWhiteSpace(t.Kind) ? "screen" : t.Kind.Trim().ToLowerInvariant(),
            Label = string.IsNullOrWhiteSpace(t.Label) ? "共有対象" : t.Label.Trim(),
            Target = (t.Target ?? string.Empty).Trim(),
            Enabled = t.Enabled
        })
        .ToList();

    var updated = cfg.Update(c => c.Discord.SharePriority = cleaned);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true, sharePriority = updated.Discord.SharePriority });
});

app.MapGet("/api/discord/{variant}/debug-uia", async (string variant, DiscordScreenShareAutomation ssa) =>
    Results.Ok(await ssa.InspectWindowElementsAsync(variant)));

app.MapPost("/api/discord/{variant}/user-voice", async (string variant, DiscordUserVoiceReq req, DiscordDualService dc) =>
{
    var (ok, message) = await dc.SetUserVoiceSettingsAsync(variant, req.UserId, req.Volume, req.LocalMute);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/{variant}/join-vc", async (string variant, DiscordJoinVcReq req, DiscordDualService dc) =>
{
    var (ok, message) = await dc.SelectVoiceChannelAsync(variant, req.ChannelId);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/{variant}/leave-vc", async (string variant, DiscordDualService dc) =>
{
    var (ok, message) = await dc.SelectVoiceChannelAsync(variant, null);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/favorites", async (FavoriteVoiceChannel fav, ConfigStore cfg, RealtimeHub hub) =>
{
    if (string.IsNullOrWhiteSpace(fav.ChannelId))
        return Results.BadRequest(new { ok = false, message = "チャンネルIDが空です" });

    var updated = cfg.Update(c =>
    {
        // Deduplicate by ChannelId since each Favorite VC card can join on either Normal or PTB
        c.Discord.FavoriteChannels.RemoveAll(x => x.ChannelId == fav.ChannelId);
        fav.Id = string.IsNullOrWhiteSpace(fav.Id) ? Guid.NewGuid().ToString("N")[..8] : fav.Id;
        c.Discord.FavoriteChannels.Add(fav);
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true, favorites = updated.Discord.FavoriteChannels });
});

app.MapDelete("/api/discord/favorites/{id}", async (string id, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Discord.FavoriteChannels.RemoveAll(x => x.Id == id));
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true, favorites = updated.Discord.FavoriteChannels });
});

app.MapPost("/api/discord/{variant}/authorize", async (string variant, HttpContext ctx, DiscordDualService dc, ConfigStore cfg, RealtimeHub hub) =>
{
    DiscordAuthorizeReq? req = null;
    if ((ctx.Request.ContentLength ?? 0) > 0)
    {
        try
        {
            req = await ctx.Request.ReadFromJsonAsync<DiscordAuthorizeReq>(ctx.RequestAborted);
        }
        catch { }
    }

    var (ok, message) = await dc.AuthorizeVariantAsync(
        variant,
        req?.ClientId,
        req?.ClientSecret,
        req?.RedirectUri);

    await hub.BroadcastAsync("config:update", PinAuthService.SanitizeConfig(cfg.GetSnapshot()));
    return Results.Ok(new { ok, message });
});

// Legacy single endpoints mapped to normal
app.MapPost("/api/discord/mute", async (DiscordDualService dc) =>
{
    var (ok, message) = await dc.ToggleMuteAsync("normal");
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/discord/deafen", async (DiscordDualService dc) =>
{
    var (ok, message) = await dc.ToggleDeafenAsync("normal");
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/obs/test", async (ObsSettings settings, ObsWebSocketService obs) =>
{
    var (ok, message) = await obs.TestConnectionAsync(settings);
    return Results.Ok(new { ok, message });
});

// Launcher CRUD & Execution
app.MapGet("/api/launcher/discover", (LauncherService launcher) => Results.Ok(launcher.DiscoverInstalledApps()));

app.MapPost("/api/launcher/{id}/launch", (string id, LauncherService launcher) =>
{
    var (ok, message) = launcher.LaunchById(id);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/launcher", async (LauncherItem item, ConfigStore cfg, RealtimeHub hub) =>
{
    if (string.IsNullOrWhiteSpace(item.Id))
        item.Id = Guid.NewGuid().ToString("N")[..8];

    var updated = cfg.Update(c =>
    {
        item.Order = c.LauncherItems.Count;
        c.LauncherItems.Add(item);
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(item);
});

app.MapPut("/api/launcher/reorder", async (List<string> ids, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        var byId = c.LauncherItems.ToDictionary(x => x.Id, StringComparer.Ordinal);
        var reordered = new List<LauncherItem>(c.LauncherItems.Count);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (string id in ids ?? [])
        {
            if (byId.TryGetValue(id, out var found) && seen.Add(id))
                reordered.Add(found);
        }
        foreach (var remaining in c.LauncherItems)
        {
            if (seen.Add(remaining.Id))
                reordered.Add(remaining);
        }
        for (int i = 0; i < reordered.Count; i++)
            reordered[i].Order = i;
        c.LauncherItems = reordered;
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.LauncherItems);
});

app.MapPut("/api/launcher/{id}", async (string id, LauncherItem item, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        int idx = c.LauncherItems.FindIndex(x => x.Id == id);
        if (idx >= 0)
        {
            item.Id = id;
            c.LauncherItems[idx] = item;
        }
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(item);
});

app.MapDelete("/api/launcher/{id}", async (string id, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.LauncherItems.RemoveAll(x => x.Id == id));
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true });
});

app.MapPost("/api/uploads", async (HttpRequest request, ConfigStore cfg) =>
{
    if (!request.HasFormContentType) return Results.BadRequest(new { message = "multipart/form-data が必要です" });
    var form = await request.ReadFormAsync();
    var file = form.Files.FirstOrDefault();
    if (file is null || file.Length == 0) return Results.BadRequest(new { message = "ファイルが空です" });
    if (file.Length > 10 * 1024 * 1024) return Results.BadRequest(new { message = "画像サイズは10MB以下にしてください" });

    await using var stream = file.OpenReadStream();
    string url = await cfg.SaveUploadedImageAsync(file.FileName, stream);
    return Results.Ok(new { url });
});

// Audio Presets CRUD & Apply
app.MapPost("/api/presets/capture", async (CapturePresetReq req, AudioService audio, ConfigStore cfg, RealtimeHub hub) =>
{
    var preset = audio.CaptureCurrentAsPreset(req.Name);
    var updated = cfg.Update(c => c.Presets.Add(preset));
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(preset);
});

app.MapPost("/api/presets/{id}/apply", (string id, ConfigStore cfg, AudioService audio) =>
{
    var preset = cfg.GetSnapshot().Presets.FirstOrDefault(p => p.Id == id);
    if (preset is null) return Results.NotFound(new { ok = false, message = "プリセットが見つかりません" });
    audio.ApplyPreset(preset);
    return Results.Ok(new { ok = true, message = $"プリセット「{preset.Name}」を適用しました" });
});

app.MapPut("/api/presets/{id}", async (string id, RenamePresetReq req, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        var p = c.Presets.FirstOrDefault(x => x.Id == id);
        if (p is not null && !string.IsNullOrWhiteSpace(req.Name))
            p.Name = req.Name.Trim();
    });
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true });
});

app.MapDelete("/api/presets/{id}", async (string id, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Presets.RemoveAll(x => x.Id == id));
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(new { ok = true });
});

// Settings updates
app.MapPut("/api/settings/obs", async (ObsSettings obsSettings, ConfigStore cfg, ObsWebSocketService obs, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Obs = obsSettings);
    obs.TriggerReconnect();
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.Obs);
});

app.MapPut("/api/settings/devices", async (Dictionary<string, DeviceDisplayConfig> devices, ConfigStore cfg, AudioService audio, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Devices = devices);
    audio.RefreshNow(true);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.Devices);
});

app.MapPut("/api/settings/session-order", async (SessionOrderReq req, ConfigStore cfg, AudioService audio, RealtimeHub hub) =>
{
    var cleaned = (req.Order ?? [])
        .Select(s => s.Trim().ToLowerInvariant())
        .Where(s => !string.IsNullOrWhiteSpace(s))
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToList();

    var updated = cfg.Update(c => c.SessionPriorityOrder = cleaned);
    audio.RefreshNow(true);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.SessionPriorityOrder);
});

app.MapPut("/api/settings/discord", async (DiscordSettings discordCfg, ConfigStore cfg, DiscordDualService dc, RealtimeHub hub) =>
{
    var updated = cfg.Update(c =>
    {
        // Preserve stored OAuth tokens unless explicitly cleared
        c.Discord.EnablePtb = discordCfg.EnablePtb;
        c.Discord.ClientId = discordCfg.ClientId?.Trim() ?? string.Empty;
        c.Discord.ClientSecret = discordCfg.ClientSecret?.Trim() ?? string.Empty;
        c.Discord.RedirectUri = string.IsNullOrWhiteSpace(discordCfg.RedirectUri) ? $"http://localhost:{c.Port}" : discordCfg.RedirectUri.Trim();
        c.Discord.Normal.MuteShortcut = discordCfg.Normal?.MuteShortcut ?? c.Discord.Normal.MuteShortcut;
        c.Discord.Normal.DeafenShortcut = discordCfg.Normal?.DeafenShortcut ?? c.Discord.Normal.DeafenShortcut;
        c.Discord.Normal.StreamShortcut = discordCfg.Normal?.StreamShortcut ?? c.Discord.Normal.StreamShortcut;
        c.Discord.Ptb.MuteShortcut = discordCfg.Ptb?.MuteShortcut ?? c.Discord.Ptb.MuteShortcut;
        c.Discord.Ptb.DeafenShortcut = discordCfg.Ptb?.DeafenShortcut ?? c.Discord.Ptb.DeafenShortcut;
        c.Discord.Ptb.StreamShortcut = discordCfg.Ptb?.StreamShortcut ?? c.Discord.Ptb.StreamShortcut;
    });
    dc.TriggerReconnect();
    var safe = PinAuthService.SanitizeConfig(updated);
    await hub.BroadcastAsync("config:update", safe);
    return Results.Ok(safe.Discord);
});

app.MapPut("/api/settings/discord/ptb-mode", async (DiscordPtbModeReq req, ConfigStore cfg, DiscordDualService dc, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.Discord.EnablePtb = req.EnablePtb);
    dc.TriggerReconnect();
    var safe = PinAuthService.SanitizeConfig(updated);
    await hub.BroadcastAsync("config:update", safe);
    return Results.Ok(new { ok = true, enablePtb = safe.Discord.EnablePtb });
});

app.MapPut("/api/settings/game-mode", async (GameModeSettings gameMode, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.GameMode = gameMode);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.GameMode);
});

app.MapPut("/api/settings/home-layout", async (List<HomeBoardPage> pages, ConfigStore cfg, RealtimeHub hub) =>
{
    var sanitized = (pages ?? [])
        .Where(p => p is not null)
        .Select((p, idx) => new HomeBoardPage
        {
            Id = string.IsNullOrWhiteSpace(p.Id) ? $"page-{idx + 1}" : p.Id,
            Name = string.IsNullOrWhiteSpace(p.Name) ? $"ページ {idx + 1}" : p.Name.Trim(),
            Widgets = (p.Widgets ?? []).Select(w =>
            {
                int cw = Math.Clamp(w.W, 1, 12);
                int ch = Math.Clamp(w.H, 1, 6);
                return new WidgetPlacement
                {
                    Id = string.IsNullOrWhiteSpace(w.Id) ? Guid.NewGuid().ToString("N")[..8] : w.Id,
                    Type = w.Type,
                    X = Math.Clamp(w.X, 0, 12 - cw),
                    Y = Math.Clamp(w.Y, 0, 6 - ch),
                    W = cw,
                    H = ch,
                    Variant = string.IsNullOrWhiteSpace(w.Variant) ? null : w.Variant.Trim()
                };
            }).ToList()
        })
        .ToList();

    var updated = cfg.Update(c => c.HomePages = sanitized);
    await hub.BroadcastAsync("config:update", updated);
    return Results.Ok(updated.HomePages);
});

// Window Manager (focus / move across monitors / snap / minimize / close)
app.MapGet("/api/windows", (WindowManagerService wm) => Results.Ok(wm.GetSnapshot()));

// Physical Monitor Controls (EDID friendly names & enable/disable/primary toggle)
app.MapGet("/api/monitors", (MonitorControlService mc) => Results.Ok(new { monitors = mc.GetMonitors() }));

app.MapPost("/api/monitors/toggle", (MonitorToggleReq req, MonitorControlService mc) =>
{
    var (ok, message, monitors) = mc.SetMonitorEnabled(req.Key, req.Enabled);
    return Results.Ok(new { ok, message, monitors });
});

app.MapPost("/api/monitors/primary", (MonitorPrimaryReq req, MonitorControlService mc) =>
{
    var (ok, message, monitors) = mc.SetPrimaryMonitor(req.Key);
    return Results.Ok(new { ok, message, monitors });
});

app.MapPost("/api/windows/focus", (WindowHwndReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.FocusWindow(req.Hwnd);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/windows/minimize", (WindowHwndReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.MinimizeWindow(req.Hwnd);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/windows/maximize", (WindowHwndReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.ToggleMaximizeWindow(req.Hwnd);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/windows/move-monitor", (WindowMoveMonitorReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.MoveToMonitor(req.Hwnd, req.MonitorIndex);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/windows/snap", (WindowSnapReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.SnapWindow(req.Hwnd, req.Side, req.MonitorIndex);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/windows/close", (WindowHwndReq req, WindowManagerService wm) =>
{
    var (ok, message) = wm.CloseWindow(req.Hwnd);
    return Results.Ok(new { ok, message });
});

// Auth & LAN Security endpoints
app.MapGet("/api/auth/status", (HttpContext ctx, ConfigStore cfg, PinAuthService pinAuth) =>
{
    var sec = cfg.GetSnapshot().Security;
    bool isLocal = PinAuthService.IsLoopback(ctx);
    bool authenticated = pinAuth.IsRequestAuthorized(ctx, sec);
    return Results.Ok(new
    {
        pinEnabled = sec.PinEnabled && !string.IsNullOrEmpty(sec.Pin),
        isLocal,
        authenticated
    });
});

app.MapPost("/api/auth/verify", (AuthVerifyReq req, HttpContext ctx, ConfigStore cfg, PinAuthService pinAuth) =>
{
    var sec = cfg.GetSnapshot().Security;
    string clientKey = ctx.Connection.RemoteIpAddress?.ToString() ?? "local";
    var (ok, rateLimited, accessToken, message) = pinAuth.VerifyCredentials(clientKey, req.Pin, req.Token, sec);
    if (rateLimited)
    {
        ctx.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        return Results.Json(new { ok = false, rateLimited = true, message }, statusCode: StatusCodes.Status429TooManyRequests);
    }
    if (!ok)
    {
        return Results.Json(new { ok = false, rateLimited = false, message }, statusCode: StatusCodes.Status401Unauthorized);
    }
    if (!string.IsNullOrEmpty(accessToken))
    {
        PinAuthService.SetAuthCookie(ctx, accessToken);
    }
    return Results.Ok(new { ok = true, message });
});

app.MapPost("/api/auth/logout", (HttpContext ctx) =>
{
    PinAuthService.ClearAuthCookie(ctx);
    return Results.Ok(new { ok = true });
});

app.MapPost("/api/config/security", async (SecurityConfigReq req, HttpContext ctx, ConfigStore cfg, RealtimeHub hub) =>
{
    var current = cfg.GetSnapshot().Security;
    bool hasNewPin = !string.IsNullOrWhiteSpace(req.Pin);
    if (hasNewPin && !PinAuthService.ValidatePinFormat(req.Pin))
        return Results.BadRequest(new { ok = false, message = "PIN は 4〜8 桁の数字で設定してください" });

    string nextStoredPin = hasNewPin ? PinAuthService.HashPin(req.Pin!) : current.Pin;
    if (req.PinEnabled && string.IsNullOrEmpty(nextStoredPin))
        return Results.BadRequest(new { ok = false, message = "PIN は 4〜8 桁の数字で設定してください" });

    bool shouldRotate = req.RotateToken || (req.PinEnabled && string.IsNullOrEmpty(current.AccessToken));
    string nextToken = shouldRotate ? PinAuthService.GenerateAccessToken() : current.AccessToken;
    bool newlyEnabled = req.PinEnabled && !current.PinEnabled;

    var updated = cfg.Update(c =>
    {
        c.Security.PinEnabled = req.PinEnabled;
        if (hasNewPin)
        {
            c.Security.Pin = nextStoredPin;
        }
        c.Security.HasPin = !string.IsNullOrEmpty(c.Security.Pin);
        c.Security.AccessToken = nextToken;
    });

    if (req.PinEnabled && !string.IsNullOrEmpty(nextToken))
    {
        PinAuthService.SetAuthCookie(ctx, nextToken);
    }

    if (newlyEnabled || req.RotateToken)
    {
        // Disconnect existing WS clients AFTER Set-Cookie flushes to the caller so the caller is never locked out
        ctx.Response.OnCompleted(() => hub.DisconnectAllAsync());
    }
    else
    {
        await hub.BroadcastAsync("config:update", updated);
    }

    bool isLocal = PinAuthService.IsLoopback(ctx);
    return Results.Ok(new
    {
        ok = true,
        pinEnabled = updated.Security.PinEnabled,
        hasPin = updated.Security.HasPin,
        qrToken = isLocal && updated.Security.PinEnabled ? updated.Security.AccessToken : null,
        message = req.RotateToken
            ? "QR トークンを再発行し、他端末の接続をリセットしました"
            : updated.Security.PinEnabled
                ? "PIN 保護を有効にしました"
                : "PIN 保護を無効にしました"
    });
});

// Startup & Wake-on-LAN diagnostics / 1-click setup
app.MapGet("/api/system/startup-status", () => Results.Ok(StartupWolService.GetDiagnosticsSnapshot(listenPort)));

app.MapPost("/api/system/enable-firewall", async () =>
{
    var (ok, message) = await Task.Run(() => StartupWolService.EnableFirewallRule(listenPort));
    return Results.Ok(new
    {
        ok,
        message,
        status = StartupWolService.GetDiagnosticsSnapshot(listenPort)
    });
});

app.MapPost("/api/system/autostart", async (AutoStartReq req) =>
{
    string mode = (req.Mode ?? string.Empty).Trim().ToLowerInvariant();
    (bool ok, string message) res = mode switch
    {
        "admin" => await Task.Run(() => StartupWolService.SetAdminTaskStartup(true)),
        "normal" => await Task.Run(() =>
        {
            if (StartupWolService.IsAdminTaskStartupEnabled())
                StartupWolService.SetAdminTaskStartup(false);
            StartupWolService.SetRegistryStartup(true);
            return (StartupWolService.IsRegistryStartupEnabled(), "通常権限での自動起動を有効にしました");
        }),
        "off" => await Task.Run(() => StartupWolService.SetAdminTaskStartup(false)),
        _ => (false, "無効な自動起動モードです (admin / normal / off)")
    };

    return Results.Ok(new
    {
        ok = res.ok,
        message = res.message,
        status = StartupWolService.GetDiagnosticsSnapshot(listenPort)
    });
});

app.MapPost("/api/system/enable-wol", async () =>
{
    var (ok, message) = await Task.Run(() => StartupWolService.EnableWolAndDisableFastStartup());
    return Results.Ok(new
    {
        ok,
        message,
        status = StartupWolService.GetDiagnosticsSnapshot(listenPort)
    });
});

app.MapPost("/api/system/relaunch-admin", (IHostApplicationLifetime lifetime) =>
{
    var (ok, message) = TrayHost.RelaunchAsAdmin(lifetime);
    return Results.Ok(new { ok, message });
});

app.MapPost("/api/system/open-browser", () =>
{
    TrayHost.OpenUrl($"http://localhost:{listenPort}/");
    return Results.Ok(new { ok = true, url = $"http://localhost:{listenPort}/" });
});

app.MapPost("/api/system/exit", (IHostApplicationLifetime lifetime) =>
{
    _ = Task.Run(async () =>
    {
        await Task.Delay(250);
        lifetime.StopApplication();
    });
    return Results.Ok(new { ok = true, message = "SideCockpit を終了しています..." });
});

// Extensible Widget Plugins & Custom Widget Action / External API Proxy
app.MapGet("/api/plugins", (WidgetPluginService plugins) =>
    Results.Ok(new { plugins = plugins.ListPlugins(), pluginsDir = plugins.PluginsRoot }));

app.MapPost("/api/plugins", (SaveWidgetPluginRequest req, WidgetPluginService plugins) =>
{
    if (string.IsNullOrWhiteSpace(req.Name) && string.IsNullOrWhiteSpace(req.Id))
        return Results.BadRequest(new { ok = false, message = "プラグイン名を入力してください" });
    var saved = plugins.SavePlugin(req);
    return Results.Ok(new { ok = true, plugin = saved });
});

app.MapDelete("/api/plugins/{id}", (string id, WidgetPluginService plugins) =>
{
    bool deleted = plugins.DeletePlugin(id);
    return deleted
        ? Results.Ok(new { ok = true })
        : Results.NotFound(new { ok = false, message = "プラグインが見つかりません" });
});

app.MapGet("/api/plugins/{id}/storage", (string id, WidgetPluginService plugins) =>
    Results.Ok(new { ok = true, data = plugins.GetStorage(id) }));

app.MapPut("/api/plugins/{id}/storage", (string id, JsonElement body, WidgetPluginService plugins) =>
{
    bool ok = plugins.SaveStorage(id, body);
    return ok
        ? Results.Ok(new { ok = true })
        : Results.BadRequest(new { ok = false, message = "ストレージ保存に失敗しました（上限 256KB）" });
});

app.MapPost("/api/custom-widget/action", async (CustomWidgetActionRequest req) =>
{
    static async Task<(bool ok, string message, string? output)> RunSingleAsync(CustomWidgetActionRequest item)
    {
        string kind = (item.Kind ?? string.Empty).Trim().ToLowerInvariant();
        if (kind == "hotkey")
        {
            if (string.IsNullOrWhiteSpace(item.Value))
                return (false, "ホットキーが指定されていません", null);
            var (ok, msg) = InputSender.SendShortcut(item.Value.Trim());
            return (ok, msg, null);
        }
        if (kind == "launch")
        {
            if (string.IsNullOrWhiteSpace(item.Value))
                return (false, "起動対象が指定されていません", null);
            try
            {
                var psi = new System.Diagnostics.ProcessStartInfo
                {
                    FileName = item.Value.Trim(),
                    Arguments = item.Arguments ?? string.Empty,
                    UseShellExecute = true
                };
                System.Diagnostics.Process.Start(psi);
                return (true, $"起動しました: {item.Value.Trim()}", null);
            }
            catch (Exception ex)
            {
                return (false, $"起動に失敗しました: {ex.Message}", null);
            }
        }
        if (kind == "webhook")
        {
            if (string.IsNullOrWhiteSpace(item.Value) || !Uri.TryCreate(item.Value.Trim(), UriKind.Absolute, out var uri)
                || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
                return (false, "有効な http:// または https:// URL を指定してください", null);

            try
            {
                using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
                string methodStr = string.Equals(item.Method, "GET", StringComparison.OrdinalIgnoreCase) ? "GET" : "POST";
                using var httpReq = new HttpRequestMessage(new HttpMethod(methodStr), uri);
                if (item.Headers is not null)
                {
                    foreach (var kv in item.Headers)
                        httpReq.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
                }
                if (methodStr == "POST" && !string.IsNullOrEmpty(item.Body))
                {
                    httpReq.Content = new StringContent(item.Body, Encoding.UTF8, "application/json");
                }
                using var resp = await http.SendAsync(httpReq);
                string respText = await resp.Content.ReadAsStringAsync();
                if (respText.Length > 1000) respText = respText[..1000];
                return (resp.IsSuccessStatusCode, $"Webhook {(int)resp.StatusCode}", respText);
            }
            catch (Exception ex)
            {
                return (false, $"Webhook エラー: {ex.Message}", null);
            }
        }
        if (kind == "command")
        {
            if (string.IsNullOrWhiteSpace(item.Value))
                return (false, "実行コマンドが指定されていません", null);
            try
            {
                var psi = new System.Diagnostics.ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"{item.Value.Replace("\"", "\\\"")}\"",
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                using var proc = System.Diagnostics.Process.Start(psi);
                if (proc is null) return (false, "プロセスの起動に失敗しました", null);

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                Task<string> stdoutTask = proc.StandardOutput.ReadToEndAsync(cts.Token);
                Task<string> stderrTask = proc.StandardError.ReadToEndAsync(cts.Token);
                await proc.WaitForExitAsync(cts.Token);
                string stdout = (await stdoutTask).Trim();
                string stderr = (await stderrTask).Trim();
                if (stdout.Length > 1500) stdout = stdout[..1500];
                if (stderr.Length > 1000) stderr = stderr[..1000];

                bool ok = proc.ExitCode == 0;
                string summary = ok
                    ? (string.IsNullOrEmpty(stdout) ? "コマンドを実行しました" : stdout)
                    : (string.IsNullOrEmpty(stderr) ? $"終了コード {proc.ExitCode}" : stderr);
                return (ok, summary, stdout);
            }
            catch (OperationCanceledException)
            {
                return (false, "コマンド実行がタイムアウトしました（10秒）", null);
            }
            catch (Exception ex)
            {
                return (false, $"コマンド実行エラー: {ex.Message}", null);
            }
        }
        return (false, $"未対応のアクション種別です: {item.Kind}", null);
    }

    if (string.Equals(req.Kind, "macro", StringComparison.OrdinalIgnoreCase) && req.Steps is { Count: > 0 })
    {
        var outputs = new List<string>();
        foreach (var step in req.Steps.Take(12))
        {
            if (step.DelayMs is > 0)
            {
                await Task.Delay(Math.Clamp(step.DelayMs.Value, 0, 5000));
            }
            var (ok, msg, output) = await RunSingleAsync(step);
            if (!ok) return Results.Ok(new { ok = false, message = msg, output });
            if (!string.IsNullOrWhiteSpace(output)) outputs.Add(output);
        }
        return Results.Ok(new { ok = true, message = $"マクロ（{req.Steps.Count} ステップ）を実行しました", output = string.Join("\n", outputs) });
    }

    var res = await RunSingleAsync(req);
    return Results.Ok(new { ok = res.ok, message = res.message, output = res.output });
});

app.MapPost("/api/custom-widget/fetch", async (CustomWidgetFetchRequest req) =>
{
    if (string.IsNullOrWhiteSpace(req.Url) || !Uri.TryCreate(req.Url.Trim(), UriKind.Absolute, out var uri)
        || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
    {
        return Results.BadRequest(new { ok = false, message = "http:// または https:// URL を指定してください" });
    }

    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
        string method = string.IsNullOrWhiteSpace(req.Method) ? "GET" : req.Method.Trim().ToUpperInvariant();
        using var httpReq = new HttpRequestMessage(new HttpMethod(method), uri);
        httpReq.Headers.UserAgent.ParseAdd("SideCockpit-Widget/1.0");
        if (req.Headers is not null)
        {
            foreach (var kv in req.Headers)
                httpReq.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
        }
        if (method != "GET" && method != "HEAD" && !string.IsNullOrEmpty(req.Body))
        {
            httpReq.Content = new StringContent(req.Body, Encoding.UTF8, "application/json");
        }

        using var resp = await http.SendAsync(httpReq);
        string body = await resp.Content.ReadAsStringAsync();
        if (body.Length > 256 * 1024) body = body[..(256 * 1024)];

        JsonElement? parsedJson = null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            parsedJson = doc.RootElement.Clone();
        }
        catch { }

        return Results.Ok(new
        {
            ok = resp.IsSuccessStatusCode,
            status = (int)resp.StatusCode,
            json = parsedJson,
            text = parsedJson.HasValue ? null : body
        });
    }
    catch (Exception ex)
    {
        return Results.Ok(new { ok = false, status = 0, message = ex.Message });
    }
});

// Auto-update APIs (GitHub Releases)
// Game Hub APIs (Rust / VALORANT / Apex / Minecraft / Playtime)
app.MapGet("/api/gamehub/config", (ConfigStore store, GameHubService hub) =>
    Results.Ok(new { config = store.GetSnapshot().GameHub, clutchActive = hub.IsClutchActive }));

app.MapPut("/api/gamehub/config", (GameHubSettings next, ConfigStore store) =>
{
    store.Update(c => c.GameHub = next ?? new GameHubSettings());
    return Results.Ok(new { ok = true, config = store.GetSnapshot().GameHub });
});

app.MapGet("/api/gamehub/playtime", (GameHubService hub) => Results.Ok(hub.GetPlaytimeSummary()));

app.MapGet("/api/gamehub/game-icons/{game}", (string game, HttpContext ctx) =>
{
    ctx.Response.Headers["Cache-Control"] = "public, max-age=3600";
    byte[]? png = GameHubService.TryExtractLocalGameIconPng(game);
    if (png is not null && png.Length > 0)
        return Results.File(png, "image/png");

    string key = (game ?? string.Empty).Trim().ToLowerInvariant();
    string svg = key switch
    {
        "rust" => "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='#7c2d12'/><circle cx='12' cy='12' r='5' fill='none' stroke='#fb923c' stroke-width='2.4' stroke-dasharray='3.2 2'/><circle cx='12' cy='12' r='2' fill='#fed7aa'/></svg>",
        "valorant" => "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='#881337'/><path d='M5 7l5.5 10h2.8L7.8 7H5zm14 0h-2.8l-3.2 5.8h2.8L19 7z' fill='#fda4af'/></svg>",
        "apex" => "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='#7f1d1d'/><path d='M12 4.5L5.5 18.5h3.2l3.3-7.2 3.3 7.2h3.2L12 4.5z' fill='#fca5a5'/></svg>",
        _ => "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='#14532d'/><rect x='4' y='4' width='16' height='6' rx='1.5' fill='#4ade80'/><rect x='4' y='10' width='16' height='10' rx='1.5' fill='#92400e'/><rect x='7' y='10' width='3' height='3' fill='#4ade80'/><rect x='14' y='10' width='3' height='2' fill='#4ade80'/></svg>"
    };
    return Results.Content(svg, "image/svg+xml; charset=utf-8");
});

app.MapPost("/api/gamehub/clutch-toggle", async (GameHubService hub) =>
{
    var (ok, active, message) = await hub.ToggleClutchModeAsync();
    return Results.Ok(new { ok, active, message });
});

app.MapGet("/api/gamehub/rust/server", async (string? serverId, GameHubService hub) =>
    Results.Ok(await hub.GetRustBattleMetricsAsync(serverId)));

app.MapGet("/api/gamehub/rust/players", async (bool? refresh, GameHubService hub) =>
    Results.Ok(await hub.GetRustServerPlayersAsync(refresh == true)));

app.MapPost("/api/gamehub/rust/plus/switch", async (RustPlusSwitchReq req, GameHubService hub) =>
{
    var (ok, message) = await hub.SendRustPlusSwitchAsync(req.EntityId, req.Value);
    return Results.Ok(new { ok, message });
});

app.MapGet("/api/gamehub/rust/plus/map", async (bool? refresh, GameHubService hub) =>
    Results.Ok(await hub.GetRustPlusMapAsync(refresh == true)));

app.MapGet("/api/gamehub/rust/plus/live", async (GameHubService hub) =>
    Results.Ok(await hub.GetRustPlusLiveStateAsync()));

app.MapPost("/api/gamehub/rust/plus/auto-pair/start", (GameHubService hub) =>
    Results.Ok(hub.StartRustPlusAutoPairing()));

app.MapPost("/api/gamehub/rust/plus/auto-pair/stop", (GameHubService hub) =>
{
    hub.StopRustPlusAutoPairing();
    return Results.Ok(hub.GetRustPlusPairingStatus());
});

app.MapPost("/api/gamehub/rust/plus/auto-pair/reset-auth", (GameHubService hub) =>
    Results.Ok(hub.ResetRustPlusAuth()));

app.MapPost("/api/gamehub/rust/plus/refresh-token", async (GameHubService hub) =>
    Results.Ok(await hub.RefreshRustPlusTokenAsync()));

app.MapGet("/api/gamehub/rust/plus/auto-pair/status", (GameHubService hub) =>
    Results.Ok(hub.GetRustPlusPairingStatus()));

app.MapGet("/api/gamehub/valorant/stats", async (GameHubService hub) =>
    Results.Ok(await hub.GetValorantStatsAsync()));

app.MapGet("/api/gamehub/apex/map", async (GameHubService hub) =>
    Results.Ok(await hub.GetApexMapRotationAsync()));

app.MapGet("/api/gamehub/apex/stats", async (GameHubService hub) =>
    Results.Ok(await hub.GetApexPlayerAndSquadAsync()));

app.MapPost("/api/gamehub/minecraft/ping", async (MinecraftPingReq req, GameHubService hub) =>
    Results.Ok(await hub.PingMinecraftServerAsync(req.Host, req.Port <= 0 ? 25565 : req.Port)));

app.MapPost("/api/gamehub/minecraft/rcon", async (MinecraftRconReq req, GameHubService hub) =>
{
    var (ok, output) = await hub.ExecuteMinecraftRconAsync(req.Host, req.RconPort <= 0 ? 25575 : req.RconPort, req.Password ?? string.Empty, req.Command);
    return Results.Ok(new { ok, output });
});

app.MapGet("/api/update/status", (AppUpdateService updater) => Results.Ok(updater.GetStatus()));

app.MapPost("/api/update/check", async (AppUpdateService updater, CancellationToken ct) =>
{
    var status = await updater.CheckForUpdatesAsync(manual: true, ct);
    return Results.Ok(status);
});

app.MapPost("/api/update/apply", async (AppUpdateService updater, CancellationToken ct) =>
{
    var (ok, message) = await updater.DownloadAndApplyAsync(ct);
    return Results.Ok(new { ok, message, status = updater.GetStatus() });
});

app.MapPost("/api/config/update", async (UpdateConfigReq req, AppUpdateService updater, ConfigStore cfg, RealtimeHub hub) =>
{
    var status = await updater.UpdateSettingsAndRefreshAsync(new UpdateSettings
    {
        Enabled = req.Enabled,
        GitHubRepo = req.GitHubRepo,
        CheckOnStartup = req.CheckOnStartup,
        IncludePrerelease = req.IncludePrerelease
    });
    await hub.BroadcastAsync("config:update", PinAuthService.SanitizeConfig(cfg.GetSnapshot()));
    return Results.Ok(new { ok = true, status });
});

app.MapPost("/api/config/setup-completed", async (SetupCompletedReq req, ConfigStore cfg, RealtimeHub hub) =>
{
    var updated = cfg.Update(c => c.SetupCompleted = req.Completed);
    var safe = PinAuthService.SanitizeConfig(updated);
    await hub.BroadcastAsync("config:update", safe);
    return Results.Ok(new { ok = true, setupCompleted = safe.SetupCompleted });
});

// Power actions
app.MapPost("/api/power/{action}", (string action) =>
{
    var (ok, message) = PowerInterop.Execute(action);
    return Results.Ok(new { ok, message });
});

// SPA Fallback for client-side routes
app.MapFallbackToFile("index.html");

static bool IsPortInUseException(Exception ex)
{
    for (Exception? cur = ex; cur is not null; cur = cur.InnerException)
    {
        if (cur is SocketException se && se.SocketErrorCode == SocketError.AddressAlreadyInUse)
            return true;
        if (cur.Message.Contains("address already in use", StringComparison.OrdinalIgnoreCase) ||
            cur.Message.Contains("Failed to bind to address", StringComparison.OrdinalIgnoreCase))
            return true;
    }
    return false;
}

if (enableTray)
{
    // Start tray icon & auto-firewall ONLY once Kestrel successfully binds the port
    app.Lifetime.ApplicationStarted.Register(() =>
    {
        if (TrayHost.IsAdministrator())
        {
            _ = Task.Run(() => TrayHost.EnsureFirewallRuleSilent(listenPort));
        }

        TrayHost.Start(
            app.Lifetime,
            listenPort,
            () =>
            {
                var ips = GetLanIpAddresses();
                return $"http://{ips.FirstOrDefault() ?? "127.0.0.1"}:{listenPort}";
            },
            isFirstRun: configStore.IsFirstRun
        );
    });
}

Console.WriteLine($"[SideCockpit] v{TrayHost.GetAppVersion()} listening on http://0.0.0.0:{listenPort}");
foreach (var ip in GetLanIpAddresses())
    Console.WriteLine($"[SideCockpit] Client URL: http://{ip}:{listenPort}");

try
{
    app.Run();
}
catch (Exception ex) when (enableTray && IsPortInUseException(ex))
{
    try
    {
        Application.EnableVisualStyles();
        MessageBox.Show(
            $"ポート {listenPort} が他のアプリで使用中のため SideCockpit を起動できませんでした。\n\n別の SideCockpit がすでに動いているか確認するか、data\\config.json の \"port\" を別の番号（例: 5124）に変更してから再度起動してください。",
            "SideCockpit — ポート競合",
            MessageBoxButtons.OK,
            MessageBoxIcon.Error);
    }
    catch { }
}
finally
{
    if (ownsSingleInstanceMutex && singleInstanceMutex is not null)
    {
        try { singleInstanceMutex.ReleaseMutex(); } catch { }
    }
    singleInstanceMutex?.Dispose();
}

internal sealed record DefaultDeviceReq(string DeviceId);
internal sealed record SessionRouteReq(string Key, string? DeviceId);
internal sealed record HideSessionReq(string Key);
internal sealed record CapturePresetReq(string Name);
internal sealed record RenamePresetReq(string Name);
internal sealed record SessionOrderReq(List<string> Order);
internal sealed record WindowHwndReq(string Hwnd);
internal sealed record WindowMoveMonitorReq(string Hwnd, int MonitorIndex);
internal sealed record WindowSnapReq(string Hwnd, string Side, int? MonitorIndex);
internal sealed record DiscordUserVoiceReq(string UserId, int? Volume, bool? LocalMute);
internal sealed record DiscordJoinVcReq(string ChannelId);
internal sealed record VcAlertSettingsReq(bool Visual, bool Sound);
internal sealed record CalendarTestFeedReq(string IcsUrl);
internal sealed record TestGasReq(string? WebAppUrl, string? Token);
internal sealed record ImportIcalBatchReq(List<string>? Urls);
internal sealed record GoogleCalendarToggleReq(string CalendarId, bool Enabled);
internal sealed record ImportGoogleClientJsonReq(string JsonText);
internal sealed record CreateTimerReq(
    string? Label,
    string? Mode,
    int TotalSeconds,
    string? Color,
    bool? AutoStart,
    bool? Repeat = null,
    string? Sound = null,
    string? OnFinishAction = null,
    string? TargetTimeText = null,
    int? WorkSeconds = null,
    int? BreakSeconds = null,
    int? TotalRounds = null
);
internal sealed record AddTimerSecondsReq(int Seconds);
internal sealed record AuthVerifyReq(string? Pin, string? Token);
internal sealed record SecurityConfigReq(bool PinEnabled, string? Pin, bool RotateToken = false);
internal sealed record AutoStartReq(string Mode);
internal sealed record MonitorToggleReq(string Key, bool Enabled);
internal sealed record MonitorPrimaryReq(string Key);
internal sealed record KillProcessReq(int Pid);
internal sealed record UpdateConfigReq(bool Enabled, string GitHubRepo, bool CheckOnStartup, bool IncludePrerelease, bool AutoInstall = true);
internal sealed record DiscordAuthorizeReq(string? ClientId, string? ClientSecret, string? RedirectUri);
internal sealed record DiscordPtbModeReq(bool EnablePtb);
internal sealed record SetupCompletedReq(bool Completed);
internal sealed record CustomWidgetActionRequest(
    string Kind,
    string? Value = null,
    string? Arguments = null,
    string? Method = null,
    string? Body = null,
    Dictionary<string, string>? Headers = null,
    int? DelayMs = null,
    List<CustomWidgetActionRequest>? Steps = null
);
internal sealed record CustomWidgetFetchRequest(
    string Url,
    string? Method = null,
    string? Body = null,
    Dictionary<string, string>? Headers = null
);
internal sealed record RustPlusSwitchReq(uint EntityId, bool Value);
internal sealed record MinecraftPingReq(string Host, int Port = 25565);
internal sealed record MinecraftRconReq(string Host, int RconPort, string? Password, string Command);
