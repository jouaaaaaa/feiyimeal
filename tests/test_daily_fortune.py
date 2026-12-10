from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import unittest
from unittest.mock import patch

import app
import community
import test_platform


class DailyFortuneApi(unittest.TestCase):
    setUp = test_platform.Api.setUp
    request = test_platform.Api.request
    client = test_platform.Api.client
    member = test_platform.Api.member
    status = test_platform.Api.status

    def balance(self, user):
        with app.database() as db:
            return community._card_points(db, user["id"])

    def test_fortune_credits_once_per_account_per_beijing_day(self):
        alice, bob = self.client(), self.client()
        u1, u2 = self.member("fortunealice", alice), self.member("fortunebob", bob)
        path = "/api/fortune"
        self.status(401, path)
        self.status(401, path, {})
        self.status(401, path, {}, client=alice, account=u2["id"])
        start = self.balance(u1)
        time = datetime(2026, 12, 10, 15, 59, tzinfo=timezone.utc)
        with patch.object(community, "datetime") as fake_time, patch.object(community.secrets, "randbelow", return_value=4):
            fake_time.now.side_effect = lambda zone: time.astimezone(zone)
            self.assertEqual(self.request(path, client=alice), {"day": "2026-12-10", "fortune": None})
            with ThreadPoolExecutor(max_workers=3) as pool:
                results = list(pool.map(lambda _: self.request(path, {"points": 999, "grade": "大吉"}, client=alice), range(3)))
            result = {"day": "2026-12-10", "fortune": {"index": 4, "grade": "大吉", "points": 8}}
            self.assertEqual(results, [result]*3)
            self.assertEqual(self.request(path, client=alice), result)
            self.assertEqual(self.balance(u1), start+8)
            self.assertIsNone(self.request(path, client=bob)["fortune"])
            self.assertEqual(self.balance(u2), start)
            time = datetime(2026, 12, 10, 16, 0, tzinfo=timezone.utc)
            self.assertEqual(self.request(path, client=alice), {"day": "2026-12-11", "fortune": None})
            self.assertEqual(self.request(path, {}, client=alice)["day"], "2026-12-11")
            self.assertEqual(self.balance(u1), start+16)
