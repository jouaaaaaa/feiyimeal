"""Mandatory DeepSeek Search API integration, with no external calls in tests."""
from contextlib import contextmanager
import json
import sqlite3
import unittest
from unittest.mock import patch

import app
import community as guide

REQUEST = "我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并列出对应档案吗？"
MODEL = {"enabled": True, "endpoint": "https://api.deepseek.com/chat/completions",
         "model": "deepseek-flash", "apiKey": "dummy-tests-only", "dailyLimit": 8, "webEnabled": False}
PAGE = "https://wlt.gxzf.gov.cn/food/liuzhou"
SR = {"results": [{"title": "广西文旅 · 柳州市风味推荐", "url": PAGE,
                   "snippet": "柳州市的示例石螺米粉店，代表性菜品是螺蛳粉。"}]}


def completion(content):
    return {"choices": [{"finish_reason": "stop", "message": {"content": content}}]}


class HybridGuide(unittest.TestCase):
    @contextmanager
    def budget(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript(guide.SCHEMA)
            yield db

    def test_route_searches_before_model_even_with_legacy_web_flag_false(self):
        answer = "### 第一天 · 柳州\n\n- 柳州螺蛳粉[1]。\n\n### 第二天 · 桂林\n\n- 档案[3]。\n【店铺】1 | 示例石螺米粉店 | 尝石螺汤底〔网1〕"
        with patch.object(guide, "_guide_post_json", side_effect=[SR, completion(answer)]) as post:
            result = guide.heritage_answer(REQUEST, [], app.BY_ID, MODEL, self.budget)
        self.assertEqual([x.args[0].path for x in post.call_args_list], ["/v1/tools/search", "/chat/completions"])
        self.assertTrue(all(x.args[0].hostname == "api.deepseek.com" for x in post.call_args_list))
        query = post.call_args_list[0].args[2]["query"]
        self.assertIn("柳州", query)
        self.assertIn("桂林", query)
        self.assertLessEqual(len(query), 128)
        self.assertNotIn("tools", post.call_args_list[1].args[2])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["webSources"], [{"title": "广西文旅 · 柳州市风味推荐", "url": PAGE}])
        self.assertEqual(result["shops"][0]["name"], "示例石螺米粉店")
        self.assertIn("不是完整名录", result["answer"])
        self.assertTrue(all(row["province"] == "广西" for row in result["sources"]))

    def test_simple_archive_question_also_searches(self):
        with patch.object(guide, "_guide_post_json", side_effect=[SR, completion("见档案[1]，并参考〔网1〕。")]) as post:
            result = guide.heritage_answer("柳州螺蛳粉怎么做？", [], app.BY_ID, MODEL, self.budget)
        self.assertEqual(post.call_args_list[0].args[0].path, "/v1/tools/search")
        self.assertEqual(result["webSources"][0]["url"], PAGE)

    def test_shop_followup_reuses_previous_itinerary(self):
        history = [{"role": "user", "content": REQUEST}]
        _, route, meta = guide._guide_retrieval("能列几个代表性品牌吗？", history, app.BY_ID)
        self.assertTrue(route)
        self.assertEqual(meta["scopeLabel"], "广西")
        self.assertEqual(len(meta["days"]), 2)

    def test_failure_and_no_results_fall_back_without_model_call(self):
        for sr, state in (({"results": []}, "no_sources"), (None, "search_failed")):
            with patch.object(guide, "_guide_post_json", return_value=sr) as post:
                result = guide.heritage_answer(REQUEST, [], app.BY_ID, MODEL, self.budget)
            post.assert_called_once()
            self.assertEqual(result["mode"], "archive")
            self.assertEqual(result["webStatus"], state)
            self.assertNotIn("webSources", result)
            self.assertTrue(all(s["sourceKind"] == "landmark" for s in result["shops"]))

    def test_hallucinated_citation_does_not_count_and_private_queries_never_connect(self):
        with patch.object(guide, "_guide_post_json", side_effect=[SR, completion("仅有一个不存在的引用〔网9〕")]):
            bad = guide.heritage_answer(REQUEST, [], app.BY_ID, MODEL, self.budget)
        self.assertEqual(bad["webStatus"], "no_verified_answer")
        self.assertNotIn("webSources", bad)
        with patch.object(guide, "_guide_post_json", side_effect=AssertionError("no network")) as post:
            private = guide.heritage_answer("我叫小王，柳州哪里吃螺蛳粉？", [], app.BY_ID, MODEL, self.budget)
        post.assert_not_called()
        self.assertEqual(private["webStatus"], "privacy")

    def test_third_party_key_never_sent_to_deepseek(self):
        config = {**MODEL, "endpoint": "https://example.org/v1/chat/completions"}
        with patch.object(guide, "_guide_post_json", side_effect=AssertionError("search must not run")), \
             patch.object(guide, "_guide_provider", return_value="参考[1]。") as provider:
            result = guide.heritage_answer(REQUEST, [], app.BY_ID, config, self.budget)
        provider.assert_called_once()
        self.assertEqual(result["webStatus"], "unsupported")
        self.assertNotIn("webSources", result)

    def test_acid_question_accepts_structured_source_even_without_inline_marker(self):
        question = "柳州螺蛳粉的酸香来自什么？请结合档案讲讲它的制作技艺。"
        found = {"results": [{"title": "国家级非遗名录 · 柳州螺蛳粉制作技艺",
                              "url": "https://www.ihchina.cn/ccr_detail/23595/",
                              "summary": "酸笋以鲜竹笋浸泡发酵。螺蛳汤提供鲜味。"}]}
        raw = json.dumps({"answer": "**酸香来自鲜笋发酵做成的酸笋。**[1]\n\n- 石螺熬汤提鲜。",
                          "web": [1]}, ensure_ascii=False)
        with patch.object(guide, "_guide_post_json", side_effect=[found, completion(raw)]) as post:
            result = guide.heritage_answer(question, [], app.BY_ID, MODEL, self.budget)
        search, compose = [x.args[2] for x in post.call_args_list]
        self.assertIn("酸笋 发酵", search["query"])
        self.assertEqual(compose["thinking"], {"type": "enabled"})
        self.assertEqual(compose["reasoning_effort"], "max")
        self.assertGreaterEqual(compose["max_tokens"], 32768)
        self.assertEqual(compose["response_format"], {"type": "json_object"})
        self.assertEqual(result["mode"], "ai")
        self.assertTrue(result["answer"].startswith("**酸香来自"))
        self.assertEqual(result["webSources"][0]["url"], found["results"][0]["url"])
        self.assertEqual(result["sources"][0]["id"], "luosifen")

    def test_acid_fallback_answers_question_and_reports_truncation(self):
        question = "柳州螺蛳粉的酸香来自什么？请结合档案讲讲它的制作技艺。"
        truncated = completion('{"answer":')
        truncated["choices"][0]["finish_reason"] = "length"
        with patch.object(guide, "_guide_post_json", side_effect=[SR, truncated]):
            result = guide.heritage_answer(question, [], app.BY_ID, MODEL, self.budget)
        self.assertEqual(result["mode"], "archive")
        self.assertEqual(result["webStatus"], "model_truncated")
        self.assertTrue(result["answer"].startswith("**酸香主要来自发酵的酸笋"))
        self.assertIn("石螺熬汤", result["answer"])
        self.assertNotIn("webSources", result)

    def test_draft_rejects_bad_source_numbers_and_preserves_inline_style(self):
        draft = json.dumps({"answer": "酸笋发酵[网页2]。〔网9〕", "web": [True, 0, 3, "2"]})
        self.assertEqual(guide._guide_search_draft(draft, 2), ("酸笋发酵〔网2〕。", [2]))
        self.assertEqual(guide._guide_search_draft('{"answer":', 2), ("", []))
