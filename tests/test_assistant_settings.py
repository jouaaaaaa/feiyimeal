"""Mascot settings: authentication, migration defaults, validation and write-only secrets."""

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import catalog_admin as settings
import community
import test_platform


ROUTE = "/api/admin/assistant-settings"
URL = "https://provider.example.com/v1/chat/completions"
DEEPSEEK_URL = "https://api.deepseek.com/chat/completions"
# Synthetic value, never presented to a provider.
DUMMY_KEY = "dummy-not-a-real-key"


class Settings(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(community.SCHEMA + settings.SCHEMA)
        self.save = lambda **values: settings.save_assistant_settings(self.db, values)
        self.read = lambda: settings.assistant_settings(self.db, include_key=True)

    def configure(self):
        return self.save(enabled=True, endpoint=URL, model="demo/model", apiKey=DUMMY_KEY, dailyLimit=3)

    def test_fresh_config_disabled_and_existing_database_survives_initialize(self):
        self.assertEqual(self.read(), {"enabled": False, "endpoint": "", "model": "", "apiKey": "",
                                       "dailyLimit": 500, "webEnabled": False})
        self.assertFalse(settings.assistant_settings(self.db)["hasApiKey"])
        saved = self.configure()
        self.db.executescript(settings.SCHEMA)
        self.assertEqual(settings.assistant_settings(self.db), saved)
        self.assertNotIn("apiKey", saved)
        self.assertNotIn(DUMMY_KEY, json.dumps(saved))
        self.assertEqual(self.read()["apiKey"], DUMMY_KEY)

    def test_old_database_keeps_key_model_and_budget_and_does_not_opt_in(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(app, "DATA_DIR", Path(tmp)):
            with app.database() as db:
                db.execute("""CREATE TABLE mascot_assistant_settings (
                    id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, endpoint TEXT NOT NULL,
                    model TEXT NOT NULL, api_key TEXT NOT NULL, daily_limit INTEGER NOT NULL)""")
                db.execute("INSERT INTO mascot_assistant_settings VALUES (1, 1, ?, ?, ?, 80)",
                           (DEEPSEEK_URL, "deepseek-chat", DUMMY_KEY))
            app.initialize()
            app.initialize()  # Every server restart runs the migration.
            with app.database() as db:
                self.assertEqual(settings.assistant_settings(db, include_key=True), {
                    "enabled": True, "endpoint": DEEPSEEK_URL, "model": "deepseek-chat",
                    "apiKey": DUMMY_KEY, "dailyLimit": 80, "webEnabled": False,
                })

    def test_web_requires_explicit_opt_in_and_supported_settings(self):
        self.configure()
        with self.assertRaises(settings.RequestError):
            self.save(webEnabled=True)
        self.save(endpoint=DEEPSEEK_URL, apiKey=DUMMY_KEY, model="deepseek-chat")
        with self.assertRaises(settings.RequestError):
            self.save(webEnabled=True)
        self.assertFalse(self.save(model="deepseek-flash")["webEnabled"])
        self.assertTrue(self.save(webEnabled=True)["webEnabled"])
        self.assertTrue(self.save(dailyLimit=2000)["webEnabled"])
        self.assertEqual(self.read()["apiKey"], DUMMY_KEY)
        with self.assertRaises(settings.RequestError):
            self.save(model="deepseek-chat")
        self.assertEqual(self.read()["model"], "deepseek-flash")
        # Turning off the external provider also stops search; turning it back on doesn't silently restart it.
        self.assertFalse(self.save(enabled=False)["webEnabled"])
        self.assertFalse(self.save(enabled=True)["webEnabled"])
        with self.assertRaises(settings.RequestError):
            self.save(enabled=False, webEnabled=True)
        for url in (URL, "https://api.deepseek.com.example.org/chat/completions",
                    "https://api.deepseek.com:9876/chat/completions", "https://api.deepseek.com/proxy/chat/completions"):
            with self.subTest(url=url), self.assertRaises(settings.RequestError):
                self.save(endpoint=url, apiKey=DUMMY_KEY, webEnabled=True)
        self.assertTrue(self.save(endpoint="https://api.deepseek.com/v1/chat/completions", apiKey=DUMMY_KEY,
                                  webEnabled=True)["webEnabled"])
        self.assertFalse(self.save(clearApiKey=True, enabled=False)["hasApiKey"])

    def test_read_only_usage_matches_shared_budget_and_resets_at_beijing_midnight(self):
        self.configure()
        with patch.object(community.time, "time", return_value=57599):
            self.assertTrue(community._guide_reserve(self.db, 1))
            self.assertFalse(community._guide_reserve(self.db, 1))
            self.assertEqual(settings.assistant_settings(self.db)["dailyUsed"], 1)
            self.assertEqual(self.save(dailyLimit=2)["dailyUsed"], 1)
            self.assertTrue(community._guide_reserve(self.db, 2))
            self.assertEqual(settings.assistant_settings(self.db)["dailyUsed"], 2)
            self.assertNotIn("dailyUsed", self.read())
        with patch.object(community.time, "time", return_value=57600):
            self.assertEqual(settings.assistant_settings(self.db)["dailyUsed"], 0)
            self.assertEqual(self.db.execute("SELECT count(*) FROM auth_limits").fetchone()[0], 1)

    def test_preserve_replace_clear_and_keep_key_bound_to_address(self):
        self.configure()
        self.save(apiKey="", dailyLimit=2)
        self.assertEqual(self.read()["apiKey"], DUMMY_KEY)
        other = URL.replace("provider.", "other.")
        with self.assertRaises(settings.RequestError):
            self.save(endpoint=other)
        self.assertEqual(self.read()["endpoint"], URL)
        self.save(endpoint=other, apiKey="dummy-replacement")
        self.assertEqual(self.read()["apiKey"], "dummy-replacement")
        self.save(enabled=False)
        self.assertTrue(settings.assistant_settings(self.db)["hasApiKey"])
        self.save(clearApiKey=True)
        self.assertEqual(self.read()["apiKey"], "")
        with self.assertRaises(settings.RequestError):
            self.save(enabled=True)

    def test_validate_before_updating(self):
        self.configure()
        old = self.read()
        for values in ({"dailyLimit": 0}, {"dailyLimit": 10001}, {"dailyLimit": True}, {"dailyLimit": "2"},
                       {"enabled": 1}, {"webEnabled": "true"}, {"dailyUsed": 0}, {"endpoint": None}, {"model": []}, {"apiKey": "a\nb"},
                       {"clearApiKey": 1}, {"clearApiKey": True, "apiKey": "second"},
                       {"clearApiKey": True}, {"apiKey": []}, {"hasApiKey": True}):
            with self.subTest(field=next(iter(values))), self.assertRaises(settings.RequestError):
                self.save(**values)
            self.assertEqual(self.read(), old)

    def test_only_full_public_https_addresses(self):
        self.assertEqual(settings.assistant_endpoint(URL), URL)
        for endpoint in ("http://public.example.com/v1/chat/completions", "https://api.example.com/v1",
                         URL + "?key=abc", URL + "?", URL + "#", URL.replace("provider.", "user@provider."),
                         URL.replace("provider.example.com", "localhost"), URL.replace("provider.example.com", "intranet.local"),
                         URL.replace("provider.example.com", "127.0.0.1"), URL.replace("provider.example.com", "10.0.0.5"),
                         URL.replace("provider.example.com", "[::1]"), URL.replace("provider.example.com", "127.1"),
                         URL.replace("provider.example.com", "[::ffff:127.0.0.1]")):
            with self.subTest(endpoint=endpoint), self.assertRaises(settings.RequestError):
                settings.assistant_endpoint(endpoint)


class SettingsHttp(unittest.TestCase):
    def test_settings_require_admin_and_never_return_secret(self):
        # Reuse the platform's real HTTP fixture, not mocked handler permissions.
        api = test_platform.Api()
        self.addCleanup(api.doCleanups)
        api.setUp()
        member = api.client()
        api.member("ordinary", member)
        for body in (None, {"enabled": False}):
            api.status(401, ROUTE, body)
            api.status(403, ROUTE, body, client=member)
        admin = api.admin()
        self.assertFalse(api.request(ROUTE, client=admin)["enabled"])
        result = api.request(ROUTE, {"enabled": True, "endpoint": URL, "model": "demo/model",
                                    "dailyLimit": 8, "apiKey": DUMMY_KEY}, client=admin)
        self.assertEqual(result, {"enabled": True, "endpoint": URL, "model": "demo/model",
                                  "dailyLimit": 8, "hasApiKey": True, "webEnabled": False, "dailyUsed": 0})
        self.assertEqual(api.request(ROUTE, client=admin), result)
        api.status(403, ROUTE, {"clearApiKey": True, "enabled": False}, origin="https://elsewhere.example", client=admin)
        api.status(400, ROUTE, {"endpoint": URL.replace("provider.", "new-provider.")}, client=admin)
        self.assertEqual(api.request(ROUTE, client=admin), result)
        public = api.request("/api/catalog")
        self.assertNotIn(DUMMY_KEY, json.dumps(public))
