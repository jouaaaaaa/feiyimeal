"""Opt-in UI regression: XUNWEI_MASCOT_BROWSER=/path/to/chromium python -m unittest discover -s tests -p test_mascot_browser.py
Requires Python Playwright. No live accounts, providers or production services are used.
"""
import os
import tempfile
import unittest
from pathlib import Path
from threading import Thread
from unittest.mock import patch

import app

BROWSER = os.environ.get("XUNWEI_MASCOT_BROWSER")


@unittest.skipUnless(BROWSER, "set XUNWEI_MASCOT_BROWSER to a Chromium executable")
class MascotBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        data = patch.object(app, "DATA_DIR", Path(tmp.name))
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
        cls.origin = "http://127.0.0.1:" + str(server.server_port)
        api = sync_playwright().start()
        cls.addClassCleanup(api.stop)
        cls.browser = api.chromium.launch(executable_path=BROWSER, args=["--disable-dev-shm-usage"])
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)
        self.page.route("https://**/*", lambda route: route.abort())
        self.toggle = self.page.locator(".xw-bar [data-act=transform]")

    def visit(self):
        self.page.goto(self.origin, wait_until="domcontentloaded")
        self.page.locator(".xw-img").evaluate("img => img.decode()")
        self.page.wait_for_selector(".showcase-primary")

    def selected(self, key):
        self.page.locator(f'.xw-form[data-form="{key}"]').wait_for(state="attached")

    def test_rapid_switch_has_one_decoded_character_and_stable_height_every_frame(self):
        self.visit()
        self.page.evaluate("""() => {
          const original = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = async function() {
            await new Promise(done => setTimeout(done, 150));
            return original.call(this);
          };
        }""")
        frames = self.toggle.evaluate("""async btn => {
          const mascot = btn.closest('.xw-mascot'), h = mascot.offsetHeight;
          const bad = [], forms = new Set();
          for (const delay of [0, 20, 35, 235, 245]) setTimeout(() => btn.click(), delay);
          const start = performance.now();
          while (performance.now() - start < 740) {
            await new Promise(requestAnimationFrame);
            const visible = [...mascot.querySelectorAll('.xw-img')].filter(i =>
              i.checkVisibility({opacityProperty:true, visibilityProperty:true}) && i.offsetHeight && i.naturalWidth);
            if (visible.length !== 1 || h !== mascot.offsetHeight) bad.push([visible.length,mascot.offsetHeight]);
            if (visible[0]) forms.add(visible[0].parentElement.dataset.form);
          }
          return {bad, forms:[...forms]};
        }""")
        self.assertEqual(frames["bad"], [])
        self.assertEqual(frames["forms"], ["chibi", "fairy"])
        self.selected("fairy")

    def test_failed_target_keeps_current_guide_and_chat_and_can_retry(self):
        self.visit()
        self.page.route("**/mascot-fairy.webp", lambda route: route.abort())
        self.toggle.click()
        self.page.get_by_text("这套装扮还没准备好，再试一次吧。").wait_for()
        self.selected("chibi")
        self.assertEqual(self.page.locator(".xw-img:visible").count(), 1)
        self.page.locator("[data-act=chat]").click()
        self.assertTrue(self.page.locator("dialog.xw-chat").is_visible())
        self.page.locator(".xw-chat-close").click()
        self.page.unroute("**/mascot-fairy.webp")
        self.toggle.click()
        self.selected("fairy")

    def test_route_defaults_manual_choice_and_mobile_compact_account(self):
        self.visit()
        self.page.locator("header [data-nav=map]").click()
        self.selected("fairy")
        self.page.locator("[data-act=greet]").click()
        self.page.get_by_text("想从哪座城出发？点地图上的味道，咱们一起串条路线。").wait_for()
        self.toggle.click()
        self.selected("chibi")
        self.page.goto(self.origin + "/#atlas")
        self.selected("chibi")
        self.page.reload()
        self.selected("chibi")
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.origin + "/#login")
        self.page.locator(".xw-min").wait_for()
        self.assertFalse(self.page.locator(".xw-sprite").is_visible())
        self.page.locator(".xw-min").click()
        self.page.locator(".xw-sprite").wait_for()
        self.assertTrue(self.toggle.is_visible())
        self.page.locator("[data-act=min]").click()
        self.page.goto(self.origin + "/#guess")
        self.page.locator(".xw-min").wait_for()
        self.assertFalse(self.page.locator("dialog.xw-chat").is_visible())

    def test_os_and_appearance_switch_disable_motion_without_hiding_form(self):
        self.visit()
        self.page.emulate_media(reduced_motion="reduce")
        self.toggle.click()
        self.selected("fairy")
        def motions():
            return self.page.locator(".xw-float").evaluate("el => el.getAnimations({subtree:true}).length")
        self.assertEqual(motions(), 0)
        self.page.emulate_media(reduced_motion="no-preference")
        self.page.locator("#appearance-menu summary").click()
        self.page.locator("#bg-motion-input").uncheck()
        self.page.locator("#appearance-menu summary").click()
        self.toggle.click()
        self.selected("chibi")
        self.assertEqual(motions(), 0)
        self.assertEqual(self.page.locator(".xw-img:visible").count(), 1)
        self.page.locator("#appearance-menu summary").click()
        self.page.locator("#bg-motion-input").check()
        self.assertGreater(motions(), 0)
