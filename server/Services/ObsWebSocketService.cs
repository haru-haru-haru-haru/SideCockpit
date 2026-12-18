using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using IpadPcServer.Models;
using Microsoft.Win32;

namespace IpadPcServer.Services;

/// <summary>
/// Native OBS Studio WebSocket v5 client supporting SHA-256 authentication,
/// live recording status/duration tracking, replay buffer clip saving, and automatic reconnection.
/// </summary>
public sealed class ObsWebSocketService : BackgroundService
{
    private readonly ConfigStore _configStore;
    private readonly RealtimeHub _hub;
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly SemaphoreSlim _launchLock = new(1, 1);
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonElement>> _pendingRequests = new();

    private CancellationTokenSource? _connectionCts;
    private ClientWebSocket? _ws;
    private bool _connected;
    private bool _recording;
    private bool _recordPaused;
    private DateTime? _recordStartUtc;
    private long _recordBaseDurationMs;
    private bool _replayBufferActive;
    private string? _lastError;

    public ObsWebSocketService(ConfigStore configStore, RealtimeHub hub)
    {
        _configStore = configStore;
        _hub = hub;
    }

    public ObsSnapshotDto GetSnapshot()
    {
        var obsCfg = _configStore.GetSnapshot().Obs;
        long durationMs = _recordBaseDurationMs;
        if (_recording && !_recordPaused && _recordStartUtc.HasValue)
        {
            durationMs += (long)(DateTime.UtcNow - _recordStartUtc.Value).TotalMilliseconds;
        }

        return new ObsSnapshotDto(
            Enabled: obsCfg.Enabled,
            Connected: _connected,
            Recording: _recording,
            RecordPaused: _recordPaused,
            RecordDurationMs: Math.Max(0, durationMs),
            ReplayBufferActive: _replayBufferActive,
            LastError: _lastError,
            Host: obsCfg.Host,
            Port: obsCfg.Port
        );
    }

    public void TriggerReconnect()
    {
        try { _connectionCts?.Cancel(); } catch { }
    }

    public static string ComputeAuthResponse(string password, string salt, string challenge)
    {
        byte[] secretHash = SHA256.HashData(Encoding.UTF8.GetBytes(password + salt));
        string base64Secret = Convert.ToBase64String(secretHash);
        byte[] authHash = SHA256.HashData(Encoding.UTF8.GetBytes(base64Secret + challenge));
        return Convert.ToBase64String(authHash);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var cfg = _configStore.GetSnapshot().Obs;
            if (!cfg.Enabled)
            {
                ResetState(null);
                await BroadcastStateAsync();
                await DelayQuietly(2000, stoppingToken);
                continue;
            }

            using var connCts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            _connectionCts = connCts;

            try
            {
                await RunConnectionLoopAsync(cfg, connCts.Token);
            }
            catch (OperationCanceledException)
            {
                // Reconnect triggered or service stopping
            }
            catch (Exception ex)
            {
                ResetState(ex.Message);
                await BroadcastStateAsync();
            }

            if (!stoppingToken.IsCancellationRequested)
                await DelayQuietly(4000, stoppingToken);
        }
    }

    private async Task RunConnectionLoopAsync(ObsSettings cfg, CancellationToken ct)
    {
        using var ws = new ClientWebSocket();
        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(15);
        var uri = new Uri($"ws://{cfg.Host}:{cfg.Port}");

        using var connectTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        connectTimeout.CancelAfter(TimeSpan.FromSeconds(4));

        await ws.ConnectAsync(uri, connectTimeout.Token);
        _ws = ws;

        // 1. Expect Hello (op: 0)
        var helloDoc = await ReceiveJsonAsync(ws, ct);
        if (helloDoc is null || helloDoc.RootElement.GetProperty("op").GetInt32() != 0)
            throw new InvalidOperationException("OBS WebSocket Hello を受信できませんでした");

        var d = helloDoc.RootElement.GetProperty("d");
        string? authString = null;
        if (d.TryGetProperty("authentication", out var authEl) && authEl.ValueKind == JsonValueKind.Object)
        {
            string challenge = authEl.GetProperty("challenge").GetString() ?? string.Empty;
            string salt = authEl.GetProperty("salt").GetString() ?? string.Empty;
            authString = ComputeAuthResponse(cfg.Password, salt, challenge);
        }

        // 2. Send Identify (op: 1) — subscribe to Outputs events (1 << 6 = 64)
        var identifyData = new Dictionary<string, object?>
        {
            ["rpcVersion"] = 1,
            ["eventSubscriptions"] = 64
        };
        if (authString is not null)
            identifyData["authentication"] = authString;

        await SendJsonAsync(ws, new { op = 1, d = identifyData }, ct);

        // 3. Expect Identified (op: 2)
        var identifiedDoc = await ReceiveJsonAsync(ws, ct);
        if (identifiedDoc is null || identifiedDoc.RootElement.GetProperty("op").GetInt32() != 2)
            throw new InvalidOperationException("OBS WebSocket 認証に失敗しました（パスワードを確認してください）");

        _connected = true;
        _lastError = null;
        await BroadcastStateAsync();

        // Start receive loop before querying initial status
        var receiveTask = ReceiveLoopAsync(ws, ct);
        await QueryInitialStatusesAsync();
        await receiveTask;
    }

    private async Task QueryInitialStatusesAsync()
    {
        try
        {
            var recResp = await SendRequestAsync("GetRecordStatus");
            if (recResp.HasValue && recResp.Value.TryGetProperty("responseData", out var rData))
            {
                _recording = rData.TryGetProperty("outputActive", out var active) && active.GetBoolean();
                _recordPaused = rData.TryGetProperty("outputPaused", out var paused) && paused.GetBoolean();
                _recordBaseDurationMs = rData.TryGetProperty("outputDuration", out var dur) ? dur.GetInt64() : 0;
                _recordStartUtc = _recording && !_recordPaused ? DateTime.UtcNow : null;
            }
        }
        catch { }

        try
        {
            var repResp = await SendRequestAsync("GetReplayBufferStatus");
            if (repResp.HasValue && repResp.Value.TryGetProperty("responseData", out var repData))
            {
                _replayBufferActive = repData.TryGetProperty("outputActive", out var active) && active.GetBoolean();
            }
        }
        catch
        {
            _replayBufferActive = false;
        }

        await BroadcastStateAsync();
    }

    private async Task ReceiveLoopAsync(ClientWebSocket ws, CancellationToken ct)
    {
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            var doc = await ReceiveJsonAsync(ws, ct);
            if (doc is null) break;

            using (doc)
            {
                int op = doc.RootElement.GetProperty("op").GetInt32();
                if (op == 7) // RequestResponse
                {
                    var d = doc.RootElement.GetProperty("d");
                    string reqId = d.GetProperty("requestId").GetString() ?? string.Empty;
                    if (_pendingRequests.TryRemove(reqId, out var tcs))
                    {
                        tcs.TrySetResult(d.Clone());
                    }
                }
                else if (op == 5) // Event
                {
                    await HandleEventAsync(doc.RootElement.GetProperty("d"));
                }
            }
        }

        ResetState(null);
        await BroadcastStateAsync();
    }

    private async Task HandleEventAsync(JsonElement d)
    {
        string eventType = d.TryGetProperty("eventType", out var et) ? (et.GetString() ?? string.Empty) : string.Empty;
        if (!d.TryGetProperty("eventData", out var data)) return;

        switch (eventType)
        {
            case "RecordStateChanged":
                bool active = data.TryGetProperty("outputActive", out var a) && a.GetBoolean();
                string state = data.TryGetProperty("outputState", out var s) ? (s.GetString() ?? string.Empty) : string.Empty;
                _recording = active;
                _recordPaused = state.Contains("PAUSED", StringComparison.OrdinalIgnoreCase);
                if (active && !_recordPaused)
                {
                    _recordBaseDurationMs = 0;
                    _recordStartUtc = DateTime.UtcNow;
                }
                else if (!active)
                {
                    _recordBaseDurationMs = 0;
                    _recordStartUtc = null;
                }
                await BroadcastStateAsync();
                break;

            case "ReplayBufferStateChanged":
                _replayBufferActive = data.TryGetProperty("outputActive", out var ra) && ra.GetBoolean();
                await BroadcastStateAsync();
                break;

            case "ReplayBufferSaved":
                string savedPath = data.TryGetProperty("savedReplayPath", out var sp) ? (sp.GetString() ?? string.Empty) : string.Empty;
                string fileName = string.IsNullOrWhiteSpace(savedPath) ? "クリップ" : Path.GetFileName(savedPath);
                await _hub.BroadcastAsync("obs:toast", new { kind = "success", message = $"クリップを保存しました: {fileName}" });
                break;
        }
    }

    public static string? FindObsExecutablePath(string? configuredPath = null)
    {
        if (!string.IsNullOrWhiteSpace(configuredPath))
        {
            string trimmed = configuredPath.Trim().Trim('"');
            if (File.Exists(trimmed)) return trimmed;
        }

        string[] candidates =
        [
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "obs-studio", "bin", "64bit", "obs64.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "obs-studio", "bin", "64bit", "obs64.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam", "steamapps", "common", "OBS Studio", "bin", "64bit", "obs64.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Steam", "steamapps", "common", "OBS Studio", "bin", "64bit", "obs64.exe")
        ];

        foreach (string path in candidates)
        {
            if (File.Exists(path)) return path;
        }

        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\OBS Studio")
                ?? Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\OBS Studio");
            if (key?.GetValue(null) is string installRoot && !string.IsNullOrWhiteSpace(installRoot))
            {
                string regExe = Path.Combine(installRoot.Trim().Trim('"'), "bin", "64bit", "obs64.exe");
                if (File.Exists(regExe)) return regExe;
            }
        }
        catch { }

        return null;
    }

    private async Task<(bool ok, string? error)> EnsureConnectedOrLaunchAsync()
    {
        if (_connected) return (true, null);

        var cfg = _configStore.GetSnapshot().Obs;
        if (!cfg.AutoLaunchOnAction)
            return (false, "OBS Studio に接続されていません（OBSを起動しWebSocketを有効にしてください）");

        await _launchLock.WaitAsync();
        try
        {
            if (_connected) return (true, null);

            if (!cfg.Enabled)
            {
                _configStore.Update(c => c.Obs.Enabled = true);
            }

            bool isRunning = Process.GetProcessesByName("obs64").Length > 0
                || Process.GetProcessesByName("obs32").Length > 0;

            if (!isRunning)
            {
                string? exePath = FindObsExecutablePath(cfg.ExecutablePath);
                if (string.IsNullOrWhiteSpace(exePath))
                {
                    return (false, "OBS Studio が見つかりませんでした。設定の OBS 実行ファイルパスを指定してください。");
                }

                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = exePath,
                        WorkingDirectory = Path.GetDirectoryName(exePath) ?? AppContext.BaseDirectory,
                        Arguments = cfg.LaunchMinimizedToTray ? "--minimize-to-tray" : string.Empty,
                        UseShellExecute = true
                    };
                    Process.Start(psi);
                }
                catch (Exception ex)
                {
                    return (false, $"OBS Studio の起動に失敗しました: {ex.Message}");
                }
            }

            TriggerReconnect();
            var deadline = DateTime.UtcNow.AddSeconds(15);
            int attempt = 0;
            while (DateTime.UtcNow < deadline)
            {
                if (_connected) return (true, null);
                await Task.Delay(500);
                attempt++;
                if (attempt % 4 == 0 && !_connected)
                {
                    TriggerReconnect();
                }
            }

            return (false, "OBS を起動しましたが WebSocket へ接続できませんでした（OBS の「ツール → WebSocket サーバー設定」が有効か確認してください）");
        }
        finally
        {
            _launchLock.Release();
        }
    }

    public async Task<(bool ok, string message)> ToggleRecordAsync()
    {
        var (ready, err) = await EnsureConnectedOrLaunchAsync();
        if (!ready)
            return (false, err ?? "OBS Studio に接続されていません");

        var resp = await SendRequestAsync("ToggleRecord");
        if (!resp.HasValue)
            return (false, "OBS からの応答がタイムアウトしました");

        bool ok = resp.Value.TryGetProperty("requestStatus", out var st) && st.TryGetProperty("result", out var r) && r.GetBoolean();
        if (!ok)
        {
            string comment = st.TryGetProperty("comment", out var c) ? (c.GetString() ?? "録画切替に失敗しました") : "録画切替に失敗しました";
            return (false, comment);
        }

        await QueryInitialStatusesAsync();
        return (true, _recording ? "録画を開始しました" : "録画を停止しました");
    }

    public async Task<(bool ok, string message, bool replayInactive)> SaveClipAsync()
    {
        var (ready, err) = await EnsureConnectedOrLaunchAsync();
        if (!ready)
            return (false, err ?? "OBS Studio に接続されていません", false);

        if (!_replayBufferActive)
            return (false, "OBS のリプレイバッファが停止中です", true);

        var resp = await SendRequestAsync("SaveReplayBuffer");
        if (!resp.HasValue)
            return (false, "OBS からの応答がタイムアウトしました", false);

        bool ok = resp.Value.TryGetProperty("requestStatus", out var st) && st.TryGetProperty("result", out var r) && r.GetBoolean();
        if (!ok)
        {
            string comment = st.TryGetProperty("comment", out var c) ? (c.GetString() ?? "クリップ保存に失敗しました") : "クリップ保存に失敗しました";
            return (false, comment, false);
        }

        return (true, "クリップ保存をリクエストしました", false);
    }

    public async Task<(bool ok, string message)> StartReplayBufferAsync()
    {
        var (ready, err) = await EnsureConnectedOrLaunchAsync();
        if (!ready)
            return (false, err ?? "OBS Studio に接続されていません");

        var resp = await SendRequestAsync("StartReplayBuffer");
        if (!resp.HasValue)
            return (false, "OBS からの応答がタイムアウトしました");

        bool ok = resp.Value.TryGetProperty("requestStatus", out var st) && st.TryGetProperty("result", out var r) && r.GetBoolean();
        if (!ok)
        {
            string comment = st.TryGetProperty("comment", out var c) ? (c.GetString() ?? "リプレイバッファ開始に失敗しました（OBS設定で有効化してください）") : "リプレイバッファ開始に失敗しました";
            return (false, comment);
        }

        await QueryInitialStatusesAsync();
        return (true, "リプレイバッファを開始しました");
    }

    public async Task<(bool ok, string message)> ToggleReplayBufferAsync()
    {
        var (ready, err) = await EnsureConnectedOrLaunchAsync();
        if (!ready)
            return (false, err ?? "OBS Studio に接続されていません");

        string reqType = _replayBufferActive ? "StopReplayBuffer" : "StartReplayBuffer";
        var resp = await SendRequestAsync(reqType);
        if (!resp.HasValue)
            return (false, "OBS からの応答がタイムアウトしました");

        bool ok = resp.Value.TryGetProperty("requestStatus", out var st) && st.TryGetProperty("result", out var r) && r.GetBoolean();
        if (!ok)
        {
            string comment = st.TryGetProperty("comment", out var c)
                ? (c.GetString() ?? "リプレイバッファ切替に失敗しました（OBS設定でリプレイバッファを有効にしてください）")
                : "リプレイバッファ切替に失敗しました";
            return (false, comment);
        }

        await QueryInitialStatusesAsync();
        return (true, _replayBufferActive ? "リプレイバッファを開始しました" : "リプレイバッファを停止しました");
    }

    public async Task<(bool ok, string message)> TestConnectionAsync(ObsSettings settings)
    {
        using var ws = new ClientWebSocket();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        try
        {
            await ws.ConnectAsync(new Uri($"ws://{settings.Host}:{settings.Port}"), cts.Token);
            var hello = await ReceiveJsonAsync(ws, cts.Token);
            if (hello is null || hello.RootElement.GetProperty("op").GetInt32() != 0)
                return (false, "OBS WebSocket サーバーではありません");

            var d = hello.RootElement.GetProperty("d");
            string? auth = null;
            if (d.TryGetProperty("authentication", out var authEl) && authEl.ValueKind == JsonValueKind.Object)
            {
                auth = ComputeAuthResponse(
                    settings.Password,
                    authEl.GetProperty("salt").GetString() ?? string.Empty,
                    authEl.GetProperty("challenge").GetString() ?? string.Empty
                );
            }

            var idData = new Dictionary<string, object?> { ["rpcVersion"] = 1 };
            if (auth is not null) idData["authentication"] = auth;
            await SendJsonAsync(ws, new { op = 1, d = idData }, cts.Token);

            var resp = await ReceiveJsonAsync(ws, cts.Token);
            if (resp is not null && resp.RootElement.GetProperty("op").GetInt32() == 2)
                return (true, "OBS Studio への接続に成功しました！");

            return (false, "認証に失敗しました（パスワードを確認してください）");
        }
        catch (Exception ex)
        {
            return (false, $"接続失敗: {ex.Message}");
        }
    }

    private async Task<JsonElement?> SendRequestAsync(string requestType, object? requestData = null)
    {
        var ws = _ws;
        if (ws is null || ws.State != WebSocketState.Open) return null;

        string reqId = Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingRequests[reqId] = tcs;

        try
        {
            var d = new Dictionary<string, object?>
            {
                ["requestType"] = requestType,
                ["requestId"] = reqId
            };
            if (requestData is not null) d["requestData"] = requestData;

            await SendJsonAsync(ws, new { op = 6, d }, CancellationToken.None);
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            return await tcs.Task.WaitAsync(timeout.Token);
        }
        catch
        {
            _pendingRequests.TryRemove(reqId, out _);
            return null;
        }
    }

    private async Task SendJsonAsync(ClientWebSocket ws, object payload, CancellationToken ct)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        await _sendLock.WaitAsync(ct);
        try
        {
            if (ws.State == WebSocketState.Open)
                await ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
        }
        finally
        {
            _sendLock.Release();
        }
    }

    private static async Task<JsonDocument?> ReceiveJsonAsync(ClientWebSocket ws, CancellationToken ct)
    {
        var buffer = new byte[8192];
        using var ms = new MemoryStream();
        while (true)
        {
            var res = await ws.ReceiveAsync(buffer, ct);
            if (res.MessageType == WebSocketMessageType.Close) return null;
            ms.Write(buffer, 0, res.Count);
            if (res.EndOfMessage) break;
        }
        return JsonDocument.Parse(ms.ToArray());
    }

    private void ResetState(string? error)
    {
        _ws = null;
        _connected = false;
        _recording = false;
        _recordPaused = false;
        _recordStartUtc = null;
        _recordBaseDurationMs = 0;
        _replayBufferActive = false;
        _lastError = error;
        foreach (var kv in _pendingRequests)
            kv.Value.TrySetCanceled();
        _pendingRequests.Clear();
    }

    private Task BroadcastStateAsync() => _hub.BroadcastAsync("obs:update", GetSnapshot());

    private static async Task DelayQuietly(int ms, CancellationToken ct)
    {
        try { await Task.Delay(ms, ct); } catch (OperationCanceledException) { }
    }
}
