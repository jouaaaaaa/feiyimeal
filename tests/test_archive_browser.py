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

    def test_festival_dates_filters_and_archive_links(self):
        def check(browser, base):
            page = browser.new_page(viewport={"width": 375, "height": 812}, is_mobile=True, has_touch=True)
            page.set_default_timeout(12000)
            page.route("https://**/*", lambda route: route.abort())
            try:
                page.goto(base + "#atlas", wait_until="domcontentloaded", timeout=30000)
                page.tap(".season-entry")
                page.select_option(".season-filters [name=year]", "2026")
                page.select_option(".season-filters [name=month]", "09")
                page.select_option(".season-filters [name=province]", "福建")
                page.fill(".season-filters [name=q]", "博饼")
                page.wait_for_selector('.season-group time[datetime="2026-09-25"]')
                self.assertEqual(page.locator(".season-tile").count(), 1)
                self.assertEqual(page.locator(".season-map").get_attribute("href"), "#map?area=350200")
                page.select_option(".season-filters [name=year]", "2025")
                page.wait_for_selector(".season-empty")
                page.select_option(".season-filters [name=month]", "10")
                page.wait_for_selector('.season-group time[datetime="2025-10-06"]')
                self.assertTrue(page.locator(".season-page").evaluate("el => el.scrollWidth <= el.clientWidth + 1"))
                page.tap("[data-custom] .season-intro")
                self.assertIn("2025年10月6日 · 农历八月十五", page.locator(".topic-detail").inner_text())
                self.assertIn("博饼月饼", page.locator("[data-custom='cn-14932']").inner_text())
                page.tap(".topic-nav [data-calendar]")
                page.wait_for_selector(".season-filters")
                self.assertEqual(page.input_value(".season-filters [name=festival]"), "中秋节")
                self.assertEqual(page.input_value(".season-filters [name=year]"), "2025")
                page.tap(".season-summary button")
                page.select_option(".season-filters [name=month]", "variable")
                self.assertEqual(page.locator(".season-group time").count(), 0)
                page.select_option(".season-filters [name=festival]", "苗年")
                page.fill(".season-filters [name=q]", "雷山")
                page.locator(".season-group header").scroll_into_view_if_needed()
                self.assertIn("苗历岁首", page.locator(".season-group header").inner_text())
                page.tap(".season-map")
                page.wait_for_selector('#map-city option[value="522600"]:checked', state='attached')
                self.assertEqual(page.input_value("#map-province"), "贵州")
                self.assertEqual(page.locator('a[href="#dish/cn-15117"]').count(), 0)
                page.go_back()
                page.wait_for_selector(".season-filters")
                self.assertEqual(page.input_value(".season-filters [name=festival]"), "苗年")
                self.assertEqual(page.input_value(".season-filters [name=month]"), "variable")
            finally:
                page.close()
        self.run_browser_check(check)

    def test_old_custom_links_open_topics_and_export_sources(self):
        def check(browser, base):
            page = browser.new_page(viewport={"width": 375, "height": 812}, is_mobile=True, has_touch=True)
            page.set_default_timeout(16000)
            page.route("https://**/*", lambda route: route.abort())
            try:
                page.goto(base + "#dish/cn-14963?year=2026")
                page.wait_for_selector(".topic-detail")
                self.assertIn("#festival?", page.url)
                self.assertEqual(page.inner_text("main h1"), "查白歌节")
                for term in ("布依族", "五色糯米饭", "查白村", "2026年8月3日", "农历六月廿一"):
                    self.assertIn(term, page.inner_text("main"))
                self.assertEqual(page.locator(".re-article, a[href*='#cards']").count(), 0)
                self.assertIn("兴义布依族糯食", page.inner_text("[data-custom] a[href^='#dish/food-522301-10ac3feae0']"))
                self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
                with page.expect_download() as download:
                    page.tap("[data-download]")
                text = download.value.path().read_text(encoding="utf-8")
                for term in ("2026年8月3日", "五色糯米饭", "ihchina.cn/project_details/14963.html"):
                    self.assertIn(term, text)
                page.tap("[data-save]")
                page.tap(".topic-nav a")
                page.tap("[data-plans]")
                self.assertEqual(page.locator(".topic-card").count(), 1)
                page.tap(".topic-form button[type=reset]")
                page.select_option(".topic-form [name=community]", "布依族")
                page.select_option(".topic-form [name=province]", "贵州")
                page.select_option(".topic-form [name=kind]", "custom")
                page.fill(".topic-form [name=q]", "糯米饭 查白")
                self.assertEqual(page.locator(".topic-card").count(), 1)
                page.tap(".topic-card")
                page.wait_for_selector(".topic-detail [data-custom='cn-14963']")
                page.goto(base + "#atlas")
                page.fill(".filters [name=q]", "查白歌节")
                self.assertEqual(page.locator("#atlas-list .card").count(), 0)
                page.tap("#atlas-list a")
                page.wait_for_selector(".topic-card")
                self.assertIn("查白歌节", page.inner_text("[data-directory]"))
                page.fill(".topic-form [name=q]", "北稍门元宵")
                self.assertIn("元宵节", page.locator(".topic-card").inner_text())
                page.goto(base + "#dish/food-330903-9cbe513f23")
                page.tap("section[aria-label='相关节俗'] a")
                tea = page.locator(".topic-detail [data-custom='food-330900-67f0d006d4']")
                self.assertIn("普陀佛茶", tea.inner_text())
                tea.locator("a[href^='#dish/food-330903-9cbe513f23']").tap()
                page.wait_for_selector(".re-article")
                self.assertIn("普陀佛茶", page.inner_text("main h1"))
                page.goto(base + "#cook/book-203")
                page.wait_for_selector(".kitchen-modes")
                self.assertEqual(page.inner_text("main h1"), "手把肉")
            finally:
                page.close()
        self.run_browser_check(check)

    def test_store_and_retrieve_dishes_on_mobile(self):
        self.run_browser_check(self.check_shelf)

    def test_latest_cards_and_grade_switch_on_mobile(self):
        def check(browser, base):
            page = browser.new_page(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
            page.set_default_timeout(10000)
            page.route("https://**/*", lambda route: route.abort())
            try:
                page.goto(base + "#cards?tab=collection")
                page.select_option("[data-card-batch]", "latest")
                latest = max(item.get("archiveDate", "") for item in app.ILLUSTRATED.values())
                count = sum(app.ILLUSTRATED[key].get("archiveDate") == latest for key in app.FOOD_BY_ID)
                self.assertIn(f"共 {count * 3} 张卡牌", page.locator("[data-card-results] [role=status]").inner_text())
                page.select_option("[data-card-batch]", "all")
                page.fill("[data-card-search]", "查白歌节")
                page.wait_for_selector("[data-card-results] .taste-empty")
                for term, key in [("五色糯米饭", "gx-450110-9"), ("五芳斋", "cn-14728"),
                                  ("延边冷面", "food-222400-a1ef2635a8"), ("姜撞奶", "food-440113-f38374e153"),
                                  ("北稍门元宵", "food-610100-f3ba69af74"), ("裤带面", "food-610111-8dc8f88bbc")]:
                    page.fill("[data-card-search]", term)
                    page.wait_for_selector(f'[data-card-results] [data-taste-card="{key}:B"]')
                page.fill("[data-card-search]", "菠萝包")
                card = page.locator('[data-card-results] [data-taste-card="hk-ich-5-34:B"]')
                card.tap()
                for grade in "ASB":
                    page.locator(f'.taste-variants [data-taste-card="hk-ich-5-34:{grade}"]').tap()
                    self.assertEqual(page.locator(".taste-detail-card .taste-card-grade").inner_text(), grade)
                    self.assertTrue(page.locator(".taste-variants [aria-pressed=true]").evaluate(
                        "el => el === document.activeElement"))
                self.assertTrue(page.locator(".taste-flavor").inner_text())
                self.assertTrue(page.locator(".taste-dialog").evaluate("el => el.scrollWidth <= el.clientWidth + 1"))
                page.locator('dialog a[href="#dish/hk-ich-5-34"]').tap()
                page.locator(".re-article img").evaluate("img => { img.loading = 'eager'; return img.decode(); }")
                self.assertIn("特别行政区非遗清单有载", page.locator(".re-article").inner_text())
                self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
            finally:
                page.close()
        self.run_browser_check(check)

    def test_project_examples_and_shared_dishes(self):
        def check(browser, base):
            page = browser.new_page(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
            page.set_default_timeout(16000)
            page.route("https://**/*", lambda route: route.abort())
            try:
                page.goto(base + "#dish/shaxian")
                nav = page.locator(".dish-projects")
                self.assertIn("沙县米冻皮", nav.inner_text())
                nav.get_by_text("沙县扁肉", exact=True).tap()
                self.assertIn("非遗关联示例", page.locator(".museum-dish-meta").inner_text())
                nav.locator('a[href="#dish/shaxian"]').tap()
                self.assertIn("沙县小吃", page.inner_text("main h1"))
                page.goto(base + "#dish/food-310106-4fc6d9ec28")
                self.assertIn("王家沙本帮点心", nav.inner_text())
                self.assertIn("绿波廊点心", nav.inner_text())
                self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
                nav.get_by_text("绿波廊点心", exact=True).tap()
                self.assertIn("上海蟹粉小笼", nav.inner_text())
                page.goto(base + "#atlas")
                page.fill(".filters [name=q]", "沙县扁肉")
                page.tap(".museum-filter-drawer summary")
                page.select_option(".filters [name=level]", "国家级")
                self.assertEqual(page.locator("#atlas-list .card").count(), 0)
                page.select_option(".filters [name=level]", "相关示例")
                self.assertIn("沙县扁肉", page.inner_text("#atlas-list"))
            finally:
                page.close()
        self.run_browser_check(check)

    def test_kitchen_practice(self):
        self.run_browser_check(self.check_kitchen)

    def check_kitchen(self, browser, base):
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True,
                                has_touch=True, reduced_motion="reduce")
        page.set_default_timeout(8000)
        page.route("https://**/*", lambda route: route.abort())
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        def tap(selector):
            page.locator(selector).first.tap()

        def action(name, times=1):
            for _ in range(times):
                tap(f'[data-action="{name}"]')

        try:
            page.goto(base + "#cook/mapo")
            tap("[data-mode=guided]")
            self.assertTrue(page.locator("[data-action=next]").is_disabled())
            action("weigh", 3)
            action("next")
            action("portion:0")
            action("perform")
            action("redo")
            self.assertTrue(page.locator("[data-action=perform]").is_disabled())
            action("portion:0")
            action("perform", 3)
            action("next")
            action("portion:0")
            action("heat:1")
            self.assertTrue(page.locator("[data-action=perform]").is_disabled())
            action("heat:2")
            action("perform", 3)
            action("next")
            for index in (3, 4, 5):
                action("portion:0")
                action("portion:1")
                if index == 4:
                    for _ in range(5):
                        if page.locator("[data-action=next]").is_enabled():
                            break
                        action("perform")
                action("next")
            page.wait_for_selector('[data-total]:text("100 / 100")')
            action("restart")
            self.assertTrue(page.locator("[data-action=next]").is_disabled())
            tap("[aria-label=退出厨房]")
            tap("[data-mode=free]")
            tap("[data-counter-next]")
            tap("[data-counter-portion]")
            tap("[data-needed]")
            tap("[data-counter-undo]")
            self.assertEqual(page.locator("[data-portion]").count(), 0)
            for _ in range(2):
                tap("[data-free-ingredient='0']")
            tap("[data-counter-tool-key=board]")
            tap("[data-counter-next]")
            tap("[data-counter-portion]")
            tap("[data-counter-portion]")
            tap("[data-needed]")
            tap("[data-counter-tool-key=wok]")
            page.wait_for_selector("[data-cooking] progress")
            tap("[data-counter-undo]")
            self.assertEqual(page.locator("[data-cooking]").count(), 0)
            tap("[data-counter-tool-key=wok]")
            page.wait_for_selector("[data-cooking]", state="detached")
            tap("[data-counter-next]")
            tap("[data-counter-reuse]")
            tap("[data-needed]")
            tap("[data-counter-next]")
            tap("[data-needed]")
            tap("[data-counter-tool-key=wok]")
            tap("[data-counter-next]")
            tap("[data-counter-reuse]")
            tap("[data-needed]")
            tap(".counter-window")
            page.wait_for_selector('[data-total]:text("100 / 100")')
            self.assertFalse(errors)
        finally:
            page.close()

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
            page.goto(base + "#map")
            page.locator("#map-canvas").scroll_into_view_if_needed()
            page.select_option("#map-province", "福建")
            page.select_option("#map-city", "350100")
            page.wait_for_selector('#map-zoom-value:text("1000%")')
            self.assertGreater(page.locator("[data-place]").count(), 0)
            self.assertTrue(all(code.startswith("3501") for code in
                                page.locator("[data-place]").evaluate_all("items => items.map(x => x.dataset.place)")))
            key = "food-350112-dcc4484069" if mobile else "hb-421003-p2-11"
            page.goto(base + "#map/" + key)
            activate(f'.map-archive-link[href="#dish/{key}"] .dish-art')
            page.locator(".re-article img").evaluate("img => { img.loading = 'eager'; return img.decode(); }")
            self.assertEqual(page.locator(".re-article h1").all_text_contents(), ["一、标准非遗档案", "二、非遗美食专项档案"])
            self.assertIn("长乐黄酒" if mobile else "荆州鱼糕", page.locator(".re-article figcaption").inner_text())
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
            self.assertIn("33 / 34", page.locator("[data-tier='1']").inner_text())
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
            self.assertIn("待补录", page.locator(".area-links").inner_text())
            page.goto(base + "#dish/tw-penghu-qigui")
            page.wait_for_selector(".topic-detail [data-custom='tw-penghu-qigui']")
            page.go_back()
            search.fill("653132")
            self.assertIn("岑岭县", page.locator(".area-links").inner_text())
            self.assertIn("待补录", page.locator(".area-links").inner_text())
            search.fill("460400")
            count = int(page.locator(".area-links b").inner_text().split()[0])
            page.locator(".area-links a").tap()
            page.locator("#atlas-list a").first.wait_for()
            self.assertEqual(page.locator(".results").inner_text(), f"找到 {count} 条档案")
            page.goto(base + "#atlas")
            page.locator(".filters [name=q]").fill("建水烧豆腐")
            entry = page.locator('#atlas-list a[href="#dish/food-532524-200e1d72d1"]').first
            entry.wait_for()
            self.assertEqual(page.locator(".results").inner_text(), "找到 1 条档案")
            article = page.locator(".re-article")
            entry.tap()
            self.assertIn("建水西门豆腐", article.inner_text())
            self.assertIn("heritage-plate-109.webp", article.locator(".re-figure").first.inner_html())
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
