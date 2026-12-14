"""Real ECharts marker -> archive -> card collection navigation in Chromium."""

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
    def test_select_archive_and_its_cards(self):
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
                    for width in (1440, 390):
                        with self.subTest(width=width):
                            self.check_map(browser, f"http://127.0.0.1:{server.server_port}/", width)
                finally:
                    browser.close()
                    server.shutdown()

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
