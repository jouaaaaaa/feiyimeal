"""Run with Playwright and XUNWEI_PLAYER_BROWSER pointing to Chrome or Chromium."""
import os
import tempfile
import unittest
from pathlib import Path
from threading import Thread
from unittest.mock import patch

import app

BROWSER = os.environ.get("XUNWEI_PLAYER_BROWSER")


@unittest.skipUnless(BROWSER, "set XUNWEI_PLAYER_BROWSER to a Chromium executable")
class DanmakuPlayerBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright

        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        data = patch.object(app, "DATA_DIR", Path(temp.name))
        data.start()
        cls.addClassCleanup(data.stop)
        app.initialize()

        class Quiet(app.Handler):
            def log_message(self, *args):
                pass

        server = app.Server(("127.0.0.1", 0), Quiet)
        cls.addClassCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.origin = f"http://127.0.0.1:{server.server_port}"
        api = sync_playwright().start()
        cls.addClassCleanup(api.stop)
        cls.browser = api.chromium.launch(executable_path=BROWSER)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        def add_local_video(route):
            catalog = route.fetch().json()
            dish = next(d for d in catalog["dishes"] if d["id"] == "luosifen")
            dish.setdefault("archive", {})["videoUrl"] = "/assets/home-cinema-wide-v2.mp4"
            route.fulfill(json=catalog)

        page = self.page = self.browser.new_page(
            viewport={"width": 375, "height": 812}, is_mobile=True, has_touch=True)
        self.addCleanup(page.close)
        page.route("https://**/*", lambda route: route.abort())
        page.route("**/api/analytics", lambda route: route.fulfill(json={"ok": True}))
        page.route("**/api/catalog?compact=1", add_local_video)
        page.goto(self.origin + "/#dish/luosifen")
        self.player = page.locator("[data-ay-player]")
        self.full = self.player.locator("[data-fullscreen]")
        self.player.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")

    def assert_full(self):
        self.page.locator('[data-fullscreen][aria-pressed="true"]').wait_for()
        self.assertTrue(self.player.evaluate("""el => {
            const r = el.getBoundingClientRect();
            return r.x === 0 && r.y === 0 && r.width === innerWidth && r.height === innerHeight;
        }"""))
        self.assertTrue(self.player.locator("[data-dm-input]").is_visible())
        self.assertEqual(self.full.get_attribute("aria-label"), "退出全屏")

    def test_native_fullscreen_and_browser_exit(self):
        self.full.tap()
        self.assert_full()
        self.assertTrue(self.player.evaluate("el => document.fullscreenElement === el"))
        self.page.evaluate("document.exitFullscreen()")
        self.page.locator('[data-fullscreen][aria-pressed="false"]').wait_for()
        self.assertEqual(self.full.get_attribute("aria-label"), "全屏")

    def test_fullscreen_touch_seek_play_and_send(self):
        video = self.player.locator("video.ay-video")
        self.page.locator("[data-time-duration]").filter(has_not_text="/ 00:00").wait_for()
        self.full.tap()
        self.assert_full()
        self.player.locator("[data-progress-wrap]").tap()
        self.assertAlmostEqual(video.evaluate("el => el.currentTime / el.duration"), .5, delta=.02)
        self.player.locator("[data-toggle-play]").tap()
        self.player.locator("[data-dm-input]").fill("全屏发送测试")
        self.player.locator("[data-dm-send]").tap()
        comment = self.player.locator(".ay-dm-item.is-self")
        comment.wait_for()
        self.assertEqual(comment.text_content(), "全屏发送测试")
        self.assertTrue(video.evaluate("""el => {
            const comment = el.parentNode.querySelector('.ay-dm-item.is-self').getBoundingClientRect();
            const top = (el.clientHeight - el.clientWidth * el.videoHeight / el.videoWidth) / 2;
            return comment.y >= top && !el.paused;
        }"""))
        self.full.tap()
        self.assertFalse(video.evaluate("el => el.paused"))

    def test_prefixed_fullscreen_without_promises(self):
        self.player.evaluate("""el => {
            el.requestFullscreen = undefined;
            const change = value => {
                Object.defineProperty(document, 'webkitFullscreenElement', {value, configurable:true});
                document.dispatchEvent(new Event('webkitfullscreenchange'));
            };
            el.webkitRequestFullscreen = () => change(el);
            document.webkitExitFullscreen = () => change(null);
        }""")
        self.full.tap()
        self.assertEqual(self.full.get_attribute("aria-pressed"), "true")
        self.assertTrue(self.player.evaluate("el => document.webkitFullscreenElement === el"))
        self.full.tap()
        self.assertEqual(self.full.get_attribute("aria-pressed"), "false")

    def test_missing_api_rotation_and_exit_keep_video_and_draft(self):
        self.player.evaluate("""el => {
            el.requestFullscreen = el.webkitRequestFullscreen = undefined;
            window.originalVideo = el.querySelector('video');
        }""")
        self.player.locator("[data-dm-input]").fill("测试弹幕")
        self.full.tap()
        self.assert_full()
        self.page.set_viewport_size({"width": 812, "height": 375})
        self.page.wait_for_selector(".ay-player.is-webfull:not(.is-compact)")
        self.assert_full()
        self.full.tap()
        self.page.locator(".ay-player.is-fullscreen").wait_for(state="detached")
        self.assertTrue(self.player.evaluate("el => el.querySelector('video') === window.originalVideo"))
        self.assertEqual(self.player.locator("[data-dm-input]").input_value(), "测试弹幕")
        self.assertNotEqual(self.page.evaluate("getComputedStyle(document.documentElement).overflowY"), "hidden")

    def test_rejected_request_esc_and_route_cleanup(self):
        self.player.evaluate("el => el.requestFullscreen = () => Promise.reject(new TypeError())")
        self.full.tap()
        self.assert_full()
        self.page.keyboard.press("Escape")
        self.assertEqual(self.full.get_attribute("aria-pressed"), "false")
        self.full.tap()
        self.assert_full()
        self.page.goto(self.origin + "/#atlas")
        self.player.wait_for(state="detached")
        self.assertNotEqual(self.page.evaluate("getComputedStyle(document.documentElement).overflowY"), "hidden")

    def test_small_screen_keeps_controls_and_settings_reachable(self):
        self.page.set_viewport_size({"width": 320, "height": 568})
        play = self.player.locator("[data-toggle-play]").bounding_box()
        full = self.full.bounding_box()
        self.assertAlmostEqual(play["y"], full["y"], delta=1)
        self.assertLessEqual(full["x"] + full["width"], 320)
        self.player.locator('[data-pop-btn="dm-style"]').tap()
        menu = self.player.locator('[data-pop="dm-style"]')
        self.assertGreaterEqual(menu.bounding_box()["y"], self.player.bounding_box()["y"])
        swatch = menu.locator("[data-dm-color]").first
        swatch.tap()
        self.assertEqual(swatch.get_attribute("aria-pressed"), "true")

    def test_editor_preview_fits_phone_and_exits_fullscreen(self):
        self.page.set_viewport_size({"width": 320, "height": 568})
        response = self.page.request.post(self.origin + "/api/register", data={
            "username": "video_preview", "password": "local-test-password",
        })
        self.assertTrue(response.ok)
        self.page.goto(self.origin + "/#contribute?new=1")
        self.page.reload()
        self.page.locator('[name="videoUrl"]').fill("/assets/home-cinema-tall-v2.mp4")
        self.page.locator("[data-preview-video]").tap()
        self.assertLessEqual(self.full.evaluate("el => el.getBoundingClientRect().right"), 320)
        self.full.tap()
        self.assert_full()
        self.full.tap()
        self.page.locator(".ay-player.is-fullscreen").wait_for(state="detached")
        self.assertTrue(self.player.locator("[data-dm-input]").is_disabled())
