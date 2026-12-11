import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

import nodejs_wheel
from yt_dlp import YoutubeDL
from yt_dlp.networking import Request
from yt_dlp.networking._urllib import RedirectHandler, UrllibRH
from yt_dlp.networking.exceptions import RequestError
from yt_dlp.utils import DownloadError

from video_service import MAX_SOURCE_BYTES, PLATFORM_NAMES, VideoError, media_times, parse_share_link


# The downloader and all redirects use this list, including HLS segments and keys.
MEDIA_HOSTS = (
    "youtube.com", "youtu.be", "youtubei.googleapis.com", "googlevideo.com", "ytimg.com",
    "tiktok.com", "tiktokv.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com",
    "byteoversea.com", "ibytedtos.com", "muscdn.com",
    "instagram.com", "cdninstagram.com", "facebook.com", "fb.watch", "fbcdn.net", "fbsbx.com",
    "x.com", "twitter.com", "twimg.com", "t.co",
)
EXTRACTORS = {
    "youtube": ["youtube:clip", "youtube"],
    "tiktok": ["tiktok"],
    "instagram": ["instagram"],
    "x": ["twitter"],
    "facebook": ["facebook:reel", "facebook"],
}
NATIVE_PROTOCOLS = {"https", "m3u8_native", "http_dash_segments"}
VIDEO_EXTENSIONS = {"mp4", "m4v", "ts", "webm"}
AUDIO_EXTENSIONS = {"m4a", "mp4", "aac", "webm"}
PROBE_BYTES = 1024 * 1024


def validate_media_url(url):
    try:
        parts = urlsplit(url)
        host = parts.hostname or ""
        allowed = (
            parts.scheme == "https" and parts.username is None and parts.password is None
            and parts.port in (None, 443) and not re.search(r"[\x00-\x20\x7f\\]", url)
            and any(host == root or host.endswith(f".{root}") for root in MEDIA_HOSTS)
        )
    except (TypeError, ValueError):
        allowed = False
    if not allowed:
        raise RequestError("Media URL outside the allowed HTTPS hosts")


class SafeRedirect(RedirectHandler):
    handler_order = RedirectHandler.handler_order - 1

    def redirect_request(self, request, fp, code, msg, headers, newurl):
        validate_media_url(newurl)
        return super().redirect_request(request, fp, code, msg, headers, newurl)


class SafeUrllibRH(UrllibRH):
    def _create_instance(self, proxies, cookiejar, legacy_ssl_support=None):
        opener = super()._create_instance({}, cookiejar, legacy_ssl_support)
        opener.add_handler(SafeRedirect())
        return opener

    def _send(self, request):
        validate_media_url(request.url)
        return super()._send(request)


class SafeDownloader(YoutubeDL):
    def build_request_director(self, handlers, preferences=None):
        return super().build_request_director([SafeUrllibRH])


def node_executable():
    root = Path(nodejs_wheel.__file__).parent
    return str(root / ("node.exe" if os.name == "nt" else "bin/node"))


def mp4_movie_duration(data):
    # A ranged response can start inside mdat. Find the moov box in either
    # range and validate the bounds of its movie header before reading it.
    cursor = 4
    while (tag := data.find(b"moov", cursor)) >= 0:
        cursor = tag + 4
        length = int.from_bytes(data[tag - 4:tag], "big")
        if length == 1 and cursor + 8 <= len(data):
            length = int.from_bytes(data[cursor:cursor + 8], "big")
            cursor += 8
        limit = min(len(data), tag - 4 + length)
        child = cursor
        while child + 8 <= limit:
            size = int.from_bytes(data[child:child + 4], "big")
            if size < 8:
                break
            body = child + 8
            if data[child + 4:body] == b"mvhd" and body + 32 <= limit and size >= 40:
                version = data[body]
                if version not in (0, 1):
                    break
                rate_at = body + (12 if version == 0 else 20)
                scale = int.from_bytes(data[rate_at:rate_at + 4], "big")
                ticks_at = rate_at + 4
                ticks = int.from_bytes(data[ticks_at:ticks_at + (4 if version == 0 else 8)], "big")
                if scale and 0 < ticks / scale <= 1_000_000:
                    return round(ticks / scale, 3)
            child += size
    return None


def probe_duration(downloader, info):
    formats = [
        fmt for fmt in info.get("formats") or [info]
        if fmt.get("protocol") == "https" and fmt.get("ext") in {"mp4", "m4v"}
        and fmt.get("vcodec") != "none" and not fmt.get("has_drm") and fmt.get("url")
    ]
    # Prefer progressive MP4; fragments often have a zero duration in moov.
    formats.sort(key=lambda fmt: fmt.get("acodec") == "none")
    for fmt in formats[:2]:
        headers = {
            **(info.get("http_headers") or {}), **(fmt.get("http_headers") or {}),
            "Accept-Encoding": "identity",
        }
        try:
            for interval in (f"bytes=0-{PROBE_BYTES - 1}", f"bytes=-{PROBE_BYTES}"):
                with downloader.urlopen(Request(fmt["url"], headers={**headers, "Range": interval})) as response:
                    duration = mp4_movie_duration(response.read(PROBE_BYTES))
                    if duration:
                        return duration
        except RequestError:
            continue
    return None


def limited_format(formats, duration, platform):
    eligible = []
    for fmt in formats:
        if fmt.get("protocol") not in NATIVE_PROTOCOLS or not fmt.get("url") or fmt.get("has_drm"):
            continue
        try:
            validate_media_url(fmt["url"])
        except RequestError:
            continue
        size = fmt.get("filesize") or fmt.get("filesize_approx") or 0
        if size <= MAX_SOURCE_BYTES:
            eligible.append(fmt)

    videos = [
        fmt for fmt in eligible
        if fmt.get("ext") in VIDEO_EXTENSIONS and fmt.get("vcodec") != "none"
        and max(fmt.get("width") or 0, fmt.get("height") or 0) <= 1920
    ]
    audio_formats = [
        fmt for fmt in eligible
        if fmt.get("ext") in AUDIO_EXTENSIONS and fmt.get("vcodec") == "none"
        and fmt.get("acodec") != "none"
    ]
    if not videos:
        raise VideoError("no_format", "La red no entregó un formato de video disponible dentro del límite.", 422)

    def video_rank(fmt):
        tracks = fmt.get("format_note") or ""
        marked = platform == "tiktok" and (
            "watermarked" in tracks.lower() or fmt.get("format_id") == "download"
            or "/logo/" in fmt["url"] or "watermark=1" in fmt["url"]
        )
        width = fmt.get("width") or fmt.get("height") or 0
        height = fmt.get("height") or width
        estimated = (fmt.get("tbr") or 0) * duration * 125
        size = fmt.get("filesize") or fmt.get("filesize_approx") or estimated
        return (
            not marked, size <= MAX_SOURCE_BYTES, fmt.get("acodec") != "none",
            min(width, height) <= 720, min(width, height, 720),
            fmt.get("protocol") == "https", fmt.get("ext") == "mp4",
        )

    video = max(videos, key=video_rank)
    audio = None
    if video.get("acodec") == "none" and audio_formats:
        audio = max(audio_formats, key=lambda fmt: (
            fmt.get("ext") in {"m4a", "mp4"}, fmt.get("protocol") == "https", fmt.get("abr") or 0,
        ))
    return video, audio


def get_public_info(downloader, link):
    if link.short:
        with downloader.urlopen(Request(link.url)) as response:
            try:
                resolved = parse_share_link(response.url)
            except VideoError:
                raise VideoError(
                    "unavailable", "El enlace corto no abrió un video público. Copia un enlace nuevo desde la publicación.", 422,
                ) from None
        if resolved.platform != link.platform or resolved.short:
            raise VideoError("unavailable", "El enlace no abrió un video en esa plataforma.", 422)
        link = resolved

    info = downloader.extract_info(link.url, download=False)
    while info and info.get("_type") in {"playlist", "multi_video"}:
        info = next((entry for entry in info.get("entries", []) if entry), None)
    if not info or info.get("availability") in {"private", "premium_only", "subscriber_only", "needs_auth"}:
        raise VideoError("unavailable", "La publicación no está disponible como video público.", 422)
    return info


def extract(args):
    link = parse_share_link(args["url"])
    directory = Path(args["directory"])
    prior_bytes = 0

    def enforce_size(stats):
        current_bytes = max(stats.get("downloaded_bytes") or 0, stats.get("total_bytes") or 0)
        if current_bytes + prior_bytes > MAX_SOURCE_BYTES:
            raise VideoError("source_size", "El archivo de origen supera el límite de 160 MB.", 422)

    options = {
        "allowed_extractors": EXTRACTORS[link.platform],
        "quiet": True, "no_warnings": True, "noprogress": True, "cachedir": False,
        "playlist_items": "1", "noplaylist": True, "ignore_no_formats_error": True,
        "socket_timeout": 9, "retries": 0, "extractor_retries": 0, "fragment_retries": 1,
        "skip_unavailable_fragments": False, "max_filesize": MAX_SOURCE_BYTES,
        "hls_prefer_native": True, "fixup": "never", "proxy": "",
        "ffmpeg_location": str(directory / "disabled-during-network-access"),
        "js_runtimes": {"node": {"path": node_executable()}}, "remote_components": set(),
        "progress_hooks": [enforce_size],
    }
    with SafeDownloader(options) as downloader:
        info = get_public_info(downloader, link)
        if not info.get("duration") and not info.get("is_live"):
            info["duration"] = probe_duration(downloader, info)
        duration, interval = media_times(info, args.get("interval"), args["download"])
        title = re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", info.get("title") or "")
        result = {
            "title": title.strip()[:180] or f"Video de {PLATFORM_NAMES[link.platform]}",
            "duration": duration,
            "platform": PLATFORM_NAMES[link.platform],
        }
        if not args["download"]:
            return result

        video, audio = limited_format(info.get("formats") or [info], info["duration"], link.platform)
        for name, fmt in (("video.source", video), ("audio.source", audio)):
            if fmt is None:
                continue
            target = directory / name
            source = {
                **fmt, "id": info["id"], "extractor_key": info["extractor_key"],
                "http_headers": {**(info.get("http_headers") or {}), **(fmt.get("http_headers") or {})},
            }
            finished, _ = downloader.dl(str(target), source)
            if not finished or not target.is_file():
                raise VideoError("unavailable", "La plataforma no entregó el archivo de video completo.", 422)
            prior_bytes += target.stat().st_size
            if prior_bytes > MAX_SOURCE_BYTES:
                raise VideoError("source_size", "El archivo de origen supera el límite de 160 MB.", 422)
        return {**result, "interval": interval, "separate_audio": audio is not None}


def main():
    try:
        result = extract(json.load(sys.stdin))
        response = {"ok": True, "data": result}
    except (DownloadError, RequestError):
        response = {
            "ok": False, "error": "unavailable", "status": 422,
            "message": "La plataforma no entregó un video público accesible desde este servidor.",
        }
    except VideoError as error:
        response = {"ok": False, "error": error.code, "status": error.status, "message": str(error)}
    print(json.dumps(response, ensure_ascii=True))


if __name__ == "__main__":
    main()
