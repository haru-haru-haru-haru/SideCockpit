import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AfkSettings,
  AfkState,
  AppConfig,
  AudioSnapshot,
  BootstrapSnapshot,
  CalendarReminder,
  CalendarSettings,
  CalendarSnapshot,
  CreateTimerOptions,
  DiscordSnapshot,
  DiscordVcEvent,
  FavoriteVoiceChannel,
  GameState,
  HomeBoardPage,
  MediaSnapshot,
  ObsSnapshot,
  ScreenShareTarget,
  ServerInfo,
  SystemSnapshot,
  TimerAlarm,
  TimerMode,
  TimerSnapshot,
  ToastItem,
  UpdateSettings,
  UpdateStatus
} from '../types/protocol';
import { meterStore, type AudioMetersPayload } from '../utils/meterStore';
import {
  initVcAlertAudioUnlock,
  playCalendarReminderChime,
  playTimerAlarmChime,
  playVcAlertChime
} from '../utils/vcAlertSound';

const EMPTY_AUDIO: AudioSnapshot = {
  outputDevices: [],
  microphone: { id: null, name: 'マイク', volume: 0, muted: false, available: false },
  sessions: [],
  routingSupported: false
};

const EMPTY_SYSTEM: SystemSnapshot = {
  cpuPercent: 0,
  cpuTempC: null,
  cpuName: 'CPU',
  gpuPercent: 0,
  gpuTempC: null,
  gpuName: 'GPU',
  memoryPercent: 0,
  memoryUsedGb: 0,
  memoryTotalGb: 0,
  networkUpKbps: 0,
  networkDownKbps: 0,
  drives: [],
  hasAdminSensors: false,
  history: [],
  netDownKbps: 0,
  netUpKbps: 0,
  networkPingMs: null,
  networkMediaLabel: '',
  networkLinkSpeedMbps: 0
};

const EMPTY_MEDIA: MediaSnapshot = {
  hasSession: false,
  title: '',
  artist: '',
  album: '',
  appName: '',
  isPlaying: false,
  thumbnailUrl: null
};

const EMPTY_OBS: ObsSnapshot = {
  enabled: true,
  connected: false,
  recording: false,
  recordPaused: false,
  recordDurationMs: 0,
  replayBufferActive: false,
  lastError: null,
  host: '127.0.0.1',
  port: 4455
};

const EMPTY_GAME: GameState = {
  isPlaying: false,
  gameName: null,
  processName: null,
  steamAppId: null,
  appliedPresetName: null,
  discordRunning: false
};

const EMPTY_DISCORD: DiscordSnapshot = {
  normal: {
    variant: 'normal',
    label: 'Discord',
    running: false,
    rpcConnected: false,
    rpcAuthorized: false,
    userId: null,
    username: null,
    inVoiceChannel: false,
    channelId: null,
    channelName: null,
    guildName: null,
    pingMs: null,
    region: null,
    memberCount: 0,
    members: [],
    muted: null,
    deafened: null,
    localStreaming: false,
    localStreamTarget: null,
    lastError: null
  },
  ptbEnabled: true,
  ptb: {
    variant: 'ptb',
    label: 'Discord PTB',
    running: false,
    rpcConnected: false,
    rpcAuthorized: false,
    userId: null,
    username: null,
    inVoiceChannel: false,
    channelId: null,
    channelName: null,
    guildName: null,
    pingMs: null,
    region: null,
    memberCount: 0,
    members: [],
    muted: null,
    deafened: null,
    localStreaming: false,
    localStreamTarget: null,
    lastError: null
  }
};

const EMPTY_CONFIG: AppConfig = {
  port: 5123,
  setupCompleted: true,
  obs: { enabled: true, host: '127.0.0.1', port: 4455, password: '' },
  discord: {
    enablePtb: true,
    muteShortcut: 'Ctrl+Shift+M',
    deafenShortcut: 'Ctrl+Shift+D',
    clientId: '',
    clientSecret: '',
    redirectUri: 'http://localhost:5123',
    normal: { muteShortcut: 'F13', deafenShortcut: 'F14', streamShortcut: 'F17' },
    ptb: { muteShortcut: 'F15', deafenShortcut: 'F16', streamShortcut: 'F18' },
    favoriteChannels: [],
    sharePriority: [],
    vcAlertVisual: true,
    vcAlertSound: true
  },
  afk: {
    muteNormalDiscord: true,
    deafenNormalDiscord: false,
    mutePtbDiscord: true,
    deafenPtbDiscord: false,
    mutePcMic: true,
    pauseMedia: false,
    lockPc: false
  },
  gameMode: { enabled: true, defaultGamePresetId: null, autoStartReplayOnAnySteamGame: false, rules: [] },
  devices: {},
  hiddenSessions: [],
  sessionPriorityOrder: [],
  launcherItems: [],
  presets: [],
  homePages: [],
  update: { enabled: true, gitHubRepo: '', checkOnStartup: true, autoInstall: true, includePrerelease: false }
};

const EMPTY_UPDATE: UpdateStatus = {
  repoConfigured: false,
  gitHubRepo: '',
  currentVersion: '1.0.0',
  latestVersion: null,
  updateAvailable: false,
  releaseUrl: null,
  releaseNotes: null,
  publishedAtUtc: null,
  assetName: null,
  assetSizeBytes: 0,
  expectedSha256: null,
  state: 'idle',
  progressPercent: 0,
  canSelfUpdate: false,
  lastCheckedUtc: null,
  lastError: null
};

function loadCachedServerInfo(): ServerInfo {
  try {
    const raw = localStorage.getItem('pcdeck_server_info');
    if (raw) return JSON.parse(raw) as ServerInfo;
  } catch {
    // ignore
  }
  return {
    port: 5123,
    primaryLanUrl: window.location.origin,
    lanUrls: [window.location.origin],
    machineName: 'PC',
    macAddress: null,
    broadcastAddress: null
  };
}

export function useDashboardSocket() {
  const [connected, setConnected] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [authEpoch, setAuthEpoch] = useState(0);
  const [audio, setAudio] = useState<AudioSnapshot>(EMPTY_AUDIO);
  const [system, setSystem] = useState<SystemSnapshot>(EMPTY_SYSTEM);
  const [media, setMedia] = useState<MediaSnapshot>(EMPTY_MEDIA);
  const [obs, setObs] = useState<ObsSnapshot>(EMPTY_OBS);
  const [game, setGame] = useState<GameState>(EMPTY_GAME);
  const [discord, setDiscord] = useState<DiscordSnapshot>(EMPTY_DISCORD);
  const [afk, setAfk] = useState<AfkState>({ active: false, startedAtUtc: null, summary: '' });
  const [calendar, setCalendar] = useState<CalendarSnapshot>({
    enabled: true,
    feedCount: 0,
    lastSyncedUtc: null,
    lastError: null,
    events: []
  });
  const [timers, setTimers] = useState<TimerSnapshot>({ timers: [], activeCount: 0, finishedCount: 0 });
  const [timerAlarms, setTimerAlarms] = useState<TimerAlarm[]>([]);
  const [calendarReminders, setCalendarReminders] = useState<CalendarReminder[]>([]);
  const [vcAlerts, setVcAlerts] = useState<DiscordVcEvent[]>([]);
  const [update, setUpdate] = useState<UpdateStatus>(EMPTY_UPDATE);
  const [config, setConfig] = useState<AppConfig>(EMPTY_CONFIG);
  const [serverInfo, setServerInfo] = useState<ServerInfo>(() => loadCachedServerInfo());
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const configRef = useRef<AppConfig>(EMPTY_CONFIG);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => initVcAlertAudioUnlock(), []);

  const dismissVcAlert = useCallback((id: string) => {
    setVcAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const dismissTimerAlarm = useCallback((alarmId: string) => {
    setTimerAlarms((prev) => prev.filter((a) => a.id !== alarmId));
  }, []);

  const dismissCalendarReminder = useCallback((id: string) => {
    setCalendarReminders((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const pushToast = useCallback(
    (kind: ToastItem['kind'], message: string, actionLabel?: string, onAction?: () => void) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, kind, message, actionLabel, onAction }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applyBootstrap = useCallback((snap: BootstrapSnapshot) => {
    setAudio(snap.audio);
    setSystem(snap.system);
    setMedia(snap.media);
    setObs(snap.obs);
    if (snap.game) setGame(snap.game);
    if (snap.discord) setDiscord(snap.discord);
    if (snap.afk) setAfk(snap.afk);
    if (snap.calendar) setCalendar(snap.calendar);
    if (snap.timers) setTimers(snap.timers);
    if (snap.update) setUpdate(snap.update);
    setConfig(snap.config);
    setServerInfo(snap.serverInfo);
    try {
      // Never persist sensitive qrToken in plaintext localStorage
      const { qrToken: _omit, ...safeServerInfo } = snap.serverInfo;
      void _omit;
      localStorage.setItem('pcdeck_server_info', JSON.stringify(safeServerInfo));
    } catch {
      // ignore
    }
  }, []);

  const refreshBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap');
      if (res.status === 401) {
        setAuthRequired(true);
        setConnected(false);
        return;
      }
      if (res.ok) {
        setAuthRequired(false);
        const data = (await res.json()) as BootstrapSnapshot;
        applyBootstrap(data);
      }
    } catch {
      // ignore while offline
    }
  }, [applyBootstrap]);

  useEffect(() => {
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      let wasOpen = false;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        wasOpen = true;
        if (!disposed) {
          setAuthRequired(false);
          setConnected(true);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as { type: string; data: unknown };
          switch (msg.type) {
            case 'snapshot':
              applyBootstrap(msg.data as BootstrapSnapshot);
              break;
            case 'audio:update':
              setAudio(msg.data as AudioSnapshot);
              break;
            case 'audio:meters':
              meterStore.publish(msg.data as AudioMetersPayload);
              break;
            case 'system:update':
              setSystem(msg.data as SystemSnapshot);
              break;
            case 'media:update':
              setMedia(msg.data as MediaSnapshot);
              break;
            case 'obs:update':
              setObs(msg.data as ObsSnapshot);
              break;
            case 'game:update':
              setGame(msg.data as GameState);
              break;
            case 'discord:update':
              setDiscord(msg.data as DiscordSnapshot);
              break;
            case 'afk:update':
              setAfk(msg.data as AfkState);
              break;
            case 'calendar:update':
              setCalendar(msg.data as CalendarSnapshot);
              break;
            case 'calendar:reminder': {
              const rem = msg.data as CalendarReminder;
              const calCfg = configRef.current.calendar;
              if (calCfg?.reminderSound !== false) {
                playCalendarReminderChime();
              }
              if (calCfg?.reminderVisual !== false) {
                setCalendarReminders((prev) => [...prev.slice(-2), rem]);
                window.setTimeout(() => {
                  setCalendarReminders((prev) => prev.filter((r) => r.id !== rem.id));
                }, 12000);
              }
              break;
            }
            case 'timer:update':
              setTimers(msg.data as TimerSnapshot);
              break;
            case 'timer:alarm': {
              const alarm = msg.data as TimerAlarm;
              playTimerAlarmChime(alarm.sound ?? 'chime');
              setTimerAlarms((prev) => [...prev.filter((a) => a.timerId !== alarm.timerId).slice(-2), alarm]);
              if (alarm.label.includes('開始') || alarm.label.includes('リピート')) {
                window.setTimeout(() => {
                  setTimerAlarms((prev) => prev.filter((a) => a.id !== alarm.id));
                }, 12000);
              }
              break;
            }
            case 'discord:vcEvent': {
              const ev = msg.data as DiscordVcEvent;
              const dcCfg = configRef.current.discord;
              if (dcCfg?.vcAlertSound !== false) {
                playVcAlertChime(ev.kind);
              }
              if (dcCfg?.vcAlertVisual !== false) {
                setVcAlerts((prev) => [...prev.slice(-2), ev]);
                window.setTimeout(() => {
                  setVcAlerts((prev) => prev.filter((a) => a.id !== ev.id));
                }, 4600);
              }
              break;
            }
            case 'config:update':
              setConfig(msg.data as AppConfig);
              break;
            case 'update:status':
              setUpdate(msg.data as UpdateStatus);
              break;
            case 'obs:toast': {
              const t = msg.data as { kind: ToastItem['kind']; message: string };
              pushToast(t.kind || 'info', t.message);
              break;
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (ev) => {
        if (disposed) return;
        setConnected(false);
        wsRef.current = null;
        if (ev.code === 1008 || !wasOpen || ev.code === 1006) {
          // Check auth status on policy violation or handshake failure (HTTP 401 surfaces as 1006)
          void (async () => {
            try {
              const r = await fetch('/api/auth/status');
              if (r.ok) {
                const st = (await r.json()) as { pinEnabled: boolean; authenticated: boolean };
                if (st.pinEnabled && !st.authenticated) {
                  if (!disposed) setAuthRequired(true);
                  return;
                }
              }
            } catch {
              // Offline — fall through to normal reconnect
            }
            if (!disposed) {
              reconnectTimerRef.current = window.setTimeout(connect, 2000);
            }
          })();
          return;
        }
        reconnectTimerRef.current = window.setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const boot = async () => {
      try {
        // Consume ?token=... from QR code immediately and clean URL history
        const params = new URLSearchParams(window.location.search);
        const urlToken = params.get('token');
        if (urlToken) {
          params.delete('token');
          const qs = params.toString();
          const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
          window.history.replaceState({}, '', cleanUrl);
          try {
            await fetch('/api/auth/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: urlToken })
            });
          } catch {
            // ignore network errors during initial token handoff
          }
        }

        const statusRes = await fetch('/api/auth/status');
        if (statusRes.ok) {
          const st = (await statusRes.json()) as { pinEnabled: boolean; authenticated: boolean };
          if (st.pinEnabled && !st.authenticated) {
            if (!disposed) {
              setAuthRequired(true);
              setAuthChecking(false);
            }
            return;
          }
        }
      } catch {
        // Offline — proceed with normal reconnect loop
      }

      if (disposed) return;
      setAuthRequired(false);
      setAuthChecking(false);
      void refreshBootstrap();
      connect();
    };

    void boot();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [applyBootstrap, authEpoch, pushToast, refreshBootstrap]);

  const sendWs = useCallback((type: string, data: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, data }));
    }
  }, []);

  // Optimistic audio actions
  const setDeviceVolume = useCallback(
    (deviceId: string, volume: number, commit = true) => {
      sendWs('audio:setDeviceVolume', { deviceId, volume });
      if (commit) {
        setAudio((prev) => ({
          ...prev,
          outputDevices: prev.outputDevices.map((d) => (d.id === deviceId ? { ...d, volume } : d))
        }));
      }
    },
    [sendWs]
  );

  const setDeviceMute = useCallback(
    (deviceId: string, muted: boolean) => {
      setAudio((prev) => ({
        ...prev,
        outputDevices: prev.outputDevices.map((d) => (d.id === deviceId ? { ...d, muted } : d))
      }));
      sendWs('audio:setDeviceMute', { deviceId, muted });
    },
    [sendWs]
  );

  const setDefaultDevice = useCallback(
    (deviceId: string) => {
      setAudio((prev) => ({
        ...prev,
        outputDevices: prev.outputDevices.map((d) => ({ ...d, isDefault: d.id === deviceId }))
      }));
      sendWs('audio:setDefaultDevice', { deviceId });
    },
    [sendWs]
  );

  const setMicVolume = useCallback(
    (volume: number, commit = true) => {
      sendWs('audio:setMicVolume', { volume });
      if (commit) {
        setAudio((prev) => ({ ...prev, microphone: { ...prev.microphone, volume } }));
      }
    },
    [sendWs]
  );

  const setMicMute = useCallback(
    (muted: boolean) => {
      setAudio((prev) => ({ ...prev, microphone: { ...prev.microphone, muted } }));
      sendWs('audio:setMicMute', { muted });
    },
    [sendWs]
  );

  const setSessionVolume = useCallback(
    (key: string, volume: number, commit = true) => {
      sendWs('audio:setSessionVolume', { key, volume });
      if (commit) {
        setAudio((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) => (s.key === key ? { ...s, volume } : s))
        }));
      }
    },
    [sendWs]
  );

  const setSessionMute = useCallback(
    (key: string, muted: boolean) => {
      setAudio((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) => (s.key === key ? { ...s, muted } : s))
      }));
      sendWs('audio:setSessionMute', { key, muted });
    },
    [sendWs]
  );

  const setSessionOutput = useCallback(
    (key: string, deviceId: string | null) => {
      setAudio((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) => (s.key === key ? { ...s, outputDeviceId: deviceId } : s))
      }));
      sendWs('audio:setSessionOutput', { key, deviceId });
    },
    [sendWs]
  );

  const saveHomeLayout = useCallback(async (pages: HomeBoardPage[]) => {
    setConfig((prev) => ({ ...prev, homePages: pages }));
    await fetch('/api/settings/home-layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pages)
    });
  }, []);

  const hideSession = useCallback(
    async (key: string) => {
      setAudio((prev) => ({ ...prev, sessions: prev.sessions.filter((s) => s.key !== key) }));
      await fetch('/api/audio/hide-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
    },
    []
  );

  const saveSessionOrder = useCallback(async (order: string[]) => {
    const orderIdx = new Map(order.map((k, i) => [k.toLowerCase(), i]));
    setConfig((prev) => ({ ...prev, sessionPriorityOrder: order }));
    setAudio((prev) => ({
      ...prev,
      sessions: [...prev.sessions].sort((a, b) => {
        const ia = orderIdx.get(a.key.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        const ib = orderIdx.get(b.key.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
        if (a.isSystemSounds !== b.isSystemSounds) return a.isSystemSounds ? 1 : -1;
        return a.displayName.localeCompare(b.displayName);
      })
    }));
    await fetch('/api/settings/session-order', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order })
    });
  }, []);

  const saveDeviceOrder = useCallback(
    async (orderedDeviceIds: string[]) => {
      const nextDevices: AppConfig['devices'] = { ...config.devices };
      audio.outputDevices.forEach((d) => {
        if (!nextDevices[d.id]) {
          nextDevices[d.id] = {
            alias: d.displayName,
            hidden: d.hidden,
            pinnedOnHome: d.pinnedOnHome,
            order: d.order
          };
        }
      });
      orderedDeviceIds.forEach((id, idx) => {
        const cur = nextDevices[id] ?? { alias: null, hidden: false, pinnedOnHome: true, order: idx };
        nextDevices[id] = { ...cur, order: idx };
      });

      const orderIdx = new Map(orderedDeviceIds.map((id, i) => [id, i]));
      setConfig((prev) => ({ ...prev, devices: nextDevices }));
      setAudio((prev) => ({
        ...prev,
        outputDevices: [...prev.outputDevices]
          .map((d) => ({ ...d, order: orderIdx.get(d.id) ?? d.order }))
          .sort((a, b) => a.order - b.order)
      }));

      await fetch('/api/settings/devices', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextDevices)
      });
    },
    [audio.outputDevices, config.devices]
  );

  // OBS controls
  const startReplayBuffer = useCallback(async () => {
    const res = await fetch('/api/obs/replay-start', { method: 'POST' });
    const data = (await res.json()) as { ok: boolean; message: string };
    pushToast(data.ok ? 'success' : 'error', data.message);
  }, [pushToast]);

  const saveObsClip = useCallback(async () => {
    try {
      if (!obs.connected && config.obs?.autoLaunchOnAction !== false) {
        pushToast('info', 'OBS を起動して自動接続しています...');
      }
      const res = await fetch('/api/obs/clip', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string; replayInactive?: boolean };
      if (data.ok) {
        pushToast('success', data.message);
      } else if (data.replayInactive) {
        pushToast('warning', data.message, '開始する', () => void startReplayBuffer());
      } else {
        pushToast('error', data.message);
      }
    } catch {
      pushToast('error', 'サーバーとの通信に失敗しました');
    }
  }, [config.obs?.autoLaunchOnAction, obs.connected, pushToast, startReplayBuffer]);

  const toggleObsRecord = useCallback(async () => {
    try {
      if (!obs.connected && config.obs?.autoLaunchOnAction !== false) {
        pushToast('info', 'OBS を起動して自動接続しています...');
      }
      const res = await fetch('/api/obs/record-toggle', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string };
      pushToast(data.ok ? 'info' : 'error', data.message);
    } catch {
      pushToast('error', 'サーバーとの通信に失敗しました');
    }
  }, [config.obs?.autoLaunchOnAction, obs.connected, pushToast]);

  const toggleObsReplay = useCallback(async () => {
    try {
      if (!obs.connected && config.obs?.autoLaunchOnAction !== false) {
        pushToast('info', 'OBS を起動して自動接続しています...');
      }
      const res = await fetch('/api/obs/replay-toggle', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string };
      pushToast(data.ok ? 'success' : 'error', data.message);
    } catch {
      pushToast('error', 'サーバーとの通信に失敗しました');
    }
  }, [config.obs?.autoLaunchOnAction, obs.connected, pushToast]);

  const discordAction = useCallback(
    async (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => {
      // Zero-latency WebSocket + optimistic UI fast-path for mute & deafen
      if (action === 'mute' || action === 'deafen') {
        setDiscord((prev) => {
          const cur = prev[variant];
          if (!cur.rpcAuthorized) return prev;
          return {
            ...prev,
            [variant]: {
              ...cur,
              muted: action === 'mute' ? !(cur.muted ?? false) : cur.muted,
              deafened: action === 'deafen' ? !(cur.deafened ?? false) : cur.deafened
            }
          };
        });
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          sendWs(action === 'mute' ? 'discord:mute' : 'discord:deafen', { variant });
          return;
        }
      }

      try {
        const res = await fetch(`/api/discord/${variant}/${action}`, { method: 'POST' });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'info' : 'error', data.message);
      } catch {
        pushToast('error', 'Discord 操作の送信に失敗しました');
      }
    },
    [pushToast, sendWs]
  );

  const authorizeDiscord = useCallback(
    async (
      variant: 'normal' | 'ptb',
      credentials?: { clientId?: string; clientSecret?: string; redirectUri?: string }
    ): Promise<{ ok: boolean; message: string }> => {
      pushToast('info', `${variant === 'ptb' ? 'Discord PTB' : 'Discord'} のウィンドウに表示される許可ポップアップを承認してください...`);
      try {
        const res = await fetch(`/api/discord/${variant}/authorize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(credentials ?? {})
        });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'success' : 'error', data.message);
        return data;
      } catch {
        const msg = 'Discord RPC認証リクエストに失敗しました';
        pushToast('error', msg);
        return { ok: false, message: msg };
      }
    },
    [pushToast]
  );

  const setDiscordPtbMode = useCallback(
    async (enablePtb: boolean) => {
      try {
        const res = await fetch('/api/settings/discord/ptb-mode', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enablePtb })
        });
        if (res.ok) {
          pushToast('success', enablePtb ? 'Discord + PTB デュアルモードに切り替えました' : 'Discord (通常版) のみモードに切り替えました');
        }
      } catch {
        pushToast('error', 'Discord モード変更に失敗しました');
      }
    },
    [pushToast]
  );

  const setSetupCompleted = useCallback(async (completed: boolean) => {
    try {
      await fetch('/api/config/setup-completed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed })
      });
    } catch {
      // ignore
    }
  }, []);

  const setDiscordUserVoice = useCallback(
    async (variant: 'normal' | 'ptb', userId: string, volume?: number, localMute?: boolean) => {
      setDiscord((prev) => {
        const target = prev[variant];
        return {
          ...prev,
          [variant]: {
            ...target,
            members: target.members.map((m) =>
              m.userId === userId
                ? {
                    ...m,
                    volume: volume !== undefined ? volume : m.volume,
                    localMuted: localMute !== undefined ? localMute : m.localMuted
                  }
                : m
            )
          }
        };
      });

      // Zero-latency WebSocket coalesced path for butter-smooth slider dragging
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('discord:userVoice', {
          variant,
          userId,
          ...(volume !== undefined ? { volume } : {}),
          ...(localMute !== undefined ? { localMute } : {})
        });
        return;
      }

      try {
        await fetch(`/api/discord/${variant}/user-voice`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, volume, localMute })
        });
      } catch {
        // ignore
      }
    },
    [sendWs]
  );

  const joinDiscordVc = useCallback(
    async (variant: 'normal' | 'ptb', channelId: string) => {
      // Instant 0ms optimistic UI using saved favorite metadata while Discord RPC connects
      const fav = configRef.current.discord?.favoriteChannels?.find((f) => f.channelId === channelId);
      setDiscord((prev) => {
        const cur = prev[variant];
        if (!cur.rpcAuthorized) return prev;
        const otherKey: 'normal' | 'ptb' = variant === 'normal' ? 'ptb' : 'normal';
        const other = prev[otherKey];
        // Discord allows the same account in TWO VCs simultaneously across DIFFERENT servers!
        // Only optimistically clear the other client when moving to the SAME channel or SAME server.
        const sameServerOrChannel = Boolean(
          other.channelId === channelId ||
            (fav?.guildName && other.guildName && fav.guildName === other.guildName)
        );
        const sameAccountOtherInVc = Boolean(
          other.inVoiceChannel &&
            cur.userId &&
            other.userId &&
            cur.userId === other.userId &&
            sameServerOrChannel
        );
        return {
          ...prev,
          [variant]: {
            ...cur,
            inVoiceChannel: true,
            channelId,
            channelName: fav?.channelName ?? cur.channelName ?? '接続中...',
            guildName: fav?.guildName ?? cur.guildName,
            pingMs: cur.channelId === channelId ? cur.pingMs : null,
            region: cur.channelId === channelId ? cur.region : null
          },
          ...(sameAccountOtherInVc
            ? {
                [otherKey]: {
                  ...other,
                  inVoiceChannel: false,
                  channelId: null,
                  channelName: null,
                  guildName: null,
                  pingMs: null,
                  region: null,
                  memberCount: 0,
                  members: [],
                  localStreaming: false,
                  localStreamTarget: null
                }
              }
            : {})
        };
      });

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('discord:joinVc', { variant, channelId });
        return;
      }
      try {
        const res = await fetch(`/api/discord/${variant}/join-vc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channelId })
        });
        const data = (await res.json()) as { ok: boolean; message: string };
        if (!data.ok) pushToast('error', data.message);
      } catch {
        pushToast('error', 'VC接続リクエストに失敗しました');
      }
    },
    [pushToast, sendWs]
  );

  const leaveDiscordVc = useCallback(
    async (variant: 'normal' | 'ptb') => {
      setDiscord((prev) => ({
        ...prev,
        [variant]: {
          ...prev[variant],
          inVoiceChannel: false,
          channelId: null,
          channelName: null,
          guildName: null,
          pingMs: null,
          region: null,
          memberCount: 0,
          members: [],
          localStreaming: false,
          localStreamTarget: null
        }
      }));

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('discord:leaveVc', { variant });
        return;
      }
      try {
        const res = await fetch(`/api/discord/${variant}/leave-vc`, { method: 'POST' });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'info' : 'error', data.message);
      } catch {
        pushToast('error', 'VC切断に失敗しました');
      }
    },
    [pushToast, sendWs]
  );

  const addFavoriteVc = useCallback(
    async (fav: Omit<FavoriteVoiceChannel, 'id'>) => {
      try {
        const res = await fetch('/api/discord/favorites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...fav, id: '' })
        });
        if (res.ok) pushToast('success', `「${fav.channelName}」をお気に入りVCに追加しました`);
      } catch {
        pushToast('error', 'お気に入り追加に失敗しました');
      }
    },
    [pushToast]
  );

  const deleteFavoriteVc = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/discord/favorites/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (res.ok) pushToast('info', 'お気に入りVCを削除しました');
      } catch {
        pushToast('error', '削除に失敗しました');
      }
    },
    [pushToast]
  );

  const shareDiscordTarget = useCallback(
    async (variant: 'normal' | 'ptb', target: ScreenShareTarget) => {
      try {
        const res = await fetch(`/api/discord/${variant}/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target)
        });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'success' : 'error', data.message);
      } catch {
        pushToast('error', '画面共有の開始に失敗しました');
      }
    },
    [pushToast]
  );

  const saveSharePriority = useCallback(
    async (targets: ScreenShareTarget[]) => {
      try {
        const res = await fetch('/api/discord/share-priority', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(targets)
        });
        if (!res.ok) pushToast('error', '優先順位の保存に失敗しました');
      } catch {
        pushToast('error', '優先順位の保存に失敗しました');
      }
    },
    [pushToast]
  );

  const toggleAfk = useCallback(async () => {
    try {
      const res = await fetch('/api/afk/toggle', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; state: AfkState; message: string };
      if (data.state) setAfk(data.state);
      pushToast(data.ok ? 'info' : 'error', data.message);
    } catch {
      pushToast('error', '離席モードの切替に失敗しました');
    }
  }, [pushToast]);

  const saveAfkSettings = useCallback(
    async (next: AfkSettings) => {
      setConfig((prev) => ({ ...prev, afk: next }));
      try {
        await fetch('/api/settings/afk', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next)
        });
      } catch {
        pushToast('error', '離席モード設定の保存に失敗しました');
      }
    },
    [pushToast]
  );

  const saveVcAlertSettings = useCallback(
    async (visual: boolean, sound: boolean) => {
      setConfig((prev) => ({
        ...prev,
        discord: { ...prev.discord, vcAlertVisual: visual, vcAlertSound: sound }
      }));
      try {
        await fetch('/api/discord/vc-alerts', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visual, sound })
        });
      } catch {
        pushToast('error', 'アラート設定の保存に失敗しました');
      }
    },
    [pushToast]
  );

  const testVcAlert = useCallback(async (kind: 'join' | 'leave') => {
    try {
      await fetch(`/api/discord/vc-alert-test/${kind}`, { method: 'POST' });
    } catch {
      // ignore
    }
  }, []);

  const launchApp = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/launcher/${encodeURIComponent(id)}/launch`, { method: 'POST' });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'success' : 'error', data.message);
      } catch {
        pushToast('error', '起動リクエストに失敗しました');
      }
    },
    [pushToast]
  );

  const reorderLauncher = useCallback(
    async (ids: string[]) => {
      setConfig((prev) => {
        const byId = new Map(prev.launcherItems.map((it) => [it.id, it]));
        const next: typeof prev.launcherItems = [];
        const seen = new Set<string>();
        for (const id of ids) {
          const found = byId.get(id);
          if (found && !seen.has(id)) {
            seen.add(id);
            next.push({ ...found, order: next.length });
          }
        }
        for (const it of prev.launcherItems) {
          if (!seen.has(it.id)) {
            seen.add(it.id);
            next.push({ ...it, order: next.length });
          }
        }
        return { ...prev, launcherItems: next };
      });
      try {
        await fetch('/api/launcher/reorder', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ids)
        });
      } catch {
        pushToast('error', '並び替えの保存に失敗しました');
      }
    },
    [pushToast]
  );

  const applyPreset = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/presets/${encodeURIComponent(id)}/apply`, { method: 'POST' });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'success' : 'error', data.message);
      } catch {
        pushToast('error', 'プリセット適用に失敗しました');
      }
    },
    [pushToast]
  );

  const mediaAction = useCallback(async (action: 'toggle' | 'next' | 'previous') => {
    try {
      await fetch(`/api/media/${action}`, { method: 'POST' });
    } catch {
      // ignore
    }
  }, []);

  // Google Calendar actions
  const refreshCalendar = useCallback(async () => {
    try {
      const res = await fetch('/api/calendar/refresh', { method: 'POST' });
      if (res.ok) {
        const snap = (await res.json()) as CalendarSnapshot;
        setCalendar(snap);
        if (snap.lastError) pushToast('warning', `カレンダー同期エラー: ${snap.lastError}`);
        else pushToast('success', `カレンダーを更新しました（予定 ${snap.events.length} 件）`);
      }
    } catch {
      pushToast('error', 'カレンダーの更新に失敗しました');
    }
  }, [pushToast]);

  const saveCalendarSettings = useCallback(
    async (next: CalendarSettings) => {
      setConfig((prev) => ({ ...prev, calendar: next }));
      try {
        const res = await fetch('/api/settings/calendar', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next)
        });
        if (res.ok) {
          const data = (await res.json()) as { settings: CalendarSettings; snapshot: CalendarSnapshot };
          if (data.snapshot) setCalendar(data.snapshot);
          pushToast('success', 'Google カレンダー設定を保存して同期しました');
        } else {
          pushToast('error', 'カレンダー設定の保存に失敗しました');
        }
      } catch {
        pushToast('error', 'カレンダー設定の保存に失敗しました');
      }
    },
    [pushToast]
  );

  const testCalendarFeed = useCallback(async (icsUrl: string): Promise<{ ok: boolean; eventCount: number; message: string }> => {
    try {
      const res = await fetch('/api/calendar/test-feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ icsUrl })
      });
      return (await res.json()) as { ok: boolean; eventCount: number; message: string };
    } catch {
      return { ok: false, eventCount: 0, message: 'サーバーへの接続に失敗しました' };
    }
  }, []);

  const testGasWebApp = useCallback(
    async (webAppUrl: string, token?: string): Promise<{ ok: boolean; calendarCount: number; eventCount: number; message: string }> => {
      try {
        const res = await fetch('/api/calendar/test-gas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ webAppUrl, token })
        });
        return (await res.json()) as { ok: boolean; calendarCount: number; eventCount: number; message: string };
      } catch {
        return { ok: false, calendarCount: 0, eventCount: 0, message: 'サーバーへの接続に失敗しました' };
      }
    },
    []
  );

  const importIcalBatch = useCallback(
    async (urls: string[]): Promise<{ ok: boolean; addedCount: number; message: string }> => {
      try {
        const res = await fetch('/api/calendar/import-ical-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls })
        });
        const data = (await res.json()) as {
          ok: boolean;
          addedCount: number;
          settings?: CalendarSettings;
          snapshot?: CalendarSnapshot;
          message: string;
        };
        if (data.settings) setConfig((prev) => ({ ...prev, calendar: data.settings }));
        if (data.snapshot) setCalendar(data.snapshot);
        pushToast(data.ok ? 'success' : 'warning', data.message);
        return { ok: data.ok, addedCount: data.addedCount, message: data.message };
      } catch {
        const msg = '一括追加に失敗しました';
        pushToast('error', msg);
        return { ok: false, addedCount: 0, message: msg };
      }
    },
    [pushToast]
  );

  const startGoogleCalendarOAuth = useCallback(async (): Promise<{ ok: boolean; authUrl?: string; message: string }> => {
    try {
      const res = await fetch('/api/calendar/oauth/start', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; authUrl?: string; message: string };
      pushToast(data.ok ? 'info' : 'error', data.message);
      return data;
    } catch {
      const msg = 'Google ログインの開始に失敗しました';
      pushToast('error', msg);
      return { ok: false, message: msg };
    }
  }, [pushToast]);

  const disconnectGoogleCalendarOAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/calendar/oauth/disconnect', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { snapshot?: CalendarSnapshot };
        if (data.snapshot) setCalendar(data.snapshot);
        pushToast('info', 'Google アカウントの連携を解除しました');
      }
    } catch {
      pushToast('error', '連携解除に失敗しました');
    }
  }, [pushToast]);

  const toggleGoogleCalendar = useCallback(
    async (calendarId: string, enabled: boolean) => {
      // Optimistic toggle
      setCalendar((prev) => ({
        ...prev,
        googleCalendars: (prev.googleCalendars ?? []).map((c) => (c.id === calendarId ? { ...c, enabled } : c))
      }));
      try {
        const res = await fetch('/api/calendar/google-toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ calendarId, enabled })
        });
        if (res.ok) {
          const snap = (await res.json()) as CalendarSnapshot;
          setCalendar(snap);
        }
      } catch {
        pushToast('error', 'カレンダーの切り替えに失敗しました');
      }
    },
    [pushToast]
  );

  const importGoogleClientJson = useCallback(
    async (jsonText: string): Promise<{ ok: boolean; message: string }> => {
      try {
        const res = await fetch('/api/calendar/import-client-json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonText })
        });
        const data = (await res.json()) as { ok: boolean; settings?: CalendarSettings; message: string };
        if (data.ok && data.settings) {
          setConfig((prev) => ({ ...prev, calendar: data.settings }));
        }
        pushToast(data.ok ? 'success' : 'error', data.message);
        return { ok: data.ok, message: data.message };
      } catch {
        const msg = 'JSON の読み込みに失敗しました';
        pushToast('error', msg);
        return { ok: false, message: msg };
      }
    },
    [pushToast]
  );

  // Timer & Stopwatch actions
  const createTimer = useCallback(
    async (
      label: string,
      totalSeconds: number,
      mode: TimerMode = 'countdown',
      color?: string,
      options?: CreateTimerOptions
    ) => {
      const payload = {
        label,
        mode,
        totalSeconds,
        color,
        autoStart: true,
        ...(options ?? {})
      };
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:create', payload);
        return;
      }
      try {
        await fetch('/api/timers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch {
        pushToast('error', 'タイマーの作成に失敗しました');
      }
    },
    [pushToast, sendWs]
  );

  const recordTimerLap = useCallback(
    async (id: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:lap', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/lap`, { method: 'POST' }).catch(() => {});
    },
    [sendWs]
  );

  const skipTimerPhase = useCallback(
    async (id: string) => {
      setTimerAlarms((prev) => prev.filter((a) => a.timerId !== id));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:skip', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/skip`, { method: 'POST' }).catch(() => {});
    },
    [sendWs]
  );

  const toggleTimer = useCallback(
    async (id: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:toggle', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/toggle`, { method: 'POST' }).catch(() => {});
    },
    [sendWs]
  );

  const resetTimer = useCallback(
    async (id: string) => {
      setTimerAlarms((prev) => prev.filter((a) => a.timerId !== id));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:reset', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/reset`, { method: 'POST' }).catch(() => {});
    },
    [sendWs]
  );

  const addTimerSeconds = useCallback(
    async (id: string, seconds: number) => {
      setTimerAlarms((prev) => prev.filter((a) => a.timerId !== id));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:add', { id, seconds });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seconds })
      }).catch(() => {});
    },
    [sendWs]
  );

  const dismissTimer = useCallback(
    async (id: string) => {
      setTimerAlarms((prev) => prev.filter((a) => a.timerId !== id));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:dismiss', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}/dismiss`, { method: 'POST' }).catch(() => {});
    },
    [sendWs]
  );

  const deleteTimer = useCallback(
    async (id: string) => {
      setTimerAlarms((prev) => prev.filter((a) => a.timerId !== id));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs('timer:delete', { id });
        return;
      }
      await fetch(`/api/timers/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    },
    [sendWs]
  );

  const verifyPin = useCallback(async (pin: string) => {
    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      const data = (await res.json()) as { ok: boolean; rateLimited?: boolean; message: string };
      if (res.ok && data.ok) {
        setAuthRequired(false);
        setAuthEpoch((n) => n + 1);
        pushToast('success', 'ロックを解除しました');
      }
      return data;
    } catch {
      return { ok: false, message: 'サーバーに接続できませんでした' };
    }
  }, [pushToast]);

  const saveSecuritySettings = useCallback(
    async (req: { pinEnabled: boolean; pin?: string; rotateToken?: boolean }) => {
      try {
        const res = await fetch('/api/config/security', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req)
        });
        const data = (await res.json()) as {
          ok: boolean;
          pinEnabled?: boolean;
          hasPin?: boolean;
          qrToken?: string | null;
          message: string;
        };
        if (res.ok && data.ok) {
          setAuthRequired(false);
          pushToast('success', data.message);
          await refreshBootstrap();
          if (req.rotateToken || req.pinEnabled) {
            setAuthEpoch((n) => n + 1);
          }
        } else {
          pushToast('error', data.message || 'セキュリティ設定の保存に失敗しました');
        }
        return data;
      } catch {
        pushToast('error', 'セキュリティ設定の保存に失敗しました');
        return { ok: false, message: '通信エラーが発生しました' };
      }
    },
    [pushToast, refreshBootstrap]
  );

  const powerAction = useCallback(
    async (action: 'display-off' | 'lock' | 'sleep' | 'restart' | 'shutdown') => {
      try {
        const res = await fetch(`/api/power/${action}`, { method: 'POST' });
        const data = (await res.json()) as { ok: boolean; message: string };
        pushToast(data.ok ? 'info' : 'error', data.message);
      } catch {
        pushToast('error', '電源操作に失敗しました');
      }
    },
    [pushToast]
  );

  const saveUpdateSettings = useCallback(
    async (next: UpdateSettings) => {
      try {
        const res = await fetch('/api/config/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next)
        });
        const data = (await res.json()) as { ok: boolean; status?: UpdateStatus };
        if (data.status) setUpdate(data.status);
        pushToast('success', '自動アップデート設定を保存しました');
      } catch {
        pushToast('error', 'アップデート設定の保存に失敗しました');
      }
    },
    [pushToast]
  );

  const checkForUpdates = useCallback(async () => {
    try {
      const res = await fetch('/api/update/check', { method: 'POST' });
      if (res.ok) {
        const st = (await res.json()) as UpdateStatus;
        setUpdate(st);
        if (st.state === 'available' && st.latestVersion) {
          pushToast('info', `新しいバージョン v${st.latestVersion} が見つかりました`);
        } else if (st.state === 'up_to_date') {
          pushToast('success', `最新バージョン (v${st.currentVersion}) です`);
        } else if (st.lastError) {
          pushToast('error', st.lastError);
        }
      }
    } catch {
      pushToast('error', '更新の確認に失敗しました');
    }
  }, [pushToast]);

  const applyUpdate = useCallback(async () => {
    try {
      const res = await fetch('/api/update/apply', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string; status?: UpdateStatus };
      if (data.status) setUpdate(data.status);
      pushToast(data.ok ? 'success' : 'error', data.message || 'アップデート処理を開始しました');
    } catch {
      pushToast('error', 'アップデートの適用に失敗しました');
    }
  }, [pushToast]);

  const relaunchAsAdmin = useCallback(async () => {
    try {
      const res = await fetch('/api/system/relaunch-admin', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string };
      pushToast(data.ok ? 'info' : 'error', data.message);
      return data;
    } catch {
      const msg = '管理者権限での再起動要求に失敗しました';
      pushToast('error', msg);
      return { ok: false, message: msg };
    }
  }, [pushToast]);

  return {
    connected,
    authRequired,
    authChecking,
    audio,
    system,
    media,
    obs,
    game,
    discord,
    afk,
    calendar,
    timers,
    update,
    timerAlarms,
    calendarReminders,
    vcAlerts,
    config,
    serverInfo,
    toasts,
    pushToast,
    dismissToast,
    dismissVcAlert,
    dismissTimerAlarm,
    dismissCalendarReminder,
    refreshBootstrap,
    setDeviceVolume,
    setDeviceMute,
    setDefaultDevice,
    setMicVolume,
    setMicMute,
    setSessionVolume,
    setSessionMute,
    setSessionOutput,
    hideSession,
    saveSessionOrder,
    saveDeviceOrder,
    saveHomeLayout,
    saveObsClip,
    toggleObsRecord,
    toggleObsReplay,
    discordAction,
    authorizeDiscord,
    setDiscordPtbMode,
    setSetupCompleted,
    setDiscordUserVoice,
    joinDiscordVc,
    leaveDiscordVc,
    addFavoriteVc,
    deleteFavoriteVc,
    shareDiscordTarget,
    saveSharePriority,
    toggleAfk,
    saveAfkSettings,
    saveVcAlertSettings,
    testVcAlert,
    launchApp,
    reorderLauncher,
    refreshCalendar,
    saveCalendarSettings,
    testCalendarFeed,
    testGasWebApp,
    importIcalBatch,
    startGoogleCalendarOAuth,
    disconnectGoogleCalendarOAuth,
    toggleGoogleCalendar,
    importGoogleClientJson,
    createTimer,
    toggleTimer,
    resetTimer,
    addTimerSeconds,
    recordTimerLap,
    skipTimerPhase,
    dismissTimer,
    deleteTimer,
    applyPreset,
    mediaAction,
    powerAction,
    verifyPin,
    saveSecuritySettings,
    saveUpdateSettings,
    checkForUpdates,
    applyUpdate,
    relaunchAsAdmin
  };
}
