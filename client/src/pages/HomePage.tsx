import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Check,
  ChevronRight,
  Gamepad2,
  GripHorizontal,
  LayoutGrid,
  Mic,
  MicOff,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { CALENDAR_VARIANTS, CalendarWidget } from '../components/CalendarWidget';
import { CustomWidget } from '../components/CustomWidget';
import { CustomWidgetBuilderModal } from '../components/CustomWidgetBuilderModal';
import { DiscordDualStrip } from '../components/DiscordDualStrip';
import { EmptyState } from '../components/EmptyState';
import { GAME_HUB_VARIANTS, GameHubWidget } from '../components/GameHubWidget';
import { RustEventsWidget } from '../components/RustEventsWidget';
import { RustLiveMapWidget } from '../components/RustLiveMapWidget';
import { LauncherTile } from '../components/LauncherTile';
import { MediaWidget } from '../components/MediaWidget';
import { MonitorWidget } from '../components/MonitorWidget';
import { NetWidget } from '../components/NetWidget';
import { ObsWidget } from '../components/ObsWidget';
import { PC_STATUS_VARIANTS, PcStatusWidget } from '../components/PcStatusWidget';
import { TimerWidget } from '../components/TimerWidget';
import { VerticalFader } from '../components/VerticalFader';
import { WidgetSizeBox } from '../components/WidgetSizeBox';
import { WindowsQuickWidget } from '../components/WindowsQuickWidget';
import type {
  AudioSnapshot,
  CalendarSnapshot,
  CreateTimerOptions,
  CustomWidgetConfig,
  DiscordSnapshot,
  FavoriteVoiceChannel,
  HomeBoardPage,
  LauncherItem,
  MediaSnapshot,
  ObsSnapshot,
  PageId,
  SystemSnapshot,
  TimerMode,
  TimerSnapshot,
  ToastItem,
  WidgetPlacement,
  WidgetPluginDto,
  WidgetType
} from '../types/protocol';
import {
  GRID_COLS,
  GRID_ROWS,
  WIDGET_CATALOG,
  clampPlacement,
  createDefaultHomePages,
  findFreeSpot,
  getWidgetMeta,
  hasOverlap
} from '../utils/homeLayout';

interface HomePageProps {
  timeText: string;
  timeWithSeconds: string;
  dateText: string;
  audio: AudioSnapshot;
  system: SystemSnapshot;
  media: MediaSnapshot;
  obs: ObsSnapshot;
  discord: DiscordSnapshot;
  calendar: CalendarSnapshot;
  timers: TimerSnapshot;
  favoriteChannels: FavoriteVoiceChannel[];
  launcherItems: LauncherItem[];
  homePages: HomeBoardPage[];
  onSaveHomeLayout: (pages: HomeBoardPage[]) => void;
  onNavigate: (page: PageId) => void;
  onSetDefaultDevice: (deviceId: string) => void;
  onSetDeviceVolume: (deviceId: string, volume: number, commit?: boolean) => void;
  onSetDeviceMute: (deviceId: string, muted: boolean) => void;
  onSetMicMute: (muted: boolean) => void;
  onSetSessionVolume: (key: string, volume: number, commit?: boolean) => void;
  onSetSessionMute: (key: string, muted: boolean) => void;
  onDiscordAction: (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => void;
  onDiscordUserVoice: (variant: 'normal' | 'ptb', userId: string, volume?: number, localMute?: boolean) => void;
  onJoinDiscordVc: (variant: 'normal' | 'ptb', channelId: string) => void;
  onLeaveDiscordVc: (variant: 'normal' | 'ptb') => void;
  onAddFavoriteVc: (fav: Omit<FavoriteVoiceChannel, 'id'>) => void;
  onMediaAction: (action: 'toggle' | 'next' | 'previous') => void;
  onToggleReplay: () => void;
  onSaveClip: () => void;
  onToggleRecord: () => void;
  onLaunchApp: (id: string) => void;
  onRefreshCalendar: () => void;
  onCreateTimer: (
    label: string,
    totalSeconds: number,
    mode?: TimerMode,
    color?: string,
    options?: CreateTimerOptions
  ) => void;
  onToggleTimer: (id: string) => void;
  onResetTimer: (id: string) => void;
  onAddTimerSeconds: (id: string, seconds: number) => void;
  onDeleteTimer: (id: string) => void;
  onRecordTimerLap: (id: string) => void;
  onSkipTimerPhase: (id: string) => void;
  onDismissTimer: (id: string) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

interface ActiveDragState {
  mode: 'move' | 'resize';
  widgetId: string;
  startClientX: number;
  startClientY: number;
  origin: WidgetPlacement;
  preview: WidgetPlacement;
  valid: boolean;
}

export const HomePage: React.FC<HomePageProps> = ({
  timeText,
  timeWithSeconds,
  dateText,
  audio,
  system,
  media,
  obs,
  discord,
  calendar,
  timers,
  favoriteChannels,
  launcherItems,
  homePages,
  onSaveHomeLayout,
  onNavigate,
  onSetDefaultDevice,
  onSetDeviceVolume,
  onSetDeviceMute,
  onSetMicMute,
  onSetSessionVolume,
  onSetSessionMute,
  onDiscordAction,
  onDiscordUserVoice,
  onJoinDiscordVc,
  onLeaveDiscordVc,
  onAddFavoriteVc,
  onMediaAction,
  onToggleReplay,
  onSaveClip,
  onToggleRecord,
  onLaunchApp,
  onRefreshCalendar,
  onCreateTimer,
  onToggleTimer,
  onResetTimer,
  onAddTimerSeconds,
  onDeleteTimer,
  onRecordTimerLap,
  onSkipTimerPhase,
  onDismissTimer,
  onToast
}) => {
  const pages = useMemo(
    () => (homePages && homePages.length > 0 ? homePages : createDefaultHomePages()),
    [homePages]
  );

  const [activePageId, setActivePageId] = useState<string>(() => pages[0]?.id ?? 'page-main');
  const [editMode, setEditMode] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [plugins, setPlugins] = useState<WidgetPluginDto[]>([]);
  const [builderState, setBuilderState] = useState<{ open: boolean; editingWidgetId: string | null; initialConfig: CustomWidgetConfig | null }>({
    open: false,
    editingWidgetId: null,
    initialConfig: null
  });

  const loadPlugins = async () => {
    try {
      const res = await fetch('/api/plugins');
      const data = await res.json();
      if (Array.isArray(data.plugins)) setPlugins(data.plugins);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (pickerOpen) void loadPlugins();
  }, [pickerOpen]);

  const handleSaveCustomWidget = (cfg: CustomWidgetConfig) => {
    if (builderState.editingWidgetId) {
      const nextPages = pages.map((p) => {
        if (p.id !== activePageId) return p;
        return {
          ...p,
          widgets: p.widgets.map((w) =>
            w.id === builderState.editingWidgetId ? { ...w, title: cfg.title, accentColor: cfg.accentColor, customConfig: cfg } : w
          )
        };
      });
      onSaveHomeLayout(nextPages);
      onToast('success', `「${cfg.title || 'カスタムウィジェット'}」を更新しました`);
      return;
    }

    const curPage = pages.find((p) => p.id === activePageId) ?? pages[0];
    const spot = findFreeSpot(curPage.widgets, 'custom', 4, 3);
    if (!spot) {
      onToast('warning', 'このページに空きスペースがありません。別のページに追加するか、既存ウィジェットを小さくしてください。');
      return;
    }
    const newWidget: WidgetPlacement = {
      id: `w-custom-${Date.now().toString(36)}`,
      type: 'custom',
      x: spot.x,
      y: spot.y,
      w: spot.w,
      h: spot.h,
      title: cfg.title,
      accentColor: cfg.accentColor,
      customConfig: cfg
    };
    const nextPages = pages.map((p) => (p.id === curPage.id ? { ...p, widgets: [...p.widgets, newWidget] } : p));
    onSaveHomeLayout(nextPages);
    onToast('success', `「${cfg.title || 'オリジナルウィジェット'}」を追加しました`);
  };

  const handleAddPluginWidget = (plugin: WidgetPluginDto) => {
    const cfg: CustomWidgetConfig =
      plugin.mode === 'blocks' && plugin.customConfig
        ? { ...plugin.customConfig, title: plugin.name }
        : {
            mode: 'code',
            title: plugin.name,
            showHeader: true,
            code: { html: plugin.html ?? '', css: plugin.css ?? '', js: plugin.js ?? '' }
          };
    const curPage = pages.find((p) => p.id === activePageId) ?? pages[0];
    const spot = findFreeSpot(curPage.widgets, 'custom', plugin.defaultW, plugin.defaultH);
    if (!spot) {
      onToast('warning', 'このページに空きスペースがありません');
      return;
    }
    const newWidget: WidgetPlacement = {
      id: `w-plugin-${Date.now().toString(36)}`,
      type: 'custom',
      x: spot.x,
      y: spot.y,
      w: spot.w,
      h: spot.h,
      title: plugin.name,
      pluginId: plugin.id,
      customConfig: cfg
    };
    const nextPages = pages.map((p) => (p.id === curPage.id ? { ...p, widgets: [...p.widgets, newWidget] } : p));
    onSaveHomeLayout(nextPages);
    setPickerOpen(false);
    onToast('success', `プラグイン「${plugin.name}」を追加しました`);
  };

  useEffect(() => {
    if (!pickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickerOpen]);
  const [pickerVariants, setPickerVariants] = useState<Record<string, string>>({
    calendar: 'split',
    'pc-status': 'rings'
  });
  const [renamingPageId, setRenamingPageId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const gridRef = useRef<HTMLDivElement | null>(null);

  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0];

  const updatePages = (mutator: (prev: HomeBoardPage[]) => HomeBoardPage[]) => {
    const next = mutator(pages);
    onSaveHomeLayout(next);
  };

  const handleAddPage = () => {
    const newId = `page-${Date.now().toString(36)}`;
    const nextNum = pages.length + 1;
    const newPage: HomeBoardPage = {
      id: newId,
      name: `ページ ${nextNum}`,
      widgets: []
    };
    updatePages((prev) => [...prev, newPage]);
    setActivePageId(newId);
    onToast('success', `「ページ ${nextNum}」を追加しました`);
  };

  const handleDeleteActivePage = () => {
    if (pages.length <= 1) {
      onToast('warning', '最後のページは削除できません');
      return;
    }
    const remaining = pages.filter((p) => p.id !== activePage.id);
    onSaveHomeLayout(remaining);
    setActivePageId(remaining[0].id);
    onToast('info', `「${activePage.name}」を削除しました`);
  };

  const commitRename = () => {
    if (!renamingPageId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      updatePages((prev) => prev.map((p) => (p.id === renamingPageId ? { ...p, name: trimmed } : p)));
    }
    setRenamingPageId(null);
  };

  const handleAddWidget = (type: WidgetType, variant?: string) => {
    const spot = findFreeSpot(activePage.widgets, type);
    if (!spot) {
      onToast('warning', 'このページに空きスペースがありません。別ページを追加するか既存ウィジェットを縮小してください。');
      return;
    }
    const placement: WidgetPlacement = {
      id: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      type,
      ...spot,
      ...(variant ? { variant } : {})
    };
    updatePages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, widgets: [...p.widgets, placement] } : p))
    );
    setPickerOpen(false);
    onToast('success', `「${getWidgetMeta(type).title}」を追加しました`);
  };

  const handleRemoveWidget = (widgetId: string) => {
    updatePages((prev) =>
      prev.map((p) =>
        p.id === activePage.id ? { ...p, widgets: p.widgets.filter((w) => w.id !== widgetId) } : p
      )
    );
  };

  const handleChangeWidgetVariant = (widgetId: string, variant: string) => {
    updatePages((prev) =>
      prev.map((p) =>
        p.id === activePage.id
          ? { ...p, widgets: p.widgets.map((w) => (w.id === widgetId ? { ...w, variant } : w)) }
          : p
      )
    );
  };

  const handleMoveWidgetToPage = (widget: WidgetPlacement, targetPageId: string) => {
    if (targetPageId === activePage.id) return;
    const targetPage = pages.find((p) => p.id === targetPageId);
    if (!targetPage) return;

    const spot = findFreeSpot(targetPage.widgets, widget.type, widget.w, widget.h);
    if (!spot) {
      onToast('warning', `「${targetPage.name}」に空きスペースがありません`);
      return;
    }

    const moved: WidgetPlacement = { ...widget, ...spot };
    updatePages((prev) =>
      prev.map((p) => {
        if (p.id === activePage.id) return { ...p, widgets: p.widgets.filter((w) => w.id !== widget.id) };
        if (p.id === targetPageId) return { ...p, widgets: [...p.widgets, moved] };
        return p;
      })
    );
    onToast('success', `「${getWidgetMeta(widget.type).title}」を「${targetPage.name}」へ移動しました`);
  };

  const handleResetLayout = () => {
    const defaults = createDefaultHomePages();
    onSaveHomeLayout(defaults);
    setActivePageId(defaults[0].id);
    onToast('info', 'ホーム画面を初期配置にリセットしました');
  };

  // Drag-to-move & Drag-to-resize handlers
  const beginDrag = (e: React.PointerEvent, widget: WidgetPlacement, mode: 'move' | 'resize') => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragState({
      mode,
      widgetId: widget.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origin: widget,
      preview: widget,
      valid: true
    });
  };

  const handleDragMove = (e: React.PointerEvent) => {
    if (!dragState || !gridRef.current) return;
    const rect = gridRef.current.getBoundingClientRect();
    const cellW = rect.width / GRID_COLS;
    const cellH = rect.height / GRID_ROWS;
    const dx = Math.round((e.clientX - dragState.startClientX) / Math.max(1, cellW));
    const dy = Math.round((e.clientY - dragState.startClientY) / Math.max(1, cellH));

    let next: WidgetPlacement;
    if (dragState.mode === 'move') {
      next = clampPlacement({
        ...dragState.origin,
        x: dragState.origin.x + dx,
        y: dragState.origin.y + dy
      });
    } else {
      const meta = getWidgetMeta(dragState.origin.type);
      const maxW = GRID_COLS - dragState.origin.x;
      const maxH = GRID_ROWS - dragState.origin.y;
      next = {
        ...dragState.origin,
        w: Math.max(meta.minW, Math.min(maxW, dragState.origin.w + dx)),
        h: Math.max(meta.minH, Math.min(maxH, dragState.origin.h + dy))
      };
    }

    const valid = !hasOverlap(activePage.widgets, next, dragState.widgetId);
    setDragState((prev) => (prev ? { ...prev, preview: next, valid } : null));
  };

  const handleDragEnd = (e: React.PointerEvent) => {
    if (!dragState) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (dragState.valid) {
      const committed = dragState.preview;
      const changed =
        committed.x !== dragState.origin.x ||
        committed.y !== dragState.origin.y ||
        committed.w !== dragState.origin.w ||
        committed.h !== dragState.origin.h;

      if (changed) {
        updatePages((prev) =>
          prev.map((p) =>
            p.id === activePage.id
              ? { ...p, widgets: p.widgets.map((w) => (w.id === committed.id ? committed : w)) }
              : p
          )
        );
      }
    }
    setDragState(null);
  };

  // Widget renderers
  const visibleDevices = audio.outputDevices.filter((d) => !d.hidden);
  const pinnedDevices = visibleDevices.filter((d) => d.pinnedOnHome);
  const tabDevices = pinnedDevices.length > 0 ? pinnedDevices : visibleDevices;
  const defaultDevice = visibleDevices.find((d) => d.isDefault) ?? visibleDevices[0];
  const homeLauncherItems = launcherItems.filter((item) => item.showOnHome);
  const displayLauncherItems = homeLauncherItems.length > 0 ? homeLauncherItems : launcherItems.slice(0, 6);

  const renderWidgetContent = (item: WidgetPlacement, pxW: number, pxH: number, isPreview = false) => {
    const effW = pxW > 0 ? pxW : item.w * 95;
    const effH = pxH > 0 ? pxH : item.h * 105;

    switch (item.type) {
      case 'audio': {
        const isShortHorizontal = item.h <= 2 || effH < 255;
        // Compute safe fader count from real pixel width (~86px per comfortable vertical fader so value+mute never clip!)
        const verticalMaxCols = Math.max(2, Math.min(8, Math.floor((effW - 18) / 86)));
        const hCols = effW >= 680 ? 3 : effW >= 420 ? 2 : 1;
        const appSlots = isShortHorizontal
          ? Math.max(1, Math.min(6, hCols * 2 - (defaultDevice ? 1 : 0)))
          : Math.max(1, verticalMaxCols - (defaultDevice ? 1 : 0));
        const featuredSessions = audio.sessions.slice(0, appSlots);
        const extraSessionsCount = Math.max(0, audio.sessions.length - appSlots);
        const totalCols = (defaultDevice ? 1 : 0) + featuredSessions.length;
        const showFooterMic = !isShortHorizontal && effH >= 325;
        const showMoreLink = extraSessionsCount > 0 && effH >= 400;

        return (
          <section className="card" style={{ height: '100%', padding: isShortHorizontal ? '9px 11px' : undefined }}>
            <div className="card-header" style={isShortHorizontal ? { marginBottom: 6 } : undefined}>
              <div className="card-title">
                <Volume2 size={15} color="var(--text-secondary)" />
                <span>オーディオ</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {!showFooterMic && (
                  <button
                    className={`card-link-btn ${audio.microphone.muted ? 'danger-chip' : ''}`}
                    onClick={() => onSetMicMute(!audio.microphone.muted)}
                    disabled={!audio.microphone.available}
                    title="PC マイクミュート切替"
                    style={
                      audio.microphone.muted
                        ? { color: 'var(--danger)', borderColor: 'rgba(239,68,68,0.4)' }
                        : { color: 'var(--text-primary)' }
                    }
                  >
                    {audio.microphone.muted ? <MicOff size={13} /> : <Mic size={13} />}
                    {effW >= 290 && <span>{audio.microphone.muted ? 'マイクOFF' : 'マイクON'}</span>}
                  </button>
                )}
                <button className="card-link-btn" onClick={() => onNavigate('audio')}>
                  {effW >= 230 && <span>詳細</span>}
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>

            {(!isShortHorizontal || effW >= 380) && (
              <div className="segmented-control fluid" style={isShortHorizontal ? { marginBottom: 6 } : undefined}>
                {tabDevices.map((dev) => (
                  <button
                    key={dev.id}
                    className={`segmented-item ${dev.isDefault ? 'active' : ''}`}
                    onClick={() => onSetDefaultDevice(dev.id)}
                    title={dev.name}
                  >
                    {dev.displayName}
                  </button>
                ))}
                {tabDevices.length === 0 && (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', padding: '2px 8px' }}>出力デバイスなし</span>
                )}
              </div>
            )}

            {isShortHorizontal ? (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  display: 'grid',
                  gridTemplateColumns: `repeat(${hCols}, minmax(0, 1fr))`,
                  alignContent: 'start',
                  gap: 6
                }}
              >
                {defaultDevice && (
                  <div className="audio-h-row highlighted">
                    <button
                      className={`dc-mini-icon-btn ${defaultDevice.muted ? 'leave' : ''}`}
                      onClick={() => onSetDeviceMute(defaultDevice.id, !defaultDevice.muted)}
                      title="ミュート切替"
                    >
                      {defaultDevice.muted ? <VolumeX size={13} /> : <Volume2 size={13} color="var(--accent-primary)" />}
                    </button>
                    <span className="audio-h-name" title={defaultDevice.displayName}>
                      {defaultDevice.displayName}
                    </span>
                    <input
                      id={`home-audio-dev-${defaultDevice.id}`}
                      name={`home-audio-dev-${defaultDevice.id}`}
                      type="range"
                      min={0}
                      max={100}
                      value={defaultDevice.volume}
                      aria-label={`${defaultDevice.displayName} 音量`}
                      onChange={(e) => onSetDeviceVolume(defaultDevice.id, Number(e.target.value), true)}
                      className="dc-vol-range"
                    />
                    <span className="audio-h-val">{defaultDevice.volume}%</span>
                  </div>
                )}

                {featuredSessions.map((session) => (
                  <div key={session.key} className="audio-h-row">
                    <button
                      className={`dc-mini-icon-btn ${session.muted ? 'leave' : ''}`}
                      onClick={() => onSetSessionMute(session.key, !session.muted)}
                      title="ミュート切替"
                    >
                      {session.muted ? (
                        <VolumeX size={13} />
                      ) : session.iconUrl ? (
                        <img src={session.iconUrl} alt="" style={{ width: 15, height: 15, borderRadius: 3 }} />
                      ) : (
                        <Volume2 size={13} />
                      )}
                    </button>
                    <span className="audio-h-name" title={session.displayName}>
                      {session.displayName}
                    </span>
                    <input
                      id={`home-audio-ses-${session.key}`}
                      name={`home-audio-ses-${session.key}`}
                      type="range"
                      min={0}
                      max={100}
                      value={session.volume}
                      aria-label={`${session.displayName} 音量`}
                      onChange={(e) => onSetSessionVolume(session.key, Number(e.target.value), true)}
                      className="dc-vol-range"
                    />
                    <span className="audio-h-val">{session.volume}%</span>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div
                  className="home-faders-row"
                  style={{ gridTemplateColumns: `repeat(${Math.max(1, totalCols)}, minmax(0, 1fr))` }}
                >
                  {defaultDevice && (
                    <VerticalFader
                      label={defaultDevice.displayName}
                      value={defaultDevice.volume}
                      muted={defaultDevice.muted}
                      meterKey={`dev:${defaultDevice.id}`}
                      highlighted
                      hideHeaderLabel
                      onChange={(v, commit) => onSetDeviceVolume(defaultDevice.id, v, commit)}
                      onToggleMute={() => onSetDeviceMute(defaultDevice.id, !defaultDevice.muted)}
                    />
                  )}

                  {featuredSessions.map((session) => (
                    <VerticalFader
                      key={session.key}
                      label={session.displayName}
                      value={session.volume}
                      muted={session.muted}
                      meterKey={`app:${session.key}`}
                      iconUrl={session.iconUrl}
                      hideHeaderLabel
                      onChange={(v, commit) => onSetSessionVolume(session.key, v, commit)}
                      onToggleMute={() => onSetSessionMute(session.key, !session.muted)}
                    />
                  ))}
                </div>

                {showMoreLink && (
                  <button className="more-apps-link" onClick={() => onNavigate('audio')}>
                    ほかに {extraSessionsCount} 個のアプリ → <span>オーディオへ</span>
                  </button>
                )}

                {showFooterMic && (
                  <button
                    className={`mic-quick-bar ${audio.microphone.muted ? 'muted' : ''}`}
                    style={{ height: 36, marginTop: 6 }}
                    onClick={() => onSetMicMute(!audio.microphone.muted)}
                    disabled={!audio.microphone.available}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600 }}>
                      {audio.microphone.muted ? (
                        <MicOff size={14} color="var(--danger)" />
                      ) : (
                        <Mic size={14} color="var(--text-secondary)" />
                      )}
                      <span>PC マイク</span>
                    </div>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: !audio.microphone.available
                          ? 'var(--text-muted)'
                          : audio.microphone.muted
                            ? 'var(--danger)'
                            : 'var(--text-primary)'
                      }}
                    >
                      {!audio.microphone.available ? '未接続' : audio.microphone.muted ? 'ミュート' : 'オン'}
                    </span>
                  </button>
                )}
              </>
            )}
          </section>
        );
      }

      case 'clock': {
        const isTiny = item.h <= 1 || effH < 115;
        const isHorizontal = isTiny && effW >= 245;
        const showSeconds = (isTiny && effW >= 370) || (!isTiny && effW >= 310 && effH >= 155);
        const clockFontSize = Math.round(
          Math.max(
            18,
            Math.min(
              136,
              isHorizontal
                ? Math.min(effH * 0.44, effW * 0.145)
                : Math.min(effW * (showSeconds ? 0.145 : 0.21), effH * 0.36)
            )
          )
        );
        const dateFontSize = Math.round(Math.max(10, Math.min(28, clockFontSize * 0.24)));
        return (
          <div
            className="card clock-card"
            style={{
              height: '100%',
              padding: isTiny ? '6px 10px' : undefined,
              flexDirection: isHorizontal ? 'row' : 'column',
              gap: isHorizontal ? 12 : 2
            }}
          >
            <div className="clock-big" style={{ fontSize: clockFontSize }}>
              {showSeconds ? timeWithSeconds : timeText}
            </div>
            <div
              className="clock-date"
              style={{
                marginTop: isHorizontal ? 0 : 2,
                fontSize: dateFontSize
              }}
            >
              {dateText}
            </div>
          </div>
        );
      }

      case 'pc-status':
        return (
          <PcStatusWidget
            system={system}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            variant={item.variant}
            onChangeVariant={(next) => handleChangeWidgetVariant(item.id, next)}
            onOpenDetail={() => onNavigate('system')}
          />
        );

      case 'net':
        return (
          <NetWidget
            system={system}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            onOpenDetail={() => !isPreview && onNavigate('system')}
          />
        );

      case 'monitors':
        return (
          <MonitorWidget
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            preview={isPreview}
            onToast={onToast}
          />
        );

      case 'media':
        return (
          <MediaWidget
            media={media}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            onAction={onMediaAction}
          />
        );

      case 'launcher': {
        const isOneRow = item.h <= 1 || effH < 118;
        const squareCols = isOneRow
          ? Math.max(1, displayLauncherItems.length)
          : Math.max(2, Math.min(10, Math.floor((effW - 14) / 58)));
        const estCellW = (effW - 22) / squareCols;
        const compactIcon = isOneRow || estCellW < 68;

        return (
          <section className="card" style={isOneRow ? { height: '100%', padding: '7px 9px' } : { height: '100%' }}>
            {!isOneRow && (
              <div className="card-header" style={{ marginBottom: 8 }}>
                <div className="card-title">
                  <Gamepad2 size={15} color="var(--text-secondary)" />
                  <span>アプリ起動</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {effW >= 380 && (
                    <button className="card-link-btn" onClick={() => onNavigate('windows')}>
                      <AppWindow size={13} />
                      <span>ウィンドウ</span>
                    </button>
                  )}
                  <button className="card-link-btn" onClick={() => onNavigate('launcher')}>
                    {effW >= 240 && <span>一覧</span>}
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}

            <div
              className={isOneRow ? 'launcher-grid-onerow' : 'launcher-grid-squares'}
              style={
                !isOneRow
                  ? { gridTemplateColumns: `repeat(${squareCols}, minmax(0, 1fr))` }
                  : undefined
              }
            >
              {displayLauncherItems.map((lItem) => (
                <LauncherTile
                  key={lItem.id}
                  item={lItem}
                  compact={compactIcon}
                  onLaunch={onLaunchApp}
                />
              ))}
              {displayLauncherItems.length === 0 && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <EmptyState icon={<LayoutGrid size={22} />} text="「一覧」からアプリやURLを追加できます" compact />
                </div>
              )}
            </div>
          </section>
        );
      }

      case 'discord': {
        const isOneRow = item.h <= 1 || effH < 125;
        return (
          <section className="card" style={isOneRow ? { height: '100%', padding: '6px 8px' } : { height: '100%' }}>
            {!isOneRow && (
              <div className="card-header" style={{ marginBottom: 6 }}>
                <div className="card-title">
                  <MicOff size={15} color="var(--text-secondary)" />
                  <span>Discord &amp; PTB</span>
                </div>
                <button className="card-link-btn" onClick={() => onNavigate('discord')}>
                  {effW >= 290 && <span>VC詳細・音量</span>}
                  <ChevronRight size={13} />
                </button>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0 }}>
              <DiscordDualStrip
                discord={discord}
                favoriteChannels={favoriteChannels}
                gridW={item.w}
                gridH={item.h}
                pxW={pxW}
                pxH={pxH}
                onAction={onDiscordAction}
                onUserVoice={onDiscordUserVoice}
                onJoinVc={onJoinDiscordVc}
                onLeaveVc={onLeaveDiscordVc}
                onAddFavoriteVc={onAddFavoriteVc}
                onOpenSettings={() => onNavigate('settings')}
              />
            </div>
          </section>
        );
      }

      case 'obs':
        return (
          <ObsWidget
            obs={obs}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            onToggleReplay={onToggleReplay}
            onSaveClip={onSaveClip}
            onToggleRecord={onToggleRecord}
          />
        );

      case 'windows-quick':
        return (
          <WindowsQuickWidget
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            preview={isPreview}
            onNavigate={onNavigate}
            onToast={onToast}
          />
        );

      case 'calendar':
        return (
          <CalendarWidget
            calendar={calendar}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            variant={item.variant}
            onChangeVariant={(next) => handleChangeWidgetVariant(item.id, next)}
            onRefresh={onRefreshCalendar}
            onNavigate={onNavigate}
          />
        );

      case 'timer':
        return (
          <TimerWidget
            timers={timers}
            gridW={item.w}
            gridH={item.h}
            pxW={pxW}
            pxH={pxH}
            preview={isPreview}
            onCreateTimer={onCreateTimer}
            onToggleTimer={onToggleTimer}
            onResetTimer={onResetTimer}
            onAddSeconds={onAddTimerSeconds}
            onDeleteTimer={onDeleteTimer}
            onRecordLap={onRecordTimerLap}
            onSkipPhase={onSkipTimerPhase}
            onDismissTimer={onDismissTimer}
            onNavigate={onNavigate}
          />
        );

      case 'game-hub':
        return (
          <section className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <GameHubWidget
              variant={item.variant ?? 'rust'}
              preview={isPreview}
              onSaveClip={onSaveClip}
              onNavigate={onNavigate}
              onToast={onToast}
            />
          </section>
        );

      case 'rust-map':
        return (
          <section className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <RustLiveMapWidget preview={isPreview} compact onNavigate={onNavigate} />
          </section>
        );

      case 'rust-events':
        return (
          <section className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <RustEventsWidget preview={isPreview} onNavigate={onNavigate} />
          </section>
        );

      case 'rust-enemies':
      case 'rust-timers':
      case 'rust-plus':
      case 'valorant-stats':
      case 'apex-hub':
      case 'minecraft-hub':
      case 'playtime':
        return (
          <section className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <GameHubWidget
              kind={item.type}
              preview={isPreview}
              onSaveClip={onSaveClip}
              onNavigate={onNavigate}
              onToast={onToast}
            />
          </section>
        );

      case 'custom': {
        const cfg: CustomWidgetConfig = item.customConfig ?? {
          mode: 'blocks',
          title: item.title || 'オリジナルウィジェット',
          showHeader: true,
          columns: 2,
          accentColor: item.accentColor || '#3b82f6',
          blocks: [
            { id: 'p1', kind: 'metric', colSpan: 1, label: 'CPU', metricSource: 'cpu', metricStyle: 'bar', color: '#3b82f6' },
            { id: 'p2', kind: 'metric', colSpan: 1, label: 'GPU', metricSource: 'gpu', metricStyle: 'bar', color: '#10b981' },
            { id: 'p3', kind: 'toggle', colSpan: 2, label: 'OBS 録画（自動起動）', toggleTarget: 'obs-record', color: '#ef4444' }
          ]
        };
        return (
          <CustomWidget
            widgetId={item.id}
            pluginId={item.pluginId}
            config={cfg}
            timeText={timeText}
            dateText={dateText}
            audio={audio}
            system={system}
            media={media}
            obs={obs}
            discord={discord}
            onSetDeviceVolume={onSetDeviceVolume}
            onSetMicMute={onSetMicMute}
            onSetSessionVolume={onSetSessionVolume}
            onDiscordAction={onDiscordAction}
            onMediaAction={onMediaAction}
            onToggleReplay={onToggleReplay}
            onSaveClip={onSaveClip}
            onToggleRecord={onToggleRecord}
            onUpdateConfig={
              isPreview
                ? undefined
                : (nextCfg) => {
                    const nextPages = pages.map((p) =>
                      p.id === activePageId
                        ? { ...p, widgets: p.widgets.map((w) => (w.id === item.id ? { ...w, customConfig: nextCfg } : w)) }
                        : p
                    );
                    onSaveHomeLayout(nextPages);
                  }
            }
            onToast={onToast}
          />
        );
      }
    }
  };

  return (
    <div className="home-board-shell">
      {/* 12x6 Interactive Widget Grid */}
      <div ref={gridRef} className={`home-board-grid ${editMode ? 'editing' : ''}`}>
        {editMode && (
          <div className="home-grid-guide" aria-hidden="true">
            {Array.from({ length: GRID_COLS * GRID_ROWS }).map((_, idx) => (
              <div key={idx} className="home-grid-guide-cell" />
            ))}
          </div>
        )}

        {/* Ghost Drop/Resize Preview */}
        {dragState && (
          <div
            className={`widget-ghost-box ${dragState.valid ? 'valid' : 'invalid'}`}
            style={{
              gridColumn: `${dragState.preview.x + 1} / span ${dragState.preview.w}`,
              gridRow: `${dragState.preview.y + 1} / span ${dragState.preview.h}`
            }}
          />
        )}

        {activePage.widgets.map((widget) => {
          const isBeingDragged = dragState?.widgetId === widget.id;
          const displayRect = isBeingDragged && dragState.valid ? dragState.preview : widget;
          const meta = getWidgetMeta(widget.type);

          return (
            <div
              key={widget.id}
              className={`home-widget-slot ${editMode ? 'editing' : ''} ${isBeingDragged ? 'dragging' : ''}`}
              style={{
                gridColumn: `${displayRect.x + 1} / span ${displayRect.w}`,
                gridRow: `${displayRect.y + 1} / span ${displayRect.h}`
              }}
            >
              <WidgetSizeBox>
                {({ pxW, pxH }) => renderWidgetContent(displayRect, pxW, pxH)}
              </WidgetSizeBox>

              {editMode && (
                <div
                  className="widget-edit-overlay"
                  onPointerDown={(e) => beginDrag(e, widget, 'move')}
                  onPointerMove={handleDragMove}
                  onPointerUp={handleDragEnd}
                  onPointerCancel={handleDragEnd}
                >
                  <div className="widget-edit-toolbar" onPointerDown={(e) => e.stopPropagation()}>
                    <div
                      className="widget-drag-pill"
                      onPointerDown={(e) => beginDrag(e, widget, 'move')}
                      onPointerMove={handleDragMove}
                      onPointerUp={handleDragEnd}
                      onPointerCancel={handleDragEnd}
                    >
                      <GripHorizontal size={14} />
                      <span>{meta.title}</span>
                      <span className="widget-size-tag">
                        {displayRect.w}×{displayRect.h}
                      </span>
                    </div>

                    <div className="widget-edit-actions">
                      {widget.type === 'pc-status' && (
                        <select
                          aria-label="PCの状態レイアウト"
                          className="widget-page-move-select"
                          style={displayRect.w <= 2 ? { maxWidth: 82 } : undefined}
                          value={widget.variant ?? 'rings'}
                          onChange={(e) => handleChangeWidgetVariant(widget.id, e.target.value)}
                        >
                          {PC_STATUS_VARIANTS.map((v) => (
                            <option key={v.id} value={v.id}>
                              {displayRect.w <= 2 ? v.label : `表示: ${v.label}`}
                            </option>
                          ))}
                        </select>
                      )}
                      {widget.type === 'calendar' && (
                        <select
                          aria-label="カレンダーレイアウト"
                          className="widget-page-move-select"
                          style={displayRect.w <= 2 ? { maxWidth: 82 } : undefined}
                          value={widget.variant ?? 'agenda'}
                          onChange={(e) => handleChangeWidgetVariant(widget.id, e.target.value)}
                        >
                          {CALENDAR_VARIANTS.map((v) => (
                            <option key={v.id} value={v.id}>
                              {displayRect.w <= 2 ? v.label : `表示: ${v.label}`}
                            </option>
                          ))}
                        </select>
                      )}
                      {widget.type === 'game-hub' && (
                        <select
                          aria-label="ゲームハブ表示ゲーム"
                          className="widget-page-move-select"
                          style={displayRect.w <= 2 ? { maxWidth: 82 } : undefined}
                          value={widget.variant ?? 'rust'}
                          onChange={(e) => handleChangeWidgetVariant(widget.id, e.target.value)}
                        >
                          {GAME_HUB_VARIANTS.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {widget.type === 'custom' && (
                        <button
                          type="button"
                          className="widget-page-move-select"
                          style={{ cursor: 'pointer', padding: '2px 8px', fontWeight: 700 }}
                          onClick={() =>
                            setBuilderState({
                              open: true,
                              editingWidgetId: widget.id,
                              initialConfig: widget.customConfig ?? null
                            })
                          }
                          title="このカスタムウィジェットを編集"
                        >
                          編集
                        </button>
                      )}
                      {pages.length > 1 && (
                        <select
                          aria-label="別ページへ移動"
                          className="widget-page-move-select"
                          style={displayRect.w <= 2 ? { maxWidth: 86 } : undefined}
                          value={activePage.id}
                          onChange={(e) => handleMoveWidgetToPage(widget, e.target.value)}
                        >
                          {pages.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.id === activePage.id ? (displayRect.w <= 2 ? '移動…' : 'ページ移動…') : `→ ${p.name}`}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        className="widget-del-btn"
                        onClick={() => handleRemoveWidget(widget.id)}
                        title="このウィジェットを削除"
                        aria-label={`${meta.title} を削除`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="widget-edit-hint">ドラッグで移動 ／ 右下でサイズ変更</div>

                  <div
                    className="widget-resize-handle"
                    title="ドラッグしてサイズ変更"
                    onPointerDown={(e) => beginDrag(e, widget, 'resize')}
                    onPointerMove={handleDragMove}
                    onPointerUp={handleDragEnd}
                    onPointerCancel={handleDragEnd}
                  />
                </div>
              )}
            </div>
          );
        })}

        {activePage.widgets.length === 0 && (
          <div className="home-empty-page">
            <p style={{ margin: '0 0 10px', color: 'var(--text-secondary)', fontSize: 14 }}>
              このページにはまだウィジェットがありません
            </p>
            <button
              className="btn btn-primary"
              onClick={() => {
                setEditMode(true);
                setPickerOpen(true);
              }}
            >
              <Plus size={15} />
              <span>ウィジェットを追加</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Page Switcher & Layout Edit Bar */}
      <div className="home-page-bar">
        <div className="home-page-tabs">
          {pages.map((p) => {
            const isActive = p.id === activePage.id;
            if (isActive && renamingPageId === p.id) {
              return (
                <form
                  key={p.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitRename();
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <input
                    autoFocus
                    className="text-input"
                    style={{ height: 28, width: 120, fontSize: 12, padding: '0 8px' }}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitRename}
                  />
                </form>
              );
            }

            return (
              <button
                key={p.id}
                className={`home-page-tab ${isActive ? 'active' : ''}`}
                onClick={() => setActivePageId(p.id)}
              >
                <span>{p.name}</span>
                {editMode && isActive && (
                  <span
                    className="page-rename-icon"
                    title="ページ名を変更"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingPageId(p.id);
                      setRenameDraft(p.name);
                    }}
                  >
                    <Pencil size={11} />
                  </span>
                )}
              </button>
            );
          })}

          {editMode && (
            <button className="home-page-tab add-tab" onClick={handleAddPage}>
              <Plus size={13} />
              <span>ページ追加</span>
            </button>
          )}
        </div>

        <div className="home-page-actions">
          {editMode && (
            <>
              <button className="home-bar-btn primary" onClick={() => setPickerOpen(true)}>
                <Plus size={13} />
                <span>ウィジェット追加</span>
              </button>
              {pages.length > 1 && (
                <button className="home-bar-btn danger" onClick={handleDeleteActivePage} title="現在のページを削除">
                  <Trash2 size={13} />
                  <span>ページ削除</span>
                </button>
              )}
              <button className="home-bar-btn" onClick={handleResetLayout} title="初期配置に戻す">
                <RotateCcw size={13} />
                <span>初期化</span>
              </button>
            </>
          )}

          <button
            className={`home-bar-btn ${editMode ? 'done' : ''}`}
            onClick={() => setEditMode((v) => !v)}
          >
            {editMode ? <Check size={14} /> : <LayoutGrid size={14} />}
            <span>{editMode ? '編集完了' : 'レイアウト編集'}</span>
          </button>
        </div>
      </div>

      {/* Live Visual Widget Gallery Modal */}
      {pickerOpen && (
        <div className="overlay-backdrop" onClick={() => setPickerOpen(false)}>
          <div
            className="modal-card"
            style={{
              width: 'min(1040px, 95vw)',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column',
              padding: 18
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexShrink: 0 }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 900 }}>
                  「{activePage.name}」にウィジェットを追加
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  実際の表示プレビューを見ながら選んでタップで追加できます（レイアウト切替対応ウィジェットはここでスタイルも選択可能）
                </div>
              </div>
              <button className="icon-btn" onClick={() => setPickerOpen(false)} aria-label="閉じる">
                <X size={18} />
              </button>
            </div>

            {/* Custom Widget Builder & Installed Plugins Bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(59, 130, 246, 0.1)',
                border: '1px solid rgba(59, 130, 246, 0.3)',
                marginBottom: 12,
                flexShrink: 0
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-primary)' }}>
                  オリジナル拡張ウィジェットを作成（ブロック合成 / HTML・CSS・JS + SDK）
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  外部 API データ表示・PowerShell コマンド実行・マクロ・独自コードを自由に組み合わせて追加できます
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 36, fontSize: 12.5 }}
                onClick={() => {
                  setPickerOpen(false);
                  setBuilderState({ open: true, editingWidgetId: null, initialConfig: null });
                }}
              >
                <Plus size={14} />
                <span>新規ウィジェットを作成</span>
              </button>
            </div>

            {plugins.length > 0 && (
              <div style={{ marginBottom: 12, flexShrink: 0 }}>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  インストール済みプラグイン（data/plugins/）
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {plugins.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      className="btn btn-secondary"
                      style={{ height: 34, fontSize: 12 }}
                      onClick={() => handleAddPluginWidget(pl)}
                    >
                      <Plus size={12} />
                      <span>{pl.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                gap: 14,
                paddingRight: 4
              }}
            >
              {WIDGET_CATALOG.map((meta) => {
                const variants =
                  meta.type === 'calendar'
                    ? CALENDAR_VARIANTS
                    : meta.type === 'pc-status'
                      ? PC_STATUS_VARIANTS
                      : meta.type === 'game-hub'
                        ? GAME_HUB_VARIANTS
                        : null;
                const chosenVariant = variants ? pickerVariants[meta.type] ?? variants[0].id : undefined;

                // Virtual dimensions scaled crisply into the preview stage
                const previewW = meta.type === 'calendar' && chosenVariant === 'split' ? 5 : meta.defaultW;
                const previewH = meta.defaultH;
                const virtualW = Math.max(290, previewW * 96);
                const virtualH = Math.max(168, previewH * 102);
                const stageW = 276;
                const stageH = 158;
                const scale = Math.min(stageW / virtualW, stageH / virtualH);
                const scaledW = Math.round(virtualW * scale);
                const scaledH = Math.round(virtualH * scale);

                const previewPlacement: WidgetPlacement = {
                  id: `preview-${meta.type}-${chosenVariant ?? 'default'}`,
                  type: meta.type,
                  x: 0,
                  y: 0,
                  w: previewW,
                  h: previewH,
                  variant: chosenVariant ?? null
                };

                return (
                  <div
                    key={meta.type}
                    style={{
                      borderRadius: 16,
                      background: 'rgba(15, 23, 42, 0.72)',
                      border: '1px solid rgba(148, 163, 184, 0.18)',
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      transition: 'border-color 0.16s ease'
                    }}
                  >
                    {/* Live Scaled Widget Stage (clickable to add — non-nested div avoids invalid button-in-button DOM) */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => handleAddWidget(meta.type, chosenVariant)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleAddWidget(meta.type, chosenVariant);
                        }
                      }}
                      aria-label={`${meta.title} を追加`}
                      style={{
                        width: '100%',
                        height: stageH + 14,
                        borderRadius: 12,
                        background:
                          'radial-gradient(circle at 50% 0%, rgba(56,189,248,0.12), rgba(2,6,23,0.78) 72%)',
                        border: '1px solid rgba(255,255,255,0.08)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                        position: 'relative',
                        cursor: 'pointer',
                        padding: 0
                      }}
                    >
                      <div
                        aria-hidden="true"
                        style={{
                          width: scaledW,
                          height: scaledH,
                          position: 'relative',
                          overflow: 'hidden',
                          borderRadius: 10,
                          boxShadow: '0 8px 22px rgba(0,0,0,0.45)',
                          pointerEvents: 'none'
                        }}
                      >
                        <div
                          style={{
                            width: virtualW,
                            height: virtualH,
                            transform: `scale(${scale})`,
                            transformOrigin: 'top left'
                          }}
                        >
                          {renderWidgetContent(previewPlacement, virtualW, virtualH, true)}
                        </div>
                      </div>
                    </div>

                    {/* Variant Switcher Pills (Calendar & PC Status) */}
                    {variants && (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {variants.map((v) => {
                          const active = chosenVariant === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() =>
                                setPickerVariants((prev) => ({
                                  ...prev,
                                  [meta.type]: v.id
                                }))
                              }
                              style={{
                                height: 24,
                                padding: '0 9px',
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: active
                                  ? '1px solid rgba(56,189,248,0.85)'
                                  : '1px solid rgba(255,255,255,0.12)',
                                background: active ? 'rgba(56,189,248,0.24)' : 'rgba(255,255,255,0.05)',
                                color: active ? '#e0f2fe' : 'var(--text-secondary)'
                              }}
                            >
                              {v.label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Card Meta + Add Button */}
                    <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 14, fontWeight: 800, color: '#f8fafc' }}>{meta.title}</span>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              color: '#38bdf8',
                              padding: '1px 6px',
                              borderRadius: 6,
                              background: 'rgba(56,189,248,0.14)'
                            }}
                          >
                            {meta.defaultW}×{meta.defaultH}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            marginTop: 2,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {meta.description}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 32, padding: '0 12px', fontSize: 12, flexShrink: 0 }}
                        onClick={() => {
                          if (meta.type === 'custom') {
                            setPickerOpen(false);
                            setBuilderState({ open: true, editingWidgetId: null, initialConfig: null });
                          } else {
                            handleAddWidget(meta.type, chosenVariant);
                          }
                        }}
                      >
                        <Plus size={13} />
                        <span>{meta.type === 'custom' ? '作成' : '追加'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <CustomWidgetBuilderModal
        key={builderState.editingWidgetId || (builderState.open ? 'new-open' : 'closed')}
        open={builderState.open}
        initialConfig={builderState.initialConfig}
        timeText={timeText}
        dateText={dateText}
        audio={audio}
        system={system}
        media={media}
        obs={obs}
        discord={discord}
        onSetDeviceVolume={onSetDeviceVolume}
        onSetMicMute={onSetMicMute}
        onSetSessionVolume={onSetSessionVolume}
        onDiscordAction={onDiscordAction}
        onMediaAction={onMediaAction}
        onToggleReplay={onToggleReplay}
        onSaveClip={onSaveClip}
        onToggleRecord={onToggleRecord}
        onClose={() => setBuilderState({ open: false, editingWidgetId: null, initialConfig: null })}
        onSaveWidget={handleSaveCustomWidget}
        onSavedPlugin={() => void loadPlugins()}
        onToast={onToast}
      />
    </div>
  );
};
