(function () {
  /* =========================================================
     1. GitHub Releases API & Existing Download / Copy Logic
     ========================================================= */
  function detectRepoFromGitHubPages() {
    var host = (window.location.hostname || "").toLowerCase();
    var m = host.match(/^([a-z0-9-]+)\.github\.io$/i);
    if (!m) return "";
    var owner = m[1];
    var segments = (window.location.pathname || "/").split("/").filter(Boolean);
    var repoName = segments.length > 0 ? segments[0] : host;
    return owner + "/" + repoName;
  }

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

  function copyTextWithFeedback(text, buttonEl) {
    if (!text || !buttonEl) return;
    var labelEl = buttonEl.querySelector(".copy-label");
    var origText = labelEl ? labelEl.textContent : buttonEl.textContent;

    function markCopied() {
      buttonEl.classList.add("is-copied");
      if (labelEl) labelEl.textContent = "コピー済み";
      clearTimeout(buttonEl._copyTimer);
      buttonEl._copyTimer = setTimeout(function () {
        buttonEl.classList.remove("is-copied");
        if (labelEl) labelEl.textContent = origText;
      }, 1800);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(function () {
        fallbackCopy(text, markCopied);
      });
    } else {
      fallbackCopy(text, markCopied);
    }
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      done();
    } catch (_) {}
    document.body.removeChild(ta);
  }

  /* Safe Markdown -> DOM renderer for GitHub Release Notes */
  function appendInlineMarkdown(parent, text) {
    // Tokenize: **bold**, `code`, [label](https://...), or raw https://... URLs
    var pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+)/g;
    var lastIndex = 0;
    var match;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      var token = match[0];

      if (token.indexOf("**") === 0 && token.lastIndexOf("**") === token.length - 2) {
        var strong = document.createElement("strong");
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.charAt(0) === "`" && token.charAt(token.length - 1) === "`") {
        var code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (token.charAt(0) === "[") {
        var linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
        if (linkMatch) {
          var a = document.createElement("a");
          a.href = linkMatch[2];
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.className = "release-inline-link";
          a.textContent = linkMatch[1];
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      } else if (/^https?:\/\//i.test(token)) {
        // Trim trailing punctuation if any
        var cleanUrl = token.replace(/[.,;:!?]+$/, "");
        var trailing = token.slice(cleanUrl.length);
        var urlLink = document.createElement("a");
        urlLink.href = cleanUrl;
        urlLink.target = "_blank";
        urlLink.rel = "noopener noreferrer";

        // Format GitHub compare / release links cleanly
        var compareMatch = cleanUrl.match(/github\.com\/[^/]+\/[^/]+\/compare\/([^/?#]+)/i);
        var commitsMatch = cleanUrl.match(/github\.com\/[^/]+\/[^/]+\/commits\/([^/?#]+)/i);
        if (compareMatch) {
          urlLink.className = "release-link-btn mono";
          urlLink.textContent = "差分を見る (" + compareMatch[1] + ") ↗";
        } else if (commitsMatch) {
          urlLink.className = "release-link-btn mono";
          urlLink.textContent = "コミット履歴を見る (" + commitsMatch[1] + ") ↗";
        } else {
          urlLink.className = "release-inline-link";
          urlLink.textContent = cleanUrl.replace(/^https?:\/\//i, "");
        }
        parent.appendChild(urlLink);
        if (trailing) parent.appendChild(document.createTextNode(trailing));
      }

      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function renderReleaseNotes(container, markdown) {
    if (!container || !markdown) return;
    container.innerHTML = "";
    var lines = String(markdown).replace(/\r\n/g, "\n").split("\n");
    var currentList = null;

    lines.forEach(function (rawLine) {
      var line = rawLine.trim();
      if (!line) {
        currentList = null;
        return;
      }

      // Headings (## or ###)
      var headingMatch = line.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        currentList = null;
        var h = document.createElement("h4");
        appendInlineMarkdown(h, headingMatch[1]);
        container.appendChild(h);
        return;
      }

      // Full Changelog line special formatting (check before listMatch)
      var changelogMatch = line.match(/^\*{0,2}Full Changelog\*{0,2}\s*:\s*(https?:\/\/\S+)$/i);
      if (changelogMatch) {
        currentList = null;
        var wrap = document.createElement("p");
        var label = document.createElement("strong");
        label.textContent = "Full Changelog: ";
        wrap.appendChild(label);
        wrap.appendChild(document.createElement("br"));
        appendInlineMarkdown(wrap, changelogMatch[1]);
        container.appendChild(wrap);
        return;
      }

      // List items (- , * , ・) — require whitespace after ASCII -/* so **bold** is never misparsed
      var listMatch = line.match(/^(?:[-*]\s+|[•・]\s*)(.+)$/);
      if (listMatch) {
        if (!currentList) {
          currentList = document.createElement("ul");
          container.appendChild(currentList);
        }
        var li = document.createElement("li");
        appendInlineMarkdown(li, listMatch[1]);
        currentList.appendChild(li);
        return;
      }

      currentList = null;
      var p = document.createElement("p");
      appendInlineMarkdown(p, line);
      container.appendChild(p);
    });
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
  var copyShaBtn = document.getElementById("btn-copy-sha");
  var copyCmdBtn = document.getElementById("btn-copy-cmd");
  var verifyCmdEl = document.getElementById("verify-cmd-text");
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

  function wireDownloadLinks() {
    if (state.exeUrl) {
      if (btnExe) btnExe.href = state.exeUrl;
      if (btnHeader) btnHeader.href = state.exeUrl;
    }
    if (state.zipUrl && btnZip) {
      btnZip.href = state.zipUrl;
    }
    if (btnRelease) {
      if (state.releaseUrl) {
        btnRelease.href = state.releaseUrl;
      } else {
        btnRelease.style.display = "none";
      }
    }
  }

  function handleUnconfiguredClick(ev, url) {
    if (!url && modalEl) {
      ev.preventDefault();
      modalEl.hidden = false;
    }
  }

  if (btnExe) btnExe.addEventListener("click", function (ev) { handleUnconfiguredClick(ev, state.exeUrl); });
  if (btnHeader) btnHeader.addEventListener("click", function (ev) { handleUnconfiguredClick(ev, state.exeUrl); });
  if (btnZip) btnZip.addEventListener("click", function (ev) { handleUnconfiguredClick(ev, state.zipUrl); });

  if (closeModalBtn && modalEl) {
    closeModalBtn.addEventListener("click", function () { modalEl.hidden = true; });
  }
  if (modalEl) {
    modalEl.addEventListener("click", function (ev) {
      if (ev.target === modalEl) modalEl.hidden = true;
    });
  }

  if (copyShaBtn && shaEl) {
    copyShaBtn.addEventListener("click", function () {
      copyTextWithFeedback(shaEl.textContent.trim(), copyShaBtn);
    });
  }

  if (copyCmdBtn && verifyCmdEl) {
    copyCmdBtn.addEventListener("click", function () {
      var cmd = verifyCmdEl.textContent.replace(/^\s*\$\s*/, "").trim();
      copyTextWithFeedback(cmd, copyCmdBtn);
    });
  }

  if (!repo && !state.exeUrl) {
    if (noticeEl) noticeEl.hidden = false;
    wireDownloadLinks();
  } else {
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
          if (rel.html_url && btnRelease) {
            state.releaseUrl = rel.html_url;
            btnRelease.style.display = "inline-flex";
          }
          document.querySelectorAll(".ver-inline").forEach(function (el) {
            el.textContent = ver;
          });

          var assets = Array.isArray(rel.assets) ? rel.assets : [];
          var exeAsset = assets.find(function (a) { return /\.exe$/i.test(a.name || ""); }) || null;
          var zipAsset = assets.find(function (a) { return /\.zip$/i.test(a.name || ""); }) || null;
          var exeShaAsset = assets.find(function (a) { return /\.exe\.sha256(\.txt)?$/i.test(a.name || ""); }) || null;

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
                .then(function (sr) { return sr.ok ? sr.text() : ""; })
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
            renderReleaseNotes(releaseNotesEl, rel.body.trim());
          }

          wireDownloadLinks();
        })
        .catch(function () {
          // Keep clean fallback links/text on network/rate-limit error
        });
    }
  }

  /* =========================================================
     2. Floating Header Scroll State
     ========================================================= */
  var headerEl = document.getElementById("site-header");
  if (headerEl) {
    var onScroll = function () {
      headerEl.classList.toggle("is-scrolled", window.scrollY > 18);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* =========================================================
     3. Interactive iPad Pro Mockup
     ========================================================= */
  // 3-1. Subtle 3D Tilt on desktop pointer
  var stageEl = document.getElementById("ipad-stage");
  var chassisEl = document.getElementById("ipad-chassis");
  var isDesktopPointer = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (stageEl && chassisEl && isDesktopPointer && !reduceMotion) {
    stageEl.addEventListener("mousemove", function (ev) {
      var rect = stageEl.getBoundingClientRect();
      var nx = (ev.clientX - rect.left) / rect.width - 0.5;
      var ny = (ev.clientY - rect.top) / rect.height - 0.5;
      var rotY = (nx * 7).toFixed(2);
      var rotX = (-ny * 6).toFixed(2);
      chassisEl.style.transform = "rotateX(" + rotX + "deg) rotateY(" + rotY + "deg)";
    });
    stageEl.addEventListener("mouseleave", function () {
      chassisEl.style.transform = "rotateX(0deg) rotateY(0deg)";
    });
  }

  // 3-2. HUD Clock
  var hudClockNow = document.getElementById("hud-clock-now");
  function updateHudClock() {
    if (!hudClockNow) return;
    var now = new Date();
    var hh = String(now.getHours()).padStart(2, "0");
    var mm = String(now.getMinutes()).padStart(2, "0");
    hudClockNow.textContent = hh + ":" + mm;
  }
  updateHudClock();
  setInterval(updateHudClock, 15000);

  // 3-3. Interactive Audio Mixer Faders (click + pointer drag + keyboard)
  var faderCols = document.querySelectorAll(".hud-fader-col");
  faderCols.forEach(function (col) {
    var track = col.querySelector(".hud-fader-track");
    var fill = col.querySelector(".hud-fader-fill");
    var valEl = col.querySelector(".hud-fader-val");
    if (!track || !fill || !valEl) return;

    function setLevel(pct) {
      var clamped = Math.max(0, Math.min(100, Math.round(pct)));
      col.dataset.level = String(clamped);
      if (clamped > 0) col.dataset.prev = String(clamped);
      col.classList.toggle("is-muted", clamped === 0);
      fill.style.height = clamped + "%";
      valEl.textContent = clamped + "%";
      track.setAttribute("aria-valuenow", String(clamped));
    }

    function updateFromClientY(clientY) {
      var rect = track.getBoundingClientRect();
      var ratio = 1 - (clientY - rect.top) / rect.height;
      setLevel(ratio * 100);
    }

    var dragging = false;
    track.addEventListener("pointerdown", function (ev) {
      dragging = true;
      if (track.setPointerCapture) track.setPointerCapture(ev.pointerId);
      updateFromClientY(ev.clientY);
    });
    track.addEventListener("pointermove", function (ev) {
      if (!dragging) return;
      updateFromClientY(ev.clientY);
    });
    track.addEventListener("pointerup", function (ev) {
      dragging = false;
      if (track.releasePointerCapture) {
        try { track.releasePointerCapture(ev.pointerId); } catch (_) {}
      }
    });
    track.addEventListener("pointercancel", function () { dragging = false; });

    track.addEventListener("keydown", function (ev) {
      var cur = Number(col.dataset.level || 0);
      if (ev.key === "ArrowUp") { ev.preventDefault(); setLevel(cur + 5); }
      else if (ev.key === "ArrowDown") { ev.preventDefault(); setLevel(cur - 5); }
      else if (ev.key === "m" || ev.key === "M" || ev.key === " ") {
        ev.preventDefault();
        setLevel(cur === 0 ? Number(col.dataset.prev || 60) : 0);
      }
    });
  });

  // 3-4. Interactive Discord Dual VC & Mic Toggle
  var micBtn = document.getElementById("hud-mic-toggle");
  var micLabel = document.getElementById("hud-mic-label");
  if (micBtn && micLabel) {
    micBtn.addEventListener("click", function () {
      var muted = micBtn.classList.toggle("is-muted");
      micBtn.setAttribute("aria-pressed", String(muted));
      micLabel.textContent = muted ? "MUTED" : "MIC ON";
    });
  }

  var vcRows = document.querySelectorAll(".hud-vc-row");
  vcRows.forEach(function (row) {
    row.addEventListener("click", function () {
      var active = row.classList.toggle("is-active");
      var stateEl = row.querySelector(".vc-state");
      if (stateEl) {
        stateEl.textContent = active ? "通話中" : "参加する";
      }
    });
  });

  // 3-5. Live PC Status & Area Sparkline
  var cpuEl = document.getElementById("live-cpu");
  var cpuTempEl = document.getElementById("live-cpu-temp");
  var gpuEl = document.getElementById("live-gpu");
  var gpuTempEl = document.getElementById("live-gpu-temp");
  var ramEl = document.getElementById("live-ram");
  var sparkLine = document.getElementById("live-spark-line");
  var sparkArea = document.getElementById("live-spark-area");

  if (cpuEl && gpuEl && sparkLine && sparkArea) {
    var samples = [26, 29, 34, 31, 39, 36, 42, 38, 44, 40, 37, 41];
    var cpuVal = 24;
    var gpuVal = 38;
    var ramVal = 14.2;

    function drawSparkline() {
      var w = 220;
      var h = 52;
      var step = w / (samples.length - 1);
      var pts = samples.map(function (v, idx) {
        var x = (idx * step).toFixed(1);
        var y = (h - 6 - (v / 100) * (h - 12)).toFixed(1);
        return [x, y];
      });

      var lineD = "M " + pts[0][0] + " " + pts[0][1];
      for (var i = 1; i < pts.length; i++) {
        var prev = pts[i - 1];
        var curr = pts[i];
        var cx = ((Number(prev[0]) + Number(curr[0])) / 2).toFixed(1);
        lineD += " Q " + prev[0] + " " + prev[1] + ", " + cx + " " + ((Number(prev[1]) + Number(curr[1])) / 2).toFixed(1);
      }
      var last = pts[pts.length - 1];
      lineD += " L " + last[0] + " " + last[1];

      sparkLine.setAttribute("d", lineD);
      sparkArea.setAttribute("d", lineD + " L " + w + " " + h + " L 0 " + h + " Z");
    }

    drawSparkline();

    if (!reduceMotion) {
      setInterval(function () {
        cpuVal = Math.max(14, Math.min(68, cpuVal + Math.round((Math.random() - 0.48) * 6)));
        gpuVal = Math.max(22, Math.min(78, gpuVal + Math.round((Math.random() - 0.48) * 8)));
        ramVal = Math.max(12.8, Math.min(18.6, +(ramVal + (Math.random() - 0.5) * 0.2).toFixed(1)));

        cpuEl.textContent = String(cpuVal);
        if (cpuTempEl) cpuTempEl.textContent = String(46 + Math.round(cpuVal * 0.28));
        gpuEl.textContent = String(gpuVal);
        if (gpuTempEl) gpuTempEl.textContent = String(50 + Math.round(gpuVal * 0.24));
        if (ramEl) ramEl.textContent = ramVal.toFixed(1);

        samples.shift();
        samples.push(Math.round((cpuVal * 0.45) + (gpuVal * 0.55)));
        drawSparkline();
      }, 1300);
    }
  }

  // 3-6. Interactive HUD Timer
  var timerDisplay = document.getElementById("hud-timer-display");
  var timerStatus = document.getElementById("hud-timer-status");
  var timerPlus = document.getElementById("hud-timer-plus");
  var timerToggle = document.getElementById("hud-timer-toggle");
  var timerReset = document.getElementById("hud-timer-reset");

  if (timerDisplay && timerToggle && timerReset && timerPlus) {
    var totalSeconds = 300;
    var running = false;
    var timerInterval = null;

    function renderTimer() {
      var m = Math.floor(totalSeconds / 60);
      var s = totalSeconds % 60;
      timerDisplay.textContent = String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    }

    function stopTimer(statusLabel) {
      running = false;
      clearInterval(timerInterval);
      timerInterval = null;
      timerToggle.textContent = "開始";
      timerToggle.classList.remove("is-running");
      if (timerStatus) timerStatus.textContent = statusLabel || "PAUSED";
    }

    timerToggle.addEventListener("click", function () {
      if (running) {
        stopTimer("PAUSED");
        return;
      }
      if (totalSeconds <= 0) totalSeconds = 300;
      running = true;
      timerToggle.textContent = "停止";
      timerToggle.classList.add("is-running");
      if (timerStatus) timerStatus.textContent = "RUNNING";
      renderTimer();

      timerInterval = setInterval(function () {
        if (totalSeconds > 0) {
          totalSeconds -= 1;
          renderTimer();
        }
        if (totalSeconds <= 0) {
          stopTimer("DONE");
        }
      }, 1000);
    });

    timerPlus.addEventListener("click", function () {
      totalSeconds = Math.min(5999, totalSeconds + 60);
      renderTimer();
    });

    timerReset.addEventListener("click", function () {
      stopTimer("READY");
      totalSeconds = 300;
      renderTimer();
    });

    renderTimer();
  }

  /* =========================================================
     4. Bento & Card Spotlight Hover Effect
     ========================================================= */
  if (isDesktopPointer) {
    document.querySelectorAll(".spotlight-card").forEach(function (card) {
      card.addEventListener("mousemove", function (ev) {
        var rect = card.getBoundingClientRect();
        card.style.setProperty("--mouse-x", (ev.clientX - rect.left) + "px");
        card.style.setProperty("--mouse-y", (ev.clientY - rect.top) + "px");
      });
    });
  }

  /* =========================================================
     5. Smooth FAQ Accordion
     ========================================================= */
  var accItems = document.querySelectorAll(".acc-item");
  accItems.forEach(function (item) {
    var trigger = item.querySelector(".acc-trigger");
    if (!trigger) return;
    trigger.addEventListener("click", function () {
      var isOpen = item.classList.toggle("is-open");
      trigger.setAttribute("aria-expanded", String(isOpen));
    });
  });

  /* =========================================================
     6. Scroll Reveal via IntersectionObserver
     ========================================================= */
  var revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" }
    );
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("is-visible"); });
  }
})();
