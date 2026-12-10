using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed class PinAuthService
{
    public const string CookieName = "pcdeck_token";
    public const string HeaderName = "X-PCDeck-Token";
    private const string PinHashPrefix = "pbkdf2:";
    private const int Pbkdf2Iterations = 100_000;
    private const int MaxFailuresPerWindow = 6;
    private static readonly TimeSpan FailureWindow = TimeSpan.FromSeconds(60);

    private static readonly JsonSerializerOptions CloneOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly ConcurrentDictionary<string, List<DateTime>> _failedAttempts = new();

    public static bool IsLoopback(HttpContext ctx)
        => IsLoopbackAddress(ctx.Connection.RemoteIpAddress);

    public static bool IsLoopbackAddress(IPAddress? ip)
    {
        if (ip is null) return true; // In-memory/local test host
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.IsIPv4MappedToIPv6 && IPAddress.IsLoopback(ip.MapToIPv4())) return true;
        return false;
    }

    /// <summary>
    /// Validates that an IP address is loopback, RFC 1918 private LAN, or RFC 6598 CGNAT/Tailscale (100.64.0.0/10).
    /// </summary>
    public static bool IsPrivateOrLocalIp(IPAddress ip)
    {
        if (IsLoopbackAddress(ip)) return true;
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            byte[] b = ip.GetAddressBytes();
            if (b[0] == 10) return true;                                // 10.0.0.0/8
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;   // 172.16.0.0/12
            if (b[0] == 192 && b[1] == 168) return true;                // 192.168.0.0/16
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true;  // 100.64.0.0/10 (Tailscale/CGNAT)
            return false;
        }
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            byte[] b = ip.GetAddressBytes();
            // Unique Local Address fc00::/7 or Link-Local fe80::/10
            if ((b[0] & 0xFE) == 0xFC) return true;
            if (b[0] == 0xFE && (b[1] & 0xC0) == 0x80) return true;
        }
        return false;
    }

    /// <summary>
    /// Strictly validates an HTTP Origin header: only http/https with host "localhost" or an exact private/local IP literal.
    /// Prevents domain spoofing such as http://10.evil.com or http://192.168.attacker.com.
    /// </summary>
    public static bool IsAllowedLocalOrigin(string? origin)
    {
        if (string.IsNullOrWhiteSpace(origin)) return false;
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme is not ("http" or "https")) return false;
        if (string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase))
            return true;

        string host = uri.Host.Trim('[', ']');
        if (IPAddress.TryParse(host, out var ip))
            return IsPrivateOrLocalIp(ip);

        return false;
    }

    public static string GenerateAccessToken()
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(24);
        return Convert.ToBase64String(bytes)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
    }

    public static bool ValidatePinFormat(string? pin)
    {
        if (string.IsNullOrWhiteSpace(pin)) return false;
        string trimmed = pin.Trim();
        return trimmed.Length is >= 4 and <= 8 && trimmed.All(char.IsAsciiDigit);
    }

    public static string HashPin(string plainPin)
    {
        byte[] salt = RandomNumberGenerator.GetBytes(16);
        byte[] hash = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(plainPin.Trim()),
            salt,
            Pbkdf2Iterations,
            HashAlgorithmName.SHA256,
            32);
        return $"{PinHashPrefix}{Convert.ToBase64String(salt)}:{Convert.ToBase64String(hash)}";
    }

    public static bool VerifyPinHash(string? candidatePin, string? storedPin)
    {
        if (string.IsNullOrWhiteSpace(candidatePin) || string.IsNullOrWhiteSpace(storedPin))
            return false;

        string trimmed = candidatePin.Trim();
        if (storedPin.StartsWith(PinHashPrefix, StringComparison.Ordinal))
        {
            string rest = storedPin[PinHashPrefix.Length..];
            int sep = rest.IndexOf(':');
            if (sep <= 0 || sep >= rest.Length - 1) return false;
            try
            {
                byte[] salt = Convert.FromBase64String(rest[..sep]);
                byte[] expected = Convert.FromBase64String(rest[(sep + 1)..]);
                byte[] actual = Rfc2898DeriveBytes.Pbkdf2(
                    Encoding.UTF8.GetBytes(trimmed),
                    salt,
                    Pbkdf2Iterations,
                    HashAlgorithmName.SHA256,
                    expected.Length);
                return CryptographicOperations.FixedTimeEquals(actual, expected);
            }
            catch
            {
                return false;
            }
        }

        // Backward compatibility with legacy plaintext PINs in config.json
        return ConstantTimeEquals(trimmed, storedPin);
    }

    public static bool ConstantTimeEquals(string? a, string? b)
    {
        if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
        byte[] ba = Encoding.UTF8.GetBytes(a);
        byte[] bb = Encoding.UTF8.GetBytes(b);
        return CryptographicOperations.FixedTimeEquals(ba, bb);
    }

    public static AppConfig SanitizeConfig(AppConfig source)
    {
        string json = JsonSerializer.Serialize(source, CloneOptions);
        var copy = JsonSerializer.Deserialize<AppConfig>(json, CloneOptions) ?? new AppConfig();
        copy.Security = new SecuritySettings
        {
            PinEnabled = source.Security?.PinEnabled ?? false,
            HasPin = !string.IsNullOrEmpty(source.Security?.Pin),
            Pin = string.Empty,
            AccessToken = string.Empty
        };
        // Never leak Discord OAuth access/refresh tokens to browser clients
        if (copy.Discord?.Normal is not null)
        {
            copy.Discord.Normal.AccessToken = null;
            copy.Discord.Normal.RefreshToken = null;
            copy.Discord.Normal.TokenExpiresUtc = null;
        }
        if (copy.Discord?.Ptb is not null)
        {
            copy.Discord.Ptb.AccessToken = null;
            copy.Discord.Ptb.RefreshToken = null;
            copy.Discord.Ptb.TokenExpiresUtc = null;
        }
        return copy;
    }

    public bool IsRequestAuthorized(HttpContext ctx, SecuritySettings? sec)
    {
        if (sec is null || !sec.PinEnabled || string.IsNullOrEmpty(sec.Pin))
            return true;

        if (IsLoopback(ctx))
            return true;

        if (string.IsNullOrEmpty(sec.AccessToken))
            return false;

        string? headerToken = ctx.Request.Headers[HeaderName].FirstOrDefault();
        if (ConstantTimeEquals(headerToken, sec.AccessToken))
            return true;

        if (ctx.Request.Cookies.TryGetValue(CookieName, out string? cookieToken) &&
            ConstantTimeEquals(cookieToken, sec.AccessToken))
            return true;

        return false;
    }

    public (bool ok, bool rateLimited, string? accessToken, string message) VerifyCredentials(
        string clientKey,
        string? pin,
        string? token,
        SecuritySettings? sec)
    {
        if (sec is null || !sec.PinEnabled || string.IsNullOrEmpty(sec.Pin))
            return (true, false, null, "認証は不要です");

        DateTime now = DateTime.UtcNow;
        PruneStaleKeys(now);

        var list = _failedAttempts.GetOrAdd(clientKey, _ => new List<DateTime>());
        lock (list)
        {
            list.RemoveAll(t => now - t > FailureWindow);
            if (list.Count >= MaxFailuresPerWindow)
                return (false, true, null, "試行回数が多すぎます。1分ほど待ってから再試行してください。");
        }

        bool validToken = !string.IsNullOrEmpty(sec.AccessToken) &&
                          !string.IsNullOrWhiteSpace(token) &&
                          ConstantTimeEquals(token.Trim(), sec.AccessToken);
        bool validPin = VerifyPinHash(pin, sec.Pin);

        if (validToken || validPin)
        {
            lock (list)
            {
                list.Clear();
            }
            _failedAttempts.TryRemove(clientKey, out _);
            return (true, false, sec.AccessToken, "認証しました");
        }

        lock (list)
        {
            list.Add(now);
        }
        return (false, false, null, "PIN または認証トークンが正しくありません");
    }

    private void PruneStaleKeys(DateTime now)
    {
        if (_failedAttempts.Count <= 64) return;
        foreach (var (key, list) in _failedAttempts)
        {
            bool empty;
            lock (list)
            {
                list.RemoveAll(t => now - t > FailureWindow);
                empty = list.Count == 0;
            }
            if (empty)
                _failedAttempts.TryRemove(key, out _);
        }
    }

    public static void SetAuthCookie(HttpContext ctx, string accessToken)
    {
        ctx.Response.Cookies.Append(CookieName, accessToken, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            MaxAge = TimeSpan.FromDays(30),
            IsEssential = true
        });
    }

    public static void ClearAuthCookie(HttpContext ctx)
    {
        ctx.Response.Cookies.Delete(CookieName, new CookieOptions { Path = "/" });
    }
}
