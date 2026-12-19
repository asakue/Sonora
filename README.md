<div align="center">

# Sonora

**Hi-Fi SoundCloud Music Player with MildWave smart radio, 5-band EQ, 3D stereo, and adaptive glassmorphism UI.**

**English** | [Русский](README.ru.md)

[![Latest Release](https://img.shields.io/github/v/release/asakue/Sonora?style=for-the-badge&color=6366f1)](https://github.com/asakue/Sonora/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/asakue/Sonora/total?style=for-the-badge&color=ec4899)](https://github.com/asakue/Sonora/releases)
[![Stars](https://img.shields.io/github/stars/asakue/Sonora?style=for-the-badge&color=f59e0b)](https://github.com/asakue/Sonora/stargazers)
[![License](https://img.shields.io/github/license/asakue/Sonora?style=for-the-badge&color=10b981)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20Android%20%7C%20Web-38bdf8?style=for-the-badge)

<br />

<a href="https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe">
  <img src="https://img.shields.io/badge/Download_Windows_EXE-111.9_MB-2563eb?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows EXE" />
</a>
<a href="https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk">
  <img src="https://img.shields.io/badge/Download_Android_APK-7.9_MB-16a34a?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
</a>
<a href="https://github.com/asakue/Sonora/releases/latest">
  <img src="https://img.shields.io/badge/All_Releases-Latest-18181b?style=for-the-badge&logo=github&logoColor=white" alt="All Releases" />
</a>

<br /><br />

<img src="docs/demo.gif" alt="Sonora Adaptive Glassmorphism Themes Demo" width="840" />

</div>

---

## Highlights

- **SoundCloud v2 Catalog**: full-text search (`Ctrl+K`), progressive MP3 and HLS streaming through a pooled local proxy with HTTP 206 Range seeking.
- **MildWave Smart Radio**: generates an endless personalized stream based on your likes, listening duration, completions, and skips. One-click **Mix** rebuilds the queue instantly.
- **Studio Audio Mixer & DSP (Web Audio API)**:
  - 5-band graphic equalizer (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `12 kHz`) with built-in presets.
  - Bass Boost, stereo balance (Pan), and input preamp.
  - **3D Spatial Stereo** cross-channel Haas & allpass phase decorrelator (keeps sub-bass tight and centered below 220 Hz).
  - Live **Slowed + Reverb** and **Speed Up** modes with lazy-allocated reverb impulse.
- **Adaptive Liquid Glass UI**:
  - Dual-canvas ambient backdrop pre-blurred on track change, automatically extracting each cover's palette.
  - Live spectrum visualizer synced to the cover's monochromatic gradient.
  - Hardware-accelerated mobile drawers, swipe gestures, and bottom navigation for Android APK (Capacitor).
- **Self-contained & Fast**:
  - Automatic SoundCloud `client_id` discovery and rotation on `401/403`.
  - Local persistent profile (`%APPDATA%\Sonora`) with atomic writes for likes, history, and preferences.
  - Bundled standalone Python backend — no separate Python install required on Windows.

---

## Desktop Performance (v1.1.0)

| Metric | Value |
| :--- | :--- |
| Electron window load | **~0.4 s** (parallel with backend startup) |
| Standalone backend startup | **~2.45 s** (auto-picks a free port if `8000` is busy) |
| Portable Windows EXE size | **111.9 MB** (down from 481.5 MB) |
| Android APK size | **7.9 MB** |
| Cached `/api/stream/{id}/info` | **~2 ms** (TTL cache eliminates double API fetches) |
| Initial JS bundle | **309 kB** / 94 kB gzip (`hls.js` & modals lazy-loaded) |

---

## Theme Gallery

| Pink Aura | Blue Aura |
| :---: | :---: |
| ![Sonora Pink](docs/screenshots/sonora-pink.png) | ![Sonora Blue](docs/screenshots/sonora-blue.png) |
| **Amber Aura** | **Dark Aura** |
| ![Sonora Amber](docs/screenshots/sonora-amber.png) | ![Sonora Dark](docs/screenshots/sonora-dark.png) |

---

## Quick Start

### Prebuilt Releases (Recommended)

- **Windows (x64)**: download [`Sonora-v1.1.0-Windows.exe`](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe) (`111.9 MB`) and run it — the FastAPI backend starts automatically on a free local port.
- **Android**: download [`Sonora-v1.1.0.apk`](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk) (`7.9 MB`) and install it.

### Run from Source

#### One-click scripts (Windows)
- Desktop (Electron): `start-desktop.bat`
- Browser dev mode: `start.bat` or `.\start.ps1` (opens `http://localhost:5173`)

#### Manual setup

**1. Backend (Python 3.10+)**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
$env:PYTHONPATH = (Get-Location).Path
python run.py
```
> API runs at `http://127.0.0.1:8000` (override with `PORT`).

**2. Frontend (Node.js 18+)**
```powershell
cd frontend
npm install
npm run dev
```

**3. Packaging**
```powershell
# Desktop unpacked folder / portable EXE
cd frontend
npm run electron:pack
npm run electron:build

# Android APK (requires JDK 21 + Android SDK)
npm run apk:build
```

---

## Architecture & Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Python, FastAPI, Uvicorn, HTTPX (keep-alive pool + TTL cache), stdlib `html.parser` |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, `hls.js` (lazy-loaded) |
| **Desktop** | Electron 45 + PyInstaller standalone backend |
| **Mobile** | Capacitor 8 (Android APK) |
| **Audio DSP** | Web Audio API (`BiquadFilterNode`, `StereoPannerNode`, `DelayNode`, `ConvolverNode`, `AnalyserNode`) |

---

## API Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Non-blocking server health and cached `client_id` status |
| `GET` | `/api/search?q={query}&limit=20` | Full-text track search via SoundCloud v2 |
| `GET` | `/api/tracks/{id}` | Track metadata |
| `GET` | `/api/tracks/{id}/related` | Related tracks |
| `GET` | `/api/stream/{id}/info` | Resolves stream protocol (`progressive` / `hls`) |
| `GET` | `/api/stream/{id}/raw` | Proxied progressive audio with HTTP 206 Range support |
| `GET` | `/api/stream/{id}/playlist.m3u8` | Rewritten HLS playlist proxied through `/api/stream/chunk` |
| `GET` | `/api/stream/chunk?url=...` | Allowlisted SoundCloud/CloudFront audio segment proxy |
| `GET` | `/api/proxy/image?url=...` | CORS-safe artwork proxy for color palette extraction |
| `POST` | `/api/mildwave/recommend` | Personalized MildWave radio track generator |

---

## Verification

Run the end-to-end backend smoke test (health, search, track info, stream proxy, MildWave):

```powershell
python backend/test_system.py
```

Frontend lint & build check:

```powershell
cd frontend
npm run lint
npm run build
```

---

## Disclaimer

Sonora is an unofficial client for educational and personal use and is not affiliated with SoundCloud.

## License

Released under the [MIT License](LICENSE).
