import React from 'react';
import { Activity, ArrowDown, ArrowUp, Wifi } from 'lucide-react';
import type { SystemSnapshot } from '../types/protocol';

interface NetWidgetProps {
  system: SystemSnapshot;
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  onOpenDetail?: () => void;
}

function splitNetSpeed(kbps: number): { value: string; unit: string } {
  const safe = Math.max(0, kbps);
  if (safe >= 1000) {
    const mbps = safe / 1000;
    return {
      value: mbps >= 100 ? mbps.toFixed(0) : mbps.toFixed(1),
      unit: 'Mbps'
    };
  }
  return {
    value: String(Math.round(safe)),
    unit: 'kbps'
  };
}

function formatAxisCompact(kbps: number): string {
  if (kbps >= 1000) {
    const m = kbps / 1000;
    return `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  return `${Math.round(kbps)}k`;
}

function pickNiceCeiling(peakKbps: number): number {
  const candidates = [
    100, 250, 500,
    1000, 2500, 5000,
    10000, 25000, 50000,
    100000, 250000, 500000, 1000000
  ];
  for (const c of candidates) {
    if (peakKbps <= c * 0.9) return c;
  }
  return Math.ceil(peakKbps / 100000) * 100000;
}

function formatLinkSpeed(mbps: number): string {
  if (!mbps || mbps <= 0) return '';
  if (mbps >= 1000) {
    const g = mbps / 1000;
    return Number.isInteger(g) ? `${g} Gbps` : `${g.toFixed(1)} Gbps`;
  }
  return `${mbps} Mbps`;
}

export const NetWidget: React.FC<NetWidgetProps> = ({
  system,
  gridW = 5,
  gridH = 3,
  pxW = 0,
  pxH = 0,
  onOpenDetail
}) => {
  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const isOneRow = gridH <= 1 || effH < 115;
  const isTight = effW < 280 || effH < 175;

  const curDownKbps = system.netDownKbps ?? Math.round((system.networkDownKbps ?? 0) * 8.192 * 10) / 10;
  const curUpKbps = system.netUpKbps ?? Math.round((system.networkUpKbps ?? 0) * 8.192 * 10) / 10;

  const windowPoints = system.history.slice(-16);
  const downSeries = windowPoints.map((p) => p.netDownKbps ?? 0);
  const upSeries = windowPoints.map((p) => p.netUpKbps ?? 0);

  const maxDown = Math.max(curDownKbps, ...downSeries, 0);
  const maxUp = Math.max(curUpKbps, ...upSeries, 0);
  const downCeil = pickNiceCeiling(Math.max(maxDown, 10));
  const upCeil = pickNiceCeiling(Math.max(maxUp, 10));

  const curDownFmt = splitNetSpeed(curDownKbps);
  const curUpFmt = splitNetSpeed(curUpKbps);
  const maxDownFmt = splitNetSpeed(maxDown);
  const maxUpFmt = splitNetSpeed(maxUp);

  const pingVal = system.networkPingMs;
  const pingText =
    pingVal === null || pingVal === undefined
      ? '-- ms'
      : pingVal < 1
        ? '<1 ms'
        : `${Math.round(pingVal)} ms`;
  const pingColor =
    pingVal === null || pingVal === undefined
      ? '#94a3b8'
      : pingVal <= 25
        ? '#34d399'
        : pingVal <= 65
          ? '#fbbf24'
          : '#f87171';

  const linkText = [system.networkMediaLabel, formatLinkSpeed(system.networkLinkSpeedMbps ?? 0)]
    .filter(Boolean)
    .join(' ');

  if (isOneRow) {
    return (
      <div
        className="card"
        onClick={onOpenDetail}
        style={{
          height: '100%',
          padding: '6px 12px',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          cursor: onOpenDetail ? 'pointer' : undefined
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontVariantNumeric: 'tabular-nums', minWidth: 0 }}>
          <Activity size={14} color="#34d399" style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 13, fontWeight: 800, color: '#34d399' }}>
            ↓ {curDownFmt.value} <span style={{ fontSize: 10, fontWeight: 600 }}>{curDownFmt.unit}</span>
          </span>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#fb923c' }}>
            ↑ {curUpFmt.value} <span style={{ fontSize: 10, fontWeight: 600 }}>{curUpFmt.unit}</span>
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, flexShrink: 0 }}>
          <span style={{ color: pingColor, fontWeight: 800 }}>{pingText}</span>
          {effW >= 400 && linkText && <span style={{ color: 'var(--text-muted)' }}>{linkText}</span>}
        </div>
      </div>
    );
  }

  // Symmetrical Mirrored Dual-Channel Oscilloscope (Top = Download Emerald, Bottom = Upload Coral-Amber)
  const vbW = 360;
  const vbH = 110;
  const midY = vbH / 2;
  const halfPlot = midY - 6;

  const buildMirroredUp = (series: number[], ceil: number) => {
    const padded = series.length >= 2 ? series : [0, ...(series.length === 1 ? series : [0])];
    return padded.map((v, i) => {
      const x = (i / Math.max(1, padded.length - 1)) * vbW;
      const ratio = Math.max(0, Math.min(1, v / ceil));
      const y = midY - halfPlot * ratio;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
  };

  const buildMirroredDown = (series: number[], ceil: number) => {
    const padded = series.length >= 2 ? series : [0, ...(series.length === 1 ? series : [0])];
    return padded.map((v, i) => {
      const x = (i / Math.max(1, padded.length - 1)) * vbW;
      const ratio = Math.max(0, Math.min(1, v / ceil));
      const y = midY + halfPlot * ratio;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
  };

  const dlPts = buildMirroredUp(downSeries, downCeil).join(' ');
  const ulPts = buildMirroredDown(upSeries, upCeil).join(' ');
  const dlArea = `0,${midY} ${dlPts} ${vbW},${midY}`;
  const ulArea = `0,${midY} ${ulPts} ${vbW},${midY}`;

  return (
    <section
      className="card"
      onClick={onOpenDetail}
      style={{
        height: '100%',
        padding: isTight ? '10px 11px' : '13px 15px',
        gap: isTight ? 7 : 9,
        cursor: onOpenDetail ? 'pointer' : undefined
      }}
    >
      {/* Header with integrated Link + Ping status pills */}
      <div className="card-header" style={{ marginBottom: 0 }}>
        <div className="card-title">
          <Activity size={15} color="#34d399" />
          <span>通信モニタ</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {linkText && effW >= 295 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10,
                fontWeight: 700,
                padding: '2px 7px',
                borderRadius: 6,
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--text-secondary)'
              }}
            >
              <Wifi size={10} color="#38bdf8" />
              <span>{linkText}</span>
            </span>
          )}
          <span
            style={{
              fontSize: 10,
              fontWeight: 800,
              padding: '2px 8px',
              borderRadius: 999,
              background: `${pingColor}1a`,
              border: `1px solid ${pingColor}44`,
              color: pingColor,
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            Ping {pingText}
          </span>
        </div>
      </div>

      {/* Dual Telemetry Cards (Download Emerald / Upload Amber) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: isTight ? 6 : 8,
          fontVariantNumeric: 'tabular-nums'
        }}
      >
        {/* Download Card */}
        <div
          style={{
            padding: isTight ? '6px 8px' : '8px 10px',
            borderRadius: 10,
            background: 'var(--bg-card-inner)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            minWidth: 0
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10, fontWeight: 600 }}>
            <span style={{ color: 'var(--accent-primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <ArrowDown size={11} />
              <span>下り RX</span>
            </span>
            {effW >= 290 && (
              <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                Peak {maxDownFmt.value} {maxDownFmt.unit}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: effW >= 360 ? 22 : 17, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.05 }}>
              {curDownFmt.value}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-primary)' }}>{curDownFmt.unit}</span>
          </div>
        </div>

        {/* Upload Card */}
        <div
          style={{
            padding: isTight ? '6px 8px' : '8px 10px',
            borderRadius: 10,
            background: 'var(--bg-card-inner)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            minWidth: 0
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10, fontWeight: 600 }}>
            <span style={{ color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <ArrowUp size={11} />
              <span>上り TX</span>
            </span>
            {effW >= 290 && (
              <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                Peak {maxUpFmt.value} {maxUpFmt.unit}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: effW >= 360 ? 22 : 17, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.05 }}>
              {curUpFmt.value}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>{curUpFmt.unit}</span>
          </div>
        </div>
      </div>

      {/* Symmetrical Bidirectional Waveform Scope */}
      <div
        style={{
          flex: 1,
          minHeight: 62,
          borderRadius: 12,
          background: 'rgba(9, 13, 24, 0.65)',
          border: '1px solid rgba(255, 255, 255, 0.06)',
          padding: '6px 8px',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <svg viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="none" style={{ width: '100%', height: '100%', flex: 1 }}>
          <defs>
            <linearGradient id="rxScopeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.04" />
            </linearGradient>
            <linearGradient id="txScopeGrad" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#fb923c" stopOpacity="0.42" />
              <stop offset="100%" stopColor="#fb923c" stopOpacity="0.04" />
            </linearGradient>
          </defs>

          {/* Top & Bottom dotted limits + Center 0 baseline */}
          <line x1={0} y1={6} x2={vbW} y2={6} stroke="rgba(52, 211, 153, 0.14)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={midY} x2={vbW} y2={midY} stroke="rgba(255, 255, 255, 0.18)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={vbH - 6} x2={vbW} y2={vbH - 6} stroke="rgba(251, 146, 60, 0.14)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />

          <polygon points={dlArea} fill="url(#rxScopeGrad)" />
          <polygon points={ulArea} fill="url(#txScopeGrad)" />
          <polyline fill="none" stroke="#34d399" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={dlPts} />
          <polyline fill="none" stroke="#fb923c" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={ulPts} />
        </svg>

        <span
          style={{
            position: 'absolute',
            top: 4,
            right: 7,
            fontSize: 9,
            fontWeight: 700,
            color: 'rgba(52, 211, 153, 0.72)',
            fontVariantNumeric: 'tabular-nums',
            pointerEvents: 'none'
          }}
        >
          ↑ {formatAxisCompact(downCeil)}
        </span>
        <span
          style={{
            position: 'absolute',
            bottom: 4,
            right: 7,
            fontSize: 9,
            fontWeight: 700,
            color: 'rgba(251, 146, 60, 0.72)',
            fontVariantNumeric: 'tabular-nums',
            pointerEvents: 'none'
          }}
        >
          ↓ {formatAxisCompact(upCeil)}
        </span>
      </div>
    </section>
  );
};
