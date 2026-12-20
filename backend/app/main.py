from contextlib import asynccontextmanager
import asyncio
import logging
from typing import List, Optional
import urllib.parse
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
# Prevent httpx/httpcore from logging massive signed CloudFront URLs on every audio chunk
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logger = logging.getLogger("sonora.main")

from app.config import CORS_ORIGINS
from app.soundcloud.client import sc_client
from app.soundcloud.client_id_manager import client_id_manager
from app.soundcloud.stream_proxy import is_allowed_media_url, stream_proxy
from app.services.mildwave import mildwave_engine

_warmup_task: Optional[asyncio.Task] = None


async def _warmup_client_id() -> None:
    try:
        await client_id_manager.get_client_id()
    except Exception as e:
        logger.warning("Background SoundCloud client_id warm-up failed: %s", e)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _warmup_task
    # Warm up client_id asynchronously only if not already loaded from disk cache
    if not client_id_manager.get_cached_client_id():
        _warmup_task = asyncio.create_task(_warmup_client_id())
    try:
        yield
    finally:
        if _warmup_task and not _warmup_task.done():
            _warmup_task.cancel()
        await sc_client.aclose()
        await stream_proxy.aclose()


app = FastAPI(
    title="Sonora Audio API",
    description="SoundCloud v2 streaming proxy & MildWave recommendation engine",
    version="1.1.1",
    lifespan=lifespan,
)

# Wildcard origin + allow_credentials=True violates the Fetch CORS spec
_has_wildcard = "*" in CORS_ORIGINS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if _has_wildcard else CORS_ORIGINS,
    allow_credentials=not _has_wildcard,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Content-Length", "Accept-Ranges"],
)


class MildWaveRequest(BaseModel):
    current_track_id: Optional[int] = None
    liked_track_ids: Optional[List[int]] = None
    history_track_ids: Optional[List[int]] = None
    style_preset: Optional[str] = "aura"
    limit: Optional[int] = 20


@app.get("/api/health")
async def health_check():
    """Returns server readiness immediately without blocking on network scraping."""
    client_id = client_id_manager.get_cached_client_id()
    return {
        "status": "healthy",
        "service": "Sonora API",
        "client_id_active": bool(client_id),
        "client_id_preview": f"{client_id[:6]}***" if client_id else None,
    }


@app.post("/api/client-id/refresh")
async def force_refresh_client_id():
    client_id_manager.invalidate()
    new_id = await client_id_manager.get_client_id(force_refresh=True)
    return {"status": "refreshed", "client_id_preview": f"{new_id[:6]}***"}


@app.get("/api/search")
async def search_tracks(
    q: str = Query(..., description="Query search term"),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
):
    try:
        tracks = await sc_client.search_tracks(query=q, limit=limit, offset=offset)
        return {"query": q, "count": len(tracks), "tracks": tracks}
    except Exception as e:
        logger.error("Search error: %s", e)
        raise HTTPException(status_code=500, detail=f"Search failed: {str(e)}")


@app.get("/api/tracks/{track_id}")
async def get_track_info(track_id: int):
    try:
        track = await sc_client.get_track(track_id)
        return track
    except Exception as e:
        logger.error("Track info error for %s: %s", track_id, e)
        raise HTTPException(status_code=404, detail="Track not found")


@app.get("/api/tracks/{track_id}/related")
async def get_related_tracks(track_id: int, limit: int = Query(15, ge=1, le=30)):
    try:
        tracks = await sc_client.get_related_tracks(track_id, limit=limit)
        return {"track_id": track_id, "tracks": tracks}
    except Exception as e:
        logger.error("Related tracks error for %s: %s", track_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch related tracks")


@app.get("/api/stream/{track_id}/info")
async def get_stream_info(track_id: int, request: Request):
    """Inspects track transcodings and returns the appropriate stream proxy URL."""
    try:
        raw_track = await sc_client.get_raw_track(track_id)
        transcodings = (raw_track.get("media") or {}).get("transcodings") or []

        if not transcodings:
            raise HTTPException(status_code=404, detail="No media transcodings for this track")

        has_progressive = any(
            (t.get("format") or {}).get("protocol") == "progressive"
            for t in transcodings
        )

        base_url = str(request.base_url).rstrip("/")
        if has_progressive:
            return {
                "track_id": track_id,
                "protocol": "progressive",
                "stream_url": f"{base_url}/api/stream/{track_id}/raw",
            }
        return {
            "track_id": track_id,
            "protocol": "hls",
            "stream_url": f"{base_url}/api/stream/{track_id}/playlist.m3u8",
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Stream info error for %s: %s", track_id, e)
        raise HTTPException(status_code=500, detail=f"Failed to determine stream: {str(e)}")


@app.get("/api/stream/{track_id}/raw")
async def stream_raw(track_id: int, request: Request):
    """Streams progressive audio file from upstream CDN with Range header support."""
    try:
        cdn_url = await sc_client.resolve_stream_url(track_id)
        range_header = request.headers.get("Range")
        headers = {"Range": range_header} if range_header else {}

        stream_gen, status_code, resp_headers = await stream_proxy.get_stream_generator(cdn_url, headers)
        return StreamingResponse(stream_gen, status_code=status_code, headers=resp_headers)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Stream raw error for %s: %s", track_id, e)
        raise HTTPException(status_code=502, detail=f"Audio stream error: {str(e)}")


@app.get("/api/stream/{track_id}/playlist.m3u8")
async def stream_hls_playlist(track_id: int, request: Request):
    """Fetches upstream m3u8 playlist and returns rewritten proxy URIs."""
    try:
        cdn_url = await sc_client.resolve_stream_url(track_id)
        base_url = str(request.base_url).rstrip("/")
        rewritten_m3u8 = await stream_proxy.rewrite_m3u8(cdn_url, base_url)
        return PlainTextResponse(
            rewritten_m3u8,
            headers={
                "Content-Type": "application/vnd.apple.mpegurl",
                "Access-Control-Allow-Origin": "*",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error("HLS playlist error for %s: %s", track_id, e)
        raise HTTPException(status_code=502, detail=f"HLS playlist error: {str(e)}")


@app.get("/api/stream/chunk")
async def stream_chunk(request: Request, url: str = Query(...)):
    """Proxies a single audio segment/init chunk from SoundCloud CDN."""
    if not is_allowed_media_url(url):
        raise HTTPException(status_code=400, detail="Disallowed or invalid stream URL")
    try:
        range_header = request.headers.get("Range")
        headers = {"Range": range_header} if range_header else {}

        stream_gen, status_code, resp_headers = await stream_proxy.get_stream_generator(url, headers)
        return StreamingResponse(stream_gen, status_code=status_code, headers=resp_headers)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Error proxying chunk: %s", e)
        raise HTTPException(status_code=502, detail=f"Chunk proxy error: {str(e)}")


@app.get("/api/proxy/image")
async def proxy_image(url: str = Query(...)):
    """Proxies artwork image with full CORS headers so frontend canvas can extract color palette without taint."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid image URL")
    try:
        status_code, content, content_type = await stream_proxy.fetch_bytes(url, timeout=10.0)
        if status_code != 200:
            raise HTTPException(status_code=status_code, detail="Failed to fetch image from CDN")
        return Response(
            content=content,
            media_type=content_type,
            headers={
                "Cache-Control": "public, max-age=86400, immutable",
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, OPTIONS",
                "Access-Control-Allow-Headers": "*",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("Error proxying image %s: %s", url[:80], e)
        raise HTTPException(status_code=502, detail=f"Image proxy error: {str(e)}")


@app.post("/api/mildwave/recommend")
async def generate_mildwave(body: MildWaveRequest):
    try:
        tracks = await mildwave_engine.generate_wave(
            current_track_id=body.current_track_id,
            liked_track_ids=body.liked_track_ids,
            history_track_ids=body.history_track_ids,
            style_preset=body.style_preset or "aura",
            limit=body.limit or 20,
        )
        return {
            "style_preset": body.style_preset,
            "count": len(tracks),
            "tracks": tracks,
        }
    except Exception as e:
        logger.error("MildWave recommendation error: %s", e)
        raise HTTPException(status_code=500, detail=f"MildWave generation error: {str(e)}")
