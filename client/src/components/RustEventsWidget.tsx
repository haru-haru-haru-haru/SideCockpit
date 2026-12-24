import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { PageId } from '../types/protocol';
import { GameIcon } from './GameIcon';
import { fetchGameHubJson } from '../utils/gameHubCache';
import {
  findNearestMonument,
  formatMonument,
  formatRustHour,
  worldToRustGrid,
  type FormattedMonument,
  type RustLiveData,
  type RustMapData,
  type RustMarker
} from '../utils/rustMapUtils';

interface RustEventsWidgetProps {
  preview?: boolean;
  onNavigate?: (page: PageId) => void;
  onOpenSetup?: () => void;
}

const PREVIEW_MARKERS: RustMarker[] = [
  { id: 1, type: 8, kind: 'heli', x: 1000, y: 3500, rotation: 45, name: 'Patrol Heli' },
  { id: 2, type: 4, kind: 'ch47', x: 1600, y: 2300, rotation: 120, name: 'CH47' },
  { id: 3, type: 9, kind: 'vendor', x: 750, y: 2600, rotation: 0, name: 'Traveling Vendor' },
  { id: 4, type: 6, kind: 'crate', x: 2650, y: 1650, rotation: 0, name: 'Locked Crate' },
  { id: 5, type: 2, kind: 'explosion', x: 1280, y: 1820, rotation: 0, name: 'Debris' }
];

const PREVIEW_MONUMENTS: FormattedMonument[] = [
  { label: 'ミリタリートンネル', shortLabel: 'ミリタリートンネル', isMajor: true, isMilitary: false, x: 1250, y: 1800 },
  { label: 'ロケット発射場', shortLabel: 'ロケット発射場', isMajor: true, isMilitary: false, x: 2650, y: 1650 },
  { label: 'ラージオイルリグ', shortLabel: 'ラージオイルリグ', isMajor: true, isMilitary: false, x: 3450, y: 3350 },
  { label: '飛行場', shortLabel: '飛行場', isMajor: true, isMilitary: false, x: 1050, y: 3450 }
];

export const RustEventsWidget: React.FC<RustEventsWidgetProps> = ({
  preview = false,
  onNavigate,
  onOpenSetup
}) => {
  const [live, setLive] = useState<RustLiveData | null>(() => {
    if (preview) {
      return {
        ok: true,
        info: { serverName: 'JumpRust Main', mapName: 'Procedural', mapSize: 4000, players: 148, maxPlayers: 200, queued: 0 },
        time: { sunrise: 7, sunset: 19.5, time: 14.4 },
        markers: PREVIEW_MARKERS
      };
    }
    try {
      const raw = sessionStorage.getItem('sidecockpit.rust.live.cache');
      if (raw) {
        const parsed = JSON.parse(raw) as RustLiveData;
        if (parsed?.ok) return parsed;
      }
    } catch {}
    return null;
  });
  const [initialLoading, setInitialLoading] = useState(!preview);
  const [mapData, setMapData] = useState<RustMapData | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlightRef = useRef(false);

  const fetchAll = useCallback(async (force = false) => {
    if (preview || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const liveRes = await fetchGameHubJson<RustLiveData>('/api/gamehub/rust/plus/live', {
        ttlMs: 4500,
        force,
        timeoutMs: 14000
      });
      if (liveRes.ok) {
        setLive(liveRes);
        try { sessionStorage.setItem('sidecockpit.rust.live.cache', JSON.stringify(liveRes)); } catch {}
      } else {
        setLive((prev) => (prev?.ok ? prev : liveRes));
      }
      if (liveRes.ok && !mapData?.ok) {
        const mRes = await fetchGameHubJson<RustMapData>('/api/gamehub/rust/plus/map', {
          ttlMs: 30000,
          force,
          timeoutMs: 14000
        });
        setMapData(mRes);
      }
    } catch {
      setLive((prev) => (prev?.ok ? prev : { ok: false, message: 'Rust+ 通信に失敗しました（タイムアウト）', errorKind: 'server_unreachable' }));
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setInitialLoading(false);
    }
  }, [mapData?.ok, preview]);

  useEffect(() => {
    if (preview) return;
    void fetchAll(false);
    const id = window.setInterval(() => {
      if (!document.hidden) void fetchAll(false);
    }, 15000);
    return () => window.clearInterval(id);
  }, [fetchAll, preview]);

  const mapSize = live?.info?.mapSize || 4000;

  const monuments = useMemo<FormattedMonument[]>(() => {
    if (preview) return PREVIEW_MONUMENTS;
    const list: FormattedMonument[] = [];
    for (const m of mapData?.monuments ?? []) {
      const fmt = formatMonument(m);
      if (fmt) list.push(fmt);
    }
    return list;
  }, [mapData?.monuments, preview]);

  const markers = live?.markers ?? [];
  const helis = markers.filter((m) => m.kind === 'heli');
  const ch47s = markers.filter((m) => m.kind === 'ch47');
  const vendors = markers.filter((m) => m.kind === 'vendor');
  const cargos = markers.filter((m) => m.kind === 'cargo');
  const crates = markers.filter((m) => m.kind === 'crate');
  const explosions = markers.filter((m) => m.kind === 'explosion');

  // If the server only ever returns team player markers (zero vending machines & zero world markers),
  // the server restricts Rust+ world map markers -> display "取得不可"; otherwise display "未出現".
  const worldMarkersUnavailable = !preview && live?.ok === true && markers.every((m) => m.kind === 'player');
  const inactiveLabel = worldMarkersUnavailable ? '取得不可' : '未出現';

  const isDay = live?.time ? live.time.time >= live.time.sunrise && live.time.time < live.time.sunset : true;

  const renderLocationText = (mk: RustMarker) => {
    const grid = worldToRustGrid(mk.x, mk.y, mapSize);
    const near = findNearestMonument(mk.x, mk.y, monuments, 460);
    return { grid, near: near ? `${near.shortLabel}付近` : null };
  };

  const eventCards: Array<{
    key: string;
    label: string;
    color: string;
    items: RustMarker[];
  }> = [
    { key: 'heli', label: 'パトロールヘリ', color: '#ef4444', items: helis },
    { key: 'ch47', label: 'CH47 チヌーク', color: '#f97316', items: ch47s },
    { key: 'vendor', label: 'トラベルベンダー', color: '#a855f7', items: vendors },
    { key: 'cargo', label: 'カーゴシップ', color: '#06b6d4', items: cargos }
  ];

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
      {/* Header */}
      <div className="gh-widget-header">
        <div className="gh-widget-title">
          <GameIcon game="rust" size={18} />
          <span>Rust イベント・位置速報</span>
          {live?.ok && live.time && (
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: isDay ? '#fbbf24' : '#818cf8', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
              {isDay ? '昼' : '夜'} {formatRustHour(live.time.time)}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {!preview && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 24, padding: '0 7px', fontSize: 10.5 }}
              disabled={loading}
              onClick={() => void fetchAll(true)}
            >
              <RefreshCw size={10} />
            </button>
          )}
          {onNavigate && !preview && (
            <button
              type="button"
              className="ghost-btn"
              style={{ padding: '2px 6px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 2 }}
              onClick={() => onNavigate('gamehub')}
            >
              <span>詳細</span>
              <ChevronRight size={12} />
            </button>
          )}
        </div>
      </div>

      {initialLoading && !live?.ok && !preview ? (
        <div style={{ flex: 1, borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
          読み込み中...
        </div>
      ) : !live?.ok && !preview ? (() => {
        const kind = live?.errorKind ?? 'unpaired';
        return (
          <div style={{ flex: 1, borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 14, textAlign: 'center', gap: 8 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: kind === 'server_unreachable' ? '#cbd5e1' : 'var(--text-primary)' }}>
              {kind === 'server_unreachable'
                ? 'サーバー側 Rust+ 通信エラー'
                : kind === 'auth'
                  ? 'Rust+ の再連携が必要です'
                  : 'Rust+ 未接続'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.55 }}>
              {live?.message || 'Rust+ をペアリングするとヘリ・CH47・ベンダー・クレート位置が自動表示されます'}
            </div>
            {kind === 'server_unreachable' ? (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 30, padding: '0 12px', fontSize: 11.5 }}
                disabled={loading}
                onClick={() => void fetchAll(true)}
              >
                <RefreshCw size={11} /> 再試行
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 30, padding: '0 12px', fontSize: 11.5 }}
                onClick={() => {
                  if (onOpenSetup) onOpenSetup();
                  else if (onNavigate) onNavigate('gamehub');
                }}
              >
                {kind === 'auth' ? 'Rust+ 再連携を開く' : 'Rust+ セットアップ'}
              </button>
            )}
          </div>
        );
      })() : (
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7, paddingRight: 2 }}>
          {/* Moving World Events (container-responsive grid) */}
          <div className="gh-events-grid">
            {eventCards.map((ev) => {
              const active = ev.items.length > 0;
              const first = active ? renderLocationText(ev.items[0]) : null;
              return (
                <div
                  key={ev.key}
                  style={{
                    padding: '7px 9px',
                    borderRadius: 10,
                    background: active ? `${ev.color}1e` : 'var(--bg-card-inner)',
                    border: active ? `1px solid ${ev.color}80` : '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: active ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                      <span style={{ width: 7, height: 7, borderRadius: 999, background: active ? ev.color : 'rgba(148,163,184,0.35)', flexShrink: 0 }} />
                      {ev.label}
                    </span>
                    {active && first ? (
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12.5,
                          fontWeight: 900,
                          padding: '1px 7px',
                          borderRadius: 6,
                          background: ev.color,
                          color: '#fff'
                        }}
                      >
                        {first.grid}
                      </span>
                    ) : (
                      <span style={{ fontSize: 10, color: worldMarkersUnavailable ? '#f87171' : 'var(--text-muted)' }}>{inactiveLabel}</span>
                    )}
                  </div>
                  {active && first && (
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span>{first.near ?? '移動中'}</span>
                      {ev.items.length > 1 && (
                        <span style={{ fontFamily: 'var(--font-mono)', color: ev.color }}>
                          +{ev.items.slice(1).map((x) => worldToRustGrid(x.x, x.y, mapSize)).join(', ')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Locked Crates Status */}
          <div style={{ padding: '7px 9px', borderRadius: 10, background: crates.length > 0 ? 'rgba(234,179,8,0.12)' : 'var(--bg-card-inner)', border: crates.length > 0 ? '1px solid rgba(234,179,8,0.45)' : '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: crates.length > 0 ? 5 : 0 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 800, color: crates.length > 0 ? '#fde047' : 'var(--text-secondary)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: crates.length > 0 ? '#eab308' : 'rgba(148,163,184,0.35)' }} />
                ロックドクレート
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: crates.length > 0 ? '#fde047' : worldMarkersUnavailable ? '#f87171' : 'var(--text-muted)' }}>
                {crates.length > 0 ? `${crates.length}個 湧き中` : inactiveLabel}
              </span>
            </div>
            {crates.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {crates.map((c) => {
                  const loc = renderLocationText(c);
                  return (
                    <span
                      key={`cr-${c.id}`}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(234,179,8,0.22)',
                        color: '#fef08a',
                        border: '1px solid rgba(234,179,8,0.45)'
                      }}
                    >
                      <span style={{ fontFamily: 'var(--font-mono)' }}>{loc.grid}</span>
                      {loc.near ? ` (${loc.near})` : ''}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Debris / Explosions */}
          <div style={{ padding: '7px 9px', borderRadius: 10, background: explosions.length > 0 ? 'rgba(239,68,68,0.15)' : 'var(--bg-card-inner)', border: explosions.length > 0 ? '1px solid rgba(239,68,68,0.5)' : '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: explosions.length > 0 ? 5 : 0 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 800, color: explosions.length > 0 ? '#fca5a5' : 'var(--text-secondary)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: explosions.length > 0 ? '#ef4444' : 'rgba(148,163,184,0.35)' }} />
                残骸 / 墜落・爆発
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: explosions.length > 0 ? '#fca5a5' : worldMarkersUnavailable ? '#f87171' : 'var(--text-muted)' }}>
                {explosions.length > 0 ? `${explosions.length}件 発生中` : inactiveLabel}
              </span>
            </div>
            {explosions.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {explosions.map((ex) => {
                  const loc = renderLocationText(ex);
                  return (
                    <span key={`ex-${ex.id}`} style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: 'rgba(239,68,68,0.28)', color: '#fecaca', border: '1px solid rgba(248,113,113,0.45)' }}>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>{loc.grid}</span>
                      {loc.near ? ` (${loc.near})` : ''}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
