"""Service-level integration of current catalog, DeepSeek selection and fallbacks (no network)."""
from contextlib import contextmanager
import sqlite3
import unittest
from unittest.mock import patch

import app
import community as guide

REQUEST = "我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并列出对应档案吗？"
MODEL = {"enabled": True, "endpoint": "https://api.deepseek.com/chat/completions",
         "model": "deepseek-flash", "apiKey": "dummy-tests-only", "dailyLimit": 8, "webEnabled": True}
WEB = {"title": "机构的公开公告", "url": "https://example.com/public-notice"}


class HybridGuide(unittest.TestCase):
    @contextmanager
    def budget(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript(guide.SCHEMA)
            yield db

    def test_original_route_keeps_deepseek_and_distinct_provenance(self):
        def provider(settings, question, history, records):
            self.assertTrue(settings["webEnabled"])
            self.assertEqual(question, REQUEST)
            self.assertEqual(settings["catalogContext"]["scopeLabel"], "广西")
            self.assertGreater(settings["catalogContext"]["scopeTotal"], 200)
            self.assertEqual(len(settings["catalogContext"]["days"]), 2)
            self.assertGreater(len(records), 2)
            return {"answer": "第1天参考[1]。第2天参考[3]；出发前可先查公开公告〔网1〕。",
                    "webSources": [WEB], "shops": [
                        {"day":1,"area":"广西 · 柳州市","name":"模拟示例米粉店","note":"尝石螺汤底","sourceIndex":1}]}
        with patch.object(guide, "_guide_provider", side_effect=provider) as call:
            result = guide.heritage_answer(REQUEST, [], app.BY_ID, MODEL, self.budget)
            call.assert_called_once()
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["webSources"], [WEB])
        self.assertEqual(result["shops"][0]["sourceIndex"], 1)
        self.assertIn("不是完整名录", result["answer"])
        self.assertTrue(all(row["province"] == "广西" for row in result["sources"]))

    def test_shop_followup_reuses_previous_itinerary(self):
        history = [{"role":"user", "content":REQUEST}]
        _, route, meta = guide._guide_retrieval("能列几个代表性品牌吗？", history, app.BY_ID)
        self.assertTrue(route)
        self.assertEqual(meta["scopeLabel"], "广西")
        self.assertEqual(len(meta["days"]), 2)

    def test_no_verified_web_results_uses_public_archive_fallback(self):
        with patch.object(guide, "_guide_provider", return_value={"answer": "不应直接可信的回答[1]", "webSources": []}):
            result = guide.heritage_answer(REQUEST, [], app.BY_ID, MODEL, self.budget)
        self.assertEqual(result["mode"], "archive")
        self.assertNotIn("webSources", result)
        self.assertTrue(result["shops"])
        self.assertTrue(all(s["sourceKind"] == "landmark" for s in result["shops"]))
        self.assertTrue(all(result["landmarkSources"][s["sourceIndex"]-1]["url"].startswith("https://")
                            for s in result["shops"]))
        self.assertIn("未取得可核对", result["answer"])
        self.assertNotIn("不应直接可信", result["answer"])

    def test_archive_question_and_unsupported_models_do_not_use_search(self):
        calls = []
        def provider(settings, question, history, records):
            calls.append(settings["webEnabled"])
            return "根据站内档案，[1]记载了相关饮食技艺。"
        with patch.object(guide, "_guide_provider", side_effect=provider):
            local = guide.heritage_answer("柳州螺蛳粉怎么制作？", [], app.BY_ID, MODEL, self.budget)
            unsupported = guide.heritage_answer(REQUEST, [], app.BY_ID, {**MODEL, "model": "deepseek-chat"}, self.budget)
        self.assertEqual(calls, [False, False])
        self.assertEqual(local["mode"], "ai")
        self.assertEqual(unsupported["mode"], "ai")
        self.assertNotIn("webSources", unsupported)
        self.assertEqual(unsupported["webStatus"], "unsupported")
        self.assertNotIn("webStatus", local)
        with patch.object(guide, "_guide_provider", return_value="参考[1]。") as provider:
            disabled = guide.heritage_answer(REQUEST, [], app.BY_ID, {**MODEL, "webEnabled": False}, self.budget)
        self.assertFalse(provider.call_args.args[0]["webEnabled"])
        self.assertEqual(disabled["webStatus"], "disabled")
        self.assertTrue(disabled["shops"])

    def test_store_question_with_archive_but_without_route_uses_search(self):
        self.assertTrue(guide._guide_should_search("柳州螺蛳粉有哪些代表性品牌？", False, True))
        self.assertFalse(guide._guide_should_search("柳州螺蛳粉怎么做？", False, True))
