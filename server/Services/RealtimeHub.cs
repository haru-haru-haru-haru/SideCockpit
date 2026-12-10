using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed class RealtimeHub
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly ConcurrentDictionary<string, WebSocket> _sockets = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _sendLocks = new();

    public int ConnectedCount => _sockets.Count;

    public string Register(WebSocket socket)
    {
        string id = Guid.NewGuid().ToString("N");
        _sockets[id] = socket;
        _sendLocks[id] = new SemaphoreSlim(1, 1);
        return id;
    }

    public void Unregister(string id)
    {
        _sockets.TryRemove(id, out _);
        // Remove reference without forcefully disposing while an in-flight sender may still be releasing it
        _sendLocks.TryRemove(id, out _);
    }

    public Task SendToAsync(string id, string type, object? data, CancellationToken ct = default)
    {
        if (!_sockets.TryGetValue(id, out var ws) || ws.State != WebSocketState.Open)
            return Task.CompletedTask;

        byte[] payload = SerializeMessage(type, data);
        return SendRawAsync(id, ws, payload, ct);
    }

    public Task BroadcastAsync(string type, object? data, CancellationToken ct = default)
        => BroadcastExceptAsync(null, type, data, ct);

    public async Task BroadcastExceptAsync(string? excludeClientId, string type, object? data, CancellationToken ct = default)
    {
        if (_sockets.IsEmpty) return;

        byte[] payload = SerializeMessage(type, data);
        var tasks = new List<Task>(_sockets.Count);
        foreach (var (id, ws) in _sockets)
        {
            if (excludeClientId is not null && string.Equals(id, excludeClientId, StringComparison.Ordinal))
                continue;

            if (ws.State == WebSocketState.Open)
                tasks.Add(SendRawAsync(id, ws, payload, ct));
            else
                Unregister(id);
        }

        if (tasks.Count > 0)
            await Task.WhenAll(tasks);
    }

    private async Task SendRawAsync(string id, WebSocket ws, byte[] payload, CancellationToken ct)
    {
        if (!_sendLocks.TryGetValue(id, out var sem)) return;

        bool acquired = false;
        try
        {
            await sem.WaitAsync(ct);
            acquired = true;
            if (ws.State == WebSocketState.Open)
            {
                await ws.SendAsync(payload, WebSocketMessageType.Text, endOfMessage: true, ct);
            }
        }
        catch
        {
            Unregister(id);
        }
        finally
        {
            if (acquired)
            {
                try { sem.Release(); } catch { }
            }
        }
    }

    public async Task DisconnectAllAsync()
    {
        var snapshot = _sockets.ToArray();
        foreach (var (id, ws) in snapshot)
        {
            SemaphoreSlim? sem = null;
            bool acquired = false;
            try
            {
                if (_sendLocks.TryGetValue(id, out sem))
                {
                    acquired = await sem.WaitAsync(TimeSpan.FromMilliseconds(400));
                }

                if (ws.State == WebSocketState.Open)
                {
                    if (acquired)
                    {
                        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(1));
                        await ws.CloseOutputAsync(WebSocketCloseStatus.PolicyViolation, "Security settings changed", cts.Token);
                    }
                    else
                    {
                        ws.Abort();
                    }
                }
            }
            catch
            {
                try { ws.Abort(); } catch { }
            }
            finally
            {
                if (acquired && sem is not null)
                {
                    try { sem.Release(); } catch { }
                }
                Unregister(id);
            }
        }
    }

    private static byte[] SerializeMessage(string type, object? data)
    {
        object? safeData = data is AppConfig cfg ? PinAuthService.SanitizeConfig(cfg) : data;
        string json = JsonSerializer.Serialize(new { type, data = safeData }, JsonOptions);
        return Encoding.UTF8.GetBytes(json);
    }
}
