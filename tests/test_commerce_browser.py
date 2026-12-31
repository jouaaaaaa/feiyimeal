"""Chromium end-to-end tests for shop recommendations, Taobao buy flow, addresses, and orders."""

import os
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

import app

BROWSER = os.environ.get("XUNWEI_PLAYER_BROWSER") or os.environ.get("XUNWEI_MASCOT_BROWSER")
SCREENSHOT_DIR = os.environ.get("XUNWEI_COMMERCE_SHOTS", "")


@unittest.skipUnless(BROWSER, "set XUNWEI_PLAYER_BROWSER to a Chromium executable")
class CommerceBrowser(unittest.TestCase):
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

    def test_full_purchase_address_and_orders_flow(self):
        def check(browser, base):
            shots = Path(SCREENSHOT_DIR) if SCREENSHOT_DIR else None
            if shots:
                shots.mkdir(parents=True, exist_ok=True)
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

            # 1. Register a fresh user
            page.goto(base + "#register")
            page.locator('.folio-credentials input[name="username"]').fill("e2e_buyer_01")
            page.locator('.folio-credentials input[name="password"]').fill("StrongPass12345")
            page.locator('button.folio-submit').click()
            page.wait_for_selector("#account-orders")

            # 2. Settings -> User Address Settings
            page.goto(base + "#settings?section=addresses")
            page.wait_for_selector("#settings-address-title")
            page.locator("[data-add-address]").first.click()
            page.wait_for_selector(".addr-dialog[open]")
            page.locator('.addr-dialog input[name="recipient"]').fill("林寻味")
            page.locator('.addr-dialog input[name="phone"]').fill("13800138000")
            page.wait_for_function("() => document.querySelectorAll('.addr-dialog select[name=province] option').length > 5")
            page.locator('.addr-dialog select[name="province"]').select_option(label="广东省")
            page.wait_for_function("() => !document.querySelector('.addr-dialog select[name=city]').disabled")
            page.locator('.addr-dialog select[name="city"]').select_option(label="广州市")
            page.wait_for_function("() => !document.querySelector('.addr-dialog select[name=district]').disabled")
            page.locator('.addr-dialog select[name="district"]').select_option(label="天河区")
            page.locator('.addr-dialog textarea[name="detail"]').fill("天河路 385 号太古汇 1 座 1201")
            page.locator('.addr-dialog input[name="tag"][value="公司"]').check(force=True)
            page.locator('.addr-dialog button[type="submit"]').click()
            page.wait_for_selector(".addr-card.is-default")
            self.assertIn("林寻味", page.locator(".addr-card.is-default").inner_text())
            self.assertIn("天河区", page.locator(".addr-card.is-default").inner_text())
            if shots:
                page.screenshot(path=str(shots / "01-settings-addresses.png"), full_page=True)

            # 3. Homepage recommendations + quick rail
            page.goto(base + "#home")
            page.wait_for_selector("#home-shop-rec-title")
            page.wait_for_selector("[data-home-rec-grid] .tb-card")
            self.assertGreaterEqual(page.locator("[data-home-rec-grid] .tb-card").count(), 4)

            # 4. Dish detail embedded recommendation
            page.goto(base + "#dish/luosifen")
            page.wait_for_selector("#dish-shop-rec-title")
            page.wait_for_selector(".tb-dish-rec-card")
            self.assertIn("与本非遗档案同源", page.locator("#dish-shop-recs").inner_text())

            # 5. Shop Mall (#shop)
            page.goto(base + "#shop")
            page.wait_for_selector("[data-shop-grid] .tb-card")
            self.assertGreaterEqual(page.locator("[data-shop-grid] .tb-card").count(), 18)
            if shots:
                page.screenshot(path=str(shots / "02-shop-mall.png"), full_page=False)

            # 6. Taobao-style Purchase Page (#buy/prod-luosifen)
            page.goto(base + "#buy/prod-luosifen")
            page.wait_for_selector(".tb-buy-stage")
            self.assertIn("广东省 广州市 天河区", page.locator("[data-tb-delivery-dest]").inner_text())
            # Switch SKU to 2nd option (¥59.90) & increment qty to 2 -> ¥119.80
            page.locator('[data-sku-id="luosifen-5"]').click()
            self.assertIn("59", page.locator("[data-tb-live-price]").inner_text())
            page.locator("[data-qty-inc]").click()
            self.assertEqual(page.locator("[data-tb-qty-val]").inner_text().strip(), "2")
            # Claim coupon
            page.locator('[data-claim-coupon="c-10"]').click()
            self.assertIn("已领", page.locator('[data-claim-coupon="c-10"]').inner_text())
            if shots:
                page.screenshot(path=str(shots / "03-taobao-buy.png"), full_page=False)

            # 7. Checkout (#checkout) with red-blue envelope address card
            page.locator(".tb-cta-bar [data-buy-now]").click()
            page.wait_for_selector(".tb-checkout-addr")
            self.assertIn("林寻味", page.locator(".tb-checkout-addr").inner_text())
            self.assertIn("109", page.locator(".tb-chk-grand").inner_text())
            if shots:
                page.screenshot(path=str(shots / "04-taobao-checkout.png"), full_page=True)
            page.locator("[data-submit-order]").click()
            page.wait_for_selector(".tb-order-success")
            self.assertIn("XW", page.locator(".tb-order-success").inner_text())

            # 8. Personal Homepage Orders (#account?tab=orders)
            page.locator('.tb-order-success a[href="#account?tab=orders"]').click()
            page.wait_for_selector(".order-card")
            self.assertIn("待发货", page.locator(".order-card").first.inner_text())
            if shots:
                page.screenshot(path=str(shots / "05-account-orders.png"), full_page=False)

            # Simulate shipping -> open order detail modal -> confirm receipt
            page.locator('[data-order-action="ship"]').first.click()
            page.wait_for_function("() => document.querySelector('.order-card')?.innerText.includes('待收货')")
            page.locator("[data-order-detail]").first.click()
            page.wait_for_selector(".order-detail-dialog[open] .order-timeline")
            self.assertIn("已揽收", page.locator(".order-detail-dialog").inner_text())
            if shots:
                page.screenshot(path=str(shots / "06-order-detail-modal.png"), full_page=False)
            page.locator('.order-detail-dialog [data-detail-action="confirm"]').click()
            page.wait_for_function("() => document.querySelector('.order-detail-dialog')?.innerText.includes('已完成')")
            page.locator(".order-detail-dialog [data-close-order]").click()

            # 9. Quick mobile viewport check (390x844) on Taobao purchase page & account orders
            page.set_viewport_size({"width": 390, "height": 844})
            page.goto(base + "#buy/prod-longjing")
            page.wait_for_selector(".tb-mobile-dock")
            self.assertTrue(page.locator(".tb-mobile-dock").is_visible())
            if shots:
                page.screenshot(path=str(shots / "07-mobile-buy.png"), full_page=False)

            # Ensure no broken images or horizontal overflow on mobile
            overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            self.assertLessEqual(overflow, 2, f"Mobile horizontal overflow: {overflow}px")
            self.assertEqual(errors, [], f"Console/page errors: {errors}")

        self.run_browser_check(check)


if __name__ == "__main__":
    unittest.main()
