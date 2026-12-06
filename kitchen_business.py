"""Timed counter service and the shared card-point wallet."""
import json
import time
from datetime import datetime, timedelta
from uuid import uuid4

import community
from community import RequestError

SHIFT_SECONDS = 90
ORDERS_PER_SHIFT = 6
DAILY_REWARD = 120

SCHEMA = """
CREATE TABLE IF NOT EXISTS kitchen_shifts (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), dish TEXT NOT NULL,
    opened INTEGER NOT NULL, closes INTEGER NOT NULL, orders TEXT NOT NULL,
    sold INTEGER NOT NULL DEFAULT 0, revenue INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS kitchen_shift_user ON kitchen_shifts(user_id, opened DESC);
CREATE INDEX IF NOT EXISTS kitchen_shift_board ON kitchen_shifts(closes, user_id);
CREATE TABLE IF NOT EXISTS kitchen_sales (
    shift_id TEXT NOT NULL REFERENCES kitchen_shifts(id), ticket INTEGER NOT NULL,
    day TEXT NOT NULL, credited INTEGER NOT NULL, PRIMARY KEY (shift_id, ticket)
);
"""


def _view(db, row, now):
    return {"id": row["id"], "dish": row["dish"], "remaining": max(0, row["closes"] - now),
            "sold": row["sold"], "revenue": row["revenue"], "orders": json.loads(row["orders"]),
            "balance": community._card_points(db, row["user_id"])}


def _orders(recipe):
    methods = [step for step in recipe["workshop"] if step["action"] != "put" and step["ingredients"]]
    if not methods:
        methods = [step for step in recipe["workshop"] if step["ingredients"]]
    if not methods:
        raise RequestError(409, "这道菜暂无可售订单")
    menu = []
    for index in range(ORDERS_PER_SHIFT):
        step = methods[index % len(methods)]
        names = list(dict.fromkeys(step["ingredients"]))[:3]
        menu.append({"ingredients": names, "tool": step["tool"], "action": step["action"],
                     "price": 4 + 2 * len(names)})
    return menu


def start(db, user_id, dish, recipe):
    now = int(time.time())
    previous = db.execute(
        "SELECT * FROM kitchen_shifts WHERE user_id=? AND closes>? ORDER BY opened DESC, rowid DESC LIMIT 1",
        (user_id, now),
    ).fetchone()
    if previous and previous["sold"] < ORDERS_PER_SHIFT:
        if previous["dish"] != dish:
            raise RequestError(409, "你有一轮营业正在进行，请回到原工坊继续。")
        return _view(db, previous, now)
    shift_id = uuid4().hex
    db.execute("INSERT INTO kitchen_shifts (id, user_id, dish, opened, closes, orders) VALUES (?, ?, ?, ?, ?, ?)",
               (shift_id, user_id, dish, now, now + SHIFT_SECONDS, json.dumps(_orders(recipe), ensure_ascii=False)))
    row = db.execute("SELECT * FROM kitchen_shifts WHERE id=?", (shift_id,)).fetchone()
    return _view(db, row, now)


def sell(db, user_id, body):
    shift, ticket, plate = body.get("shift"), body.get("ticket"), body.get("plate")
    if not isinstance(shift, str) or len(shift) != 32 or type(ticket) is not int or not 0 <= ticket < ORDERS_PER_SHIFT:
        raise RequestError(400, "订单无效")
    row = db.execute("SELECT * FROM kitchen_shifts WHERE id=? AND user_id=?", (shift, user_id)).fetchone()
    if not row:
        raise RequestError(404, "未找到这轮营业")
    now = int(time.time())
    previous = db.execute("SELECT credited FROM kitchen_sales WHERE shift_id=? AND ticket=?", (shift, ticket)).fetchone()
    if previous:
        return {"shift": _view(db, row, now), "credited": previous["credited"]}
    if now >= row["closes"]:
        raise RequestError(409, "营业时间已到")
    if ticket != row["sold"]:
        raise RequestError(409, "订单已更新")
    order = json.loads(row["orders"])[ticket]
    if not isinstance(plate, list) or len(plate) > 64 or any(
            not isinstance(item, list) or len(item) != 2 or any(not isinstance(field, str) for field in item)
            for item in plate):
        raise RequestError(400, "成品信息无效")
    states = {name: set() for name in order["ingredients"]}
    for name, action in plate:
        if name in states:
            states[name].add(action)
    method = order["action"]
    if not all(actions and (method == "put" or method in actions) for actions in states.values()):
        raise RequestError(422, "装盘食材或处理方式还未达到订单要求")
    already = db.execute(
        """SELECT coalesce(sum(s.credited), 0) FROM kitchen_sales s
           JOIN kitchen_shifts k ON k.id=s.shift_id WHERE k.user_id=? AND s.day=?""",
        (user_id, community._card_day()),
    ).fetchone()[0]
    credited = min(order["price"], max(0, DAILY_REWARD - already))
    if credited:
        community._change_card_points(db, user_id, credited)
    db.execute("INSERT INTO kitchen_sales VALUES (?, ?, ?, ?)", (shift, ticket, community._card_day(), credited))
    row = db.execute("UPDATE kitchen_shifts SET sold=sold+1, revenue=revenue+? WHERE id=? RETURNING *",
                     (order["price"], shift)).fetchone()
    return {"shift": _view(db, row, now), "credited": credited}


def leaderboard(db):
    today = datetime.now(community.CARD_REWARD_TIMEZONE)
    monday = (today - timedelta(days=today.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    now = int(time.time())
    rows = db.execute(
        """WITH best AS (
               SELECT user_id, dish, revenue, sold,
                      row_number() OVER(PARTITION BY user_id ORDER BY revenue DESC, sold DESC, closes) AS choice
               FROM kitchen_shifts WHERE opened>=? AND (closes<=? OR sold=?) AND revenue>0
           )
           SELECT coalesce(nullif(u.nickname, ''), u.username) AS name, dish, revenue, sold
           FROM best JOIN users u ON u.id=best.user_id
           WHERE choice=1 AND u.active=1 ORDER BY revenue DESC, sold DESC, u.id LIMIT 30""",
        (int(monday.timestamp()), now, ORDERS_PER_SHIFT),
    )
    return {"seconds": SHIFT_SECONDS, "rows": [dict(row) for row in rows]}
