# PC Deck 公開配布用：全ユーザー向け 1クリック Google カレンダー連携ガイド

PC Deck を一般公開・配布する際、**利用する一般ユーザーには API キーやスクリプト設定を一切させず、「Google アカウントでログイン」ボタン 1 つだけで全カレンダー（メイン＋サブ＋共有＋祝日）を自動同期できる** 仕組み（OAuth 2.0 + PKCE `S256`）を内蔵しています。

---

## ユーザー側の体験（公開版）

`server/oauth-app.json` を同梱してビルドした配布版では、設定画面の Google カレンダー欄に開発者向け入力欄が **一切表示されません**。

1. ユーザーが **「Google アカウントでログイン」** ボタンを 1 回クリック
2. ブラウザで Google アカウントを選んで「許可」
3. メイン・サブ・共有カレンダーすべてが色・名前つきで自動同期（個別 ON/OFF 可）

---

## 公開者（開発者）が 1 回だけ行う準備

### 1. Google Cloud で「デスクトップ アプリ」OAuth クライアントを 1 つ作成
1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作成し、**Google Calendar API** を有効化
2. **「認証情報」→「+ 認証情報を作成」→「OAuth クライアント ID」**
3. アプリケーションの種類で **「デスクトップ アプリ」** を選択して作成
   - ※「デスクトップ アプリ」は Google 側で `http://localhost:<任意ポート>/api/calendar/oauth/callback` が自動許可されるため、ユーザーがポート番号を変更しても自動で動作します（PKCE `S256` 自動付与）。
4. 作成後に **「JSON をダウンロード」** をクリック

### 2. ビルド時に同梱する
ダウンロードした JSON ファイルをそのまま **`server/oauth-app.json`** にリネームして配置します（`server/oauth-app.example.json` のフラット形式でも可）。

> [!IMPORTANT]
> `server/oauth-app.json` はソースコードの公開リポジトリ（GitHub 等）にはコミットせず、リリースビルド時のみ配置してください。

`dotnet build -c Release server/IpadPcServer.csproj` を実行すると、`oauth-app.json` が自動的に出力フォルダへコピーされます。

### 3. 一般公開時の Google OAuth 同意画面の公開（本番化）
- **テストモードのまま**: 最大 100 名（テストユーザーに登録した Gmail）まで即座に利用可能
- **不特定多数の一般ユーザーへ公開する場合**:
  1. 「OAuth 同意画面」→「対象（Audience）」から **「アプリを公開」** をクリック
  2. スコープ `https://www.googleapis.com/auth/calendar.readonly` は機密スコープ（Sensitive Scope）のため、Google による無料のアプリ審査（プライバシーポリシー URL・利用手順デモ動画の提出）を通過すると、警告画面なしで何万人でも 1 クリックログイン可能になります

---

## 備考（`oauth-app.json` 未同梱時）
`oauth-app.json` がない開発ビルドでも、ユーザーは **Google カレンダーの iCal URL を貼り付けるだけ**（複数一括・カレンダー名＆色の自動取得対応）で API 設定なしに利用できます。
