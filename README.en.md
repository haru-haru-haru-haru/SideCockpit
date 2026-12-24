<div align="center">
  <img src="./client/public/icons/icon.svg" alt="SideCockpit" width="84" height="84" />
  <h1>SideCockpit</h1>
  <p>
    <strong>No more <code>Alt+Tab</code> in fullscreen games. Turn the iPad or spare monitor on your desk into the ultimate gaming cockpit HUD.</strong>
  </p>
  <p>
    <a href="https://haru-haru-haru-haru.github.io/SideCockpit/"><strong>🌐 Official site & download page</strong></a>
    &nbsp;•&nbsp;
    <a href="https://github.com/haru-haru-haru-haru/SideCockpit/releases/latest"><strong>📦 Latest release (.exe / .zip)</strong></a>
    &nbsp;•&nbsp;
    <a href="./docs/PRIVACY_POLICY.md"><strong>🔒 Privacy policy</strong></a>
    &nbsp;•&nbsp;
    <a href="./README.md"><strong>🇯🇵 日本語</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/github/v/release/haru-haru-haru-haru/SideCockpit?label=Latest%20Release&color=38bdf8&style=flat-square" alt="Latest Release" />
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-2563eb?style=flat-square" alt="Platform Windows" />
    <img src="https://img.shields.io/badge/Client-iPadOS%20Safari%20%2F%20Browser-10b981?style=flat-square" alt="Client iPad Safari" />
    <img src="https://img.shields.io/badge/License-MIT-64748b?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## What is SideCockpit?

**SideCockpit** — "Side" (beside you, at hand, your wingman) + "Cockpit" (the pilot's seat and instrument panel) — is an external control dashboard for Windows PC gamers.

Just like an in-game HUD shows your health and ammo, SideCockpit lets you control **Discord, audio balance, PC load, OBS, windows, and timers** with a single tap from an **iPad (touch)** or a **spare PC monitor (mouse)** sitting next to your desk — without ever interrupting your game.

- **Low-latency, real-time**: local WebSocket communication reflects every tap on your PC instantly.
- **Free & 100% local**: no account, no external servers. All settings live on your own PC (in `data/`).
- **.NET runtime bundled**: installs on Windows 10 / 11 (x64) with no extra runtime required.

---

## Screenshots

| Home (Audio / Discord & PTB / OBS / PC status) | Rust page (Rust+ live map / enemy player notes / timers) |
| --- | --- |
| ![Home screen](./docs/screenshots/home.png) | ![Rust page](./docs/screenshots/rust.png) |

| Game hub (VALORANT stats / Apex map & promotion) |
| --- |
| ![Game hub](./docs/screenshots/games.png) |

---

## Download & easy setup (3 steps)

1. Download and run **`SideCockpit-Setup-v1.0.0-win-x64.exe`** from the **[download page](https://haru-haru-haru-haru.github.io/SideCockpit/)** or **[Releases](https://github.com/haru-haru-haru-haru/SideCockpit/releases/latest)**.
   > **If SmartScreen warns you**: this is an indie release without code signing, so a blue confirmation screen may appear the first time. Click **"More info" → "Run anyway"**. You can also verify the build with the SHA-256 on the download page.
2. After installation, your browser opens automatically with a **5-step setup wizard**:
   - **① iPad QR connection & network permission** → **② OBS Studio** → **③ Discord (standard only / PTB dual selection & RPC auth)** → **④ Windows auto-start & calendar** → **⑤ Done**
3. Scan the QR code with your iPad camera, then tap **Share (□↑) → "Add to Home Screen"** in Safari. You now have a fullscreen landscape HUD with no address bar.

<details>
<summary>Portable ZIP, running as administrator (CPU temperature), and manual installation</summary>

- **Portable ZIP (`SideCockpit-v1.0.0-win-x64.zip`)**, after extracting:
  - Install to PC: `install-sidecockpit.bat`
  - Run as administrator from the extracted folder (recommended — CPU temperature & automatic network permission): `start-sidecockpit-admin.bat`
  - Run with normal privileges: `start-sidecockpit.bat` or `SideCockpit.exe`
- **Auto-start without UAC prompts**: right-click the tray icon → "Auto-start with Windows (admin, no UAC, recommended)", or register it with one click in Settings.
- **In-app auto-update**: check for new GitHub Releases versions and update with one click from "Settings → Info & System" (settings are preserved, app restarts automatically).

</details>

---

## Core features

### 1. Audio control & presets
- One-tap output device switching (headset ↔ speakers), mic gain, and a giant mute pad.
- **Per-app volume mixer & output routing** (game audio to the headset, browser to the speakers, etc.).
- **One-tap presets** that save and restore your entire volume balance for gaming, voice chat, work, and more.

### 2. Discord / Discord PTB integration
- Switch between **"standard only"** and **"standard + Discord PTB dual"** in Settings.
- See your current voice channel, members, and call ping; adjust per-user volume and local mute; join/leave/pin voice channels with one tap.
- Screen-share (Go Live) priority list with drag-and-drop ordering, join/leave alerts, and an **AFK mode** that mutes your mic and Discord together.

### 3. Custom widget home screen (12×6 grid)
- Freely place and resize clock, volume, Discord, OBS, PC status, network, monitors, calendar, timers, and launchers from a gallery with live previews.

### 4. PC status, network & physical monitor management
- Real-time CPU / GPU usage and temperature, memory, and storage monitoring, plus viewing and killing top resource-hungry processes.
- Download/upload speed graphs, peaks, ping, and link speed; turn individual physical monitors (by model) on/off and switch the main display.

### 5. Windows, app launching & OBS Studio
- Bring windows to front, move them between monitors, snap left/right, maximize, and close.
- One-tap **launcher** for your favorite games and tools, automatic detection of the game you're playing, and **OBS WebSocket** control (replay buffer, clip saving, recording).

### 6. Gaming utilities & Wake-on-LAN
- Drum-dial **timer / Pomodoro / alarm / stopwatch** operated by mouse wheel or touch, with optional media stop, mute, lock, or sleep when time is up.
- **Google Calendar integration** (one-click OAuth login / iCal / GAS) with event reminders.
- **Wake-on-LAN** (power on your PC from your iPad) and LAN security (optional PIN protection, QR auto-auth).

---

## Development: building from source

### Requirements
- Windows 10 / 11 (x64)
- Node.js + pnpm
- .NET 10 SDK

```powershell
# 1. Frontend production build (outputs to server/wwwroot)
pnpm --dir client build

# 2. Backend build & unit tests (29 tests)
dotnet build server/IpadPcServer.csproj -c Release
dotnet test server.Tests/IpadPcServer.Tests.csproj -c Release

# 3. Generate GUI installer (.exe) & portable ZIP
.\scripts\build-release.ps1 -Version "1.0.0"
```

---

## License & privacy

- **Privacy policy**: [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md)
- **License**: [LICENSE](LICENSE) (MIT License)
- **Third-party notices**: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
