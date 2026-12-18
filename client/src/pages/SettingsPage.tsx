import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Bell,
  Calendar,
  Check,
  Coffee,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Gamepad2,
  HeadphoneOff,
  Info,
  KeyRound,
  ListOrdered,
  Lock,
  LogIn,
  LogOut,
  MicOff,
  MonitorUp,
  Plus,
  Power,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Wifi
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { DisplayLayoutPrefs } from '../App';
import type {
  AfkSettings,
  AppConfig,
  AudioSnapshot,
  CalendarFeedConfig,
  CalendarSettings,
  CalendarSnapshot,
  DeviceDisplayConfig,
  DiscordSettings,
  DiscordSnapshot,
  GameModeRule,
  GameModeSettings,
  GameState,
  ObsSettings,
  ObsSnapshot,
  ServerInfo,
  ToastItem,
  UpdateSettings,
  UpdateStatus
} from '../types/protocol';

const WOL_URL_STORAGE_KEY = 'pcdeck_wol_trigger_url';
const WOL_MODE_STORAGE_KEY = 'pcdeck_wol_trigger_mode';

interface SettingsPageProps {
  config: AppConfig;
  audio: AudioSnapshot;
  obs: ObsSnapshot;
  game: GameState;
  discord: DiscordSnapshot;
  calendar: CalendarSnapshot;
  update?: UpdateStatus;
  serverInfo: ServerInfo;
  onSaveSessionOrder: (order: string[]) => void;
  onDiscordAction: (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => void;
  onAuthorizeDiscord: (
    variant: 'normal' | 'ptb',
    credentials?: { clientId?: string; clientSecret?: string; redirectUri?: string }
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleDiscordPtbMode?: (enablePtb: boolean) => Promise<void>;
  onTriggerPcWake: () => void;
  onSaveAfkSettings: (next: AfkSettings) => void;
  onSaveVcAlertSettings: (visual: boolean, sound: boolean) => void;
  onTestVcAlert: (kind: 'join' | 'leave') => void;
  onSaveCalendarSettings: (next: CalendarSettings) => void;
  onRefreshCalendar: () => void;
  onTestCalendarFeed: (icsUrl: string) => Promise<{ ok: boolean; eventCount: number; message: string }>;
  onTestGasWebApp: (webAppUrl: string, token?: string) => Promise<{ ok: boolean; calendarCount: number; eventCount: number; message: string }>;
  onImportIcalBatch: (urls: string[]) => Promise<{ ok: boolean; addedCount: number; message: string }>;
  onStartGoogleOAuth: () => Promise<{ ok: boolean; authUrl?: string; message: string }>;
  onDisconnectGoogleOAuth: () => void;
  onToggleGoogleCalendar: (calendarId: string, enabled: boolean) => void;
  onImportGoogleClientJson: (jsonText: string) => Promise<{ ok: boolean; message: string }>;
  onSaveSecuritySettings: (req: { pinEnabled: boolean; pin?: string; rotateToken?: boolean }) => Promise<{ ok: boolean; message: string }>;
  onSaveUpdateSettings?: (next: UpdateSettings) => Promise<void>;
  onCheckUpdates?: () => Promise<void>;
  onApplyUpdate?: () => Promise<void>;
  onRelaunchAdmin?: () => Promise<{ ok: boolean; message: string }>;
  initialCategory?: SettingsCategory;
  focusNonce?: number;
  showSetupGuide?: boolean;
  onDismissSetupGuide?: () => void;
  onOpenSetupWizard?: () => void;
  displayPrefs: DisplayLayoutPrefs;
  onChangeDisplayPrefs: (patch: Partial<DisplayLayoutPrefs>) => void;
  onResetDisplayPrefs: () => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

type SettingsCategory = 'general' | 'audio' | 'integrations' | 'connection' | 'calendar' | 'about';

const SETTINGS_CATEGORIES: Array<{
  id: SettingsCategory;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  { id: 'general', label: '画面・iPad表示', desc: 'UIサイズ・離席・通知', icon: <Sliders size={16} /> },
  { id: 'audio', label: 'オーディオ設定', desc: '優先順位・デバイス', icon: <ListOrdered size={16} /> },
  { id: 'integrations', label: '外部連携 (OBS / Discord)', desc: '配信・通話・ゲーム', icon: <Radio size={16} /> },
  { id: 'connection', label: '接続・電源 (WoL / PIN)', desc: 'QR・セキュリティ・起動', icon: <Power size={16} /> },
  { id: 'calendar', label: 'カレンダー連携', desc: 'Google・iCal同期', icon: <Calendar size={16} /> },
  { id: 'about', label: '情報・システム', desc: 'バージョン・診断', icon: <Info size={16} /> }
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  config,
  audio,
  obs,
  game,
  discord,
  calendar,
  update,
  serverInfo,
  onSaveSessionOrder,
  onDiscordAction,
  onAuthorizeDiscord,
  onToggleDiscordPtbMode,
  onTriggerPcWake,
  onSaveAfkSettings,
  onSaveVcAlertSettings,
  onTestVcAlert,
  onSaveCalendarSettings,
  onRefreshCalendar,
  onTestCalendarFeed,
  onTestGasWebApp,
  onImportIcalBatch,
  onStartGoogleOAuth,
  onDisconnectGoogleOAuth,
  onToggleGoogleCalendar,
  onImportGoogleClientJson,
  onSaveSecuritySettings,
  onSaveUpdateSettings,
  onCheckUpdates,
  onApplyUpdate,
  onRelaunchAdmin,
  initialCategory,
  focusNonce,
  showSetupGuide,
  onDismissSetupGuide,
  onOpenSetupWizard,
  displayPrefs,
  onChangeDisplayPrefs,
  onResetDisplayPrefs,
  onToast
}) => {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(initialCategory ?? 'general');
  const [checkingFw, setCheckingFw] = useState(false);

  useEffect(() => {
    if (initialCategory) {
      setActiveCategory(initialCategory);
    }
  }, [initialCategory, focusNonce]);
  const [obsForm, setObsForm] = useState<ObsSettings>(config.obs);
  const [discordForm, setDiscordForm] = useState<DiscordSettings>(() => ({
    enablePtb: config.discord?.enablePtb ?? true,
    muteShortcut: config.discord?.muteShortcut ?? 'Ctrl+Shift+M',
    deafenShortcut: config.discord?.deafenShortcut ?? 'Ctrl+Shift+D',
    clientId: config.discord?.clientId ?? '',
    clientSecret: config.discord?.clientSecret ?? '',
    redirectUri: config.discord?.redirectUri ?? 'http://localhost:5123',
    normal: {
      muteShortcut: config.discord?.normal?.muteShortcut ?? 'F13',
      deafenShortcut: config.discord?.normal?.deafenShortcut ?? 'F14',
      streamShortcut: config.discord?.normal?.streamShortcut ?? 'F17'
    },
    ptb: {
      muteShortcut: config.discord?.ptb?.muteShortcut ?? 'F15',
      deafenShortcut: config.discord?.ptb?.deafenShortcut ?? 'F16',
      streamShortcut: config.discord?.ptb?.streamShortcut ?? 'F18'
    },
    favoriteChannels: config.discord?.favoriteChannels ?? [],
    sharePriority: config.discord?.sharePriority ?? []
  }));
  const [gameModeForm, setGameModeForm] = useState<GameModeSettings>(
    config.gameMode ?? { enabled: true, defaultGamePresetId: null, autoStartReplayOnAnySteamGame: false, rules: [] }
  );
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleProcess, setNewRuleProcess] = useState('');
  const [newRulePresetId, setNewRulePresetId] = useState('');
  const [newRuleReplay, setNewRuleReplay] = useState(true);

  const [wolUrl, setWolUrl] = useState(() => localStorage.getItem(WOL_URL_STORAGE_KEY) ?? 'shortcuts://run-shortcut?name=PC起動');
  const [wolMode, setWolMode] = useState<'url' | 'webhook'>(
    () => (localStorage.getItem(WOL_MODE_STORAGE_KEY) as 'url' | 'webhook') || 'url'
  );

  const [deviceDraft, setDeviceDraft] = useState<Record<string, DeviceDisplayConfig>>(config.devices);
  const [deviceOrder, setDeviceOrder] = useState<string[]>([]);
  const [manualProcess, setManualProcess] = useState('');
  const [copied, setCopied] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [savingSecurity, setSavingSecurity] = useState(false);
  const [startupStatus, setStartupStatus] = useState<{
    isAdmin: boolean;
    adminAutoStartEnabled: boolean;
    registryAutoStartEnabled: boolean;
    fastStartupEnabled: boolean | null;
    adapters: Array<{
      name: string;
      description: string;
      macAddress: string;
      isEthernet: boolean;
      wolMagicPacketEnabled: boolean | null;
    }>;
    readyForWol: boolean;
    summary: string;
    firewallAllowed?: boolean;
  } | null>(null);
  const [busyStartupAction, setBusyStartupAction] = useState(false);
  const [updateForm, setUpdateForm] = useState<UpdateSettings>(() => ({
    enabled: config.update?.enabled ?? true,
    gitHubRepo: config.update?.gitHubRepo ?? '',
    checkOnStartup: config.update?.checkOnStartup ?? true,
    autoInstall: config.update?.autoInstall ?? true,
    includePrerelease: config.update?.includePrerelease ?? false
  }));
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);

  const loadStartupStatus = async () => {
    try {
      const res = await fetch('/api/system/startup-status');
      if (res.ok) {
        setStartupStatus(await res.json());
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadStartupStatus();
  }, []);
  const [testingObs, setTestingObs] = useState(false);
  const [authorizingVariant, setAuthorizingVariant] = useState<'normal' | 'ptb' | null>(null);

  const [calForm, setCalForm] = useState<CalendarSettings>(() => ({
    enabled: config.calendar?.enabled ?? true,
    refreshMinutes: config.calendar?.refreshMinutes ?? 10,
    reminderMinutesBefore: config.calendar?.reminderMinutesBefore ?? 10,
    reminderVisual: config.calendar?.reminderVisual ?? true,
    reminderSound: config.calendar?.reminderSound ?? true,
    gasWebAppUrl: config.calendar?.gasWebAppUrl ?? '',
    gasToken: config.calendar?.gasToken ?? '',
    googleClientId: config.calendar?.googleClientId ?? '',
    googleClientSecret: config.calendar?.googleClientSecret ?? '',
    googleRedirectUri: config.calendar?.googleRedirectUri ?? `http://localhost:${config.port || 5123}/api/calendar/oauth/callback`,
    disabledGoogleCalendarIds: config.calendar?.disabledGoogleCalendarIds ?? [],
    feeds: config.calendar?.feeds ?? []
  }));
  const [newCalName, setNewCalName] = useState('');
  const [newCalUrl, setNewCalUrl] = useState('');
  const [newCalColor, setNewCalColor] = useState('#38bdf8');
  const [batchIcalText, setBatchIcalText] = useState('');
  const [importingBatchIcal, setImportingBatchIcal] = useState(false);
  const [testingCalUrl, setTestingCalUrl] = useState<string | null>(null);
  const [testingGas, setTestingGas] = useState(false);
  const [startingGoogleAuth, setStartingGoogleAuth] = useState(false);
  const [lastGoogleAuthUrl, setLastGoogleAuthUrl] = useState<string | null>(null);

  useEffect(() => {
    setObsForm(config.obs);
  }, [config.obs]);

  useEffect(() => {
    if (config.discord) {
      setDiscordForm({
        enablePtb: config.discord.enablePtb ?? true,
        muteShortcut: config.discord.muteShortcut ?? 'Ctrl+Shift+M',
        deafenShortcut: config.discord.deafenShortcut ?? 'Ctrl+Shift+D',
        clientId: config.discord.clientId ?? '',
        clientSecret: config.discord.clientSecret ?? '',
        redirectUri: config.discord.redirectUri ?? 'http://localhost:5123',
        normal: {
          muteShortcut: config.discord.normal?.muteShortcut ?? 'F13',
          deafenShortcut: config.discord.normal?.deafenShortcut ?? 'F14',
          streamShortcut: config.discord.normal?.streamShortcut ?? 'F17'
        },
        ptb: {
          muteShortcut: config.discord.ptb?.muteShortcut ?? 'F15',
          deafenShortcut: config.discord.ptb?.deafenShortcut ?? 'F16',
          streamShortcut: config.discord.ptb?.streamShortcut ?? 'F18'
        },
        favoriteChannels: config.discord.favoriteChannels ?? [],
        sharePriority: config.discord.sharePriority ?? []
      });
    }
  }, [config.discord]);

  useEffect(() => {
    if (config.gameMode) setGameModeForm(config.gameMode);
  }, [config.gameMode]);

  useEffect(() => {
    if (config.calendar) {
      setCalForm({
        enabled: config.calendar.enabled ?? true,
        refreshMinutes: config.calendar.refreshMinutes ?? 10,
        reminderMinutesBefore: config.calendar.reminderMinutesBefore ?? 10,
        reminderVisual: config.calendar.reminderVisual ?? true,
        reminderSound: config.calendar.reminderSound ?? true,
        gasWebAppUrl: config.calendar.gasWebAppUrl ?? '',
        gasToken: config.calendar.gasToken ?? '',
        googleClientId: config.calendar.googleClientId ?? '',
        googleClientSecret: config.calendar.googleClientSecret ?? '',
        googleRedirectUri: config.calendar.googleRedirectUri ?? `http://localhost:${config.port || 5123}/api/calendar/oauth/callback`,
        disabledGoogleCalendarIds: config.calendar.disabledGoogleCalendarIds ?? [],
        feeds: config.calendar.feeds ?? []
      });
    }
  }, [config.calendar, config.port]);

  useEffect(() => {
    if (config.update) {
      setUpdateForm({
        enabled: config.update.enabled ?? true,
        gitHubRepo: config.update.gitHubRepo ?? '',
        checkOnStartup: config.update.checkOnStartup ?? true,
        autoInstall: config.update.autoInstall ?? true,
        includePrerelease: config.update.includePrerelease ?? false
      });
    }
  }, [config.update]);

  const outputDeviceIdsSig = audio.outputDevices.map((d) => d.id).join('|');
  useEffect(() => {
    setDeviceDraft((prev) => {
      const merged: Record<string, DeviceDisplayConfig> = { ...config.devices };
      audio.outputDevices.forEach((d, idx) => {
        if (!merged[d.id]) {
          merged[d.id] = prev[d.id] ?? {
            alias: d.displayName,
            hidden: d.hidden,
            pinnedOnHome: d.pinnedOnHome,
            order: d.order ?? idx
          };
        }
      });
      return merged;
    });
    setDeviceOrder(audio.outputDevices.map((d) => d.id));
    // Reconcile only when config.devices or the set of connected device IDs changes (preserves unsaved typing during audio:update)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.devices, outputDeviceIdsSig]);

  const priorityList = config.sessionPriorityOrder ?? [];

  const copyLanUrl = async () => {
    try {
      await navigator.clipboard.writeText(serverInfo.primaryLanUrl);
      setCopied(true);
      onToast('success', 'URLをコピーしました');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast('warning', serverInfo.primaryLanUrl);
    }
  };

  const handleSaveObs = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/settings/obs', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obsForm)
    });
    if (res.ok) {
      onToast('success', 'OBS設定を保存して再接続しました');
    } else {
      onToast('error', 'OBS設定の保存に失敗しました');
    }
  };

  const handleTestObs = async () => {
    setTestingObs(true);
    try {
      const res = await fetch('/api/obs/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obsForm)
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      onToast(data.ok ? 'success' : 'error', data.message);
    } finally {
      setTestingObs(false);
    }
  };

  const moveDeviceRow = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= deviceOrder.length) return;
    const next = [...deviceOrder];
    const [moved] = next.splice(index, 1);
    next.splice(nextIdx, 0, moved);
    setDeviceOrder(next);
    setDeviceDraft((prev) => {
      const copy = { ...prev };
      next.forEach((id, i) => {
        const cur = copy[id] ?? { alias: null, hidden: false, pinnedOnHome: true, order: i };
        copy[id] = { ...cur, order: i };
      });
      return copy;
    });
  };

  const handleSaveDevices = async () => {
    const payload: Record<string, DeviceDisplayConfig> = { ...deviceDraft };
    deviceOrder.forEach((id, i) => {
      const cur = payload[id] ?? { alias: null, hidden: false, pinnedOnHome: true, order: i };
      payload[id] = { ...cur, order: i };
    });
    const res = await fetch('/api/settings/devices', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      onToast('success', '出力デバイスの表示設定・優先順位を保存しました');
    } else {
      onToast('error', '保存に失敗しました');
    }
  };

  const [dragPriorityIdx, setDragPriorityIdx] = useState<number | null>(null);
  const [dragOverPriorityIdx, setDragOverPriorityIdx] = useState<number | null>(null);
  const [recordingShortcut, setRecordingShortcut] = useState<null | 'normal-mute' | 'normal-deaf' | 'normal-stream' | 'ptb-mute' | 'ptb-deaf' | 'ptb-stream'>(null);

  const reorderPriority = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= priorityList.length || toIdx >= priorityList.length) return;
    const next = [...priorityList];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onSaveSessionOrder(next);
  };

  const formatShortcutFromKeyEvent = (e: React.KeyboardEvent): string | null => {
    const ignored = ['Control', 'Shift', 'Alt', 'Meta', 'OS'];
    if (ignored.includes(e.key)) return null;
    const parts: string[] = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.shiftKey) parts.push('Shift');
    if (e.altKey) parts.push('Alt');
    const keyName = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    parts.push(keyName);
    return parts.join('+');
  };

  const movePriority = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= priorityList.length) return;
    const next = [...priorityList];
    const [moved] = next.splice(index, 1);
    next.splice(nextIdx, 0, moved);
    onSaveSessionOrder(next);
  };

  const movePriorityToTop = (index: number) => {
    if (index <= 0) return;
    const next = [...priorityList];
    const [moved] = next.splice(index, 1);
    next.unshift(moved);
    onSaveSessionOrder(next);
  };

  const removePriority = (key: string) => {
    onSaveSessionOrder(priorityList.filter((k) => k.toLowerCase() !== key.toLowerCase()));
  };

  const addPriority = (key: string) => {
    const normalized = key.trim().toLowerCase();
    if (!normalized) return;
    if (priorityList.some((k) => k.toLowerCase() === normalized)) {
      onToast('info', `${key} はすでに優先リストに入っています`);
      return;
    }
    onSaveSessionOrder([...priorityList, normalized]);
    onToast('success', `${key} を優先リストに追加しました`);
  };

  const handleAddManualProcess = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualProcess.trim()) return;
    const cleaned = manualProcess.trim().replace(/\.exe$/i, '');
    addPriority(cleaned);
    setManualProcess('');
  };

  const handleSaveDiscord = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/settings/discord', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discordForm)
    });
    if (res.ok) onToast('success', 'Discord ショートカット設定を保存しました');
    else onToast('error', '保存に失敗しました');
  };

  const handleSaveGameMode = async (next: GameModeSettings) => {
    setGameModeForm(next);
    const res = await fetch('/api/settings/game-mode', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next)
    });
    if (res.ok) onToast('success', 'ゲーム連動設定を保存しました');
    else onToast('error', '保存に失敗しました');
  };

  const handleTestCalendar = async (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) {
      onToast('warning', 'iCal URL を入力してください');
      return;
    }
    setTestingCalUrl(trimmed);
    try {
      const res = await onTestCalendarFeed(trimmed);
      onToast(res.ok ? 'success' : 'error', res.message);
    } finally {
      setTestingCalUrl(null);
    }
  };

  const handleAddCalendarFeed = (e: React.FormEvent) => {
    e.preventDefault();
    const url = newCalUrl.trim();
    if (!url) {
      onToast('warning', 'Google カレンダーの iCal URL を入力してください');
      return;
    }
    const name = newCalName.trim() || `Google カレンダー ${calForm.feeds.length + 1}`;
    const newFeed: CalendarFeedConfig = {
      id: `cal-${Date.now().toString(36)}`,
      name,
      icsUrl: url,
      color: newCalColor,
      enabled: true
    };
    const next: CalendarSettings = {
      ...calForm,
      enabled: true,
      feeds: [...calForm.feeds, newFeed]
    };
    setCalForm(next);
    setNewCalName('');
    setNewCalUrl('');
    onSaveCalendarSettings(next);
  };

  const handleDeleteCalendarFeed = (id: string) => {
    const next: CalendarSettings = {
      ...calForm,
      feeds: calForm.feeds.filter((f) => f.id !== id)
    };
    setCalForm(next);
    onSaveCalendarSettings(next);
  };

  const handleToggleCalendarFeed = (id: string) => {
    const next: CalendarSettings = {
      ...calForm,
      feeds: calForm.feeds.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f))
    };
    setCalForm(next);
    onSaveCalendarSettings(next);
  };

  const buildGasScriptCode = (token: string) => {
    const safeToken = (token || 'pcdeck_token').replace(/"/g, '');
    return `const TOKEN = "${safeToken}";

function doGet(e) {
  if (!e || !e.parameter || e.parameter.token !== TOKEN) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 31);
  const cals = CalendarApp.getAllCalendars();
  const calendars = [];
  const events = [];

  for (let i = 0; i < cals.length; i++) {
    const cal = cals[i];
    if (cal.isHidden()) continue;
    const calId = cal.getId();
    const calName = cal.getName() || calId;
    const calColor = cal.getColor() || "#38bdf8";
    const isPrimary = cal.isMyPrimaryCalendar();
    calendars.push({ id: calId, name: calName, color: calColor, primary: isPrimary });

    try {
      const evs = cal.getEvents(start, end);
      for (let j = 0; j < evs.length; j++) {
        const ev = evs[j];
        events.push({
          id: ev.getId() + "_" + ev.getStartTime().getTime(),
          calendarId: calId,
          calendarName: calName,
          color: calColor,
          title: ev.getTitle() || "(タイトルなし)",
          startUtc: ev.getStartTime().toISOString(),
          endUtc: ev.getEndTime().toISOString(),
          allDay: ev.isAllDayEvent(),
          location: ev.getLocation() || "",
          description: (ev.getDescription() || "").slice(0, 280)
        });
      }
    } catch (err) {}
  }

  let email = "";
  try { email = Session.getActiveUser().getEmail() || ""; } catch (err) {}
  if (!email) {
    const pri = calendars.find(function (c) { return c.primary; });
    if (pri && pri.id.indexOf("@") > 0) email = pri.id;
  }

  return ContentService.createTextOutput(JSON.stringify({
    ok: true,
    email: email,
    calendars: calendars,
    events: events
  })).setMimeType(ContentService.MimeType.JSON);
}`;
  };

  const handleTestGas = async () => {
    const url = (calForm.gasWebAppUrl ?? '').trim();
    if (!url) {
      onToast('warning', 'Google Apps Script のウェブアプリ URL を貼り付けてください');
      return;
    }
    setTestingGas(true);
    try {
      const res = await onTestGasWebApp(url, calForm.gasToken);
      onToast(res.ok ? 'success' : 'error', res.message);
    } finally {
      setTestingGas(false);
    }
  };

  const handleSaveGasAndSync = async () => {
    const url = (calForm.gasWebAppUrl ?? '').trim();
    if (!url) {
      onToast('warning', 'Google Apps Script のウェブアプリ URL を貼り付けてください');
      return;
    }
    setTestingGas(true);
    try {
      const check = await onTestGasWebApp(url, calForm.gasToken);
      if (!check.ok) {
        onToast('error', check.message);
        return;
      }
      const next: CalendarSettings = { ...calForm, enabled: true, gasWebAppUrl: url };
      setCalForm(next);
      onSaveCalendarSettings(next);
    } finally {
      setTestingGas(false);
    }
  };

  const handleImportBatchIcal = async () => {
    const lines = batchIcalText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      onToast('warning', 'iCal URL を1行に1つずつ貼り付けてください');
      return;
    }
    setImportingBatchIcal(true);
    try {
      const res = await onImportIcalBatch(lines);
      if (res.ok) setBatchIcalText('');
    } finally {
      setImportingBatchIcal(false);
    }
  };

  const handleImportGoogleJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      await onImportGoogleClientJson(text);
    } catch {
      onToast('error', 'JSON ファイルの読み込みに失敗しました');
    }
  };

  const handleStartGoogleLogin = async () => {
    setStartingGoogleAuth(true);
    try {
      if (!calendar.hasBundledGoogleApp) {
        // Save any unsaved developer Client ID / Secret first
        onSaveCalendarSettings(calForm);
        await new Promise((r) => setTimeout(r, 150));
      }
      const res = await onStartGoogleOAuth();
      if (res.ok && res.authUrl) {
        setLastGoogleAuthUrl(res.authUrl);
      }
    } finally {
      setStartingGoogleAuth(false);
    }
  };

  const handleAddGameRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleProcess.trim()) {
      onToast('warning', 'ゲームのプロセス名を入力してください（例: r5apex）');
      return;
    }
    const rule: GameModeRule = {
      id: `${Date.now().toString(36)}`,
      name: newRuleName.trim() || newRuleProcess.trim(),
      processName: newRuleProcess.trim().replace(/\.exe$/i, ''),
      presetId: newRulePresetId || null,
      autoStartReplayBuffer: newRuleReplay
    };
    void handleSaveGameMode({ ...gameModeForm, rules: [...gameModeForm.rules, rule] });
    setNewRuleName('');
    setNewRuleProcess('');
  };

  const handleDeleteGameRule = (id: string) => {
    void handleSaveGameMode({ ...gameModeForm, rules: gameModeForm.rules.filter((r) => r.id !== id) });
  };

  const handleSaveWol = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem(WOL_URL_STORAGE_KEY, wolUrl.trim());
    localStorage.setItem(WOL_MODE_STORAGE_KEY, wolMode);
    onToast('success', 'このiPad/ブラウザにPC起動設定を保存しました（PCオフライン時も利用可能）');
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('success', `${label}をコピーしました: ${text}`);
    } catch {
      onToast('info', text);
    }
  };

  const handleUnhideSession = async (key: string) => {
    const res = await fetch('/api/audio/unhide-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    });
    if (res.ok) onToast('success', `${key} を再表示しました`);
  };

  const sessionMap = new Map(audio.sessions.map((s) => [s.key.toLowerCase(), s]));
  const unpinnedActiveSessions = audio.sessions.filter(
    (s) => !priorityList.some((k) => k.toLowerCase() === s.key.toLowerCase())
  );

  const orderedDeviceObjs = deviceOrder
    .map((id) => audio.outputDevices.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d));

  return (
    <div className="settings-two-pane">
      {/* Left Sidebar Navigation */}
      <nav className="settings-sidebar" aria-label="設定カテゴリ">
        {SETTINGS_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`settings-nav-item ${activeCategory === cat.id ? 'active' : ''}`}
            onClick={() => setActiveCategory(cat.id)}
          >
            <span style={{ display: 'inline-flex', color: activeCategory === cat.id ? 'var(--accent-primary)' : 'var(--text-muted)', flexShrink: 0 }}>
              {cat.icon}
            </span>
            <span style={{ minWidth: 0 }}>
              <span>{cat.label}</span>
              <span className="settings-nav-desc">{cat.desc}</span>
            </span>
          </button>
        ))}

        {onOpenSetupWizard && (
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 8, height: 40, fontSize: 12, justifyContent: 'center', gap: 6 }}
            onClick={onOpenSetupWizard}
          >
            <Sparkles size={14} />
            <span>セットアップウィザード</span>
          </button>
        )}
      </nav>

      {/* Right Main Content Pane */}
      <div className="settings-main-pane">
      {activeCategory === 'general' && (
        <>
      {/* iPad / Display Scale & Four-Edge Viewport Calibration */}
      <section className="card" style={{ gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Sliders size={16} color="#38bdf8" />
            <span>iPad 画面サイズ・表示位置の調整（端末ごと保存）</span>
          </div>
          <button
            className="btn btn-secondary"
            style={{ height: 28, padding: '0 10px', fontSize: 11 }}
            onClick={onResetDisplayPrefs}
          >
            初期値に戻す
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
          UI 全体の大きさ（ズーム倍率）と上下左右の余白をスライダーでリアルタイム調整できます。操作しながらちょうどいいサイズに合わせてください。
        </p>

        {/* Global UI Scale */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <strong>全体の大きさ（UI スケール）</strong>
            <span style={{ fontWeight: 800, color: '#38bdf8', fontVariantNumeric: 'tabular-nums' }}>
              {displayPrefs.uiScale}%
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="range"
              min={70}
              max={115}
              step={1}
              value={displayPrefs.uiScale}
              onChange={(e) => onChangeDisplayPrefs({ uiScale: Number(e.target.value) })}
              className="dc-vol-range"
              style={{ flex: 1, minWidth: 180 }}
            />
            <div style={{ display: 'flex', gap: 5 }}>
              {[78, 84, 88, 94, 100].map((val) => (
                <button
                  key={val}
                  className={`btn ${displayPrefs.uiScale === val ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ height: 28, padding: '0 9px', fontSize: 11 }}
                  onClick={() => onChangeDisplayPrefs({ uiScale: val })}
                >
                  {val}%
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Top / Bottom / Side Offsets */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 10px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ fontWeight: 700 }}>上の余白（全体を下げる）</span>
              <strong style={{ color: '#38bdf8' }}>{displayPrefs.topOffsetPx} px</strong>
            </div>
            <input
              type="range"
              min={0}
              max={120}
              step={2}
              value={displayPrefs.topOffsetPx}
              onChange={(e) => onChangeDisplayPrefs({ topOffsetPx: Number(e.target.value) })}
              className="dc-vol-range"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 10px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ fontWeight: 700 }}>下の余白（ホームバー回避）</span>
              <strong style={{ color: '#38bdf8' }}>{displayPrefs.bottomOffsetPx} px</strong>
            </div>
            <input
              type="range"
              min={0}
              max={70}
              step={2}
              value={displayPrefs.bottomOffsetPx}
              onChange={(e) => onChangeDisplayPrefs({ bottomOffsetPx: Number(e.target.value) })}
              className="dc-vol-range"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 10px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ fontWeight: 700 }}>左右の余白（内側に寄せる）</span>
              <strong style={{ color: '#38bdf8' }}>{displayPrefs.sideOffsetPx} px</strong>
            </div>
            <input
              type="range"
              min={0}
              max={56}
              step={2}
              value={displayPrefs.sideOffsetPx}
              onChange={(e) => onChangeDisplayPrefs({ sideOffsetPx: Number(e.target.value) })}
              className="dc-vol-range"
            />
          </div>
        </div>
      </section>

      {/* AFK Mode & Discord VC Join/Leave Alert Settings */}
      <section className="card" style={{ gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Coffee size={16} color="#fbbf24" />
            <span>離席モード ＆ VC 入退室アラート</span>
          </div>
        </div>

        {/* AFK Actions */}
        {(() => {
          const afkCfg: AfkSettings = {
            muteNormalDiscord: config.afk?.muteNormalDiscord ?? true,
            deafenNormalDiscord: config.afk?.deafenNormalDiscord ?? false,
            mutePtbDiscord: config.afk?.mutePtbDiscord ?? true,
            deafenPtbDiscord: config.afk?.deafenPtbDiscord ?? false,
            mutePcMic: config.afk?.mutePcMic ?? true,
            pauseMedia: config.afk?.pauseMedia ?? false,
            lockPc: config.afk?.lockPc ?? false
          };
          const toggleAfkKey = (key: keyof AfkSettings) => {
            onSaveAfkSettings({ ...afkCfg, [key]: !afkCfg[key] });
          };
          const items: Array<{ key: keyof AfkSettings; label: string }> = [
            { key: 'muteNormalDiscord', label: 'Discord 通常をミュート' },
            { key: 'deafenNormalDiscord', label: 'Discord 通常をスピーカー消音' },
            { key: 'mutePtbDiscord', label: 'Discord PTB をミュート' },
            { key: 'deafenPtbDiscord', label: 'Discord PTB をスピーカー消音' },
            { key: 'mutePcMic', label: 'PC マイクをミュート' },
            { key: 'pauseMedia', label: '再生中メディアを一時停止' },
            { key: 'lockPc', label: 'PC 画面をロック' }
          ];
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                上部バーの「離席」ボタン実行時の動作（復帰タップで自動で元に戻ります）
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {items.map((it) => (
                  <label
                    key={it.key}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '6px 11px',
                      borderRadius: 10,
                      background: afkCfg[it.key] ? 'rgba(251, 191, 36, 0.14)' : 'var(--bg-card-inner)',
                      border: afkCfg[it.key] ? '1px solid rgba(251, 191, 36, 0.45)' : '1px solid var(--border-subtle)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={afkCfg[it.key]}
                      onChange={() => toggleAfkKey(it.key)}
                      style={{ accentColor: '#fbbf24', width: 15, height: 15 }}
                    />
                    <span>{it.label}</span>
                  </label>
                ))}
              </div>
            </div>
          );
        })()}

        {/* VC Join/Leave Alerts */}
        {(() => {
          const visual = config.discord?.vcAlertVisual !== false;
          const sound = config.discord?.vcAlertSound !== false;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  <Bell size={14} color="#34d399" />
                  <span>Discord VC 参加・退出アラート（通常版 / PTB 両対応）</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn btn-secondary"
                    style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                    onClick={() => onTestVcAlert('join')}
                  >
                    入室テスト
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                    onClick={() => onTestVcAlert('leave')}
                  >
                    退室テスト
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '6px 11px',
                    borderRadius: 10,
                    background: visual ? 'rgba(52, 211, 153, 0.14)' : 'var(--bg-card-inner)',
                    border: visual ? '1px solid rgba(52, 211, 153, 0.45)' : '1px solid var(--border-subtle)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={visual}
                    onChange={() => onSaveVcAlertSettings(!visual, sound)}
                    style={{ accentColor: '#34d399', width: 15, height: 15 }}
                  />
                  <span>画面上部に視覚アラートを表示</span>
                </label>

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '6px 11px',
                    borderRadius: 10,
                    background: sound ? 'rgba(56, 189, 248, 0.14)' : 'var(--bg-card-inner)',
                    border: sound ? '1px solid rgba(56, 189, 248, 0.45)' : '1px solid var(--border-subtle)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sound}
                    onChange={() => onSaveVcAlertSettings(visual, !sound)}
                    style={{ accentColor: '#38bdf8', width: 15, height: 15 }}
                  />
                  <span>iPad から入退室チャイム音を鳴らす</span>
                </label>
              </div>
            </div>
          );
        })()}
      </section>
        </>
      )}

      {activeCategory === 'audio' && (
        <>
      {/* App Audio Fader Priority Order */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <ListOrdered size={16} color="#38bdf8" />
            <span>アプリ音量ノズルの優先順位（ホーム表示順）</span>
          </div>
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
          上に並べたアプリほど優先して左側に表示され、起動中の上位アプリが <strong>ホーム画面</strong> の音量ノズルに表示されます（表示数はウィジェット幅に応じて自動調整されます）。
        </p>

        {priorityList.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 0 12px' }}>
            まだ優先順位が指定されていません。下の起動中アプリからタップして追加するか、アプリ名を入力してください。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
            {priorityList.map((key, idx) => {
              const live = sessionMap.get(key.toLowerCase());
              const isDragging = dragPriorityIdx === idx;
              const isDragOver = dragOverPriorityIdx === idx && dragPriorityIdx !== null && dragPriorityIdx !== idx;
              return (
                <div
                  key={key}
                  draggable
                  onDragStart={(e) => {
                    setDragPriorityIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverPriorityIdx !== idx) setDragOverPriorityIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverPriorityIdx === idx) setDragOverPriorityIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragPriorityIdx ?? Number(e.dataTransfer.getData('text/plain'));
                    if (!Number.isNaN(from)) reorderPriority(from, idx);
                    setDragPriorityIdx(null);
                    setDragOverPriorityIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragPriorityIdx(null);
                    setDragOverPriorityIdx(null);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 12px',
                    borderRadius: 12,
                    background: isDragOver ? 'rgba(59, 130, 246, 0.12)' : 'var(--bg-card-inner)',
                    border: isDragOver
                      ? '1px dashed #3b82f6'
                      : idx < 3
                        ? '1px solid rgba(56, 189, 248, 0.35)'
                        : '1px solid var(--border-subtle)',
                    opacity: isDragging ? 0.5 : 1,
                    cursor: 'grab',
                    transition: 'border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span
                      title="ドラッグして並べ替え"
                      style={{
                        color: 'var(--text-muted)',
                        fontSize: 15,
                        lineHeight: 1,
                        cursor: 'grab',
                        userSelect: 'none',
                        padding: '0 2px'
                      }}
                    >
                      ⠿
                    </span>
                    <span
                      style={{
                        minWidth: 58,
                        textAlign: 'center',
                        fontSize: 11,
                        fontWeight: 800,
                        padding: '3px 8px',
                        borderRadius: 999,
                        background: idx < 3 ? 'rgba(56, 189, 248, 0.18)' : 'rgba(255,255,255,0.06)',
                        color: idx < 3 ? '#38bdf8' : 'var(--text-secondary)'
                      }}
                    >
                      {idx < 3 ? `ホーム ${idx + 1}` : `#${idx + 1}`}
                    </span>
                    {live?.iconUrl && (
                      <img src={live.iconUrl} alt="" style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0 }} />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {live ? live.displayName : key}
                      </div>
                      <div style={{ fontSize: 11, color: live ? '#34d399' : 'var(--text-muted)' }}>
                        {live ? `起動中 (${key})` : `待機中（起動時に優先表示）`}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 30, width: 30, padding: 0 }}
                      disabled={idx === 0}
                      onClick={() => movePriorityToTop(idx)}
                      title="最優先（1位）へ"
                      aria-label="最優先へ移動"
                    >
                      <ArrowUpToLine size={14} />
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 30, width: 30, padding: 0 }}
                      disabled={idx === 0}
                      onClick={() => movePriority(idx, -1)}
                      title="1つ上へ"
                      aria-label="上へ移動"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 30, width: 30, padding: 0 }}
                      disabled={idx === priorityList.length - 1}
                      onClick={() => movePriority(idx, 1)}
                      title="1つ下へ"
                      aria-label="下へ移動"
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      className="btn btn-danger"
                      style={{ height: 30, width: 30, padding: 0 }}
                      onClick={() => removePriority(key)}
                      title="優先指定を解除"
                      aria-label="削除"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {unpinnedActiveSessions.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>
              現在起動中のアプリから優先リストへ追加（タップで追加）
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {unpinnedActiveSessions.map((s) => (
                <button
                  key={s.key}
                  className="btn btn-secondary"
                  style={{ height: 32, padding: '0 12px', fontSize: 12 }}
                  onClick={() => addPriority(s.key)}
                >
                  {s.iconUrl && <img src={s.iconUrl} alt="" style={{ width: 15, height: 15, borderRadius: 3 }} />}
                  <Plus size={13} />
                  <span>{s.displayName}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleAddManualProcess} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            id="manual-process-priority"
            name="manual-process-priority"
            className="text-input"
            style={{ flex: 1, minWidth: 220, height: 36, fontSize: 13 }}
            placeholder="未起動ゲーム等のプロセス名を事前登録（例: r5apex / valorant / spotify）"
            value={manualProcess}
            onChange={(e) => setManualProcess(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" style={{ height: 36 }}>
            <Plus size={14} />
            <span>事前登録</span>
          </button>
        </form>
      </section>

      {/* Output Devices Alias, Priority Order & Visibility */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Sliders size={16} color="var(--text-secondary)" />
            <span>出力デバイス（スピーカー）の優先順位・表示名</span>
          </div>
          <button className="btn btn-primary" onClick={() => void handleSaveDevices()}>
            <Save size={15} />
            <span>変更を保存</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {orderedDeviceObjs.map((dev, idx) => {
            const draft = deviceDraft[dev.id] ?? {
              alias: dev.displayName,
              hidden: dev.hidden,
              pinnedOnHome: dev.pinnedOnHome,
              order: idx
            };
            return (
              <div
                key={dev.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr 150px auto auto',
                  gap: 10,
                  alignItems: 'center',
                  padding: 10,
                  borderRadius: 12,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)'
                }}
              >
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="btn btn-secondary"
                    style={{ height: 30, width: 28, padding: 0 }}
                    disabled={idx === 0}
                    onClick={() => moveDeviceRow(idx, -1)}
                    aria-label="上へ移動"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ height: 30, width: 28, padding: 0 }}
                    disabled={idx === orderedDeviceObjs.length - 1}
                    onClick={() => moveDeviceRow(idx, 1)}
                    aria-label="下へ移動"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>

                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {dev.name}
                  </div>
                  <div style={{ fontSize: 11, color: dev.isDefault ? '#38bdf8' : 'var(--text-muted)' }}>
                    #{idx + 1} {dev.isDefault ? '・現在の既定デバイス' : ''}
                  </div>
                </div>

                <input
                  id={`dev-alias-${idx}`}
                  name={`dev-alias-${idx}`}
                  className="text-input"
                  style={{ height: 34, fontSize: 13 }}
                  value={draft.alias ?? ''}
                  placeholder="短縮名 (例: メイン)"
                  onChange={(e) =>
                    setDeviceDraft((prev) => ({
                      ...prev,
                      [dev.id]: { ...draft, alias: e.target.value }
                    }))
                  }
                />

                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, whiteSpace: 'nowrap' }}>
                  <input
                    type="checkbox"
                    checked={draft.pinnedOnHome}
                    onChange={(e) =>
                      setDeviceDraft((prev) => ({
                        ...prev,
                        [dev.id]: { ...draft, pinnedOnHome: e.target.checked }
                      }))
                    }
                  />
                  ホーム表示
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, whiteSpace: 'nowrap' }}>
                  <input
                    type="checkbox"
                    checked={draft.hidden}
                    onChange={(e) =>
                      setDeviceDraft((prev) => ({
                        ...prev,
                        [dev.id]: { ...draft, hidden: e.target.checked }
                      }))
                    }
                  />
                  非表示
                </label>
              </div>
            );
          })}
        </div>

        {config.hiddenSessions.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>
              非表示にしたアプリ（タップで再表示）
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {config.hiddenSessions.map((key) => (
                <button
                  key={key}
                  className="btn btn-secondary"
                  style={{ height: 32, fontSize: 12 }}
                  onClick={() => void handleUnhideSession(key)}
                >
                  <Eye size={13} />
                  <span>{key}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
        </>
      )}

      {activeCategory === 'connection' && (
        <>
      {showSetupGuide && (
        <section
          className="card"
          style={{
            gap: 10,
            background: 'rgba(59, 130, 246, 0.08)',
            borderColor: 'rgba(59, 130, 246, 0.35)'
          }}
        >
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title">
              <QrCode size={16} color="var(--accent-primary)" />
              <span>SideCockpit クイックセットアップ（3ステップ）</span>
            </div>
            {onDismissSetupGuide && (
              <button type="button" className="ghost-btn" onClick={onDismissSetupGuide}>
                閉じる
              </button>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>1. PC側の通信許可</div>
              <div>
                {startupStatus?.firewallAllowed
                  ? 'TCP ポート許可済みです。すぐ接続できます。'
                  : 'iPad から接続できるよう、下の「ファイアウォール許可」を押してください。'}
              </div>
            </div>
            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>2. iPad で QR 読取</div>
              <div>同じ Wi-Fi に繋いだ iPad のカメラで下の QR コードを読み取ります。</div>
            </div>
            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>3. ホーム画面に追加</div>
              <div>Safari 共有（□↑）→「ホーム画面に追加」で全画面リモコン化します。</div>
            </div>
          </div>
        </section>
      )}

      {/* iPad Connection & PWA Guide */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <QrCode size={16} color="#38bdf8" />
            <span>iPad 接続・フルスクリーン（PWA）登録ガイド</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {startupStatus && (
              <span
                className="chip"
                style={{
                  fontSize: 11,
                  background: startupStatus.firewallAllowed ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.15)',
                  color: startupStatus.firewallAllowed ? '#6ee7b7' : '#fcd34d'
                }}
              >
                {startupStatus.firewallAllowed
                  ? `TCP ${serverInfo.port} 通信許可済み`
                  : `TCP ${serverInfo.port} 未許可`}
              </span>
            )}
            {startupStatus && !startupStatus.firewallAllowed && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 30, padding: '0 10px', fontSize: 11 }}
                disabled={checkingFw}
                onClick={async () => {
                  setCheckingFw(true);
                  try {
                    const res = await fetch('/api/system/enable-firewall', { method: 'POST' });
                    const data = await res.json();
                    if (data.status) setStartupStatus(data.status);
                    onToast(data.ok ? 'success' : 'warning', data.message || 'ファイアウォールを設定しました');
                  } catch {
                    onToast('error', 'ファイアウォール設定に失敗しました');
                  } finally {
                    setCheckingFw(false);
                  }
                }}
              >
                <Shield size={12} />
                <span>{checkingFw ? '許可中...' : 'ファイアウォールを許可'}</span>
              </button>
            )}
            {config.security?.pinEnabled && serverInfo.qrToken && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: 'rgba(52, 211, 153, 0.14)',
                  border: '1px solid rgba(52, 211, 153, 0.4)',
                  color: '#34d399'
                }}
              >
                <Shield size={12} />
                <span>PIN 自動認証トークン付き QR</span>
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ background: '#ffffff', padding: 12, borderRadius: 14, flexShrink: 0 }}>
            <QRCodeSVG
              value={
                config.security?.pinEnabled && serverInfo.qrToken
                  ? `${serverInfo.primaryLanUrl}?token=${encodeURIComponent(serverInfo.qrToken)}`
                  : serverInfo.primaryLanUrl
              }
              size={136}
            />
          </div>

          <div style={{ flex: 1, minWidth: 260, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              PCと同じWi-Fiに接続したiPadのカメラでQRコードを読み取るか、Safariで下記URLを開いてください：
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <code
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 15,
                  fontWeight: 700,
                  color: '#38bdf8'
                }}
              >
                {serverInfo.primaryLanUrl}
              </code>
              <button className="btn btn-secondary" onClick={() => void copyLanUrl()}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                <span>{copied ? 'コピー済' : 'コピー'}</span>
              </button>
            </div>

            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
              <li>初回のみPCで管理者起動（またはトレイ右クリック →「ファイアウォール許可」）してポート {serverInfo.port} を許可します。</li>
              <li>iPadのSafariで上記URL（またはQRコード）を開き、右上の<strong>共有ボタン（□↑）→「ホーム画面に追加」</strong>をタップします。</li>
              <li>ホーム画面の「SideCockpit」アイコンから起動すると、アドレスバーなしの横画面フルスクリーンで使えます。</li>
            </ol>
          </div>
        </div>
      </section>

      {/* LAN Security (Optional PIN + QR Auto-Auth) */}
      <section className="card" style={{ gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Lock size={16} color={config.security?.pinEnabled ? '#34d399' : '#94a3b8'} />
            <span>LAN 接続セキュリティ（任意 PIN 保護）</span>
          </div>
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 10px',
              borderRadius: 999,
              background: config.security?.pinEnabled ? 'rgba(52, 211, 153, 0.14)' : 'rgba(148, 163, 184, 0.12)',
              border: config.security?.pinEnabled ? '1px solid rgba(52, 211, 153, 0.4)' : '1px solid var(--border-subtle)',
              color: config.security?.pinEnabled ? '#34d399' : 'var(--text-muted)'
            }}
          >
            {config.security?.pinEnabled ? '保護 ON' : '保護 OFF'}
          </span>
        </div>

        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          共有 Wi-Fi（大学・職場・シェアハウス等）で使う場合、PIN 保護を ON にすると未認証の端末から PC 操作・電源・設定画面をブロックします。
          PC 本体（<code>localhost</code>）は常に許可され、上の QR コードを読み取った iPad は PIN 入力なしで自動認証されます。
        </p>

        <form
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (savingSecurity) return;
            if (config.security?.pinEnabled && !pinInput) return;
            if (!pinInput && !config.security?.hasPin) return;
            if (pinInput && (pinInput.length < 4 || pinInput.length > 8)) {
              onToast('warning', 'PIN は 4〜8 桁の数字で入力してください');
              return;
            }
            setSavingSecurity(true);
            try {
              const res = await onSaveSecuritySettings({
                pinEnabled: true,
                pin: pinInput || undefined
              });
              if (res.ok) setPinInput('');
            } finally {
              setSavingSecurity(false);
            }
          }}
        >
          <input
            id="security-pin-input"
            name="security-pin-input"
            type="password"
            inputMode="numeric"
            maxLength={8}
            autoComplete="new-password"
            aria-label="接続用PIN（4〜8桁の数字）"
            className="text-input"
            style={{ width: 220, height: 38, fontSize: 14, letterSpacing: '0.18em' }}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))}
            placeholder={config.security?.hasPin ? '新しい PIN（変更時のみ）' : '4〜8 桁の数字 PIN'}
          />

          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              savingSecurity ||
              (config.security?.pinEnabled ? pinInput.length < 4 : !pinInput && !config.security?.hasPin)
            }
          >
            <Shield size={14} />
            <span>{config.security?.pinEnabled ? (pinInput ? 'PIN を更新' : '保護中') : 'PIN 保護を ON'}</span>
          </button>

          {config.security?.pinEnabled && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingSecurity}
                onClick={async () => {
                  setSavingSecurity(true);
                  try {
                    await onSaveSecuritySettings({ pinEnabled: true, rotateToken: true });
                  } finally {
                    setSavingSecurity(false);
                  }
                }}
                title="QRトークンを再生成して他の接続済み端末を切断します"
              >
                <KeyRound size={14} />
                <span>QR トークン再発行</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingSecurity}
                onClick={async () => {
                  setSavingSecurity(true);
                  try {
                    await onSaveSecuritySettings({ pinEnabled: false });
                  } finally {
                    setSavingSecurity(false);
                  }
                }}
              >
                <span>保護を OFF</span>
              </button>
            </>
          )}
        </form>
      </section>
        </>
      )}

      {activeCategory === 'integrations' && (
        <>
      {/* OBS Studio WebSocket Settings */}
      <form className="card" onSubmit={handleSaveObs}>
        <div className="card-header">
          <div className="card-title">
            <Radio size={16} color="#ef4444" />
            <span>OBS Studio 連携（WebSocket v5）</span>
          </div>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: obs.connected ? '#34d399' : '#f87171',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            <Wifi size={14} />
            {obs.connected ? 'OBS接続中' : 'OBS未接続'}
          </span>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
          OBS Studio の「ツール → WebSocket サーバー設定」で WebSocket サーバーを有効にしてください。クリップ機能を使う場合は OBS の「設定 → 出力 → リプレイバッファ」も有効にします。
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="obs-host">ホスト</label>
            <input
              id="obs-host"
              name="obs-host"
              className="text-input"
              value={obsForm.host}
              onChange={(e) => setObsForm({ ...obsForm, host: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="obs-port">ポート</label>
            <input
              id="obs-port"
              name="obs-port"
              className="text-input"
              type="number"
              value={obsForm.port}
              onChange={(e) => setObsForm({ ...obsForm, port: Number(e.target.value) || 4455 })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="obs-password">パスワード（任意）</label>
            <input
              id="obs-password"
              name="obs-password"
              className="text-input"
              type="password"
              autoComplete="off"
              value={obsForm.password}
              onChange={(e) => setObsForm({ ...obsForm, password: e.target.value })}
              placeholder="OBS側で未設定なら空欄"
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="obs-exe-path">OBS 実行ファイルパス（任意）</label>
            <input
              id="obs-exe-path"
              name="obs-exe-path"
              className="text-input"
              value={obsForm.executablePath ?? ''}
              onChange={(e) => setObsForm({ ...obsForm, executablePath: e.target.value })}
              placeholder="空欄で自動検出 (obs64.exe)"
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={obsForm.enabled}
                onChange={(e) => setObsForm({ ...obsForm, enabled: e.target.checked })}
              />
              OBS連携を有効にする
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={obsForm.autoLaunchOnAction ?? true}
                onChange={(e) => setObsForm({ ...obsForm, autoLaunchOnAction: e.target.checked })}
              />
              未接続時に録画等の操作で OBS を自動起動＆接続
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={() => void handleTestObs()} disabled={testingObs}>
              接続テスト
            </button>
            <button type="submit" className="btn btn-primary">
              <Save size={15} />
              <span>保存して再接続</span>
            </button>
          </div>
        </div>
      </form>

      {/* Discord Normal Only or Dual Normal & PTB + Keybind Settings */}
      <form className="card" onSubmit={handleSaveDiscord}>
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="card-title">
            <MicOff size={16} color="var(--text-secondary)" />
            <span>
              {discordForm.enablePtb !== false
                ? 'Discord 通常版 & PTB 連携（デュアル操作）'
                : 'Discord (通常版) 連携（参加中VC取得・ミュート操作）'}
            </span>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={discordForm.enablePtb === false ? 'active' : ''}
              onClick={() => {
                setDiscordForm((prev) => ({ ...prev, enablePtb: false }));
                void onToggleDiscordPtbMode?.(false);
              }}
            >
              通常版のみ
            </button>
            <button
              type="button"
              className={discordForm.enablePtb !== false ? 'active' : ''}
              onClick={() => {
                setDiscordForm((prev) => ({ ...prev, enablePtb: true }));
                void onToggleDiscordPtbMode?.(true);
              }}
            >
              通常版 + PTB
            </button>
          </div>
        </div>

        {/* Live status cards for enabled instances */}
        <div style={{ display: 'grid', gridTemplateColumns: discordForm.enablePtb !== false ? 'repeat(auto-fit, minmax(260px, 1fr))' : '1fr', gap: 10, marginBottom: 14 }}>
          {[discord.normal, ...(discordForm.enablePtb !== false ? [discord.ptb] : [])].map((inst) => (
            <div
              key={inst.variant}
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--bg-card-inner)',
                border: inst.rpcAuthorized
                  ? '1px solid rgba(16, 185, 129, 0.4)'
                  : '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 14 }}>{inst.label}</strong>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: inst.rpcAuthorized ? 'var(--success)' : inst.running ? 'var(--accent-primary)' : 'var(--text-muted)'
                  }}
                >
                  {inst.rpcAuthorized
                    ? `RPC接続済 (${inst.username ?? 'OK'})`
                    : inst.running
                      ? '起動中（RPC未認証）'
                      : '未起動'}
                </span>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                VC: {inst.inVoiceChannel ? `${inst.channelName ?? '通話中'}${inst.guildName ? ` / ${inst.guildName}` : ''}` : '未参加'}
              </div>
              {inst.lastError && (
                <div style={{ fontSize: 11, color: '#fca5a5' }}>{inst.lastError}</div>
              )}

              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1, height: 34, fontSize: 12 }}
                  disabled={authorizingVariant !== null}
                  onClick={async () => {
                    setAuthorizingVariant(inst.variant);
                    try {
                      await onAuthorizeDiscord(inst.variant, {
                        clientId: discordForm.clientId,
                        clientSecret: discordForm.clientSecret,
                        redirectUri: discordForm.redirectUri
                      });
                    } finally {
                      setAuthorizingVariant(null);
                    }
                  }}
                >
                  {authorizingVariant === inst.variant
                    ? 'Discord 承認待ち...'
                    : inst.rpcAuthorized
                      ? 'RPC再認証'
                      : 'RPC認証する'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                  onClick={() => onDiscordAction(inst.variant, 'mute')}
                >
                  <MicOff size={13} />
                  <span>ミュート</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                  onClick={() => onDiscordAction(inst.variant, 'deafen')}
                  title="スピーカーミュート切替"
                >
                  <HeadphoneOff size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                  onClick={() => onDiscordAction(inst.variant, 'stream')}
                  title="画面共有 (Go Live) 切替"
                >
                  <MonitorUp size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Simple 1-Click Discord Guide + Collapsible Advanced OAuth */}
        <div style={{ padding: 12, borderRadius: 12, background: 'rgba(88, 101, 242, 0.08)', border: '1px solid rgba(129, 140, 248, 0.22)', marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>かんたん Discord 連携</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
            Discord を起動した状態で上の <strong>「RPC認証する」</strong> を押し、Discord 画面に出る <strong>「承認（Authorize）」</strong> をクリックするだけで完了します。
          </div>

          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: 'pointer', fontSize: 11.5, color: '#93c5fd', fontWeight: 600 }}>
              高度な設定（自前の Discord アプリを使う場合）
            </summary>
            <ol style={{ margin: '8px 0 10px', paddingLeft: 18, fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
              <li><a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" style={{ color: '#93c5fd' }}>Discord Developer Portal</a> で「New Application」を作成。</li>
              <li>左メニュー「OAuth2」で <strong>Redirects</strong> に <code>http://localhost:{serverInfo.port}</code> を追加して保存。</li>
              <li>Client ID と Client Secret を入力して「Discord設定を保存」を押します。</li>
            </ol>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-client-id">Client ID</label>
                <input
                  id="dc-client-id"
                  name="dc-client-id"
                  className="text-input"
                  style={{ height: 36, fontSize: 13 }}
                  value={discordForm.clientId}
                  onChange={(e) => setDiscordForm({ ...discordForm, clientId: e.target.value })}
                  placeholder="例: 1234567890123456789"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-client-secret">Client Secret</label>
                <input
                  id="dc-client-secret"
                  name="dc-client-secret"
                  type="password"
                  autoComplete="off"
                  className="text-input"
                  style={{ height: 36, fontSize: 13 }}
                  value={discordForm.clientSecret}
                  onChange={(e) => setDiscordForm({ ...discordForm, clientSecret: e.target.value })}
                  placeholder="OAuth2 Client Secret"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-redirect">Redirect URI</label>
                <input
                  id="dc-redirect"
                  name="dc-redirect"
                  className="text-input"
                  style={{ height: 36, fontSize: 13 }}
                  value={discordForm.redirectUri}
                  onChange={(e) => setDiscordForm({ ...discordForm, redirectUri: e.target.value })}
                />
              </div>
            </div>
          </details>
        </div>

        {/* Fallback Separate Keybinds for Normal & PTB */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
          ミュート・画面共有のショートカットキー（未連携時の予備設定）
        </div>
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            background: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            lineHeight: 1.65,
            marginBottom: 10
          }}
        >
          <div>
            <strong>※ 上の「Discord 連携（承認）」が完了していれば、ミュート同期にショートカット設定は不要です。</strong>
          </div>
          <div>
            ショートカットで操作したい場合は、下の <strong>「キー録音」</strong> を押して好きなキーを入力し、Discord 側でも
            <strong>「ユーザー設定（⚙）→ キー割り当て → キー割り当てを追加」</strong> から
            <strong>「ミュート切替」「スピーカーミュート切替」</strong>に同じキーを登録してください。
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="dc-normal-mute">Discord 通常 — ミュート</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="dc-normal-mute"
                name="dc-normal-mute"
                className="text-input"
                style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'normal-mute' ? '#3b82f6' : undefined }}
                value={recordingShortcut === 'normal-mute' ? 'キーを押してください...' : discordForm.normal.muteShortcut}
                readOnly={recordingShortcut === 'normal-mute'}
                onKeyDown={(e) => {
                  if (recordingShortcut !== 'normal-mute') return;
                  e.preventDefault();
                  if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                  const combo = formatShortcutFromKeyEvent(e);
                  if (combo) {
                    setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, muteShortcut: combo } });
                    setRecordingShortcut(null);
                  }
                }}
                onChange={(e) =>
                  setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, muteShortcut: e.target.value } })
                }
              />
              <button
                type="button"
                className={`btn ${recordingShortcut === 'normal-mute' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                onClick={() => {
                  setRecordingShortcut(recordingShortcut === 'normal-mute' ? null : 'normal-mute');
                  document.getElementById('dc-normal-mute')?.focus();
                }}
              >
                {recordingShortcut === 'normal-mute' ? '待機中' : 'キー録音'}
              </button>
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="dc-normal-deaf">Discord 通常 — スピーカーミュート</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="dc-normal-deaf"
                name="dc-normal-deaf"
                className="text-input"
                style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'normal-deaf' ? '#3b82f6' : undefined }}
                value={recordingShortcut === 'normal-deaf' ? 'キーを押してください...' : discordForm.normal.deafenShortcut}
                readOnly={recordingShortcut === 'normal-deaf'}
                onKeyDown={(e) => {
                  if (recordingShortcut !== 'normal-deaf') return;
                  e.preventDefault();
                  if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                  const combo = formatShortcutFromKeyEvent(e);
                  if (combo) {
                    setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, deafenShortcut: combo } });
                    setRecordingShortcut(null);
                  }
                }}
                onChange={(e) =>
                  setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, deafenShortcut: e.target.value } })
                }
              />
              <button
                type="button"
                className={`btn ${recordingShortcut === 'normal-deaf' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                onClick={() => {
                  setRecordingShortcut(recordingShortcut === 'normal-deaf' ? null : 'normal-deaf');
                  document.getElementById('dc-normal-deaf')?.focus();
                }}
              >
                {recordingShortcut === 'normal-deaf' ? '待機中' : 'キー録音'}
              </button>
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="dc-normal-stream">Discord 通常 — 画面共有 (Go Live)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="dc-normal-stream"
                name="dc-normal-stream"
                className="text-input"
                style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'normal-stream' ? '#3b82f6' : undefined }}
                value={recordingShortcut === 'normal-stream' ? 'キーを押してください...' : discordForm.normal.streamShortcut}
                readOnly={recordingShortcut === 'normal-stream'}
                onKeyDown={(e) => {
                  if (recordingShortcut !== 'normal-stream') return;
                  e.preventDefault();
                  if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                  const combo = formatShortcutFromKeyEvent(e);
                  if (combo) {
                    setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, streamShortcut: combo } });
                    setRecordingShortcut(null);
                  }
                }}
                onChange={(e) =>
                  setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, streamShortcut: e.target.value } })
                }
              />
              <button
                type="button"
                className={`btn ${recordingShortcut === 'normal-stream' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                onClick={() => {
                  setRecordingShortcut(recordingShortcut === 'normal-stream' ? null : 'normal-stream');
                  document.getElementById('dc-normal-stream')?.focus();
                }}
              >
                {recordingShortcut === 'normal-stream' ? '待機中' : 'キー録音'}
              </button>
            </div>
          </div>
          {discordForm.enablePtb !== false && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-ptb-mute">Discord PTB — ミュート</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="dc-ptb-mute"
                    name="dc-ptb-mute"
                    className="text-input"
                    style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'ptb-mute' ? '#3b82f6' : undefined }}
                    value={recordingShortcut === 'ptb-mute' ? 'キーを押してください...' : discordForm.ptb.muteShortcut}
                    readOnly={recordingShortcut === 'ptb-mute'}
                    onKeyDown={(e) => {
                      if (recordingShortcut !== 'ptb-mute') return;
                      e.preventDefault();
                      if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                      const combo = formatShortcutFromKeyEvent(e);
                      if (combo) {
                        setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, muteShortcut: combo } });
                        setRecordingShortcut(null);
                      }
                    }}
                    onChange={(e) =>
                      setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, muteShortcut: e.target.value } })
                    }
                  />
                  <button
                    type="button"
                    className={`btn ${recordingShortcut === 'ptb-mute' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => {
                      setRecordingShortcut(recordingShortcut === 'ptb-mute' ? null : 'ptb-mute');
                      document.getElementById('dc-ptb-mute')?.focus();
                    }}
                  >
                    {recordingShortcut === 'ptb-mute' ? '待機中' : 'キー録音'}
                  </button>
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-ptb-deaf">Discord PTB — スピーカーミュート</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="dc-ptb-deaf"
                    name="dc-ptb-deaf"
                    className="text-input"
                    style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'ptb-deaf' ? '#3b82f6' : undefined }}
                    value={recordingShortcut === 'ptb-deaf' ? 'キーを押してください...' : discordForm.ptb.deafenShortcut}
                    readOnly={recordingShortcut === 'ptb-deaf'}
                    onKeyDown={(e) => {
                      if (recordingShortcut !== 'ptb-deaf') return;
                      e.preventDefault();
                      if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                      const combo = formatShortcutFromKeyEvent(e);
                      if (combo) {
                        setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, deafenShortcut: combo } });
                        setRecordingShortcut(null);
                      }
                    }}
                    onChange={(e) =>
                      setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, deafenShortcut: e.target.value } })
                    }
                  />
                  <button
                    type="button"
                    className={`btn ${recordingShortcut === 'ptb-deaf' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => {
                      setRecordingShortcut(recordingShortcut === 'ptb-deaf' ? null : 'ptb-deaf');
                      document.getElementById('dc-ptb-deaf')?.focus();
                    }}
                  >
                    {recordingShortcut === 'ptb-deaf' ? '待機中' : 'キー録音'}
                  </button>
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="dc-ptb-stream">Discord PTB — 画面共有 (Go Live)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="dc-ptb-stream"
                    name="dc-ptb-stream"
                    className="text-input"
                    style={{ height: 36, fontSize: 13, flex: 1, borderColor: recordingShortcut === 'ptb-stream' ? '#3b82f6' : undefined }}
                    value={recordingShortcut === 'ptb-stream' ? 'キーを押してください...' : discordForm.ptb.streamShortcut}
                    readOnly={recordingShortcut === 'ptb-stream'}
                    onKeyDown={(e) => {
                      if (recordingShortcut !== 'ptb-stream') return;
                      e.preventDefault();
                      if (e.key === 'Escape') { setRecordingShortcut(null); return; }
                      const combo = formatShortcutFromKeyEvent(e);
                      if (combo) {
                        setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, streamShortcut: combo } });
                        setRecordingShortcut(null);
                      }
                    }}
                    onChange={(e) =>
                      setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, streamShortcut: e.target.value } })
                    }
                  />
                  <button
                    type="button"
                    className={`btn ${recordingShortcut === 'ptb-stream' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ height: 36, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => {
                      setRecordingShortcut(recordingShortcut === 'ptb-stream' ? null : 'ptb-stream');
                      document.getElementById('dc-ptb-stream')?.focus();
                    }}
                  >
                    {recordingShortcut === 'ptb-stream' ? '待機中' : 'キー録音'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
          <button type="submit" className="btn btn-primary">
            <Save size={15} />
            <span>Discord設定を保存</span>
          </button>
        </div>
      </form>

      {/* Game Mode Auto-Detection & Auto-Profile Settings */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Gamepad2 size={16} color="var(--text-secondary)" />
            <span>ゲーム自動検知 & 自動プロファイル連動</span>
          </div>
          <span style={{ fontSize: 12, fontWeight: 700, color: game.isPlaying ? 'var(--accent-primary)' : 'var(--text-muted)' }}>
            {game.isPlaying ? `プレイ中: ${game.gameName}` : 'ゲーム待機中'}
          </span>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
          インストール済みの Steam ゲームや登録したゲームの起動を自動検知し、オーディオプリセット適用や OBS リプレイバッファ開始を自動実行します。
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 14 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={gameModeForm.enabled}
              onChange={(e) => void handleSaveGameMode({ ...gameModeForm, enabled: e.target.checked })}
            />
            ゲーム自動連動を有効にする
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={gameModeForm.autoStartReplayOnAnySteamGame}
              onChange={(e) =>
                void handleSaveGameMode({ ...gameModeForm, autoStartReplayOnAnySteamGame: e.target.checked })
              }
            />
            Steamゲーム起動時にOBSリプレイを自動開始
          </label>

          <div className="field-group">
            <label className="field-label" htmlFor="default-game-preset">Steamゲーム起動時の既定プリセット</label>
            <select
              id="default-game-preset"
              name="default-game-preset"
              className="text-input"
              style={{ height: 36 }}
              value={gameModeForm.defaultGamePresetId ?? ''}
              onChange={(e) =>
                void handleSaveGameMode({ ...gameModeForm, defaultGamePresetId: e.target.value || null })
              }
            >
              <option value="">適用しない</option>
              {config.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {gameModeForm.rules.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            {gameModeForm.rules.map((r) => (
              <div
                key={r.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 12,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)'
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <strong>{r.name}</strong>{' '}
                  <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>({r.processName})</span>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    プリセット: {config.presets.find((p) => p.id === r.presetId)?.name ?? 'なし'} ／ リプレイ自動開始:{' '}
                    {r.autoStartReplayBuffer ? 'ON' : 'OFF'}
                  </div>
                </div>
                <button
                  className="btn btn-danger"
                  style={{ height: 30, width: 30, padding: 0 }}
                  onClick={() => handleDeleteGameRule(r.id)}
                  aria-label={`${r.name} のルールを削除`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleAddGameRule} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto auto', gap: 8, alignItems: 'center' }}>
          <input
            id="rule-name"
            name="rule-name"
            aria-label="ゲーム名"
            className="text-input"
            style={{ height: 36, fontSize: 12 }}
            placeholder="ゲーム名 (例: VALORANT)"
            value={newRuleName}
            onChange={(e) => setNewRuleName(e.target.value)}
          />
          <input
            id="rule-proc"
            name="rule-proc"
            aria-label="プロセス名"
            className="text-input"
            style={{ height: 36, fontSize: 12 }}
            placeholder="プロセス名 (例: VALORANT-Win64-Shipping)"
            value={newRuleProcess}
            onChange={(e) => setNewRuleProcess(e.target.value)}
          />
          <select
            id="rule-preset"
            name="rule-preset"
            aria-label="適用するプリセット"
            className="text-input"
            style={{ height: 36, fontSize: 12 }}
            value={newRulePresetId}
            onChange={(e) => setNewRulePresetId(e.target.value)}
          >
            <option value="">プリセットなし</option>
            {config.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={newRuleReplay} onChange={(e) => setNewRuleReplay(e.target.checked)} />
            リプレイON
          </label>
          <button type="submit" className="btn btn-primary" style={{ height: 36 }}>
            <Plus size={14} />
            <span>追加</span>
          </button>
        </form>
      </section>
        </>
      )}

      {activeCategory === 'calendar' && (
        <>
      {/* Google Calendar Integration (Published 1-Click OAuth / Zero-Setup iCal / Optional GAS) */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Calendar size={16} color="var(--accent-primary)" />
            <span>Google カレンダー連携</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: calendar.feedCount > 0 ? '#34d399' : 'var(--text-muted)' }}>
              {calendar.feedCount > 0
                ? `${calendar.feedCount}カレンダー同期中（${calendar.events.length}件）`
                : '未連携'}
            </span>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 32, padding: '0 10px', fontSize: 12 }}
              onClick={onRefreshCalendar}
            >
              <RefreshCw size={13} />
              <span>今すぐ同期</span>
            </button>
          </div>
        </div>

        {calendar.lastError && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              background: 'rgba(239,68,68,0.12)',
              border: '1px solid rgba(239,68,68,0.35)',
              color: '#fca5a5',
              fontSize: 12,
              marginBottom: 12
            }}
          >
            同期エラー: {calendar.lastError}
          </div>
        )}

        {/* Primary Consumer Panel: 1-Click Google Login when bundled app OAuth is present (or when already connected) */}
        {(calendar.hasBundledGoogleApp || calendar.googleConnected) && (
          <div
            style={{
              padding: 14,
              borderRadius: 14,
              background: calendar.googleConnected ? 'rgba(16,185,129,0.08)' : 'rgba(56,189,248,0.08)',
              border: calendar.googleConnected ? '1px solid rgba(52,211,153,0.38)' : '1px solid rgba(56,189,248,0.34)',
              marginBottom: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>Google アカウント連携（全カレンダー自動同期）</span>
                  {calendar.googleConnected && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 800,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(52,211,153,0.22)',
                        color: '#6ee7b7'
                      }}
                    >
                      連携済み
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {calendar.googleConnected
                    ? `アカウント: ${calendar.googleAccountEmail || 'Google 連携中'} — メイン・サブ・共有カレンダーすべて自動同期中`
                    : 'Google アカウントでログインするだけで、メイン・サブ・共有カレンダーすべてを自動で同期します（難しい設定は一切不要）'}
                </div>
              </div>

              {calendar.googleConnected ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ height: 34, padding: '0 14px', fontSize: 12 }}
                  onClick={onDisconnectGoogleOAuth}
                >
                  <LogOut size={14} />
                  <span>ログアウト</span>
                </button>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 40, padding: '0 20px', fontSize: 13, fontWeight: 800 }}
                    disabled={startingGoogleAuth}
                    onClick={() => void handleStartGoogleLogin()}
                  >
                    <LogIn size={16} />
                    <span>{startingGoogleAuth ? 'ブラウザを起動中...' : 'Google アカウントでログイン'}</span>
                  </button>
                  {lastGoogleAuthUrl && (
                    <a
                      href={lastGoogleAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary"
                      style={{ height: 36, padding: '0 12px', fontSize: 12, textDecoration: 'none' }}
                    >
                      <ExternalLink size={13} />
                      <span>ログイン画面を開く</span>
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Connected Google Calendars Checklist */}
            {calendar.googleConnected && (calendar.googleCalendars?.length ?? 0) > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  表示するカレンダー（{calendar.googleCalendars!.filter((c) => c.enabled).length} / {calendar.googleCalendars!.length} 件 ON）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6 }}>
                  {calendar.googleCalendars!.map((gcal) => (
                    <label
                      key={gcal.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: gcal.enabled ? 'rgba(15,23,42,0.72)' : 'rgba(15,23,42,0.32)',
                        border: `1px solid ${gcal.enabled ? `${gcal.color}66` : 'var(--border-subtle)'}`,
                        cursor: 'pointer',
                        opacity: gcal.enabled ? 1 : 0.6
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={gcal.enabled}
                        onChange={(e) => onToggleGoogleCalendar(gcal.id, e.target.checked)}
                      />
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 999,
                          background: gcal.color || '#38bdf8',
                          flexShrink: 0
                        }}
                      />
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: '#f8fafc',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          flex: 1
                        }}
                      >
                        {gcal.name}
                      </span>
                      {gcal.primary && (
                        <span style={{ fontSize: 9, fontWeight: 800, padding: '1px 5px', borderRadius: 6, background: 'rgba(56,189,248,0.2)', color: '#7dd3fc' }}>
                          メイン
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* When bundled app OAuth is not yet packaged, show simple iCal + Publisher/Advanced setup */}
        {!calendar.hasBundledGoogleApp && !calendar.googleConnected && (
          <div
            style={{
              padding: 12,
              borderRadius: 14,
              background: 'rgba(56,189,248,0.07)',
              border: '1px solid rgba(56,189,248,0.28)',
              marginBottom: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#f8fafc' }}>
                  Google カレンダー URL（iCal）を貼り付けて追加（設定不要・複数一括対応）
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Google カレンダーの「設定 → 各カレンダー → iCal 形式の非公開アドレス」を1行ずつ貼るだけで、名前と色を自動取得します
                </div>
              </div>
              <a
                href="https://calendar.google.com/calendar/u/0/r/settings"
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary"
                style={{ height: 32, padding: '0 12px', fontSize: 12, textDecoration: 'none' }}
              >
                <ExternalLink size={13} />
                <span>Google カレンダー設定を開く</span>
              </a>
            </div>

            <textarea
              aria-label="複数の iCal URL を改行区切りで貼り付け"
              className="text-input"
              rows={3}
              style={{ height: 'auto', minHeight: 74, padding: '8px 10px', fontSize: 12, resize: 'vertical', fontFamily: 'monospace' }}
              placeholder={'https://calendar.google.com/calendar/ical/.../basic.ics\n（複数ある場合は改行して一気に貼り付けできます）'}
              value={batchIcalText}
              onChange={(e) => setBatchIcalText(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 34, padding: '0 16px', fontSize: 12 }}
                disabled={importingBatchIcal || !batchIcalText.trim()}
                onClick={() => void handleImportBatchIcal()}
              >
                <Plus size={14} />
                <span>{importingBatchIcal ? '読み込み中...' : 'カレンダーを追加（名前・色自動取得）'}</span>
              </button>
            </div>
          </div>
        )}

        {/* General Calendar Sync & Reminder Options */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--bg-card-inner)',
            border: '1px solid var(--border-subtle)',
            marginBottom: 14
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              id="cal-enabled-check"
              name="cal-enabled"
              type="checkbox"
              checked={calForm.enabled}
              onChange={(e) => setCalForm((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>カレンダー同期を有効化</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>同期間隔</span>
            <select
              id="cal-refresh-minutes"
              name="cal-refresh-minutes"
              aria-label="カレンダー同期間隔"
              className="text-input"
              style={{ height: 32, width: 92, fontSize: 12, padding: '0 8px' }}
              value={calForm.refreshMinutes}
              onChange={(e) => setCalForm((prev) => ({ ...prev, refreshMinutes: Number(e.target.value) }))}
            >
              <option value={5}>5分</option>
              <option value={10}>10分</option>
              <option value={15}>15分</option>
              <option value={30}>30分</option>
              <option value={60}>60分</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>開始前リマインド</span>
            <select
              id="cal-reminder-minutes"
              name="cal-reminder-minutes"
              aria-label="予定開始前リマインド時間"
              className="text-input"
              style={{ height: 32, width: 100, fontSize: 12, padding: '0 8px' }}
              value={calForm.reminderMinutesBefore}
              onChange={(e) => setCalForm((prev) => ({ ...prev, reminderMinutesBefore: Number(e.target.value) }))}
            >
              <option value={0}>OFF</option>
              <option value={5}>5分前</option>
              <option value={10}>10分前</option>
              <option value={15}>15分前</option>
              <option value={30}>30分前</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              id="cal-reminder-visual"
              name="cal-reminder-visual"
              type="checkbox"
              checked={calForm.reminderVisual}
              onChange={(e) => setCalForm((prev) => ({ ...prev, reminderVisual: e.target.checked }))}
            />
            <span>画面通知</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              id="cal-reminder-sound"
              name="cal-reminder-sound"
              type="checkbox"
              checked={calForm.reminderSound}
              onChange={(e) => setCalForm((prev) => ({ ...prev, reminderSound: e.target.checked }))}
            />
            <span>通知音</span>
          </label>

          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 32, padding: '0 12px', fontSize: 12, marginLeft: 'auto' }}
            onClick={() => onSaveCalendarSettings(calForm)}
          >
            <Save size={13} />
            <span>設定を保存</span>
          </button>
        </div>

        {/* Registered iCal Feeds (shown when any exist, or expandable to add external iCloud/Notion/etc. iCal) */}
        <details open={calForm.feeds.length > 0} style={{ marginBottom: calendar.hasBundledGoogleApp ? 0 : 10 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', userSelect: 'none', marginBottom: 10 }}>
            外部カレンダー（iCal URL）の管理・追加（{calForm.feeds.length} 件）
          </summary>

          {calForm.feeds.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              {calForm.feeds.map((feed) => (
                <div
                  key={feed.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={feed.enabled}
                    onChange={() => handleToggleCalendarFeed(feed.id)}
                    aria-label={`${feed.name} を有効化`}
                  />
                  <span
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 999,
                      background: feed.color || '#38bdf8',
                      flexShrink: 0
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>{feed.name}</div>
                    <div
                      style={{
                        fontSize: 11,
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {feed.icsUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 30, padding: '0 10px', fontSize: 11 }}
                    disabled={testingCalUrl === feed.icsUrl}
                    onClick={() => void handleTestCalendar(feed.icsUrl)}
                  >
                    {testingCalUrl === feed.icsUrl ? '確認中...' : '接続テスト'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ height: 30, width: 30, padding: 0 }}
                    onClick={() => handleDeleteCalendarFeed(feed.id)}
                    aria-label={`${feed.name} を削除`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleAddCalendarFeed}
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(130px, 180px) 1fr auto auto auto',
              gap: 8,
              alignItems: 'center'
            }}
          >
            <input
              aria-label="カレンダー名"
              className="text-input"
              style={{ height: 36, fontSize: 12 }}
              placeholder="カレンダー名（例: メイン）"
              value={newCalName}
              onChange={(e) => setNewCalName(e.target.value)}
            />
            <input
              aria-label="iCal 非公開URL"
              className="text-input"
              style={{ height: 36, fontSize: 12 }}
              placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
              value={newCalUrl}
              onChange={(e) => setNewCalUrl(e.target.value)}
            />
            <input
              type="color"
              aria-label="カレンダーカラー"
              value={newCalColor}
              onChange={(e) => setNewCalColor(e.target.value)}
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                border: '1px solid var(--border-subtle)',
                background: 'transparent',
                cursor: 'pointer',
                padding: 2
              }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 36, padding: '0 10px', fontSize: 12 }}
              disabled={!newCalUrl.trim() || testingCalUrl === newCalUrl.trim()}
              onClick={() => void handleTestCalendar(newCalUrl)}
            >
              {testingCalUrl === newCalUrl.trim() ? '確認中...' : 'テスト'}
            </button>
            <button type="submit" className="btn btn-primary" style={{ height: 36 }}>
              <Plus size={14} />
              <span>追加</span>
            </button>
          </form>
        </details>

        {/* Publisher / Self-Host Options (completely hidden in published builds that bundle oauth-app.json!) */}
        {!calendar.hasBundledGoogleApp && (
          <details>
            <summary style={{ cursor: 'pointer', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', userSelect: 'none' }}>
              配布者・開発者向け設定（全ユーザー向け 1クリック Google ログイン有効化 / GAS 連携）
            </summary>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}>
              {/* Publisher OAuth Bundling / Local Test */}
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>
                  公開配布用：1クリック「Google アカウントでログイン」の有効化（PKCE 対応）
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  ソフトを公開する際は、開発者が1回だけ Google Cloud で「デスクトップ アプリ」OAuth クライアントを作成し、ダウンロードした JSON を <code>server/oauth-app.json</code> として同梱ビルドしてください。配布版では上の画面が自動的に <strong>「Google アカウントでログイン」ボタン1つだけ</strong> になり、ダウンロードした全ユーザーが API 設定なしで全カレンダーを同期できます（詳細は <code>docs/PUBLISH_GOOGLE_CALENDAR.md</code>）。
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <label className="btn btn-secondary" style={{ height: 32, padding: '0 10px', fontSize: 11, cursor: 'pointer' }}>
                    <Upload size={12} />
                    <span>client_secret.json を読み込む</span>
                    <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => void handleImportGoogleJsonFile(e)} />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 32, padding: '0 12px', fontSize: 11 }}
                    disabled={startingGoogleAuth || !calForm.googleClientId?.trim()}
                    onClick={() => void handleStartGoogleLogin()}
                  >
                    <LogIn size={12} />
                    <span>{startingGoogleAuth ? 'ブラウザ起動中...' : 'Google でログイン（テスト）'}</span>
                  </button>
                  {lastGoogleAuthUrl && (
                    <a
                      href={lastGoogleAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary"
                      style={{ height: 32, padding: '0 10px', fontSize: 11, textDecoration: 'none' }}
                    >
                      <ExternalLink size={12} />
                      <span>開く</span>
                    </a>
                  )}
                </div>
                <form
                  onSubmit={(e) => e.preventDefault()}
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}
                >
                  <input
                    id="gcal-oauth-client-id"
                    name="gcal-oauth-client-id"
                    aria-label="Google Client ID"
                    className="text-input"
                    style={{ height: 32, fontSize: 11 }}
                    placeholder="Google Client ID"
                    value={calForm.googleClientId ?? ''}
                    onChange={(e) => setCalForm((prev) => ({ ...prev, googleClientId: e.target.value }))}
                  />
                  <input
                    id="gcal-oauth-client-secret"
                    name="gcal-oauth-client-secret"
                    aria-label="Google Client Secret"
                    type="password"
                    autoComplete="off"
                    className="text-input"
                    style={{ height: 32, fontSize: 11 }}
                    placeholder="Google Client Secret（任意）"
                    value={calForm.googleClientSecret ?? ''}
                    onChange={(e) => setCalForm((prev) => ({ ...prev, googleClientSecret: e.target.value }))}
                  />
                </form>
              </div>

              {/* Personal GAS Bridge */}
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>
                  個人利用向け：Google Apps Script（API設定なしで全カレンダー同期）
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 30, padding: '0 10px', fontSize: 11 }}
                    onClick={() => void copyText(buildGasScriptCode(calForm.gasToken ?? ''), 'GASコード')}
                  >
                    <Copy size={12} />
                    <span>GASコードをコピー</span>
                  </button>
                  <a
                    href="https://script.google.com/home/start"
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary"
                    style={{ height: 30, padding: '0 10px', fontSize: 11, textDecoration: 'none' }}
                  >
                    <ExternalLink size={12} />
                    <span>script.google.com を開く</span>
                  </a>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center' }}>
                  <input
                    aria-label="Google Apps Script ウェブアプリ URL"
                    className="text-input"
                    style={{ height: 34, fontSize: 11 }}
                    placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                    value={calForm.gasWebAppUrl ?? ''}
                    onChange={(e) => setCalForm((prev) => ({ ...prev, gasWebAppUrl: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 34, padding: '0 10px', fontSize: 11 }}
                    disabled={testingGas || !(calForm.gasWebAppUrl ?? '').trim()}
                    onClick={() => void handleTestGas()}
                  >
                    {testingGas ? '確認中...' : 'テスト'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 34, padding: '0 12px', fontSize: 11 }}
                    disabled={testingGas || !(calForm.gasWebAppUrl ?? '').trim()}
                    onClick={() => void handleSaveGasAndSync()}
                  >
                    <Check size={12} />
                    <span>連携</span>
                  </button>
                </div>
              </div>
            </div>
          </details>
        )}
      </section>
        </>
      )}

      {activeCategory === 'connection' && (
      <>
      {/* Wake-on-LAN (PC Remote Power On) & Windows Startup Diagnostics */}
      <form className="card" onSubmit={handleSaveWol}>
        <div className="card-header">
          <div className="card-title">
            <Power size={16} color="#34d399" />
            <span>PCのリモート起動（Wake-on-LAN）＆ スタートアップ常駐</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 28, padding: '0 10px', fontSize: 11 }}
            onClick={() => void loadStartupStatus()}
            disabled={busyStartupAction}
          >
            <RefreshCw size={12} />
            <span>状態を再診断</span>
          </button>
        </div>

        {/* Live PC Startup & WoL Readiness Diagnostics */}
        {startupStatus && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--bg-card-inner)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              marginBottom: 14
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 9px',
                  borderRadius: 999,
                  background: startupStatus.adminAutoStartEnabled
                    ? 'rgba(52, 211, 153, 0.14)'
                    : startupStatus.registryAutoStartEnabled
                      ? 'rgba(56, 189, 248, 0.14)'
                      : 'rgba(148, 163, 184, 0.12)',
                  color: startupStatus.adminAutoStartEnabled
                    ? '#34d399'
                    : startupStatus.registryAutoStartEnabled
                      ? '#38bdf8'
                      : 'var(--text-muted)'
                }}
              >
                自動起動:{' '}
                {startupStatus.adminAutoStartEnabled
                  ? '管理者（UACなし）ON'
                  : startupStatus.registryAutoStartEnabled
                    ? '通常権限 ON'
                    : 'OFF'}
              </span>

              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 9px',
                  borderRadius: 999,
                  background:
                    startupStatus.fastStartupEnabled === false
                      ? 'rgba(52, 211, 153, 0.14)'
                      : 'rgba(251, 191, 36, 0.16)',
                  color: startupStatus.fastStartupEnabled === false ? '#34d399' : '#fbbf24'
                }}
              >
                高速スタートアップ:{' '}
                {startupStatus.fastStartupEnabled === false
                  ? 'OFF（WoL対応 OK）'
                  : startupStatus.fastStartupEnabled === true
                    ? 'ON（要OFF）'
                    : '不明'}
              </span>

              {startupStatus.adapters.slice(0, 2).map((ad) => (
                <span
                  key={ad.macAddress}
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '4px 9px',
                    borderRadius: 999,
                    background:
                      ad.wolMagicPacketEnabled === true
                        ? 'rgba(52, 211, 153, 0.14)'
                        : 'rgba(251, 191, 36, 0.14)',
                    color: ad.wolMagicPacketEnabled === true ? '#34d399' : '#fbbf24'
                  }}
                >
                  {ad.name}: Magic Packet {ad.wolMagicPacketEnabled === true ? '有効' : ad.wolMagicPacketEnabled === false ? '無効' : '未確認'}
                </span>
              ))}
            </div>

            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{startupStatus.summary}</div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className={`btn ${startupStatus.adminAutoStartEnabled ? 'btn-secondary' : 'btn-primary'}`}
                style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                disabled={busyStartupAction}
                onClick={async () => {
                  setBusyStartupAction(true);
                  try {
                    const nextMode = startupStatus.adminAutoStartEnabled ? 'off' : 'admin';
                    const res = await fetch('/api/system/autostart', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ mode: nextMode })
                    });
                    const data = await res.json();
                    if (data.status) setStartupStatus(data.status);
                    onToast(data.ok ? 'success' : 'warning', data.message || '自動起動設定を更新しました');
                  } catch {
                    onToast('error', '自動起動設定の更新に失敗しました');
                  } finally {
                    setBusyStartupAction(false);
                  }
                }}
              >
                <span>
                  {startupStatus.adminAutoStartEnabled
                    ? '管理者自動起動を OFF にする'
                    : '管理者自動起動（UACなし）を ON にする'}
                </span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                disabled={busyStartupAction}
                onClick={async () => {
                  setBusyStartupAction(true);
                  try {
                    const res = await fetch('/api/system/enable-wol', { method: 'POST' });
                    const data = await res.json();
                    if (data.status) setStartupStatus(data.status);
                    onToast(data.ok ? 'success' : 'warning', data.message || 'WoL設定を適用しました');
                  } catch {
                    onToast('error', 'WoL設定の適用に失敗しました');
                  } finally {
                    setBusyStartupAction(false);
                  }
                }}
              >
                <span>WoL有効化 ＆ 高速スタートアップ OFF を一括適用</span>
              </button>
            </div>
          </div>
        )}

        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          PCが電源OFFのときはSideCockpitサーバーも停止するため、iPadから起動するには <strong>Apple標準「ショートカット」アプリ</strong>（または無料WoLアプリ「Wake Me Up」等）に下のMACアドレス（UDP ポート 9）を登録し、起動URLを保存しておきます。PCオフライン時に上部の <strong>「PCを起動する」</strong> を押すと起動待機モードに入り、PC が立ち上がり次第自動で復帰します。
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={{ padding: '8px 12px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>MACアドレス</span>
            <code style={{ fontSize: 14, fontWeight: 700, color: '#34d399' }}>{serverInfo.macAddress ?? '未検出'}</code>
            {serverInfo.macAddress && (
              <button type="button" className="btn btn-secondary" style={{ height: 26, padding: '0 8px', fontSize: 11 }} onClick={() => void copyText(serverInfo.macAddress!, 'MACアドレス')} aria-label="MACアドレスをコピー">
                <Copy size={12} />
              </button>
            )}
          </div>

          <div style={{ padding: '8px 12px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>ブロードキャスト</span>
            <code style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>{serverInfo.broadcastAddress ?? '未検出'}</code>
            {serverInfo.broadcastAddress && (
              <button type="button" className="btn btn-secondary" style={{ height: 26, padding: '0 8px', fontSize: 11 }} onClick={() => void copyText(serverInfo.broadcastAddress!, 'ブロードキャストIP')} aria-label="ブロードキャストIPをコピー">
                <Copy size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Quick iPad WoL URL Templates */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>よく使うひな形:</span>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 26, padding: '0 9px', fontSize: 11 }}
            onClick={() => {
              setWolMode('url');
              setWolUrl('shortcuts://run-shortcut?name=PC起動');
            }}
          >
            Apple ショートカット
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 26, padding: '0 9px', fontSize: 11 }}
            onClick={() => {
              setWolMode('url');
              setWolUrl(`wakemeup://wake?mac=${serverInfo.macAddress ?? 'AA:BB:CC:DD:EE:FF'}`);
            }}
          >
            Wake Me Up
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 26, padding: '0 9px', fontSize: 11 }}
            onClick={() => {
              setWolMode('webhook');
              setWolUrl('http://homeassistant.local:8123/api/webhook/wake_pc');
            }}
          >
            Home Assistant / Webhook
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, auto) 1fr', gap: 10, marginBottom: 12 }}>
          <select
            id="wol-mode"
            name="wol-mode"
            aria-label="PC起動方式"
            className="text-input"
            value={wolMode}
            onChange={(e) => setWolMode(e.target.value as 'url' | 'webhook')}
          >
            <option value="url">iOSショートカット / URL</option>
            <option value="webhook">WoL Webhook (POST)</option>
          </select>
          <input
            id="wol-url"
            name="wol-url"
            aria-label="PC起動URLまたはWebhookアドレス"
            className="text-input"
            value={wolUrl}
            onChange={(e) => setWolUrl(e.target.value)}
            placeholder="例: shortcuts://run-shortcut?name=PC起動"
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            PC側準備: <code>.\scripts\enable-wol.ps1</code>（WoL有効化）／ <code>.\scripts\install-startup-admin.ps1</code>（ログイン時トレイ自動起動）
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onTriggerPcWake}>
              起動テスト
            </button>
            <button type="submit" className="btn btn-primary">
              <Save size={15} />
              <span>このiPadに保存</span>
            </button>
          </div>
        </div>
      </form>
      </>
      )}

      {activeCategory === 'about' && (
      <>
      {/* App Version & Local Privacy Info */}
      <section className="card" style={{ gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Info size={16} color="var(--text-secondary)" />
            <span>SideCockpit アプリ情報</span>
          </div>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-primary)', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
            v{serverInfo.version ?? '1.0.0'}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span>ホスト PC: <strong>{serverInfo.machineName}</strong></span>
          <span>待受ポート: <code style={{ fontFamily: 'var(--font-mono)' }}>{serverInfo.port}</code></span>
          <span>実行権限: <strong style={{ color: startupStatus?.isAdmin ? '#34d399' : 'var(--text-secondary)' }}>{startupStatus?.isAdmin ? '管理者' : '標準ユーザー'}</strong></span>
          <span>ライセンス: MIT License</span>
          <span>データ保存: 100% ローカル PC 内（外部サーバー送信なし）</span>
        </div>
        {!startupStatus?.isAdmin && onRelaunchAdmin && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 36, fontSize: 12 }}
              onClick={() => void onRelaunchAdmin()}
            >
              <Shield size={14} />
              <span>管理者権限で再起動（CPU温度表示）</span>
            </button>
          </div>
        )}
      </section>

      {/* GitHub Releases Auto-Update */}
      <section className="card" style={{ gap: 14 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Download size={16} color="var(--accent-primary)" />
            <span>自動アップデート (GitHub Releases)</span>
          </div>
          <span
            className="chip"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              background:
                update?.state === 'available'
                  ? 'rgba(59, 130, 246, 0.16)'
                  : update?.state === 'up_to_date'
                    ? 'rgba(16, 185, 129, 0.14)'
                    : update?.state === 'error'
                      ? 'rgba(239, 68, 68, 0.14)'
                      : 'var(--bg-surface-2)',
              color:
                update?.state === 'available'
                  ? '#93c5fd'
                  : update?.state === 'up_to_date'
                    ? '#6ee7b7'
                    : update?.state === 'error'
                      ? '#fca5a5'
                      : 'var(--text-secondary)'
            }}
          >
            {update?.state === 'checking'
              ? '確認中...'
              : update?.state === 'downloading'
                ? `DL中 ${update.progressPercent}%`
                : update?.state === 'verifying'
                  ? '検証中...'
                  : update?.state === 'extracting'
                    ? '展開中...'
                    : update?.state === 'applying' || update?.state === 'restarting'
                      ? '再起動中...'
                      : update?.updateAvailable && update.latestVersion
                        ? `v${update.latestVersion} あり`
                        : update?.state === 'up_to_date'
                          ? `最新 v${update.currentVersion}`
                          : update?.repoConfigured
                            ? '待機中'
                            : '未設定'}
          </span>
        </div>

        <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.55 }}>
          GitHub Releases の公開パッケージ（<code>.zip</code> と <code>.sha256</code>）を自動チェックし、設定・データはすべて保持したまま 1クリックで更新＆再起動します。
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
              fontSize: 12
            }}
          >
            <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>公式アップデート配信元</span>
            <code style={{ color: '#93c5fd', fontFamily: 'var(--font-mono)' }}>haru-haru-haru-haru/SideCockpit</code>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-primary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={updateForm.enabled && updateForm.checkOnStartup}
                onChange={(e) =>
                  setUpdateForm((prev) => ({
                    ...prev,
                    enabled: e.target.checked,
                    checkOnStartup: e.target.checked
                  }))
                }
              />
              <span>起動時・定期（6時間毎）に自動チェック</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-primary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={updateForm.autoInstall ?? true}
                onChange={(e) =>
                  setUpdateForm((prev) => ({ ...prev, autoInstall: e.target.checked }))
                }
              />
              <span>新バージョン検出時に自動でアップデート適用</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-primary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={updateForm.includePrerelease}
                onChange={(e) =>
                  setUpdateForm((prev) => ({ ...prev, includePrerelease: e.target.checked }))
                }
              />
              <span>プレリリース版も含める</span>
            </label>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            {update?.lastCheckedUtc
              ? `最終確認: ${new Date(update.lastCheckedUtc).toLocaleString('ja-JP')}`
              : 'まだ更新チェックを実行していません'}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={checkingUpdate || update?.state === 'checking'}
              onClick={async () => {
                if (!onCheckUpdates) return;
                setCheckingUpdate(true);
                await onCheckUpdates();
                setCheckingUpdate(false);
              }}
            >
              <RefreshCw size={14} />
              <span>{checkingUpdate || update?.state === 'checking' ? '確認中...' : '今すぐ確認'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onSaveUpdateSettings?.(updateForm)}
            >
              <Save size={14} />
              <span>設定を保存</span>
            </button>
          </div>
        </div>

        {update?.lastError && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.28)',
              fontSize: 12,
              color: '#fca5a5'
            }}
          >
            {update.lastError}
          </div>
        )}

        {(update?.state === 'downloading' ||
          update?.state === 'verifying' ||
          update?.state === 'extracting' ||
          update?.state === 'applying' ||
          update?.state === 'restarting') && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
              <span>
                {update.state === 'downloading'
                  ? 'パッケージをダウンロード中...'
                  : update.state === 'verifying'
                    ? 'SHA-256 チェックサム検証中...'
                    : update.state === 'extracting'
                      ? 'ファイルを展開中...'
                      : '置き換えて再起動しています...'}
              </span>
              <span>{update.progressPercent}%</span>
            </div>
            <div style={{ width: '100%', height: 6, borderRadius: 999, background: 'var(--bg-surface-2)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.max(4, update.progressPercent)}%`,
                  height: '100%',
                  background: 'var(--accent-primary)',
                  transition: 'width 0.15s ease-out'
                }}
              />
            </div>
          </div>
        )}

        {update?.updateAvailable && update.latestVersion && (
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              background: 'rgba(59, 130, 246, 0.08)',
              border: '1px solid rgba(59, 130, 246, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                新バージョン <span style={{ fontFamily: 'var(--font-mono)', color: '#93c5fd' }}>v{update.latestVersion}</span>
                {update.assetSizeBytes > 0 && (
                  <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-secondary)', marginLeft: 8, fontFamily: 'var(--font-mono)' }}>
                    ({(update.assetSizeBytes / (1024 * 1024)).toFixed(1)} MB)
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {update.releaseUrl && (
                  <a
                    href={update.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary"
                    style={{ height: 34, fontSize: 12, textDecoration: 'none' }}
                  >
                    <ExternalLink size={13} />
                    <span>リリースページ</span>
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 34, fontSize: 12 }}
                  disabled={applyingUpdate || !update.canSelfUpdate}
                  onClick={async () => {
                    if (!onApplyUpdate) return;
                    setApplyingUpdate(true);
                    await onApplyUpdate();
                    setApplyingUpdate(false);
                  }}
                >
                  <Download size={13} />
                  <span>{applyingUpdate ? '適用中...' : '今すぐ更新して再起動'}</span>
                </button>
              </div>
            </div>

            {!update.canSelfUpdate && (
              <div style={{ fontSize: 11.5, color: 'var(--accent-amber)' }}>
                ※ 開発環境 (<code>dotnet run</code>) で起動中のため、自動上書きは無効です（リリース版 EXE で実行すると 1クリック更新できます）。
              </div>
            )}

            {update.releaseNotes && (
              <pre
                style={{
                  margin: 0,
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  fontSize: 11.5,
                  lineHeight: 1.5,
                  maxHeight: 160,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  fontFamily: 'inherit'
                }}
              >
                {update.releaseNotes}
              </pre>
            )}
          </div>
        )}
      </section>

      {/* App Window / Lifecycle Controls (formerly in System Tray) */}
      <section className="card" style={{ padding: 18 }}>
        <div className="section-title" style={{ marginBottom: 6 }}>
          <Power size={15} color="#60a5fa" />
          <span>アプリ操作</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
          ブラウザでの表示、管理者権限での再起動、または SideCockpit の終了を行います。
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 36, fontSize: 12.5 }}
            onClick={async () => {
              try {
                await fetch('/api/system/open-browser', { method: 'POST' });
                onToast('success', 'ブラウザで SideCockpit を開きました');
              } catch {
                window.open(`http://localhost:${serverInfo.port}/`, '_blank');
              }
            }}
          >
            <ExternalLink size={14} />
            <span>ブラウザで開く (localhost:{serverInfo.port})</span>
          </button>

          {!startupStatus?.isAdmin && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 36, fontSize: 12.5 }}
              onClick={async () => {
                try {
                  const res = await fetch('/api/system/relaunch-admin', { method: 'POST' });
                  const data = await res.json();
                  onToast(data.ok ? 'success' : 'warning', data.message || '管理者権限で再起動します...');
                } catch {
                  onToast('error', '管理者権限での再起動に失敗しました');
                }
              }}
            >
              <Shield size={14} />
              <span>管理者権限で再起動（CPU温度表示）</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-danger"
            style={{ height: 36, fontSize: 12.5 }}
            onClick={async () => {
              if (!window.confirm('SideCockpit を終了しますか？')) return;
              try {
                await fetch('/api/system/exit', { method: 'POST' });
                onToast('info', 'SideCockpit を終了しています...');
              } catch {
                onToast('error', '終了リクエストの送信に失敗しました');
              }
            }}
          >
            <Power size={14} />
            <span>SideCockpit を終了</span>
          </button>
        </div>
      </section>
      </>
      )}
      </div>
    </div>
  );
};
