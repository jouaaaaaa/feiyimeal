import hashlib
import json
from pathlib import Path
import re
from shutil import copyfile
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import app
from test_platform import Api


class ReleaseAssets(Api):
    # Don't collect the base class test cases a second time.
    def test_voice_release_rejects_stale_audio(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ["data/mascot-voice.json", "data/mascot-voice.sha256", "web/mascot-voice.js",
                         *("web" + url for url in app.MASCOT_VOICES)]:
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                copyfile(app.ROOT / name, root / name)
            app.verify_mascot_voice_pack(root)
            (root / "web/assets/voice/voiceOn.mp3").write_bytes(b"old voice")
            with self.assertRaises(ValueError):
                app.verify_mascot_voice_pack(root)

    def test_mascot_voices_have_versioned_urls_and_range_support(self):
        with urlopen(self.base + "/mascot-voice.js") as reply:
            voices = json.loads(reply.read().decode().split("export default ")[1].rstrip(";\n"))
        self.assertIn("chapter-map", voices)
        self.assertIn("voiceOn", voices)
        for key, (text, revision) in voices.items():
            with self.subTest(key=key):
                self.assertTrue(text)
                url = f"{self.base}/assets/voice/{key}.mp3?v={revision[:12]}"
                with urlopen(url) as reply:
                    self.assertEqual(reply.headers["Content-Type"], "audio/mpeg")
                    self.assertEqual(hashlib.sha256(reply.read()).hexdigest(), revision)
        with urlopen(Request(url, method="HEAD")) as reply:
            self.assertEqual(reply.headers["Accept-Ranges"], "bytes")
            self.assertEqual(reply.read(), b"")
        with urlopen(Request(url, headers={"Range": "bytes=0-2"})) as reply:
            self.assertEqual(reply.status, 206)
            self.assertEqual(reply.read(), b"ID3")
        self.status(404, "/assets/voice/unknown.mp3")
        self.status(404, "/assets/voiceOn.mp3")

    def test_mascot_poses_have_public_loops_and_static_alternatives(self):
        with urlopen(self.base + "/dragon-guide.css") as response:
            css = response.read().decode()
        paths = set(re.findall(r"/assets/dragon-[a-z]+\.gif", css))
        self.assertIn("/assets/dragon-listen.gif", paths)
        for path in paths:
            with self.subTest(path=path):
                still = path[:-4] + ".webp"
                self.assertIn(still, css)
                with urlopen(self.base + path) as response:
                    self.assertEqual(response.headers["Content-Type"], "image/gif")
                    self.assertIn(b"NETSCAPE2.0", response.read())
                with urlopen(self.base + still) as response:
                    self.assertEqual(response.headers["Content-Type"], "image/webp")
        self.status(404, "/assets/dragon-notpublic.gif")

    def test_ui_assets_are_served_without_preview_content(self):
        with urlopen(self.base + "/") as response:
            shell = response.read().decode("utf-8")
        for forbidden in ("preview-scroll.js", "noindex,nofollow", "设计预览"):
            self.assertNotIn(forbidden, shell)
        self.assertIn("/travel-ledger.css", shell)
        self.assertIn("/avatar-picker.css", shell)
        for path, media in [
            ("/assets/dragon-compass.gif", "image/gif"),
            ("/assets/heritage-mist-ridges.svg", "image/svg+xml"),
            ("/assets/mascot-life-welcome-still.webp", "image/webp"),
            ("/assets/paper-room-map.webp", "image/webp"),
            ("/expokit-home.js", "text/javascript"),
            ("/ledger-poster.js", "text/javascript"),
        ]:
            with urlopen(self.base + path) as response:
                self.assertTrue(response.headers["Content-Type"].startswith(media))
        for path in ("/preview-scroll.js", "/preview-data/catalog.json", "/layout-comparison.html"):
            self.status(404, path)


for key in vars(Api):
    if key.startswith("test_"):
        setattr(ReleaseAssets, key, None)
del Api
