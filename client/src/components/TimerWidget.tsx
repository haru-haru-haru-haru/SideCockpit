import React, { useEffect, useState } from 'react';
import { BellOff, Pause, Play, Plus, RotateCcw, SlidersHorizontal, Timer } from 'lucide-react';
import type { CreateTimerOptions, PageId, TimerMode, TimerSnapshot } from '../types/protocol';
import { getLiveTimerSeconds } from '../utils/timerFormat';
import { QuickTimerSetterModal } from './QuickTimerSetterModal';

interface TimerWidgetProps {
  timers: TimerSnapshot;
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  preview?: boolean;
  onCreateTimer: (
    label: string,
    totalSeconds: number,
    mode?: TimerMode,
    color?: string,
    options?: CreateTimerOptions
  ) => void;
  onToggleTimer: (id: string) => void;
  onResetTimer: (id: string) => void;
  onAddSeconds: (id: string, seconds: number) => void;
  onDeleteTimer?: (id: string) => void;
  onRecordLap?: (id: string) => void;
  onSkipPhase?: (id: string) => void;
  onDismissTimer: (id: string) => void;
  onNavigate: (page: PageId) => void;
}

function formatCompactClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export const TimerWidget: React.FC<TimerWidgetProps> = ({
  timers,
  gridW = 3,
  gridH = 2,
  pxW = 0,
  pxH = 0,
  preview = false,
  onCreateTimer,
  onToggleTimer,
  onResetTimer,
  onAddSeconds,
  onDeleteTimer,
  onDismissTimer,
  onNavigate
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [draftSeconds, setDraftSeconds] = useState(0);
  const [setterOpen, setSetterOpen] = useState(false);
  const hasRunning = timers.timers.some((t) => t.running);

  useEffect(() => {
    if (!hasRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  const primary =
    timers.timers.find((t) => t.finished) ??
    timers.timers.find((t) => t.running) ??
    timers.timers[0] ??
    null;

  const liveSec = primary ? getLiveTimerSeconds(primary, nowMs) : draftSeconds;
  const displayTimeText = primary?.finished ? '0:00' : formatCompactClock(liveSec);
  const progressPct =
    primary && primary.totalSeconds > 0
      ? primary.finished
        ? 100
        : Math.max(0, Math.min(100, (liveSec / primary.totalSeconds) * 100))
      : 0;

  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const isOneRow = gridH <= 1 || effH < 115;
  const isSplitDeck = !isOneRow && effW >= 410 && effH >= 195;
  const isTight = effW < 250 || effH < 185;

  const accentColor = primary?.finished
    ? '#ef4444'
    : primary?.running
      ? '#34d399'
      : primary
        ? '#f59e0b'
        : '#38bdf8';

  const statusText = primary?.finished
    ? 'TIME UP'
    : primary?.running
      ? 'RUNNING'
      : primary
        ? 'PAUSED'
        : draftSeconds > 0
          ? 'READY'
          : 'STANDBY';

  const handleAdd = (deltaSec: number) => {
    if (preview) {
      setDraftSeconds((prev) => Math.max(0, Math.min(86399, prev + deltaSec)));
      return;
    }
    if (primary) {
      onAddSeconds(primary.id, deltaSec);
    } else {
      setDraftSeconds((prev) => Math.max(0, Math.min(86399, prev + deltaSec)));
    }
  };

  const handleQuickStart = (seconds: number, label: string) => {
    if (preview) return;
    if (primary && !primary.running) {
      if (primary.finished) onDismissTimer(primary.id);
      else if (onDeleteTimer) onDeleteTimer(primary.id);
    }
    setDraftSeconds(0);
    onCreateTimer(label, seconds, 'countdown', '#34d399');
  };

  const handleReset = () => {
    if (preview) {
      setDraftSeconds(0);
      return;
    }
    if (primary) {
      if (primary.finished) onDismissTimer(primary.id);
      else if (onDeleteTimer) onDeleteTimer(primary.id);
      else onResetTimer(primary.id);
    }
    setDraftSeconds(0);
  };

  const handlePrimaryAction = () => {
    if (preview) return;
    if (primary) {
      if (primary.finished) onDismissTimer(primary.id);
      else onToggleTimer(primary.id);
      return;
    }
    if (draftSeconds > 0) {
      const target = draftSeconds;
      setDraftSeconds(0);
      onCreateTimer('', target, 'countdown', '#34d399');
    }
  };

  const canStart = Boolean(primary) || draftSeconds > 0;

  // =========================================================================
  // 1-ROW HORIZONTAL BAR (2×1 .. 12×1)
  // =========================================================================
  if (isOneRow) {
    return (
      <div
        className="card"
        style={{
          height: '100%',
          padding: '6px 10px',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderColor: primary?.finished ? 'rgba(248, 113, 113, 0.7)' : undefined
        }}
      >
        <button
          type="button"
          onClick={() => !preview && onNavigate('timer')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: effW >= 320 ? 20 : 17,
            fontWeight: 900,
            fontVariantNumeric: 'tabular-nums',
            color: primary?.finished ? '#fca5a5' : '#f8fafc',
            flexShrink: 0
          }}
        >
          <Timer size={14} color={accentColor} />
          <span>{primary?.finished ? '終了!' : displayTimeText}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {effW >= 305 && (
            <button className="btn btn-secondary" style={{ height: 28, padding: '0 8px', fontSize: 11 }} onClick={() => handleAdd(60)}>
              +1分
            </button>
          )}
          {effW >= 395 && (
            <button className="btn btn-secondary" style={{ height: 28, padding: '0 8px', fontSize: 11 }} onClick={() => handleQuickStart(180, '3分')}>
              3分
            </button>
          )}
          <button
            className="btn btn-secondary"
            style={{ height: 28, width: 30, padding: 0 }}
            disabled={!canStart}
            onClick={handleReset}
            aria-label="リセット"
          >
            <RotateCcw size={12} />
          </button>
          <button
            className={`btn ${primary?.finished ? 'btn-danger' : 'btn-primary'}`}
            style={{
              height: 28,
              padding: '0 12px',
              fontSize: 11,
              fontWeight: 700,
              background: primary?.finished ? undefined : 'var(--accent-primary)'
            }}
            disabled={!canStart}
            onClick={handlePrimaryAction}
          >
            {primary?.finished ? '止める' : primary?.running ? '一時停止' : primary ? '再開' : '開始'}
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SPLIT STUDIO DECK LAYOUT (Wide / Spacious cards: Left Stage + Right Keys)
  // =========================================================================
  const timeFontSplit = Math.round(Math.max(36, Math.min(76, Math.min(effH * 0.28, effW * 0.13))));
  const timeFontStacked = Math.round(Math.max(28, Math.min(54, Math.min(effH * 0.21, effW * 0.15))));

  if (isSplitDeck) {
    return (
      <>
        <section
          className="card"
          style={{
            height: '100%',
            padding: '13px 15px',
            gap: 10,
            borderColor: primary?.finished ? 'rgba(248, 113, 113, 0.7)' : undefined
          }}
        >
          {/* Compact Top Chrome */}
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title">
              <Timer size={15} color={accentColor} />
              <span>タイマー</span>
              <span
                style={{
                  fontSize: 9,
                  fontWeight: 800,
                  letterSpacing: '0.07em',
                  padding: '2px 7px',
                  borderRadius: 999,
                  background: `${accentColor}1a`,
                  border: `1px solid ${accentColor}44`,
                  color: accentColor
                }}
              >
                {statusText}
              </span>
            </div>
            {!preview && (
              <button
                type="button"
                className="card-link-btn"
                onClick={() => setSetterOpen(true)}
                onDoubleClick={() => onNavigate('timer')}
                title="詳細・ポモドーロ設定を開く"
                style={{ padding: '4px 8px', fontSize: 11 }}
              >
                <SlidersHorizontal size={12} />
                <span>詳細</span>
              </button>
            )}
          </div>

          {/* 2-Pane Split Deck */}
          <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1.15fr 1fr', gap: 12, alignItems: 'stretch' }}>
            {/* Left: Illuminated Digital Stage + Progress Gauge */}
            <button
              type="button"
              onClick={() => !preview && onNavigate('timer')}
              style={{
                borderRadius: 14,
                background: 'radial-gradient(circle at 50% 35%, rgba(56, 189, 248, 0.08), rgba(9, 13, 24, 0.72) 78%)',
                border: `1px solid ${primary?.finished ? 'rgba(248, 113, 113, 0.5)' : 'rgba(255, 255, 255, 0.07)'}`,
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'space-between',
                textAlign: 'center',
                minWidth: 0
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
                {primary?.label || 'クイックカウントダウン'}
              </span>

              <div
                style={{
                  fontSize: timeFontSplit,
                  fontWeight: 800,
                  lineHeight: 1,
                  fontFamily: 'var(--font-mono)',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '0.02em',
                  color: primary?.finished ? 'var(--danger)' : 'var(--text-primary)'
                }}
              >
                {displayTimeText}
              </div>

              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="pc-bar-track" style={{ height: 5, background: 'rgba(255,255,255,0.06)' }}>
                  <div
                    className="pc-bar-fill"
                    style={{
                      width: `${primary ? progressPct : draftSeconds > 0 ? 100 : 0}%`,
                      background: accentColor
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)' }}>
                  <span>{primary?.finished ? '時間です' : primary?.running ? 'カウント中' : '待機中'}</span>
                  <span>タップで全画面</span>
                </div>
              </div>
            </button>

            {/* Right: Tactile Preset Chips + Increment Strip + Master Action Bar */}
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
              {/* Instant Presets Row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                {[
                  { sec: 60, label: '1分' },
                  { sec: 180, label: '3分' },
                  { sec: 300, label: '5分' }
                ].map((p) => (
                  <button
                    key={p.sec}
                    type="button"
                    onClick={() => handleQuickStart(p.sec, p.label)}
                    style={{
                      height: Math.round(Math.max(32, Math.min(44, effH * 0.14))),
                      borderRadius: 10,
                      background: 'rgba(52, 211, 153, 0.1)',
                      border: '1px solid rgba(52, 211, 153, 0.28)',
                      color: '#a7f3d0',
                      fontSize: 12,
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 3,
                      whiteSpace: 'nowrap'
                    }}
                    title={`${p.label}タイマーを即開始`}
                  >
                    <Play size={10} fill="#a7f3d0" />
                    <span>{p.label}</span>
                  </button>
                ))}
              </div>

              {/* Time Steppers */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                {[
                  { delta: 10, text: '+10秒' },
                  { delta: 60, text: '+1分' },
                  { delta: 600, text: '+10分' }
                ].map((inc) => (
                  <button
                    key={inc.delta}
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      height: Math.round(Math.max(32, Math.min(42, effH * 0.135))),
                      padding: '0 4px',
                      fontSize: 12,
                      fontWeight: 700,
                      borderRadius: 10,
                      whiteSpace: 'nowrap'
                    }}
                    onClick={() => handleAdd(inc.delta)}
                  >
                    {inc.text}
                  </button>
                ))}
              </div>

              {/* Master Transport Bar (Reset Icon + Emerald/Teal Primary) */}
              <div style={{ display: 'flex', gap: 7, marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{
                    height: Math.round(Math.max(38, Math.min(50, effH * 0.165))),
                    width: Math.round(Math.max(40, Math.min(52, effH * 0.17))),
                    padding: 0,
                    borderRadius: 11,
                    flexShrink: 0
                  }}
                  disabled={!canStart}
                  onClick={handleReset}
                  title="0:00 にリセット"
                  aria-label="リセット"
                >
                  <RotateCcw size={15} />
                </button>
                <button
                  type="button"
                  className={`btn ${primary?.finished ? 'btn-danger' : 'btn-primary'}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: Math.round(Math.max(38, Math.min(50, effH * 0.165))),
                    padding: '0 10px',
                    fontSize: 14,
                    fontWeight: 800,
                    borderRadius: 11,
                    whiteSpace: 'nowrap',
                    background: primary?.finished
                      ? undefined
                      : primary?.running
                        ? 'rgba(245, 158, 11, 0.16)'
                        : 'var(--accent-primary)',
                    border: primary?.running ? '1px solid rgba(245, 158, 11, 0.45)' : undefined,
                    color: primary?.running ? 'var(--warning)' : undefined
                  }}
                  disabled={!canStart}
                  onClick={handlePrimaryAction}
                >
                  {primary?.finished ? (
                    <>
                      <BellOff size={15} />
                      <span>{effW < 460 ? '停止' : '停止する'}</span>
                    </>
                  ) : primary?.running ? (
                    <>
                      <Pause size={15} />
                      <span>一時停止</span>
                    </>
                  ) : (
                    <>
                      <Play size={15} />
                      <span>{primary ? (effW < 460 ? '再開' : '再開する') : (effW < 460 ? '開始' : '開始する')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </section>

        {!preview && (
          <QuickTimerSetterModal open={setterOpen} onClose={() => setSetterOpen(false)} onCreateTimer={onCreateTimer} />
        )}
      </>
    );
  }

  // =========================================================================
  // COMPACT STACKED DECK (3×2 / 2×2 — Original PC Deck Gauge + Pills)
  // =========================================================================
  const subH = isTight ? 26 : 30;
  const actH = isTight ? 32 : 36;

  return (
    <>
      <section
        className="card"
        style={{
          height: '100%',
          padding: isTight ? '8px 9px' : '11px 13px',
          justifyContent: 'space-between',
          gap: isTight ? 5 : 7,
          borderColor: primary?.finished ? 'rgba(248, 113, 113, 0.7)' : undefined
        }}
      >
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title">
            <Timer size={13} color={accentColor} />
            <span style={{ fontSize: isTight ? 11 : 12 }}>タイマー</span>
            <span
              style={{
                fontSize: 9,
                fontWeight: 800,
                padding: '1px 6px',
                borderRadius: 999,
                background: `${accentColor}1a`,
                color: accentColor
              }}
            >
              {statusText}
            </span>
          </div>
          {!preview && (
            <button
              type="button"
              className="card-link-btn"
              onClick={() => setSetterOpen(true)}
              title="詳細タイマー設定"
              aria-label="詳細タイマー設定"
              style={{ padding: '2px 5px' }}
            >
              <Plus size={12} />
            </button>
          )}
        </div>

        {/* Center Readout + Edge Progress Strip */}
        <button
          type="button"
          onClick={() => !preview && onNavigate('timer')}
          style={{
            flex: 1,
            minHeight: 0,
            borderRadius: 11,
            background: 'rgba(9, 13, 24, 0.56)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
            padding: '4px 8px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4
          }}
        >
          <span
            style={{
              fontSize: timeFontStacked,
              fontWeight: 900,
              lineHeight: 1.02,
              fontVariantNumeric: 'tabular-nums',
              color: primary?.finished ? '#fca5a5' : '#f8fafc'
            }}
          >
            {displayTimeText}
          </span>
          <div className="pc-bar-track" style={{ height: 3, width: '100%' }}>
            <div
              className="pc-bar-fill"
              style={{
                width: `${primary ? progressPct : draftSeconds > 0 ? 100 : 0}%`,
                background: accentColor
              }}
            />
          </div>
        </button>

        {/* Bottom Control Cluster: Steppers + Instant Quick Start Chips + Master Start */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: isTight ? 4 : 6, flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {[
              { delta: 10, text: '+10s' },
              { delta: 60, text: '+1m' },
              { delta: 600, text: '+10m' }
            ].map((inc) => (
              <button
                key={inc.delta}
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1, height: subH, padding: '0 2px', fontSize: 11, fontWeight: 700, borderRadius: 8 }}
                onClick={() => handleAdd(inc.delta)}
              >
                {inc.text}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              style={{
                height: actH,
                padding: '0 8px',
                borderRadius: 9,
                background: 'rgba(52, 211, 153, 0.1)',
                border: '1px solid rgba(52, 211, 153, 0.28)',
                color: '#a7f3d0',
                fontSize: 11,
                fontWeight: 800,
                flexShrink: 0
              }}
              onClick={() => handleQuickStart(180, '3分')}
              title="3分すぐ開始"
            >
              3m
            </button>
            <button
              type="button"
              style={{
                height: actH,
                padding: '0 8px',
                borderRadius: 9,
                background: 'rgba(52, 211, 153, 0.1)',
                border: '1px solid rgba(52, 211, 153, 0.28)',
                color: '#a7f3d0',
                fontSize: 11,
                fontWeight: 800,
                flexShrink: 0
              }}
              onClick={() => handleQuickStart(300, '5分')}
              title="5分すぐ開始"
            >
              5m
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: actH, width: actH, padding: 0, borderRadius: 9, flexShrink: 0 }}
              disabled={!canStart}
              onClick={handleReset}
              aria-label="リセット"
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className={`btn ${primary?.finished ? 'btn-danger' : 'btn-primary'}`}
              style={{
                flex: 1,
                height: actH,
                padding: '0 8px',
                fontSize: 12,
                fontWeight: 800,
                borderRadius: 9,
                background: primary?.finished
                  ? undefined
                  : primary?.running
                    ? 'rgba(245, 158, 11, 0.16)'
                    : 'var(--accent-primary)',
                border: primary?.running ? '1px solid rgba(245, 158, 11, 0.45)' : undefined,
                color: primary?.running ? 'var(--warning)' : undefined
              }}
              disabled={!canStart}
              onClick={handlePrimaryAction}
            >
              {primary?.finished ? '停止' : primary?.running ? '休止' : primary ? '再開' : '開始'}
            </button>
          </div>
        </div>
      </section>

      {!preview && (
        <QuickTimerSetterModal open={setterOpen} onClose={() => setSetterOpen(false)} onCreateTimer={onCreateTimer} />
      )}
    </>
  );
};
