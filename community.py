"""Accounts, browser progress and community reviews stored in SQLite."""

from datetime import datetime, timezone
from hashlib import pbkdf2_hmac, sha256
from hmac import compare_digest
import json
import re
import secrets
from threading import BoundedSemaphore
import time

from rules import EXPLORATION_VERSION, WORKSHOP_VERSION


SESSION_AGE = 30 * 24 * 3600
COOKIE = "xunwei_session"
PAGE_SIZE = 25
USERNAME = re.compile(r"[a-z0-9_]{3,32}")
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
PASSWORD_SLOTS = BoundedSemaphore(4)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
    salt BLOB NOT NULL, password_hash BLOB NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','admin')),
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token BLOB PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS auth_limits (
    bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_limits_expiry ON auth_limits(expires);
CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dish TEXT NOT NULL, PRIMARY KEY(user_id, dish)
);
CREATE TABLE IF NOT EXISTS claimed_players (player TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('dish','workshop')), item TEXT NOT NULL,
    rating INTEGER CHECK(rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(user_id, kind, item), CHECK(rating IS NOT NULL OR comment <> '')
);
CREATE INDEX IF NOT EXISTS reviews_item_date ON reviews(kind, item, updated_at DESC, id DESC);
"""


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message
        super().__init__(message)


def now_text():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def credentials(body, creating):
    username, password = body.get("username"), body.get("password")
    username = username.strip().lower() if isinstance(username, str) else ""
    if not USERNAME.fullmatch(username) or not isinstance(password, str) or not 1 <= len(password) <= 128:
        if creating:
            raise RequestError(400, "用户名需为 3–32 位英文字母、数字或下划线，密码需为 10–128 个字符")
        raise RequestError(401, "用户名或密码错误")
    if creating:
        validate_new_password(password)
    return username, password


def validate_new_password(password):
    if not isinstance(password, str) or not 10 <= len(password) <= 128:
        raise RequestError(400, "密码需为 10–128 个字符")


def password_hash(password, salt):
    if not PASSWORD_SLOTS.acquire(blocking=False):
        raise RequestError(503, "账号服务繁忙，请稍后重试")
    try:
        return pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000)
    finally:
        PASSWORD_SLOTS.release()


def add_user(db, username, salt, digest, role="user"):
    row = db.execute(
        "INSERT INTO users(username, salt, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT(username) DO NOTHING", (username, salt, digest, role, now_text()),
    )
    if not row.rowcount:
        raise RequestError(409, "用户名已被使用")
    return db.execute("SELECT id, username, role FROM users WHERE id=?", (row.lastrowid,)).fetchone()


def replace_password(db, user, salt, digest):
    db.execute("UPDATE users SET salt=?, password_hash=? WHERE id=?", (salt, digest, user["id"]))
    db.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
    db.execute("DELETE FROM auth_limits WHERE bucket IN (?, ?)", (
        f"/api/login:name:{user['username']}", f"/api/change-password:user:{user['id']}",
    ))


def throttle(db, buckets):
    now = int(time.time())
    db.execute("DELETE FROM auth_limits WHERE expires<=?", (now,))
    for key, maximum in buckets:
        count = db.execute("SELECT count FROM auth_limits WHERE bucket=?", (key,)).fetchone()
        if count and count[0] >= maximum:
            raise RequestError(429, "尝试次数过多，请稍后重试")
    db.executemany(
        "INSERT INTO auth_limits VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count=count+1",
        [(key, now + 900) for key, _ in buckets],
    )


def find_user(db, token):
    if token:
        return db.execute(
            """SELECT users.id, username, role FROM sessions JOIN users ON user_id=users.id
               WHERE token=? AND expires>? AND active=1""", (token, int(time.time())),
        ).fetchone()
    return None


def start_session(db, user, previous_token):
    raw = secrets.token_urlsafe(32)
    expires = int(time.time()) + SESSION_AGE
    db.execute("DELETE FROM sessions WHERE expires<=? OR token=?", (int(time.time()), previous_token))
    db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (session_digest(raw), user["id"], expires))
    return raw


def session_digest(raw):
    return sha256(raw.encode("ascii")).digest() if TOKEN.fullmatch(raw) else None


def account_player(user_id):
    return f"account:{user_id}"


def favorites(db, user_id):
    return [row["dish"] for row in db.execute("SELECT dish FROM favorites WHERE user_id=? ORDER BY dish", (user_id,))]


def profile(db, user):
    return {"user": dict(user) if user else None, "favorites": favorites(db, user["id"]) if user else []}


def import_progress(db, user_id, player, dishes):
    db.execute("INSERT OR IGNORE INTO claimed_players VALUES (?, ?)", (player, user_id))
    owner = db.execute("SELECT user_id FROM claimed_players WHERE player=?", (player,)).fetchone()
    if owner["user_id"] != user_id:
        raise RequestError(409, "此浏览器的旧记录已导入其他账号")
    key = account_player(user_id)
    moved = db.execute("UPDATE OR IGNORE attempts SET player=? WHERE player=?", (key, player)).rowcount
    db.execute("DELETE FROM attempts WHERE player=?", (player,))
    before = db.total_changes
    db.executemany("INSERT OR IGNORE INTO favorites VALUES (?, ?)", [(user_id, dish) for dish in dishes])
    return {"attempts": moved, "added": db.total_changes - before, "favorites": favorites(db, user_id)}


def rating_summary(row):
    return {"average": row["average"], "count": row["count"]}


def all_ratings(db):
    ratings = {"dish": {}, "workshop": {}}
    for row in db.execute(
        """SELECT kind, item, avg(rating) AS average, count(rating) AS count
           FROM reviews WHERE rating IS NOT NULL GROUP BY kind, item"""
    ):
        ratings[row["kind"]][row["item"]] = rating_summary(row)
    return ratings


def page_result(rows, page):
    return {"rows": [dict(row) for row in rows[:PAGE_SIZE]], "page": page, "more": len(rows) > PAGE_SIZE}


def reviews(db, kind, item, user, page):
    summary = db.execute(
        "SELECT avg(rating) AS average, count(rating) AS count FROM reviews WHERE kind=? AND item=?",
        (kind, item),
    ).fetchone()
    rows = db.execute(
        """SELECT username, rating, comment, updated_at FROM reviews JOIN users ON user_id=users.id
           WHERE kind=? AND item=? AND comment<>''
           ORDER BY updated_at DESC, reviews.id DESC LIMIT ? OFFSET ?""",
        (kind, item, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    own = db.execute(
        "SELECT rating, comment FROM reviews WHERE user_id=? AND kind=? AND item=?",
        (user["id"], kind, item),
    ).fetchone() if user else None
    return {**page_result(rows, page), "summary": rating_summary(summary), "own": dict(own) if own else None}


def save_review(db, user_id, kind, item, body):
    rating, comment = body.get("rating"), body.get("comment", "")
    if rating is not None and (type(rating) is not int or not 1 <= rating <= 5):
        raise RequestError(400, "请选择 1 至 5 星")
    if not isinstance(comment, str) or len(comment) > 1000 or "\x00" in comment:
        raise RequestError(400, "评论最多 1000 个字符")
    comment = comment.strip()
    if not comment and rating is None:
        db.execute("DELETE FROM reviews WHERE user_id=? AND kind=? AND item=?", (user_id, kind, item))
        return
    db.execute(
        """INSERT INTO reviews(user_id, kind, item, rating, comment, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, kind, item) DO UPDATE SET
           rating=excluded.rating, comment=excluded.comment, updated_at=excluded.updated_at""",
        (user_id, kind, item, rating, comment, now_text()),
    )


def moderate_review(db, review_id, action):
    row = db.execute("SELECT rating, comment FROM reviews WHERE id=?", (review_id,)).fetchone()
    if row is None:
        raise RequestError(404, "未找到这条评价")
    if action == "rating" and row["comment"]:
        db.execute("UPDATE reviews SET rating=NULL WHERE id=?", (review_id,))
    elif action == "comment" and row["rating"] is not None:
        db.execute("UPDATE reviews SET comment='' WHERE id=?", (review_id,))
    else:
        db.execute("DELETE FROM reviews WHERE id=?", (review_id,))


def user_reviews(db, user_id, dishes, recipes):
    rows = db.execute(
        """SELECT kind, item, rating, comment, updated_at
           FROM reviews WHERE user_id=?
           ORDER BY updated_at DESC, id DESC""",
        (user_id,),
    ).fetchall()
    items = []
    for row in rows:
        kind, item = row["kind"], row["item"]
        if kind == "workshop":
            recipe = recipes.get(item, {})
            dish = dishes.get(recipe.get("dishId", item), {})
            name = recipe.get("label") or dish.get("name") or item
        else:
            dish = dishes.get(item, {})
            name = dish.get("name") or item
        items.append({
            "kind": kind, "item": item, "name": name,
            "rating": row["rating"], "comment": row["comment"],
            "updated_at": row["updated_at"],
        })
    return items


def attempts_history(db, player, recipes, dishes, page):
    rows = db.execute(
        """SELECT dish, scored_at, result, rules_version FROM attempts WHERE player=?
           ORDER BY scored_at DESC, rowid DESC LIMIT ? OFFSET ?""",
        (player, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    records = [{
        "dish": row["dish"], "time": row["scored_at"], "total": json.loads(row["result"])["total"],
        "mode": "exploration" if row["rules_version"] in (EXPLORATION_VERSION, WORKSHOP_VERSION) else "legacy",
        "name": (recipes.get(row["dish"], {}).get("label")
                 or dishes.get(recipes.get(row["dish"], {}).get("dishId", row["dish"]), {}).get("name") or row["dish"]),
    } for row in rows]
    return page_result(records, page)
