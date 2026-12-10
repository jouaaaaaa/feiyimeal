"""Offline test of the DeepSeek Vision contract and live local request handler."""

import base64
import io
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app
import community

PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHgAAAABJRU5ErkJggg=="
)
IMAGE = "data:image/png;base64," + base64.b64encode(PNG_BYTES).decode()
SETTINGS = {"enabled": True, "apiKey": "synthetic-key-never-sent", "dailyLimit": 3, "webEnabled": True,
            "endpoint": "https://api.deepseek.com/v1/chat/completions", "model": "deepseek-flash"}


class Vision(unittest.TestCase):
    def test_upload_rejects_remote_mismatched_and_overlimit_images(self):
        self.assertEqual(app.vision_input({"image": IMAGE}), (IMAGE, ""))
        for value in ("https://example.com/food.jpg", IMAGE.replace("/png", "/jpeg"),
                      "data:image/png;base64,xxx", "data:image/gif;base64,AA=="):
            with self.subTest(value=value), self.assertRaises(app.RequestError) as error:
                app.vision_input({"image": value})
            self.assertEqual(error.exception.status, 400)
        data = "data:image/png;base64," + base64.b64encode(b"a" * (app.VISION_LIMIT + 1)).decode()
        with self.assertRaises(app.RequestError) as error:
            app.vision_input({"image": data})
        self.assertEqual(error.exception.status, 413)

    def test_fixed_official_origin_payload_and_response_projection(self):
        upstream = {"choices": [{"finish_reason": "stop", "message": {
            "content": json.dumps({"candidates": ["柳州螺蛳粉", "柳州螺蛳粉", "http://example.com"]}),
        }}]}
        opener = MagicMock()
        fake = io.BytesIO(json.dumps(upstream).encode())
        fake.status = 200
        opener.open.return_value = fake
        with patch.object(app, "build_opener", return_value=opener):
            self.assertEqual(app.vision_provider(IMAGE, "广西吃到的", SETTINGS), ["柳州螺蛳粉"])
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, "https://api.deepseek.com/chat/completions")
        data = json.loads(req.data)
        self.assertEqual(data["model"], "deepseek-flash")
        self.assertEqual(data["messages"][1]["content"][1], {"type":"image_url", "image_url":{"url":IMAGE,"detail":"auto"}})
        self.assertNotIn("tools", data)
        self.assertNotIn("history", data)

    def test_archive_matches_are_from_catalog_not_model_certification(self):
        self.assertEqual(app.vision_answer(["月球神秘面饼"], app.BY_ID)["sources"], [])
        result = app.vision_answer(["柳州螺蛳粉"], app.BY_ID)
        self.assertEqual(result["sources"][0]["id"], "luosifen")
        self.assertIn("可能", result["answer"])
        self.assertIn("不能确认", result["answer"])
        self.assertEqual(app.vision_answer([], app.BY_ID)["sources"], [])


class VisionEndpoint(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        configuration = patch.object(app, "DATA_DIR", Path(temp.name))
        configuration.start()
        self.addCleanup(configuration.stop)
        app.initialize()
        server = app.Server(("127.0.0.1", 0), app.Handler)
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}/api/heritage-image"

    def send(self, body, **headers):
        r = Request(self.url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **headers})
        try:
            with urlopen(r, timeout=5) as response:
                return response.status, json.load(response)
        except HTTPError as response:
            with response:
                return response.code, json.load(response)

    def test_invalid_and_unconfigured_calls_are_not_sent_or_counted(self):
        with patch.object(app, "vision_provider") as provider:
            self.assertEqual(self.send({"image": "https://example.com/x"})[0], 400)
            self.assertEqual(self.send({"image": IMAGE}, Origin="https://foreign.example")[0], 403)
            self.assertEqual(self.send({"image": IMAGE})[0], 503)
            provider.assert_not_called()
        with app.database() as db:
            self.assertEqual(community.guide_daily_usage(db), 0)

    def test_shared_budget_and_only_real_archives_in_response(self):
        cfg = {**SETTINGS, "dailyLimit": 1}
        with patch.object(app.admin_catalog, "assistant_settings", return_value=cfg):
            with patch.object(app, "vision_provider", return_value=["柳州螺蛳粉"]) as provider:
                status, answer = self.send({"image": IMAGE, "question": "它是什么菜"})
                self.assertEqual(status, 200)
                self.assertEqual(answer["mode"], "vision")
                self.assertEqual(answer["sources"][0]["id"], "luosifen")
                self.assertNotIn(cfg["apiKey"], json.dumps(answer))
                self.assertEqual(self.send({"image": IMAGE})[0], 429)
                provider.assert_called_once_with(IMAGE, "它是什么菜", cfg)
        with app.database() as db:
            self.assertEqual(community.guide_daily_usage(db), 1)

    def test_non_deepseek_endpoint_never_receives_image(self):
        with patch.object(app.admin_catalog, "assistant_settings",
                          return_value={**SETTINGS, "endpoint": "https://api.deepseek.com.unrelated.example/chat/completions"}):
            with patch.object(app, "vision_provider") as provider:
                self.assertEqual(self.send({"image": IMAGE})[0], 503)
                provider.assert_not_called()
