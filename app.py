"""Run Xunwei Feiyi with Python 3.10+ and the standard library."""

import argparse
from contextlib import contextmanager
from functools import lru_cache
from gzip import compress as gzip_compress
from getpass import getpass
from hmac import compare_digest
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import sqlite3
import ssl
from threading import BoundedSemaphore
import time
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import catalog_admin as admin_catalog
import community
from community import RequestError
from rules import EXPLORATION_VERSION, RULESET_VERSION, WORKSHOP_VERSION, score, score_exploration, score_workshop

ROOT = Path(__file__).resolve().parent
WEB = (ROOT / "web").resolve()
DISHES = json.loads((ROOT / "data/dishes.json").read_text(encoding="utf-8"))
DISHES.extend(json.loads((ROOT / "data/regional-dishes.json").read_text(encoding="utf-8")))
ARCHIVE_DETAILS = json.loads((ROOT / "data/archive-details.json").read_text(encoding="utf-8"))
for dish in DISHES:
    if dish["id"] in ARCHIVE_DETAILS:
        dish["archive"] = ARCHIVE_DETAILS[dish["id"]]
RECIPES = json.loads((ROOT / "data/recipes.json").read_text(encoding="utf-8"))
RECIPES.update(json.loads((ROOT / "data/cookbook.json").read_text(encoding="utf-8")))
for recipe_id, lesson in json.loads((ROOT / "data/lessons.json").read_text(encoding="utf-8")).items():
    RECIPES[recipe_id]["lesson"] = lesson
BY_ID = {item["id"]: item for item in DISHES}
if len(BY_ID) != len(DISHES):
    raise ValueError("Duplicate heritage archive ID in the catalog")
ARCHIVE_PROVINCES = admin_catalog.province_locations(WEB / "assets/china-administrative.json")
CARD_POOL = community.CardPool(BY_ID)
workshops = json.loads((ROOT / "data/workshops.json").read_text(encoding="utf-8"))
for recipe_id, recipe in RECIPES.items():
    recipe["workshop"] = workshops[recipe_id]
SCORING = {RULESET_VERSION: score, EXPLORATION_VERSION: score_exploration, WORKSHOP_VERSION: score_workshop}
DATA_DIR = Path(os.environ.get("XUNWEI_DATA_DIR", ROOT / "runtime"))
MODEL = os.environ.get("XUNWEI_AI_MODEL", "").strip()
API_KEY = os.environ.get("XUNWEI_AI_KEY", "").strip()
AI_URL = os.environ.get("XUNWEI_AI_ENDPOINT", "https://api.openai.com/v1/chat/completions")
AI_ENABLED = bool(MODEL and API_KEY and urlsplit(AI_URL).scheme == "https" and urlsplit(AI_URL).hostname)
AI_QUOTA = max(0, int(os.environ.get("XUNWEI_AI_DAILY_LIMIT", "80")))
AI_SLOTS = BoundedSemaphore(3)
UUID4 = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
MAX_BODY = 8192
SCHEMA = """
CREATE TABLE IF NOT EXISTS attempts (
    player TEXT NOT NULL, attempt TEXT NOT NULL, dish TEXT NOT NULL,
    rules_version INTEGER NOT NULL, scored_at TEXT NOT NULL,
    result TEXT NOT NULL, ai_note TEXT, ai_started INTEGER,
    PRIMARY KEY (player, attempt)
);
CREATE INDEX IF NOT EXISTS attempts_player_date ON attempts (player, scored_at DESC);
CREATE INDEX IF NOT EXISTS attempts_ai_started ON attempts (ai_started);
"""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# Only fixed public assets and the public catalog use compression. Authenticated,
# conversational and otherwise private responses never take this path.
@lru_cache(maxsize=4)
def gzip_public_bytes(data):
    return gzip_compress(data, compresslevel=4, mtime=0)


def accepts_gzip(header):
    encodings = {}
    for item in header.lower().split(","):
        name, *params = item.split(";")
        quality = 1.0
        for param in params:
            key, _, value = param.partition("=")
            if key.strip() == "q":
                try:
                    quality = float(value.strip())
                except ValueError:
                    quality = 0
        encodings[name.strip()] = quality
    return 0 < encodings.get("gzip", encodings.get("*", 0)) <= 1


class Server(ThreadingHTTPServer):
    # Cap concurrent work, including clients that send a slow request.
    slots = BoundedSemaphore(32)

    def service_actions(self):
        # Expire old daily data even when there are no visits. Never hold up
        # the accept loop on a busy SQLite writer; retry on the next minute.
        now = int(time.time())
        if now >= getattr(self, "_analytics_sweep_at", 0):
            self._analytics_sweep_at = now + 60
            try:
                with database() as db:
                    db.execute("PRAGMA busy_timeout=20")
                    db.execute("BEGIN IMMEDIATE")
                    community.maintain_analytics(db)
            except sqlite3.OperationalError:
                return
            # Next midnight in the reporting zone (UTC+08:00).
            self._analytics_sweep_at = now + (86400 - (now + 8 * 3600) % 86400)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(12)
        return connection, address

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


@contextmanager
def database():
    connection = sqlite3.connect(DATA_DIR / "progress.sqlite3", timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA + community.SCHEMA + admin_catalog.SCHEMA + admin_catalog.CONTRIBUTION_SCHEMA +
                         community.CARD_SCHEMA + community.KITCHEN_SCHEMA + community.GUESS_SCHEMA +
                         community.ANALYTICS_SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        admin_catalog.migrate_assistant_settings(db)
        community.maintain_analytics(db)
        community.migrate_accounts(db)
        community.migrate_kitchen_sales(db)
        community.return_card_listings(db)


def catalog_snapshot(db, public=False):
    return admin_catalog.snapshot(db, BY_ID, RECIPES, public)


def create_admin(username, password):
    username, password = community.credentials({"username": username, "password": password}, creating=True)
    salt = secrets.token_bytes(16)
    digest = community.password_hash(password, salt)
    with database() as db:
        return community.add_user(db, username, salt, digest, role="admin")["username"]


def reset_admin_password(username, password):
    username, password = community.credentials({"username": username, "password": password}, creating=True)
    salt = secrets.token_bytes(16)
    digest = community.password_hash(password, salt)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        user = db.execute("SELECT id, username FROM users WHERE username=? AND role='admin'", (username,)).fetchone()
        if user is None:
            raise RequestError(404, "未找到此管理员账号")
        community.replace_password(db, user, salt, digest)
    return username


def page_number(query):
    page = query.get("page", ["1"])[0]
    if not re.fullmatch(r"[1-9][0-9]{0,5}", page):
        raise RequestError(400, "页码无效")
    return int(page)


def match_id(value):
    return isinstance(value, str) and UUID4.fullmatch(value)


def fallback(dish, result):
    complete = ("这一轮的配比、工序顺序和手法都完成了。" if result.get("mode") == "exploration"
                else "这一轮的称量、操作和火候都在练习范围内。")
    first = result["feedback"][0]["text"] if result["feedback"] else complete
    return {"kind": "rules", "text": first + " " + dish["note"]}


def external_comment(dish, result):
    context = {
        "菜品": dish["name"], "参考档案": dish["note"],
        "规则分数": result["total"], "操作反馈": result["feedback"][:5]
    }
    message = (
        "你是中文饮食文化教学游戏的点评员。依据给定的分数和操作反馈，"
        "写约 60 至 100 字纯文本，先点评一项操作，再依据参考档案解释技艺。"
        "不得改分、补充克数温度时间、编造传说或给现实烹饪建议。档案不足时只点评操作。"
    )
    body = json.dumps({
        "model": MODEL, "max_tokens": 360,
        "messages": [{"role": "system", "content": message},
                     {"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
    }).encode("utf-8")
    request = Request(AI_URL, data=body, headers={
        "Authorization": "Bearer " + API_KEY, "Content-Type": "application/json"
    })
    try:
        with build_opener(NoRedirect).open(request, timeout=7) as response:
            data = json.loads(response.read(64 * 1024))
        note = data["choices"][0]["message"]["content"]
        note = " ".join(note.split())
        return note[:240] if note else None
    except (URLError, OSError, KeyError, IndexError, TypeError, ValueError, AttributeError):
        return None


def commentary(player, attempt):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM attempts WHERE player=? AND attempt=?", (player, attempt)).fetchone()
        if row is None:
            raise RequestError(404, "未找到该关卡记录")
        if row["ai_note"]:
            return {"kind": "ai", "text": row["ai_note"]}
        catalog = catalog_snapshot(db)
        recipe = catalog["workshop"].get(row["dish"])
        if recipe is None:
            raise RequestError(404, "未找到该关卡")
        dish = catalog["dish"][recipe.get("dishId", row["dish"])]
        result = json.loads(row["result"])
        if not AI_ENABLED or row["ai_started"]:
            return fallback(dish, result)
        now = int(time.time())
        total = db.execute("SELECT count(*) FROM attempts WHERE ai_started>?", (now - 86400,)).fetchone()[0]
        personal = db.execute(
            "SELECT count(*) FROM attempts WHERE player=? AND ai_started>?", (player, now - 3600)
        ).fetchone()[0]
        if total >= AI_QUOTA or personal >= 6 or not AI_SLOTS.acquire(blocking=False):
            return fallback(dish, result)
        try:
            db.execute("UPDATE attempts SET ai_started=? WHERE player=? AND attempt=?", (now, player, attempt))
            db.commit()
        except Exception:
            AI_SLOTS.release()
            raise
    try:
        note = external_comment(dish, result)
        if note:
            with database() as db:
                db.execute("UPDATE attempts SET ai_note=? WHERE player=? AND attempt=?", (note, player, attempt))
            return {"kind": "ai", "text": note}
        return fallback(dish, result)
    finally:
        AI_SLOTS.release()


# Narrow allowlist for the home cinema so native Safari media can request bytes
# without opening a general-purpose video or file serving route.
# Keep the previous public revision readable by already-open pages during rollout.
HOME_VIDEOS = frozenset({
    "/assets/home-cinema-wide-v2.mp4", "/assets/home-cinema-tall-v2.mp4",
    "/assets/home-cinema-wide.mp4", "/assets/home-cinema-tall.mp4",
})


class Handler(BaseHTTPRequestHandler):
    server_version = "Xunwei"

    def log_request(self, code="-", size="-"):
        if str(code).startswith("5"):
            self.log_message("HTTP %s %s", self.command, code)

    def respond(self, status, data, content_type, cache="no-store", cookie=None, *, compress_public=False, response_headers=()):
        compressed = compress_public and accepts_gzip(self.headers.get("Accept-Encoding", ""))
        if compressed:
            data = gzip_public_bytes(data)
        self.send_response(status)
        if compress_public:
            self.send_header("Vary", "Accept-Encoding")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        for name, value in response_headers:
            self.send_header(name, value)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
        self.send_header("Content-Security-Policy", policy + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                pass

    def home_video(self, path):
        data = path.read_bytes()
        total = len(data)
        headers = [("Accept-Ranges", "bytes")]
        cache = "public, max-age=3600"
        requested = self.headers.get("Range", "")
        match = re.fullmatch(r"bytes=([0-9]{0,12})-([0-9]{0,12})", requested.strip())
        if self.command == "GET" and match and any(match.groups()) and not self.headers.get("If-Range"):
            left, right = match.groups()
            if left:
                start = int(left)
                end = min(int(right), total - 1) if right else total - 1
            else:
                start, end = max(0, total - int(right)), total - 1
            if 0 <= start <= end < total:
                headers.append(("Content-Range", f"bytes {start}-{end}/{total}"))
                return self.respond(206, data[start:end + 1], "video/mp4", cache, response_headers=headers)
            headers.append(("Content-Range", f"bytes */{total}"))
            return self.respond(416, b"", "video/mp4", response_headers=headers)
        return self.respond(200, data, "video/mp4", cache, response_headers=headers)

    def json_response(self, value, status=200, cookie=None, *, compress_public=False):
        self.respond(status, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                     "application/json; charset=utf-8", cookie=cookie, compress_public=compress_public)

    def browser_player(self):
        value = self.headers.get("X-Player", "")
        if not match_id(value):
            raise RequestError(400, "浏览器身份格式错误")
        return value

    def session_token(self):
        try:
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        cookie = cookies.get(community.COOKIE)
        return community.session_digest(cookie.value) if cookie else None

    def cookie_header(self, raw="", *, name=community.COOKIE, age=community.SESSION_AGE):
        secure = isinstance(self.connection, ssl.SSLSocket) or (
            ip_address(self.client_address[0]).is_loopback and self.headers.get("X-Forwarded-Proto") == "https"
        )
        cookie = f"{name}={raw}; Path=/; Max-Age={age if raw else 0}; HttpOnly; SameSite=Lax"
        return cookie + ("; Secure" if secure else "")

    def auth_source(self):
        source = ip_address(self.client_address[0])
        if source.is_loopback and self.headers.get("X-Real-IP"):
            try:
                return str(ip_address(self.headers["X-Real-IP"]))
            except ValueError:
                pass
        return str(source)

    def user(self, db, required=False, admin=False, check_expected=True):
        user = community.find_user(db, self.session_token())
        expected = self.headers.get("X-Account")
        if check_expected and expected is not None and expected != (str(user["id"]) if user else "guest"):
            raise RequestError(401, "登录状态已变化，请刷新页面")
        if (required or admin) and user is None:
            raise RequestError(401, "请先登录")
        if admin and user["role"] != "admin":
            raise RequestError(403, "仅管理员可访问")
        return user

    def player(self, db):
        user = self.user(db)
        if user:
            return community.account_player(user["id"])
        player = self.browser_player()
        if db.execute("SELECT 1 FROM claimed_players WHERE player=?", (player,)).fetchone():
            raise RequestError(409, "旧记录已导入账号，请刷新页面")
        return player

    def body(self, max_size=MAX_BODY):
        origin = self.headers.get("Origin")
        if (self.headers.get("Sec-Fetch-Site") == "cross-site" or
                (origin and urlsplit(origin).netloc != self.headers.get("Host"))):
            raise RequestError(403, "此接口仅接受同站请求")
        if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
            raise RequestError(415, "仅支持 JSON")
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise RequestError(400, "请求长度无效") from None
        if not 0 < size <= max_size:
            raise RequestError(413, "请求大小超出限制")
        try:
            body = json.loads(self.rfile.read(size))
        except (ValueError, UnicodeError, RecursionError):
            raise RequestError(400, "无法解析 JSON") from None
        if not isinstance(body, dict):
            raise RequestError(400, "请求体必须为对象")
        return body

    def authenticate(self, route):
        creating = route == "/api/register"
        username, password = community.credentials(self.body(), creating)
        # Reserve an attempt before doing password work and keep failed attempts counted.
        name_bucket = f"{route}:name:{username}"
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            community.throttle(db, [(name_bucket, 10), (f"{route}:ip:{self.auth_source()}", 60 if creating else 140)])
        if creating:
            salt = secrets.token_bytes(16)
            digest = community.password_hash(password, salt)
        else:
            with database() as db:
                stored_user = db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
            digest = community.password_hash(password, stored_user["salt"] if stored_user else bytes(16))
            if not stored_user or not compare_digest(digest, stored_user["password_hash"]) or not stored_user["active"]:
                raise RequestError(401, "用户名或密码错误，或账号已停用")
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            if creating:
                user = community.add_user(db, username, salt, digest)
            else:
                user = db.execute(
                    "SELECT id, username, role, nickname FROM users WHERE id=? AND active=1 AND salt=?",
                    (stored_user["id"], stored_user["salt"]),
                ).fetchone()
                if user is None:
                    raise RequestError(401, "账号状态已更新，请重新登录")
                db.execute("DELETE FROM auth_limits WHERE bucket=?", (name_bucket,))
            token = community.start_session(db, user, self.session_token())
            profile = community.profile(db, user)
        self.json_response(profile, 201 if creating else 200, cookie=self.cookie_header(token))

    def change_password(self):
        body = self.body()
        current, replacement = body.get("currentPassword"), body.get("newPassword")
        if not isinstance(current, str) or not 1 <= len(current) <= 128:
            raise RequestError(400, "请输入当前密码")
        community.validate_new_password(replacement)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            user = self.user(db, required=True)
            community.throttle(db, [(f"/api/change-password:user:{user['id']}", 10)])
            previous = db.execute("SELECT salt, password_hash FROM users WHERE id=?", (user["id"],)).fetchone()
        if not compare_digest(community.password_hash(current, previous["salt"]), previous["password_hash"]):
            raise RequestError(403, "当前密码错误")
        if current == replacement:
            raise RequestError(400, "新密码需与当前密码不同")
        salt = secrets.token_bytes(16)
        digest = community.password_hash(replacement, salt)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            # Each password change revokes this session, so an overlapping change cannot reuse it.
            user = self.user(db, required=True)
            community.replace_password(db, user, salt, digest)
            token = community.start_session(db, user, None)
        self.json_response({"ok": True}, cookie=self.cookie_header(token))

    def account_update(self, route):
        if route == "/api/logout":
            self.body()
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                self.user(db)
                db.execute("DELETE FROM sessions WHERE token=?", (self.session_token(),))
            return self.json_response({"ok": True}, cookie=self.cookie_header())
        body = self.body(131072 if route == "/api/import-browser" else MAX_BODY)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            user = self.user(db, required=True)
            if route == "/api/nickname":
                result = community.change_nickname(db, user, body.get("nickname"))
            elif route == "/api/import-browser":
                known = catalog_snapshot(db)["dish"]
                dishes = body.get("favorites")
                if not isinstance(dishes, list) or len(dishes) > 4000 or any(not isinstance(item, str) for item in dishes):
                    raise RequestError(400, "收藏列表无效")
                result = community.import_progress(db, user["id"], self.browser_player(), set(dishes).intersection(known))
            else:
                dish, saved = body.get("dish"), body.get("saved")
                if not isinstance(dish, str) or type(saved) is not bool:
                    raise RequestError(400, "收藏参数无效")
                if saved:
                    if dish not in catalog_snapshot(db, public=True)["dish"]:
                        raise RequestError(404, "未找到该档案")
                    db.execute("INSERT OR IGNORE INTO favorites VALUES (?, ?)", (user["id"], dish))
                else:
                    db.execute("DELETE FROM favorites WHERE user_id=? AND dish=?", (user["id"], dish))
                result = {"saved": saved}
        self.json_response(result)

    def review(self, kind, item, query, writing=False):
        body = self.body() if writing else None
        with database() as db:
            db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
            user = self.user(db, required=writing)
            if item not in catalog_snapshot(db, public=True)[kind]:
                raise RequestError(404, "未找到该条目")
            existing = writing and db.execute(
                "SELECT 1 FROM reviews WHERE user_id=? AND kind=? AND item=?", (user["id"], kind, item),
            ).fetchone()
            if writing:
                community.save_review(db, user["id"], kind, item, body)
            result = community.reviews(db, kind, item, user, page_number(query))
            if writing and not existing and result["own"] and community.reward_card_review(db, user["id"], kind, item):
                result["cardReward"] = {"draws": 1}
        self.json_response(result)

    def cards(self, action, writing=False):
        body = self.body() if writing else None
        with database() as db:
            db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
            user = self.user(db, required=action not in ("", "market", "leaderboard"))
            if not action:
                result = CARD_POOL.public(db)
                result["profile"] = community.card_profile(db, user["id"]) if user else None
            elif action == "profile":
                result = {"profile": community.card_profile(db, user["id"])}
            elif action == "market":
                result = community.card_sales_history(db, user["id"] if user else None)
            elif action == "leaderboard":
                result = community.card_leaderboard(db)
            elif action == "deck":
                result = CARD_POOL.save_deck(db, user["id"], body.get("cards"))
            elif action == "share":
                result = community.card_share_link(db, user["id"])
            elif action == "accept-share":
                result = community.accept_card_share(db, user["id"], body.get("token"))
            elif action == "daily":
                result = {"claimed": community.claim_card_daily(db, user["id"])}
            elif action == "guide":
                result = CARD_POOL.guide_action(db, user["id"], body)
            else:
                request_id = body.get("requestId")
                if not match_id(request_id):
                    raise RequestError(400, "卡牌请求标识无效")
                if action == "draw":
                    result = CARD_POOL.draw(
                        db, user["id"], request_id, body.get("count"), body.get("pack", "standard"), body.get("maxPoints"),
                    )
                elif action == "battle":
                    result = CARD_POOL.battle(db, user, request_id, body.get("cards"))
                else:
                    result = CARD_POOL.sell(
                        db, user["id"], request_id, body.get("card"), body.get("quantity"), body.get("order"),
                    )
                    result.update(community.card_sales_history(db, user["id"]))
            if writing and action in ("draw", "battle", "daily", "sell", "deck", "guide"):
                result["profile"] = community.card_profile(db, user["id"])
        self.json_response(result)

    def guarded(self, operation):
        try:
            operation()
        except RequestError as error:
            self.json_response({"error": error.message}, error.status)
        except (ValueError, RecursionError):
            self.json_response({"error": "请求参数无效"}, 400)
        except sqlite3.Error:
            self.json_response({"error": "记录暂时不可用，请再试一次"}, 503)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        self.guarded(self.get)

    def archive_photo(self, key):
        with database() as db:
            db.execute("BEGIN")
            row = admin_catalog.get_contribution(db, key)
            published = row["status"] == "approved" and db.execute(
                "SELECT 1 FROM catalog_entries WHERE kind='dish' AND id=? AND hidden=0",
                (row["published_id"],),
            ).fetchone() is not None
            viewer = self.user(db, check_expected=False) if not published else None
            authorized = viewer and (viewer["id"] == row["author"] or
                                     (viewer["role"] == "admin" and row["status"] != "draft"))
            if row["photo"] is None or not (published or authorized):
                raise RequestError(404, "找不到这张配图")
            data = row["photo"]
        return self.respond(200, data, "image/jpeg")

    def archive_get(self, route, query):
        options = route == "/api/archive-submissions/options"
        if options:
            return self.json_response({"provinces": list(ARCHIVE_PROVINCES), "levels": admin_catalog.CONTRIBUTION_LEVELS})
        photo = re.fullmatch(r"/api/archive-photos/([a-f0-9-]+)", route)
        if photo and admin_catalog.CONTRIBUTION_ID.fullmatch(photo[1]):
            return self.archive_photo(photo[1])
        with database() as db:
            db.execute("BEGIN")
            history = re.fullmatch(r"/api/archive-history/([A-Za-z0-9-]{1,60})", route)
            if history:
                if history[1] not in catalog_snapshot(db, public=True)["dish"]:
                    raise RequestError(404, "找不到这份档案")
                return self.json_response(admin_catalog.archive_history(db, history[1], page_number(query)))
            user = self.user(db, required=True)
            if route == "/api/archive-submissions":
                result = admin_catalog.list_contributions(db, page_number(query), author=user["id"])
            else:
                base = re.fullmatch(r"/api/archive-edit/([A-Za-z0-9-]{1,60})", route)
                draft = re.fullmatch(r"/api/archive-submissions/([a-f0-9-]+)", route)
                items = catalog_snapshot(db, public=True)["dish"]
                if base and base[1] in items:
                    result = admin_catalog.archive_edit_base(items[base[1]])
                elif draft and admin_catalog.CONTRIBUTION_ID.fullmatch(draft[1]):
                    row = admin_catalog.get_contribution(db, draft[1], user["id"])
                    result = admin_catalog.contribution_payload(row, detail=True, current=items.get(row["target"]))
                else:
                    raise RequestError(404, "找不到这份档案")
        return self.json_response(result)

    def guess(self, writing=False):
        body = self.body() if writing else None
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            user = self.user(db, required=True)
            result = community.guess_game(db, user["id"], catalog_snapshot(db, public=True)["dish"], body)
        return self.json_response(result)

    def get(self):
        request = urlsplit(self.path)
        route, query = request.path, parse_qs(request.query)
        if route == "/api/health":
            with database() as db:
                db.execute("SELECT 1 FROM attempts LIMIT 1").fetchone()
            health = {"ok": True}
            if query.get("diagnostics") == ["analytics"]:
                health["analyticsTiming"] = "open-page-v1"
            return self.json_response(health)
        if route == "/api/catalog":
            with database() as db:
                db.execute("BEGIN")
                catalog = catalog_snapshot(db, public=True)
                ratings = community.all_ratings(db)
            recipes = {key: {**recipe, "revision": admin_catalog.revision(recipe)}
                       for key, recipe in catalog["workshop"].items()}
            return self.json_response({"dishes": list(catalog["dish"].values()), "recipes": recipes, "ratings": ratings,
                                       "version": RULESET_VERSION, "explorationVersion": EXPLORATION_VERSION,
                                       "workshopVersion": WORKSHOP_VERSION, "ai": AI_ENABLED and AI_QUOTA > 0}, compress_public=True)
        if route == "/api/session":
            with database() as db:
                db.execute("BEGIN")
                result = community.profile(db, self.user(db, check_expected=False))
            return self.json_response(result)
        if route == "/api/guess":
            return self.guess()
        if route == "/api/cards":
            return self.cards("")
        if route == "/api/kitchen/leaderboard":
            with database() as db:
                db.execute("BEGIN")
                result = community.kitchen_leaderboard(db)
                catalog = catalog_snapshot(db)
                for row in result["rows"]:
                    recipe = catalog["workshop"].get(row["dish"], {})
                    dish = catalog["dish"].get(recipe.get("dishId", row["dish"]), {})
                    row["dish"] = recipe.get("label") or dish.get("name") or "烹饪工坊"
            return self.json_response(result)
        card_view = re.fullmatch(r"/api/cards/(market|leaderboard|profile)", route)
        if card_view:
            return self.cards(card_view[1])
        if route == "/api/history":
            with database() as db:
                db.execute("BEGIN")
                catalog = catalog_snapshot(db)
                records = community.attempts_history(db, self.player(db), catalog["workshop"], catalog["dish"], page_number(query))
            return self.json_response(records if "page" in query else records["rows"])
        if route == "/api/my-reviews":
            with database() as db:
                db.execute("BEGIN")
                user = self.user(db, required=True)
                catalog = catalog_snapshot(db)
                items = community.user_reviews(db, user["id"], catalog["dish"], catalog["workshop"])
            return self.json_response({"rows": items})
        if route.startswith(("/api/archive-submissions", "/api/archive-edit/", "/api/archive-history/", "/api/archive-photos/")):
            return self.archive_get(route, query)
        review = re.fullmatch(r"/api/reviews/(dish|workshop)/([A-Za-z0-9-]{1,60})", route)
        if review:
            return self.review(*review.groups(), query)
        if route.startswith("/api/admin/"):
            with database() as db:
                db.execute("BEGIN")
                self.user(db, admin=True)
                result = self.admin_get(db, route, query)
            return self.json_response(result)
        if route == "/":
            path = WEB / "index.html"
        elif route in HOME_VIDEOS or route in (
            "/assets/OFL-noto.txt", "/assets/logo.svg", "/assets/home-detail-longjing.gif", "/assets/home-detail-duck.gif",
            "/assets/mascot-life-welcome.gif",
        ) or re.fullmatch(
            r"/(?:assets/)?[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:css|js|webp|png|jpe?g|ico|woff2|json)", route
        ) or re.fullmatch(r"/assets/kitchen-2d/(?:(?:tools|ingredients)-[1-3]|dishes-[1-5])\.webp", route):
            path = WEB / route.lstrip("/")
        else:
            raise RequestError(404, "页面不存在")
        if not path.is_file() or not path.resolve().is_relative_to(WEB):
            raise RequestError(404, "文件不存在")
        if route in HOME_VIDEOS:
            return self.home_video(path)
        content_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        self.respond(200, path.read_bytes(), content_type, "no-cache" if path.suffix in (".html", ".css", ".js")
                     else "public, max-age=3600",
                     compress_public=route in ("/assets/china-administrative.json", "/assets/echarts-map.js"))

    def do_POST(self):
        self.guarded(self.post)

    def post(self):
        route = urlsplit(self.path).path
        if route == "/api/analytics":
            body = self.body(384)
            if self.headers.get("DNT") == "1" or self.headers.get("Sec-GPC") == "1":
                return self.json_response({"ok": True})
            if (set(body) != {"event", "section"} or body.get("event") not in community.ANALYTICS_EVENTS
                    or body.get("section") not in community.ANALYTICS_SECTIONS):
                raise RequestError(400, "不支持的统计事件或栏目")
            cookie = None
            with database() as db:
                user = self.user(db)
                if not user and self.session_token() and not self.headers.get("X-Account"):
                    raise RequestError(401, "登录状态已变化，请刷新页面")
                if body["section"] == "admin" and (not user or user["role"] != "admin"):
                    raise RequestError(403, "仅管理员可访问")
                db.execute("BEGIN IMMEDIATE")
                if user:
                    community.record_analytics(db, user["id"], body)
                else:
                    try:
                        value = SimpleCookie(self.headers.get("Cookie", "")).get(community.ANALYTICS_GUEST_COOKIE)
                    except CookieError:
                        value = None
                    visitor, issued = community.analytics_guest(db, value.value if value else "", body["event"] == "view")
                    if visitor is not None:
                        community.record_analytics(db, visitor, body, guest=True)
                    if issued:
                        cookie = self.cookie_header(issued, name=community.ANALYTICS_GUEST_COOKIE, age=community.ANALYTICS_GUEST_AGE)
            return self.json_response({"ok": True}, cookie=cookie)
        if route == "/api/heritage-assistant":
            question, history = community.assistant_input(self.body(65536))
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                # No account/session, chat content, or plaintext IP goes into the model budget.
                community.assistant_throttle(db, self.auth_source())
                dishes = catalog_snapshot(db, public=True)["dish"]
                settings = admin_catalog.assistant_settings(db, include_key=True)
            return self.json_response(community.heritage_answer(question, history, dishes, settings, database))
        if route in ("/api/register", "/api/login"):
            return self.authenticate(route)
        if route == "/api/change-password":
            return self.change_password()
        if route in ("/api/logout", "/api/favorites", "/api/import-browser", "/api/nickname"):
            return self.account_update(route)
        proposal = re.fullmatch(r"/api/archive-submissions/([a-f0-9-]+)", route)
        if proposal and admin_catalog.CONTRIBUTION_ID.fullmatch(proposal[1]):
            body = self.body(admin_catalog.CONTRIBUTION_BODY_LIMIT)
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                user = self.user(db, required=True)
                public = catalog_snapshot(db, public=True)["dish"]
                dishes = catalog_snapshot(db)["dish"]
                result = admin_catalog.save_contribution(db, proposal[1], user["id"], body, public, dishes, ARCHIVE_PROVINCES)
            return self.json_response(result)
        if route == "/api/guess":
            return self.guess(writing=True)
        card_action = re.fullmatch(r"/api/cards/(draw|battle|deck|share|accept-share|daily|sell|guide)", route)
        if card_action:
            return self.cards(card_action[1], writing=True)
        if route in ("/api/kitchen/start", "/api/kitchen/sell"):
            body = self.body()
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                user = self.user(db, required=True)
                if route.endswith("/start"):
                    dish = body.get("dish")
                    recipe = catalog_snapshot(db, public=True)["workshop"].get(dish) if isinstance(dish, str) else None
                    if recipe is None:
                        raise RequestError(404, "找不到这个关卡")
                    result = community.start_kitchen_shift(db, user["id"], dish, recipe)
                else:
                    result = community.sell_kitchen_order(db, user["id"], body)
            return self.json_response(result)
        review = re.fullmatch(r"/api/reviews/(dish|workshop)/([A-Za-z0-9-]{1,60})", route)
        if review:
            return self.review(*review.groups(), {}, writing=True)
        if route.startswith("/api/admin/"):
            body = self.body(65536)
            with database() as db:
                db.execute("BEGIN IMMEDIATE")
                user = self.user(db, admin=True)
                result = self.admin_post(db, route, body, user)
            return self.json_response(result)
        if route not in ("/api/score", "/api/comment"):
            raise RequestError(404, "接口不存在")
        body = self.body()
        attempt = body.get("attempt")
        if not match_id(attempt):
            raise RequestError(400, "关卡记录格式错误")
        if route == "/api/comment":
            with database() as db:
                player = self.player(db)
            return self.json_response(commentary(player, attempt))
        dish_id = body.get("dish")
        if not isinstance(dish_id, str):
            raise RequestError(404, "找不到这个关卡")
        version = body.get("version")
        if type(version) is not int or version not in SCORING:
            raise RequestError(409, "关卡规则已更新，请刷新页面")
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            player = self.player(db)
            catalog = catalog_snapshot(db)
            recipe = catalog["workshop"].get(dish_id)
            if recipe is None:
                raise RequestError(404, "找不到这个关卡")
            dish = catalog["dish"][recipe.get("dishId", dish_id)]
            row = db.execute("SELECT dish, result, rules_version FROM attempts WHERE player=? AND attempt=?", (player, attempt)).fetchone()
            if row:
                if row["dish"] != dish_id or row["rules_version"] != version:
                    raise RequestError(409, "关卡记录与菜品不一致")
                result = json.loads(row["result"])
            else:
                if db.execute(
                    """SELECT 1 FROM catalog_entries WHERE hidden=1 AND
                       ((kind='workshop' AND id=?) OR (kind='dish' AND id=?))""", (dish_id, dish["id"])
                ).fetchone():
                    raise RequestError(404, "该关卡已下架")
                if version == WORKSHOP_VERSION and "revision" in body and body["revision"] != admin_catalog.revision(recipe):
                    raise RequestError(409, "工坊内容已更新，请刷新页面后重新练习")
                result = SCORING[version](recipe, body.get("answers"))
                db.execute(
                    "INSERT INTO attempts (player,attempt,dish,rules_version,scored_at,result) VALUES (?,?,?,?,?,?)",
                    (player, attempt, dish_id, version,
                     community.now_text(), json.dumps(result, ensure_ascii=False)),
                )
                if match_id(player):
                    db.execute(
                        """DELETE FROM attempts WHERE player=? AND ai_started IS NULL AND rowid IN (
                            SELECT rowid FROM attempts WHERE player=? ORDER BY scored_at DESC, rowid DESC LIMIT -1 OFFSET 100
                        )""", (player, player),
                    )
        self.json_response({"result": result, "comment": fallback(dish, result)})

    def admin_get(self, db, route, query):
        if route == "/api/admin/analytics":
            days = query.get("days", ["7"])
            if len(days) != 1 or days[0] not in {"7", "30", "90"}:
                raise RequestError(400, "统计区间仅支持 7、30 或 90 天")
            return community.analytics_report(db, int(days[0]))
        if route == "/api/admin/assistant-settings":
            return admin_catalog.assistant_settings(db)
        if route == "/api/admin/archive-submissions":
            return admin_catalog.list_contributions(db, page_number(query), status=query.get("status", ["pending"])[0])
        prefix = "/api/admin/archive-submissions/"
        if route.startswith(prefix) and admin_catalog.CONTRIBUTION_ID.fullmatch(key := route[len(prefix):]):
            row = admin_catalog.get_contribution(db, key)
            if row["status"] == "draft":
                raise RequestError(404, "找不到待审核稿件")
            current = catalog_snapshot(db, public=True)["dish"].get(row["target"])
            return admin_catalog.contribution_payload(row, detail=True, current=current, admin=True)
        if route == "/api/admin/catalog":
            items = catalog_snapshot(db)
            hidden = {(row["kind"], row["id"]) for row in db.execute("SELECT kind,id FROM catalog_entries WHERE hidden=1")}
            return {
                "dishes": [{"id": key, "name": item["name"], "city": item["city"], "hidden": ("dish", key) in hidden}
                           for key, item in items["dish"].items()],
                "workshops": [{"id": key, "name": recipe.get("label") or items["dish"][recipe.get("dishId", key)]["name"],
                               "dishId": recipe.get("dishId", key), "hidden": ("workshop", key) in hidden,
                               "parentHidden": ("dish", recipe.get("dishId", key)) in hidden}
                              for key, recipe in items["workshop"].items()],
            }
        entry = re.fullmatch(r"/api/admin/catalog/(dish|workshop)/([A-Za-z0-9-]{1,60})", route)
        if entry:
            kind, item = entry.groups()
            record = catalog_snapshot(db)[kind].get(item)
            if record is None:
                raise RequestError(404, "未找到该条目")
            return record
        page = page_number(query)
        term = query.get("q", [""])[0].strip().lower()[:100]
        limits = (community.PAGE_SIZE + 1, (page - 1) * community.PAGE_SIZE)
        if route == "/api/admin/users":
            rows = db.execute(
                """SELECT id, username, role, active, created_at FROM users WHERE instr(username, ?)>0
                   ORDER BY id DESC LIMIT ? OFFSET ?""", (term, *limits),
            ).fetchall()
        elif route == "/api/admin/reviews":
            rows = db.execute(
                """SELECT reviews.id, username, kind, item, rating, comment, updated_at
                   FROM reviews JOIN users ON user_id=users.id
                   WHERE instr(username, ?) > 0 OR instr(item, ?) > 0 OR instr(lower(comment), ?) > 0
                   ORDER BY updated_at DESC, reviews.id DESC LIMIT ? OFFSET ?""", (term, term, term, *limits),
            ).fetchall()
        else:
            raise RequestError(404, "接口不存在")
        return community.page_result(rows, page)

    def admin_post(self, db, route, body, user):
        if route == "/api/admin/assistant-settings":
            return admin_catalog.save_assistant_settings(db, body)
        prefix = "/api/admin/archive-submissions/"
        if route.startswith(prefix) and admin_catalog.CONTRIBUTION_ID.fullmatch(key := route[len(prefix):]):
            return admin_catalog.review_contribution(db, key, user["id"], body, catalog_snapshot(db, public=True)["dish"],
                                        catalog_snapshot(db)["dish"], ARCHIVE_PROVINCES)
        entry = re.fullmatch(r"/api/admin/catalog/(dish|workshop)(?:/([A-Za-z0-9-]{1,60}))?", route)
        if entry:
            kind, current = entry.groups()
            item = current or admin_catalog.entry_id(body.get("id"))
            catalog = catalog_snapshot(db)
            original = catalog[kind].get(item)
            if not current and original is not None:
                raise RequestError(409, "条目标识已被使用")
            if current and original is None:
                raise RequestError(404, "未找到该条目")
            if "hidden" in body:
                if type(body["hidden"]) is not bool:
                    raise RequestError(400, "发布状态无效")
                admin_catalog.set_hidden(db, kind, item, body["hidden"])
                if current:
                    return {"ok": True}
            record = (admin_catalog.dish_details(item, body, original) if kind == "dish" else
                      admin_catalog.workshop_details(item, body, catalog, original))
            admin_catalog.save_entry(db, kind, item, record)
            return {"id": item}
        user = re.fullmatch(r"/api/admin/users/([1-9][0-9]{0,17})", route)
        if user:
            user_id = int(user[1])
            active = body.get("active")
            if type(active) is not bool:
                raise RequestError(400, "账号状态无效")
            updated = db.execute("UPDATE users SET active=? WHERE id=? AND role='user'", (active, user_id))
            if not updated.rowcount:
                raise RequestError(404, "未找到可管理的普通用户")
            if not active:
                db.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
            return {"ok": True}
        review = re.fullmatch(r"/api/admin/reviews/([1-9][0-9]{0,17})", route)
        if review:
            action = body.get("action")
            if action not in ("rating", "comment", "all"):
                raise RequestError(400, "管理操作无效")
            community.moderate_review(db, int(review[1]), action)
            return {"ok": True}
        raise RequestError(404, "接口不存在")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="寻味非遗")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8088, type=int)
    administration = parser.add_mutually_exclusive_group()
    administration.add_argument("--create-admin", metavar="用户名", help="通过密码提示创建管理员账号并退出")
    administration.add_argument("--reset-admin-password", metavar="用户名", help="重置现有管理员密码并退出")
    args = parser.parse_args()
    os.umask(0o077)
    initialize()
    resetting = args.reset_admin_password is not None
    if resetting or args.create_admin is not None:
        password = getpass("新的管理员密码（至少 10 个字符）：")
        if password != getpass("再次输入密码："):
            parser.error("两次密码输入不一致")
        try:
            username = (reset_admin_password(args.reset_admin_password, password) if resetting
                        else create_admin(args.create_admin, password))
        except RequestError as error:
            parser.error(error.message)
        print(f"管理员 {username} 的密码已重置，旧会话已退出" if resetting else f"已创建管理员 {username}")
        raise SystemExit(0)
    with Server((args.host, args.port), Handler) as server:
        print(f"寻味非遗 · http://{args.host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
