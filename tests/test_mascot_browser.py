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

    def open_guide(self, width=390):
        self.page.set_viewport_size({"width": width, "height": 844})
        self.page.emulate_media(reduced_motion="reduce")
        self.page.set_default_timeout(10000)
        self.visit()
        self.page.locator("[data-act=chat]").click()
        self.page.locator(".xw-prompt-art").first.wait_for()

    def ask_guide(self, question):
        field = self.page.locator(".xw-chat-input")
        field.fill(question)
        self.page.locator(".xw-chat-send").click()
        reply = self.page.locator(".xw-chat-guide").last
        reply.locator(".xg-view").wait_for()
        reply.locator(".xw-chat-answer:not(.is-streaming)").wait_for()
        self.assertNotIn("【展板】", reply.inner_text())
        self.assertTrue(self.page.locator(".xw-chat-scroll").evaluate("e=>e.scrollWidth <= e.clientWidth"))
        return reply

    def test_guide_view_waits_for_slow_initial_catalog(self):
        pending = []
        self.page.route("**/api/catalog?compact=1", lambda route: pending.append(route))
        self.page.emulate_media(reduced_motion="reduce")
        self.page.goto(self.origin, wait_until="domcontentloaded")
        self.page.locator(".xw-min").click()
        self.page.locator("[data-act=chat]").click()
        self.page.get_by_role("button", name="全国档案分布").click()
        self.page.locator(".xw-chat-send").click()
        self.page.locator(".xw-chat-answer:not(.is-streaming)").wait_for()
        self.assertFalse(self.page.locator(".xg-view").count())
        self.assertEqual(len(pending), 1)
        pending[0].continue_()
        self.page.locator(".xg-bars").wait_for(timeout=8000)
        self.assertEqual(self.page.locator(".xg-view").count(), 1)

    def test_guide_steps_checklist_compare_and_navigation(self):
        self.open_guide()
        steps = self.ask_guide("麻婆豆腐怎么做？")
        steps.get_by_role("button", name="下一步").click()
        self.assertIn("第 2 步", steps.locator(".xg-step").inner_text())
        steps.locator(".xg-checks label").first.click()
        self.assertIn("已备 1", steps.inner_text())
        self.assertEqual(steps.get_by_text("去下厨", exact=True).get_attribute("href"), "#cook/mapo")
        compared = self.ask_guide("比较柳州螺蛳粉和桂林米粉的区别")
        left, right = compared.locator("select").all()
        former = left.input_value()
        left.select_option(right.input_value())
        self.assertEqual(right.input_value(), former)
        href = compared.locator(".xg-art").first.get_attribute("href")
        compared.locator(".xg-art").first.click()
        self.page.wait_for_url("**/" + href)
        self.assertFalse(self.page.locator("dialog.xw-chat").is_visible())

    def test_guide_festival_year_and_local_food(self):
        self.open_guide(350)
        reply = self.ask_guide("2026年贵州兴义查白歌节在哪，吃什么？")
        card = reply.locator(".xg-observance")
        for term in ("8月3日", "查白村", "五色糯米饭"):
            self.assertIn(term, card.inner_text())
        self.assertEqual(card.locator('a[href^="#dish/food-522301-10ac3feae0"]').count(), 1)
        card.get_by_label("切换节期年份").select_option("2025")
        self.assertIn("7月15日", card.inner_text())
        self.assertGreater(card.locator(".xg-date-row strong").evaluate("el => el.clientWidth"), 90)
        self.assertIn("year=2025", card.get_by_text("看专题").get_attribute("href"))
        card.get_by_role("button", name="问当地美食").click()
        query = self.page.locator(".xw-chat-input").input_value()
        self.assertIn("兴义", query)
        food = self.ask_guide(query)
        self.assertNotIn("查白歌节", food.locator(".xg-panel").inner_text())
        self.assertIn("兴义", food.locator(".xg-description").inner_text())
        food.get_by_role("button", name="问用料").click()
        self.assertIn("食材", self.page.locator(".xw-chat-input").input_value())

    def test_guide_festival_locations_and_topic(self):
        self.open_guide()
        reply = self.ask_guide("2026年彝族火把节在哪，吃什么")
        card = reply.locator(".xg-observance")
        self.assertIn("坨坨肉", card.inner_text())
        self.assertEqual(card.locator('a[href^="#dish/"]').count(), 0)
        reply.get_by_role("button", name="下一条").click()
        self.assertIn("羊汤锅", card.inner_text())
        card.get_by_text("看专题").click()
        self.page.wait_for_selector(".topic-detail .season-table")
        self.assertEqual(self.page.input_value(".topic-chooser [name=province]"), "云南")
        self.assertIn("羊汤锅", self.page.inner_text("[data-schedule]"))
        self.assertNotIn("坨坨肉", self.page.inner_text("[data-schedule]"))
        self.assertIn("羊汤锅", self.page.inner_text("[data-food-jump]"))
        self.page.locator("[data-food-jump]").click()
        self.assertTrue(self.page.locator(".season-tile:focus").count())
        self.assertTrue(self.page.locator(".xw-min").is_visible())
        self.assertFalse(self.page.locator("dialog.xw-chat").is_visible())

    def test_guide_route_and_chart_are_interactive_and_reopen(self):
        self.open_guide(340)
        reply = self.ask_guide("我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线吗？")
        self.assertEqual(reply.locator(".xg-day").count(), 2)
        preview = reply.locator(".xg-map")
        preview.locator("summary").click()
        preview.locator("canvas").wait_for()
        preview.get_by_label("切换档案地点").select_option(index=1)
        preview.get_by_label("放大地图").click()
        self.assertTrue(preview.locator(".xg-map-links a").count())
        preview.locator("summary").click()
        preview.locator("canvas").wait_for(state="detached")
        stop = reply.locator(".xg-stop").first
        old = stop.inner_text()
        stop.locator("input").check()
        reply.get_by_text("换顺序").first.click()
        self.assertNotEqual(stop.inner_text(), old)
        self.assertIn("已尝 1", reply.inner_text())
        self.assertTrue(stop.get_by_text("地图").get_attribute("href").startswith("#map/"))
        self.page.locator(".xw-chat-clear").click()
        chart = self.ask_guide("全国收录的美食档案各级分布")
        self.assertGreater(chart.locator(".xg-bar").count(), 2)
        self.page.locator(".xw-chat-history-btn").click()
        self.page.locator(".xw-chat-session-main").filter(has_text="各级分布").click()
        self.page.locator(".xg-bars").wait_for()
        chart.get_by_label("统计地区").select_option("广西")
        chart.get_by_label("统计维度").select_option("category")
        total = sum(int(n) for n in chart.locator(".xg-bar strong").all_inner_texts())
        self.assertEqual(total, sum(d["province"] == "广西" for d in app.FOOD_BY_ID.values()))
        chart.locator(".xg-bar").first.click()
        self.page.wait_for_url("**/#atlas?category=*&province=*")

    def test_guide_carousel_and_plain_text_fallback(self):
        self.open_guide(1280)
        reply = self.ask_guide("四川有哪些非遗美食值得一尝？")
        before = reply.locator(".xg-art").get_attribute("href")
        reply.get_by_role("button", name="下一道").click()
        self.assertNotEqual(reply.locator(".xg-art").get_attribute("href"), before)
        self.page.route("**/guide-parser.js", lambda route: route.abort())
        self.page.reload(wait_until="domcontentloaded")
        self.page.locator(".xw-min:visible, [data-act=chat]:visible").first.wait_for()
        if self.page.locator(".xw-min").first.is_visible():
            self.page.locator(".xw-min").first.click()
        self.page.locator("[data-act=chat]").click()
        self.page.locator(".xw-chat-input").fill("麻婆豆腐怎么做？")
        self.page.locator(".xw-chat-send").click()
        self.page.locator(".xw-chat-sources a").first.wait_for()
        self.assertIn("麻婆豆腐", self.page.locator(".xw-chat-answer").inner_text())
        self.assertFalse(self.page.locator(".xg-view").count())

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
        # The article is inserted above the review form after the compact catalog arrives.
        self.page.locator(".re-article").wait_for()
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
