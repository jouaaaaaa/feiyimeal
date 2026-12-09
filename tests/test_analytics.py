import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app
import community as metrics


class Analytics(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(metrics.SCHEMA + metrics.ANALYTICS_SCHEMA)
        self.today = date(2026, 5, 2)
        metrics.maintain_analytics(self.db, self.today)
        self.now = int(datetime(2026, 5, 2, 12, tzinfo=metrics.ANALYTICS_ZONE).timestamp())
        self.one = self.add("secret-member", "2026-04-25T15:59:59+00:00")
        self.two = self.add("second-member", "2026-04-25T16:00:00+00:00")
        self.add("unused-member", "2026-05-01T16:00:00+00:00", active=0)
        self.add("staff-do-not-count", "2026-05-01T16:00:00+00:00", role="admin")

    def add(self, name, stamp, role="user", active=1):
        return self.db.execute("""INSERT INTO users(username,salt,password_hash,created_at,role,active)
            VALUES (?,x'00',x'00',?,?,?)""", (name, stamp, role, active)).lastrowid

    def hit(self, member, event, section, now=None):
        metrics.record_analytics(self.db, member, {"event": event, "section": section},
                                 self.now if now is None else now)

    def report(self, days=7, today=None):
        return metrics.analytics_report(self.db, days, today or self.today)

    def test_true_registrations_even_without_telemetry_and_no_fake_history(self):
        r = self.report()
        self.assertEqual(r["firstDay"], self.today.isoformat())
        self.assertIsNone(r["lastCollectedDay"])
        self.assertEqual(r["summary"], dict(registered=3, newUsers=2, activeUsers=0, totalSeconds=0, averageSeconds=0))
        self.assertEqual(len(r["trend"]), 7)
        self.assertEqual(r["trend"][0], dict(day="2026-04-26", newUsers=1, activeUsers=0, seconds=0))
        self.assertEqual(r["trend"][-1]["newUsers"], 1)
        self.assertEqual(len(self.report(90)["trend"]), 90)
        self.assertEqual(self.report(30)["summary"]["newUsers"], 3)
        self.assertEqual([i["id"] for i in r["sections"]], list(metrics.ANALYTICS_SECTIONS))
        self.assertEqual([i["id"] for i in r["events"]], list(metrics.ANALYTICS_EVENTS))

    def test_account_scope_foreground_intervals_distinct_days_and_no_backfill(self):
        # Same real account, multiple sections/tabs, two separate days.
        self.hit(self.one, "view", "map")
        self.hit(self.one, "engaged", "map")
        self.hit(self.one, "engaged", "kitchen", self.now + 2)
        self.hit(self.two, "engaged", "kitchen", self.now + 2)
        self.hit(self.one, "engaged", "kitchen", self.now + 8 * 3600)
        self.hit(self.one, "shop_start", "kitchen", self.now + 24 * 3600)
        self.hit(self.one, "engaged", "kitchen", self.now + 24 * 3600)
        self.hit(self.one, "view", "assistant", self.now + 24 * 3600)
        r = self.report(today=self.today + timedelta(days=1))
        self.assertEqual(r["summary"]["activeUsers"], 2)
        self.assertEqual(r["summary"]["totalSeconds"], 60)
        self.assertEqual(r["summary"]["averageSeconds"], 30)
        self.assertEqual([(d["activeUsers"], d["seconds"]) for d in r["trend"][-2:]], [(2, 45), (1, 15)])
        sections = {i["id"]:i for i in r["sections"]}
        self.assertEqual(sections["map"], {"id":"map", "views":1, "seconds":15})
        self.assertEqual(sections["kitchen"]["seconds"], 45)
        self.assertEqual({i["id"]:i["count"] for i in r["events"]}["engaged"], 4)
        self.assertNotIn("secret-member", json.dumps(r))

    def test_latest_collection_date_distinguishes_empty_period_and_future_rows(self):
        self.hit(self.one, "view", "atlas")
        report = self.report(today=self.today + timedelta(days=8))
        self.assertEqual(report["summary"]["activeUsers"], 0)
        self.assertEqual(report["lastCollectedDay"], self.today.isoformat())
        current = self.report()
        self.assertEqual(current["summary"]["activeUsers"], 1)
        self.assertEqual(current["summary"]["totalSeconds"], 0)
        self.assertEqual(current["lastCollectedDay"], self.today.isoformat())
        self.assertIsNone(self.report(today=self.today + timedelta(days=90))["lastCollectedDay"])
        self.assertIsNone(self.report(today=self.today - timedelta(days=1))["lastCollectedDay"])

    def test_only_two_enum_keys_no_per_user_action_history(self):
        for extra in ("seconds", "day", "user_id", "ip", "url", "question", "dish"):
            with self.subTest(extra=extra), self.assertRaises(metrics.RequestError):
                metrics.record_analytics(self.db, self.one, {"event":"view", "section":"map", extra:"do not log"}, self.now)
        for event, section in (("register", "map"), ("view", "/dish/luosifen"), ([], "map"), ("engaged", {})):
            with self.subTest(event=event), self.assertRaises(metrics.RequestError):
                self.hit(self.one, event, section)
        self.assertEqual(self.report()["summary"]["activeUsers"], 0)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM analytics_gate").fetchone()[0], 0)
        for table in ("analytics_gate", "analytics_members", "analytics_totals"):
            cols = {r["name"] for r in self.db.execute("PRAGMA table_info(" + table + ")")}
            self.assertFalse({"ip", "url", "question", "dish", "username"} & cols)
            self.assertFalse({"event", "section"} & cols and "member" in cols)

    def test_burst_and_daily_quotas_do_not_use_up_heartbeat_allowance(self):
        with patch.object(metrics, "ANALYTICS_BURST_LIMIT", 2), patch.object(metrics, "ANALYTICS_DAILY_LIMIT", 3):
            for i in range(8):
                self.hit(self.one, "view", "map")
            self.hit(self.one, "engaged", "map")
            for i in range(8):
                self.hit(self.one, "view", "map", self.now + 15)
            self.hit(self.one, "engaged", "map", self.now + 15)
            self.hit(self.one, "view", "map", self.now + 86400)
            self.hit(self.one, "view", "map", self.now + 16)  # stale server clock
        r = self.report(today=self.today + timedelta(days=1))
        self.assertEqual({i["id"]:i["count"] for i in r["events"]}["view"], 4)
        self.assertEqual(r["summary"]["totalSeconds"], 30)

    def test_retention_at_midnight_beijing_and_first_day_persists(self):
        self.hit(self.one, "view", "map")
        self.hit(self.one, "engaged", "map", self.now + 86400)
        end = self.today + timedelta(days=90)
        metrics.maintain_analytics(self.db, end)  # no further telemetry required
        metrics.maintain_analytics(self.db, end)
        self.assertEqual(self.db.execute("SELECT count(*) FROM analytics_gate").fetchone()[0], 0)
        for table in ("analytics_members", "analytics_totals"):
            days = {r[0] for r in self.db.execute("SELECT day FROM " + table)}
            self.assertEqual(days, {(self.today + timedelta(days=1)).isoformat()})
        r = self.report(90, end)
        self.assertEqual(r["firstDay"], "2026-05-02")
        self.assertEqual(r["summary"]["registered"], 3)
        self.assertEqual(r["summary"]["totalSeconds"], 15)


class AnalyticsHttp(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        config = patch.object(app, "DATA_DIR", Path(temp.name))
        config.start()
        self.addCleanup(config.stop)
        app.initialize()
        with app.database() as db:
            self.member, self.admin = [self.session(db, role) for role in ("user", "admin")]
        server = app.Server(("127.0.0.1", 0), app.Handler)
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_port}"

    def session(self, db, role):
        user = metrics.add_user(db, role + "_private", b"salt", b"hash", role)
        return metrics.COOKIE + "=" + metrics.start_session(db, user, None)

    def req(self, path, session=None, data=None, headers=None):
        headers = dict(headers or {})
        if session:
            headers["Cookie"] = session
        if data is not None:
            headers["Content-Type"] = "application/json"
        body = json.dumps(data).encode() if data is not None else None
        try:
            with urlopen(Request(self.base + path, body, headers), timeout=10) as res:
                return res.status, json.load(res)
        except HTTPError as exc:
            with exc:
                return exc.code, json.load(exc)

    def test_normal_sessions_only_admin_report_only_and_privacy_headers(self):
        post, report = "/api/analytics", "/api/admin/analytics"
        hit = {"event":"view", "section":"map"}
        self.assertEqual(self.req(post, data={"event":"view","section":"admin"})[0], 403)
        self.assertEqual(self.req(post, self.member, {"event":"view","section":"admin"})[0], 403)
        self.assertEqual(self.req(report)[0], 401)
        self.assertEqual(self.req(report, self.member)[0], 403)
        self.assertEqual(self.req(post, self.member, hit, {"X-Account":"guest"})[0], 401)
        self.assertEqual(self.req(post, self.member, hit, {"Origin":"https://other.example"})[0], 403)
        self.assertEqual(self.req(post, self.member, {**hit, "question":"private"})[0], 400)
        for header in ("DNT", "Sec-GPC"):
            self.assertEqual(self.req(post, self.member, hit, {header:"1"}), (200, {"ok":True}))
        for query in ("?days=8", "?days=30&days=7"):
            self.assertEqual(self.req(report + query, self.admin)[0], 400)
        self.assertEqual(self.req(report, self.admin)[1]["summary"]["activeUsers"], 0)
        self.assertEqual(self.req(post, self.member, hit), (200, {"ok":True}))
        with app.database() as db:
            db.execute("UPDATE users SET active=0 WHERE role='user'")
        self.assertEqual(self.req(post, self.member, hit)[0], 401)
        code, r = self.req(report + "?days=30", self.admin)
        self.assertEqual(code, 200)
        self.assertNotIn("private", json.dumps(r))
        self.assertEqual(set(r), {"days", "firstDay", "lastCollectedDay", "summary", "audience", "trend", "events", "sections"})
        self.assertEqual(r["days"], 30)
        self.assertEqual(r["summary"]["activeUsers"], 1)
        self.assertEqual(r["summary"]["registered"], 1)

    def test_public_health_can_confirm_analytics_version_without_creating_activity(self):
        self.assertEqual(self.req("/api/health"), (200, {"ok": True}))
        self.assertEqual(self.req("/api/health?diagnostics=analytics"),
                         (200, {"ok": True, "analyticsTiming": "open-page-v1"}))
        self.assertEqual(self.req("/api/admin/analytics", self.admin)[1]["summary"]["activeUsers"], 0)

    def test_three_audiences_cookie_dedup_and_registered_count(self):
        path = "/api/analytics"
        view = {"event":"view","section":"atlas"}
        headers = {"Content-Type":"application/json", "X-Account":"guest"}
        make = lambda body, h: Request(self.base + path, json.dumps(body).encode(), h)
        with urlopen(make(view, {**headers,"Sec-GPC":"1"})) as r:
            self.assertIsNone(r.headers.get("Set-Cookie"))
        with urlopen(make({"event":"engaged","section":"atlas"}, headers)) as r:
            self.assertIsNone(r.headers.get("Set-Cookie"))
        with urlopen(make(view, headers)) as r:
            cookie = r.headers["Set-Cookie"]
        self.assertIn("HttpOnly",cookie)
        self.assertIn("SameSite=Lax",cookie)
        self.assertEqual(self.req(path, cookie.split(";")[0], view)[0], 200)
        self.assertEqual(self.req(path, self.admin, {"event":"view","section":"admin"})[0], 200)
        self.assertEqual(self.req(path, self.member, view)[0], 200)
        original = metrics.record_analytics
        now = int(datetime.now(timezone.utc).timestamp())
        def fixed(db, subject, data, *, guest=False):
            return original(db, subject, data, now, guest=guest)
        with patch.object(metrics,"record_analytics",fixed):
            for actor in (cookie.split(";")[0], self.admin, self.member, cookie.split(";")[0]):
                self.assertEqual(self.req(path, actor, {"event":"engaged","section":"atlas"})[0],200)
        r = self.req("/api/admin/analytics",self.admin)[1]
        self.assertEqual(r["audience"], {"users":1,"admins":1,"guests":1})
        self.assertEqual(r["summary"]["activeUsers"],3)
        self.assertEqual(r["summary"]["registered"],1)
        self.assertEqual(r["summary"]["totalSeconds"],45)
        self.assertNotIn(cookie.split(";")[0].split("=")[1],json.dumps(r))

    def test_simultaneous_heartbeats_are_credited_only_once(self):
        # Fix only the event clock, not session expiration or HTTP-server time.
        original = metrics.record_analytics
        now = int(datetime.now(timezone.utc).timestamp())
        def fixed(db, member, body):
            return original(db, member, body, now)
        def send(n):
            return self.req("/api/analytics", self.member, {"event":"engaged", "section":("map","kitchen")[n % 2]})[0]
        with patch.object(metrics, "record_analytics", fixed), ThreadPoolExecutor(max_workers=5) as pool:
            self.assertEqual(list(pool.map(send, range(12))), [200] * 12)
        r = self.req("/api/admin/analytics", self.admin)[1]
        self.assertEqual(r["summary"]["totalSeconds"], 15)
        self.assertEqual(r["summary"]["activeUsers"], 1)
        self.assertEqual(sum(s["seconds"] for s in r["sections"]), 15)


if __name__ == "__main__":
    unittest.main()
