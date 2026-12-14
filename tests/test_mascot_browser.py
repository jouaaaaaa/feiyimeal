"""Opt-in UI regression: XUNWEI_MASCOT_BROWSER=/path/to/chromium python -m unittest discover -s tests -p test_mascot_browser.py
Requires Python Playwright. No live accounts, providers or production services are used.
"""
import json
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
        cls.lines = json.loads((app.ROOT / "data/mascot-voice.json").read_text(encoding="utf-8"))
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
        self.page.wait_for_selector(".cab-intro [data-dragon]")
        self.page.locator(".xw-min").click()

    def selected(self, key):
        self.page.locator(f'.xw-form[data-form="{key}"]').wait_for(state="attached")

    def test_inline_poses_follow_page_focus_and_motion_preferences(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.origin + "/#login")
        chibi = self.page.locator(".folio-chibi")
        background = "el => getComputedStyle(el).backgroundImage"
        self.assertIn("dragon-welcome.gif", chibi.evaluate(background))
        self.page.locator("#account-password").focus()
        self.assertIn("dragon-shy.gif", chibi.evaluate(background))
        self.page.emulate_media(reduced_motion="reduce")
        self.assertIn("dragon-shy.webp", chibi.evaluate(background))
        self.page.emulate_media(reduced_motion="no-preference")
        self.page.locator("#appearance-menu summary").click()
        self.page.locator("#bg-motion-input").uncheck()
        self.assertIn("dragon-welcome.webp", chibi.evaluate(background))
        self.page.locator("#bg-motion-input").check()
        self.assertIn("dragon-welcome.gif", chibi.evaluate(background))
        self.page.locator("#appearance-menu summary").click()
        for route, pose in [("map", "compass"), ("atlas", "book"), ("fun", "hop"),
                            ("kitchen", "wok"), ("guess", "guess"), ("cards", "foil"),
                            ("account", "heart"), ("coverage", "compass"), ("contribute", "stamp")]:
            with self.subTest(route=route):
                self.page.goto(self.origin + "/#" + route)
                art = self.page.locator(f'#main [data-dragon="{pose}"]:visible').first
                self.assertIn(f"dragon-{pose}.gif", art.evaluate(background))
                self.assertGreaterEqual(art.bounding_box()["width"], 60)
                self.assertEqual(art.get_attribute("aria-hidden"), "true")
                self.assertEqual(art.evaluate("el => getComputedStyle(el).pointerEvents"), "none")
                self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def test_review_pose_follows_edit_save_and_delete(self):
        response = self.page.request.post(self.origin + "/api/register", data={
            "username": "mascot_reviewer", "password": "local-test-password",
        })
        self.assertTrue(response.ok)
        self.page.goto(self.origin + "/#dish/luosifen")
        self.page.locator("[data-review-jump]").click()
        form = self.page.locator(".review-form")
        guide = self.page.locator(".review-heading [data-dragon]")
        form.locator('[name=rating][value="5"]').check()
        self.assertEqual(guide.get_attribute("data-dragon"), "heart")
        form.locator("textarea").fill("酸笋和汤头很搭。")
        self.assertEqual(guide.get_attribute("data-dragon"), "stamp")
        form.locator("[type=submit]").click()
        self.page.locator(".review-list").get_by_text("酸笋和汤头很搭。").wait_for()
        self.assertEqual(guide.get_attribute("data-dragon"), "letter")
        form.locator("[data-delete-review]").click()
        self.page.locator('dialog[open] [value="confirm"]').click()
        form.get_by_role("button", name="发表评价").wait_for()
        self.assertEqual(guide.get_attribute("data-dragon"), "listen")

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
        self.page.get_by_text(self.lines["morphFail"], exact=True).wait_for()
        self.selected("chibi")
        self.assertEqual(self.page.locator(".xw-img:visible").count(), 1)
        self.page.locator("[data-act=chat]").click()
        self.assertTrue(self.page.locator("dialog.xw-chat").is_visible())
        self.page.locator(".xw-chat-close").click()
        self.page.unroute("**/mascot-fairy.webp")
        self.toggle.click()
        self.selected("fairy")

    def test_mobile_voice_plays_mutes_and_stops_when_collapsed(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.add_init_script("""window.clips = [];
            window.Audio = class extends Audio {
              // Preloading creates Audio instances too. Track actual playback attempts.
              play() {
                window.clips.push(this);
                return super.play();
              }
            };""")
        self.page.goto(self.origin + "/#map")
        self.assertEqual(self.page.evaluate("clips.length"), 0)
        self.page.locator(".xw-min").click()
        def playing(key):
            self.assertIn(f"/assets/voice/{key}.mp3?v=", self.page.evaluate("clips.at(-1).src"))
            self.assertTrue(self.page.evaluate("""async () => {
              const audio = clips.at(-1);
              if (audio.currentTime > 0) return !audio.paused;
              return new Promise(resolve => {
                audio.ontimeupdate = () => resolve(audio.currentTime > 0 && !audio.paused);
                setTimeout(() => resolve(false), 4000);
              });
            }"""))
        playing("chapter-map")
        button = self.page.get_by_role("button", name="笼笼语音")
        button.click()
        self.assertTrue(self.page.evaluate("clips[0].paused"))
        self.page.reload()
        self.page.locator(".xw-min").click()
        self.assertEqual(button.get_attribute("aria-pressed"), "false")
        self.assertEqual(self.page.evaluate("clips.length"), 0)
        self.page.locator(".xw-bubble.is-show").wait_for()
        button.click()
        playing("voiceOn")
        self.page.locator("[data-act=min]").click()
        self.assertTrue(self.page.evaluate("clips.at(-1).paused"))

    def test_route_defaults_manual_choice_and_mobile_compact_account(self):
        self.visit()
        self.page.locator("header [data-nav=map]").click()
        self.selected("fairy")
        self.page.locator(".xw-min").click()
        self.page.locator("[data-act=greet]").click()
        self.page.get_by_text(self.lines["chapter-map"], exact=True).wait_for()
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
