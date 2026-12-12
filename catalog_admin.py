"""Persistent catalog edits layered over the bundled dishes and workshops."""

import base64
import binascii
from hashlib import sha256
from ipaddress import ip_address
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

import community
from community import PAGE_SIZE, RequestError, now_text
import media_danmaku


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
    video_url = media_danmaku.safe_media_url(data.get("videoUrl", ""), allow_empty=True, label="视频播放地址")
    if video_url:
        record["videoUrl"] = video_url
    cover_url = media_danmaku.safe_media_url(data.get("coverUrl", ""), allow_empty=True, label="自定义封面地址")
    if cover_url:
        record["coverUrl"] = cover_url
    rich_html = media_danmaku.sanitize_rich_html(data.get("richContent", ""))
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
    return {"rows": [contribution_payload(row, admin=author is None) for row in rows[:PAGE_SIZE]],
            "page": page, "more": len(rows) > PAGE_SIZE}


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
        return contribution_payload(get_contribution(db, key, author))
    if action == "discard":
        if not row or row["status"] not in ("draft", "returned"):
            raise RequestError(409, "只有草稿或退回稿件可删除")
        db.execute("DELETE FROM archive_submissions WHERE id=?", (key,))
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
    return contribution_payload(get_contribution(db, key), admin=True)


def archive_history(db, item, page):
    rows = db.execute(
        """SELECT reviewed_at AS publishedAt, change_note AS changeNote, target IS NULL AS created
           FROM archive_submissions WHERE published_id=? AND status='approved'
           ORDER BY reviewed_at DESC, id DESC LIMIT ? OFFSET ?""",
        (item, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    return {"rows": [dict(row) for row in rows[:PAGE_SIZE]], "page": page, "more": len(rows) > PAGE_SIZE}
