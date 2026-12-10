# プライバシーポリシー / Privacy Policy — PC Deck

最終更新日 / Last Updated: 2026-12-07

PC Deck（以下「本アプリ」）は、ユーザーの Windows PC 上でローカル動作する iPad 連携コントローラーです。本ポリシーでは、本アプリが Google カレンダー連携機能等で取り扱うデータの内容と保護方針を説明します。

---

## 1. 取得する情報と利用目的

本アプリの Google カレンダー連携機能を有効にした場合、Google OAuth 2.0（PKCE）を通じて以下の最小限の読み取り専用スコープのみを要求します。

- `https://www.googleapis.com/auth/calendar.readonly`（カレンダー一覧および予定の読み取り専用）

取得したカレンダー名・予定タイトル・開始／終了時刻・終日フラグ等の情報は、**ユーザーの PC 上で稼働する PC Deck ダッシュボードおよび同一ローカルネットワーク内の iPad 画面上に予定を表示・リマインドする目的のみ**に使用されます。予定の作成・変更・削除は行いません。

## 2. データの保存場所と外部送信

- **100% ローカル処理**: 本アプリは外部の中継サーバー・クラウドデータベース・解析サーバーを一切使用しません。
- **保存場所**: OAuth アクセストークン／リフレッシュトークンおよび予定キャッシュは、ユーザーの Windows PC の実行フォルダ内 `data/` ディレクトリにのみ保存されます。
- **第三者提供・広告利用の禁止**: 取得した Google ユーザーデータを第三者へ共有・販売・譲渡したり、広告配信や AI/ML モデルの学習に利用したりすることは一切ありません。

## 3. Google API Services User Data Policy への準拠

PC Deck's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/workspace/terms/api-services-user-data-policy), including the **Limited Use** requirements.

## 4. データの削除および連携の解除方法

ユーザーはいつでも以下の方法で連携を解除し、ローカルに保存されたすべての認証情報とキャッシュを削除できます。

1. PC Deck の「設定」→「Google カレンダー」セクションで **「ログアウト」** をクリックします（PC 内の `data/google-calendar-token.json` および `data/calendar-cache.json` が即座に削除されます）。
2. あわせて、[Google アカウントのアクセス管理ページ](https://myaccount.google.com/permissions) から本アプリのアクセス権を取り消すことができます。

## 5. ローカル機能のデータ

オーディオ音量設定、ウィジェット配置、ランチャー登録、OBS WebSocket 接続情報、タイマー設定などのアプリ設定は、すべてユーザーの PC 内 `data/config.json` にローカル保存され、外部へ送信されません。

---

## English Summary

**PC Deck** is a local-first Windows companion application controlled from an iPad over the user's own local network.

- **Scope Requested**: `https://www.googleapis.com/auth/calendar.readonly` (read-only access to calendar list and events) solely to display upcoming schedules and local reminders on the user's dashboard.
- **Local-Only Storage**: OAuth tokens and cached events are stored exclusively on the user's local Windows PC under the application's `data/` folder. PC Deck operates no developer-hosted backend servers and transmits no user data to third parties.
- **Limited Use Compliance**: PC Deck's use of information received from Google APIs strictly adheres to the Google API Services User Data Policy, including the Limited Use requirements. Data is never used for advertising, sold to third parties, or used to train generalized AI/ML models.
- **Revocation & Deletion**: Users can disconnect at any time from **Settings → Google Calendar → Log Out (ログアウト)**, which deletes all local tokens and cached calendar data immediately, and may also revoke access at https://myaccount.google.com/permissions.
