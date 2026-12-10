(function () {
  function detectRepoFromGitHubPages() {
    var host = (window.location.hostname || "").toLowerCase();
    var m = host.match(/^([a-z0-9-]+)\.github\.io$/i);
    if (!m) return "";
    var owner = m[1];
    var segments = (window.location.pathname || "/").split("/").filter(Boolean);
    var repoName = segments.length > 0 ? segments[0] : host;
    return owner + "/" + repoName;
  }

  var cfg = window.PCDECK_SITE_CONFIG || {};
  var params = new URLSearchParams(window.location.search);
  var repoOverride = (params.get("repo") || "").trim();
  var repo = normalizeRepo(repoOverride || cfg.githubRepo || detectRepoFromGitHubPages());

  var btnExe = document.getElementById("btn-download-exe");
  var btnZip = document.getElementById("btn-download-zip");
  var btnHeader = document.getElementById("header-dl-btn");
  var btnRelease = document.getElementById("btn-release-page");
  var badgeEl = document.getElementById("version-badge");
  var exeMetaEl = document.getElementById("exe-meta");
  var zipSizeEl = document.getElementById("zip-size");
  var shaEl = document.getElementById("sha256-code");
  var copyBtn = document.getElementById("btn-copy-sha");
  var noticeEl = document.getElementById("repo-notice");
  var releaseMetaEl = document.getElementById("release-meta-line");
  var releaseNotesEl = document.getElementById("release-notes-body");
  var modalEl = document.getElementById("setup-modal");
  var closeModalBtn = document.getElementById("btn-close-modal");

  var state = {
    exeUrl: cfg.directInstallerUrl || "",
    zipUrl: cfg.directZipUrl || "",
    releaseUrl: repo ? "https://github.com/" + repo + "/releases/latest" : ""
  };

  function normalizeRepo(raw) {
    if (!raw) return "";
    var s = String(raw).trim();
    s = s.replace(/^https?:\/\/github\.com\//i, "").replace(/^github\.com\//i, "");
    s = s.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    var parts = s.split("/").filter(Boolean);
    return parts.length >= 2 ? parts[0] + "/" + parts[1] : "";
  }

  function formatMb(bytes) {
    if (!bytes || bytes <= 0) return "";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function wireDownloadLinks() {
    if (state.exeUrl) {
      btnExe.href = state.exeUrl;
      btnHeader.href = state.exeUrl;
    }
    if (state.zipUrl) {
      btnZip.href = state.zipUrl;
    }
    if (state.releaseUrl) {
      btnRelease.href = state.releaseUrl;
    } else {
      btnRelease.style.display = "none";
    }
  }

  function handleUnconfiguredClick(ev, url) {
    if (!url) {
      ev.preventDefault();
      modalEl.hidden = false;
    }
  }

  btnExe.addEventListener("click", function (ev) {
    handleUnconfiguredClick(ev, state.exeUrl);
  });
  btnHeader.addEventListener("click", function (ev) {
    handleUnconfiguredClick(ev, state.exeUrl);
  });
  btnZip.addEventListener("click", function (ev) {
    handleUnconfiguredClick(ev, state.zipUrl);
  });

  if (closeModalBtn) {
    closeModalBtn.addEventListener("click", function () {
      modalEl.hidden = true;
    });
  }
  if (modalEl) {
    modalEl.addEventListener("click", function (ev) {
      if (ev.target === modalEl) modalEl.hidden = true;
    });
  }

  if (copyBtn && shaEl) {
    copyBtn.addEventListener("click", function () {
      var hash = shaEl.textContent.trim();
      if (!hash) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(hash).then(function () {
          copyBtn.textContent = "コピー済み";
          setTimeout(function () {
            copyBtn.textContent = "コピー";
          }, 1800);
        });
      }
    });
  }

  if (!repo && !state.exeUrl) {
    if (noticeEl) noticeEl.hidden = false;
    wireDownloadLinks();
    return;
  }

  wireDownloadLinks();

  if (repo) {
    fetch("https://api.github.com/repos/" + repo + "/releases/latest", {
      headers: { Accept: "application/vnd.github+json" }
    })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (rel) {
        var ver = String(rel.tag_name || cfg.fallbackVersion || "1.0.0").replace(/^v/i, "");
        if (badgeEl) {
          badgeEl.textContent = "v" + ver + " ・ Windows 10 / 11 (x64) 対応";
        }
        if (rel.html_url) {
          state.releaseUrl = rel.html_url;
          btnRelease.style.display = "inline-flex";
        }
        document.querySelectorAll(".ver-inline").forEach(function (el) {
          el.textContent = ver;
        });

        var assets = Array.isArray(rel.assets) ? rel.assets : [];
        var exeAsset =
          assets.find(function (a) {
            return /\.exe$/i.test(a.name || "");
          }) || null;
        var zipAsset =
          assets.find(function (a) {
            return /\.zip$/i.test(a.name || "");
          }) || null;
        var exeShaAsset =
          assets.find(function (a) {
            return /\.exe\.sha256(\.txt)?$/i.test(a.name || "");
          }) || null;

        if (exeAsset) {
          state.exeUrl = exeAsset.browser_download_url;
          if (exeMetaEl) {
            exeMetaEl.textContent =
              exeAsset.name + (exeAsset.size ? " ・ " + formatMb(exeAsset.size) : "");
          }
          if (exeAsset.digest && /^sha256:/i.test(exeAsset.digest) && shaEl) {
            shaEl.textContent = exeAsset.digest.replace(/^sha256:/i, "").toUpperCase();
          } else if (exeShaAsset && shaEl) {
            fetch(exeShaAsset.browser_download_url)
              .then(function (sr) {
                return sr.ok ? sr.text() : "";
              })
              .then(function (txt) {
                var m = txt.match(/\b([0-9a-fA-F]{64})\b/);
                if (m) shaEl.textContent = m[1].toUpperCase();
              })
              .catch(function () {});
          }
        }

        if (zipAsset) {
          state.zipUrl = zipAsset.browser_download_url;
          if (zipSizeEl && zipAsset.size) {
            zipSizeEl.textContent = formatMb(zipAsset.size);
          }
        }

        if (releaseMetaEl) {
          var dateStr = rel.published_at
            ? new Date(rel.published_at).toLocaleDateString("ja-JP")
            : "";
          releaseMetaEl.textContent = "v" + ver + (dateStr ? " ・ 公開日: " + dateStr : "");
        }
        if (releaseNotesEl && rel.body && rel.body.trim()) {
          releaseNotesEl.textContent = rel.body.trim();
        }

        wireDownloadLinks();
      })
      .catch(function () {
        // Keep clean fallback links/text on network/rate-limit error
      });
  }
})();
