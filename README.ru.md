<div align="center">

# Sonora

Плеер для SoundCloud (Windows, Android и Web) с умным радио MildWave, 5-полосным эквалайзером, 3D-стерео и адаптивным интерфейсом Liquid Glass.

[English](README.md) &middot; **Русский**

<br />

[![Release](https://img.shields.io/github/v/release/asakue/Sonora?style=flat-square&labelColor=18181b&color=52525b)](https://github.com/asakue/Sonora/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/asakue/Sonora/total?style=flat-square&labelColor=18181b&color=3f3f46)](https://github.com/asakue/Sonora/releases)
[![Stars](https://img.shields.io/github/stars/asakue/Sonora?style=flat-square&labelColor=18181b&color=3f3f46)](https://github.com/asakue/Sonora/stargazers)
[![License](https://img.shields.io/github/license/asakue/Sonora?style=flat-square&labelColor=18181b&color=3f3f46)](LICENSE)

[Скачать для Windows (111.9 MB)](https://github.com/asakue/Sonora/releases/download/v1.1.1/Sonora-v1.1.1-Windows.exe) &nbsp;&middot;&nbsp; [Скачать для Android (7.8 MB)](https://github.com/asakue/Sonora/releases/download/v1.1.1/Sonora-v1.1.1.apk) &nbsp;&middot;&nbsp; [Все релизы](https://github.com/asakue/Sonora/releases/latest)

<br />

<img src="docs/demo.gif" alt="Превью адаптивных тем Sonora" width="800" />

</div>

---

## Обзор

Sonora объединяет фронтенд на React 19 + Web Audio DSP с лёгким FastAPI-прокси для SoundCloud v2. В версии для Windows standalone-бэкенд встроен внутрь Electron и запускается на свободном локальном порту параллельно с окном интерфейса.

### Возможности

- **Стриминг SoundCloud v2** — полнотекстовый поиск (`Ctrl+K`), Progressive MP3 и HLS через пул соединений с поддержкой перемотки (HTTP 206 Range).
- **Радио MildWave** — формирует непрерывную очередь на основе лайков, времени прослушивания, дослушиваний и ранних пропусков.
- **Микшер и DSP (Web Audio API)** — 5-полосный эквалайзер (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `12 kHz`) с пресетами, Bass Boost, панорама, предусилитель, пространственный **3D Stereo** и режимы **Slowed + Reverb** / **Speed Up**.
- **Адаптивный интерфейс Liquid Glass** — двойной предразмытый фон, автоматически извлекающий палитру из обложки, визуализатор спектра в тон трека и мобильные дроверы для Android.
- **Автономность** — автоматический поиск и ротация `client_id` при `401`/`403`, атомарное хранение профиля в `%APPDATA%\Sonora`, отдельная установка Python на Windows не требуется.

---

## Производительность

Замеры на сборке Windows x64 `v1.1.1`:

| Метрика | Значение |
| :--- | :--- |
| Открытие окна Electron | ~0.4 с (параллельно со стартом бэкенда) |
| Готовность бэкенда | ~2.45 с (автовыбор свободного порта при занятом `8000`) |
| Portable Windows EXE | 111.9 MB (было 481.5 MB) |
| Android APK | 7.8 MB |
| `/api/stream/{id}/info` из кеша | ~2 мс (TTL-кеш убирает повторные запросы к SoundCloud) |
| Основной JS-бандл | 309 kB / 94 kB gzip (`hls.js` и модалки загружаются лениво) |

---

## Темы оформления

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

## Установка

### Готовые сборки

| Платформа | Файл | Размер |
| :--- | :--- | :--- |
| Windows x64 | [Sonora-v1.1.1-Windows.exe](https://github.com/asakue/Sonora/releases/download/v1.1.1/Sonora-v1.1.1-Windows.exe) | 111.9 MB |
| Android | [Sonora-v1.1.1.apk](https://github.com/asakue/Sonora/releases/download/v1.1.1/Sonora-v1.1.1.apk) | 7.8 MB |

### Из исходников

Скрипты запуска для Windows: `start-desktop.bat` (Electron) или `start.bat` / `.\start.ps1` (веб-версия на `http://localhost:5173`).

```powershell
# Бэкенд (Python 3.10+)
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
$env:PYTHONPATH = (Get-Location).Path
python run.py
```

```powershell
# Фронтенд (Node.js 18+)
cd frontend
npm install
npm run dev
```

```powershell
# Сборка
cd frontend
npm run electron:pack   # win-unpacked
npm run electron:build  # portable Windows EXE
npm run apk:build       # Android APK (JDK 21 + Android SDK)
```

---

## Стек

| Слой | Технологии |
| :--- | :--- |
| Backend | Python, FastAPI, Uvicorn, HTTPX (keep-alive пул, TTL-кеш), встроенный `html.parser` |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, `hls.js` (динамический импорт) |
| Desktop | Electron 45, standalone-бэкенд PyInstaller |
| Mobile | Capacitor 8 (Android) |
| Audio DSP | Web Audio API (`BiquadFilterNode`, `StereoPannerNode`, `DelayNode`, `ConvolverNode`, `AnalyserNode`) |

---

## API

| Метод | Путь | Описание |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Неблокирующая проверка доступности и статуса кеша `client_id` |
| `GET` | `/api/search?q={query}&limit=20` | Полнотекстовый поиск треков через SoundCloud v2 |
| `GET` | `/api/tracks/{id}` | Метаданные трека |
| `GET` | `/api/tracks/{id}/related` | Похожие треки |
| `GET` | `/api/stream/{id}/info` | Определение протокола (`progressive` / `hls`) |
| `GET` | `/api/stream/{id}/raw` | Прокси progressive-потока с HTTP 206 Range |
| `GET` | `/api/stream/{id}/playlist.m3u8` | Переписанный HLS-плейлист через `/api/stream/chunk` |
| `GET` | `/api/stream/chunk?url=...` | Прокси сегментов (allowlist SoundCloud/CloudFront) |
| `GET` | `/api/proxy/image?url=...` | CORS-прокси обложек для извлечения палитры |
| `POST` | `/api/mildwave/recommend` | Рекомендации персонального радио MildWave |

---

## Проверка

```powershell
python backend/test_system.py
```

```powershell
cd frontend
npm run lint
npm run build
```

---

## Дисклеймер

Sonora — неофициальный клиент для личного и образовательного использования, не связанный с SoundCloud.

## Лицензия

[MIT](LICENSE)
