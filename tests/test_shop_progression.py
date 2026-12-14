"""Exercise the issued day plans through the same replay used for settlement."""
import unittest
from unittest.mock import patch

import community


class ShopProgression(unittest.TestCase):
    def test_each_day_is_harder_and_reachable(self):
        previous = None
        for day in range(1, 6):
            owned = [] if day < 5 else list(community.SHOP_CORE)
            state = {"day": day, "owned": owned, "opened": 0}
            plan = state["plan"] = community._shop_plan(state)
            base = community._shop_plan({"day": day, "owned": []})
            if previous:
                for key in ("target", "quota", "count", "prepMs", "cookMs", "finishMs"):
                    self.assertGreater(base[key], previous[key])
                self.assertLess(base["patience"], previous["patience"])
            previous = base
            with patch("community.secrets.randbelow", return_value=0):
                orders = state["orders"] = community._shop_orders(plan, day)
            events = []
            available = 0
            stock = [plan["capacity"]] * 3
            for i, order in enumerate(orders):
                now, item = max(available, order["at"]), order["item"]
                if not stock[item]:
                    events.append([now, "fill", item])
                    stock[item] = plan["capacity"]
                stock[item] -= 1
                events.append([now, "pick", item])
                now += plan["prepMs"]
                if "start" not in owned:
                    events.append([now, "cook", 0])
                now += plan["cookMs"]
                events.append([now, "season", 0])
                now += plan["finishMs"]
                if "pack" not in owned:
                    events.append([now, "pack", 0])
                events.extend([[now, "serve", i], [now, "cash", 0]])
                available = now + 250
            receipt = community._shop_receipt(state, events, plan["duration"])
            self.assertTrue(receipt["passed"], day)
            self.assertEqual(receipt["sold"], len(orders))

    def test_premium_sales_do_not_bypass_quota(self):
        state = {"day": 1, "owned": list(community.SHOP_UPGRADES), "opened": 0}
        plan = state["plan"] = community._shop_plan(state)
        orders = state["orders"] = community._shop_orders(plan, 1)
        events = []
        for i, order in enumerate(orders[:6]):
            at = order["at"]
            ready = at + plan["prepMs"] + plan["cookMs"] + plan["finishMs"]
            events.extend([[at, "pick", order["item"]], [ready, "serve", i]])
        receipt = community._shop_receipt(state, events, plan["duration"])
        self.assertGreaterEqual(receipt["revenue"], plan["target"])
        self.assertFalse(receipt["passed"])

    def test_active_old_plan_still_settles(self):
        state = {"day": 1, "owned": ["start", "pack"], "opened": 0,
                 "plan": {"duration": 180000, "capacity": 3, "target": 10,
                          "prices": [10, 8, 9], "cookMs": 2400},
                 "orders": [{"at": 0, "patience": 20000, "item": 0, "risk": False}]}
        receipt = community._shop_receipt(state, [[0, "pick", 0], [2400, "serve", 0], [2500, "cash", 0]], 2600)
        self.assertTrue(receipt["passed"])
