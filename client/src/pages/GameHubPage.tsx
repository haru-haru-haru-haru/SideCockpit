import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Clock,
  Compass,
  Crosshair,
  Film,
  Flame,
  Gamepad2,
  MapPin,
  Plus,
  Power,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Terminal,
  Trash2,
  Users,
  VolumeX
} from 'lucide-react';
import type { ObsSnapshot, ToastItem } from '../types/protocol';
import { PARTY_COLOR_PRESETS, resolvePartyColor } from '../utils/partyColors';
import { computeApexDivisionProgress, computeValorantRrPercent } from '../utils/rankProgress';
import { GameIcon } from '../components/GameIcon';
import { RustEventsWidget } from '../components/RustEventsWidget';
import { RustLiveMapWidget } from '../components/RustLiveMapWidget';
import { fetchGameHubJson } from '../utils/gameHubCache';

type HubTab = 'rust' | 'valorant' | 'apex' | 'minecraft' | 'playtime';

interface RustSmartSwitchConfig {
  id: string;
  name: string;
  entityId: number;
}

interface RustEnemyNote {
  id: string;
  playerName: string;
  battleMetricsPlayerId?: string;
  steamId?: string;
  baseGrid: string;
  threatLevel: 'low' | 'medium' | 'high' | 'critical';
  partyName: string;
  partyColor?: string;
  notes: string;
  updatedAtUtc: string;
}

interface RustServerPlayer {
  id: string;
  battleMetricsPlayerId?: string;
  steamId?: string;
  name: string;
  source: 'team' | 'battlemetrics';
  online: boolean;
  isAfk: boolean;
  afkMinutes: number;
  onlineMinutes?: number | null;
  sessionStartUtc?: string | null;
}

interface RustEnemyLiveStatus {
  status: 'online' | 'afk' | 'offline' | 'unknown';
  isAfk?: boolean;
  afkMinutes?: number;
  afkSource?: 'position' | 'none';
  onlineMinutes?: number | null;
  longSession?: boolean;
  lastSeenUtc?: string | null;
  source?: string;
}

interface RustPlayersPayload {
  ok: boolean;
  serverName?: string;
  battleMetricsServerId?: string;
  battleMetricsOk?: boolean;
  battleMetricsMessage?: string | null;
  onlineCount?: number;
  listedCount?: number;
  teamCount?: number;
  updatedAtUtc?: string;
  players: RustServerPlayer[];
  enemyStatuses: Record<string, RustEnemyLiveStatus>;
}

interface ApexFriendConfig {
  id: string;
  playerName: string;
  platform: string;
}

interface ApexSessionPoint {
  timeLabel: string;
  rp: number;
  delta: number;
}

interface MinecraftServerConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  rconPort: number;
  rconPassword: string;
}

interface MinecraftCoordBookmark {
  id: string;
  name: string;
  worldName: string;
  dimension: 'overworld' | 'nether' | 'end';
  x: number;
  y: number;
  z: number;
  note: string;
}

interface GameHubConfig {
  autoSwitchPageOnGameLaunch: boolean;
  rust: {
    battleMetricsServerId: string;
    rustPlusServerId?: string;
    rustPlusServerName?: string;
    rustPlusHost: string;
    rustPlusPort: number;
    rustPlusSteamId: string;
    rustPlusToken: string;
    smartSwitches: RustSmartSwitchConfig[];
    enemies: RustEnemyNote[];
  };
  valorant: {
    riotName: string;
    riotTag: string;
    region: string;
    apiKey: string;
  };
  apex: {
    playerName: string;
    playerUid?: string;
    platform: string;
    apiKey: string;
    targetRankRp: number;
    friends: ApexFriendConfig[];
    sessionPoints: ApexSessionPoint[];
  };
  minecraft: {
    servers: MinecraftServerConfig[];
    bookmarks: MinecraftCoordBookmark[];
  };
}

interface GameHubPageProps {
  initialTab?: HubTab;
  obs: ObsSnapshot;
  onSaveClip: () => void;
  onToggleRecord: () => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

const DEFAULT_CONFIG: GameHubConfig = {
  autoSwitchPageOnGameLaunch: true,
  rust: {
    battleMetricsServerId: '',
    rustPlusHost: '',
    rustPlusPort: 28082,
    rustPlusSteamId: '',
    rustPlusToken: '',
    smartSwitches: [],
    enemies: []
  },
  valorant: { riotName: '', riotTag: '', region: 'ap', apiKey: '' },
  apex: { playerName: '', platform: 'PC', apiKey: '', targetRankRp: 16000, friends: [], sessionPoints: [] },
  minecraft: { servers: [], bookmarks: [] }
};

const MC_POTIONS = [
  { name: '治癒のポーション', base: '奇妙なポーション', item: 'きらめくスイカの薄切り', effect: '即時HP回復 (+赤石不可 / +グロウストーンLv2)' },
  { name: '再生のポーション', base: '奇妙なポーション', item: 'ガストの涙', effect: '継続HP回復 (45秒 / 延長1:30 / Lv2 22秒)' },
  { name: '力のポーション', base: '奇妙なポーション', item: 'ブレイズパウダー', effect: '近接攻撃力 +3 (3分 / 延長8分 / Lv2 +6)' },
  { name: '耐火のポーション', base: '奇妙なポーション', item: 'マグマクリーム', effect: '炎・溶岩ダメージ無効 (3分 / 延長8分)' },
  { name: '俊敏のポーション', base: '奇妙なポーション', item: '砂糖', effect: '移動速度 +20% (3分 / 延長8分 / Lv2 +40%)' },
  { name: '暗視のポーション', base: '奇妙なポーション', item: '金のニンジン', effect: '暗所・水中視界確保 (3分 / 延長8分)' },
  { name: '水中呼吸のポーション', base: '奇妙なポーション', item: 'フグ', effect: '酸素ゲージ減らない (3分 / 延長8分)' },
  { name: '低速落下のポーション', base: '奇妙なポーション', item: 'ファントムの皮膜', effect: '落下ダメージ無効 (1:30 / 延長4分)' },
  { name: '透明化のポーション', base: '暗視のポーション', item: '発酵したクモの目', effect: '姿が消える (3分 / 延長8分)' }
];

const MC_ENCHANTS = [
  { name: 'ダメージ軽減 (Protection)', max: 'IV', target: '防具全般' },
  { name: 'ダメージ増加 (Sharpness)', max: 'V', target: '剣・斧' },
  { name: '効率強化 (Efficiency)', max: 'V', target: 'ツルハシ・シャベル・斧・クワ' },
  { name: '耐久力 (Unbreaking)', max: 'III', target: '装備・ツール全般' },
  { name: '修繕 (Mending)', max: 'I', target: '装備・ツール全般 (村人取引/宝)' },
  { name: '幸運 (Fortune)', max: 'III', target: 'ツルハシ等 (シルクタッチと排他)' },
  { name: 'シルクタッチ (Silk Touch)', max: 'I', target: 'ツルハシ等 (幸運と排他)' },
  { name: 'ドロップ増加 (Looting)', max: 'III', target: '剣' },
  { name: '射撃ダメージ増加 (Power)', max: 'V', target: '弓' },
  { name: '無限 (Infinity)', max: 'I', target: '弓 (修繕と排他)' },
  { name: '水中歩行 (Depth Strider)', max: 'III', target: 'ブーツ' },
  { name: '落下耐性 (Feather Falling)', max: 'IV', target: 'ブーツ' }
];

function fmtPlaytimeDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const totalMin = Math.floor(s / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}時間${m}分`;
  return `${m}分`;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}時間${String(m).padStart(2, '0')}分`
    : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const GameHubPage: React.FC<GameHubPageProps> = ({
  initialTab = 'rust',
  obs,
  onSaveClip,
  onToggleRecord,
  onToast
}) => {
  const [tab, setTab] = useState<HubTab>(initialTab);
  const [cfg, setCfg] = useState<GameHubConfig>(DEFAULT_CONFIG);
  const [clutchActive, setClutchActive] = useState(false);
  const [rustSetupExpanded, setRustSetupExpanded] = useState(false);

  // Rust state
  const [rustTimers, setRustTimers] = useState<Array<{ id: string; label: string; remaining: number; total: number; running: boolean }>>([
    { id: 'crate', label: 'ハッククレート (15分)', remaining: 900, total: 900, running: false },
    { id: 'oil', label: 'オイルリグ湧き (45分)', remaining: 2700, total: 2700, running: false },
    { id: 'cargo', label: 'カーゴシップ (50分)', remaining: 3000, total: 3000, running: false }
  ]);
  // Rust Day/Night cycle: 60 real minutes = 45m day + 15m night
  const [rustCycleSec, setRustCycleSec] = useState(0);
  const [rustCycleRunning, setRustCycleRunning] = useState(false);
  const [bmInfo, setBmInfo] = useState<Record<string, unknown> | null>(null);
  const [rustPlayers, setRustPlayers] = useState<RustPlayersPayload | null>(null);
  const [rustPlayersLoading, setRustPlayersLoading] = useState(false);
  const [serverPlayerSearch, setServerPlayerSearch] = useState('');
  const [enemyOnlineOnly, setEnemyOnlineOnly] = useState(false);
  const [enemyPartyFilter, setEnemyPartyFilter] = useState<string>('ALL');
  const [enemyDraft, setEnemyDraft] = useState({
    playerName: '',
    battleMetricsPlayerId: '',
    steamId: '',
    baseGrid: '',
    threatLevel: 'medium' as RustEnemyNote['threatLevel'],
    partyName: '',
    partyColor: '#ef4444',
    notes: ''
  });
  const [switchDraft, setSwitchDraft] = useState({ name: '', entityId: '' });
  const [rustPairJson, setRustPairJson] = useState('');
  const [pairStatus, setPairStatus] = useState<{ state: string; message: string; lastLog?: string } | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [confirmResetRustAuth, setConfirmResetRustAuth] = useState(false);
  const rustSetupRef = React.useRef<HTMLDivElement | null>(null);

  // VALORANT state
  const [valoStats, setValoStats] = useState<Record<string, unknown> | null>(null);
  const [valoLoading, setValoLoading] = useState(false);

  // Apex state
  const [apexMap, setApexMap] = useState<Record<string, unknown> | null>(null);
  const [apexStats, setApexStats] = useState<Record<string, unknown> | null>(null);
  const [apexCalc, setApexCalc] = useState({ placement: 3, kills: 4, entryCost: 45 });
  const [apexRpInput, setApexRpInput] = useState('');
  const [apexFriendDraft, setApexFriendDraft] = useState({ playerName: '', platform: 'PC' });

  // Minecraft state
  const [mcServerDraft, setMcServerDraft] = useState({ name: '', host: '127.0.0.1', port: 25565, rconPort: 25575, rconPassword: '' });
  const [mcStatuses, setMcStatuses] = useState<Record<string, Record<string, unknown>>>({});
  const [mcCoord, setMcCoord] = useState({ x: 0, y: 64, z: 0, mode: 'ow2nether' as 'ow2nether' | 'nether2ow' });
  const [mcBmDraft, setMcBmDraft] = useState({ name: '', worldName: 'メインワールド', dimension: 'overworld' as MinecraftCoordBookmark['dimension'], note: '' });
  const [mcRconServerId, setMcRconServerId] = useState('');
  const [mcRconCmd, setMcRconCmd] = useState('');
  const [mcRconLog, setMcRconLog] = useState<string>('');
  const [mcRefSearch, setMcRefSearch] = useState('');

  // Playtime state
  const [playtime, setPlaytime] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/gamehub/config');
      const data = await res.json();
      if (data.config) setCfg({ ...DEFAULT_CONFIG, ...data.config });
      if (typeof data.clutchActive === 'boolean') setClutchActive(data.clutchActive);
    } catch {
      // ignore
    }
  }, []);

  const saveConfig = useCallback(
    async (next: GameHubConfig, silent = false) => {
      setCfg(next);
      try {
        await fetch('/api/gamehub/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next)
        });
        if (!silent) onToast('success', 'ゲームハブ設定を保存しました');
      } catch {
        onToast('error', '設定の保存に失敗しました');
      }
    },
    [onToast]
  );

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  // Poll Rust+ auto-pairing status
  const prevPairStateRef = React.useRef<string>('idle');
  const fetchPairStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/gamehub/rust/plus/auto-pair/status');
      const data = (await res.json()) as { state?: string; message?: string; lastLog?: string };
      if (!data.state) return;
      setPairStatus({ state: data.state, message: data.message ?? '', lastLog: data.lastLog });
      if (data.state === 'paired' && prevPairStateRef.current !== 'paired') {
        void loadConfig();
        onToast('success', 'Rust+ の自動ペアリングが完了しました！');
      } else if (data.state === 'need_ip' && prevPairStateRef.current !== 'need_ip') {
        void loadConfig();
        onToast('info', 'Token を自動取得しました！Server IP を入力してください');
      }
      prevPairStateRef.current = data.state;
    } catch {
      // ignore
    }
  }, [loadConfig, onToast]);

  useEffect(() => {
    if (tab === 'rust') void fetchPairStatus();
  }, [fetchPairStatus, tab]);

  useEffect(() => {
    if (pairStatus?.state !== 'starting' && pairStatus?.state !== 'waiting_pair') return;
    const id = window.setInterval(() => {
      void fetchPairStatus();
    }, 1800);
    return () => window.clearInterval(id);
  }, [fetchPairStatus, pairStatus?.state]);

  const handleStartAutoPair = async () => {
    setPairBusy(true);
    try {
      const res = await fetch('/api/gamehub/rust/plus/auto-pair/start', { method: 'POST' });
      const data = (await res.json()) as { state?: string; message?: string; lastLog?: string };
      if (data.state) {
        setPairStatus({ state: data.state, message: data.message ?? '', lastLog: data.lastLog });
        prevPairStateRef.current = data.state;
      }
    } catch {
      onToast('error', '自動ペアリングの開始に失敗しました');
    } finally {
      setPairBusy(false);
    }
  };

  const handleStopAutoPair = async () => {
    setPairBusy(true);
    try {
      const res = await fetch('/api/gamehub/rust/plus/auto-pair/stop', { method: 'POST' });
      const data = (await res.json()) as { state?: string; message?: string; lastLog?: string };
      if (data.state) {
        setPairStatus({ state: data.state, message: data.message ?? '', lastLog: data.lastLog });
        prevPairStateRef.current = data.state;
      }
    } catch {
      onToast('error', 'キャンセルに失敗しました');
    } finally {
      setPairBusy(false);
    }
  };

  const handleResetRustAuth = async () => {
    setPairBusy(true);
    try {
      const res = await fetch('/api/gamehub/rust/plus/auto-pair/reset-auth', { method: 'POST' });
      const data = (await res.json()) as { state?: string; message?: string; lastLog?: string };
      if (data.state) {
        setPairStatus({ state: data.state, message: data.message ?? '', lastLog: data.lastLog });
        prevPairStateRef.current = data.state;
      }
      onToast('info', 'Steam 認証情報をリセットしました');
    } catch {
      onToast('error', 'リセットに失敗しました');
    } finally {
      setPairBusy(false);
    }
  };

  const handleUnpairRust = async () => {
    const next: GameHubConfig = {
      ...cfg,
      rust: { ...cfg.rust, rustPlusServerId: '', rustPlusServerName: '', rustPlusHost: '', rustPlusPort: 28082, rustPlusSteamId: '', rustPlusToken: '' }
    };
    await saveConfig(next, true);
    onToast('info', 'Rust+ のサーバーペアリングを解除しました');
  };

  // Rust countdown timers + day/night cycle
  useEffect(() => {
    const id = window.setInterval(() => {
      setRustTimers((prev) =>
        prev.map((t) => {
          if (!t.running || t.remaining <= 0) return t;
          const next = t.remaining - 1;
          if (next === 0) onToast('warning', `Rust タイマー完了: ${t.label}`);
          return { ...t, remaining: next, running: next > 0 };
        })
      );
      setRustCycleSec((prev) => (rustCycleRunning ? (prev + 1) % 3600 : prev));
    }, 1000);
    return () => window.clearInterval(id);
  }, [onToast, rustCycleRunning]);

  const loadPlaytime = useCallback(async () => {
    try {
      const res = await fetch('/api/gamehub/playtime');
      setPlaytime(await res.json());
    } catch {}
  }, []);

  useEffect(() => {
    if (tab === 'playtime') void loadPlaytime();
    if (tab === 'valorant' && !valoStats) {
      fetch('/api/gamehub/valorant/stats')
        .then((r) => r.json())
        .then((d) => setValoStats(d))
        .catch(() => {});
    }
    if (tab === 'apex' && !apexStats && !apexMap) {
      Promise.all([
        fetch('/api/gamehub/apex/map').then((r) => r.json()).catch(() => null),
        fetch('/api/gamehub/apex/stats').then((r) => r.json()).catch(() => null)
      ]).then(([mr, sr]) => {
        if (mr) setApexMap(mr);
        if (sr) setApexStats(sr);
      });
    }
  }, [apexMap, apexStats, loadPlaytime, tab, valoStats]);

  const handleToggleClutch = async () => {
    try {
      const res = await fetch('/api/gamehub/clutch-toggle', { method: 'POST' });
      const data = await res.json();
      setClutchActive(Boolean(data.active));
      onToast(data.active ? 'warning' : 'success', data.message);
    } catch {
      onToast('error', 'クラッチ切替に失敗しました');
    }
  };

  // Apex RP calculator (standard ranked formula)
  const apexEstimatedRp = useMemo(() => {
    const placePts =
      apexCalc.placement === 1 ? 125 :
      apexCalc.placement === 2 ? 95 :
      apexCalc.placement === 3 ? 70 :
      apexCalc.placement === 4 ? 55 :
      apexCalc.placement === 5 ? 45 :
      apexCalc.placement <= 7 ? 30 :
      apexCalc.placement <= 10 ? 20 :
      apexCalc.placement <= 13 ? 10 : 0;
    const kpVal = apexCalc.placement <= 1 ? 25 : apexCalc.placement <= 3 ? 20 : apexCalc.placement <= 5 ? 16 : apexCalc.placement <= 10 ? 12 : 10;
    return placePts + apexCalc.kills * kpVal - apexCalc.entryCost;
  }, [apexCalc]);

  const rustParties = useMemo(() => {
    const map = new Map<string, string>();
    cfg.rust.enemies.forEach((e) => {
      const p = e.partyName.trim() || 'ソロ';
      if (!map.has(p)) map.set(p, resolvePartyColor(p, e.partyColor));
    });
    return Array.from(map.entries());
  }, [cfg.rust.enemies]);

  const loadRustPlayers = useCallback(async (force = false) => {
    setRustPlayersLoading(true);
    try {
      const data = await fetchGameHubJson<RustPlayersPayload>(
        `/api/gamehub/rust/players${force ? '?refresh=true' : ''}`,
        { ttlMs: 20000, force, timeoutMs: 12000 }
      );
      if (data) setRustPlayers(data);
    } catch {
      // ignore transient error
    } finally {
      setRustPlayersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'rust') return;
    void loadRustPlayers(false);
    const id = window.setInterval(() => void loadRustPlayers(false), 30000);
    return () => window.clearInterval(id);
  }, [tab, loadRustPlayers]);

  const filteredEnemies = useMemo(() => {
    return cfg.rust.enemies.filter((e) => {
      if (enemyPartyFilter !== 'ALL' && (e.partyName.trim() || 'ソロ') !== enemyPartyFilter) return false;
      if (enemyOnlineOnly) {
        const st = rustPlayers?.enemyStatuses?.[e.id]?.status;
        if (st !== 'online' && st !== 'afk') return false;
      }
      return true;
    });
  }, [cfg.rust.enemies, enemyPartyFilter, enemyOnlineOnly, rustPlayers]);

  const filteredServerPlayers = useMemo(() => {
    const list = rustPlayers?.players ?? [];
    const q = serverPlayerSearch.trim().toLowerCase();
    const filtered = q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list;
    return filtered.slice(0, 40);
  }, [rustPlayers, serverPlayerSearch]);

  const fmtOnlineMin = (min?: number | null) => {
    if (min == null || min < 0) return '';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h > 0 ? `${h}時間${m}分` : `${m}分`;
  };

  const fmtRelativeAgo = (iso?: string | null) => {
    if (!iso) return '';
    const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (diffMin < 1) return 'たった今';
    if (diffMin < 60) return `${diffMin}分前`;
    const h = Math.floor(diffMin / 60);
    return `${h}時間${diffMin % 60}分前`;
  };

  const threatColor = (t: RustEnemyNote['threatLevel']) =>
    t === 'critical' ? '#ef4444' : t === 'high' ? '#f59e0b' : t === 'medium' ? '#3b82f6' : '#10b981';
  const threatLabel = (t: RustEnemyNote['threatLevel']) =>
    t === 'critical' ? '要注意' : t === 'high' ? '高' : t === 'medium' ? '中' : '低';

  const currentApexRp = (apexStats?.self as Record<string, unknown> | undefined)?.rp as number | undefined
    ?? cfg.apex.sessionPoints[cfg.apex.sessionPoints.length - 1]?.rp
    ?? 0;
  const targetRp = Math.max(1000, cfg.apex.targetRankRp || 16000);
  const apexRemainingRp = Math.max(0, targetRp - currentApexRp);
  const apexProgressPct = Math.min(100, Math.max(0, Math.round((currentApexRp / targetRp) * 100)));

  const convertedCoord = useMemo(() => {
    if (mcCoord.mode === 'ow2nether') {
      return { x: Math.floor(mcCoord.x / 8), y: mcCoord.y, z: Math.floor(mcCoord.z / 8), target: 'ネザー座標' };
    }
    return { x: mcCoord.x * 8, y: mcCoord.y, z: mcCoord.z * 8, target: 'オーバーワールド座標' };
  }, [mcCoord]);

  const rustIsDay = rustCycleSec < 2700; // 0..2700 = Day (45m), 2700..3600 = Night (15m)
  const rustPhaseRemaining = rustIsDay ? 2700 - rustCycleSec : 3600 - rustCycleSec;

  const isRustPaired = Boolean((cfg.rust.rustPlusServerId || cfg.rust.rustPlusHost) && cfg.rust.rustPlusSteamId && cfg.rust.rustPlusToken);
  const showRustSetupBody = !isRustPaired || rustSetupExpanded || (pairStatus !== null && pairStatus.state !== 'idle' && pairStatus.state !== 'paired');

  return (
    <div style={{ width: '100%', maxWidth: 1320, margin: '0 auto', padding: '14px 16px 32px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Unified Game Hub Header */}
      <div className="card" style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              ['rust', 'Rust', <GameIcon key="r" game="rust" size={16} />],
              ['valorant', 'VALORANT', <GameIcon key="v" game="valorant" size={16} />],
              ['apex', 'Apex Legends', <GameIcon key="a" game="apex" size={16} />],
              ['minecraft', 'Minecraft', <GameIcon key="m" game="minecraft" size={16} />],
              ['playtime', 'プレイ時間', <Clock key="p" size={14} />]
            ] as Array<[HubTab, string, React.ReactNode]>
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              className={`btn ${tab === id ? 'btn-primary' : 'btn-secondary'}`}
              style={{ height: 36, fontSize: 12.5, padding: '0 12px' }}
              onClick={() => setTab(id)}
            >
              {icon}
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input
              id="gh-auto-switch-page"
              name="gh-auto-switch-page"
              type="checkbox"
              checked={cfg.autoSwitchPageOnGameLaunch}
              onChange={(e) => void saveConfig({ ...cfg, autoSwitchPageOnGameLaunch: e.target.checked }, true)}
            />
            <span>起動時自動切替</span>
          </label>
          <button
            type="button"
            className={`btn ${clutchActive ? 'btn-danger' : 'btn-secondary'}`}
            style={{ height: 34, fontSize: 12 }}
            onClick={() => void handleToggleClutch()}
          >
            <VolumeX size={14} />
            <span>{clutchActive ? 'クラッチ解除' : 'クラッチ音量'}</span>
          </button>
          <button type="button" className="btn btn-secondary" style={{ height: 34, fontSize: 12 }} onClick={onSaveClip}>
            <Film size={14} />
            <span>クリップ保存</span>
          </button>
          <button
            type="button"
            className={`btn ${obs.recording ? 'btn-danger' : 'btn-secondary'}`}
            style={{ height: 34, fontSize: 12 }}
            onClick={onToggleRecord}
          >
            <span>{obs.recording ? '● 録画停止' : 'OBS録画'}</span>
          </button>
        </div>
      </div>

      {/* ==================== RUST TAB ==================== */}
      {tab === 'rust' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
          {/* Rust Timers + Day/Night Cycle */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="section-title"><Clock size={15} color="#f59e0b" /><span>イベントタイマー &amp; 昼夜サイクル</span></div>

            {/* Day/Night Cycle */}
            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
                <strong style={{ fontSize: 12.5, color: rustIsDay ? '#fbbf24' : '#818cf8', whiteSpace: 'nowrap' }}>
                  {rustIsDay ? '昼フェーズ (45分)' : '夜フェーズ (15分)'} — 残り {fmtSec(rustPhaseRemaining)}
                </strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => setRustCycleRunning((v) => !v)}>
                    {rustCycleRunning ? '一時停止' : '開始'}
                  </button>
                  <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => setRustCycleSec(0)}>
                    朝に合わせる
                  </button>
                  <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => setRustCycleSec(2700)}>
                    夜に合わせる
                  </button>
                </div>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-surface-2)', overflow: 'hidden' }}>
                <div style={{ width: `${Math.round((rustCycleSec / 3600) * 100)}%`, height: '100%', background: rustIsDay ? '#f59e0b' : '#6366f1' }} />
              </div>
            </div>

            {rustTimers.map((t) => (
              <div key={t.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 700 }}>{t.label}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 800, color: t.running ? '#fbbf24' : 'var(--text-primary)' }}>{fmtSec(t.remaining)}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn ${t.running ? 'btn-danger' : 'btn-primary'}`}
                    style={{ height: 30, fontSize: 11.5, padding: '0 10px' }}
                    onClick={() => setRustTimers((prev) => prev.map((x) => (x.id === t.id ? { ...x, running: !x.running } : x)))}
                  >
                    {t.running ? '停止' : '開始'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 30, fontSize: 11.5, padding: '0 10px' }}
                    onClick={() => setRustTimers((prev) => prev.map((x) => (x.id === t.id ? { ...x, remaining: x.total, running: false } : x)))}
                  >
                    リセット
                  </button>
                </div>
              </div>
            ))}
          </section>

          {/* BattleMetrics + Rust+ Smart Switches */}
          <section ref={rustSetupRef} className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div className="section-title" style={{ margin: 0, whiteSpace: 'nowrap' }}><Server size={15} color="#38bdf8" /><span>Rust+ かんたんセットアップ</span></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {isRustPaired ? (
                  <>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.35)', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      ● ペアリング済み ({cfg.rust.rustPlusServerName || cfg.rust.rustPlusHost || 'Relay'})
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ height: 26, fontSize: 11, padding: '0 9px', whiteSpace: 'nowrap' }}
                      onClick={() => setRustSetupExpanded((v) => !v)}
                    >
                      {showRustSetupBody ? '折りたたむ' : '再設定を開く'}
                    </button>
                  </>
                ) : (
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(245,158,11,0.14)', color: '#fbbf24', border: '1px solid rgba(245,158,11,0.3)' }}>
                    未ペアリング
                  </span>
                )}
              </div>
            </div>

            {/* Zero-CLI 1-Button Auto-Pairing Card (auto-collapsed when paired) */}
            {showRustSetupBody && (
            <div style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(96,165,250,0.3)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-primary)' }}>
                コマンド不要・3ステップで自動接続
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.75 }}>
                <li>下の<strong>「{cfg.rust.rustPlusHost && cfg.rust.rustPlusToken ? 'サーバーを変更・再ペアリングする' : 'かんたん自動ペアリングを開始'}」</strong>ボタンを押します。</li>
                <li>自動で開くブラウザ画面で <strong>Steam にログイン</strong> します（初回のみ）。</li>
                <li>Rust ゲーム内でサーバーに入り、<strong>ESC → Rust+ → サーバーとペアリング</strong> を押すだけで自動完了！</li>
              </ol>

              <div style={{ padding: '7px 10px', borderRadius: 8, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.24)', fontSize: 11, color: '#fcd34d', lineHeight: 1.55 }}>
                <strong>すでに Rust+（スマホ等）でペアリング済みのサーバーの場合：</strong><br />
                ゲーム内の <strong>ESC → Rust+</strong> で「サーバーとペアリング」をもう一度押すか、一度ペアリング解除してから再ペアリングすると SideCockpit にも自動反映されます。
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {pairStatus?.state === 'starting' || pairStatus?.state === 'waiting_pair' ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ height: 38, fontSize: 12.5, flex: 1 }}
                    disabled={pairBusy}
                    onClick={() => void handleStopAutoPair()}
                  >
                    自動ペアリングをキャンセル
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 40, fontSize: 13, fontWeight: 700, flex: 1 }}
                    disabled={pairBusy}
                    onClick={() => void handleStartAutoPair()}
                  >
                    {(cfg.rust.rustPlusServerId || cfg.rust.rustPlusHost) && cfg.rust.rustPlusToken
                      ? 'サーバーを変更・再ペアリングする'
                      : 'かんたん自動ペアリングを開始（おすすめ）'}
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {(cfg.rust.rustPlusServerId || cfg.rust.rustPlusHost) && cfg.rust.rustPlusToken && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                    disabled={pairBusy}
                    onClick={() => void handleUnpairRust()}
                  >
                    ペアリング解除
                  </button>
                )}
                <button
                  type="button"
                  className={`btn ${confirmResetRustAuth ? 'btn-danger' : 'btn-secondary'}`}
                  style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                  disabled={pairBusy}
                  title="※ 頻繁にやり直すと Facepunch 側の通知登録レート制限（429）にかかるため、本当に必要な時のみ使用してください"
                  onClick={() => {
                    if (confirmResetRustAuth) {
                      setConfirmResetRustAuth(false);
                      void handleResetRustAuth();
                    } else {
                      setConfirmResetRustAuth(true);
                      window.setTimeout(() => setConfirmResetRustAuth(false), 4000);
                    }
                  }}
                >
                  {confirmResetRustAuth ? '本当にリセット？（429注意）' : 'Steam 認証をやり直す'}
                </button>
              </div>

              {pairStatus && pairStatus.state !== 'idle' && (
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 9,
                    fontSize: 11.5,
                    lineHeight: 1.6,
                    background:
                      pairStatus.state === 'paired'
                        ? 'rgba(16,185,129,0.14)'
                        : pairStatus.state === 'need_nodejs' || pairStatus.state === 'need_ip'
                        ? 'rgba(245,158,11,0.14)'
                        : pairStatus.state === 'error'
                        ? 'rgba(239,68,68,0.14)'
                        : 'var(--bg-card-inner)',
                    border:
                      pairStatus.state === 'paired'
                        ? '1px solid rgba(16,185,129,0.35)'
                        : pairStatus.state === 'need_nodejs' || pairStatus.state === 'need_ip'
                        ? '1px solid rgba(245,158,11,0.35)'
                        : pairStatus.state === 'error'
                        ? '1px solid rgba(239,68,68,0.35)'
                        : '1px solid rgba(96,165,250,0.3)',
                    color:
                      pairStatus.state === 'paired'
                        ? '#6ee7b7'
                        : pairStatus.state === 'need_nodejs' || pairStatus.state === 'need_ip'
                        ? '#fcd34d'
                        : pairStatus.state === 'error'
                        ? '#fca5a5'
                        : '#93c5fd'
                  }}
                >
                  <div style={{ fontWeight: 700 }}>{pairStatus.message}</div>
                  {pairStatus.state === 'need_ip' && (
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        ヒント: Rust ゲーム内で <code>F1</code> キーを押して <code>status</code> またはサーバー詳細に表示される IP を入力してください（App Port は通常 <code>28082</code>）。
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <input
                          className="text-input"
                          style={{ flex: 1, minWidth: 160, height: 34, fontSize: 12, fontFamily: 'var(--font-mono)' }}
                          placeholder="Server IP (例: 123.45.67.89)"
                          value={cfg.rust.rustPlusHost}
                          onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusHost: e.target.value } })}
                        />
                        <input
                          className="text-input"
                          style={{ width: 92, height: 34, fontSize: 12, fontFamily: 'var(--font-mono)' }}
                          type="number"
                          placeholder="28082"
                          value={cfg.rust.rustPlusPort}
                          onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusPort: Number(e.target.value) || 28082 } })}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ height: 34, fontSize: 12, padding: '0 14px' }}
                          onClick={async () => {
                            if (!cfg.rust.rustPlusHost.trim()) {
                              onToast('warning', 'Server IP を入力してください');
                              return;
                            }
                            await saveConfig(cfg);
                            setPairStatus({ state: 'paired', message: `ペアリング完了！（${cfg.rust.rustPlusHost}:${cfg.rust.rustPlusPort}）` });
                          }}
                        >
                          <Save size={13} /> 保存して接続
                        </button>
                      </div>
                    </div>
                  )}
                  {pairStatus.state === 'need_nodejs' && (
                    <div style={{ marginTop: 6 }}>
                      <a
                        href="https://nodejs.org/"
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-primary"
                        style={{ display: 'inline-flex', height: 30, fontSize: 11.5, padding: '0 12px', textDecoration: 'none' }}
                      >
                        Node.js 公式サイトを開く（LTS版をダウンロード）
                      </a>
                    </div>
                  )}
                  {pairStatus.lastLog && (pairStatus.state === 'starting' || pairStatus.state === 'waiting_pair' || pairStatus.state === 'error') && (
                    <div style={{ marginTop: 4, fontSize: 10.5, fontFamily: 'var(--font-mono)', opacity: 0.78, wordBreak: 'break-all' }}>
                      {pairStatus.lastLog}
                    </div>
                  )}
                </div>
              )}
            </div>
            )}

            {/* Collapsible Manual / JSON Paste (Advanced) */}
            <details style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--text-secondary)' }}>手動で入力する / JSON 貼り付け（上級者向け）</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="text-input"
                    style={{ flex: 1, height: 32, fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                    placeholder='ペアリング JSON をここに貼り付け ({"ip":"...","port":"28082","playerId":"...","playerToken":"..."})'
                    value={rustPairJson}
                    onChange={(e) => setRustPairJson(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 32, fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => {
                      try {
                        const obj = JSON.parse(rustPairJson) as Record<string, unknown>;
                        const ip = String(obj.ip ?? obj.host ?? '').trim();
                        const port = Number(obj.port ?? 28082) || 28082;
                        const pid = String(obj.playerId ?? obj.steamId ?? '').trim();
                        const tok = String(obj.playerToken ?? obj.token ?? '').trim();
                        if (!ip || !pid || !tok) {
                          onToast('warning', 'ip / playerId / playerToken が見つかりません');
                          return;
                        }
                        const next = {
                          ...cfg,
                          rust: { ...cfg.rust, rustPlusHost: ip, rustPlusPort: port, rustPlusSteamId: pid, rustPlusToken: tok }
                        };
                        setRustPairJson('');
                        void saveConfig(next);
                      } catch {
                        onToast('error', 'JSON の形式が正しくありません');
                      }
                    }}
                  >
                    自動入力
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 6 }}>
                  <div className="field-group">
                    <label className="field-label">Server IP</label>
                    <input className="text-input" style={{ height: 32, fontSize: 12 }} placeholder="例: 123.45.67.89" value={cfg.rust.rustPlusHost} onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusHost: e.target.value } })} />
                  </div>
                  <div className="field-group">
                    <label className="field-label">App Port</label>
                    <input className="text-input" style={{ height: 32, fontSize: 12 }} type="number" placeholder="28082" value={cfg.rust.rustPlusPort} onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusPort: Number(e.target.value) || 28082 } })} />
                  </div>
                  <div className="field-group">
                    <label className="field-label">SteamID64（17桁）</label>
                    <input className="text-input" style={{ height: 32, fontSize: 12 }} placeholder="例: 76561198000000000" value={cfg.rust.rustPlusSteamId} onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusSteamId: e.target.value } })} />
                  </div>
                  <div className="field-group">
                    <label className="field-label">PlayerToken</label>
                    <input className="text-input" style={{ height: 32, fontSize: 12 }} placeholder="例: -123456789" value={cfg.rust.rustPlusToken} onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, rustPlusToken: e.target.value } })} />
                  </div>
                </div>
                <button type="button" className="btn btn-primary" style={{ height: 34, fontSize: 12 }} onClick={() => void saveConfig(cfg)}>
                  <Save size={13} /> Rust+ 設定を保存して接続
                </button>
              </div>
            </details>

            <details style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#93c5fd' }}>BattleMetrics サーバー監視（任意）</summary>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input
                  className="text-input"
                  style={{ flex: 1, height: 32, fontSize: 12 }}
                  placeholder="BattleMetrics Server ID (URL末尾の数字)"
                  value={cfg.rust.battleMetricsServerId}
                  onChange={(e) => setCfg({ ...cfg, rust: { ...cfg.rust, battleMetricsServerId: e.target.value } })}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 32, fontSize: 12 }}
                  onClick={async () => {
                    await saveConfig(cfg, true);
                    const res = await fetch(`/api/gamehub/rust/server?serverId=${encodeURIComponent(cfg.rust.battleMetricsServerId)}`);
                    setBmInfo(await res.json());
                  }}
                >
                  <RefreshCw size={12} /> 取得
                </button>
              </div>
              {bmInfo && (
                <div style={{ marginTop: 8, padding: 8, borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 11.5 }}>
                  {bmInfo.ok ? (
                    <span style={{ fontFamily: 'var(--font-mono)', color: '#6ee7b7' }}>
                      {String(bmInfo.name)} — {String(bmInfo.players)}/{String(bmInfo.maxPlayers)} (Q:{String(bmInfo.queued)})
                    </span>
                  ) : (
                    <span style={{ color: '#f87171' }}>{String(bmInfo.message)}</span>
                  )}
                </div>
              )}
            </details>

            <div style={{ display: 'flex', gap: 6 }}>
              <input className="text-input" style={{ flex: 1, height: 32, fontSize: 12 }} placeholder="スイッチ名 (例: タレット電源)" value={switchDraft.name} onChange={(e) => setSwitchDraft({ ...switchDraft, name: e.target.value })} />
              <input className="text-input" style={{ width: 110, height: 32, fontSize: 12 }} placeholder="Entity ID" value={switchDraft.entityId} onChange={(e) => setSwitchDraft({ ...switchDraft, entityId: e.target.value })} />
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 32, fontSize: 12 }}
                onClick={() => {
                  const eid = Number(switchDraft.entityId);
                  if (!switchDraft.name.trim() || !eid) return;
                  const next = {
                    ...cfg,
                    rust: { ...cfg.rust, smartSwitches: [...cfg.rust.smartSwitches, { id: `sw-${Date.now()}`, name: switchDraft.name.trim(), entityId: eid }] }
                  };
                  setSwitchDraft({ name: '', entityId: '' });
                  void saveConfig(next);
                }}
              >
                <Plus size={13} />
              </button>
            </div>

            {cfg.rust.smartSwitches.map((sw) => (
              <div key={sw.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>{sw.name} <small style={{ color: 'var(--text-muted)' }}>#{sw.entityId}</small></span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                    onClick={async () => {
                      const r = await fetch('/api/gamehub/rust/plus/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId: sw.entityId, value: true }) });
                      const d = await r.json();
                      onToast(d.ok ? 'success' : 'error', d.message);
                    }}
                  >
                    <Power size={11} /> ON
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                    onClick={async () => {
                      const r = await fetch('/api/gamehub/rust/plus/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId: sw.entityId, value: false }) });
                      const d = await r.json();
                      onToast(d.ok ? 'info' : 'error', d.message);
                    }}
                  >
                    OFF
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 28, width: 28, padding: 0 }}
                    onClick={() => void saveConfig({ ...cfg, rust: { ...cfg.rust, smartSwitches: cfg.rust.smartSwitches.filter((x) => x.id !== sw.id) } })}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </section>

          {/* Rust+ Live Tactical Map + Events Tracker */}
          <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 14 }}>
            <section className="card" style={{ padding: 16, minHeight: 460, display: 'flex', flexDirection: 'column' }}>
              <RustLiveMapWidget onOpenSetup={() => rustSetupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
            </section>
            <section className="card" style={{ padding: 16, minHeight: 340, display: 'flex', flexDirection: 'column' }}>
              <RustEventsWidget onOpenSetup={() => rustSetupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
            </section>
          </div>

          {/* Rust Enemy Player Memo (Full Width) */}
          <section className="card" style={{ gridColumn: '1 / -1', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div className="section-title" style={{ margin: 0 }}><ShieldAlert size={16} color="#ef4444" /><span>敵プレイヤーメモ（サーバー内選択・オンライン/AFK監視）</span></div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn ${enemyOnlineOnly ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                  onClick={() => setEnemyOnlineOnly((v) => !v)}
                >
                  ● オンラインのみ
                </button>
                <button type="button" className={`btn ${enemyPartyFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`} style={{ height: 28, fontSize: 11, padding: '0 10px' }} onClick={() => setEnemyPartyFilter('ALL')}>
                  すべて ({cfg.rust.enemies.length})
                </button>
                {rustParties.map(([p, pCol]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setEnemyPartyFilter(p)}
                    style={{
                      height: 28,
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '0 10px',
                      borderRadius: 999,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: enemyPartyFilter === p ? pCol : `${pCol}22`,
                      color: enemyPartyFilter === p ? '#fff' : pCol,
                      border: `1px solid ${pCol}66`
                    }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: enemyPartyFilter === p ? '#fff' : pCol }} />
                    <span>{p}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 28, fontSize: 11, padding: '0 9px' }}
                  disabled={rustPlayersLoading}
                  onClick={() => void loadRustPlayers(true)}
                  title="サーバー内プレイヤーとオンライン状態を再取得"
                >
                  <RefreshCw size={12} /> 状態更新
                </button>
              </div>
            </div>

            {/* Server Online Player Selector */}
            <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700 }}>
                  <Users size={14} color="#60a5fa" />
                  <span>サーバー内のプレイヤーから選択</span>
                  {rustPlayers && (
                    <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', fontWeight: 500 }}>
                      {rustPlayers.serverName ? `${rustPlayers.serverName.slice(0, 32)} / ` : ''}
                      取得 {rustPlayers.players.length}人{rustPlayers.onlineCount ? ` (サーバー ${rustPlayers.onlineCount}人)` : ''}
                    </span>
                  )}
                </div>
                <input
                  id="rust-server-player-search"
                  name="rust-server-player-search"
                  className="text-input"
                  style={{ height: 30, width: 220, fontSize: 12 }}
                  placeholder="サーバー内プレイヤーを検索..."
                  value={serverPlayerSearch}
                  onChange={(e) => setServerPlayerSearch(e.target.value)}
                />
              </div>

              {rustPlayers?.battleMetricsMessage && (
                <div style={{ fontSize: 11, color: '#fbbf24' }}>{rustPlayers.battleMetricsMessage}</div>
              )}

              {filteredServerPlayers.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {rustPlayersLoading ? 'サーバー内プレイヤー一覧を取得中...' : '選択できるプレイヤーが見つかりません（下の入力欄から手動登録もできます）'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 112, overflowY: 'auto' }}>
                  {filteredServerPlayers.map((p) => {
                    const selected = enemyDraft.playerName === p.name;
                    const alreadyAdded = cfg.rust.enemies.some((e) => e.playerName.toLowerCase() === p.name.toLowerCase());
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setEnemyDraft((prev) => ({
                            ...prev,
                            playerName: p.name,
                            battleMetricsPlayerId: p.battleMetricsPlayerId || '',
                            steamId: p.steamId || ''
                          }))
                        }
                        style={{
                          height: 28,
                          padding: '0 9px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          background: selected ? 'var(--accent-primary)' : 'var(--bg-surface-2)',
                          color: selected ? '#fff' : 'var(--text-primary)',
                          border: selected
                            ? '1px solid var(--accent-primary)'
                            : alreadyAdded
                              ? '1px solid rgba(239,68,68,0.45)'
                              : '1px solid var(--border-subtle)'
                        }}
                        title={
                          p.source === 'team'
                            ? `Rust+ チーム (${p.online ? (p.isAfk ? `AFK ${p.afkMinutes}分` : 'オンライン') : 'オフライン'})`
                            : `オンライン${p.onlineMinutes != null ? ` (${fmtOnlineMin(p.onlineMinutes)})` : ''}`
                        }
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 999,
                            background: !p.online ? '#64748b' : p.isAfk ? '#f59e0b' : '#10b981',
                            flexShrink: 0
                          }}
                        />
                        <span>{p.name}</span>
                        {p.source === 'team' && (
                          <span style={{ fontSize: 9.5, opacity: 0.78 }}>
                            {p.isAfk ? `AFK ${p.afkMinutes}m` : 'TEAM'}
                          </span>
                        )}
                        {p.source === 'battlemetrics' && p.onlineMinutes != null && (
                          <span style={{ fontSize: 9.5, opacity: 0.72, fontFamily: 'var(--font-mono)' }}>
                            {fmtOnlineMin(p.onlineMinutes)}
                          </span>
                        )}
                        {alreadyAdded && <span style={{ fontSize: 9.5, color: selected ? '#fecaca' : '#f87171' }}>登録済</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              <input className="text-input" style={{ height: 34, fontSize: 12.5 }} placeholder="ユーザー名" value={enemyDraft.playerName} onChange={(e) => setEnemyDraft({ ...enemyDraft, playerName: e.target.value })} />
              <input className="text-input" style={{ height: 34, fontSize: 12.5 }} placeholder="拠点の位置 (例: G14 東)" value={enemyDraft.baseGrid} onChange={(e) => setEnemyDraft({ ...enemyDraft, baseGrid: e.target.value })} />
              <select className="text-input" style={{ height: 34, fontSize: 12.5 }} value={enemyDraft.threatLevel} onChange={(e) => setEnemyDraft({ ...enemyDraft, threatLevel: e.target.value as RustEnemyNote['threatLevel'] })}>
                <option value="low">脅威度: 低</option>
                <option value="medium">脅威度: 中</option>
                <option value="high">脅威度: 高</option>
                <option value="critical">脅威度: 要注意</option>
              </select>
              <input
                className="text-input"
                style={{ height: 34, fontSize: 12.5 }}
                list="rust-party-list"
                placeholder="パーティー / クラン名"
                value={enemyDraft.partyName}
                onChange={(e) => {
                  const val = e.target.value;
                  const existing = rustParties.find(([name]) => name === val);
                  setEnemyDraft({ ...enemyDraft, partyName: val, partyColor: existing ? existing[1] : enemyDraft.partyColor });
                }}
              />
              <datalist id="rust-party-list">
                {rustParties.map(([p]) => <option key={p} value={p} />)}
              </datalist>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '0 8px', borderRadius: 8, background: 'var(--bg-surface-2)', border: '1px solid var(--border-subtle)', height: 34 }}>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>PT色:</span>
                {PARTY_COLOR_PRESETS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setEnemyDraft({ ...enemyDraft, partyColor: c.id })}
                    style={{
                      width: 15,
                      height: 15,
                      borderRadius: 999,
                      background: c.id,
                      border: enemyDraft.partyColor === c.id ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                      flexShrink: 0
                    }}
                  />
                ))}
              </div>
              <input className="text-input" style={{ height: 34, fontSize: 12.5 }} placeholder="メモ (装備・時間帯など)" value={enemyDraft.notes} onChange={(e) => setEnemyDraft({ ...enemyDraft, notes: e.target.value })} />
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 34, fontSize: 12.5 }}
                onClick={() => {
                  if (!enemyDraft.playerName.trim()) { onToast('warning', 'ユーザー名を入力してください'); return; }
                  const item: RustEnemyNote = {
                    id: `en-${Date.now().toString(36)}`,
                    playerName: enemyDraft.playerName.trim(),
                    battleMetricsPlayerId: enemyDraft.battleMetricsPlayerId || undefined,
                    steamId: enemyDraft.steamId || undefined,
                    baseGrid: enemyDraft.baseGrid.trim() || '不明',
                    threatLevel: enemyDraft.threatLevel,
                    partyName: enemyDraft.partyName.trim() || 'ソロ',
                    partyColor: enemyDraft.partyColor,
                    notes: enemyDraft.notes.trim(),
                    updatedAtUtc: new Date().toISOString()
                  };
                  setEnemyDraft({ playerName: '', battleMetricsPlayerId: '', steamId: '', baseGrid: '', threatLevel: 'medium', partyName: '', partyColor: enemyDraft.partyColor, notes: '' });
                  void saveConfig({ ...cfg, rust: { ...cfg.rust, enemies: [item, ...cfg.rust.enemies] } }).then(() => void loadRustPlayers(false));
                }}
              >
                <Plus size={14} /> 追加
              </button>
            </div>

            {filteredEnemies.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 0' }}>登録された敵プレイヤーはいません。</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                {filteredEnemies.map((en) => {
                  const pColor = resolvePartyColor(en.partyName, en.partyColor);
                  const liveSt = rustPlayers?.enemyStatuses?.[en.id];
                  const st = liveSt?.status ?? 'unknown';
                  const stColor = st === 'online' ? '#10b981' : st === 'afk' ? '#f59e0b' : st === 'offline' ? '#64748b' : '#94a3b8';
                  const stLabel =
                    st === 'afk'
                      ? `AFK (${liveSt?.afkMinutes ?? 0}分)`
                      : st === 'online'
                        ? liveSt?.onlineMinutes != null
                          ? `オンライン (${fmtOnlineMin(liveSt.onlineMinutes)}${liveSt.longSession ? '・長時間' : ''})`
                          : 'オンライン'
                        : st === 'offline'
                          ? liveSt?.lastSeenUtc
                            ? `オフライン (最終 ${fmtRelativeAgo(liveSt.lastSeenUtc)})`
                            : 'オフライン'
                          : '状態未取得';
                  return (
                    <div
                      key={en.id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: 'var(--bg-card-inner)',
                        border: '1px solid var(--border-subtle)',
                        borderLeft: `5px solid ${pColor}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{en.playerName}</strong>
                        <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: `${threatColor(en.threatLevel)}22`, color: threatColor(en.threatLevel), flexShrink: 0 }}>
                          脅威度: {threatLabel(en.threatLevel)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: `${stColor}22`,
                            color: stColor,
                            border: `1px solid ${stColor}55`
                          }}
                        >
                          <span style={{ width: 6, height: 6, borderRadius: 999, background: stColor }} />
                          <span>{stLabel}</span>
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                        <span><MapPin size={11} style={{ verticalAlign: '-2px' }} /> {en.baseGrid}</span>
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: `${pColor}24`, color: pColor, border: `1px solid ${pColor}55` }}>
                          <Users size={10} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                          {en.partyName || 'ソロ'}
                        </span>
                      </div>
                      {en.notes && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{en.notes}</div>}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'auto' }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ height: 26, fontSize: 11, padding: '0 8px' }}
                          onClick={() => void saveConfig({ ...cfg, rust: { ...cfg.rust, enemies: cfg.rust.enemies.filter((x) => x.id !== en.id) } })}
                        >
                          <Trash2 size={11} /> 削除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== VALORANT TAB ==================== */}
      {tab === 'valorant' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div className="section-title" style={{ margin: 0 }}><Crosshair size={15} color="#f43f5e" /><span>VALORANT かんたん連携</span></div>
              {cfg.valorant.riotName && cfg.valorant.riotTag && (
                <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.35)', fontFamily: 'var(--font-mono)' }}>
                  {cfg.valorant.riotName}#{cfg.valorant.riotTag}
                </span>
              )}
            </div>

            <div style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(244,63,94,0.08)', border: '1px solid rgba(244,63,94,0.28)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-primary)' }}>
                API キー不要！ボタン1回で自動取得
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                PC で <strong>VALORANT（または Riot Client）</strong> を起動した状態で下のボタンを押すだけで、ログイン中のアカウント・ランク・RR・今日の勝敗を自動で読み込みます。
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 40, fontSize: 13, fontWeight: 700 }}
                disabled={valoLoading}
                onClick={async () => {
                  setValoLoading(true);
                  try {
                    const res = await fetch('/api/gamehub/valorant/stats');
                    const data = await res.json();
                    setValoStats(data);
                    if (data.ok) {
                      void loadConfig();
                      onToast('success', 'VALORANT 戦績を取得しました');
                    }
                  } finally {
                    setValoLoading(false);
                  }
                }}
              >
                <RefreshCw size={14} /> <span>{valoLoading ? '取得中...' : 'VALORANT 戦績を自動取得（APIキー不要）'}</span>
              </button>
            </div>

            {/* Collapsible Manual / HenrikDev API Key (optional, for when game is closed) */}
            <details style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--text-secondary)' }}>手動入力 / ゲーム未起動時用（任意）</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  VALORANT を起動していない時にも戦績を更新したい場合のみ、Riot ID と無料の <a href="https://docs.henrikdev.xyz/" target="_blank" rel="noreferrer" style={{ color: '#60a5fa', textDecoration: 'underline' }}>HenrikDev API キー</a> を入力してください。
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8 }}>
                  <input
                    className="text-input"
                    style={{ height: 34, fontSize: 12.5 }}
                    placeholder="Riot ID (例: Player#JP1)"
                    value={cfg.valorant.riotTag ? `${cfg.valorant.riotName}#${cfg.valorant.riotTag}` : cfg.valorant.riotName}
                    onChange={(e) => {
                      const val = e.target.value;
                      const hash = val.indexOf('#');
                      if (hash >= 0) {
                        setCfg({
                          ...cfg,
                          valorant: { ...cfg.valorant, riotName: val.slice(0, hash), riotTag: val.slice(hash + 1) }
                        });
                      } else {
                        setCfg({ ...cfg, valorant: { ...cfg.valorant, riotName: val, riotTag: '' } });
                      }
                    }}
                  />
                  <select className="text-input" style={{ height: 34, fontSize: 12 }} value={cfg.valorant.region} onChange={(e) => setCfg({ ...cfg, valorant: { ...cfg.valorant, region: e.target.value } })}>
                    <option value="ap">AP</option>
                    <option value="na">NA</option>
                    <option value="eu">EU</option>
                    <option value="kr">KR</option>
                  </select>
                </div>
                <input className="text-input" type="password" style={{ height: 34, fontSize: 12.5 }} placeholder="HenrikDev API Key (任意)" value={cfg.valorant.apiKey} onChange={(e) => setCfg({ ...cfg, valorant: { ...cfg.valorant, apiKey: e.target.value } })} />
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 34, fontSize: 12 }}
                  disabled={valoLoading}
                  onClick={async () => {
                    setValoLoading(true);
                    await saveConfig(cfg, true);
                    try {
                      const res = await fetch('/api/gamehub/valorant/stats');
                      setValoStats(await res.json());
                    } finally {
                      setValoLoading(false);
                    }
                  }}
                >
                  <Save size={13} /> <span>保存して更新</span>
                </button>
              </div>
            </details>
          </section>

          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Activity size={15} color="#38bdf8" /><span>ランク・RR &amp; 今日のセッション戦績</span></div>
            {!valoStats ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>左のアカウント設定を入力して「保存して戦績を更新」を押すと表示されます。</div>
            ) : !valoStats.ok ? (
              <div style={{ fontSize: 12.5, color: '#f87171' }}>{String(valoStats.message)}</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {typeof valoStats.rankIconUrl === 'string' && (
                        <img
                          src={valoStats.rankIconUrl}
                          alt=""
                          width={42}
                          height={42}
                          style={{ width: 42, height: 42, objectFit: 'contain', flexShrink: 0 }}
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                        />
                      )}
                      <div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span>現在ランク</span>
                          {Boolean(valoStats.cached) && (
                            <span style={{ fontSize: 9.5, padding: '0 5px', borderRadius: 4, background: 'rgba(148,163,184,0.18)', color: 'var(--text-secondary)' }}>前回取得</span>
                          )}
                        </div>
                        <strong style={{ fontSize: 16 }}>{String(valoStats.tier)}</strong>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: '#60a5fa' }}>{String(valoStats.rr)} / 100 RR</div>
                      </div>
                    </div>
                    <div style={{ height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div style={{ width: `${computeValorantRrPercent(Number(valoStats.rr), String(valoStats.tier))}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #f43f5e, #fb7185, #60a5fa)' }} />
                    </div>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>今日の勝敗</div>
                    <strong style={{ fontSize: 18, fontFamily: 'var(--font-mono)' }}>
                      {String(valoStats.todayWins)}W - {String(valoStats.todayLosses)}L
                    </strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>今日の RR 増減</div>
                    <strong style={{ fontSize: 18, fontFamily: 'var(--font-mono)', color: Number(valoStats.todayRrDelta) >= 0 ? '#10b981' : '#ef4444' }}>
                      {Number(valoStats.todayRrDelta) >= 0 ? `+${valoStats.todayRrDelta}` : String(valoStats.todayRrDelta)} RR
                    </strong>
                  </div>
                </div>
                {Array.isArray(valoStats.recent) && valoStats.recent.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {(valoStats.recent as Array<{ map: string; delta: number; tier: string }>).slice(0, 6).map((m, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 12 }}>
                        <span>{m.map} ({m.tier})</span>
                        <strong style={{ fontFamily: 'var(--font-mono)', color: m.delta >= 0 ? '#10b981' : '#ef4444' }}>
                          {m.delta >= 0 ? `+${m.delta}` : m.delta} RR
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {/* ==================== APEX TAB ==================== */}
      {tab === 'apex' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
          {/* Live Map Rotation + API Settings */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><MapPin size={15} color="#ef4444" /><span>マップローテーション &amp; 自動ランク連携</span></div>
            <div style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.28)', fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <strong style={{ color: '#93c5fd' }}>API キー不要・不変 UID 自動保存</strong>：初回に EA ID（または UID）を入力して取得すると、自動で不変の UID を保存します。以後 Steam 名や EA 名を変えても自動追従します。
            </div>
            {(cfg.apex.playerUid || (apexStats as { playerUid?: string } | null)?.playerUid) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 8, background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)', fontSize: 11, color: '#6ee7b7' }}>
                <span style={{ fontFamily: 'var(--font-mono)' }}>
                  UID 連携済み: {cfg.apex.playerUid || (apexStats as { playerUid?: string } | null)?.playerUid}（名前変更しても自動追従）
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 22, padding: '0 8px', fontSize: 10 }}
                  onClick={async () => {
                    const next = { ...cfg, apex: { ...cfg.apex, playerUid: '' } };
                    setCfg(next);
                    await saveConfig(next, true);
                  }}
                >
                  解除
                </button>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 8 }}>
              <input
                className="text-input"
                style={{ height: 34, fontSize: 12.5 }}
                placeholder="EA アカウント名 または 数字 UID（URL 貼付も可）"
                value={cfg.apex.playerName}
                onChange={(e) => {
                  const raw = e.target.value;
                  const urlMatch = raw.match(/apexlegendsstatus\.com\/profile\/uid\/(?:PC|PS4|X1|SWITCH)\/(\d{5,24})/i);
                  const cleaned = urlMatch ? urlMatch[1] : raw;
                  setCfg({ ...cfg, apex: { ...cfg.apex, playerName: cleaned, playerUid: '' } });
                }}
              />
              <select className="text-input" style={{ height: 34, fontSize: 12 }} value={cfg.apex.platform} onChange={(e) => setCfg({ ...cfg, apex: { ...cfg.apex, platform: e.target.value } })}>
                <option value="PC">PC</option>
                <option value="PS4">PS</option>
                <option value="X1">Xbox</option>
              </select>
            </div>
            <details style={{ padding: '7px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#93c5fd' }}>UID の確認方法（Steam で名前が変わる人向け・30秒）</summary>
              <ol style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
                <li>
                  <a href="https://apexlegendsstatus.com/" target="_blank" rel="noreferrer" style={{ color: '#60a5fa', textDecoration: 'underline' }}>
                    apexlegendsstatus.com
                  </a>{' '}
                  を開き、右上の検索欄から自分の名前（現在の Steam 名または EA ID）でプロフィールを検索します。
                </li>
                <li>
                  プロフィールが開いたら、ブラウザ上部の <strong>アドレスバー（URL）</strong> を確認します。
                  <div style={{ marginTop: 3, padding: '3px 7px', borderRadius: 6, background: 'var(--bg-card-inner)', fontFamily: 'var(--font-mono)', fontSize: 10.5, color: '#cbd5e1', wordBreak: 'break-all' }}>
                    https://apexlegendsstatus.com/profile/uid/PC/<strong style={{ color: '#6ee7b7' }}>100xxxxxxxxxx</strong>
                  </div>
                </li>
                <li>
                  末尾の <strong>数字（UID）</strong>（または URL をそのまま丸ごと）を上の入力欄に貼り付けて <strong>「マップ &amp; 戦績を更新」</strong> を押せば完了！
                </li>
                <li>一度登録すれば不変の UID で照会されるため、今後 Steam 名や EA ID を変更しても自動で追従します。</li>
              </ol>
            </details>
            <details style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--text-muted)' }}>上級者向け: 独自の API キーを使う（任意）</summary>
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  <a href="https://portal.apexlegendsapi.com/" target="_blank" rel="noreferrer" style={{ color: '#60a5fa', textDecoration: 'underline' }}>Apex Legends Status API Portal</a> で無料取得したキーを入力すると直接通信します。
                </div>
                <input className="text-input" type="password" style={{ height: 32, fontSize: 12 }} placeholder="Apex Legends Status API Key（任意）" value={cfg.apex.apiKey} onChange={(e) => setCfg({ ...cfg, apex: { ...cfg.apex, apiKey: e.target.value } })} />
              </div>
            </details>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1, height: 34, fontSize: 12 }}
                onClick={async () => {
                  await saveConfig(cfg, true);
                  const [mr, sr] = await Promise.all([fetch('/api/gamehub/apex/map'), fetch('/api/gamehub/apex/stats')]);
                  setApexMap(await mr.json());
                  setApexStats(await sr.json());
                }}
              >
                <RefreshCw size={13} /> マップ &amp; 戦績を更新
              </button>
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', textAlign: 'right' }}>
              Data provided by <a href="https://apexlegendsstatus.com/" target="_blank" rel="noreferrer" style={{ color: '#93c5fd', textDecoration: 'underline' }}>apexlegendsstatus.com</a>
            </div>

            {apexMap && (
              apexMap.ok ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {(['battleRoyale', 'ranked', 'ltm'] as const).map((k) => {
                    const m = apexMap[k] as { current: string; next: string; remaining: string };
                    return (
                      <div key={k} style={{ padding: 9, borderRadius: 10, background: 'var(--bg-card-inner)' }}>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{k === 'battleRoyale' ? 'カジュアル' : k === 'ranked' ? 'ランク' : 'LTM'}</div>
                        <strong style={{ fontSize: 12.5, display: 'block', marginTop: 2 }}>{m?.current}</strong>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#60a5fa' }}>残 {m?.remaining}</div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>次: {m?.next}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#f87171' }}>{String(apexMap.message)}</div>
              )
            )}
          </section>

          {/* Next Rank Progress (X-3) + Session RP Chart (A-A) */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Activity size={15} color="#3b82f6" /><span>現在ランク・次ランク昇格ゲージ &amp; 今日の RP 推移</span></div>
            {(() => {
              const statsObj = apexStats as { ok?: boolean; message?: string; self?: { ok?: boolean; rank?: string; rankImg?: string; rp?: number }; cached?: boolean } | null;
              const selfObj = statsObj?.self;
              const hasRank = Boolean(selfObj?.ok) || currentApexRp > 0;
              if (!hasRank) {
                return (
                  <div style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg-card-inner)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-muted)' }}>ランク未取得</div>
                    <div style={{ fontSize: 11.5, color: statsObj?.ok === false && statsObj?.message ? '#fca5a5' : 'var(--text-secondary)', lineHeight: 1.55 }}>
                      {statsObj?.ok === false && statsObj?.message
                        ? statsObj.message
                        : '左の欄に EA アカウント名または数字 UID を入力して「マップ & 戦績を更新」を押すと、現在ランク・アイコン・RP バーが表示されます。'}
                    </div>
                  </div>
                );
              }
              const liveRp = selfObj?.ok && typeof selfObj.rp === 'number' ? selfObj.rp : currentApexRp;
              const div = computeApexDivisionProgress(liveRp, selfObj?.ok ? selfObj.rank : undefined);
              const iconUrl = (selfObj?.ok && selfObj.rankImg) ? selfObj.rankImg : div.fallbackIconUrl;
              return (
                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-card-inner)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <img
                      src={iconUrl}
                      alt=""
                      width={44}
                      height={44}
                      style={{ width: 44, height: 44, objectFit: 'contain', flexShrink: 0 }}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>現在ランク</span>
                        {Boolean(statsObj?.cached) && (
                          <span style={{ fontSize: 9.5, padding: '0 5px', borderRadius: 4, background: 'rgba(148,163,184,0.18)', color: 'var(--text-secondary)' }}>前回取得</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                        <strong style={{ fontSize: 17, color: '#60a5fa' }}>{div.tierLabel}</strong>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 800, color: '#fbbf24' }}>{liveRp.toLocaleString()} RP</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{ height: 8, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div style={{ width: `${div.pct}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #3b82f6, #60a5fa, #fbbf24)', transition: 'width 0.35s ease' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                      <span>ディビジョン内 {div.inDivRp.toLocaleString()} / {div.divSpan.toLocaleString()} RP ({div.pct}%)</span>
                      <span>{div.remainingToNext > 0 ? `次ディビジョンまであと ${div.remainingToNext.toLocaleString()} RP` : '最高ティア到達'}</span>
                    </div>
                  </div>
                </div>
              );
            })()}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12 }}>目標 <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>{cfg.apex.targetRankRp.toLocaleString()} RP</strong></span>
              <span style={{ fontSize: 12, color: currentApexRp > 0 ? '#60a5fa' : 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                {currentApexRp > 0 ? `目標まであと ${apexRemainingRp.toLocaleString()} RP` : 'ランク取得後に算出'}
              </span>
            </div>
            <div style={{ height: 8, borderRadius: 999, background: 'var(--bg-surface-2)', overflow: 'hidden' }}>
              <div style={{ width: `${apexProgressPct}%`, height: '100%', background: 'linear-gradient(90deg, #3b82f6, #60a5fa)' }} />
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input className="text-input" type="number" style={{ width: 110, height: 32, fontSize: 12 }} placeholder="目標RP" value={cfg.apex.targetRankRp} onChange={(e) => setCfg({ ...cfg, apex: { ...cfg.apex, targetRankRp: Number(e.target.value) || 16000 } })} />
              <input className="text-input" type="number" style={{ flex: 1, height: 32, fontSize: 12 }} placeholder="現在RPを記録 (例: 12450)" value={apexRpInput} onChange={(e) => setApexRpInput(e.target.value)} />
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 32, fontSize: 11.5 }}
                onClick={() => {
                  const rp = Number(apexRpInput);
                  if (!rp) return;
                  const prevRp = cfg.apex.sessionPoints[cfg.apex.sessionPoints.length - 1]?.rp ?? rp;
                  const now = new Date();
                  const pt: ApexSessionPoint = {
                    timeLabel: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
                    rp,
                    delta: rp - prevRp
                  };
                  setApexRpInput('');
                  void saveConfig({ ...cfg, apex: { ...cfg.apex, sessionPoints: [...cfg.apex.sessionPoints.slice(-14), pt] } });
                }}
              >
                記録
              </button>
            </div>
            {cfg.apex.sessionPoints.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {cfg.apex.sessionPoints.slice(-6).map((pt, idx) => (
                  <span key={idx} style={{ fontSize: 11, fontFamily: 'var(--font-mono)', padding: '3px 8px', borderRadius: 8, background: 'var(--bg-card-inner)', color: pt.delta >= 0 ? '#6ee7b7' : '#fca5a5' }}>
                    {pt.timeLabel} {pt.rp} ({pt.delta >= 0 ? `+${pt.delta}` : pt.delta})
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* RP Calculator + Squad Friends (A-B) */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Gamepad2 size={15} color="#10b981" /><span>ランク RP 計算機</span></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              <div className="field-group">
                <label className="field-label">順位</label>
                <input className="text-input" type="number" min={1} max={20} style={{ height: 34 }} value={apexCalc.placement} onChange={(e) => setApexCalc({ ...apexCalc, placement: Number(e.target.value) || 1 })} />
              </div>
              <div className="field-group">
                <label className="field-label">キル/アシスト</label>
                <input className="text-input" type="number" min={0} max={30} style={{ height: 34 }} value={apexCalc.kills} onChange={(e) => setApexCalc({ ...apexCalc, kills: Number(e.target.value) || 0 })} />
              </div>
              <div className="field-group">
                <label className="field-label">参加費</label>
                <input className="text-input" type="number" min={0} max={100} style={{ height: 34 }} value={apexCalc.entryCost} onChange={(e) => setApexCalc({ ...apexCalc, entryCost: Number(e.target.value) || 0 })} />
              </div>
            </div>
            <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-card-inner)', textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 800, color: apexEstimatedRp >= 0 ? '#10b981' : '#ef4444' }}>
              推定収支: {apexEstimatedRp >= 0 ? `+${apexEstimatedRp}` : apexEstimatedRp} RP
            </div>
          </section>

          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Users size={15} color="#a855f7" /><span>フレンド（分隊メンバー）ランク一覧</span></div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="text-input" style={{ flex: 1, height: 32, fontSize: 12 }} placeholder="フレンドの EA ID" value={apexFriendDraft.playerName} onChange={(e) => setApexFriendDraft({ ...apexFriendDraft, playerName: e.target.value })} />
              <select className="text-input" style={{ width: 76, height: 32, fontSize: 12 }} value={apexFriendDraft.platform} onChange={(e) => setApexFriendDraft({ ...apexFriendDraft, platform: e.target.value })}>
                <option value="PC">PC</option>
                <option value="PS4">PS</option>
                <option value="X1">Xbox</option>
              </select>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 32 }}
                onClick={() => {
                  if (!apexFriendDraft.playerName.trim()) return;
                  const next = { ...cfg, apex: { ...cfg.apex, friends: [...cfg.apex.friends, { id: `af-${Date.now()}`, ...apexFriendDraft }] } };
                  setApexFriendDraft({ playerName: '', platform: 'PC' });
                  void saveConfig(next);
                }}
              >
                <Plus size={13} />
              </button>
            </div>
            {cfg.apex.friends.map((f) => {
              const live = Array.isArray(apexStats?.friends)
                ? (apexStats.friends as Array<{ ok: boolean; name: string; rank?: string; rp?: number }>).find((x) => x.name === f.playerName)
                : undefined;
              return (
                <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 12 }}>
                  <span><strong>{f.playerName}</strong> ({f.platform})</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', color: '#93c5fd' }}>
                      {live?.ok ? `${live.rank} · ${live.rp} RP` : '未取得'}
                    </span>
                    <button type="button" className="btn btn-secondary" style={{ height: 24, width: 24, padding: 0 }} onClick={() => void saveConfig({ ...cfg, apex: { ...cfg.apex, friends: cfg.apex.friends.filter((x) => x.id !== f.id) } })}>
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      {/* ==================== MINECRAFT TAB ==================== */}
      {tab === 'minecraft' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
          {/* Server Monitor + RCON */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Server size={15} color="#10b981" /><span>マルチサーバー監視 &amp; RCON 管理</span></div>
            <details style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-surface-2)', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#93c5fd' }}>セットアップ手順（サーバー監視 / RCON）</summary>
              <ol style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.65 }}>
                <li><strong>サーバー監視（設定不要）</strong>: ホスト名（例: <code>127.0.0.1</code> や <code>mc.hypixel.net</code>）とポート <code>25565</code> を入れて追加 →「Ping」を押すだけ！</li>
                <li><strong>RCON 管理（自分のサーバー向け）</strong>: サーバーの <code>server.properties</code> で <code>enable-rcon=true</code>、<code>rcon.port=25575</code>、<code>rcon.password=好きな文字</code> を設定して再起動すると、ここから朝・晴れ・コマンド実行ができます。</li>
              </ol>
            </details>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <input className="text-input" style={{ height: 32, fontSize: 12 }} placeholder="サーバー名" value={mcServerDraft.name} onChange={(e) => setMcServerDraft({ ...mcServerDraft, name: e.target.value })} />
              <input className="text-input" style={{ height: 32, fontSize: 12 }} placeholder="ホスト / IP" value={mcServerDraft.host} onChange={(e) => setMcServerDraft({ ...mcServerDraft, host: e.target.value })} />
              <input className="text-input" type="number" style={{ height: 32, fontSize: 12 }} placeholder="Port (25565)" value={mcServerDraft.port} onChange={(e) => setMcServerDraft({ ...mcServerDraft, port: Number(e.target.value) || 25565 })} />
              <input className="text-input" type="password" style={{ height: 32, fontSize: 12 }} placeholder="RCON パスワード (任意)" value={mcServerDraft.rconPassword} onChange={(e) => setMcServerDraft({ ...mcServerDraft, rconPassword: e.target.value })} />
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 32, fontSize: 12 }}
              onClick={() => {
                if (!mcServerDraft.host.trim()) return;
                const item: MinecraftServerConfig = { ...mcServerDraft, id: `mc-${Date.now()}`, name: mcServerDraft.name.trim() || mcServerDraft.host.trim() };
                setMcServerDraft({ name: '', host: '127.0.0.1', port: 25565, rconPort: 25575, rconPassword: '' });
                void saveConfig({ ...cfg, minecraft: { ...cfg.minecraft, servers: [...cfg.minecraft.servers, item] } });
              }}
            >
              <Plus size={13} /> サーバーを追加
            </button>

            {cfg.minecraft.servers.map((sv) => {
              const st = mcStatuses[sv.id];
              return (
                <div key={sv.id} style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13 }}>{sv.name} <small style={{ color: 'var(--text-muted)' }}>{sv.host}:{sv.port}</small></strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 26, fontSize: 11, padding: '0 8px' }}
                        onClick={async () => {
                          const r = await fetch('/api/gamehub/minecraft/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: sv.host, port: sv.port }) });
                          const d = await r.json();
                          setMcStatuses((prev) => ({ ...prev, [sv.id]: d }));
                        }}
                      >
                        Ping
                      </button>
                      <button type="button" className="btn btn-secondary" style={{ height: 26, width: 26, padding: 0 }} onClick={() => void saveConfig({ ...cfg, minecraft: { ...cfg.minecraft, servers: cfg.minecraft.servers.filter((x) => x.id !== sv.id) } })}>
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                  {st && (
                    <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: st.online ? '#6ee7b7' : '#f87171' }}>
                      {st.online
                        ? `ONLINE · ${st.players}/${st.maxPlayers}人 · ${st.pingMs}ms ${Array.isArray(st.samplePlayers) && st.samplePlayers.length > 0 ? `[${(st.samplePlayers as string[]).join(', ')}]` : ''}`
                        : `OFFLINE (${String(st.message || '接続不可')})`}
                    </div>
                  )}
                </div>
              );
            })}

            {/* RCON Console */}
            {cfg.minecraft.servers.length > 0 && (
              <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><Terminal size={13} /> RCON 管理コンソール</div>
                <select className="text-input" style={{ height: 30, fontSize: 12 }} value={mcRconServerId || cfg.minecraft.servers[0]?.id} onChange={(e) => setMcRconServerId(e.target.value)}>
                  {cfg.minecraft.servers.map((sv) => <option key={sv.id} value={sv.id}>{sv.name} (RCON :{sv.rconPort})</option>)}
                </select>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[
                    ['朝にする', 'time set day'],
                    ['晴れにする', 'weather clear'],
                    ['セーブ', 'save-all']
                  ].map(([lbl, cmd]) => (
                    <button
                      key={cmd}
                      type="button"
                      className="btn btn-secondary"
                      style={{ height: 28, fontSize: 11, padding: '0 8px' }}
                      onClick={async () => {
                        const sv = cfg.minecraft.servers.find((x) => x.id === (mcRconServerId || cfg.minecraft.servers[0]?.id));
                        if (!sv) return;
                        const r = await fetch('/api/gamehub/minecraft/rcon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: sv.host, rconPort: sv.rconPort, password: sv.rconPassword, command: cmd }) });
                        const d = await r.json();
                        setMcRconLog(d.output || '');
                        onToast(d.ok ? 'success' : 'error', d.output);
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="text-input" style={{ flex: 1, height: 30, fontSize: 12, fontFamily: 'var(--font-mono)' }} placeholder="任意コマンド (例: say Hello)" value={mcRconCmd} onChange={(e) => setMcRconCmd(e.target.value)} />
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 30, fontSize: 11.5 }}
                    onClick={async () => {
                      const sv = cfg.minecraft.servers.find((x) => x.id === (mcRconServerId || cfg.minecraft.servers[0]?.id));
                      if (!sv || !mcRconCmd.trim()) return;
                      const r = await fetch('/api/gamehub/minecraft/rcon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: sv.host, rconPort: sv.rconPort, password: sv.rconPassword, command: mcRconCmd }) });
                      const d = await r.json();
                      setMcRconLog(d.output || '');
                      setMcRconCmd('');
                    }}
                  >
                    実行
                  </button>
                </div>
                {mcRconLog && <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: '#93c5fd' }}>{mcRconLog}</div>}
              </div>
            )}
          </section>

          {/* Coordinate Converter & Bookmarks */}
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="section-title"><Compass size={15} color="#f59e0b" /><span>ネザー ⇄ オーバーワールド座標変換 &amp; ブックマーク</span></div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={`btn ${mcCoord.mode === 'ow2nether' ? 'btn-primary' : 'btn-secondary'}`} style={{ flex: 1, height: 30, fontSize: 11.5 }} onClick={() => setMcCoord({ ...mcCoord, mode: 'ow2nether' })}>地上 → ネザー (÷8)</button>
              <button type="button" className={`btn ${mcCoord.mode === 'nether2ow' ? 'btn-primary' : 'btn-secondary'}`} style={{ flex: 1, height: 30, fontSize: 11.5 }} onClick={() => setMcCoord({ ...mcCoord, mode: 'nether2ow' })}>ネザー → 地上 (×8)</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>X 座標</span>
                <input id="mc-coord-x" name="mc-coord-x" className="text-input" type="number" style={{ height: 34, width: '100%', minWidth: 0 }} placeholder="X" value={mcCoord.x} onChange={(e) => setMcCoord({ ...mcCoord, x: Number(e.target.value) || 0 })} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>Y 座標</span>
                <input id="mc-coord-y" name="mc-coord-y" className="text-input" type="number" style={{ height: 34, width: '100%', minWidth: 0 }} placeholder="Y" value={mcCoord.y} onChange={(e) => setMcCoord({ ...mcCoord, y: Number(e.target.value) || 0 })} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>Z 座標</span>
                <input id="mc-coord-z" name="mc-coord-z" className="text-input" type="number" style={{ height: 34, width: '100%', minWidth: 0 }} placeholder="Z" value={mcCoord.z} onChange={(e) => setMcCoord({ ...mcCoord, z: Number(e.target.value) || 0 })} />
              </label>
            </div>
            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card-inner)', textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 800, color: '#fbbf24' }}>
              {convertedCoord.target}: X {convertedCoord.x} / Y {convertedCoord.y} / Z {convertedCoord.z}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="text-input" style={{ flex: 1, height: 32, fontSize: 12 }} placeholder="場所名 (例: 本拠点・エンド要塞)" value={mcBmDraft.name} onChange={(e) => setMcBmDraft({ ...mcBmDraft, name: e.target.value })} />
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 32, fontSize: 12 }}
                onClick={() => {
                  if (!mcBmDraft.name.trim()) return;
                  const bm: MinecraftCoordBookmark = {
                    id: `bm-${Date.now()}`,
                    name: mcBmDraft.name.trim(),
                    worldName: mcBmDraft.worldName,
                    dimension: mcCoord.mode === 'ow2nether' ? 'overworld' : 'nether',
                    x: mcCoord.x,
                    y: mcCoord.y,
                    z: mcCoord.z,
                    note: mcBmDraft.note
                  };
                  setMcBmDraft({ ...mcBmDraft, name: '', note: '' });
                  void saveConfig({ ...cfg, minecraft: { ...cfg.minecraft, bookmarks: [bm, ...cfg.minecraft.bookmarks] } });
                }}
              >
                保存
              </button>
            </div>
            {cfg.minecraft.bookmarks.map((bm) => (
              <div key={bm.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 12 }}>
                <div>
                  <strong>{bm.name}</strong> <span style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>({bm.dimension})</span>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#93c5fd' }}>X:{bm.x} Y:{bm.y} Z:{bm.z}</div>
                </div>
                <button type="button" className="btn btn-secondary" style={{ height: 26, width: 26, padding: 0 }} onClick={() => void saveConfig({ ...cfg, minecraft: { ...cfg.minecraft, bookmarks: cfg.minecraft.bookmarks.filter((x) => x.id !== bm.id) } })}>
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </section>

          {/* Potion & Enchant Cheat Sheet (Full Width) */}
          <section className="card" style={{ gridColumn: '1 / -1', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div className="section-title"><Compass size={15} color="#a855f7" /><span>ポーション醸造 &amp; エンチャント上限 早見表</span></div>
              <input className="text-input" style={{ width: 220, height: 32, fontSize: 12 }} placeholder="検索 (例: 耐火 / 修繕 / 幸運)" value={mcRefSearch} onChange={(e) => setMcRefSearch(e.target.value)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>ポーションレシピ</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {MC_POTIONS.filter((p) => !mcRefSearch || (p.name + p.item + p.effect).includes(mcRefSearch)).map((p) => (
                    <div key={p.name} style={{ padding: '6px 9px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 11.5 }}>
                      <strong>{p.name}</strong>：{p.base} + <span style={{ color: '#93c5fd' }}>{p.item}</span>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{p.effect}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>主要エンチャント最大レベル</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {MC_ENCHANTS.filter((e) => !mcRefSearch || (e.name + e.target).toLowerCase().includes(mcRefSearch.toLowerCase())).map((e) => (
                    <div key={e.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 9px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 11.5 }}>
                      <span><strong>{e.name}</strong> <small style={{ color: 'var(--text-muted)' }}>({e.target})</small></span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, color: '#fbbf24' }}>Lv {e.max}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ==================== PLAYTIME TAB (X-5) ==================== */}
      {tab === 'playtime' && (
        <section className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="section-title"><Clock size={16} color="#60a5fa" /><span>ゲームプレイ時間トラッカー（自動記録）</span></div>
            <button type="button" className="btn btn-secondary" style={{ height: 32, fontSize: 12 }} onClick={() => void loadPlaytime()}>
              <RefreshCw size={13} /> 更新
            </button>
          </div>
          {!playtime ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>読み込み中...</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-card-inner)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>今日の合計プレイ時間</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 24, fontWeight: 800, color: '#60a5fa' }}>
                    {fmtPlaytimeDuration(Number(playtime.todayTotalSeconds || 0))}
                  </div>
                </div>
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-card-inner)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>過去 7 日間の合計</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 24, fontWeight: 800, color: '#10b981' }}>
                    {fmtPlaytimeDuration(Number(playtime.weekTotalSeconds || 0))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 8, height: 130, alignItems: 'end', padding: '12px 8px 4px', borderRadius: 12, background: 'var(--bg-card-inner)' }}>
                {((playtime.daily as Array<{ date: string; label: string; totalSeconds: number }>) ?? []).map((d) => {
                  const maxSec = Math.max(1800, ...((playtime.daily as Array<{ totalSeconds: number }>) ?? []).map((x) => x.totalSeconds));
                  const pct = Math.max(4, Math.round((d.totalSeconds / maxSec) * 100));
                  return (
                    <div key={d.date} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}>
                      <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>{Math.round(d.totalSeconds / 60)}m</span>
                      <div style={{ width: '100%', maxWidth: 36, height: `${pct}%`, borderRadius: 6, background: 'linear-gradient(180deg, #60a5fa, #2563eb)' }} />
                      <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>{d.label}</span>
                    </div>
                  );
                })}
              </div>

              {Array.isArray(playtime.weekByGame) && (playtime.weekByGame as Array<{ game: string; seconds: number }>).length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>過去 7 日間のゲーム別内訳</div>
                  {(playtime.weekByGame as Array<{ game: string; seconds: number }>).map((g) => (
                    <div key={g.game} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', borderRadius: 8, background: 'var(--bg-card-inner)', fontSize: 12.5 }}>
                      <strong>{g.game}</strong>
                      <span style={{ fontFamily: 'var(--font-mono)', color: '#93c5fd' }}>{fmtPlaytimeDuration(g.seconds)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
};
