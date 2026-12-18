export interface RustMonument {
  name: string;
  x: number;
  y: number;
}

export type RustErrorKind = 'unpaired' | 'auth' | 'server_unreachable';

export interface RustMapData {
  ok: boolean;
  width?: number;
  height?: number;
  oceanMargin?: number;
  imageDataUrl?: string | null;
  monuments?: RustMonument[];
  message?: string;
  errorKind?: RustErrorKind;
}

export interface RustMarker {
  id: number;
  type: number;
  kind: 'player' | 'explosion' | 'vending' | 'ch47' | 'cargo' | 'crate' | 'heli' | 'vendor' | 'other';
  x: number;
  y: number;
  rotation: number;
  name: string;
}

export interface RustTeamMember {
  steamId: string;
  name: string;
  x: number;
  y: number;
  isOnline: boolean;
  isAlive: boolean;
}

export interface RustMapNote {
  type: number; // 0 = death, 1 = pin
  x: number;
  y: number;
  icon: number;
  colourIndex: number;
  label: string;
  isLeader: boolean;
}

export interface RustLiveData {
  ok: boolean;
  message?: string;
  errorKind?: RustErrorKind;
  info?: {
    serverName: string;
    mapName: string;
    mapSize: number;
    players: number;
    maxPlayers: number;
    queued: number;
  };
  time?: {
    sunrise: number;
    sunset: number;
    time: number;
  } | null;
  teamMembers?: RustTeamMember[];
  mapNotes?: RustMapNote[];
  markers?: RustMarker[];
}

export interface FormattedMonument {
  label: string;
  shortLabel: string;
  isMajor: boolean;
  isMilitary: boolean;
  x: number;
  y: number;
}

// Official Rust map grid cell size in meters (1024 / 7)
const RUST_GRID_CELL_SIZE = 146.28571428571428;

function colIndexToLetters(col: number): string {
  const c = Math.max(0, col);
  if (c < 26) return String.fromCharCode(65 + c);
  const first = Math.floor(c / 26) - 1;
  const second = c % 26;
  return String.fromCharCode(65 + first) + String.fromCharCode(65 + second);
}

/**
 * Converts Rust world coordinates (x, y) to official map grid square (e.g. "G3", "AA14").
 */
export function worldToRustGrid(x: number, y: number, mapSize = 4000): string {
  const size = mapSize > 0 ? mapSize : 4000;
  const maxCol = Math.max(0, Math.floor(size / RUST_GRID_CELL_SIZE));
  const rawCol = Math.floor(x / RUST_GRID_CELL_SIZE);
  const rawRow = Math.floor((size - y) / RUST_GRID_CELL_SIZE);
  const clampedCol = Math.max(0, Math.min(maxCol, rawCol));
  const clampedRow = Math.max(0, Math.min(maxCol, rawRow));
  const grid = `${colIndexToLetters(clampedCol)}${clampedRow}`;
  const isOcean = rawCol < 0 || rawCol > maxCol || rawRow < 0 || rawRow > maxCol;
  return isOcean ? `海域 ${grid}` : grid;
}

export function formatRustHour(h?: number): string {
  if (typeof h !== 'number' || Number.isNaN(h)) return '--:--';
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const MONUMENT_DICTIONARY: Array<{
  match: RegExp;
  label: string;
  shortLabel: string;
  isMajor: boolean;
  isMilitary?: boolean;
}> = [
  { match: /military.*tunnel/i, label: 'ミリタリートンネル', shortLabel: 'ミリタリートンネル', isMajor: true },
  { match: /abandoned.*military|desert.*military/i, label: 'ミリタリーベース', shortLabel: 'ミリタリーベース', isMajor: true },
  { match: /large.*oil.*rig|oil.*rig.*large/i, label: 'ラージオイルリグ', shortLabel: 'ラージオイルリグ', isMajor: true },
  { match: /small.*oil.*rig|oil.*rig.*small|^oil rig$/i, label: 'オイルリグ', shortLabel: 'オイルリグ', isMajor: true },
  { match: /launch.*site/i, label: 'ロケット発射場', shortLabel: 'ロケット発射場', isMajor: true },
  { match: /missile.*silo/i, label: 'ミサイルサイロ', shortLabel: 'ミサイルサイロ', isMajor: true },
  { match: /arctic.*research|arctic.*base/i, label: '北極研究基地', shortLabel: '北極研究基地', isMajor: true },
  { match: /excavator/i, label: 'ジャイアントショベルピット', shortLabel: 'ジャイアントショベルピット', isMajor: true },
  { match: /airfield/i, label: '飛行場', shortLabel: '飛行場', isMajor: true },
  { match: /train.*yard/i, label: '操車場', shortLabel: '操車場', isMajor: true },
  { match: /water.*treatment/i, label: '浄水場', shortLabel: '浄水場', isMajor: true },
  { match: /power.*plant/i, label: 'パワープラント', shortLabel: 'パワープラント', isMajor: true },
  { match: /dome/i, label: 'ドーム', shortLabel: 'ドーム', isMajor: true },
  { match: /outpost/i, label: 'アウトポスト', shortLabel: 'アウトポスト', isMajor: true },
  { match: /bandit/i, label: 'バンディットキャンプ', shortLabel: 'バンディットキャンプ', isMajor: true },
  { match: /satellite/i, label: 'サテライトディッシュ', shortLabel: 'サテライトディッシュ', isMajor: true },
  { match: /sewer/i, label: '下水道', shortLabel: '下水道', isMajor: true },
  { match: /junkyard/i, label: 'ジャンクヤード', shortLabel: 'ジャンクヤード', isMajor: true },
  { match: /harbor|harbour/i, label: '港', shortLabel: '港', isMajor: true },
  { match: /ferry.*terminal/i, label: 'フェリーターミナル', shortLabel: 'フェリーターミナル', isMajor: true },
  { match: /radtown/i, label: 'ラッドタウン', shortLabel: 'ラッドタウン', isMajor: true },
  { match: /jungle.*ziggurat/i, label: 'ジャングルジグラット', shortLabel: 'ジャングルジグラット', isMajor: true },
  { match: /underwater.*lab/i, label: '水中ラボ', shortLabel: '水中ラボ', isMajor: true },
  { match: /lighthouse/i, label: '灯台', shortLabel: '灯台', isMajor: false },
  { match: /supermarket/i, label: '廃れたスーパーマーケット', shortLabel: '廃れたスーパーマーケット', isMajor: false },
  { match: /gas.*station/i, label: 'ガソリンスタンド', shortLabel: 'ガソリンスタンド', isMajor: false },
  { match: /mining.*outpost|warehouse/i, label: '鉱業所', shortLabel: '鉱業所', isMajor: false },
  { match: /large.*fishing.*village/i, label: '大きな漁村', shortLabel: '大きな漁村', isMajor: false },
  { match: /fishing.*village/i, label: '漁村', shortLabel: '漁村', isMajor: false },
  { match: /ranch/i, label: '牧場', shortLabel: '牧場', isMajor: false },
  { match: /barn/i, label: '大きな牧場', shortLabel: '大きな牧場', isMajor: false },
  { match: /hqm.*quarry|quarry.*hqm/i, label: 'HQM採掘場', shortLabel: 'HQM採掘場', isMajor: false },
  { match: /sulfur.*quarry|quarry.*sulfur/i, label: '硫黄採掘場', shortLabel: '硫黄採掘場', isMajor: false },
  { match: /stone.*quarry|quarry.*stone/i, label: '石材採掘場', shortLabel: '石材採掘場', isMajor: false },
  { match: /stables/i, label: '大きな牧場', shortLabel: '大きな牧場', isMajor: false },
  { match: /apartment.*complex/i, label: '集合住宅', shortLabel: '集合住宅', isMajor: false }
];

export function formatMonument(m: RustMonument): FormattedMonument | null {
  const raw = (m.name || '').trim();
  if (!raw) return null;
  // Filter noisy subway/tunnel/generic markers that clutter the map
  if (/train.*tunnel|subway|dungeon|entrance|swamp|ice.*lake|oasis|^monument$/i.test(raw)) {
    return null;
  }
  for (const entry of MONUMENT_DICTIONARY) {
    if (entry.match.test(raw)) {
      return {
        label: entry.label,
        shortLabel: entry.shortLabel,
        isMajor: entry.isMajor,
        isMilitary: Boolean(entry.isMilitary),
        x: m.x,
        y: m.y
      };
    }
  }
  const cleaned = raw
    .replace(/monument/gi, '')
    .replace(/display/gi, '')
    .replace(/name/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return {
    label: cleaned,
    shortLabel: cleaned.length > 14 ? cleaned.slice(0, 14) : cleaned,
    isMajor: false,
    isMilitary: false,
    x: m.x,
    y: m.y
  };
}

export function findNearestMonument(
  x: number,
  y: number,
  monuments: FormattedMonument[],
  maxDist = 450
): FormattedMonument | null {
  let best: FormattedMonument | null = null;
  let bestDist = maxDist;
  for (const m of monuments) {
    const d = Math.hypot(m.x - x, m.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}
