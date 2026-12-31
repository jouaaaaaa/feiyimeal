"""Product recommendations, user shipping addresses, and purchase orders API tests."""

import unittest
from urllib.request import urlopen

import app
from test_platform import Api


class CommerceApi(Api):
    def register(self, username, _password=None):
        client = self.client()
        user = self.member(username, client)
        return client, user["id"]

    def test_products_catalog_filters_and_detail(self):
        data = self.request("/api/shop/products")
        self.assertGreaterEqual(len(data["products"]), 18)
        self.assertIn("米粉面点", data["categories"])
        self.assertIn("广西", data["provinces"])

        tea = self.request("/api/shop/products?category=%E8%8C%97%E8%8C%B6%E9%A5%AE%E5%93%81&sort=price_asc")
        self.assertTrue(tea["products"])
        self.assertTrue(all(p["category"] == "茗茶饮品" for p in tea["products"]))
        prices = [p["price"] for p in tea["products"]]
        self.assertEqual(prices, sorted(prices))

        searched = self.request("/api/shop/products?q=%E8%9E%BA%E8%9B%B3%E7%B2%89")
        self.assertTrue(any(p["id"] == "prod-luosifen" for p in searched["products"]))

        detail = self.request("/api/shop/products/prod-luosifen")
        self.assertEqual(detail["product"]["dishId"], "luosifen")
        self.assertEqual(len(detail["related"]), 4)
        self.assertTrue(all(p["id"] != "prod-luosifen" for p in detail["related"]))
        self.status(404, "/api/shop/products/no-such-product")

    def test_recommendations_prioritize_dish_hometown_and_recent(self):
        # Exact dish match on dish detail page
        dish_rec = self.request("/api/shop/recommendations?dish=longjing&limit=4")
        self.assertEqual(dish_rec["products"][0]["id"], "prod-longjing")
        self.assertEqual(dish_rec["products"][0]["recommendReason"], "与本非遗档案同源")

        # Logged-in hometown preference boosts matching dish
        alice, alice_id = self.register("shop_alice", "StrongPass123!")
        self.request("/api/support/hometown", {"dish": "huotui"}, client=alice, account=alice_id)
        personal = self.request("/api/shop/recommendations?limit=6", client=alice, account=alice_id)
        self.assertEqual(personal["products"][0]["id"], "prod-huotui")
        self.assertIn("家乡", personal["products"][0]["recommendReason"])

        # Recent browsing history influences guest recommendations
        guest_rec = self.request("/api/shop/recommendations?recent=dezhou,shaobing&limit=6")
        top_ids = [p["id"] for p in guest_rec["products"][:3]]
        self.assertIn("prod-dezhou", top_ids)

    def test_user_addresses_crud_default_promotion_and_isolation(self):
        # Unauthenticated requests rejected
        self.status(401, "/api/addresses")
        self.status(401, "/api/addresses", {"recipient": "张三"})

        alice, alice_id = self.register("addr_alice", "StrongPass123!")
        bob, bob_id = self.register("addr_bob", "StrongPass123!")

        # Validation errors
        self.status(400, "/api/addresses", {
            "recipient": "林小味", "phone": "12345", "province": "广东省",
            "city": "广州市", "district": "天河区", "detail": "天河路 1 号",
        }, client=alice, account=alice_id)
        self.status(400, "/api/addresses", {
            "recipient": "林小味", "phone": "13800138000", "province": "广东省",
            "city": "广州市", "district": "天河区", "detail": "1",
        }, client=alice, account=alice_id)

        # First address automatically becomes default even if isDefault is False
        first = self.request("/api/addresses", {
            "recipient": "林小味", "phone": "13800138000", "province": "广东省",
            "city": "广州市", "district": "天河区", "detail": "天河路 385 号太古汇 1 座",
            "tag": "公司", "isDefault": False,
        }, client=alice, account=alice_id)
        self.assertTrue(first["address"]["isDefault"])
        addr1_id = first["address"]["id"]

        # Second address set as default demotes first
        second = self.request("/api/addresses", {
            "recipient": "林妈妈", "phone": "13912345678", "province": "浙江省",
            "city": "杭州市", "district": "西湖区", "detail": "龙井路 88 号茶院",
            "tag": "家", "isDefault": True,
        }, client=alice, account=alice_id)
        addr2_id = second["address"]["id"]
        self.assertEqual(len(second["addresses"]), 2)
        self.assertEqual(second["addresses"][0]["id"], addr2_id)
        self.assertTrue(second["addresses"][0]["isDefault"])
        self.assertFalse(second["addresses"][1]["isDefault"])

        # Cross-user isolation: Bob cannot see or touch Alice's addresses
        bob_list = self.request("/api/addresses", client=bob, account=bob_id)
        self.assertEqual(bob_list["addresses"], [])
        self.status(404, f"/api/addresses/{addr1_id}", {"action": "set_default"}, client=bob, account=bob_id)
        self.status(404, f"/api/addresses/{addr1_id}", {"action": "delete"}, client=bob, account=bob_id)

        # Update address details
        updated = self.request(f"/api/addresses/{addr1_id}", {
            "action": "update", "recipient": "林寻味", "phone": "13800138001",
            "province": "广东省", "city": "广州市", "district": "越秀区",
            "detail": "北京路步行街 18 号", "tag": "家", "isDefault": False,
        }, client=alice, account=alice_id)
        self.assertEqual(updated["address"]["recipient"], "林寻味")
        self.assertEqual(updated["address"]["district"], "越秀区")

        # Deleting current default promotes remaining address to default
        after_del = self.request(f"/api/addresses/{addr2_id}", {"action": "delete"}, client=alice, account=alice_id)
        self.assertEqual(len(after_del["addresses"]), 1)
        self.assertEqual(after_del["addresses"][0]["id"], addr1_id)
        self.assertTrue(after_del["addresses"][0]["isDefault"])

    def test_orders_checkout_pricing_snapshot_lifecycle_and_isolation(self):
        self.status(401, "/api/orders")
        alice, alice_id = self.register("order_alice", "StrongPass123!")
        bob, bob_id = self.register("order_bob", "StrongPass123!")

        addr = self.request("/api/addresses", {
            "recipient": "陈非遗", "phone": "13766668888", "province": "北京市",
            "city": "北京市", "district": "朝阳区", "detail": "建国门外大街 1 号",
            "tag": "公司", "isDefault": True,
        }, client=alice, account=alice_id)["address"]

        # Place order with 2 items totaling 59.9 + 58.0 = 117.90, apply c-10 (满99减10) -> 107.90
        created = self.request("/api/orders", {
            "items": [
                {"productId": "prod-luosifen", "skuId": "luosifen-5", "quantity": 1},
                {"productId": "prod-xiaolong", "skuId": "xiaolong-2", "quantity": 1},
            ],
            "addressId": addr["id"],
            "couponId": "c-10",
            "paymentMethod": "alipay",
            "buyerNote": "请用防震包装，周末收件",
        }, client=alice, account=alice_id)
        order = created["order"]
        order_no = order["orderNo"]
        self.assertTrue(order_no.startswith("XW"))
        self.assertEqual(order["status"], "pending_ship")
        self.assertAlmostEqual(order["subtotal"], 117.9, places=2)
        self.assertAlmostEqual(order["discount"], 10.0, places=2)
        self.assertAlmostEqual(order["total"], 107.9, places=2)
        self.assertEqual(order["couponLabel"], "满99减10")
        self.assertEqual(order["address"]["recipient"], "陈非遗")
        self.assertEqual(created["counts"]["pending_ship"], 1)

        # Deleting the address later preserves immutable snapshot on the order
        self.request(f"/api/addresses/{addr['id']}", {"action": "delete"}, client=alice, account=alice_id)
        fetched = self.request(f"/api/orders/{order_no}", client=alice, account=alice_id)["order"]
        self.assertEqual(fetched["address"]["recipient"], "陈非遗")
        self.assertEqual(fetched["address"]["detail"], "建国门外大街 1 号")
        self.assertGreaterEqual(len(fetched["logistics"]), 2)

        # Cross-user isolation
        self.status(404, f"/api/orders/{order_no}", client=bob, account=bob_id)
        self.status(404, f"/api/orders/{order_no}", {"action": "cancel"}, client=bob, account=bob_id)

        # Cannot confirm before shipped
        self.status(409, f"/api/orders/{order_no}", {"action": "confirm"}, client=alice, account=alice_id)

        # Ship -> generates trackingNo and sets status=shipped
        shipped = self.request(f"/api/orders/{order_no}", {"action": "ship"}, client=alice, account=alice_id)["order"]
        self.assertEqual(shipped["status"], "shipped")
        self.assertTrue(shipped["trackingNo"])
        # Cannot cancel after shipped
        self.status(409, f"/api/orders/{order_no}", {"action": "cancel"}, client=alice, account=alice_id)

        # Confirm receipt -> status=completed
        completed = self.request(f"/api/orders/{order_no}", {"action": "confirm"}, client=alice, account=alice_id)
        self.assertEqual(completed["order"]["status"], "completed")
        self.assertEqual(completed["counts"]["completed"], 1)

        # Place second order with inline address and cancel it
        order2 = self.request("/api/orders", {
            "items": [{"productId": "prod-shaobing", "skuId": "shaobing-mix", "quantity": 1}],
            "address": {
                "recipient": "陈非遗", "phone": "13766668888", "province": "山东省",
                "city": "淄博市", "district": "周村区", "detail": "大街 12 号", "tag": "家",
            },
            "couponId": "c-10",  # Below 99 threshold -> discount must be 0
        }, client=alice, account=alice_id)["order"]
        self.assertEqual(order2["discount"], 0)
        self.assertAlmostEqual(order2["total"], 32.8, places=2)
        cancelled = self.request(f"/api/orders/{order2['orderNo']}", {"action": "cancel"}, client=alice, account=alice_id)
        self.assertEqual(cancelled["order"]["status"], "cancelled")

        # Filter listing by status
        all_orders = self.request("/api/orders?status=all", client=alice, account=alice_id)
        self.assertEqual(len(all_orders["rows"]), 2)
        self.assertEqual(all_orders["counts"]["completed"], 1)
        self.assertEqual(all_orders["counts"]["cancelled"], 1)
        only_cancelled = self.request("/api/orders?status=cancelled", client=alice, account=alice_id)
        self.assertEqual([o["orderNo"] for o in only_cancelled["rows"]], [order2["orderNo"]])

    def test_shop_frontend_assets_are_served(self):
        with urlopen(self.base + "/") as res:
            html = res.read().decode("utf-8")
        self.assertIn("/shop.css", html)
        self.assertIn('href="#shop"', html)
        for path, mime in [
            ("/shop.css", "text/css"),
            ("/shop.js", "text/javascript"),
            ("/shop-data.js", "text/javascript"),
            ("/address-settings.js", "text/javascript"),
            ("/orders.js", "text/javascript"),
        ]:
            with urlopen(self.base + path) as res:
                self.assertEqual(res.status, 200)
                self.assertTrue(res.headers["Content-Type"].startswith(mime))


for key in vars(Api):
    if key.startswith("test_"):
        setattr(CommerceApi, key, None)
del Api


if __name__ == "__main__":
    unittest.main()
