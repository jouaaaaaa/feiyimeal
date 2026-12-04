import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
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

    def request(self, path, data=None, player=None, origin=None):
        headers = {"X-Player": player or self.player}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if origin:
            headers["Origin"] = origin
        req = Request(self.base + path, headers=headers, data=json.dumps(data).encode() if data is not None else None)
        with urlopen(req, timeout=4) as response:
            return json.load(response)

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

    def test_online_map_is_opt_in(self):
        with patch.object(app, "AMAP_KEY", ""), patch.object(app, "TIANDITU_KEY", ""):
            self.assertEqual(self.request("/api/catalog")["tiandituKey"], "")
            with urlopen(self.base, timeout=4) as response:
                self.assertNotIn("tianditu.gov.cn", response.headers["Content-Security-Policy"])
        with patch.object(app, "AMAP_KEY", ""), patch.object(app, "TIANDITU_KEY", "browser-test-key"):
            self.assertEqual(self.request("/api/catalog")["tiandituKey"], "browser-test-key")
            with urlopen(self.base + "/online-map.js", timeout=4) as response:
                policy = response.headers["Content-Security-Policy"]
                self.assertIn("https://*.tianditu.gov.cn", policy)
                self.assertNotIn("https://*.amap.com", policy)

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


if __name__ == "__main__":
    unittest.main()
