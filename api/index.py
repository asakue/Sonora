import mimetypes
import os
import sys
import urllib.parse
from pathlib import Path
from typing import Any, Dict

# Add backend directory to sys.path so app imports work seamlessly
ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "backend"))

from app.main import app as fastapi_app

DIST_DIR = (ROOT_DIR / "frontend" / "dist").resolve()


async def _send_file(send: Any, file_path: Path, is_head: bool = False) -> None:
    data = file_path.read_bytes()
    content_type, _ = mimetypes.guess_type(str(file_path))
    if not content_type:
        content_type = "application/octet-stream"
    elif content_type.startswith("text/") or content_type in ("application/javascript", "application/json"):
        content_type = f"{content_type}; charset=utf-8"

    headers = [
        (b"content-type", content_type.encode("latin-1")),
        (b"content-length", str(len(data)).encode("latin-1")),
        (
            b"cache-control",
            b"public, max-age=31536000, immutable"
            if "/assets/" in file_path.as_posix()
            else b"public, max-age=300",
        ),
    ]
    await send({"type": "http.response.start", "status": 200, "headers": headers})
    await send({"type": "http.response.body", "body": b"" if is_head else data})


async def app(scope: Dict[str, Any], receive: Any, send: Any) -> None:
    if scope.get("type") == "http":
        headers = dict(scope.get("headers", []))

        # 1. Check query string for explicit __path passed by Vercel rewrite
        qs = scope.get("query_string", b"").decode("utf-8", errors="ignore")
        params = urllib.parse.parse_qs(qs) if qs else {}

        target_path = None
        if "__path" in params and params["__path"]:
            target_path = params["__path"][0]
            remaining = [(k, v) for k, vs in params.items() if k != "__path" for v in vs]
            scope["query_string"] = urllib.parse.urlencode(remaining).encode("utf-8")

        # 2. Check Vercel headers for original path
        if not target_path:
            matched = (
                headers.get(b"x-vercel-matched-path")
                or headers.get(b"x-forwarded-uri")
                or headers.get(b"x-original-uri")
            )
            if matched:
                matched_str = matched.decode("utf-8", errors="ignore")
                parsed = urllib.parse.urlsplit(matched_str)
                if parsed.path and parsed.path != "/api/index.py":
                    target_path = parsed.path
                    if parsed.query and not scope.get("query_string"):
                        scope["query_string"] = parsed.query.encode("utf-8")

        if target_path:
            scope["path"] = target_path
            scope["raw_path"] = target_path.encode("utf-8")
        elif scope.get("path") == "/api/index.py":
            scope["path"] = "/api/health"
            scope["raw_path"] = b"/api/health"

        path = scope.get("path", "/")
        method = scope.get("method")
        # Serve built SPA frontend statically if Vercel routed a non-API request here
        if not path.startswith("/api/") and method in ("GET", "HEAD") and DIST_DIR.is_dir():
            is_head = method == "HEAD"
            rel = path.lstrip("/")
            candidate = (DIST_DIR / rel).resolve() if rel else DIST_DIR / "index.html"
            if candidate.is_file() and (candidate == DIST_DIR or DIST_DIR in candidate.parents):
                await _send_file(send, candidate, is_head=is_head)
                return
            index_file = DIST_DIR / "index.html"
            if index_file.is_file():
                await _send_file(send, index_file, is_head=is_head)
                return

    await fastapi_app(scope, receive, send)
