import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Maximize2, Minus, Plus, RefreshCw } from 'lucide-react';
import type { PageId } from '../types/protocol';
import { GameIcon } from './GameIcon';
import { fetchGameHubJson } from '../utils/gameHubCache';
import {
  formatMonument,
  formatRustHour,
  worldToRustGrid,
  type FormattedMonument,
  type RustErrorKind,
  type RustLiveData,
  type RustMapData,
  type RustMarker,
  type RustTeamMember
} from '../utils/rustMapUtils';

interface RustLiveMapWidgetProps {
  preview?: boolean;
  compact?: boolean;
  onNavigate?: (page: PageId) => void;
  onOpenSetup?: () => void;
}

const PREVIEW_MARKERS: RustMarker[] = [
  { id: 1, type: 8, kind: 'heli', x: 2600, y: 2700, rotation: 45, name: 'Patrol Heli' },
  { id: 2, type: 4, kind: 'ch47', x: 1300, y: 2900, rotation: 120, name: 'CH47' },
  { id: 3, type: 5, kind: 'cargo', x: 3550, y: 1200, rotation: 210, name: 'Cargo Ship' },
  { id: 4, type: 6, kind: 'crate', x: 1900, y: 1650, rotation: 0, name: 'Locked Crate' },
  { id: 5, type: 9, kind: 'vendor', x: 2100, y: 2350, rotation: 0, name: 'Traveling Vendor' },
  { id: 6, type: 2, kind: 'explosion', x: 2450, y: 1850, rotation: 0, name: 'Debris' }
];

const PREVIEW_TEAM: RustTeamMember[] = [
  { steamId: '1', name: 'haru', x: 2050, y: 2100, isOnline: true, isAlive: true },
  { steamId: '2', name: 'mate1', x: 2220, y: 1960, isOnline: true, isAlive: true }
];

const PREVIEW_MONUMENTS: FormattedMonument[] = [
  { label: 'ミリタリートンネル', shortLabel: 'ミリタリートンネル', isMajor: true, isMilitary: false, x: 1250, y: 1800 },
  { label: 'ロケット発射場', shortLabel: 'ロケット発射場', isMajor: true, isMilitary: false, x: 2650, y: 1650 },
  { label: 'ラージオイルリグ', shortLabel: 'ラージオイルリグ', isMajor: true, isMilitary: false, x: 3450, y: 3350 },
  { label: 'アウトポスト', shortLabel: 'アウトポスト', isMajor: true, isMilitary: false, x: 1950, y: 2450 }
];

const RUST_LIVE_CACHE_KEY = 'sidecockpit.rust.live.cache';

function readCachedRustLive(): RustLiveData | null {
  try {
    const raw = sessionStorage.getItem(RUST_LIVE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RustLiveData;
    return parsed?.ok ? parsed : null;
  } catch {
    return null;
  }
}

export const RustLiveMapWidget: React.FC<RustLiveMapWidgetProps> = ({
  preview = false,
  compact = false,
  onNavigate,
  onOpenSetup
}) => {
  const [mapData, setMapData] = useState<RustMapData | null>(null);
  const [live, setLive] = useState<RustLiveData | null>(() =>
    preview
      ? {
          ok: true,
          info: { serverName: 'Rust Live Tactical Map', mapName: 'Procedural', mapSize: 4000, players: 148, maxPlayers: 200, queued: 0 },
          time: { sunrise: 7, sunset: 19.5, time: 14.4 },
          markers: PREVIEW_MARKERS,
          teamMembers: PREVIEW_TEAM
        }
      : readCachedRustLive()
  );
  const [initialLoading, setInitialLoading] = useState(!preview);
  const [loading, setLoading] = useState(false);
  const [reauthing, setReauthing] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveErrorKind, setLiveErrorKind] = useState<RustErrorKind | null>(null);
  const inFlightRef = useRef(false);
  const [showMonuments, setShowMonuments] = useState(true);
  const [showVending, setShowVending] = useState(false);

  // Unified multi-pointer Zoom & Pan state + exact 1:1 square sizing
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [squareSide, setSquareSide] = useState(280);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const panRef = useRef({ x: 0, y: 0 });
  panRef.current = pan;

  const showMapViewport = preview || Boolean(live?.ok || mapData?.ok);

  const clampPan = useCallback((nx: number, ny: number, z: number) => {
    const el = viewportRef.current;
    if (!el || z <= 1) return { x: 0, y: 0 };
    const maxX = Math.max(0, (squareSide * z - el.clientWidth) / 2 + 40);
    const maxY = Math.max(0, (squareSide * z - el.clientHeight) / 2 + 40);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny))
    };
  }, [squareSide]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, focusClientX?: number, focusClientY?: number) => {
      const oldZoom = zoomRef.current;
      const nextZoom = Math.max(1, Math.min(6, nextZoomRaw));
      let nextPan = panRef.current;

      if (focusClientX !== undefined && focusClientY !== undefined && oldZoom > 0) {
        const rect = viewportRef.current?.getBoundingClientRect();
        if (rect) {
          const offsetX = focusClientX - (rect.left + rect.width / 2);
          const offsetY = focusClientY - (rect.top + rect.height / 2);
          const scaleChange = nextZoom / oldZoom;
          nextPan = {
            x: nextPan.x * scaleChange + offsetX * (1 - scaleChange),
            y: nextPan.y * scaleChange + offsetY * (1 - scaleChange)
          };
        }
      }

      const clamped = clampPan(nextPan.x, nextPan.y, nextZoom);
      zoomRef.current = nextZoom;
      panRef.current = clamped;
      setZoom(nextZoom);
      setPan(clamped);
    },
    [clampPan]
  );

  // Measure viewport so map stays a strict 1:1 square even in wide horizontal widgets
  useEffect(() => {
    if (!showMapViewport) return;
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const side = Math.max(120, Math.floor(Math.min(el.clientWidth, el.clientHeight)));
      if (side > 0) setSquareSide(side);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showMapViewport]);

  // Attach NON-PASSIVE wheel & Safari gesture listeners so scrolling/pinching over the map zooms smoothly without scrolling the page
  useEffect(() => {
    if (preview || !showMapViewport) return;
    const el = viewportRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      applyZoom(zoomRef.current * factor, e.clientX, e.clientY);
    };
    const preventSafariGesture = (e: Event) => {
      e.preventDefault();
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    el.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    el.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
      el.removeEventListener('gesturestart', preventSafariGesture);
      el.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [applyZoom, preview, showMapViewport]);

  const resetView = useCallback(() => {
    zoomRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const fetchAll = useCallback(
    async (refreshMap = false) => {
      if (preview) return;
      if (inFlightRef.current && !refreshMap) return;
      inFlightRef.current = true;
      setLoading(true);
      try {
        // Fetch cached/disk map in parallel with live state so the map appears immediately on launch
        const mapPromise =
          refreshMap || !mapData?.ok
            ? fetchGameHubJson<RustMapData>(`/api/gamehub/rust/plus/map${refreshMap ? '?refresh=true' : ''}`, {
                ttlMs: 30000,
                force: refreshMap,
                timeoutMs: 14000
              })
                .then((mRes) => {
                  if (mRes.ok) setMapData(mRes);
                })
                .catch(() => {})
            : Promise.resolve();

        const livePromise = fetchGameHubJson<RustLiveData>('/api/gamehub/rust/plus/live', {
          ttlMs: 4500,
          force: refreshMap,
          timeoutMs: 14000
        })
          .then((liveRes) => {
            if (liveRes.ok) {
              setLive(liveRes);
              setLiveError(null);
              setLiveErrorKind(null);
              try { sessionStorage.setItem(RUST_LIVE_CACHE_KEY, JSON.stringify(liveRes)); } catch {}
            } else {
              setLiveError(liveRes.message ?? 'Rust+ 通信に失敗しました');
              setLiveErrorKind(liveRes.errorKind ?? 'server_unreachable');
              setLive((prev) => (prev?.ok ? prev : liveRes));
            }
          })
          .catch(() => {
            setLiveError('Rust+ 通信に失敗しました');
            setLiveErrorKind('server_unreachable');
          });

        await Promise.all([mapPromise, livePromise]);
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setInitialLoading(false);
      }
    },
    [mapData?.ok, preview]
  );

  const handleRefreshToken = async () => {
    setReauthing(true);
    try {
      const res = (await fetch('/api/gamehub/rust/plus/refresh-token', { method: 'POST' }).then((r) => r.json())) as {
        ok?: boolean;
        message?: string;
      };
      if (res.ok) {
        setLiveError(null);
        await fetchAll(false);
      } else if (res.message) {
        setLiveError(res.message);
      }
    } catch {
      setLiveError('Steam 再認証に失敗しました');
    } finally {
      setReauthing(false);
    }
  };

  useEffect(() => {
    if (preview) return;
    void fetchAll(false);
    const id = window.setInterval(() => {
      if (!document.hidden) void fetchAll(false);
    }, 15000);
    return () => window.clearInterval(id);
  }, [fetchAll, preview]);

  const mapSize = live?.info?.mapSize || 4000;
  const ocean = mapData?.oceanMargin ?? 0;
  const imgW = mapData?.width || mapSize;
  const imgH = mapData?.height || mapSize;

  // Convert Rust world coordinate (0..mapSize) to % on the rendered map square
  const toPct = useCallback(
    (wx: number, wy: number) => {
      const scale = mapData?.ok && imgW > 0 ? (imgW - ocean * 2) / mapSize : 1;
      const px = mapData?.ok ? ((wx * scale + ocean) / imgW) * 100 : (wx / mapSize) * 100;
      const py = mapData?.ok ? (1 - (wy * scale + ocean) / imgH) * 100 : (1 - wy / mapSize) * 100;
      return {
        left: `${Math.max(1, Math.min(99, px))}%`,
        top: `${Math.max(1, Math.min(99, py))}%`
      };
    },
    [imgH, imgW, mapData?.ok, mapSize, ocean]
  );

  const monuments = useMemo<FormattedMonument[]>(() => {
    if (preview) return PREVIEW_MONUMENTS;
    const raw = mapData?.monuments ?? [];
    const list: FormattedMonument[] = [];
    for (const m of raw) {
      const fmt = formatMonument(m);
      if (fmt) list.push(fmt);
    }
    return list;
  }, [mapData?.monuments, preview]);

  const markers = live?.markers ?? [];
  const team = live?.teamMembers ?? [];
  const helis = markers.filter((m) => m.kind === 'heli');
  const ch47s = markers.filter((m) => m.kind === 'ch47');
  const vendors = markers.filter((m) => m.kind === 'vendor');
  const cargos = markers.filter((m) => m.kind === 'cargo');
  const crates = markers.filter((m) => m.kind === 'crate');
  const explosions = markers.filter((m) => m.kind === 'explosion');

  const isDay = live?.time ? live.time.time >= live.time.sunrise && live.time.time < live.time.sunset : true;
  const invScale = 1 / Math.pow(zoom, 0.65);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (preview) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const pts = activePointersRef.current;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setDragging(true);

    if (pts.size === 2) {
      const [a, b] = Array.from(pts.values());
      pinchStateRef.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2
      };
    } else {
      pinchStateRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = activePointersRef.current;
    if (!pts.has(e.pointerId)) return;
    const prevPt = pts.get(e.pointerId)!;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 1) {
      const dx = e.clientX - prevPt.x;
      const dy = e.clientY - prevPt.y;
      const clamped = clampPan(panRef.current.x + dx, panRef.current.y + dy, zoomRef.current);
      panRef.current = clamped;
      setPan(clamped);
    } else if (pts.size === 2) {
      const [a, b] = Array.from(pts.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const prevPinch = pinchStateRef.current;
      if (prevPinch && prevPinch.dist > 10 && dist > 10) {
        const ratio = dist / prevPinch.dist;
        const oldZoom = zoomRef.current;
        const nextZoom = Math.max(1, Math.min(6, oldZoom * ratio));
        const dMidX = midX - prevPinch.midX;
        const dMidY = midY - prevPinch.midY;

        // Zoom cleanly around the midpoint between the two fingers without rounding loss or pulling
        const rect = viewportRef.current?.getBoundingClientRect();
        const cx = rect ? rect.left + rect.width / 2 : midX;
        const cy = rect ? rect.top + rect.height / 2 : midY;
        const offsetX = midX - cx;
        const offsetY = midY - cy;
        const scaleChange = nextZoom / oldZoom;
        const nextPanX = panRef.current.x * scaleChange + offsetX * (1 - scaleChange) + dMidX;
        const nextPanY = panRef.current.y * scaleChange + offsetY * (1 - scaleChange) + dMidY;
        const clamped = clampPan(nextPanX, nextPanY, nextZoom);

        zoomRef.current = nextZoom;
        panRef.current = clamped;
        setZoom(nextZoom);
        setPan(clamped);
      }
      pinchStateRef.current = { dist, midX, midY };
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = activePointersRef.current;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinchStateRef.current = null;
    if (pts.size === 0) setDragging(false);
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 7, overflow: 'hidden' }}>
      {/* Top Status Bar */}
      <div className="gh-widget-header" style={{ flexWrap: 'wrap' }}>
        <div className="gh-widget-title">
          <GameIcon game="rust" size={18} />
          <span>Rust+ ライブマップ</span>
          {live?.ok && live.info && (
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#6ee7b7', fontWeight: 600, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
              {live.info.players}/{live.info.maxPlayers}人 {live.info.queued > 0 ? `(Q:${live.info.queued})` : ''}
            </span>
          )}
          {live?.ok && live.time && (
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: isDay ? '#fbbf24' : '#818cf8', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
              {isDay ? '昼' : '夜'} {formatRustHour(live.time.time)}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', flexShrink: 0 }}>
          {!preview && (
            <>
              <button
                type="button"
                className={`btn ${showMonuments ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 26, padding: '0 8px', fontSize: 10.5 }}
                onClick={() => setShowMonuments((v) => !v)}
                title="モニュメント名の表示切替"
              >
                地名
              </button>
              <button
                type="button"
                className={`btn ${showVending ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 26, padding: '0 8px', fontSize: 10.5 }}
                onClick={() => setShowVending((v) => !v)}
                title="自販機ピンの表示切替"
              >
                自販機
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                disabled={loading}
                onClick={() => void fetchAll(true)}
                title="マップとマーカーを再取得"
              >
                <RefreshCw size={11} /> 更新
              </button>
            </>
          )}
          {onNavigate && !preview && (
            <button
              type="button"
              className="ghost-btn"
              style={{ padding: '2px 7px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 2 }}
              onClick={() => onNavigate('gamehub')}
            >
              <span>詳細</span>
              <ChevronRight size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Active Event Badges with Grid Coordinates */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, flexShrink: 0 }}>
        {liveError && (mapData?.ok || live?.ok) && (() => {
          const kind: RustErrorKind = liveErrorKind ?? 'server_unreachable';
          return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, padding: '2px 8px', borderRadius: 999, background: kind === 'server_unreachable' ? 'rgba(148,163,184,0.16)' : 'rgba(245,158,11,0.16)', color: kind === 'server_unreachable' ? '#cbd5e1' : '#fcd34d', border: kind === 'server_unreachable' ? '1px solid rgba(148,163,184,0.35)' : '1px solid rgba(245,158,11,0.38)' }}>
              <span>{liveError}</span>
              {kind === 'auth' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 20, padding: '0 8px', fontSize: 10 }}
                  disabled={reauthing}
                  onClick={() => void handleRefreshToken()}
                >
                  {reauthing ? '認証中...' : 'Steam 再認証'}
                </button>
              ) : kind === 'unpaired' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 20, padding: '0 8px', fontSize: 10 }}
                  onClick={() => {
                    if (onOpenSetup) onOpenSetup();
                    else if (onNavigate) onNavigate('gamehub');
                  }}
                >
                  セットアップを開く
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 20, padding: '0 8px', fontSize: 10 }}
                  disabled={loading}
                  onClick={() => void fetchAll(false)}
                >
                  再試行
                </button>
              )}
            </div>
          );
        })()}
        {helis.map((m) => (
          <span key={`bh-${m.id}`} style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(239,68,68,0.22)', color: '#fca5a5', border: '1px solid rgba(239,68,68,0.5)' }}>
            ヘリ <span style={{ fontFamily: 'var(--font-mono)' }}>{worldToRustGrid(m.x, m.y, mapSize)}</span>
          </span>
        ))}
        {ch47s.map((m) => (
          <span key={`bc-${m.id}`} style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(249,115,22,0.22)', color: '#fdba74', border: '1px solid rgba(249,115,22,0.5)' }}>
            CH47 <span style={{ fontFamily: 'var(--font-mono)' }}>{worldToRustGrid(m.x, m.y, mapSize)}</span>
          </span>
        ))}
        {vendors.map((m) => (
          <span key={`bv-${m.id}`} style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(168,85,247,0.24)', color: '#d8b4fe', border: '1px solid rgba(168,85,247,0.5)' }}>
            ベンダー <span style={{ fontFamily: 'var(--font-mono)' }}>{worldToRustGrid(m.x, m.y, mapSize)}</span>
          </span>
        ))}
        {cargos.map((m) => (
          <span key={`bg-${m.id}`} style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(6,182,212,0.22)', color: '#67e8f9', border: '1px solid rgba(6,182,212,0.5)' }}>
            カーゴ <span style={{ fontFamily: 'var(--font-mono)' }}>{worldToRustGrid(m.x, m.y, mapSize)}</span>
          </span>
        ))}
        {crates.length > 0 && (
          <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(234,179,8,0.22)', color: '#fde047', border: '1px solid rgba(234,179,8,0.5)' }}>
            クレート×{crates.length} ({crates.map((c) => worldToRustGrid(c.x, c.y, mapSize)).join(', ')})
          </span>
        )}
        {explosions.length > 0 && (
          <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: 'rgba(239,68,68,0.3)', color: '#fecaca', border: '1px solid rgba(248,113,113,0.55)' }}>
            残骸×{explosions.length} ({explosions.map((x) => worldToRustGrid(x.x, x.y, mapSize)).join(', ')})
          </span>
        )}
        {live?.ok && helis.length === 0 && ch47s.length === 0 && vendors.length === 0 && cargos.length === 0 && crates.length === 0 && explosions.length === 0 && (
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            {markers.every((m) => m.kind === 'player') ? 'イベントマーカー取得不可（サーバー側制限または未出現）' : '現在アクティブな大型イベントなし'}
          </span>
        )}
      </div>

      {/* Tactical Map Canvas with Interactive Zoom & Pan */}
      {initialLoading && !live?.ok && !mapData?.ok && !preview ? (
        <div style={{ flex: 1, borderRadius: 12, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
          Rust+ ライブマップを読み込み中...
        </div>
      ) : !live?.ok && !mapData?.ok && !preview ? (() => {
        const kind: RustErrorKind = liveErrorKind ?? live?.errorKind ?? 'unpaired';
        return (
          <div style={{ flex: 1, borderRadius: 12, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 18, textAlign: 'center', gap: 10 }}>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-primary)' }}>
              {kind === 'server_unreachable'
                ? 'Rust+ サーバー側通信エラー'
                : kind === 'auth'
                  ? 'Rust+ の再連携（Steam 再認証）が必要です'
                  : 'Rust+ ライブマップは未接続です'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 440, lineHeight: 1.65 }}>
              {kind === 'server_unreachable'
                ? (liveError || live?.message || 'サーバー側の Rust+ から応答がありません。サーバーのオフライン・再起動・メンテナンス終了後に自動復旧します。')
                : kind === 'auth'
                  ? (liveError || live?.message || 'Steam 認証トークンが期限切れまたは無効化されました。下のボタンから再認証してください。')
                  : (
                    <>
                      Rust+ かんたん自動ペアリングを完了すると、実マップ上で
                      <strong>パトロールヘリ・CH47・トラベルベンダー・カーゴシップ・クレート・残骸・味方位置</strong>がリアルタイム表示されます。
                    </>
                  )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 2 }}>
              {kind === 'auth' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 36, padding: '0 16px', fontSize: 12.5 }}
                  disabled={reauthing}
                  onClick={() => void handleRefreshToken()}
                >
                  {reauthing ? 'Steam 認証中...' : 'Steam 再認証して接続'}
                </button>
              )}
              {(kind === 'unpaired' || kind === 'auth') && (
                <button
                  type="button"
                  className={kind === 'unpaired' ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ height: 36, padding: '0 14px', fontSize: 12 }}
                  onClick={() => {
                    if (onOpenSetup) onOpenSetup();
                    else if (onNavigate) onNavigate('gamehub');
                  }}
                >
                  セットアップを開く →
                </button>
              )}
              {kind === 'server_unreachable' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 36, padding: '0 16px', fontSize: 12.5 }}
                  disabled={loading}
                  onClick={() => void fetchAll(true)}
                >
                  <RefreshCw size={13} /> 再接続を試す
                </button>
              )}
            </div>
          </div>
        );
      })() : (
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            flex: 1,
            minHeight: compact ? 80 : 240,
            position: 'relative',
            borderRadius: 12,
            overflow: 'hidden',
            background: '#0b1220',
            border: '1px solid var(--border-subtle)',
            cursor: preview ? 'default' : dragging ? 'grabbing' : zoom > 1 ? 'grab' : 'zoom-in',
            touchAction: 'none',
            overscrollBehavior: 'contain',
            userSelect: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          {/* Strict 1:1 Square Map Layer (never stretches on wide widgets) */}
          <div
            style={{
              position: 'relative',
              width: squareSide,
              height: squareSide,
              flexShrink: 0,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: dragging ? 'none' : 'transform 0.12s ease-out'
            }}
          >
            {mapData?.imageDataUrl ? (
              <img
                src={mapData.imageDataUrl}
                alt="Rust Map"
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'fill', display: 'block', opacity: 0.94, pointerEvents: 'none' }}
              />
            ) : (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'radial-gradient(circle at 50% 50%, #152238 0%, #09111f 100%)',
                  backgroundImage:
                    'linear-gradient(rgba(96,165,250,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(96,165,250,0.08) 1px, transparent 1px)',
                  backgroundSize: '20% 20%'
                }}
              />
            )}

            {/* Monument Names Overlay (Clean In-Game Rust Map Style) */}
            {showMonuments &&
              monuments.map((mon, idx) => {
                if (!mon.isMajor && zoom < 1.6) return null;
                const pos = toPct(mon.x, mon.y);
                return (
                  <div
                    key={`mon-${idx}-${mon.label}`}
                    title={`${mon.label} (${worldToRustGrid(mon.x, mon.y, mapSize)})`}
                    style={{
                      position: 'absolute',
                      left: pos.left,
                      top: pos.top,
                      transform: `translate(-50%, -50%) scale(${invScale})`,
                      fontSize: mon.isMajor ? 9.5 : 8.5,
                      fontWeight: mon.isMajor ? 800 : 700,
                      color: 'rgba(248,250,252,0.95)',
                      background: 'rgba(10,14,22,0.52)',
                      padding: '1px 5px',
                      borderRadius: 4,
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                      zIndex: 1,
                      textShadow: '0 1px 3px rgba(0,0,0,0.95)'
                    }}
                  >
                    {mon.shortLabel}
                  </div>
                );
              })}

            {/* Markers: Heli / CH47 / Vendor / Cargo / Crate / Explosion / Vending */}
            {markers.map((mk) => {
              if (mk.kind === 'player' || mk.kind === 'other') return null;
              const pos = toPct(mk.x, mk.y);
              if (mk.kind === 'vending') {
                if (!showVending) return null;
                return (
                  <span
                    key={`mk-${mk.id}`}
                    title={mk.name || '自販機'}
                    style={{
                      position: 'absolute',
                      left: pos.left,
                      top: pos.top,
                      transform: `translate(-50%, -50%) scale(${invScale})`,
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      background: '#4ade80',
                      boxShadow: '0 0 4px #22c55e',
                      zIndex: 2
                    }}
                  />
                );
              }
              const grid = worldToRustGrid(mk.x, mk.y, mapSize);
              const badgeBg =
                mk.kind === 'heli' || mk.kind === 'explosion'
                  ? '#ef4444'
                  : mk.kind === 'ch47'
                    ? '#f97316'
                    : mk.kind === 'cargo'
                      ? '#06b6d4'
                      : mk.kind === 'vendor'
                        ? '#a855f7'
                        : '#eab308';
              const shortTag =
                mk.kind === 'heli'
                  ? 'パトロールヘリ'
                  : mk.kind === 'ch47'
                    ? 'CH47'
                    : mk.kind === 'cargo'
                      ? 'カーゴシップ'
                      : mk.kind === 'crate'
                        ? 'ロックドクレート'
                        : mk.kind === 'explosion'
                          ? '残骸'
                          : 'トラベルベンダー';

              return (
                <div
                  key={`mk-${mk.id}`}
                  title={`${shortTag} [${grid}] (${Math.round(mk.x)}, ${Math.round(mk.y)})`}
                  style={{
                    position: 'absolute',
                    left: pos.left,
                    top: pos.top,
                    transform: `translate(-50%, -50%) scale(${invScale})`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    zIndex: 4,
                    pointerEvents: 'none'
                  }}
                >
                  <span
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 999,
                      background: badgeBg,
                      border: '2px solid #fff',
                      boxShadow: `0 0 10px ${badgeBg}`
                    }}
                  />
                  <span
                    style={{
                      marginTop: 2,
                      fontSize: 9,
                      fontWeight: 800,
                      fontFamily: 'var(--font-mono)',
                      color: '#fff',
                      background: 'rgba(0,0,0,0.82)',
                      border: `1px solid ${badgeBg}`,
                      padding: '0 5px',
                      borderRadius: 4,
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {shortTag} {grid}
                  </span>
                </div>
              );
            })}

            {/* Team & Personal Map Pins (mapNotes + leaderMapNotes) */}
            {(live?.mapNotes ?? []).map((note, idx) => {
              const pos = toPct(note.x, note.y);
              const pinColors = ['#facc15', '#3b82f6', '#22c55e', '#ef4444', '#a855f7', '#06b6d4'];
              const isDeath = note.type === 0;
              const bg = isDeath ? '#ef4444' : pinColors[note.colourIndex % pinColors.length] ?? '#facc15';
              const text = note.label?.trim() || (isDeath ? 'デス位置' : note.isLeader ? 'リーダーピン' : 'ピン');
              return (
                <div
                  key={`note-${idx}-${Math.round(note.x)}-${Math.round(note.y)}`}
                  title={`${text} (${worldToRustGrid(note.x, note.y, mapSize)})`}
                  style={{
                    position: 'absolute',
                    left: pos.left,
                    top: pos.top,
                    transform: `translate(-50%, -50%) scale(${invScale})`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    zIndex: 4,
                    pointerEvents: 'none'
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: isDeath ? 16 : 14,
                      height: isDeath ? 16 : 14,
                      borderRadius: 999,
                      background: bg,
                      border: '2px solid #fff',
                      boxShadow: `0 0 6px ${bg}`,
                      color: '#fff',
                      fontSize: 9,
                      fontWeight: 900,
                      lineHeight: 1
                    }}
                  >
                    {isDeath ? '×' : ''}
                  </span>
                  {note.label?.trim() && (
                    <span
                      style={{
                        marginTop: 1,
                        fontSize: 8.5,
                        fontWeight: 700,
                        color: '#fff',
                        background: 'rgba(0,0,0,0.75)',
                        padding: '0 4px',
                        borderRadius: 4,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {note.label.trim()}
                    </span>
                  )}
                </div>
              );
            })}

            {/* Team Members */}
            {team.map((tm) => {
              const pos = toPct(tm.x, tm.y);
              return (
                <div
                  key={`tm-${tm.steamId}`}
                  style={{
                    position: 'absolute',
                    left: pos.left,
                    top: pos.top,
                    transform: `translate(-50%, -50%) scale(${invScale})`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    zIndex: 5,
                    pointerEvents: 'none'
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 999,
                      background: tm.isAlive ? '#22c55e' : '#94a3b8',
                      border: '2px solid #fff',
                      boxShadow: '0 0 6px #22c55e'
                    }}
                  />
                  <span
                    style={{
                      marginTop: 2,
                      fontSize: 9.5,
                      fontWeight: 700,
                      color: '#fff',
                      background: 'rgba(0,0,0,0.72)',
                      padding: '0 4px',
                      borderRadius: 4,
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {tm.name}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Floating Zoom Controls (iPad & Mouse Friendly) */}
          {!preview && (
            <div
              style={{
                position: 'absolute',
                right: 10,
                bottom: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '4px 6px',
                borderRadius: 10,
                background: 'rgba(11,13,17,0.82)',
                border: '1px solid rgba(255,255,255,0.14)',
                backdropFilter: 'blur(6px)',
                zIndex: 10
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: 28, height: 28, padding: 0 }}
                onClick={() => applyZoom(zoom / 1.35)}
                title="縮小"
              >
                <Minus size={13} />
              </button>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, minWidth: 38, textAlign: 'center', color: 'var(--text-primary)' }}>
                {zoom.toFixed(1)}x
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: 28, height: 28, padding: 0 }}
                onClick={() => applyZoom(zoom * 1.35)}
                title="拡大"
              >
                <Plus size={13} />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 28, padding: '0 8px', fontSize: 10.5 }}
                  onClick={resetView}
                  title="リセット"
                >
                  <Maximize2 size={11} /> 1x
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
