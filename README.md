<div align="center">

# Sonora

SoundCloud desktop, Android, and web player with MildWave smart radio, 5-band EQ, 3D stereo, and adaptive glassmorphism UI.

**English** &middot; [Русский](README.ru.md)

<br />

[![Release](https://img.shields.io/github/v/release/asakue/Sonora?style=flat-square&labelColor=18181b&color=52525b)](https://github.com/asakue/Sonora/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/asakue/Sonora/total?style=flat-square&labelColor=18181b&color=3f3f46)](https://github.com/asakue/Sonora/releases)
[![Stars](https://img.shields.io/github/stars/asakue/Sonora?style=flat-square&labelColor=18181b&color=3f3f46)](https://github.com/asakue/Sonora/stargazers)
[![License](https://img.shields.io/github/license/asakue/Sonora?style=flat-square&labelColor=18181b&color=3f3f46)](LICENSE)

[Download for Windows (111.9 MB)](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe) &nbsp;&middot;&nbsp; [Download for Android (7.9 MB)](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk) &nbsp;&middot;&nbsp; [All Releases](https://github.com/asakue/Sonora/releases/latest)

<br />

<img src="docs/demo.gif" alt="Sonora adaptive themes preview" width="800" />

</div>

---

## Overview

Sonora pairs a React 19 + Web Audio DSP frontend with a lightweight FastAPI streaming proxy for SoundCloud v2. On Windows, the standalone Python backend is bundled directly inside Electron and started on an available local port in parallel with the UI.

### Features

- **SoundCloud v2 streaming** — full-text search (`Ctrl+K`), progressive MP3 and HLS playback over a pooled keep-alive proxy with HTTP 206 Range seeking.
- **MildWave radio** — generates continuous queues weighted by likes, listen duration, completions, and early skips.
- **Web Audio DSP mixer** — 5-band graphic EQ (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `12 kHz`) with presets, Bass Boost, pan, preamp, cross-channel Haas **3D stereo**, and live **Slowed + Reverb** / **Speed Up** modes.
- **Adaptive Liquid Glass UI** — dual-canvas pre-blurred ambient backdrop tinted from each track's artwork, spectrum visualizer synced to the cover palette, and mobile swipe drawers for Android.
- **Self-contained runtime** — automatic SoundCloud `client_id` discovery and rotation on `401`/`403`, atomic local profile storage (`%APPDATA%\Sonora`), no separate Python installation required.

---

## Performance

Measured on the Windows x64 `v1.1.0` build:

| Metric | Value |
| :--- | :--- |
| Electron window load | ~0.4 s (parallel with backend startup) |
| Backend readiness | ~2.45 s (auto-selects a free port if `8000` is in use) |
| Portable Windows EXE | 111.9 MB (down from 481.5 MB) |
| Android APK | 7.9 MB |
| Cached `/api/stream/{id}/info` | ~2 ms (TTL cache skips duplicate SoundCloud requests) |
| Initial JS bundle | 309 kB / 94 kB gzip (`hls.js` and modals lazy-loaded) |

---

## Themes

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/sonora-pink.png" alt="Pink Aura" width="100%" /><br /><sub>Pink Aura</sub></td>
    <td align="center" width="50%"><img src="docs/screenshots/sonora-blue.png" alt="Blue Aura" width="100%" /><br /><sub>Blue Aura</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/sonora-amber.png" alt="Amber Aura" width="100%" /><br /><sub>Amber Aura</sub></td>
    <td align="center" width="50%"><img src="docs/screenshots/sonora-dark.png" alt="Dark Aura" width="100%" /><br /><sub>Dark Aura</sub></td>
  </tr>
</table>

---

## Installation

### Prebuilt Binaries

| Platform | Package | Size |
| :--- | :--- | :--- |
| Windows x64 | [Sonora-v1.1.0-Windows.exe](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe) | 111.9 MB |
| Android | [Sonora-v1.1.0.apk](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk) | 7.9 MB |

### From Source

One-click launchers on Windows: `start-desktop.bat` (Electron) or `start.bat` / `.\start.ps1` (web dev server at `http://localhost:5173`).

```powershell
# Backend (Python 3.10+)
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
$env:PYTHONPATH = (Get-Location).Path
python run.py
```

```powershell
# Frontend (Node.js 18+)
cd frontend
npm install
npm run dev
```

```powershell
# Packaging
cd frontend
npm run electron:pack   # unpacked desktop build
npm run electron:build  # portable Windows EXE
npm run apk:build       # Android APK (JDK 21 + Android SDK)
```

---

## Stack

| Layer | Technologies |
| :--- | :--- |
| Backend | Python, FastAPI, Uvicorn, HTTPX (keep-alive pool, TTL cache), stdlib `html.parser` |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, `hls.js` (dynamic import) |
| Desktop | Electron 45, PyInstaller standalone backend |
| Mobile | Capacitor 8 (Android) |
| Audio DSP | Web Audio API (`BiquadFilterNode`, `StereoPannerNode`, `DelayNode`, `ConvolverNode`, `AnalyserNode`) |

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Non-blocking server health and cached `client_id` status |
| `GET` | `/api/search?q={query}&limit=20` | Full-text track search via SoundCloud v2 |
| `GET` | `/api/tracks/{id}` | Track metadata |
| `GET` | `/api/tracks/{id}/related` | Related tracks |
| `GET` | `/api/stream/{id}/info` | Stream protocol lookup (`progressive` / `hls`) |
| `GET` | `/api/stream/{id}/raw` | Proxied progressive stream with HTTP 206 Range support |
| `GET` | `/api/stream/{id}/playlist.m3u8` | Rewritten HLS playlist proxied via `/api/stream/chunk` |
| `GET` | `/api/stream/chunk?url=...` | Allowlisted SoundCloud/CloudFront segment proxy |
| `GET` | `/api/proxy/image?url=...` | CORS-safe artwork proxy for palette extraction |
| `POST` | `/api/mildwave/recommend` | Personalized MildWave track recommendations |

---

## Verification

```powershell
python backend/test_system.py
```

```powershell
cd frontend
npm run lint
npm run build
```

---

## Disclaimer

Sonora is an unofficial client for personal and educational use and is not affiliated with SoundCloud.

## License

[MIT](LICENSE)
