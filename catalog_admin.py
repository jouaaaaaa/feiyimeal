"""Persistent catalog edits layered over the bundled dishes and workshops."""

import base64
import binascii
from datetime import datetime, timedelta, timezone
from email.utils import formatdate
import ftplib
from hashlib import sha1, sha256
import hmac
from html import escape
from html.parser import HTMLParser
import io
from ipaddress import ip_address
import json
import os
from pathlib import Path
import random
import re
import shutil
import socket
import ssl
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
from uuid import uuid4
import xml.etree.ElementTree as ET
import zipfile

import community
from community import PAGE_SIZE, RequestError, now_text


SCHEMA = """
CREATE TABLE IF NOT EXISTS catalog_entries (
    kind TEXT NOT NULL CHECK(kind IN ('dish','workshop')), id TEXT NOT NULL,
    data TEXT, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind, id)
);
CREATE TABLE IF NOT EXISTS mascot_assistant_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
    endpoint TEXT NOT NULL, model TEXT NOT NULL, api_key TEXT NOT NULL, daily_limit INTEGER NOT NULL,
    web_enabled INTEGER NOT NULL DEFAULT 0 CHECK(web_enabled IN (0, 1))
);
"""
ENTRY_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
LEVELS = ("国家级", "省级", "市级", "县级", "相关示例")
TOOLS = set("""basket board bowl breadoven breadstamp claypot closedoven copperpot cup griddle grill
    hangoven ironTea jar leaf loaf mill mixbowl mold mortar noodleKnife noodlePress oven plate rack
    rolling saucepot scissors skillet soyPress steamer stockpot strainer tart teaPan tin tray wok""".split())
ACTIONS = set("put cut mix pour simmer boil press bake flip wrap knead dry filter brush roll steam fry grind pound shake pull".split())


def migrate_assistant_settings(db):
    # Called under BEGIN IMMEDIATE. Keep every prior key, model and explicit budget, even the old default of 80.
    if "web_enabled" not in {row[1] for row in db.execute("PRAGMA table_info(mascot_assistant_settings)")}:
        db.execute("ALTER TABLE mascot_assistant_settings ADD COLUMN "
                   "web_enabled INTEGER NOT NULL DEFAULT 0 CHECK(web_enabled IN (0, 1))")


def assistant_settings(db, *, include_key=False):
    """Read the mascot provider only; the separate cooking-score provider is unaffected."""
    row = db.execute("SELECT enabled, endpoint, model, api_key, daily_limit, web_enabled "
                     "FROM mascot_assistant_settings WHERE id=1").fetchone()
    enabled, endpoint, model, key, limit, web = row or (0, "", "", "", 500, 0)
    settings = {"enabled": bool(enabled), "endpoint": endpoint, "model": model,
                "dailyLimit": limit, "webEnabled": bool(web)}
    if include_key:
        settings["apiKey"] = key
    else:
        settings["hasApiKey"] = bool(key)
        settings["dailyUsed"] = community.guide_daily_usage(db)
    return settings


def assistant_endpoint(value):
    """Validate the address without network access. Recheck DNS at connection time."""
    message = "请填写公网 HTTPS Chat Completions 完整地址，不要包含账号、查询参数或片段"
    if (not isinstance(value, str) or not 1 <= len(value) <= 1024 or
            any(not 33 <= ord(c) <= 126 or c in "\\?#" for c in value)):
        raise RequestError(400, message)
    try:
        parts = urlsplit(value)
        host, port = parts.hostname, parts.port
    except ValueError:
        raise RequestError(400, message) from None
    if (parts.scheme != "https" or parts.username is not None or not host or
            port == 0 or parts.netloc.endswith(":") or not parts.path.endswith("/chat/completions")):
        raise RequestError(400, message)
    if (not re.fullmatch(r"(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(?::[0-9]+)?", parts.netloc) or
            "%" in host or host.endswith(".")):
        raise RequestError(400, message)
    try:
        ip = ip_address(host)
    except ValueError:
        labels = host.split(".")
        if (len(labels) < 2 or len(host) > 253 or
                any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels) or
                all(re.fullmatch(r"(?:[0-9]+|0x[0-9a-f]+)", label) for label in labels) or
                host.endswith((".localhost", ".local", ".localdomain", ".internal", ".lan", ".home", ".home.arpa"))):
            raise RequestError(400, message) from None
    else:
        if not ip.is_global or ip.is_multicast or ip.is_reserved or getattr(ip, "ipv4_mapped", None):
            raise RequestError(400, message)
    return value


def save_assistant_settings(db, data):
    old = assistant_settings(db, include_key=True)
    if not data or set(data) - (set(old) | {"clearApiKey"}):
        raise RequestError(400, "设置字段无效")
    enabled = data.get("enabled", old["enabled"])
    limit = data.get("dailyLimit", old["dailyLimit"])
    clear = data.get("clearApiKey", False)
    web = data.get("webEnabled", old["webEnabled"] if enabled else False)
    endpoint = data.get("endpoint", old["endpoint"])
    model = data.get("model", old["model"])
    key = data.get("apiKey", "")
    if not isinstance(enabled, bool) or not isinstance(clear, bool) or not isinstance(web, bool):
        raise RequestError(400, "外部模型、联网搜索和清除密钥选项须为开关值")
    if type(limit) is not int or not 1 <= limit <= 10000:
        raise RequestError(400, "全站每日请求上限须为 1–10000 的整数")
    if endpoint != "":
        endpoint = assistant_endpoint(endpoint)
    if not isinstance(model, str) or len(model) > 200 or (model and not model.isprintable()):
        raise RequestError(400, "请填写服务商提供的模型标识，最多 200 个字符")
    model = model.strip()
    if not isinstance(key, str) or len(key) > 4096 or any(not 33 <= ord(c) <= 126 for c in key):
        raise RequestError(400, "API Key 格式无效，请重新输入")
    if clear and key:
        raise RequestError(400, "请只选择替换或清除密钥其中一种操作")
    if not clear and not key and old["apiKey"] and endpoint != old["endpoint"]:
        raise RequestError(400, "API 地址变更后须重新填写密钥，或明确清除原密钥")
    key = "" if clear else key or old["apiKey"]
    if key and not endpoint:
        raise RequestError(400, "保存密钥时须填写对应的 API 地址")
    if enabled and not (endpoint and model and key):
        raise RequestError(400, "启用外部模型前，请先填写完整地址、模型标识和 API Key")
    if web and not enabled:
        raise RequestError(400, "要使用联网搜索，请先启用外部模型")
    if web and not community._guide_native_web_supported({"endpoint": endpoint, "model": model}):
        raise RequestError(400, "联网搜索须使用 DeepSeek 官方 Chat Completions 地址及 deepseek-flash 模型")
    db.execute("""INSERT INTO mascot_assistant_settings (id,enabled,endpoint,model,api_key,daily_limit,web_enabled)
                  VALUES (1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                  enabled=excluded.enabled, endpoint=excluded.endpoint, model=excluded.model,
                  api_key=excluded.api_key, daily_limit=excluded.daily_limit, web_enabled=excluded.web_enabled""",
               (int(enabled), endpoint, model, key, limit, int(web)))
    return assistant_settings(db)


def snapshot(db, dishes, workshops, public=False):
    items = {"dish": dishes.copy(), "workshop": workshops.copy()}
    hidden = {"dish": set(), "workshop": set()}
    for row in db.execute("SELECT kind, id, data, hidden FROM catalog_entries"):
        entries = items[row["kind"]]
        if row["data"] is not None:
            record = json.loads(row["data"])
            bundled = entries.get(row["id"], {})
            if bundled and record.get("source") == bundled["source"]:
                for key in ("registry", "archive"):
                    if key in bundled:
                        record.setdefault(key, bundled[key])
            entries[row["id"]] = record
        if row["hidden"]:
            hidden[row["kind"]].add(row["id"])
    for item, recipe in items["workshop"].items():
        if recipe.get("dishId", item) in hidden["dish"]:
            hidden["workshop"].add(item)
    if public:
        for kind, ids in hidden.items():
            for item in ids:
                items[kind].pop(item, None)
    return items


def entry_id(value):
    if not isinstance(value, str) or len(value) > 60 or not ENTRY_ID.fullmatch(value) or value == "constructor":
        raise RequestError(400, "条目标识需使用小写英文字母、数字和短横线，最多 60 位")
    return value


def field(data, key, label, maximum, optional=False):
    value = data.get(key, "" if optional else None)
    if not isinstance(value, str) or len(value) > maximum or "\x00" in value or (not optional and not value.strip()):
        raise RequestError(400, f"{label}需填写 1–{maximum} 个字符" if not optional else f"{label}最多 {maximum} 个字符")
    return value.strip()


def url(value):
    parsed = urlsplit(value)
    if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username or parsed.password:
        raise RequestError(400, "来源链接须为有效的 HTTP 或 HTTPS 地址")
    return value


def text_list(value, label, maximum, optional=False):
    if (not isinstance(value, list) or len(value) > maximum or (not optional and not value) or
            any(not isinstance(item, str) or not item.strip() or len(item) > 200 or "\x00" in item for item in value)):
        raise RequestError(400, f"{label}需为有效的文字列表，最多 {maximum} 项")
    return [item.strip() for item in value]


def point(value, ranges, label):
    if (not isinstance(value, list) or len(value) != 2 or any(
            type(part) not in (int, float) or not low <= part <= high
            for part, (low, high) in zip(value, ranges))):
        raise RequestError(400, f"{label}超出有效范围")
    return value


def archive_details(data):
    if not isinstance(data, dict):
        raise RequestError(400, "扩展档案格式无效")
    record = {}
    for key, label, maximum in (
        ("category", "名录类别", 60), ("distribution", "分布区域", 500),
        ("overview", "项目概况", 1500), ("craft", "传承基本内容", 2000), ("culture", "文化与风俗", 2000),
        ("videoTitle", "视频标题", 160),
    ):
        value = field(data, key, label, maximum, optional=True)
        if value:
            record[key] = value
    video_url = safe_media_url(data.get("videoUrl", ""), allow_empty=True, label="视频播放地址")
    if video_url:
        record["videoUrl"] = video_url
    cover_url = safe_media_url(data.get("coverUrl", ""), allow_empty=True, label="自定义封面地址")
    if cover_url:
        record["coverUrl"] = cover_url
    rich_html = sanitize_rich_html(data.get("richContent", ""))
    if rich_html:
        record["richContent"] = rich_html
        if data.get("richToc") is True:
            record["richToc"] = True
    for key, label, maximum in (
        ("ethnicGroups", "涉及民族或社群", 20), ("modes", "传承类型", 12), ("steps", "制作工序", 24),
    ):
        values = text_list(data.get(key, []), label, maximum, optional=True)
        if values:
            record[key] = values
    for key, label, name_key, maximum in (("people", "代表性传承人", "name", 40),
                                          ("references", "补充资料", "title", 12)):
        rows = data.get(key, [])
        if not isinstance(rows, list) or len(rows) > maximum or any(not isinstance(row, dict) for row in rows):
            raise RequestError(400, f"{label}最多填写 {maximum} 项")
        if rows:
            record[key] = []
        for row in rows:
            entry = {name_key: field(row, name_key, label, 240)}
            address = field(row, "url", "资料链接", 500, optional=key == "people")
            if address:
                entry["url"] = url(address)
            if key == "people":
                for name, title, size in (("ethnicity", "民族", 60), ("detail", "传承人介绍", 400)):
                    value = field(row, name, title, size, optional=True)
                    if value:
                        entry[name] = value
            record[key].append(entry)
    return record


def dish_details(item, data, original):
    record = dict(original or {}, id=item)
    for key, label, maximum in (
        ("name", "档案名称", 120), ("province", "省级地区", 60), ("city", "地点", 60),
        ("region", "地域", 60), ("category", "分类", 60), ("level", "非遗级别", 20),
        ("title", "来源标题", 240), ("summary", "简介", 1500), ("note", "技艺说明", 2000),
    ):
        record[key] = field(data, key, label, maximum, optional=key == "note")
    record["introduction"] = field(data, "introduction", "详情介绍", 3000, optional=True)
    if "archive" in data:
        record["archive"] = archive_details(data["archive"])
    if record["level"] not in LEVELS:
        raise RequestError(400, "请选择有效的非遗级别")
    if record["level"] != (original or {}).get("level"):
        record.pop("related", None)
        if record.get("registry", {}).get("originalLevel"):
            record["registry"] = {k: v for k, v in record["registry"].items() if k != "originalLevel"}
    record["source"] = url(field(data, "source", "来源链接", 500))
    record["position"] = point(data.get("position"), ((-180, 180), (-90, 90)), "经纬度")
    record["ingredients"] = text_list(data.get("ingredients"), "档案用料", 30, optional=True)
    record["techniques"] = text_list(data.get("techniques"), "相关工序", 30, optional=True)
    place = (original or {}).get("place", {})
    if original and (record["province"], record["city"], record["position"]) != (
        original["province"], original["city"], original["position"]
    ):
        place = {}
    record["place"] = {**place, "name": place.get("name", record["city"])}
    record["place"].pop("onMap", None)
    return record


def exercise_rows(value, validator, label, maximum):
    if not isinstance(value, list) or not 1 <= len(value) <= maximum or any(not isinstance(row, dict) for row in value):
        raise RequestError(400, f"{label}需填写 1–{maximum} 项")
    rows = [validator(row) for row in value]
    if len({row["id"] for row in rows}) != len(rows):
        raise RequestError(400, f"{label}的标识不能重复")
    return rows


def amount(row):
    result = {"id": entry_id(row.get("id")), "name": field(row, "name", "材料名称", 120)}
    for key in ("target", "max", "tolerance"):
        value = row.get(key)
        if type(value) is not int or not 0 <= value <= 1_000_000:
            raise RequestError(400, "称量目标、上限和容差需为 0–1000000 的整数")
        result[key] = value
    if not 0 < result["target"] <= result["max"]:
        raise RequestError(400, "称量目标需大于零且不超过上限")
    if "unit" in row:
        result["unit"] = field(row, "unit", "称量单位", 30)
    return result


def workshop_step(row):
    tool, action = row.get("tool"), row.get("action")
    if not isinstance(tool, str) or tool not in TOOLS or not isinstance(action, str) or action not in ACTIONS:
        raise RequestError(400, "请选择现有的工坊用具和手法")
    return {
        "id": entry_id(row.get("id")), "name": field(row, "name", "工序名称", 120),
        "tool": tool, "action": action, "ingredients": text_list(row.get("ingredients"), "工序原料", 20),
    }


def lesson_details(lesson):
    if not isinstance(lesson, dict) or lesson.get("kind") not in ("recipe", "craft", "outline"):
        raise RequestError(400, "菜谱类型须为 recipe、outline 或 craft")
    if lesson["kind"] == "craft":
        return {"kind": "craft"}
    ingredients = text_list(lesson.get("ingredients"), "菜谱食材", 40)
    if lesson["kind"] == "outline":
        return {"kind": "outline", "ingredients": ingredients}
    steps = lesson.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 40 or any(not isinstance(step, dict) for step in steps):
        raise RequestError(400, "菜谱需包含 1–40 个步骤")
    return {"kind": "recipe", "ingredients": ingredients, "steps": [
        {"action": field(step, "action", "菜谱步骤", 500), "time": field(step, "time", "参考时长", 100, optional=True)}
        for step in steps
    ]}


def workshop_details(item, data, items, original):
    dish_id = entry_id(data.get("dishId"))
    if dish_id not in items["dish"]:
        raise RequestError(404, "未找到关联档案")
    if original and dish_id != original.get("dishId", item):
        raise RequestError(400, "现有关卡已关联档案。请为其他档案新增关卡")
    template = original
    if template is None:
        template = items["workshop"].get(entry_id(data.get("template")))
        if template is None:
            raise RequestError(404, "未找到关卡模板")
    record = {**template, "dishId": dish_id, "label": field(data, "label", "关卡名称", 120),
              "difficulty": field(data, "difficulty", "关卡标签", 60),
              "summary": field(data, "summary", "关卡简介", 2500, optional=True)}
    title = field(data, "referenceTitle", "来源名称", 240, optional=True)
    reference_url = field(data, "referenceUrl", "来源链接", 500, optional=True)
    record["reference"] = {**template.get("reference", {}), "title": title or "关卡原有工序资料"}
    record["reference"].pop("url", None)
    if reference_url:
        record["reference"]["url"] = url(reference_url)
    record["amounts"] = exercise_rows(data.get("amounts"), amount, "称量材料", 24)
    record["workshop"] = exercise_rows(data.get("workshop"), workshop_step, "3D 工序", 40)
    if not any(step["action"] != "put" for step in record["workshop"]):
        raise RequestError(400, "3D 工序需至少包含一种动手操作")
    if data.get("lesson") is None:
        record.pop("lesson", None)
    else:
        record["lesson"] = lesson_details(data["lesson"])
    return record


def save_entry(db, kind, item, record):
    db.execute(
        """INSERT INTO catalog_entries(kind, id, data) VALUES (?, ?, ?)
           ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data""",
        (kind, item, json.dumps(record, ensure_ascii=False)),
    )


def set_hidden(db, kind, item, hidden):
    db.execute(
        """INSERT INTO catalog_entries(kind, id, hidden) VALUES (?, ?, ?)
           ON CONFLICT(kind,id) DO UPDATE SET hidden=excluded.hidden""",
        (kind, item, hidden),
    )


def revision(recipe):
    data = json.dumps([recipe["amounts"], recipe["workshop"]], sort_keys=True)
    return sha256(data.encode()).hexdigest()[:24]


# Community archive submissions and moderation.

CONTRIBUTION_SCHEMA = """
CREATE TABLE IF NOT EXISTS archive_submissions (
    id TEXT PRIMARY KEY,
    author INTEGER NOT NULL REFERENCES users(id),
    target TEXT,
    base_revision TEXT NOT NULL,
    base_data TEXT NOT NULL,
    data TEXT NOT NULL,
    change_note TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft','pending','returned','approved')),
    version INTEGER NOT NULL DEFAULT 1,
    photo BLOB,
    photo_credit TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewer INTEGER REFERENCES users(id),
    review_note TEXT NOT NULL DEFAULT '',
    published_id TEXT
);
CREATE INDEX IF NOT EXISTS archive_submissions_author ON archive_submissions(author, updated_at DESC);
CREATE INDEX IF NOT EXISTS archive_submissions_status ON archive_submissions(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS archive_submissions_history ON archive_submissions(published_id, reviewed_at DESC);
"""

CONTRIBUTION_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
TARGET_ID = re.compile(r"[A-Za-z0-9-]{1,60}")
CONTRIBUTION_LEVELS = LEVELS[:-1]
PHOTO_LIMIT = 420_000
CONTRIBUTION_BODY_LIMIT = PHOTO_LIMIT * 4 // 3 + 262_144
ACTIVE_LIMIT = 25

REGIONS = {
    "11": "华北", "12": "华北", "13": "华北", "14": "华北", "15": "华北",
    "21": "东北", "22": "东北", "23": "东北",
    "31": "华东", "32": "华东", "33": "华东", "34": "华东", "35": "华东", "36": "华东", "37": "华东",
    "41": "华中", "42": "华中", "43": "华中",
    "44": "华南", "45": "华南", "46": "华南", "81": "华南", "82": "华南", "71": "华东",
    "50": "西南", "51": "西南", "52": "西南", "53": "西南", "54": "西南",
    "61": "西北", "62": "西北", "63": "西北", "64": "西北", "65": "西北",
}
PROVINCE_NAMES = {"15": "内蒙古", "45": "广西", "54": "西藏", "64": "宁夏", "65": "新疆", "81": "香港", "82": "澳门"}


def province_locations(boundaries):
    features = json.loads(Path(boundaries).read_text(encoding="utf-8"))["features"]
    locations = {}
    for feature in features:
        data = feature["properties"]
        prefix = str(data["adcode"])[:2]
        if prefix in REGIONS and data.get("center"):
            name = PROVINCE_NAMES.get(prefix, data["name"].rstrip("省市"))
            locations[name] = (REGIONS[prefix], data["center"])
    return locations


CONTRIBUTION_FIELDS = (
    ("name", "档案名称", 120), ("projectTitle", "名录项目名称", 240),
    ("province", "省级地区", 60), ("city", "市、县或区", 60),
    ("category", "饮食分类", 60), ("level", "非遗级别", 20),
    ("summary", "项目简介", 1500),
    ("sourceTitle", "认定出处名称", 240), ("source", "认定出处链接", 500),
)
CONTRIBUTION_REGISTRY_FIELDS = (
    ("code", "项目编号", 80), ("batch", "公布批次", 120),
    ("applicant", "申报地区或单位", 160), ("protectionUnit", "保护单位", 160),
)


def _archive_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _editable_archive(record):
    if not record:
        return {}
    info = record.get("archive", {})
    registry = record.get("registry", {})
    values = {key: record.get(key, "") for key, _, _ in CONTRIBUTION_FIELDS}
    values.update(
        projectTitle=registry.get("title") or record.get("title", ""),
        sourceTitle=record.get("sourceTitle") or record.get("title", ""),
        summary=info.get("overview") or record.get("introduction") or record.get("summary", ""),
        archive={key: value for key, value in info.items() if key != "overview"},
        registry={key: str(registry[key]) for key, _, _ in CONTRIBUTION_REGISTRY_FIELDS if registry.get(key)},
        ingredients=record.get("ingredients", []),
        techniques=record.get("techniques", []),
    )
    return values


def archive_edit_base(record):
    return {
        "data": _editable_archive(record),
        "revision": sha256(_archive_json(record).encode()).hexdigest() if record else "",
        "photo": record.get("contributorPhoto") if record else None,
    }


def _validate_contribution(values, provinces, strict=False):
    if not isinstance(values, dict):
        raise RequestError(400, "请填写档案资料")
    cleaned = {key: field(values, key, label, limit, optional=not strict)
               for key, label, limit in CONTRIBUTION_FIELDS}
    if cleaned["province"] and cleaned["province"] not in provinces:
        raise RequestError(400, "请选择有效的省级地区")
    if cleaned["level"] and cleaned["level"] not in (CONTRIBUTION_LEVELS if strict else LEVELS):
        raise RequestError(400, "请选择国家级、省级、市级或县级非遗")
    if cleaned["source"]:
        try:
            url(cleaned["source"])
        except ValueError:
            raise RequestError(400, "认定出处须为有效的 HTTP 或 HTTPS 链接") from None
    cleaned["ingredients"] = text_list(values.get("ingredients", []), "档案用料", 30, optional=True)
    cleaned["techniques"] = text_list(values.get("techniques", []), "相关工序", 30, optional=True)
    registry = values.get("registry", {})
    if not isinstance(registry, dict):
        raise RequestError(400, "名录信息格式无效")
    cleaned["registry"] = {key: value for key, label, limit in CONTRIBUTION_REGISTRY_FIELDS
                           if (value := field(registry, key, label, limit, optional=True))}
    info = archive_details(values.get("archive", {}))
    info.pop("overview", None)
    if strict and not info.get("category"):
        raise RequestError(400, "请填写官方名录类别")
    cleaned["archive"] = info
    return cleaned


def jpeg_photo(value):
    if not isinstance(value, str) or len(value) > PHOTO_LIMIT * 4 // 3:
        raise RequestError(400, "配图大小超出限制")
    try:
        image = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise RequestError(400, "配图格式无效") from None
    if not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
        raise RequestError(400, "配图须为有效的 JPEG")
    offset = 2
    dimensions = None
    # Validate the dimensions and segments before the compressed image data.
    while offset + 4 <= len(image) and image[offset] == 255:
        marker = image[offset + 1]
        size = int.from_bytes(image[offset + 2:offset + 4], "big")
        if size < 2 or offset + 2 + size >= len(image):
            break
        if marker in (0xC0, 0xC2) and size >= 8:
            dimensions = [int.from_bytes(image[offset + pos:offset + pos + 2], "big") for pos in (5, 7)]
        if marker == 0xDA and dimensions and all(1 <= part <= 1600 for part in dimensions):
            return image
        offset += 2 + size
    raise RequestError(400, "配图无法读取，或宽高超过 1600 像素")


def get_contribution(db, key, author=None):
    row = db.execute(
        """SELECT s.*, u.nickname, u.username FROM archive_submissions s
           JOIN users u ON s.author=u.id WHERE s.id=?""", (key,),
    ).fetchone()
    if row is None or (author is not None and row["author"] != author):
        raise RequestError(404, "找不到这份投稿")
    return row


def contribution_payload(row, *, detail=False, current=None, admin=False):
    values = json.loads(row["data"])
    result = {
        "id": row["id"], "target": row["target"], "name": values.get("name", ""),
        "status": row["status"], "version": row["version"], "changeNote": row["change_note"],
        "reviewNote": row["review_note"], "publishedId": row["published_id"],
        "updatedAt": row["updated_at"], "reviewedAt": row["reviewed_at"],
    }
    if admin:
        result["author"] = row["nickname"] or row["username"]
    if detail:
        result.update(data=values, baseData=json.loads(row["base_data"]), baseRevision=row["base_revision"],
                      current=archive_edit_base(current), photoCredit=row["photo_credit"], hasPhoto=row["photo"] is not None)
        result["stale"] = bool(row["target"] and result["current"]["revision"] != row["base_revision"])
    return result


def list_contributions(db, page, author=None, status=""):
    constraints, parameters = [], []
    if author is not None:
        constraints.append("s.author=?")
        parameters.append(author)
    if status:
        if status not in ("pending", "returned", "approved"):
            raise RequestError(400, "审核状态无效")
        constraints.append("s.status=?")
        parameters.append(status)
    if author is None and not status:
        constraints.append("s.status!='draft'")
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT s.id, s.target, s.data, s.status, s.version, s.change_note, s.review_note,
                   s.published_id, s.updated_at, s.reviewed_at, u.nickname, u.username FROM archive_submissions s
            JOIN users u ON s.author=u.id WHERE {where}
            ORDER BY s.updated_at DESC, s.id DESC LIMIT ? OFFSET ?""",
        (*parameters, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    items = [contribution_payload(row, admin=author is None) for row in rows[:PAGE_SIZE]]
    if author is None and items:
        mod_map = moderation_map_for_targets(db, "submission", [it["id"] for it in items])
        for it in items:
            if it["id"] in mod_map:
                it["moderation"] = mod_map[it["id"]]
    return {"rows": items, "page": page, "more": len(rows) > PAGE_SIZE}


def _duplicate_archive(values, dishes):
    title = values["projectTitle"]
    return next((item for item in dishes.values() if
                 (item["province"], item["city"]) == (values["province"], values["city"]) and
                 ((item.get("registry", {}).get("title") or item.get("title")) == title or
                  item["name"] == values["name"])), None)


def save_contribution(db, key, author, body, public, all_dishes, provinces):
    action = body.get("action")
    if action not in ("save", "submit", "withdraw", "discard"):
        raise RequestError(400, "投稿操作无效")
    version = body.get("version")
    if type(version) is not int or version < 0:
        raise RequestError(400, "稿件版本无效")
    key_in_use = db.execute("SELECT 1 FROM archive_submissions WHERE id=?", (key,)).fetchone()
    row = get_contribution(db, key, author) if key_in_use else None
    if (row and row["version"] != version) or (not row and version != 0):
        raise RequestError(409, "稿件已更新，请重新打开后继续")
    if action == "withdraw":
        if not row or row["status"] != "pending":
            raise RequestError(409, "只有待审核的稿件可撤回")
        db.execute("UPDATE archive_submissions SET status='draft', version=version+1, updated_at=? WHERE id=?",
                   (now_text(), key))
        db.execute("DELETE FROM ai_moderation_items WHERE target_type='submission' AND target_id=?", (key,))
        return contribution_payload(get_contribution(db, key, author))
    if action == "discard":
        if not row or row["status"] not in ("draft", "returned"):
            raise RequestError(409, "只有草稿或退回稿件可删除")
        db.execute("DELETE FROM archive_submissions WHERE id=?", (key,))
        db.execute("DELETE FROM ai_moderation_items WHERE target_type='submission' AND target_id=?", (key,))
        return {"ok": True}
    if row and row["status"] not in ("draft", "returned"):
        raise RequestError(409, "当前稿件不可编辑")
    if not row and db.execute(
        "SELECT COUNT(*) FROM archive_submissions WHERE author=? AND status!='approved'", (author,),
    ).fetchone()[0] >= ACTIVE_LIMIT:
        raise RequestError(409, "未完成的投稿已达 25 份，请先处理已有稿件")

    target = body.get("target")
    if target is not None and (not isinstance(target, str) or not TARGET_ID.fullmatch(target)):
        raise RequestError(400, "档案编号无效")
    if row and target != row["target"]:
        raise RequestError(400, "稿件关联的档案不可更换")
    if target and target not in public:
        raise RequestError(404, "原档案已不可查看")
    current = archive_edit_base(public.get(target))
    base_revision = body.get("baseRevision")
    if base_revision == current["revision"]:
        base_data = current["data"]
    elif row and action == "save" and base_revision == row["base_revision"]:
        base_data = json.loads(row["base_data"])
    else:
        raise RequestError(409, "公开档案已更新，请同步最新版本并检查改动")

    strict = action == "submit"
    values = _validate_contribution(body.get("data"), provinces, strict)
    note = field(body, "changeNote", "投稿说明", 400, optional=not strict)
    photo = row["photo"] if row else None
    if "photo" in body:
        photo = None if body["photo"] is None else jpeg_photo(body["photo"])
    credit = field(body, "photoCredit", "配图署名与出处", 200, optional=not (photo and strict))
    if strict and not target and _duplicate_archive(values, all_dishes):
        raise RequestError(409, "已有同一地区的同名档案，请从原档案提议修改")
    if strict and target and not photo and values == base_data:
        raise RequestError(400, "请至少修改一项档案内容")

    status = "pending" if strict else "draft"
    stamp = now_text()
    fields = (base_revision, _archive_json(base_data), _archive_json(values), note, status, photo, credit if photo else "", stamp)
    if row:
        db.execute(
            """UPDATE archive_submissions SET base_revision=?, base_data=?, data=?, change_note=?, status=?,
               photo=?, photo_credit=?, updated_at=?, version=version+1 WHERE id=?""", (*fields, key),
        )
    else:
        db.execute(
            """INSERT INTO archive_submissions(id, author, target, base_revision, base_data, data, change_note,
               status, photo, photo_credit, updated_at, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (key, author, target, *fields, stamp),
        )
    return contribution_payload(get_contribution(db, key, author), detail=True, current=public.get(target))


def _published_archive(key, row, values, original, places, provinces):
    record = dict(original or {})
    prior = _editable_archive(original)
    for field in ("name", "province", "city", "category", "level", "ingredients", "techniques",
                  "source", "sourceTitle"):
        if values[field] != prior.get(field):
            record[field] = values[field]
    if values["summary"] != prior.get("summary"):
        record["summary"] = values["summary"]
    info = {**values["archive"]}
    if values["summary"] != prior.get("summary"):
        info["overview"] = values["summary"]
    elif (original or {}).get("archive", {}).get("overview"):
        info["overview"] = original["archive"]["overview"]
    record["archive"] = info
    registry = {**record.get("registry", {})}
    identity_changed = any(values[key] != prior.get(key) for key in ("projectTitle", "level", "province", "city"))
    if identity_changed:
        for key_to_clear in ("id", "number", "originalLevel"):
            registry.pop(key_to_clear, None)
        record.pop("related", None)
    if identity_changed or values["registry"] != prior.get("registry") or values["source"] != prior.get("source"):
        record["verified"] = "投稿"
    for field, _, _ in CONTRIBUTION_REGISTRY_FIELDS:
        registry.pop(field, None)
    registry.update(values["registry"], title=values["projectTitle"])
    record.update(id=key, title=values["projectTitle"], sourceTitle=values["sourceTitle"], registry=registry)
    location = (values["province"], values["city"])
    if location != (prior.get("province"), prior.get("city")):
        region, center = provinces[values["province"]]
        place = places.get(location)
        record.update(region=region, city=location[1], position=place["position"] if place else center,
                      place=place["place"] if place else {"name": location[1]})
    if row["photo"] is not None:
        record["contributorPhoto"] = {"id": row["id"], "credit": row["photo_credit"]}
    return record


def review_contribution(db, key, reviewer, body, public, all_dishes, provinces):
    row = get_contribution(db, key)
    if row["status"] != "pending" or type(body.get("version")) is not int or body["version"] != row["version"]:
        raise RequestError(409, "该稿件已更新，请重新查看")
    action = body.get("action")
    if action not in ("approve", "return"):
        raise RequestError(400, "审核操作无效")
    note = field(body, "note", "退回原因" if action == "return" else "审核意见", 500,
                         optional=action == "approve")
    published = None
    if action == "approve":
        original = public.get(row["target"])
        if row["target"] and (not original or archive_edit_base(original)["revision"] != row["base_revision"]):
            raise RequestError(409, "公开版本已变化，请退回投稿人同步后重新提交")
        values = _validate_contribution(json.loads(row["data"]), provinces, strict=True)
        published = row["target"] or f"archive-{row['id']}"
        if not row["target"] and (published in all_dishes or _duplicate_archive(values, all_dishes)):
            raise RequestError(409, "该档案已存在，请退回并注明应补充的原档案")
        places = {(item["province"], item["city"]): item for item in public.values()}
        record = _published_archive(published, row, values, original, places, provinces)
        save_entry(db, "dish", published, record)
    stamp = now_text()
    db.execute(
        """UPDATE archive_submissions SET status=?, reviewer=?, review_note=?, reviewed_at=?,
           updated_at=?, published_id=?, version=version+1 WHERE id=?""",
        ("approved" if published else "returned", reviewer, note, stamp, stamp, published, key),
    )
    db.execute(
        """UPDATE ai_moderation_items SET review_status=?, reviewed_by=?, reviewed_at=?, updated_at=?
           WHERE target_type='submission' AND target_id=? AND review_status='pending'""",
        ("approved" if published else "removed", str(reviewer), stamp, stamp, key),
    )
    return contribution_payload(get_contribution(db, key), admin=True)


def archive_history(db, item, page):
    rows = db.execute(
        """SELECT reviewed_at AS publishedAt, change_note AS changeNote, target IS NULL AS created
           FROM archive_submissions WHERE published_id=? AND status='approved'
           ORDER BY reviewed_at DESC, id DESC LIMIT ? OFFSET ?""",
        (item, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    return {"rows": [dict(row) for row in rows[:PAGE_SIZE]], "page": page, "more": len(rows) > PAGE_SIZE}


# File uploads, DOCX import, rich HTML sanitization, and AlphaYplayer-compatible danmaku backend.

MEDIA_DANMAKU_SCHEMA = """
CREATE TABLE IF NOT EXISTS uploaded_files (
    id TEXT PRIMARY KEY,
    uploader INTEGER NOT NULL REFERENCES users(id),
    filename TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('image','video','audio','document')),
    mime TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    storage_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    storage_mode TEXT NOT NULL DEFAULT 'local',
    remote_url TEXT NOT NULL DEFAULT '',
    storage_dir TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uploaded_files_created ON uploaded_files(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS uploaded_files_uploader ON uploaded_files(uploader, created_at DESC);
CREATE INDEX IF NOT EXISTS uploaded_files_category ON uploaded_files(category, created_at DESC);

CREATE TABLE IF NOT EXISTS upload_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS danmaku_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS danmaku_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pool_id TEXT NOT NULL,
    videotime REAL NOT NULL DEFAULT 0,
    type TEXT NOT NULL CHECK(type IN ('right','top','bottom')) DEFAULT 'right',
    color TEXT NOT NULL DEFAULT '#ffffff',
    size TEXT NOT NULL DEFAULT '22px',
    text TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    author TEXT NOT NULL DEFAULT '游客',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS danmaku_items_pool ON danmaku_items(pool_id, videotime ASC, id ASC);
CREATE INDEX IF NOT EXISTS danmaku_items_created ON danmaku_items(created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS danmaku_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    danmaku_id INTEGER NOT NULL REFERENCES danmaku_items(id) ON DELETE CASCADE,
    pool_id TEXT NOT NULL,
    text TEXT NOT NULL,
    reason TEXT NOT NULL,
    reporter_ip TEXT NOT NULL DEFAULT '',
    reporter_user INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS danmaku_reports_created ON danmaku_reports(created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS danmaku_reports_unique ON danmaku_reports(danmaku_id, reporter_ip);

CREATE TABLE IF NOT EXISTS danmaku_rate_limits (
    ip TEXT PRIMARY KEY,
    last_sent REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_moderation_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_moderation_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL CHECK(target_type IN ('review', 'danmaku', 'submission')),
    target_id TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    risk_level TEXT NOT NULL CHECK(risk_level IN ('safe', 'suspect', 'high')) DEFAULT 'safe',
    categories TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL DEFAULT '',
    highlights TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL CHECK(source IN ('ai', 'rules', 'hybrid')) DEFAULT 'rules',
    model TEXT NOT NULL DEFAULT '',
    review_status TEXT NOT NULL CHECK(review_status IN ('pending', 'approved', 'removed')) DEFAULT 'pending',
    reviewed_by TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(target_type, target_id)
);
CREATE INDEX IF NOT EXISTS ai_mod_pending ON ai_moderation_items(review_status, risk_level, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai_mod_type ON ai_moderation_items(target_type, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_chat_sessions (
    id TEXT PRIMARY KEY,
    owner_key TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    user_label TEXT NOT NULL DEFAULT '游客',
    title TEXT NOT NULL,
    turn_count INTEGER NOT NULL DEFAULT 0,
    message_count INTEGER NOT NULL DEFAULT 0,
    last_mode TEXT NOT NULL DEFAULT '',
    last_model TEXT NOT NULL DEFAULT '',
    last_preview TEXT NOT NULL DEFAULT '',
    user_deleted INTEGER NOT NULL DEFAULT 0 CHECK(user_deleted IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_chat_sessions_owner ON ai_chat_sessions(owner_key, user_deleted, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai_chat_sessions_updated ON ai_chat_sessions(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ai_chat_sessions_user ON ai_chat_sessions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES ai_chat_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    web_status TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_chat_messages_session ON ai_chat_messages(session_id, id ASC);
"""

UPLOAD_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
POOL_ID = re.compile(r"[A-Za-z0-9_-]{1,80}")
HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
RGB_COLOR = re.compile(r"^rgb\(\s*(?:[0-9]{1,3})\s*,\s*(?:[0-9]{1,3})\s*,\s*(?:[0-9]{1,3})\s*\)$")
ALLOWED_SIZES = frozenset({"16px", "18px", "22px", "25px", "28px", "34px", "small", "normal", "large", "xlarge"})
ALLOWED_TYPES = frozenset({"right", "top", "bottom"})
REPORT_REASONS = frozenset({
    "违法违禁", "色情低俗", "恶意刷屏", "赌博诈骗", "人身攻击", "侵犯隐私", "垃圾广告", "剧透", "引战",
})

# Extension -> (category, mime, max_bytes)
UPLOAD_MAX_VIDEO_MB = max(10, min(500, int(os.environ.get("XUNWEI_UPLOAD_MAX_MB", "100"))))
ALLOWED_UPLOADS = {
    "jpg": ("image", "image/jpeg", 12 * 1024 * 1024),
    "jpeg": ("image", "image/jpeg", 12 * 1024 * 1024),
    "png": ("image", "image/png", 12 * 1024 * 1024),
    "webp": ("image", "image/webp", 12 * 1024 * 1024),
    "gif": ("image", "image/gif", 12 * 1024 * 1024),
    "mp4": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "m4v": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "mov": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "webm": ("video", "video/webm", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "ogv": ("video", "video/ogg", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "flv": ("video", "video/x-flv", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "m3u8": ("video", "application/vnd.apple.mpegurl", 4 * 1024 * 1024),
    "mp3": ("audio", "audio/mpeg", 30 * 1024 * 1024),
    "wav": ("audio", "audio/wav", 30 * 1024 * 1024),
    "m4a": ("audio", "audio/mp4", 30 * 1024 * 1024),
    "ogg": ("audio", "audio/ogg", 30 * 1024 * 1024),
    "pdf": ("document", "application/pdf", 20 * 1024 * 1024),
    "doc": ("document", "application/msword", 20 * 1024 * 1024),
    "docx": ("document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 20 * 1024 * 1024),
    "xls": ("document", "application/vnd.ms-excel", 20 * 1024 * 1024),
    "xlsx": ("document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 20 * 1024 * 1024),
    "ppt": ("document", "application/vnd.ms-powerpoint", 20 * 1024 * 1024),
    "pptx": ("document", "application/vnd.openxmlformats-officedocument.presentationml.presentation", 20 * 1024 * 1024),
    "txt": ("document", "text/plain; charset=utf-8", 5 * 1024 * 1024),
    "md": ("document", "text/markdown; charset=utf-8", 5 * 1024 * 1024),
    "csv": ("document", "text/csv; charset=utf-8", 10 * 1024 * 1024),
    "zip": ("document", "application/zip", 20 * 1024 * 1024),
}
MAX_UPLOAD_REQUEST_BYTES = UPLOAD_MAX_VIDEO_MB * 1024 * 1024 + 256 * 1024

UPLOAD_MODES = frozenset({"local", "cos", "oss", "qiniu", "ftp"})
UPLOAD_TYPE_LIMITS = {
    "all": frozenset({"image", "video", "audio", "document"}),
    "image": frozenset({"image"}),
    "media": frozenset({"image", "video", "audio"}),
    "document": frozenset({"document"}),
    "image_doc": frozenset({"image", "document"}),
}
QINIU_UPLOAD_HOSTS = frozenset({
    "https://up.qiniup.com",
    "https://up-cn-east-2.qiniup.com",
    "https://up-z1.qiniup.com",
    "https://up-z2.qiniup.com",
    "https://up-na0.qiniup.com",
    "https://up-as0.qiniup.com",
})

DEFAULT_UPLOAD_SETTINGS = {
    "mode": "local",
    "typeLimit": "all",
    "publicBaseUrl": "",
    "localDir": "",
    "maxImageMb": 12,
    "maxMediaMb": UPLOAD_MAX_VIDEO_MB,
    "maxOtherMb": 20,
    "cos": {
        "accessKey": "",
        "secretKey": "",
        "region": "",
        "bucket": "",
        "domain": "",
        "folder": "",
    },
    "oss": {
        "endpoint": "",
        "accessKeyId": "",
        "accessKeySecret": "",
        "bucket": "",
        "domain": "",
        "folder": "",
    },
    "qiniu": {
        "domain": "",
        "accessKey": "",
        "secretKey": "",
        "bucket": "",
        "uploadHost": "https://up.qiniup.com",
    },
    "ftp": {
        "host": "",
        "port": 21,
        "username": "",
        "password": "",
        "rootDir": "",
        "passive": True,
        "useTls": False,
        "appendRootDir": False,
    },
}

DEFAULT_DANMAKU_SETTINGS = {
    "danmuon": True,
    "requireLogin": False,
    "color": "#00a1d6",
    "logo": "/assets/logo.svg",
    "waittime": 3,
    "sendtime": 3,
    "dmrule": "",
    "pbgjz": "草,操,妈,逼,滚,网址,网站,支付宝,微信,wx,qq,QQ,广告",
    "ads": {
        "state": False,
        "type": "pic",
        "picTime": 3,
        "picImg": "",
        "picLink": "",
        "vodUrl": "",
        "vodLink": "",
        "pauseState": False,
        "pausePic": "",
        "pauseLink": "",
    },
}


# ---------------------------------------------------------------------------
# URL & Rich HTML Sanitization
# ---------------------------------------------------------------------------

def safe_media_url(value, *, allow_hash=False, allow_empty=True, label="链接"):
    if value is None or value == "":
        if allow_empty:
            return ""
        raise RequestError(400, f"请填写有效的{label}")
    if not isinstance(value, str) or len(value) > 1000 or "\x00" in value:
        raise RequestError(400, f"{label}格式无效")
    cleaned = value.strip()
    if not cleaned:
        if allow_empty:
            return ""
        raise RequestError(400, f"请填写有效的{label}")
    if allow_hash and cleaned.startswith("#"):
        if re.fullmatch(r"#[A-Za-z0-9_.:-]{1,120}", cleaned):
            return cleaned
        raise RequestError(400, f"{label}锚点无效")
    if cleaned.startswith(("/api/uploads/", "/api/archive-photos/", "/assets/")):
        if ".." in cleaned or "\\" in cleaned or any(ord(c) < 33 for c in cleaned):
            raise RequestError(400, f"{label}路径无效")
        return cleaned
    parsed = urlsplit(cleaned)
    if parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password:
        return cleaned
    raise RequestError(400, f"{label}须为有效的 HTTP/HTTPS 地址或本站上传文件地址")


ALLOWED_TAGS = frozenset({
    "p", "br", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "del",
    "code", "pre", "blockquote", "ul", "ol", "li", "hr",
    "a", "figure", "img", "figcaption", "video", "source",
    "table", "thead", "tbody", "tr", "th", "td",
    "div", "span", "sup", "sub", "section", "nav",
})
VOID_TAGS = frozenset({"br", "hr", "img", "source"})
DROP_CONTENT_TAGS = frozenset({"script", "style", "iframe", "object", "embed", "svg", "template", "noscript"})
ALLOWED_CLASS = re.compile(r"^re-[a-z0-9-]+$")
ALLOWED_ID = re.compile(r"^re-[a-z0-9_-]{1,80}$")
ALLOWED_ATTRS = {
    "*": frozenset({"class", "id", "title"}),
    "a": frozenset({
        "href", "target", "rel", "download",
        "data-card-url", "data-card-title", "data-card-desc",
        "data-file-url", "data-file-name", "data-file-size", "data-file-type",
        "data-fn-ref", "data-fn-back",
    }),
    "img": frozenset({"src", "alt", "width", "height", "loading", "data-size"}),
    "figure": frozenset({"data-size", "data-align", "data-kind", "data-video-url"}),
    "video": frozenset({"src", "poster", "controls", "preload", "playsinline"}),
    "source": frozenset({"src", "type"}),
    "pre": frozenset({"data-lang"}),
    "code": frozenset({"data-lang"}),
    "span": frozenset({"data-latex", "data-display", "data-footnote", "data-fn-id", "data-fn-note"}),
    "div": frozenset({
        "data-latex", "data-display", "data-toc", "data-card",
        "data-card-url", "data-card-title", "data-card-desc",
        "data-attachment", "data-file-url", "data-file-name", "data-file-size", "data-file-type",
        "data-video", "data-video-url", "data-video-title", "data-footnotes",
    }),
    "sup": frozenset({"data-footnote", "data-fn-id", "data-fn-note"}),
    "th": frozenset({"colspan", "rowspan", "scope"}),
    "td": frozenset({"colspan", "rowspan"}),
    "section": frozenset({"data-footnotes", "data-toc"}),
    "nav": frozenset({"data-toc", "aria-label"}),
}


class _RichSanitizer(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.stack = []
        self.drop_depth = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            self.drop_depth += 1
            return
        if self.drop_depth > 0 or tag not in ALLOWED_TAGS:
            return
        allowed = ALLOWED_ATTRS["*"] | ALLOWED_ATTRS.get(tag, frozenset())
        cleaned = []
        seen = set()
        has_href = False
        is_external = False
        for key, raw in attrs:
            key = key.lower()
            if key not in allowed or key in seen:
                continue
            val = "" if raw is None else str(raw).replace("\x00", "").strip()
            if key == "class":
                tokens = [t for t in val.split() if ALLOWED_CLASS.fullmatch(t)]
                if not tokens:
                    continue
                val = " ".join(tokens[:8])
            elif key == "id":
                if not ALLOWED_ID.fullmatch(val):
                    continue
            elif key in ("href", "data-card-url", "data-file-url", "data-video-url"):
                try:
                    val = safe_media_url(val, allow_hash=(key == "href"), allow_empty=False)
                except RequestError:
                    continue
                if key == "href":
                    has_href = True
                    is_external = val.startswith(("http://", "https://"))
            elif key in ("src", "poster"):
                try:
                    val = safe_media_url(val, allow_hash=False, allow_empty=False)
                except RequestError:
                    continue
            elif key in ("width", "height", "colspan", "rowspan"):
                if not re.fullmatch(r"[0-9]{1,4}", val):
                    continue
            elif key == "data-size":
                if val not in ("small", "medium", "large", "full") and not re.fullmatch(r"[0-9]{2,3}%", val):
                    continue
            elif key == "data-display":
                if val not in ("inline", "block"):
                    continue
            elif key == "target":
                if val != "_blank":
                    continue
            elif key == "rel":
                val = "noopener noreferrer"
            elif key == "preload":
                if val not in ("none", "metadata"):
                    val = "metadata"
            elif key == "loading":
                val = "lazy"
            elif key in ("controls", "playsinline", "download"):
                val = key if key != "download" else val[:180]
            else:
                val = val[:4000]
            seen.add(key)
            cleaned.append((key, val))
        if tag == "a" and has_href and is_external:
            if "target" not in seen:
                cleaned.append(("target", "_blank"))
            if "rel" not in seen:
                cleaned.append(("rel", "noopener noreferrer"))
        if tag == "video" and "controls" not in seen:
            cleaned.append(("controls", "controls"))
        attr_text = "".join(f' {k}="{escape(v, quote=True)}"' for k, v in cleaned)
        self.parts.append(f"<{tag}{attr_text}>")
        if tag not in VOID_TAGS:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            if self.drop_depth > 0:
                self.drop_depth -= 1
            return
        if self.drop_depth > 0 or tag not in ALLOWED_TAGS or tag in VOID_TAGS:
            return
        if tag in self.stack:
            while self.stack:
                top = self.stack.pop()
                self.parts.append(f"</{top}>")
                if top == tag:
                    break

    def handle_data(self, data):
        if self.drop_depth == 0:
            self.parts.append(escape(data, quote=False))

    def finish(self):
        while self.stack:
            self.parts.append(f"</{self.stack.pop()}>")
        return "".join(self.parts).strip()


def sanitize_rich_html(raw, maximum=120_000):
    if raw is None or raw == "":
        return ""
    if not isinstance(raw, str) or len(raw) > maximum or "\x00" in raw:
        raise RequestError(400, f"图文详述内容不能超过 {maximum} 个字符")
    parser = _RichSanitizer()
    parser.feed(raw)
    parser.close()
    cleaned = parser.finish()
    # Treat empty placeholder paragraphs as empty.
    plain = re.sub(r"<[^>]+>", "", cleaned).replace("\u00a0", "").strip()
    if not plain and not re.search(r"<(?:img|video|hr|table|div\s[^>]*data-(?:latex|attachment|card|video))", cleaned):
        return ""
    return cleaned


# ---------------------------------------------------------------------------
# Multipart Form-Data Parser (Python 3.10-3.14 stdlib, no cgi module)
# ---------------------------------------------------------------------------

def _decode_filename(disposition):
    star = re.search(r"filename\*\s*=\s*(?:utf-8''|UTF-8'')([^;\r\n]+)", disposition)
    if star:
        return unquote(star.group(1).strip().strip('"'))
    basic = re.search(r'filename\s*=\s*"([^"\r\n]*)"', disposition)
    if basic:
        return basic.group(1)
    bare = re.search(r"filename\s*=\s*([^;\r\n]+)", disposition)
    return bare.group(1).strip() if bare else ""


def parse_multipart_file(content_type_header, raw_body):
    match = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type_header or "", re.IGNORECASE)
    if not match:
        raise RequestError(400, "缺少 multipart 边界信息")
    boundary = (match.group(1) or match.group(2)).encode("latin-1", errors="ignore")
    if not boundary or len(boundary) > 200:
        raise RequestError(400, "上传边界格式无效")
    delimiter = b"--" + boundary
    sections = raw_body.split(delimiter)
    file_part = None
    fields = {}
    for section in sections[1:]:
        if section.startswith(b"--"):
            break
        if section.startswith(b"\r\n"):
            section = section[2:]
        elif section.startswith(b"\n"):
            section = section[1:]
        if section.endswith(b"\r\n"):
            section = section[:-2]
        elif section.endswith(b"\n"):
            section = section[:-1]
        sep_idx = section.find(b"\r\n\r\n")
        sep_len = 4
        if sep_idx == -1:
            sep_idx = section.find(b"\n\n")
            sep_len = 2
        if sep_idx == -1:
            continue
        header_blob = section[:sep_idx].decode("utf-8", errors="replace")
        payload = section[sep_idx + sep_len:]
        headers = {}
        for line in header_blob.splitlines():
            k, _, v = line.partition(":")
            if k:
                headers[k.strip().lower()] = v.strip()
        disp = headers.get("content-disposition", "")
        name_match = re.search(r'name="([^"]+)"', disp)
        field_name = name_match.group(1) if name_match else ""
        filename = _decode_filename(disp)
        if filename or field_name == "file":
            if file_part is None:
                file_part = (filename or "upload.bin", headers.get("content-type", "application/octet-stream"), payload)
        elif field_name:
            fields[field_name] = payload.decode("utf-8", errors="replace").strip()
    if file_part is None:
        raise RequestError(400, "请选择要上传的文件")
    return file_part[0], file_part[1], file_part[2], fields


# ---------------------------------------------------------------------------
# File Upload Validation, Storage & Management
# ---------------------------------------------------------------------------

def _clean_display_name(raw_name, ext):
    base = Path(raw_name.replace("\\", "/")).name
    base = re.sub(r"[\x00-\x1f<>:\"/\\|?*]+", "_", base).strip(" .")
    if not base:
        base = f"file.{ext}"
    if len(base) > 140:
        stem = Path(base).stem[:120]
        base = f"{stem}.{ext}"
    return base


def _validate_magic(ext, data):
    if not data:
        raise RequestError(400, "上传文件不能为空")
    head = data[:32]
    if ext in ("jpg", "jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == "png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext == "webp":
        return len(data) >= 16 and head.startswith(b"RIFF") and data[8:12] == b"WEBP"
    if ext == "gif":
        return head.startswith((b"GIF87a", b"GIF89a"))
    if ext in ("mp4", "m4v", "mov", "m4a"):
        return len(data) >= 12 and (data[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip") or b"ftyp" in data[:64])
    if ext == "flv":
        return head.startswith(b"FLV\x01")
    if ext == "webm":
        return head.startswith(b"\x1a\x45\xdf\xa3")
    if ext in ("ogg", "ogv"):
        return head.startswith(b"OggS")
    if ext == "mp3":
        return head.startswith(b"ID3") or (len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)
    if ext == "wav":
        return len(data) >= 12 and head.startswith(b"RIFF") and data[8:12] == b"WAVE"
    if ext == "m3u8":
        return b"#EXTM3U" in data[:256]
    if ext == "pdf":
        return head.startswith(b"%PDF-")
    if ext in ("docx", "xlsx", "pptx", "zip"):
        return head.startswith((b"PK\x03\x04", b"PK\x05\x06"))
    if ext in ("doc", "xls", "ppt"):
        return head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
    if ext in ("txt", "md", "csv"):
        if b"\x00" in data[:4096]:
            return False
        return True
    return False


def migrate_uploads(db):
    cols = {row[1] for row in db.execute("PRAGMA table_info(uploaded_files)")}
    if "storage_mode" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN storage_mode TEXT NOT NULL DEFAULT 'local'")
    if "remote_url" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN remote_url TEXT NOT NULL DEFAULT ''")
    if "storage_dir" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN storage_dir TEXT NOT NULL DEFAULT ''")


def _clean_text_field(val, label, maximum=256):
    if val is None:
        return ""
    if not isinstance(val, str) or len(val) > maximum or "\x00" in val or any(ord(c) < 32 for c in val):
        raise RequestError(400, f"{label}格式无效，最多 {maximum} 个字符")
    return val.strip()


def _clean_secret_field(val, label, maximum=256):
    if val is None:
        return ""
    if not isinstance(val, str) or len(val) > maximum or "\x00" in val or any(ord(c) < 32 for c in val):
        raise RequestError(400, f"{label}格式无效，最多 {maximum} 个字符")
    return val


def _clean_folder(val, label="文件夹名称"):
    cleaned = _clean_text_field(val, label, 120).strip("/")
    if not cleaned:
        return ""
    if ".." in cleaned or "\\" in cleaned or not re.fullmatch(r"[A-Za-z0-9_./-]+", cleaned):
        raise RequestError(400, f"{label}仅支持字母、数字、短横线、下划线及层级路径，不要包含特殊字符")
    return cleaned


def _clean_http_url(val, label, *, require_trailing_slash=None):
    cleaned = _clean_text_field(val, label, 500)
    if not cleaned:
        return ""
    parsed = urlsplit(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise RequestError(400, f"{label}须为有效的 HTTP 或 HTTPS 地址")
    if require_trailing_slash is True and not cleaned.endswith("/"):
        cleaned += "/"
    elif require_trailing_slash is False:
        cleaned = cleaned.rstrip("/")
    return cleaned


def _clean_host(val, label):
    cleaned = _clean_text_field(val, label, 253)
    if not cleaned:
        return ""
    if "://" in cleaned or "/" in cleaned or any(c.isspace() for c in cleaned):
        raise RequestError(400, f"{label}只需填写域名或 IP，不要包含协议头或路径")
    if ":" in cleaned:
        try:
            ip_address(cleaned.strip("[]"))
        except ValueError:
            raise RequestError(400, f"{label}只需填写域名或 IP，不要包含端口号（请将端口填在端口号栏）") from None
    return cleaned


def _merge_upload_settings(saved):
    merged = {
        **DEFAULT_UPLOAD_SETTINGS,
        "cos": {**DEFAULT_UPLOAD_SETTINGS["cos"]},
        "oss": {**DEFAULT_UPLOAD_SETTINGS["oss"]},
        "qiniu": {**DEFAULT_UPLOAD_SETTINGS["qiniu"]},
        "ftp": {**DEFAULT_UPLOAD_SETTINGS["ftp"]},
    }
    if isinstance(saved, dict):
        for k in ("mode", "typeLimit", "publicBaseUrl", "localDir", "maxImageMb", "maxMediaMb", "maxOtherMb"):
            if k in saved:
                merged[k] = saved[k]
        for group in ("cos", "oss", "qiniu", "ftp"):
            if isinstance(saved.get(group), dict):
                for k in merged[group]:
                    if k in saved[group]:
                        merged[group][k] = saved[group][k]
    return merged


def _redact_upload_settings(full):
    return {
        "mode": full["mode"],
        "typeLimit": full["typeLimit"],
        "publicBaseUrl": full["publicBaseUrl"],
        "localDir": full["localDir"],
        "maxImageMb": full["maxImageMb"],
        "maxMediaMb": full["maxMediaMb"],
        "maxOtherMb": full["maxOtherMb"],
        "cos": {
            "accessKey": full["cos"]["accessKey"],
            "hasSecretKey": bool(full["cos"]["secretKey"]),
            "region": full["cos"]["region"],
            "bucket": full["cos"]["bucket"],
            "domain": full["cos"]["domain"],
            "folder": full["cos"]["folder"],
        },
        "oss": {
            "endpoint": full["oss"]["endpoint"],
            "accessKeyId": full["oss"]["accessKeyId"],
            "hasAccessKeySecret": bool(full["oss"]["accessKeySecret"]),
            "bucket": full["oss"]["bucket"],
            "domain": full["oss"]["domain"],
            "folder": full["oss"]["folder"],
        },
        "qiniu": {
            "domain": full["qiniu"]["domain"],
            "accessKey": full["qiniu"]["accessKey"],
            "hasSecretKey": bool(full["qiniu"]["secretKey"]),
            "bucket": full["qiniu"]["bucket"],
            "uploadHost": full["qiniu"]["uploadHost"],
        },
        "ftp": {
            "host": full["ftp"]["host"],
            "port": full["ftp"]["port"],
            "username": full["ftp"]["username"],
            "hasPassword": bool(full["ftp"]["password"]),
            "rootDir": full["ftp"]["rootDir"],
            "passive": bool(full["ftp"]["passive"]),
            "useTls": bool(full["ftp"]["useTls"]),
            "appendRootDir": bool(full["ftp"].get("appendRootDir", False)),
        },
    }


def upload_settings(db, *, include_secrets=False):
    row = db.execute("SELECT data FROM upload_settings WHERE id=1").fetchone()
    try:
        full = _merge_upload_settings(json.loads(row["data"]) if row else {})
    except ValueError:
        full = _merge_upload_settings({})
    return full if include_secrets else _redact_upload_settings(full)


def upload_max_request_bytes(db):
    cfg = upload_settings(db)
    peak_mb = max(cfg["maxImageMb"], cfg["maxMediaMb"], cfg["maxOtherMb"], 1)
    return min(peak_mb, 2048) * 1024 * 1024 + 256 * 1024


def save_upload_settings(db, body):
    if not isinstance(body, dict):
        raise RequestError(400, "上传设置参数无效")
    if body.get("reset") is True:
        fresh = _merge_upload_settings({})
        db.execute(
            """INSERT INTO upload_settings (id, data, updated_at) VALUES (1, ?, ?)
               ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
            (json.dumps(fresh, ensure_ascii=False), now_text()),
        )
        return _redact_upload_settings(fresh)

    cur = upload_settings(db, include_secrets=True)
    section = body.get("section", "all")
    if section not in ("all", "general", "cos", "oss", "qiniu", "ftp"):
        raise RequestError(400, "配置分组无效")

    if section in ("all", "general"):
        mode = body.get("mode", cur["mode"])
        if mode not in UPLOAD_MODES:
            raise RequestError(400, "不支持的上传模式")
        type_limit = body.get("typeLimit", cur["typeLimit"])
        if type_limit not in UPLOAD_TYPE_LIMITS:
            raise RequestError(400, "文件类型上传限制无效")
        public_base = _clean_http_url(body.get("publicBaseUrl", cur["publicBaseUrl"]), "本地或 FTP 访问地址", require_trailing_slash=True)
        local_dir = _clean_text_field(body.get("localDir", cur["localDir"]), "本地存储地址", 400)
        if local_dir and ".." in Path(local_dir).parts:
            raise RequestError(400, "本地存储地址不能包含上级目录跳转 (..)")
        for key, label, cap in (
            ("maxImageMb", "图片最大上传大小", 500),
            ("maxMediaMb", "媒体最大上传大小", 2048),
            ("maxOtherMb", "其他文件最大上传大小", 2048),
        ):
            raw_num = body.get(key, cur[key])
            if type(raw_num) is not int or not 1 <= raw_num <= cap:
                raise RequestError(400, f"{label}须为 1–{cap} 的整数（MB）")
            cur[key] = raw_num
        cur["mode"] = mode
        cur["typeLimit"] = type_limit
        cur["publicBaseUrl"] = public_base
        cur["localDir"] = local_dir

    if section in ("all", "cos"):
        src = body.get("cos", body if section == "cos" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "COS 配置格式无效")
        clear = bool(src.get("clearSecretKey", False))
        new_secret = _clean_secret_field(src.get("secretKey", ""), "COS SecretKey", 256)
        cur["cos"] = {
            "accessKey": _clean_text_field(src.get("accessKey", cur["cos"]["accessKey"]), "COS AccessKey", 256),
            "secretKey": "" if clear else (new_secret or cur["cos"]["secretKey"]),
            "region": _clean_host(src.get("region", cur["cos"]["region"]), "COS 地域节点"),
            "bucket": _clean_text_field(src.get("bucket", cur["cos"]["bucket"]), "COS 存储桶名称", 128),
            "domain": _clean_http_url(src.get("domain", cur["cos"]["domain"]), "COS 访问地址", require_trailing_slash=False),
            "folder": _clean_folder(src.get("folder", cur["cos"]["folder"]), "COS 文件夹名称"),
        }

    if section in ("all", "oss"):
        src = body.get("oss", body if section == "oss" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "OSS 配置格式无效")
        clear = bool(src.get("clearAccessKeySecret", False))
        new_secret = _clean_secret_field(src.get("accessKeySecret", ""), "OSS AccessKeySecret", 256)
        cur["oss"] = {
            "endpoint": _clean_host(src.get("endpoint", cur["oss"]["endpoint"]), "OSS 地域节点 Endpoint"),
            "accessKeyId": _clean_text_field(src.get("accessKeyId", cur["oss"]["accessKeyId"]), "OSS AccessKeyId", 256),
            "accessKeySecret": "" if clear else (new_secret or cur["oss"]["accessKeySecret"]),
            "bucket": _clean_text_field(src.get("bucket", cur["oss"]["bucket"]), "OSS 存储桶名称", 128),
            "domain": _clean_http_url(src.get("domain", cur["oss"]["domain"]), "OSS 访问地址", require_trailing_slash=True),
            "folder": _clean_folder(src.get("folder", cur["oss"]["folder"]), "OSS 文件夹名称"),
        }

    if section in ("all", "qiniu"):
        src = body.get("qiniu", body if section == "qiniu" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "七牛云配置格式无效")
        clear = bool(src.get("clearSecretKey", False))
        new_secret = _clean_secret_field(src.get("secretKey", ""), "七牛云 SecretKey", 256)
        up_host = _clean_http_url(src.get("uploadHost", cur["qiniu"]["uploadHost"]), "七牛上传节点", require_trailing_slash=False) or "https://up.qiniup.com"
        if up_host not in QINIU_UPLOAD_HOSTS:
            raise RequestError(400, "请选择有效的七牛云上传区域节点")
        cur["qiniu"] = {
            "domain": _clean_http_url(src.get("domain", cur["qiniu"]["domain"]), "七牛云访问域名", require_trailing_slash=False),
            "accessKey": _clean_text_field(src.get("accessKey", cur["qiniu"]["accessKey"]), "七牛云 AccessKey", 256),
            "secretKey": "" if clear else (new_secret or cur["qiniu"]["secretKey"]),
            "bucket": _clean_text_field(src.get("bucket", cur["qiniu"]["bucket"]), "七牛云存储桶名称", 128),
            "uploadHost": up_host,
        }

    if section in ("all", "ftp"):
        src = body.get("ftp", body if section == "ftp" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "FTP 配置格式无效")
        clear = bool(src.get("clearPassword", False))
        new_pwd = _clean_secret_field(src.get("password", ""), "FTP 密码", 256)
        port = src.get("port", cur["ftp"]["port"])
        if type(port) is not int or not 1 <= port <= 65535:
            raise RequestError(400, "FTP 端口号须为 1–65535 的整数")
        passive = src.get("passive", cur["ftp"]["passive"])
        use_tls = src.get("useTls", cur["ftp"]["useTls"])
        append_root = src.get("appendRootDir", cur["ftp"].get("appendRootDir", False))
        if not isinstance(passive, bool) or not isinstance(use_tls, bool) or not isinstance(append_root, bool):
            raise RequestError(400, "FTP 模式开关须为布尔值")
        root_dir = _clean_text_field(src.get("rootDir", cur["ftp"]["rootDir"]), "FTP 根目录", 200)
        if root_dir and (".." in root_dir or "\\" in root_dir):
            raise RequestError(400, "FTP 根目录格式无效")
        cur["ftp"] = {
            "host": _clean_host(src.get("host", cur["ftp"]["host"]), "FTP 地址"),
            "port": port,
            "username": _clean_text_field(src.get("username", cur["ftp"]["username"]), "FTP 用户名", 160),
            "password": "" if clear else (new_pwd or cur["ftp"]["password"]),
            "rootDir": root_dir,
            "passive": passive,
            "useTls": use_tls,
            "appendRootDir": append_root,
        }
        if "publicBaseUrl" in body:
            cur["publicBaseUrl"] = _clean_http_url(body.get("publicBaseUrl", ""), "本地或 FTP 访问地址", require_trailing_slash=True)
        if body.get("activateMode") is True:
            cur["mode"] = "ftp"

    if section in ("cos", "oss", "qiniu") and body.get("activateMode") is True:
        cur["mode"] = section

    db.execute(
        """INSERT INTO upload_settings (id, data, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
        (json.dumps(cur, ensure_ascii=False), now_text()),
    )
    return _redact_upload_settings(cur)


def _object_key(folder, storage_name):
    return f"{folder}/{storage_name}" if folder else storage_name


def _cos_auth_header(secret_id, secret_key, method, path, host, now_ts=None):
    ts = int(now_ts if now_ts is not None else time.time())
    key_time = f"{ts - 60};{ts + 600}"
    sign_key = hmac.new(secret_key.encode("utf-8"), key_time.encode("utf-8"), sha1).hexdigest()
    http_str = f"{method.lower()}\n{path}\n\nhost={quote(host.lower(), safe='')}\n"
    str_to_sign = f"sha1\n{key_time}\n{sha1(http_str.encode('utf-8')).hexdigest()}\n"
    signature = hmac.new(sign_key.encode("utf-8"), str_to_sign.encode("utf-8"), sha1).hexdigest()
    return (
        f"q-sign-algorithm=sha1&q-ak={secret_id}&q-sign-time={key_time}"
        f"&q-key-time={key_time}&q-header-list=host&q-url-param-list=&q-signature={signature}"
    )


def _upload_cos(cfg, storage_name, mime, data):
    cos = cfg["cos"]
    if not (cos["accessKey"] and cos["secretKey"] and cos["region"] and cos["bucket"]):
        raise RequestError(503, "腾讯云 COS 尚未完成配置，请在后台「上传配置 → COS模式」补全参数")
    key = _object_key(cos["folder"], storage_name)
    host = f"{cos['bucket']}.cos.{cos['region']}.myqcloud.com"
    path = "/" + quote(key, safe="/")
    auth = _cos_auth_header(cos["accessKey"], cos["secretKey"], "PUT", path, host)
    req = Request(
        f"https://{host}{path}", data=data, method="PUT",
        headers={"Host": host, "Authorization": auth, "Content-Type": mime},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201, 204):
                raise RequestError(502, "腾讯云 COS 上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"腾讯云 COS 上传失败：{cause}") from cause
    base = cos["domain"].rstrip("/") if cos["domain"] else f"https://{host}"
    return f"{base}/{key}", key


def _oss_auth_header(access_key_id, access_key_secret, method, content_type, date_hdr, bucket, key):
    canonical_res = f"/{bucket}/{key}"
    string_to_sign = f"{method}\n\n{content_type}\n{date_hdr}\n{canonical_res}"
    sig = base64.b64encode(
        hmac.new(access_key_secret.encode("utf-8"), string_to_sign.encode("utf-8"), sha1).digest()
    ).decode("ascii")
    return f"OSS {access_key_id}:{sig}"


def _upload_oss(cfg, storage_name, mime, data):
    oss = cfg["oss"]
    if not (oss["endpoint"] and oss["accessKeyId"] and oss["accessKeySecret"] and oss["bucket"]):
        raise RequestError(503, "阿里云 OSS 尚未完成配置，请在后台「上传配置 → OSS模式」补全参数")
    key = _object_key(oss["folder"], storage_name)
    host = f"{oss['bucket']}.{oss['endpoint']}"
    date_hdr = formatdate(usegmt=True)
    auth = _oss_auth_header(oss["accessKeyId"], oss["accessKeySecret"], "PUT", mime, date_hdr, oss["bucket"], key)
    req = Request(
        f"https://{host}/{quote(key, safe='/')}", data=data, method="PUT",
        headers={"Host": host, "Date": date_hdr, "Content-Type": mime, "Authorization": auth},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201, 204):
                raise RequestError(502, "阿里云 OSS 上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"阿里云 OSS 上传失败：{cause}") from cause
    base = oss["domain"].rstrip("/") if oss["domain"] else f"https://{host}"
    return f"{base}/{key}", key


def _upload_qiniu(cfg, storage_name, mime, data):
    qn = cfg["qiniu"]
    if not (qn["domain"] and qn["accessKey"] and qn["secretKey"] and qn["bucket"]):
        raise RequestError(503, "七牛云存储尚未完成配置，请在后台「上传配置 → 七牛模式」补全参数")
    key = storage_name
    policy = json.dumps({"scope": f"{qn['bucket']}:{key}", "deadline": int(time.time()) + 3600}, separators=(",", ":")).encode("utf-8")
    enc_policy = base64.urlsafe_b64encode(policy).decode("ascii")
    sign = base64.urlsafe_b64encode(hmac.new(qn["secretKey"].encode("utf-8"), enc_policy.encode("ascii"), sha1).digest()).decode("ascii")
    token = f"{qn['accessKey']}:{sign}:{enc_policy}"
    boundary = f"----XunweiQiniu{uuid4().hex}"
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"token\"\r\n\r\n{token}\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\n{key}\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{storage_name}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")
    req = Request(
        qn["uploadHost"], data=body, method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201):
                raise RequestError(502, "七牛云上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"七牛云上传失败：{cause}") from cause
    return f"{qn['domain'].rstrip('/')}/{key}", key


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _is_ip_literal(host):
    try:
        ip_address((host or "").strip("[]"))
        return True
    except ValueError:
        return False


def _is_public_http_host(host):
    if not host:
        return False
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        raw_ip = info[4][0].split("%", 1)[0]
        try:
            addr = ip_address(raw_ip)
        except ValueError:
            return False
        if not addr.is_global or addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast or addr.is_reserved:
            return False
    return True


def _ftp_public_url(public_base, root_dir, storage_name, append_root_dir=False):
    base = (public_base or "").rstrip("/")
    if append_root_dir:
        rel = "/".join(p for p in (root_dir or "").strip().split("/") if p)
        if rel and not (base.endswith("/" + rel) or base == rel):
            base = f"{base}/{rel}"
    return f"{base}/{storage_name}"


class _FtpTlsClient(ftplib.FTP_TLS):
    """FTPS client with TLS data-channel session reuse, IP SNI guard, safe unwrap, and implicit FTPS."""

    def __init__(self, *, implicit=False, max_tls12=False):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        if max_tls12 and hasattr(ssl, "TLSVersion"):
            ctx.maximum_version = ssl.TLSVersion.TLSv1_2
        super().__init__(context=ctx)
        self._implicit = implicit

    def _sni_host(self):
        return None if not self.host or _is_ip_literal(self.host) else self.host

    def connect(self, host="", port=0, timeout=-999, source_address=None):
        if not self._implicit:
            return super().connect(host, port, timeout, source_address)
        if host != "":
            self.host = host
        if port > 0:
            self.port = port
        if timeout != -999:
            self.timeout = timeout
        if source_address is not None:
            self.source_address = source_address
        self.sock = socket.create_connection((self.host, self.port), self.timeout, source_address=self.source_address)
        self.af = self.sock.family
        self.sock = self.context.wrap_socket(self.sock, server_hostname=self._sni_host())
        self.file = self.sock.makefile("r", encoding=self.encoding)
        self.welcome = self.getresp()
        return self.welcome

    def auth(self):
        if isinstance(self.sock, ssl.SSLSocket):
            return "234 Already using TLS"
        resp = self.voidcmd("AUTH TLS")
        self.sock = self.context.wrap_socket(self.sock, server_hostname=self._sni_host())
        self.file = self.sock.makefile(mode="r", encoding=self.encoding)
        return resp

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            wrap_kw = {"server_hostname": self._sni_host()}
            session = getattr(self.sock, "session", None)
            if session is not None:
                wrap_kw["session"] = session
            conn = self.context.wrap_socket(conn, **wrap_kw)
        return conn, size

    def makepasv(self):
        host, port = super().makepasv()
        if self.trust_server_pasv_ipv4_address and self.af == socket.AF_INET:
            try:
                addr = ip_address(host)
                if addr.is_loopback or addr.is_unspecified or addr.is_link_local:
                    host = self.sock.getpeername()[0]
            except ValueError:
                host = self.sock.getpeername()[0]
        return host, port

    def storbinary(self, cmd, fp, blocksize=8192, callback=None, rest=None):
        self.voidcmd("TYPE I")
        with self.transfercmd(cmd, rest) as conn:
            while True:
                buf = fp.read(blocksize)
                if not buf:
                    break
                conn.sendall(buf)
                if callback:
                    callback(buf)
            if isinstance(conn, ssl.SSLSocket):
                try:
                    conn.unwrap()
                except (ssl.SSLError, OSError, TimeoutError):
                    pass
        return self.voidresp()


class _SafePasvFtp(ftplib.FTP):
    def makepasv(self):
        host, port = super().makepasv()
        if self.trust_server_pasv_ipv4_address and self.af == socket.AF_INET:
            try:
                addr = ip_address(host)
                if addr.is_loopback or addr.is_unspecified or addr.is_link_local:
                    host = self.sock.getpeername()[0]
            except ValueError:
                host = self.sock.getpeername()[0]
        return host, port


def _is_tls_required_error(exc):
    msg = str(exc).lower()
    if any(code in msg for code in ("530", "534", "421", "425", "503", "522", "550")):
        return any(k in msg for k in ("tls", "ssl", "encrypt", "cleartext", "cipher", "secure", "auth ", "prot "))
    return False


def _is_tls_data_error(exc):
    if isinstance(exc, ssl.SSLError):
        return True
    msg = str(exc).lower()
    return any(k in msg for k in ("425", "522", "session", "resume", "ssl", "tls", "eof occurred"))


def _ftp_close_quietly(client):
    if client is None:
        return
    try:
        client.quit()
    except Exception:
        try:
            client.close()
        except Exception:
            pass


def _ftp_ensure_dir(client, root_dir):
    raw = (root_dir or "").strip()
    try:
        initial_pwd = client.pwd()
    except Exception:
        initial_pwd = "/"
    if not isinstance(initial_pwd, str) or not initial_pwd:
        initial_pwd = "/"
    if not raw:
        return initial_pwd
    is_abs = raw.startswith("/")
    parts = [p for p in raw.split("/") if p]
    if not parts:
        try:
            client.cwd("/")
        except ftplib.error_perm:
            pass
        try:
            pwd_now = client.pwd()
            return pwd_now if isinstance(pwd_now, str) and pwd_now else "/"
        except Exception:
            return "/"
    normalized = ("/" if is_abs else "") + "/".join(parts)

    # 1. Fast path: directory already exists (handles absolute, relative, symlinks).
    try:
        client.cwd(normalized)
        pwd_now = client.pwd()
        return pwd_now if isinstance(pwd_now, str) and pwd_now else normalized
    except ftplib.error_perm:
        pass

    # 2. On non-chrooted accounts (e.g. initial_pwd="/home/user"), try "/app" as relative "app".
    rel_path = "/".join(parts)
    if is_abs and initial_pwd not in ("", "/"):
        try:
            client.cwd(rel_path)
            pwd_now = client.pwd()
            return pwd_now if isinstance(pwd_now, str) and pwd_now else rel_path
        except ftplib.error_perm:
            pass

    def _walk_and_create(start_dir, segs):
        if start_dir:
            client.cwd(start_dir)
        prefix_idx = 0
        for i in range(len(segs) - 1, 0, -1):
            candidate = ("/" if start_dir == "/" else "") + "/".join(segs[:i])
            try:
                client.cwd(candidate)
                prefix_idx = i
                break
            except ftplib.error_perm:
                continue
        for seg in segs[prefix_idx:]:
            try:
                client.cwd(seg)
            except ftplib.error_perm:
                client.mkd(seg)
                client.cwd(seg)

    try:
        _walk_and_create("/" if is_abs else "", parts)
    except ftplib.error_perm:
        if is_abs and initial_pwd not in ("", "/"):
            _walk_and_create(initial_pwd, parts)
        else:
            raise
    try:
        pwd_now = client.pwd()
        return pwd_now if isinstance(pwd_now, str) and pwd_now else normalized
    except Exception:
        return normalized


def _format_ftp_error(stage, exc, ftp_cfg, *, used_tls=False):
    raw = str(exc).strip()
    if stage == "connect":
        if isinstance(exc, socket.gaierror):
            return f"无法解析 FTP 主机名「{ftp_cfg['host']}」，请检查地址拼写（{raw}）"
        if isinstance(exc, ConnectionRefusedError):
            return f"FTP 端口 {ftp_cfg['port']} 拒绝连接，请检查 FTP 地址、端口号及服务端是否运行"
        if isinstance(exc, TimeoutError) or "timed out" in raw.lower():
            return f"连接 FTP 服务器（{ftp_cfg['host']}:{ftp_cfg['port']}）超时，请检查主机地址、端口及防火墙是否放行本站服务器"
        return f"连接 FTP 服务器失败：{raw}"
    if stage == "login":
        low = raw.lower()
        if used_tls and any(code in low for code in ("500", "502", "504")) and any(k in low for k in ("auth", "tls", "ssl", "not understood", "unrecognized")):
            return f"该 FTP 服务器不支持 FTPS/TLS 加密，请取消勾选「启用加密传输 (FTPS / TLS)」后重试（{raw}）"
        if "530" in low:
            return f"FTP 认证失败（530），请核对用户名与密码（部分虚拟主机用户名需带 @域名；原始信息：{raw}）"
        return f"FTP 登录失败：{raw}"
    if stage == "cwd":
        return f"FTP 目录「{ftp_cfg['rootDir']}」不可访问或无权创建：{raw}"
    if stage == "transfer":
        low = raw.lower()
        if isinstance(exc, TimeoutError) or "timed out" in low or isinstance(exc, ConnectionRefusedError) or "425" in low:
            return (
                f"FTP 登录成功，但文件数据通道（{'被动 PASV' if ftp_cfg['passive'] else '主动 PORT'}）传输失败：{raw}。"
                "常见原因：远程 FTP 服务器未放行被动模式端口范围，或需切换「被动模式 (PASV)」/「加密传输 (FTPS / TLS)」"
            )
        if "550" in low or "553" in low:
            return f"FTP 目录无写入权限（{raw}），请检查 FTP 账号目录权限与根目录路径"
        return f"FTP 文件上传失败：{raw}"
    return f"远程 FTP 上传失败：{raw}"


FTP_ERRORS = ftplib.all_errors + (ssl.SSLError, OSError)


def _ftp_run_with_recovery(ftp_cfg, operation):
    """Execute an FTP session operation(client, meta) with automatic FTPS/TLS1.2/PASV recovery."""
    host = ftp_cfg["host"]
    port = int(ftp_cfg["port"])
    username = ftp_cfg["username"]
    password = ftp_cfg["password"]
    passive = bool(ftp_cfg["passive"])
    want_tls = bool(ftp_cfg["useTls"])
    root_dir = ftp_cfg["rootDir"].strip()

    def _attempt(*, use_tls, max_tls12=False, trust_pasv=False, auto_tls=False):
        implicit = use_tls and port == 990
        if use_tls:
            client = _FtpTlsClient(implicit=implicit, max_tls12=max_tls12)
        elif trust_pasv:
            client = _SafePasvFtp()
        else:
            client = ftplib.FTP()
        if trust_pasv:
            client.trust_server_pasv_ipv4_address = True
        stage = "connect"
        try:
            client.connect(host, port, timeout=15)
            stage = "login"
            client.login(username, password)
            if use_tls and hasattr(client, "prot_p"):
                client.prot_p()
            client.set_pasv(passive)
            stage = "cwd"
            working_dir = _ftp_ensure_dir(client, root_dir)
            stage = "transfer"
            proto = "Implicit FTPS" if implicit else (("FTPS (TLS 1.2)" if max_tls12 else "Explicit FTPS") if use_tls else "FTP")
            meta = {
                "protocol": proto,
                "usedTls": use_tls,
                "autoTls": auto_tls,
                "maxTls12": max_tls12,
                "trustPasv": trust_pasv,
                "workingDir": working_dir,
            }
            return operation(client, meta), meta
        except FTP_ERRORS as exc:
            exc._ftp_stage = stage
            exc._ftp_used_tls = use_tls
            raise
        finally:
            _ftp_close_quietly(client)

    try:
        return _attempt(use_tls=want_tls)
    except FTP_ERRORS as first_exc:
        stage = getattr(first_exc, "_ftp_stage", "connect")
        used_tls = getattr(first_exc, "_ftp_used_tls", want_tls)

        # Auto-upgrade to Explicit FTPS if server rejects cleartext login or transfer (530/534/421/522 TLS required).
        if stage in ("login", "cwd", "transfer") and not used_tls and _is_tls_required_error(first_exc):
            try:
                return _attempt(use_tls=True, auto_tls=True)
            except FTP_ERRORS as tls_exc:
                tls_stage = getattr(tls_exc, "_ftp_stage", "transfer")
                if tls_stage == "transfer" and _is_tls_data_error(tls_exc):
                    try:
                        return _attempt(use_tls=True, max_tls12=True, auto_tls=True)
                    except FTP_ERRORS as tls12_exc:
                        first_exc = tls12_exc
                        stage = getattr(tls12_exc, "_ftp_stage", tls_stage)
                        used_tls = True
                else:
                    first_exc = tls_exc
                    stage = tls_stage
                    used_tls = True

        # Retry FTPS data channel with TLS 1.2 cap if TLS 1.3 session ticket reuse failed on transfer.
        elif stage == "transfer" and used_tls and _is_tls_data_error(first_exc):
            try:
                return _attempt(use_tls=True, max_tls12=True)
            except FTP_ERRORS as tls12_exc:
                first_exc = tls12_exc
                stage = getattr(tls12_exc, "_ftp_stage", "transfer")

        # Retry PASV with server-advertised IPv4 if peer-IP data socket failed on multi-homed FTP host.
        elif stage == "transfer" and passive and (isinstance(first_exc, (TimeoutError, ConnectionRefusedError)) or "425" in str(first_exc)):
            try:
                return _attempt(use_tls=used_tls, trust_pasv=True)
            except FTP_ERRORS:
                pass

        raise RequestError(502, _format_ftp_error(stage, first_exc, ftp_cfg, used_tls=used_tls)) from first_exc


def _upload_ftp(cfg, storage_name, data=None, *, file_path=None, on_progress=None):
    ftp_cfg = cfg["ftp"]
    if not (ftp_cfg["host"] and ftp_cfg["username"]):
        raise RequestError(503, "远程 FTP 尚未完成配置，请在后台「上传配置 → FTP模式」补全参数")
    if not cfg["publicBaseUrl"]:
        raise RequestError(503, "使用 FTP 模式时，请先在「上传设置」填写「本地或 FTP 访问地址」")

    def _do_upload(client, _meta):
        if file_path is not None:
            if on_progress:
                on_progress(0)
            sock = getattr(client, "sock", None)
            if sock is not None and hasattr(sock, "settimeout"):
                try:
                    sock.settimeout(60)
                    client.timeout = 60
                except Exception:
                    pass
            sent = 0
            def _on_block(block):
                nonlocal sent
                sent += len(block)
                if on_progress:
                    on_progress(sent)
            with Path(file_path).open("rb") as fh:
                client.storbinary(f"STOR {storage_name}", fh, blocksize=65536, callback=_on_block)
            return True
        client.storbinary(f"STOR {storage_name}", io.BytesIO(data))
        return True

    _ftp_run_with_recovery(ftp_cfg, _do_upload)
    url = _ftp_public_url(cfg["publicBaseUrl"], ftp_cfg["rootDir"], storage_name, bool(ftp_cfg.get("appendRootDir", False)))
    return url, storage_name


def _probe_http_file(url, expected_token):
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not _is_public_http_host(parsed.hostname):
        return None, "跳过公网访问探测（非公网域名或地址）"
    req = Request(url, method="GET", headers={"User-Agent": "XunweiFeiyi-UploadCheck/1.0"})
    opener = build_opener(_NoRedirect())
    try:
        with opener.open(req, timeout=6) as resp:
            chunk = resp.read(256)
            matched = expected_token.encode("ascii") in chunk
            return (resp.status == 200 and matched), f"HTTP {resp.status}" + ("（内容校验一致）" if matched else "（响应内容不匹配）")
    except HTTPError as err:
        return False, f"HTTP {err.code}"
    except (URLError, ssl.SSLError, OSError) as err:
        return False, f"请求失败：{getattr(err, 'reason', err)}"


def test_upload_connection(data_dir, saved_cfg, body=None):
    body = body if isinstance(body, dict) else {}
    section = body.get("section") or saved_cfg.get("mode") or "local"
    if section not in ("local", "cos", "oss", "qiniu", "ftp"):
        raise RequestError(400, "不支持检测该上传模式")

    cfg = _merge_upload_settings(saved_cfg)
    if "publicBaseUrl" in body and isinstance(body["publicBaseUrl"], str):
        cfg["publicBaseUrl"] = _clean_http_url(body["publicBaseUrl"], "本地或 FTP 访问地址", require_trailing_slash=True)
    if "localDir" in body and isinstance(body["localDir"], str):
        local_dir = _clean_text_field(body["localDir"], "本地存储地址", 400)
        if local_dir and ".." in Path(local_dir).parts:
            raise RequestError(400, "本地存储地址不能包含上级目录跳转 (..)")
        cfg["localDir"] = local_dir
    if section == "ftp" and isinstance(body.get("ftp"), dict):
        src = body["ftp"]
        port = src.get("port", cfg["ftp"]["port"])
        if type(port) is not int or not 1 <= port <= 65535:
            raise RequestError(400, "FTP 端口号须为 1–65535 的整数")
        clear = bool(src.get("clearPassword", False))
        new_pwd = _clean_secret_field(src.get("password", ""), "FTP 密码", 256)
        root_dir = _clean_text_field(src.get("rootDir", cfg["ftp"]["rootDir"]), "FTP 根目录", 200)
        if root_dir and (".." in root_dir or "\\" in root_dir):
            raise RequestError(400, "FTP 根目录格式无效")
        cfg["ftp"] = {
            "host": _clean_host(src.get("host", cfg["ftp"]["host"]), "FTP 地址"),
            "port": port,
            "username": _clean_text_field(src.get("username", cfg["ftp"]["username"]), "FTP 用户名", 160),
            "password": "" if clear else (new_pwd or cfg["ftp"]["password"]),
            "rootDir": root_dir,
            "passive": bool(src.get("passive", cfg["ftp"]["passive"])),
            "useTls": bool(src.get("useTls", cfg["ftp"]["useTls"])),
            "appendRootDir": bool(src.get("appendRootDir", cfg["ftp"].get("appendRootDir", False))),
        }

    checks = []
    mode_active = saved_cfg.get("mode") == section

    if section == "local":
        uploads_dir = Path(cfg["localDir"]).resolve() if cfg["localDir"] else (Path(data_dir) / "uploads").resolve()
        probe_file = uploads_dir / f".xunwei-write-test-{uuid4().hex[:8]}.tmp"
        try:
            uploads_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
            probe_file.write_bytes(b"ok")
            probe_file.unlink(missing_ok=True)
            checks.append({"step": "本地存储目录写入", "level": "ok", "detail": f"目录可正常读写：{uploads_dir}"})
        except OSError as exc:
            checks.append({
                "step": "本地存储目录写入", "level": "error",
                "detail": f"无法写入目录 {uploads_dir}：{exc}（Linux systemd 服务默认仅允许写入数据目录，留空即可使用默认路径）",
            })
        if cfg["publicBaseUrl"] and cfg["publicBaseUrl"].startswith("http://"):
            checks.append({"step": "访问地址协议检查", "level": "warn", "detail": "当前填写的是 http:// 地址；在 HTTPS 站点中可能被浏览器拦截混合内容，建议改用 https:// 或留空使用本站 /api/uploads/。"})
        if not mode_active:
            checks.append({"step": "当前生效模式", "level": "warn", "detail": f"全站当前生效模式为「{saved_cfg.get('mode')}」，如需使用本地存储请在「上传设置」切换。"})
        ok = all(c["level"] != "error" for c in checks)
        return {"ok": ok, "section": section, "modeActive": mode_active, "summary": "本地存储检测通过" if ok else "本地存储存在写入异常", "checks": checks}

    if section in ("cos", "oss", "qiniu"):
        if section == "cos":
            c = cfg["cos"]
            missing = [n for n, v in (("AccessKey", c["accessKey"]), ("SecretKey", c["secretKey"]), ("地域节点", c["region"]), ("存储桶名称", c["bucket"])) if not v]
        elif section == "oss":
            o = cfg["oss"]
            missing = [n for n, v in (("Endpoint", o["endpoint"]), ("AccessKeyId", o["accessKeyId"]), ("AccessKeySecret", o["accessKeySecret"]), ("存储桶名称", o["bucket"])) if not v]
        else:
            q = cfg["qiniu"]
            missing = [n for n, v in (("访问域名", q["domain"]), ("AccessKey", q["accessKey"]), ("SecretKey", q["secretKey"]), ("存储桶名称", q["bucket"])) if not v]
        if missing:
            checks.append({"step": "必填参数校验", "level": "error", "detail": f"缺少必要配置：{'、'.join(missing)}"})
        else:
            checks.append({"step": "必填参数校验", "level": "ok", "detail": "必填凭据与存储桶参数已填写完整"})
        if not mode_active:
            checks.append({"step": "当前生效模式", "level": "warn", "detail": f"全站当前仍为「{saved_cfg.get('mode')}」模式，保存配置后请切换生效模式。"})
        ok = all(c["level"] != "error" for c in checks)
        return {"ok": ok, "section": section, "modeActive": mode_active, "summary": "配置参数完整" if ok else "参数尚未填写完整", "checks": checks}

    # FTP live end-to-end test
    ftp_cfg = cfg["ftp"]
    if not ftp_cfg["host"] or not ftp_cfg["username"]:
        checks.append({"step": "FTP 参数检查", "level": "error", "detail": "请先填写「FTP 地址」与「FTP 用户名」"})
        return {"ok": False, "section": "ftp", "modeActive": mode_active, "summary": "缺少必要的 FTP 地址或用户名", "checks": checks}
    if not ftp_cfg["password"]:
        checks.append({"step": "FTP 密码检查", "level": "warn", "detail": "当前未填写 FTP 密码，将尝试空密码登录"})

    probe_token = f"xunwei-ftp-ok-{uuid4().hex[:10]}"
    probe_name = f"xunwei-ftp-test-{uuid4().hex[:10]}.txt"
    suggest_append = None
    suggest_tls = False
    http_checked = False
    http_ok = True
    deleted_ok = True
    delete_note = ""

    def _do_test(client, meta):
        nonlocal suggest_append, http_checked, http_ok, deleted_ok, delete_note
        client.storbinary(f"STOR {probe_name}", io.BytesIO(probe_token.encode("ascii")))
        http_info = None
        if cfg["publicBaseUrl"]:
            primary_url = _ftp_public_url(cfg["publicBaseUrl"], ftp_cfg["rootDir"], probe_name, ftp_cfg["appendRootDir"])
            res_ok, res_msg = _probe_http_file(primary_url, probe_token)
            if res_ok is not None:
                http_checked = True
                http_ok = bool(res_ok)
                http_info = (res_ok, res_msg, primary_url)
                if not res_ok and ftp_cfg["rootDir"].strip():
                    alt_append = not ftp_cfg["appendRootDir"]
                    alt_url = _ftp_public_url(cfg["publicBaseUrl"], ftp_cfg["rootDir"], probe_name, alt_append)
                    if alt_url != primary_url:
                        alt_ok, alt_msg = _probe_http_file(alt_url, probe_token)
                        if alt_ok:
                            suggest_append = alt_append
                            http_info = (False, f"当前规则（{primary_url}）返回 {res_msg}，但{'拼接' if alt_append else '不拼接'}根目录后的地址（{alt_url}）返回 {alt_msg}", primary_url)
        try:
            client.delete(probe_name)
        except Exception as del_err:
            deleted_ok = False
            delete_note = str(del_err)
        return http_info

    try:
        http_info, meta = _ftp_run_with_recovery(ftp_cfg, _do_test)
    except RequestError as err:
        checks.append({"step": "FTP 连接与上传测试", "level": "error", "detail": err.message})
        if not cfg["publicBaseUrl"]:
            checks.append({"step": "访问地址检查", "level": "error", "detail": "尚未在「上传设置」填写「本地或 FTP 访问地址」"})
        if not mode_active:
            checks.append({"step": "当前生效模式", "level": "warn", "detail": f"当前站点上传模式仍为「{saved_cfg.get('mode')}」，尚未切换为「远程 FTP」"})
        return {"ok": False, "section": "ftp", "modeActive": mode_active, "summary": err.message, "checks": checks}

    proto_note = f"已通过 {meta['protocol']}（{'被动 PASV' if ftp_cfg['passive'] else '主动 PORT'}）连接并认证成功"
    if meta.get("autoTls"):
        suggest_tls = True
        proto_note += "（检测到服务器要求加密连接，已自动升级为 Explicit FTPS，建议勾选「启用加密传输」）"
    if meta.get("maxTls12"):
        proto_note += "（已自动兼容 TLS 1.2 数据会话复用）"
    checks.append({"step": "1. FTP 连接与登录", "level": "warn" if meta.get("autoTls") else "ok", "detail": proto_note})
    checks.append({"step": "2. FTP 目标目录", "level": "ok", "detail": f"成功进入上传目录：{meta.get('workingDir') or '/'}"})
    checks.append({
        "step": "3. 文件上传与清理权限",
        "level": "ok" if deleted_ok else "warn",
        "detail": "成功上传测试文件并已自动清理" if deleted_ok else f"上传测试文件成功，但清理临时文件 {probe_name} 失败：{delete_note}",
    })

    if not cfg["publicBaseUrl"]:
        checks.append({"step": "4. 外链访问地址", "level": "error", "detail": "尚未填写「本地或 FTP 访问地址」，实际上传将会被拦截，请补全该地址"})
    else:
        if cfg["publicBaseUrl"].startswith("http://"):
            checks.append({
                "step": "4. HTTPS 混合内容提示", "level": "warn",
                "detail": "访问地址当前为 http:// 开头；若本站以 https:// 访问，现代浏览器可能会阻止或强制升级加载 http:// 图片和视频，建议为图床域名配置 HTTPS 并改为 https://。",
            })
        if http_info is not None:
            res_ok, res_msg, _url = http_info
            if res_ok:
                checks.append({"step": "5. 外链公网访问校验", "level": "ok", "detail": f"测试文件外链访问正常：{res_msg}"})
            elif suggest_append is not None:
                action_hint = "勾选" if suggest_append else "取消勾选"
                checks.append({
                    "step": "5. 外链路径映射不匹配", "level": "error",
                    "detail": f"{res_msg}。请{action_hint}「访问地址自动拼接 FTP 根目录」后保存！",
                })
            else:
                checks.append({
                    "step": "5. 外链公网访问校验", "level": "warn",
                    "detail": f"FTP 上传本身已成功，但公网访问测试返回 {res_msg}；请确认「访问地址」域名解析与「FTP 根目录」对应的 Web 目录一致。",
                })

    if not mode_active:
        checks.append({
            "step": "6. 全站生效模式检查", "level": "warn",
            "detail": f"全站当前生效的上传模式仍是「{saved_cfg.get('mode')}」，不是「ftp」；测试通过后请点击「保存并启用 FTP 模式」生效。",
        })

    ok = all(c["level"] != "error" for c in checks)
    summary = (
        "FTP 连接、目录与上传全链路检测通过！"
        if ok and mode_active and (not http_checked or http_ok)
        else ("FTP 上传通道正常，但请留意下方提示项" if ok else "检测到配置或外链映射问题，请按下方提示修正")
    )
    return {
        "ok": ok,
        "section": "ftp",
        "protocol": meta.get("protocol", ""),
        "workingDir": meta.get("workingDir", ""),
        "modeActive": mode_active,
        "suggestAppendRootDir": suggest_append,
        "suggestTls": suggest_tls,
        "summary": summary,
        "checks": checks,
    }


def upload_url(row):
    remote = row["remote_url"] if "remote_url" in row.keys() else ""
    if remote:
        return remote
    return f"/api/uploads/{row['id']}.{row['ext']}"


def upload_payload(row, *, include_uploader=False):
    payload = {
        "id": row["id"],
        "filename": row["filename"],
        "category": row["category"],
        "mime": row["mime"],
        "ext": row["ext"],
        "size": row["size"],
        "url": upload_url(row),
        "storageMode": row["storage_mode"] if "storage_mode" in row.keys() else "local",
        "createdAt": row["created_at"],
    }
    if include_uploader and "username" in row.keys():
        payload["uploader"] = row["nickname"] or row["username"]
    return payload


def prepare_upload(db, user, filename, data, *, allowed_categories=None):
    cfg = upload_settings(db, include_secrets=True)
    raw_ext = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    if raw_ext not in ALLOWED_UPLOADS:
        raise RequestError(400, f"不支持的文件格式 .{raw_ext or '未知'}；支持常见图片、视频、音频和办公文档")
    category, mime, _default_max = ALLOWED_UPLOADS[raw_ext]
    if category not in UPLOAD_TYPE_LIMITS.get(cfg["typeLimit"], UPLOAD_TYPE_LIMITS["all"]):
        raise RequestError(400, "当前站点的上传类型限制不允许上传此类型文件")
    if allowed_categories and category not in allowed_categories:
        raise RequestError(400, "当前入口不支持此类文件类型")
    max_mb = cfg["maxImageMb"] if category == "image" else (cfg["maxMediaMb"] if category in ("video", "audio") else cfg["maxOtherMb"])
    max_size = max_mb * 1024 * 1024
    if len(data) > max_size:
        raise RequestError(413, f"文件大小超出限制（当前允许最大 {max_mb} MB）")
    if not _validate_magic(raw_ext, data):
        raise RequestError(400, "文件内容与扩展名不匹配或文件已损坏")
    if user["role"] != "admin":
        count = db.execute("SELECT COUNT(*) FROM uploaded_files WHERE uploader=?", (user["id"],)).fetchone()[0]
        if count >= 200:
            raise RequestError(409, "单个账号最多保留 200 个上传文件，请先清理旧文件")

    file_id = str(uuid4())
    storage_ext = "jpg" if raw_ext == "jpeg" else raw_ext
    storage_name = f"{file_id}.{storage_ext}"
    return {
        "cfg": cfg,
        "file_id": file_id,
        "clean_name": _clean_display_name(filename, storage_ext),
        "category": category,
        "mime": mime,
        "storage_ext": storage_ext,
        "storage_name": storage_name,
        "size": len(data),
        "digest": sha256(data).hexdigest(),
    }


def store_upload_bytes(data_dir, plan, data):
    cfg = plan["cfg"]
    mode = cfg["mode"]
    file_id = plan["file_id"]
    storage_name = plan["storage_name"]
    mime = plan["mime"]
    remote_url = ""
    storage_dir_text = ""
    saved_target = None

    if mode == "local":
        uploads_dir = Path(cfg["localDir"]).resolve() if cfg["localDir"] else (Path(data_dir) / "uploads").resolve()
        try:
            uploads_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        except OSError as cause:
            raise RequestError(503, f"无法创建本地存储目录：{cause}") from cause
        target = (uploads_dir / storage_name).resolve()
        if not target.is_relative_to(uploads_dir):
            raise RequestError(400, "文件路径无效")
        tmp = uploads_dir / f".{file_id}.tmp"
        try:
            tmp.write_bytes(data)
            tmp.replace(target)
        except OSError as cause:
            tmp.unlink(missing_ok=True)
            raise RequestError(503, "保存上传文件失败，请稍后重试") from cause
        saved_target = target
        storage_dir_text = str(uploads_dir) if cfg["localDir"] else ""
        if cfg["publicBaseUrl"]:
            remote_url = f"{cfg['publicBaseUrl'].rstrip('/')}/{storage_name}"
    elif mode == "cos":
        remote_url, storage_name = _upload_cos(cfg, storage_name, mime, data)
    elif mode == "oss":
        remote_url, storage_name = _upload_oss(cfg, storage_name, mime, data)
    elif mode == "qiniu":
        remote_url, storage_name = _upload_qiniu(cfg, storage_name, mime, data)
    elif mode == "ftp":
        remote_url, storage_name = _upload_ftp(cfg, storage_name, data)
    else:
        raise RequestError(400, "不支持的上传模式")

    return {
        "mode": mode,
        "storage_name": storage_name,
        "remote_url": remote_url,
        "storage_dir_text": storage_dir_text,
        "saved_target": saved_target,
    }


def record_upload(db, user, plan, stored):
    stamp = now_text()
    try:
        db.execute(
            """INSERT INTO uploaded_files
               (id, uploader, filename, category, mime, ext, size, storage_name, sha256, created_at, storage_mode, remote_url, storage_dir)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (plan["file_id"], user["id"], plan["clean_name"], plan["category"], plan["mime"], plan["storage_ext"],
             plan["size"], stored["storage_name"], plan["digest"], stamp, stored["mode"],
             stored["remote_url"], stored["storage_dir_text"]),
        )
    except Exception:
        if stored.get("saved_target"):
            stored["saved_target"].unlink(missing_ok=True)
        raise
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (plan["file_id"],)).fetchone()
    return upload_payload(row)


def save_upload(db, data_dir, user, filename, data, *, allowed_categories=None):
    plan = prepare_upload(db, user, filename, data, allowed_categories=allowed_categories)
    stored = store_upload_bytes(data_dir, plan, data)
    return record_upload(db, user, plan, stored)


CHUNK_SESSION_ID = re.compile(r"[0-9a-f]{32}")
CHUNK_DEFAULT_SIZE = 2 * 1024 * 1024
CHUNK_MAX_SIZE = 8 * 1024 * 1024
_CHUNK_WRITE_LOCK = threading.Lock()
_UPLOAD_JOBS_LOCK = threading.Lock()
_UPLOAD_JOBS = {}


def _chunks_dir(data_dir):
    cdir = (Path(data_dir) / "uploads" / ".chunks").resolve()
    cdir.mkdir(mode=0o700, parents=True, exist_ok=True)
    return cdir


def _prune_stale_chunks(cdir):
    now = time.time()
    try:
        for entry in cdir.iterdir():
            try:
                if now - entry.stat().st_mtime > 7200:
                    entry.unlink(missing_ok=True)
            except OSError:
                pass
    except OSError:
        pass
    with _UPLOAD_JOBS_LOCK:
        stale = [k for k, v in _UPLOAD_JOBS.items() if now - v.get("updatedAt", 0) > 3600]
        for k in stale:
            _UPLOAD_JOBS.pop(k, None)


def _job_snapshot(job):
    return {
        "uploadId": job["uploadId"],
        "status": job["status"],
        "mode": job["mode"],
        "transferred": job["transferred"],
        "total": job["total"],
        "percent": job["percent"],
        "file": job["file"],
        "error": job["error"],
    }


def _store_upload_file(data_dir, plan, part_path, *, on_progress=None):
    cfg = plan["cfg"]
    mode = cfg["mode"]
    storage_name = plan["storage_name"]
    mime = plan["mime"]
    remote_url = ""
    storage_dir_text = ""
    saved_target = None

    if mode == "local":
        uploads_dir = Path(cfg["localDir"]).resolve() if cfg["localDir"] else (Path(data_dir) / "uploads").resolve()
        try:
            uploads_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        except OSError as cause:
            raise RequestError(503, f"无法创建本地存储目录：{cause}") from cause
        target = (uploads_dir / storage_name).resolve()
        if not target.is_relative_to(uploads_dir):
            raise RequestError(400, "文件路径无效")
        try:
            shutil.move(str(part_path), str(target))
        except OSError as cause:
            raise RequestError(503, "保存上传文件失败，请稍后重试") from cause
        saved_target = target
        storage_dir_text = str(uploads_dir) if cfg["localDir"] else ""
        if cfg["publicBaseUrl"]:
            remote_url = f"{cfg['publicBaseUrl'].rstrip('/')}/{storage_name}"
        if on_progress:
            on_progress(plan["size"])
    elif mode == "ftp":
        remote_url, storage_name = _upload_ftp(cfg, storage_name, file_path=part_path, on_progress=on_progress)
    elif mode == "cos":
        if on_progress:
            on_progress(max(1, plan["size"] // 5))
        remote_url, storage_name = _upload_cos(cfg, storage_name, mime, Path(part_path).read_bytes())
        if on_progress:
            on_progress(plan["size"])
    elif mode == "oss":
        if on_progress:
            on_progress(max(1, plan["size"] // 5))
        remote_url, storage_name = _upload_oss(cfg, storage_name, mime, Path(part_path).read_bytes())
        if on_progress:
            on_progress(plan["size"])
    elif mode == "qiniu":
        if on_progress:
            on_progress(max(1, plan["size"] // 5))
        remote_url, storage_name = _upload_qiniu(cfg, storage_name, mime, Path(part_path).read_bytes())
        if on_progress:
            on_progress(plan["size"])
    else:
        raise RequestError(400, "不支持的上传模式")

    return {
        "mode": mode,
        "storage_name": storage_name,
        "remote_url": remote_url,
        "storage_dir_text": storage_dir_text,
        "saved_target": saved_target,
    }


def init_chunked_upload(db, data_dir, user, body, *, allowed_categories=None):
    if not isinstance(body, dict):
        raise RequestError(400, "上传初始化参数无效")
    filename = body.get("filename")
    size = body.get("size")
    if not isinstance(filename, str) or not filename.strip() or len(filename) > 300:
        raise RequestError(400, "文件名无效")
    if type(size) is not int or size <= 0:
        raise RequestError(400, "上传文件大小无效")

    cfg = upload_settings(db, include_secrets=True)
    raw_ext = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    if raw_ext not in ALLOWED_UPLOADS:
        raise RequestError(400, f"不支持的文件格式 .{raw_ext or '未知'}；支持常见图片、视频、音频和办公文档")
    category, mime, _default_max = ALLOWED_UPLOADS[raw_ext]
    if category not in UPLOAD_TYPE_LIMITS.get(cfg["typeLimit"], UPLOAD_TYPE_LIMITS["all"]):
        raise RequestError(400, "当前站点的上传类型限制不允许上传此类型文件")
    if allowed_categories and category not in allowed_categories:
        raise RequestError(400, "当前入口不支持此类文件类型")
    max_mb = cfg["maxImageMb"] if category == "image" else (cfg["maxMediaMb"] if category in ("video", "audio") else cfg["maxOtherMb"])
    max_size = max_mb * 1024 * 1024
    if size > max_size:
        raise RequestError(413, f"文件大小超出限制（当前允许最大 {max_mb} MB）")
    if user["role"] != "admin":
        count = db.execute("SELECT COUNT(*) FROM uploaded_files WHERE uploader=?", (user["id"],)).fetchone()[0]
        if count >= 200:
            raise RequestError(409, "单个账号最多保留 200 个上传文件，请先清理旧文件")

    cdir = _chunks_dir(data_dir)
    _prune_stale_chunks(cdir)
    upload_id = uuid4().hex
    storage_ext = "jpg" if raw_ext == "jpeg" else raw_ext
    meta = {
        "uploadId": upload_id,
        "uploader": user["id"],
        "filename": filename,
        "rawExt": raw_ext,
        "category": category,
        "mime": mime,
        "storageExt": storage_ext,
        "size": size,
        "received": 0,
        "createdAt": time.time(),
    }
    part_path = cdir / f"{upload_id}.part"
    meta_path = cdir / f"{upload_id}.meta"
    try:
        part_path.write_bytes(b"")
        meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    except OSError as cause:
        part_path.unlink(missing_ok=True)
        meta_path.unlink(missing_ok=True)
        raise RequestError(503, f"初始化分片上传失败：{cause}") from cause
    return {"uploadId": upload_id, "chunkSize": CHUNK_DEFAULT_SIZE, "maxBytes": max_size}


def append_upload_chunk(data_dir, user, upload_id, offset, chunk_bytes):
    if not CHUNK_SESSION_ID.fullmatch(upload_id or ""):
        raise RequestError(404, "上传任务不存在或已过期，请重新上传")
    if not chunk_bytes or len(chunk_bytes) > CHUNK_MAX_SIZE:
        raise RequestError(400, "分片大小无效")
    if type(offset) is not int or offset < 0:
        raise RequestError(400, "分片偏移量无效")

    cdir = _chunks_dir(data_dir)
    part_path = cdir / f"{upload_id}.part"
    meta_path = cdir / f"{upload_id}.meta"
    with _CHUNK_WRITE_LOCK:
        if not meta_path.is_file() or not part_path.is_file():
            raise RequestError(404, "上传任务不存在或已过期，请重新上传")
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise RequestError(404, "上传任务已损坏，请重新上传") from None
        if meta.get("uploader") != user["id"]:
            raise RequestError(403, "无权写入此上传任务")
        total = int(meta["size"])
        received = int(meta["received"])
        if offset > received:
            raise RequestError(409, "分片顺序不一致，请重试上传")
        end_pos = offset + len(chunk_bytes)
        if end_pos > total:
            raise RequestError(413, "上传字节数超出声明的文件大小")
        try:
            with part_path.open("r+b") as fh:
                fh.seek(offset)
                fh.write(chunk_bytes)
            if end_pos > received:
                meta["received"] = end_pos
                tmp_meta = cdir / f"{upload_id}.meta.tmp"
                tmp_meta.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
                tmp_meta.replace(meta_path)
        except OSError as cause:
            raise RequestError(503, f"写入上传分片失败：{cause}") from cause
        return {"uploadId": upload_id, "received": meta["received"], "total": total}


def complete_chunked_upload(db_factory, data_dir, user, upload_id):
    if not CHUNK_SESSION_ID.fullmatch(upload_id or ""):
        raise RequestError(404, "上传任务不存在或已过期，请重新上传")
    cdir = _chunks_dir(data_dir)
    part_path = cdir / f"{upload_id}.part"
    meta_path = cdir / f"{upload_id}.meta"
    with _CHUNK_WRITE_LOCK:
        if not meta_path.is_file() or not part_path.is_file():
            raise RequestError(404, "上传任务不存在或已过期，请重新上传")
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise RequestError(404, "上传任务已损坏，请重新上传") from None
        if meta.get("uploader") != user["id"]:
            raise RequestError(403, "无权完成此上传任务")
        total = int(meta["size"])
        if int(meta["received"]) != total or part_path.stat().st_size != total:
            raise RequestError(400, "文件分片尚未上传完整，请重试")
        meta_path.unlink(missing_ok=True)

    try:
        with part_path.open("rb") as fh:
            head = fh.read(4096)
        if not _validate_magic(meta["rawExt"], head):
            part_path.unlink(missing_ok=True)
            raise RequestError(400, "文件内容与扩展名不匹配或文件已损坏")
        hasher = sha256()
        with part_path.open("rb") as fh:
            while True:
                blk = fh.read(65536)
                if not blk:
                    break
                hasher.update(blk)
        digest = hasher.hexdigest()
    except RequestError:
        raise
    except OSError as cause:
        part_path.unlink(missing_ok=True)
        raise RequestError(503, f"读取临时上传文件失败：{cause}") from cause

    with db_factory() as db:
        db.execute("BEGIN")
        cfg = upload_settings(db, include_secrets=True)
        if meta["category"] not in UPLOAD_TYPE_LIMITS.get(cfg["typeLimit"], UPLOAD_TYPE_LIMITS["all"]):
            part_path.unlink(missing_ok=True)
            raise RequestError(400, "当前站点的上传类型限制不允许上传此类型文件")
        if user["role"] != "admin":
            count = db.execute("SELECT COUNT(*) FROM uploaded_files WHERE uploader=?", (user["id"],)).fetchone()[0]
            if count >= 200:
                part_path.unlink(missing_ok=True)
                raise RequestError(409, "单个账号最多保留 200 个上传文件，请先清理旧文件")

    file_id = str(uuid4())
    storage_ext = meta["storageExt"]
    storage_name = f"{file_id}.{storage_ext}"
    plan = {
        "cfg": cfg,
        "file_id": file_id,
        "clean_name": _clean_display_name(meta["filename"], storage_ext),
        "category": meta["category"],
        "mime": meta["mime"],
        "storage_ext": storage_ext,
        "storage_name": storage_name,
        "size": total,
        "digest": digest,
    }
    mode = cfg["mode"]

    if mode == "local":
        try:
            stored = _store_upload_file(data_dir, plan, part_path)
            with db_factory() as wdb:
                wdb.execute("BEGIN IMMEDIATE")
                payload = record_upload(wdb, user, plan, stored)
            return 201, {**payload, "status": "done", "file": payload}
        except Exception:
            part_path.unlink(missing_ok=True)
            raise

    user_copy = {"id": user["id"], "role": user["role"]}
    job = {
        "uploadId": upload_id,
        "uploader": user_copy["id"],
        "status": "transferring",
        "mode": mode,
        "transferred": 0,
        "total": total,
        "percent": 0,
        "file": None,
        "error": "",
        "updatedAt": time.time(),
    }
    with _UPLOAD_JOBS_LOCK:
        _UPLOAD_JOBS[upload_id] = job
        snap = _job_snapshot(job)

    def _on_progress(transferred_bytes):
        pct = min(99, int((transferred_bytes / total) * 100)) if total > 0 else 99
        with _UPLOAD_JOBS_LOCK:
            cur_job = _UPLOAD_JOBS.get(upload_id)
            if cur_job:
                cur_job["transferred"] = min(total, int(transferred_bytes))
                cur_job["percent"] = max(0, pct)
                cur_job["updatedAt"] = time.time()

    def _worker():
        try:
            stored = _store_upload_file(data_dir, plan, part_path, on_progress=_on_progress)
            with db_factory() as wdb:
                wdb.execute("BEGIN IMMEDIATE")
                payload = record_upload(wdb, user_copy, plan, stored)
            with _UPLOAD_JOBS_LOCK:
                cur_job = _UPLOAD_JOBS.get(upload_id)
                if cur_job:
                    cur_job["status"] = "done"
                    cur_job["transferred"] = total
                    cur_job["percent"] = 100
                    cur_job["file"] = payload
                    cur_job["updatedAt"] = time.time()
        except RequestError as err:
            with _UPLOAD_JOBS_LOCK:
                cur_job = _UPLOAD_JOBS.get(upload_id)
                if cur_job:
                    cur_job["status"] = "error"
                    cur_job["error"] = err.message
                    cur_job["updatedAt"] = time.time()
        except Exception as err:
            with _UPLOAD_JOBS_LOCK:
                cur_job = _UPLOAD_JOBS.get(upload_id)
                if cur_job:
                    cur_job["status"] = "error"
                    cur_job["error"] = f"远程转存失败：{err}"
                    cur_job["updatedAt"] = time.time()
        finally:
            part_path.unlink(missing_ok=True)

    threading.Thread(target=_worker, name=f"upload-{upload_id[:8]}", daemon=True).start()
    return 202, snap


def get_upload_job_status(user, upload_id):
    if not CHUNK_SESSION_ID.fullmatch(upload_id or ""):
        raise RequestError(404, "找不到此上传任务")
    with _UPLOAD_JOBS_LOCK:
        job = _UPLOAD_JOBS.get(upload_id)
        if job is None:
            raise RequestError(404, "上传任务不存在或已过期")
        if job["uploader"] != user["id"] and user["role"] != "admin":
            raise RequestError(403, "无权查看此上传任务")
        return _job_snapshot(job)


def abort_chunked_upload(data_dir, user, upload_id):
    if not CHUNK_SESSION_ID.fullmatch(upload_id or ""):
        return {"ok": True}
    cdir = _chunks_dir(data_dir)
    part_path = cdir / f"{upload_id}.part"
    meta_path = cdir / f"{upload_id}.meta"
    with _CHUNK_WRITE_LOCK:
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                if meta.get("uploader") != user["id"] and user["role"] != "admin":
                    raise RequestError(403, "无权取消此上传任务")
            except (OSError, ValueError):
                pass
            meta_path.unlink(missing_ok=True)
            part_path.unlink(missing_ok=True)
    return {"ok": True}


def get_upload(db, data_dir, file_id):
    if not UPLOAD_ID.fullmatch(file_id):
        raise RequestError(404, "找不到这个文件")
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (file_id,)).fetchone()
    if row is None:
        raise RequestError(404, "找不到这个文件")
    if row["storage_mode"] != "local":
        raise RequestError(404, "该文件保存在远程存储服务中")
    uploads_dir = Path(row["storage_dir"]).resolve() if row["storage_dir"] else (Path(data_dir) / "uploads").resolve()
    file_path = (uploads_dir / row["storage_name"]).resolve()
    if not file_path.is_file() or not file_path.is_relative_to(uploads_dir):
        raise RequestError(404, "文件已不存在")
    return row, file_path


def list_uploads(db, page, *, q="", category="", uploader=None, admin=False):
    constraints, params = [], []
    if uploader is not None:
        constraints.append("f.uploader=?")
        params.append(uploader)
    if category:
        if category not in ("image", "video", "audio", "document"):
            raise RequestError(400, "文件分类无效")
        constraints.append("f.category=?")
        params.append(category)
    term = (q or "").strip().lower()[:100]
    if term:
        if admin:
            constraints.append("(instr(lower(f.filename), ?)>0 OR instr(lower(u.username), ?)>0 OR instr(lower(u.nickname), ?)>0)")
            params.extend([term, term, term])
        else:
            constraints.append("instr(lower(f.filename), ?)>0")
            params.append(term)
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT f.*, u.username, u.nickname FROM uploaded_files f
            JOIN users u ON f.uploader=u.id
            WHERE {where}
            ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    result = {
        "rows": [upload_payload(r, include_uploader=admin) for r in rows[:PAGE_SIZE]],
        "page": page,
        "more": len(rows) > PAGE_SIZE,
    }
    if admin:
        stats = db.execute(
            "SELECT COUNT(*) AS total, COALESCE(SUM(size), 0) AS totalBytes FROM uploaded_files"
        ).fetchone()
        by_cat = {
            r["category"]: r["cnt"]
            for r in db.execute("SELECT category, COUNT(*) AS cnt FROM uploaded_files GROUP BY category")
        }
        result["stats"] = {
            "total": stats["total"],
            "totalBytes": stats["totalBytes"],
            "image": by_cat.get("image", 0),
            "video": by_cat.get("video", 0),
            "audio": by_cat.get("audio", 0),
            "document": by_cat.get("document", 0),
        }
    return result


def delete_upload(db, data_dir, file_id, user):
    if not UPLOAD_ID.fullmatch(file_id):
        raise RequestError(404, "找不到这个文件")
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (file_id,)).fetchone()
    if row is None:
        raise RequestError(404, "找不到这个文件")
    if user["role"] != "admin" and row["uploader"] != user["id"]:
        raise RequestError(403, "无权删除此文件")
    db.execute("DELETE FROM uploaded_files WHERE id=?", (file_id,))
    if row["storage_mode"] == "local":
        uploads_dir = Path(row["storage_dir"]).resolve() if row["storage_dir"] else (Path(data_dir) / "uploads").resolve()
        file_path = (uploads_dir / row["storage_name"]).resolve()
        if file_path.is_relative_to(uploads_dir):
            file_path.unlink(missing_ok=True)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Document Importer (.docx / .md / .txt -> Markdown)
# ---------------------------------------------------------------------------

W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _decode_text_bytes(data):
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise RequestError(400, "无法识别该文本文档的字符编码，请另存为 UTF-8 后重试")


def _extract_docx_markdown(data):
    if len(data) > 10 * 1024 * 1024:
        raise RequestError(413, "导入文档不能超过 10 MB")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise RequestError(400, "无法读取该 DOCX 文件，请确认未加密且格式有效") from None
    with zf:
        if "word/document.xml" not in zf.namelist():
            raise RequestError(400, "DOCX 文件缺少正文内容")
        info = zf.getinfo("word/document.xml")
        if info.file_size > 15 * 1024 * 1024:
            raise RequestError(413, "文档正文过大，请拆分后导入")
        xml_bytes = zf.read(info)
        rels = {}
        if "word/_rels/document.xml.rels" in zf.namelist():
            rel_info = zf.getinfo("word/_rels/document.xml.rels")
            if rel_info.file_size <= 2 * 1024 * 1024:
                try:
                    rel_root = ET.fromstring(zf.read(rel_info))
                    for rel in rel_root:
                        rid = rel.attrib.get("Id")
                        target = rel.attrib.get("Target", "")
                        if rid and target.startswith(("http://", "https://")):
                            rels[rid] = target
                except ET.ParseError:
                    pass
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        raise RequestError(400, "DOCX 文档结构解析失败") from None

    body = root.find(f"{W_NS}body")
    if body is None:
        return ""

    def run_text(run):
        chunks = []
        for child in run:
            if child.tag == f"{W_NS}t" and child.text:
                chunks.append(child.text)
            elif child.tag == f"{W_NS}tab":
                chunks.append("    ")
            elif child.tag == f"{W_NS}br":
                chunks.append("\n")
        text = "".join(chunks)
        if not text:
            return ""
        rpr = run.find(f"{W_NS}rPr")
        if rpr is not None:
            bold = rpr.find(f"{W_NS}b")
            italic = rpr.find(f"{W_NS}i")
            is_bold = bold is not None and bold.attrib.get(f"{W_NS}val", "1") not in ("0", "false")
            is_italic = italic is not None and italic.attrib.get(f"{W_NS}val", "1") not in ("0", "false")
            stripped = text.strip()
            if stripped:
                lead = text[:len(text) - len(text.lstrip())]
                trail = text[len(text.rstrip()):]
                inner = stripped
                if is_bold and is_italic:
                    inner = f"***{inner}***"
                elif is_bold:
                    inner = f"**{inner}**"
                elif is_italic:
                    inner = f"*{inner}*"
                text = f"{lead}{inner}{trail}"
        return text

    def para_text(p):
        parts = []
        for child in p:
            if child.tag == f"{W_NS}r":
                parts.append(run_text(child))
            elif child.tag == f"{W_NS}hyperlink":
                link_inner = "".join(run_text(r) for r in child.findall(f"{W_NS}r")).strip()
                rid = child.attrib.get(f"{R_NS}id", "")
                href = rels.get(rid, "")
                if link_inner and href:
                    parts.append(f"[{link_inner}]({href})")
                elif link_inner:
                    parts.append(link_inner)
        return "".join(parts).strip()

    lines = []
    for elem in body:
        if elem.tag == f"{W_NS}p":
            content = para_text(elem)
            if not content:
                continue
            ppr = elem.find(f"{W_NS}pPr")
            style = ""
            is_list = False
            if ppr is not None:
                pstyle = ppr.find(f"{W_NS}pStyle")
                if pstyle is not None:
                    style = (pstyle.attrib.get(f"{W_NS}val") or "").lower()
                if ppr.find(f"{W_NS}numPr") is not None:
                    is_list = True
            if style in ("heading1", "1", "title") or style.startswith("heading 1"):
                lines.append(f"# {content.replace('**', '')}")
            elif style in ("heading2", "2", "subtitle") or style.startswith(("heading 2", "heading3", "heading 3")):
                lines.append(f"## {content.replace('**', '')}")
            elif "quote" in style:
                lines.append(f"> {content}")
            elif is_list:
                lines.append(f"- {content}")
            else:
                lines.append(content)
        elif elem.tag == f"{W_NS}tbl":
            rows = []
            for tr in elem.findall(f"{W_NS}tr"):
                cells = []
                for tc in tr.findall(f"{W_NS}tc"):
                    cell_text = " ".join(para_text(p) for p in tc.findall(f"{W_NS}p")).strip()
                    cells.append(cell_text.replace("|", "\\|").replace("\n", " "))
                if cells:
                    rows.append(cells)
            if rows:
                cols = max(len(r) for r in rows)
                norm = [r + [""] * (cols - len(r)) for r in rows]
                table_lines = [
                    "| " + " | ".join(norm[0]) + " |",
                    "| " + " | ".join(["---"] * cols) + " |",
                    *("| " + " | ".join(r) + " |" for r in norm[1:]),
                ]
                lines.append("\n".join(table_lines))
    return "\n\n".join(lines)[:90_000]


def import_document(filename, data):
    ext = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    if ext not in ("md", "markdown", "txt", "docx"):
        raise RequestError(400, "文档导入支持 .docx、.md 和 .txt 格式")
    if not data:
        raise RequestError(400, "导入文档为空")
    if len(data) > 10 * 1024 * 1024:
        raise RequestError(413, "导入文档不能超过 10 MB")
    if ext == "docx":
        content = _extract_docx_markdown(data)
    else:
        content = _decode_text_bytes(data).replace("\x00", "")[:90_000]
    return {"filename": _clean_display_name(filename, ext), "format": ext, "markdown": content}


# ---------------------------------------------------------------------------
# Danmaku Settings, Pool, Submission, Reporting & Admin Backend
# ---------------------------------------------------------------------------

def _merge_danmaku_settings(saved):
    merged = {**DEFAULT_DANMAKU_SETTINGS, "ads": {**DEFAULT_DANMAKU_SETTINGS["ads"]}}
    if isinstance(saved, dict):
        for key in ("danmuon", "requireLogin", "color", "logo", "waittime", "sendtime", "dmrule", "pbgjz"):
            if key in saved:
                merged[key] = saved[key]
        if isinstance(saved.get("ads"), dict):
            for key in merged["ads"]:
                if key in saved["ads"]:
                    merged["ads"][key] = saved["ads"][key]
    return merged


def danmaku_settings(db):
    row = db.execute("SELECT data FROM danmaku_settings WHERE id=1").fetchone()
    if row is None:
        return _merge_danmaku_settings({})
    try:
        return _merge_danmaku_settings(json.loads(row["data"]))
    except ValueError:
        return _merge_danmaku_settings({})


def save_danmaku_settings(db, body):
    if not isinstance(body, dict):
        raise RequestError(400, "配置参数无效")
    if body.get("reset") is True:
        settings = _merge_danmaku_settings({})
        db.execute(
            """INSERT INTO danmaku_settings (id, data, updated_at) VALUES (1, ?, ?)
               ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
            (json.dumps(settings, ensure_ascii=False), now_text()),
        )
        return settings
    current = danmaku_settings(db)
    danmuon = body.get("danmuon", current["danmuon"])
    require_login = body.get("requireLogin", current["requireLogin"])
    if not isinstance(danmuon, bool) or not isinstance(require_login, bool):
        raise RequestError(400, "开关项必须为布尔值")
    color = str(body.get("color", current["color"])).strip()
    if not HEX_COLOR.fullmatch(color):
        raise RequestError(400, "主题颜色请使用十六进制色值，例如 #00a1d6")
    logo = safe_media_url(body.get("logo", current["logo"]), allow_empty=True, label="播放器 LOGO 地址")
    dmrule = safe_media_url(body.get("dmrule", current["dmrule"]), allow_empty=True, label="弹幕礼仪链接")
    waittime = body.get("waittime", current["waittime"])
    sendtime = body.get("sendtime", current["sendtime"])
    if type(waittime) is not int or not 0 <= waittime <= 30:
        raise RequestError(400, "加载等待时间须为 0–30 的整数（秒）")
    if type(sendtime) is not int or not 0 <= sendtime <= 120:
        raise RequestError(400, "弹幕发送间隔须为 0–120 的整数（秒）")
    pbgjz = body.get("pbgjz", current["pbgjz"])
    if not isinstance(pbgjz, str) or len(pbgjz) > 2000 or "\x00" in pbgjz:
        raise RequestError(400, "禁用关键字最多 2000 个字符")
    pbgjz = ",".join(part.strip() for part in pbgjz.replace("，", ",").split(",") if part.strip())

    raw_ads = body.get("ads", current["ads"])
    if not isinstance(raw_ads, dict):
        raise RequestError(400, "贴片广告设置格式无效")
    ads_cur = current["ads"]
    ads_state = raw_ads.get("state", ads_cur["state"])
    pause_state = raw_ads.get("pauseState", ads_cur["pauseState"])
    if not isinstance(ads_state, bool) or not isinstance(pause_state, bool):
        raise RequestError(400, "贴片开关必须为布尔值")
    ads_type = raw_ads.get("type", ads_cur["type"])
    if ads_type not in ("pic", "vod"):
        raise RequestError(400, "贴片类型须为图片或视频")
    pic_time = raw_ads.get("picTime", ads_cur["picTime"])
    if type(pic_time) is not int or not 1 <= pic_time <= 30:
        raise RequestError(400, "图片贴片时长须为 1–30 秒")
    ads = {
        "state": ads_state,
        "type": ads_type,
        "picTime": pic_time,
        "picImg": safe_media_url(raw_ads.get("picImg", ads_cur["picImg"]), allow_empty=True, label="图片贴片地址"),
        "picLink": safe_media_url(raw_ads.get("picLink", ads_cur["picLink"]), allow_empty=True, label="图片贴片跳转链接"),
        "vodUrl": safe_media_url(raw_ads.get("vodUrl", ads_cur["vodUrl"]), allow_empty=True, label="视频贴片地址"),
        "vodLink": safe_media_url(raw_ads.get("vodLink", ads_cur["vodLink"]), allow_empty=True, label="视频贴片跳转链接"),
        "pauseState": pause_state,
        "pausePic": safe_media_url(raw_ads.get("pausePic", ads_cur["pausePic"]), allow_empty=True, label="暂停图片地址"),
        "pauseLink": safe_media_url(raw_ads.get("pauseLink", ads_cur["pauseLink"]), allow_empty=True, label="暂停图片跳转链接"),
    }
    settings = {
        "danmuon": danmuon,
        "requireLogin": require_login,
        "color": color,
        "logo": logo,
        "waittime": waittime,
        "sendtime": sendtime,
        "dmrule": dmrule,
        "pbgjz": pbgjz,
        "ads": ads,
    }
    db.execute(
        """INSERT INTO danmaku_settings (id, data, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
        (json.dumps(settings, ensure_ascii=False), now_text()),
    )
    return settings


def _blocked_words(settings):
    raw = settings.get("pbgjz", "")
    return [w.strip().lower() for w in raw.replace("，", ",").split(",") if w.strip()]


def _danmaku_row(row, *, include_ip=False):
    item = {
        "id": row["id"],
        "poolId": row["pool_id"],
        "time": round(float(row["videotime"]), 2),
        "type": row["type"],
        "color": row["color"],
        "size": row["size"],
        "text": row["text"],
        "author": row["author"],
        "createdAt": row["created_at"],
    }
    if include_ip:
        item["ip"] = row["ip"]
    return item


def _validate_pool_id(pool_id):
    if not isinstance(pool_id, str) or not POOL_ID.fullmatch(pool_id):
        raise RequestError(400, "弹幕池标识无效")
    return pool_id


def _validate_color(value):
    cleaned = str(value or "#ffffff").strip()
    if HEX_COLOR.fullmatch(cleaned) or RGB_COLOR.fullmatch(cleaned):
        return cleaned
    raise RequestError(400, "弹幕颜色格式无效")


def list_pool_danmaku(db, pool_id):
    pool_id = _validate_pool_id(pool_id)
    rows = db.execute(
        """SELECT id, pool_id, videotime, type, color, size, text, author, created_at
           FROM danmaku_items WHERE pool_id=? ORDER BY videotime ASC, id ASC LIMIT 3000""",
        (pool_id,),
    ).fetchall()
    return {
        "poolId": pool_id,
        "total": len(rows),
        "items": [_danmaku_row(r) for r in rows],
    }


def add_danmaku(db, body, user, ip):
    settings = danmaku_settings(db)
    if not settings["danmuon"]:
        raise RequestError(403, "弹幕功能已由管理员暂时关闭")
    if settings["requireLogin"] and user is None:
        raise RequestError(401, "请登录后再发送弹幕")
    pool_id = _validate_pool_id(body.get("poolId"))
    text = body.get("text")
    if not isinstance(text, str) or "\x00" in text:
        raise RequestError(400, "请输入弹幕内容")
    text = " ".join(text.split())
    if not 1 <= len(text) <= 120:
        raise RequestError(400, "弹幕内容须为 1–120 个字符")
    lower_text = text.lower()
    for word in _blocked_words(settings):
        if word and word in lower_text:
            raise RequestError(400, "弹幕包含被禁用的词语，请规范用语后再发送")
    dm_type = body.get("type", "right")
    if dm_type not in ALLOWED_TYPES:
        raise RequestError(400, "弹幕模式无效")
    color = _validate_color(body.get("color", "#ffffff"))
    size = str(body.get("size", "22px")).strip()
    if size not in ALLOWED_SIZES:
        size = "22px"
    videotime = body.get("time", 0)
    if type(videotime) not in (int, float) or not 0 <= float(videotime) <= 86400:
        raise RequestError(400, "视频时间点无效")
    now = time.time()
    interval = settings["sendtime"]
    if interval > 0 and (user is None or user["role"] != "admin"):
        prev = db.execute("SELECT last_sent FROM danmaku_rate_limits WHERE ip=?", (ip,)).fetchone()
        if prev is not None and now - prev["last_sent"] < interval:
            wait = max(1, int(interval - (now - prev["last_sent"]) + 0.99))
            raise RequestError(429, f"发送太快了，请 {wait} 秒后再试")
        db.execute(
            """INSERT INTO danmaku_rate_limits (ip, last_sent) VALUES (?, ?)
               ON CONFLICT(ip) DO UPDATE SET last_sent=excluded.last_sent""",
            (ip, now),
        )
    author = (user["nickname"] or user["username"]) if user else "游客"
    user_id = user["id"] if user else None
    stamp = now_text()
    cur = db.execute(
        """INSERT INTO danmaku_items (pool_id, videotime, type, color, size, text, user_id, author, ip, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (pool_id, round(float(videotime), 2), dm_type, color, size, text, user_id, author, ip, stamp),
    )
    row = db.execute("SELECT * FROM danmaku_items WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"item": _danmaku_row(row)}


def report_danmaku(db, body, user, ip):
    dm_id = body.get("danmakuId")
    if type(dm_id) is not int or dm_id < 1:
        raise RequestError(400, "弹幕编号无效")
    reason = str(body.get("reason", "")).strip()
    if reason not in REPORT_REASONS:
        raise RequestError(400, "请选择有效的举报原因")
    row = db.execute("SELECT id, pool_id, text FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    if row is None:
        raise RequestError(404, "该弹幕不存在或已被删除")
    existing = db.execute(
        "SELECT 1 FROM danmaku_reports WHERE danmaku_id=? AND reporter_ip=?", (dm_id, ip)
    ).fetchone()
    if existing:
        return {"ok": True, "duplicate": True, "message": "已收到您的举报，请勿重复提交"}
    db.execute(
        """INSERT INTO danmaku_reports (danmaku_id, pool_id, text, reason, reporter_ip, reporter_user, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (dm_id, row["pool_id"], row["text"], reason, ip, user["id"] if user else None, now_text()),
    )
    return {"ok": True, "message": "举报成功，感谢您共同维护弹幕环境"}


def admin_list_danmaku(db, page, *, q="", pool_id="", dish_names=None):
    constraints, params = [], []
    if pool_id:
        constraints.append("pool_id=?")
        params.append(_validate_pool_id(pool_id))
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append("(instr(lower(pool_id), ?)>0 OR instr(lower(text), ?)>0 OR instr(lower(author), ?)>0 OR instr(ip, ?)>0)")
        params.extend([term, term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT * FROM danmaku_items WHERE {where}
            ORDER BY id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    total = db.execute("SELECT COUNT(*) FROM danmaku_items").fetchone()[0]
    pools = db.execute("SELECT COUNT(DISTINCT pool_id) FROM danmaku_items").fetchone()[0]
    reports = db.execute("SELECT COUNT(*) FROM danmaku_reports").fetchone()[0]
    names = dish_names or {}
    page_rows = rows[:PAGE_SIZE]
    mod_map = moderation_map_for_targets(db, "danmaku", [r["id"] for r in page_rows])
    items = []
    for r in page_rows:
        entry = _danmaku_row(r, include_ip=True)
        entry["dishName"] = names.get(r["pool_id"], "")
        if str(r["id"]) in mod_map:
            entry["moderation"] = mod_map[str(r["id"])]
        items.append(entry)
    return {
        "rows": items,
        "page": page,
        "more": len(rows) > PAGE_SIZE,
        "stats": {"total": total, "pools": pools, "reports": reports},
    }


def admin_edit_danmaku(db, dm_id, body):
    row = db.execute("SELECT * FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    if row is None:
        raise RequestError(404, "未找到该条弹幕")
    text = body.get("text", row["text"])
    if not isinstance(text, str) or "\x00" in text:
        raise RequestError(400, "弹幕内容无效")
    text = " ".join(text.split())
    if not 1 <= len(text) <= 120:
        raise RequestError(400, "弹幕内容须为 1–120 个字符")
    color = _validate_color(body.get("color", row["color"]))
    dm_type = body.get("type", row["type"])
    if dm_type not in ALLOWED_TYPES:
        raise RequestError(400, "弹幕模式无效")
    size = str(body.get("size", row["size"])).strip()
    if size not in ALLOWED_SIZES:
        size = row["size"]
    db.execute(
        "UPDATE danmaku_items SET text=?, color=?, type=?, size=? WHERE id=?",
        (text, color, dm_type, size, dm_id),
    )
    db.execute("UPDATE danmaku_reports SET text=? WHERE danmaku_id=?", (text, dm_id))
    updated = db.execute("SELECT * FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    return {"item": _danmaku_row(updated, include_ip=True)}


def admin_delete_danmaku(db, ids):
    if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or any(type(i) is not int or i < 1 for i in ids):
        raise RequestError(400, "请选择要删除的弹幕")
    placeholders = ",".join("?" * len(ids))
    cur = db.execute(f"DELETE FROM danmaku_items WHERE id IN ({placeholders})", ids)
    db.execute(
        f"DELETE FROM ai_moderation_items WHERE target_type='danmaku' AND target_id IN ({placeholders})",
        [str(i) for i in ids],
    )
    return {"ok": True, "deleted": cur.rowcount}


def admin_list_reports(db, page, *, q="", dish_names=None):
    constraints, params = [], []
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append("(instr(lower(r.pool_id), ?)>0 OR instr(lower(r.text), ?)>0 OR instr(lower(r.reason), ?)>0)")
        params.extend([term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT r.*, d.author AS danmaku_author, d.ip AS danmaku_ip, d.videotime
            FROM danmaku_reports r
            LEFT JOIN danmaku_items d ON r.danmaku_id=d.id
            WHERE {where}
            ORDER BY r.id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    names = dish_names or {}
    items = [{
        "id": r["id"],
        "danmakuId": r["danmaku_id"],
        "poolId": r["pool_id"],
        "dishName": names.get(r["pool_id"], ""),
        "text": r["text"],
        "reason": r["reason"],
        "author": r["danmaku_author"] or "游客",
        "ip": r["danmaku_ip"] or "",
        "reporterIp": r["reporter_ip"],
        "time": round(float(r["videotime"]), 2) if r["videotime"] is not None else 0,
        "createdAt": r["created_at"],
    } for r in rows[:PAGE_SIZE]]
    return {"rows": items, "page": page, "more": len(rows) > PAGE_SIZE}


def admin_handle_report(db, report_id, action):
    if action not in ("dismiss", "delete"):
        raise RequestError(400, "操作类型无效")
    row = db.execute("SELECT id, danmaku_id FROM danmaku_reports WHERE id=?", (report_id,)).fetchone()
    if row is None:
        raise RequestError(404, "未找到该举报记录")
    if action == "dismiss":
        db.execute("DELETE FROM danmaku_reports WHERE id=?", (report_id,))
    else:
        db.execute("DELETE FROM danmaku_items WHERE id=?", (row["danmaku_id"],))
        db.execute("DELETE FROM danmaku_reports WHERE danmaku_id=?", (row["danmaku_id"],))
        db.execute("DELETE FROM ai_moderation_items WHERE target_type='danmaku' AND target_id=?", (str(row["danmaku_id"]),))
    return {"ok": True}


# ---------------------------------------------------------------------------
# AI Content Moderation (Reviews, Danmaku & Heritage Archive Submissions)
# ---------------------------------------------------------------------------

DEFAULT_MODERATION_SETTINGS = {
    "enabled": True,
    "auditReviews": True,
    "auditDanmaku": True,
    "auditSubmissions": True,
    "extraKeywords": "",
}
_RISK_ORDER = {"safe": 0, "suspect": 1, "high": 2}
_MOD_TYPE_LABELS = {"review": "用户评论", "danmaku": "视频弹幕", "submission": "非遗档案投稿"}
_MOD_RULES = (
    ("违法违禁", "high", re.compile(
        r"赌博|博彩|六合彩|时时彩|网赌|办假证|办证|枪支|迷药|毒品|冰毒|海洛因|代孕|卖淫|招嫖|色情网站|裸聊|约炮|翻墙梯子|机场节点|外挂出售|洗钱|跑分",
        re.IGNORECASE,
    )),
    ("诈骗诱导", "high", re.compile(
        r"刷单兼职|日赚[0-9一二三四五六七八九十百千万]+|高薪兼职|稳赚不赔|内幕消息|贷款秒批|无抵押贷款|高利贷|点击领红包|扫码领奖|包过代考",
        re.IGNORECASE,
    )),
    ("垃圾广告引流", "suspect", re.compile(
        r"(?:加|添|联系|v|vx|wx|威信|微信号?|qq|扣扣|电报|telegram|tg)\s*[:：]?\s*[a-z0-9_-]{5,}|(?:https?://|www\.)[^\s\u3000-\u9fff<>]{6,}|免费领资料|私信领取|点击链接|广告投放|代刷流量",
        re.IGNORECASE,
    )),
    ("人身攻击与低俗", "suspect", re.compile(
        r"傻[逼比吊]|操你|草泥马|妈的|他妈的|滚蛋|滚出去|废物|去死|全家死|脑残|智障|垃圾玩意|贱人|畜生",
        re.IGNORECASE,
    )),
    ("隐私泄露风险", "suspect", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx](?!\d)")),
)
_MOD_AI_SLOTS = threading.BoundedSemaphore(4)


def moderation_settings(db):
    row = db.execute("SELECT data FROM ai_moderation_settings WHERE id=1").fetchone()
    saved = {}
    if row:
        try:
            saved = json.loads(row["data"])
        except ValueError:
            saved = {}
    merged = {**DEFAULT_MODERATION_SETTINGS}
    if isinstance(saved, dict):
        for k in ("enabled", "auditReviews", "auditDanmaku", "auditSubmissions"):
            if isinstance(saved.get(k), bool):
                merged[k] = saved[k]
        if isinstance(saved.get("extraKeywords"), str):
            merged["extraKeywords"] = saved["extraKeywords"]
    return merged


def save_moderation_settings(db, body):
    if not isinstance(body, dict):
        raise RequestError(400, "审核配置参数无效")
    cur = moderation_settings(db)
    for k in ("enabled", "auditReviews", "auditDanmaku", "auditSubmissions"):
        if k in body:
            if not isinstance(body[k], bool):
                raise RequestError(400, "审核开关参数须为布尔值")
            cur[k] = body[k]
    if "extraKeywords" in body:
        val = body["extraKeywords"]
        if not isinstance(val, str) or len(val) > 2000 or "\x00" in val:
            raise RequestError(400, "自定义敏感词最多 2000 个字符")
        cur["extraKeywords"] = val.strip()
    db.execute(
        """INSERT INTO ai_moderation_settings (id, data, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
        (json.dumps(cur, ensure_ascii=False), now_text()),
    )
    return cur


def _strip_html_plain(html_text):
    if not html_text:
        return ""
    plain = re.sub(r"<[^>]+>", " ", str(html_text))
    return " ".join(plain.split())


def extract_submission_moderation_text(data_dict, change_note=""):
    if not isinstance(data_dict, dict):
        return ""
    archive = data_dict.get("archive") if isinstance(data_dict.get("archive"), dict) else {}
    parts = [
        data_dict.get("name", ""),
        data_dict.get("projectTitle", ""),
        data_dict.get("summary", ""),
        data_dict.get("sourceTitle", ""),
        archive.get("distribution", ""),
        archive.get("craft", ""),
        archive.get("culture", ""),
        archive.get("videoTitle", ""),
        _strip_html_plain(archive.get("richContent", "")),
        " ".join(archive.get("steps") or []),
        " ".join(f"{p.get('name', '')} {p.get('detail', '')}" for p in (archive.get("people") or []) if isinstance(p, dict)),
        change_note or "",
    ]
    return "\n".join(str(p).strip() for p in parts if str(p).strip())[:3600]


def _local_moderation_scan(text, *, extra_keywords=""):
    content = (text or "").strip()
    if not content:
        return {"risk": "safe", "categories": [], "reason": "", "highlights": []}
    risk = "safe"
    categories = []
    highlights = []
    seen_hl = set()

    def _add_hl(term):
        t = term.strip()
        if not t or len(t) > 60:
            return
        key = t.casefold()
        if key not in seen_hl and len(highlights) < 12:
            seen_hl.add(key)
            highlights.append(t)

    for cat, level, pattern in _MOD_RULES:
        matches = list(pattern.finditer(content))
        if matches:
            if _RISK_ORDER[level] > _RISK_ORDER[risk]:
                risk = level
            if cat not in categories:
                categories.append(cat)
            for m in matches[:4]:
                _add_hl(m.group(0))

    raw_words = [w.strip() for w in (extra_keywords or "").replace("，", ",").replace("\n", ",").split(",") if w.strip()]
    low_content = content.casefold()
    for word in raw_words[:120]:
        wlow = word.casefold()
        idx = low_content.find(wlow)
        if idx != -1:
            if _RISK_ORDER["high"] > _RISK_ORDER[risk]:
                risk = "high"
            if "自定义敏感词" not in categories:
                categories.append("自定义敏感词")
            _add_hl(content[idx:idx + len(word)])

    reason = f"命中规则检测：{'、'.join(categories)}" if categories else ""
    return {"risk": risk, "categories": categories[:4], "reason": reason, "highlights": highlights}


def _extract_json_object(raw_text):
    text = (raw_text or "").strip()
    if not text:
        return None
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except ValueError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(text[start:end + 1])
            return obj if isinstance(obj, dict) else None
        except ValueError:
            return None
    return None


def _extract_json_array(raw_text):
    text = (raw_text or "").strip()
    if not text:
        return None
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        arr = json.loads(text)
        return arr if isinstance(arr, list) else None
    except ValueError:
        pass
    start, end = text.find("["), text.rfind("]")
    if start != -1 and end > start:
        try:
            arr = json.loads(text[start:end + 1])
            return arr if isinstance(arr, list) else None
        except ValueError:
            return None
    return None


def _ai_moderation_evaluate(ai_cfg, target_type, subject, content):
    if not (ai_cfg.get("enabled") and ai_cfg.get("endpoint") and ai_cfg.get("model") and ai_cfg.get("apiKey")):
        return None
    text = (content or "").strip()
    if not text:
        return None
    type_label = _MOD_TYPE_LABELS.get(target_type, "社区内容")
    system_prompt = (
        f"你是「寻味非遗」饮食文化社区的内容安全审核助手。请严格审核用户提交的{type_label}内容是否存在违禁信息。\n"
        "审核维度：违法违禁、色情低俗、赌博诈骗、垃圾广告引流（微信号/QQ/网址导流）、人身攻击或地域歧视、恶意灌水或虚假篡改档案、个人隐私泄露。\n"
        "注意：正常讨论饮食风味、酸辣臭香口感、制作技艺、地名掌故、客观差评属于安全内容（safe），切勿误报。\n"
        "只输出严格 JSON 对象，不要输出任何额外文字或 Markdown：\n"
        '{"risk":"safe或suspect或high","categories":["风险类别"],"reason":"不超过80字的中文判定理由","highlights":["原文中具体的违禁词或短句，必须逐字出自原文，安全内容返回空数组"]}'
    )
    user_payload = f"主题：{(subject or '')[:120]}\n待审正文：\n{text[:2200]}"
    try:
        target = urlsplit(assistant_endpoint(ai_cfg["endpoint"]))
    except RequestError:
        return None
    body = {
        "model": ai_cfg["model"],
        "temperature": 0,
        "max_tokens": 360,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_payload},
        ],
    }
    try:
        resp = community._guide_post_json(target, ai_cfg["apiKey"], body, time.monotonic() + 14.0, limit=32768)
    except Exception:
        return None
    if not isinstance(resp, dict):
        return None
    try:
        raw_content = resp["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return None
    parsed = _extract_json_object(raw_content)
    if not parsed:
        return None
    risk = str(parsed.get("risk", "safe")).strip().lower()
    if risk not in _RISK_ORDER:
        risk = "safe"
    key = ai_cfg["apiKey"]
    clean_str = lambda s, n: str(s or "").replace(key, "〔已隐去〕").strip()[:n]
    categories = [clean_str(c, 24) for c in (parsed.get("categories") or []) if isinstance(c, str) and c.strip()][:4]
    reason = clean_str(parsed.get("reason", ""), 180)
    low_content = text.casefold()
    highlights = []
    seen = set()
    for term in (parsed.get("highlights") or []):
        if not isinstance(term, str):
            continue
        t = clean_str(term, 60)
        if len(t) < 2:
            continue
        idx = low_content.find(t.casefold())
        if idx != -1:
            exact = text[idx:idx + len(t)]
            if exact.casefold() not in seen and len(highlights) < 12:
                seen.add(exact.casefold())
                highlights.append(exact)
    if risk == "safe":
        categories = []
        highlights = []
    return {
        "risk": risk,
        "categories": categories,
        "reason": reason,
        "highlights": highlights,
        "model": ai_cfg["model"],
    }


def _merge_moderation_results(local_res, ai_res):
    if ai_res is None:
        return {
            "risk": local_res["risk"],
            "categories": local_res["categories"],
            "reason": local_res["reason"] or ("内容合规，未检出违禁词" if local_res["risk"] == "safe" else "命中本地规则"),
            "highlights": local_res["highlights"],
            "source": "rules",
            "model": "",
        }
    risk = local_res["risk"] if _RISK_ORDER[local_res["risk"]] >= _RISK_ORDER[ai_res["risk"]] else ai_res["risk"]
    categories = list(dict.fromkeys([*ai_res["categories"], *local_res["categories"]]))[:5]
    highlights = []
    seen = set()
    for term in [*ai_res["highlights"], *local_res["highlights"]]:
        k = term.casefold()
        if k not in seen and len(highlights) < 14:
            seen.add(k)
            highlights.append(term)
    if ai_res["risk"] != "safe" and local_res["risk"] != "safe":
        source = "hybrid"
        reason = ai_res["reason"] or local_res["reason"]
    elif ai_res["risk"] != "safe":
        source = "ai"
        reason = ai_res["reason"] or f"AI 判定存在风险：{'、'.join(categories)}"
    elif local_res["risk"] != "safe":
        source = "hybrid"
        reason = local_res["reason"]
    else:
        source = "ai"
        reason = ai_res["reason"] or "AI 复核未发现违禁信息"
    return {
        "risk": risk,
        "categories": categories,
        "reason": reason[:200],
        "highlights": highlights,
        "source": source,
        "model": ai_res.get("model", ""),
    }


def _upsert_moderation_item(db, target_type, target_id, *, author, subject, content, result):
    now = now_text()
    review_status = "pending" if result["risk"] in ("suspect", "high") else "approved"
    db.execute(
        """INSERT INTO ai_moderation_items
           (target_type, target_id, author, subject, content, risk_level, categories, reason, highlights,
            source, model, review_status, reviewed_by, reviewed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)
           ON CONFLICT(target_type, target_id) DO UPDATE SET
            author=excluded.author, subject=excluded.subject, content=excluded.content,
            risk_level=excluded.risk_level, categories=excluded.categories, reason=excluded.reason,
            highlights=excluded.highlights, source=excluded.source, model=excluded.model,
            review_status=excluded.review_status, reviewed_by='', reviewed_at='', updated_at=excluded.updated_at""",
        (
            target_type, str(target_id), (author or "")[:80], (subject or "")[:160], (content or "")[:3600],
            result["risk"], json.dumps(result["categories"], ensure_ascii=False), result["reason"],
            json.dumps(result["highlights"], ensure_ascii=False), result["source"], result.get("model", ""),
            review_status, now, now,
        ),
    )
    row = db.execute(
        "SELECT * FROM ai_moderation_items WHERE target_type=? AND target_id=?",
        (target_type, str(target_id)),
    ).fetchone()
    return _moderation_row_payload(row)


def _moderation_row_payload(row):
    if row is None:
        return None
    try:
        cats = json.loads(row["categories"] or "[]")
    except ValueError:
        cats = []
    try:
        hls = json.loads(row["highlights"] or "[]")
    except ValueError:
        hls = []
    return {
        "id": row["id"],
        "targetType": row["target_type"],
        "targetId": row["target_id"],
        "author": row["author"],
        "subject": row["subject"],
        "content": row["content"],
        "riskLevel": row["risk_level"],
        "categories": cats if isinstance(cats, list) else [],
        "reason": row["reason"],
        "highlights": hls if isinstance(hls, list) else [],
        "source": row["source"],
        "model": row["model"],
        "reviewStatus": row["review_status"],
        "reviewedBy": row["reviewed_by"],
        "reviewedAt": row["reviewed_at"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def moderation_map_for_targets(db, target_type, target_ids):
    ids = [str(i) for i in target_ids if i is not None]
    if not ids:
        return {}
    placeholders = ",".join("?" * len(ids))
    rows = db.execute(
        f"SELECT * FROM ai_moderation_items WHERE target_type=? AND target_id IN ({placeholders})",
        (target_type, *ids),
    ).fetchall()
    return {r["target_id"]: _moderation_row_payload(r) for r in rows}


def moderate_target_now(db_factory, target_type, target_id, *, author="", subject="", content="", allow_ai=True):
    clean_text = (content or "").strip()
    if not clean_text:
        return None
    with db_factory() as db:
        db.execute("BEGIN")
        mod_cfg = moderation_settings(db)
        ai_cfg = assistant_settings(db, include_key=True)
    local_res = _local_moderation_scan(clean_text, extra_keywords=mod_cfg.get("extraKeywords", ""))
    ai_res = None
    if allow_ai and ai_cfg.get("enabled") and ai_cfg.get("apiKey"):
        ai_res = _ai_moderation_evaluate(ai_cfg, target_type, subject, clean_text)
    merged = _merge_moderation_results(local_res, ai_res)
    with db_factory() as db:
        db.execute("BEGIN IMMEDIATE")
        return _upsert_moderation_item(
            db, target_type, target_id, author=author, subject=subject, content=clean_text, result=merged,
        )


def schedule_content_moderation(db_factory, target_type, target_id, *, author="", subject="", content=""):
    clean_text = (content or "").strip()
    if not clean_text:
        return
    try:
        with db_factory() as db:
            db.execute("BEGIN")
            mod_cfg = moderation_settings(db)
            ai_cfg = assistant_settings(db, include_key=True)
    except Exception:
        return
    if not mod_cfg.get("enabled", True):
        return
    toggle_key = {"review": "auditReviews", "danmaku": "auditDanmaku", "submission": "auditSubmissions"}.get(target_type)
    if toggle_key and not mod_cfg.get(toggle_key, True):
        return

    local_res = _local_moderation_scan(clean_text, extra_keywords=mod_cfg.get("extraKeywords", ""))
    if local_res["risk"] != "safe" or not (ai_cfg.get("enabled") and ai_cfg.get("apiKey")):
        try:
            with db_factory() as db:
                db.execute("BEGIN IMMEDIATE")
                _upsert_moderation_item(
                    db, target_type, target_id, author=author, subject=subject,
                    content=clean_text, result=_merge_moderation_results(local_res, None),
                )
        except Exception:
            pass

    if not (ai_cfg.get("enabled") and ai_cfg.get("apiKey") and ai_cfg.get("endpoint") and ai_cfg.get("model")):
        return

    def _bg():
        if not _MOD_AI_SLOTS.acquire(timeout=10):
            return
        try:
            ai_res = _ai_moderation_evaluate(ai_cfg, target_type, subject, clean_text)
            if ai_res is None:
                return
            merged = _merge_moderation_results(local_res, ai_res)
            with db_factory() as wdb:
                wdb.execute("BEGIN IMMEDIATE")
                _upsert_moderation_item(
                    wdb, target_type, target_id, author=author, subject=subject, content=clean_text, result=merged,
                )
        except Exception:
            pass
        finally:
            _MOD_AI_SLOTS.release()

    threading.Thread(target=_bg, name=f"ai-mod-{target_type}", daemon=True).start()


def admin_moderation_summary(db):
    counts = db.execute(
        """SELECT target_type, risk_level, COUNT(*) AS cnt
           FROM ai_moderation_items
           WHERE review_status='pending' AND risk_level IN ('suspect', 'high')
           GROUP BY target_type, risk_level"""
    ).fetchall()
    by_type = {"review": 0, "danmaku": 0, "submission": 0}
    high_cnt = 0
    suspect_cnt = 0
    for r in counts:
        c = int(r["cnt"])
        if r["target_type"] in by_type:
            by_type[r["target_type"]] += c
        if r["risk_level"] == "high":
            high_cnt += c
        elif r["risk_level"] == "suspect":
            suspect_cnt += c
    latest_rows = db.execute(
        """SELECT * FROM ai_moderation_items
           WHERE review_status='pending' AND risk_level IN ('suspect', 'high')
           ORDER BY CASE risk_level WHEN 'high' THEN 0 ELSE 1 END, updated_at DESC, id DESC
           LIMIT 5"""
    ).fetchall()
    handled = db.execute(
        "SELECT COUNT(*) FROM ai_moderation_items WHERE review_status IN ('approved', 'removed') AND reviewed_by != ''"
    ).fetchone()[0]
    ai_cfg = assistant_settings(db, include_key=True)
    return {
        "pendingTotal": high_cnt + suspect_cnt,
        "highCount": high_cnt,
        "suspectCount": suspect_cnt,
        "handledCount": int(handled),
        "byType": by_type,
        "latest": [_moderation_row_payload(r) for r in latest_rows],
        "settings": moderation_settings(db),
        "aiReady": bool(ai_cfg.get("enabled") and ai_cfg.get("apiKey") and ai_cfg.get("endpoint") and ai_cfg.get("model")),
        "aiModel": ai_cfg.get("model", "") if ai_cfg.get("enabled") else "",
    }


def admin_list_moderation(db, page, *, status="pending", target_type="", risk="", q=""):
    constraints, params = [], []
    if status == "pending":
        constraints.append("review_status='pending' AND risk_level IN ('suspect', 'high')")
    elif status in ("approved", "removed"):
        constraints.append("review_status=?")
        params.append(status)
    if target_type in ("review", "danmaku", "submission"):
        constraints.append("target_type=?")
        params.append(target_type)
    if risk in ("high", "suspect", "safe"):
        constraints.append("risk_level=?")
        params.append(risk)
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append("(instr(lower(content), ?)>0 OR instr(lower(author), ?)>0 OR instr(lower(subject), ?)>0 OR instr(lower(reason), ?)>0)")
        params.extend([term, term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT * FROM ai_moderation_items
            WHERE {where}
            ORDER BY CASE review_status WHEN 'pending' THEN 0 ELSE 1 END,
                     CASE risk_level WHEN 'high' THEN 0 WHEN 'suspect' THEN 1 ELSE 2 END,
                     updated_at DESC, id DESC
            LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    return {
        "rows": [_moderation_row_payload(r) for r in rows[:PAGE_SIZE]],
        "page": page,
        "more": len(rows) > PAGE_SIZE,
        "summary": admin_moderation_summary(db),
    }


def _load_live_target(db, target_type, target_id, dish_names):
    if target_type == "review":
        if not re.fullmatch(r"[0-9]{1,18}", str(target_id)):
            return None
        row = db.execute(
            """SELECT r.id, r.kind, r.item, r.comment, u.username, u.nickname
               FROM reviews r JOIN users u ON r.user_id=u.id WHERE r.id=?""",
            (int(target_id),),
        ).fetchone()
        if not row or not (row["comment"] or "").strip():
            return None
        subject = f"{'美食图谱' if row['kind'] == 'dish' else '烹饪工坊'} · {dish_names.get(row['item'], row['item'])}"
        return {"author": row["nickname"] or row["username"], "subject": subject, "content": row["comment"]}
    if target_type == "danmaku":
        if not re.fullmatch(r"[0-9]{1,18}", str(target_id)):
            return None
        row = db.execute("SELECT id, pool_id, text, author FROM danmaku_items WHERE id=?", (int(target_id),)).fetchone()
        if not row:
            return None
        subject = f"视频弹幕 · {dish_names.get(row['pool_id'], row['pool_id'])}"
        return {"author": row["author"] or "游客", "subject": subject, "content": row["text"]}
    if target_type == "submission":
        if not CONTRIBUTION_ID.fullmatch(str(target_id)):
            return None
        row = db.execute(
            """SELECT s.id, s.data, s.change_note, s.status, u.username, u.nickname
               FROM archive_submissions s JOIN users u ON s.author=u.id WHERE s.id=?""",
            (str(target_id),),
        ).fetchone()
        if not row:
            return None
        try:
            payload = json.loads(row["data"])
        except ValueError:
            payload = {}
        subject = f"档案投稿 · {payload.get('name') or row['id'][:8]}"
        return {
            "author": row["nickname"] or row["username"],
            "subject": subject,
            "content": extract_submission_moderation_text(payload, row["change_note"]),
        }
    return None


def admin_handle_moderation(db_factory, mod_id, action, admin_user, *, note="", dish_names=None):
    if action not in ("approve", "remove", "rescan"):
        raise RequestError(400, "复核操作无效")
    with db_factory() as db:
        db.execute("BEGIN")
        row = db.execute("SELECT * FROM ai_moderation_items WHERE id=?", (mod_id,)).fetchone()
        if row is None:
            raise RequestError(404, "未找到该审核记录")
        target_type, target_id = row["target_type"], row["target_id"]
        reason_default = row["reason"] or "内容包含违禁信息"
    if action == "rescan":
        with db_factory() as db:
            db.execute("BEGIN")
            live = _load_live_target(db, target_type, target_id, dish_names or {})
        if not live:
            raise RequestError(404, "原内容已被删除或不存在")
        updated = moderate_target_now(
            db_factory, target_type, target_id,
            author=live["author"], subject=live["subject"], content=live["content"], allow_ai=True,
        )
        return {"ok": True, "item": updated}

    reviewer = admin_user["username"]
    now = now_text()
    with db_factory() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM ai_moderation_items WHERE id=?", (mod_id,)).fetchone()
        if row is None:
            raise RequestError(404, "未找到该审核记录")
        if action == "approve":
            db.execute(
                "UPDATE ai_moderation_items SET review_status='approved', reviewed_by=?, reviewed_at=?, updated_at=? WHERE id=?",
                (reviewer, now, now, mod_id),
            )
        else:
            if target_type == "review" and re.fullmatch(r"[0-9]{1,18}", target_id):
                try:
                    community.moderate_review(db, int(target_id), "comment")
                except RequestError:
                    pass
            elif target_type == "danmaku" and re.fullmatch(r"[0-9]{1,18}", target_id):
                db.execute("DELETE FROM danmaku_items WHERE id=?", (int(target_id),))
            elif target_type == "submission" and CONTRIBUTION_ID.fullmatch(target_id):
                sub = db.execute("SELECT status FROM archive_submissions WHERE id=?", (target_id,)).fetchone()
                if sub and sub["status"] == "pending":
                    ret_note = (note or "").strip()[:480] or f"经 AI 审核与管理员复核退回：{reason_default}"
                    db.execute(
                        """UPDATE archive_submissions
                           SET status='returned', review_note=?, reviewer=?, reviewed_at=?, updated_at=?, version=version+1
                           WHERE id=? AND status='pending'""",
                        (ret_note, admin_user["id"], now, now, target_id),
                    )
            db.execute(
                "UPDATE ai_moderation_items SET review_status='removed', reviewed_by=?, reviewed_at=?, updated_at=? WHERE id=?",
                (reviewer, now, now, mod_id),
            )
        updated_row = db.execute("SELECT * FROM ai_moderation_items WHERE id=?", (mod_id,)).fetchone()
        return {"ok": True, "item": _moderation_row_payload(updated_row), "summary": admin_moderation_summary(db)}


def admin_scan_moderation_batch(db_factory, body, *, dish_names=None):
    body = body if isinstance(body, dict) else {}
    names = dish_names or {}
    single_type = body.get("targetType", "")
    single_id = body.get("targetId", "")
    if single_type and single_id:
        if single_type not in ("review", "danmaku", "submission"):
            raise RequestError(400, "审核目标类型无效")
        with db_factory() as db:
            db.execute("BEGIN")
            live = _load_live_target(db, single_type, str(single_id), names)
        if not live:
            raise RequestError(404, "未找到对应的评论、弹幕或档案稿件")
        item = moderate_target_now(
            db_factory, single_type, str(single_id),
            author=live["author"], subject=live["subject"], content=live["content"], allow_ai=True,
        )
        return {"ok": True, "scanned": 1, "flagged": 1 if item and item["riskLevel"] != "safe" else 0, "item": item}

    candidates = []
    with db_factory() as db:
        db.execute("BEGIN")
        seen = {
            (r["target_type"], r["target_id"])
            for r in db.execute("SELECT target_type, target_id FROM ai_moderation_items")
        }
        for r in db.execute(
            """SELECT r.id, r.kind, r.item, r.comment, u.username, u.nickname
               FROM reviews r JOIN users u ON r.user_id=u.id
               WHERE trim(r.comment) != '' ORDER BY r.updated_at DESC, r.id DESC LIMIT 12"""
        ):
            if ("review", str(r["id"])) not in seen:
                candidates.append((
                    "review", str(r["id"]), r["nickname"] or r["username"],
                    f"{'美食图谱' if r['kind'] == 'dish' else '烹饪工坊'} · {names.get(r['item'], r['item'])}",
                    r["comment"],
                ))
        for r in db.execute("SELECT id, pool_id, text, author FROM danmaku_items ORDER BY id DESC LIMIT 15"):
            if ("danmaku", str(r["id"])) not in seen:
                candidates.append((
                    "danmaku", str(r["id"]), r["author"] or "游客",
                    f"视频弹幕 · {names.get(r['pool_id'], r['pool_id'])}",
                    r["text"],
                ))
        for r in db.execute(
            """SELECT s.id, s.data, s.change_note, u.username, u.nickname
               FROM archive_submissions s JOIN users u ON s.author=u.id
               WHERE s.status='pending' ORDER BY s.updated_at DESC LIMIT 8"""
        ):
            if ("submission", str(r["id"])) not in seen:
                try:
                    data = json.loads(r["data"])
                except ValueError:
                    data = {}
                candidates.append((
                    "submission", str(r["id"]), r["nickname"] or r["username"],
                    f"档案投稿 · {data.get('name') or r['id'][:8]}",
                    extract_submission_moderation_text(data, r["change_note"]),
                ))

    scanned = 0
    flagged = 0
    for target_type, target_id, author, subject, content in candidates[:12]:
        if not content.strip():
            continue
        item = moderate_target_now(
            db_factory, target_type, target_id,
            author=author, subject=subject, content=content, allow_ai=True,
        )
        if item:
            scanned += 1
            if item["riskLevel"] in ("suspect", "high"):
                flagged += 1
    with db_factory() as db:
        db.execute("BEGIN")
        summary = admin_moderation_summary(db)
    return {"ok": True, "scanned": scanned, "flagged": flagged, "summary": summary}


# ---------------------------------------------------------------------------
# Mascot Welcome Prompt Generator (AI + Live In-Site Catalog Randomization)
# ---------------------------------------------------------------------------

_PROMPT_POOL_LOCK = threading.Lock()
_PROMPT_POOL = {"items": [], "generatedAt": 0.0, "fingerprint": "", "source": "catalog", "refreshing": False}


def _fallback_catalog_prompts(dishes, count=2, exclude=()):
    items = [d for d in (dishes or {}).values() if isinstance(d, dict) and d.get("name")]
    if not items:
        return [
            {"kind": "探索图谱", "label": "看看有哪些代表性非遗美食？", "question": "请从站内公开档案里随机介绍几道有代表性的非遗美食。"},
            {"kind": "了解技艺", "label": "非遗美食有哪些传统手艺？", "question": "站内非遗美食档案里有哪些有意思的传统制作技艺？"},
        ][:count]

    rng = random.SystemRandom()
    by_province = {}
    for d in items:
        prov = (d.get("province") or "").strip()
        if prov:
            by_province.setdefault(prov, []).append(d)

    pool = []
    # Route prompt from a random province with >= 2 dishes
    multi_provs = [p for p, lst in by_province.items() if len(lst) >= 2]
    if multi_provs:
        rng.shuffle(multi_provs)
        for prov in multi_provs[:4]:
            city_dish = rng.choice(by_province[prov])
            city = (city_dish.get("city") or prov).replace("省", "").replace("自治区", "")
            city_short = city.split("市")[0][:6] or prov[:4]
            pool.append({
                "kind": "规划路线",
                "label": f"去{city_short}寻味，逛吃两天",
                "question": f"我想去{prov}{city_short}逛吃两天，结合站内非遗美食档案，能帮我按天规划寻味路线吗？",
            })

    sampled = rng.sample(items, min(len(items), 10))
    for d in sampled:
        name = d["name"]
        short_name = name[:10]
        prov = d.get("province") or ""
        cat = d.get("category") or "传统美食"
        ingredients = d.get("ingredients") or []
        if ingredients:
            ing = str(ingredients[0])[:6]
            pool.append({
                "kind": "了解技艺",
                "label": f"{short_name}为什么讲究{ing}？",
                "question": f"请结合站内档案讲讲「{name}」的核心用料与传统制作技艺，尤其是「{ing}」的作用。",
            })
        else:
            pool.append({
                "kind": "了解技艺",
                "label": f"{short_name}是怎么做出来的？",
                "question": f"请结合站内非遗档案，详细介绍「{name}」的传统制作工序和风味特色。",
            })
        pool.append({
            "kind": "寻味故事",
            "label": f"聊聊{prov[:4]}{short_name}的来历",
            "question": f"「{name}」为什么能入选非遗名录？请结合站内档案介绍它的历史食俗与文化故事。",
        })
        if cat:
            pool.append({
                "kind": "风味探索",
                "label": f"站内还有哪些{cat[:5]}非遗？",
                "question": f"除了「{name}」，站内非遗档案里还有哪些代表性的{cat}可以推荐对比？",
            })

    excluded = {str(x).strip() for x in exclude if x}
    rng.shuffle(pool)
    picked = []
    used_kinds = set()
    used_labels = set()
    for p in pool:
        if p["label"] in excluded or p["label"] in used_labels:
            continue
        if p["kind"] not in used_kinds:
            picked.append(p)
            used_kinds.add(p["kind"])
            used_labels.add(p["label"])
            if len(picked) >= count:
                break
    for p in pool:
        if len(picked) >= count:
            break
        if p["label"] not in used_labels:
            picked.append(p)
            used_labels.add(p["label"])
    return picked[:count]


def _ai_generate_prompt_pool(ai_cfg, dishes):
    if not (ai_cfg.get("enabled") and ai_cfg.get("endpoint") and ai_cfg.get("model") and ai_cfg.get("apiKey")):
        return None
    items = [d for d in (dishes or {}).values() if isinstance(d, dict) and d.get("name")]
    if not items:
        return None
    rng = random.SystemRandom()
    sampled = rng.sample(items, min(len(items), 14))
    catalog_lines = []
    for d in sampled:
        ing = "、".join(str(x) for x in (d.get("ingredients") or [])[:4])
        summary = (d.get("summary") or "").replace("\n", " ").strip()[:60]
        catalog_lines.append(
            f"- {d['name']}｜{d.get('province', '')}{d.get('city', '')}｜{d.get('category', '')}｜{d.get('level', '')}"
            + (f"｜用料:{ing}" if ing else "")
            + (f"｜{summary}" if summary else "")
        )
    system_prompt = (
        "你是「寻味非遗」美食文化平台的AI向导「笼笼」。请仅依据下方提供的站内真实非遗美食清单，"
        "随机构思 8 条吸引人的首页推荐问题，方便访客一键点击提问。\n"
        "要求：\n"
        "1. 覆盖不同省市、不同美食与多种视角（如「规划路线」「了解技艺」「寻味故事」「食材揭秘」「风味对比」）。\n"
        "2. 只能使用清单中真实存在的菜名与地名，不要杜撰。\n"
        "3. 每条 JSON 包含 kind（4字标签）、label（卡片展示短标题，8-16字）、question（完整提问，18-70字）。\n"
        '只输出严格 JSON 数组，不要附加任何解释或 Markdown：[{"kind":"了解技艺","label":"...","question":"..."}]'
    )
    try:
        target = urlsplit(assistant_endpoint(ai_cfg["endpoint"]))
    except RequestError:
        return None
    payload = {
        "model": ai_cfg["model"],
        "temperature": 0.85,
        "max_tokens": 750,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": "站内随机抽样非遗美食清单：\n" + "\n".join(catalog_lines)},
        ],
    }
    try:
        resp = community._guide_post_json(target, ai_cfg["apiKey"], payload, time.monotonic() + 7.5, limit=32768)
    except Exception:
        return None
    if not isinstance(resp, dict):
        return None
    try:
        raw_content = resp["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return None
    arr = _extract_json_array(raw_content)
    if not arr:
        return None
    key = ai_cfg["apiKey"]
    cleaned = []
    seen = set()
    for row in arr:
        if not isinstance(row, dict):
            continue
        kind = str(row.get("kind") or "").replace(key, "").strip()[:8] or "寻味推荐"
        label = str(row.get("label") or "").replace(key, "").strip()[:26]
        question = str(row.get("question") or "").replace(key, "").strip()[:120]
        if len(label) < 4 or len(question) < 8 or label in seen:
            continue
        seen.add(label)
        cleaned.append({"kind": kind, "label": label, "question": question})
    return cleaned if len(cleaned) >= 2 else None


def assistant_welcome_prompts(db, dishes, *, refresh=False, exclude=()):
    ai_cfg = assistant_settings(db, include_key=True)
    ai_ready = bool(ai_cfg.get("enabled") and ai_cfg.get("apiKey") and ai_cfg.get("endpoint") and ai_cfg.get("model"))
    names_sorted = sorted(str(k) for k in (dishes or {}).keys())
    fingerprint = f"{len(names_sorted)}:{sha1(','.join(names_sorted[:80]).encode('utf-8')).hexdigest()[:10]}"
    now = time.time()

    if not ai_ready:
        return {"prompts": _fallback_catalog_prompts(dishes, count=2, exclude=exclude), "source": "catalog"}

    need_sync = False
    need_bg = False
    with _PROMPT_POOL_LOCK:
        pool_items = list(_PROMPT_POOL["items"])
        age = now - _PROMPT_POOL["generatedAt"]
        stale_fp = _PROMPT_POOL["fingerprint"] != fingerprint
        if not pool_items or stale_fp or age > 1800 or (refresh and age > 45):
            need_sync = True
        elif age > 600 and not _PROMPT_POOL["refreshing"]:
            _PROMPT_POOL["refreshing"] = True
            need_bg = True

    if need_sync:
        fresh = _ai_generate_prompt_pool(ai_cfg, dishes)
        if fresh:
            with _PROMPT_POOL_LOCK:
                _PROMPT_POOL.update({"items": fresh, "generatedAt": time.time(), "fingerprint": fingerprint, "source": "ai", "refreshing": False})
                pool_items = list(fresh)
    elif need_bg:
        dishes_copy = dict(dishes)
        def _refresh_bg():
            try:
                fresh = _ai_generate_prompt_pool(ai_cfg, dishes_copy)
                if fresh:
                    with _PROMPT_POOL_LOCK:
                        _PROMPT_POOL.update({"items": fresh, "generatedAt": time.time(), "fingerprint": fingerprint, "source": "ai"})
            finally:
                with _PROMPT_POOL_LOCK:
                    _PROMPT_POOL["refreshing"] = False
        threading.Thread(target=_refresh_bg, name="ai-prompts-refresh", daemon=True).start()

    if not pool_items:
        return {"prompts": _fallback_catalog_prompts(dishes, count=2, exclude=exclude), "source": "catalog"}

    rng = random.SystemRandom()
    excluded = {str(x).strip() for x in exclude if x}
    candidates = [p for p in pool_items if p["label"] not in excluded]
    if len(candidates) < 2:
        candidates = list(pool_items)
    rng.shuffle(candidates)
    picked = []
    used_kinds = set()
    for p in candidates:
        if p["kind"] not in used_kinds:
            picked.append(p)
            used_kinds.add(p["kind"])
            if len(picked) >= 2:
                break
    for p in candidates:
        if len(picked) >= 2:
            break
        if p not in picked:
            picked.append(p)
    return {"prompts": picked[:2], "source": "ai"}


# ---------------------------------------------------------------------------
# AI Chat History (User Session Management & Admin Audit Logs)
# ---------------------------------------------------------------------------

CHAT_SESSION_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _clean_chat_text(text, limit=6000):
    cleaned = community._guide_clean(text or "", limit)
    return community._GUIDE_PRIVATE_LABEL.sub("〔已隐去〕", cleaned).strip()


def _chat_session_title(text, *, is_image=False):
    plain = " ".join(_clean_chat_text(text, 200).split())
    if is_image:
        plain = re.sub(r"^已选择菜品照片\s*", "", plain).strip()
        if not plain:
            return "菜品图片识别"
    if not plain:
        return "新寻味对话"
    return plain[:36] + ("…" if len(plain) > 36 else "")


def _chat_session_payload(row, *, admin=False):
    label = row["user_label"] or "游客"
    if admin and "username" in row.keys() and row["username"]:
        label = row["nickname"] or row["username"]
    payload = {
        "id": row["id"],
        "title": row["title"],
        "turnCount": int(row["turn_count"] or 0),
        "messageCount": int(row["message_count"] or 0),
        "lastMode": row["last_mode"] or "",
        "lastModel": row["last_model"] or "",
        "lastPreview": row["last_preview"] or "",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }
    if admin:
        payload["userId"] = row["user_id"]
        payload["userLabel"] = label
        payload["username"] = (row["username"] if "username" in row.keys() and row["username"] else "")
        payload["isGuest"] = row["user_id"] is None
        payload["ownerTag"] = (
            f"账号 #{row['user_id']}"
            if row["user_id"] is not None
            else (f"游客 {row['owner_key'].split(':', 1)[-1][:8]}" if ":" in (row["owner_key"] or "") else "匿名游客")
        )
        payload["userDeleted"] = bool(row["user_deleted"])
    return payload


def _chat_message_payload(row):
    meta = {}
    try:
        parsed = json.loads(row["meta_json"] or "{}")
        if isinstance(parsed, dict):
            meta = parsed
    except ValueError:
        meta = {}
    out = {
        "id": row["id"],
        "role": row["role"],
        "content": row["content"],
        "mode": row["mode"] or "",
        "model": row["model"] or "",
        "webStatus": row["web_status"] or "",
        "createdAt": row["created_at"],
    }
    for key in ("sources", "webSources", "shops", "shopsStatus", "shopsMissingDays", "landmarkSources", "layout", "days", "chartArea", "festivals"):
        if key in meta and meta[key]:
            out[key] = meta[key]
    return out


def record_assistant_turn(
    db, *, owner_key, user_id, user_label, session_id=None, user_text="", reply=None, model="", is_image=False,
):
    if not owner_key or not isinstance(reply, dict) or not isinstance(reply.get("answer"), str):
        return None
    stamp = now_text()
    clean_user = _clean_chat_text(user_text, 1200) or ("已选择菜品照片" if is_image else "")
    if is_image and not clean_user.startswith("已选择菜品照片"):
        clean_user = "已选择菜品照片" + (f"\n{clean_user}" if clean_user else "")
    clean_answer = _clean_chat_text(reply.get("answer", ""), 6500)
    reply_mode = str(reply.get("mode") or "archive")[:24]
    reply_model = (str(model or "")[:120] if reply_mode in ("ai", "vision") else "")
    web_status = str(reply.get("webStatus") or "")[:40]
    meta = {}
    for key in ("sources", "webSources", "shops", "shopsStatus", "shopsMissingDays", "landmarkSources", "layout", "days", "chartArea", "festivals"):
        val = reply.get(key)
        if val:
            meta[key] = val
    meta_json = json.dumps(meta, ensure_ascii=False, separators=(",", ":"))
    label = (user_label or "游客").strip()[:80] or "游客"

    sid = session_id if isinstance(session_id, str) and CHAT_SESSION_ID.fullmatch(session_id) else None
    existing = None
    if sid:
        existing = db.execute(
            "SELECT id, title FROM ai_chat_sessions WHERE id=? AND owner_key=? AND user_deleted=0",
            (sid, owner_key),
        ).fetchone()
    preview_src = clean_user.replace("\n", " ").strip()
    preview = preview_src[:140]
    if existing:
        sid = existing["id"]
        title = existing["title"]
        db.execute(
            """UPDATE ai_chat_sessions
               SET user_id=COALESCE(user_id, ?), user_label=?, turn_count=turn_count+1,
                   message_count=message_count+2, last_mode=?, last_model=?, last_preview=?, updated_at=?
               WHERE id=?""",
            (user_id, label, reply_mode, reply_model, preview, stamp, sid),
        )
    else:
        sid = str(uuid4())
        title = _chat_session_title(clean_user, is_image=is_image)
        db.execute(
            """INSERT INTO ai_chat_sessions
               (id, owner_key, user_id, user_label, title, turn_count, message_count,
                last_mode, last_model, last_preview, user_deleted, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 1, 2, ?, ?, ?, 0, ?, ?)""",
            (sid, owner_key, user_id, label, title, reply_mode, reply_model, preview, stamp, stamp),
        )
    db.execute(
        """INSERT INTO ai_chat_messages (session_id, role, content, mode, model, web_status, meta_json, created_at)
           VALUES (?, 'user', ?, ?, '', '', '{}', ?)""",
        (sid, clean_user, "image" if is_image else "text", stamp),
    )
    db.execute(
        """INSERT INTO ai_chat_messages (session_id, role, content, mode, model, web_status, meta_json, created_at)
           VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?)""",
        (sid, clean_answer, reply_mode, reply_model, web_status, meta_json, stamp),
    )
    return {"sessionId": sid, "sessionTitle": title}


def list_user_chat_sessions(db, owner_key, *, q="", page=1, limit=30):
    if not owner_key:
        return {"rows": [], "page": page, "more": False, "total": 0}
    constraints = ["s.owner_key=?", "s.user_deleted=0"]
    params = [owner_key]
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append(
            "(instr(lower(s.title), ?)>0 OR instr(lower(s.last_preview), ?)>0 "
            "OR EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id=s.id AND instr(lower(m.content), ?)>0))"
        )
        params.extend([term, term, term])
    where = " AND ".join(constraints)
    total = int(db.execute(f"SELECT COUNT(*) FROM ai_chat_sessions s WHERE {where}", params).fetchone()[0])
    rows = db.execute(
        f"""SELECT s.* FROM ai_chat_sessions s
            WHERE {where}
            ORDER BY s.updated_at DESC, s.id DESC
            LIMIT ? OFFSET ?""",
        (*params, limit + 1, (page - 1) * limit),
    ).fetchall()
    return {
        "rows": [_chat_session_payload(r) for r in rows[:limit]],
        "page": page,
        "more": len(rows) > limit,
        "total": total,
    }


def get_user_chat_session(db, owner_key, session_id):
    if not owner_key or not isinstance(session_id, str) or not CHAT_SESSION_ID.fullmatch(session_id):
        raise RequestError(404, "未找到该历史对话")
    row = db.execute(
        "SELECT * FROM ai_chat_sessions WHERE id=? AND owner_key=? AND user_deleted=0",
        (session_id, owner_key),
    ).fetchone()
    if row is None:
        raise RequestError(404, "未找到该历史对话")
    msgs = db.execute(
        "SELECT * FROM ai_chat_messages WHERE session_id=? ORDER BY id ASC",
        (session_id,),
    ).fetchall()
    return {
        "session": _chat_session_payload(row),
        "messages": [_chat_message_payload(m) for m in msgs],
    }


def manage_user_chat_session(db, owner_key, session_id, body):
    if not owner_key or not isinstance(session_id, str) or not CHAT_SESSION_ID.fullmatch(session_id):
        raise RequestError(404, "未找到该历史对话")
    if not isinstance(body, dict):
        raise RequestError(400, "请求参数无效")
    row = db.execute(
        "SELECT * FROM ai_chat_sessions WHERE id=? AND owner_key=? AND user_deleted=0",
        (session_id, owner_key),
    ).fetchone()
    if row is None:
        raise RequestError(404, "未找到该历史对话")
    action = body.get("action")
    if action == "rename":
        title = _clean_text_field(body.get("title", ""), "对话标题", 60)
        if not title:
            raise RequestError(400, "请输入 1 至 60 个字符的对话标题")
        db.execute("UPDATE ai_chat_sessions SET title=? WHERE id=?", (title, session_id))
        updated = db.execute("SELECT * FROM ai_chat_sessions WHERE id=?", (session_id,)).fetchone()
        return {"ok": True, "session": _chat_session_payload(updated)}
    if action == "delete":
        db.execute("UPDATE ai_chat_sessions SET user_deleted=1 WHERE id=?", (session_id,))
        return {"ok": True}
    raise RequestError(400, "不支持的对话管理操作")


def clear_user_chat_sessions(db, owner_key):
    if not owner_key:
        return {"ok": True, "cleared": 0}
    cur = db.execute(
        "UPDATE ai_chat_sessions SET user_deleted=1 WHERE owner_key=? AND user_deleted=0",
        (owner_key,),
    )
    return {"ok": True, "cleared": cur.rowcount}


def admin_chat_summary(db):
    bj_now = datetime.now(timezone(timedelta(hours=8)))
    today_utc = bj_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).isoformat(timespec="seconds")
    sess_row = db.execute(
        """SELECT COUNT(*) AS total_sessions,
                  COALESCE(SUM(CASE WHEN user_deleted=0 THEN 1 ELSE 0 END), 0) AS active_sessions,
                  COALESCE(SUM(turn_count), 0) AS total_turns,
                  COUNT(DISTINCT owner_key) AS unique_visitors,
                  COALESCE(SUM(CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS member_sessions,
                  COALESCE(SUM(CASE WHEN user_id IS NULL THEN 1 ELSE 0 END), 0) AS guest_sessions
           FROM ai_chat_sessions"""
    ).fetchone()
    today_turns = int(db.execute(
        "SELECT COUNT(*) FROM ai_chat_messages WHERE role='assistant' AND created_at>=?",
        (today_utc,),
    ).fetchone()[0])
    mode_counts = {"ai": 0, "archive": 0, "vision": 0}
    for r in db.execute(
        "SELECT mode, COUNT(*) AS cnt FROM ai_chat_messages WHERE role='assistant' GROUP BY mode"
    ):
        if r["mode"] in mode_counts:
            mode_counts[r["mode"]] = int(r["cnt"])
    ai_cfg = assistant_settings(db, include_key=True)
    return {
        "totalSessions": int(sess_row["total_sessions"] or 0),
        "activeSessions": int(sess_row["active_sessions"] or 0),
        "totalTurns": int(sess_row["total_turns"] or 0),
        "todayTurns": today_turns,
        "uniqueVisitors": int(sess_row["unique_visitors"] or 0),
        "memberSessions": int(sess_row["member_sessions"] or 0),
        "guestSessions": int(sess_row["guest_sessions"] or 0),
        "byMode": mode_counts,
        "aiModel": ai_cfg.get("model", "") if ai_cfg.get("enabled") else "",
    }


def admin_list_chat_sessions(db, page, *, q="", mode="", audience="", status=""):
    constraints, params = [], []
    if mode in ("ai", "archive", "vision"):
        constraints.append(
            "EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='assistant' AND m.mode=?)"
        )
        params.append(mode)
    if audience == "user":
        constraints.append("s.user_id IS NOT NULL")
    elif audience == "guest":
        constraints.append("s.user_id IS NULL")
    if status == "active":
        constraints.append("s.user_deleted=0")
    elif status == "deleted":
        constraints.append("s.user_deleted=1")
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append(
            "(instr(lower(s.title), ?)>0 OR instr(lower(s.user_label), ?)>0 OR instr(lower(s.last_preview), ?)>0 "
            "OR instr(lower(COALESCE(u.username, '')), ?)>0 OR instr(lower(COALESCE(u.nickname, '')), ?)>0 "
            "OR EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id=s.id AND instr(lower(m.content), ?)>0))"
        )
        params.extend([term, term, term, term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT s.*, u.username, u.nickname
            FROM ai_chat_sessions s
            LEFT JOIN users u ON s.user_id=u.id
            WHERE {where}
            ORDER BY s.updated_at DESC, s.id DESC
            LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    return {
        "rows": [_chat_session_payload(r, admin=True) for r in rows[:PAGE_SIZE]],
        "page": page,
        "more": len(rows) > PAGE_SIZE,
        "summary": admin_chat_summary(db),
    }


def admin_get_chat_session(db, session_id):
    if not isinstance(session_id, str) or not CHAT_SESSION_ID.fullmatch(session_id):
        raise RequestError(404, "未找到该对话记录")
    row = db.execute(
        """SELECT s.*, u.username, u.nickname
           FROM ai_chat_sessions s
           LEFT JOIN users u ON s.user_id=u.id
           WHERE s.id=?""",
        (session_id,),
    ).fetchone()
    if row is None:
        raise RequestError(404, "未找到该对话记录")
    msgs = db.execute(
        "SELECT * FROM ai_chat_messages WHERE session_id=? ORDER BY id ASC",
        (session_id,),
    ).fetchall()
    return {
        "session": _chat_session_payload(row, admin=True),
        "messages": [_chat_message_payload(m) for m in msgs],
    }


def admin_delete_chat_sessions(db, ids):
    if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or any(
        not isinstance(sid, str) or not CHAT_SESSION_ID.fullmatch(sid) for sid in ids
    ):
        raise RequestError(400, "请选择要删除的对话记录")
    placeholders = ",".join("?" * len(ids))
    cur = db.execute(f"DELETE FROM ai_chat_sessions WHERE id IN ({placeholders})", ids)
    return {"ok": True, "deleted": cur.rowcount, "summary": admin_chat_summary(db)}
