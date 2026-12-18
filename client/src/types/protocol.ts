export type PageId =
  | 'home'
  | 'gamehub'
  | 'audio'
  | 'discord'
  | 'calendar'
  | 'timer'
  | 'windows'
  | 'launcher'
  | 'system'
  | 'presets'
  | 'settings';

export interface AudioDevice {
  id: string;
  name: string;
  displayName: string;
  volume: number;
  muted: boolean;
  isDefault: boolean;
  hidden: boolean;
  pinnedOnHome: boolean;
  order: number;
}

export interface MicState {
  id: string | null;
  name: string;
  volume: number;
  muted: boolean;
  available: boolean;
}

export interface AudioSession {
  key: string;
  processId: number;
  processName: string;
  displayName: string;
  volume: number;
  muted: boolean;
  isSystemSounds: boolean;
  iconUrl: string | null;
  outputDeviceId: string | null;
  canRouteOutput: boolean;
}

export interface AudioSnapshot {
  outputDevices: AudioDevice[];
  microphone: MicState;
  sessions: AudioSession[];
  routingSupported: boolean;
}

export interface DiskDrive {
  name: string;
  label: string;
  usedGb: number;
  totalGb: number;
  usagePercent: number;
}

export interface TopProcessMetric {
  pid: number;
  name: string;
  cpuPercent: number;
  memoryMb: number;
}

export interface SystemHistoryPoint {
  timestampMs: number;
  cpuPercent: number;
  gpuPercent: number;
  memoryPercent: number;
  netDownKbps?: number;
  netUpKbps?: number;
}

export interface SystemSnapshot {
  cpuPercent: number;
  cpuTempC: number | null;
  cpuName: string;
  gpuPercent: number;
  gpuTempC: number | null;
  gpuName: string;
  memoryPercent: number;
  memoryUsedGb: number;
  memoryTotalGb: number;
  networkUpKbps: number;
  networkDownKbps: number;
  drives: DiskDrive[];
  hasAdminSensors: boolean;
  history: SystemHistoryPoint[];
  netDownKbps?: number;
  netUpKbps?: number;
  networkPingMs?: number | null;
  networkMediaLabel?: string;
  networkLinkSpeedMbps?: number;
  topProcesses?: TopProcessMetric[];
}

export interface PhysicalMonitorInfo {
  key: string;
  name: string;
  deviceName: string;
  enabled: boolean;
  isPrimary: boolean;
  width: number;
  height: number;
  order: number;
}

export interface MediaSnapshot {
  hasSession: boolean;
  title: string;
  artist: string;
  album: string;
  appName: string;
  isPlaying: boolean;
  thumbnailUrl: string | null;
}

export interface ObsSnapshot {
  enabled: boolean;
  connected: boolean;
  recording: boolean;
  recordPaused: boolean;
  recordDurationMs: number;
  replayBufferActive: boolean;
  lastError: string | null;
  host: string;
  port: number;
}

export interface LauncherItem {
  id: string;
  title: string;
  target: string;
  arguments: string;
  type: 'app' | 'url' | 'steam';
  imageUrl: string | null;
  accentColor: string;
  showOnHome: boolean;
  order: number;
}

export interface DiscoveredApp {
  title: string;
  target: string;
  type: 'app' | 'steam';
  iconPreviewUrl: string | null;
}

export interface MonitorInfo {
  index: number;
  label: string;
  deviceName: string;
  isPrimary: boolean;
  width: number;
  height: number;
  x: number;
  y: number;
}

export interface WindowInfo {
  hwnd: string;
  title: string;
  processName: string;
  processId: number;
  monitorIndex: number;
  isMinimized: boolean;
  isMaximized: boolean;
  isForeground: boolean;
  iconUrl: string | null;
}

export interface WindowsSnapshot {
  monitors: MonitorInfo[];
  windows: WindowInfo[];
}

export interface DeviceDisplayConfig {
  alias: string | null;
  hidden: boolean;
  pinnedOnHome: boolean;
  order: number;
}

export interface ObsSettings {
  enabled: boolean;
  host: string;
  port: number;
  password: string;
  autoLaunchOnAction?: boolean;
  executablePath?: string;
  launchMinimizedToTray?: boolean;
}

export interface DiscordInstanceConfig {
  muteShortcut: string;
  deafenShortcut: string;
  streamShortcut: string;
}

export interface FavoriteVoiceChannel {
  id: string;
  channelId: string;
  channelName: string;
  guildName: string;
  preferredVariant: 'normal' | 'ptb';
}

export interface ScreenShareTarget {
  id: string;
  kind: 'active_game' | 'foreground' | 'app' | 'screen';
  label: string;
  target: string;
  enabled: boolean;
}

export interface DiscordSettings {
  enablePtb?: boolean;
  muteShortcut: string;
  deafenShortcut: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  normal: DiscordInstanceConfig;
  ptb: DiscordInstanceConfig;
  favoriteChannels: FavoriteVoiceChannel[];
  sharePriority: ScreenShareTarget[];
  vcAlertVisual?: boolean;
  vcAlertSound?: boolean;
}

export interface AfkSettings {
  muteNormalDiscord: boolean;
  deafenNormalDiscord: boolean;
  mutePtbDiscord: boolean;
  deafenPtbDiscord: boolean;
  mutePcMic: boolean;
  pauseMedia: boolean;
  lockPc: boolean;
}

export interface AfkState {
  active: boolean;
  startedAtUtc: string | null;
  summary: string;
}

export interface CalendarFeedConfig {
  id: string;
  name: string;
  icsUrl: string;
  color: string;
  enabled: boolean;
}

export interface GoogleCalendarInfo {
  id: string;
  name: string;
  color: string;
  primary: boolean;
  enabled: boolean;
}

export interface CalendarSettings {
  enabled: boolean;
  refreshMinutes: number;
  reminderMinutesBefore: number;
  reminderVisual: boolean;
  reminderSound: boolean;
  gasWebAppUrl?: string;
  gasToken?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
  disabledGoogleCalendarIds?: string[];
  feeds: CalendarFeedConfig[];
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  calendarName: string;
  color: string;
  title: string;
  startUtc: string;
  endUtc: string;
  allDay: boolean;
  location: string;
  description: string;
}

export interface CalendarSnapshot {
  enabled: boolean;
  feedCount: number;
  lastSyncedUtc: string | null;
  lastError: string | null;
  events: CalendarEvent[];
  googleConnected?: boolean;
  googleAccountEmail?: string | null;
  googleCalendars?: GoogleCalendarInfo[];
  hasBundledGoogleApp?: boolean;
}

export interface CalendarReminder {
  id: string;
  eventId: string;
  title: string;
  calendarName: string;
  color: string;
  startUtc: string;
  minutesUntilStart: number;
  location: string;
}

export type TimerMode = 'countdown' | 'stopwatch' | 'pomodoro' | 'alarm';
export type TimerSoundStyle = 'chime' | 'digital' | 'bell' | 'gentle' | 'silent';
export type TimerFinishAction = 'none' | 'pause_media' | 'mute_mic' | 'lock_pc' | 'sleep_pc';

export interface TimerLap {
  index: number;
  splitSeconds: number;
  totalSeconds: number;
}

export interface CreateTimerOptions {
  repeat?: boolean;
  sound?: TimerSoundStyle;
  onFinishAction?: TimerFinishAction;
  targetTimeText?: string;
  workSeconds?: number;
  breakSeconds?: number;
  totalRounds?: number;
}

export interface TimerItem {
  id: string;
  label: string;
  mode: TimerMode;
  totalSeconds: number;
  remainingSeconds: number;
  running: boolean;
  finished: boolean;
  startedAtUtc: string | null;
  color: string;
  repeat?: boolean;
  sound?: TimerSoundStyle;
  onFinishAction?: TimerFinishAction;
  targetTimeText?: string | null;
  workSeconds?: number;
  breakSeconds?: number;
  totalRounds?: number;
  currentRound?: number;
  phase?: 'work' | 'break' | null;
  laps?: TimerLap[] | null;
}

export interface TimerSnapshot {
  timers: TimerItem[];
  activeCount: number;
  finishedCount: number;
}

export interface TimerAlarm {
  id: string;
  timerId: string;
  label: string;
  totalSeconds: number;
  color: string;
  finishedAtUtc: string;
  sound?: TimerSoundStyle;
  onFinishAction?: TimerFinishAction;
  phase?: string | null;
  mode?: TimerMode;
}

export interface DiscordVcEvent {
  id: string;
  variant: 'normal' | 'ptb';
  label: string;
  channelName: string;
  kind: 'join' | 'leave';
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  timestampUtc: string;
}

export interface DiscordVoiceMember {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  muted: boolean;
  serverMuted: boolean;
  deafened: boolean;
  localMuted: boolean;
  volume: number;
  cameraOn: boolean;
  streaming: boolean;
  speaking: boolean;
  isSelf: boolean;
}

export interface DiscordClientState {
  variant: 'normal' | 'ptb';
  label: string;
  running: boolean;
  rpcConnected: boolean;
  rpcAuthorized: boolean;
  userId: string | null;
  username: string | null;
  inVoiceChannel: boolean;
  channelId: string | null;
  channelName: string | null;
  guildName: string | null;
  pingMs: number | null;
  region: string | null;
  memberCount: number;
  members: DiscordVoiceMember[];
  muted: boolean | null;
  deafened: boolean | null;
  localStreaming: boolean;
  localStreamTarget: string | null;
  lastError: string | null;
}

export interface DiscordSnapshot {
  normal: DiscordClientState;
  ptb: DiscordClientState;
  ptbEnabled?: boolean;
}

export interface GameModeRule {
  id: string;
  name: string;
  processName: string;
  presetId: string | null;
  autoStartReplayBuffer: boolean;
}

export interface GameModeSettings {
  enabled: boolean;
  defaultGamePresetId: string | null;
  autoStartReplayOnAnySteamGame: boolean;
  rules: GameModeRule[];
}

export interface GameState {
  isPlaying: boolean;
  gameName: string | null;
  processName: string | null;
  steamAppId: string | null;
  appliedPresetName: string | null;
  discordRunning: boolean;
}

export interface AudioPreset {
  id: string;
  name: string;
  defaultOutputDeviceId: string | null;
  deviceVolumes: Record<string, { volume: number; muted: boolean }>;
  micVolume: number | null;
  micMuted: boolean | null;
  appRules: Array<{
    processName: string;
    volume: number;
    muted: boolean;
    outputDeviceId: string | null;
  }>;
  createdAt: string;
}

export type WidgetType =
  | 'audio'
  | 'clock'
  | 'pc-status'
  | 'net'
  | 'monitors'
  | 'media'
  | 'launcher'
  | 'discord'
  | 'obs'
  | 'windows-quick'
  | 'calendar'
  | 'timer'
  | 'game-hub'
  | 'rust-map'
  | 'rust-events'
  | 'rust-enemies'
  | 'rust-timers'
  | 'rust-plus'
  | 'valorant-stats'
  | 'apex-hub'
  | 'minecraft-hub'
  | 'playtime'
  | 'custom';

export type CustomActionKind =
  | 'hotkey'
  | 'launch'
  | 'command'
  | 'webhook'
  | 'obs-record'
  | 'obs-clip'
  | 'obs-replay'
  | 'discord-mute'
  | 'discord-deafen'
  | 'discord-ptb-mute'
  | 'media-toggle'
  | 'media-next'
  | 'media-prev';

export type CustomMetricSource =
  | 'cpu'
  | 'cpu-temp'
  | 'gpu'
  | 'gpu-temp'
  | 'ram'
  | 'net-down'
  | 'net-up'
  | 'ping'
  | 'clock'
  | 'date'
  | 'media'
  | 'obs-rec'
  | 'discord-vc';

export type CustomToggleTarget =
  | 'obs-record'
  | 'obs-replay'
  | 'discord-mute'
  | 'discord-ptb-mute'
  | 'mic-mute';

export interface CustomWidgetBlock {
  id: string;
  kind: 'metric' | 'api-value' | 'action' | 'slider' | 'toggle' | 'text' | 'checklist';
  colSpan?: number; // 1..4
  label?: string;
  color?: string;
  // metric
  metricSource?: CustomMetricSource;
  metricStyle?: 'number' | 'bar' | 'badge';
  // api-value
  apiUrl?: string;
  apiJsonPath?: string;
  apiUnit?: string;
  apiRefreshSec?: number;
  // action
  actionKind?: CustomActionKind;
  actionValue?: string;
  actionBody?: string;
  actionMethod?: 'GET' | 'POST';
  // slider
  sliderTarget?: 'master' | string; // 'master' or process/session key
  // toggle
  toggleTarget?: CustomToggleTarget;
  // text
  textTemplate?: string;
  fontSize?: number;
  // checklist
  items?: Array<{ id: string; text: string; done: boolean }>;
}

export interface CustomWidgetConfig {
  mode: 'blocks' | 'code';
  title: string;
  showHeader?: boolean;
  columns?: number; // 1..4
  accentColor?: string;
  background?: string;
  borderColor?: string;
  blocks?: CustomWidgetBlock[];
  code?: {
    html: string;
    css: string;
    js: string;
  };
}

export interface WidgetPluginDto {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  defaultW: number;
  defaultH: number;
  mode: 'code' | 'blocks';
  html?: string | null;
  css?: string | null;
  js?: string | null;
  customConfig?: CustomWidgetConfig | null;
  updatedAtUtc: string;
}

export interface WidgetPlacement {
  id: string;
  type: WidgetType;
  x: number;
  y: number;
  w: number;
  h: number;
  variant?: string | null;
  title?: string | null;
  accentColor?: string | null;
  pluginId?: string | null;
  customConfig?: CustomWidgetConfig | null;
}

export interface HomeBoardPage {
  id: string;
  name: string;
  widgets: WidgetPlacement[];
}

export interface SecuritySettings {
  pinEnabled: boolean;
  hasPin?: boolean;
}

export interface UpdateSettings {
  enabled: boolean;
  gitHubRepo: string;
  checkOnStartup: boolean;
  autoInstall?: boolean;
  includePrerelease: boolean;
}

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up_to_date'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'applying'
  | 'restarting'
  | 'error';

export interface UpdateStatus {
  repoConfigured: boolean;
  gitHubRepo: string;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseNotes: string | null;
  publishedAtUtc: string | null;
  assetName: string | null;
  assetSizeBytes: number;
  expectedSha256: string | null;
  state: UpdateState;
  progressPercent: number;
  canSelfUpdate: boolean;
  lastCheckedUtc: string | null;
  lastError: string | null;
}

export interface AppConfig {
  port: number;
  setupCompleted?: boolean;
  security?: SecuritySettings;
  obs: ObsSettings;
  discord: DiscordSettings;
  afk?: AfkSettings;
  calendar?: CalendarSettings;
  gameMode: GameModeSettings;
  update?: UpdateSettings;
  devices: Record<string, DeviceDisplayConfig>;
  hiddenSessions: string[];
  sessionPriorityOrder: string[];
  launcherItems: LauncherItem[];
  presets: AudioPreset[];
  homePages: HomeBoardPage[];
}

export interface ServerInfo {
  version?: string;
  port: number;
  primaryLanUrl: string;
  lanUrls: string[];
  machineName: string;
  macAddress: string | null;
  broadcastAddress: string | null;
  qrToken?: string | null;
}

export interface BootstrapSnapshot {
  audio: AudioSnapshot;
  system: SystemSnapshot;
  media: MediaSnapshot;
  obs: ObsSnapshot;
  game: GameState;
  discord: DiscordSnapshot;
  afk?: AfkState;
  calendar?: CalendarSnapshot;
  timers?: TimerSnapshot;
  update?: UpdateStatus;
  config: AppConfig;
  serverInfo: ServerInfo;
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}
