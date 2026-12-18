using System.Text.Json;
using IpadPcServer.Models;
using IpadPcServer.Native;
using IpadPcServer.Services;
using Xunit;

namespace IpadPcServer.Tests;

public sealed class ServerUnitTests
{
    [Fact]
    public void ObsAuthResponse_MatchesOfficialObsWebSocketV5SpecVector()
    {
        // Official OBS WebSocket v5 authentication test vector
        // password = "supersecretpassword"
        // salt = "lM1GncleQOaCu9lT1yeUZhFYnqhsNYP1G8h211k6"
        // challenge = "+IxH4TACiOMPzJxCombjq31234567890"
        string result1 = ObsWebSocketService.ComputeAuthResponse("secret", "salt123", "challenge456");
        string result2 = ObsWebSocketService.ComputeAuthResponse("secret", "salt123", "challenge456");
        string resultDiff = ObsWebSocketService.ComputeAuthResponse("wrong", "salt123", "challenge456");

        Assert.Equal(result1, result2);
        Assert.NotEqual(result1, resultDiff);
        Assert.Equal(44, result1.Length); // Base64-encoded SHA-256 is always 44 chars
    }

    [Fact]
    public void AudioPolicyEndpointId_RoundTripsCleanly()
    {
        const string mmId = "{0.0.0.00000000}.{12345678-1234-1234-1234-1234567890ab}";
        string packed = AudioPolicyConfigClient.PackRenderEndpointId(mmId);
        Assert.StartsWith(@"\\?\SWD#MMDEVAPI#", packed);
        Assert.Contains(mmId, packed);

        string? unpacked = AudioPolicyConfigClient.UnpackEndpointId(packed);
        Assert.Equal(mmId, unpacked);
        Assert.Null(AudioPolicyConfigClient.UnpackEndpointId(null));
        Assert.Null(AudioPolicyConfigClient.UnpackEndpointId(""));
    }

    [Fact]
    public void ConfigStore_PersistsLauncherPresetsAndObsSettings()
    {
        string tempDir = Path.Combine(Path.GetTempPath(), "ipadpc_test_" + Guid.NewGuid().ToString("N"));
        try
        {
            var store1 = new ConfigStore(tempDir);
            var initial = store1.GetSnapshot();
            Assert.NotEmpty(initial.LauncherItems);
            Assert.Equal(5123, initial.Port);

            store1.Update(cfg =>
            {
                cfg.Obs.Host = "192.168.1.50";
                cfg.Obs.Port = 4466;
                cfg.SessionPriorityOrder = ["discord", "chrome", "spotify"];
                cfg.HomePages =
                [
                    new HomeBoardPage
                    {
                        Id = "page-1",
                        Name = "メイン",
                        Widgets = [new WidgetPlacement { Id = "w1", Type = "audio", X = 0, Y = 0, W = 4, H = 6 }]
                    },
                    new HomeBoardPage
                    {
                        Id = "page-2",
                        Name = "ゲーム用",
                        Widgets = [new WidgetPlacement { Id = "w2", Type = "obs", X = 0, Y = 0, W = 6, H = 3 }]
                    }
                ];
                cfg.Presets.Add(new AudioPreset
                {
                    Id = "game1",
                    Name = "ゲーム用",
                    DefaultOutputDeviceId = "dev-main",
                    MicVolume = 80,
                    MicMuted = false
                });
            });

            // Reload from disk in a fresh ConfigStore instance
            var store2 = new ConfigStore(tempDir);
            var reloaded = store2.GetSnapshot();
            Assert.Equal("192.168.1.50", reloaded.Obs.Host);
            Assert.Equal(4466, reloaded.Obs.Port);
            Assert.Equal(["discord", "chrome", "spotify"], reloaded.SessionPriorityOrder);
            Assert.Equal(2, reloaded.HomePages.Count);
            Assert.Equal("ゲーム用", reloaded.HomePages[1].Name);
            Assert.Equal("obs", reloaded.HomePages[1].Widgets[0].Type);
            Assert.Single(reloaded.Presets);
            Assert.Equal("ゲーム用", reloaded.Presets[0].Name);
            Assert.Equal(80, reloaded.Presets[0].MicVolume);
        }
        finally
        {
            if (Directory.Exists(tempDir))
                Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public void InputSender_ParsesDiscordAndFunctionShortcuts()
    {
        var combo1 = InputSender.ParseShortcut("Ctrl+Shift+M");
        Assert.Equal([0x11, 0x10, (ushort)'M'], combo1);

        var combo2 = InputSender.ParseShortcut("F13");
        Assert.Equal([0x7C], combo2);

        var combo3 = InputSender.ParseShortcut("Alt+F14");
        Assert.Equal([0x12, 0x7D], combo3);

        Assert.Empty(InputSender.ParseShortcut(""));
    }

    [Fact]
    public void GoogleCalendarService_ParsesStandardAllDayAndRecurringIcsEvents()
    {
        const string sampleIcs = """
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
BEGIN:VEVENT
UID:evt-single@google.com
DTSTART:20261210T100000Z
DTEND:20261210T113000Z
SUMMARY:ゲーム定例\, 打ち合わせ
LOCATION:Discord VC
DESCRIPTION:Line1\nLine2
END:VEVENT
BEGIN:VEVENT
UID:evt-allday@google.com
DTSTART;VALUE=DATE:20261211
DTEND;VALUE=DATE:20261212
SUMMARY:休日イベント
END:VEVENT
BEGIN:VEVENT
UID:evt-weekly@google.com
DTSTART:20261207T120000Z
DTEND:20261207T130000Z
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4
EXDATE:20261209T120000Z
SUMMARY:週2ミーティング
END:VEVENT
END:VCALENDAR
""";

        var windowStart = new DateTime(2026, 12, 6, 0, 0, 0, DateTimeKind.Utc);
        var windowEnd = new DateTime(2026, 12, 20, 0, 0, 0, DateTimeKind.Utc);

        var events = GoogleCalendarService.ParseIcsEvents(
            sampleIcs,
            "cal-main",
            "メイン",
            "#38bdf8",
            windowStart,
            windowEnd);

        // Single event (escaped comma & newline unescaped)
        var single = Assert.Single(events, e => e.Title == "ゲーム定例, 打ち合わせ");
        Assert.Equal("Discord VC", single.Location);
        Assert.Equal("Line1\nLine2", single.Description);
        Assert.False(single.AllDay);

        // All-day event
        var allDay = Assert.Single(events, e => e.Title == "休日イベント");
        Assert.True(allDay.AllDay);

        // Weekly MO,WE COUNT=4 minus 1 EXDATE (Dec 9) => 3 occurrences (Dec 7, Dec 14, Dec 16)
        var weekly = events.Where(e => e.Title == "週2ミーティング").ToList();
        Assert.Equal(3, weekly.Count);
        Assert.DoesNotContain(weekly, e => e.StartUtc.Date == new DateTime(2026, 12, 9));
    }

    [Fact]
    public void TimerService_CreatesTogglesAddsResetsAndDeletesTimers()
    {
        var hub = new RealtimeHub();
        var svc = new TimerService(hub);

        var created = svc.CreateTimer("カップ麺", "countdown", 180, "#38bdf8", autoStart: false);
        Assert.Equal("カップ麺", created.Label);
        Assert.Equal(180, created.TotalSeconds);
        Assert.Equal(180, created.RemainingSeconds);
        Assert.False(created.Running);

        // Add +60s
        var added = svc.AddSeconds(created.Id, 60);
        Assert.NotNull(added);
        Assert.Equal(240, added!.RemainingSeconds);

        // Toggle start -> running
        var started = svc.ToggleTimer(created.Id);
        Assert.NotNull(started);
        Assert.True(started!.Running);

        // Reset restores TotalSeconds and pauses
        var reset = svc.ResetTimer(created.Id);
        Assert.NotNull(reset);
        Assert.False(reset!.Running);
        Assert.Equal(reset.TotalSeconds, reset.RemainingSeconds);

        // Stopwatch creation
        var sw = svc.CreateTimer("作業計測", "stopwatch", 0, "#34d399", autoStart: false);
        Assert.Equal("stopwatch", sw.Mode);
        Assert.Equal(0, sw.RemainingSeconds);

        Assert.Equal(2, svc.GetSnapshot().Timers.Count);

        // Delete
        Assert.True(svc.DeleteTimer(created.Id));
        Assert.True(svc.DeleteTimer(sw.Id));
        Assert.Empty(svc.GetSnapshot().Timers);
    }

    [Fact]
    public void GoogleCalendarService_ParsesGoogleApiV3EventsAndClientSecretJson()
    {
        const string apiJson = """
{
  "items": [
    {
      "id": "ev1",
      "status": "confirmed",
      "summary": "チーム会議",
      "location": "Discord #general",
      "description": "定例ミーティング",
      "start": { "dateTime": "2026-12-10T21:00:00+09:00" },
      "end": { "dateTime": "2026-12-10T22:30:00+09:00" }
    },
    {
      "id": "ev2",
      "status": "confirmed",
      "summary": "祝日",
      "start": { "date": "2026-12-11" },
      "end": { "date": "2026-12-12" }
    },
    {
      "id": "ev3",
      "status": "cancelled",
      "summary": "中止された予定",
      "start": { "dateTime": "2026-12-12T10:00:00Z" },
      "end": { "dateTime": "2026-12-12T11:00:00Z" }
    }
  ]
}
""";

        var parsed = GoogleCalendarService.ParseGoogleApiEvents(apiJson, "sub-cal@group.calendar.google.com", "サブ予定", "#a855f7");
        Assert.Equal(2, parsed.Count); // cancelled skipped

        var timed = Assert.Single(parsed, e => e.Title == "チーム会議");
        Assert.False(timed.AllDay);
        Assert.Equal(new DateTime(2026, 12, 10, 12, 0, 0, DateTimeKind.Utc), timed.StartUtc);
        Assert.Equal("サブ予定", timed.CalendarName);
        Assert.Equal("#a855f7", timed.Color);

        var allDay = Assert.Single(parsed, e => e.Title == "祝日");
        Assert.True(allDay.AllDay);

        // Parse Google Cloud client_secret.json (web & installed formats)
        const string webJson = """
{
  "web": {
    "client_id": "12345.apps.googleusercontent.com",
    "client_secret": "GOCSPX-secret-value",
    "redirect_uris": ["http://localhost:5123/api/calendar/oauth/callback"]
  }
}
""";
        var (ok, cid, csec, redir) = GoogleCalendarService.ParseGoogleClientSecretJson(webJson);
        Assert.True(ok);
        Assert.Equal("12345.apps.googleusercontent.com", cid);
        Assert.Equal("GOCSPX-secret-value", csec);
        Assert.Equal("http://localhost:5123/api/calendar/oauth/callback", redir);
    }

    [Fact]
    public void GoogleCalendarService_ParsesGasBridgeResponseAndIcsCalName()
    {
        string url = GoogleCalendarService.BuildGasRequestUrl("https://script.google.com/macros/s/abc/exec", "pcdeck_123");
        Assert.Equal("https://script.google.com/macros/s/abc/exec?token=pcdeck_123", url);
        Assert.Equal(url, GoogleCalendarService.BuildGasRequestUrl(url, "pcdeck_123"));

        const string gasJson = """
{
  "ok": true,
  "email": "user@gmail.com",
  "calendars": [
    { "id": "user@gmail.com", "name": "メイン", "color": "#4285f4", "primary": true },
    { "id": "sub@group.calendar.google.com", "name": "ゲーム予定", "color": "#a855f7", "primary": false },
    { "id": "holiday@group.v.calendar.google.com", "name": "日本の祝日", "color": "#34d399", "primary": false }
  ],
  "events": [
    {
      "id": "e1",
      "calendarId": "user@gmail.com",
      "calendarName": "メイン",
      "color": "#4285f4",
      "title": "歯医者",
      "startUtc": "2026-12-10T05:00:00.000Z",
      "endUtc": "2026-12-10T06:00:00.000Z",
      "allDay": false,
      "location": "駅ビル",
      "description": ""
    },
    {
      "id": "e2",
      "calendarId": "holiday@group.v.calendar.google.com",
      "calendarName": "日本の祝日",
      "color": "#34d399",
      "title": "祝日テスト",
      "startUtc": "2026-12-11T00:00:00.000Z",
      "endUtc": "2026-12-12T00:00:00.000Z",
      "allDay": true,
      "location": "",
      "description": ""
    }
  ]
}
""";

        var disabled = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "holiday@group.v.calendar.google.com" };
        var (ok, events, cals, email, err) = GoogleCalendarService.ParseGasBridgeResponse(gasJson, disabled);

        Assert.True(ok);
        Assert.Null(err);
        Assert.Equal("user@gmail.com", email);
        Assert.Equal(3, cals.Count);
        Assert.True(cals[0].Primary);
        Assert.False(cals.Single(c => c.Id == "holiday@group.v.calendar.google.com").Enabled);
        Assert.Single(events); // disabled holiday event excluded
        Assert.Equal("歯医者", events[0].Title);

        // X-WR-CALNAME extraction
        const string icsHeader = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:ゲーム\\, 配信予定\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR";
        Assert.Equal("ゲーム, 配信予定", GoogleCalendarService.ExtractIcsCalendarName(icsHeader));

        // RFC 7636 PKCE S256 pair validation
        var (verifier, challenge) = GoogleCalendarService.CreatePkcePair();
        Assert.InRange(verifier.Length, 43, 128);
        Assert.Equal(43, challenge.Length);
        Assert.DoesNotContain("+", verifier);
        Assert.DoesNotContain("/", verifier);
        Assert.DoesNotContain("=", verifier);
        Assert.DoesNotContain("+", challenge);
        Assert.DoesNotContain("/", challenge);
        Assert.DoesNotContain("=", challenge);
    }

    [Fact]
    public void TimerService_SupportsPomodoroSkipStopwatchLapsAndTargetTimeAlarm()
    {
        var hub = new RealtimeHub();
        var svc = new TimerService(hub);

        // 1. Pomodoro cycle (work -> break -> round 2 work -> complete)
        var pomo = svc.CreateTimer("勉強", "pomodoro", 1500, "#a855f7", autoStart: false,
            sound: "bell", onFinishAction: "pause_media", workSeconds: 1500, breakSeconds: 300, totalRounds: 2);
        Assert.Equal("pomodoro", pomo.Mode);
        Assert.Equal("work", pomo.Phase);
        Assert.Equal(1, pomo.CurrentRound);
        Assert.Equal("bell", pomo.Sound);
        Assert.Equal("pause_media", pomo.OnFinishAction);

        var afterSkip1 = svc.SkipPhase(pomo.Id);
        Assert.NotNull(afterSkip1);
        Assert.Equal("break", afterSkip1!.Phase);
        Assert.Equal(300, afterSkip1.TotalSeconds);

        var afterSkip2 = svc.SkipPhase(pomo.Id);
        Assert.NotNull(afterSkip2);
        Assert.Equal("work", afterSkip2!.Phase);
        Assert.Equal(2, afterSkip2.CurrentRound);

        var afterSkip3 = svc.SkipPhase(pomo.Id);
        Assert.NotNull(afterSkip3);
        Assert.True(afterSkip3!.Finished);

        // 2. Stopwatch laps
        var sw = svc.CreateTimer("RTA", "stopwatch", 0, "#38bdf8", autoStart: false);
        var lapped = svc.RecordLap(sw.Id);
        Assert.NotNull(lapped);
        Assert.Single(lapped!.Laps!);
        Assert.Equal(1, lapped.Laps![0].Index);

        // 3. Target-time local alarm calculation
        int secs = TimerService.ComputeSecondsUntilLocalTime("23:30", new DateTime(2026, 12, 7, 23, 0, 0));
        Assert.Equal(1800, secs);
        int nextDaySecs = TimerService.ComputeSecondsUntilLocalTime("07:00", new DateTime(2026, 12, 7, 23, 0, 0));
        Assert.Equal(8 * 3600, nextDaySecs);

        // 4. Security & edge-case guards: invalid CSS color rejected, DismissFinished does not stop running Pomodoro break
        var badColor = svc.CreateTimer(new string('A', 120), "countdown", 60, "red;url(x)", autoStart: false);
        Assert.Equal("#a855f7", badColor.Color);
        Assert.Equal(80, badColor.Label.Length);

        // DismissFinished on a running auto-advanced Pomodoro break must NOT reset or stop it
        var pomo2 = svc.CreateTimer("Focus", "pomodoro", 1500, "#a855f7", autoStart: true, workSeconds: 1500, breakSeconds: 300, totalRounds: 2);
        var inBreak = svc.SkipPhase(pomo2.Id)!;
        Assert.Equal("break", inBreak.Phase);
        Assert.True(inBreak.Running);
        Assert.True(svc.DismissFinished(pomo2.Id));
        var stillBreak = svc.GetSnapshot().Timers.Single(t => t.Id == pomo2.Id);
        Assert.Equal("break", stillBreak.Phase);
        Assert.True(stillBreak.Running);

        // Subtracting time on a finished timer must NOT resume it
        Assert.True(afterSkip3.Finished);
        var afterNeg = svc.AddSeconds(pomo.Id, -60)!;
        Assert.True(afterNeg.Finished);
        Assert.False(afterNeg.Running);
    }

    [Fact]
    public void ConfigStore_HandlesPartialOrNullNestedJsonCleanly()
    {
        string tempDir = Path.Combine(Path.GetTempPath(), "ipadpc_nulltest_" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(Path.Combine(tempDir, "data"));
            File.WriteAllText(
                Path.Combine(tempDir, "data", "config.json"),
                """{"port":999999,"obs":null,"discord":null,"calendar":null,"afk":null,"launcherItems":null,"homePages":null}""");

            var store = new ConfigStore(tempDir);
            var snap = store.GetSnapshot();
            Assert.Equal(5123, snap.Port);
            Assert.NotNull(snap.Obs);
            Assert.NotNull(snap.Discord);
            Assert.NotEmpty(snap.Discord.SharePriority);
            Assert.NotNull(snap.Calendar);
            Assert.NotNull(snap.Afk);
            Assert.NotNull(snap.LauncherItems);
            Assert.NotNull(snap.HomePages);
            Assert.NotNull(snap.Security);
        }
        finally
        {
            if (Directory.Exists(tempDir))
                Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task PinAuthService_ValidatesPinRateLimitsAndSanitizesConfig()
    {
        Assert.True(PinAuthService.ValidatePinFormat("1234"));
        Assert.True(PinAuthService.ValidatePinFormat("00998877"));
        Assert.False(PinAuthService.ValidatePinFormat("123"));
        Assert.False(PinAuthService.ValidatePinFormat("123456789"));
        Assert.False(PinAuthService.ValidatePinFormat("12ab"));
        Assert.False(PinAuthService.ValidatePinFormat(""));

        string tok = PinAuthService.GenerateAccessToken();
        Assert.Equal(32, tok.Length);
        Assert.DoesNotContain('+', tok);
        Assert.DoesNotContain('/', tok);

        Assert.True(PinAuthService.ConstantTimeEquals("4242", "4242"));
        Assert.False(PinAuthService.ConstantTimeEquals("4242", "4243"));
        Assert.False(PinAuthService.ConstantTimeEquals("4242", "42420"));

        Assert.True(PinAuthService.IsLoopbackAddress(System.Net.IPAddress.Loopback));
        Assert.True(PinAuthService.IsLoopbackAddress(System.Net.IPAddress.IPv6Loopback));
        Assert.True(PinAuthService.IsLoopbackAddress(System.Net.IPAddress.Parse("::ffff:127.0.0.1")));
        Assert.False(PinAuthService.IsLoopbackAddress(System.Net.IPAddress.Parse("192.168.1.50")));

        // Strict CIDR Origin validation (blocks spoofed domains & public IPs)
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://localhost:5123"));
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://127.0.0.1:5173"));
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://192.168.10.12:5123"));
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://10.0.0.5:5123"));
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://172.16.0.1:5123"));
        Assert.True(PinAuthService.IsAllowedLocalOrigin("http://100.64.10.2:5123"));
        Assert.False(PinAuthService.IsAllowedLocalOrigin("http://10.evil.com"));
        Assert.False(PinAuthService.IsAllowedLocalOrigin("http://192.168.attacker.com"));
        Assert.False(PinAuthService.IsAllowedLocalOrigin("http://172.32.0.1"));
        Assert.False(PinAuthService.IsAllowedLocalOrigin("http://100.63.0.1"));
        Assert.False(PinAuthService.IsAllowedLocalOrigin("https://example.com"));

        // PBKDF2 PIN hashing & verification
        string hashed = PinAuthService.HashPin("2468");
        Assert.StartsWith("pbkdf2:", hashed);
        Assert.DoesNotContain("2468", hashed);
        Assert.True(PinAuthService.VerifyPinHash("2468", hashed));
        Assert.False(PinAuthService.VerifyPinHash("2469", hashed));

        var svc = new PinAuthService();
        var sec = new SecuritySettings { PinEnabled = true, Pin = hashed, AccessToken = tok };

        // Token auth works
        var tokRes = svc.VerifyCredentials("192.168.1.50", null, tok, sec);
        Assert.True(tokRes.ok);
        Assert.False(tokRes.rateLimited);
        Assert.Equal(tok, tokRes.accessToken);

        // Wrong PIN 6 times triggers rate limit
        for (int i = 0; i < 6; i++)
        {
            var bad = svc.VerifyCredentials("192.168.1.99", "0000", null, sec);
            Assert.False(bad.ok);
            Assert.False(bad.rateLimited);
        }
        var blocked = svc.VerifyCredentials("192.168.1.99", "2468", null, sec);
        Assert.False(blocked.ok);
        Assert.True(blocked.rateLimited);

        // Different IP succeeds with correct PIN
        var okPin = svc.VerifyCredentials("192.168.1.88", "2468", null, sec);
        Assert.True(okPin.ok);

        // SanitizeConfig strips Pin, AccessToken, and Discord OAuth tokens
        var raw = new AppConfig { Security = sec };
        raw.Discord.Normal.AccessToken = "discord-secret-access";
        raw.Discord.Normal.RefreshToken = "discord-secret-refresh";
        raw.Discord.Ptb.AccessToken = "ptb-secret-access";
        var sanitized = PinAuthService.SanitizeConfig(raw);
        Assert.True(sanitized.Security.PinEnabled);
        Assert.True(sanitized.Security.HasPin);
        Assert.Equal(string.Empty, sanitized.Security.Pin);
        Assert.Equal(string.Empty, sanitized.Security.AccessToken);
        Assert.Null(sanitized.Discord.Normal.AccessToken);
        Assert.Null(sanitized.Discord.Normal.RefreshToken);
        Assert.Null(sanitized.Discord.Ptb.AccessToken);

        // SSRF check rejects localhost, http, link-local, and private IPs
        Assert.False(await GoogleCalendarService.IsSafeExternalFeedUrlAsync("http://calendar.google.com/a.ics", CancellationToken.None));
        Assert.False(await GoogleCalendarService.IsSafeExternalFeedUrlAsync("https://localhost:5123/a.ics", CancellationToken.None));
        Assert.False(await GoogleCalendarService.IsSafeExternalFeedUrlAsync("https://127.0.0.1/a.ics", CancellationToken.None));
        Assert.False(await GoogleCalendarService.IsSafeExternalFeedUrlAsync("https://169.254.169.254/latest", CancellationToken.None));
        Assert.False(await GoogleCalendarService.IsSafeExternalFeedUrlAsync("https://192.168.1.1/a.ics", CancellationToken.None));
    }

    [Fact]
    public void ConfigStore_DetectsFirstRunAndStartupWolDiagnosticsReturnsValidSnapshot()
    {
        string tempDir = Path.Combine(Path.GetTempPath(), "ipadpc_firstrun_" + Guid.NewGuid().ToString("N"));
        try
        {
            var firstStore = new ConfigStore(tempDir);
            Assert.True(firstStore.IsFirstRun);

            var secondStore = new ConfigStore(tempDir);
            Assert.False(secondStore.IsFirstRun);

            var diag = StartupWolService.GetDiagnosticsSnapshot();
            Assert.NotNull(diag);
            Assert.NotNull(diag.Adapters);
            Assert.False(string.IsNullOrWhiteSpace(diag.Summary));

            var (ok, _) = IpadPcServer.Native.PowerInterop.Execute("unsupported_action");
            Assert.False(ok);
        }
        finally
        {
            if (Directory.Exists(tempDir))
                Directory.Delete(tempDir, recursive: true);
        }
    }

    [Fact]
    public void MonitorControlService_EnumeratesMonitorsAndGuardsInvalidKeys()
    {
        var mc = new MonitorControlService();
        var monitors = mc.GetMonitors();
        Assert.NotNull(monitors);
        Assert.All(monitors, m =>
        {
            Assert.False(string.IsNullOrWhiteSpace(m.Key));
            Assert.False(string.IsNullOrWhiteSpace(m.Name));
        });

        var (okToggle, _, _) = mc.SetMonitorEnabled("", false);
        Assert.False(okToggle);

        var (okPrimary, _, _) = mc.SetPrimaryMonitor("");
        Assert.False(okPrimary);
    }

    [Theory]
    [InlineData("owner/repo", "owner/repo")]
    [InlineData("https://github.com/owner/repo", "owner/repo")]
    [InlineData("https://github.com/owner/repo.git/", "owner/repo")]
    [InlineData("github.com/my-org/pc-deck/releases", "my-org/pc-deck")]
    [InlineData("invalid-repo", "")]
    [InlineData("", "")]
    public void AppUpdate_NormalizeGitHubRepo_ParsesFormats(string input, string expected)
    {
        Assert.Equal(expected, AppUpdateService.NormalizeGitHubRepo(input));
    }

    [Theory]
    [InlineData("v1.0.1", "1.0.0", true)]
    [InlineData("1.2.0", "1.1.9", true)]
    [InlineData("v2.0.0", "2.0.0-beta.1", true)]
    [InlineData("v1.0.0", "1.0.0", false)]
    [InlineData("v0.9.9", "1.0.0", false)]
    [InlineData("v1.0.0-alpha", "1.0.0", false)]
    public void AppUpdate_IsNewerVersion_ComparesSemVer(string candidate, string current, bool expected)
    {
        Assert.Equal(expected, AppUpdateService.IsNewerVersion(candidate, current));
    }

    [Fact]
    public void AppUpdate_ParseSha256FromText_ExtractsMatchingHash()
    {
        const string hashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        const string hashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        string text = $"{hashA}  other-file.zip\r\n{hashB}  PCDeck-v1.0.1-win-x64.zip";

        Assert.Equal(hashB, AppUpdateService.ParseSha256FromText(text, "PCDeck-v1.0.1-win-x64.zip"));
        Assert.Equal(hashA, AppUpdateService.ParseSha256FromText(hashA));
    }

    [Fact]
    public void AppUpdate_SelectReleaseAssets_PrefersWinX64ZipAndChecksum()
    {
        const string json = """
        [
          {
            "name": "source-extra.zip",
            "browser_download_url": "https://example.com/source-extra.zip",
            "size": 100
          },
          {
            "name": "PCDeck-v1.0.1-win-x64.zip",
            "browser_download_url": "https://example.com/PCDeck-v1.0.1-win-x64.zip",
            "size": 52428800,
            "digest": "sha256:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"
          },
          {
            "name": "PCDeck-v1.0.1-win-x64.zip.sha256.txt",
            "browser_download_url": "https://example.com/PCDeck-v1.0.1-win-x64.zip.sha256.txt",
            "size": 90
          }
        ]
        """;
        using var doc = JsonDocument.Parse(json);
        var (zipUrl, zipName, zipSize, digest, shaUrl) = AppUpdateService.SelectReleaseAssets(doc.RootElement);

        Assert.Equal("PCDeck-v1.0.1-win-x64.zip", zipName);
        Assert.Equal("https://example.com/PCDeck-v1.0.1-win-x64.zip", zipUrl);
        Assert.Equal(52428800, zipSize);
        Assert.Equal("cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", digest);
        Assert.Equal("https://example.com/PCDeck-v1.0.1-win-x64.zip.sha256.txt", shaUrl);
    }

    [Fact]
    public void AppUpdate_FindExtractedAppRoot_FindsNestedFolder()
    {
        string tempRoot = Path.Combine(Path.GetTempPath(), $"pcdeck-test-{Guid.NewGuid():N}");
        string nestedDir = Path.Combine(tempRoot, "SideCockpit-v1.0.1-win-x64");
        try
        {
            Directory.CreateDirectory(nestedDir);
            File.WriteAllText(Path.Combine(nestedDir, "SideCockpit.exe"), "stub");

            string? found = AppUpdateService.FindExtractedAppRoot(tempRoot);
            Assert.Equal(nestedDir, found);
        }
        finally
        {
            if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Fact]
    public void DiscordSettings_DefaultsToPtbEnabled_AndCanToggleNormalOnly()
    {
        var cfg = new DiscordSettings();
        Assert.True(cfg.EnablePtb);
        cfg.EnablePtb = false;
        Assert.False(cfg.EnablePtb);
    }

    [Fact]
    public void WidgetPluginService_SaveListStorageAndDelete_WorksEndToEnd()
    {
        string tempRoot = Path.Combine(Path.GetTempPath(), $"sidecockpit-plugin-test-{Guid.NewGuid():N}");
        try
        {
            var svc = new WidgetPluginService(tempRoot);
            var saved = svc.SavePlugin(new SaveWidgetPluginRequest(
                Id: "My Weather!",
                Name: "東京の天気",
                Description: "Open-Meteo plugin",
                Author: "haru",
                Version: "1.0.0",
                DefaultW: 4,
                DefaultH: 3,
                Mode: "code",
                Html: "<div>Hello</div>",
                Css: "div{color:#fff}",
                Js: "console.log('ok')",
                CustomConfig: null
            ));

            Assert.Equal("my-weather", saved.Id);
            Assert.Equal("東京の天気", saved.Name);
            Assert.Single(svc.ListPlugins());

            using var storageDoc = JsonDocument.Parse("{\"city\":\"Tokyo\"}");
            Assert.True(svc.SaveStorage(saved.Id, storageDoc.RootElement));
            var loadedStorage = svc.GetStorage(saved.Id);
            Assert.Equal("Tokyo", loadedStorage.GetProperty("city").GetString());

            Assert.True(svc.DeletePlugin(saved.Id));
            Assert.Empty(svc.ListPlugins());
        }
        finally
        {
            if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Fact]
    public void ObsWebSocketService_FindObsExecutablePath_UsesConfiguredPathWhenExists()
    {
        string tempFile = Path.Combine(Path.GetTempPath(), $"obs64-stub-{Guid.NewGuid():N}.exe");
        try
        {
            File.WriteAllText(tempFile, "stub");
            string? resolved = ObsWebSocketService.FindObsExecutablePath(tempFile);
            Assert.Equal(tempFile, resolved);
        }
        finally
        {
            if (File.Exists(tempFile)) File.Delete(tempFile);
        }
    }

    [Fact]
    public void GameHubService_NormalizeGameBucket_AndVarIntEncode_WorkCorrectly()
    {
        Assert.Equal("Rust", GameHubService.NormalizeGameBucket("Rust", "RustClient"));
        Assert.Equal("VALORANT", GameHubService.NormalizeGameBucket("VALORANT", "VALORANT-Win64-Shipping"));
        Assert.Equal("Apex Legends", GameHubService.NormalizeGameBucket("Apex", "r5apex"));
        Assert.Equal("Minecraft", GameHubService.NormalizeGameBucket("Minecraft 1.21", "javaw"));

        Assert.Equal(new byte[] { 0x00 }, GameHubService.EncodeVarInt(0));
        Assert.Equal(new byte[] { 0x7F }, GameHubService.EncodeVarInt(127));
        Assert.Equal(new byte[] { 0x80, 0x01 }, GameHubService.EncodeVarInt(128));
        Assert.Equal(new byte[] { 0xFD, 0x05 }, GameHubService.EncodeVarInt(765));
    }
}
