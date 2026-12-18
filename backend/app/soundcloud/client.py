import asyncio
from collections import OrderedDict
import logging
import re
import time
from typing import Any, Dict, List, Optional, Tuple
import httpx

from app.config import DEFAULT_USER_AGENT, SOUNDCLOUD_API_BASE
from app.soundcloud.client_id_manager import client_id_manager

logger = logging.getLogger("sonora.sc_client")

TAG_REGEX = re.compile(r'(?:[^\s"]+|"[^"]*")+|(?:\S+)')

RAW_TRACK_TTL_SEC = 300.0
STREAM_URL_TTL_SEC = 60.0
MAX_CACHE_ENTRIES = 256


class _TTLCache:
    def __init__(self, ttl_sec: float, max_entries: int = MAX_CACHE_ENTRIES) -> None:
        self._ttl_sec = ttl_sec
        self._max_entries = max_entries
        self._data: "OrderedDict[int, Tuple[float, Any]]" = OrderedDict()

    def get(self, key: int) -> Optional[Any]:
        entry = self._data.get(key)
        if not entry:
            return None
        expires_at, value = entry
        if time.monotonic() >= expires_at:
            self._data.pop(key, None)
            return None
        self._data.move_to_end(key)
        return value

    def set(self, key: int, value: Any) -> None:
        self._data[key] = (time.monotonic() + self._ttl_sec, value)
        self._data.move_to_end(key)
        while len(self._data) > self._max_entries:
            self._data.popitem(last=False)

    def delete(self, key: int) -> None:
        self._data.pop(key, None)


class SoundCloudClient:
    def __init__(self):
        self.base_url = SOUNDCLOUD_API_BASE
        self._client: Optional[httpx.AsyncClient] = None
        self._client_loop: Optional[asyncio.AbstractEventLoop] = None
        self._raw_track_cache = _TTLCache(RAW_TRACK_TTL_SEC)
        self._stream_url_cache = _TTLCache(STREAM_URL_TTL_SEC)

    def _get_client(self) -> httpx.AsyncClient:
        loop = asyncio.get_running_loop()
        if (
            self._client is None
            or self._client.is_closed
            or self._client_loop is not loop
            or self._client_loop.is_closed()
        ):
            self._client = httpx.AsyncClient(
                headers={
                    "User-Agent": DEFAULT_USER_AGENT,
                    "Accept": "application/json, text/javascript, */*; q=0.01",
                },
                timeout=12.0,
                follow_redirects=True,
                limits=httpx.Limits(max_connections=32, max_keepalive_connections=16, keepalive_expiry=60.0),
            )
            self._client_loop = loop
        return self._client

    async def aclose(self) -> None:
        if (
            self._client is not None
            and not self._client.is_closed
            and self._client_loop is asyncio.get_running_loop()
        ):
            await self._client.aclose()
        self._client = None
        self._client_loop = None

    def _format_artwork(self, url: Optional[str]) -> Optional[str]:
        if not url:
            return None
        return url.replace("-large", "-t500x500")

    def _normalize_track(self, raw: Dict[str, Any]) -> Dict[str, Any]:
        """Converts raw SoundCloud JSON track data into a clean Sonora track object."""
        user = raw.get("user") or {}
        artwork = self._format_artwork(raw.get("artwork_url") or user.get("avatar_url"))
        duration = raw.get("full_duration") or raw.get("duration") or 0

        raw_tags = raw.get("tag_list", "")
        tags = []
        if raw_tags:
            tags = [t.strip().strip('"') for t in TAG_REGEX.findall(raw_tags) if t.strip()]

        genre = raw.get("genre") or ""
        if genre and genre not in tags:
            tags.insert(0, genre)

        return {
            "id": raw.get("id"),
            "title": raw.get("title", "Untitled Track"),
            "artist": user.get("username", "Unknown Artist"),
            "artist_avatar": user.get("avatar_url"),
            "artwork_url": artwork,
            "duration": duration,
            "genre": genre,
            "tags": tags[:5],
            "permalink_url": raw.get("permalink_url", ""),
            "playback_count": raw.get("playback_count", 0),
            "likes_count": raw.get("likes_count", 0),
            "streamable": raw.get("streamable", True),
        }

    async def _request(self, path: str, params: Optional[Dict[str, Any]] = None, retry: bool = True) -> Any:
        client_id = await client_id_manager.get_client_id()
        req_params = dict(params or {})
        req_params["client_id"] = client_id

        url = f"{self.base_url}{path}" if path.startswith("/") else f"{self.base_url}/{path}"
        client = self._get_client()

        resp = await client.get(url, params=req_params)

        if resp.status_code in (401, 403) and retry:
            logger.warning("SoundCloud API returned %s. Refreshing client_id...", resp.status_code)
            client_id_manager.invalidate()
            new_client_id = await client_id_manager.get_client_id(force_refresh=True)
            req_params["client_id"] = new_client_id
            resp = await client.get(url, params=req_params)

        if resp.status_code != 200:
            logger.error("SoundCloud API error [%s] for %s: %s", resp.status_code, url, resp.text[:200])
            resp.raise_for_status()

        return resp.json()

    async def search_tracks(self, query: str, limit: int = 20, offset: int = 0) -> List[Dict[str, Any]]:
        """Searches tracks by keyword or phrase."""
        data = await self._request(
            "/search/tracks",
            params={"q": query, "limit": limit, "offset": offset},
        )
        collection = data.get("collection") or []
        tracks = []
        for item in collection:
            tid = item.get("id")
            if tid and item.get("streamable") is not False:
                if item.get("media"):
                    self._raw_track_cache.set(tid, item)
                tracks.append(self._normalize_track(item))
        return tracks

    async def get_track(self, track_id: int) -> Dict[str, Any]:
        """Fetches detailed track metadata."""
        data = await self.get_raw_track(track_id)
        return self._normalize_track(data)

    async def get_raw_track(self, track_id: int, use_cache: bool = True) -> Dict[str, Any]:
        """Fetches raw track metadata including media.transcodings (with short TTL cache)."""
        if use_cache:
            cached = self._raw_track_cache.get(track_id)
            if cached is not None:
                return cached
        data = await self._request(f"/tracks/{track_id}")
        self._raw_track_cache.set(track_id, data)
        return data

    async def get_related_tracks(self, track_id: int, limit: int = 20) -> List[Dict[str, Any]]:
        """Fetches related tracks for recommendations."""
        data = await self._request(
            f"/tracks/{track_id}/related",
            params={"limit": limit},
        )
        collection = data.get("collection") or []
        tracks = []
        for t in collection:
            tid = t.get("id")
            if tid and t.get("streamable") is not False:
                if t.get("media"):
                    self._raw_track_cache.set(tid, t)
                tracks.append(self._normalize_track(t))
        return tracks

    async def resolve_stream_url(self, track_id: int, force_refresh: bool = False) -> str:
        """Resolves the direct playable CDN URL for the track (with short TTL cache)."""
        if not force_refresh:
            cached_url = self._stream_url_cache.get(track_id)
            if cached_url:
                return cached_url

        raw_track = await self.get_raw_track(track_id, use_cache=not force_refresh)
        media = raw_track.get("media") or {}
        transcodings = media.get("transcodings") or []

        if not transcodings:
            raise ValueError(f"No stream transcodings available for track {track_id}")

        # Priority: progressive MP3 > progressive any > hls MP3 > hls any
        selected = None
        for t in transcodings:
            protocol = (t.get("format") or {}).get("protocol")
            mime = (t.get("format") or {}).get("mime_type", "")
            if protocol == "progressive" and "audio/mpeg" in mime:
                selected = t
                break

        if not selected:
            for t in transcodings:
                if (t.get("format") or {}).get("protocol") == "progressive":
                    selected = t
                    break

        if not selected:
            selected = transcodings[0]

        transcoding_url = selected.get("url")
        if not transcoding_url:
            raise ValueError(f"Selected transcoding has no url for track {track_id}")

        client_id = await client_id_manager.get_client_id()
        params: Dict[str, str] = {"client_id": client_id}

        track_auth = raw_track.get("track_authorization")
        if track_auth:
            params["track_authorization"] = track_auth

        client = self._get_client()
        resp = await client.get(transcoding_url, params=params, timeout=10.0)

        if resp.status_code in (401, 403):
            logger.warning("Transcoding resolution returned %s. Refreshing client_id...", resp.status_code)
            client_id_manager.invalidate()
            new_client_id = await client_id_manager.get_client_id(force_refresh=True)
            params["client_id"] = new_client_id
            resp = await client.get(transcoding_url, params=params, timeout=10.0)

        if resp.status_code != 200:
            self._raw_track_cache.delete(track_id)
            logger.error("Failed to resolve transcoding URL [%s]: %s", resp.status_code, resp.text[:200])
            resp.raise_for_status()

        stream_data = resp.json()
        cdn_url = stream_data.get("url")
        if not cdn_url:
            raise ValueError("SoundCloud did not return a stream URL")

        self._stream_url_cache.set(track_id, cdn_url)
        return cdn_url


sc_client = SoundCloudClient()
