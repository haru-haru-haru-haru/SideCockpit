import React from 'react';
import { History, Radio, Repeat } from 'lucide-react';
import type { ObsSnapshot } from '../types/protocol';

interface ObsWidgetProps {
  obs: ObsSnapshot;
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  onToggleReplay: () => void;
  onSaveClip: () => void;
  onToggleRecord: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export const ObsWidget: React.FC<ObsWidgetProps> = ({
  obs,
  gridW = 4,
  gridH = 2,
  pxW = 0,
  pxH = 0,
  onToggleReplay,
  onSaveClip,
  onToggleRecord
}) => {
  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;

  const isOneRow = gridH <= 1 || effH < 115;
  const isNarrow = effW < 235;
  const vertical = !isOneRow && effW < 305 && effH >= 140;
  const isLarge = effW >= 480 && effH >= 220;
  const showOneRowLabel = effW >= 305;
  const compactLabels = effW < 360;

  // Ultra-compact 1-row bar
  if (isOneRow) {
    return (
      <div
        className="card"
        style={{
          height: '100%',
          padding: '6px 8px',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6
        }}
      >
        {effW >= 370 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0, fontSize: 12, fontWeight: 700 }}>
            <span className={`dot ${obs.connected ? 'dot-green' : ''}`} style={!obs.connected ? { background: '#475569' } : undefined} />
            <span>OBS</span>
          </div>
        )}
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 5, height: '100%', minWidth: 0 }}>
          <button
            className={`obs-tile-btn ${obs.replayBufferActive ? 'replay-on' : ''}`}
            style={{ flexDirection: 'row', padding: '0 4px', fontSize: 11, gap: 4, minWidth: 0, overflow: 'hidden' }}
            onClick={onToggleReplay}
            title="リプレイバッファ切替"
          >
            <Repeat size={14} style={{ flexShrink: 0 }} />
            {showOneRowLabel && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{obs.replayBufferActive ? 'リプレイON' : 'リプレイ'}</span>}
          </button>

          <button
            className="obs-tile-btn"
            style={{ flexDirection: 'row', padding: '0 4px', fontSize: 11, gap: 4, minWidth: 0, overflow: 'hidden' }}
            onClick={onSaveClip}
            title="クリップ保存"
          >
            <History size={14} style={{ flexShrink: 0 }} />
            {showOneRowLabel && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>クリップ</span>}
          </button>

          <button
            className={`obs-tile-btn ${obs.recording ? 'rec-on' : ''}`}
            style={{ flexDirection: 'row', padding: '0 4px', fontSize: 11, gap: 4, minWidth: 0, overflow: 'hidden' }}
            onClick={onToggleRecord}
            title="録画切替"
          >
            <span className={`dot dot-red ${obs.recording ? 'dot-pulse' : ''}`} style={{ width: 9, height: 9, flexShrink: 0 }} />
            {showOneRowLabel && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{obs.recording ? formatDuration(obs.recordDurationMs) : '録画'}</span>}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ height: '100%', padding: isNarrow ? '8px 9px' : undefined }}>
      <div className="card-header" style={{ marginBottom: 6 }}>
        <div className="card-title">
          <Radio size={15} color="#ef4444" />
          <span>{isNarrow ? 'OBS' : 'OBS Studio'}</span>
        </div>
        <span style={{ fontSize: 11, fontWeight: 700, color: obs.connected ? '#34d399' : 'var(--text-muted)', flexShrink: 0 }}>
          {obs.recording ? formatDuration(obs.recordDurationMs) : obs.connected ? '接続中' : '未接続'}
        </span>
      </div>

      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: vertical ? '1fr' : 'repeat(3, minmax(0, 1fr))',
          gap: isNarrow ? 5 : 8,
          minHeight: 0
        }}
      >
        <button
          className={`obs-tile-btn ${obs.replayBufferActive ? 'replay-on' : ''}`}
          style={vertical ? { flexDirection: 'row', padding: '0 10px', minHeight: 0 } : { minWidth: 0, padding: '4px' }}
          onClick={onToggleReplay}
        >
          <Repeat size={isLarge ? 26 : isNarrow ? 15 : 18} style={{ flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: vertical ? 'flex-start' : 'center', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: isLarge ? 14 : 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
              {compactLabels ? (obs.replayBufferActive ? 'リプレイON' : 'リプレイ') : (obs.replayBufferActive ? 'リプレイON' : 'リプレイOFF')}
            </span>
            {isLarge && (
              <span style={{ fontSize: 11, opacity: 0.72 }}>
                {obs.replayBufferActive ? 'バッファ待機中' : 'タップで開始'}
              </span>
            )}
          </div>
        </button>

        <button
          className="obs-tile-btn"
          style={vertical ? { flexDirection: 'row', padding: '0 10px', minHeight: 0 } : { minWidth: 0, padding: '4px' }}
          onClick={onSaveClip}
        >
          <History size={isLarge ? 26 : isNarrow ? 15 : 18} style={{ flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: vertical ? 'flex-start' : 'center', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: isLarge ? 14 : 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
              {compactLabels ? 'クリップ' : 'クリップ保存'}
            </span>
            {isLarge && <span style={{ fontSize: 11, opacity: 0.72 }}>直前の映像を保存</span>}
          </div>
        </button>

        <button
          className={`obs-tile-btn ${obs.recording ? 'rec-on' : ''}`}
          style={vertical ? { flexDirection: 'row', padding: '0 10px', minHeight: 0 } : { minWidth: 0, padding: '4px' }}
          onClick={onToggleRecord}
        >
          <span
            className={`dot dot-red ${obs.recording ? 'dot-pulse' : ''}`}
            style={{ width: isLarge ? 15 : 11, height: isLarge ? 15 : 11, flexShrink: 0 }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: vertical ? 'flex-start' : 'center', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: isLarge ? 14 : 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
              {compactLabels ? (obs.recording ? '録画中' : '録画') : (obs.recording ? '録画停止' : '録画開始')}
            </span>
            {isLarge && (
              <span style={{ fontSize: 11, opacity: 0.72 }}>
                {obs.recording ? formatDuration(obs.recordDurationMs) : 'ワンタップ録画'}
              </span>
            )}
          </div>
        </button>
      </div>
    </div>
  );
};
