"""Public catalog integration for Longlong's food and festival recommendations."""
from datetime import date
import unittest

import app
import community
import guide_festivals


class GuideFestivals(unittest.TestCase):
    dishes = {k: app.ILLUSTRATED[k] for k in app.FOOD_BY_ID}
    calendar = {
        "customs": {k: v for k, v in app.ILLUSTRATED.items() if v["category"] == "饮食习俗"},
        "traditions": app.TRADITIONS,
        "playable": {r.get("dishId", k) for k, r in app.RECIPES.items()},
    }

    def ask(self, question, history=()):
        return guide_festivals.lookup(question, history, self.dishes, self.calendar, date(2026, 4, 25))

    def test_dates_places_and_aliases(self):
        for query in ("2026年5月2日贵州过什么节", "2026-05-02台江有什么节日", "今年台江姊妹节吃什么", "近期台江有哪些节日"):
            reply = self.ask(query)
            self.assertEqual(reply["sources"], [])
            self.assertEqual(reply["layout"], "root = Col([Festivals()])")
            self.assertEqual(reply["festivals"][0]["id"], "14964")
            self.assertIn("姊妹饭", reply["answer"])
            self.assertIn("2026-05-01 至 2026-05-03", reply["answer"])
        self.assertIn("纳顿节", self.ask("今年九月青海有哪些节日")["answer"])
        for day in ("农历6月21日", "农历六月廿一", "农历六月二十一"):
            self.assertIn("查白歌节", self.ask(day + "贵州过什么节")["answer"])
        self.assertIn("热贡六月会", self.ask("青海黄南藏族自治州热贡六月会吃什么")["answer"])
        self.assertIn("花儿会", self.ask("青海互助土族自治县丹麻花儿会吃什么")["answer"])
        self.assertIn("不存在", self.ask("2026年2月30日过什么节")["answer"])
        self.assertIn("2032", self.ask("2035年查白歌节是哪天")["answer"])
        self.assertIn("藏历", self.ask("雪顿节哪天吃什么")["answer"])
        self.assertNotIn("2026-", self.ask("西藏雪顿节什么时候过")["answer"])
        self.assertIn("依当地生活礼俗", self.ask("梧州早茶习俗")["answer"])
        self.assertIn("虾饺", self.ask("梧州早茶习俗")["answer"])

    def test_local_food_aliases_keep_the_place_and_date(self):
        for name in ("北稍门元宵", "北梢门元宵", "西安北梢门元宵"):
            reply = self.ask(f"2027年{name}什么时候吃")
            self.assertEqual([ref["id"] for ref in reply["festivals"]], ["food-610100-f3ba69af74"])
            self.assertIn("2027-02-20", reply["answer"])
        self.assertGreater(len({row["province"] for row in self.ask("元宵节吃什么")["festivals"]}), 1)
        self.assertIn("龙泉黄粿", self.ask("春节龙泉吃什么")["answer"])
        self.assertIn("普陀佛茶", self.ask("普陀山佛茶茶道喝什么")["answer"])

    def test_project_questions_use_only_public_linked_examples(self):
        q = "塔塔尔族传统糕点有哪些？"
        args = (q, [], self.dishes, {}, None)
        result = community.heritage_answer(*args, calendar=self.calendar)
        self.assertEqual(result, community.heritage_answer_stream(*args, lambda _: None, calendar=self.calendar))
        self.assertEqual(result["layout"], "root = Col([Carousel(1)])")
        self.assertEqual({s["name"] for s in result["sources"]},
                         {"塔城卡巴克百里西", "塔城巴哈力", "塔城托尔特", "塔城恰克恰克"})
        self.assertTrue(all("相关示例" in s["level"] for s in result["sources"]))
        partial = dict(self.dishes)
        del partial["food-654201-55cb92f1fa"]
        self.assertNotIn("恰克恰克", community.heritage_answer(q, [], partial, {}, None)["answer"])
        del partial["cn-23797"]
        self.assertIsNone(community._guide_project_foods(q, partial))
        self.assertIsNone(community._guide_project_foods("沙县小吃有哪些适合花生过敏的人", self.dishes))
        self.assertIn("上海蟹粉小笼", community._guide_project_foods("绿波廊点心有哪些代表美食", self.dishes)["answer"])

    def test_travel_food_is_not_confused_with_a_festival_meal(self):
        for term, food in [("凉山火把节", "坨坨肉"), ("三都水族端节", "鱼包韭菜"),
                           ("秀山苗族羊马节", "刨汤长桌宴"), ("同江赫哲族乌日贡大会", "塔尔卡"),
                           ("东莞赛龙舟", "龙舟饭"), ("西双版纳泼水节", "泼水粑粑")]:
            self.assertIn(food, self.ask(term + "吃什么")["answer"])
        self.assertIn("仪式用食", self.ask("黎平侗族萨玛节喝什么")["answer"])
        self.assertIn("未查到固定节食", self.ask("赫章火把节吃什么")["answer"])
        result = self.ask("五色糯米饭一般是哪些节日吃的")
        self.assertEqual({s["festival"] for s in result["festivals"]}, {"三月三", "查白歌节"})
        self.assertIn("查白歌节", self.ask("五色糯米饭什么时候吃")["answer"])
        self.assertEqual({s["province"] for s in self.ask("四川和云南的火把节吃什么")["festivals"]}, {"四川", "云南"})
        self.assertNotIn("festivals", self.ask("北京火把节在哪"))
        for query in ("过年了，推荐贵州做菜", "中秋月饼怎么做", "兴义有哪些非遗美食", "帮我安排四川两日游"):
            self.assertIsNone(self.ask(query))

    def test_followup_order_and_year(self):
        def turn(q, reply):
            return [{"role": "user", "content": q}, {"role": "assistant", "content": reply["answer"][:650]}]
        q = "今年贵州八月有什么节日？"
        reply = self.ask(q)
        history = turn(q, reply)
        food = self.ask("第二个吃什么", history)
        self.assertEqual(food["festivals"], reply["festivals"][1:2])
        self.assertEqual(self.ask("那明年呢", turn("查白歌节", self.ask("查白歌节")))["festivals"][0]["year"], "2027")
        self.assertIsNone(self.ask("麻婆豆腐怎么做", history))
        self.assertNotIn("festivals", self.ask("第六个呢", history))

    def test_local_responses_and_visibility(self):
        q = "2026年查白歌节吃什么"
        args = (q, [], self.dishes, {"enabled": True}, None)
        plain = community.heritage_answer(*args, calendar=self.calendar)
        streamed = community.heritage_answer_stream(*args, lambda _: None, calendar=self.calendar)
        self.assertEqual(plain, streamed)
        self.assertEqual(plain["festivals"][0]["id"], "cn-14963")
        self.assertIn("五色糯米饭", plain["answer"])
        hidden = dict(self.calendar, customs={})
        self.assertNotIn("festivals", community.heritage_answer(*args, calendar=hidden))
        safe = community.heritage_answer("查白歌节吃什么？我花生过敏", [], self.dishes, {}, None, calendar=self.calendar)
        self.assertIn("交叉接触", safe["answer"])
        self.assertNotIn("festivals", safe)

    def test_food_preferences_and_more(self):
        def ask(q, history):
            r = community.heritage_answer(q, history, self.dishes, {}, None, calendar=self.calendar)
            history.extend([{"role": "user", "content": q}, {"role": "assistant", "content": r["answer"][:650]}])
            return [self.dishes[s["id"]] for s in r["sources"]]
        selection = ask("给我推荐几道非遗美食", [])
        self.assertGreaterEqual(len({s["province"] for s in selection}), 3)
        h = []
        first = ask("推荐几种广西的米粉，我不喝酒", h)
        more = ask("换一组", h)
        self.assertTrue(first and more)
        self.assertFalse({s["id"] for s in first} & {s["id"] for s in more})
        self.assertTrue(all(s["province"] == "广西" and s["category"] == "米粉" for s in first + more))
        self.assertEqual(ask("第二个怎么做", h), more[1:2])
        kitchen = ask("贵州有哪些菜可以跟着学", [])
        self.assertTrue(kitchen)
        self.assertTrue(all(s["province"] == "贵州" and s["id"] in self.calendar["playable"] for s in kitchen))
        self.assertEqual(self.dishes["cn-23599"]["province"], "澳门")
