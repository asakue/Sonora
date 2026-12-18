import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
BUNDLED_DATA_DIR = BASE_DIR / "data"

# Prefer explicit writable data directory (passed by Electron via SONORA_DATA_DIR)
_custom_data_dir = os.getenv("SONORA_DATA_DIR", "").strip()
if _custom_data_dir:
    DATA_DIR = Path(_custom_data_dir)
elif getattr(sys, "frozen", False):
    _app_data = os.getenv("APPDATA") or os.getenv("LOCALAPPDATA")
    DATA_DIR = Path(_app_data) / "Sonora" if _app_data else BASE_DIR / "data"
else:
    DATA_DIR = BUNDLED_DATA_DIR

try:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    DATA_DIR = BUNDLED_DATA_DIR
    DATA_DIR.mkdir(parents=True, exist_ok=True)

CLIENT_ID_CACHE_FILE = DATA_DIR / "soundcloud_client_id.json"
BUNDLED_CLIENT_ID_CACHE_FILE = BUNDLED_DATA_DIR / "soundcloud_client_id.json"

SOUNDCLOUD_API_BASE = "https://api-v2.soundcloud.com"
SOUNDCLOUD_WEB_URLS = [
    "https://soundcloud.com/discover",
    "https://soundcloud.com/",
    "https://m.soundcloud.com/"
]

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
)

HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))
CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "*"
]

