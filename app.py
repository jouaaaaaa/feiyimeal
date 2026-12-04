"""Run Xunwei Feiyi with Python 3.10+ and the standard library."""

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import sqlite3
from threading import BoundedSemaphore
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from rules import EXPLORATION_VERSION, RULESET_VERSION, WORKSHOP_VERSION, score, score_exploration, score_workshop

ROOT = Path(__file__).resolve().parent
WEB = (ROOT / "web").resolve()
DISHES = json.loads((ROOT / "data/dishes.json").read_text(encoding="utf-8"))
RECIPES = json.loads((ROOT / "data/recipes.json").read_text(encoding="utf-8"))
RECIPES.update(json.loads((ROOT / "data/cookbook.json").read_text(encoding="utf-8")))
for recipe_id, lesson in json.loads((ROOT / "data/lessons.json").read_text(encoding="utf-8")).items():
    RECIPES[recipe_id]["lesson"] = lesson
BY_ID = {item["id"]: item for item in DISHES}
workshops = json.loads((ROOT / "data/workshops.json").read_text(encoding="utf-8"))
for recipe_id, recipe in RECIPES.items():
    recipe["workshop"] = workshops[recipe_id]
SCORING = {RULESET_VERSION: score, EXPLORATION_VERSION: score_exploration, WORKSHOP_VERSION: score_workshop}
RECIPE_DISHES = {key: BY_ID[recipe.get("dishId", key)] for key, recipe in RECIPES.items()}
DATA_DIR = Path(os.environ.get("XUNWEI_DATA_DIR", ROOT / "runtime"))
MODEL = os.environ.get("XUNWEI_AI_MODEL", "").strip()
API_KEY = os.environ.get("XUNWEI_AI_KEY", "").strip()
AI_URL = os.environ.get("XUNWEI_AI_ENDPOINT", "https://api.openai.com/v1/chat/completions")
AI_ENABLED = bool(MODEL and API_KEY and urlsplit(AI_URL).scheme == "https" and urlsplit(AI_URL).hostname)
AI_QUOTA = max(0, int(os.environ.get("XUNWEI_AI_DAILY_LIMIT", "80")))
AI_SLOTS = BoundedSemaphore(3)
AMAP_KEY = os.environ.get("XUNWEI_AMAP_KEY", "").strip()
TIANDITU_KEY = os.environ.get("XUNWEI_TIANDITU_KEY", "").strip()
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


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Server(ThreadingHTTPServer):
    # Cap concurrent work, including clients that send a slow request.
    slots = BoundedSemaphore(32)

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
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)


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
        if row is None or row["dish"] not in RECIPE_DISHES:
            raise RequestError(404, "未找到该关卡记录")
        if row["ai_note"]:
            return {"kind": "ai", "text": row["ai_note"]}
        dish, result = RECIPE_DISHES[row["dish"]], json.loads(row["result"])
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


class Handler(BaseHTTPRequestHandler):
    server_version = "Xunwei"

    def log_request(self, code="-", size="-"):
        if str(code).startswith("5"):
            self.log_message("HTTP %s %s", self.command, code)

    def respond(self, status, data, content_type, cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if AMAP_KEY or TIANDITU_KEY:
            hosts = ""
            if AMAP_KEY:
                hosts += " https://*.amap.com https://*.autonavi.com https://*.is.autonavi.com"
            if TIANDITU_KEY:
                hosts += " https://*.tianditu.gov.cn"
            policy = (
                "default-src 'self'; script-src 'self' 'unsafe-eval'" + hosts +
                "; style-src 'self' 'unsafe-inline'" + hosts + "; connect-src 'self'" + hosts +
                "; img-src 'self' data: blob:" + hosts +
                "; font-src 'self' data:" + hosts + "; worker-src 'self' blob:"
            )
        else:
            policy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
        self.send_header("Content-Security-Policy", policy + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                pass

    def json_response(self, value, status=200):
        self.respond(status, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                     "application/json; charset=utf-8")

    def player(self):
        value = self.headers.get("X-Player", "")
        if not match_id(value):
            raise RequestError(400, "浏览器身份格式错误")
        return value

    def body(self):
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            raise RequestError(403, "此接口仅接受同站请求")
        if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
            raise RequestError(415, "仅支持 JSON")
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise RequestError(400, "请求长度无效") from None
        if not 0 < size <= MAX_BODY:
            raise RequestError(413, "请求大小超出限制")
        try:
            body = json.loads(self.rfile.read(size))
        except (ValueError, UnicodeError, RecursionError):
            raise RequestError(400, "无法解析 JSON") from None
        if not isinstance(body, dict):
            raise RequestError(400, "请求体必须为对象")
        return body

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

    def get(self):
        route = urlsplit(self.path).path
        if route == "/api/health":
            with database() as db:
                db.execute("SELECT 1 FROM attempts LIMIT 1").fetchone()
            return self.json_response({"ok": True})
        if route == "/api/catalog":
            return self.json_response({"dishes": DISHES, "recipes": RECIPES,
                                       "version": RULESET_VERSION, "explorationVersion": EXPLORATION_VERSION, "workshopVersion": WORKSHOP_VERSION, "ai": AI_ENABLED and AI_QUOTA > 0,
                                       "amapKey": AMAP_KEY, "tiandituKey": TIANDITU_KEY})
        if route == "/api/history":
            player = self.player()
            with database() as db:
                rows = db.execute(
                    "SELECT dish, scored_at, result, rules_version FROM attempts WHERE player=? ORDER BY scored_at DESC, rowid DESC LIMIT 25",
                    (player,),
                ).fetchall()
            return self.json_response([{"dish": row["dish"], "time": row["scored_at"],
                                        "total": json.loads(row["result"])["total"],
                                        "mode": "exploration" if row["rules_version"] in (EXPLORATION_VERSION, WORKSHOP_VERSION) else "legacy"} for row in rows])
        if route == "/":
            path = WEB / "index.html"
        elif re.fullmatch(r"/(?:assets/)?[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:css|js|webp|png|jpe?g|ico|woff2|json)", route):
            path = WEB / route.lstrip("/")
        else:
            raise RequestError(404, "页面不存在")
        if not path.is_file() or not path.resolve().is_relative_to(WEB):
            raise RequestError(404, "文件不存在")
        content_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        self.respond(200, path.read_bytes(), content_type, "no-cache" if path.suffix in (".html", ".css", ".js")
                     else "public, max-age=3600")

    def do_POST(self):
        self.guarded(self.post)

    def post(self):
        route = urlsplit(self.path).path
        if route not in ("/api/score", "/api/comment"):
            raise RequestError(404, "接口不存在")
        player = self.player()
        body = self.body()
        attempt = body.get("attempt")
        if not match_id(attempt):
            raise RequestError(400, "关卡记录格式错误")
        if route == "/api/comment":
            return self.json_response(commentary(player, attempt))
        dish_id = body.get("dish")
        if not isinstance(dish_id, str) or dish_id not in RECIPES:
            raise RequestError(404, "找不到这个关卡")
        version = body.get("version")
        if type(version) is not int or version not in SCORING:
            raise RequestError(409, "关卡规则已更新，请刷新页面")
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT dish, result, rules_version FROM attempts WHERE player=? AND attempt=?", (player, attempt)).fetchone()
            if row:
                if row["dish"] != dish_id or row["rules_version"] != version:
                    raise RequestError(409, "关卡记录与菜品不一致")
                result = json.loads(row["result"])
            else:
                result = SCORING[version](RECIPES[dish_id], body.get("answers"))
                db.execute(
                    "INSERT INTO attempts (player,attempt,dish,rules_version,scored_at,result) VALUES (?,?,?,?,?,?)",
                    (player, attempt, dish_id, version,
                     datetime.now(timezone.utc).isoformat(timespec="seconds"), json.dumps(result, ensure_ascii=False)),
                )
                db.execute(
                    """DELETE FROM attempts WHERE player=? AND ai_started IS NULL AND rowid IN (
                        SELECT rowid FROM attempts WHERE player=? ORDER BY scored_at DESC, rowid DESC LIMIT -1 OFFSET 100
                    )""", (player, player),
                )
        self.json_response({"result": result, "comment": fallback(RECIPE_DISHES[dish_id], result)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="寻味非遗")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8088, type=int)
    args = parser.parse_args()
    os.umask(0o077)
    initialize()
    with Server((args.host, args.port), Handler) as server:
        print(f"寻味非遗 · http://{args.host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
