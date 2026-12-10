import React, { useEffect, useState } from 'react';
import {
  AlarmClock,
  BellOff,
  Flame,
  Flag,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  SkipForward,
  Timer,
  Trash2,
  Volume2,
  Zap
} from 'lucide-react';
import { TimeWheelPicker } from '../components/TimeWheelPicker';
import { EmptyState } from '../components/EmptyState';
import type {
  CreateTimerOptions,
  TimerFinishAction,
  TimerMode,
  TimerSnapshot,
  TimerSoundStyle
} from '../types/protocol';
import { formatTimerSeconds, getLiveTimerSeconds } from '../utils/timerFormat';
import { playTimerAlarmChime } from '../utils/vcAlertSound';

interface TimerPageProps {
  timers: TimerSnapshot;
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
  onRecordLap: (id: string) => void;
  onSkipPhase: (id: string) => void;
  onDismissTimer: (id: string) => void;
  onDeleteTimer: (id: string) => void;
}

const SOUND_OPTIONS: Array<{ id: TimerSoundStyle; label: string }> = [
  { id: 'chime', label: 'チャイム' },
  { id: 'digital', label: 'デジタル音' },
  { id: 'bell', label: 'ベル' },
  { id: 'gentle', label: 'やさしい音' },
  { id: 'silent', label: '無音' }
];

const ACTION_OPTIONS: Array<{ id: TimerFinishAction; label: string }> = [
  { id: 'none', label: '終了時アクションなし' },
  { id: 'pause_media', label: 'メディアを一時停止（寝落ち用）' },
  { id: 'mute_mic', label: 'PCマイクをミュート' },
  { id: 'lock_pc', label: 'PCをロック' },
  { id: 'sleep_pc', label: 'PCをスリープ（寝落ち用）' }
];

const ACTION_BADGE: Record<TimerFinishAction, string> = {
  none: '',
  pause_media: '終了時: メディア停止',
  mute_mic: '終了時: マイク消音',
  lock_pc: '終了時: PCロック',
  sleep_pc: '終了時: PCスリープ'
};

const COLOR_CHOICES = ['#38bdf8', '#a855f7', '#34d399', '#f59e0b', '#ec4899', '#ef4444'];

function defaultNextHalfHour(): string {
  const d = new Date(Date.now() + 30 * 60000);
  const mins = d.getMinutes() < 30 ? 30 : 0;
  if (mins === 0) d.setHours(d.getHours() + 1);
  return `${String(d.getHours()).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export const TimerPage: React.FC<TimerPageProps> = ({
  timers,
  onCreateTimer,
  onToggleTimer,
  onResetTimer,
  onAddSeconds,
  onRecordLap,
  onSkipPhase,
  onDismissTimer,
  onDeleteTimer
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tab, setTab] = useState<'timer' | 'pomodoro' | 'alarm' | 'stopwatch'>('timer');

  // Wheel Timer state
  const [label, setLabel] = useState('');
  const [hours, setHours] = useState(0);
  const [minutes, setMinutes] = useState(5);
  const [seconds, setSeconds] = useState(0);
  const [color, setColor] = useState('#a855f7');
  const [repeat, setRepeat] = useState(false);
  const [sound, setSound] = useState<TimerSoundStyle>('chime');
  const [finishAction, setFinishAction] = useState<TimerFinishAction>('none');

  // Pomodoro state
  const [pomoLabel, setPomoLabel] = useState('集中作業');
  const [pomoWorkMin, setPomoWorkMin] = useState(25);
  const [pomoBreakMin, setPomoBreakMin] = useState(5);
  const [pomoRounds, setPomoRounds] = useState(4);

  // Target-Time Alarm state
  const [alarmTime, setAlarmTime] = useState(defaultNextHalfHour);
  const [alarmLabel, setAlarmLabel] = useState('');

  // Stopwatch state
  const [swLabel, setSwLabel] = useState('ストップウォッチ');

  const hasRunning = timers.timers.some((t) => t.running);
  useEffect(() => {
    if (!hasRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  const totalCustomSec = hours * 3600 + minutes * 60 + seconds;

  const handleCustomCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (totalCustomSec <= 0) return;
    onCreateTimer(label.trim(), totalCustomSec, 'countdown', color, {
      repeat,
      sound,
      onFinishAction: finishAction
    });
    setLabel('');
  };

  const handlePomodoroCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateTimer(pomoLabel.trim() || 'ポモドーロ', pomoWorkMin * 60, 'pomodoro', color, {
      sound,
      onFinishAction: finishAction,
      workSeconds: Math.max(1, pomoWorkMin) * 60,
      breakSeconds: Math.max(1, pomoBreakMin) * 60,
      totalRounds: Math.max(1, pomoRounds)
    });
  };

  const handleAlarmCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateTimer(alarmLabel.trim() || `${alarmTime} アラーム`, 60, 'alarm', '#f59e0b', {
      sound,
      onFinishAction: finishAction,
      targetTimeText: alarmTime
    });
    setAlarmLabel('');
  };

  const handleStopwatchCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateTimer(swLabel.trim() || 'ストップウォッチ', 0, 'stopwatch', '#38bdf8');
  };

  return (
    <div className="timer-page-shell">
      <div className="timer-two-col">
        {/* Left Column: Mode Tabs + Dial / Input Panel */}
        <section className="card" style={{ gap: 14, alignSelf: 'start' }}>
          <div className="segmented-control fluid">
            {[
              { id: 'timer' as const, label: 'タイマー', icon: <Timer size={13} /> },
              { id: 'pomodoro' as const, label: 'ポモドーロ', icon: <Flame size={13} /> },
              { id: 'alarm' as const, label: 'アラーム', icon: <AlarmClock size={13} /> },
              { id: 'stopwatch' as const, label: '計測', icon: <Flag size={13} /> }
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`segmented-item ${tab === item.id ? 'active' : ''}`}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, height: 30 }}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {tab !== 'stopwatch' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <select
                id="timer-sound-select"
                name="timer-sound"
                aria-label="アラーム音色"
                className="text-input"
                style={{ height: 32, fontSize: 12, padding: '0 8px', width: 112 }}
                value={sound}
                onChange={(e) => setSound(e.target.value as TimerSoundStyle)}
              >
                {SOUND_OPTIONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    音: {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 32, padding: '0 9px', fontSize: 11 }}
                onClick={() => playTimerAlarmChime(sound)}
                title="選択中のアラーム音をテスト再生"
              >
                <Volume2 size={13} />
                <span>試聴</span>
              </button>
              <select
                id="timer-action-select"
                name="timer-action"
                aria-label="終了時のPC自動アクション"
                className="text-input"
                style={{ height: 32, fontSize: 12, padding: '0 8px', flex: 1, minWidth: 165 }}
                value={finishAction}
                onChange={(e) => setFinishAction(e.target.value as TimerFinishAction)}
              >
                {ACTION_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* TAB 1: Preset-less Mouse Wheel / Touch Drum Timer */}
          {tab === 'timer' && (
            <form
              onSubmit={handleCustomCreate}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 14,
                padding: '4px 0'
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <TimeWheelPicker
                  hours={hours}
                  minutes={minutes}
                  seconds={seconds}
                  showHours={true}
                  accentColor={color}
                  onChange={(next) => {
                    setHours(next.hours);
                    setMinutes(next.minutes);
                    setSeconds(next.seconds);
                  }}
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
                  マウスホイール／上下ドラッグで変更（Shift+ホイールで±5）
                </div>
              </div>

              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <input
                  id="timer-label-input"
                  name="timer-label"
                  aria-label="タイマー名"
                  className="text-input"
                  style={{ height: 38, fontSize: 13 }}
                  placeholder="ラベル（任意：例 パスタ / 休憩 / 配信）"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                    <input id="timer-repeat-check" name="timer-repeat" type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
                    <Repeat size={13} color={repeat ? 'var(--accent-primary)' : 'var(--text-muted)'} />
                    <span>リピート</span>
                  </label>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {COLOR_CHOICES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        aria-label={`色 ${c}`}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: c,
                          border: color === c ? '2px solid #ffffff' : '2px solid transparent'
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 40, padding: '0 14px', fontSize: 12 }}
                    onClick={() => {
                      setHours(0);
                      setMinutes(0);
                      setSeconds(0);
                    }}
                  >
                    0リセット
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ flex: 1, height: 40, fontSize: 13, fontWeight: 700 }}
                    disabled={totalCustomSec <= 0}
                  >
                    <Play size={15} />
                    <span>スタート</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* TAB 2: Pomodoro Auto-Cycle */}
          {tab === 'pomodoro' && (
            <form onSubmit={handlePomodoroCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                id="pomo-label-input"
                name="pomo-label"
                aria-label="ポモドーロ名"
                className="text-input"
                style={{ height: 36, fontSize: 13 }}
                value={pomoLabel}
                onChange={(e) => setPomoLabel(e.target.value)}
                placeholder="作業名（例: 勉強 / 動画編集）"
              />
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                  <span>集中</span>
                  <input id="pomo-work-min" name="pomo-work-min" type="number" min={1} max={180} className="text-input" style={{ width: 60, height: 34, textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700 }} value={pomoWorkMin} onChange={(e) => setPomoWorkMin(Math.max(1, Number(e.target.value) || 25))} />
                  <span>分</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                  <span>休憩</span>
                  <input id="pomo-break-min" name="pomo-break-min" type="number" min={1} max={60} className="text-input" style={{ width: 60, height: 34, textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700 }} value={pomoBreakMin} onChange={(e) => setPomoBreakMin(Math.max(1, Number(e.target.value) || 5))} />
                  <span>分</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                  <span>セット数</span>
                  <input id="pomo-rounds" name="pomo-rounds" type="number" min={1} max={20} className="text-input" style={{ width: 56, height: 34, textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700 }} value={pomoRounds} onChange={(e) => setPomoRounds(Math.max(1, Number(e.target.value) || 4))} />
                </label>
              </div>
              <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
                <Flame size={14} />
                <span>ポモドーロ開始</span>
              </button>
            </form>
          )}

          {/* TAB 3: Target-Time Alarm */}
          {tab === 'alarm' && (
            <form onSubmit={handleAlarmCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 10 }}>
                <input
                  id="alarm-time-input"
                  name="alarm-time"
                  aria-label="アラーム時刻"
                  type="time"
                  className="text-input"
                  style={{ width: 132, height: 38, fontSize: 16, fontFamily: 'var(--font-mono)', fontWeight: 700, textAlign: 'center' }}
                  value={alarmTime}
                  onChange={(e) => setAlarmTime(e.target.value)}
                />
                <input
                  id="alarm-label-input"
                  name="alarm-label"
                  aria-label="アラーム名"
                  className="text-input"
                  style={{ flex: 1, height: 38, fontSize: 13 }}
                  placeholder="ラベル（例: 配信開始 / 寝る時間）"
                  value={alarmLabel}
                  onChange={(e) => setAlarmLabel(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
                <AlarmClock size={14} />
                <span>この時刻にセット</span>
              </button>
            </form>
          )}

          {/* TAB 4: Stopwatch with Lap Recording */}
          {tab === 'stopwatch' && (
            <form onSubmit={handleStopwatchCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                id="stopwatch-label-input"
                name="stopwatch-label"
                aria-label="ストップウォッチ名"
                className="text-input"
                style={{ height: 38, fontSize: 13 }}
                placeholder="計測名（例: RTA計測 / 作業時間）"
                value={swLabel}
                onChange={(e) => setSwLabel(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
                <Plus size={14} />
                <span>ストップウォッチ開始（ラップ計測対応）</span>
              </button>
            </form>
          )}
        </section>

        {/* Right Column: Active / Paused / Finished Timers List */}
        <section className="card" style={{ gap: 12, minHeight: 360 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title">
              <Timer size={16} color="var(--text-secondary)" />
              <span>登録済み・稼働中タイマー</span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{timers.timers.length}</span>
            </div>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            PCサーバーと同期されるため iPad を閉じても継続＆終了時PCアクション実行
          </div>

          {timers.timers.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px 8px', gap: 16 }}>
              <EmptyState
                icon={<Timer size={36} />}
                text={
                  tab === 'timer'
                    ? '稼働中のタイマーはありません。左のダイヤル、またはよく使うプリセットから即開始できます。'
                    : tab === 'pomodoro'
                      ? '稼働中のタイマーはありません。左のフォームまたは25分ポモドーロから即開始できます。'
                      : tab === 'alarm'
                        ? '稼働中のタイマーはありません。左で時刻を指定してアラームをセットできます。'
                        : '稼働中のストップウォッチはありません。左のボタンから計測を開始できます。'
                }
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                <button
                  type="button"
                  className="ghost-btn"
                  style={{ height: 40, padding: '0 14px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                  onClick={() => onCreateTimer('3分タイマー', 180, 'countdown', '#3B82F6', { sound, onFinishAction: finishAction })}
                >
                  + 3分
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  style={{ height: 40, padding: '0 14px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                  onClick={() => onCreateTimer('5分タイマー', 300, 'countdown', '#3B82F6', { sound, onFinishAction: finishAction })}
                >
                  + 5分
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  style={{ height: 40, padding: '0 14px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                  onClick={() => onCreateTimer('10分タイマー', 600, 'countdown', '#3B82F6', { sound, onFinishAction: finishAction })}
                >
                  + 10分
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  style={{ height: 40, padding: '0 14px', fontSize: 12 }}
                  onClick={() =>
                    onCreateTimer('25分ポモドーロ', 1500, 'pomodoro', '#3B82F6', {
                      sound,
                      onFinishAction: finishAction,
                      workSeconds: 1500,
                      breakSeconds: 300,
                      totalRounds: 4
                    })
                  }
                >
                  + 25分ポモドーロ
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {timers.timers.map((t) => {
              const live = getLiveTimerSeconds(t, nowMs);
              const pct =
                t.mode !== 'stopwatch' && t.totalSeconds > 0
                  ? Math.max(0, Math.min(100, (live / t.totalSeconds) * 100))
                  : 100;
              const accent = t.finished
                ? '#ef4444'
                : t.mode === 'pomodoro' && t.phase === 'break'
                  ? '#34d399'
                  : t.color;

              const radius = 50;
              const circ = 2 * Math.PI * radius;
              const dashOffset = t.mode === 'stopwatch' ? 0 : circ * (1 - (t.finished ? 1 : pct / 100));

              return (
                <div
                  key={t.id}
                  style={{
                    padding: 14,
                    borderRadius: 16,
                    background: t.finished ? 'rgba(239, 68, 68, 0.14)' : 'var(--bg-card-inner)',
                    border: t.finished
                      ? '1.5px solid rgba(248, 113, 113, 0.7)'
                      : t.running
                        ? `1px solid ${accent}66`
                        : '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flexWrap: 'wrap' }}>
                      <span className="dot" style={{ background: accent }} />
                      <strong style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.label}
                      </strong>
                      {t.mode === 'pomodoro' && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: 999,
                            background: t.phase === 'break' ? 'rgba(52,211,153,0.22)' : 'rgba(168,85,247,0.24)',
                            color: t.phase === 'break' ? '#6ee7b7' : '#d8b4fe'
                          }}
                        >
                          {t.phase === 'break' ? '休憩' : '集中'} {t.currentRound}/{t.totalRounds}
                        </span>
                      )}
                      {t.mode === 'alarm' && t.targetTimeText && (
                        <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 7px', borderRadius: 999, background: 'rgba(245,158,11,0.2)', color: '#fcd34d' }}>
                          {t.targetTimeText}
                        </span>
                      )}
                      {t.repeat && (
                        <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: 'rgba(56,189,248,0.18)', color: '#7dd3fc', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <Repeat size={10} />
                          <span>ループ</span>
                        </span>
                      )}
                    </div>
                    <button
                      className="btn btn-danger"
                      style={{ height: 28, width: 28, padding: 0, flexShrink: 0 }}
                      onClick={() => onDeleteTimer(t.id)}
                      aria-label={`${t.label} を削除`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
                    <div style={{ position: 'relative', width: 114, height: 114, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <svg width={114} height={114} style={{ transform: 'rotate(-90deg)' }}>
                        <circle cx={57} cy={57} r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={7} />
                        <circle
                          cx={57}
                          cy={57}
                          r={radius}
                          fill="none"
                          stroke={accent}
                          strokeWidth={7}
                          strokeLinecap="round"
                          strokeDasharray={circ}
                          strokeDashoffset={dashOffset}
                          style={{ transition: 'stroke-dashoffset 0.45s linear' }}
                        />
                      </svg>
                      <div style={{ position: 'absolute', textAlign: 'center' }}>
                        <div style={{ fontSize: 22, fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: t.finished ? '#fca5a5' : '#fff' }}>
                          {t.finished ? '終了!' : formatTimerSeconds(live)}
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          {t.mode === 'stopwatch' ? '経過時間' : `/ ${formatTimerSeconds(t.totalSeconds)}`}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Volume2 size={12} color="#94a3b8" />
                        <span>{SOUND_OPTIONS.find((s) => s.id === (t.sound ?? 'chime'))?.label ?? 'チャイム'}</span>
                      </div>
                      {t.onFinishAction && t.onFinishAction !== 'none' && (
                        <div style={{ fontSize: 11, color: '#fbbf24', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Zap size={12} />
                          <span>{ACTION_BADGE[t.onFinishAction]}</span>
                        </div>
                      )}
                      {t.mode !== 'stopwatch' && !t.finished && (
                        <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
                          <button className="btn btn-secondary" style={{ height: 26, padding: '0 7px', fontSize: 11 }} onClick={() => onAddSeconds(t.id, -60)}>
                            -1分
                          </button>
                          <button className="btn btn-secondary" style={{ height: 26, padding: '0 7px', fontSize: 11 }} onClick={() => onAddSeconds(t.id, 60)}>
                            +1分
                          </button>
                          <button className="btn btn-secondary" style={{ height: 26, padding: '0 7px', fontSize: 11 }} onClick={() => onAddSeconds(t.id, 300)}>
                            +5分
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {t.mode === 'stopwatch' && (t.laps?.length ?? 0) > 0 && (
                    <div
                      style={{
                        maxHeight: 90,
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                        padding: '6px 8px',
                        borderRadius: 10,
                        background: 'rgba(15,23,42,0.55)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: 11,
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {t.laps!.map((lap) => (
                        <div key={lap.index} style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                          <span>Lap {lap.index}</span>
                          <span style={{ color: '#7dd3fc' }}>+{formatTimerSeconds(lap.splitSeconds)}</span>
                          <strong style={{ color: '#f8fafc' }}>{formatTimerSeconds(lap.totalSeconds)}</strong>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6 }}>
                    {t.finished ? (
                      <>
                        <button className="btn btn-danger" style={{ flex: 1, height: 34 }} onClick={() => onDismissTimer(t.id)}>
                          <BellOff size={14} />
                          <span>アラーム停止</span>
                        </button>
                        <button className="btn btn-secondary" style={{ height: 34, padding: '0 10px', fontSize: 12 }} onClick={() => onAddSeconds(t.id, 60)}>
                          +1分
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className={`btn ${t.running ? 'btn-secondary' : 'btn-primary'}`}
                          style={{ flex: 1, height: 34 }}
                          onClick={() => onToggleTimer(t.id)}
                        >
                          {t.running ? <Pause size={14} /> : <Play size={14} />}
                          <span>{t.running ? '一時停止' : '開始'}</span>
                        </button>
                        {t.mode === 'stopwatch' && (
                          <button className="btn btn-secondary" style={{ height: 34, padding: '0 12px', fontSize: 12 }} onClick={() => onRecordLap(t.id)}>
                            <Flag size={13} />
                            <span>ラップ</span>
                          </button>
                        )}
                        {t.mode === 'pomodoro' && (
                          <button className="btn btn-secondary" style={{ height: 34, padding: '0 10px', fontSize: 12 }} onClick={() => onSkipPhase(t.id)} title="次のフェーズへスキップ">
                            <SkipForward size={13} />
                            <span>次へ</span>
                          </button>
                        )}
                        <button
                          className="btn btn-secondary"
                          style={{ height: 34, width: 34, padding: 0 }}
                          onClick={() => onResetTimer(t.id)}
                          aria-label="リセット"
                          title="リセット"
                        >
                          <RotateCcw size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
