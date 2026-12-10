window.PCDECK_SITE_CONFIG = {
  // ★ GitHub Releases 公開後に "ユーザー名/リポジトリ名" を設定してください（例: "yourname/pc-deck"）
  // 設定すると自動で最新リリースの .exe / .zip / SHA-256 / リリースノートを取得します
  githubRepo: "haru-haru-haru-haru/SideCockpit",

  // 任意の直リンクを使う場合（R2 / S3 / Google Drive 等）。通常は空欄のままで OK
  directInstallerUrl: "",
  directZipUrl: "",

  // GitHub API 未取得時の既定表示（build-release.ps1 出力値）
  fallbackVersion: "1.0.0",
  installerFileName: "SideCockpit-Setup-v1.0.0-win-x64.exe",
  installerSizeLabel: "84.0 MB",
  installerSha256: "959724E779B756311126F78663291DAE6DBDE9E403B8BAC0CBD929E1FE8A8383",
  portableZipFileName: "SideCockpit-v1.0.0-win-x64.zip",
  portableSizeLabel: "83.9 MB"
};
