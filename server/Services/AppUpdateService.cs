using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using IpadPcServer.Models;

namespace IpadPcServer.Services;

public sealed partial class AppUpdateService : BackgroundService
{
    public const string OfficialGitHubRepo = "haru-haru-haru-haru/SideCockpit";

    private readonly ConfigStore _configStore;
    private readonly RealtimeHub _hub;
    private readonly IHostApplicationLifetime _lifetime;
    private readonly HttpClient _http;
    private readonly SemaphoreSlim _opLock = new(1, 1);
    private readonly object _stateLock = new();

    private UpdateStatusDto _status;
    private string? _downloadUrl;
    private bool _notifiedAvailable;

    public AppUpdateService(
        ConfigStore configStore,
        RealtimeHub hub,
        IHostApplicationLifetime lifetime)
    {
        _configStore = configStore;
        _hub = hub;
        _lifetime = lifetime;

        _http = new HttpClient
        {
            Timeout = TimeSpan.FromMinutes(5)
        };
        string currentVer = TrayHost.GetAppVersion();
        _http.DefaultRequestHeaders.UserAgent.Clear();
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"SideCockpit/{currentVer}");
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));

        var cfg = _configStore.GetSnapshot().Update ?? new UpdateSettings();
        string repo = OfficialGitHubRepo;
        _status = new UpdateStatusDto(
            RepoConfigured: !string.IsNullOrEmpty(repo),
            GitHubRepo: repo,
            CurrentVersion: currentVer,
            LatestVersion: null,
            UpdateAvailable: false,
            ReleaseUrl: null,
            ReleaseNotes: null,
            PublishedAtUtc: null,
            AssetName: null,
            AssetSizeBytes: 0,
            ExpectedSha256: null,
            State: "idle",
            ProgressPercent: 0,
            CanSelfUpdate: IsRunningPackagedExe(),
            LastCheckedUtc: null,
            LastError: null);
    }

    public UpdateStatusDto GetStatus()
    {
        lock (_stateLock)
        {
            return _status;
        }
    }

    public async Task<UpdateStatusDto> UpdateSettingsAndRefreshAsync(UpdateSettings next)
    {
        string normalized = OfficialGitHubRepo;
        var sanitized = new UpdateSettings
        {
            Enabled = next.Enabled,
            GitHubRepo = normalized,
            CheckOnStartup = next.CheckOnStartup,
            AutoInstall = next.AutoInstall,
            IncludePrerelease = next.IncludePrerelease
        };

        _configStore.Update(cfg => cfg.Update = sanitized);

        lock (_stateLock)
        {
            _status = _status with
            {
                RepoConfigured = !string.IsNullOrEmpty(normalized),
                GitHubRepo = normalized,
                LastError = null
            };
        }
        await BroadcastAsync();

        if (!string.IsNullOrEmpty(normalized) && sanitized.Enabled)
        {
            return await CheckForUpdatesAsync(manual: true);
        }

        return GetStatus();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
            var cfg = _configStore.GetSnapshot().Update;
            if (cfg is { Enabled: true, CheckOnStartup: true } &&
                !string.IsNullOrWhiteSpace(NormalizeGitHubRepo(cfg.GitHubRepo)))
            {
                var status = await CheckForUpdatesAsync(manual: false, stoppingToken);
                if (cfg.AutoInstall && status.UpdateAvailable && status.CanSelfUpdate)
                {
                    TrayHost.ShowBalloonNotification(
                        $"SideCockpit v{status.LatestVersion} へ自動アップデート中",
                        "更新ファイルをダウンロードして自動で再起動します...",
                        System.Windows.Forms.ToolTipIcon.Info);
                    await DownloadAndApplyAsync(stoppingToken);
                    return;
                }
            }

            using var timer = new PeriodicTimer(TimeSpan.FromHours(6));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                var current = _configStore.GetSnapshot().Update;
                if (current is { Enabled: true } &&
                    !string.IsNullOrWhiteSpace(NormalizeGitHubRepo(current.GitHubRepo)))
                {
                    var status = await CheckForUpdatesAsync(manual: false, stoppingToken);
                    if (current.AutoInstall && status.UpdateAvailable && status.CanSelfUpdate)
                    {
                        TrayHost.ShowBalloonNotification(
                            $"SideCockpit v{status.LatestVersion} へ自動アップデート中",
                            "更新ファイルをダウンロードして自動で再起動します...",
                            System.Windows.Forms.ToolTipIcon.Info);
                        await DownloadAndApplyAsync(stoppingToken);
                        return;
                    }
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown
        }
    }

    public async Task<UpdateStatusDto> CheckForUpdatesAsync(bool manual = true, CancellationToken ct = default)
    {
        if (!await _opLock.WaitAsync(0, ct))
        {
            return GetStatus();
        }

        try
        {
            var cfg = _configStore.GetSnapshot().Update ?? new UpdateSettings();
            string repo = NormalizeGitHubRepo(cfg.GitHubRepo);
            string currentVer = TrayHost.GetAppVersion();

            if (string.IsNullOrEmpty(repo))
            {
                SetStatus(_status with
                {
                    RepoConfigured = false,
                    GitHubRepo = string.Empty,
                    CurrentVersion = currentVer,
                    State = "idle",
                    ProgressPercent = 0,
                    LastError = manual ? "GitHub リポジトリ（例: owner/repo）が設定されていません" : null
                });
                await BroadcastAsync();
                return GetStatus();
            }

            SetStatus(_status with
            {
                RepoConfigured = true,
                GitHubRepo = repo,
                CurrentVersion = currentVer,
                State = "checking",
                ProgressPercent = 0,
                LastError = null
            });
            await BroadcastAsync();

            string endpoint = cfg.IncludePrerelease
                ? $"https://api.github.com/repos/{repo}/releases?per_page=10"
                : $"https://api.github.com/repos/{repo}/releases/latest";

            using var req = new HttpRequestMessage(HttpMethod.Get, endpoint);
            using var res = await _http.SendAsync(req, ct);

            if ((int)res.StatusCode == 404)
            {
                SetStatus(_status with
                {
                    State = manual ? "error" : "idle",
                    LastCheckedUtc = DateTime.UtcNow,
                    LastError = "指定されたリポジトリまたは公開済みリリースが見つかりません"
                });
                await BroadcastAsync();
                return GetStatus();
            }

            if ((int)res.StatusCode == 403)
            {
                SetStatus(_status with
                {
                    State = "error",
                    LastCheckedUtc = DateTime.UtcNow,
                    LastError = "GitHub API のレート制限に達しました。しばらく待ってから再確認してください"
                });
                await BroadcastAsync();
                return GetStatus();
            }

            res.EnsureSuccessStatusCode();
            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

            JsonElement releaseEl;
            if (doc.RootElement.ValueKind == JsonValueKind.Array)
            {
                if (doc.RootElement.GetArrayLength() == 0)
                {
                    SetStatus(_status with
                    {
                        LatestVersion = currentVer,
                        UpdateAvailable = false,
                        State = "up_to_date",
                        LastCheckedUtc = DateTime.UtcNow,
                        LastError = null
                    });
                    await BroadcastAsync();
                    return GetStatus();
                }

                // Prefer first non-draft release
                releaseEl = doc.RootElement[0];
                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    if (item.TryGetProperty("draft", out var d) && d.GetBoolean()) continue;
                    releaseEl = item;
                    break;
                }
            }
            else
            {
                releaseEl = doc.RootElement;
            }

            string tagName = releaseEl.TryGetProperty("tag_name", out var tEl) ? tEl.GetString() ?? "" : "";
            string latestVer = StripVersionPrefix(tagName);
            string? htmlUrl = releaseEl.TryGetProperty("html_url", out var uEl) ? uEl.GetString() : null;
            string? body = releaseEl.TryGetProperty("body", out var bEl) ? bEl.GetString() : null;
            DateTime? publishedAt = releaseEl.TryGetProperty("published_at", out var pEl) &&
                                    pEl.ValueKind == JsonValueKind.String &&
                                    DateTime.TryParse(pEl.GetString(), out var parsedDate)
                ? parsedDate.ToUniversalTime()
                : null;

            string? zipUrl = null;
            string? zipName = null;
            long zipSize = 0;
            string? expectedSha = null;
            string? shaAssetUrl = null;

            if (releaseEl.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
            {
                (zipUrl, zipName, zipSize, expectedSha, shaAssetUrl) = SelectReleaseAssets(assetsEl);
            }

            if (string.IsNullOrEmpty(expectedSha) && !string.IsNullOrEmpty(shaAssetUrl))
            {
                expectedSha = await TryFetchSha256AssetAsync(shaAssetUrl, zipName, ct);
            }

            bool isNewer = !string.IsNullOrEmpty(latestVer) && IsNewerVersion(latestVer, currentVer);
            _downloadUrl = zipUrl;

            SetStatus(_status with
            {
                LatestVersion = string.IsNullOrEmpty(latestVer) ? null : latestVer,
                UpdateAvailable = isNewer && !string.IsNullOrEmpty(zipUrl),
                ReleaseUrl = htmlUrl,
                ReleaseNotes = TruncateNotes(body, 2500),
                PublishedAtUtc = publishedAt,
                AssetName = zipName,
                AssetSizeBytes = zipSize,
                ExpectedSha256 = expectedSha,
                State = isNewer
                    ? (string.IsNullOrEmpty(zipUrl) ? "error" : "available")
                    : "up_to_date",
                ProgressPercent = 0,
                CanSelfUpdate = IsRunningPackagedExe(),
                LastCheckedUtc = DateTime.UtcNow,
                LastError = isNewer && string.IsNullOrEmpty(zipUrl)
                    ? "新しいバージョンが検出されましたが、Windows用 (.zip) アセットが見つかりません"
                    : null
            });

            if (isNewer && !string.IsNullOrEmpty(zipUrl) && !_notifiedAvailable)
            {
                _notifiedAvailable = true;
                TrayHost.ShowBalloonNotification(
                    $"SideCockpit v{latestVer} が利用可能です",
                    "ダッシュボードまたは設定画面から1クリックでアップデートできます。",
                    System.Windows.Forms.ToolTipIcon.Info);
            }

            await BroadcastAsync();
            return GetStatus();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            SetStatus(_status with
            {
                State = "error",
                ProgressPercent = 0,
                LastCheckedUtc = DateTime.UtcNow,
                LastError = $"更新確認に失敗しました: {ex.Message}"
            });
            await BroadcastAsync();
            return GetStatus();
        }
        finally
        {
            _opLock.Release();
        }
    }

    public async Task<(bool Ok, string Message)> DownloadAndApplyAsync(CancellationToken ct = default)
    {
        if (!await _opLock.WaitAsync(0, ct))
            return (false, "現在別の更新処理を実行中です");

        string? stagingDir = null;
        try
        {
            var current = GetStatus();
            if (!IsRunningPackagedExe())
            {
                const string devMsg = "開発環境 (dotnet run) では自己上書き更新を実行できません。ビルド済みリリース版 SideCockpit.exe で実行してください。";
                SetStatus(current with { State = "error", LastError = devMsg });
                await BroadcastAsync();
                return (false, devMsg);
            }

            if (!current.UpdateAvailable || string.IsNullOrEmpty(_downloadUrl) || string.IsNullOrEmpty(current.AssetName))
            {
                return (false, "適用可能なアップデートがありません。先に「今すぐ確認」を実行してください。");
            }

            stagingDir = Path.Combine(Path.GetTempPath(), $"PCDeck-Update-{Guid.NewGuid():N}");
            Directory.CreateDirectory(stagingDir);
            string zipPath = Path.Combine(stagingDir, current.AssetName);
            string extractDir = Path.Combine(stagingDir, "extracted");
            Directory.CreateDirectory(extractDir);

            // 1. Download zip asset with streaming progress
            SetStatus(_status with { State = "downloading", ProgressPercent = 0, LastError = null });
            await BroadcastAsync();

            using (var req = new HttpRequestMessage(HttpMethod.Get, _downloadUrl))
            {
                req.Headers.Accept.Clear();
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
                using var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                res.EnsureSuccessStatusCode();

                long totalBytes = res.Content.Headers.ContentLength ?? current.AssetSizeBytes;
                await using var netStream = await res.Content.ReadAsStreamAsync(ct);
                await using var fileStream = new FileStream(zipPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);

                byte[] buffer = new byte[81920];
                long downloaded = 0;
                int lastPercent = -1;
                int read;
                while ((read = await netStream.ReadAsync(buffer, ct)) > 0)
                {
                    await fileStream.WriteAsync(buffer.AsMemory(0, read), ct);
                    downloaded += read;
                    if (totalBytes > 0)
                    {
                        int pct = (int)Math.Clamp(downloaded * 100L / totalBytes, 0, 100);
                        if (pct >= lastPercent + 4 || pct == 100)
                        {
                            lastPercent = pct;
                            SetStatus(_status with { State = "downloading", ProgressPercent = pct });
                            await BroadcastAsync();
                        }
                    }
                }
            }

            // 2. Verify SHA-256 checksum if expected hash is provided
            if (!string.IsNullOrWhiteSpace(current.ExpectedSha256))
            {
                SetStatus(_status with { State = "verifying", ProgressPercent = 100 });
                await BroadcastAsync();

                await using var verifyStream = File.OpenRead(zipPath);
                byte[] hashBytes = await SHA256.HashDataAsync(verifyStream, ct);
                string actualSha = Convert.ToHexStringLower(hashBytes);
                if (!string.Equals(actualSha, current.ExpectedSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("ダウンロードしたパッケージの SHA-256 チェックサムが一致しませんでした");
                }
            }

            // 3. Extract zip & verify payload
            SetStatus(_status with { State = "extracting", ProgressPercent = 100 });
            await BroadcastAsync();

            ZipFile.ExtractToDirectory(zipPath, extractDir, overwriteFiles: true);
            string? sourceAppDir = FindExtractedAppRoot(extractDir);
            if (string.IsNullOrEmpty(sourceAppDir))
            {
                throw new InvalidOperationException("解凍されたパッケージ内に SideCockpit.exe が見つかりません");
            }

            // Guarantee user's data/ folder cannot be overwritten even if release zip accidentally bundled one
            string stagedDataDir = Path.Combine(sourceAppDir, "data");
            if (Directory.Exists(stagedDataDir))
            {
                Directory.Delete(stagedDataDir, recursive: true);
            }

            // 4. Write detached updater script & spawn
            SetStatus(_status with { State = "applying", ProgressPercent = 100 });
            await BroadcastAsync();

            string scriptPath = Path.Combine(stagingDir, "apply-update.ps1");
            await File.WriteAllTextAsync(scriptPath, BuildUpdaterPowerShellScript(), new UTF8Encoding(false), ct);

            string targetDir = AppContext.BaseDirectory.TrimEnd('\\', '/');
            string exeName = Path.GetFileName(Environment.ProcessPath ?? "SideCockpit.exe");
            int currentPid = Environment.ProcessId;

            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = $"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{scriptPath}\" -OldPid {currentPid} -SourceDir \"{sourceAppDir}\" -TargetDir \"{targetDir}\" -ExeName \"{exeName}\" -StagingDir \"{stagingDir}\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };

            Process.Start(psi);

            SetStatus(_status with { State = "restarting", ProgressPercent = 100, LastError = null });
            await BroadcastAsync();

            _ = Task.Run(async () =>
            {
                await Task.Delay(450);
                _lifetime.StopApplication();
            });

            return (true, $"v{current.LatestVersion} へのアップデートを適用し、再起動します");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            TryCleanupDirectory(stagingDir);
            SetStatus(_status with
            {
                State = "error",
                ProgressPercent = 0,
                LastError = $"アップデート適用に失敗しました: {ex.Message}"
            });
            await BroadcastAsync();
            return (false, GetStatus().LastError ?? "アップデートに失敗しました");
        }
        finally
        {
            _opLock.Release();
        }
    }

    private async Task<string?> TryFetchSha256AssetAsync(string shaAssetUrl, string? zipName, CancellationToken ct)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, shaAssetUrl);
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return null;
            string text = await res.Content.ReadAsStringAsync(ct);
            return ParseSha256FromText(text, zipName);
        }
        catch
        {
            return null;
        }
    }

    private void SetStatus(UpdateStatusDto next)
    {
        lock (_stateLock)
        {
            _status = next;
        }
    }

    private Task BroadcastAsync() => _hub.BroadcastAsync("update:status", GetStatus());

    private static string BuildUpdaterPowerShellScript() => """
param(
    [int]$OldPid,
    [string]$SourceDir,
    [string]$TargetDir,
    [string]$ExeName,
    [string]$StagingDir
)

$ErrorActionPreference = 'Stop'

# Wait up to 30 seconds for old IpadPcServer process to terminate
for ($i = 0; $i -lt 60; $i++) {
    if (-not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 350

Get-ChildItem -Path $SourceDir -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($SourceDir.Length).TrimStart('\', '/')
    if ($rel -match '^data([\\/]|$)') { return }
    $dest = Join-Path $TargetDir $rel
    if ($rel -ieq 'oauth-app.json' -and (Test-Path $dest)) { return }
    $destDir = Split-Path -Parent $dest
    if (-not (Test-Path $destDir)) {
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    }
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        try {
            Copy-Item -Path $_.FullName -Destination $dest -Force
            break
        } catch {
            if ($attempt -eq 4) { throw }
            Start-Sleep -Milliseconds 400
        }
    }
}

$exePath = Join-Path $TargetDir $ExeName
if (Test-Path $exePath) {
    Start-Process -FilePath $exePath -ArgumentList '--restarting' -WorkingDirectory $TargetDir
}

Start-Sleep -Seconds 2
if ($StagingDir -and (Test-Path $StagingDir)) {
    Remove-Item -Path $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
}
""";

    private static void TryCleanupDirectory(string? dir)
    {
        try
        {
            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                Directory.Delete(dir, recursive: true);
        }
        catch { }
    }

    private static string? TruncateNotes(string? notes, int maxLen)
    {
        if (string.IsNullOrWhiteSpace(notes)) return null;
        string trimmed = notes.Trim();
        return trimmed.Length <= maxLen ? trimmed : trimmed[..maxLen] + "...";
    }

    public static string NormalizeGitHubRepo(string? input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;
        string s = input.Trim();

        if (Uri.TryCreate(s, UriKind.Absolute, out var uri) &&
            string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase))
        {
            s = uri.AbsolutePath;
        }
        else if (s.StartsWith("github.com/", StringComparison.OrdinalIgnoreCase))
        {
            s = s["github.com/".Length..];
        }

        s = s.Trim().Trim('/');
        if (s.EndsWith(".git", StringComparison.OrdinalIgnoreCase))
            s = s[..^4];

        var parts = s.Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length < 2) return string.Empty;

        string owner = parts[0];
        string repo = parts[1];
        if (!RepoSegmentRegex().IsMatch(owner) || !RepoSegmentRegex().IsMatch(repo))
            return string.Empty;

        return $"{owner}/{repo}";
    }

    public static string StripVersionPrefix(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        string s = raw.Trim();
        if (s.StartsWith('v') || s.StartsWith('V'))
            s = s[1..];
        int plusIdx = s.IndexOf('+');
        if (plusIdx >= 0) s = s[..plusIdx];
        return s.Trim();
    }

    public static bool IsNewerVersion(string? candidateRaw, string? currentRaw)
    {
        if (!TryParseSemVer(candidateRaw, out var candMaj, out var candMin, out var candPat, out var candPre))
            return false;
        if (!TryParseSemVer(currentRaw, out var curMaj, out var curMin, out var curPat, out var curPre))
            return false;

        int c = candMaj.CompareTo(curMaj);
        if (c != 0) return c > 0;
        c = candMin.CompareTo(curMin);
        if (c != 0) return c > 0;
        c = candPat.CompareTo(curPat);
        if (c != 0) return c > 0;

        bool candStable = string.IsNullOrEmpty(candPre);
        bool curStable = string.IsNullOrEmpty(curPre);
        if (candStable && !curStable) return true;
        if (!candStable && curStable) return false;
        return string.Compare(candPre, curPre, StringComparison.OrdinalIgnoreCase) > 0;
    }

    private static bool TryParseSemVer(string? raw, out int major, out int minor, out int patch, out string? prerelease)
    {
        major = 0; minor = 0; patch = 0; prerelease = null;
        string s = StripVersionPrefix(raw);
        if (string.IsNullOrEmpty(s)) return false;

        int dashIdx = s.IndexOf('-');
        string core = dashIdx >= 0 ? s[..dashIdx] : s;
        prerelease = dashIdx >= 0 ? s[(dashIdx + 1)..] : null;

        var nums = core.Split('.', StringSplitOptions.RemoveEmptyEntries);
        if (nums.Length == 0 || nums.Length > 4) return false;
        if (!int.TryParse(nums[0], out major)) return false;
        if (nums.Length >= 2 && !int.TryParse(nums[1], out minor)) return false;
        if (nums.Length >= 3 && !int.TryParse(nums[2], out patch)) return false;
        return true;
    }

    public static string? ParseSha256FromText(string? content, string? assetName = null)
    {
        if (string.IsNullOrWhiteSpace(content)) return null;
        var lines = content.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        string? firstHex = null;
        foreach (string line in lines)
        {
            var match = Sha256LineRegex().Match(line);
            if (!match.Success) continue;
            string hex = match.Groups["hash"].Value.ToLowerInvariant();
            firstHex ??= hex;

            if (!string.IsNullOrEmpty(assetName) &&
                line.Contains(assetName, StringComparison.OrdinalIgnoreCase))
            {
                return hex;
            }
        }
        return firstHex;
    }

    public static (string? ZipUrl, string? ZipName, long ZipSize, string? ZipDigestSha256, string? ShaAssetUrl)
        SelectReleaseAssets(JsonElement assetsElement)
    {
        if (assetsElement.ValueKind != JsonValueKind.Array)
            return (null, null, 0, null, null);

        string? bestZipUrl = null;
        string? bestZipName = null;
        long bestZipSize = 0;
        string? bestDigest = null;
        int bestScore = int.MinValue;
        string? shaAssetUrl = null;

        foreach (var asset in assetsElement.EnumerateArray())
        {
            string name = asset.TryGetProperty("name", out var nEl) ? nEl.GetString() ?? "" : "";
            string dlUrl = asset.TryGetProperty("browser_download_url", out var dEl) ? dEl.GetString() ?? "" : "";
            long size = asset.TryGetProperty("size", out var sEl) && sEl.TryGetInt64(out long sz) ? sz : 0;
            if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(dlUrl)) continue;

            if (name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                int score = 0;
                if (name.Contains("win-x64", StringComparison.OrdinalIgnoreCase)) score += 10;
                if (name.Contains("sidecockpit", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("pcdeck", StringComparison.OrdinalIgnoreCase))
                    score += 5;

                if (score > bestScore)
                {
                    bestScore = score;
                    bestZipUrl = dlUrl;
                    bestZipName = name;
                    bestZipSize = size;
                    bestDigest = null;
                    if (asset.TryGetProperty("digest", out var digEl) && digEl.ValueKind == JsonValueKind.String)
                    {
                        string dig = digEl.GetString() ?? "";
                        if (dig.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
                            dig = dig["sha256:".Length..];
                        if (dig.Length == 64)
                            bestDigest = dig.ToLowerInvariant();
                    }
                }
            }
            else if (name.EndsWith(".sha256", StringComparison.OrdinalIgnoreCase) ||
                     name.EndsWith(".sha256.txt", StringComparison.OrdinalIgnoreCase) ||
                     name.Equals("checksums.txt", StringComparison.OrdinalIgnoreCase))
            {
                if (shaAssetUrl is null || name.Contains("win-x64", StringComparison.OrdinalIgnoreCase))
                    shaAssetUrl = dlUrl;
            }
        }

        return (bestZipUrl, bestZipName, bestZipSize, bestDigest, shaAssetUrl);
    }

    private static bool HasServerExe(string dir)
        => File.Exists(Path.Combine(dir, "SideCockpit.exe")) ||
           File.Exists(Path.Combine(dir, "IpadPcServer.exe"));

    public static string? FindExtractedAppRoot(string extractDir)
    {
        if (string.IsNullOrWhiteSpace(extractDir) || !Directory.Exists(extractDir))
            return null;

        if (HasServerExe(extractDir))
            return extractDir;

        foreach (string sub in Directory.GetDirectories(extractDir))
        {
            if (HasServerExe(sub))
                return sub;
            foreach (string nested in Directory.GetDirectories(sub))
            {
                if (HasServerExe(nested))
                    return nested;
            }
        }

        return null;
    }

    public static bool IsRunningPackagedExe(string? processPath = null, string? baseDirectory = null)
    {
        string? proc = processPath ?? Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(proc)) return false;
        string file = Path.GetFileName(proc);
        if (!string.Equals(file, "SideCockpit.exe", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(file, "IpadPcServer.exe", StringComparison.OrdinalIgnoreCase))
            return false;

        string dir = Path.GetFullPath(baseDirectory ?? AppContext.BaseDirectory);
        var current = new DirectoryInfo(dir);
        for (int i = 0; i < 4 && current is not null; i++)
        {
            if (File.Exists(Path.Combine(current.FullName, "IpadPcServer.csproj")))
                return false;
            current = current.Parent;
        }
        return true;
    }

    [GeneratedRegex("^[A-Za-z0-9._-]+$")]
    private static partial Regex RepoSegmentRegex();

    [GeneratedRegex(@"\b(?<hash>[0-9a-fA-F]{64})\b")]
    private static partial Regex Sha256LineRegex();
}
