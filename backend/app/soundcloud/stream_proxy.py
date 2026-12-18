import asyncio
import logging
import re
import urllib.parse
from typing import AsyncGenerator, Optional, Tuple
import httpx
from fastapi import HTTPException

from app.config import DEFAULT_USER_AGENT

logger = logging.getLogger("sonora.stream_proxy")

URI_REGEX = re.compile(r'URI="([^"]+)"')
ALLOWED_MEDIA_HOST_SUFFIXES = (
    ".soundcloud.cloud",
    ".sndcdn.com",
    ".soundcloud.com",
    ".cloudfront.net",
)


def is_allowed_media_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host.endswith(suffix) or host == suffix.lstrip(".") for suffix in ALLOWED_MEDIA_HOST_SUFFIXES)


def _guess_media_content_type(url: str, upstream_type: Optional[str]) -> str:
    if upstream_type:
        return upstream_type
    path = urllib.parse.urlsplit(url).path.lower()
    if path.endswith(".m4s") or path.endswith(".mp4"):
        return "audio/mp4"
    if path.endswith(".m3u8"):
        return "application/vnd.apple.mpegurl"
    if path.endswith(".aac"):
        return "audio/aac"
    return "audio/mpeg"


class StreamProxyService:
    def __init__(self) -> None:
        self._client: Optional[httpx.AsyncClient] = None
        self._client_loop: Optional[asyncio.AbstractEventLoop] = None

    def _get_client(self) -> httpx.AsyncClient:
        loop = asyncio.get_running_loop()
        if (
            self._client is None
            or self._client.is_closed
            or self._client_loop is not loop
            or self._client_loop.is_closed()
        ):
            self._client = httpx.AsyncClient(
                headers={"User-Agent": DEFAULT_USER_AGENT},
                timeout=httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0),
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

    async def fetch_bytes(self, url: str, timeout: float = 10.0) -> Tuple[int, bytes, str]:
        """Fetches binary content (e.g., artwork) over pooled keep-alive connection."""
        client = self._get_client()
        resp = await client.get(url, timeout=timeout)
        content_type = resp.headers.get("content-type", "image/jpeg")
        return resp.status_code, resp.content, content_type

    async def get_stream_generator(
        self, url: str, headers: dict
    ) -> Tuple[AsyncGenerator[bytes, None], int, dict]:
        """Streams raw audio chunks from upstream with Range header forwarding over pooled HTTP."""
        client = self._get_client()
        resp: Optional[httpx.Response] = None
        try:
            req = client.build_request("GET", url, headers=headers)
            resp = await client.send(req, stream=True)

            status_code = resp.status_code
            resp_headers = {
                "Content-Type": _guess_media_content_type(url, resp.headers.get("content-type")),
                "Accept-Ranges": "bytes",
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "Range, Accept, Origin",
                "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
            }

            if "content-length" in resp.headers:
                resp_headers["Content-Length"] = resp.headers["content-length"]
            if "content-range" in resp.headers:
                resp_headers["Content-Range"] = resp.headers["content-range"]

            captured_resp = resp

            async def body_stream() -> AsyncGenerator[bytes, None]:
                try:
                    async for chunk in captured_resp.aiter_bytes(chunk_size=65536):
                        yield chunk
                finally:
                    await captured_resp.aclose()

            return body_stream(), status_code, resp_headers
        except Exception as e:
            if resp is not None:
                await resp.aclose()
            logger.error("Error creating stream generator for %s: %s", url[:60], e)
            raise HTTPException(status_code=502, detail=f"Streaming error: {str(e)}")

    async def rewrite_m3u8(self, cdn_m3u8_url: str, base_proxy_url: str) -> str:
        """Fetches upstream m3u8 and rewrites all segment/MAP URLs through the proxy."""
        client = self._get_client()
        resp = await client.get(cdn_m3u8_url, headers={"Accept": "*/*"}, timeout=12.0)
        if resp.status_code != 200:
            logger.error("Failed to fetch m3u8 playlist: %s", resp.status_code)
            raise HTTPException(status_code=resp.status_code, detail="Failed to fetch m3u8 playlist from SoundCloud")

        raw_playlist = resp.text

        def make_chunk_proxy_url(target_url: str) -> str:
            resolved = urllib.parse.urljoin(cdn_m3u8_url, target_url)
            encoded = urllib.parse.quote(resolved, safe="")
            return f"{base_proxy_url}/api/stream/chunk?url={encoded}"

        rewritten_lines = []
        for line in raw_playlist.splitlines():
            trimmed = line.strip()
            if not trimmed:
                rewritten_lines.append(line)
                continue

            if trimmed.startswith("#EXT-X-MAP:"):
                def replace_uri(match):
                    return f'URI="{make_chunk_proxy_url(match.group(1))}"'

                rewritten_lines.append(URI_REGEX.sub(replace_uri, line))
            elif not trimmed.startswith("#"):
                rewritten_lines.append(make_chunk_proxy_url(trimmed))
            else:
                rewritten_lines.append(line)

        return "\n".join(rewritten_lines)


stream_proxy = StreamProxyService()
