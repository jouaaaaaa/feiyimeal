"""Chromium checks for map, archive, card collection and mobile kitchen interactions."""

import os
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

import app


BROWSER = os.environ.get("XUNWEI_PLAYER_BROWSER") or os.environ.get("XUNWEI_MASCOT_BROWSER")


@unittest.skipUnless(BROWSER, "set XUNWEI_PLAYER_BROWSER to a Chromium executable")
class ArchiveBrowser(unittest.TestCase):
    def run_browser_check(self, check):
        from playwright.sync_api import sync_playwright

        class Quiet(app.Handler):
            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as temp, patch.object(app, "DATA_DIR", Path(temp)), sync_playwright() as api:
            app.initialize()
            with app.Server(("127.0.0.1", 0), Quiet) as server:
                Thread(target=server.serve_forever, daemon=True).start()
                browser = api.chromium.launch(executable_path=BROWSER)
                try:
                    check(browser, f"http://127.0.0.1:{server.server_port}/")
                finally:
                    browser.close()
                    server.shutdown()

    def test_select_archive_and_its_cards(self):
        def check(browser, base):
            for width in (1440, 390):
                with self.subTest(width=width):
                    self.check_map(browser, base, width)
        self.run_browser_check(check)

    def test_search_coverage_and_open_atlas(self):
        self.run_browser_check(self.check_coverage)

    def test_store_and_retrieve_dishes_on_mobile(self):
        self.run_browser_check(self.check_shelf)

    def check_map(self, browser, base, width):
        mobile = width < 820
        page = browser.new_page(viewport={"width": width, "height": 844}, has_touch=mobile,
                                is_mobile=mobile, reduced_motion="reduce")
        page.set_default_timeout(10000)
        page.route("https://**/*", lambda route: route.abort())

        def activate(selector):
            element = page.locator(selector).first
            element.tap() if mobile else element.click()

        try:
            page.goto(base + "#map")
            page.locator("#map-search").fill("历下区")
            page.locator("#map-canvas").scroll_into_view_if_needed()
            page.wait_for_selector('#map-zoom-value:text("500%")')
            activate("#map-canvas canvas")
            second = page.locator(".place-entry button").nth(1)
            key = second.get_attribute("data-entry")
            second.click()
            page.wait_for_selector(f'.map-archive-link[href="#dish/{key}"]')
            activate(".place-entry:nth-child(2) a")
            page.wait_for_selector(".re-article .re-figure")
            self.assertTrue(page.url.endswith("#dish/" + key))
            key = "hb-421003-p2-11"
            page.goto(base + "#map/" + key)
            activate(f'.map-archive-link[href="#dish/{key}"] .dish-art')
            page.locator(".re-article img").evaluate("img => { img.loading = 'eager'; return img.decode(); }")
            self.assertEqual(page.locator(".re-article h1").all_text_contents(), ["一、标准非遗档案", "二、非遗美食专项档案"])
            self.assertIn("荆州鱼糕", page.locator(".re-article figcaption").inner_text())
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
            activate(f'a[href="#cards?tab=collection&dish={key}"]')
            page.wait_for_selector("[data-card-results] .taste-grid")
            self.assertEqual(page.locator("[data-card-results] .taste-card").count(), 3)
            activate("[data-card-results] .taste-card")
            activate(f'a[href="#dish/{key}"]')
            page.wait_for_selector(".re-article")
            self.assertTrue(page.url.endswith("#dish/" + key))
        finally:
            page.close()

    def check_coverage(self, browser, base):
        page = browser.new_page(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
        page.set_default_timeout(10000)
        page.route("https://**/*", lambda route: route.abort())
        try:
            page.goto(base + "#coverage")
            search = page.locator(".area-tools [name=q]")
            search.fill("710000")
            self.assertIn("34 / 34", page.locator("[data-tier='1']").inner_text())
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
            page.locator(".area-links a").tap()
            page.locator('#atlas-list a[href="#dish/tw-penghu-qigui"]').first.wait_for()
            page.go_back()
            search.fill("653132")
            self.assertIn("岑岭县", page.locator(".area-links").inner_text())
            self.assertIn("待补录", page.locator(".area-links").inner_text())
            search.fill("460400")
            count = int(page.locator(".area-links b").inner_text().split()[0])
            page.locator(".area-links a").tap()
            page.locator("#atlas-list a").first.wait_for()
            self.assertEqual(page.locator(".results").inner_text(), f"找到 {count} 条档案")
        finally:
            page.close()

    def check_shelf(self, browser, base):
        for slots in (2, 3):
            page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                                    reduced_motion="reduce")
            page.set_default_timeout(10000)

            def equip(route):
                shop = route.fetch().json()
                shop["plan"]["slots"] = slots
                route.fulfill(json=shop)

            page.route("https://**/*", lambda route: route.abort())
            page.route("**/api/kitchen/shop", equip)
            try:
                page.goto(base + "#cook/mapo?mode=business")
                page.locator('[data-do="start"]').tap()
                shelf = page.locator('[data-do="shelve"]')
                shelf.first.wait_for()
                self.assertEqual(shelf.count(), slots)
                page.locator('[data-do="pick"]').first.tap()
                for stage in ("cook", "season", "pack"):
                    page.locator(f'[data-do="pan"][data-view$="/{stage}"]').tap()
                for w, h in ((390, 844), (320, 568), (844, 390)):
                    page.set_viewport_size({"width": w, "height": h})
                    for slot in shelf.all():
                        box = slot.bounding_box()
                        self.assertGreaterEqual(min(box["width"], box["height"]), 50)
                        self.assertLessEqual(box["y"] + box["height"], h)
                        self.assertLessEqual(box["x"] + box["width"], w)
                    shelf.last.tap()
                    dish = shelf.last.locator(".cook-sprite").first
                    dish.wait_for()
                    self.assertGreaterEqual(dish.bounding_box()["width"], 44)
                    shelf.last.tap()
                    dish.wait_for(state="detached")
            finally:
                page.close()
