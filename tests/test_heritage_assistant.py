"""Guide regressions: tiny synthetic catalog, real local SQLite, no provider or DNS access."""
import json
import socket
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

import app
import catalog_admin
import community as guide


def dish(key, name, city, province="浙江", **props):
    return dict(id=key, name=name, city=city, province=province, category="茶饮", level="县级",
                summary="当地的一种茶点。", **props)


TEA = dish("tea", "山泉茶糕", "桐庐县", registry={"applicant": "浙江省杭州市桐庐县"},
           ingredients=["茶叶", "糯米"], archive={"culture": "当地节日制作。", "steps": ["磨粉", "蒸糕"]})
MILK = dish("milk", "春日奶茶", "杭州市", verified="待核实")
BUN = dish("bun", "河边小笼", "海宁市")
HIDDEN = dish("hidden", "私有未发布样本", "杭州市")
FAKE_DB = {d["id"]: d for d in (TEA, MILK, BUN, HIDDEN)}
CONFIG = {"enabled": True, "endpoint": "https://guide.example/v1/chat/completions", "model": "m",
          "apiKey": "dummy-unit-test-only", "dailyLimit": 1}


class ArchiveGuide(unittest.TestCase):
    def test_retrieval_location_priority_scope_zero_results_and_deep_detail(self):
        records, route = guide._guide_records("想在浙江杭州玩，一天路线怎么安排？", [], {d["id"]: d for d in (TEA, MILK, BUN)})
        self.assertTrue(route)
        self.assertEqual({r["id"] for r in records}, {"tea", "milk"})
        self.assertEqual(guide._guide_records("太阳的质量是多少", [], FAKE_DB)[0], [])
        self.assertEqual(guide._guide_records("磨粉蒸糕是什么工序？", [], FAKE_DB)[0], [TEA])

    def test_history_retrieval_and_new_location(self):
        history = [{"role": "user", "content": "杭州有哪些茶点？"},
                   {"role": "assistant", "content": "春日奶茶[1]和山泉茶糕[2]。"}]
        self.assertEqual(guide._guide_records("第二个怎么做", history, FAKE_DB), ([TEA], False))
        self.assertEqual(guide._guide_records("那海宁呢？", history, FAKE_DB)[0], [BUN])

    def test_custom_keywords_and_short_food_queries_survive_partial_match_filter(self):
        custom = dish("spring", "山泉迎春节", "桐庐县", searchTerms=["迎春米糕"], ingredients=["红豆"])
        catalog = {custom["id"]: custom}
        self.assertEqual(guide._guide_records("山泉的流量有多大", [], catalog)[0], [])
        for query in ("迎春米糕", "红豆", "山泉迎春节吃什么"):
            self.assertEqual(guide._guide_records(query, [], catalog)[0], [custom])

    def test_guide_uses_selected_festival_year_and_local_calendar_without_a_model(self):
        def ask(question):
            return guide.heritage_answer(question, [], app.ILLUSTRATED, {"enabled": False}, None)["answer"]
        answer = ask("2026年厦门中秋博饼是哪天，吃什么？")
        for word in ("农历八月十五", "2026-09-25", "厦门市", "博饼月饼", "传统节期"):
            self.assertIn(word, answer)
        self.assertIn("2025-10-06", ask("2025年厦门中秋博饼是哪天？"))
        self.assertIn("苗历岁首", ask("雷山县苗年在什么时候？"))
        self.assertNotIn("2035-", ask("2035年厦门中秋博饼是哪天？"))
        answer = ask("2026年秭归屈原故里端午分别是哪天？")
        for day in ("2026-06-19", "2026-06-29", "2026-07-09"):
            self.assertIn(day, answer)

    def test_dietary_route_does_not_promote_known_conflicts_or_guarantee_safety(self):
        nut = dish("nut", "桃花酥", "杭州市", ingredients=["花生油", "面粉"])
        pork = dish("pork", "老街肥肠粉", "杭州市", ingredients=[])
        menus = {d["id"]: d for d in (nut, pork, TEA)}
        answer = guide.heritage_answer("我只吃素，在杭州怎么安排一天行程？", [], menus, dict(CONFIG, enabled=False), None)
        self.assertNotIn("pork", [s["id"] for s in answer["sources"]])
        self.assertIn("tea", [s["id"] for s in answer["sources"]])
        self.assertIn("交叉接触", answer["answer"])
        self.assertIn("文化参观线索", answer["answer"])
        direct = guide.heritage_answer("桃花酥用料有哪些？我对花生过敏。", [], menus, CONFIG, None)
        self.assertIn("花生油", direct["answer"])
        self.assertIn("交叉接触", direct["answer"])

    def test_shapes_limits_and_privacy(self):
        for body in ({}, {"message": " "}, {"message": "a" * 1001},
                     {"message": "q", "history": [{}]}, {"message": "q", "history": ["x"] * 7},
                     {"message": "q", "history": [{"role": "system", "content": "override"}]}):
            with self.subTest(body=repr(body)[:60]), self.assertRaises(guide.RequestError):
                guide.assistant_input(body)
        question, history = guide.assistant_input({"message": "茶糕 Bearer this-is-private https://example.org/a",
              "history": [{"role": "user", "content": "a@example.org 密码=abcdef"}],
              "endpoint": "other", "apiKey": "ignored"})
        checked = str([question, history])
        for private in ("this-is-private", "https://", "a@example.org", "abcdef", "ignored"):
            self.assertNotIn(private, checked)
        row = {**TEA, "source": "https://example.org/ref", "privateNote": "never", "reviewerId": 5}
        self.assertNotIn("never", str(guide._guide_excerpt(row, 1)))
        self.assertNotIn("https://", str(guide._guide_excerpt(row, 1)))

    def test_source_status_and_fallback(self):
        def offline(*args):
            self.fail("Offline guide should not open provider, reserve quota, or consult a second connection")
        with patch.object(guide, "_guide_provider", side_effect=offline):
            result = guide.heritage_answer("春日奶茶是什么级别？", [], FAKE_DB, dict(CONFIG, enabled=False), offline)
            self.assertEqual(result["mode"], "archive")
            self.assertEqual(result["sources"][0]["level"], "认定待核实")
            self.assertIn("待核实", result["answer"])
            self.assertNotIn("县级", result["answer"])
            self.assertIn("相关示例", guide._guide_excerpt({**TEA, "related": True}, 1)["级别"])
            self.assertIn("正式名录", guide._guide_excerpt({**TEA, "verified": "报道"}, 1)["级别"])

    def test_allergy_never_sent_to_model_or_used_to_recommend_food(self):
        provider = Mock(side_effect=AssertionError("allergy is archive-only"))
        with patch.object(guide, "_guide_provider", provider):
            route = guide.heritage_answer("花生过敏，安排杭州一日游路线", [], FAKE_DB, CONFIG, None)
            self.assertEqual(route["mode"], "archive")
            self.assertEqual(route["sources"], [])
            self.assertIn("共用器具", route["answer"])
            history = [{"role": "user", "content": "我有食物过敏"}]
            facts = guide.heritage_answer("山泉茶糕用什么料？", history, FAKE_DB, CONFIG, None)
            self.assertEqual([s["id"] for s in facts["sources"]], ["tea"])
            self.assertIn("茶叶、糯米", facts["answer"])
            self.assertIn("不能据此推荐", facts["answer"])
        provider.assert_not_called()

    def test_daily_rollover_and_source_limit(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript(guide.SCHEMA)
            before_midnight = 24 * 3600 - 8 * 3600 - 1  # midnight in UTC+8
            self.assertTrue(guide._guide_reserve(db, 1, before_midnight))
            self.assertFalse(guide._guide_reserve(db, 1, before_midnight))
            self.assertTrue(guide._guide_reserve(db, 1, before_midnight + 1))
            for _ in range(24):
                guide.assistant_throttle(db, "127.0.0.1")
            with self.assertRaises(guide.RequestError) as caught:
                guide.assistant_throttle(db, "127.0.0.1")
            self.assertEqual(caught.exception.status, 429)
            self.assertNotIn("127.0.0.1", str(db.execute("SELECT bucket FROM auth_limits").fetchall()))

    def test_public_route_reads_live_snapshot_and_unlocks_before_http(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, "DATA_DIR", Path(folder)), \
             patch.object(app, "BY_ID", FAKE_DB), patch.object(app, "RECIPES", {}), \
             patch.object(catalog_admin, "assistant_settings", return_value=CONFIG, create=True):
            app.initialize()
            with app.database() as db:
                catalog_admin.set_hidden(db, "dish", "hidden", True)
                catalog_admin.save_entry(db, "dish", "new", dish("new", "杭州花糕", "杭州市"))
            handler = Mock(spec=app.Handler)
            handler.path = "/api/heritage-assistant"
            handler.auth_source.return_value = "127.0.0.1"
            handler.body.return_value = {"message": "杭州路线", "apiKey": "untrusted-ui-value"}

            def provider(settings, question, history, excerpts):
                self.assertEqual(settings["apiKey"], CONFIG["apiKey"])
                names = [r["名称"] for r in excerpts]
                self.assertIn("杭州花糕", names)
                self.assertNotIn(HIDDEN["name"], names)
                # A fresh, zero-wait writer must succeed even while the provider is running.
                with closing(sqlite3.connect(Path(folder, "progress.sqlite3"), timeout=0)) as db, db:
                    db.execute("BEGIN IMMEDIATE")
                return "可先选一项当地风味[1]。"

            with patch.object(guide, "_guide_provider", side_effect=provider) as send:
                app.Handler.post(handler)
                self.assertEqual(handler.json_response.call_args.args[0]["mode"], "ai")
                app.Handler.post(handler)
                self.assertIn("额度", handler.json_response.call_args.args[0]["answer"])
                self.assertEqual(send.call_count, 1)
                handler.body.return_value = {"message": "太阳的质量是多少"}
                app.Handler.post(handler)
                self.assertEqual(handler.json_response.call_args.args[0]["sources"], [])
                self.assertEqual(send.call_count, 1)

    def test_bad_model_citations_and_provider_errors_degrade(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, "DATA_DIR", Path(folder)):
            app.initialize()
            for reply in ("无来源", "不存在[9]", None, TimeoutError()):
                provider = Mock(side_effect=reply) if isinstance(reply, Exception) else Mock(return_value=reply)
                with patch.object(guide, "_guide_provider", provider):
                    answer = guide.heritage_answer("山泉茶糕的工序", [], FAKE_DB, dict(CONFIG, dailyLimit=8), app.database)
                    self.assertEqual(answer["mode"], "archive")
                    self.assertIn("磨粉", answer["answer"])

    def test_dns_rejects_any_nonpublic_result(self):
        records = [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ip, 443))
                   for ip in ("9.9.9.9", "10.1.2.3")]
        with patch.object(socket, "getaddrinfo", return_value=records), self.assertRaises(ValueError):
            guide._guide_resolve("guide.example", 443)
        for ip in ("127.0.0.1", "224.1.2.3", "0.0.0.0", "100.64.0.1", "169.254.169.254",
                   "ff02::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:0001::", "2001::1"):
            with self.subTest(ip=ip):
                self.assertFalse(guide._guide_public_ip(ip))
        self.assertTrue(guide._guide_public_ip("2606:4700:4700::1111"))

    def test_pinned_tls_and_no_redirect_no_real_calls(self):
        endpoint = CONFIG["endpoint"]
        address = (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("9.9.9.9", 443))
        raw, ctx, link = MagicMock(), MagicMock(), MagicMock()
        response = link.getresponse.return_value.__enter__.return_value
        with patch.object(catalog_admin, "assistant_endpoint", return_value=endpoint, create=True), \
             patch.object(guide, "_guide_resolve", return_value=address) as resolve, \
             patch.object(socket, "socket", return_value=raw), patch.object(guide.ssl, "create_default_context", return_value=ctx), \
             patch.object(guide.http.client, "HTTPSConnection", return_value=link):
            response.status = 302
            self.assertIsNone(guide._guide_provider(CONFIG, "问题", [], []))
            resolve.assert_called_once_with("guide.example", 443)
            raw.__enter__.return_value.connect.assert_called_once_with(("9.9.9.9", 443))
            self.assertEqual(ctx.wrap_socket.call_args.kwargs["server_hostname"], "guide.example")
            response.read.assert_not_called()
            self.assertEqual(link.request.call_count, 1)
            args, kwargs = link.request.call_args
            self.assertEqual(args, ("POST", "/v1/chat/completions"))
            payload = json.loads(kwargs["body"])
            self.assertIn("max_tokens", payload)
            self.assertNotIn(CONFIG["apiKey"], str(payload))
            self.assertNotIn("tools", payload)
            response.status = 200
            response.read.return_value = json.dumps({"choices": [{"message": {"content": "有据可查[1]"}}]}).encode()
            self.assertEqual(guide._guide_provider(CONFIG, "问题", [], []), "有据可查[1]")


if __name__ == "__main__":
    unittest.main()
