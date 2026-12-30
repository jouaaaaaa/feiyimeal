"""End-to-end tests for AI chat history management (users & guests) and admin AI chat logs."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from uuid import uuid4

import app
import community
import test_platform


class AssistantChatHistory(test_platform.Api):
    def test_festival_history_restores_only_public_references(self):
        client, player = self.client(), str(uuid4())
        turn = self.request("/api/heritage-assistant", {"message": "2026年台江姊妹节吃什么？"},
                            client=client, player=player)
        self.assertEqual(turn["sources"], [])
        self.assertIn("姊妹饭", turn["answer"])
        session = self.request("/api/heritage-assistant/sessions/" + turn["sessionId"], client=client, player=player)
        saved = session["messages"][-1]
        self.assertEqual(saved["layout"], "root = Col([Festivals()])")
        self.assertEqual(saved["festivals"], turn["festivals"])
        self.assertEqual(saved["festivals"][0]["id"], "14964")

    def test_user_and_guest_chat_history_management_and_isolation(self):
        member_a, member_b, guest_a, guest_b = self.client(), self.client(), self.client(), self.client()
        self.member("chat_alice", member_a)
        self.member("chat_bob", member_b)
        player_a, player_b = str(uuid4()), str(uuid4())

        # 1. Member A starts a route conversation and continues it in the same session
        turn1 = self.request(
            "/api/heritage-assistant",
            {"message": "帮我安排一下南宁逛吃"},
            client=member_a,
        )
        self.assertTrue(turn1.get("sessionId"))
        self.assertTrue(turn1.get("shops"))
        sid_a = turn1["sessionId"]

        turn2 = self.request(
            "/api/heritage-assistant",
            {
                "message": "柳州螺蛳粉的酸香来自什么？",
                "history": [
                    {"role": "user", "content": "帮我安排一下南宁逛吃"},
                    {"role": "assistant", "content": turn1["answer"][:400]},
                ],
                "sessionId": sid_a,
            },
            client=member_a,
        )
        self.assertEqual(turn2["sessionId"], sid_a)

        # Member A lists and inspects their history
        listed = self.request("/api/heritage-assistant/sessions", client=member_a)
        self.assertEqual(listed["total"], 1)
        self.assertEqual(listed["rows"][0]["id"], sid_a)
        self.assertEqual(listed["rows"][0]["turnCount"], 2)

        detail = self.request(f"/api/heritage-assistant/sessions/{sid_a}", client=member_a)
        self.assertEqual(len(detail["messages"]), 4)
        self.assertEqual(detail["messages"][0]["role"], "user")
        self.assertEqual(detail["messages"][1]["role"], "assistant")
        self.assertTrue(detail["messages"][1].get("shops"))
        self.assertTrue(detail["messages"][1].get("sources"))

        # Search inside member A's history matches message content
        searched = self.request("/api/heritage-assistant/sessions?q=%E9%85%B8%E9%A6%99", client=member_a)
        self.assertEqual(searched["total"], 1)

        # Member A renames their session
        renamed = self.request(
            f"/api/heritage-assistant/sessions/{sid_a}",
            {"action": "rename", "title": "南宁与柳州寻味笔记"},
            client=member_a,
        )
        self.assertEqual(renamed["session"]["title"], "南宁与柳州寻味笔记")

        # Member B cannot view, rename, or delete Member A's session
        self.status(404, f"/api/heritage-assistant/sessions/{sid_a}", client=member_b)
        self.status(404, f"/api/heritage-assistant/sessions/{sid_a}", {"action": "delete"}, client=member_b)

        # 2. Guest A uses X-Player to save, view, and isolate history from Guest B
        g1 = self.request(
            "/api/heritage-assistant",
            {"message": "我想从柳州出发，在广西用两天尝几种非遗美食。我的手机号是13812345678"},
            client=guest_a,
            player=player_a,
        )
        sid_g = g1["sessionId"]
        self.assertTrue(sid_g)

        g_list = self.request("/api/heritage-assistant/sessions", client=guest_a, player=player_a)
        self.assertEqual(g_list["total"], 1)
        g_detail = self.request(f"/api/heritage-assistant/sessions/{sid_g}", client=guest_a, player=player_a)
        # Privacy scrubbing: phone number must never be persisted
        self.assertNotIn("13812345678", json.dumps(g_detail, ensure_ascii=False))

        # Guest B cannot see Guest A's session
        gb_list = self.request("/api/heritage-assistant/sessions", client=guest_b, player=player_b)
        self.assertEqual(gb_list["total"], 0)
        self.status(404, f"/api/heritage-assistant/sessions/{sid_g}", client=guest_b, player=player_b)

        # 3. Member A deletes their session (hidden from user, preserved for admin audit)
        self.request(f"/api/heritage-assistant/sessions/{sid_a}", {"action": "delete"}, client=member_a)
        self.assertEqual(self.request("/api/heritage-assistant/sessions", client=member_a)["total"], 0)
        self.status(404, f"/api/heritage-assistant/sessions/{sid_a}", client=member_a)

        # Guest A creates a second session then clears all
        self.request(
            "/api/heritage-assistant",
            {"message": "桂林米粉有什么特色？"},
            client=guest_a,
            player=player_a,
        )
        cleared = self.request(
            "/api/heritage-assistant/sessions/clear",
            {},
            client=guest_a,
            player=player_a,
        )
        self.assertEqual(cleared["cleared"], 2)
        self.assertEqual(
            self.request("/api/heritage-assistant/sessions", client=guest_a, player=player_a)["total"],
            0,
        )

    def test_admin_ai_chat_logs_dashboard_api(self):
        admin, member = self.admin(), self.client()
        self.member("log_viewer_user", member)
        guest_player = str(uuid4())

        # Non-admin & anonymous users are blocked from admin chat logs
        self.status(401, "/api/admin/assistant-chats")
        self.status(403, "/api/admin/assistant-chats", client=member)
        self.status(403, "/api/admin/assistant-chats/delete", {"ids": [str(uuid4())]}, client=member)

        # Create one logged-in session and one guest session
        r_user = self.request("/api/heritage-assistant", {"message": "帮我规划从南宁出发的两天广西美食路线"}, client=member)
        r_guest = self.request(
            "/api/heritage-assistant",
            {"message": "柳州螺蛳粉的酸香从哪来？"},
            player=guest_player,
        )
        sid_user, sid_guest = r_user["sessionId"], r_guest["sessionId"]

        # Member deletes their own history; admin should still see it with userDeleted=True
        self.request(f"/api/heritage-assistant/sessions/{sid_user}", {"action": "delete"}, client=member)

        # Admin lists all sessions + summary metrics
        all_logs = self.request("/api/admin/assistant-chats", client=admin)
        self.assertEqual(all_logs["summary"]["totalSessions"], 2)
        self.assertEqual(all_logs["summary"]["activeSessions"], 1)
        self.assertEqual(all_logs["summary"]["totalTurns"], 2)
        self.assertGreaterEqual(all_logs["summary"]["todayTurns"], 2)
        self.assertEqual(all_logs["summary"]["memberSessions"], 1)
        self.assertEqual(all_logs["summary"]["guestSessions"], 1)

        # Filter by audience and userDeleted status
        only_users = self.request("/api/admin/assistant-chats?audience=user&status=deleted", client=admin)
        self.assertEqual(len(only_users["rows"]), 1)
        self.assertEqual(only_users["rows"][0]["id"], sid_user)
        self.assertTrue(only_users["rows"][0]["userDeleted"])
        self.assertEqual(only_users["rows"][0]["username"], "log_viewer_user")

        only_guests = self.request("/api/admin/assistant-chats?audience=guest&status=active", client=admin)
        self.assertEqual(len(only_guests["rows"]), 1)
        self.assertEqual(only_guests["rows"][0]["id"], sid_guest)
        self.assertTrue(only_guests["rows"][0]["isGuest"])

        # Search by keyword inside conversation body
        by_kw = self.request("/api/admin/assistant-chats?q=%E5%8D%97%E5%AE%81", client=admin)
        self.assertEqual([r["id"] for r in by_kw["rows"]], [sid_user])

        # Inspect full conversation detail
        detail = self.request(f"/api/admin/assistant-chats/{sid_user}", client=admin)
        self.assertEqual(detail["session"]["id"], sid_user)
        self.assertEqual(len(detail["messages"]), 2)
        self.assertTrue(detail["messages"][1].get("shops"))

        # Admin permanently deletes one session, then batch deletes the remaining one
        self.request(f"/api/admin/assistant-chats/{sid_user}", {"action": "delete"}, client=admin)
        self.status(404, f"/api/admin/assistant-chats/{sid_user}", client=admin)
        after_one = self.request("/api/admin/assistant-chats", client=admin)
        self.assertEqual(after_one["summary"]["totalSessions"], 1)

        batch = self.request("/api/admin/assistant-chats/delete", {"ids": [sid_guest]}, client=admin)
        self.assertEqual(batch["deleted"], 1)
        self.assertEqual(batch["summary"]["totalSessions"], 0)

    def test_mascot_uses_fixed_prompts(self):
        js = (Path(app.ROOT) / "web/mascot.js").read_text(encoding="utf-8")
        self.assertIn("从柳州出发，逛吃两天", js)
        self.assertIn("螺蛳粉的酸香从哪来？", js)
        self.assertNotIn("/api/heritage-assistant/prompts", js)
        self.assertNotIn("换一批", js)
        self.assertIn("/api/heritage-assistant/stream", js)

    def test_only_local_archive_refs_can_be_used_in_a_view(self):
        parse = community._guide_view
        self.assertEqual(parse("root=Col([Steps(1), Checklist(1)])", 1, []),
                         "root = Col([Steps(1),Checklist(1)])")
        for bad in ("Steps(0)", "Checklist(99)", "Steps(1),Steps(1)", "Compare(1,1)",
                    "Itinerary()", "Festivals()", 'HtmlView("anything")', "Steps($x)", "Steps(1),Compare(1,2),Carousel(1)"):
            self.assertIsNone(parse(f"root = Col([{bad}])", 2, []))
        self.assertIsNone(parse("root=Col([Steps(1)])", 1, [{"day": 1}]))
        events = []
        stream = community._GuideShopLineFilter(events.append)
        for c in "【展板】" + "x" * 500 + "\n正文":
            stream.feed(c)
        stream.flush()
        self.assertEqual("".join(e["text"] for e in events), "正文")

    def test_public_views_without_model_and_cross_region_comparison(self):
        def ask(question):
            return community.heritage_answer_stream(question, [], app.BY_ID, {}, None, lambda _: None)
        self.assertIn("Steps(1),Checklist(1)", ask("麻婆豆腐怎么做？")["layout"])
        result = ask("西湖龙井和碧螺春有什么区别？")
        self.assertIn("Compare(1,2)", result["layout"])
        self.assertEqual({s["name"] for s in result["sources"]}, {"西湖龙井", "碧螺春"})
        counts = ask("广西收录了多少份美食档案？")
        self.assertEqual(counts["chartArea"], "广西")
        self.assertIn(str(sum(d["province"] == "广西" for d in app.BY_ID.values())), counts["answer"])
        self.assertNotIn("layout", ask("太阳的质量是多少？"))

    def test_shop_line_filter_streams_prose_and_hides_raw_shop_lines(self):
        events = []
        flt = community._GuideShopLineFilter(events.append)
        for chunk in ("### 第一天\n南宁", "老友粉[1]。\n", "【店", "铺】1 | 舒记老友粉 | 锅气足〔网1〕\n", "祝旅途愉快！"):
            flt.feed(chunk)
        flt.flush()
        deltas = "".join(e["text"] for e in events if e["type"] == "delta")
        self.assertEqual(deltas, "### 第一天\n南宁老友粉[1]。\n祝旅途愉快！")
        self.assertNotIn("【店铺】", deltas)
        self.assertTrue(any(e["type"] == "status" and e["stage"] == "shops" for e in events))

    def test_sse_stream_endpoint_persists_history_and_streams_reasoning(self):
        admin, member = self.admin(), self.client()
        self.member("stream_user", member)

        # Invalid payload returns normal HTTP 400 before starting SSE
        self.status(400, "/api/heritage-assistant/stream", {"message": ""}, client=member)

        # Configure synthetic official DeepSeek model for streaming test (mocked network)
        self.request("/api/admin/assistant-settings", {
            "enabled": True,
            "webEnabled": False,
            "endpoint": "https://api.deepseek.com/chat/completions",
            "model": "deepseek-flash",
            "apiKey": "dummy-stream-test-key",
            "dailyLimit": 20,
        }, client=admin)

        fake_search = {"results": [{
            "title": "广西文旅 · 南宁老友粉标志性老字号",
            "url": "https://wlt.gxzf.gov.cn/nanning/laoyou",
            "snippet": "南宁市舒记老友粉是本地代表性粉店，酸笋豆豉旺火现炒。",
        }]}

        def fake_post_sse(target, key, payload, deadline, on_chunk, limit=1024 * 1024):
            self.assertTrue(payload["stream"])
            self.assertEqual(payload["thinking"], {"type": "enabled"})
            self.assertEqual(payload["reasoning_effort"], "max")
            on_chunk("reasoning", "先核对南宁核心城区路线，避免绕去武鸣远郊。")
            self.assertIn("Itinerary()", payload["messages"][0]["content"])
            on_chunk("content", "【展")
            on_chunk("content", "板】root = Col([Itinerary(), Carousel(1)])\n")
            on_chunk("content", "### 第1天 · 南宁市区\n优先品尝**南宁老友粉**[1]，")
            on_chunk("content", "推荐打卡舒记老友粉〔网1〕。\n【店铺】1 | 舒记老友粉 | 旺火现炒〔网1〕\n")
            return {
                "content": "【展板】root = Col([Itinerary(), Carousel(1)])\n### 第1天 · 南宁市区\n优先品尝**南宁老友粉**[1]，推荐打卡舒记老友粉〔网1〕。\n【店铺】1 | 舒记老友粉 | 旺火现炒〔网1〕\n",
                "reasoning": "先核对南宁核心城区路线，避免绕去武鸣远郊。",
                "finish_reason": "stop",
            }

        req = Request(
            self.base + "/api/heritage-assistant/stream",
            data=json.dumps({"message": "帮我安排一下南宁逛吃"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": self.base},
        )
        with patch.object(community, "_guide_post_json", return_value=fake_search), \
             patch.object(community, "_guide_post_sse", side_effect=fake_post_sse):
            with member.open(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
                self.assertEqual(resp.headers.get("X-Accel-Buffering"), "no")
                raw_sse = resp.read().decode("utf-8")

        events = [
            json.loads(line[5:].strip())
            for line in raw_sse.splitlines()
            if line.startswith("data:")
        ]
        types = [e["type"] for e in events]
        self.assertIn("status", types)
        self.assertIn("reasoning", types)
        self.assertIn("delta", types)
        self.assertEqual(types[-1], "done")

        # Raw 【店铺】 line must not appear in live prose deltas
        streamed_prose = "".join(e["text"] for e in events if e["type"] == "delta")
        self.assertIn("南宁老友粉", streamed_prose)
        self.assertNotIn("【店铺】", streamed_prose)

        self.assertLess(types.index("view"), types.index("delta"))
        self.assertNotIn("【展板】", raw_sse)
        view = events[types.index("view")]
        self.assertEqual(view["layout"], "root = Col([Itinerary(),Carousel(1)])")
        self.assertTrue(view["days"])
        done_data = events[-1]["data"]
        self.assertEqual(done_data["layout"], view["layout"])
        detail = self.request("/api/heritage-assistant/sessions/" + done_data["sessionId"], client=member)
        for key in ("days", "layout", "sources"):
            self.assertEqual(detail["messages"][-1][key], view[key])
        self.assertEqual(done_data["mode"], "ai")
        self.assertTrue(done_data.get("sessionId"))
        self.assertTrue(any("舒记" in s["name"] for s in done_data.get("shops", [])))
        self.assertNotIn("dummy-stream-test-key", raw_sse)

        # Persisted in both user history and admin AI chat logs
        user_hist = self.request("/api/heritage-assistant/sessions", client=member)
        self.assertEqual(user_hist["total"], 1)
        admin_logs = self.request("/api/admin/assistant-chats", client=admin)
        self.assertEqual(admin_logs["summary"]["totalSessions"], 1)
        self.assertEqual(admin_logs["summary"]["byMode"]["ai"], 1)


for _k in list(vars(test_platform.Api)):
    if _k.startswith("test_"):
        setattr(AssistantChatHistory, _k, None)


if __name__ == "__main__":
    unittest.main()
