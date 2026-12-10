# SideCockpit ダウンロードサイト（GitHub Pages / Vercel 両対応）

GitHub リポジトリさえあれば **Vercel などの外部サービスを使わず、GitHub Pages だけで完全無料・商用制限なし** に公開できます。  
さらに `ユーザー名.github.io/リポジトリ名/` で開かれた場合は、**同じリポジトリの GitHub Releases を自動検出** するため `config.js` の編集すら不要です。

---

## 方法 1：GitHub Pages だけで公開する（一番簡単・完全無料）

### 1. GitHub リポジトリへ Push
このプロジェクトを GitHub に作成・push します（`dist/` は `.gitignore` で除外されているため軽量です）。

### 2. GitHub Pages を有効化（自動デプロイ設定済み）
[`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) を同梱済みです。
1. GitHub リポジトリの **Settings → Pages** を開く。
2. **Build and deployment → Source** を **「GitHub Actions」** に変更する。
3. **Actions** タブで「Deploy SideCockpit Site to GitHub Pages」を実行する（以降は `website/` 更新のたびに自動公開されます）。
   - 公開 URL 例：`https://ユーザー名.github.io/リポジトリ名/`

### 3. `.exe` インストーラーを Releases にアップロード
1. リポジトリの **Releases → Create a new release**（タグ例 `v1.0.0`）を開く。
2. `dist/` に生成された以下のファイルをドラッグ＆ドロップで添付して **Publish release**：
   - `SideCockpit-Setup-v1.0.0-win-x64.exe`
   - `SideCockpit-Setup-v1.0.0-win-x64.exe.sha256.txt`
   - `SideCockpit-v1.0.0-win-x64.zip`
   - `SideCockpit-v1.0.0-win-x64.zip.sha256.txt`
3. 公開 URL にアクセスすると、自動で最新リリースの `.exe` / `.zip` ダウンロード・SHA-256・リリースノートが表示されます！

> ※ **個人設定でも同じリポジトリ名を入れておくと便利**: アプリ側「設定 → 情報・システム → 自動アップデート」に `ユーザー名/リポジトリ名` を入れておけば、ユーザーはアプリ内 1 クリック更新も可能になります。

---

## 方法 2：Vercel（無料 Hobby プラン）で公開する場合（任意）

[`website/config.js`](./config.js) の `githubRepo` に `"ユーザー名/リポジトリ名"` を記入して push し、Vercel の新規プロジェクト作成時に **Root Directory** を `website` に設定して Deploy してください。
