import React, { useEffect, useState } from 'react';
import { Coffee, Gamepad2, History, Menu, Moon, Power, Repeat, Sparkles, Sun, Timer } from 'lucide-react';
import type { AfkState, GameState, ObsSnapshot, PageId, TimerSnapshot } from '../types/protocol';
import { formatTimerSeconds, getLiveTimerSeconds } from '../utils/timerFormat';

const PAGE_TITLES: Record<PageId, string> = {
  home: 'ホーム',
  gamehub: 'ゲームハブ',
  audio: 'オーディオ',
  discord: 'Discord VC',
  windows: 'ウィンドウ',
  launcher: 'アプリ起動',
  system: 'PCの状態',
  calendar: 'カレンダー',
  timer: 'タイマー',
  presets: 'プリセット',
  settings: '設定'
};

interface TopBarProps {
  page: PageId;
  timeText: string;
  dateText: string;
  connected: boolean;
  wakeEnabled: boolean;
  obs: ObsSnapshot;
  game: GameState;
  afk: AfkState;
  timers: TimerSnapshot;
  onNavigate: (page: PageId) => void;
  onOpenDrawer: () => void;
  onToggleWake: () => void;
  onToggleAfk: () => void;
  onSaveClip: () => void;
  onToggleReplay: () => void;
  onToggleRecord: () => void;
  onOpenPower: () => void;
  themeMode: 'dark' | 'light';
  onToggleTheme: () => void;
  showSetupPill?: boolean;
  onOpenSetupWizard?: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TopBar: React.FC<TopBarProps> = ({
  page,
  timeText,
  dateText,
  connected,
  wakeEnabled,
  obs,
  game,
  afk,
  timers,
  onNavigate,
  onOpenDrawer,
  onToggleWake,
  onToggleAfk,
  onSaveClip,
  onToggleReplay,
  onToggleRecord,
  onOpenPower,
  themeMode,
  onToggleTheme,
  showSetupPill,
  onOpenSetupWizard
}) => {
  const [liveDurationMs, setLiveDurationMs] = useState(obs.recordDurationMs);
  const [afkElapsedSec, setAfkElapsedSec] = useState(0);
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());

  const primaryTimer =
    timers.timers.find((t) => t.finished) ??
    timers.timers.find((t) => t.running) ??
    null;

  useEffect(() => {
    if (!timers.timers.some((t) => t.running)) return;
    setTimerNowMs(Date.now());
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [timers.timers]);

  useEffect(() => {
    if (!afk.active || !afk.startedAtUtc) {
      setAfkElapsedSec(0);
      return;
    }
    const startMs = new Date(afk.startedAtUtc).getTime();
    const tick = () => setAfkElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [afk.active, afk.startedAtUtc]);

  useEffect(() => {
    setLiveDurationMs(obs.recordDurationMs);
    if (!obs.recording || obs.recordPaused) return;
    const base = obs.recordDurationMs;
    const start = Date.now();
    const id = window.setInterval(() => {
      setLiveDurationMs(base + (Date.now() - start));
    }, 500);
    return () => window.clearInterval(id);
  }, [obs.recording, obs.recordPaused, obs.recordDurationMs]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="icon-btn" onClick={onOpenDrawer} aria-label="メニューを開く">
          <Menu size={21} />
        </button>
        <span className="page-title">{PAGE_TITLES[page]}</span>

        {game.isPlaying && game.gameName && (
          <div className="game-playing-pill" title={`検知プロセス: ${game.processName ?? ''}`} style={{ minWidth: 0, overflow: 'hidden' }}>
            <Gamepad2 size={14} style={{ flexShrink: 0 }} />
            <span className="game-playing-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{game.gameName}</span>
          </div>
        )}
      </div>

      {page !== 'home' && (
        <div className="topbar-clock">
          <span className="topbar-clock-time">{timeText}</span>
          <span className="topbar-clock-date">{dateText}</span>
        </div>
      )}

      <div className="topbar-right">
        {primaryTimer && (
          <button
            className={`header-pill ${primaryTimer.finished ? 'rec-active' : ''}`}
            style={
              primaryTimer.finished
                ? undefined
                : {
                    borderColor: `${primaryTimer.color}66`,
                    background: `${primaryTimer.color}1e`,
                    color: '#f8fafc'
                  }
            }
            onClick={() => onNavigate('timer')}
            title={`タイマー: ${primaryTimer.label}（タップでタイマー画面へ）`}
          >
            <Timer size={14} color={primaryTimer.finished ? '#fb7185' : primaryTimer.color} />
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
              {primaryTimer.finished
                ? `終了 ${primaryTimer.label}`
                : formatTimerSeconds(getLiveTimerSeconds(primaryTimer, timerNowMs))}
            </span>
          </button>
        )}

        <button
          className={`header-pill ${afk.active ? 'afk-active' : ''}`}
          onClick={onToggleAfk}
          title={afk.active ? '離席モードを解除して元の状態へ復帰' : '離席モードON（マイク・Discord一括ミュート）'}
        >
          <Coffee size={14} />
          <span>{afk.active ? `離席中 ${formatDuration(afkElapsedSec * 1000)}` : '離席'}</span>
        </button>

        <button
          className={`header-pill ${obs.replayBufferActive ? 'replay-active' : ''} ${!obs.connected ? 'obs-offline' : ''}`}
          onClick={onToggleReplay}
          title={obs.connected ? 'OBSリプレイバッファをワンタップON/OFF' : 'OBS未接続'}
        >
          <Repeat size={14} />
          <span>{obs.replayBufferActive ? 'リプレイON' : 'リプレイ'}</span>
        </button>

        <button
          className={`header-pill ${!obs.connected ? 'obs-offline' : ''}`}
          onClick={onSaveClip}
          title={obs.connected ? 'OBSリプレイバッファからクリップを保存' : 'OBS未接続'}
        >
          <History size={15} />
          <span>クリップ</span>
        </button>

        <button
          className={`header-pill ${obs.recording ? 'rec-active' : ''} ${!obs.connected ? 'obs-offline' : ''}`}
          onClick={onToggleRecord}
          title={obs.connected ? 'OBS録画を開始/停止' : 'OBS未接続'}
        >
          <span className={`dot dot-red ${obs.recording ? 'dot-pulse' : ''}`} />
          <span>{obs.recording ? `録画 ${formatDuration(liveDurationMs)}` : '録画'}</span>
        </button>

        <span className="topbar-divider" aria-hidden="true" />

        <button
          className={`header-pill ${wakeEnabled ? 'wake-active' : ''}`}
          onClick={onToggleWake}
          title="画面のスリープ抑止を切り替え"
        >
          {wakeEnabled && (
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '9999px',
                background: '#F59E0B',
                boxShadow: '0 0 8px #F59E0B',
                flexShrink: 0
              }}
              aria-hidden="true"
            />
          )}
          <Sun size={14} color={wakeEnabled ? 'var(--text-primary)' : 'var(--text-secondary)'} />
          <span className="topbar-pill-label-opt">{wakeEnabled ? '常時ON' : '画面ON'}</span>
        </button>

        <div className="header-pill status-pill">
          <span className={`dot ${connected ? 'dot-green' : 'dot-red'}`} />
          <span className="status-pill-label">{connected ? '接続中' : '再接続'}</span>
        </div>

        <span className="topbar-divider" aria-hidden="true" />

        {showSetupPill && onOpenSetupWizard && (
          <button
            className="header-pill"
            style={{ borderColor: 'rgba(59, 130, 246, 0.5)', color: '#93c5fd' }}
            onClick={onOpenSetupWizard}
            title="iPad接続・OBS・Discord を順番に設定する"
          >
            <Sparkles size={13} />
            <span>初期設定</span>
          </button>
        )}

        <button
          className="header-pill"
          onClick={onToggleTheme}
          aria-label={themeMode === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え'}
          title={themeMode === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え'}
          style={{ padding: '0 10px' }}
        >
          {themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          <span className="topbar-pill-label-opt">{themeMode === 'dark' ? 'ライト' : 'ダーク'}</span>
        </button>

        <button className="power-btn" onClick={onOpenPower} aria-label="PC電源操作" title="PC電源操作">
          <Power size={17} />
        </button>
      </div>
    </header>
  );
};
