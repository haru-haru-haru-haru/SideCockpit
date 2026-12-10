import React from 'react';
import { ChevronRight, Cpu, LayoutTemplate } from 'lucide-react';
import { ConcentricRings } from './ConcentricRings';
import type { SystemSnapshot } from '../types/protocol';

export type PcStatusLayoutVariant = 'rings' | 'bars' | 'tiles' | 'graph';

export const PC_STATUS_VARIANTS: Array<{ id: PcStatusLayoutVariant; label: string }> = [
  { id: 'rings', label: 'リング' },
  { id: 'bars', label: 'バー' },
  { id: 'tiles', label: '数値パネル' },
  { id: 'graph', label: 'グラフ' }
];

interface PcStatusWidgetProps {
  system: SystemSnapshot;
  gridW: number;
  gridH: number;
  pxW?: number;
  pxH?: number;
  variant?: string | null;
  onChangeVariant: (next: PcStatusLayoutVariant) => void;
  onOpenDetail: () => void;
}

function formatRate(kbps: number): string {
  return kbps >= 1024 ? `${(kbps / 1024).toFixed(1)} MB/s` : `${Math.round(kbps)} KB/s`;
}

function metricColor(pct: number, normal = 'var(--accent-primary)'): string {
  if (pct >= 92) return 'var(--danger)';
  if (pct >= 80) return 'var(--warning)';
  return normal;
}

export const PcStatusWidget: React.FC<PcStatusWidgetProps> = ({
  system,
  gridW,
  gridH,
  pxW = 0,
  pxH = 0,
  variant,
  onChangeVariant,
  onOpenDetail
}) => {
  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const activeVariant: PcStatusLayoutVariant =
    variant === 'bars' || variant === 'tiles' || variant === 'graph' || variant === 'rings'
      ? variant
      : 'rings';

  const cycleVariant = (e: React.MouseEvent) => {
    e.stopPropagation();
    const idx = PC_STATUS_VARIANTS.findIndex((v) => v.id === activeVariant);
    const next = PC_STATUS_VARIANTS[(idx + 1) % PC_STATUS_VARIANTS.length].id;
    onChangeVariant(next);
  };

  const cpuPct = Math.round(system.cpuPercent);
  const gpuPct = Math.round(system.gpuPercent);
  const memPct = Math.round(system.memoryPercent);
  const cpuTemp = system.cpuTempC !== null ? `${Math.round(system.cpuTempC)}℃` : '--℃';
  const gpuTemp = system.gpuTempC !== null ? `${Math.round(system.gpuTempC)}℃` : '--℃';

  const isRow1 = gridH <= 1 || effH < 122;
  const isBig = effW >= 460 && effH >= 280;
  const stackRing = effW < 245 && effH >= 158;
  const ringSize = Math.max(
    44,
    Math.min(
      210,
      Math.round(
        stackRing
          ? Math.min(effW - 34, Math.max(44, effH - 118))
          : Math.min(effW * 0.36, Math.max(44, effH - 58) * 0.84)
      )
    )
  );
  const showDetailTemp = effW >= 320;
  const showLegendTemp = effW >= 195;
  const showExtraFooter = effH >= 240;
  const tileValSize = Math.round(Math.max(14, Math.min(44, Math.min(effW * 0.068, effH * 0.14))));
  const tileLabelSize = isBig ? 13 : 10;
  const tileSubSize = isBig ? 13 : 10;
  const isCompactRow1 = effW < 235;
  const isTightBar = effH < 195;

  // Compact 1-row strip (adapts cleanly for any variant when h=1)
  if (isRow1) {
    const cpuTone = metricColor(cpuPct, '#3B82F6');
    const gpuTone = metricColor(gpuPct, '#93C5FD');
    const ramTone = metricColor(memPct, 'rgba(243, 244, 246, 0.72)');
    return (
      <div
        className="card"
        onClick={onOpenDetail}
        style={{
          height: '100%',
          padding: isCompactRow1 ? '6px 8px' : '8px 12px',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: isCompactRow1 ? 4 : 10,
          cursor: 'pointer'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: isCompactRow1 ? 6 : 12, flex: 1, minWidth: 0, justifyContent: 'space-around' }}>
          <div className="pc-mini-stat" style={isCompactRow1 ? { gap: 3, fontSize: 10 } : undefined}>
            {!isCompactRow1 && <span className="dot" style={{ background: cpuTone }} />}
            <span className="pc-mini-k" style={isCompactRow1 ? { color: cpuTone, fontSize: 10 } : undefined}>CPU</span>
            <strong className="pc-mini-v" style={isCompactRow1 ? { fontSize: 11, color: cpuPct >= 80 ? cpuTone : undefined } : { color: cpuPct >= 80 ? cpuTone : undefined }}>{cpuPct}%</strong>
            {showDetailTemp && <span className="pc-mini-t">{cpuTemp}</span>}
          </div>
          <div className="pc-mini-stat" style={isCompactRow1 ? { gap: 3, fontSize: 10 } : undefined}>
            {!isCompactRow1 && <span className="dot" style={{ background: gpuTone }} />}
            <span className="pc-mini-k" style={isCompactRow1 ? { color: gpuTone, fontSize: 10 } : undefined}>GPU</span>
            <strong className="pc-mini-v" style={isCompactRow1 ? { fontSize: 11, color: gpuPct >= 80 ? gpuTone : undefined } : { color: gpuPct >= 80 ? gpuTone : undefined }}>{gpuPct}%</strong>
            {showDetailTemp && <span className="pc-mini-t">{gpuTemp}</span>}
          </div>
          <div className="pc-mini-stat" style={isCompactRow1 ? { gap: 3, fontSize: 10 } : undefined}>
            {!isCompactRow1 && <span className="dot" style={{ background: ramTone }} />}
            <span className="pc-mini-k" style={isCompactRow1 ? { color: ramTone, fontSize: 10 } : undefined}>RAM</span>
            <strong className="pc-mini-v" style={isCompactRow1 ? { fontSize: 11, color: memPct >= 80 ? ramTone : undefined } : { color: memPct >= 80 ? ramTone : undefined }}>{memPct}%</strong>
          </div>
        </div>
        {effW >= 210 && <ChevronRight size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />}
      </div>
    );
  }

  const buildSpark = (vals: number[]) => {
    if (vals.length < 2) return '';
    return vals
      .map((v, i) => {
        const px = (i / Math.max(1, vals.length - 1)) * 280;
        const py = 84 - (Math.max(0, Math.min(100, v)) / 100) * 76;
        return `${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(' ');
  };

  const cpuClr = metricColor(cpuPct, '#3B82F6');
  const gpuClr = metricColor(gpuPct, '#93C5FD');
  const memClr = metricColor(memPct, 'rgba(243, 244, 246, 0.72)');

  return (
    <div
      className="card"
      onClick={onOpenDetail}
      style={{ height: '100%', width: '100%', textAlign: 'left', cursor: 'pointer' }}
    >
      <div className="card-header" style={{ width: '100%', marginBottom: isTightBar ? 5 : 8 }}>
        <div className="card-title">
          <Cpu size={14} color="var(--text-secondary)" />
          <span>{effW < 205 ? 'PC' : 'PCの状態'}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <button
            className="pc-variant-btn"
            onClick={cycleVariant}
            title="表示レイアウトを切替（リング / バー / 数値パネル / グラフ）"
          >
            <LayoutTemplate size={11} />
            {effW >= 165 && (
              <span>
                {activeVariant === 'tiles' && effW < 250
                  ? 'パネル'
                  : PC_STATUS_VARIANTS.find((v) => v.id === activeVariant)?.label}
              </span>
            )}
          </button>
          {effW >= 180 && <ChevronRight size={14} color="var(--text-muted)" />}
        </div>
      </div>

      {/* Layout 1: RINGS */}
      {activeVariant === 'rings' && (
          <div
            className="pc-status-body"
            style={{
              flexDirection: stackRing ? 'column' : 'row',
              justifyContent: 'center',
              gap: stackRing ? 8 : isBig ? 28 : effW >= 340 ? 18 : 10,
              overflow: 'hidden'
            }}
          >
            <ConcentricRings
              cpu={system.cpuPercent}
              gpu={system.gpuPercent}
              memory={system.memoryPercent}
              size={ringSize}
            />
            <div className="pc-legend" style={{ gap: isBig ? 14 : showExtraFooter ? 9 : 4, fontSize: isBig ? 16 : effW >= 340 ? 13 : 11, minWidth: 0, maxWidth: isBig ? 280 : undefined }}>
            <div className="pc-legend-row">
              <span className="dot" style={{ background: cpuClr }} />
              <span className="pc-legend-label">CPU</span>
              <span className="pc-legend-val" style={{ color: cpuPct >= 80 ? cpuClr : undefined }}>{cpuPct}%</span>
              {showLegendTemp && <span className="pc-legend-temp">{cpuTemp}</span>}
            </div>
            <div className="pc-legend-row">
              <span className="dot" style={{ background: gpuClr }} />
              <span className="pc-legend-label">GPU</span>
              <span className="pc-legend-val" style={{ color: gpuPct >= 80 ? gpuClr : undefined }}>{gpuPct}%</span>
              {showLegendTemp && <span className="pc-legend-temp">{gpuTemp}</span>}
            </div>
            <div className="pc-legend-row">
              <span className="dot" style={{ background: memClr }} />
              <span className="pc-legend-label">RAM</span>
              <span className="pc-legend-val" style={{ color: memPct >= 80 ? memClr : undefined }}>{memPct}%</span>
              {showDetailTemp && system.memoryTotalGb > 0 && (
                <span className="pc-legend-temp">
                  {system.memoryUsedGb.toFixed(0)}/{system.memoryTotalGb.toFixed(0)}GB
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Layout 2: BARS */}
      {activeVariant === 'bars' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-evenly', gap: isTightBar ? 4 : 8 }}>
          {[
            { label: 'CPU', pct: cpuPct, sub: cpuTemp, color: cpuClr },
            { label: 'GPU', pct: gpuPct, sub: gpuTemp, color: gpuClr },
            {
              label: effW < 190 ? 'RAM' : 'メモリ',
              pct: memPct,
              sub: system.memoryTotalGb > 0 ? `${system.memoryUsedGb.toFixed(1)}/${system.memoryTotalGb.toFixed(0)}GB` : '',
              color: memClr
            }
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', flexDirection: 'column', gap: isTightBar ? 2 : 4, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 4, fontSize: isBig ? 15 : isTightBar ? 11 : 12, fontVariantNumeric: 'tabular-nums', minWidth: 0 }}>
                  <span style={{ fontWeight: 600, color: row.pct >= 80 ? row.color : 'var(--text-secondary)', flexShrink: 0 }}>{row.label}</span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0, overflow: 'hidden', fontFamily: 'var(--font-mono)' }}>
                    {row.sub && effW >= 160 && (
                      <span style={{ fontSize: isBig ? 13 : 10, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.sub}
                      </span>
                    )}
                    <strong style={{ fontSize: isBig ? 18 : isTightBar ? 12 : 14, color: row.pct >= 80 ? row.color : 'var(--text-primary)', flexShrink: 0 }}>{row.pct}%</strong>
                  </div>
                </div>
                <div className="pc-bar-track" style={{ height: isBig ? 9 : isTightBar ? 6 : 7 }}>
                <div className="pc-bar-fill" style={{ width: `${row.pct}%`, background: row.color }} />
              </div>
            </div>
          ))}

          {showExtraFooter && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', paddingTop: 2 }}>
              <span>↓ {formatRate(system.networkDownKbps)}</span>
              <span>↑ {formatRate(system.networkUpKbps)}</span>
            </div>
          )}
        </div>
      )}

      {/* Layout 3: HERO TILES */}
      {activeVariant === 'tiles' && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: effW < 250 ? '1fr' : 'repeat(3, minmax(0, 1fr))',
            gap: effW < 260 ? 4 : 8
          }}
        >
          {[
            { label: 'CPU', pct: cpuPct, sub: cpuTemp, color: cpuClr },
            { label: 'GPU', pct: gpuPct, sub: gpuTemp, color: gpuClr },
            {
              label: 'RAM',
              pct: memPct,
              sub: system.memoryTotalGb > 0 ? `${system.memoryUsedGb.toFixed(0)}GB` : '',
              color: memClr
            }
          ].map((tile) => {
            const isWarn = tile.pct >= 80;
            const isCrit = tile.pct >= 92;
            return (
              <div
                key={tile.label}
                style={{
                  borderRadius: 10,
                  background: isCrit
                    ? 'rgba(239, 68, 68, 0.12)'
                    : isWarn
                      ? 'rgba(245, 158, 11, 0.1)'
                      : 'var(--bg-card-inner)',
                  border: isCrit
                    ? '1px solid rgba(239, 68, 68, 0.4)'
                    : isWarn
                      ? '1px solid rgba(245, 158, 11, 0.35)'
                      : '1px solid var(--border-subtle)',
                  padding: effW < 250 ? '3px 8px' : '6px 4px',
                  display: 'flex',
                  flexDirection: effW < 250 ? 'row' : 'column',
                  alignItems: 'center',
                  justifyContent: effW < 250 ? 'space-between' : 'center',
                  gap: 2,
                  minWidth: 0,
                  overflow: 'hidden'
                }}
              >
                <span style={{ fontSize: tileLabelSize, fontWeight: 600, color: isWarn ? tile.color : 'var(--text-secondary)' }}>{tile.label}</span>
                <span style={{ fontSize: tileValSize, fontWeight: 700, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: isWarn ? tile.color : 'var(--text-primary)', lineHeight: 1.1 }}>
                  {tile.pct}%
                </span>
                {tile.sub && effW >= 180 && (
                  <span style={{ fontSize: tileSubSize, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{tile.sub}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Layout 4: LIVE GRAPH */}
      {activeVariant === 'graph' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', flexWrap: 'wrap', gap: 4 }}>
            <span style={{ color: cpuClr, fontWeight: 600 }}>CPU {cpuPct}%{effW >= 290 ? ` (${cpuTemp})` : ''}</span>
            <span style={{ color: gpuClr, fontWeight: 600 }}>GPU {gpuPct}%{effW >= 290 ? ` (${gpuTemp})` : ''}</span>
            <span style={{ color: memClr, fontWeight: 600 }}>RAM {memPct}%</span>
          </div>

          <div
            style={{
              flex: 1,
              minHeight: 36,
              borderRadius: 10,
              background: 'var(--bg-card-inner)',
              border: '1px solid var(--border-subtle)',
              padding: '5px 6px',
              display: 'flex',
              flexDirection: 'column'
            }}
          >
            <svg viewBox="0 0 280 90" preserveAspectRatio="none" style={{ width: '100%', flex: 1 }}>
              {[25, 50, 75].map((p) => {
                const y = 84 - (p / 100) * 76;
                return (
                  <line key={p} x1={0} y1={y} x2={280} y2={y} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                );
              })}
              <polyline fill="none" stroke={cpuClr} strokeWidth="2" vectorEffect="non-scaling-stroke" points={buildSpark(system.history.map((h) => h.cpuPercent))} />
              <polyline fill="none" stroke={gpuClr} strokeWidth="1.8" strokeDasharray="4 2" vectorEffect="non-scaling-stroke" points={buildSpark(system.history.map((h) => h.gpuPercent))} />
              <polyline fill="none" stroke={memClr} strokeWidth="1.6" strokeOpacity="0.85" vectorEffect="non-scaling-stroke" points={buildSpark(system.history.map((h) => h.memoryPercent))} />
            </svg>
          </div>

          {showExtraFooter && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', gap: 6, overflow: 'hidden' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                NET ↓ {formatRate(system.networkDownKbps)} / ↑ {formatRate(system.networkUpKbps)}
              </span>
              {system.drives[0] && (
                <span style={{ flexShrink: 0 }}>{system.drives[0].name} {Math.round(system.drives[0].usagePercent)}%</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
