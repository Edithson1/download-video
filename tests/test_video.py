import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import imageio_ffmpeg
from yt_dlp.networking.exceptions import RequestError

from media_worker import SafeRedirect, limited_format, mp4_movie_duration, validate_media_url
from video_service import VideoError, media_times, parse_share_link, requested_interval, transcode


class LinkTests(unittest.TestCase):
    def test_recognizes_public_share_links(self):
        examples = {
            "https://youtu.be/aqz-KE-bpKQ?si=tracking": ("youtube", "https://www.youtube.com/watch?v=aqz-KE-bpKQ"),
            "https://vm.tiktok.com/ZTR45GpSF/": ("tiktok", "https://vm.tiktok.com/ZTR45GpSF/"),
            "https://www.instagram.com/reel/Chunk8-jurw/?igsh=tracking": ("instagram", "https://www.instagram.com/reel/Chunk8-jurw/"),
            "https://x.com/test/status/123456/video/2?s=20": ("x", "https://x.com/i/web/status/123456/video/2"),
            "https://www.facebook.com/share/r/Example123/": ("facebook", "https://www.facebook.com/share/r/Example123/"),
        }
        for url, expected in examples.items():
            with self.subTest(url=url):
                result = parse_share_link(url)
                self.assertEqual((result.platform, result.url), expected)

    def test_rejects_urls_outside_public_video_paths(self):
        for url in (
            "file:///example.mp4", "http://www.youtube.com/watch?v=aqz-KE-bpKQ",
            "https://127.0.0.1/media", "https://www.youtube.com.example.org/watch?v=aqz-KE-bpKQ",
            "https://www.youtube.com@example.org/watch?v=aqz-KE-bpKQ",
            "https://www.youtube.com/redirect?q=https://example.org",
        ):
            with self.subTest(url=url), self.assertRaises(VideoError):
                parse_share_link(url)

    def test_applies_same_https_policy_to_redirects(self):
        validate_media_url("https://video.twimg.com/example.mp4")
        for url in ("https://cdninstagram.com.example.org/media", "http://video.twimg.com/example.mp4"):
            with self.subTest(url=url), self.assertRaises(RequestError):
                SafeRedirect().redirect_request(None, None, 302, "", {}, url)


class MediaTests(unittest.TestCase):
    def test_selects_unmarked_tiktok_video_when_available(self):
        formats = [
            {"format_id": "download", "format_note": "watermarked", "width": 720, "height": 1280,
             "ext": "mp4", "protocol": "https", "url": "https://example.tiktokcdn.com/logo/video.mp4"},
            {"format_id": "play_addr", "width": 360, "height": 640, "ext": "mp4",
             "protocol": "https", "url": "https://example.tiktokcdn.com/play/video.mp4"},
        ]
        chosen, _ = limited_format(formats, 10, "tiktok")
        self.assertEqual(chosen["format_id"], "play_addr")

    def test_validates_and_bounds_timestamps(self):
        self.assertEqual(requested_interval({"start": 0.1, "end": 180.1}), (0.1, 180.1))
        for start, end in ((3, 2), (-1, 3), (1, 182), (True, 5), (1, float("inf"))):
            with self.subTest(start=start, end=end), self.assertRaises(VideoError):
                requested_interval({"start": start, "end": end})
        reported, times = media_times({"duration": 90, "section_start": 10, "section_end": 30}, (1, 3), True)
        self.assertEqual((reported, times), (20, (11, 13)))

    def test_generates_a_new_mp4_with_the_requested_duration(self):
        with TemporaryDirectory(prefix="recorte-test-") as directory:
            path = Path(directory)
            subprocess.run([
                imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin",
                "-f", "lavfi", "-i", "testsrc2=size=160x96:rate=30:duration=4",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
                "-metadata", "comment=source-only-metadata", "-c:v", "libx264", "-c:a", "aac",
                "-f", "mp4", str(path / "video.source"),
            ], check=True, timeout=15)
            output, size = transcode(path, {"separate_audio": False, "interval": (1, 2.5)})
            data = output.read_bytes()
            self.assertEqual(len(data), size)
            self.assertEqual(data[4:8], b"ftyp")
            self.assertAlmostEqual(mp4_movie_duration(data), 1.5, delta=0.04)
            self.assertNotIn(b"source-only-metadata", data)

    def test_refuses_to_export_a_nonvideo_file(self):
        with TemporaryDirectory(prefix="recorte-test-") as directory:
            path = Path(directory)
            (path / "video.source").write_bytes(b"Not a video file.")
            with self.assertRaises(VideoError) as failure:
                transcode(path, {"separate_audio": False, "interval": (0, 2)})
            self.assertEqual(failure.exception.code, "invalid_media")
