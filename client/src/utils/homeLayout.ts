import type { HomeBoardPage, WidgetPlacement, WidgetType } from '../types/protocol';

export const GRID_COLS = 12;
export const GRID_ROWS = 6;

export interface WidgetCatalogMeta {
  type: WidgetType;
  title: string;
  description: string;
  defaultW: number;
  defaultH: number;
  minW: number;
  minH: number;
}

export const WIDGET_CATALOG: WidgetCatalogMeta[] = [
  {
    type: 'audio',
    title: 'オーディオパネル',
    description: '高さ2は横スライダー・高さ3〜は縦フェーダー＋レベルメーターに自動調整',
    defaultW: 4,
    defaultH: 6,
    minW: 2,
    minH: 2
  },
  {
    type: 'clock',
    title: '時計',
    description: '大きな現在時刻と日付を表示',
    defaultW: 2,
    defaultH: 2,
    minW: 2,
    minH: 1
  },
  {
    type: 'pc-status',
    title: 'PCの状態',
    description: 'リング / バー / 数値パネル / グラフの4レイアウトから選択可能',
    defaultW: 3,
    defaultH: 2,
    minW: 2,
    minH: 1
  },
  {
    type: 'net',
    title: '通信モニタ（ネット）',
    description: '上下双方向スコープ波形、Peak・Ping・回線リンクを1画面で監視',
    defaultW: 5,
    defaultH: 3,
    minW: 3,
    minH: 1
  },
  {
    type: 'monitors',
    title: 'ディスプレイ制御',
    description: '視覚モニター配列マップ、個別電源キー、ワンタップメイン切替',
    defaultW: 4,
    defaultH: 3,
    minW: 3,
    minH: 1
  },
  {
    type: 'media',
    title: 'メディア操作',
    description: 'Spotify / Chrome 等の曲表示と再生・スキップ（高さ1〜対応）',
    defaultW: 3,
    defaultH: 2,
    minW: 2,
    minH: 1
  },
  {
    type: 'launcher',
    title: 'アプリ起動',
    description: 'ゲーム・アプリ・URLランチャー（高さに応じ1行/2行/大判に自動調整）',
    defaultW: 8,
    defaultH: 2,
    minW: 3,
    minH: 1
  },
  {
    type: 'discord',
    title: 'Discord & PTB',
    description: '通常版とPTBの参加中VC・個別音量・画面共有（高さ1〜対応）',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 1
  },
  {
    type: 'obs',
    title: 'OBS コントロール',
    description: 'リプレイON/OFF・クリップ保存・録画（サイズに応じ自動レイアウト）',
    defaultW: 4,
    defaultH: 2,
    minW: 2,
    minH: 1
  },
  {
    type: 'windows-quick',
    title: 'ウィンドウ切替',
    description: '開いているアプリの前面表示・モニター移動（高さ1〜・1〜3列自動調整）',
    defaultW: 6,
    defaultH: 4,
    minW: 3,
    minH: 1
  },
  {
    type: 'calendar',
    title: 'Google カレンダー',
    description: 'リスト / 月間 / 月＋予定 / 次の予定の4レイアウト（サイズに応じて自動調整）',
    defaultW: 4,
    defaultH: 3,
    minW: 2,
    minH: 1
  },
  {
    type: 'timer',
    title: 'タイマー',
    description: 'デジタル計器＆進行ゲージ付きスタジオタイマー（1m/3m/5m即開始＋増減・詳細ダイヤル）',
    defaultW: 4,
    defaultH: 3,
    minW: 2,
    minH: 1
  },
  {
    type: 'rust-map',
    title: 'Rust+ ライブ戦術マップ',
    description: 'ズーム・移動対応の実マップ＋地名・ヘリ・CH47・ベンダー・クレート・残骸・味方位置をリアルタイム表示',
    defaultW: 5,
    defaultH: 4,
    minW: 3,
    minH: 3
  },
  {
    type: 'rust-events',
    title: 'Rust イベント・位置速報',
    description: 'パトロールヘリ・CH47・トラベルベンダー・カーゴ・ロックドクレート・残骸・ミリタリーの現在グリッド(G3等)を一覧表示',
    defaultW: 4,
    defaultH: 3,
    minW: 3,
    minH: 2
  },
  {
    type: 'rust-enemies',
    title: 'Rust 敵プレイヤーメモ',
    description: 'ユーザー名・拠点グリッド・脅威度・パーティー色分けで敵勢力を手元管理',
    defaultW: 5,
    defaultH: 3,
    minW: 3,
    minH: 2
  },
  {
    type: 'rust-timers',
    title: 'Rust タイマー & 昼夜',
    description: 'ハッククレート(15m)・オイルリグ・カーゴシップ＋昼夜サイクルゲージ',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 2
  },
  {
    type: 'rust-plus',
    title: 'Rust+ & サーバー監視',
    description: 'BattleMetrics 人数・キュー監視＆Rust+ スマートスイッチ ON/OFF',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 2
  },
  {
    type: 'valorant-stats',
    title: 'VALORANT ランク & 戦績',
    description: '現在ランク・RR・今日の勝敗＆RR増減サマリー＋クラッチ音量',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 2
  },
  {
    type: 'apex-hub',
    title: 'Apex マップ & 昇格ゲージ',
    description: 'ライブマップローテーション・次ランク残りRPゲージ・クリップ保存',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 2
  },
  {
    type: 'minecraft-hub',
    title: 'Minecraft サーバー & 座標',
    description: 'マルチサーバー稼働監視・ネザー⇄地上座標・ブックマーク',
    defaultW: 4,
    defaultH: 2,
    minW: 3,
    minH: 2
  },
  {
    type: 'playtime',
    title: 'ゲームプレイ時間',
    description: '今日・過去7日間のゲーム別プレイ時間を自動集計して表示',
    defaultW: 4,
    defaultH: 2,
    minW: 2,
    minH: 1
  },
  {
    type: 'custom',
    title: 'オリジナル拡張ウィジェット',
    description: 'ブロック合成（外部API・コマンド実行・数値・スライダー・ボタン）または HTML/CSS/JS + SDK で自由に作成',
    defaultW: 4,
    defaultH: 3,
    minW: 2,
    minH: 1
  }
];

export function getWidgetMeta(type: WidgetType): WidgetCatalogMeta {
  return WIDGET_CATALOG.find((m) => m.type === type) ?? WIDGET_CATALOG[0];
}

export function createDefaultHomePages(): HomeBoardPage[] {
  return [
    {
      id: 'page-main',
      name: 'メイン',
      widgets: [
        { id: 'w-audio', type: 'audio', x: 0, y: 0, w: 4, h: 6 },
        { id: 'w-clock', type: 'clock', x: 4, y: 0, w: 2, h: 2 },
        { id: 'w-pc', type: 'pc-status', x: 6, y: 0, w: 3, h: 2 },
        { id: 'w-media', type: 'media', x: 9, y: 0, w: 3, h: 2 },
        { id: 'w-launcher', type: 'launcher', x: 4, y: 2, w: 8, h: 2 },
        { id: 'w-discord', type: 'discord', x: 4, y: 4, w: 8, h: 2 }
      ]
    }
  ];
}

export function clampPlacement(item: WidgetPlacement): WidgetPlacement {
  const meta = getWidgetMeta(item.type);
  const w = Math.max(meta.minW, Math.min(GRID_COLS, Math.round(item.w)));
  const h = Math.max(meta.minH, Math.min(GRID_ROWS, Math.round(item.h)));
  const x = Math.max(0, Math.min(GRID_COLS - w, Math.round(item.x)));
  const y = Math.max(0, Math.min(GRID_ROWS - h, Math.round(item.y)));
  return { ...item, x, y, w, h };
}

export function rectsOverlap(a: WidgetPlacement, b: WidgetPlacement): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function hasOverlap(widgets: WidgetPlacement[], candidate: WidgetPlacement, ignoreId?: string): boolean {
  return widgets.some((w) => w.id !== ignoreId && rectsOverlap(w, candidate));
}

export function findFreeSpot(
  widgets: WidgetPlacement[],
  type: WidgetType,
  preferredW?: number,
  preferredH?: number
): { x: number; y: number; w: number; h: number } | null {
  const meta = getWidgetMeta(type);
  const sizes: Array<[number, number]> = [
    [preferredW ?? meta.defaultW, preferredH ?? meta.defaultH],
    [meta.minW, meta.minH]
  ];

  for (const [w, h] of sizes) {
    for (let y = 0; y <= GRID_ROWS - h; y++) {
      for (let x = 0; x <= GRID_COLS - w; x++) {
        const probe: WidgetPlacement = { id: '__probe__', type, x, y, w, h };
        if (!hasOverlap(widgets, probe)) {
          return { x, y, w, h };
        }
      }
    }
  }
  return null;
}
