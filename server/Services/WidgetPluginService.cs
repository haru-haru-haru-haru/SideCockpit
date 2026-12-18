using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace IpadPcServer.Services;

public sealed record WidgetPluginDto(
    string Id,
    string Name,
    string Description,
    string Author,
    string Version,
    int DefaultW,
    int DefaultH,
    string Mode, // "code" | "blocks"
    string? Html,
    string? Css,
    string? Js,
    JsonElement? CustomConfig,
    string UpdatedAtUtc
);

public sealed record SaveWidgetPluginRequest(
    string? Id,
    string Name,
    string? Description,
    string? Author,
    string? Version,
    int? DefaultW,
    int? DefaultH,
    string? Mode,
    string? Html,
    string? Css,
    string? Js,
    JsonElement? CustomConfig
);

/// <summary>
/// Discovers, stores, and serves user-created widget plugins under data/plugins/<plugin-id>/.
/// Each plugin folder contains manifest.json and optionally index.html / style.css / script.js / storage.json.
/// </summary>
public sealed partial class WidgetPluginService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly string _pluginsRoot;
    private readonly object _lock = new();

    public WidgetPluginService(string baseDir)
    {
        _pluginsRoot = Path.Combine(baseDir, "data", "plugins");
        Directory.CreateDirectory(_pluginsRoot);
    }

    public string PluginsRoot => _pluginsRoot;

    public List<WidgetPluginDto> ListPlugins()
    {
        lock (_lock)
        {
            var list = new List<WidgetPluginDto>();
            if (!Directory.Exists(_pluginsRoot)) return list;

            foreach (string dir in Directory.GetDirectories(_pluginsRoot))
            {
                try
                {
                    var plugin = LoadPluginFromDirectory(dir);
                    if (plugin is not null) list.Add(plugin);
                }
                catch
                {
                    // Skip malformed plugin directories cleanly
                }
            }

            return list.OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToList();
        }
    }

    public WidgetPluginDto? GetPlugin(string id)
    {
        string safeId = SanitizePluginId(id);
        if (string.IsNullOrEmpty(safeId)) return null;
        lock (_lock)
        {
            string dir = Path.Combine(_pluginsRoot, safeId);
            return Directory.Exists(dir) ? LoadPluginFromDirectory(dir) : null;
        }
    }

    public WidgetPluginDto SavePlugin(SaveWidgetPluginRequest req)
    {
        string rawId = !string.IsNullOrWhiteSpace(req.Id)
            ? req.Id!
            : (!string.IsNullOrWhiteSpace(req.Name) ? req.Name : $"plugin-{Guid.NewGuid():N}"[..14]);
        string safeId = SanitizePluginId(rawId);
        if (string.IsNullOrEmpty(safeId))
            safeId = $"plugin-{Guid.NewGuid().ToString("N")[..8]}";

        string mode = string.Equals(req.Mode, "blocks", StringComparison.OrdinalIgnoreCase) ? "blocks" : "code";
        int defaultW = Math.Clamp(req.DefaultW ?? 4, 2, 12);
        int defaultH = Math.Clamp(req.DefaultH ?? 3, 1, 6);
        string nowIso = DateTime.UtcNow.ToString("O");

        lock (_lock)
        {
            string dir = Path.Combine(_pluginsRoot, safeId);
            Directory.CreateDirectory(dir);

            var manifest = new Dictionary<string, object?>
            {
                ["id"] = safeId,
                ["name"] = string.IsNullOrWhiteSpace(req.Name) ? safeId : req.Name.Trim(),
                ["description"] = (req.Description ?? string.Empty).Trim(),
                ["author"] = string.IsNullOrWhiteSpace(req.Author) ? "User" : req.Author.Trim(),
                ["version"] = string.IsNullOrWhiteSpace(req.Version) ? "1.0.0" : req.Version.Trim(),
                ["defaultW"] = defaultW,
                ["defaultH"] = defaultH,
                ["mode"] = mode,
                ["updatedAtUtc"] = nowIso
            };

            if (req.CustomConfig.HasValue)
            {
                manifest["customConfig"] = req.CustomConfig.Value;
            }

            File.WriteAllText(
                Path.Combine(dir, "manifest.json"),
                JsonSerializer.Serialize(manifest, JsonOpts),
                Encoding.UTF8);

            if (mode == "code")
            {
                File.WriteAllText(Path.Combine(dir, "index.html"), req.Html ?? string.Empty, Encoding.UTF8);
                File.WriteAllText(Path.Combine(dir, "style.css"), req.Css ?? string.Empty, Encoding.UTF8);
                File.WriteAllText(Path.Combine(dir, "script.js"), req.Js ?? string.Empty, Encoding.UTF8);
            }

            return LoadPluginFromDirectory(dir)!;
        }
    }

    public bool DeletePlugin(string id)
    {
        string safeId = SanitizePluginId(id);
        if (string.IsNullOrEmpty(safeId)) return false;

        lock (_lock)
        {
            string dir = Path.Combine(_pluginsRoot, safeId);
            if (!Directory.Exists(dir)) return false;
            Directory.Delete(dir, recursive: true);
            return true;
        }
    }

    public JsonElement GetStorage(string id)
    {
        string safeId = SanitizePluginId(id);
        if (string.IsNullOrEmpty(safeId))
            return JsonDocument.Parse("{}").RootElement.Clone();

        lock (_lock)
        {
            string path = Path.Combine(_pluginsRoot, safeId, "storage.json");
            if (!File.Exists(path))
                return JsonDocument.Parse("{}").RootElement.Clone();
            try
            {
                string raw = File.ReadAllText(path, Encoding.UTF8);
                using var doc = JsonDocument.Parse(raw);
                return doc.RootElement.Clone();
            }
            catch
            {
                return JsonDocument.Parse("{}").RootElement.Clone();
            }
        }
    }

    public bool SaveStorage(string id, JsonElement data)
    {
        string safeId = SanitizePluginId(id);
        if (string.IsNullOrEmpty(safeId)) return false;

        lock (_lock)
        {
            string dir = Path.Combine(_pluginsRoot, safeId);
            Directory.CreateDirectory(dir);
            string path = Path.Combine(dir, "storage.json");
            string json = JsonSerializer.Serialize(data, JsonOpts);
            if (json.Length > 256 * 1024) return false;
            File.WriteAllText(path, json, Encoding.UTF8);
            return true;
        }
    }

    public static string SanitizePluginId(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        string cleaned = UnsafeIdRegex().Replace(raw.Trim().ToLowerInvariant(), "-").Trim('-');
        if (cleaned.Length > 48) cleaned = cleaned[..48].Trim('-');
        return cleaned;
    }

    private static WidgetPluginDto? LoadPluginFromDirectory(string dir)
    {
        string folderId = SanitizePluginId(Path.GetFileName(dir));
        if (string.IsNullOrEmpty(folderId)) return null;

        string manifestPath = Path.Combine(dir, "manifest.json");
        string htmlPath = Path.Combine(dir, "index.html");
        string cssPath = Path.Combine(dir, "style.css");
        string jsPath = Path.Combine(dir, "script.js");

        if (!File.Exists(manifestPath) && !File.Exists(htmlPath))
            return null;

        string name = folderId;
        string desc = string.Empty;
        string author = "User";
        string version = "1.0.0";
        int defaultW = 4;
        int defaultH = 3;
        string mode = "code";
        JsonElement? customConfig = null;
        string updatedAt = Directory.GetLastWriteTimeUtc(dir).ToString("O");

        if (File.Exists(manifestPath))
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(manifestPath, Encoding.UTF8));
            var root = doc.RootElement;
            if (root.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(n.GetString()))
                name = n.GetString()!;
            if (root.TryGetProperty("description", out var d) && d.ValueKind == JsonValueKind.String)
                desc = d.GetString() ?? string.Empty;
            if (root.TryGetProperty("author", out var a) && a.ValueKind == JsonValueKind.String)
                author = a.GetString() ?? "User";
            if (root.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String)
                version = v.GetString() ?? "1.0.0";
            if (root.TryGetProperty("defaultW", out var dw) && dw.TryGetInt32(out int wVal))
                defaultW = Math.Clamp(wVal, 2, 12);
            if (root.TryGetProperty("defaultH", out var dh) && dh.TryGetInt32(out int hVal))
                defaultH = Math.Clamp(hVal, 1, 6);
            if (root.TryGetProperty("mode", out var m) && m.ValueKind == JsonValueKind.String)
                mode = m.GetString() ?? "code";
            if (root.TryGetProperty("customConfig", out var cc) && cc.ValueKind != JsonValueKind.Null && cc.ValueKind != JsonValueKind.Undefined)
                customConfig = cc.Clone();
            if (root.TryGetProperty("updatedAtUtc", out var u) && u.ValueKind == JsonValueKind.String)
                updatedAt = u.GetString() ?? updatedAt;
        }

        string? html = File.Exists(htmlPath) ? File.ReadAllText(htmlPath, Encoding.UTF8) : null;
        string? css = File.Exists(cssPath) ? File.ReadAllText(cssPath, Encoding.UTF8) : null;
        string? js = File.Exists(jsPath) ? File.ReadAllText(jsPath, Encoding.UTF8) : null;

        return new WidgetPluginDto(
            Id: folderId,
            Name: name,
            Description: desc,
            Author: author,
            Version: version,
            DefaultW: defaultW,
            DefaultH: defaultH,
            Mode: mode,
            Html: html,
            Css: css,
            Js: js,
            CustomConfig: customConfig,
            UpdatedAtUtc: updatedAt
        );
    }

    [GeneratedRegex("[^a-z0-9_-]+")]
    private static partial Regex UnsafeIdRegex();
}
