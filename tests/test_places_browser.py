"""Chromium end-to-end tests for regional place introductions and real web photography."""

import os
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

import app

BROWSER = os.environ.get("XUNWEI_PLAYER_BROWSER") or os.environ.get("XUNWEI_MASCOT_BROWSER")
SCREENSHOT_DIR = os.environ.get("XUNWEI_PLACES_SHOTS", "")


@unittest.skipUnless(BROWSER, "set XUNWEI_PLAYER_BROWSER to a Chromium executable")
class PlacesBrowser(unittest.TestCase):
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

    def test_places_discovery_dish_extension_and_real_photos(self):
        def check(browser, base):
            shots = Path(SCREENSHOT_DIR) if SCREENSHOT_DIR else None
            if shots:
                shots.mkdir(parents=True, exist_ok=True)
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

            # 1. Places index (#places) shows all 34 provinces with real photos
            page.goto(base + "#places")
            page.wait_for_selector(".place-province-card")
            self.assertEqual(page.locator(".place-province-card").count(), 34)
            loaded_index_imgs = page.evaluate("""async () => {
                const imgs = [...document.querySelectorAll('.place-province-media img')].slice(0, 6);
                await Promise.all(imgs.map(i => i.complete ? null : new Promise(r => { i.onload = r; i.onerror = r; })));
                return imgs.every(i => i.naturalWidth > 100);
            }""")
            self.assertTrue(loaded_index_imgs, "Province cards must load real web photographs")
            if shots:
                page.screenshot(path=str(shots / "01-places-index.png"), full_page=False)

            # Filter by region -> 华南
            page.locator('.place-region-tab[data-region="华南"]').click()
            self.assertLess(page.locator(".place-province-card").count(), 10)
            self.assertGreaterEqual(page.locator('.place-province-card[data-place-prov="广西"]').count(), 1)

            # 2. Click province card -> #place/广西
            page.locator('.place-province-card[data-place-prov="广西"] .place-province-media').click()
            page.wait_for_selector(".place-hero h1")
            self.assertEqual(page.locator(".place-hero h1").inner_text().strip(), "广西")
            hero_ok = page.evaluate("""async () => {
                const img = document.querySelector('.place-hero-media img');
                if (!img) return false;
                if (!img.complete) await new Promise(r => { img.onload = r; img.onerror = r; });
                return img.src.includes('/assets/places/prov-guangxi.webp') && img.naturalWidth > 200;
            }""")
            self.assertTrue(hero_ok, "Province hero must render real prov-guangxi.webp photo")
            self.assertIn("Wikimedia Commons", page.locator(".place-photo-credit").inner_text())
            self.assertGreaterEqual(page.locator(".place-city-card").count(), 3)
            self.assertGreaterEqual(page.locator("[data-place-dishes-grid] .card").count(), 10)
            if shots:
                page.screenshot(path=str(shots / "02-place-guangxi.png"), full_page=False)

            # 3. Click dish detail (#dish/luosifen) -> verify embedded 产地风土名片 -> extend to #place/广西/柳州市
            page.goto(base + "#dish/luosifen")
            page.wait_for_selector(".dish-place-card")
            card_ok = page.evaluate("""async () => {
                const img = document.querySelector('.dish-place-photo img');
                if (!img) return false;
                if (!img.complete) await new Promise(r => { img.onload = r; img.onerror = r; });
                return img.src.includes('/assets/places/city-liuzhou.webp') && img.naturalWidth > 200;
            }""")
            self.assertTrue(card_ok, "Dish detail place card must display real city-liuzhou.webp photo")
            if shots:
                page.locator("#dish-place-card").scroll_into_view_if_needed()
                page.wait_for_timeout(150)
                page.screenshot(path=str(shots / "03-dish-with-place-card.png"), full_page=False)

            page.locator('.dish-place-actions a.primary').click()
            page.wait_for_selector(".place-hero h1")
            self.assertEqual(page.locator(".place-hero h1").inner_text().strip(), "柳州市")
            self.assertIn("柳州螺蛳粉", page.locator("#place-dishes").inner_text())
            if shots:
                page.screenshot(path=str(shots / "04-place-liuzhou.png"), full_page=False)

            # 4. Atlas dish card place link -> clicking city extends directly to place intro
            page.goto(base + "#atlas?q=西湖龙井")
            page.wait_for_selector("#atlas-list .card .place-inline-link")
            page.locator("#atlas-list .card .place-inline-link").nth(1).click()
            page.wait_for_selector(".place-hero h1")
            self.assertIn("杭州", page.locator(".place-hero h1").inner_text())

            # 5. Dynamic county place intro (#place/山东/即墨区) -> inherits 青岛市 real photo
            page.goto(base + "#place/%E5%B1%B1%E4%B8%9C/%E5%8D%B3%E5%A2%A8%E5%8C%BA")
            page.wait_for_selector(".place-hero h1")
            self.assertEqual(page.locator(".place-hero h1").inner_text().strip(), "即墨区")
            self.assertIn("青岛市", page.locator(".place-breadcrumb").inner_text())
            county_ok = page.evaluate("""async () => {
                const img = document.querySelector('.place-hero-media img');
                if (!img) return false;
                if (!img.complete) await new Promise(r => { img.onload = r; img.onerror = r; });
                return img.src.includes('/assets/places/city-qingdao.webp') && img.naturalWidth > 200;
            }""")
            self.assertTrue(county_ok)

            # 6. Shop & Buy pages render real Wikimedia product photos + attribution + clickable origin
            page.goto(base + "#shop")
            page.wait_for_selector("[data-shop-grid] .tb-card")
            shop_real_photos = page.evaluate("""async () => {
                const imgs = [...document.querySelectorAll('[data-shop-grid] .tb-product-photo')].slice(0, 8);
                if (imgs.length < 8) return false;
                await Promise.all(imgs.map(i => i.complete ? null : new Promise(r => { i.onload = r; i.onerror = r; })));
                return imgs.every(i => i.src.includes('/assets/products/prod-') && i.naturalWidth > 150);
            }""")
            self.assertTrue(shop_real_photos, "Shop catalog must use real product photos")
            if shots:
                page.screenshot(path=str(shots / "05-shop-real-photos.png"), full_page=False)

            page.goto(base + "#buy/prod-luosifen")
            page.wait_for_selector(".tb-buy-stage")
            buy_real_photo = page.evaluate("""async () => {
                const img = document.querySelector('.tb-gallery-photo-wrap .tb-product-photo');
                if (!img) return false;
                if (!img.complete) await new Promise(r => { img.onload = r; img.onerror = r; });
                return img.src.includes('/assets/products/prod-luosifen.webp') && img.naturalWidth > 200;
            }""")
            self.assertTrue(buy_real_photo, "Taobao buy page must use real prod-luosifen.webp photo")
            self.assertIn("Wikimedia Commons", page.locator(".tb-photo-credit").inner_text())
            if shots:
                page.screenshot(path=str(shots / "06-buy-real-photo.png"), full_page=False)

            # Click origin breadcrumb on buy page -> jumps to 柳州市 place introduction
            page.locator('.tb-breadcrumb a[href^="#place/"]').last.click()
            page.wait_for_selector(".place-hero h1")
            self.assertEqual(page.locator(".place-hero h1").inner_text().strip(), "柳州市")

            # 7. Mobile viewport check (390px) — zero horizontal overflow
            mobile = browser.new_context(viewport={"width": 390, "height": 844})
            mpage = mobile.new_page()
            mpage.on("pageerror", lambda err: errors.append(str(err)))
            mpage.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

            for route in ("#places", "#place/%E5%B9%BF%E8%A5%BF/%E6%9F%B3%E5%B7%9E%E5%B8%82", "#dish/luosifen"):
                mpage.goto(base + route)
                mpage.wait_for_timeout(450)
                overflow = mpage.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
                self.assertLessEqual(overflow, 2, f"Mobile horizontal overflow on {route}: {overflow}px")
            if shots:
                mpage.goto(base + "#place/%E5%B9%BF%E8%A5%BF/%E6%9F%B3%E5%B7%9E%E5%B8%82")
                mpage.wait_for_selector(".place-hero h1")
                mpage.screenshot(path=str(shots / "07-mobile-place-liuzhou.png"), full_page=False)

            mobile.close()
            context.close()
            self.assertEqual(errors, [], f"Unexpected browser console/page errors: {errors}")

        self.run_browser_check(check)


if __name__ == "__main__":
    unittest.main()
