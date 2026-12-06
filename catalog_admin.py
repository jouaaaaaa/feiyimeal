"""Persistent catalog edits layered over the bundled dishes and workshops."""

from hashlib import sha256
import json
import re
from urllib.parse import urlsplit

from community import RequestError


SCHEMA = """
CREATE TABLE IF NOT EXISTS catalog_entries (
    kind TEXT NOT NULL CHECK(kind IN ('dish','workshop')), id TEXT NOT NULL,
    data TEXT, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind, id)
);
"""
ENTRY_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
LEVELS = ("国家级", "省级", "市级", "县级", "相关示例")
TOOLS = set("""basket board bowl breadoven breadstamp claypot closedoven copperpot cup griddle grill
    hangoven ironTea jar leaf loaf mill mixbowl mold mortar noodleKnife noodlePress oven plate rack
    rolling saucepot scissors skillet soyPress steamer stockpot strainer tart teaPan tin tray wok""".split())
ACTIONS = set("put cut mix pour simmer boil press bake flip wrap knead dry filter brush roll steam fry grind pound shake pull".split())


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
    ):
        value = field(data, key, label, maximum, optional=True)
        if value:
            record[key] = value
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
