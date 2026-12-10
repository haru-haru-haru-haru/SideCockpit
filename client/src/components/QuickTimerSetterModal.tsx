import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Repeat, Timer, Volume2, X } from 'lucide-react';
import type { CreateTimerOptions, TimerFinishAction, TimerMode, TimerSoundStyle } from '../types/protocol';
import { playTimerAlarmChime } from '../utils/vcAlertSound';
import { TimeWheelPicker } from './TimeWheelPicker';

interface QuickTimerSetterModalProps {
  open: boolean;
  onClose: () => void;
  onCreateTimer: (
    label: string,
    totalSeconds: number,
    mode?: TimerMode,
    color?: string,
    options?: CreateTimerOptions
  ) => void;
}

const COLORS = ['#38bdf8', '#a855f7', '#34d399', '#f59e0b', '#ec4899', '#ef4444'];

export const QuickTimerSetterModal: React.FC<QuickTimerSetterModalProps> = ({
  open,
  onClose,
  onCreateTimer
}) => {
  const [hours, setHours] = useState(0);
  const [minutes, setMinutes] = useState(5);
  const [seconds, setSeconds] = useState(0);
  const [label, setLabel] = useState('');
  const [color, setColor] = useState('#a855f7');
  const [repeat, setRepeat] = useState(false);
  const [sound, setSound] = useState<TimerSoundStyle>('chime');
  const [finishAction, setFinishAction] = useState<TimerFinishAction>('none');

  if (!open) return null;

  const totalSec = hours * 3600 + minutes * 60 + seconds;

  const handleStart = () => {
    if (totalSec <= 0) return;
    onCreateTimer(label.trim(), totalSec, 'countdown', color, {
      repeat,
      sound,
      onFinishAction: finishAction
    });
    setLabel('');
    onClose();
  };

  const modalContent = (
    <div className="overlay-backdrop" style={{ zIndex: 1400 }} onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 'min(420px, 94vw)', maxHeight: '92vh', overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Timer size={18} color={color} />
            <span style={{ fontSize: 16, fontWeight: 900 }}>タイマーをセット</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <TimeWheelPicker
            hours={hours}
            minutes={minutes}
            seconds={seconds}
            showHours={true}
            accentColor={color}
            onChange={(n) => {
              setHours(n.hours);
              setMinutes(n.minutes);
              setSeconds(n.seconds);
            }}
          />
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            マウスホイール／上下ドラッグで調整（Shift+ホイールで±5）
          </div>
        </div>

        <input
          aria-label="タイマー名（任意）"
          className="text-input"
          style={{ height: 36, fontSize: 13 }}
          placeholder="ラベル（任意：例 パスタ / 休憩 / 配信）"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            aria-label="アラーム音"
            className="text-input"
            style={{ height: 32, fontSize: 11, padding: '0 6px', flex: '1 1 110px' }}
            value={sound}
            onChange={(e) => setSound(e.target.value as TimerSoundStyle)}
          >
            <option value="chime">音: チャイム</option>
            <option value="digital">音: デジタル</option>
            <option value="bell">音: ベル</option>
            <option value="gentle">音: やさしい</option>
            <option value="silent">音: 無音</option>
          </select>
          <button type="button" className="btn btn-secondary" style={{ height: 32, padding: '0 8px', fontSize: 11 }} onClick={() => playTimerAlarmChime(sound)} title="試聴">
            <Volume2 size={13} />
          </button>
          <select
            aria-label="終了時PCアクション"
            className="text-input"
            style={{ height: 32, fontSize: 11, padding: '0 6px', flex: '1 1 140px' }}
            value={finishAction}
            onChange={(e) => setFinishAction(e.target.value as TimerFinishAction)}
          >
            <option value="none">終了時: なし</option>
            <option value="pause_media">メディア停止</option>
            <option value="mute_mic">マイク消音</option>
            <option value="lock_pc">PCロック</option>
            <option value="sleep_pc">PCスリープ</option>
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
            <Repeat size={13} color={repeat ? '#38bdf8' : '#94a3b8'} />
            <span>リピート</span>
          </label>
          <div style={{ display: 'inline-flex', gap: 6 }}>
            {COLORS.map((c) => (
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
                  border: color === c ? '2.5px solid #fff' : '2px solid transparent'
                }}
              />
            ))}
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 28, padding: '0 8px', fontSize: 11 }}
            onClick={() => {
              setHours(0);
              setMinutes(0);
              setSeconds(0);
            }}
          >
            0リセット
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', height: 42, fontSize: 14, fontWeight: 800 }}
          disabled={totalSec <= 0}
          onClick={handleStart}
        >
          <Play size={15} />
          <span>スタート</span>
        </button>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
