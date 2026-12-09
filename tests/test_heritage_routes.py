"""Itineraries must distinguish the departure city, destination and evidence sample."""
import sqlite3
import unittest

import app
import catalog_admin
import community as guide


QUESTION = "我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并列出对应档案吗？"


class HeritageRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.executescript(catalog_admin.SCHEMA)
            cls.public = app.catalog_snapshot(db, public=True)["dish"]

    def retrieve(self, question, dishes=None):
        return guide._guide_retrieval(question, [], self.public if dishes is None else dishes)

    def test_actual_public_catalog_two_days_not_just_two_files(self):
        rows, route, meta = self.retrieve(QUESTION)
        gx = [d for d in self.public.values() if d["province"] == "广西"]
        self.assertTrue(route)
        self.assertGreater(len(gx), 200)
        self.assertEqual((meta["catalogTotal"], meta["scopeTotal"]), (len(self.public), len(gx)))
        self.assertEqual((meta["pendingTotal"], meta["reportedTotal"]),
                         tuple(sum(d.get("verified") == status for d in gx) for status in ("待核实", "报道")))
        self.assertEqual((meta["scopeLabel"], meta["origin"], meta["daysRequested"]), ("广西", "柳州", 2))
        self.assertEqual([d["area"] for d in meta["days"]], ["广西 · 柳州市", "广西 · 桂林市"])
        self.assertLess(meta["sampleCount"], meta["scopeTotal"])
        cited = []
        for day in meta["days"]:
            self.assertEqual(len(day["refs"]), 2)
            self.assertEqual(len(day["options"]), 1)
            cited.extend(day["refs"] + day["options"])
        self.assertEqual(cited, list(range(1, len(rows) + 1)))
        self.assertEqual(rows[0]["name"], "柳州螺蛳粉")
        self.assertIn("桂林米粉", [rows[i-1]["name"] for i in meta["days"][1]["refs"]])
        self.assertTrue(all(r["province"] == "广西" and guide._guide_reliable(r) for r in rows))
        excerpts = [guide._guide_excerpt(r, n) for n, r in enumerate(rows, 1)]
        answer = guide._guide_local(QUESTION, excerpts, route, "", meta)
        for text in ("第1天", "第2天", str(len(gx))+"份", "备选", "不是门店地址", "桂林米粉"):
            self.assertIn(text, answer)

    def test_explicit_city_only_and_administrative_county(self):
        rows, _, meta = self.retrieve("从柳州出发，只在柳州市区两天，不跨市。安排行程")
        self.assertEqual({"柳州市"}, {d["city"] for d in rows})
        self.assertEqual(meta["scopeLabel"], "柳州市区")
        self.assertEqual([p["day"] for p in meta["days"]], [1, 2])
        rows, _, meta = self.retrieve("在广西桂林市阳朔县一日游")
        self.assertTrue(rows)
        self.assertTrue(all(r["city"] == "阳朔县" for r in rows))
        self.assertEqual(meta["days"][0]["area"], "广西 · 阳朔县")
        rows, _, meta = self.retrieve("仅在柳州旅行，不出市，想了解所辖县的非遗")
        self.assertGreater(meta["scopeTotal"], 2)
        self.assertTrue(all(d.get("place", {}).get("code", "").startswith("4502") for d in rows))

    def test_explicit_destination_beats_out_of_province_origin_and_negative_places(self):
        rows, _, meta = self.retrieve("从柳州出发，到云南玩两天，推荐路线")
        self.assertTrue(rows)
        self.assertTrue(all(r["province"] == "云南" for r in rows))
        self.assertEqual(meta["scopeLabel"], "云南")
        rows, _, meta = self.retrieve("从柳州出发，广西两天，不去桂林。请按天规划路线。")
        self.assertTrue(rows)
        self.assertFalse(any(r["place"]["code"].startswith("4503") for r in rows))
        self.assertIn("不含桂林", meta["scopeLabel"])
        self.assertEqual(self.retrieve("从柳州去巴黎玩两天，安排路线")[0], [])

    def test_live_additions_hidden_records_and_dates(self):
        rows, _, before = self.retrieve(QUESTION)
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.executescript(catalog_admin.SCHEMA)
            catalog_admin.set_hidden(db, "dish", rows[0]["id"], True)
            public = app.catalog_snapshot(db, public=True)["dish"]
        rows, _, after = self.retrieve(QUESTION, public)
        self.assertNotIn("luosifen", [r["id"] for r in rows])
        self.assertEqual(before["scopeTotal"]-1, after["scopeTotal"])
        public["fresh"] = dict(public["guilin"], id="fresh", name="新收录的测试糕")
        self.assertIn("fresh", [d["id"] for d in self.retrieve("在桂林品尝新收录的测试糕一日游", public)[0]])
        self.assertEqual(guide._guide_trip_days("12月1日出发在桂林玩三天"), 3)
        self.assertEqual(guide._guide_trip_days("第一天柳州，第二天桂林"), 2)
        _, _, province_only = self.retrieve("从柳州出发，只在广西玩两天，求路线")
        self.assertEqual(province_only["scopeLabel"], "广西")
        self.assertEqual(len({d["area"] for d in province_only["days"]}), 2)
        r, _, meta = self.retrieve("广西七日游")
        self.assertEqual(len(meta["days"]), 7)
        self.assertLessEqual(len(r), 12)
