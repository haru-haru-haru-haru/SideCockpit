using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using IpadPcServer.Models;
using IpadPcServer.Native;

namespace IpadPcServer.Services;

public sealed record ScreenShareResult(
    bool Ok,
    bool IsStreaming,
    string? TargetLabel,
    string Message
);

/// <summary>
/// Ultra-low-latency Discord (Normal & PTB) Go Live automation.
/// Uses zero-focus global hotkeys first, targeted UIA PropertyCondition queries (~3-8ms per lookup
/// instead of scanning the entire DOM), tight adaptive polling, and background PostMessage clicks.
/// </summary>
public sealed class DiscordScreenShareAutomation
{
    private readonly WindowManagerService _windowManager;
    private readonly GameModeService _gameMode;
    private readonly SemaphoreSlim _runLock = new(1, 1);

    private const int SwShowNoActivate = 4;
    private const uint WmMouseMove = 0x0200;
    private const uint WmLButtonDown = 0x0201;
    private const uint WmLButtonUp = 0x0202;
    private const int MkLButton = 0x0001;

    private static readonly Dictionary<string, string> KnownGameProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        ["VALORANT-Win64-Shipping"] = "VALORANT",
        ["League of Legends"] = "League of Legends",
        ["r5apex"] = "Apex Legends",
        ["r5apex_dx12"] = "Apex Legends",
        ["FortniteClient-Win64-Shipping"] = "Fortnite",
        ["Overwatch"] = "Overwatch",
        ["GenshinImpact"] = "原神",
        ["StarRail"] = "崩壊：スターレイル",
        ["ZenlessZoneZero"] = "ゼンレスゾーンゼロ",
        ["Minecraft.Windows"] = "Minecraft",
        ["ffxiv_dx11"] = "FINAL FANTASY XIV",
        ["EscapeFromTarkov"] = "Escape from Tarkov",
        ["cs2"] = "Counter-Strike 2",
        ["eldenring"] = "ELDEN RING",
        ["MonsterHunterWilds"] = "Monster Hunter Wilds",
        ["MonsterHunterRise"] = "Monster Hunter Rise",
        ["MonsterHunterWorld"] = "Monster Hunter: World",
        ["StreetFighter6"] = "Street Fighter 6",
        ["Marvel-Win64-Shipping"] = "Marvel Rivals",
        ["Palworld-Win64-Shipping"] = "Palworld",
        ["TslGame"] = "PUBG",
        ["cod"] = "Call of Duty"
    };

    // Lazy-initialized UIA conditions so WPF/UIAutomationClient DLLs are NOT loaded into RAM at startup!
    private static class UiaConditions
    {
        public static readonly System.Windows.Automation.Condition VoicePanel = new OrCondition(
            new PropertyCondition(AutomationElement.NameProperty, "ユーザーステータスと設定"),
            new PropertyCondition(AutomationElement.NameProperty, "User status and settings"),
            new PropertyCondition(AutomationElement.NameProperty, "ユーザーエリア"),
            new PropertyCondition(AutomationElement.NameProperty, "User area")
        );

        public static readonly System.Windows.Automation.Condition StopExact = new OrCondition(
            new PropertyCondition(AutomationElement.NameProperty, "配信を中止"),
            new PropertyCondition(AutomationElement.NameProperty, "配信を停止"),
            new PropertyCondition(AutomationElement.NameProperty, "配信を停止する"),
            new PropertyCondition(AutomationElement.NameProperty, "共有を中止"),
            new PropertyCondition(AutomationElement.NameProperty, "共有を停止"),
            new PropertyCondition(AutomationElement.NameProperty, "画面共有を停止"),
            new PropertyCondition(AutomationElement.NameProperty, "Stop Streaming"),
            new PropertyCondition(AutomationElement.NameProperty, "Stop Sharing")
        );

        public static readonly System.Windows.Automation.Condition ConfirmGoLive = new OrCondition(
            new PropertyCondition(AutomationElement.NameProperty, "配信する"),
            new PropertyCondition(AutomationElement.NameProperty, "配信を開始"),
            new PropertyCondition(AutomationElement.NameProperty, "ライブ配信を開始"),
            new PropertyCondition(AutomationElement.NameProperty, "Go Live"),
            new PropertyCondition(AutomationElement.NameProperty, "共有を開始")
        );

        public static readonly System.Windows.Automation.Condition ModalTabs = new OrCondition(
            new PropertyCondition(AutomationElement.NameProperty, "アプリケーション"),
            new PropertyCondition(AutomationElement.NameProperty, "アプリ"),
            new PropertyCondition(AutomationElement.NameProperty, "Applications"),
            new PropertyCondition(AutomationElement.NameProperty, "画面"),
            new PropertyCondition(AutomationElement.NameProperty, "画面全体"),
            new PropertyCondition(AutomationElement.NameProperty, "スクリーン"),
            new PropertyCondition(AutomationElement.NameProperty, "Screens"),
            new PropertyCondition(AutomationElement.NameProperty, "Screen")
        );

        public static readonly System.Windows.Automation.Condition ButtonControl =
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
    }

    public DiscordScreenShareAutomation(WindowManagerService windowManager, GameModeService gameMode)
    {
        _windowManager = windowManager;
        _gameMode = gameMode;
    }

    public async Task<ScreenShareResult> ToggleOrStartAsync(
        string variant,
        string label,
        string streamShortcut,
        List<ScreenShareTarget> priorityList,
        ScreenShareTarget? overrideTarget = null)
    {
        if (!await _runLock.WaitAsync(TimeSpan.FromSeconds(2)))
            return new ScreenShareResult(false, false, null, "別の画面共有操作を実行中です");

        try
        {
            return await RunOnStaThreadAsync(() =>
                ExecuteCore(variant, label, streamShortcut, priorityList, overrideTarget));
        }
        finally
        {
            _runLock.Release();
        }
    }

    /// <summary>
    /// Ultra-fast (~3ms), read-only check of Discord's voice panel to detect whether
    /// the local user is actively streaming (even if started/stopped manually in Discord).
    /// Never focuses or moves windows.
    /// </summary>
    public async Task<bool?> CheckIsStreamingAsync(string variant)
    {
        if (!await _runLock.WaitAsync(0))
            return null;

        try
        {
            return await RunOnStaThreadAsync<bool?>(() =>
            {
                string proc = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase) ? "DiscordPTB" : "Discord";
                IntPtr hwnd = FindDiscordMainWindow(proc);
                if (hwnd == IntPtr.Zero || !IsWindowVisible(hwnd) || IsIconic(hwnd))
                    return null;

                var root = AutomationElement.FromHandle(hwnd);
                if (root is null) return null;

                var voicePanel = FindVoicePanelFast(root);
                if (voicePanel is null) return null;

                return IsStreamingInPanelFast(voicePanel);
            });
        }
        catch
        {
            return null;
        }
        finally
        {
            _runLock.Release();
        }
    }

    public async Task<object> InspectWindowElementsAsync(string variant)
    {
        return await RunOnStaThreadAsync(() =>
        {
            string proc = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase) ? "DiscordPTB" : "Discord";
            IntPtr hwnd = FindDiscordMainWindow(proc);
            if (hwnd == IntPtr.Zero) return (object)new { found = false, proc };
            var root = GetAutomationRootFast(hwnd, out var voicePanel);
            if (root is null) return (object)new { found = true, hwnd = hwnd.ToInt64(), elements = Array.Empty<object>() };

            var panelButtons = voicePanel is not null
                ? SafeFindAll(voicePanel).Select(el => new
                {
                    name = SafeName(el),
                    controlType = SafeControlType(el)?.ProgrammaticName ?? "",
                    rect = FormatRect(SafeRect(el)),
                    parentType = SafeControlType(SafeParent(el))?.ProgrammaticName ?? "",
                    parentRect = FormatRect(SafeRect(SafeParent(el)))
                }).ToList()
                : [];

            return (object)new
            {
                found = true,
                hwnd = hwnd.ToInt64(),
                voicePanelFound = voicePanel is not null,
                voicePanelElements = panelButtons
            };
        });
    }

    private ScreenShareResult ExecuteCore(
        string variant,
        string label,
        string streamShortcut,
        List<ScreenShareTarget> priorityList,
        ScreenShareTarget? overrideTarget)
    {
        string targetProcName = variant.Equals("ptb", StringComparison.OrdinalIgnoreCase)
            ? "DiscordPTB"
            : "Discord";

        IntPtr prevFgHwnd = GetForegroundWindow();
        var winSnap = _windowManager.GetSnapshot();
        var prevFgInfo = winSnap.Windows.FirstOrDefault(w =>
            long.TryParse(w.Hwnd, out long h) && new IntPtr(h) == prevFgHwnd);

        IntPtr discordHwnd = FindDiscordMainWindow(targetProcName);
        if (discordHwnd == IntPtr.Zero)
        {
            var (hkOk, hkMsg) = InputSender.SendShortcut(streamShortcut);
            return new ScreenShareResult(
                hkOk,
                false,
                null,
                hkOk
                    ? $"{label} ウィンドウが見つからないためキー({streamShortcut})を送信しました"
                    : $"{label} ウィンドウが見つかりません（{hkMsg}）");
        }

        EnsureWindowVisibleNoActivate(discordHwnd);

        var root = GetAutomationRootFast(discordHwnd, out var voicePanel);
        if (root is null)
        {
            var (hkOk, _) = InputSender.SendShortcut(streamShortcut);
            return new ScreenShareResult(
                hkOk,
                false,
                null,
                $"{label} のUIツリーを取得できなかったためキー({streamShortcut})を送信しました");
        }

        IntPtr renderHwnd = GetRenderHwnd(discordHwnd);
        var panelScope = voicePanel ?? root;

        // 1. Check if already streaming (fast ~2ms check)
        var stopBtn = FindStopButtonFast(panelScope);
        if (stopBtn is not null)
        {
            if (overrideTarget is null)
            {
                StopStreamZeroFocus(renderHwnd, discordHwnd, panelScope, stopBtn, streamShortcut, prevFgHwnd);
                return new ScreenShareResult(true, false, null, $"{label} の画面共有を停止しました");
            }

            StopStreamZeroFocus(renderHwnd, discordHwnd, panelScope, stopBtn, streamShortcut, prevFgHwnd);
            Thread.Sleep(260);
            panelScope = FindVoicePanelFast(root) ?? root;
        }

        // 2. Build resolved candidates from priority list (or explicit override target)
        var candidates = ResolveCandidates(
            overrideTarget is not null ? [overrideTarget] : priorityList,
            winSnap.Windows,
            prevFgInfo,
            targetProcName);

        if (candidates.Count == 0)
            return new ScreenShareResult(false, false, null, "優先順位リストに有効な共有対象がありません");

        // 2.2 ZERO-FOCUS FAST PATH: #1 target is the currently focused game/app -> send Go Live hotkey first!
        var topCand = candidates[0];
        if (!topCand.IsScreen && prevFgInfo is not null && CandidateMatchesWindow(topCand, prevFgInfo))
        {
            var (hkOk, _) = InputSender.SendShortcut(streamShortcut);
            if (hkOk && WaitForStreamingState(panelScope, expectedStreaming: true, timeoutMs: 950))
            {
                return new ScreenShareResult(
                    true,
                    true,
                    topCand.DisplayLabel,
                    $"{label} で「{topCand.DisplayLabel}」の画面共有を開始しました（フォーカス維持）");
            }
        }

        // 2.5 Fast 1-click "<Game>を配信する" button in voice panel
        if (!topCand.IsScreen)
        {
            var directGameBtn = FindDirectGameStreamButton(panelScope, topCand.MatchTokens);
            if (directGameBtn is not null)
            {
                ClickBackgroundWithFallback(renderHwnd, directGameBtn, preferInvoke: true);

                var confirmBtn = WaitForConfirmGoLiveButton(root, timeoutMs: 1600);
                if (confirmBtn is not null)
                {
                    ClickConfirmBackground(renderHwnd, root, panelScope, confirmBtn);
                }

                bool confirmedLive = IsStreamingInPanelFast(panelScope) || confirmBtn is not null;
                RestoreForegroundIfNeeded(prevFgHwnd, discordHwnd);
                return new ScreenShareResult(
                    confirmedLive,
                    confirmedLive,
                    confirmedLive ? topCand.DisplayLabel : null,
                    confirmedLive
                        ? $"{label} で「{topCand.DisplayLabel}」の画面共有を開始しました"
                        : $"{label} の確認ボタン（「配信する」）が見つかりませんでした");
            }
        }

        // 3. Open Screen Share modal in background
        var shareBtn = FindVoiceActionButton(panelScope, StartStreamKeywords, excludeKeywords: StopStreamKeywords);
        if (shareBtn is null)
        {
            return new ScreenShareResult(
                false,
                false,
                null,
                $"{label} の「画面を共有」ボタンが見つかりませんでした（VCに参加中か確認してください）");
        }

        if (!TryInvokePattern(shareBtn))
            PostMessageClickElement(renderHwnd, shareBtn);

        var modalTabs = WaitForShareModalTabs(root, timeoutMs: 850);
        if (modalTabs is null && FindConfirmGoLiveButtonFast(root) is null)
        {
            PostMessageClickElement(renderHwnd, shareBtn);
            modalTabs = WaitForShareModalTabs(root, timeoutMs: 1400);
        }

        if (modalTabs is null && FindConfirmGoLiveButtonFast(root) is null)
        {
            return new ScreenShareResult(
                false,
                false,
                null,
                $"{label} の画面共有モーダルが開きませんでした（ボタン位置: {FormatRect(SafeRect(shareBtn))}）");
        }

        // 4. Try each prioritized candidate in order inside Discord's share modal
        foreach (var cand in candidates)
        {
            bool picked = cand.IsScreen
                ? TrySelectScreenInModal(renderHwnd, root, modalTabs, cand.ScreenNumber)
                : TrySelectAppInModal(renderHwnd, root, modalTabs, cand.MatchTokens);

            if (!picked)
                continue;

            var goLiveBtn = WaitForConfirmGoLiveButton(root, timeoutMs: 1600);
            if (goLiveBtn is not null)
            {
                ClickConfirmBackground(renderHwnd, root, panelScope, goLiveBtn);
            }

            bool confirmedLive = IsStreamingInPanelFast(panelScope) || goLiveBtn is not null;
            RestoreForegroundIfNeeded(prevFgHwnd, discordHwnd);
            return new ScreenShareResult(
                confirmedLive,
                confirmedLive,
                confirmedLive ? cand.DisplayLabel : null,
                confirmedLive
                    ? $"{label} で「{cand.DisplayLabel}」の画面共有を開始しました"
                    : $"{label} の確認ボタン（「配信する」）を押せませんでした");
        }

        string diag = CollectModalDiagnostics(root, modalTabs);
        SendBackgroundEscape(renderHwnd);
        RestoreForegroundIfNeeded(prevFgHwnd, discordHwnd);
        return new ScreenShareResult(
            false,
            false,
            null,
            $"優先順位の対象が共有候補に見つかりませんでした（モーダル内: {diag}）");
    }

    private static bool CandidateMatchesWindow(ResolvedCandidate cand, WindowInfoDto win)
    {
        return cand.MatchTokens.Any(t =>
            t.Length >= 2 &&
            (win.ProcessName.Contains(t, StringComparison.OrdinalIgnoreCase) ||
             win.Title.Contains(t, StringComparison.OrdinalIgnoreCase) ||
             t.Contains(win.ProcessName, StringComparison.OrdinalIgnoreCase)));
    }

    private static bool WaitForStreamingState(AutomationElement panelScope, bool expectedStreaming, int timeoutMs)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            if (IsStreamingInPanelFast(panelScope) == expectedStreaming)
                return true;
            Thread.Sleep(45);
        }
        return false;
    }

    private static void StopStreamZeroFocus(
        IntPtr renderHwnd,
        IntPtr discordHwnd,
        AutomationElement panelScope,
        AutomationElement stopBtn,
        string streamShortcut,
        IntPtr prevFgHwnd)
    {
        // 1) Try global Go Live hotkey FIRST — stops ANY stream with 0 focus change & 0 UI activation!
        var (hkOk, _) = InputSender.SendShortcut(streamShortcut);
        if (hkOk && WaitForStreamingState(panelScope, expectedStreaming: false, timeoutMs: 650))
            return;

        // 2) Fallback: UIA InvokePattern (no cursor movement)
        if (TryInvokePattern(stopBtn) && WaitForStreamingState(panelScope, expectedStreaming: false, timeoutMs: 500))
        {
            RestoreForegroundIfNeeded(prevFgHwnd, discordHwnd);
            return;
        }

        // 3) Fallback: background PostMessage click
        PostMessageClickElement(renderHwnd, stopBtn);
        WaitForStreamingState(panelScope, expectedStreaming: false, timeoutMs: 450);
        RestoreForegroundIfNeeded(prevFgHwnd, discordHwnd);
    }

    private static void ClickConfirmBackground(
        IntPtr renderHwnd,
        AutomationElement root,
        AutomationElement panelScope,
        AutomationElement confirmBtn)
    {
        if (TryInvokePattern(confirmBtn))
        {
            if (WaitForStreamingState(panelScope, expectedStreaming: true, timeoutMs: 550) ||
                FindConfirmGoLiveButtonFast(root) is null)
                return;
        }

        PostMessageClickElement(renderHwnd, confirmBtn);
        WaitForStreamingState(panelScope, expectedStreaming: true, timeoutMs: 550);
    }

    private sealed record ResolvedCandidate(
        bool IsScreen,
        int ScreenNumber,
        List<string> MatchTokens,
        string DisplayLabel
    );

    private sealed record ModalTabPair(
        AutomationElement? AppTab,
        AutomationElement? ScreenTab,
        Rect TabBarRect
    );

    private List<ResolvedCandidate> ResolveCandidates(
        List<ScreenShareTarget> targets,
        List<WindowInfoDto> openWindows,
        WindowInfoDto? prevFgInfo,
        string discordProcName)
    {
        var result = new List<ResolvedCandidate>();
        var gameSnap = _gameMode.GetSnapshot();

        foreach (var item in targets)
        {
            if (!item.Enabled) continue;
            string kind = (item.Kind ?? "screen").Trim().ToLowerInvariant();

            if (kind == "active_game")
            {
                if (gameSnap.IsPlaying && !string.IsNullOrWhiteSpace(gameSnap.ProcessName))
                {
                    var gameWin = openWindows.FirstOrDefault(w =>
                        w.ProcessName.Equals(gameSnap.ProcessName, StringComparison.OrdinalIgnoreCase) ||
                        (!string.IsNullOrWhiteSpace(gameSnap.GameName) &&
                         w.Title.Contains(gameSnap.GameName, StringComparison.OrdinalIgnoreCase)));

                    var tokens = new List<string>();
                    if (gameWin is not null && !string.IsNullOrWhiteSpace(gameWin.Title))
                        tokens.Add(gameWin.Title);
                    if (!string.IsNullOrWhiteSpace(gameSnap.GameName))
                        tokens.Add(gameSnap.GameName!);
                    if (!string.IsNullOrWhiteSpace(gameSnap.ProcessName))
                        tokens.Add(gameSnap.ProcessName!);

                    if (tokens.Count > 0)
                    {
                        string lbl = !string.IsNullOrWhiteSpace(gameSnap.GameName)
                            ? gameSnap.GameName!
                            : (gameWin?.Title ?? gameSnap.ProcessName!);
                        result.Add(new ResolvedCandidate(false, 0, tokens, lbl));
                        continue;
                    }
                }

                var knownWin = openWindows.FirstOrDefault(w =>
                    KnownGameProcesses.ContainsKey(w.ProcessName) ||
                    (w.ProcessName.Equals("javaw", StringComparison.OrdinalIgnoreCase) &&
                     w.Title.Contains("Minecraft", StringComparison.OrdinalIgnoreCase)));

                if (knownWin is not null)
                {
                    string friendly = KnownGameProcesses.TryGetValue(knownWin.ProcessName, out string? gName)
                        ? gName
                        : knownWin.Title;
                    var tokens = new List<string> { knownWin.Title, friendly, knownWin.ProcessName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .ToList();
                    result.Add(new ResolvedCandidate(false, 0, tokens, friendly));
                }
            }
            else if (kind == "foreground")
            {
                if (prevFgInfo is null) continue;
                if (prevFgInfo.ProcessName.Equals("Discord", StringComparison.OrdinalIgnoreCase) ||
                    prevFgInfo.ProcessName.Equals("DiscordPTB", StringComparison.OrdinalIgnoreCase))
                    continue;

                var tokens = new List<string>();
                if (!string.IsNullOrWhiteSpace(prevFgInfo.Title)) tokens.Add(prevFgInfo.Title);
                if (!string.IsNullOrWhiteSpace(prevFgInfo.ProcessName)) tokens.Add(prevFgInfo.ProcessName);
                if (tokens.Count > 0)
                    result.Add(new ResolvedCandidate(false, 0, tokens, prevFgInfo.Title));
            }
            else if (kind == "app")
            {
                string query = (item.Target ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(query)) continue;

                var matchedWin = openWindows.FirstOrDefault(w =>
                    !w.ProcessName.Equals(discordProcName, StringComparison.OrdinalIgnoreCase) &&
                    (w.ProcessName.Contains(query, StringComparison.OrdinalIgnoreCase) ||
                     w.Title.Contains(query, StringComparison.OrdinalIgnoreCase)));

                if (matchedWin is null)
                    continue;

                var tokens = new List<string> { matchedWin.Title, query, matchedWin.ProcessName }
                    .Where(s => !string.IsNullOrWhiteSpace(s))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();

                string lbl = string.IsNullOrWhiteSpace(item.Label) ? matchedWin.ProcessName : item.Label;
                result.Add(new ResolvedCandidate(false, 0, tokens, lbl));
            }
            else if (kind == "screen")
            {
                int screenNum = int.TryParse((item.Target ?? "1").Trim(), out int n) && n >= 1 ? n : 1;
                string lbl = string.IsNullOrWhiteSpace(item.Label) ? $"画面 {screenNum}" : item.Label;
                result.Add(new ResolvedCandidate(true, screenNum, [], lbl));
            }
        }

        return result;
    }

    private bool TrySelectScreenInModal(IntPtr renderHwnd, AutomationElement root, ModalTabPair? tabs, int screenNumber)
    {
        var freshTabs = FindShareModalTabsFast(root) ?? tabs;
        if (freshTabs?.ScreenTab is not null)
        {
            ClickBackgroundWithFallback(renderHwnd, freshTabs.ScreenTab, preferInvoke: false);
        }

        Rect tabRect = freshTabs?.TabBarRect ?? Rect.Empty;
        string[] exactNames =
        [
            $"画面 {screenNumber}",
            $"画面{screenNumber}",
            $"Screen {screenNumber}",
            $"Screen{screenNumber}",
            $"ディスプレイ {screenNumber}",
            $"Display {screenNumber}"
        ];

        // Fast targeted poll (~5ms per check) until the screen card renders after tab click
        var screenCond = new OrCondition(
            exactNames.Select(n => (System.Windows.Automation.Condition)new PropertyCondition(AutomationElement.NameProperty, n)).ToArray());

        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 700)
        {
            try
            {
                var found = root.FindFirst(TreeScope.Descendants, screenCond);
                if (found is not null)
                {
                    var rect = SafeRect(found);
                    if (!rect.IsEmpty && rect.Width >= 16 && rect.Height >= 10 &&
                        (tabRect.IsEmpty || rect.Top >= tabRect.Bottom - 5))
                    {
                        return ClickBackgroundWithFallback(renderHwnd, found, preferInvoke: false);
                    }
                }
            }
            catch { }
            Thread.Sleep(50);
        }

        // Fallback: broader scan for partial match or N-th preview card below tab bar
        var elements = SafeFindAll(root);
        foreach (var el in elements)
        {
            string name = SafeName(el);
            if (string.IsNullOrWhiteSpace(name)) continue;
            if (!exactNames.Any(p => name.Contains(p, StringComparison.OrdinalIgnoreCase)))
                continue;

            var rect = SafeRect(el);
            if (rect.IsEmpty || rect.Width < 16 || rect.Height < 10) continue;
            if (!tabRect.IsEmpty && rect.Top < tabRect.Bottom - 5) continue;
            return ClickBackgroundWithFallback(renderHwnd, el, preferInvoke: false);
        }

        if (!tabRect.IsEmpty)
        {
            var cards = elements
                .Where(el =>
                {
                    var ct = SafeControlType(el);
                    if (ct != ControlType.Button && ct != ControlType.ListItem && ct != ControlType.Group && ct != ControlType.Image)
                        return false;
                    var r = SafeRect(el);
                    return !r.IsEmpty
                        && r.Top >= tabRect.Bottom - 5
                        && r.Top <= tabRect.Bottom + 420
                        && r.Left >= tabRect.Left - 120
                        && r.Width >= 100 && r.Width <= 440
                        && r.Height >= 60 && r.Height <= 280;
                })
                .OrderBy(el => Math.Round(SafeRect(el).Top / 40.0))
                .ThenBy(el => SafeRect(el).Left)
                .ToList();

            if (screenNumber - 1 >= 0 && screenNumber - 1 < cards.Count)
                return ClickBackgroundWithFallback(renderHwnd, cards[screenNumber - 1], preferInvoke: false);
        }

        return false;
    }

    private bool TrySelectAppInModal(IntPtr renderHwnd, AutomationElement root, ModalTabPair? tabs, List<string> matchTokens)
    {
        var freshTabs = FindShareModalTabsFast(root) ?? tabs;
        if (freshTabs?.AppTab is not null)
        {
            ClickBackgroundWithFallback(renderHwnd, freshTabs.AppTab, preferInvoke: false);
            Thread.Sleep(180);
        }

        Rect tabRect = freshTabs?.TabBarRect ?? Rect.Empty;
        var elements = SafeFindAll(root);

        AutomationElement? best = null;
        int bestScore = 0;

        foreach (var el in elements)
        {
            string name = SafeName(el);
            if (string.IsNullOrWhiteSpace(name)) continue;

            if (AppTabKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)) ||
                ScreenTabKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)) ||
                ConfirmGoLiveKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)) ||
                StartStreamKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)))
                continue;

            var rect = SafeRect(el);
            if (rect.IsEmpty || rect.Width < 16 || rect.Height < 10) continue;
            if (!tabRect.IsEmpty && (rect.Top < tabRect.Bottom - 5 || rect.Top > tabRect.Bottom + 480))
                continue;

            foreach (string token in matchTokens)
            {
                if (token.Length < 2) continue;
                int score = 0;
                if (name.Equals(token, StringComparison.OrdinalIgnoreCase)) score = 100;
                else if (name.Contains(token, StringComparison.OrdinalIgnoreCase)) score = 75;
                else if (token.Contains(name, StringComparison.OrdinalIgnoreCase) && name.Length >= 4) score = 55;

                if (score > 0)
                {
                    var ct = SafeControlType(el);
                    if (ct == ControlType.Button || ct == ControlType.ListItem) score += 15;
                    if (score > bestScore)
                    {
                        bestScore = score;
                        best = el;
                    }
                }
            }
        }

        return best is not null && ClickBackgroundWithFallback(renderHwnd, best, preferInvoke: false);
    }

    private static AutomationElement? FindVoicePanelFast(AutomationElement root)
    {
        try { return root.FindFirst(TreeScope.Descendants, UiaConditions.VoicePanel); }
        catch { return null; }
    }

    private static AutomationElement? FindStopButtonFast(AutomationElement panelScope)
    {
        try
        {
            var exact = panelScope.FindFirst(TreeScope.Descendants, UiaConditions.StopExact);
            if (exact is not null)
            {
                var ct = SafeControlType(exact);
                if (ct == ControlType.Button) return exact;
                var parent = FindAncestorButton(exact);
                if (parent is not null) return parent;
                return exact;
            }
        }
        catch { }

        return FindVoiceActionButton(panelScope, StopStreamKeywords);
    }

    private static bool IsStreamingInPanelFast(AutomationElement panelScope)
    {
        try
        {
            if (panelScope.FindFirst(TreeScope.Descendants, UiaConditions.StopExact) is not null)
                return true;
        }
        catch { }

        foreach (var el in SafeFindAll(panelScope))
        {
            string name = SafeName(el);
            if (!string.IsNullOrWhiteSpace(name) &&
                StopStreamKeywords.Any(k => name.Contains(k, StringComparison.OrdinalIgnoreCase)))
                return true;
        }
        return false;
    }

    private static AutomationElement? FindVoiceActionButton(
        AutomationElement scope,
        string[] includeKeywords,
        string[]? excludeKeywords = null)
    {
        AutomationElement? textFallback = null;
        var all = SafeFindAll(scope);

        for (int i = 0; i < all.Count; i++)
        {
            var el = all[i];
            string name = SafeName(el);
            if (string.IsNullOrWhiteSpace(name)) continue;

            if (excludeKeywords is not null &&
                excludeKeywords.Any(ex => name.Contains(ex, StringComparison.OrdinalIgnoreCase)))
                continue;

            if (!includeKeywords.Any(k => name.Contains(k, StringComparison.OrdinalIgnoreCase)))
                continue;

            var ct = SafeControlType(el);
            if (ct == ControlType.Button)
            {
                var r = SafeRect(el);
                if (!r.IsEmpty && r.Width > 0 && r.Height > 0)
                    return el;
            }
            else if (ct == ControlType.Text && textFallback is null)
            {
                var parentBtn = FindAncestorButton(el);
                if (parentBtn is not null)
                {
                    var pr = SafeRect(parentBtn);
                    if (!pr.IsEmpty && pr.Width >= 20 && pr.Height >= 20)
                    {
                        textFallback = parentBtn;
                        continue;
                    }
                }

                for (int j = i - 1; j >= Math.Max(0, i - 3); j--)
                {
                    if (SafeControlType(all[j]) == ControlType.Button)
                    {
                        var prevRect = SafeRect(all[j]);
                        if (!prevRect.IsEmpty && prevRect.Width >= 20 && prevRect.Height >= 20)
                        {
                            textFallback = all[j];
                            break;
                        }
                    }
                }
                if (textFallback is not null)
                    continue;

                var tr = SafeRect(el);
                if (!tr.IsEmpty && includeKeywords.Any(k => k.Contains("画面") || k.Contains("Share", StringComparison.OrdinalIgnoreCase)))
                {
                    var rowBtns = all
                        .Where(b => SafeControlType(b) == ControlType.Button)
                        .Select(b => (el: b, r: SafeRect(b)))
                        .Where(x => !x.r.IsEmpty && Math.Abs(x.r.Top - tr.Top) <= 10 && x.r.Width >= 32 && x.r.Width <= 80 && x.r.Height >= 22 && x.r.Height <= 48)
                        .OrderBy(x => x.r.Left)
                        .ToList();
                    if (rowBtns.Count >= 3)
                        textFallback = rowBtns[1].el;
                }
            }
        }

        return textFallback;
    }

    private static AutomationElement? FindDirectGameStreamButton(AutomationElement voicePanel, List<string> matchTokens)
    {
        try
        {
            var btns = voicePanel.FindAll(TreeScope.Descendants, UiaConditions.ButtonControl);
            if (btns is null) return null;
            for (int i = 0; i < btns.Count; i++)
            {
                var el = btns[i];
                string name = SafeName(el);
                if (string.IsNullOrWhiteSpace(name)) continue;

                bool isStreamGameBtn = name.EndsWith("を配信する", StringComparison.OrdinalIgnoreCase)
                    || name.StartsWith("Stream ", StringComparison.OrdinalIgnoreCase);
                if (!isStreamGameBtn) continue;

                if (matchTokens.Any(t => t.Length >= 2 && name.Contains(t, StringComparison.OrdinalIgnoreCase)))
                {
                    var r = SafeRect(el);
                    if (!r.IsEmpty && r.Width > 0 && r.Height > 0)
                        return el;
                }
            }
        }
        catch { }
        return null;
    }

    private static AutomationElement? FindAncestorButton(AutomationElement el)
    {
        var cur = el;
        for (int depth = 0; depth < 5; depth++)
        {
            cur = SafeParent(cur);
            if (cur is null) return null;
            if (SafeControlType(cur) == ControlType.Button)
                return cur;
        }
        return null;
    }

    private static AutomationElement? SafeParent(AutomationElement? el)
    {
        if (el is null) return null;
        try { return TreeWalker.ControlViewWalker.GetParent(el); }
        catch { return null; }
    }

    private static ModalTabPair? WaitForShareModalTabs(AutomationElement root, int timeoutMs)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            var pair = FindShareModalTabsFast(root);
            if (pair is not null) return pair;
            Thread.Sleep(45);
        }
        return null;
    }

    private static ModalTabPair? FindShareModalTabsFast(AutomationElement root)
    {
        var appCandidates = new List<(AutomationElement el, Rect rect)>();
        var screenCandidates = new List<(AutomationElement el, Rect rect)>();

        try
        {
            var col = root.FindAll(TreeScope.Descendants, UiaConditions.ModalTabs);
            if (col is null) return null;
            for (int i = 0; i < col.Count; i++)
            {
                var el = col[i];
                string name = SafeName(el);
                if (string.IsNullOrWhiteSpace(name)) continue;

                var r = SafeRect(el);
                if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) continue;

                if (AppTabKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)))
                    appCandidates.Add((el, r));
                else if (ScreenTabKeywords.Any(k => name.Equals(k, StringComparison.OrdinalIgnoreCase)))
                    screenCandidates.Add((el, r));
            }
        }
        catch { return null; }

        foreach (var a in appCandidates)
        {
            foreach (var s in screenCandidates)
            {
                if (Math.Abs(a.rect.Top - s.rect.Top) <= 28 && Math.Abs(a.rect.Left - s.rect.Left) >= 24)
                {
                    var union = Rect.Union(a.rect, s.rect);
                    return new ModalTabPair(a.el, s.el, union);
                }
            }
        }

        return null;
    }

    private static AutomationElement? WaitForConfirmGoLiveButton(AutomationElement root, int timeoutMs)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            var btn = FindConfirmGoLiveButtonFast(root);
            if (btn is not null)
                return btn;
            Thread.Sleep(40);
        }
        return null;
    }

    private static AutomationElement? FindConfirmGoLiveButtonFast(AutomationElement root)
    {
        try
        {
            var col = root.FindAll(TreeScope.Descendants, UiaConditions.ConfirmGoLive);
            if (col is null) return null;
            for (int i = 0; i < col.Count; i++)
            {
                var el = col[i];
                var ct = SafeControlType(el);
                if (ct != ControlType.Button && ct != ControlType.Text) continue;
                var target = ct == ControlType.Button ? el : (FindAncestorButton(el) ?? el);
                var r = SafeRect(target);
                if (!r.IsEmpty && r.Width > 0 && r.Height > 0)
                    return target;
            }
        }
        catch { }
        return null;
    }

    private static string CollectModalDiagnostics(AutomationElement root, ModalTabPair? tabs)
    {
        Rect tabRect = tabs?.TabBarRect ?? Rect.Empty;
        var names = SafeFindAll(root)
            .Where(el =>
            {
                if (tabRect.IsEmpty) return true;
                var r = SafeRect(el);
                return !r.IsEmpty && r.Top >= tabRect.Top - 20 && r.Top <= tabRect.Bottom + 420 && r.Left >= tabRect.Left - 80;
            })
            .Select(SafeName)
            .Where(n => !string.IsNullOrWhiteSpace(n) && n.Length <= 28)
            .Distinct()
            .Take(12)
            .ToList();

        return names.Count > 0 ? string.Join(", ", names) : "検出なし";
    }

    private static AutomationElement? GetAutomationRootFast(IntPtr hwnd, out AutomationElement? voicePanel)
    {
        voicePanel = null;
        try
        {
            var root = AutomationElement.FromHandle(hwnd);
            if (root is null) return null;

            // Fast check: if Chromium's accessibility tree is already warm, voicePanel is found in ~4ms!
            voicePanel = FindVoicePanelFast(root);
            if (voicePanel is not null) return root;

            // Only wait briefly for Chromium lazy accessibility init if voicePanel wasn't found yet
            Thread.Sleep(240);
            root = AutomationElement.FromHandle(hwnd);
            if (root is not null)
                voicePanel = FindVoicePanelFast(root);
            return root;
        }
        catch
        {
            return null;
        }
    }

    private static List<AutomationElement> SafeFindAll(AutomationElement root)
    {
        var list = new List<AutomationElement>();
        try
        {
            var col = root.FindAll(TreeScope.Descendants, System.Windows.Automation.Condition.TrueCondition);
            if (col is null) return list;
            for (int i = 0; i < col.Count; i++)
            {
                try { list.Add(col[i]); } catch { }
            }
        }
        catch { }
        return list;
    }

    private static string SafeName(AutomationElement el)
    {
        try { return el.Current.Name?.Trim() ?? string.Empty; }
        catch { return string.Empty; }
    }

    private static ControlType? SafeControlType(AutomationElement? el)
    {
        if (el is null) return null;
        try { return el.Current.ControlType; }
        catch { return null; }
    }

    private static Rect SafeRect(AutomationElement? el)
    {
        if (el is null) return Rect.Empty;
        try { return el.Current.BoundingRectangle; }
        catch { return Rect.Empty; }
    }

    private static string FormatRect(Rect r)
        => r.IsEmpty ? "empty" : $"{(int)r.Left},{(int)r.Top} {(int)r.Width}x{(int)r.Height}";

    private static bool TryInvokePattern(AutomationElement el)
    {
        try
        {
            if (el.TryGetCurrentPattern(InvokePattern.Pattern, out object? invObj) && invObj is InvokePattern inv)
            {
                inv.Invoke();
                return true;
            }
        }
        catch { }
        return false;
    }

    private static bool ClickBackgroundWithFallback(IntPtr renderHwnd, AutomationElement el, bool preferInvoke)
    {
        if (preferInvoke && TryInvokePattern(el))
            return true;

        if (PostMessageClickElement(renderHwnd, el))
            return true;

        return !preferInvoke && TryInvokePattern(el);
    }

    private static IntPtr GetRenderHwnd(IntPtr discordHwnd)
    {
        IntPtr child = FindWindowExW(discordHwnd, IntPtr.Zero, "Chrome_RenderWidgetHostHWND", null);
        return child != IntPtr.Zero ? child : discordHwnd;
    }

    private static bool PostMessageClickElement(IntPtr renderHwnd, AutomationElement el)
    {
        var rect = SafeRect(el);
        if (rect.IsEmpty || double.IsInfinity(rect.Left) || rect.Width <= 0 || rect.Height <= 0)
            return false;

        int screenX = (int)Math.Round(rect.Left + rect.Width / 2.0);
        int screenY = (int)Math.Round(rect.Top + rect.Height / 2.0);

        var pt = new POINT { X = screenX, Y = screenY };
        if (!ScreenToClient(renderHwnd, ref pt))
            return false;

        IntPtr lParam = MakeLParam(pt.X, pt.Y);
        PostMessageW(renderHwnd, WmMouseMove, IntPtr.Zero, lParam);
        Thread.Sleep(10);
        PostMessageW(renderHwnd, WmLButtonDown, (IntPtr)MkLButton, lParam);
        Thread.Sleep(18);
        PostMessageW(renderHwnd, WmLButtonUp, IntPtr.Zero, lParam);
        return true;
    }

    private static void SendBackgroundEscape(IntPtr renderHwnd)
    {
        const uint WmKeyDown = 0x0100;
        const uint WmKeyUp = 0x0101;
        const int VkEscape = 0x1B;
        PostMessageW(renderHwnd, WmKeyDown, (IntPtr)VkEscape, IntPtr.Zero);
        Thread.Sleep(15);
        PostMessageW(renderHwnd, WmKeyUp, (IntPtr)VkEscape, IntPtr.Zero);
    }

    private static IntPtr MakeLParam(int x, int y)
        => (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF));

    private static IntPtr FindDiscordMainWindow(string processName)
    {
        var pids = new HashSet<int>();
        foreach (var p in Process.GetProcessesByName(processName))
        {
            try { pids.Add(p.Id); } catch { }
            finally { p.Dispose(); }
        }
        if (pids.Count == 0) return IntPtr.Zero;

        IntPtr bestVisible = IntPtr.Zero;
        int bestVisibleArea = 0;
        IntPtr bestHidden = IntPtr.Zero;

        EnumWindows((hwnd, _) =>
        {
            GetWindowThreadProcessId(hwnd, out uint pid);
            if (!pids.Contains((int)pid)) return true;

            var clsSb = new StringBuilder(128);
            GetClassNameW(hwnd, clsSb, clsSb.Capacity);
            if (!clsSb.ToString().Equals("Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                return true;

            int textLen = GetWindowTextLengthW(hwnd);
            if (textLen <= 0) return true;

            GetWindowRect(hwnd, out RECT rect);
            int w = Math.Max(0, rect.Right - rect.Left);
            int h = Math.Max(0, rect.Bottom - rect.Top);

            if (IsWindowVisible(hwnd) && w >= 300 && h >= 200)
            {
                int area = w * h;
                if (area > bestVisibleArea)
                {
                    bestVisibleArea = area;
                    bestVisible = hwnd;
                }
            }
            else if (bestHidden == IntPtr.Zero)
            {
                bestHidden = hwnd;
            }
            return true;
        }, IntPtr.Zero);

        return bestVisible != IntPtr.Zero ? bestVisible : bestHidden;
    }

    private static void EnsureWindowVisibleNoActivate(IntPtr hwnd)
    {
        if (IsIconic(hwnd) || !IsWindowVisible(hwnd))
        {
            ShowWindow(hwnd, SwShowNoActivate);
            Thread.Sleep(160);
        }
    }

    private static void RestoreForegroundIfNeeded(IntPtr prevFgHwnd, IntPtr discordHwnd)
    {
        if (prevFgHwnd == IntPtr.Zero || prevFgHwnd == discordHwnd || !IsWindow(prevFgHwnd))
            return;
        if (GetForegroundWindow() == prevFgHwnd)
            return;

        Thread.Sleep(40);
        IntPtr curFg = GetForegroundWindow();
        uint fgThread = GetWindowThreadProcessId(curFg, out _);
        uint curThread = GetCurrentThreadId();
        bool attached = false;
        try
        {
            if (fgThread != 0 && fgThread != curThread)
                attached = AttachThreadInput(curThread, fgThread, true);
            SetForegroundWindow(prevFgHwnd);
        }
        finally
        {
            if (attached)
                AttachThreadInput(curThread, fgThread, false);
        }
    }

    private static Task<T> RunOnStaThreadAsync<T>(Func<T> func)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            try { tcs.TrySetResult(func()); }
            catch (Exception ex) { tcs.TrySetException(ex); }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground = true;
        thread.Start();
        return tcs.Task;
    }

    private static readonly string[] StartStreamKeywords =
        ["画面を共有する", "画面を共有", "スクリーンを共有", "Share Your Screen", "Share Screen"];

    private static readonly string[] StopStreamKeywords =
        ["配信を中止", "配信中止", "共有を中止", "配信を停止", "配信停止", "配信を終了", "共有を停止", "画面共有を停止", "ストリームを停止", "Stop Streaming", "Stop Sharing"];

    private static readonly string[] ScreenTabKeywords =
        ["画面", "画面全体", "スクリーン", "Screens", "Screen"];

    private static readonly string[] AppTabKeywords =
        ["アプリケーション", "アプリ", "Applications"];

    private static readonly string[] ConfirmGoLiveKeywords =
        ["配信する", "配信を開始", "ライブ配信を開始", "Go Live", "共有を開始"];

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLengthW(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowExW(IntPtr hWndParent, IntPtr hWndChildAfter, string? lpszClass, string? lpszWindow);

    [DllImport("user32.dll")]
    private static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }
}
