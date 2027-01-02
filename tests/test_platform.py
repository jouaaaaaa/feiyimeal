import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from gzip import decompress
from html import unescape
from http.cookiejar import CookieJar
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen
from uuid import uuid4

import app
from rules import score, score_exploration, score_workshop


def perfect(recipe):
    return {
        "amounts": {part["id"]: part["target"] for part in recipe["amounts"]},
        "events": [{"id": part["id"], "time": part["start"]} for part in recipe["seasonings"]],
        "heat": {part["id"]: {"level": part["level"], "seconds": part["seconds"]} for part in recipe["heat"]},
    }


class Scoring(unittest.TestCase):
    def test_all_levels_can_reach_full_score(self):
        self.assertGreaterEqual(len(app.RECIPES), 84)
        self.assertGreaterEqual(len(app.FOOD_BY_ID), 500)
        for dish, recipe in app.RECIPES.items():
            with self.subTest(dish=dish):
                self.assertIn(recipe.get("dishId", dish), app.BY_ID)
                self.assertEqual(score(recipe, perfect(recipe)), {
                    "total": 100, "breakdown": {"amounts": 35, "events": 35, "heat": 30}, "feedback": [],
                })

    def test_missed_and_mistimed_steps_get_feedback(self):
        recipe = app.RECIPES["luosifen"]
        answers = perfect(recipe)
        answers["events"] = [{"id": "bamboo", "time": 0}]
        answers["amounts"]["noodles"] = 240
        answers["heat"]["broth"]["level"] = 1
        result = score(recipe, answers)
        self.assertLess(result["total"], 65)
        self.assertEqual({item["stage"] for item in result["feedback"]}, {"称量", "投放", "火候"})

    def test_duplicate_seasoning_and_invalid_numbers_are_rejected(self):
        recipe = app.RECIPES["luosifen"]
        answers = perfect(recipe)
        answers["events"][1] = answers["events"][0].copy()
        with self.assertRaises(ValueError):
            score(recipe, answers)
        answers = perfect(recipe)
        answers["amounts"]["peanut"] = True
        with self.assertRaises(ValueError):
            score(recipe, answers)


    def test_exploration_scores_actions_without_time(self):
        for key in ("book-103", "book-616"):
            recipe = app.RECIPES[key]
            answers = {"amounts": perfect(recipe)["amounts"],
                       "actions": [item["id"] for item in recipe["seasonings"]],
                       "prepared": True, "finished": True, "usedHeat": key != "book-616"}
            self.assertEqual(score_exploration(recipe, answers)["total"], 100)
            answers["actions"].reverse()
            result = score_exploration(recipe, answers)
            self.assertLess(result["total"], 100)
            self.assertNotIn("秒", json.dumps(result, ensure_ascii=False))
            answers["actions"][0] = answers["actions"][1]
            with self.assertRaises(ValueError):
                score_exploration(recipe, answers)


    def test_all_workshops_score_their_own_complete_steps(self):
        self.assertEqual(set(app.workshops), set(app.RECIPES))
        for key, recipe in app.RECIPES.items():
            with self.subTest(recipe=key):
                steps = recipe["workshop"]
                self.assertGreaterEqual(len(steps), 3)
                ids = [step["id"] for step in steps]
                self.assertEqual(ids, [f"step{index + 1}" for index in range(len(steps))])
                self.assertTrue(all(step["tool"] and step["ingredients"] for step in steps))
                answers = {"amounts": perfect(recipe)["amounts"], "steps": ids}
                self.assertEqual(score_workshop(recipe, answers)["total"], 100)

    def test_tea_uses_different_steps_and_endpoints(self):
        oil_tea = app.RECIPES["oil-tea"]["workshop"]
        longjing = app.RECIPES["longjing"]["workshop"]
        self.assertIn(("ironTea", "pound"), {(step["tool"], step["action"]) for step in oil_tea})
        self.assertIn(("teaPan", "press"), {(step["tool"], step["action"]) for step in longjing})
        self.assertEqual((oil_tea[-1]["tool"], longjing[-1]["tool"]), ("cup", "tin"))


class Api(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        setting = patch.object(app, "DATA_DIR", Path(temp.name))
        setting.start()
        self.addCleanup(setting.stop)
        app.initialize()
        server = app.Server(("127.0.0.1", 0), app.Handler)
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_port}"
        self.player = str(uuid4())

    def request(self, path, data=None, player=None, origin=None, client=None, account=None):
        headers = {"X-Player": player or self.player}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if origin:
            headers["Origin"] = origin
        if account is not None:
            headers["X-Account"] = str(account)
        req = Request(self.base + path, headers=headers, data=json.dumps(data).encode() if data is not None else None)
        with (client.open if client else urlopen)(req, timeout=4) as response:
            return json.load(response)

    def client(self):
        return build_opener(HTTPCookieProcessor(CookieJar()))

    def member(self, username, client=None, login=False):
        return self.request("/api/login" if login else "/api/register",
                            {"username": username, "password": "测试密码-SkilledGuest#42"}, client=client)["user"]

    def admin(self):
        app.create_admin("moderator", "测试密码-SkilledGuest#42")
        client = self.client()
        self.assertEqual(self.member("moderator", client, login=True)["role"], "admin")
        return client

    def status(self, expected, *args, **kwargs):
        with self.assertRaises(HTTPError) as error:
            self.request(*args, **kwargs)
        with error.exception as response:
            self.assertEqual(response.code, expected, json.load(response))

    def submission(self):
        return {"attempt": str(uuid4()), "dish": "luosifen", "version": 1,
                "answers": perfect(app.RECIPES["luosifen"])}

    def test_mascot_animation_asset_is_gif_and_unrelated_gifs_stay_private(self):
        with urlopen(self.base + "/assets/mascot-life-welcome.gif") as reply:
            self.assertEqual(reply.headers["Content-Type"], "image/gif")
            self.assertIn(reply.read(6), (b"GIF87a", b"GIF89a"))
        self.status(404, "/assets/random.gif")

    def test_home_video_serves_only_public_assets_with_single_byte_ranges(self):
        for orientation in ("wide", "tall"):
            video = self.base + f"/assets/home-cinema-{orientation}-v2.mp4"
            with urlopen(Request(video, headers={"Range": "bytes=0-7"})) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(response.read()[4:], b"ftyp")
        path = self.base + "/assets/home-cinema-tall-v2.mp4"
        with urlopen(Request(path, method="HEAD", headers={"Range": "bytes=0-1"})) as reply:
            self.assertEqual(reply.status, 200)
            total = int(reply.headers["Content-Length"])
            self.assertGreater(total, 2)
            self.assertEqual(reply.headers["Accept-Ranges"], "bytes")
            self.assertEqual(reply.read(), b"")
        with urlopen(Request(path, headers={"Range": "bytes=0-7"})) as reply:
            self.assertEqual(reply.status, 206)
            self.assertEqual(reply.headers["Content-Range"], f"bytes 0-7/{total}")
            self.assertEqual(reply.headers["Content-Type"], "video/mp4")
            self.assertEqual(reply.read()[4:], b"ftyp")
        with urlopen(Request(path, headers={"Range": "bytes=-6"})) as reply:
            self.assertEqual(reply.status, 206)
            self.assertEqual(reply.headers["Content-Range"], f"bytes {total-6}-{total-1}/{total}")
            self.assertEqual(len(reply.read()), 6)
        with self.assertRaises(HTTPError) as error:
            urlopen(Request(path, headers={"Range": f"bytes={total}-"}))
        with error.exception as reply:
            self.assertEqual(reply.code, 416)
            self.assertEqual(reply.headers["Content-Range"], f"bytes */{total}")
        self.status(404, "/assets/not-a-home-video.mp4")

    def test_public_catalog_and_map_negotiate_gzip_without_changing_content(self):
        for path in ("/api/catalog", "/assets/china-administrative.json", "/assets/echarts-map.js"):
            with self.subTest(path=path):
                with urlopen(Request(self.base + path, headers={"Accept-Encoding": "br, gzip;q=0.8"})) as response:
                    self.assertEqual(response.headers["Content-Encoding"], "gzip")
                    self.assertIn("Accept-Encoding", response.headers["Vary"])
                    packed = response.read()
                    self.assertEqual(int(response.headers["Content-Length"]), len(packed))
                with urlopen(Request(self.base + path, headers={"Accept-Encoding": "gzip;q=0, *;q=1"})) as response:
                    self.assertIsNone(response.headers["Content-Encoding"])
                    self.assertIn("Accept-Encoding", response.headers["Vary"])
                    plain = response.read()
                self.assertEqual(decompress(packed), plain)
                self.assertLess(len(packed), len(plain) * 0.5)
        with urlopen(Request(self.base + "/api/session", headers={"Accept-Encoding": "gzip"})) as response:
            self.assertIsNone(response.headers["Content-Encoding"])
            self.assertIn("no-store", response.headers["Cache-Control"])

    def test_score_history_ownership_and_retries(self):
        self.assertEqual(self.request("/api/health"), {"ok": True})
        self.assertEqual(len(self.request("/api/catalog")["dishes"]), len(app.FOOD_BY_ID))
        data = self.submission()
        first = self.request("/api/score", data)
        self.assertEqual(first["result"]["total"], 100)
        data["answers"]["amounts"]["noodles"] = 0
        self.assertEqual(self.request("/api/score", data), first)
        self.assertEqual(len(self.request("/api/history")), 1)
        other = str(uuid4())
        self.assertEqual(self.request("/api/history", player=other), [])
        with self.assertRaises(HTTPError) as exc:
            self.request("/api/comment", {"attempt": data["attempt"]}, player=other)
        self.assertEqual(exc.exception.code, 404)

    def test_score_version_and_cross_origin(self):
        data = self.submission()
        with self.assertRaises(HTTPError) as error:
            self.request("/api/score", data, origin="https://other.example")
        self.assertEqual(error.exception.code, 403)
        data["version"] = 0
        with self.assertRaises(HTTPError) as error:
            self.request("/api/score", data)
        self.assertEqual(error.exception.code, 409)

    def test_ali_cloud_boundaries_are_served_locally(self):
        boundaries = self.request("/assets/china-administrative.json")
        self.assertEqual(boundaries["type"], "FeatureCollection")
        self.assertGreaterEqual(len(boundaries["features"]), 30)
        self.status(404, "/assets/china-standard.jpg")
        self.status(404, "/online-map.js")

    def test_sign_in_assets_are_local_and_bundled_fonts_have_license(self):
        with urlopen(self.base + "/#login", timeout=4) as response:
            page = response.read().decode()
            self.assertIn("script-src 'self';", response.headers["Content-Security-Policy"])
            self.assertNotRegex(page, r'<script\b[^>]*\bsrc=["\'](?:https?:)?//')
        with urlopen(self.base + "/assets/OFL-noto.txt", timeout=4) as response:
            license_text = response.read().decode()
            self.assertIn("Noto Sans SC", license_text)
            self.assertIn("Noto Serif SC", license_text)
            self.assertIn("SIL OPEN FONT LICENSE", license_text)
            self.assertIn("DISCLAIMER", license_text)

    def test_cookbook_variant_can_be_saved_and_reviewed(self):
        key = "book-495b"
        recipe = app.RECIPES[key]
        attempt = str(uuid4())
        self.assertEqual(recipe["dishId"], "shaxian")
        result = self.request("/api/score", {"attempt": attempt, "dish": key, "version": 1, "answers": perfect(recipe)})
        self.assertEqual(result["result"]["total"], 100)
        self.assertEqual(self.request("/api/history")[0]["dish"], key)
        self.assertEqual(self.request("/api/comment", {"attempt": attempt})["kind"], "rules")

    def test_free_exploration_and_legacy_history_are_distinguishable(self):
        original = self.submission()
        self.request("/api/score", original)
        key = "book-103"
        recipe = app.RECIPES[key]
        data = {"attempt": str(uuid4()), "dish": key, "version": 2,
                "answers": {"amounts": perfect(recipe)["amounts"], "actions": [part["id"] for part in recipe["seasonings"]],
                            "prepared": True, "finished": True, "usedHeat": True}}
        first = self.request("/api/score", data)
        self.assertEqual(first["result"]["total"], 100)
        self.assertEqual(self.request("/api/score", data), first)
        self.assertEqual([row["mode"] for row in self.request("/api/history")], ["exploration", "legacy"])
        data["version"] = 1
        with self.assertRaises(HTTPError) as conflict:
            self.request("/api/score", data)
        self.assertEqual(conflict.exception.code, 409)

    def test_workshop_attempt_supports_out_of_order_steps_and_idempotent_save(self):
        recipe = app.RECIPES["oil-tea"]
        data = {"attempt": str(uuid4()), "dish": "oil-tea", "version": 3,
                "answers": {"amounts": perfect(recipe)["amounts"], "steps": ["step2", "step1"]}}
        saved = self.request("/api/score", data)
        self.assertTrue(any("要在" in message["text"] for message in saved["result"]["feedback"]))
        self.assertEqual(self.request("/api/score", data), saved)
        self.assertEqual([row["mode"] for row in self.request("/api/history")], ["exploration"])
        data["attempt"] = str(uuid4())
        data["answers"]["steps"] = ["step1", "step1"]
        with self.assertRaises(HTTPError) as error:
            self.request("/api/score", data)
        self.assertEqual(error.exception.code, 400)

    def test_optional_ai_is_cached_and_quota_uses_fallback(self):
        first, second = self.submission(), self.submission()
        for data in (first, second):
            self.request("/api/score", data)
        with patch.object(app, "AI_ENABLED", True), patch.object(app, "AI_QUOTA", 1), \
             patch.object(app, "external_comment", return_value="基于档案的点评。") as model:
            for _ in range(2):
                note = self.request("/api/comment", {"attempt": first["attempt"]})
                self.assertEqual(note, {"kind": "ai", "text": "基于档案的点评。"})
            fallback = self.request("/api/comment", {"attempt": second["attempt"]})
            self.assertEqual(fallback["kind"], "rules")
            model.assert_called_once()

    def test_dish_support_board_and_hometown(self):
        vote, home = "/api/support", "/api/support/hometown"
        client, other = self.client(), self.client()
        self.member("voter_one", client)
        self.member("voter_two", other)
        self.request("/api/favorites", {"dish": "mapo", "saved": True}, client=client)
        board = self.request(vote)
        self.assertEqual(board["dailyLimit"], 10)
        self.assertEqual(board["remaining"], 10)
        self.assertEqual({row["dish"] for row in board["rows"]}, set(app.FOOD_BY_ID))
        self.assertTrue(all(row["votes"] == 0 and row["rank"] is None for row in board["rows"]))
        for endpoint in (vote, home):
            self.status(401, endpoint, {"dish": "mapo"})
            self.status(404, endpoint, {"dish": "missing"}, client=client)
            self.status(400, endpoint, {}, client=client)
        self.status(401, vote, {"dish": "mapo"}, account="guest", client=client)
        bound = self.request(home, {"dish": "mapo"}, client=client)
        self.assertEqual(bound["hometown"], "mapo")
        self.assertFalse(bound["used"])
        self.assertEqual(bound["remaining"], 10)
        first = self.request(vote, {"dish": "luosifen"}, client=client)
        self.assertEqual(first["usedCount"], 1)
        self.assertEqual(first["remaining"], 9)
        self.assertFalse(first["used"])
        self.assertEqual(self.request(home, {"dish": "luosifen"}, client=client)["hometown"], "luosifen")
        self.assertIsNone(self.request(home, {"dish": None}, client=client)["hometown"])
        # Same user can vote for different dishes in the same day up to 10 votes.
        second = self.request(vote, {"dish": "mapo"}, client=client)
        self.assertEqual(second["usedCount"], 2)
        self.assertEqual(second["remaining"], 8)
        self.assertEqual(second["votedToday"], ["mapo", "luosifen"])
        self.assertEqual(second["todayVotes"], {"luosifen": 1, "mapo": 1})
        self.assertEqual(second["votedFor"], "mapo")
        extra_dishes = [d for d in app.BY_ID if d not in ("luosifen", "mapo")][:8]
        for idx, extra in enumerate(extra_dishes, start=3):
            res = self.request(vote, {"dish": extra}, client=client)
            self.assertEqual(res["usedCount"], idx)
            self.assertEqual(res["remaining"], 10 - idx)
        self.status(409, vote, {"dish": "mapo"}, client=client)
        self.request(vote, {"dish": "mapo"}, client=other)
        public = self.request(vote)
        self.assertEqual(public["rows"][0]["dish"], "mapo")
        self.assertEqual(public["rows"][0]["votes"], 2)
        self.assertEqual(public["rows"][0]["rank"], 1)
        self.assertEqual(public["history"], [])
        self.assertIsNone(public["votedFor"])
        self.assertEqual(public["votedToday"], [])
        self.assertEqual(public["todayVotes"], {})
        client_state = self.request(vote, client=client)
        self.assertTrue(client_state["used"])
        self.assertEqual(len(client_state["history"]), 10)
        self.request(home, {"dish": "luosifen"}, client=client)
        self.request("/api/admin/catalog/dish/luosifen", {"hidden": True}, client=self.admin())
        hidden = self.request(vote, client=client)
        self.assertTrue(hidden["used"])
        self.assertEqual(hidden["usedCount"], 10)
        self.assertEqual(hidden["remaining"], 0)
        self.assertNotIn("luosifen", hidden["votedToday"])
        self.assertNotIn("luosifen", hidden["todayVotes"])
        self.assertIsNone(hidden["hometown"])
        self.assertNotIn("luosifen", {row["dish"] for row in hidden["history"]})
        self.assertNotIn("luosifen", {row["dish"] for row in hidden["rows"]})
        self.status(409, vote, {"dish": "mapo"}, client=client)
        self.status(404, vote, {"dish": "luosifen"}, client=other)

    def test_support_daily_limit_across_sessions_and_beijing_midnight(self):
        a, b = self.client(), self.client()
        self.member("voter", a)
        self.member("voter", b, login=True)

        def cast(client, dish):
            try:
                return self.request("/api/support", {"dish": dish}, client=client)["votedFor"]
            except HTTPError as error:
                with error:
                    self.assertEqual(error.code, 409)

        before = datetime(2026, 1, 1, 15, 59, 59, tzinfo=timezone.utc)
        other_dishes = [d for d in app.BY_ID if d not in ("mapo", "luosifen")][:9]
        with patch("community.datetime", wraps=datetime) as clock:
            clock.now.side_effect = lambda tz: before.astimezone(tz)
            for dish in other_dishes:
                self.request("/api/support", {"dish": dish}, client=a)
            # 9 votes used; two sessions race for the 10th and final daily vote.
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(cast, (a, b), ("mapo", "luosifen")))
            self.assertEqual(results.count(None), 1)
            today = self.request("/api/support", client=a)
            self.assertIn(today["votedFor"], results)
            self.assertTrue(today["used"])
            self.assertEqual(today["usedCount"], 10)
            self.assertEqual(today["remaining"], 0)
            self.assertEqual(today["day"], "2026-01-01")
            self.assertEqual(today["resetIn"], 1)
            self.assertEqual(sum(row["votes"] for row in today["rows"]), 10)
            clock.now.side_effect = lambda tz: (before + timedelta(seconds=1)).astimezone(tz)
            fresh = self.request("/api/support", client=b)
            self.assertFalse(fresh["used"])
            self.assertEqual(fresh["usedCount"], 0)
            self.assertEqual(fresh["remaining"], 10)
            next_day = self.request("/api/support", {"dish": today["votedFor"]}, client=a)
            self.assertEqual(next_day["day"], "2026-01-02")
            self.assertEqual(next_day["usedCount"], 1)
            self.assertEqual(next_day["remaining"], 9)
            self.assertEqual(next_day["rows"][0]["votes"], 2)
            self.assertEqual(next_day["history"][0]["votes"], 2)

    def test_support_migrates_legacy_primary_key_table(self):
        import sqlite3
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.executescript("""
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                active INTEGER NOT NULL DEFAULT 1,
                salt BLOB NOT NULL, digest BLOB NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE dish_support (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                day TEXT NOT NULL, dish TEXT NOT NULL, PRIMARY KEY(user_id, day)
            );
        """)
        db.execute("INSERT INTO users(username, salt, digest, created_at) VALUES ('u1', X'00', X'00', '2026-01-01')")
        db.execute("INSERT INTO dish_support(user_id, day, dish) VALUES (1, '2026-01-01', 'luosifen')")
        app.community.migrate_accounts(db)
        cols = {row["name"] for row in db.execute("PRAGMA table_info(dish_support)")}
        self.assertIn("id", cols)
        db.execute("INSERT INTO dish_support(user_id, day, dish) VALUES (1, '2026-01-01', 'mapo')")
        count = db.execute("SELECT count(*) FROM dish_support WHERE user_id=1 AND day='2026-01-01'").fetchone()[0]
        self.assertEqual(count, 2)
        db.close()

    def test_account_progress_import_and_isolation(self):
        legacy = self.submission()
        self.request("/api/score", legacy)
        client = self.client()
        first = self.member("Guest_One", client)
        self.assertEqual(first["username"], "guest_one")
        self.assertEqual(self.request("/api/history", client=client), [])
        imported = self.request("/api/import-browser", {"favorites": ["luosifen", "missing"]}, client=client)
        self.assertEqual(imported, {"attempts": 1, "added": 1, "favorites": ["luosifen"]})
        self.assertEqual(self.request("/api/import-browser", {"favorites": ["luosifen"]}, client=client)["attempts"], 0)
        self.status(409, "/api/history")
        self.status(401, "/api/score", self.submission(), client=client, account="guest")
        self.request("/api/score", self.submission(), client=client, account=first["id"])
        self.request("/api/favorites", {"dish": "mapo", "saved": True}, client=client)
        second = self.client()
        self.member("guest_two", second)
        self.status(409, "/api/import-browser", {"favorites": []}, client=second)
        self.assertEqual(self.request("/api/history", client=second), [])
        self.assertEqual(self.request("/api/session", client=second)["favorites"], [])
        self.request("/api/logout", {}, client=client)
        self.assertIsNone(self.request("/api/session", client=client)["user"])
        fresh = self.client()
        self.member("GUEST_ONE", fresh, login=True)
        self.assertEqual(len(self.request("/api/history?page=1", client=fresh)["rows"]), 2)
        self.assertEqual(self.request("/api/session", client=fresh)["favorites"], ["luosifen", "mapo"])
        self.status(409, "/api/register", {"username": "guest_one", "password": "Long password for tests"})

    def test_change_password_requires_current_password_and_revokes_other_sessions(self):
        member, second = self.client(), self.client()
        user = self.member("finch", member)
        self.member("finch", second, login=True)
        credentials = {"currentPassword": "测试密码-SkilledGuest#42", "newPassword": "Replacement-Password!88"}
        self.status(401, "/api/change-password", credentials)
        self.status(403, "/api/change-password", credentials, client=member, origin="https://other.example")
        self.status(403, "/api/change-password", {**credentials, "currentPassword": "incorrect"}, client=member)
        self.status(400, "/api/change-password", {**credentials, "newPassword": "too short"}, client=member)
        self.status(400, "/api/change-password", {**credentials, "newPassword": credentials["currentPassword"]}, client=member)
        self.request("/api/favorites", {"dish": "luosifen", "saved": True}, client=member)
        self.assertEqual(self.request("/api/change-password", credentials, client=member), {"ok": True})
        self.assertEqual(self.request("/api/session", client=member), {"user": user, "favorites": ["luosifen"]})
        self.assertIsNone(self.request("/api/session", client=second)["user"])
        self.status(401, "/api/login", {"username": "finch", "password": credentials["currentPassword"]})
        signed_in = self.request("/api/login", {"username": "finch", "password": credentials["newPassword"]}, client=second)
        self.assertEqual(signed_in["user"]["id"], user["id"])

    def test_reset_admin_password_revokes_sessions_and_rejects_regular_accounts(self):
        admin = self.admin()
        user = self.request("/api/session", client=admin)["user"]
        self.member("visitor")
        with self.assertRaises(app.RequestError) as error:
            app.reset_admin_password("visitor", "Replacement-Password!88")
        self.assertEqual(error.exception.status, 404)
        self.request("/api/favorites", {"dish": "mapo", "saved": True}, client=admin)
        self.assertEqual(app.reset_admin_password("MODERATOR", "Admin-Password!73"), "moderator")
        self.status(401, "/api/admin/users", client=admin)
        self.status(401, "/api/login", {"username": "moderator", "password": "测试密码-SkilledGuest#42"})
        signed_in = self.request("/api/login", {"username": "moderator", "password": "Admin-Password!73"}, client=admin)
        self.assertEqual(signed_in, {"user": user, "favorites": ["mapo"]})
        self.assertTrue(self.request("/api/admin/users", client=admin)["rows"])

    def test_reviews_and_admin_moderation(self):
        admin = self.admin()
        first = self.client()
        first_user = self.member("first", first)
        second = self.client()
        self.member("second", second)
        archive = "/api/reviews/dish/luosifen"
        workshop = "/api/reviews/workshop/luosifen"
        self.status(401, archive, {"rating": 5})
        self.status(403, "/api/admin/users", client=first)
        self.status(403, archive, {"rating": 5}, client=first, origin="https://other.example")
        for invalid in (0, True, 6, "5"):
            self.status(400, archive, {"rating": invalid}, client=first)
        self.request(archive, {"rating": 4, "comment": "图谱介绍清楚"}, client=first)
        self.request(archive, {"rating": 5}, client=second)
        self.status(401, "/api/my-reviews")
        mine = self.request("/api/my-reviews", client=first)["rows"]
        self.assertEqual([(row["kind"], row["item"], row["rating"], row["comment"]) for row in mine],
                         [("dish", "luosifen", 4, "图谱介绍清楚")])
        result = self.request(workshop, {"comment": "操作很有趣"}, client=first)
        self.assertEqual(result["summary"], {"average": None, "count": 0})
        self.assertEqual(result["rows"][0]["comment"], "操作很有趣")
        result = self.request(archive, client=second)
        self.assertEqual(result["summary"], {"average": 4.5, "count": 2})
        self.assertEqual(result["own"], {"rating": 5, "comment": ""})
        self.request(archive, {"rating": 3, "comment": "已更新"}, client=first)
        query = urlencode({"q": "已更新"})
        row, = self.request(f"/api/admin/reviews?{query}", client=admin)["rows"]
        self.request(f"/api/admin/reviews/{row['id']}", {"action": "comment"}, client=admin)
        result = self.request(archive)
        self.assertEqual(result["summary"], {"average": 4.0, "count": 2})
        self.assertEqual(result["rows"], [])
        self.request(f"/api/admin/reviews/{row['id']}", {"action": "rating"}, client=admin)
        self.assertEqual(self.request("/api/catalog")["ratings"]["dish"]["luosifen"], {"average": 5.0, "count": 1})
        self.request(workshop, {"rating": 5}, client=first)
        self.request(workshop, {"rating": None, "comment": ""}, client=first)
        self.assertEqual(self.request(workshop)["summary"]["count"], 0)
        self.request(f"/api/admin/users/{first_user['id']}", {"active": False}, client=admin)
        self.assertIsNone(self.request("/api/session", client=first)["user"])
        self.status(401, "/api/login", {"username": "first", "password": "测试密码-SkilledGuest#42"}, client=first)
        self.request(f"/api/admin/users/{first_user['id']}", {"active": True}, client=admin)
        self.assertEqual(self.member("first", first, login=True)["id"], first_user["id"])

    def test_preset_avatars_are_saved_to_the_right_account(self):
        client, other, fresh = self.client(), self.client(), self.client()
        creds = {"username": "paper_avatar", "password": "Test-only-password-82"}
        with urlopen(self.base + "/assets/avatar-dragon-girl.webp") as response:
            self.assertEqual(response.headers["Content-Type"], "image/webp")
        self.status(400, "/api/register", {**creds, "avatarId": "missing"}, client=client)
        member = self.request("/api/register", {**creds, "avatarId": "dragon-girl"}, client=client)["user"]
        self.assertEqual(member["avatarId"], "dragon-girl")
        self.assertEqual(self.member("other_avatar", other)["avatarId"], "")
        self.status(401, "/api/avatar", {"avatarId": "red-crane"})
        self.status(400, "/api/avatar", {"avatarId": None}, client=client)
        self.assertEqual(self.request("/api/avatar", {"avatarId": "porcelain"}, client=client)["user"]["avatarId"], "porcelain")
        self.assertEqual(self.request("/api/nickname", {"nickname": "茶友"}, client=client)["user"]["avatarId"], "porcelain")
        self.assertEqual(self.request("/api/login", creds, client=fresh)["user"]["avatarId"], "porcelain")
        self.assertEqual(self.request("/api/session", client=other)["user"]["avatarId"], "")
        self.assertEqual(self.request("/api/avatar", {"avatarId": ""}, client=fresh)["user"]["avatarId"], "")

    def test_display_nickname_updates_account_and_existing_reviews(self):
        client = self.client()
        self.member("flavor_fan", client)
        archive = "/api/reviews/dish/luosifen"
        self.request(archive, {"rating": 5, "comment": "很喜欢"}, client=client)
        self.status(401, "/api/nickname", {"nickname": "寻味人"})
        self.status(400, "/api/nickname", {"nickname": "长" * 25}, client=client)
        saved = self.request("/api/nickname", {"nickname": "  寻味人  "}, client=client)["user"]
        self.assertEqual((saved["username"], saved["nickname"]), ("flavor_fan", "寻味人"))
        self.assertEqual(self.member("flavor_fan", client, login=True)["nickname"], "寻味人")
        self.assertEqual(self.request(archive)["rows"][0]["username"], "寻味人")
        self.request("/api/nickname", {"nickname": ""}, client=client)
        self.assertEqual(self.request(archive)["rows"][0]["username"], "flavor_fan")

    def test_daily_guess_wallet_hints_retries_and_midnight(self):
        path, client = "/api/guess", self.client()
        self.status(401, path)
        self.status(401, path, {"action": "answer", "question": "test", "choice": "test"})
        member = self.member("guess_collector", client)
        def state(): return self.request(path, client=client)
        def action(q, act, **other):
            return self.request(path, {"action": act, "question": q["id"], **other}, client=client)
        def solve(q):
            return next(x["id"] for x in q["choices"] if app.BY_ID[x["id"]]["province"] == q["province"])
        def points(): return self.request("/api/cards/profile", client=client)["profile"]["points"]

        with patch.object(app.community, "_card_day", return_value="2026-12-09"):
            before = points()
            first = state()
            self.assertEqual((first["day"], first["total"], first["earned"], first["balance"], first["results"]),
                             ("2026-12-09", 3, 0, before, []))
            q = first["current"]
            self.assertEqual(state(), first)
            self.assertEqual((q["index"], q["level"], q["hint"]), (0, "省级", None))
            self.assertNotIn("answer", q)
            self.assertNotIn("questions", first)
            self.assertTrue(all(set(c) == {"id", "name"} for c in q["choices"]))
            correct, wrong = solve(q), next(c["id"] for c in q["choices"] if c["id"] != solve(q))
            self.status(400, path, {"action":"answer", "question":q["id"], "choice":"not-a-choice"}, client=client)
            other = self.client()
            self.member("guess_other", other)
            self.request(path, client=other)
            self.status(409, path, {"action":"answer", "question":q["id"], "choice": correct}, client=other)
            with ThreadPoolExecutor(max_workers=4) as executor:
                answers = list(executor.map(lambda _: action(q, "answer", choice=correct), range(4)))
            self.assertTrue(all(r == answers[0] for r in answers))
            self.assertEqual((answers[0]["earned"], points()), (10, before+10))
            self.status(409, path, {"action":"answer", "question":q["id"], "choice":wrong}, client=client)
            self.status(409, path, {"action":"hint", "question":q["id"]}, client=client)
            self.assertEqual(state()["results"][0]["choice"], correct)
            q2 = state()["current"]
            self.assertEqual(q2["level"], "市级")
            with_hint = action(q2, "hint")
            self.assertEqual(set(with_hint["current"]["hint"]), {"text"})
            self.assertEqual(action(q2, "hint"), with_hint)
            self.assertEqual(with_hint["earned"], 10)
            second = action(q2, "answer", choice=solve(q2), points=100, hinted=False)
            self.assertEqual((second["results"][1]["points"], second["results"][1]["hinted"], second["earned"]),
                             (5, True, 15))
            q3 = second["current"]
            self.assertEqual(q3["level"], "县级")
            bad = next(c["id"] for c in q3["choices"] if c["id"] != solve(q3))
            end = action(q3, "answer", choice=bad)
            self.assertEqual((end["current"], end["earned"], end["balance"], points()), (None, 15, before+15, before+15))
            self.assertFalse(end["results"][2]["correct"])
            self.assertEqual(action(q3, "answer", choice=bad), end)
            self.assertEqual(state(), end)
        # Beijing date controls refresh; old tokens cannot earn against the new round.
        with patch.object(app.community, "_card_day", return_value="2026-12-10"):
            self.status(409, path, {"action":"answer", "question":q["id"], "choice":correct}, client=client)
            fresh = state()
            self.assertNotEqual(q["id"], fresh["current"]["id"])
            self.assertEqual((fresh["day"], fresh["earned"], fresh["balance"]), ("2026-12-10", 0, before+15))
            for _ in range(3):
                cur = fresh["current"]
                fresh = action(cur, "answer", choice=solve(cur))
            self.assertIsNone(fresh["current"])
            self.assertEqual((fresh["earned"], points()), (30, before+45))
            self.assertIsInstance(member["id"], int)

    def test_guess_pool_legacy_pending_and_moderated_question(self):
        client = self.client()
        self.member("guess_archive", client)
        pool = {f"d-{i}": {"id": f"d-{i}", "name": f"菜{i}", "province": f"省{i}", "city":"城",
                          "level": level, "source": "https://example.org/record"} for i,level in enumerate(
                              ["省级","市级","县级","省级","国家级"])}
        pool["d-3"]["verified"] = "待核实"
        with patch.object(app, "BY_ID", pool):
            q = self.request("/api/guess", client=client)["current"]
            self.assertEqual(q["province"], "省0")
            self.assertTrue(all(c["id"] != "d-3" for c in q["choices"]))
            # Change verification between showing a question and awarding; don't count that question.
            pool["d-0"]["verified"] = "待核实"
            pool["d-3"]["verified"] = "公告"
            self.status(409, "/api/guess", {"action":"answer", "question":q["id"], "choice":"d-0"}, client=client)
            snapshot = self.request("/api/guess", client=client)
            for target in ["d-3","d-1","d-2"]:
                cur = snapshot["current"]
                self.assertTrue(all(c["id"] != "d-0" for c in cur["choices"]))
                self.assertEqual(len({pool[c["id"]]["province"] for c in cur["choices"]}),3)
                self.assertEqual(len({c["name"] for c in cur["choices"]}),3)
                snapshot = self.request("/api/guess", {"action":"answer", "question":cur["id"], "choice":target}, client=client)
            self.assertEqual(snapshot["earned"], 30)

    def test_kitchen_sales_credit_card_wallet_and_rank_finished_shifts(self):
        cook, other = self.client(), self.client()
        self.member("counter_cook", cook)
        self.member("another_cook", other)
        start, sell = "/api/kitchen/start", "/api/kitchen/sell"
        self.status(401, start, {"dish": "luosifen"})
        shift = self.request(start, {"dish": "luosifen"}, client=cook)
        self.assertEqual(self.request(start, {"dish": "luosifen"}, client=cook)["id"], shift["id"])
        before = self.request("/api/cards/profile", client=cook)["profile"]["points"]
        order = shift["orders"][0]
        bill = {"shift": shift["id"], "ticket": 0, "plate": []}
        self.status(422, sell, bill, client=cook)
        bill["plate"] = [[name, order["action"]] for name in order["ingredients"]]
        self.status(404, sell, bill, client=other)
        receipt = self.request(sell, bill, client=cook)
        self.assertEqual(receipt["price"], order["price"])
        self.assertEqual(receipt["credited"], order["price"])
        with app.database() as db:
            db.execute("UPDATE kitchen_sales SET price=NULL WHERE shift_id=? AND ticket=0", (shift["id"],))
        self.assertEqual(self.request(sell, bill, client=cook)["credited"], order["price"])
        self.assertEqual(self.request(sell, bill, client=cook)["price"], order["price"])

        partial = shift["orders"][1]
        self.assertGreater(len(partial["ingredients"]), 1)
        self.assertNotEqual(partial["action"], "put")
        partial_bill = {**bill, "ticket": 1, "plate": [[partial["ingredients"][0], ""]] * 2}
        discounted = max(1, partial["price"] // (2 * len(partial["ingredients"])))
        receipt = self.request(sell, partial_bill, client=cook)
        self.assertEqual((receipt["price"], receipt["credited"]), (discounted, discounted))
        replay = self.request(sell, {**partial_bill, "plate": []}, client=cook)
        self.assertEqual((replay["price"], replay["credited"]), (discounted, discounted))
        self.assertEqual(replay["shift"]["revenue"], receipt["shift"]["revenue"])

        raw = shift["orders"][2]
        self.assertNotEqual(raw["action"], "put")
        raw_bill = {**bill, "ticket": 2, "plate": [[name, ""] for name in raw["ingredients"]]}
        raw_price = raw["price"] // 2
        self.assertEqual(self.request(sell, raw_bill, client=cook)["price"], raw_price)

        unmatched_bill = {**bill, "ticket": 3, "plate": [["花生", ""]]}
        self.assertNotIn("花生", shift["orders"][3]["ingredients"])
        self.assertEqual(self.request(sell, unmatched_bill, client=cook)["price"], 1)
        revenue = order["price"] + discounted + raw_price + 1
        self.assertEqual(self.request("/api/cards/profile", client=cook)["profile"]["points"], before + revenue)
        self.assertEqual(self.request("/api/kitchen/leaderboard")["rows"], [])
        with app.database() as db:
            db.execute("UPDATE kitchen_shifts SET closes=0 WHERE id=?", (shift["id"],))
        self.status(409, sell, {**bill, "ticket": 4}, client=cook)
        board = self.request("/api/kitchen/leaderboard")
        self.assertEqual(board["seconds"], 90)
        self.assertEqual([(row["name"], row["revenue"]) for row in board["rows"]], [("counter_cook", revenue)])

    def test_five_day_shop_replays_only_valid_orders_and_credits_cash_once(self):
        cook = self.client()
        self.member("shop_owner", cook)
        path = "/api/kitchen/shop"
        def shop(action, revision="", **extra):
            return self.request(path, {"dish": "mapo", "action": action, "revision": revision, **extra}, client=cook)

        before = self.request("/api/cards/profile", client=cook)["profile"]["points"]
        with patch("community.secrets.randbelow", return_value=0):
            state = shop("start")
        self.assertEqual(shop("view"), state)
        self.assertEqual((state["day"], len(state["upgrades"]), state["plan"]["duration"]), (1, 14, 180000))
        finish = {"dish": "mapo", "revision": state["revision"], "action": "finish"}
        self.status(409, path, {**finish, "elapsed": 0, "events": []})
        self.status(422, path, {**finish, "elapsed": 1, "events": [[1, "serve", 0]]}, client=cook)
        self.status(422, path, {**finish, "elapsed": 1, "events": [[0, "pick", 0], [1, "pack", 0]]}, client=cook)
        self.status(400, path, {**finish, "elapsed": 180000, "events": []}, client=cook)

        plan = state["plan"]
        prep, cook_ms, finish_ms = plan["prepMs"], plan["cookMs"], plan["finishMs"]
        for premature in ([[0, "pick", 0], [prep - 1, "cook", 0]],
                          [[0, "pick", 0], [prep, "cook", 0], [prep + cook_ms, "pack", 0]],
                          [[0, "shelve", plan["slots"]]]):
            with patch("community.time.time", return_value=state["opened"] / 1000 + 180):
                self.status(422, path, {**finish, "elapsed": premature[-1][0], "events": premature}, client=cook)

        events = []
        available = 0
        for i, order in enumerate(state["orders"]):
            time, item = max(available, order["at"]), order["item"]
            if item == 0 and i > 2:
                events.append([time, "fill", item])
            ready = time + prep + cook_ms + finish_ms
            events.extend([[time, "pick", item], [time + prep, "cook", 0], [time + prep + cook_ms, "season", 0],
                           [ready, "pack", 0], [ready, "shelve", 1], [ready, "shelve", 1], [ready, "serve", i]])
            available = ready + 50
            if i < len(state["orders"]) - 1:
                events.append([available, "cash", 0])
        expected = sum(state["plan"]["prices"][order["item"]] for order in state["orders"][:-1])
        with patch("community.time.time", return_value=state["opened"] / 1000 + 180):
            request = {**finish, "events": events, "elapsed": 180000, "revenue": 99999}
            result = self.request(path, request, client=cook)
            self.assertEqual(result, self.request(path, request, client=cook))
        bill = result["receipt"]
        self.assertEqual((bill["sold"], bill["revenue"], bill["stolen"], bill["credited"]), (18, expected, 10, 120))
        self.assertEqual(self.request("/api/cards/profile", client=cook)["profile"]["points"], before + 120)
        rows = self.request("/api/kitchen/leaderboard?mode=shop")["rows"]
        self.assertEqual([(row["name"], row["revenue"]) for row in rows], [("shop_owner", expected)])
        next_day = shop("next", result["revision"])
        self.assertEqual(next_day["day"], 2)
        buy = {"dish": "mapo", "action": "buy", "revision": next_day["revision"]}
        self.status(422, path, {**buy, "upgrade": "pack"}, client=cook)
        upgraded = shop("buy", next_day["revision"], upgrade="start")
        self.assertGreater(upgraded["plan"]["count"], next_day["plan"]["count"])
        self.assertEqual(upgraded["coins"], expected - upgraded["upgrades"]["start"]["price"])
        self.status(409, path, {**buy, "upgrade": "start"}, client=cook)
        expanded = shop("buy", upgraded["revision"], upgrade="rack")
        self.assertEqual(expanded["plan"]["slots"], 3)
        opened = shop("start", expanded["revision"])
        failed = shop("finish", opened["revision"], events=[], elapsed=0)
        retry = shop("next", failed["revision"])
        self.assertFalse(failed["receipt"]["passed"])
        self.assertEqual((retry["day"], retry["coins"], retry["owned"]), (2, expanded["coins"], expanded["owned"]))


    def test_admin_catalog_updates_preserve_history(self):
        admin = self.admin()
        dish = self.request("/api/admin/catalog/dish/luosifen", client=admin)
        dish.update(id="test-dish", name="测试档案")
        self.request("/api/admin/catalog/dish", dish, client=admin)
        workshop = self.request("/api/admin/catalog/workshop/luosifen", client=admin)
        workshop.update(id="test-workshop", dishId="test-dish", template="luosifen", label="测试工坊")
        self.request("/api/admin/catalog/workshop", workshop, client=admin)
        recipe = self.request("/api/catalog")["recipes"]["test-workshop"]
        answers = {"amounts": perfect(recipe)["amounts"], "steps": [step["id"] for step in recipe["workshop"]]}
        data = {"attempt": str(uuid4()), "dish": "test-workshop", "version": 3, "answers": answers,
                "revision": recipe["revision"]}
        self.assertEqual(self.request("/api/score", data)["result"]["total"], 100)
        workshop["workshop"][0]["name"] = "改后的工序"
        self.request("/api/admin/catalog/workshop/test-workshop", workshop, client=admin)
        self.status(409, "/api/score", {**data, "attempt": str(uuid4())})
        self.request("/api/admin/catalog/dish/test-dish", {"hidden": True}, client=admin)
        self.assertNotIn("test-workshop", self.request("/api/catalog")["recipes"])
        self.status(404, "/api/reviews/workshop/test-workshop")
        self.status(404, "/api/score", {**data, "attempt": str(uuid4())})
        self.assertEqual(self.request("/api/score", data)["result"]["total"], 100)
        self.assertEqual(self.request("/api/history")[0]["name"], "测试工坊")
        self.request("/api/admin/catalog/dish/test-dish", {"hidden": False}, client=admin)
        self.assertIn("test-workshop", self.request("/api/catalog")["recipes"])

    def test_illustrated_articles_cover_catalog_and_follow_visibility(self):
        compact = self.request("/api/catalog?compact=1")["dishes"]
        self.assertEqual(len(compact), len(app.FOOD_BY_ID))
        self.assertTrue(all(d["archive"]["hasArticle"] and "richContent" not in d["archive"] for d in compact))
        topics = ("基础信息 认定信息 地理信息 项目概述 历史渊源 文化背景 核心技艺 文化价值 传承谱系 代表性传承人 "
                  "传承现状 保护措施 荣誉与成果 影像档案 参考资料 档案管理 美食简介 美食起源 地域特色 原料组成 "
                  "传统器具 制作工艺 技艺秘诀 传统配方 制作时长 食用方式 饮食习俗 民间故事 地域流派 古今演变 "
                  "营养与食用提示 产业发展 实地体验").split()
        for key, dish in app.ILLUSTRATED.items():
            with self.subTest(key=key):
                if key not in app.FOOD_BY_ID:
                    self.assertNotIn("richContent", dish.get("archive", {}))
                    continue
                article = dish["archive"]["richContent"]
                self.assertIn("<h1>一、标准非遗档案</h1>", article)
                self.assertIn("<h1>二、非遗美食专项档案</h1>", article)
                self.assertTrue(all(label in article for label in topics))
                self.assertIn('<img src="/assets/', article)
                self.assertEqual(app.admin_catalog.sanitize_rich_html(article), article)
        key = "hb-421003-p2-11"
        endpoint = "/api/archive-article/" + key
        self.status(404, "/api/archive-article/missing")
        article = self.request(endpoint)
        self.assertIn("张积华", article["richContent"])
        self.assertTrue(article["richToc"])
        admin = self.admin()
        entry = "/api/admin/catalog/dish/" + key
        record = self.request(entry, client=admin)
        self.assertEqual(record["archive"]["richContent"], article["richContent"])
        record["archive"]["richContent"] = "<p>经审核的新正文</p>"
        self.request(entry, record, client=admin)
        self.assertEqual(self.request(endpoint)["richContent"], "<p>经审核的新正文</p>")
        self.request(entry, {"hidden": True}, client=admin)
        self.status(404, endpoint)

    def test_national_places_articles_and_playable_cards(self):
        areas = json.loads((app.WEB / "assets/administrative-index.json").read_text(encoding="utf-8"))
        self.assertEqual([sum(row[2] == level for row in areas.values()) for level in (1, 2, 3)],
                         [34, 333, 2847])
        for code, (_, parent, level) in areas.items():
            self.assertEqual(len(code), 6)
            if level > 1:
                self.assertLess(areas[parent][2], level)
                self.assertEqual(parent[:2], code[:2])
        self.assertEqual(areas["653132"][1], "653100")
        self.assertEqual(areas["659013"][1], "650000")
        added = json.loads((app.ROOT / "data/national-dishes.json").read_text(encoding="utf-8"))
        self.assertEqual(len({d["province"] for d in added + app.CUSTOMS}), 34)
        self.assertEqual(len(app.BY_ID), len(app.PROJECTS))
        self.assertEqual(len(app.FOOD_BY_ID), len(app.DISHES))
        notes = json.loads((app.ROOT / "data/archive-articles.json").read_text(encoding="utf-8"))
        for d in added:
            key = d["id"]
            with self.subTest(dish=key):
                self.assertIn(d["place"]["code"], areas)
                self.assertTrue(d["registry"]["title"] and d["source"].startswith("https://"))
                self.assertIn("图文整理", app.ILLUSTRATED[key]["archive"]["richContent"])
                src, cols, rows, tile, label = notes[key]["art"]
                self.assertTrue((app.WEB / src.lstrip("/")).is_file())
                self.assertTrue(0 <= tile < cols * rows and label)
                self.assertTrue(app.community._guess_eligible(d))
                for grade in "BAS":
                    self.assertIn(f"{key}:{grade}", app.CARD_POOL.powers)

    def test_customs_are_separate_from_food_catalog_and_legacy_cards_still_work(self):
        catalog = self.request("/api/catalog?compact=1")
        foods = {item["id"] for item in catalog["dishes"]}
        customs = {item["id"]: item for item in catalog["customs"]}
        self.assertTrue(foods.isdisjoint(customs))
        self.assertEqual(foods, set(app.CARD_POOL.projects))
        self.assertEqual(set(customs), {item["id"] for item in app.CUSTOMS})
        self.assertFalse({"饮食习俗", "传统工艺"} & {item["category"] for item in catalog["dishes"]})
        for key in ("cn-14963", "cn-14932", "cq7-127-500241", "tw-penghu-qigui"):
            self.assertIn(key, customs)
            self.assertNotIn("richContent", customs[key]["archive"])
        self.assertIn("gx-450110-9", foods)
        event = customs["cn-14963"]["festivals"][0]
        self.assertEqual((event["festival"], event["food"], event["dates"][1]), ("查白歌节", "五色糯米饭", "2026-08-03"))
        self.assertIn("查白村", event["place"])
        self.status(404, "/api/archive-article/cn-14963")
        self.status(404, "/api/reviews/dish/cn-14963")
        self.assertTrue(all(recipe.get("dishId", key) in foods | customs.keys()
                            for key, recipe in catalog["recipes"].items()))
        with app.database() as db:
            self.assertTrue(app.CARD_POOL.retired <= app.CARD_POOL.hidden_dishes(db))
            dishes, calendar = app.guide_catalog(db)
            self.assertIn("cn-14963", calendar["customs"])
            self.assertNotIn("cn-14963", dishes)
        client = self.client()
        self.member("old_collector", client)
        hand = self.deal_cards(client, ["cn-14963:B", "cn-14932:A", "gx-450110-9:S"])
        self.request("/api/cards/deck", {"cards": hand}, client=client)
        state = self.request("/api/cards", client=client)
        self.assertEqual(state["legacyPowers"]["cn-14963"]["B"], app.CARD_POOL.powers[hand[0]])
        self.assertEqual(state["profile"]["owned"], dict.fromkeys(hand, 1))
        self.assertNotIn("cn-14963", {p["id"] for p in state["projects"]})
        self.assertEqual(state["profile"]["defense"], hand)

    def test_festival_archives_keep_the_registered_custom_and_its_food_distinct(self):
        for key, title, food, detail in [
            ("cn-14932", "中秋节（中秋博饼）", "月饼", "掷骰"),
            ("cn-15063", "农历二十四节气（三门祭冬）", "赤小豆", "冬至"),
            ("cn-15292", "歌会（瑞云四月八）", "糯米", "牛角粽"),
        ]:
            dish = app.ILLUSTRATED[key]
            with self.subTest(dish=key):
                self.assertEqual(dish["registry"]["title"], title)
                self.assertEqual(dish["archive"]["category"], "民俗")
                self.assertIn(food, dish["ingredients"])
                self.assertNotIn("richContent", dish["archive"])
                self.assertIn(detail, dish["summary"] + dish["archive"].get("craft", ""))
                self.assertIn("project_details/" + key[3:] + ".html", dish["source"])

    def test_festival_calendar_has_valid_dates_places_and_search_terms(self):
        calendar = json.loads((Path(__file__).resolve().parents[1] / "data" / "festival-foods.json").read_text())
        for when, dates in calendar["dates"].items():
            self.assertEqual([datetime.fromisoformat(day).year for day in dates], list(range(2025, 2033)), when)
        seen = set()
        for row in calendar["events"]:
            key = row["id"], row["festival"], row["when"]
            self.assertNotIn(key, seen)
            seen.add(key)
            dish = app.ILLUSTRATED[row["id"]]
            if row.get("relatedFood"):
                self.assertIn(row["relatedFood"], app.FOOD_BY_ID)
                self.assertEqual(dish["province"], app.FOOD_BY_ID[row["relatedFood"]]["province"])
            event = next(e for e in dish["festivals"] if (e["festival"], e["when"]) == key[1:])
            self.assertEqual(event["dates"], calendar["dates"].get(row["when"], []))
            self.assertIn(dish["province"], event["place"])
            if row["id"] in app.FOOD_BY_ID:
                self.assertIn(event["place"], dish["archive"]["richContent"])
            for name in ("festival", "food", "when"):
                self.assertIn(row[name], dish["searchTerms"])
        self.assertEqual(app.ILLUSTRATED["cn-15117"]["festivals"][0]["dates"], [])
        self.assertEqual(app.ILLUSTRATED["cn-15292"]["festivals"][0]["place"], "福建 · 宁德市 · 福鼎市 · 硖门畲族乡瑞云村")
        self.assertEqual(app.ILLUSTRATED["cn-23622"]["festivals"][0]["place"], "浙江")
        self.assertIn("深圳市", app.ILLUSTRATED["mooncake"]["festivals"][0]["place"])

    def test_archive_ingredient_corrections_reach_article_and_card_data(self):
        for key, correct, wrong in [
            ("cn-14652", "豆腐皮", "鲫鱼"), ("cn-23798", "菌菇", "牛肉"),
            ("cn-23788", "胡麻油", "牛肉"), ("cn-23786", "黑毛茶", "花生"),
            ("cn-14656", "鸭", "桂花"),
        ]:
            with self.subTest(dish=key):
                dish = app.ILLUSTRATED[key]
                self.assertIn(correct, dish["ingredients"])
                self.assertNotIn(wrong, dish["ingredients"])
                self.assertNotIn(wrong, dish["summary"])
                self.assertNotIn(wrong, dish["archive"]["richContent"])
                self.assertGreater(len(dish["techniques"]), 1)
        self.assertNotIn("已列用料涉及鱼", app.ILLUSTRATED["cn-14652"]["archive"]["richContent"])
        for dish in app.RETIRED:
            if dish["category"] == "传统工艺":
                self.assertFalse(dish["ingredients"])
                self.assertTrue(dish["techniques"])

    def test_hk_macao_inventories_distinguish_listed_projects(self):
        cases = [
            ("hk-ich-5-34", "香港", "清单", "www.icho.hk"),
            ("mo-ich-102251", "澳门", "清单", "www.culturalheritage.mo"),
            ("mo-ich-100035", "澳门", "名录", "www.culturalheritage.mo"),
        ]
        for key, province, status, host in cases:
            with self.subTest(key=key):
                dish = app.ILLUSTRATED[key]
                compact = app.compact_dish(dish)
                self.assertEqual((dish["province"], dish["verified"], dish["level"]), (province, status, "省级"))
                self.assertEqual(dish["source"].split("/")[2], host)
                self.assertEqual(compact["archiveDate"], "2026-12-29")
                self.assertNotIn("richContent", compact["archive"])
                original = "特别行政区" + status
                self.assertEqual(dish["registry"]["originalLevel"], original)
                self.assertEqual(app.community._guide_excerpt(dish, 1)["级别"], original)
                if dish["category"] == "饮食习俗":
                    self.assertNotIn("richContent", dish["archive"])
                    self.assertTrue(dish["festivals"])
                    self.assertIn("/detail/", dish["archive"]["references"][0]["url"])
                    continue
                html = dish["archive"]["richContent"]
                self.assertIn(original, html)
                self.assertNotIn("待核实", html)
                if status == "清单":
                    self.assertIn("清单收录", html)
                    self.assertNotIn("名录序号", html)
                if province == "香港":
                    self.assertIn("#page=", dish["source"])
                else:
                    self.assertIn("/detail/", dish["archive"]["references"][0]["url"])

    def test_regional_levels_art_cards_and_guess_pool(self):
        for province in ("江西", "湖北", "内蒙古"):
            levels = {dish["level"] for dish in app.DISHES if dish["province"] == province}
            self.assertTrue({"国家级", "省级", "市级", "县级"} <= levels)
        notes = json.loads((app.ROOT / "data/archive-articles.json").read_text(encoding="utf-8"))
        for page, province in enumerate(("江西", "湖北", "内蒙古"), 76):
            src = f"/assets/heritage-plate-{page}.webp"
            self.assertTrue((app.WEB / src.lstrip("/")).is_file())
            added = {k: v["art"][3] for k, v in notes.items() if v["art"][0] == src}
            self.assertEqual(sorted(added.values()), list(range(16)))
            for key in added:
                dish = app.BY_ID[key]
                self.assertEqual(dish["province"], province)
                self.assertTrue(dish["registry"]["title"] and dish["source"].startswith("https://"))
                self.assertTrue(app.community._guess_eligible(dish))
                for grade in "BAS":
                    self.assertIn(f"{key}:{grade}", app.CARD_POOL.powers)

    def check_regional_foods(self, added, verified):
        areas = json.loads((app.WEB / "assets/administrative-index.json").read_text(encoding="utf-8"))
        for dish in added:
            key = dish["id"]
            with self.subTest(item=key):
                self.assertIn(key, app.FOOD_BY_ID)
                self.assertEqual(areas[dish["place"]["code"]][0], dish["city"])
                self.assertEqual(dish["verified"], verified)
                self.assertTrue(dish["registry"]["applicant"])
                html = unescape(dish["archive"]["richContent"])
                self.assertIn(dish["registry"]["title"], html)
                self.assertIn(dish["source"], html)
                self.assertIn(dish["archive"]["craft"], html)
                self.assertTrue(app.community._guess_eligible(dish))
                self.assertIn(key, app.CARD_POOL.projects)
                for grade in "BAS":
                    self.assertIn(f"{key}:{grade}", app.CARD_POOL.powers)

    def test_regional_food_variants_keep_registry_and_card_links(self):
        added = [dish for dish in app.ILLUSTRATED.values() if dish.get("archiveDate") == "2027-01-01"]
        self.assertEqual(len(added), 90)
        self.assertEqual(len({(d["source"], d["registry"]["number"]) for d in added}), 41)
        self.check_regional_foods(added, "名录")
        noodles = [d for d in added if d["registry"]["title"].startswith("重庆小面制作技艺")]
        self.assertEqual({d["registry"]["number"] for d in noodles}, {56})
        self.assertEqual(len({d["place"]["code"] for d in noodles}), 8)
        self.assertEqual(len({d["registry"]["title"] for d in noodles}), 8)
        events = {d["name"]: d["festivals"][0]["festival"] for d in added if d.get("festivals")}
        self.assertEqual(events, {"湖州诸老大粽子": "端午节", "道滘裹蒸粽": "端午节",
                                  "九江煎堆": "春节", "电城炒米饼": "春节"})

    def test_local_foods_and_representative_dishes(self):
        added = [dish for dish in app.ILLUSTRATED.values() if dish.get("archiveDate") == "2027-01-02"]
        self.assertEqual(len(added), 156)
        self.assertEqual(len({dish["province"] for dish in added}), 13)
        city = [dish for dish in added if dish["level"] == "市级"]
        self.assertEqual(len(city), 36)
        self.assertTrue(all("西安市第八批" in dish["registry"]["batch"] for dish in city))
        self.check_regional_foods(city, "公告")
        provincial = [dish for dish in added if dish["level"] == "省级" and dish["verified"] == "名录"]
        self.assertEqual(len(provincial), 85)
        self.check_regional_foods(provincial, "名录")
        national = [dish for dish in added if dish["level"] == "国家级"]
        self.assertEqual(len(national), 27)
        self.check_regional_foods(national, "名录")
        inventory = [dish for dish in added if dish["verified"] == "清单"]
        self.assertEqual(len(inventory), 8)
        for dish in inventory:
            self.assertIn("清单收录的是对应技艺", dish["archive"]["richContent"])
            self.assertIn(".pdf#page=", dish["source"])
        examples = [d for d in added if d.get("related")]
        self.assertEqual(len(examples), 90)
        for dish in examples:
            self.assertIn("关联示例", dish["archive"]["richContent"])
            for key in dish.get("projectDishes", []):
                parent = app.FOOD_BY_ID[key]
                self.assertFalse(parent.get("related"))
                self.assertEqual(parent["province"], dish["province"])
        events = {d["name"]: d["festivals"][0]["festival"] for d in added if d.get("festivals")}
        self.assertEqual(events, {"龙泉黄粿": "春节", "安昌腊肠": "春节", "西安北梢门元宵": "元宵节",
                                  "崇明糕": "春节", "王家沙八宝饭": "春节", "王家沙蟹粉汤团": "元宵节",
                                  "沈大成青团": "清明节", "新塍小月饼": "中秋节", "衢州乌米饭": "立夏",
                                  "婺式桃花糕": "立春", "婺式樱花烙": "春分"})
        rice = app.ILLUSTRATED["food-310114-d73142a78d"]
        self.assertEqual(rice["name"], "徐行蒸糕")
        self.assertEqual({event["festival"] for event in rice["festivals"]}, {"春节", "重阳节"})

    def test_archive_details_cover_national_records_and_survive_catalog_edits(self):
        self.assertLessEqual(app.ARCHIVE_DETAILS.keys(), app.BY_ID.keys())
        for item, dish in app.BY_ID.items():
            with self.subTest(item=item):
                archive = dish.get("archive", {})
                self.assertEqual(app.admin_catalog.archive_details(archive), archive)
                if dish["level"] == "国家级":
                    self.assertTrue(archive.get("craft"))
        admin = self.admin()
        item = "sc6-SC-VIII-137-6-12"
        endpoint = "/api/admin/catalog/dish/" + item
        bundled = app.BY_ID[item]
        legacy = {key: value for key, value in bundled.items() if key not in ("archive", "registry")}
        legacy["summary"] = "此前保存的档案摘要"
        with app.database() as db:
            app.admin_catalog.save_entry(db, "dish", item, legacy)
        record = self.request(endpoint, client=admin)
        self.assertEqual(record["summary"], legacy["summary"])
        self.assertEqual(record["registry"], bundled["registry"])
        self.assertEqual(record["archive"], bundled["archive"])
        self.request(f"/api/reviews/dish/{item}")
        record["archive"] = {"category": "传统技艺", "steps": ["第一道工序"],
                             "references": [{"title": "名录原件", "url": bundled["source"]}]}
        self.request(endpoint, record, client=admin)
        public = next(dish for dish in self.request("/api/catalog")["dishes"] if dish["id"] == item)
        self.assertEqual(public["archive"], record["archive"])
        record["archive"]["references"][0]["url"] = "javascript:void(0)"
        self.status(400, endpoint, record, client=admin)
        self.assertNotIn("archive", app.BY_ID["gx-450100-5"])

    def test_local_archives_expose_recognition_and_project_sources(self):
        catalog = {dish["id"]: dish for dish in self.request("/api/catalog")["dishes"]}
        cases = {
            "gx-450100-2": ("广西", "省级", "名录", "www.gxfybhw.cn"),
            "gx-450223-5": ("广西", "县级", "公告", "www.luzhai.gov.cn"),
            "gx-451281-3": ("广西", "县级", "报道", "gx.people.com.cn"),
            "fj-p7-80": ("福建", "省级", "公告", "www.fujian.gov.cn"),
            "zj-p6-71": ("浙江", "省级", "公告", "www.zj.gov.cn"),
            "sx-yq-m5-20": ("山西", "市级", "公告", "xxgk.yq.gov.cn"),
            "yn-th-c2024-6": ("云南", "县级", "公告", "www.tonghai.gov.cn"),
            "hn-gy-c6-10": ("河南", "县级", "公告", "public.gongyishi.gov.cn"),
        }
        for item, (province, level, verified, host) in cases.items():
            with self.subTest(item=item):
                record = catalog[item]
                self.assertEqual((record["province"], record["level"], record["verified"]),
                                 (province, level, verified))
                self.assertEqual(record["source"].split("/")[2], host)
                self.assertTrue(record["registry"]["title"])
                self.assertTrue(record["registry"]["batch"])
                self.assertTrue(record["archive"]["category"])
        self.assertTrue(catalog["gx-450100-2"]["archive"]["overview"])
        self.assertIn("showdetail.php", catalog["gx-450100-2"]["archive"]["references"][-1]["url"])
        self.assertEqual(catalog["gx-450422-2"]["place"]["code"], "450403")
        self.assertEqual(catalog["gx-450100-5"]["verified"], "待核实")
        self.assertNotIn("registry", catalog["gx-450100-5"])

    def test_archive_submission_stays_private_until_approved(self):
        author, other, admin = self.client(), self.client(), self.admin()
        self.member("archive_author", author)
        self.member("other_author", other)
        key = str(uuid4())
        path = f"/api/archive-submissions/{key}"
        review = f"/api/admin/archive-submissions/{key}"
        body = {"action": "save", "target": None, "baseRevision": "", "version": 0, "data": {"name": "投稿演练档案"}}
        self.status(401, path, body)
        draft = self.request(path, body, client=author)
        self.assertEqual(draft["status"], "draft")
        self.status(404, path, client=other)
        self.status(404, review, client=admin)
        self.status(403, "/api/admin/archive-submissions", client=author)
        body.update(action="submit", version=draft["version"])
        self.status(400, path, body, client=author)

        record = {"name": "投稿演练档案", "projectTitle": "演练传统茶制作技艺", "province": "浙江", "city": "绍兴市",
                  "category": "茶饮", "level": "市级", "summary": "用于验证投稿审核的示例内容。",
                  "sourceTitle": "绍兴市代表性项目名录", "source": "https://example.org/catalog",
                  "archive": {"category": "传统技艺", "references": [{"title": "资料", "url": "https://example.org/detail"}]}}
        body.update(data=record, changeNote="补充地方名录档案")
        pending = self.request(path, body, client=author)
        self.assertEqual(pending["status"], "pending")
        self.status(409, path, {**body, "version": pending["version"]}, client=author)
        published_id = f"archive-{key}"
        self.assertNotIn(published_id, {row["id"] for row in self.request("/api/catalog")["dishes"]})
        self.status(404, f"/api/archive-history/{published_id}")
        judgment = {"action": "approve", "version": pending["version"]}
        self.status(403, review, judgment, client=other)
        self.status(400, review, {**judgment, "action": "return"}, client=admin)
        returned = self.request(review, {**judgment, "action": "return", "note": "请补充技艺内容"}, client=admin)
        self.assertEqual(self.request(path, client=author)["reviewNote"], "请补充技艺内容")
        body.update(version=returned["version"], data={**record, "archive": {**record["archive"], "craft": "摊青后揉制。"}})
        resubmitted = self.request(path, body, client=author)
        decision = {**judgment, "version": resubmitted["version"]}
        result = self.request(review, decision, client=admin)
        self.assertEqual((result["status"], result["publishedId"]), ("approved", published_id))
        self.status(409, review, decision, client=admin)
        published = next(row for row in self.request("/api/catalog")["dishes"] if row["id"] == published_id)
        self.assertEqual(published["archive"]["craft"], "摊青后揉制。")
        self.assertEqual(published["sourceTitle"], record["sourceTitle"])
        rows = self.request(f"/api/archive-history/{published_id}")["rows"]
        self.assertEqual((len(rows), rows[0]["created"], rows[0]["changeNote"]), (1, 1, body["changeNote"]))

    def test_competing_archive_edits_preserve_published_changes_and_identity(self):
        author, admin = self.client(), self.admin()
        self.member("revision_author", author)
        base = self.request("/api/archive-edit/luosifen", client=author)
        contents = base["data"]
        contents["archive"]["category"] = "传统技艺"
        contents["summary"] = "补充柳州螺蛳粉的公开项目概况。"
        body = {"action": "submit", "version": 0, "target": "luosifen", "baseRevision": base["revision"],
                "changeNote": "补充项目概况", "data": contents}
        candidates = [self.request(f"/api/archive-submissions/{uuid4()}", body, client=author) for _ in range(2)]
        review = "/api/admin/archive-submissions/"
        self.request(review + candidates[0]["id"], {"action": "approve", "version": 1}, client=admin)
        self.status(409, review + candidates[1]["id"], {"action": "approve", "version": 1}, client=admin)
        stale = self.request(review + candidates[1]["id"], client=admin)
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["status"], "pending")
        record = self.request("/api/admin/catalog/dish/luosifen", client=admin)
        for field in ("id", "image", "position", "place", "ingredients", "techniques"):
            self.assertEqual(record[field], app.BY_ID["luosifen"][field])
        self.assertEqual(record["registry"]["id"], app.BY_ID["luosifen"]["registry"]["id"])
        self.assertEqual(record["archive"]["overview"], contents["summary"])

    def card_hand(self, offset=0):
        keys = sorted(app.CARD_POOL.powers, key=app.CARD_POOL.powers.__getitem__)
        return [keys[index + offset] for index in (100, 110, 120)]

    def deal_cards(self, client, hand):
        with patch.object(app.CARD_POOL, "pick", side_effect=([card] for card in hand)):
            for _ in hand:
                self.request("/api/cards/draw", {"requestId": str(uuid4()), "count": 1}, client=client)
        return hand

    def test_card_guide_progress_follows_account_actions(self):
        client = self.client()
        self.member("new_collector", client)

        def guide(action, **body):
            return self.request("/api/cards/guide", {"action": action, **body}, client=client)["profile"]

        def card_action(action, **body):
            return self.request(f"/api/cards/{action}", {"requestId": str(uuid4()), **body}, client=client)["profile"]

        # Account creation, a later login, and entering the cards page are not tutorial consent.
        self.assertIsNone(self.request("/api/cards", client=client)["profile"]["guide"])
        client = self.client()
        self.member("new_collector", client, login=True)
        self.assertIsNone(self.request("/api/cards/profile", client=client)["profile"]["guide"])
        self.assertIsNone(guide("finish")["guide"])
        self.assertEqual(guide("start")["guide"]["step"], 0)
        self.assertEqual(guide("finish")["guide"]["step"], 0)
        hand = self.deal_cards(client, self.card_hand())
        profile = self.request("/api/cards/profile", client=client)["profile"]
        self.assertEqual(profile["guide"]["step"], 1)
        self.status(400, "/api/cards/guide", {"action": "deck", "cards": [hand[0]] * 3}, client=client)
        profile = guide("deck", cards=hand)
        self.assertEqual(profile["guide"], {"step": 2, "deck": hand})
        self.assertEqual(profile["defense"], [])
        self.assertEqual(card_action("battle", cards=hand)["guide"]["step"], 3)
        profile = card_action("sell", card=hand[0], quantity=1)
        self.assertEqual(profile["guide"]["step"], 4)
        self.assertNotIn(hand[0], profile["owned"])
        self.assertTrue(self.request("/api/cards/leaderboard")["battle"])
        self.assertEqual(guide("finish")["guide"]["step"], 5)

    def test_card_pool_draws_and_battle_ownership(self):
        guest = self.request("/api/cards")
        self.assertIsNone(guest["profile"])
        powers = {f"{row['id']}:{grade}": power for row in guest["projects"]
                  for grade, power in row["powers"].items()}
        self.assertEqual(len(guest["projects"]), len(app.FOOD_BY_ID))
        self.assertEqual(len(powers), len(app.FOOD_BY_ID) * 3)
        self.assertEqual(len(set(powers.values())), len(app.FOOD_BY_ID) * 3)
        draw = {"requestId": str(uuid4()), "count": 1}
        self.status(401, "/api/cards/draw", draw)
        first, second = self.client(), self.client()
        challenger = self.member("challenger", first)
        defender = self.member("defender", second)
        hand = self.card_hand()
        with patch.object(app.CARD_POOL, "pick", return_value=hand[:1]):
            results = self.request("/api/cards/draw", draw, client=first)
        self.assertEqual(self.request("/api/cards/draw", draw, client=first), results)
        self.assertEqual(results["profile"]["wallet"], {"draws": 2})
        self.deal_cards(first, hand[1:])
        self.assertEqual(self.request("/api/cards", client=first)["profile"]["owned"], dict.fromkeys(hand, 1))
        self.status(400, "/api/cards/deck", {"cards": [hand[0]] * 3}, client=first)
        self.status(403, "/api/cards/deck", {"cards": hand}, client=second)
        opposing_hand = self.deal_cards(second, self.card_hand(1))
        with patch.object(app.CARD_POOL, "cpu_deck", return_value=hand):
            cpu = self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": hand}, client=first)
        self.assertEqual(cpu["battle"]["result"], "tie")
        self.assertEqual(cpu["battle"]["mode"], "cpu")
        self.assertEqual(cpu["profile"]["wallet"], {"draws": 0})
        with app.database() as db:
            rating_before = app.community._card_elo(db, challenger["id"])
        self.assertNotEqual(rating_before, 1000)
        self.assertNotIn("elo", cpu["profile"])
        self.request("/api/cards/deck", {"cards": opposing_hand}, client=second)
        battle = {"requestId": str(uuid4()), "cards": hand}
        with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
            fought = self.request("/api/cards/battle", {**battle, "opponent": challenger["id"], "power": 99999}, client=first)
        self.assertEqual(fought["battle"]["mode"], "player")
        self.assertEqual(fought["battle"]["opponent"]["name"], "defender")
        self.assertEqual(self.request("/api/cards/battle", battle, client=first), fought)
        your_score, other_score = (sum(powers[card] for card in deck) for deck in (hand, opposing_hand))
        self.assertEqual((fought["battle"]["player"]["total"], fought["battle"]["opponent"]["total"]),
                         (your_score, other_score))
        expected = "win" if your_score > other_score else "loss" if your_score < other_score else "tie"
        self.assertEqual(fought["battle"]["result"], expected)
        self.assertNotIn("elo", fought["battle"])
        with app.database() as db:
            challenger_rating = app.community._card_elo(db, challenger["id"])
            defender_rating = app.community._card_elo(db, defender["id"])
        self.assertLess(challenger_rating, rating_before)
        self.assertGreater(defender_rating, 1000)
        self.assertEqual(challenger_rating + defender_rating, rating_before + 1000)
        self.assertEqual(fought["profile"]["wallet"], {"draws": int(expected == "win")})
        opponent = self.request("/api/cards", client=second)["profile"]
        self.assertEqual(opponent["wallet"], {"draws": int(expected == "loss")})
        self.assertEqual(opponent["battles"][0]["player"]["total"], other_score)
        self.assertEqual(opponent["battles"][0]["result"], {"win": "loss", "loss": "win", "tie": "tie"}[expected])
        self.assertNotIn("elo", opponent["battles"][0])
        self.assertNotIn("elo", self.request("/api/cards/leaderboard"))
        with patch.object(app.CARD_POOL, "cpu_deck", return_value=opposing_hand):
            own_defense = self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": opposing_hand}, client=second)
        self.assertEqual(own_defense["battle"]["mode"], "cpu")
        self.request("/api/cards/deck", {"cards": []}, client=second)
        switched = self.request("/api/cards/battle", {**battle, "requestId": str(uuid4())}, client=first)
        self.assertEqual(switched["battle"]["mode"], "cpu")

    def test_unlimited_cpu_wins_earn_draws_after_points_cap(self):
        client = self.client()
        user = self.member("cpu_matches", client)
        ranked_cards = sorted(app.CARD_POOL.powers, key=app.CARD_POOL.powers.__getitem__)
        strongest = self.deal_cards(client, ranked_cards[-3:])
        with (patch.object(app.CARD_POOL, "cpu_deck", return_value=ranked_cards[:3]),
              patch.object(app.community, "_card_day", return_value="2026-12-05"),
              patch.object(app.community, "now_text", return_value="2026-12-05T04:00:00+00:00")):
            for number in range(1, 6):
                battle = {"requestId": str(uuid4()), "cards": strongest}
                result = self.request("/api/cards/battle", battle, client=client)
                self.assertEqual(result["battle"]["result"], "win")
                self.assertEqual(result["battle"]["winDraws"], 1)
                self.assertFalse(result["battle"]["ranked"])
                self.assertEqual(result["profile"]["wallet"], {"draws": number})
                self.assertEqual(result["profile"]["points"], 300 + 20 * min(number, 3))
                self.assertEqual(self.request("/api/cards/battle", battle, client=client), result)
            self.assertEqual(self.request("/api/cards/leaderboard")["battle"],
                             [{"username": "cpu_matches", "wins": 5, "losses": 0}])
        with app.database() as db:
            self.assertGreater(app.community._card_elo(db, user["id"]), 1000)

    def test_matchmaking_rejects_mismatched_elo_and_card_power(self):
        first, second = self.client(), self.client()
        self.member("match_first", first)
        rival = self.member("match_second", second)
        deck = self.deal_cards(first, self.card_hand())
        reasonable = self.deal_cards(second, self.card_hand(2))
        far_stronger = sorted(app.CARD_POOL.powers, key=app.CARD_POOL.powers.__getitem__)[-3:]
        self.deal_cards(second, far_stronger)
        self.request("/api/cards/deck", {"cards": far_stronger}, client=second)
        data = {"requestId": str(uuid4()), "cards": deck}
        result = self.request("/api/cards/battle", data, client=first)["battle"]
        self.assertEqual(result["mode"], "cpu")
        self.assertLess(abs(result["opponent"]["total"] - result["player"]["total"]), 250)
        self.request("/api/cards/deck", {"cards": reasonable}, client=second)
        with app.database() as db:
            db.execute("INSERT INTO card_elo VALUES (?, 1250)", (rival["id"],))
        result = self.request("/api/cards/battle", {**data, "requestId": str(uuid4())}, client=first)["battle"]
        self.assertEqual(result["mode"], "cpu")
        self.assertNotIn("elo", result)

    def test_matchmaking_prefers_closer_history_at_similar_power(self):
        player, nearby, distant = self.client(), self.client(), self.client()
        self.member("match_player", player)
        self.member("match_nearby", nearby)
        distant_user = self.member("match_distant", distant)
        hand = self.deal_cards(player, self.card_hand())
        for client, offset in ((nearby, 8), (distant, 1)):
            guard = self.deal_cards(client, self.card_hand(offset))
            self.request("/api/cards/deck", {"cards": guard}, client=client)
        with app.database() as db:
            db.execute("INSERT INTO card_elo VALUES (?, 1170)", (distant_user["id"],))
        with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
            battle = self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": hand}, client=player)["battle"]
        self.assertEqual(battle["opponent"]["name"], "match_nearby")

    def test_card_rewards_from_reviews_and_share_visits(self):
        sender, visitor, third = self.client(), self.client(), self.client()
        self.member("sender", sender)
        self.member("visitor", visitor)
        self.member("another", third)
        reviews = ["/api/reviews/dish/luosifen", "/api/reviews/workshop/luosifen", *(
            f"/api/reviews/dish/{item}" for item in list(app.BY_ID)[:8] if item != "luosifen"
        )]
        for route in reviews[:3]:
            self.assertEqual(self.request(route, {"rating": 5}, client=sender)["cardReward"], {"draws": 1})
        self.assertNotIn("cardReward", self.request(reviews[0], {"rating": 4}, client=sender))
        self.request(reviews[0], {}, client=sender)
        self.assertNotIn("cardReward", self.request(reviews[0], {"rating": 3}, client=sender))
        self.assertNotIn("cardReward", self.request(reviews[3], {"rating": 3}, client=sender))
        share = self.request("/api/cards/share", {}, client=sender)
        self.assertEqual(self.request("/api/cards/share", {}, client=sender), share)
        self.status(401, "/api/cards/accept-share", share)
        self.assertFalse(self.request("/api/cards/accept-share", share, client=sender)["rewarded"])
        self.assertTrue(self.request("/api/cards/accept-share", share, client=visitor)["rewarded"])
        self.assertFalse(self.request("/api/cards/accept-share", share, client=visitor)["rewarded"])
        self.assertFalse(self.request("/api/cards/accept-share", share, client=third)["rewarded"])
        other_share = self.request("/api/cards/share", {}, client=third)
        self.assertFalse(self.request("/api/cards/accept-share", other_share, client=visitor)["rewarded"])
        self.assertEqual(self.request("/api/cards", client=sender)["profile"]["wallet"], {"draws": 7})

    def test_card_buyback_keeps_defense_and_credits_bulk_sales_once(self):
        seller, other_device = self.client(), self.client()
        user = self.member("buyback_seller", seller)
        self.member("buyback_seller", other_device, login=True)
        deck = self.deal_cards(seller, self.card_hand())
        smallest, duplicate, largest = deck
        self.request("/api/cards/deck", {"cards": deck}, client=seller)
        sale = {"card": smallest, "requestId": str(uuid4()), "quantity": 1}
        self.status(409, "/api/cards/sell", sale, client=seller)
        with app.database() as db:
            db.execute("UPDATE card_holdings SET quantity=3 WHERE user_id=? AND card=?", (user["id"], duplicate))
        auto = {"order": "grade", "requestId": str(uuid4()), "quantity": 2}
        bought_back = self.request("/api/cards/sell", auto, client=seller)
        self.assertEqual(bought_back["earned"], 10)
        self.assertEqual(bought_back["orders"][0]["items"], [{"card": duplicate, "quantity": 2}])
        self.assertEqual(bought_back["profile"]["owned"], dict.fromkeys(deck, 1))
        self.assertEqual(self.request("/api/cards/sell", auto, client=seller), bought_back)
        self.request("/api/cards/deck", {"cards": []}, client=seller)
        batch = self.request("/api/cards/sell", {"order": "power", "requestId": str(uuid4()), "quantity": 2}, client=seller)
        self.assertEqual(batch["orders"][0]["items"], [{"card": smallest, "quantity": 1}, {"card": duplicate, "quantity": 1}])
        self.assertEqual(batch["profile"]["owned"], {largest: 1})

        def sell(args):
            client, request_id = args
            try:
                return self.request("/api/cards/sell", {**sale, "card": largest, "requestId": request_id}, client=client)
            except HTTPError as error:
                with error:
                    self.assertEqual(error.code, 409)
                return None

        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(sell, ((seller, str(uuid4())), (other_device, str(uuid4())))))
        self.assertEqual(sum(outcome is not None for outcome in outcomes), 1)
        self.assertEqual(self.request("/api/cards", client=seller)["profile"]["points"], 325)
        self.assertEqual(len(self.request("/api/cards/market", client=seller)["orders"]), 3)

    def test_bulk_buyback_sells_duplicates_or_b_cards_only(self):
        member = self.client()
        user_id = self.member("bulk_buyback", member)["id"]
        deck = self.deal_cards(member, self.card_hand())
        rare = max(app.CARD_POOL.powers, key=app.CARD_POOL.powers.__getitem__)
        with app.database() as db:
            db.execute("UPDATE card_holdings SET quantity=2 WHERE user_id=? AND card=?", (user_id, deck[0]))
            db.execute("INSERT INTO card_holdings VALUES (?, ?, 3)", (user_id, rare))
        self.request("/api/cards/deck", {"cards": deck}, client=member)
        duplicate = {"requestId": str(uuid4()), "order": "duplicates", "quantity": 3}
        sale = self.request("/api/cards/sell", duplicate, client=member)
        self.assertEqual(sale["earned"], 65)
        self.assertEqual(sale["profile"]["owned"], dict.fromkeys([*deck, rare], 1))
        self.assertEqual(self.request("/api/cards/sell", duplicate, client=member), sale)
        low = {"requestId": str(uuid4()), "order": "tier-b", "quantity": 3}
        self.status(409, "/api/cards/sell", low, client=member)
        self.request("/api/cards/deck", {"cards": []}, client=member)
        sale = self.request("/api/cards/sell", low, client=member)
        self.assertEqual(sale["earned"], 15)
        self.assertEqual(sale["profile"]["owned"], {rare: 1})

    def test_old_open_listings_return_without_repeating_or_losing_orders(self):
        seller, buyer = self.client(), self.client()
        seller_id = self.member("old_seller", seller)["id"]
        buyer_id = self.member("old_buyer", buyer)["id"]
        card = self.deal_cards(seller, self.card_hand()[:1])[0]
        with app.database() as db:
            db.executemany(
                """INSERT INTO card_listings (seller, request_id, card, price, state, buyer, created_at, closed_at)
                   VALUES (?, ?, ?, 100, ?, ?, '2026-10-01T00:00:00+00:00', ?)""",
                [(seller_id, str(uuid4()), card, "open", None, None) for _ in range(2)] +
                [(seller_id, str(uuid4()), card, "sold", buyer_id, "2026-10-01T01:00:00+00:00")],
            )
        app.initialize()
        app.initialize()
        self.assertEqual(self.request("/api/cards", client=seller)["profile"]["owned"], {card: 3})
        self.assertEqual(self.request("/api/cards/market", client=seller)["orders"][0]["points"], 100)
        self.assertEqual(self.request("/api/cards/market", client=buyer)["orders"][0]["points"], -100)

    def test_ten_draws_apply_tickets_then_points_as_one_charge(self):
        member = self.client()
        self.member("ten_cards", member)
        draw = {"requestId": str(uuid4()), "count": 10, "maxPoints": 105}
        first = self.request("/api/cards/draw", draw, client=member)
        self.assertEqual(len(set(first["cards"])), 10)
        self.assertEqual(first["profile"]["wallet"], {"draws": 0})
        self.assertEqual(first["profile"]["points"], 195)
        self.assertEqual(self.request("/api/cards/draw", draw, client=member), first)
        self.status(409, "/api/cards/draw", {**draw, "requestId": str(uuid4())}, client=member)
        self.status(400, "/api/cards/draw", {"requestId": str(uuid4()), "count": 3}, client=member)
        second = self.request("/api/cards/draw", {**draw, "requestId": str(uuid4()), "maxPoints": 150}, client=member)
        self.assertEqual(second["profile"]["points"], 45)
        select = self.request("/api/cards/draw", {"requestId": str(uuid4()), "count": 1, "pack": "select"}, client=member)
        self.assertEqual(select["profile"]["points"], 0)
        self.assertIn(select["cards"][0][-1], ("A", "S"))
        self.request("/api/reviews/dish/luosifen", {"rating": 5}, client=member)
        self.status(409, "/api/cards/draw", {**draw, "requestId": str(uuid4()), "maxPoints": 135}, client=member)
        profile = self.request("/api/cards", client=member)["profile"]
        self.assertEqual(profile["wallet"], {"draws": 1})
        self.assertEqual(profile["points"], 0)

    def test_card_profile_refresh_reflects_a_sale_from_another_device(self):
        first, second = self.client(), self.client()
        member = self.member("card_sync", first)
        self.member("card_sync", second, login=True)
        card = self.deal_cards(first, self.card_hand()[:1])[0]
        with app.database() as db:
            db.execute("UPDATE card_wallets SET draws=0 WHERE user_id=?", (member["id"],))
            db.execute("INSERT INTO card_points VALUES (?, 10)", (member["id"],))
        self.status(401, "/api/cards/profile")
        self.status(401, "/api/cards/profile", client=first, account=member["id"] + 1)
        before = self.request("/api/cards/profile", client=first)["profile"]
        self.assertEqual(before["points"], 10)
        purchase = {"count": 1, "maxPoints": 15, "requestId": str(uuid4())}
        self.status(409, "/api/cards/draw", purchase, client=first)
        sale = self.request("/api/cards/sell", {"card": card, "quantity": 1, "requestId": str(uuid4())}, client=second)
        refreshed = self.request("/api/cards/profile", client=first)
        self.assertEqual(refreshed, {"profile": sale["profile"]})
        self.assertEqual(refreshed["profile"]["points"], 15)
        self.assertEqual(self.request("/api/cards/draw", purchase, client=first)["profile"]["points"], 0)

    def test_daily_points_select_pack_and_ranked_rematches(self):
        first, second = self.client(), self.client()
        self.member("rank_first", first)
        self.member("rank_second", second)
        with (patch.object(app.community, "_card_day", return_value="2026-12-02"),
              patch.object(app.community, "now_text", return_value="2026-12-02T04:00:00+00:00")):
            self.assertTrue(self.request("/api/cards/daily", {}, client=first)["claimed"])
            profile = self.request("/api/cards/daily", {}, client=first)
            self.assertFalse(profile["claimed"])
            self.assertEqual(profile["profile"]["points"], 380)
            self.assertEqual(profile["profile"]["wallet"], {"draws": 4})
            special = {"count": 1, "pack": "select", "requestId": str(uuid4())}
            opened = self.request("/api/cards/draw", special, client=first)
            self.assertIn(opened["cards"][0][-1], ("A", "S"))
            self.assertEqual(opened["profile"]["points"], 335)
            self.assertEqual(self.request("/api/cards/draw", special, client=first), opened)
            deck = self.deal_cards(first, self.card_hand())
            opponent = self.deal_cards(second, self.card_hand(1))
            self.request("/api/cards/deck", {"cards": opponent}, client=second)
            self.request("/api/cards/deck", {"cards": deck}, client=first)
            pk = {"requestId": str(uuid4()), "cards": deck}
            with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
                ranked = self.request("/api/cards/battle", pk, client=first)["battle"]
            self.assertTrue(ranked["ranked"])
            rematch = {"requestId": str(uuid4()), "cards": opponent}
            with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
                replay = self.request("/api/cards/battle", rematch, client=second)["battle"]
            self.assertFalse(replay["ranked"])
            self.assertEqual(replay["points"], 0)
            board = self.request("/api/cards/leaderboard")
            self.assertEqual(board["week"], "2026-11-30")
            self.assertEqual(board["battle"], [{"username": "rank_second", "wins": 2, "losses": 0},
                                               {"username": "rank_first", "wins": 0, "losses": 2}])
            third = self.client()
            self.member("rank_third", third)
            third_deck = self.deal_cards(third, self.card_hand(9))
            self.request("/api/cards/deck", {"cards": third_deck}, client=third)
            with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
                next_match = self.request("/api/cards/battle", {**pk, "requestId": str(uuid4())}, client=first)["battle"]
            self.assertEqual(next_match["opponent"]["name"], "rank_third")
            self.assertTrue(next_match["ranked"])
        with patch.object(app.community, "_card_day", return_value="2026-12-07"):
            self.assertTrue(self.request("/api/cards/daily", {}, client=first)["claimed"])
            self.assertEqual(self.request("/api/cards/leaderboard")["battle"], [])

    def test_weekly_board_counts_cpu_and_both_players_at_local_week_boundary(self):
        first = self.member("week_first", self.client())["id"]
        second = self.member("week_second", self.client())["id"]
        third = self.member("week_third", self.client())["id"]
        matches = [
            (first, None, "win", "2026-11-29T15:59:59+00:00"),
            (first, None, "win", "2026-11-29T16:00:00+00:00"),
            (first, second, "win", "2026-12-05T01:00:00+00:00"),
            (first, second, "loss", "2026-12-05T02:00:00+00:00"),
            (first, None, "loss", "2026-12-05T03:00:00+00:00"),
            (third, None, "win", "2026-12-05T04:00:00+00:00"),
            (third, None, "win", "2026-12-05T05:00:00+00:00"),
            (second, None, "tie", "2026-12-05T05:00:00+00:00"),
            (second, None, "win", "2026-12-06T16:00:00+00:00"),
        ]
        with app.database() as db:
            db.executemany("INSERT INTO card_battles VALUES (?, ?, ?, ?, ?)",
                           [(player, str(uuid4()), opponent, json.dumps({"result": outcome}), played_at)
                            for player, opponent, outcome, played_at in matches])
        with patch.object(app.community, "_card_day", return_value="2026-12-05"):
            board = self.request("/api/cards/leaderboard")
        self.assertEqual(board["battle"], [{"username": "week_third", "wins": 2, "losses": 0},
                                           {"username": "week_first", "wins": 2, "losses": 2},
                                           {"username": "week_second", "wins": 1, "losses": 1}])

    def test_matchmaking_randomizes_player_and_cpu(self):
        first, second, third = self.client(), self.client(), self.client()
        self.member("rand_player", first)
        self.member("rand_boss", second)
        self.member("rand_alt", third)
        player_hand = self.deal_cards(first, self.card_hand(0))
        boss_hand = self.deal_cards(second, self.card_hand(2))
        alt_hand = self.deal_cards(third, self.card_hand(1))
        self.request("/api/cards/deck", {"cards": boss_hand}, client=second)

        real_randbelow = app.community.secrets.randbelow
        rolls = iter([10, 60])

        def fake_randbelow(limit):
            return next(rolls) if limit == 100 else real_randbelow(limit)

        with patch.object(app.community, "_card_day", return_value="2026-12-06"):
            with patch.object(app.community.secrets, "randbelow", side_effect=fake_randbelow):
                first_match = self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": player_hand}, client=first)
                second_match = self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": player_hand}, client=first)
            self.assertEqual(first_match["battle"]["mode"], "player")
            self.assertEqual(first_match["battle"]["opponent"]["name"], "rand_boss")
            self.assertEqual(second_match["battle"]["mode"], "cpu")

            # When multiple humans are available for rematches, consecutive matches do not repeat the same user.
            self.request("/api/cards/deck", {"cards": alt_hand}, client=third)
            with patch.object(app.CARD_POOL, "_prefer_cpu", return_value=False):
                names = [
                    self.request("/api/cards/battle", {"requestId": str(uuid4()), "cards": player_hand}, client=first)["battle"]["opponent"]["name"]
                    for _ in range(3)
                ]
            self.assertEqual(names, ["rand_alt", "rand_boss", "rand_alt"])


if __name__ == "__main__":
    unittest.main()
