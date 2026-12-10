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
