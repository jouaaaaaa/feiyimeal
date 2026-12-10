from urllib.error import HTTPError
from urllib.request import urlopen
from test_platform import Api


class ReleaseAssets(Api):
    # Don't collect the base class test cases a second time.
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
        ]:
            with urlopen(self.base + path) as response:
                self.assertTrue(response.headers["Content-Type"].startswith(media))
        for path in ("/preview-scroll.js", "/preview-data/catalog.json", "/layout-comparison.html"):
            self.status(404, path)


for key in vars(Api):
    if key.startswith("test_"):
        setattr(ReleaseAssets, key, None)
del Api
