import sqlite3
import unittest
import app
import catalog_admin
import community

class LandmarkRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with sqlite3.connect(":memory:") as db:
            db.row_factory=sqlite3.Row
            db.executescript(catalog_admin.SCHEMA)
            cls.public=app.catalog_snapshot(db,public=True)["dish"]

    def test_curated_shops_have_day_and_source_even_with_web_disabled(self):
        result=community.heritage_answer("我想从柳州出发，在广西用两天尝几种非遗美食。可以按天规划路线，并列出对应档案和店铺吗？",[],self.public,{},None)
        self.assertEqual([(s["day"],s["name"]) for s in result["shops"]], [
            (1,"正宗老牌聚宝螺蛳粉"),(1,"锦桂楼饼家"),(2,"明桂米粉"),(2,"秝园桂花糕"),
        ])
        self.assertTrue(all(result["landmarkSources"][s["sourceIndex"]-1]["url"].startswith("https://") for s in result["shops"]))
        self.assertTrue(all(s["sourceKind"] == "landmark" for s in result["shops"]))
        self.assertNotIn("webSources", result)
        self.assertNotIn("shopsMissingDays",result)

    def test_uncovered_destination_does_not_inherit_nearby_city_shops(self):
        result=community.heritage_answer("在广西桂林市阳朔县一日游",[],self.public,{},None)
        self.assertFalse(result.get("shops"))
        self.assertEqual(result["shopsMissingDays"],[1])

    def test_nanning_route_avoids_wuming_backtracking_and_recommends_iconic_shops(self):
        question="从南宁出发，在广西逛吃三天，帮我安排一下非遗美食路线"
        rows,route,meta=community._guide_retrieval(question,[],self.public)
        self.assertTrue(route)
        self.assertEqual([d["area"] for d in meta["days"]],["广西 · 南宁市","广西 · 柳州市","广西 · 桂林市"])
        day1_items=[rows[i-1] for i in meta["days"][0]["refs"]+meta["days"][0]["options"]]
        self.assertEqual(day1_items[0]["name"],"南宁老友粉")
        self.assertFalse(any(d["city"]=="武鸣区" or d["name"]=="壮族三月三" for d in day1_items))
        result=community.heritage_answer(question,[],self.public,{},None)
        by_day={}
        for s in result.get("shops",[]):
            by_day.setdefault(s["day"],[]).append(s["name"])
        self.assertTrue(any("舒记" in n for n in by_day.get(1,[])))
        self.assertIn("万国酒家",by_day.get(1,[]))
        self.assertIn("正宗老牌聚宝螺蛳粉",by_day.get(2,[]))
        self.assertIn("明桂米粉",by_day.get(3,[]))
        self.assertNotIn("shopsMissingDays",result)

    def test_arrangement_phrase_without_day_count_triggers_route_and_landmark_shops(self):
        result=community.heritage_answer("帮我安排一下南宁逛吃",[],self.public,{},None)
        names=[s["name"] for s in result.get("shops",[])]
        self.assertTrue(any("舒记" in n for n in names))
        self.assertIn("万国酒家",names)
