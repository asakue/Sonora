<div align="center">

# Sonora

**Hi-Fi музыкальный плеер с каталогом SoundCloud, умным радио MildWave, 5-полосным эквалайзером, 3D-стерео и адаптивным интерфейсом Liquid Glass.**

[English](README.md) | **Русский**

[![Latest Release](https://img.shields.io/github/v/release/asakue/Sonora?style=for-the-badge&color=6366f1)](https://github.com/asakue/Sonora/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/asakue/Sonora/total?style=for-the-badge&color=ec4899)](https://github.com/asakue/Sonora/releases)
[![Stars](https://img.shields.io/github/stars/asakue/Sonora?style=for-the-badge&color=f59e0b)](https://github.com/asakue/Sonora/stargazers)
[![License](https://img.shields.io/github/license/asakue/Sonora?style=for-the-badge&color=10b981)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20Android%20%7C%20Web-38bdf8?style=for-the-badge)

<br />

<a href="https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe">
  <img src="https://img.shields.io/badge/Скачать_Windows_EXE-111.9_MB-2563eb?style=for-the-badge&logo=windows&logoColor=white" alt="Скачать Windows EXE" />
</a>
<a href="https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk">
  <img src="https://img.shields.io/badge/Скачать_Android_APK-7.9_MB-16a34a?style=for-the-badge&logo=android&logoColor=white" alt="Скачать Android APK" />
</a>
<a href="https://github.com/asakue/Sonora/releases/latest">
  <img src="https://img.shields.io/badge/Все_релизы-Latest-18181b?style=for-the-badge&logo=github&logoColor=white" alt="Все релизы" />
</a>

<br /><br />

<img src="docs/demo.gif" alt="Демо адаптивных тем Sonora" width="840" />

</div>

---

## Возможности

- **Каталог SoundCloud v2**: полнотекстовый поиск (`Ctrl+K`), стриминг Progressive MP3 и HLS через локальный прокси с пулом соединений и перемоткой (HTTP 206 Range).
- **Умное радио MildWave**: автоматически формирует персональный поток на основе лайков, времени прослушивания, дослушиваний и пропусков.
- **Студийный микшер и DSP (Web Audio API)**:
  - 5-полосный графический эквалайзер (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `12 kHz`) с готовыми пресетами.
  - Bass Boost, стереопанорама (Pan) и предусилитель.
  - **3D Spatial Stereo** (фазовое расширение стереобазы с сохранением плотного моно-баса ниже 220 Hz).
  - Режимы **Slowed + Reverb** и **Speed Up** (буфер реверберации создаётся лениво по требованию).
- **Адаптивный дизайн Liquid Glass**:
  - Динамический фон с двойным crossfade-канвасом, автоматически подбирающий палитру под обложку.
  - Живой визуализатор спектра в тон обложки с паузой в фоне.
  - Плавные мобильные дроверы, свайпы и нижняя навигация в Android APK (Capacitor).
- **Автономность**:
  - Автоматический поиск и ротация `client_id` SoundCloud при `401/403`.
  - Локальный профиль (`%APPDATA%\Sonora`) с атомарным сохранением лайков, истории и настроек.
  - Встроенный standalone-бэкенд — на Windows не нужно ставить Python отдельно.

---

## Производительность десктопа (v1.1.0)

| Метрика | Значение |
| :--- | :--- |
| Открытие окна Electron | **~0.4 с** (параллельно со стартом бэкенда) |
| Готовность standalone-бэкенда | **~2.45 с** (автовыбор свободного порта при занятом `8000`) |
| Portable Windows EXE | **111.9 MB** (было 481.5 MB) |
| Android APK | **7.9 MB** |
| `/api/stream/{id}/info` из кеша | **~2 мс** (TTL-кеш убирает двойной запрос к API) |
| Основной JS-бандл | **309 kB** / 94 kB gzip (`hls.js` и модалки подгружаются лениво) |

---

## Галерея тем

| Pink Aura | Blue Aura |
| :---: | :---: |
| ![Sonora Pink](docs/screenshots/sonora-pink.png) | ![Sonora Blue](docs/screenshots/sonora-blue.png) |
| **Amber Aura** | **Dark Aura** |
| ![Sonora Amber](docs/screenshots/sonora-amber.png) | ![Sonora Dark](docs/screenshots/sonora-dark.png) |

---

## Быстрый старт

### Готовые релизы (рекомендуется)

- **Windows (x64)**: скачайте [`Sonora-v1.1.0-Windows.exe`](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0-Windows.exe) (`111.9 MB`) и запустите — бэкенд FastAPI поднимется автоматически на свободном локальном порту.
- **Android**: скачайте [`Sonora-v1.1.0.apk`](https://github.com/asakue/Sonora/releases/download/v1.1.0/Sonora-v1.1.0.apk) (`7.9 MB`) и установите.

### Запуск из исходников

#### В один клик (Windows)
- Десктоп (Electron): `start-desktop.bat`
- Веб-версия (dev): `start.bat` или `.\start.ps1` (`http://localhost:5173`)

#### Вручную

**1. Бэкенд (Python 3.10+)**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
$env:PYTHONPATH = (Get-Location).Path
python run.py
```

**2. Фронтенд (Node.js 18+)**
```powershell
cd frontend
npm install
npm run dev
```

**3. Сборка**
```powershell
cd frontend
npm run electron:pack   # win-unpacked
npm run electron:build  # portable EXE
npm run apk:build       # Android APK (JDK 21 + Android SDK)
```

---

## Архитектура и стек

| Слой | Технологии |
| :--- | :--- |
| **Backend** | Python, FastAPI, Uvicorn, HTTPX (keep-alive пул + TTL-кеш), встроенный `html.parser` |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, `hls.js` (lazy import) |
| **Desktop** | Electron 45 + standalone-бэкенд PyInstaller |
| **Mobile** | Capacitor 8 (Android APK) |
| **Audio DSP** | Web Audio API (`BiquadFilterNode`, `StereoPannerNode`, `DelayNode`, `ConvolverNode`, `AnalyserNode`) |

---

## API Эндпоинты

| Метод | Путь | Описание |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Неблокирующая проверка здоровья и статуса кеша `client_id` |
| `GET` | `/api/search?q={query}&limit=20` | Поиск треков через SoundCloud v2 |
| `GET` | `/api/tracks/{id}` | Метаданные трека |
| `GET` | `/api/tracks/{id}/related` | Похожие треки |
| `GET` | `/api/stream/{id}/info` | Определение формата стрима (`progressive` / `hls`) |
| `GET` | `/api/stream/{id}/raw` | Аудио-прокси с поддержкой HTTP 206 Range |
| `GET` | `/api/stream/{id}/playlist.m3u8` | Переписанный HLS-плейлист через `/api/stream/chunk` |
| `GET` | `/api/stream/chunk?url=...` | Прокси сегментов (allowlist доменов SoundCloud/CloudFront) |
| `GET` | `/api/proxy/image?url=...` | Прокси обложек с CORS для извлечения палитры |
| `POST` | `/api/mildwave/recommend` | Генератор персонального радио MildWave |

---

## Тестирование

```powershell
python backend/test_system.py
```

Проверка фронтенда:

```powershell
cd frontend
npm run lint
npm run build
```

---

## Дисклеймер

Sonora — неофициальный клиент для личного и образовательного использования, не связанный с SoundCloud.

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
