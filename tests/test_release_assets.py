import re
from urllib.error import HTTPError
from urllib.request import urlopen
from test_platform import Api


class ReleaseAssets(Api):
    # Don't collect the base class test cases a second time.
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
