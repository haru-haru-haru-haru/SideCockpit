import React, { useCallback, useEffect, useState } from 'react';
import { Monitor, Power, RefreshCw, Star } from 'lucide-react';
import type { PhysicalMonitorInfo, ToastItem } from '../types/protocol';

interface MonitorWidgetProps {
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  preview?: boolean;
  onToast?: (kind: ToastItem['kind'], message: string) => void;
}

export const MonitorWidget: React.FC<MonitorWidgetProps> = ({
  gridW = 4,
  gridH = 3,
  pxW = 0,
  pxH = 0,
  preview = false,
  onToast
}) => {
  const [monitors, setMonitors] = useState<PhysicalMonitorInfo[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/monitors');
      if (res.ok) {
        const data = (await res.json()) as { monitors: PhysicalMonitorInfo[] };
        setMonitors(data.monitors ?? []);
        setLoadedOnce(true);
      }
    } catch {
      // ignore offline errors
    }
  }, []);

  useEffect(() => {
    void load();
    if (preview) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 8000);
    return () => window.clearInterval(id);
  }, [load, preview]);

  const handleToggle = async (mon: PhysicalMonitorInfo) => {
    if (preview || busyKey) return;
    const nextEnabled = !mon.enabled;
    setBusyKey(mon.key);
    try {
      const res = await fetch('/api/monitors/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: mon.key, enabled: nextEnabled })
      });
      const data = (await res.json()) as { ok: boolean; message: string; monitors?: PhysicalMonitorInfo[] };
      if (data.monitors) setMonitors(data.monitors);
      if (onToast) onToast(data.ok ? 'success' : 'warning', data.message);
    } catch {
      onToast?.('error', 'モニターの切替に失敗しました');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSetPrimary = async (mon: PhysicalMonitorInfo) => {
    if (preview || busyKey || !mon.enabled || mon.isPrimary) return;
    setBusyKey(mon.key);
    try {
      const res = await fetch('/api/monitors/primary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: mon.key })
      });
      const data = (await res.json()) as { ok: boolean; message: string; monitors?: PhysicalMonitorInfo[] };
      if (data.monitors) setMonitors(data.monitors);
      if (onToast) onToast(data.ok ? 'success' : 'warning', data.message);
    } catch {
      onToast?.('error', 'メインモニターの変更に失敗しました');
    } finally {
      setBusyKey(null);
    }
  };

  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const isOneRow = gridH <= 1 || effH < 115;
  const isTight = effW < 260 || effH < 185;
  const showSpatialStrip = !isTight && effH >= 230 && monitors.length > 0;
  const activeCount = monitors.filter((m) => m.enabled).length;

  // Compact 1-row bar
  if (isOneRow) {
    return (
      <div
        className="card"
        style={{
          height: '100%',
          padding: '6px 10px',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          overflow: 'hidden'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0, fontSize: 12, fontWeight: 800, color: 'var(--text-secondary)' }}>
          <Monitor size={14} color="#34d399" />
          {effW >= 290 && <span>ディスプレイ</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, overflowX: 'auto' }}>
          {monitors.map((m, idx) => {
            const lockedLast = m.enabled && activeCount <= 1;
            return (
              <button
                key={m.key}
                type="button"
                disabled={busyKey !== null || lockedLast}
                onClick={() => void handleToggle(m)}
                title={lockedLast ? '最後の1台は無効にできません' : `${m.name} を${m.enabled ? 'OFF' : 'ON'}にする`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 9,
                  background: m.enabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(15, 23, 42, 0.7)',
                  border: `1px solid ${m.enabled ? 'rgba(52, 211, 153, 0.42)' : 'rgba(255,255,255,0.08)'}`,
                  fontSize: 11,
                  fontWeight: 700,
                  color: m.enabled ? '#ecfdf5' : 'var(--text-muted)',
                  flexShrink: 0
                }}
              >
                <span style={{ fontSize: 9, opacity: 0.7 }}>{idx + 1}</span>
                <span style={{ maxWidth: 86, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
                <Power size={11} color={m.enabled ? '#34d399' : '#475569'} />
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section
      className="card"
      style={{
        height: '100%',
        padding: isTight ? '10px 11px' : '13px 15px',
        gap: isTight ? 7 : 10
      }}
    >
      {/* Header with active screen count pill */}
      <div className="card-header" style={{ marginBottom: 0 }}>
        <div className="card-title">
          <Monitor size={15} color="#34d399" />
          <span>ディスプレイ</span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 800,
              padding: '2px 7px',
              borderRadius: 999,
              background: 'rgba(52, 211, 153, 0.14)',
              border: '1px solid rgba(52, 211, 153, 0.3)',
              color: '#34d399',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {activeCount}/{monitors.length} ON
          </span>
        </div>
        {!preview && (
          <button
            type="button"
            className="card-link-btn"
            onClick={() => void load()}
            title="ディスプレイ一覧を再取得"
            aria-label="ディスプレイ一覧を再取得"
            style={{ padding: '4px 6px' }}
          >
            <RefreshCw size={12} />
          </button>
        )}
      </div>

      {/* Mini Spatial Screen Topology Strip */}
      {showSpatialStrip && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '7px 9px',
            borderRadius: 12,
            background: 'rgba(9, 13, 24, 0.58)',
            border: '1px solid rgba(255, 255, 255, 0.06)'
          }}
        >
          {monitors.map((mon, idx) => (
            <button
              key={mon.key}
              type="button"
              disabled={!mon.enabled || mon.isPrimary || busyKey !== null || preview}
              onClick={() => void handleSetPrimary(mon)}
              title={mon.isPrimary ? 'メインモニター' : mon.enabled ? 'クリックしてメインモニターにする' : '現在出力 OFF'}
              style={{
                flex: 1,
                minWidth: 0,
                padding: '6px 6px 5px',
                borderRadius: 8,
                background: !mon.enabled
                  ? 'var(--bg-card-inner)'
                  : mon.isPrimary
                    ? 'rgba(59, 130, 246, 0.14)'
                    : 'var(--bg-surface-2)',
                border: !mon.enabled
                  ? '1px dashed var(--border-subtle)'
                  : mon.isPrimary
                    ? '1px solid rgba(59, 130, 246, 0.45)'
                    : '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 2,
                cursor: mon.enabled && !mon.isPrimary && !preview ? 'pointer' : 'default'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, fontWeight: 800, color: mon.enabled ? '#f8fafc' : 'var(--text-muted)' }}>
                <span>#{idx + 1}</span>
                {mon.isPrimary && <Star size={9} color="#fbbf24" fill="#fbbf24" />}
              </div>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  color: mon.enabled ? 'var(--text-secondary)' : 'var(--text-muted)',
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {mon.name}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Tactile Monitor Deck Cards */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: isTight ? 6 : 8
        }}
      >
        {!loadedOnce && monitors.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', margin: 'auto 0' }}>
            モニター情報を読み込み中...
          </div>
        ) : monitors.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', margin: 'auto 0' }}>
            接続中のモニターが見つかりません
          </div>
        ) : (
          monitors.map((mon, idx) => {
            const lockedLast = mon.enabled && activeCount <= 1;
            const isBusy = busyKey === mon.key;
            return (
              <div
                key={mon.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: isTight ? '7px 9px' : '9px 11px',
                  borderRadius: 12,
                  background: mon.enabled ? 'rgba(255, 255, 255, 0.035)' : 'rgba(9, 13, 24, 0.5)',
                  border: `1px solid ${
                    mon.isPrimary && mon.enabled
                      ? 'rgba(52, 211, 153, 0.32)'
                      : mon.enabled
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(255, 255, 255, 0.04)'
                  }`,
                  position: 'relative',
                  overflow: 'hidden',
                  opacity: isBusy ? 0.6 : 1
                }}
              >
                {/* Glowing Left Status Accent Bar */}
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 6,
                    bottom: 6,
                    width: 3,
                    borderRadius: '0 3px 3px 0',
                    background: !mon.enabled
                      ? 'rgba(100, 116, 139, 0.35)'
                      : mon.isPrimary
                        ? '#34d399'
                        : '#38bdf8'
                  }}
                />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1, paddingLeft: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: effW >= 340 ? 14 : 12.5,
                        fontWeight: 800,
                        color: mon.enabled ? '#f8fafc' : 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {mon.name}
                    </span>

                    {mon.isPrimary ? (
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 800,
                          padding: '1px 6px',
                          borderRadius: 5,
                          background: 'rgba(251, 191, 36, 0.16)',
                          border: '1px solid rgba(251, 191, 36, 0.35)',
                          color: '#fcd34d',
                          flexShrink: 0,
                          letterSpacing: '0.04em'
                        }}
                      >
                        MAIN
                      </span>
                    ) : mon.enabled && effW >= 295 ? (
                      <button
                        type="button"
                        disabled={busyKey !== null || preview}
                        onClick={() => void handleSetPrimary(mon)}
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: 5,
                          background: 'rgba(255, 255, 255, 0.05)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          color: 'var(--text-muted)',
                          flexShrink: 0
                        }}
                      >
                        メイン化
                      </button>
                    ) : null}
                  </div>

                  <div style={{ fontSize: 10, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', display: 'flex', gap: 6 }}>
                    <span>DISPLAY {idx + 1}</span>
                    {mon.width > 0 && mon.height > 0 && (
                      <span>{mon.width}×{mon.height}</span>
                    )}
                    {!mon.enabled && <span style={{ color: '#94a3b8' }}>• 出力停止中</span>}
                  </div>
                </div>

                {/* Tactile Hardware Power Key Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={mon.enabled}
                  aria-label={`${mon.name} の電源を${mon.enabled ? 'OFF' : 'ON'}にする`}
                  disabled={busyKey !== null || lockedLast}
                  onClick={() => void handleToggle(mon)}
                  title={
                    lockedLast
                      ? '最後の1台は OFF にできません'
                      : mon.enabled
                        ? 'タップしてこのモニター出力を OFF にする'
                        : 'タップしてこのモニター出力を ON に戻す'
                  }
                  style={{
                    height: isTight ? 28 : 32,
                    minWidth: isTight ? 62 : 70,
                    padding: '0 10px',
                    borderRadius: 8,
                    background: mon.enabled ? 'var(--bg-surface-2)' : 'var(--bg-card-inner)',
                    border: `1px solid ${
                      mon.enabled
                        ? 'rgba(16, 185, 129, 0.45)'
                        : 'var(--border-subtle)'
                    }`,
                    color: mon.enabled ? 'var(--success)' : 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    fontSize: 11,
                    fontWeight: 800,
                    flexShrink: 0,
                    opacity: lockedLast ? 0.58 : 1,
                    cursor: lockedLast ? 'not-allowed' : 'pointer'
                  }}
                >
                  <Power size={12} />
                  <span>{mon.enabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
