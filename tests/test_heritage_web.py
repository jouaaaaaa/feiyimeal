"""DeepSeek's native Search tool: public Chat Completions payload, grounded links, no real network."""
import json
import socket
import unittest
from unittest.mock import MagicMock, patch

import community as guide


SETTINGS = {"endpoint": "https://api.deepseek.com/chat/completions", "apiKey": "fake-test-secret",
            "model": "deepseek-flash", "webEnabled": True}
PAGE = "https://wlt.gxzf.gov.cn/notice?id=3"
SECOND = "https://www.12306.cn/index/"
TEXT = "柳州螺蛳粉[1]。🚆车次看铁路公告。"


def annotation(url, start, end):
    return {"type": "url_citation", "url_citation": {"url": url, "title": "不采用模型自写标题",
                                                     "start_index": start, "end_index": end}}


def tool(sources, status="completed"):
    return {"calls": [{"type": "deepseek_web_search", "kind": "search", "status": status,
                       "sources": [{"type": "url", "url": url, "title": title} for url, title in sources]}]}


def completion(message, reason="stop"):
    return {"choices": [{"message": message, "finish_reason": reason}]}


class DeepSeekWeb(unittest.TestCase):
    def setUp(self):
        self.link, self.ctx, self.sock = MagicMock(), MagicMock(), MagicMock()
        self.response = self.link.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        for context in (patch.object(guide, "_guide_resolve", return_value=(socket.AF_INET, socket.SOCK_STREAM,
                            socket.IPPROTO_TCP, "", ("9.9.9.9", 443))),
                        patch.object(socket, "socket", return_value=self.sock),
                        patch.object(guide.ssl, "create_default_context", return_value=self.ctx),
                        patch.object(guide.http.client, "HTTPSConnection", return_value=self.link)):
            context.start()
            self.addCleanup(context.stop)

    def run_provider(self, reply, config=None, q="从柳州出发怎么坐动车？", history=()):
        self.response.read.return_value = json.dumps(reply, ensure_ascii=False).encode()
        answer = guide._guide_provider(SETTINGS if config is None else config, q, history, [{"编号": 1}])
        return answer, json.loads(self.link.request.call_args.kwargs["body"])

    def test_supported_endpoint_model_only(self):
        for endpoint in (SETTINGS["endpoint"], "https://api.deepseek.com:443/v1/chat/completions"):
            self.assertTrue(guide._guide_native_web_supported(dict(SETTINGS, endpoint=endpoint)))
        for endpoint in ("http://api.deepseek.com/chat/completions", "https://api.deepseek.com:8443/chat/completions",
                         "https://api.deepseek.com.example.org/chat/completions", "https://api.deepseek.com/beta/chat/completions",
                         "https://api.deepseek.com/v1/chat/completions?x=1", "https://a@api.deepseek.com/chat/completions",
                         "https://api.deepseek.com/v1/chat/completions#", None, []):
            self.assertFalse(guide._guide_native_web_supported(dict(SETTINGS, endpoint=endpoint)))
        self.assertFalse(guide._guide_native_web_supported(dict(SETTINGS, model="deepseek-chat")))

    def test_wire_payload_public_catalog_and_unicode_citations(self):
        end = TEXT.index("。", TEXT.index("🚆"))
        answer, body = self.run_provider(completion({
            "content": TEXT, "annotations": [annotation(SECOND, TEXT.index("🚆"), end),
                                             annotation(SECOND, TEXT.index("车"), end)],
            "server_tool_calls": [tool([(PAGE, "文旅资料"), (SECOND, "中国铁路")])]}),
            config=dict(SETTINGS, catalogContext={"广西": {"总数": 212}}),
            history=[{"role": "tool", "content": "不要发", "server_tool_calls": []}])
        self.assertEqual(self.link.request.call_args.args, ("POST", "/chat/completions"))
        self.assertEqual(body["tools"], [{"type": "deepseek_web_search"}])
        self.assertEqual(body["thinking"], {"type": "disabled"})
        self.assertNotIn("不要发", str(body))
        self.assertNotIn(SETTINGS["apiKey"], str(body))
        inputs = json.loads(body["messages"][-1]["content"])
        self.assertEqual(inputs["检索范围"]["广西"]["总数"], 212)
        self.assertEqual(inputs["对话历史"], [])
        self.assertEqual(answer, {"answer": "柳州螺蛳粉[1]。🚆车次看铁路公告〔网1〕。",
                                  "webSources": [{"url": SECOND, "title": "中国铁路"}]})
        self.assertEqual(self.link.request.call_count, 1)

    def test_only_real_citations_accepted_and_no_result_pages_fetched(self):
        fake = "https://example.org/invented"
        text = "🚆车次见官方公告。资料按[1]。〔网7〕"
        message = {"content": text, "annotations": [annotation(fake, 0, 3), annotation(PAGE, 0, 3),
                   annotation(SECOND, 0, 9999), annotation(SECOND, True, 3), None, {"type": "bad"}],
                   "server_tool_calls": [tool([(PAGE, "未成功")], "failed"), tool([(SECOND, "未引用")])]}
        answer, _ = self.run_provider(completion(message))
        self.assertEqual(answer, {"answer": "🚆车次见官方公告。资料按[1]。", "webSources": []})
        self.assertEqual(self.link.request.call_count, 1)

    def test_bad_external_urls_discarded(self):
        for url in ("javascript:alert(1)", "//example.com/x", "https://user@host.example.com/x",
                    "http://127.0.0.1/x", "https://0x7f000001/", "http://server.local/x",
                    "http://[::1]/", "https://good.example.com\\@evil/", "https://g.example.com/?token=hidden",
                    "https://g.example.com:9999/x", "https://g.example.com/u/fake-test-secret"):
            with self.subTest(url=url):
                self.assertIsNone(guide._guide_web_url(url, SETTINGS["apiKey"]))
        self.assertEqual(guide._guide_web_url(PAGE, SETTINGS["apiKey"]), PAGE)

    def test_unconfigured_provider_or_sensitive_question_uses_plain_payload(self):
        for config in (dict(SETTINGS, webEnabled=False), dict(SETTINGS, model="deepseek-chat"),
                       dict(SETTINGS, endpoint="https://example.org/v1/chat/completions")):
            answer, body = self.run_provider(completion({"content": "档案[1]。"}), config)
            self.assertEqual(answer, "档案[1]。")
            self.assertNotIn("tools", body)
        answer, body = self.run_provider(completion({"content": "档案[1]。"}),
            q="我叫小蓝花，柳州怎么走？我的邮箱是 visitor@example.com。", history=[{"role": "user", "content": "手机号 13812345678"}])
        self.assertNotIn("tools", body)
        for private in ("小蓝花", "visitor@", "13812345678"):
            self.assertNotIn(private, str(body))
        self.assertIsInstance(answer, str)

    def test_error_truncation_and_secret_disclosure_not_treated_as_web_answer(self):
        for body in ({"error": {"message": "rate limited"}},
                     completion({"content": TEXT}, "length"),
                     completion({"content": SETTINGS["apiKey"]}),
                     completion({"content": 1234})):
            self.assertIsNone(self.run_provider(body)[0])
        self.response.status = 429
        self.assertIsNone(self.run_provider({})[0])


if __name__ == "__main__":
    unittest.main()
