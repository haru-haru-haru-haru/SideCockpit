import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Clock, MapPin, Plus, Power, RotateCcw, ShieldAlert, Trash2, Users } from 'lucide-react';
import type { PageId, ToastItem } from '../types/protocol';
import { PARTY_COLOR_PRESETS, resolvePartyColor } from '../utils/partyColors';
import { computeApexDivisionProgress, computeValorantRrPercent } from '../utils/rankProgress';
import { GameIcon, type SupportedGameIconKey } from './GameIcon';
import { fetchGameHubJson } from '../utils/gameHubCache';

export const GAME_HUB_VARIANTS = [
  { id: 'rust', label: 'Rust' },
  { id: 'valorant', label: 'VALORANT' },
  { id: 'apex', label: 'Apex' },
  { id: 'minecraft', label: 'Minecraft' },
  { id: 'playtime', label: 'プレイ時間' }
] as const;

export type DedicatedGameWidgetKind =
  | 'rust-enemies'
  | 'rust-timers'
  | 'rust-plus'
  | 'valorant-stats'
  | 'apex-hub'
  | 'minecraft-hub'
  | 'playtime';

interface EnemyItem {
  id: string;
  playerName: string;
  battleMetricsPlayerId?: string;
  steamId?: string;
  baseGrid: string;
  threatLevel: 'low' | 'medium' | 'high' | 'critical';
  partyName: string;
  partyColor?: string;
  notes: string;
}

interface WidgetRustPlayers {
  players?: Array<{
    id: string;
    battleMetricsPlayerId?: string;
    steamId?: string;
    name: string;
    online: boolean;
    isAfk?: boolean;
    afkMinutes?: number;
  }>;
  enemyStatuses?: Record<
    string,
    {
      status: 'online' | 'afk' | 'offline' | 'unknown';
      afkMinutes?: number;
      onlineMinutes?: number | null;
      longSession?: boolean;
    }
  >;
}

interface SwitchItem {
  id: string;
  name: string;
  entityId: number;
}

interface RustCustomTimer {
  id: string;
  label: string;
  durationSec: number;
  remainingSec: number;
  running: boolean;
}

const DEFAULT_RUST_TIMERS: Array<{ id: string; label: string; durationSec: number }> = [
  { id: 'crate-15m', label: 'ハッククレート', durationSec: 900 }
];

const RUST_TIMER_PRESETS: Array<{ label: string; durationSec: number; badge: string }> = [
  { label: 'ハッククレート', durationSec: 900, badge: '15m' },
  { label: 'オイルリグ湧き', durationSec: 2700, badge: '45m' },
  { label: 'カーゴシップ', durationSec: 3000, badge: '50m' },
  { label: 'ミサイルサイロ', durationSec: 1800, badge: '30m' }
];

function fmtDurationBadge(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m > 0 && s > 0) return `${m}分${s}秒`;
  if (m > 0) return `${m}分`;
  return `${s}秒`;
}

interface GameHubWidgetProps {
  kind?: DedicatedGameWidgetKind;
  variant?: string | null;
  preview?: boolean;
  onSaveClip: () => void;
  onNavigate: (page: PageId) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

const PREVIEW_ENEMIES: EnemyItem[] = [
  { id: 'p1', playerName: 'KuroAK', baseGrid: 'G14 東', threatLevel: 'critical', partyName: 'RedClan', partyColor: '#ef4444', notes: 'AK / 夜間アクティブ' },
  { id: 'p2', playerName: 'SniperX', baseGrid: 'G14 東', threatLevel: 'high', partyName: 'RedClan', partyColor: '#ef4444', notes: '屋上ボルト' },
  { id: 'p3', playerName: 'MinerZ', baseGrid: 'K9 北', threatLevel: 'medium', partyName: 'BlueTeam', partyColor: '#3b82f6', notes: '硫黄ファーム多め' }
];

function fmtMin(sec: number): string {
  const m = Math.floor(Math.max(0, sec) / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}時間${m % 60}分`;
  return `${m}分`;
}

function fmtMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const GameHubWidget: React.FC<GameHubWidgetProps> = ({
  kind,
  variant = 'rust',
  preview = false,
  onNavigate,
  onToast
}) => {
  const effectiveKind: DedicatedGameWidgetKind = useMemo(() => {
    if (kind) return kind;
    if (variant === 'valorant') return 'valorant-stats';
    if (variant === 'apex') return 'apex-hub';
    if (variant === 'minecraft') return 'minecraft-hub';
    if (variant === 'playtime') return 'playtime';
    return 'rust-timers';
  }, [kind, variant]);

  const [fullConfig, setFullConfig] = useState<Record<string, unknown> | null>(null);
  const [enemies, setEnemies] = useState<EnemyItem[]>(preview ? PREVIEW_ENEMIES : []);
  const [rustPlayers, setRustPlayers] = useState<WidgetRustPlayers | null>(null);
  const [partyFilter, setPartyFilter] = useState<string>('ALL');
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickDraft, setQuickDraft] = useState({ playerName: '', baseGrid: '', partyName: '', partyColor: '#ef4444', threatLevel: 'high' as EnemyItem['threatLevel'] });

  const [switches, setSwitches] = useState<SwitchItem[]>([]);
  const [serverCount, setServerCount] = useState(0);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [targetRp, setTargetRp] = useState(16000);
  const [latestRp, setLatestRp] = useState(0);
  const [todaySec, setTodaySec] = useState(0);
  const [weekSec, setWeekSec] = useState(0);
  const [valoStats, setValoStats] = useState<{
    ok: boolean;
    cached?: boolean;
    tier?: string;
    tierId?: number;
    rankIconUrl?: string;
    rr?: number;
    todayWins?: number;
    todayLosses?: number;
    todayRrDelta?: number;
    riotId?: string;
  } | null>(null);
  const [apexStats, setApexStats] = useState<{
    ok: boolean;
    cached?: boolean;
    self?: { ok?: boolean; rank?: string; rankImg?: string; rp?: number; name?: string };
  } | null>(null);
  const [apexMap, setApexMap] = useState<{
    ok: boolean;
    ranked?: { current?: string; remaining?: string };
  } | null>(null);

  // Customizable multi-timer list for rust-timers widget (synced via /api/gamehub/config)
  const [rustTimers, setRustTimers] = useState<RustCustomTimer[]>(() =>
    DEFAULT_RUST_TIMERS.map((t) => ({ ...t, remainingSec: t.durationSec, running: false }))
  );
  const [timerAddOpen, setTimerAddOpen] = useState(false);
  const [timerDraft, setTimerDraft] = useState({ label: '', minutes: '15', seconds: '0' });

  const hasRunningRustTimer = rustTimers.some((t) => t.running);

  useEffect(() => {
    if (!hasRunningRustTimer) return;
    const id = window.setInterval(() => {
      setRustTimers((prev) =>
        prev.map((t) => {
          if (!t.running) return t;
          if (t.remainingSec <= 1) {
            onToast('warning', `Rust タイマー「${t.label}」が完了しました！`);
            return { ...t, remainingSec: 0, running: false };
          }
          return { ...t, remainingSec: t.remainingSec - 1 };
        })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasRunningRustTimer, onToast]);

  useEffect(() => {
    if (preview) return;
    let alive = true;
    Promise.all([
      fetchGameHubJson<{ config?: any }>('/api/gamehub/config', { ttlMs: 5000 }).catch(() => null),
      fetchGameHubJson<{ todayTotalSeconds?: number; weekTotalSeconds?: number }>('/api/gamehub/playtime', { ttlMs: 5000 }).catch(() => null)
    ]).then(([cfgRes, ptRes]) => {
      if (!alive) return;
      if (cfgRes?.config) {
        setFullConfig(cfgRes.config);
        setEnemies(cfgRes.config.rust?.enemies ?? []);
        setSwitches(cfgRes.config.rust?.smartSwitches ?? []);
        const savedTimers = cfgRes.config.rust?.customTimers as Array<{ id: string; label: string; durationSec: number }> | null | undefined;
        if (Array.isArray(savedTimers)) {
          setRustTimers((prev) => {
            const prevMap = new Map(prev.map((t) => [t.id, t]));
            return savedTimers.map((t) => {
              const ex = prevMap.get(t.id);
              const dur = Math.max(1, Number(t.durationSec) || 60);
              return ex
                ? { ...ex, label: t.label, durationSec: dur }
                : { id: t.id, label: t.label, durationSec: dur, remainingSec: dur, running: false };
            });
          });
        }
        setServerCount(cfgRes.config.minecraft?.servers?.length ?? 0);
        setBookmarkCount(cfgRes.config.minecraft?.bookmarks?.length ?? 0);
        setTargetRp(cfgRes.config.apex?.targetRankRp ?? 16000);
        const pts = cfgRes.config.apex?.sessionPoints ?? [];
        setLatestRp(pts.length > 0 ? pts[pts.length - 1].rp : 0);
      }
      if (ptRes) {
        setTodaySec(Number(ptRes.todayTotalSeconds || 0));
        setWeekSec(Number(ptRes.weekTotalSeconds || 0));
      }
    });
    return () => {
      alive = false;
    };
  }, [preview, effectiveKind]);

  // Auto-fetch Rust server players & enemy online/AFK statuses for rust-enemies widget
  useEffect(() => {
    if (preview || effectiveKind !== 'rust-enemies') return;
    let alive = true;
    const loadPlayers = () => {
      fetchGameHubJson<WidgetRustPlayers>('/api/gamehub/rust/players', { ttlMs: 20000 })
        .then((d) => {
          if (alive && d) setRustPlayers(d);
        })
        .catch(() => {});
    };
    loadPlayers();
    const id = window.setInterval(loadPlayers, 30000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [preview, effectiveKind]);

  // Auto-fetch VALORANT stats (uses local Riot Client when running, or cached last stats when closed)
  useEffect(() => {
    if (preview || effectiveKind !== 'valorant-stats') return;
    let alive = true;
    const loadValo = () => {
      fetchGameHubJson<any>('/api/gamehub/valorant/stats', { ttlMs: 15000 })
        .then((d) => {
          if (alive && d) setValoStats(d);
        })
        .catch(() => {});
    };
    loadValo();
    const id = window.setInterval(loadValo, 60000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [preview, effectiveKind]);

  // Auto-fetch Apex stats & map (uses live API or cached last stats)
  useEffect(() => {
    if (preview || effectiveKind !== 'apex-hub') return;
    let alive = true;
    const loadApex = () => {
      Promise.all([
        fetchGameHubJson<any>('/api/gamehub/apex/stats', { ttlMs: 15000 }).catch(() => null),
        fetchGameHubJson<any>('/api/gamehub/apex/map', { ttlMs: 15000 }).catch(() => null)
      ]).then(([sr, mr]) => {
        if (!alive) return;
        if (sr) setApexStats(sr);
        if (mr) setApexMap(mr);
      });
    };
    loadApex();
    const id = window.setInterval(loadApex, 120000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [preview, effectiveKind]);

  const iconKey: SupportedGameIconKey | null =
    effectiveKind.startsWith('rust')
      ? 'rust'
      : effectiveKind === 'valorant-stats'
        ? 'valorant'
        : effectiveKind === 'apex-hub'
          ? 'apex'
          : effectiveKind === 'minecraft-hub'
            ? 'minecraft'
            : null;

  const title =
    effectiveKind === 'rust-enemies'
      ? 'Rust 敵プレイヤーメモ'
      : effectiveKind === 'rust-timers'
        ? 'Rust タイマー & 昼夜'
        : effectiveKind === 'rust-plus'
          ? 'Rust+ & サーバー'
          : effectiveKind === 'valorant-stats'
            ? 'VALORANT 戦績'
            : effectiveKind === 'apex-hub'
              ? 'Apex マップ & 昇格'
              : effectiveKind === 'minecraft-hub'
                ? 'Minecraft ハブ'
                : 'プレイ時間';

  const persistRustTimers = async (nextList: RustCustomTimer[]) => {
    if (!fullConfig) return;
    const rustObj = (fullConfig.rust as Record<string, unknown>) || {};
    const serialized = nextList.map((t) => ({ id: t.id, label: t.label, durationSec: t.durationSec }));
    const nextCfg = { ...fullConfig, rust: { ...rustObj, customTimers: serialized } };
    setFullConfig(nextCfg);
    try {
      await fetch('/api/gamehub/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextCfg)
      });
    } catch {
      onToast('error', 'タイマーの保存に失敗しました');
    }
  };

  const handleAddRustTimer = async (labelRaw?: string, durationOverride?: number) => {
    const label = (labelRaw ?? timerDraft.label).trim() || 'カスタムタイマー';
    const mins = Math.max(0, parseInt(timerDraft.minutes || '0', 10) || 0);
    const secs = Math.max(0, parseInt(timerDraft.seconds || '0', 10) || 0);
    const durationSec = durationOverride ?? Math.max(5, mins * 60 + secs);
    const item: RustCustomTimer = {
      id: `rt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      label,
      durationSec,
      remainingSec: durationSec,
      running: false
    };
    const next = [...rustTimers, item];
    setRustTimers(next);
    if (labelRaw === undefined) {
      setTimerDraft({ label: '', minutes: '15', seconds: '0' });
      setTimerAddOpen(false);
    }
    await persistRustTimers(next);
    onToast('success', `タイマー「${label}」を追加しました`);
  };

  const handleDeleteRustTimer = async (id: string) => {
    const target = rustTimers.find((t) => t.id === id);
    const next = rustTimers.filter((t) => t.id !== id);
    setRustTimers(next);
    await persistRustTimers(next);
    if (target) onToast('info', `タイマー「${target.label}」を削除しました`);
  };

  const handleQuickAddEnemy = async () => {
    if (!quickDraft.playerName.trim() || !fullConfig) return;
    const nameTrimmed = quickDraft.playerName.trim();
    const matched = rustPlayers?.players?.find((p) => p.name.toLowerCase() === nameTrimmed.toLowerCase());
    const item: EnemyItem = {
      id: `en-${Date.now().toString(36)}`,
      playerName: nameTrimmed,
      battleMetricsPlayerId: matched?.battleMetricsPlayerId || undefined,
      steamId: matched?.steamId || undefined,
      baseGrid: quickDraft.baseGrid.trim() || '不明',
      partyName: quickDraft.partyName.trim() || 'ソロ',
      partyColor: quickDraft.partyColor,
      threatLevel: quickDraft.threatLevel,
      notes: ''
    };
    const nextEnemies = [item, ...enemies];
    setEnemies(nextEnemies);
    const rustObj = (fullConfig.rust as Record<string, unknown>) || {};
    const nextCfg = { ...fullConfig, rust: { ...rustObj, enemies: nextEnemies } };
    setFullConfig(nextCfg);
    setQuickDraft({ playerName: '', baseGrid: '', partyName: '', partyColor: '#ef4444', threatLevel: 'high' });
    setQuickOpen(false);
    try {
      await fetch('/api/gamehub/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextCfg)
      });
      onToast('success', `敵メモ「${item.playerName}」を追加しました`);
    } catch {
      onToast('error', '保存に失敗しました');
    }
  };

  const parties = useMemo(() => {
    const map = new Map<string, string>();
    enemies.forEach((e) => {
      const p = e.partyName.trim() || 'ソロ';
      if (!map.has(p)) map.set(p, resolvePartyColor(p, e.partyColor));
    });
    return Array.from(map.entries());
  }, [enemies]);

  const visibleEnemies = useMemo(() => {
    if (partyFilter === 'ALL') return enemies;
    return enemies.filter((e) => (e.partyName.trim() || 'ソロ') === partyFilter);
  }, [enemies, partyFilter]);

  const threatColor = (t: EnemyItem['threatLevel']) =>
    t === 'critical' ? '#ef4444' : t === 'high' ? '#f59e0b' : t === 'medium' ? '#3b82f6' : '#10b981';

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
      {/* Header */}
      <div className="gh-widget-header">
        <div className="gh-widget-title">
          {iconKey ? <GameIcon game={iconKey} size={18} /> : <Clock size={16} color="#60a5fa" style={{ flexShrink: 0 }} />}
          <span>{title}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {effectiveKind === 'rust-enemies' && !preview && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
              onClick={() => setQuickOpen((v) => !v)}
            >
              <Plus size={11} /> 追加
            </button>
          )}
          {effectiveKind === 'rust-timers' && !preview && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
              onClick={() => setTimerAddOpen((v) => !v)}
            >
              <Plus size={11} /> 追加
            </button>
          )}
          <button
            type="button"
            className="ghost-btn"
            style={{ padding: '2px 7px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 2 }}
            onClick={() => !preview && onNavigate('gamehub')}
          >
            <span>詳細</span>
            <ChevronRight size={12} />
          </button>
        </div>
      </div>

      {/* 1. Rust Dedicated Enemy Player Memo Widget */}
      {effectiveKind === 'rust-enemies' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6, overflow: 'hidden' }}>
          {/* Party color filter chips */}
          {parties.length > 0 && (
            <div style={{ display: 'flex', gap: 5, overflowX: 'auto', flexShrink: 0, paddingBottom: 2 }}>
              <button
                type="button"
                className={`btn ${partyFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ height: 24, fontSize: 10.5, padding: '0 8px', flexShrink: 0 }}
                onClick={() => setPartyFilter('ALL')}
              >
                全 ({enemies.length})
              </button>
              {parties.map(([pName, pColor]) => (
                <button
                  key={pName}
                  type="button"
                  onClick={() => setPartyFilter(pName)}
                  style={{
                    height: 24,
                    padding: '0 8px',
                    borderRadius: 999,
                    fontSize: 10.5,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    flexShrink: 0,
                    background: partyFilter === pName ? pColor : `${pColor}22`,
                    color: partyFilter === pName ? '#fff' : pColor,
                    border: `1px solid ${pColor}66`
                  }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: 999, background: partyFilter === pName ? '#fff' : pColor }} />
                  <span>{pName}</span>
                </button>
              ))}
            </div>
          )}

          {quickOpen && !preview && (
            <div style={{ padding: 8, borderRadius: 10, background: 'var(--bg-surface-2)', display: 'grid', gridTemplateColumns: '1fr 80px', gap: 6, flexShrink: 0 }}>
              <input
                className="text-input"
                list="rust-widget-server-players"
                style={{ height: 28, fontSize: 11.5 }}
                placeholder="敵ユーザー名 (サーバーから選択可)"
                value={quickDraft.playerName}
                onChange={(e) => setQuickDraft({ ...quickDraft, playerName: e.target.value })}
              />
              <datalist id="rust-widget-server-players">
                {(rustPlayers?.players ?? []).map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
              </datalist>
              <input className="text-input" style={{ height: 28, fontSize: 11.5 }} placeholder="拠点 G14" value={quickDraft.baseGrid} onChange={(e) => setQuickDraft({ ...quickDraft, baseGrid: e.target.value })} />
              <input className="text-input" style={{ height: 28, fontSize: 11.5 }} placeholder="パーティー名" value={quickDraft.partyName} onChange={(e) => setQuickDraft({ ...quickDraft, partyName: e.target.value })} />
              <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                {PARTY_COLOR_PRESETS.slice(0, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setQuickDraft({ ...quickDraft, partyColor: c.id })}
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 999,
                      background: c.id,
                      border: quickDraft.partyColor === c.id ? '2px solid #fff' : 'none'
                    }}
                  />
                ))}
              </div>
              <button type="button" className="btn btn-primary" style={{ gridColumn: '1 / -1', height: 28, fontSize: 11.5 }} onClick={() => void handleQuickAddEnemy()}>
                保存
              </button>
            </div>
          )}

          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {visibleEnemies.length === 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '8px 0' }}>敵メモなし（右上の「＋追加」から登録）</div>
            ) : (
              visibleEnemies.map((en) => {
                const pColor = resolvePartyColor(en.partyName, en.partyColor);
                const liveSt = preview
                  ? { status: 'online' as const, onlineMinutes: 42 }
                  : rustPlayers?.enemyStatuses?.[en.id];
                const st = liveSt?.status ?? 'unknown';
                const stColor = st === 'online' ? '#10b981' : st === 'afk' ? '#f59e0b' : st === 'offline' ? '#64748b' : '#94a3b8';
                const stText =
                  st === 'afk'
                    ? `AFK ${liveSt?.afkMinutes ?? 0}m`
                    : st === 'online'
                      ? liveSt?.onlineMinutes != null
                        ? `ON ${liveSt.onlineMinutes >= 60 ? `${Math.floor(liveSt.onlineMinutes / 60)}h${liveSt.onlineMinutes % 60}m` : `${liveSt.onlineMinutes}m`}`
                        : 'ON'
                      : st === 'offline'
                        ? 'OFF'
                        : '';
                return (
                  <div
                    key={en.id}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 10,
                      background: 'var(--bg-card-inner)',
                      border: '1px solid var(--border-subtle)',
                      borderLeft: `4px solid ${pColor}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{en.playerName}</strong>
                        {stText && (
                          <span
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: `${stColor}22`,
                              color: stColor,
                              border: `1px solid ${stColor}55`,
                              fontFamily: 'var(--font-mono)'
                            }}
                          >
                            {stText}
                          </span>
                        )}
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: `${pColor}25`, color: pColor }}>
                          <Users size={9} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                          {en.partyName || 'ソロ'}
                        </span>
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                        <MapPin size={10} style={{ verticalAlign: '-1px' }} /> {en.baseGrid} {en.notes ? `・ ${en.notes}` : ''}
                      </div>
                    </div>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 999,
                        background: threatColor(en.threatLevel),
                        boxShadow: `0 0 8px ${threatColor(en.threatLevel)}`,
                        flexShrink: 0
                      }}
                      title={`脅威度: ${en.threatLevel}`}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 2. Rust Timers Widget (Customizable Add / Delete) */}
      {effectiveKind === 'rust-timers' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 7, overflow: 'hidden' }}>
          {timerAddOpen && !preview && (
            <div style={{ padding: 8, borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {RUST_TIMER_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 22, padding: '0 7px', fontSize: 10 }}
                    onClick={() => void handleAddRustTimer(p.label, p.durationSec)}
                  >
                    + {p.label} ({p.badge})
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                <input
                  className="input"
                  style={{ height: 28, fontSize: 11, flex: 1, minWidth: 80 }}
                  placeholder="タイマー名（例: オイルリグ）"
                  value={timerDraft.label}
                  onChange={(e) => setTimerDraft((d) => ({ ...d, label: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleAddRustTimer();
                  }}
                />
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={999}
                  style={{ height: 28, width: 52, fontSize: 11, textAlign: 'center', fontFamily: 'var(--font-mono)' }}
                  value={timerDraft.minutes}
                  onChange={(e) => setTimerDraft((d) => ({ ...d, minutes: e.target.value }))}
                  title="分"
                />
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>分</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={59}
                  style={{ height: 28, width: 46, fontSize: 11, textAlign: 'center', fontFamily: 'var(--font-mono)' }}
                  value={timerDraft.seconds}
                  onChange={(e) => setTimerDraft((d) => ({ ...d, seconds: e.target.value }))}
                  title="秒"
                />
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>秒</span>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 28, padding: '0 10px', fontSize: 11, flexShrink: 0 }}
                  onClick={() => void handleAddRustTimer()}
                >
                  追加
                </button>
              </div>
            </div>
          )}

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 2 }}>
            {rustTimers.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11.5, color: 'var(--text-muted)', textAlign: 'center', padding: 10 }}>
                タイマーがありません（右上の「+ 追加」から追加できます）
              </div>
            ) : (
              rustTimers.map((t) => (
                <div
                  key={t.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: t.running ? '1px solid rgba(251,191,36,0.45)' : '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexShrink: 0
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t.label} ({fmtDurationBadge(t.durationSec)})
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 20,
                        fontWeight: 800,
                        lineHeight: 1.15,
                        color: t.remainingSec === 0 ? '#f87171' : t.running ? '#fbbf24' : 'var(--text-primary)'
                      }}
                    >
                      {fmtMmSs(t.remainingSec)}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className={`btn ${t.running ? 'btn-danger' : 'btn-primary'}`}
                      style={{ height: 30, fontSize: 11, padding: '0 10px' }}
                      onClick={() => {
                        if (preview) return;
                        setRustTimers((prev) =>
                          prev.map((item) =>
                            item.id === t.id
                              ? {
                                  ...item,
                                  remainingSec: item.remainingSec === 0 ? item.durationSec : item.remainingSec,
                                  running: !item.running
                                }
                              : item
                          )
                        );
                      }}
                    >
                      {t.running ? '停止' : '開始'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: 28, height: 30, padding: 0 }}
                      title="リセット"
                      onClick={() => {
                        if (preview) return;
                        setRustTimers((prev) =>
                          prev.map((item) =>
                            item.id === t.id ? { ...item, remainingSec: item.durationSec, running: false } : item
                          )
                        );
                      }}
                    >
                      <RotateCcw size={12} />
                    </button>
                    {!preview && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ width: 28, height: 30, padding: 0, color: '#fca5a5' }}
                        title="削除"
                        onClick={() => void handleDeleteRustTimer(t.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 3. Rust+ & Server Widget */}
      {effectiveKind === 'rust-plus' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' }}>
          {(preview ? [{ id: 's1', name: 'タレット電源', entityId: 10421 }, { id: 's2', name: '拠点ライト', entityId: 10422 }] : switches).length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>ゲームハブで Rust+ スイッチを登録するとここから 1 タップ操作できます</div>
          ) : (
            (preview ? [{ id: 's1', name: 'タレット電源', entityId: 10421 }, { id: 's2', name: '拠点ライト', entityId: 10422 }] : switches).slice(0, 3).map((sw) => (
              <div key={sw.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', borderRadius: 9, background: 'var(--bg-card-inner)' }}>
                <span style={{ fontSize: 12, fontWeight: 700 }}>{sw.name}</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 26, fontSize: 10.5, padding: '0 8px' }}
                    onClick={async () => {
                      if (preview) return;
                      const r = await fetch('/api/gamehub/rust/plus/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId: sw.entityId, value: true }) });
                      const d = await r.json();
                      onToast(d.ok ? 'success' : 'error', d.message);
                    }}
                  >
                    <Power size={10} /> ON
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 26, fontSize: 10.5, padding: '0 8px' }}
                    onClick={async () => {
                      if (preview) return;
                      const r = await fetch('/api/gamehub/rust/plus/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId: sw.entityId, value: false }) });
                      const d = await r.json();
                      onToast(d.ok ? 'info' : 'error', d.message);
                    }}
                  >
                    OFF
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. VALORANT Widget */}
      {effectiveKind === 'valorant-stats' && (() => {
        const displayTier = preview ? 'Diamond 2' : valoStats?.ok ? (valoStats.tier || 'Unranked') : 'Riot未起動';
        const displayRr = preview ? 64 : (valoStats?.rr ?? 0);
        const rrPct = preview || valoStats?.ok ? computeValorantRrPercent(displayRr, displayTier) : 0;
        return (
          <div className="gh-split-grid">
            <div className="gh-stat-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                {(preview || valoStats?.ok) && (
                  <img
                    className="gh-rank-icon"
                    src={
                      preview
                        ? 'https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/19/largeicon.png'
                        : valoStats?.rankIconUrl || 'https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/0/largeicon.png'
                    }
                    alt=""
                    width={36}
                    height={36}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                  />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span>ランク / RR</span>
                    {!preview && valoStats?.ok && valoStats.cached && (
                      <span style={{ fontSize: 9, padding: '0 4px', borderRadius: 4, background: 'rgba(148,163,184,0.18)', color: 'var(--text-secondary)' }}>前回</span>
                    )}
                  </div>
                  <div className="gh-rank-value" style={{ color: valoStats?.ok || preview ? '#fda4af' : 'var(--text-muted)' }}>
                    {preview ? 'Diamond 2' : valoStats?.ok ? (valoStats.tier || 'Unranked') : 'ランク未取得'}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: valoStats?.ok || preview ? '#60a5fa' : 'var(--text-secondary)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {preview || valoStats?.ok ? `${displayRr} / 100 RR` : 'Riot起動で自動取得'}
                  </div>
                </div>
              </div>
              {(preview || valoStats?.ok) && (
                <div style={{ height: 5, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                  <div style={{ width: `${rrPct}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #f43f5e, #fb7185, #60a5fa)', transition: 'width 0.35s ease' }} />
                </div>
              )}
            </div>
            <div className="gh-stat-card">
              <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>今日のセッション</div>
              {preview ? (
                <>
                  <div className="gh-rank-value" style={{ color: '#10b981' }}>+34 RR</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>3W - 1L</div>
                </>
              ) : valoStats?.ok ? (
                <>
                  <div className="gh-rank-value" style={{ color: (valoStats.todayRrDelta ?? 0) >= 0 ? '#10b981' : '#ef4444' }}>
                    {(valoStats.todayRrDelta ?? 0) >= 0 ? `+${valoStats.todayRrDelta ?? 0}` : valoStats.todayRrDelta} RR
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                    {valoStats.todayWins ?? 0}W - {valoStats.todayLosses ?? 0}L
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>待機中</div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 5. Apex Widget */}
      {effectiveKind === 'apex-hub' && (() => {
        const hasApexRank = preview || Boolean(apexStats?.ok && apexStats?.self?.ok) || latestRp > 0;
        const displayRp = preview ? 12450 : (apexStats?.self?.rp ?? latestRp);
        const apexDiv = computeApexDivisionProgress(displayRp, preview ? 'Diamond 2' : apexStats?.self?.rank);
        const iconUrl = preview
          ? 'https://api.mozambiquehe.re/assets/ranks/diamond2.png'
          : (apexStats?.self?.rankImg || apexDiv.fallbackIconUrl);
        return (
          <div className="gh-split-grid">
            <div className="gh-stat-card">
              {hasApexRank ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <img
                      className="gh-rank-icon"
                      src={iconUrl}
                      alt=""
                      width={36}
                      height={36}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>ランク / RP</span>
                        {!preview && apexStats?.ok && apexStats.cached && (
                          <span style={{ fontSize: 9, padding: '0 4px', borderRadius: 4, background: 'rgba(148,163,184,0.18)', color: 'var(--text-secondary)' }}>前回</span>
                        )}
                      </div>
                      <div className="gh-rank-value" style={{ color: '#60a5fa' }}>
                        {apexDiv.tierLabel}
                      </div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#fbbf24', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {displayRp.toLocaleString()} RP
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div style={{ height: 5, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div style={{ width: `${apexDiv.pct}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #3b82f6, #60a5fa, #fbbf24)', transition: 'width 0.35s ease' }} />
                    </div>
                    {apexDiv.remainingToNext > 0 && (
                      <div style={{ fontSize: 9.5, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
                        <span>{apexDiv.inDivRp}/{apexDiv.divSpan}</span>
                        <span>次まで {apexDiv.remainingToNext}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>ランク / RP</div>
                  <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-muted)' }}>ランク未取得</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    詳細から EA ID / UID を設定
                  </div>
                </div>
              )}
            </div>
            <div className="gh-stat-card">
              <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                {preview || apexMap?.ok ? 'ランクマップ' : hasApexRank ? '昇格まで残り' : 'ランクマップ'}
              </div>
              {preview ? (
                <>
                  <div className="gh-rank-value" style={{ color: 'var(--text-primary)' }}>World&apos;s Edge</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#60a5fa', fontVariantNumeric: 'tabular-nums' }}>残 14:20</div>
                </>
              ) : apexMap?.ok && apexMap.ranked?.current ? (
                <>
                  <div className="gh-rank-value" style={{ color: 'var(--text-primary)' }}>{apexMap.ranked.current}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#60a5fa', fontVariantNumeric: 'tabular-nums' }}>残 {apexMap.ranked.remaining ?? '--'}</div>
                </>
              ) : hasApexRank ? (
                <div className="gh-rank-value" style={{ color: '#fbbf24' }}>
                  {Math.max(0, targetRp - displayRp).toLocaleString()} RP
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-muted)' }}>マップ未取得</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    詳細から API / UID を確認
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* 6. Minecraft Widget */}
      {effectiveKind === 'minecraft-hub' && (
        <div className="gh-split-grid">
          <div className="gh-stat-card">
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>登録サーバー</div>
            <div className="gh-rank-value" style={{ fontSize: 17, color: '#4ade80' }}>{preview ? 2 : serverCount}台</div>
          </div>
          <div className="gh-stat-card">
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>座標ブックマーク</div>
            <div className="gh-rank-value" style={{ fontSize: 17, color: '#93c5fd' }}>{preview ? 6 : bookmarkCount}件</div>
          </div>
        </div>
      )}

      {/* 7. Playtime Widget */}
      {effectiveKind === 'playtime' && (
        <div className="gh-split-grid">
          <div className="gh-stat-card">
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>今日</div>
            <strong className="gh-rank-value" style={{ fontSize: 17, color: '#60a5fa' }}>{preview ? '2h 15m' : fmtMin(todaySec)}</strong>
          </div>
          <div className="gh-stat-card">
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>過去7日間</div>
            <strong className="gh-rank-value" style={{ fontSize: 17, color: '#10b981' }}>{preview ? '14h 40m' : fmtMin(weekSec)}</strong>
          </div>
        </div>
      )}
    </div>
  );
};
