import json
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
        self.assertGreaterEqual(len(app.BY_ID), 500)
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

    def test_score_history_ownership_and_retries(self):
        self.assertEqual(self.request("/api/health"), {"ok": True})
        self.assertEqual(len(self.request("/api/catalog")["dishes"]), len(app.BY_ID))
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


if __name__ == "__main__":
    unittest.main()
