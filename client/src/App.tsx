import React, { Suspense, lazy, useEffect, useState } from 'react';
import { GlobalTooltipHost } from './components/GlobalTooltipHost';
import { NavDrawer } from './components/NavDrawer';
import { PinLockScreen } from './components/PinLockScreen';
import { PowerModal } from './components/PowerModal';
import { SetupWizardModal } from './components/SetupWizardModal';
import { TimerCalendarAlertOverlay } from './components/TimerCalendarAlertOverlay';
import { ToastContainer } from './components/ToastContainer';
import { TopBar } from './components/TopBar';
import { VcAlertOverlay } from './components/VcAlertOverlay';
import { useClock } from './hooks/useClock';
import { useDashboardSocket } from './hooks/useDashboardSocket';
import { useWakeLock } from './hooks/useWakeLock';
import { HomePage } from './pages/HomePage';
import type { PageId } from './types/protocol';

const AudioPage = lazy(() => import('./pages/AudioPage').then((m) => ({ default: m.AudioPage })));
const GameHubPage = lazy(() => import('./pages/GameHubPage').then((m) => ({ default: m.GameHubPage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const DiscordPage = lazy(() => import('./pages/DiscordPage').then((m) => ({ default: m.DiscordPage })));
const LauncherPage = lazy(() => import('./pages/LauncherPage').then((m) => ({ default: m.LauncherPage })));
const PresetsPage = lazy(() => import('./pages/PresetsPage').then((m) => ({ default: m.PresetsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const SystemPage = lazy(() => import('./pages/SystemPage').then((m) => ({ default: m.SystemPage })));
const TimerPage = lazy(() => import('./pages/TimerPage').then((m) => ({ default: m.TimerPage })));
const WindowsPage = lazy(() => import('./pages/WindowsPage').then((m) => ({ default: m.WindowsPage })));

class PageErrorBoundary extends React.Component<
  { pageKey: string; onGoHome: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { pageKey: string }) {
    if (prevProps.pageKey !== this.props.pageKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 12, padding: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#f8fafc' }}>ページの読み込みに失敗しました</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            PC がオフラインか、アプリが更新された可能性があります。
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { this.setState({ hasError: false }); this.props.onGoHome(); }}>
              ホームに戻る
            </button>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              再読み込み
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const WOL_URL_STORAGE_KEY = 'pcdeck_wol_trigger_url';
const WOL_MODE_STORAGE_KEY = 'pcdeck_wol_trigger_mode'; // 'url' | 'webhook'
const DISPLAY_SETTINGS_KEY = 'pcdeck_display_layout_v3';
const THEME_STORAGE_KEY = 'sidecockpit_theme_mode';

export interface DisplayLayoutPrefs {
  uiScale: number; // 70..115 (%)
  topOffsetPx: number; // 0..140
  bottomOffsetPx: number; // 0..80
  sideOffsetPx: number; // 0..64
}

function isTouchOrTabletDevice(): boolean {
  return (
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) ||
    (typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches ||
        window.matchMedia('(display-mode: standalone)').matches))
  );
}

function getDefaultDisplayPrefs(): DisplayLayoutPrefs {
  if (isTouchOrTabletDevice()) {
    return { uiScale: 96, topOffsetPx: 8, bottomOffsetPx: 4, sideOffsetPx: 6 };
  }
  return { uiScale: 100, topOffsetPx: 0, bottomOffsetPx: 0, sideOffsetPx: 0 };
}

function loadDisplayPrefs(): DisplayLayoutPrefs {
  const defaults = getDefaultDisplayPrefs();
  try {
    const raw = localStorage.getItem(DISPLAY_SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<DisplayLayoutPrefs>;
      return {
        uiScale: typeof p.uiScale === 'number' ? Math.max(70, Math.min(115, Math.round(p.uiScale))) : defaults.uiScale,
        topOffsetPx: typeof p.topOffsetPx === 'number' ? Math.max(0, Math.min(140, Math.round(p.topOffsetPx))) : defaults.topOffsetPx,
        bottomOffsetPx: typeof p.bottomOffsetPx === 'number' ? Math.max(0, Math.min(80, Math.round(p.bottomOffsetPx))) : defaults.bottomOffsetPx,
        sideOffsetPx: typeof p.sideOffsetPx === 'number' ? Math.max(0, Math.min(64, Math.round(p.sideOffsetPx))) : defaults.sideOffsetPx
      };
    }
  } catch {
    // ignore
  }
  return defaults;
}

export const App: React.FC = () => {
  const [page, setPage] = useState<PageId>('home');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [powerOpen, setPowerOpen] = useState(false);
  const [wakingSecLeft, setWakingSecLeft] = useState(0);
  const [settingsCategory, setSettingsCategory] = useState<'general' | 'audio' | 'integrations' | 'connection' | 'calendar' | 'about' | undefined>(undefined);
  const [settingsFocusNonce, setSettingsFocusNonce] = useState(0);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [gameHubTab, setGameHubTab] = useState<'rust' | 'valorant' | 'apex' | 'minecraft' | 'playtime'>('rust');
  const lastAutoSwitchedGameRef = React.useRef<string>('');

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);
  const autoOpenedWizardRef = React.useRef(false);
  const [displayPrefs, setDisplayPrefs] = useState<DisplayLayoutPrefs>(loadDisplayPrefs);

  const handleChangeDisplayPrefs = (patch: Partial<DisplayLayoutPrefs>) => {
    setDisplayPrefs((prev) => {
      const next: DisplayLayoutPrefs = {
        uiScale: Math.max(70, Math.min(115, Math.round(patch.uiScale ?? prev.uiScale))),
        topOffsetPx: Math.max(0, Math.min(140, Math.round(patch.topOffsetPx ?? prev.topOffsetPx))),
        bottomOffsetPx: Math.max(0, Math.min(80, Math.round(patch.bottomOffsetPx ?? prev.bottomOffsetPx))),
        sideOffsetPx: Math.max(0, Math.min(64, Math.round(patch.sideOffsetPx ?? prev.sideOffsetPx)))
      };
      try {
        localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleResetDisplayPrefs = () => {
    const defaults = getDefaultDisplayPrefs();
    setDisplayPrefs(defaults);
    try {
      localStorage.removeItem(DISPLAY_SETTINGS_KEY);
    } catch {
      // ignore
    }
  };

  const { timeText, timeWithSeconds, dateText } = useClock();
  const wakeLock = useWakeLock(true);
  const dash = useDashboardSocket();

  // First-run onboarding: /?setup=1 opens Settings + Wizard immediately
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('setup') === '1') {
      params.delete('setup');
      const qs = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
      autoOpenedWizardRef.current = true;
      setSettingsCategory('connection');
      setSettingsFocusNonce((n) => n + 1);
      setShowSetupGuide(true);
      setSetupWizardOpen(true);
      setPage('settings');
      dash.pushToast('info', 'ようこそ SideCockpit へ！iPad・OBS・Discord の順に設定しましょう');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-open Setup Wizard on local PC browser when setupCompleted is still false
  useEffect(() => {
    if (autoOpenedWizardRef.current) return;
    if (!dash.connected || dash.config.setupCompleted !== false) return;
    const host = window.location.hostname.toLowerCase();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (!isLocalHost) return;

    autoOpenedWizardRef.current = true;
    setSetupWizardOpen(true);
  }, [dash.connected, dash.config.setupCompleted]);

  // Wake-on-LAN waiting timer — auto-clears with success toast as soon as PC comes back online
  useEffect(() => {
    if (wakingSecLeft <= 0) return;
    if (dash.connected) {
      setWakingSecLeft(0);
      dash.pushToast('success', `${dash.serverInfo.machineName} が起動し、接続しました！`);
      return;
    }
    const id = window.setTimeout(() => setWakingSecLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [wakingSecLeft, dash.connected, dash.serverInfo.machineName, dash.pushToast]);

  const isScrollable =
    page === 'discord' ||
    page === 'windows' ||
    page === 'system' ||
    page === 'calendar' ||
    page === 'timer' ||
    page === 'presets' ||
    page === 'gamehub' ||
    page === 'settings' ||
    page === 'launcher';

  // Game-Aware HUD auto-switching (G-A)
  useEffect(() => {
    if (!dash.game.isPlaying) {
      lastAutoSwitchedGameRef.current = '';
      return;
    }
    const key = `${dash.game.processName ?? ''}|${dash.game.gameName ?? ''}`.toLowerCase();
    if (!key || key === lastAutoSwitchedGameRef.current) return;
    let detectedTab: 'rust' | 'valorant' | 'apex' | 'minecraft' | null = null;
    if (key.includes('rust')) detectedTab = 'rust';
    else if (key.includes('valorant')) detectedTab = 'valorant';
    else if (key.includes('r5apex') || key.includes('apex')) detectedTab = 'apex';
    else if (key.includes('minecraft') || key.includes('javaw')) detectedTab = 'minecraft';

    if (!detectedTab) return;
    lastAutoSwitchedGameRef.current = key;
    fetch('/api/gamehub/config')
      .then((r) => r.json())
      .then((d) => {
        if (d?.config?.autoSwitchPageOnGameLaunch !== false) {
          setGameHubTab(detectedTab!);
          setPage('gamehub');
        }
      })
      .catch(() => {});
  }, [dash.game.isPlaying, dash.game.processName, dash.game.gameName]);

  const triggerPcWake = async () => {
    const url = localStorage.getItem(WOL_URL_STORAGE_KEY)?.trim() ?? '';
    const mode = localStorage.getItem(WOL_MODE_STORAGE_KEY) ?? 'url';
    if (!url) {
      setPage('settings');
      dash.pushToast('info', '設定画面の「PCリモート起動（Wake-on-LAN）」で起動URL/ショートカットを設定してください');
      return;
    }

    if (mode === 'webhook') {
      try {
        await fetch(url, { method: 'POST', mode: 'no-cors' });
        setWakingSecLeft(60);
        dash.pushToast('success', 'PC起動リクエスト（WoL Webhook）を送信しました。起動を待機しています...');
      } catch {
        dash.pushToast('error', 'WoL Webhook 送信に失敗しました');
      }
    } else {
      setWakingSecLeft(60);
      window.location.href = url;
      dash.pushToast('info', 'PC起動ショートカット / WoLアプリを呼び出しました。起動を待機しています...');
    }
  };

  const scaleRatio = displayPrefs.uiScale / 100;

  return (
    <div
      className="viewport-frame"
      style={{
        ['--app-top-offset' as string]: `${displayPrefs.topOffsetPx}px`,
        ['--app-bottom-offset' as string]: `${displayPrefs.bottomOffsetPx}px`,
        ['--app-side-offset' as string]: `${displayPrefs.sideOffsetPx}px`,
        ['--ui-scale' as string]: String(scaleRatio)
      }}
    >
      <div className="viewport-scale-host">
        <div className="app-shell">
      <TopBar
        page={page}
        timeText={timeText}
        dateText={dateText}
        connected={dash.connected}
        wakeEnabled={wakeLock.enabled}
        obs={dash.obs}
        game={dash.game}
        afk={dash.afk}
        timers={dash.timers}
        onNavigate={setPage}
        onOpenDrawer={() => setDrawerOpen(true)}
        onToggleWake={wakeLock.toggle}
        onToggleAfk={() => void dash.toggleAfk()}
        onSaveClip={() => void dash.saveObsClip()}
        onToggleReplay={() => void dash.toggleObsReplay()}
        onToggleRecord={() => void dash.toggleObsRecord()}
        onOpenPower={() => setPowerOpen(true)}
        themeMode={themeMode}
        onToggleTheme={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        showSetupPill={dash.config.setupCompleted === false}
        onOpenSetupWizard={() => setSetupWizardOpen(true)}
      />

      <main className={`main-content ${isScrollable ? 'scrollable' : ''}`}>
        {dash.authRequired || dash.authChecking ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', fontSize: 13 }}>
            {dash.authChecking ? '接続確認中...' : 'ロック中...'}
          </div>
        ) : (
        <PageErrorBoundary pageKey={page} onGoHome={() => setPage('home')}>
        <Suspense
          fallback={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', fontSize: 13 }}>
              読み込み中...
            </div>
          }
        >
        {page === 'home' && (
          <HomePage
            timeText={timeText}
            timeWithSeconds={timeWithSeconds}
            dateText={dateText}
            audio={dash.audio}
            system={dash.system}
            media={dash.media}
            obs={dash.obs}
            discord={dash.discord}
            calendar={dash.calendar}
            timers={dash.timers}
            favoriteChannels={dash.config.discord?.favoriteChannels ?? []}
            launcherItems={dash.config.launcherItems}
            homePages={dash.config.homePages ?? []}
            onSaveHomeLayout={(pages) => void dash.saveHomeLayout(pages)}
            onNavigate={setPage}
            onSetDefaultDevice={dash.setDefaultDevice}
            onSetDeviceVolume={dash.setDeviceVolume}
            onSetDeviceMute={dash.setDeviceMute}
            onSetMicMute={dash.setMicMute}
            onSetSessionVolume={dash.setSessionVolume}
            onSetSessionMute={dash.setSessionMute}
            onDiscordAction={(variant, act) => void dash.discordAction(variant, act)}
            onDiscordUserVoice={(variant, uid, vol, mute) => void dash.setDiscordUserVoice(variant, uid, vol, mute)}
            onJoinDiscordVc={(variant, cid) => void dash.joinDiscordVc(variant, cid)}
            onLeaveDiscordVc={(variant) => void dash.leaveDiscordVc(variant)}
            onAddFavoriteVc={(fav) => void dash.addFavoriteVc(fav)}
            onMediaAction={(act) => void dash.mediaAction(act)}
            onToggleReplay={() => void dash.toggleObsReplay()}
            onSaveClip={() => void dash.saveObsClip()}
            onToggleRecord={() => void dash.toggleObsRecord()}
            onLaunchApp={(id) => void dash.launchApp(id)}
            onRefreshCalendar={() => void dash.refreshCalendar()}
            onCreateTimer={(label, sec, mode, color, opts) => void dash.createTimer(label, sec, mode, color, opts)}
            onToggleTimer={(id) => void dash.toggleTimer(id)}
            onResetTimer={(id) => void dash.resetTimer(id)}
            onAddTimerSeconds={(id, sec) => void dash.addTimerSeconds(id, sec)}
            onDeleteTimer={(id) => void dash.deleteTimer(id)}
            onRecordTimerLap={(id) => void dash.recordTimerLap(id)}
            onSkipTimerPhase={(id) => void dash.skipTimerPhase(id)}
            onDismissTimer={(id) => void dash.dismissTimer(id)}
            onToast={dash.pushToast}
          />
        )}

        {page === 'audio' && (
          <AudioPage
            audio={dash.audio}
            presets={dash.config.presets}
            sessionPriorityOrder={dash.config.sessionPriorityOrder ?? []}
            onNavigate={setPage}
            onApplyPreset={(id) => void dash.applyPreset(id)}
            onSetDefaultDevice={dash.setDefaultDevice}
            onSetDeviceVolume={dash.setDeviceVolume}
            onSetDeviceMute={dash.setDeviceMute}
            onSetMicVolume={dash.setMicVolume}
            onSetMicMute={dash.setMicMute}
            onSetSessionVolume={dash.setSessionVolume}
            onSetSessionMute={dash.setSessionMute}
            onSetSessionOutput={dash.setSessionOutput}
            onHideSession={(key) => void dash.hideSession(key)}
            onSaveSessionOrder={(order) => void dash.saveSessionOrder(order)}
            onSaveDeviceOrder={(ids) => void dash.saveDeviceOrder(ids)}
          />
        )}

        {page === 'discord' && (
          <DiscordPage
            discord={dash.discord}
            favoriteChannels={dash.config.discord?.favoriteChannels ?? []}
            sharePriority={dash.config.discord?.sharePriority ?? []}
            onAction={(variant, act) => void dash.discordAction(variant, act)}
            onShareTarget={(variant, target) => void dash.shareDiscordTarget(variant, target)}
            onSaveSharePriority={(targets) => void dash.saveSharePriority(targets)}
            onUserVoice={(variant, uid, vol, mute) => void dash.setDiscordUserVoice(variant, uid, vol, mute)}
            onJoinVc={(variant, cid) => void dash.joinDiscordVc(variant, cid)}
            onLeaveVc={(variant) => void dash.leaveDiscordVc(variant)}
            onAddFavoriteVc={(fav) => void dash.addFavoriteVc(fav)}
            onDeleteFavoriteVc={(id) => void dash.deleteFavoriteVc(id)}
            onTogglePtbMode={(en) => void dash.setDiscordPtbMode(en)}
            onNavigate={setPage}
          />
        )}

        {page === 'windows' && <WindowsPage onToast={dash.pushToast} />}

        {page === 'launcher' && (
          <LauncherPage
            items={dash.config.launcherItems}
            onLaunch={(id) => void dash.launchApp(id)}
            onReorder={(ids) => void dash.reorderLauncher(ids)}
            onToast={dash.pushToast}
          />
        )}

        {page === 'system' && (
          <SystemPage
            system={dash.system}
            onRelaunchAdmin={dash.relaunchAsAdmin}
            onToast={dash.pushToast}
          />
        )}

        {page === 'calendar' && (
          <CalendarPage
            calendar={dash.calendar}
            onRefresh={() => void dash.refreshCalendar()}
            onStartGoogleOAuth={() => dash.startGoogleCalendarOAuth()}
            onNavigate={setPage}
          />
        )}

        {page === 'timer' && (
          <TimerPage
            timers={dash.timers}
            onCreateTimer={(label, sec, mode, color, opts) => void dash.createTimer(label, sec, mode, color, opts)}
            onToggleTimer={(id) => void dash.toggleTimer(id)}
            onResetTimer={(id) => void dash.resetTimer(id)}
            onAddSeconds={(id, sec) => void dash.addTimerSeconds(id, sec)}
            onRecordLap={(id) => void dash.recordTimerLap(id)}
            onSkipPhase={(id) => void dash.skipTimerPhase(id)}
            onDismissTimer={(id) => void dash.dismissTimer(id)}
            onDeleteTimer={(id) => void dash.deleteTimer(id)}
          />
        )}

        {page === 'presets' && (
          <PresetsPage
            presets={dash.config.presets}
            audio={dash.audio}
            onApplyPreset={(id) => void dash.applyPreset(id)}
            onToast={dash.pushToast}
          />
        )}

        {page === 'gamehub' && (
          <GameHubPage
            initialTab={gameHubTab}
            obs={dash.obs}
            onSaveClip={() => void dash.saveObsClip()}
            onToggleRecord={() => void dash.toggleObsRecord()}
            onToast={dash.pushToast}
          />
        )}

        {page === 'settings' && (
          <SettingsPage
            config={dash.config}
            audio={dash.audio}
            obs={dash.obs}
            game={dash.game}
            discord={dash.discord}
            calendar={dash.calendar}
            update={dash.update}
            serverInfo={dash.serverInfo}
            onSaveSessionOrder={(order) => void dash.saveSessionOrder(order)}
            onDiscordAction={(variant, act) => void dash.discordAction(variant, act)}
            onAuthorizeDiscord={(variant, creds) => dash.authorizeDiscord(variant, creds)}
            onToggleDiscordPtbMode={(en) => dash.setDiscordPtbMode(en)}
            onTriggerPcWake={() => void triggerPcWake()}
            onSaveAfkSettings={(next) => void dash.saveAfkSettings(next)}
            onSaveVcAlertSettings={(visual, sound) => void dash.saveVcAlertSettings(visual, sound)}
            onTestVcAlert={(kind) => void dash.testVcAlert(kind)}
            onSaveCalendarSettings={(next) => void dash.saveCalendarSettings(next)}
            onRefreshCalendar={() => void dash.refreshCalendar()}
            onTestCalendarFeed={(url) => dash.testCalendarFeed(url)}
            onTestGasWebApp={(url, token) => dash.testGasWebApp(url, token)}
            onImportIcalBatch={(urls) => dash.importIcalBatch(urls)}
            onStartGoogleOAuth={() => dash.startGoogleCalendarOAuth()}
            onDisconnectGoogleOAuth={() => void dash.disconnectGoogleCalendarOAuth()}
            onToggleGoogleCalendar={(calId, enabled) => void dash.toggleGoogleCalendar(calId, enabled)}
            onImportGoogleClientJson={(json) => dash.importGoogleClientJson(json)}
            onSaveSecuritySettings={(req) => dash.saveSecuritySettings(req)}
            onSaveUpdateSettings={(next) => dash.saveUpdateSettings(next)}
            onCheckUpdates={() => dash.checkForUpdates()}
            onApplyUpdate={() => dash.applyUpdate()}
            onRelaunchAdmin={() => dash.relaunchAsAdmin()}
            initialCategory={settingsCategory}
            focusNonce={settingsFocusNonce}
            showSetupGuide={showSetupGuide}
            onDismissSetupGuide={() => setShowSetupGuide(false)}
            onOpenSetupWizard={() => setSetupWizardOpen(true)}
            displayPrefs={displayPrefs}
            onChangeDisplayPrefs={handleChangeDisplayPrefs}
            onResetDisplayPrefs={handleResetDisplayPrefs}
            onToast={dash.pushToast}
          />
        )}
        </Suspense>
        </PageErrorBoundary>
        )}
      </main>

      <NavDrawer
        open={drawerOpen}
        current={page}
        machineName={dash.serverInfo.machineName}
        onSelect={setPage}
        onOpenSetupWizard={() => setSetupWizardOpen(true)}
        onClose={() => setDrawerOpen(false)}
      />

      <PowerModal
        open={powerOpen}
        onClose={() => setPowerOpen(false)}
        onExecute={(act) => void dash.powerAction(act)}
      />

      <SetupWizardModal
        open={setupWizardOpen}
        onClose={() => {
          setSetupWizardOpen(false);
          if (dash.config.setupCompleted === false) {
            void dash.setSetupCompleted(true);
          }
        }}
        config={dash.config}
        obs={dash.obs}
        discord={dash.discord}
        serverInfo={dash.serverInfo}
        onAuthorizeDiscord={(v, creds) => dash.authorizeDiscord(v, creds)}
        onToggleDiscordPtbMode={(en) => dash.setDiscordPtbMode(en)}
        onToast={dash.pushToast}
        onOpenCalendarSettings={() => {
          setSettingsCategory('calendar');
          setSettingsFocusNonce((n) => n + 1);
          setPage('settings');
        }}
      />

      <VcAlertOverlay alerts={dash.vcAlerts} onDismiss={dash.dismissVcAlert} />

      <TimerCalendarAlertOverlay
        timerAlarms={dash.timerAlarms}
        calendarReminders={dash.calendarReminders}
        onDismissTimer={(timerId) => void dash.dismissTimer(timerId)}
        onSnoozeTimer={(timerId, seconds) => void dash.addTimerSeconds(timerId, seconds)}
        onDismissCalendarReminder={dash.dismissCalendarReminder}
        onNavigate={setPage}
      />

      <ToastContainer
        toasts={dash.toasts}
        onDismiss={dash.dismissToast}
        connected={dash.connected}
        authRequired={dash.authRequired}
        authChecking={dash.authChecking}
        machineName={dash.serverInfo.machineName}
        wakingSecLeft={wakingSecLeft}
        afk={dash.afk}
        update={dash.update}
        onTriggerWake={() => void triggerPcWake()}
        onCancelWake={() => setWakingSecLeft(0)}
        onToggleAfk={() => void dash.toggleAfk()}
        onApplyUpdate={() => void dash.applyUpdate()}
        onOpenUpdateSettings={() => {
          setSettingsCategory('about');
          setSettingsFocusNonce((n) => n + 1);
          setPage('settings');
        }}
      />

      <GlobalTooltipHost />

      {dash.authRequired && (
        <PinLockScreen
          machineName={dash.serverInfo.machineName}
          onVerify={(pin) => dash.verifyPin(pin)}
        />
      )}
        </div>
      </div>
    </div>
  );
};
