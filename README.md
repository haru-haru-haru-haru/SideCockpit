<div align="center">
  <img src="./client/public/icons/icon.svg" alt="SideCockpit" width="84" height="84" />
  <h1>SideCockpit（サイドコックピット）</h1>
  <p>
    <strong>フルスクリーンゲーム中でも <code>Alt+Tab</code> 不要。手元の iPad やサブモニターを、最強のゲーミングコックピット HUD に。</strong>
  </p>
  <p>
    <a href="https://haru-haru-haru-haru.github.io/SideCockpit/"><strong>🌐 公式サイト・ダウンロードページ</strong></a>
    &nbsp;•&nbsp;
    <a href="https://github.com/haru-haru-haru-haru/SideCockpit/releases/latest"><strong>📦 最新リリース (.exe / .zip)</strong></a>
    &nbsp;•&nbsp;
    <a href="./docs/PRIVACY_POLICY.md"><strong>🔒 プライバシーポリシー</strong></a>
    &nbsp;•&nbsp;
    <a href="./README.en.md"><strong>🇬🇧 English</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/github/v/release/haru-haru-haru-haru/SideCockpit?label=Latest%20Release&color=38bdf8&style=flat-square" alt="Latest Release" />
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-2563eb?style=flat-square" alt="Platform Windows" />
    <img src="https://img.shields.io/badge/Client-iPadOS%20Safari%20%2F%20Browser-10b981?style=flat-square" alt="Client iPad Safari" />
    <img src="https://img.shields.io/badge/License-MIT-64748b?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## SideCockpit とは？

**SideCockpit** は、**「Side（横・手元・相棒）」＋「Cockpit（操縦席・計器盤）」** をコンセプトにした Windows PC ゲーマー向けの外部コントロールダッシュボードです。

ゲーム内の HUD が体力や残弾を表示するように、現実のデスクサイドに置いた **iPad（タッチ操作）** または **PC サブモニター（マウス操作）** から、**Discord・音量バランス・PC 負荷・OBS・ウィンドウ操作・タイマー** をゲーム画面を一切邪魔せずにワンタップ制御できます。

- **低遅延リアルタイム反映**: ローカル WebSocket 通信により操作が即座に PC へ反映。
- **完全無料 ＆ 100% ローカル動作**: アカウント登録・外部サーバー送信なし。すべての設定は自分の PC 内（`data/`）だけで完結。
- **.NET ランタイム同梱**: Windows 10 / 11 (x64) に追加ランタイム不要で導入できます。

---

## スクリーンショット

| ホーム画面（オーディオ / Discord & PTB / OBS / PCステータス） | Rustページ（Rust+ ライブマップ / 敵プレイヤーメモ / タイマー） |
| --- | --- |
| ![ホーム画面](./docs/screenshots/home.png) | ![Rustページ](./docs/screenshots/rust.png) |

| ゲームハブ（VALORANT 戦績 / Apex マップ & 昇格） |
| --- |
| ![ゲームハブ](./docs/screenshots/games.png) |

---

## ダウンロード ＆ かんたん導入（3 ステップ）

1. **[配布ページ](https://haru-haru-haru-haru.github.io/SideCockpit/)** または **[Releases](https://github.com/haru-haru-haru-haru/SideCockpit/releases/latest)** から **`SideCockpit-Setup-v1.0.0-win-x64.exe`** をダウンロードして実行します。
   > **SmartScreen 警告が出た場合**: 個人公開ソフト（コード署名なし）のため初回のみ青い確認画面が出ることがあります。**「詳細情報」→「実行」** から起動してください。配布ページの SHA-256 で正規ビルドの検証も可能です。
2. インストール後にブラウザが自動で開き、**5 ステップのセットアップウィザード** が起動します：
   - **① iPad QR 接続・通信許可** → **② OBS Studio** → **③ Discord（通常版のみ / PTB デュアル選択 & RPC 認証）** → **④ Windows 自動起動・カレンダー** → **⑤ 完了**
3. iPad のカメラで QR コードを読み取り、Safari の **共有（□↑）→「ホーム画面に追加」** をタップすれば、アドレスバーなしの横画面フルスクリーン HUD が完成します。

<details>
<summary>ポータブル ZIP 版・管理者権限起動（CPU 温度表示）・手動インストールについて</summary>

- **ポータブル ZIP（`SideCockpit-v1.0.0-win-x64.zip`）** を展開して使う場合：
  - PC へインストール：`install-sidecockpit.bat`
  - 展開フォルダから管理者起動（おすすめ・CPU 温度表示＆通信自動許可）：`start-sidecockpit-admin.bat`
  - 通常権限で起動：`start-sidecockpit.bat` または `SideCockpit.exe`
- **自動起動（UAC 確認なし）**: タスクトレイアイコン右クリック →「Windows 起動時に自動起動（管理者・UACなし・おすすめ）」、または設定画面から 1 クリック登録できます。
- **アプリ内自動アップデート**: 「設定 → 情報・システム」から GitHub Releases の新バージョン確認・1 クリック更新（設定保持のまま自動再起動）に対応しています。

</details>

---

## コア機能

### 1. オーディオコントロール & プリセット
- 出力先デバイス（ヘッドセット ↔ スピーカー）のワンタップ切替、マイクゲイン＆巨大ミュートパッド。
- **アプリ別音量ミキサー ＆ 出力先ルーティング**（ゲーム音だけヘッドセット、ブラウザはスピーカーなど個別振り分け）。
- ゲーム用・通話用・作業用などの音量バランスを丸ごと保存／復元できる **ワンタッププリセット**。

### 2. Discord / Discord PTB 連携
- **「通常版のみ」または「通常版 + Discord PTB デュアル」** を設定から切替可能。
- 参加中 VC 名・メンバー・通話 Ping 表示、参加者ごとの個別音量＆ローカルミュート調整、ワンタップ VC 参加／切断・ピン留め。
- 画面共有（Go Live）優先順位リスト（ドラッグ＆ドロップ並び替え）、入退室アラート、**離席（AFK）モード**（マイク＋Discord 一括ミュート）を搭載。

### 3. カスタムウィジェット・ホーム画面（12×6 グリッド）
- 実動プレビュー付きギャラリーから、時計・音量・Discord・OBS・PC ステータス・ネット・モニター・カレンダー・タイマー・ランチャーを自由に配置・リサイズ可能。

### 4. PC ステータス・ネットワーク・物理モニター管理
- CPU / GPU 使用率＆温度、メモリ、ストレージのリアルタイム監視と、高負荷上位プロセスの確認・終了。
- 下り/上り通信速度グラフ・最大値・Ping・リンク速度表示、接続中物理モニター（型番別）の個別 ON/OFF・メイン画面切替。

### 5. ウィンドウ・アプリ起動・OBS Studio
- 起動中ウィンドウの前面化、モニター間移動、左右スナップ、最大化・閉じる操作。
- よく使うゲームやツールのワンタップ **ランチャー**、プレイ中ゲーム自動検知、**OBS WebSocket**（リプレイバッファ・クリップ保存・録画操作）。

### 6. ゲーミングユーティリティ ＆ Wake-on-LAN
- マウスホイール／タッチ操作のドラムダイヤル式 **タイマー / ポモドーロ / アラーム / ストップウォッチ**（終了時のメディア停止・ミュート・ロック・スリープ連動対応）。
- **Google カレンダー連携**（OAuth ワンクリックログイン / iCal / GAS）と予定リマインダー。
- **Wake-on-LAN**（iPad からの PC リモート起動）＆ LAN セキュリティ（任意 PIN 保護・QR 自動認証）。

---

## 開発・ソースからのビルド

### 必要環境
- Windows 10 / 11 (x64)
- Node.js + pnpm
- .NET 10 SDK

```powershell
# 1. フロントエンド本番ビルド（server/wwwroot へ出力）
pnpm --dir client build

# 2. バックエンドビルド & 単体テスト（29件）
dotnet build server/IpadPcServer.csproj -c Release
dotnet test server.Tests/IpadPcServer.Tests.csproj -c Release

# 3. GUI インストーラー (.exe) & ポータブル ZIP 一括生成
.\scripts\build-release.ps1 -Version "1.0.0"
```

---

## ライセンス・プライバシー

- **プライバシーポリシー**: [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md)
- **ライセンス**: [LICENSE](LICENSE)（MIT License）
- **サードパーティライセンス表記**: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
